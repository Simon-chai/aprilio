# aprilio

本地运行的学生信息档案与图片记录桌面应用。Tauri 2 + Vue 3 + TypeScript + Tailwind v4，数据全部存在本机 SQLite，不联网。

## 技术栈

| 层 | 选型 |
| --- | --- |
| 外壳 | Tauri 2（Rust） |
| 前端 | Vue 3 `<script setup>` + TypeScript + Vite 6 |
| 样式 | Tailwind v4（`@tailwindcss/vite`，token 写在 `src/style.css` 的 `@theme` 里） |
| 数据库 | SQLite（`tauri-plugin-sql`，启动时自动跑迁移） |
| 图片 | 存在 `<appLocalDataDir>/photos/`，数据库只记文件名 |
| Web 入口 | 同一份前端产物 + SQLite-WASM（sql.js）+ OPFS；账号 / AI 代理 / 云同步见 `server/` |

## 目录结构

```
src/
├── style.css              # Tailwind 入口 + 全部设计 token
├── router/index.ts        # hash 路由
├── types/index.ts         # Student / Photo / Stats
├── lib/
│   ├── db.ts              # 数据访问（Tauri 走 SQLite，浏览器走内存示例数据）
│   ├── photos.ts          # 图片导入 / 删除 / convertFileSrc
│   ├── format.ts          # 日期格式化
│   ├── markdown.ts        # 助手回复的 markdown 渲染（marked + DOMPurify 消毒）
│   ├── roster.ts          # 花名册导入（解析 / 姓名列智能识别 / 批量落库）
│   ├── scores.ts          # 成绩导入（成绩单识别 / 科目列映射 / 考试批次落库）
│   ├── score-analysis.ts  # 成绩分析纯函数（班级统计 / 排名 / 档位 / 趋势，界面与 AI 共用）
│   ├── semester.ts        # 学期化纯函数（学期线性化 / 日期归属学期）
│   ├── comment-ai.ts      # 学期评语 AI 草稿（无 AI 返回 null，手工兜底）
│   ├── parent-summary.ts  # 家校沟通总结：时段聚合纯函数（AI 层见 parent-summary-ai.ts，见 docs/PARENT_SUMMARY.md）
│   └── timetable.ts       # 课程表纯函数（学期推导 / 网格构建 / 我的课表聚合）
├── prompts/               # 系统提示词统一管理（见 docs/PROMPT_MANAGEMENT.md）
│   ├── define.ts          # definePromptModule() 工厂：字段校验 + 归一
│   ├── registry.ts        # modules/*.prompt.ts 扫描装载 + 重复 id fail-fast
│   ├── store.ts           # 本机覆盖值（aprilio.prompts.v1，只存与默认值的差异）
│   ├── resolve.ts         # resolvePrompt()：取「覆盖 ?? 默认」→ 替换占位符
│   ├── contracts.ts       # 与程序共享的常量（字数上限 / JSON 输出结构，叶子模块）
│   └── modules/           # 各 AI 功能一处 *.prompt.ts，放文件即接入
├── components/
│   ├── AppSidebar.vue
│   ├── StudentTable.vue
│   ├── PhotoGrid.vue
│   ├── StudentFormDialog.vue
│   ├── ImportRosterDialog.vue / ImportScoreDialog.vue
│   ├── ExamScorePanel.vue / StudentScorePanel.vue
│   └── ui/                # AppButton / AppInput / AppCard / StatusChip / EmptyState
└── views/                 # ClassesView · ClassDetailView · StudentDetailView · PhotosView · RecycleBinView · PromptsView · SettingsView

src-tauri/
├── src/db.rs              # SQLite 直连（MCP 子进程只读 / RAG 读写）
├── src/photos.rs          # photos_dir / import_photo / delete_photo_file
├── src/roster.rs          # 花名册/成绩单读取（CSV/TSV 文本 + xlsx/xls calamine 解码）
└── src/lib.rs             # 插件与命令注册、SQLite 初始建表迁移（表结构一步到位）

server/                    # 独立服务端（不进安装包）：账号 / AI 代理 / 云同步
├── src/auth/              # 验证码、注册、登录、会话、可插拔邮件发送
├── src/ai/                # 服务端持有密钥的 AI 代理
├── src/sync/              # 云同步接口骨架
└── src/db/                # SQLite（WAL）+ 版本化迁移

src/lib/
├── runtime.ts             # 三运行时判定（tauri / web / memory）
├── auth/                  # 会话存储 + 账号接口客户端
├── sync/                  # 云同步目标抽象与一键上传编排
└── db/web-sqlite.ts       # Web 端 SQL 通道（sql.js + OPFS）
```

