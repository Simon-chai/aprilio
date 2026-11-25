import { describe, expect, it } from "vitest";
import {
  classReportFileName,
  classReportRange,
  type ClassReportData,
} from "../src/lib/class-report";
import {
  CLASS_REPORT_STYLES,
  buildClassReportHtml,
  classReportStyleWidth,
} from "../src/lib/class-report-templates";

function bodyOf(html: string): string {
  return /<body>([\s\S]*)<\/body>/.exec(html)?.[1] ?? html;
}

function sampleData(): ClassReportData {
  return {
    className: "四年级一班",
    teacherName: "林老师",
    range: {
      preset: "thisWeek",
      start: "2026-11-02",
      end: "2026-11-04",
      label: "11.02–11.04",
    },
    semester: "2026-2027-1",
    weekLabel: "第 10 周",
    generatedAt: "2026-11-04 13:50",
    studentCount: 10,
    maleCount: 6,
    femaleCount: 4,
    photoCount: 3,
    metrics: [
      { key: "attendance", label: "出勤率", value: "96", unit: "%", note: "48 / 50 人次", tone: "green" },
      { key: "homework", label: "作业按时率", value: "88", unit: "%", note: "22 / 25 人次", tone: "orange" },
      { key: "participation", label: "课堂参与面", value: "60", unit: "%", note: "6 / 10 人", tone: "orange" },
      { key: "praise", label: "表扬记录", value: "12", unit: "条", note: "人均 1.2 条", tone: "blue" },
      { key: "improve", label: "待改进", value: "1", unit: "条", note: "人均 0.1 条", tone: "muted" },
      { key: "attention", label: "重点关注", value: "2", unit: "人", note: "L2 1 · L1 1", tone: "red" },
    ],
    subjects: [
      { name: "语文", average: 83.6, passRate: 0.9, excellentRate: 0.5, delta: 1.5, note: "较上次 +1.5" },
      { name: "数学", average: 85.4, passRate: 0.9, excellentRate: 0.6, delta: 1.6, note: "较上次 +1.6" },
    ],
    examName: "第一次月考",
    examDate: "2026-10-30",
    hasExam: true,
    distribution: [
      { label: "90-100", count: 2, ratio: 0.2 },
      { label: "80-89", count: 5, ratio: 0.5 },
      { label: "70-79", count: 2, ratio: 0.2 },
      { label: "60-69", count: 1, ratio: 0.1 },
      { label: "<60", count: 0, ratio: 0 },
    ],
    trendLabels: ["第一次月考", "第二次月考"],
    trendSeries: [
      { name: "语文", color: "#0066cc", points: [82.1, 83.6] },
      { name: "数学", color: "#34c759", points: [83.8, 85.4] },
    ],
    attentions: [
      {
        student_id: 1,
        name: "钱雨泽",
        severity: 2,
        level: "L2",
        tags: "成绩",
        reasons: "成绩较上次下滑 14 分",
        suggestion: "安排一次错题面批，与家长同步本周计划",
      },
    ],
    honors: [
      { title: "学习进步", icon: "star", rows: [{ name: "钱雨泽", value: "+14 分" }] },
    ],
    studentRows: [
      {
        student_id: 1,
        name: "钱雨泽",
        total: 97,
        delta: 1.5,
        homeworkDone: 4,
        homeworkTotal: 5,
        praise: 2,
        improve: 1,
        participation: 3,
        attention: "L2",
      },
      {
        student_id: 2,
        name: "周思远",
        total: 91,
        delta: -2,
        homeworkDone: 3,
        homeworkTotal: 5,
        praise: 1,
        improve: 0,
        participation: 2,
        attention: "正常",
      },
    ],
    moments: [
      { title: "钱雨泽在课堂分享", caption: "钱雨泽主动分享解题思路", date: "11.03" },
      { title: "班级共读", caption: "孩子们在图书角一起读书", date: "11.02" },
    ],
    completed: ["完成本周班级日常记录", "钱雨泽负责图书角整理"],
    keywords: ["认真", "合作", "好奇"],
    teacherMessage: "这一周，四年级一班的 10 名孩子一起完成了 1 件班级小事。",
    suggestions: [
      { title: "优先关注需要帮助的孩子", body: "先安排 1 名重点关注学生的面谈或错题面批。" },
      { title: "补一次作业记录", body: "本周作业台账较少，先记录再观察趋势。" },
    ],
    attendanceRate: 0.94,
    homeworkOnTimeRate: 0.88,
    participationRate: 0.6,
  };
}

