<script setup lang="ts">
/**
 * 班级简报对话框：对内 / 对外 × 三种风格，共用同一份聚合数据。
 * 预览走自包含 HTML iframe（与导出一致），导出复用 html-to-png 的 foreignObject 方案。
 */
import { computed, nextTick, onBeforeUnmount, ref, watch } from "vue";
import AppButton from "./ui/AppButton.vue";
import AppDialog from "./ui/AppDialog.vue";
import { useToast } from "../composables/useToast";
import { localDateStr } from "../lib/format";
import {
  aggregateClassReport,
  classReportFileName,
  classReportRange,
  type ClassReportData,
  type ClassReportMode,
  type ClassReportPreset,
  type ClassReportStyle,
} from "../lib/class-report";
import {
  CLASS_REPORT_STYLES,
  buildClassReportHtml,
  classReportStyleWidth,
} from "../lib/class-report-templates";
import { exportClassReportHtml } from "../lib/eval-card-export";

const props = defineProps<{ open: boolean; className: string }>();
const emit = defineEmits<{ close: [] }>();

const toast = useToast();

const PRESETS: { key: ClassReportPreset; label: string }[] = [
  { key: "thisWeek", label: "本周" },
  { key: "lastWeek", label: "上周" },
  { key: "thisMonth", label: "本月" },
  { key: "thisSemester", label: "本学期" },
  { key: "custom", label: "自定义" },
];

const mode = ref<ClassReportMode>("internal");
const style = ref<ClassReportStyle>("workbench");
const preset = ref<ClassReportPreset>("thisWeek");
const now = new Date();
const customStart = ref(localDateStr(new Date(now.getFullYear(), now.getMonth(), now.getDate() - 6)));
const customEnd = ref(localDateStr(now));
const loading = ref(false);
const loadError = ref("");
const exporting = ref(false);
const data = ref<ClassReportData | null>(null);
const previewHeight = ref(2200);
const previewBox = ref<HTMLElement | null>(null);
const previewBoxWidth = ref(620);
let previewObserver: ResizeObserver | null = null;

const styleOptions = computed(() => CLASS_REPORT_STYLES.filter((s) => s.mode === mode.value));
const reportWidth = computed(() => classReportStyleWidth(style.value));
const previewZoom = computed(() =>
  Math.min(1, Math.max(0.2, (previewBoxWidth.value - 32) / reportWidth.value))
);
const customInvalid = computed(
  () => preset.value === "custom" && customStart.value > customEnd.value
);

const activePresetLabel = computed(() => {
  if (!data.value) return "";
  return data.value.range.label;
});

const reportHtml = computed(() =>
  data.value ? buildClassReportHtml(data.value, style.value) : ""
);

let loadSeq = 0;
async function refresh() {
  if (!props.open || !props.className || customInvalid.value) {
    data.value = null;
    return;
  }
  const seq = ++loadSeq;
  loading.value = true;
  loadError.value = "";
  try {
    const range = classReportRange(
      preset.value,
      preset.value === "custom" ? { start: customStart.value, end: customEnd.value } : undefined
    );
    const next = await aggregateClassReport(props.className, range);
    if (seq !== loadSeq) return;
    data.value = next;
  } catch (e) {
    if (seq !== loadSeq) return;
    data.value = null;
    loadError.value = e instanceof Error ? e.message : "简报数据加载失败";
  } finally {
    if (seq === loadSeq) loading.value = false;
  }
}

watch(
  () => [props.open, props.className, preset.value, customStart.value, customEnd.value] as const,
  ([open]) => {
    if (open) {
      previewHeight.value = 2200;
      void refresh();
    } else {
      loadSeq += 1;
      data.value = null;
      loading.value = false;
    }
  }
);

watch(mode, () => {
  if (!styleOptions.value.some((s) => s.key === style.value)) {
    style.value = styleOptions.value[0]?.key ?? "workbench";
  }
});

function observePreview() {
  previewObserver?.disconnect();
  const el = previewBox.value;
  if (!el) return;
  previewBoxWidth.value = el.clientWidth;
  previewObserver = new ResizeObserver(() => {
    previewBoxWidth.value = el.clientWidth;
  });
  previewObserver.observe(el);
}

watch(
  () => props.open,
  async (open) => {
    if (open) {
      await nextTick();
      observePreview();
    } else {
      previewObserver?.disconnect();
      previewObserver = null;
    }
  },
  { immediate: true }
);

onBeforeUnmount(() => previewObserver?.disconnect());

function onPreviewLoad(e: Event) {
  try {
    const paper = (e.target as HTMLIFrameElement).contentDocument?.querySelector(".paper");
    if (paper) previewHeight.value = Math.max(800, Math.ceil(paper.getBoundingClientRect().height));
  } catch {
    /* 预览高度只是体验优化 */
  }
}

async function onExport() {
  if (!reportHtml.value || !data.value || exporting.value) return;
  exporting.value = true;
  try {
    const saved = await exportClassReportHtml(
      reportHtml.value,
      classReportFileName(data.value, style.value),
      reportWidth.value
    );
    if (saved) toast(`已保存：${saved}`, { tone: "success" });
  } catch (e) {
    toast(e instanceof Error ? e.message : "导出失败，请重试", { tone: "error" });
  } finally {
    exporting.value = false;
  }
}
</script>

