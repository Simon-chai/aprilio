/**
 * Web 端 SQL 通道：sql.js（SQLite-WASM）+ OPFS 快照持久化。
 *
 * 设计目标：**与桌面端共用同一套业务 SQL**。
 * 这里只实现 `execute` / `select` 两个原语（与 tauri-plugin-sql 的 Database 同形），
 * 16 个域模块因此一行都不用改。
 *
 * 与桌面端的三个差异需要在实现里补齐：
 * 1. tauri-plugin-sql 的 `execute` 支持「多语句 + 扁平参数」（executeBatch 依赖它），
 *    sql.js 的 `run` 只执行第一条 → 用 sql-split 切语句并按 `?` 顺序分配参数；
 * 2. sql.js 的 `run` 不返回 rowsAffected / lastInsertId → 用 getRowsModified()
 *    与 last_insert_rowid() 补齐；
 * 3. 内存数据库需要主动落盘 → 写后防抖导出到 OPFS，页面隐藏时强制刷盘。
 *
 * 已知限制（本期接受，记录在 spec）：
 * - 多标签页同时打开会互相覆盖快照 → 需要用户只保留一个标签页；
 * - 不支持没有 OPFS createWritable 的早期浏览器。
 */

import initSqlJs from "sql.js";
import wasmUrl from "sql.js/dist/sql-wasm.wasm?url";
import { countPlaceholders, splitStatements, toBindValues } from "./sql-split";

const DB_FILE = "aprilio-web.db";
const FLUSH_DELAY_MS = 300;

export interface SqlStatementResult {
  rowsAffected: number;
  lastInsertId?: number;
}

export interface SqlDatabase {
  execute(query: string, bindValues?: unknown[]): Promise<SqlStatementResult>;
  select<T>(query: string, bindValues?: unknown[]): Promise<T>;
  close?(): Promise<boolean>;
}

/* ------------------------------------------------------------------ */
/* OPFS 快照                                                           */
/* ------------------------------------------------------------------ */

async function opfsRoot(): Promise<FileSystemDirectoryHandle> {
  const storage = navigator.storage as StorageManager & {
    getDirectory?: () => Promise<FileSystemDirectoryHandle>;
  };
  if (!storage?.getDirectory) {
    throw new Error("当前浏览器不支持本地数据库存储（OPFS），请使用最新版 Chrome / Edge");
  }
  return storage.getDirectory();
}

async function readSnapshot(): Promise<Uint8Array | null> {
  const root = await opfsRoot();
  try {
    const handle = await root.getFileHandle(DB_FILE);
    const file = await handle.getFile();
    const bytes = new Uint8Array(await file.arrayBuffer());
    return bytes.byteLength > 0 ? bytes : null;
  } catch {
    // 首次打开：文件不存在
    return null;
  }
}

async function writeSnapshot(bytes: Uint8Array): Promise<void> {
  const root = await opfsRoot();
  const handle = await root.getFileHandle(DB_FILE, { create: true });
  const writable = await handle.createWritable();
  try {
    await writable.write(bytes as unknown as BufferSource);
  } finally {
    await writable.close();
  }
}

/* ------------------------------------------------------------------ */
/* 数据库实例                                                          */
/* ------------------------------------------------------------------ */

class WebSqlDatabase implements SqlDatabase {
  private timer: ReturnType<typeof setTimeout> | null = null;
  private flushing: Promise<void> | null = null;

  constructor(private readonly db: initSqlJs.Database) {}

  async execute(query: string, bindValues: unknown[] = []): Promise<SqlStatementResult> {
    const statements = splitStatements(query);
    const params = toBindValues(bindValues);
    let cursor = 0;
    let rowsAffected = 0;

    for (const statement of statements) {
      const placeholders = countPlaceholders(statement);
      const slice = params.slice(cursor, cursor + placeholders);
      cursor += placeholders;
      this.db.run(statement, slice.length > 0 ? slice : undefined);
      rowsAffected += this.db.getRowsModified();
    }

    this.scheduleFlush();

    const lastId = this.readLastInsertId();
    return { rowsAffected, lastInsertId: lastId };
  }

  async select<T>(query: string, bindValues: unknown[] = []): Promise<T> {
    const statement = this.db.prepare(query);
    try {
      const params = toBindValues(bindValues);
      if (params.length > 0) statement.bind(params);
      const rows: Record<string, unknown>[] = [];
      while (statement.step()) {
        rows.push(statement.getAsObject() as Record<string, unknown>);
      }
      return rows as T;
    } finally {
      statement.free();
    }
  }

  async close(): Promise<boolean> {
    await this.flushNow();
    this.db.close();
    return true;
  }

  /** 写后防抖落盘：连续写只导出一次 */
  private scheduleFlush(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      this.timer = null;
      void this.flushNow();
    }, FLUSH_DELAY_MS);
  }

  /** 立即落盘（页面隐藏 / 关闭前调用） */
  async flushNow(): Promise<void> {
    if (this.flushing) return this.flushing;
    this.flushing = (async () => {
      try {
        await writeSnapshot(this.db.export());
      } catch (err) {
        console.error("[web-db] 本地数据库落盘失败", err);
      } finally {
        this.flushing = null;
      }
    })();
    return this.flushing;
  }

  private readLastInsertId(): number | undefined {
    const result = this.db.exec("SELECT last_insert_rowid() AS id");
    const value = result[0]?.values?.[0]?.[0];
    return typeof value === "number" && value > 0 ? value : undefined;
  }
}

/* ------------------------------------------------------------------ */
/* 对外工厂                                                            */
/* ------------------------------------------------------------------ */

export async function createWebDatabase(): Promise<SqlDatabase> {
  const SQL = await initSqlJs({ locateFile: () => wasmUrl });
  const snapshot = await readSnapshot();
  const db = snapshot ? new SQL.Database(snapshot) : new SQL.Database();
  // 与桌面端一致的外键开关（WAL 对内存库无意义）
  db.run("PRAGMA foreign_keys = ON");

  const instance = new WebSqlDatabase(db);

  // 页面被隐藏 / 关闭时兜底刷盘：防抖窗口内的写入不至于丢
  if (typeof window !== "undefined") {
    window.addEventListener("pagehide", () => void instance.flushNow());
    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState === "hidden") void instance.flushNow();
    });
  }

  return instance;
}
