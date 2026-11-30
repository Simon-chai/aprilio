# aprilio 服务端

账号、AI 代理、云同步。**独立二进制，不进桌面安装包**；桌面端不依赖它也能完整使用。

设计规范：[docs/superpowers/specs/2026-11-26-user-account-web-entry-sync-design.md](../docs/superpowers/specs/2026-11-26-user-account-web-entry-sync-design.md)

## 为什么是 Rust + Axum

| 维度 | 结论 |
| --- | --- |
| 复用 | AI provider 适配、SQLite 访问经验与桌面端同栈，不需要写第二套 |
| 密码哈希 | scrypt 单次约 16MB / 几十毫秒，`spawn_blocking` 执行不阻塞 reactor |
| 并发 | Tokio 多线程 + sqlx 连接池；SQLite 写经 `write_lock` 串行化（WAL + busy_timeout） |
| 部署 | 单二进制，无运行时依赖 |

## 运行

### Windows 一键启动

```powershell
cd server
.\start.ps1            # 加载 .env → 检查环境 → 编译并启动（debug）
.\start.ps1 -Release   # 用 release 构建启动
.\start.ps1 -NoBuild   # 不重新编译，直接运行已有二进制
.\start.ps1 -Check     # 只打印配置摘要与环境检查，不启动
```

执行策略受限时：`powershell -NoProfile -ExecutionPolicy Bypass -File .\start.ps1`

脚本行为：切到 `server/` 目录（保证 `data/` 落在服务端目录下）→ 逐行解析 `.env`
注入进程环境变量（已存在的变量优先，便于临时覆盖）→ 检查 cargo 与端口占用 →
`cargo run`；Ctrl+C 停止。日志与验证码直接打在终端。

### 手动启动

```bash
# 开发态（debug 构建会把验证码回显到接口响应，方便联调）
cp .env.example .env   # 按需修改
cargo run --manifest-path server/Cargo.toml
```

服务端启动时会自动加载 `server/.env`（`dotenvy::from_path`，在仓库根或 `server/` 下运行都能命中）；
已经存在的进程环境变量优先级更高，便于临时覆盖。

# 生产
cargo build --release --manifest-path server/Cargo.toml
APRILIO_WEB_ORIGINS=https://your-web-domain \
APRILIO_AI_API_KEY=... \
./target/release/aprilio-server
```

启动后 `GET /api/v1/health` 返回 `{"status":"ok"}`。

## 目录

| 文件 | 职责 |
| --- | --- |
| `src/main.rs` | 路由装配、CORS、体积限制、优雅退出 |
| `src/config.rs` | 全部配置来自环境变量 |
| `src/db/` | 连接（WAL / busy_timeout / 外键）、版本化迁移 |
| `src/auth/` | 验证码、注册、登录、会话、密码重置、鉴权提取器、可插拔邮件发送 |
| `src/ai/` | AI 代理（服务端持有密钥，浏览器不接触） |
| `src/sync/` | 云同步接口骨架（清单 / 上传 / 下载 / 删除） |

## 接口

统一错误体：

```json
{ "error": { "code": "email_already_registered", "message": "该邮箱已注册" } }
```

| 方法 | 路径 | 鉴权 |
| --- | --- | --- |
| POST | `/api/v1/auth/email-codes` | 无 |
| POST | `/api/v1/auth/registrations` | 无 |
| POST | `/api/v1/auth/sessions` | 无 |
| GET | `/api/v1/auth/me` | Bearer |
| DELETE | `/api/v1/auth/sessions/current` | Bearer |
| GET | `/api/v1/auth/sessions` | Bearer |
| DELETE | `/api/v1/auth/sessions/{id}` | Bearer |
| POST | `/api/v1/auth/password-resets` | 无 |
| GET | `/api/v1/ai/models` | Bearer |
| POST | `/api/v1/ai/chat` | Bearer |
| GET | `/api/v1/sync/manifest` | Bearer |
| PUT/GET/DELETE | `/api/v1/sync/files/{*path}` | Bearer |

## 注册流程（与 Thoughts/backend 对齐的关键点）

1. 邮箱归一化（trim + lowercase），格式校验紧跟其后；
2. 验证码 6 位、10 分钟有效、最多 5 次尝试、同邮箱 60 秒冷却；
3. 验证码校验通过后在事务内消费，注册后续步骤失败则回滚（不白费用户验证码）；
   唯一例外是「输错码」，那次尝试计数必须独立提交；
4. 密码策略：8~256 位、不等于邮箱、不在常见弱密码表；
5. 凭证：scrypt n=16384 r=8 p=1 dklen=32，`scrypt$n=..,r=..,p=..$salt$digest`；
6. 会话：`aprilio_sess_` + 32 位随机串，30 天；落库只存 sha256 与前 12 位前缀；
   明文只在签发响应出现一次；
7. 登录失败与「邮箱不存在」耗时一致（都跑一次 scrypt），不泄漏账号是否存在；
8. 重置密码会撤销该账号的全部旧会话。

## 邮件发送

`auth/mail.rs` 定义 `MailSender` trait。当前实现：

- `ConsoleMailer`（默认）：验证码写日志，debug 构建还会在响应里回显 `dev_code`；
- `UnconfiguredMailer`：生产未配 SMTP 时明确失败。

接真实 SMTP：新增实现并在 `build_mailer` 里按配置返回即可，注册链路与接口契约不变。

## 并发与安全

- SQLite：`journal_mode=WAL`、`busy_timeout=5s`、`foreign_keys=ON`；
  读走连接池并发，写经 `AppState.write_lock` 串行；
- 请求体上限 32MB（同步上传需要），单个文件上限 20MB；
- 登录限流：同 邮箱+IP 15 分钟内 5 次失败后拒绝（进程内，多实例请换 Redis）；
- 日志不记邮箱原文（掩码）、不记 token、不记学生数据。

## 已知取舍

- AI 代理本期只实现 OpenAI 兼容协议；`anthropic` / `gemini` 返回 501 而不是静默降级；
- 同步是「本机 → 云端」单向可用路径，双向增量同步（cursor 已预留）后续补；
- 文件内容落 `APRILIO_SERVER_FILES/<user_id>/...`，换对象存储只改 `sync/routes.rs`。