<template>
  <AppDialog
    :open="props.open"
    :title="`班级简报 · ${props.className}`"
    description="同一份班级数据，可切换对内 / 对外与三种风格；对外版不包含学生姓名、个人成绩与排名"
    width="lg"
    @close="emit('close')"
  >
    <div class="max-h-[70vh] space-y-4 overflow-y-auto pr-1" data-test="class-report-dialog">
      <!-- 版本 + 风格 -->
      <div class="flex flex-wrap items-start gap-x-6 gap-y-3">
        <div>
          <p class="mb-1.5 text-fine font-semibold text-ink">版本</p>
          <div class="inline-flex rounded-pill border border-hairline bg-canvas p-0.5" data-test="class-report-mode">
            <button
              type="button"
              class="rounded-pill px-3 py-1 text-fine transition-colors"
              :class="mode === 'internal' ? 'grad-border-soft font-semibold text-primary' : 'text-weak hover:text-ink'"
              @click="mode = 'internal'"
            >
              对内版 · 教师
            </button>
            <button
              type="button"
              class="rounded-pill px-3 py-1 text-fine transition-colors"
              :class="mode === 'external' ? 'grad-border-soft font-semibold text-primary' : 'text-weak hover:text-ink'"
              @click="mode = 'external'"
            >
              对外版 · 展示
            </button>
          </div>
        </div>

        <div class="min-w-0 flex-1">
          <p class="mb-1.5 text-fine font-semibold text-ink">风格</p>
          <div class="flex flex-wrap gap-1.5" data-test="class-report-style">
            <button
              v-for="s in styleOptions"
              :key="s.key"
              type="button"
              class="rounded-pill border px-3 py-1 text-fine transition-colors"
              :class="
                style === s.key
                  ? 'border-primary bg-primary-soft font-semibold text-primary'
                  : 'border-hairline text-muted hover:border-primary'
              "
              :data-test="`class-report-style-${s.key}`"
              @click="style = s.key"
            >
              {{ s.label }}
            </button>
          </div>
        </div>

        <div>
          <p class="mb-1.5 text-fine font-semibold text-ink">周期</p>
          <div class="flex flex-wrap gap-1.5" data-test="class-report-preset">
            <button
              v-for="p in PRESETS"
              :key="p.key"
              type="button"
              class="rounded-pill border px-3 py-1 text-fine transition-colors"
              :class="
                preset === p.key
                  ? 'border-primary bg-primary-soft font-semibold text-primary'
                  : 'border-hairline text-muted hover:border-primary'
              "
              :data-test="`class-report-preset-${p.key}`"
              @click="preset = p.key"
            >
              {{ p.label }}
            </button>
          </div>
        </div>
      </div>

      <div v-if="preset === 'custom'" class="flex items-center gap-2">
        <input
          v-model="customStart"
          type="date"
          class="rounded-md border border-hairline bg-canvas px-2 py-1.5 text-caption text-ink outline-none focus:border-primary"
        />
        <span class="text-fine text-weak">至</span>
        <input
          v-model="customEnd"
          type="date"
          class="rounded-md border border-hairline bg-canvas px-2 py-1.5 text-caption text-ink outline-none focus:border-primary"
        />
        <span v-if="customInvalid" class="text-fine text-danger">开始日期需早于或等于结束日期</span>
      </div>

      <!-- 预览 -->
      <div
        ref="previewBox"
        class="flex max-h-[50vh] min-h-[280px] justify-center overflow-auto rounded-md border border-hairline bg-pearl p-4"
        data-test="class-report-preview"
      >
        <p v-if="loading" class="self-center py-20 text-caption text-weak">正在汇总班级数据…</p>
        <p v-else-if="loadError" class="self-center py-20 text-caption text-danger">{{ loadError }}</p>
        <p v-else-if="customInvalid" class="self-center py-20 text-caption text-weak">
          请选择有效的统计周期
        </p>
        <div
          v-else-if="reportHtml"
          class="relative shrink-0 overflow-hidden"
          :style="{
            width: `${reportWidth * previewZoom}px`,
            height: `${previewHeight * previewZoom}px`,
          }"
        >
          <iframe
            :srcdoc="reportHtml"
            :title="`${props.className} 班级简报预览`"
            class="block border-0 bg-white"
            :style="{
              width: `${reportWidth}px`,
              height: `${previewHeight}px`,
              transform: `scale(${previewZoom})`,
              transformOrigin: 'top left',
            }"
            @load="onPreviewLoad"
          ></iframe>
        </div>
      </div>

      <p class="text-fine text-weak">
        {{ activePresetLabel ? `统计周期：${activePresetLabel} · ` : "" }}导出为 2 倍清晰度 PNG。
        对外版仅展示班级集体信息；发送前请再确认一次内容。
      </p>
    </div>

    <template #footer>
      <div class="flex items-center justify-end gap-2">
        <AppButton variant="secondary" @click="emit('close')">关闭</AppButton>
        <AppButton
          :disabled="!reportHtml || exporting || loading"
          data-test="class-report-export"
          @click="onExport"
        >
          {{ exporting ? "正在导出…" : "导出 PNG" }}
        </AppButton>
      </div>
    </template>
  </AppDialog>
</template>
