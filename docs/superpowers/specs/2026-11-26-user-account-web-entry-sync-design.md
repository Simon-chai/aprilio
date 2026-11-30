# 用户体系 · Web 入口 · 本地存储 · 云同步 设计规范

> 文档状态：设计完成，开工中
> 日期：2026-11-26
> 目标：在不改变桌面端（安装包）使用体验的前提下，新增账号体系与 Web 入口；
> Web 端业务数据仍存本机（SQLite-WASM + OPFS），服务端只承担身份、AI 代理与可选同步。

---

## 1. 背景

现状（见 [DATA_LAYER.md](../../DATA_LAYER.md)、[AGENT.md](../../AGENT.md)）：

- 唯一运行形态是 Tauri 桌面应用；业务数据在 `sqlite:aprilio.db`，图片在
  `<appLocalDataDir>/photos/`，LLM 请求由本机 Rust 进程发出。
- 浏览器态（`npm run dev`）只是**演示态**：`memory-store.ts` 内存库，刷新即丢，
  图片/AI/Excel 导入全部不可用。
- 没有任何服务端、账号、鉴权、云端存储。

要做的四件事：账号体系、Web 入口、Web 端本地持久化、云同步扩展点。

## 2. 目标与非目标

### 目标

1. **账号体系**：邮箱 + 密码注册/登录/登出/重置，表结构简单但可扩展（未来加手机号、
   OAuth、多身份绑定不改主表）。
2. **Web 入口**：同一份前端产物可在浏览器打开；**未登录只能看到登录页**，登录后
   才能在浏览器里使用完整功能。
3. **数据仍存本地**：Web 端用 SQLite-WASM 持久化到 OPFS，与桌面端**同一套域 SQL**，
   不引入第二套数据模型。
4. **桌面端零退化**：安装包依然免登录、离线可用；登录是可选的增强能力。
5. **服务端代理**：AI 密钥不下发浏览器，Web 端经服务端转发。
6. **云同步接口预留**：一键上传文件到云端的接口、表结构、本地队列本期到位，
   真正的双向同步策略后续再补。

### 非目标（明确不做）

- 团队/学校多租户、角色权限、共享班级。
- 桌面端强制登录（会破坏现有体验）。
- 实时协同编辑、冲突自动合并（本期只做「本机 → 云端」的单向可用路径）。
- 邮件服务真实接入（本期只交付可插拔 `MailSender` + 开发态可见码）。
- 把桌面端数据整体迁移到服务端（数据归属仍然是「本机优先」）。

## 3. 分层架构

```
┌──────────────── 桌面端 Tauri ────────────────┐   ┌──────────── Web（浏览器）────────────┐
│ Vue SPA                                       │   │ 同一份 Vue 产物（vite build）         │
│  ├─ db 通道: tauri（sqlx / tauri-plugin-sql）  │   │  ├─ 登录门禁（未登录 → /login）       │
│  ├─ 文件: appLocalDataDir/photos              │   │  ├─ db 通道: sqlite-wasm + OPFS      │
│  ├─ AI: Rust rig 直连（现状不变）              │   │  ├─ 文件: OPFS + IndexedDB 元数据     │
│  └─ 登录（可选）→ 同步                          │   │  ├─ AI: 服务端代理 /api/v1/ai/*      │
└───────────────────┬───────────────────────────┘   └───────────────┬──────────────────────┘
                    │  HTTPS + Bearer token                         │
                    └───────────────────┬───────────────────────────┘
                                        ▼
                        ┌────────── server/（Rust + Axum）──────────┐
                        │ 身份：注册/登录/会话/验证码                 │
                        │ AI 代理：服务端持有密钥，转发并限流          │
                        │ 同步：文件元数据 + 内容存取（本期骨架）       │
                        │ SQLite（WAL）+ 写队列（单写者）              │
                        └───────────────────────────────────────────┘
```

**数据归属**：业务数据永远先写本机。服务端只保存账号、会话、以及用户主动上传的文件。

## 4. 数据模型

### 4.1 服务端表（`server/data/aprilio-server.db`）

