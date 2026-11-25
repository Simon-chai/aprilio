/**
 * 班级简报：数据聚合与派生（对内 / 对外共用同一份底层数据）。
 *
 * - 只读既有数据：学生 / 成绩 / 表现 / 作业 / 课堂事件 / 日历事件 / 照片；
 * - 缺数据的指标返回 null，由模板显示“未记录”，不造数；
 * - 对外版模板只使用班级集体信息，不接收学生姓名与个人成绩（见 class-report-templates）。
 */
import {
  getExamScores,
  getProfile,
  listBehaviorRecordsByClass,
  listClassEventsInRange,
  listExamsByClass,
  listHomeworkRecordsByClass,
  listLessonEvents,
  listLessonSessions,
  listPhotosByClass,
  listStudents,
} from "./db";
import {
  computeStudentTotals,
  computeSubjectStats,
  formatNumber,
  round1,
} from "./score-analysis";
import { scoreLines } from "./score-config";
import { summarizeHomeworks } from "./homework";
import { semesterOfDate } from "./semester";
import { localDateStr } from "./format";
import type { ClassBehaviorRecord, ExamWithStats } from "../types";
import type { ClassHomeworkRecord } from "./db/homework";

export type ClassReportMode = "internal" | "external";
export type ClassReportStyle = "workbench" | "journal" | "dark" | "magazine" | "poster" | "letter";
export type ClassReportPreset = "thisWeek" | "lastWeek" | "thisMonth" | "thisSemester" | "custom";

export interface ClassReportRange {
  preset: ClassReportPreset;
  start: string;
  end: string;
  label: string;
}

export interface ClassReportMetric {
  key: "attendance" | "homework" | "participation" | "praise" | "improve" | "attention";
  label: string;
  value: string;
  unit: string;
  note: string;
  tone: "blue" | "green" | "orange" | "red" | "muted";
}

export interface ClassReportSubject {
  name: string;
  average: number | null;
  passRate: number | null;
  excellentRate: number | null;
  delta: number | null;
  note: string;
}

export interface ClassReportAttention {
  student_id: number;
  name: string;
  severity: 1 | 2;
  level: "L1" | "L2";
  tags: string;
  reasons: string;
  suggestion: string;
}

export interface ClassReportHonor {
  title: string;
  icon: "star" | "book" | "hand" | "heart";
  rows: { name: string; value: string }[];
}

export interface ClassReportStudentRow {
  student_id: number;
  name: string;
  total: number | null;
  delta: number | null;
  homeworkDone: number;
  homeworkTotal: number;
  praise: number;
  improve: number;
  participation: number;
  attention: "正常" | "L1" | "L2";
}

export interface ClassReportMoment {
  title: string;
  caption: string;
  date: string;
}

export interface ClassReportDistribution {
  label: string;
  count: number;
  ratio: number;
}

export interface ClassReportTrendSeries {
  name: string;
  color: string;
  points: (number | null)[];
}

export interface ClassReportSuggestion {
  title: string;
  body: string;
}

export interface ClassReportData {
  className: string;
  teacherName: string;
  range: ClassReportRange;
  semester: string;
  weekLabel: string;
  generatedAt: string;
  studentCount: number;
  maleCount: number;
  femaleCount: number;
  photoCount: number;
  metrics: ClassReportMetric[];
  subjects: ClassReportSubject[];
  examName: string;
  examDate: string;
  hasExam: boolean;
  distribution: ClassReportDistribution[];
  trendLabels: string[];
  trendSeries: ClassReportTrendSeries[];
  attentions: ClassReportAttention[];
  honors: ClassReportHonor[];
  studentRows: ClassReportStudentRow[];
  moments: ClassReportMoment[];
  completed: string[];
  keywords: string[];
  teacherMessage: string;
  suggestions: ClassReportSuggestion[];
  attendanceRate: number | null;
  homeworkOnTimeRate: number | null;
  participationRate: number;
}

const DAY_MS = 24 * 60 * 60 * 1000;
const DEFAULT_KEYWORDS = ["认真", "合作", "好奇"];

function parseDate(value: string): Date {
  return new Date(`${value}T00:00:00`);
}

