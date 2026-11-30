/**
 * 运行时分流：同一份前端产物在三种环境下跑。
 *
 * - `tauri`：桌面安装包，数据落本机 SQLite + 应用数据目录（免登录，体验不变）
 * - `web`：正式 Web 入口（VITE_APRILIO_TARGET=web 构建），数据落 SQLite-WASM + OPFS，
 *   未登录只能用登录页
 * - `memory`：浏览器演示态 / 单测（内存库，刷新即丢）
 *
 * 判定来源刻意用**构建期环境变量**而不是「有没有 token」：
 * token 会被清、会被过期，用它决定存储通道会导致用户「数据忽然消失」。
 */

export type Runtime = "tauri" | "web" | "memory";

/** 是否在 Tauri 外壳里（与 lib/env.ts 同口径） */
export function isTauriRuntime(): boolean {
  return typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
}

/** 是否正式 Web 构建（npm run build:web / dev:web 注入 VITE_APRILIO_TARGET=web） */
export function isWebBuild(): boolean {
  const target = import.meta.env.VITE_APRILIO_TARGET as string | undefined;
  return target === "web";
}

/** 浏览器演示态：非 Tauri、非 Web 构建（即 npm run dev + 单测） */
export function isDemoMode(): boolean {
  return !isTauriRuntime() && !isWebBuild();
}

export function getRuntime(): Runtime {
  if (isTauriRuntime()) return "tauri";
  if (isWebBuild()) return "web";
  return "memory";
}

/** 是否强制登录：只有正式 Web 入口需要；桌面端与演示态免登录 */
export function requiresLogin(): boolean {
  return getRuntime() === "web";
}

/** 是否存在 SQL 通道（tauri / web 有，memory 无） */
export function hasSqlChannel(): boolean {
  return getRuntime() !== "memory";
}

/** 云端服务地址：Web 入口必须指向可访问的服务端 */
export function serverBaseUrl(): string {
  const raw = import.meta.env.VITE_APRILIO_SERVER_URL as string | undefined;
  const fallback = "http://127.0.0.1:8787";
  return (raw && raw.trim() ? raw.trim() : fallback).replace(/\/+$/, "");
}
