/**
 * SQL 文本工具（纯函数，无运行时依赖，便于单测）。
 *
 * Web 端 sql.js 的 `run` 只执行第一条语句，而业务层的 executeBatch
 * 依赖「一次 execute 内联多语句 + 扁平参数」的语义，因此这里负责：
 * 1. 按分号切语句（跳过引号 / 行注释 / 块注释内的分号）；
 * 2. 按语句统计 `?` 占位符，把扁平参数按序分配；
 * 3. 归一化参数类型（boolean → 0/1，undefined → null）。
 */

export type BindValue = number | string | Uint8Array | null;

/** 按分号切语句：跳过单引号、双引号、-- 行注释与块注释内的分号 */
export function splitStatements(sql: string): string[] {
  const out: string[] = [];
  let current = "";
  let inSingle = false;
  let inDouble = false;
  let inLineComment = false;
  let inBlockComment = false;

  for (let i = 0; i < sql.length; i += 1) {
    const ch = sql[i];
    const next = sql[i + 1];

    if (inLineComment) {
      current += ch;
      if (ch === "\n") inLineComment = false;
      continue;
    }
    if (inBlockComment) {
      current += ch;
      if (ch === "*" && next === "/") {
        current += "/";
        i += 1;
        inBlockComment = false;
      }
      continue;
    }
    if (!inSingle && !inDouble) {
      if (ch === "-" && next === "-") {
        inLineComment = true;
        current += ch;
        continue;
      }
      if (ch === "/" && next === "*") {
        inBlockComment = true;
        current += ch;
        continue;
      }
    }
    if (ch === "'" && !inDouble) {
      // '' 是 SQL 里的转义写法，不能翻转引号状态
      if (inSingle && next === "'") {
        current += "''";
        i += 1;
        continue;
      }
      inSingle = !inSingle;
      current += ch;
      continue;
    }
    if (ch === '"' && !inSingle) {
      inDouble = !inDouble;
      current += ch;
      continue;
    }
    if (ch === ";" && !inSingle && !inDouble) {
      if (current.trim()) out.push(current.trim());
      current = "";
      continue;
    }
    current += ch;
  }

  if (current.trim()) out.push(current.trim());
  return out;
}

/** 统计一条语句的 `?` 占位符个数（忽略引号内的问号） */
export function countPlaceholders(statement: string): number {
  let count = 0;
  let inSingle = false;
  let inDouble = false;
  for (let i = 0; i < statement.length; i += 1) {
    const ch = statement[i];
    if (ch === "'" && !inDouble) {
      if (inSingle && statement[i + 1] === "'") {
        i += 1;
        continue;
      }
      inSingle = !inSingle;
      continue;
    }
    if (ch === '"' && !inSingle) {
      inDouble = !inDouble;
      continue;
    }
    if (ch === "?" && !inSingle && !inDouble) count += 1;
  }
  return count;
}

export function toBindValues(values: unknown[]): BindValue[] {
  return values.map((value) => {
    if (value === undefined || value === null) return null;
    if (typeof value === "boolean") return value ? 1 : 0;
    if (typeof value === "number" || typeof value === "string") return value;
    if (value instanceof Uint8Array) return value;
    if (value instanceof Date) return value.toISOString();
    return String(value);
  });
}
