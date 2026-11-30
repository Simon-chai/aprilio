/**
 * 桌面构建的替换实现（vite.config 里按构建目标 alias 过来）。
 *
 * 目的：sql.js 的 wasm 约 1.2MB，绝不能进桌面安装包（10MB 硬约束）。
 * 桌面端永远不会走到这里——`getRuntime()` 不为 "web" 时不会动态导入 web-sqlite。
 */

export interface SqlStatementResult {
  rowsAffected: number;
  lastInsertId?: number;
}

export interface SqlDatabase {
  execute(query: string, bindValues?: unknown[]): Promise<SqlStatementResult>;
  select<T>(query: string, bindValues?: unknown[]): Promise<T>;
  close?(): Promise<boolean>;
}

export async function createWebDatabase(): Promise<SqlDatabase> {
  throw new Error("当前构建未启用 Web 数据通道（请使用 build:web）");
}