参考 Thoughts `knowledge-bank` 的 `users / user_identities / owner_credentials /
email_verification_codes / owner_sessions`，简化为 5 张主表 + 2 张同步表。
主键统一 TEXT（UUID），对外只暴露 `public_id`，避免内部 id 被枚举。

```sql
-- 账号主体
CREATE TABLE users (
  id         TEXT PRIMARY KEY,           -- uuid v4，内部使用
  public_id  TEXT NOT NULL UNIQUE,       -- 对外展示，不可枚举
  status     TEXT NOT NULL DEFAULT 'active', -- active | suspended | deleted
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  deleted_at TEXT
);

-- 身份别名：一个账号可绑定多个身份（邮箱/手机/OAuth），本期只落 email
CREATE TABLE user_identities (
  id           TEXT PRIMARY KEY,
  user_id      TEXT NOT NULL,
  identity_type TEXT NOT NULL,           -- account
  provider     TEXT NOT NULL,            -- email | phone | oauth:<name>
  subject      TEXT NOT NULL,            -- 归一化后的邮箱等
  is_primary   INTEGER NOT NULL DEFAULT 0,
  status       INTEGER NOT NULL DEFAULT 1,
  superseded_by TEXT,
  last_seen_at TEXT,
  created_at   TEXT NOT NULL,
  updated_at   TEXT NOT NULL,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);
-- 同一 provider+subject 只允许一条活跃身份
CREATE UNIQUE INDEX uq_identity_active
  ON user_identities(provider, subject) WHERE status = 1;

-- 密码凭证：匿名账号没有这一行，「有没有密码」即「是不是完整账号」的判据
CREATE TABLE user_credentials (
  user_id       TEXT PRIMARY KEY,
  password_hash TEXT NOT NULL,           -- scrypt$n=16384,r=8,p=1$salt$digest
  algorithm     TEXT NOT NULL DEFAULT 'scrypt',
  updated_at    TEXT NOT NULL,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

-- 一次性验证码：秘密只存 sha256
CREATE TABLE email_verification_codes (
  id            TEXT PRIMARY KEY,
  email         TEXT NOT NULL,
  purpose       TEXT NOT NULL,           -- register | reset_password
  code_hash     TEXT NOT NULL,
  status        TEXT NOT NULL DEFAULT 'pending', -- pending | consumed | expired
  attempt_count INTEGER NOT NULL DEFAULT 0,
  max_attempts  INTEGER NOT NULL DEFAULT 5,
  expires_at    TEXT NOT NULL,
  consumed_at   TEXT,
  client_ip     TEXT,
  user_agent    TEXT,
  created_at    TEXT NOT NULL
);
CREATE INDEX idx_codes_lookup ON email_verification_codes(email, purpose, created_at);
CREATE UNIQUE INDEX uq_codes_pending
  ON email_verification_codes(email, purpose) WHERE status = 'pending';

-- 会话票：明文只在签发响应出现一次，落库只有 sha256 + 展示前缀
CREATE TABLE user_sessions (
  id             TEXT PRIMARY KEY,
  user_id        TEXT NOT NULL,
  identity_id    TEXT NOT NULL,
  token_hash     TEXT NOT NULL UNIQUE,
  token_prefix   TEXT NOT NULL,
  device_label   TEXT,
  platform       TEXT,                   -- desktop | mobile | web
  client_ip      TEXT,
  user_agent     TEXT,
  status         TEXT NOT NULL DEFAULT 'active', -- active | revoked
  revoked_reason TEXT,
  created_at     TEXT NOT NULL,
  last_seen_at   TEXT NOT NULL,
  expires_at     TEXT NOT NULL,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);
CREATE INDEX idx_sessions_user ON user_sessions(user_id, status);

-- 云同步：文件元数据（内容存对象存储或服务端目录，本期存本地目录）
CREATE TABLE user_files (
  id         TEXT PRIMARY KEY,
  user_id    TEXT NOT NULL,
  rel_path   TEXT NOT NULL,
  sha256     TEXT NOT NULL,
  byte_size  INTEGER NOT NULL,
  mime       TEXT,
  revision   INTEGER NOT NULL DEFAULT 1,
  deleted_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (user_id, rel_path)
);

-- 云同步：设备游标（后续增量同步用）
CREATE TABLE sync_devices (
  id           TEXT PRIMARY KEY,
  user_id      TEXT NOT NULL,
  device_id    TEXT NOT NULL,
  device_label TEXT,
  platform     TEXT,
  last_cursor  INTEGER NOT NULL DEFAULT 0,
  last_sync_at TEXT,
  UNIQUE (user_id, device_id)
);
```

