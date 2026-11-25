import { beforeEach, describe, expect, it, vi } from "vitest";
import { flushPromises, mount } from "@vue/test-utils";

/**
 * 评价报告面板：正文放开拖选 + 右下角「复制全文」图标。
 * 生成链路只替换模型输出，其余（md 渲染 / 内存库）走真实实现。
 */
vi.mock("../src/lib/report-ai", () => ({
  generateEvalReport: vi.fn(async () => ({
    markdown: "## 学业表现\n\n表现稳定，继续加油。",
    shortComment: "保持节奏，稳步向前。",
    source: "ai",
  })),
}));

import EvalReportPanel from "../src/components/EvalReportPanel.vue";
import { useToastState } from "../src/composables/useToast";

const writeText = vi.fn(async () => {});
const toastState = useToastState();

beforeEach(() => {
  writeText.mockReset();
  writeText.mockImplementation(async () => {});
  Object.defineProperty(navigator, "clipboard", {
    value: { writeText },
    configurable: true,
  });
  toastState.clearAll();
});

async function mountPanel() {
  const wrapper = mount(EvalReportPanel, {
    props: {
      studentId: 1,
      studentName: "林知远",
      gradeClass: "三年级二班",
      semester: "2026-2027-1",
    },
  });
  await flushPromises();
  await wrapper.find('[data-test="generate-report-btn"]').trigger("click");
  await flushPromises();
  return wrapper;
}

describe("EvalReportPanel 选中与复制", () => {
  it("生成后正文可选中（select-text），右下角有复制全文按钮", async () => {
    const wrapper = await mountPanel();
    const body = wrapper.find(".select-text");
    expect(body.exists()).toBe(true);
    expect(body.classes()).toContain("select-text");
    expect(body.text()).toContain("表现稳定");
    expect(wrapper.find('[data-test="copy-report-btn"]').attributes("aria-label")).toBe("复制全文");
  });

  it("复制全文：正文与短评语一起写入剪贴板，并提示成功", async () => {
    const wrapper = await mountPanel();
    await wrapper.find('[data-test="copy-report-btn"]').trigger("click");
    await flushPromises();
    const copied = writeText.mock.calls[0][0] as string;
    expect(copied).toContain("表现稳定");
    expect(copied).toContain("短评语：保持节奏，稳步向前。");
    expect(toastState.items.map((item) => item.text)).toContain("已复制报告全文");
  });

  it("剪贴板写入失败：提示手动选择文本复制，不抛异常", async () => {
    writeText.mockRejectedValueOnce(new Error("denied"));
    const wrapper = await mountPanel();
    await wrapper.find('[data-test="copy-report-btn"]').trigger("click");
    await flushPromises();
    expect(toastState.items.map((item) => item.text)).toContain("复制失败，请手动选择文本复制");
  });
});