function addDays(date: Date, days: number): Date {
  return new Date(date.getTime() + days * DAY_MS);
}

function startOfWeek(date: Date): Date {
  const d = new Date(date.getTime());
  const day = d.getDay(); // 0 = Sunday
  const offset = day === 0 ? -6 : 1 - day;
  d.setDate(d.getDate() + offset);
  return d;
}

function fmtShort(date: Date): string {
  return `${String(date.getMonth() + 1).padStart(2, "0")}.${String(date.getDate()).padStart(2, "0")}`;
}

function fmtDateTime(date = new Date()): string {
  const mm = String(date.getMonth() + 1).padStart(2, "0");
  const dd = String(date.getDate()).padStart(2, "0");
  const hh = String(date.getHours()).padStart(2, "0");
  const mi = String(date.getMinutes()).padStart(2, "0");
  return `${date.getFullYear()}-${mm}-${dd} ${hh}:${mi}`;
}

function semesterStartDate(semester: string): string {
  const match = /^(\d{4})-(\d{4})-([12])$/.exec(semester);
  if (!match) return `${new Date().getFullYear()}-09-01`;
  const startYear = Number(match[1]);
  return Number(match[3]) === 1 ? `${startYear}-09-01` : `${startYear + 1}-03-01`;
}

function weekNumber(date: string, semester: string): number {
  const start = parseDate(semesterStartDate(semester));
  const diff = Math.floor((parseDate(date).getTime() - start.getTime()) / DAY_MS);
  return Math.max(1, Math.floor(diff / 7) + 1);
}

/** 周期 → 起止日期（本周按周一到今天，本周一即本周开始） */
export function classReportRange(
  preset: ClassReportPreset,
  custom?: { start: string; end: string },
  now = new Date()
): ClassReportRange {
  if (preset === "custom" && custom?.start && custom?.end) {
    return {
      preset,
      start: custom.start,
      end: custom.end,
      label: `${custom.start.replace(/-/g, ".")}–${custom.end.replace(/-/g, ".")}`,
    };
  }
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const todayStr = localDateStr(today);
  if (preset === "lastWeek") {
    const start = startOfWeek(addDays(today, -7));
    const end = addDays(start, 6);
    return {
      preset,
      start: localDateStr(start),
      end: localDateStr(end),
      label: `${fmtShort(start)}–${fmtShort(end)}`,
    };
  }
  if (preset === "thisMonth") {
    const start = new Date(today.getFullYear(), today.getMonth(), 1);
    return {
      preset,
      start: localDateStr(start),
      end: todayStr,
      label: `${today.getMonth() + 1} 月`,
    };
  }
  if (preset === "thisSemester") {
    const semester = semesterOfDate(todayStr);
    const start = parseDate(semesterStartDate(semester));
    return {
      preset,
      start: localDateStr(start),
      end: todayStr,
      label: `${start.getFullYear()} ${Number(semester.slice(-1)) === 1 ? "秋" : "春"}季学期`,
    };
  }
  const start = startOfWeek(today);
  return {
    preset: "thisWeek",
    start: localDateStr(start),
    end: todayStr,
    label: `${fmtShort(start)}–${fmtShort(today)}`,
  };
}

function pctValue(rate: number | null): string {
  return rate === null ? "—" : String(Math.round(rate * 100));
}

function pctText(rate: number | null): string {
  return rate === null ? "未记录" : `${Math.round(rate * 100)}%`;
}

function toneOfRate(rate: number | null, good = 0.95, warn = 0.9): ClassReportMetric["tone"] {
  if (rate === null) return "muted";
  if (rate >= good) return "green";
  if (rate >= warn) return "orange";
  return "red";
}

function truncate(text: string, max = 42): string {
  const s = (text ?? "").trim();
  return s.length > max ? `${s.slice(0, max - 1)}…` : s;
}

function dimensionKeyword(name: string): string {
  const s = (name ?? "").trim().replace(/记录|表现/g, "");
  return s.length > 6 ? s.slice(0, 6) : s;
}

function isLaborDimension(name: string): boolean {
  return /劳动|值日|卫生|打扫|清洁/.test(name ?? "");
}