### 4.2 本地表（`aprilio.db` v10 迁移）

只加两张同步辅助表；**账号会话不落业务库**（存 localStorage，便于登出与数据清空解耦）。

```sql
CREATE TABLE IF NOT EXISTS sync_queue (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  op         TEXT NOT NULL,          -- upload | delete
  rel_path   TEXT NOT NULL,
  sha256     TEXT,
  byte_size  INTEGER,
  attempts   INTEGER NOT NULL DEFAULT 0,
  last_error TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);

CREATE TABLE IF NOT EXISTS sync_state (
  key        TEXT PRIMARY KEY,
  value      TEXT NOT NULL,
  updated_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);
```

## 5. 接口契约（`/api/v1`）

统一错误体：

```json
{ "error": { "code": "email_already_registered", "message": "该邮箱已注册" } }
```

错误码：`email_invalid` / `email_already_registered` / `code_invalid` / `code_expired` /
`code_attempts_exceeded` / `password_policy_violation` / `password_wrong` /
`unauthorized` / `session_expired` / `rate_limited` / `mail_unavailable`。

| 方法 | 路径 | 鉴权 | 说明 |
| --- | --- | --- | --- |
| POST | `/auth/email-codes` | 无 | `{email, purpose}` → 202 `{expires_in_seconds, resend_after_seconds, dev_code?}` |
| POST | `/auth/registrations` | 无 | `{email, code, password, device_label?, platform?}` → 201 `{session_token, expires_at, user}` |
| POST | `/auth/sessions` | 无 | `{email, password, device_label?, platform?}` → 200 同上 |
| GET | `/auth/me` | Bearer | 账号摘要 + 当前会话 |
| DELETE | `/auth/sessions/current` | Bearer | 登出，204 |
| GET | `/auth/sessions` | Bearer | 设备列表 |
| DELETE | `/auth/sessions/:id` | Bearer | 踢掉某设备 |
| POST | `/auth/password-resets` | 无 | `{email, code, new_password}` → 200 `{session_token, ...}`，并撤销其它设备 |
| GET | `/ai/models` | Bearer | 代理模型列表（服务端持有密钥） |
| POST | `/ai/chat` | Bearer | 代理聊天补全 |
| GET | `/sync/manifest` | Bearer | 已上传文件清单 + 游标 |
| PUT | `/sync/files/*path` | Bearer | 上传文件内容（幂等按 sha256） |
| GET | `/sync/files/*path` | Bearer | 下载文件内容 |
| DELETE | `/sync/files/*path` | Bearer | 删除（软删） |

注册流程与 Thoughts 一致的关键点：

1. 邮箱先归一化（trim + lowercase），格式校验在归一化之后立刻做；
2. 验证码在**同一事务**内消费，后续任一步失败则回滚，不消耗用户验证码；
3. 密码策略：8~256 字符、不等于邮箱、不在常见弱密码表（本期用内置小表）；
4. 身份唯一性：`(provider='email', subject=email, status=1)` 冲突 → `email_already_registered`；
5. 签发会话：`aprilio_sess_` + 32 位随机串，30 天；落库只存 sha256 与前 12 位前缀；
6. 登录失败等时处理：邮箱不存在时也做一次 scrypt 计算，避免时序泄漏。

## 6. Web 运行时分流

新增 `src/lib/runtime.ts`：

```ts
export type Runtime = "tauri" | "web" | "memory";
export function getRuntime(): Runtime;   // tauri: __TAURI_INTERNALS__；web: 有会话；memory: 其余
```

