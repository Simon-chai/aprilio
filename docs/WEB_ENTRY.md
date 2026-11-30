# Web 入口 · 账号 · 云同步

同一份前端产物跑在三种运行时；数据默认只存本机。设计全过程见
[spec](superpowers/specs/2026-11-26-user-account-web-entry-sync-design.md)，
服务端说明见 [server/README.md](../server/README.md)。

## 三种运行时

| 运行时 | 判定 | 数据落点 | 登录 |
| --- | --- | --- | --- |
| `tauri` | `__TAURI_INTERNALS__ in window` | 本机 SQLite + `appLocalDataDir/photos` | 可选（仅为一键上传） |
| `web` | 构建期 `VITE_APRILIO_TARGET=web` | SQLite-WASM + OPFS | **必须**，未登录只见登录页 |
| `memory` | 其余（`npm run dev` / vitest） | 内存库，刷新即丢 | 无 |

判定实现在 `src/lib/runtime.ts`。**不要用「有没有 token」判断运行时**：
token 会过期、会被清除，用它决定存储通道会导致用户以为数据丢了。

## 构建与部署

```bash
npm run dev        # 桌面开发（Tauri 外壳或浏览器演示态）
npm run build      # 桌面安装包前端（sql.js 被换成 stub，零体积增量）
npm run dev:web    # 本地调 Web 入口（需要先起 server/）
npm run build:web  # 产出 dist-web/，部署到静态站点
```

`.env.web` 里的 `VITE_APRILIO_SERVER_URL` 指向账号服务；部署后改成真实域名并配 HTTPS。

## 桌面端零退化（硬约束）

- 桌面端**不强制登录**，全部既有功能离线可用；
- 新增能力一律「未登录静默降级」：AI 在桌面端仍走本机 Rust，云同步只在点击时发生；
- `vite.config.ts` 在非 web 构建把 `./web-sqlite` alias 到 stub，`dist/` 不含 sql-wasm
  （已用 `WASM_FILES=0` 验证，守住 10MB 安装包硬约束）。

## 本地存储（Web）

- `src/lib/db/core.ts` 内部 `isTauri()` 的语义是「是否存在 SQL 通道」，
  web 与 tauri 都走 SQL，16 个域模块零改动；
- `src/lib/db/web-sqlite.ts` 用 sql.js 实现 `execute` / `select`，
  写入后 300ms 防抖导出整库到 OPFS，`pagehide` / `visibilitychange` 强制刷盘；
- `src/lib/db/sql-split.ts` 负责多语句切分与扁平参数分配（sql.js 只执行第一条语句）；
- 已知限制：**多标签页会互相覆盖快照**，请只保留一个标签页。

## 账号

- 客户端：`src/lib/auth/client.ts`（纯 fetch）、`store.ts`（token 存 localStorage，
  与业务数据解耦）、`src/views/LoginView.vue`；
- 门禁：`src/router/index.ts` 的 `beforeEach`，只有 `requiresLogin()` 为真才拦截；
- 服务端：`server/src/auth/`，接口与流程见 server README。

## AI 代理

- 桌面端不变：`tauriLlm` → Rust rig-core，密钥只在本机；
- Web 端：`serverLlm` → `POST /api/v1/ai/chat`，浏览器不持有任何供应商密钥；
- 供应商选择由 `src/agent/providers/index.ts` 按运行时统一分派。

## 云同步扩展点

| 层 | 位置 | 说明 |
| --- | --- | --- |
| 目标抽象 | `src/lib/sync/provider.ts` | `SyncTarget`（upload / download / remove / manifest），后续加 WebDAV / S3 只加实现 |
| 编排 | `src/lib/sync/index.ts` | `uploadAllToCloud()`、`syncStatus()` |
| 本地簿记 | `src/lib/db/sync.ts` | `sync_queue`（失败重试）与 `sync_state`（上次上传时间），v10 迁移 |
| 服务端 | `server/src/sync/routes.rs` | manifest / 上传 / 下载 / 软删，按 sha256 幂等 |

本期是「本机 → 云端」单向可用路径；双向增量同步预留了 `cursor` 与 `sync_devices` 表。