## 数据模型

`students` — 姓名 / 性别 / 出生日期 / 学号（唯一）/ 年级班级 / 身份证号 / 监护人 / 联系电话 / 住址 / 状态 / 备注 / 时间戳

`guardians` — 学生 ID / 姓名 / 电话 / 关系 / 主联系人 / 职业 / 风格标签（JSON）

`photos` — 学生 ID / 文件名 / 说明 / 拍摄日期 / 时间戳

`exams` + `exam_scores` — 考试批次（班级 / 考试名 / 考试时间）与学生 × 科目成绩（数字分或等级文字），
（考试, 学生, 科目）唯一保证导入幂等，成绩自动关联学生档案与班级总览

`timetables` + `timetable_slots` — 班级全科课表（一班一学期一张，格子 = 天 × 节 × 自由文本科目），数据层供「我的课表」页聚合展示；
`calendar_memos` — 班级维度的日历备忘；「我的课表」按 `profile.my_subjects`（任教学科）从各班课表聚合，不落库（见 [docs/TIMETABLE.md](docs/TIMETABLE.md)）

`classes` 扩展 + `student_term_comments` — 学期化班级管理：班级可归档进「历史带过的班」（只读可恢复）；
学期评语每生每学期一条，成绩/表现/作业按日期实时归属学期、学生详情可切换学期回看（见 [docs/SEMESTER_MANAGEMENT.md](docs/SEMESTER_MANAGEMENT.md)）

`recycle_bin` — 回收站：删除的班级 / 学生整体快照（JSON），保留 7 天内可恢复，过期在应用启动或打开回收站时彻底删除（含落盘图片）

## 开发

### 1. 装 Rust（只需一次）

Tauri 的桌面端依赖 Rust 工具链，前端本身不需要。

```bash
# 方式一：winget
winget install Rustlang.Rustup

# 方式二：https://www.rust-lang.org/learn/get-started
```

装完重启终端，确认：

```bash
rustc --version && cargo --version
```

Windows 还需要 **Microsoft C++ 生成工具**（Visual Studio Installer 里勾「使用 C++ 的桌面开发」）。
WebView2 运行时 Windows 11 一般自带。

### 2. 装依赖

```bash
npm install
```

### 3. 跑起来

```bash
# 完整桌面应用
npm run tauri:dev

# 只看前端（浏览器打开 http://localhost:5180）
npm run dev

# Web 入口（浏览器内用 SQLite-WASM + OPFS 真正落盘，需先起 server/）
npm run dev:web
```

`npm run dev`（演示态）下 SQLite 不可用，会自动切到内存示例数据 —— 调样式时很方便。
`dev:web` 是另一条链路：强制登录、数据落浏览器本地库，见 [docs/WEB_ENTRY.md](docs/WEB_ENTRY.md)。

### 3.1 起服务端（可选，Web 入口需要）

```bash
cargo run --manifest-path server/Cargo.toml
```

账号、AI 代理与云同步的接口说明见 [server/README.md](server/README.md)。

### 4. 构建

```bash
npm run tauri:build   # 打包安装包
npm run build         # 只构建前端（dist/，不含 sql.js）
npm run build:web     # 构建 Web 入口（dist-web/，含 SQLite-WASM）
npm run typecheck     # 类型检查
```

## 设计系统

单一强调色 `Action Blue #0066cc`，层级靠底色切换（白 `#ffffff` / 浅灰 `#f5f5f7` / 深色 `#272729`）和 1px 发丝线 `#e0e0e0` 表达。

- 不给卡片、按钮、文字加阴影 —— 全站只有图片和窗口有投影
- 标题负字距（`-0.22 ~ -0.4px`），正文 17px / 行高 1.47
- 胶囊圆角 = 主操作，`18px` = 卡片，`8px` = 缩略图与输入
- 完整 token 与规则见 [docs/DESIGN_SYSTEM.md](docs/DESIGN_SYSTEM.md)，唯一事实源是 `src/style.css` 的 `@theme`

对应的 Ardot 设计稿：fileId `720132402843853`

## 路线图

AI Agent 选型决策与待办清单：[docs/ROADMAP.md](docs/ROADMAP.md)（2026-09 收敛：`rig-core` 内嵌引擎 + `rmcp` MCP 能力出口，技术栈方案见 docs/AGENT_FRAMEWORK_EVALUATION.md）

