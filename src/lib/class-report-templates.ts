/**
 * 班级简报 HTML 模板：六种风格共用同一份 ClassReportData。
 *
 * 设计稿 CSS 通过 ?raw 引入（design/class-report → src/lib/class-report/styles），
 * 模板只负责把数据填进对应的结构；对外版模板严禁使用学生姓名 / 个人成绩 / 排名。
 */
import workbenchCss from "./class-report/styles/workbench.css?raw";
import journalCss from "./class-report/styles/journal.css?raw";
import darkCss from "./class-report/styles/dark.css?raw";
import magazineCss from "./class-report/styles/magazine.css?raw";
import posterCss from "./class-report/styles/poster.css?raw";
import letterCss from "./class-report/styles/letter.css?raw";
import { formatNumber } from "./score-analysis";
import type {
  ClassReportData,
  ClassReportHonor,
  ClassReportMetric,
  ClassReportStyle,
} from "./class-report";

const BASE_CSS = `*{box-sizing:border-box}html,body{margin:0;padding:0}a{color:inherit;text-decoration:none}.paper{margin:0 auto}`;

function esc(value: unknown): string {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function num(value: number | null | undefined): string {
  return value === null || value === undefined || Number.isNaN(value) ? "—" : String(value);
}

function deltaText(value: number | null): string {
  if (value === null) return "—";
  return `${value > 0 ? "+" : ""}${formatNumber(value)}`;
}

function deltaClass(value: number | null): string {
  if (value === null || value === 0) return "flat";
  return value > 0 ? "up" : "down";
}

function pct(rate: number | null): string {
  return rate === null ? "—" : `${Math.round(rate * 100)}%`;
}

/** 对外版脱敏：把日历/事件里可能手输的学生姓名替换为“同学” */
function redact(text: string, data: ClassReportData): string {
  let out = text ?? "";
  for (const row of data.studentRows) {
    if (row.name) out = out.split(row.name).join("同学");
  }
  return out;
}

function metricByKey(data: ClassReportData, key: ClassReportMetric["key"]): ClassReportMetric {
  return (
    data.metrics.find((m) => m.key === key) ?? {
      key,
      label: key,
      value: "—",
      unit: "",
      note: "未记录",
      tone: "muted",
    }
  );
}

function metricClass(metric: ClassReportMetric): string {
  return metric.tone === "green"
    ? "green"
    : metric.tone === "orange"
      ? "orange"
      : metric.tone === "red"
        ? "red"
        : "";
}

function metricValue(metric: ClassReportMetric): string {
  return `${esc(metric.value)}${metric.unit ? `<small>${esc(metric.unit)}</small>` : ""}`;
}

function honorIcon(icon: ClassReportHonor["icon"]): string {
  if (icon === "star") {
    return `<svg viewBox="0 0 16 16" fill="none"><path d="M8 1.8l1.9 3.9 4.3.6-3.1 3 .7 4.3L8 11.6l-3.8 2 .7-4.3-3.1-3 4.3-.6L8 1.8Z" stroke="currentColor" stroke-width="1.2" stroke-linejoin="round"/></svg>`;
  }
  if (icon === "book") {
    return `<svg viewBox="0 0 16 16" fill="none"><path d="M3.2 2.8h9.6v10.4H3.2z" stroke="currentColor" stroke-width="1.2"/><path d="M5.2 5.6h5.6M5.2 8h5.6M5.2 10.4h3.4" stroke="currentColor" stroke-width="1.2" stroke-linecap="round"/></svg>`;
  }
  if (icon === "hand") {
    return `<svg viewBox="0 0 16 16" fill="none"><circle cx="8" cy="8" r="5.8" stroke="currentColor" stroke-width="1.2"/><path d="M8 2.2v11.6M2.2 8h11.6" stroke="currentColor" stroke-width="1.2" stroke-linecap="round"/></svg>`;
  }
  return `<svg viewBox="0 0 16 16" fill="none"><path d="M8 13.2s-5.2-3.1-5.2-6.4A2.9 2.9 0 0 1 8 4.7a2.9 2.9 0 0 1 5.2 2.1c0 3.3-5.2 6.4-5.2 6.4Z" stroke="currentColor" stroke-width="1.2" stroke-linejoin="round"/></svg>`;
}

function empty(text: string): string {
  return `<p style="padding:14px 0;color:var(--weak,#7a7a7a);font-size:12px;line-height:1.6">${esc(text)}</p>`;
}

function wrap(css: string, body: string): string {
  return `<!DOCTYPE html><html lang="zh-CN"><head><meta charset="UTF-8" /><style>${BASE_CSS}${css}</style></head><body>${body}</body></html>`;
}

/* ------------------------------------------------------------------ */
/* 通用图表：把趋势数据画成 SVG 折线                                     */
/* ------------------------------------------------------------------ */

function trendSvg(
  data: ClassReportData,
  width: number,
  height: number,
  viewBoxHeight: number,
  xStart: number,
  xEnd: number,
  yTop: number,
  yBottom: number,
  darkMode = false
): string {
  const gridColor = darkMode ? "#1f2a36" : "#e5e5e7";
  const labelColor = darkMode ? "#5f6b7a" : "#a1a1a6";
  const pointFill = darkMode ? "#0d1219" : "#ffffff";
  const labels = data.trendLabels.length ? data.trendLabels : ["—"];
  const count = labels.length;
  const xPositions = count <= 1
    ? [xStart]
    : labels.map((_, i) => xStart + ((xEnd - xStart) * i) / (count - 1));
  const values = data.trendSeries.flatMap((s) => s.points).filter((v): v is number => v !== null);
  const rawMin = values.length ? Math.min(...values) : 80;
  const rawMax = values.length ? Math.max(...values) : 95;
  const min = Math.max(0, Math.floor((rawMin - 2) / 5) * 5);
  const max = Math.max(min + 5, Math.min(100, Math.ceil((rawMax + 2) / 5) * 5));
  const y = (value: number) => yBottom - ((value - min) / (max - min)) * (yBottom - yTop);
  const gridValues = [max, max - (max - min) / 3, max - ((max - min) * 2) / 3, min];
  const grid = gridValues
    .map((_value, index) => {
      const gy = yTop + ((yBottom - yTop) * index) / 3;
      return `<line x1="${xStart - 14}" y1="${gy}" x2="${xEnd}" y2="${gy}" stroke="${gridColor}" stroke-width="1"/>`;
    })
    .join("");
  const gridLabels = gridValues
    .map((value, index) => {
      const gy = yTop + ((yBottom - yTop) * index) / 3 + 3;
      return `<text x="${xStart - 20}" y="${gy}" fill="${labelColor}" font-size="9" text-anchor="end">${Math.round(value)}</text>`;
    })
    .join("");
  const xLabels = xPositions
    .map(
      (x, index) =>
        `<text x="${x}" y="${viewBoxHeight - 8}" fill="${labelColor}" font-size="9" text-anchor="middle">${esc(labels[index])}</text>`
    )
    .join("");
  const series = data.trendSeries
    .map((s) => {
      const points = s.points
        .map((value, index) => (value === null ? null : `${xPositions[index]},${y(value)}`))
        .filter((p): p is string => p !== null)
        .join(" ");
      const circles = s.points
        .map((value, index) =>
          value === null
            ? ""
            : `<circle cx="${xPositions[index]}" cy="${y(value)}" r="3" fill="${pointFill}" stroke="${s.color}" stroke-width="1.8"/>`
        )
        .join("");
      return `<polyline points="${points}" fill="none" stroke="${s.color}" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/>${circles}`;
    })
    .join("");
  return `<svg class="chart" viewBox="0 0 ${width} ${viewBoxHeight}" width="${width}" height="${height}" role="img" aria-label="班级成绩趋势">${grid}${gridLabels}${xLabels}${series}</svg>`;
}

/* ------------------------------------------------------------------ */
/* A · 数据工作台                                                       */
/* ------------------------------------------------------------------ */

function workbench(data: ClassReportData): string {
  const metrics = data.metrics
    .map(
      (m) => `<div class="metric ${metricClass(m)}">
  <div class="metric-label">${esc(m.label)}</div>
  <div class="metric-value">${metricValue(m)}</div>
  <div class="metric-foot">${esc(m.note)}</div>
</div>`
    )
    .join("");

  const subjectRows = data.subjects
    .map(
      (s, index) => `<div class="subject-row">
  <span class="subject-name">${esc(s.name)}</span>
  <div class="bar"><i style="width:${Math.min(100, Math.max(0, s.average ?? 0))}%;background:linear-gradient(90deg,${["#0066cc", "#248a3d", "#d97706"][index] ?? "#7a7a7a"},${["#4da5ff", "#4ec26f", "#f0a63e"][index] ?? "#b0b0b0"})"></i></div>
  <span class="subject-score">${num(s.average)}</span>
  <span class="subject-delta ${deltaClass(s.delta)}">${deltaText(s.delta)}</span>
</div>`
    )
    .join("");

  const dist = data.distribution
    .map(
      (d, index) => `<div class="dist-col"><i style="height:${Math.max(6, d.ratio * 100)}%;${index === 0 ? "background:#5aa4e6" : ""}"></i><span>${esc(d.label)}</span></div>`
    )
    .join("");

  const attention = data.attentions.length
    ? data.attentions
        .slice(0, 4)
        .map(
          (a) => `<div class="attn">
  <span class="level ${a.level === "L2" ? "l2" : "l1"}">${a.level}</span>
  <div>
    <div class="attn-name">${esc(a.name)} <em>${esc(a.tags)}</em></div>
    <div class="attn-reason">${esc(a.reasons)}</div>
    <div class="attn-action"><b>建议</b> ${esc(a.suggestion)}</div>
  </div>
</div>`
        )
        .join("")
    : empty("本周没有触发预警的学生。");

  const honors = data.honors.length
    ? data.honors
        .map(
          (h) => `<div class="honor">
  <div class="honor-title">${honorIcon(h.icon)}${esc(h.title)}</div>
  ${h.rows.map((r) => `<div class="honor-row"><span>${esc(r.name)}</span><span>${esc(r.value)}</span></div>`).join("")}
</div>`
        )
        .join("")
    : empty("本周记录还不足以生成光荣榜。");

  const rows = data.studentRows
    .slice(0, 10)
    .map(
      (r) => `<tr>
  <td class="name-cell">${esc(r.name)}</td>
  <td class="num">${num(r.total)}</td>
  <td class="num ${deltaClass(r.delta)}">${deltaText(r.delta)}</td>
  <td class="num">${r.homeworkDone}/${r.homeworkTotal}</td>
  <td class="num">${r.praise}</td>
  <td class="num">${r.improve}</td>
  <td class="num">${r.participation} 次</td>
  <td><span class="pill ${r.attention === "L2" ? "risk" : r.attention === "L1" ? "watch" : "ok"}">${r.attention === "正常" ? "正常" : r.attention}</span></td>
</tr>`
    )
    .join("");

  const suggestions = data.suggestions
    .slice(0, 3)
    .map(
      (s, index) => `<div class="next-item">
  <span class="next-num">${String(index + 1).padStart(2, "0")}</span>
  <div><b>${esc(s.title)}</b><p>${esc(s.body)}</p></div>
</div>`
    )
    .join("");

  const body = `<main class="paper">
  <header class="report-head">
    <div>
      <div class="brand"><span class="brand-dot"></span> APRILIO · 班级简报 · ${esc(data.weekLabel)}</div>
      <h1>${esc(data.className)} · 一周数据工作台</h1>
      <p class="sub">${esc(data.semester)} · ${esc(data.range.label)} · <b>${data.studentCount} 名学生</b> · 班主任 ${esc(data.teacherName)} · 生成于 ${esc(data.generatedAt)}</p>
    </div>
    <div class="private"><svg viewBox="0 0 16 16" fill="none" aria-hidden="true"><rect x="3.2" y="7" width="9.6" height="6.6" rx="1.6" stroke="currentColor" stroke-width="1.4"/><path d="M5.4 7V5.3a2.6 2.6 0 0 1 5.2 0V7" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/></svg>仅教师本人可见</div>
  </header>
  <section class="metrics">${metrics}</section>
  <section class="main-grid">
    <article class="card">
      <div class="card-head"><div><h2>学业概览 · ${esc(data.examName || "暂无考试")}</h2><p>${esc(data.hasExam ? `${data.examDate} · 班级均分 / 及格率 / 优秀率` : "本区间暂无考试记录")}</p></div><span class="chip">${data.hasExam ? "最近一次考试" : "暂无"}</span></div>
      ${data.hasExam ? subjectRows : empty("本区间暂无考试成绩，先记录下一次考试再来看趋势。")}
      ${data.hasExam ? `<div class="dist"><div class="dist-title"><span>分数段分布</span><span>${esc(data.subjects[0]?.name ?? "首科")}及格率 ${pct(data.subjects[0]?.passRate ?? null)} · 优秀率 ${pct(data.subjects[0]?.excellentRate ?? null)}</span></div><div class="dist-bars">${dist}</div></div>` : ""}
      ${data.hasExam ? `<div class="trend"><div class="trend-top"><span>班级均分走势</span><div class="legend">${data.trendSeries.map((s) => `<span><i style="background:${s.color}"></i>${esc(s.name)}</span>`).join("")}</div></div>${trendSvg(data, 560, 134, 134, 86, 540, 18, 108)}</div>` : ""}
    </article>
    <article class="card">
      <div class="card-head"><div><h2>重点关注</h2><p>综合成绩、作业、表现与课堂参与</p></div><span class="chip">${data.attentions.length} 人</span></div>
      <div class="attn-list">${attention}</div>
    </article>
  </section>
  <section class="card honors">
    <div class="card-head"><div><h2>本周光荣榜</h2><p>按行为记录与学业进退步自动聚合，仅教师可见</p></div><span class="chip">${esc(data.range.label)}</span></div>
    <div class="honor-grid">${honors}</div>
  </section>
  <section class="card ledger">
    <div class="card-head"><div><h2>学生明细</h2><p>按总分排序，展示本周关键数据；完整 ${data.studentCount} 人名单在应用内查看</p></div><span class="chip">前 ${Math.min(10, data.studentRows.length)} 人</span></div>
    <table><thead><tr><th>姓名</th><th class="num">总分</th><th class="num">较上次</th><th class="num">作业</th><th class="num">表扬</th><th class="num">待改进</th><th class="num">课堂参与</th><th>关注</th></tr></thead><tbody>${rows || `<tr><td colspan="8">${empty("本班暂无学生记录。")}</td></tr>`}</tbody></table>
    <div class="ledger-foot"><span>总分口径见成绩页 · 作业为按时完成 / 应完成</span><span>关注等级：L1 关注 · L2 预警</span></div>
  </section>
  <section class="card next">
    <div class="card-head"><div><h2>下周建议</h2><p>基于本周数据生成，供教师参考</p></div><span class="chip ai">数据建议</span></div>
    <div class="next-grid">${suggestions}</div>
  </section>
  <footer class="report-foot"><span><b>数据来源：</b>aprilio 本机记录 · 成绩 / 表现 / 作业 / 课堂</span><span>仅教师本人可见 · 建议结合日常观察使用</span></footer>
</main>`;
  return wrap(workbenchCss, body);
}

/* ------------------------------------------------------------------ */
/* B · 班主任手账                                                       */
/* ------------------------------------------------------------------ */

function journal(data: ClassReportData): string {
  const metrics = ["attendance", "homework", "praise", "attention"]
    .map((key) => metricByKey(data, key as ClassReportMetric["key"]))
    .map(
      (m) => `<div class="metric"><div class="metric-label">${esc(m.label)}</div><div class="metric-value">${esc(m.value)}${m.unit ? `<small>${esc(m.unit)}</small>` : ""}</div><div class="metric-note">${esc(m.note)}</div></div>`
    )
    .join("");
  const timeline = data.moments
    .slice(0, 5)
    .map(
      (m) => `<div class="event"><div class="event-date">${esc(m.date)}</div><div class="event-text"><b>${esc(m.title)}。</b>${esc(m.caption)}</div></div>`
    )
    .join("");
  const focus = data.attentions.length
    ? data.attentions
        .slice(0, 4)
        .map(
          (a) => `<div class="focus ${a.level === "L2" ? "l2" : ""}"><div class="focus-top"><span class="focus-name">${esc(a.name)}</span><span class="focus-level">${a.level} · ${esc(a.tags)}</span></div><div class="focus-reason">${esc(a.reasons)}</div><div class="focus-action"><b>建议</b> ${esc(a.suggestion)}</div></div>`
        )
        .join("")
    : empty("本周没有触发预警的学生。");
  const shining = data.honors.length
    ? data.honors
        .map(
          (h) => `<div class="shine-col"><div class="shine-title">${honorIcon(h.icon)}${esc(h.title)}</div>${h.rows.map((r) => `<div class="shine-row"><span>${esc(r.name)}</span><span>${esc(r.value)}</span></div>`).join("")}</div>`
        )
        .join("")
    : empty("本周记录还不足以生成闪光榜。");
  const subjectRows = data.hasExam
    ? data.subjects
        .map(
          (s) => `<tr><td class="name-cell">${esc(s.name)}</td><td class="num">${num(s.average)}</td><td class="num">${pct(s.passRate)}</td><td class="num">${pct(s.excellentRate)}</td><td class="num ${deltaClass(s.delta)}">${deltaText(s.delta)}</td><td>${esc(s.note)}</td></tr>`
        )
        .join("")
    : "";
  const studentRows = data.studentRows
    .slice(0, 8)
    .map(
      (r) => `<tr><td class="name-cell">${esc(r.name)}</td><td class="num">${num(r.total)}</td><td class="num ${deltaClass(r.delta)}">${deltaText(r.delta)}</td><td class="num">${r.homeworkDone}/${r.homeworkTotal}</td><td class="num">${r.praise}</td><td class="num">${r.improve}</td><td class="num">${r.participation} 次</td><td><span class="mark ${r.attention === "L2" ? "red" : r.attention === "L1" ? "" : "green"}"></span>${r.attention === "正常" ? "正常" : r.attention}</td></tr>`
    )
    .join("");
  const todo = data.suggestions
    .slice(0, 3)
    .map(
      (s) => `<div class="todo-item"><span class="box"></span><div><b>${esc(s.title)}</b><p>${esc(s.body)}</p></div></div>`
    )
    .join("");
  const body = `<main class="paper"><div class="content">
  <header class="head"><div><div class="brand">aprilio · 班主任手记</div><h1>一周班级手记</h1><p class="sub">${esc(data.className)} · ${esc(data.semester)} · ${esc(data.range.label)} · ${data.studentCount} 名学生 · 班主任 ${esc(data.teacherName)}</p></div><div class="stamp"><div><b>${esc(data.weekLabel)}</b><span>${esc(data.semester)}</span></div></div></header>
  <p class="opening">把这一周的事，慢慢记下来。数字是线索，不是结论；真正要看的，是数字背后每一个孩子的状态。</p>
  <section class="metrics">${metrics}</section>
  <section class="section"><div class="section-head"><h2>这一周</h2><span>WEEK AT A GLANCE</span></div><div class="timeline">${timeline || empty("本区间暂无班级事件记录。")}</div></section>
  <section class="section"><div class="section-head"><h2>重点关注</h2><span>仅教师可见 · ${data.attentions.length} 人</span></div><div class="focus-grid">${focus}</div></section>
  <section class="section"><div class="section-head"><h2>本周闪光</h2><span>按行为记录聚合 · 仅教师可见</span></div><div class="shining">${shining}</div></section>
  <section class="section"><div class="section-head"><h2>学业一页</h2><span>${esc(data.examName || "暂无考试")}</span></div>${data.hasExam ? `<table><thead><tr><th>科目</th><th class="num">班级均分</th><th class="num">及格率</th><th class="num">优秀率</th><th class="num">较上次</th><th>备注</th></tr></thead><tbody>${subjectRows}</tbody></table>` : empty("本区间暂无考试成绩。")}</section>
  <section class="section"><div class="section-head"><h2>班级明细</h2><span>前 ${Math.min(8, data.studentRows.length)} 人 · 完整名单在应用内</span></div><table><thead><tr><th>姓名</th><th class="num">总分</th><th class="num">较上次</th><th class="num">作业</th><th class="num">表扬</th><th class="num">待改进</th><th class="num">课堂参与</th><th>关注</th></tr></thead><tbody>${studentRows || `<tr><td colspan="8">${empty("本班暂无学生记录。")}</td></tr>`}</tbody></table></section>
  <section class="section"><div class="section-head"><h2>下周要做</h2><span>三条就够</span></div><div class="todo">${todo}</div></section>
  <footer class="foot"><small>数据来源：aprilio 本机记录 · 成绩 / 表现 / 作业 / 课堂<br />仅教师本人可见 · 建议结合日常观察使用</small><div class="sign">${esc(data.teacherName)}<span>${esc(data.generatedAt.slice(0, 10))} · ${esc(data.className)}</span></div></footer>
</div></main>`;
  return wrap(journalCss, body);
}

/* ------------------------------------------------------------------ */
/* C · 深色指挥舱                                                       */
/* ------------------------------------------------------------------ */

function dark(data: ClassReportData): string {
  const kpis = data.metrics
    .map(
      (m) => `<div class="kpi"><div class="kpi-label">${esc(m.label)}</div><div class="kpi-value">${esc(m.value)}${m.unit ? `<small>${esc(m.unit)}</small>` : ""}</div><div class="kpi-foot ${m.tone === "green" ? "up" : m.tone === "red" ? "down" : ""}">${esc(m.note)}</div></div>`
    )
    .join("");
  const focus = data.attentions.length
    ? data.attentions
        .slice(0, 4)
        .map(
          (a) => `<div class="attn"><div class="attn-main"><span class="level ${a.level === "L2" ? "l2" : "l1"}">${a.level}</span><div><div class="attn-name">${esc(a.name)} <em>${esc(a.tags)}</em></div><div class="attn-reason">${esc(a.reasons)} <b>${esc(a.suggestion)}</b></div></div></div><div class="sev ${a.level === "L2" ? "l2" : "l1"}"><i></i></div></div>`
        )
        .join("")
    : empty("本周没有触发预警的学生。");
  const dist = data.distribution
    .map(
      (d) => `<div class="dist-row"><span>${esc(d.label)}</span><div class="dist-bar"><i style="width:${Math.round(d.ratio * 100)}%"></i></div><span>${Math.round(d.ratio * 100)}%</span></div>`
    )
    .join("");
  const honors = data.honors.length
    ? data.honors
        .map(
          (h) => `<div class="honor"><div class="honor-title">${honorIcon(h.icon)}${esc(h.title)}</div>${h.rows.map((r) => `<div class="honor-row"><span>${esc(r.name)}</span><span>${esc(r.value)}</span></div>`).join("")}</div>`
        )
        .join("")
    : empty("本周记录还不足以生成光荣榜。");
  const rows = data.studentRows
    .slice(0, 10)
    .map(
      (r) => `<tr class="${r.attention === "L2" ? "risk" : r.attention === "L1" ? "watch" : ""}"><td class="name-cell">${esc(r.name)}</td><td class="num">${num(r.total)}</td><td class="num ${deltaClass(r.delta)}">${deltaText(r.delta)}</td><td class="num">${r.homeworkDone}/${r.homeworkTotal}</td><td class="num">${r.praise}</td><td class="num">${r.improve}</td><td class="num">${r.participation} 次</td><td><span class="pill ${r.attention === "L2" ? "risk" : r.attention === "L1" ? "watch" : "ok"}">${r.attention === "正常" ? "正常" : r.attention}</span></td></tr>`
    )
    .join("");
  const runbook = data.suggestions
    .slice(0, 3)
    .map(
      (s, index) => `<div class="run"><div class="run-code">&gt; next.${index + 1}</div><b>${esc(s.title)}</b><p>${esc(s.body)}</p></div>`
    )
    .join("");
  const body = `<main class="paper">
  <div class="topbar"><div class="brand"><span class="live-dot"></span> APRILIO / CLASS OPS / WEEKLY BRIEF</div><div class="status"><b>LIVE DATA</b> · 仅教师本人可见 · 屏幕版</div></div>
  <div class="headline"><div><h1>${esc(data.className)} <span>/</span> ${esc(data.weekLabel)}</h1><p class="sub">${esc(data.semester)} · ${esc(data.range.label)} · ${data.studentCount} 名学生 · 班主任 ${esc(data.teacherName)}</p></div><div class="range">数据生成<b>${esc(data.generatedAt.slice(5))}</b>成绩 · 表现 · 作业 · 课堂</div></div>
  <section class="kpis">${kpis}</section>
  <section class="main"><article class="card"><div class="card-head"><div><h2>重点关注 / FOCUS LIST</h2><p>综合成绩、作业、表现与课堂参与，按严重度排序</p></div><span class="badge">${data.attentions.length} 人</span></div><div class="attn-list">${focus}</div></article><article class="card"><div class="card-head"><div><h2>学业趋势 / TREND</h2><p>${esc(data.examName || "暂无考试")} · 最近四次</p></div><span class="badge">${data.hasExam ? esc(data.examDate) : "暂无"}</span></div>${data.hasExam ? trendSvg(data, 380, 150, 150, 70, 356, 24, 108, true) : empty("本区间暂无考试成绩。")}<div class="legend">${data.trendSeries.map((s) => `<span><i style="background:${s.color}"></i>${esc(s.name)}</span>`).join("")}</div><div class="dist">${dist}</div></article></section>
  <section class="honors">${honors}</section>
  <section class="card ledger"><div class="card-head"><div><h2>学生明细 / STUDENT LEDGER</h2><p>前 ${Math.min(10, data.studentRows.length)} 人 · 完整名单在应用内查看</p></div><span class="badge">${esc(data.range.label)}</span></div><table><thead><tr><th>姓名</th><th class="num">总分</th><th class="num">较上次</th><th class="num">作业</th><th class="num">表扬</th><th class="num">待改进</th><th class="num">参与</th><th>关注</th></tr></thead><tbody>${rows || `<tr><td colspan="8">${empty("本班暂无学生记录。")}</td></tr>`}</tbody></table></section>
  <section class="runbook">${runbook}</section>
  <footer class="foot"><span><b>数据来源：</b>aprilio 本机记录 · 成绩 / 表现 / 作业 / 课堂</span><span>仅教师本人可见 · 深色版适合屏幕查看</span></footer>
</main>`;
  return wrap(darkCss, body);
}

/* ------------------------------------------------------------------ */
/* 对外版静态插画（无学生照片，保证导出稳定）                             */
/* ------------------------------------------------------------------ */

const MAGAZINE_HERO = `<svg class="hero-art" viewBox="0 0 880 440" preserveAspectRatio="xMidYMid slice" aria-hidden="true"><defs><linearGradient id="sky" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#f4ddba"/><stop offset="55%" stop-color="#e2b184"/><stop offset="100%" stop-color="#c07a52"/></linearGradient><linearGradient id="floor" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#c9895e"/><stop offset="100%" stop-color="#9b5e3e"/></linearGradient><linearGradient id="window" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#fff9e9"/><stop offset="100%" stop-color="#f6e3bd"/></linearGradient></defs><rect width="880" height="440" fill="url(#sky)"/><circle cx="700" cy="96" r="66" fill="#f8d88f" opacity="0.78"/><circle cx="700" cy="96" r="94" fill="#f8d88f" opacity="0.12"/><rect x="76" y="76" width="322" height="224" rx="10" fill="url(#window)" opacity="0.9"/><g stroke="#a87352" stroke-width="7" opacity="0.55"><line x1="76" y1="188" x2="398" y2="188"/><line x1="237" y1="76" x2="237" y2="300"/></g><path d="M0 342 C 160 316, 300 356, 440 336 C 590 314, 720 350, 880 328 L 880 440 L 0 440 Z" fill="url(#floor)"/><g opacity="0.95"><rect x="122" y="304" width="174" height="14" rx="3" fill="#b46b45"/><rect x="136" y="318" width="10" height="58" rx="2" fill="#8f5238"/><rect x="272" y="318" width="10" height="58" rx="2" fill="#8f5238"/><rect x="152" y="282" width="52" height="20" rx="2" fill="#2f5d50"/><rect x="208" y="286" width="38" height="16" rx="2" fill="#d9a441"/><rect x="252" y="280" width="24" height="22" rx="2" fill="#c4633f"/></g><g opacity="0.95"><rect x="548" y="316" width="182" height="14" rx="3" fill="#a9613f"/><rect x="562" y="330" width="10" height="52" rx="2" fill="#7f4b35"/><rect x="704" y="330" width="10" height="52" rx="2" fill="#7f4b35"/><rect x="578" y="294" width="42" height="20" rx="2" fill="#e3c187"/><rect x="624" y="298" width="54" height="16" rx="2" fill="#2f5d50"/></g><g opacity="0.9"><path d="M424 404 C 424 368, 444 350, 460 342 C 476 350, 496 368, 496 404 Z" fill="#4f7a5a"/><rect x="452" y="362" width="8" height="50" rx="3" fill="#3d5f47"/><path d="M460 360 C 432 334, 438 308, 460 296 C 482 308, 488 334, 460 360 Z" fill="#5d8a66"/><path d="M460 360 C 438 346, 428 326, 436 312 C 456 316, 464 338, 460 360 Z" fill="#76a07b" opacity="0.8"/><path d="M460 360 C 482 346, 492 326, 484 312 C 464 316, 456 338, 460 360 Z" fill="#76a07b" opacity="0.8"/></g><g opacity="0.5" stroke="#fff7e6" stroke-width="2" fill="none"><path d="M110 58 C 150 42, 192 50, 220 38"/><path d="M816 178 C 790 196, 772 220, 764 246"/></g></svg>`;

const BOOK_ART = `<svg class="photo-art" viewBox="0 0 240 138" aria-hidden="true"><rect width="240" height="138" fill="#efe4d1"/><rect x="26" y="20" width="188" height="100" rx="4" fill="#d9c5a5"/><rect x="36" y="30" width="168" height="80" fill="#f8f1e3"/><g><rect x="46" y="46" width="12" height="50" fill="#2f5d50"/><rect x="60" y="54" width="10" height="42" fill="#c4633f"/><rect x="72" y="42" width="14" height="54" fill="#d9a441"/><rect x="88" y="58" width="9" height="38" fill="#6f8f7a"/><rect x="99" y="48" width="13" height="48" fill="#b46b45"/><rect x="114" y="56" width="10" height="40" fill="#2f5d50"/><rect x="126" y="44" width="12" height="52" fill="#d9a441"/><rect x="140" y="52" width="11" height="44" fill="#c4633f"/><rect x="153" y="60" width="9" height="36" fill="#6f8f7a"/><rect x="164" y="46" width="13" height="50" fill="#2f5d50"/><rect x="179" y="56" width="10" height="40" fill="#b46b45"/></g><rect x="36" y="98" width="168" height="12" fill="#c9b18e"/></svg>`;

const LAB_ART = `<svg class="photo-art" viewBox="0 0 240 138" aria-hidden="true"><rect width="240" height="138" fill="#e7eee6"/><rect x="22" y="102" width="196" height="18" rx="2" fill="#b9c9b5"/><g><path d="M74 104 L86 52 L98 104 Z" fill="#cfe3ea" stroke="#7fa3ab" stroke-width="2"/><path d="M86 92 L98 52 L110 92 Z" fill="#b9d9e4" stroke="#7fa3ab" stroke-width="2" opacity="0.85"/><rect x="76" y="98" width="56" height="10" rx="3" fill="#d9a441"/><circle cx="154" cy="76" r="18" fill="#f0c7a8" stroke="#c4633f" stroke-width="2"/><circle cx="176" cy="88" r="12" fill="#d9e8d6" stroke="#6f8f7a" stroke-width="2"/><circle cx="166" cy="42" r="5" fill="#fff" opacity="0.8"/><circle cx="148" cy="34" r="3" fill="#fff" opacity="0.7"/><circle cx="184" cy="30" r="4" fill="#fff" opacity="0.7"/></g></svg>`;

const PLAY_ART = `<svg class="photo-art" viewBox="0 0 240 138" aria-hidden="true"><rect width="240" height="138" fill="#f4e3c6"/><circle cx="188" cy="34" r="22" fill="#f0c26d"/><path d="M0 108 C 40 92, 84 112, 124 98 C 164 84, 204 104, 240 92 L 240 138 L 0 138 Z" fill="#9fbd8f"/><path d="M36 118 C 56 96, 76 88, 94 84" stroke="#7f9a70" stroke-width="8" fill="none" stroke-linecap="round"/><path d="M94 84 L132 108 M94 84 L74 112" stroke="#c4633f" stroke-width="5" stroke-linecap="round"/><circle cx="134" cy="110" r="7" fill="#2f5d50"/><circle cx="74" cy="114" r="7" fill="#2f5d50"/><path d="M160 118 C 176 96, 190 88, 204 84" stroke="#7f9a70" stroke-width="7" fill="none" stroke-linecap="round"/></svg>`;

const PHOTO_ARTS = [BOOK_ART, LAB_ART, PLAY_ART];

interface ExternalGoal {
  title: string;
  body: string;
}

function externalGoals(data: ClassReportData): ExternalGoal[] {
  const goals: ExternalGoal[] = [];
  if (data.participationRate < 0.9) {
    goals.push({
      title: "在课堂上说出自己的想法",
      body: "不急着答对，先愿意举手；听完别人再补充。",
    });
  }
  if (data.homeworkOnTimeRate !== null && data.homeworkOnTimeRate < 0.95) {
    goals.push({
      title: "把作业变成每天的小习惯",
      body: "先整理书桌再开始，完成后自己检查一遍。",
    });
  }
  if (data.attendanceRate !== null && data.attendanceRate < 0.95) {
    goals.push({
      title: "准时到校，从容开始一天",
      body: "早一点出门，给自己留出晨读和准备的时间。",
    });
  }
  goals.push(
    { title: "每天课间先整理桌面", body: "从一件小事开始，让教室保持清爽。" },
    { title: "小组合作完成一次分享", body: "每个人都要说出自己的一个发现。" },
    { title: "试着向同学提一个好问题", body: "好奇不是打断，而是认真听完之后的追问。" }
  );
  return goals.slice(0, 3);
}

/* ------------------------------------------------------------------ */
/* D · 班级画报                                                         */
/* ------------------------------------------------------------------ */

function magazine(data: ClassReportData): string {
  const attendance = metricByKey(data, "attendance");
  const homework = metricByKey(data, "homework");
  const participation = metricByKey(data, "participation");
  const photos = data.moments
    .slice(0, 3)
    .map(
      (m, index) => `<figure>${PHOTO_ARTS[index] ?? BOOK_ART}<figcaption><b>${esc(redact(m.title, data))}</b><span>${esc(redact(m.caption, data))}</span></figcaption></figure>`
    )
    .join("");
  const done = data.completed
    .slice(0, 4)
    .map((item) => `<div class="done-item"><span class="check">✓</span><span>${esc(redact(item, data))}</span></div>`)
    .join("");
  const goals = externalGoals(data)
    .map(
      (s, index) => `<div class="goal"><div class="goal-num">${String(index + 1).padStart(2, "0")}</div><b>${esc(s.title)}</b><p>${esc(s.body)}</p></div>`
    )
    .join("");
  const intro = `${data.className}在这一${data.weekLabel.startsWith("第") ? "周" : "段时间"}一起完成了 ${data.completed.length} 件班级小事。比结果更珍贵的，是孩子们开始愿意一起把事情做好。`;
  const body = `<main class="paper">
  <header class="hero">${MAGAZINE_HERO}<div class="issue"><b>${esc(data.weekLabel)}</b>${esc(data.semester)}<br />${esc(data.range.label)}</div><div class="hero-content"><div class="kicker">${esc(data.className)} · 班级周报</div><h1>${data.weekLabel.startsWith("第") ? `我们班的${esc(data.weekLabel)}` : "我们的班级周报"}</h1><p class="hero-sub">${data.studentCount} 个孩子，一起把普通的一周过得有声有色。${esc(data.keywords.join("、"))}，都在这一周里悄悄发生。</p></div></header>
  <section class="intro"><p>${esc(intro)}</p><div class="keywords"><div class="keywords-label">THIS WEEK'S KEYWORDS</div><div class="keyword-row">${data.keywords.map((k) => `<span class="keyword">${esc(k)}</span>`).join("")}</div></div></section>
  <section class="stats"><div class="stat"><div class="stat-label">班级人数</div><div class="stat-value">${data.studentCount}<small>人</small></div><div class="stat-note">男生 ${data.maleCount} · 女生 ${data.femaleCount}</div></div><div class="stat"><div class="stat-label">出勤率</div><div class="stat-value">${esc(attendance.value)}${attendance.unit ? `<small>${esc(attendance.unit)}</small>` : ""}</div><div class="stat-note">${esc(attendance.note)}</div></div><div class="stat"><div class="stat-label">作业按时率</div><div class="stat-value">${esc(homework.value)}${homework.unit ? `<small>${esc(homework.unit)}</small>` : ""}</div><div class="stat-note">${esc(homework.note)}</div></div><div class="stat"><div class="stat-label">课堂参与面</div><div class="stat-value">${esc(participation.value)}${participation.unit ? `<small>${esc(participation.unit)}</small>` : ""}</div><div class="stat-note">${esc(participation.note)}</div></div></section>
  <section class="section"><div class="section-head"><h2>班级闪光时刻</h2><span>MOMENTS OF THE WEEK</span></div><div class="photos">${photos}</div></section>
  <section class="section"><div class="section-head"><h2>我们一起完成</h2><span>WE DID IT TOGETHER</span></div><div class="done-grid">${done}</div></section>
  <section class="quote"><h3>老师想说</h3><p>${esc(data.teacherMessage)}</p><span>${esc(data.teacherName)} · ${esc(data.className)}</span></section>
  <section class="goals">${goals}</section>
  <footer class="foot"><span><b>${esc(data.className)} · 班级周报</b> · ${esc(data.weekLabel)}</span><span>仅展示班级集体信息 · 不含学生个人成绩与排名</span></footer>
</main>`;
  return wrap(magazineCss, body);
}

/* ------------------------------------------------------------------ */
/* E · 校园海报                                                         */
/* ------------------------------------------------------------------ */

function poster(data: ClassReportData): string {
  const attendance = metricByKey(data, "attendance");
  const homework = metricByKey(data, "homework");
  const participation = metricByKey(data, "participation");
  const match = /第\s*(\d+)\s*周/.exec(data.weekLabel);
  const week = match?.[1] ?? "周";
  const photos = data.moments
    .slice(0, 3)
    .map(
      (m, index) => `<div class="polaroid">${PHOTO_ARTS[index] ?? BOOK_ART}<b>${esc(redact(m.title, data))}</b><span>${esc(redact(m.caption, data))}</span></div>`
    )
    .join("");
  const done = data.completed
    .slice(0, 4)
    .map((item) => `<div class="done-item"><span class="check">✓</span><span>${esc(redact(item, data))}</span></div>`)
    .join("");
  const goals = externalGoals(data)
    .map(
      (s, index) => `<div class="goal"><div class="goal-num">0${index + 1}</div><b>${esc(s.title)}</b><p>${esc(s.body)}</p></div>`
    )
    .join("");
  const body = `<main class="paper">
  <header class="hero"><div class="hero-left"><div class="topline"><span>APRILIO · CLASS WEEKLY</span><b>${esc(data.semester)}</b></div><div class="week">${esc(week)}</div><div class="week-label">${esc(data.weekLabel)} · ${esc(data.className)}</div><p>${esc(data.range.label)}。${data.studentCount} 个孩子一起完成的一${data.weekLabel.startsWith("第") ? "周" : "段"}：有记录，有合作，也有一点点进步。</p></div><div class="hero-right"><div class="class-mark">${esc(data.className)}</div><div><div class="kids">${data.studentCount}<span>个孩子，一起完成的一${data.weekLabel.startsWith("第") ? "周" : "段"}</span></div></div><p>本周班级周报 · 只记录集体，不排名个人。</p></div></header>
  <section class="title"><h1>把普通的一${data.weekLabel.startsWith("第") ? "周" : "段"}，<br />过得<mark>有声有色</mark>。</h1><p>这一${data.weekLabel.startsWith("第") ? "周" : "段"}，我们一起完成了 ${data.completed.length} 件班级小事。</p></section>
  <section class="stats"><div class="stat"><div class="stat-label">班级人数</div><div class="stat-value">${data.studentCount}<small>人</small></div><div class="stat-note">男生 ${data.maleCount} · 女生 ${data.femaleCount}</div></div><div class="stat"><div class="stat-label">出勤率</div><div class="stat-value">${esc(attendance.value)}${attendance.unit ? `<small>${esc(attendance.unit)}</small>` : ""}</div><div class="stat-note">${esc(attendance.note)}</div></div><div class="stat"><div class="stat-label">作业按时率</div><div class="stat-value">${esc(homework.value)}${homework.unit ? `<small>${esc(homework.unit)}</small>` : ""}</div><div class="stat-note">${esc(homework.note)}</div></div><div class="stat"><div class="stat-label">课堂参与面</div><div class="stat-value">${esc(participation.value)}${participation.unit ? `<small>${esc(participation.unit)}</small>` : ""}</div><div class="stat-note">${esc(participation.note)}</div></div></section>
  <section class="keywords"><span>THIS WEEK</span>${data.keywords.map((k) => `<span class="keyword">${esc(k)}</span>`).join("")}</section>
  <section class="photos">${photos}</section>
  <section class="done"><h2>我们一起完成</h2><div class="done-grid">${done}</div></section>
  <section class="quote"><h3>老师想说</h3><p>${esc(data.teacherMessage)}</p><span>${esc(data.teacherName)} · ${esc(data.className)}</span></section>
  <section class="goals"><h2>下周小目标</h2><div class="goal-grid">${goals}</div></section>
  <footer class="foot"><span><b>${esc(data.className)} · 班级周报</b> · ${esc(data.weekLabel)}</span><span>仅展示班级集体信息 · 不含个人成绩与排名</span></footer>
</main>`;
  return wrap(posterCss, body);
}

/* ------------------------------------------------------------------ */
/* F · 致家长的一封信                                                   */
/* ------------------------------------------------------------------ */

function letter(data: ClassReportData): string {
  const attendance = metricByKey(data, "attendance");
  const homework = metricByKey(data, "homework");
  const participation = metricByKey(data, "participation");
  const moments = data.moments
    .slice(0, 3)
    .map(
      (m, index) => `<div class="moment"><div class="moment-icon">${index === 0 ? `<svg viewBox="0 0 16 16" fill="none"><path d="M3.2 2.8h9.6v10.4H3.2z" stroke="currentColor" stroke-width="1.2"/><path d="M5.2 5.6h5.6M5.2 8h5.6M5.2 10.4h3.4" stroke="currentColor" stroke-width="1.2" stroke-linecap="round"/></svg>` : index === 1 ? `<svg viewBox="0 0 16 16" fill="none"><path d="M4.2 2.4h7.6v11.2H4.2z" stroke="currentColor" stroke-width="1.2"/><path d="M5.8 5.2h4.4M5.8 8h4.4M5.8 10.8h2.6" stroke="currentColor" stroke-width="1.2" stroke-linecap="round"/></svg>` : `<svg viewBox="0 0 16 16" fill="none"><path d="M5.2 2.8v5.4a2.8 2.8 0 0 0 5.6 0V2.8" stroke="currentColor" stroke-width="1.2"/><path d="M5.2 2.8h5.6M6.8 13.2h2.4" stroke="currentColor" stroke-width="1.2" stroke-linecap="round"/></svg>`}</div><b>${esc(redact(m.title, data))}</b><p>${esc(redact(m.caption, data))}</p></div>`
    )
    .join("");
  const goalItems = externalGoals(data);
  const goals = goalItems
    .map(
      (s) => `<div class="goal"><span class="goal-dot"></span><div><b>${esc(s.title)}</b><p>${esc(s.body)}</p></div></div>`
    )
    .join("");
  const completedText = data.completed.slice(0, 3).map((item) => redact(item, data)).join("、");
  const body = `<main class="paper">
  <header class="head"><div class="head-left"><b>${esc(data.className)} · 班级周报</b>A LETTER TO PARENTS</div><div class="head-right"><b>${esc(data.weekLabel)}</b>${esc(data.generatedAt.slice(0, 10))}</div></header>
  <h1>这一${data.weekLabel.startsWith("第") ? "周" : "段"}，<br />我们一起走过</h1><p class="subtitle">写给家长朋友们的一封信</p><div class="rule"></div>
  <section class="letter"><p class="salutation">亲爱的家长朋友们：</p><p class="body-first">展信好。这一${data.weekLabel.startsWith("第") ? "周" : "段"}，班级里发生了很多普通但值得记住的小事。${completedText ? `我们一起做了这些小事：${completedText}。` : "我们一起完成了本周的日常记录。"}孩子们在练习中学会了复盘，在整理中学会了分享，在课堂里学会了认真听完别人的想法。</p><p>这一${data.weekLabel.startsWith("第") ? "周" : "段"}，全班 ${data.studentCount} 名孩子，出勤率 ${esc(attendance.value)}${esc(attendance.unit)}，作业按时率 ${esc(homework.value)}${esc(homework.unit)}，课堂参与面 ${esc(participation.value)}${esc(participation.unit)}。数字只是线索，不是结论。我们更在意的是，孩子有没有在某一刻真正投入，有没有愿意再试一次，有没有学会和同伴一起把事情做完。</p><p>下一${data.weekLabel.startsWith("第") ? "周" : "段"}，我们会把节奏放慢一点：${goalItems.map((s) => s.title).join("；")}。如果您在家发现孩子对某一件事特别有兴趣，欢迎告诉我们，我们会试着把它带进班级。</p></section>
  <section class="stats"><div class="stat"><div class="stat-label">班级人数</div><div class="stat-value">${data.studentCount}<small>人</small></div><div class="stat-note">男生 ${data.maleCount} · 女生 ${data.femaleCount}</div></div><div class="stat"><div class="stat-label">出勤率</div><div class="stat-value">${esc(attendance.value)}${attendance.unit ? `<small>${esc(attendance.unit)}</small>` : ""}</div><div class="stat-note">${esc(attendance.note)}</div></div><div class="stat"><div class="stat-label">作业按时率</div><div class="stat-value">${esc(homework.value)}${homework.unit ? `<small>${esc(homework.unit)}</small>` : ""}</div><div class="stat-note">${esc(homework.note)}</div></div><div class="stat"><div class="stat-label">课堂参与面</div><div class="stat-value">${esc(participation.value)}${participation.unit ? `<small>${esc(participation.unit)}</small>` : ""}</div><div class="stat-note">${esc(participation.note)}</div></div></section>
  <section class="section"><div class="section-head"><h2>班级闪光时刻</h2><span>MOMENTS</span></div><div class="moments">${moments}</div></section>
  <section class="quote"><h3>老师想说</h3><p>${esc(data.teacherMessage)}</p></section>
  <section class="section"><div class="section-head"><h2>下一${data.weekLabel.startsWith("第") ? "周" : "段"}小目标</h2><span>NEXT</span></div><div class="goals">${goals}</div></section>
  <div class="sign">${esc(data.teacherName)}<span>${esc(data.className)} · ${esc(data.generatedAt.slice(0, 10))}</span></div>
  <footer class="foot"><span><b>${esc(data.className)} · 班级周报</b> · ${esc(data.weekLabel)}</span><span>仅展示班级集体信息 · 不含学生个人成绩与排名</span></footer>
</main>`;
  return wrap(letterCss, body);
}

/* ------------------------------------------------------------------ */

const RENDERERS: Record<ClassReportStyle, (data: ClassReportData) => string> = {
  workbench,
  journal,
  dark,
  magazine,
  poster,
  letter,
};

export const CLASS_REPORT_STYLES: {
  key: ClassReportStyle;
  mode: "internal" | "external";
  label: string;
  short: string;
  width: number;
}[] = [
  { key: "workbench", mode: "internal", label: "数据工作台", short: "工作台", width: 1020 },
  { key: "journal", mode: "internal", label: "班主任手账", short: "手账", width: 920 },
  { key: "dark", mode: "internal", label: "深色指挥舱", short: "指挥舱", width: 1080 },
  { key: "magazine", mode: "external", label: "班级画报", short: "画报", width: 880 },
  { key: "poster", mode: "external", label: "校园海报", short: "海报", width: 880 },
  { key: "letter", mode: "external", label: "致家长的一封信", short: "信笺", width: 820 },
];

export function buildClassReportHtml(data: ClassReportData, style: ClassReportStyle): string {
  return RENDERERS[style](data);
}

export function classReportStyleWidth(style: ClassReportStyle): number {
  return CLASS_REPORT_STYLES.find((s) => s.key === style)?.width ?? 880;
}