function scoreNote(subject: string, average: number | null, passRate: number | null): string {
  if (average === null) return "暂无数字分";
  if (passRate !== null && passRate >= 1) return `${subject}及格率 100%`;
  if (passRate !== null && passRate < 0.9) return `${subject}及格率需关注`;
  return `${subject}整体稳定`;
}

function buildAttention(rows: ClassReportStudentRow[]): ClassReportAttention[] {
  const out: ClassReportAttention[] = [];
  for (const row of rows) {
    const signals: { level: 1 | 2; tag: string; reason: string; suggestion: string }[] = [];
    if (row.delta !== null && row.delta <= -5) {
      signals.push({
        level: 2,
        tag: "成绩",
        reason: `成绩较上次下滑 ${formatNumber(Math.abs(row.delta))} 分`,
        suggestion: "安排一次错题面批，与家长同步本周计划",
      });
    } else if (row.delta !== null && row.delta <= -2) {
      signals.push({
        level: 1,
        tag: "成绩",
        reason: `成绩较上次下滑 ${formatNumber(Math.abs(row.delta))} 分`,
        suggestion: "找一次机会看看错题，先补最薄弱的一处",
      });
    }
    const homeworkBad = Math.max(0, row.homeworkTotal - row.homeworkDone);
    if (homeworkBad >= 3) {
      signals.push({
        level: 2,
        tag: "作业",
        reason: `作业缺交/迟交 ${homeworkBad} 次`,
        suggestion: "作业提醒 + 同桌互助，周五检查订正",
      });
    } else if (homeworkBad >= 2) {
      signals.push({
        level: 1,
        tag: "作业",
        reason: `作业缺交/迟交 ${homeworkBad} 次`,
        suggestion: "作业提醒 + 同桌互助",
      });
    }
    if (row.improve >= 3) {
      signals.push({
        level: 2,
        tag: "表现",
        reason: `待改进记录 ${row.improve} 次`,
        suggestion: "安排一次谈心，给一个小组角色",
      });
    } else if (row.improve >= 2) {
      signals.push({
        level: 1,
        tag: "表现",
        reason: `待改进记录 ${row.improve} 次`,
        suggestion: "找一次轻松的谈话，了解最近的状态",
      });
    }
    const hasData =
      row.homeworkTotal > 0 || row.praise + row.improve > 0 || row.participation > 0;
    if (hasData && row.participation === 0) {
      signals.push({
        level: 1,
        tag: "课堂",
        reason: "本区间无课堂互动记录",
        suggestion: "下次优先提问，先给一个低门槛问题",
      });
    }
    if (!signals.length) continue;

    let severity = Math.max(...signals.map((s) => s.level)) as 1 | 2;
    if (signals.length >= 2) severity = Math.min(2, severity + 1) as 1 | 2;
    const tags = [...new Set(signals.map((s) => s.tag))].join(" · ");
    out.push({
      student_id: row.student_id,
      name: row.name,
      severity,
      level: severity === 2 ? "L2" : "L1",
      tags,
      reasons: signals.map((s) => s.reason).join("；"),
      suggestion: signals[0].suggestion,
    });
  }
  return out.sort(
    (a, b) =>
      b.severity - a.severity ||
      b.reasons.length - a.reasons.length ||
      a.name.localeCompare(b.name, "zh")
  );
}