describe("班级简报周期", () => {
  const now = new Date("2026-11-04T10:30:00");

  it("本周从周一到今天", () => {
    expect(classReportRange("thisWeek", undefined, now)).toMatchObject({
      start: "2026-11-02",
      end: "2026-11-04",
      label: "11.02–11.04",
    });
  });

  it("上周为完整的上一个周一到周日", () => {
    expect(classReportRange("lastWeek", undefined, now)).toMatchObject({
      start: "2026-10-26",
      end: "2026-11-01",
      label: "10.26–11.01",
    });
  });

  it("本月与自定义区间", () => {
    expect(classReportRange("thisMonth", undefined, now)).toMatchObject({
      start: "2026-11-01",
      end: "2026-11-04",
      label: "11 月",
    });
    expect(
      classReportRange("custom", { start: "2026-10-01", end: "2026-10-15" }, now)
    ).toEqual({
      preset: "custom",
      start: "2026-10-01",
      end: "2026-10-15",
      label: "2026.10.01–2026.10.15",
    });
  });

  it("本学期从秋季学期开学算起", () => {
    expect(classReportRange("thisSemester", undefined, now)).toMatchObject({
      start: "2026-09-01",
      end: "2026-11-04",
      label: "2026 秋季学期",
    });
  });
});

describe("班级简报模板", () => {
  it("六种风格按对内 / 对外各三种分组", () => {
    expect(CLASS_REPORT_STYLES).toHaveLength(6);
    expect(CLASS_REPORT_STYLES.filter((s) => s.mode === "internal")).toHaveLength(3);
    expect(CLASS_REPORT_STYLES.filter((s) => s.mode === "external")).toHaveLength(3);
    for (const style of CLASS_REPORT_STYLES) {
      expect(classReportStyleWidth(style.key)).toBe(style.width);
    }
  });

  it("对内版保留学生明细与个人成绩", () => {
    const data = sampleData();
    const html = buildClassReportHtml(data, "workbench");
    expect(html).toContain("钱雨泽");
    expect(html).toContain("学生明细");
    expect(html).toContain("重点关注");
    expect(html).toContain("83.6");
    expect(html).toContain("优先关注需要帮助的孩子");
  });

  it("对外版三种风格都不出现学生姓名、个人成绩与排名概念", () => {
    const data = sampleData();
    for (const style of CLASS_REPORT_STYLES.filter((s) => s.mode === "external")) {
      const body = bodyOf(buildClassReportHtml(data, style.key));
      expect(body, style.key).not.toContain("钱雨泽");
      expect(body, style.key).not.toContain("周思远");
      expect(body, style.key).not.toContain("97");
      expect(body, style.key).not.toContain("83.6");
      expect(body, style.key).not.toContain("状元");
      expect(body, style.key).not.toContain("第一名");
      expect(body, style.key).not.toContain("光荣榜");
      expect(body, style.key).not.toContain("学生明细");
      expect(body, style.key).toContain("仅展示班级集体信息");
    }
  });

  it("对外版使用家长可读的班级小目标，而不是教师内部待办", () => {
    const data = sampleData();
    for (const style of ["magazine", "poster", "letter"] as const) {
      const body = bodyOf(buildClassReportHtml(data, style));
      expect(body, style).not.toContain("补一次作业记录");
      expect(body, style).not.toContain("面谈或错题面批");
      expect(body, style).toContain("在课堂上说出自己的想法");
      expect(body, style).toContain("把作业变成每天的小习惯");
      expect(body, style).toContain("准时到校，从容开始一天");
    }
  });

  it("事件与完成事项里的学生姓名在对外版统一替换为“同学”", () => {
    const data = sampleData();
    const body = bodyOf(buildClassReportHtml(data, "magazine"));
    expect(body).toContain("同学在课堂分享");
    expect(body).toContain("同学负责图书角整理");
  });

  it("导出文件名区分对内 / 对外与周期", () => {
    const data = sampleData();
    expect(classReportFileName(data, "workbench")).toBe("四年级一班-班级简报-对内-11.02–11.04");
    expect(classReportFileName(data, "letter")).toBe("四年级一班-班级简报-对外-11.02–11.04");
  });
});
