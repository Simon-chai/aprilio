# 项目规则（AGENTS.md）

开发约定入口。**本文件只放全局约定与文档索引**；专题规则写到 `docs/` 下对应文档，写完在下方索引登记一行，避免本文件无限膨胀。

## 全局约定

- 语言：代码注释、提交信息、面向用户的文案用中文
- 技术栈与目录结构见 [README.md](README.md)
- 改动后必跑：`npm run typecheck` → `npm test`；动了 Rust 再跑 `cargo check --manifest-path src-tauri/Cargo.toml`
- 兼容性：自 v1.0.0（第一版发版，2026-09-27）起，改动必须**往前兼容**（数据库结构 / 本机存储格式 / 导入导出格式 / Agent 工具参数语义）；破坏性变更须提供迁移或兼容读取，并登记到 [docs/RELEASES.md](docs/RELEASES.md)

## 规则索引

| 主题 | 文档 | 概要 |
| --- | --- | --- |
| AI 研发 SOP | [docs/AI_DEVELOPMENT_SOP.md](docs/AI_DEVELOPMENT_SOP.md) | 需求澄清→Spec→TDD→架构约束→验证门禁的作业流程与意图防退化评测 |
| 系统提示词 | [docs/PROMPT_MANAGEMENT.md](docs/PROMPT_MANAGEMENT.md) | 全部 AI 系统提示词按「分组→模块」统一管理：`*.prompt.ts` 放文件即接入、占位符变量、本机覆盖值与恢复默认、零覆盖时行为与硬编码逐字一致 |
| 成绩导入 | [docs/SCORE_IMPORT.md](docs/SCORE_IMPORT.md) | 考试批次（考试名+时间）与成绩落库、成绩单智能识别、花名册入口分流 |
| 花名册导入 | [docs/ROSTER_IMPORT.md](docs/ROSTER_IMPORT.md) | 智能姓名列与字段映射、双行分组表头与多监护人、未命名批次自动分班与 AI 按文件名识别班级 |
| 发版记录 | [docs/RELEASES.md](docs/RELEASES.md) | v1.0.0 起往前兼容的兼容性总则、各版本发版台账与破坏性变更登记 |
| 学期化班级管理 | [docs/SEMESTER_MANAGEMENT.md](docs/SEMESTER_MANAGEMENT.md) | 学生按学期组织（成绩/表现/作业/学期评语，按日期推导）、班级归档与历史班、AI 优先无 AI 可手工 |
| 课程表 | [docs/TIMETABLE.md](docs/TIMETABLE.md) | 班级全科课表（万年历 + 备忘 + 网格编辑）与按科目聚合的我的课表（不绑教师名）：学期推导、首页今日课程、Agent 问课 |
| Agent | [docs/AGENT.md](docs/AGENT.md) | 自主 Agent 框架分层、工具扩展步骤、应用界面注册表 |
| Agent 技术栈 | [docs/AGENT_FRAMEWORK_EVALUATION.md](docs/AGENT_FRAMEWORK_EVALUATION.md) | Rig + rmcp 双轨方案、能力清单 manifest、迁移路线 |
| 日志 | [docs/LOGGING.md](docs/LOGGING.md) | 日志文件位置、记录点清单、新增日志写法、排查流程 |
| 多模型自动切换 | [docs/MODEL_FAILOVER.md](docs/MODEL_FAILOVER.md) | 当前方案失败自动改试其它已配置方案、成功后持久切换、失败方案冷却 5 分钟后恢复、超时闸门 |
| 背景图库 | [docs/BACKGROUNDS.md](docs/BACKGROUNDS.md) | 首页大图/头像/课表背景：本地上传 + URL 缓存到本地、本地索引与切换、清理时机 |
| 设计系统 | [docs/DESIGN_SYSTEM.md](docs/DESIGN_SYSTEM.md) | 颜色/字号/圆角/阴影 token、组件规范、交互基建唯一模式（弹层/确认/反馈/图标）与 design-token-guard 防退化门禁；token 唯一事实源为 `src/style.css` 的 `@theme`（图表色例外：`lib/chart-palette.ts`） |
| 评价报告 | [docs/EVAL_REPORT.md](docs/EVAL_REPORT.md) | 作业台账（P2先行）+评价报告（P1随后）：区间聚合、AI双输出、存档打印 |
| 家校沟通总结 | [docs/PARENT_SUMMARY.md](docs/PARENT_SUMMARY.md) | 按时段评价生成给家长的表现总结：单生在学生档案「家校沟通」页签（聊天式个性化重写），批量在班级层对话框，应用即写入学期评语，Agent 可自然语言发起 |
| 桌面宠物 | [docs/DESKTOP_PET.md](docs/DESKTOP_PET.md) | 自定义宠物接入：宠物包规范、PetRuntime 适配器、Agent 事件桥、素材准备（矢量分层/分层贴图/序列帧/Live2D）、形象调试工作流 |
| 课堂模式 | [docs/CLASSROOM.md](docs/CLASSROOM.md) | 节课 = 会话容器 × 可组合活动 × 统一事件流：v9 四表（槽位幂等）、活动放文件即接入与 kind 契约、档案双写透传、崩溃重放恢复、Agent lessons 实体与开/下课动作 |
| 评价卡片 | [docs/EVAL_CARD.md](docs/EVAL_CARD.md) | 学生档案一键生成图文评价卡片并导出 PNG：周期聚合（成绩/表扬/作业）、学生姓名水印、foreignObject 零依赖转图、演示态退化为浏览器下载 |
| 数据层 | [docs/DATA_LAYER.md](docs/DATA_LAYER.md) | db.ts 门面 + src/lib/db/ 按域拆分：模块清单、多表写必须走 executeBatch（sqlx 连接池下跨 execute 事务无效）、三通道（桌面 SQLite / Web SQLite-WASM+OPFS / 内存）等价性口径 |
| Web 入口与账号 | [docs/WEB_ENTRY.md](docs/WEB_ENTRY.md) | 三种运行时判定、Web 端强制登录门禁、SQLite-WASM+OPFS 本地存储、AI 服务端代理、云同步扩展点；桌面端免登录且零体积增量 |

## 新增规则的拆分原则

- 只有 1~2 条、所有场景通用 → 直接写进上面的「全局约定」
- 某个领域（日志、UI、数据库迁移、AI……）成体系的规则 → 新建 `docs/<TOPIC>.md` 并登记索引
- 索引表保持按主题字母序 / 加入顺序排列即可，每行一句话概要