- `db/core.ts` 内部分派：
  - `tauri` → `tauri-plugin-sql`（现状）
  - `web` → `src/lib/db/web-sqlite.ts`（sql.js 引擎 + OPFS 快照）
  - `memory` → 现有 MemoryStore（单测与演示）
- **关键约束**：`db/core.ts` 内部的 `isTauri()` 语义收窄为「是否存在 SQL 通道」，
  这样 16 个域模块里的 `if (!isTauri()) ... mem()` **一行都不用改**，web 端自动走 SQL。
- Web 端建表：复用 `SCHEMA_DDL` + `ensureSchema`，与桌面端同构（schema-sync 测试继续覆盖）。
- 持久化策略：启动时从 OPFS 读整库字节 → `sql.js` 打开；每次写操作后 300ms 防抖
  导出 → 写回 OPFS；`visibilitychange`/`pagehide` 强制刷盘。

## 7. 并发与安全设计（服务端）

| 关注点 | 方案 |
| --- | --- |
| SQLite 并发 | `journal_mode=WAL`、`busy_timeout=5000`、`foreign_keys=ON`；读走 SqlitePool 并发，写经 `tokio::sync::Mutex` 串行化，避免 `database is locked` |
| 密码哈希 | scrypt n=16384 r=8 p=1 dklen=32，`spawn_blocking` 执行，不阻塞 reactor |
| 会话校验 | 每请求 sha256(token) 查库；命中后更新 `last_seen_at`（低频节流） |
| 限流 | 验证码：同邮箱 60s 冷却；登录失败：邮箱/IP 5 次/15 分钟；全局 `tower_http::limit` 请求体 1MB |
| 传输 | 生产要求 HTTPS（反代终止）；CORS 白名单来自 `APRILIO_WEB_ORIGINS` |
| 隐私 | 日志不记邮箱原文（用 HMAC 指纹）、不记 token、不记学生数据 |
| 密钥 | 服务端环境变量持有 AI provider key，浏览器永不接触 |

## 8. 云同步扩展点

客户端抽象（`src/lib/sync/provider.ts`）：

```ts
export interface SyncTarget {
  readonly id: string;
  upload(path: string, bytes: Uint8Array, meta: FileMeta): Promise<void>;
  download(path: string): Promise<Uint8Array>;
  remove(path: string): Promise<void>;
  manifest(): Promise<{ files: RemoteFile[]; cursor: number }>;
}
```

- 本期实现 `HttpSyncTarget`（指向 `server/` 的 `/sync/*`），后续可加 WebDAV / S3 实现。
- 入口：设置页「一键上传到云端」→ `uploadAll()`；失败项留在 `sync_queue` 重试。
- 服务端内容存储本期落 `server/data/files/<user_id>/<path>`，接口不变，后续换对象存储只改存储层。

## 9. 任务拆解

| 批次 | 内容 |
| --- | --- |
| P1 | `server/` 工程骨架 + 用户体系迁移 + 注册/登录/登出/me + MailSender（本 spec 同批） |
| P2 | 前端认证层（token 存储、auth client、登录/注册页、路由门禁、Web 入口判定） |
| P3 | `web-sqlite.ts`：sql.js + OPFS 通道，接入 `db/core.ts` 三通道 |
| P4 | 服务端 AI 代理 + 前端 web 分支 |
| P5 | 云同步：服务端 sync 路由 + 本地 queue/state + 设置页一键上传 |

## 10. 验收清单

- [ ] 桌面端不登录可正常使用全部既有功能（回归现有测试 + 手工冒烟）
- [ ] Web 端未登录访问任意路由 → 重定向登录页；登录后可进入业务页
- [ ] 注册 → 验证码 → 登录 → 刷新页面仍保持登录（token 持久化）
- [ ] Web 端新建学生后刷新页面数据仍在（OPFS 落盘生效）
- [ ] Web 端同一份域 SQL 在浏览器执行无差异（新增/编辑/删除/级联/回收站）
- [ ] 桌面端登录后可选启用云同步；不登录不影响任何本地功能
- [ ] `npm run typecheck`、`npm test`、`cargo check` 全绿
