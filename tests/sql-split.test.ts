import { describe, expect, it } from "vitest";
import { countPlaceholders, splitStatements, toBindValues } from "../src/lib/db/sql-split";

/**
 * Web 端 sql.js 只执行第一条语句，executeBatch 的多语句 + 扁平参数语义
 * 全靠这层切分兜住；切错会导致事务只提交一半，所以逐类边界都要覆盖。
 */
describe("splitStatements", () => {
  it("splits executeBatch 形态的多语句", () => {
    const sql = "BEGIN IMMEDIATE;\nINSERT INTO a (x) VALUES (?);\nUPDATE b SET y = ?;\nCOMMIT;";
    expect(splitStatements(sql)).toEqual([
      "BEGIN IMMEDIATE",
      "INSERT INTO a (x) VALUES (?)",
      "UPDATE b SET y = ?",
      "COMMIT",
    ]);
  });

  it("keeps semicolons inside string literals", () => {
    const sql = "INSERT INTO a (x) VALUES ('a;b');SELECT 1";
    expect(splitStatements(sql)).toEqual(["INSERT INTO a (x) VALUES ('a;b')", "SELECT 1"]);
  });

  it("handles escaped single quotes", () => {
    const sql = "INSERT INTO a (x) VALUES ('it''s;ok');SELECT 1";
    expect(splitStatements(sql)).toEqual([
      "INSERT INTO a (x) VALUES ('it''s;ok')",
      "SELECT 1",
    ]);
  });

  it("ignores line and block comments", () => {
    const sql = "-- 注释里的分号; 不算\nSELECT 1; /* 块注释; */ SELECT 2";
    const parts = splitStatements(sql);
    expect(parts).toHaveLength(2);
    expect(parts[0]).toContain("SELECT 1");
    expect(parts[1]).toContain("SELECT 2");
  });

  it("keeps double-quoted identifiers intact", () => {
    expect(splitStatements('CREATE TABLE "a;b" (x TEXT)')).toEqual([
      'CREATE TABLE "a;b" (x TEXT)',
    ]);
  });

  it("drops empty trailing statements", () => {
    expect(splitStatements("SELECT 1;;\n  ;")).toEqual(["SELECT 1"]);
  });
});

describe("countPlaceholders", () => {
  it("counts positional placeholders", () => {
    expect(countPlaceholders("INSERT INTO a (x, y) VALUES (?, ?)")).toBe(2);
    expect(countPlaceholders("UPDATE a SET x = ? WHERE id = ? AND y = ?")).toBe(3);
  });

  it("ignores question marks inside literals", () => {
    expect(countPlaceholders("UPDATE a SET x = '?' WHERE y = ?")).toBe(1);
    expect(countPlaceholders('UPDATE a SET "q?" = ? WHERE id = ?')).toBe(2);
  });

  it("returns zero for statements without placeholders", () => {
    expect(countPlaceholders("COMMIT")).toBe(0);
  });
});

describe("toBindValues", () => {
  it("normalizes js values to sql.js bind params", () => {
    expect(toBindValues([undefined, null, true, false, 3, "x"])).toEqual([
      null,
      null,
      1,
      0,
      3,
      "x",
    ]);
  });

  it("serializes dates", () => {
    const iso = toBindValues([new Date("2026-01-02T03:04:05.000Z")]);
    expect(iso[0]).toBe("2026-01-02T03:04:05.000Z");
  });
});