function buildHonors(
  rows: ClassReportStudentRow[],
  laborCounts: Map<number, number>
): ClassReportHonor[] {
  const out: ClassReportHonor[] = [];
  const progress = rows
    .filter((r) => r.delta !== null && r.delta > 0)
    .sort((a, b) => (b.delta ?? 0) - (a.delta ?? 0))
    .slice(0, 3);
  if (progress.length) {
    out.push({
      title: "学习进步",
      icon: "star",
      rows: progress.map((r) => ({ name: r.name, value: `+${formatNumber(r.delta)} 分` })),
    });
  }
  const homework = rows
    .filter((r) => r.homeworkTotal > 0 && r.homeworkDone > 0)
    .sort(
      (a, b) =>
        b.homeworkDone / b.homeworkTotal - a.homeworkDone / a.homeworkTotal ||
        b.homeworkDone - a.homeworkDone
    )
    .slice(0, 3);
  if (homework.length) {
    out.push({
      title: "作业认真",
      icon: "book",
      rows: homework.map((r) => ({ name: r.name, value: `${r.homeworkDone}/${r.homeworkTotal}` })),
    });
  }
  const participation = rows
    .filter((r) => r.participation > 0)
    .sort((a, b) => b.participation - a.participation)
    .slice(0, 3);
  if (participation.length) {
    out.push({
      title: "课堂参与",
      icon: "hand",
      rows: participation.map((r) => ({ name: r.name, value: `${r.participation} 次` })),
    });
  }
  const labor = rows
    .filter((r) => (laborCounts.get(r.student_id) ?? 0) > 0)
    .sort((a, b) => (laborCounts.get(b.student_id) ?? 0) - (laborCounts.get(a.student_id) ?? 0))
    .slice(0, 3);
  if (labor.length) {
    out.push({
      title: "劳动积极",
      icon: "heart",
      rows: labor.map((r) => ({
        name: r.name,
        value: `${laborCounts.get(r.student_id) ?? 0} 次`,
      })),
    });
  }
  return out;
}

function buildSuggestions(
  attentions: ClassReportAttention[],
  homeworkRate: number | null,
  participationRate: number,
  hasHomework: boolean
): ClassReportSuggestion[] {
  const first: ClassReportSuggestion = attentions.length
    ? {
        title: "优先关注需要帮助的孩子",
        body: `先安排 ${Math.min(attentions.length, 4)} 名重点关注学生的面谈或错题面批。`,
      }
    : {
        title: "保持本周的节奏",
        body: "本周没有触发预警，继续保持稳定的课堂节奏。",
      };
  const second: ClassReportSuggestion = hasHomework
    ? {
        title: homeworkRate !== null && homeworkRate < 0.95 ? "把缺交转成同桌互助" : "作业：继续保持",
        body:
          homeworkRate !== null && homeworkRate < 0.95
            ? "周五复盘一次完成情况，避免只提醒不跟进。"
            : "本周作业完成情况稳定，继续给认真的孩子具体反馈。",
      }
    : {
        title: "补一次作业记录",
        body: "本周作业台账较少，先记录再观察趋势。",
      };
  const third: ClassReportSuggestion =
    participationRate < 0.9
      ? {
          title: "给沉默的孩子一个角色",
          body: "下周参与面目标 90%，先安排低门槛发言任务。",
        }
      : {
          title: "课堂：保持参与面",
          body: "参与面已经不错，下周可以尝试更有挑战的小组任务。",
        };
  return [first, second, third];
}

function buildTeacherMessage(
  className: string,
  completed: string[],
  studentCount: number
): string {
  const count = completed.length;
  return `这一周，${className}的 ${studentCount} 名孩子一起完成了 ${count} 件班级小事。数字只是线索，不是结论；真正重要的是，每个孩子都在自己的节奏里向前走。谢谢家长们的耐心陪伴，也欢迎随时和我聊聊孩子最近的状态。`;
}

