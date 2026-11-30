import { describe, expect, it } from "vitest";
import {
  getRuntime,
  hasSqlChannel,
  isDemoMode,
  isTauriRuntime,
  isWebBuild,
  requiresLogin,
} from "../src/lib/runtime";

/**
 * 运行时分流是「数据存哪」的唯一开关：
 * 单测与浏览器演示态必须走 memory，否则会去找 OPFS / SQLite。
 */
describe("runtime", () => {
  it("defaults to memory outside tauri and web builds", () => {
    expect(isTauriRuntime()).toBe(false);
    expect(isWebBuild()).toBe(false);
    expect(isDemoMode()).toBe(true);
    expect(getRuntime()).toBe("memory");
    expect(requiresLogin()).toBe(false);
    expect(hasSqlChannel()).toBe(false);
  });
});
