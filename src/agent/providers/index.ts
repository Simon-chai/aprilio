/**
 * Provider 工厂：
 * - Tauri 外壳 → Rust rig-core（真实多供应商调用，传输实现在 lib/llm.ts）
 * - 正式 Web 构建 → 服务端代理（浏览器不持有密钥）
 * - 浏览器演示态 / 单测 → 规则 mock（不联网走通全链路）
 * - 桌面端默认套「多模型自动切换」：当前方案失败自动改试其它已配置方案
 *   （Web 端由服务端统一托管模型，不在浏览器侧做 failover）
 */
import { createFailoverLlm } from "../../lib/ai-failover";
import { serverLlm, tauriLlm } from "../../lib/llm";
import { getRuntime } from "../../lib/runtime";
import type { AgentLlm } from "../types";
import { mockLlm } from "./mock";

export function createLlm(): AgentLlm {
  const runtime = getRuntime();
  if (runtime === "tauri") return createFailoverLlm();
  if (runtime === "web") return serverLlm();
  return mockLlm();
}

export { mockLlm, serverLlm, tauriLlm };