/** 聚合一个班在指定区间的简报数据（只读） */
export async function aggregateClassReport(
  className: string,
  range: ClassReportRange
): Promise<ClassReportData> {
  const [students, exams, behaviorsRaw, homeworks, photos, events, profile, sessions] =
    await Promise.all([
      listStudents("", className),
      listExamsByClass(className),
      listBehaviorRecordsByClass(className, 1000),
      listHomeworkRecordsByClass(className, { start: range.start, end: range.end, limit: 1000 }),
      listPhotosByClass(className),
      listClassEventsInRange(className, range.start, range.end),
      getProfile(),
      listLessonSessions({ class_name: className, start: range.start, end: range.end }),
    ]);

  const behaviors = behaviorsRaw.filter((r) => {
    const date = (r.recorded_date || r.created_at || "").slice(0, 10);
    return date >= range.start && date <= range.end;
  });

  const studentIds = new Set(students.map((s) => s.id));
  const behaviorsByStudent = new Map<number, ClassBehaviorRecord[]>();
  const laborCounts = new Map<number, number>();
  const praiseDimensions = new Map<string, number>();
  let praiseCount = 0;
  let improveCount = 0;
  for (const record of behaviors) {
    if (!studentIds.has(record.student_id)) continue;
    const list = behaviorsByStudent.get(record.student_id) ?? [];
    list.push(record);
    behaviorsByStudent.set(record.student_id, list);
    if (record.type === "praise") {
      praiseCount++;
      const key = dimensionKeyword(record.dimension_name_snap) || "表现";
      praiseDimensions.set(key, (praiseDimensions.get(key) ?? 0) + 1);
      if (isLaborDimension(record.dimension_name_snap)) {
        laborCounts.set(record.student_id, (laborCounts.get(record.student_id) ?? 0) + 1);
      }
    } else if (record.type === "improve") {
      improveCount++;
    }
  }

  const homeworksByStudent = new Map<number, ClassHomeworkRecord[]>();
  for (const record of homeworks) {
    if (!studentIds.has(record.student_id)) continue;
    const list = homeworksByStudent.get(record.student_id) ?? [];
    list.push(record);
    homeworksByStudent.set(record.student_id, list);
  }
  const homeworkSummary = summarizeHomeworks(homeworks);
  const homeworkOnTimeRate = homeworkSummary.onTimeRate;
  const homeworkBad = homeworkSummary.late + homeworkSummary.missing;

  // 课堂事件：课内点名用于参与面，attendance 事件用于课堂出勤
  const lessonPickCount = new Map<number, number>();
  let attendanceEvents = 0;
  let absentCount = 0;
  for (const session of sessions) {
    const events = await listLessonEvents(session.id);
    const lastAbsent = new Map<number, boolean>();
    for (const ev of events) {
      if (ev.kind === "attendance" && ev.student_id !== null) {
        attendanceEvents++;
        lastAbsent.set(ev.student_id, ev.payload?.absent === true);
      }
      if (ev.kind === "pick" && ev.student_id !== null) {
        lessonPickCount.set(ev.student_id, (lessonPickCount.get(ev.student_id) ?? 0) + 1);
      }
    }
    absentCount += [...lastAbsent.values()].filter(Boolean).length;
  }
  const attendanceRate =
    sessions.length && attendanceEvents > 0
      ? Math.max(0, 1 - absentCount / (sessions.length * Math.max(1, students.length)))
      : null;

  const participationCounts = new Map<number, number>();
  for (const student of students) {
    const behaviorCount = behaviorsByStudent.get(student.id)?.length ?? 0;
    participationCounts.set(student.id, behaviorCount + (lessonPickCount.get(student.id) ?? 0));
  }
  const participating = students.filter((s) => (participationCounts.get(s.id) ?? 0) > 0).length;
  const participationRate = students.length ? participating / students.length : 0;

  // 最近一次考试（不晚于区间结束）与上一次考试；没有考试时全部分支降级
  const examCandidates = exams.filter((e) => e.exam_date <= range.end);
  const latestExam: ExamWithStats | null = examCandidates[0] ?? null;
  const previousExam: ExamWithStats | null = examCandidates[1] ?? null;
  const latestScores = latestExam ? await getExamScores(latestExam.id) : [];
  const previousScores = previousExam ? await getExamScores(previousExam.id) : [];
  const lines = scoreLines();
  const subjectStats = latestExam ? computeSubjectStats(latestScores, lines) : [];
  const prevStats = previousExam ? computeSubjectStats(previousScores, lines) : [];
  const prevAverage = new Map(prevStats.map((s) => [s.subject, s.average]));
  const subjects: ClassReportSubject[] = subjectStats.map((s) => ({
    name: s.subject,
    average: s.average,
    passRate: s.passRate,
    excellentRate: s.excellentRate,
    delta: prevAverage.has(s.subject) ? round1(s.average - (prevAverage.get(s.subject) as number)) : null,
    note: scoreNote(s.subject, s.average, s.passRate),
  }));

  const distributionBuckets = [
    { label: "90–100", min: 90, max: 100 },
    { label: "80–89", min: 80, max: 90 },
    { label: "70–79", min: 70, max: 80 },
    { label: "60–69", min: 60, max: 70 },
    { label: "<60", min: 0, max: 60 },
  ];
  const numericScores = latestScores
    .map((s) => s.score)
    .filter((v): v is number => v !== null && !Number.isNaN(v));
  const distribution: ClassReportDistribution[] = distributionBuckets.map((b) => {
    const count = numericScores.filter((v) => v >= b.min && v < b.max).length;
    return {
      label: b.label,
      count,
      ratio: numericScores.length ? count / numericScores.length : 0,
    };
  });

  const trendExams = examCandidates.slice(0, 4).reverse();
  const trendStats: { exam: ExamWithStats; subjects: Map<string, number> }[] = [];
  for (const exam of trendExams) {
    const rows = exam.id === latestExam?.id ? latestScores : await getExamScores(exam.id);
    trendStats.push({
      exam,
      subjects: new Map(computeSubjectStats(rows, lines).map((s) => [s.subject, s.average])),
    });
  }
  const trendLabels = trendStats.map((t) => t.exam.name.length > 4 ? t.exam.name.slice(0, 4) : t.exam.name);
  const trendSeries: ClassReportTrendSeries[] = subjects.slice(0, 3).map((subject, index) => ({
    name: subject.name,
    color: ["#0066cc", "#248a3d", "#d97706"][index] ?? "#7a7a7a",
    points: trendStats.map((t) => t.subjects.get(subject.name) ?? null),
  }));

  const totals = latestExam ? computeStudentTotals(latestScores) : new Map();
  const prevTotals = previousExam ? computeStudentTotals(previousScores) : new Map();
  const rows: ClassReportStudentRow[] = students.map((student) => {
    const total = totals.get(student.id)?.score ?? null;
    const prev = prevTotals.get(student.id)?.score ?? null;
    const studentHomeworks = homeworksByStudent.get(student.id) ?? [];
    const studentBehaviors = behaviorsByStudent.get(student.id) ?? [];
    const homeworkTotal = studentHomeworks.filter((h) => h.status !== "exempt").length;
    const homeworkDone = studentHomeworks.filter(
      (h) => h.status === "done" || h.status === "excellent"
    ).length;
    return {
      student_id: student.id,
      name: student.name,
      total,
      delta: total !== null && prev !== null ? round1(total - prev) : null,
      homeworkDone,
      homeworkTotal,
      praise: studentBehaviors.filter((b) => b.type === "praise").length,
      improve: studentBehaviors.filter((b) => b.type === "improve").length,
      participation: participationCounts.get(student.id) ?? 0,
      attention: "正常",
    };
  });
  rows.sort((a, b) => {
    if (a.total === null && b.total === null) return a.name.localeCompare(b.name, "zh");
    if (a.total === null) return 1;
    if (b.total === null) return -1;
    return b.total - a.total || a.name.localeCompare(b.name, "zh");
  });

  const attentions = buildAttention(rows);
  const attentionByStudent = new Map(attentions.map((a) => [a.student_id, a.level]));
  for (const row of rows) {
    row.attention = attentionByStudent.get(row.student_id) ?? "正常";
  }
  const honors = buildHonors(rows, laborCounts);

  const metrics: ClassReportMetric[] = [
    {
      key: "attendance",
      label: "出勤率",
      value: pctValue(attendanceRate),
      unit: attendanceRate === null ? "" : "%",
      note: sessions.length
        ? attendanceEvents > 0
          ? `${sessions.length} 节课 · 缺勤 ${absentCount} 人次`
          : `${sessions.length} 节课 · 未记录缺勤`
        : "未记录课堂考勤",
      tone: toneOfRate(attendanceRate, 0.97, 0.9),
    },
    {
      key: "homework",
      label: "作业按时率",
      value: pctValue(homeworkOnTimeRate),
      unit: homeworkOnTimeRate === null ? "" : "%",
      note:
        homeworkOnTimeRate === null
          ? "未记录作业台账"
          : `${homeworkBad} 人次缺交/迟交`,
      tone: toneOfRate(homeworkOnTimeRate, 0.95, 0.9),
    },
    {
      key: "participation",
      label: "课堂参与面",
      value: pctValue(participationRate),
      unit: "%",
      note: `${participating} / ${students.length} 人`,
      tone: toneOfRate(participationRate, 0.9, 0.8),
    },
    {
      key: "praise",
      label: "表扬记录",
      value: String(praiseCount),
      unit: "条",
      note: students.length ? `人均 ${formatNumber(round1(praiseCount / students.length))} 条` : "暂无记录",
      tone: "green",
    },
    {
      key: "improve",
      label: "待改进",
      value: String(improveCount),
      unit: "条",
      note: students.length ? `人均 ${formatNumber(round1(improveCount / students.length))} 条` : "暂无记录",
      tone: improveCount > 0 ? "orange" : "muted",
    },
    {
      key: "attention",
      label: "重点关注",
      value: String(attentions.length),
      unit: "人",
      note:
        attentions.length > 0
          ? `L2 ${attentions.filter((a) => a.level === "L2").length} · L1 ${attentions.filter((a) => a.level === "L1").length}`
          : "暂无预警",
      tone: attentions.length > 0 ? "red" : "muted",
    },
  ];

  const completedFromEvents = events
    .filter((e) => e.done === 1)
    .map((e) => e.title || truncate(e.content));
  const allEventTitles = events.map((e) => e.title || truncate(e.content));
  const completed = (completedFromEvents.length ? completedFromEvents : allEventTitles).slice(0, 4);
  const fallbackCompleted = [
    homeworks.length ? `完成本周 ${homeworks.length} 条作业记录` : "",
    behaviors.length ? `记录 ${behaviors.length} 条课堂表现` : "",
    sessions.length ? `完成 ${sessions.length} 节课` : "",
  ].filter(Boolean);
  const finalCompleted = completed.length ? completed : fallbackCompleted.length ? fallbackCompleted : ["完成本周班级日常记录"];

  const moments: ClassReportMoment[] = events.slice(0, 3).map((event) => ({
    title: event.title || truncate(event.content, 12),
    caption: truncate(event.content, 40),
    date: event.event_date.slice(5).replace("-", "."),
  }));
  if (!moments.length) {
    moments.push(
      {
        title: "课堂参与",
        caption: `${participating} 名孩子在本周有课堂互动记录。`,
        date: range.label,
      },
      {
        title: "作业完成",
        caption: `本周作业按时率 ${pctText(homeworkOnTimeRate)}。`,
        date: range.label,
      },
      {
        title: "班级记录",
        caption: `本周共记录 ${behaviors.length} 条课堂表现。`,
        date: range.label,
      }
    );
  }

  const keywords = [...praiseDimensions.entries()]
    .sort((a, b) => b[1] - a[1])
    .map(([name]) => name)
    .filter(Boolean)
    .slice(0, 3);
  while (keywords.length < 3) keywords.push(DEFAULT_KEYWORDS[keywords.length]);

  const semester = semesterOfDate(range.end);
  const weekLabel =
    range.preset === "thisWeek" || range.preset === "lastWeek"
      ? `第 ${weekNumber(range.end, semester)} 周`
      : "本期";
  const suggestions = buildSuggestions(
    attentions,
    homeworkOnTimeRate,
    participationRate,
    homeworks.length > 0
  );

  return {
    className,
    teacherName: profile.name?.trim() || "班主任",
    range,
    semester,
    weekLabel,
    generatedAt: fmtDateTime(),
    studentCount: students.length,
    maleCount: students.filter((s) => s.gender === "男").length,
    femaleCount: students.filter((s) => s.gender === "女").length,
    photoCount: photos.length,
    metrics,
    subjects,
    examName: latestExam?.name ?? "",
    examDate: latestExam?.exam_date ?? "",
    hasExam: Boolean(latestExam),
    distribution,
    trendLabels,
    trendSeries,
    attentions,
    honors,
    studentRows: rows,
    moments,
    completed: finalCompleted,
    keywords,
    teacherMessage: buildTeacherMessage(className, finalCompleted, students.length),
    suggestions,
    attendanceRate,
    homeworkOnTimeRate,
    participationRate,
  };
}

export function classReportFileName(data: ClassReportData, style: ClassReportStyle): string {
  const mode = ["workbench", "journal", "dark"].includes(style) ? "对内" : "对外";
  return `${data.className}-班级简报-${mode}-${data.range.label.replace(/[\\/:*?"<>|]/g, "-")}`;
}
