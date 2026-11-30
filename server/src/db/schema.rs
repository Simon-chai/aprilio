//! 服务端表结构（版本化迁移）。
//!
//! 只新增版本、不改已发布版本：`schema_meta.version` 记录已应用的最大版本。

pub const MIGRATIONS: &[(i64, &str)] = &[(1, SCHEMA_V1)];

pub const SCHEMA_V1: &str = r#"
-- 账号主体
CREATE TABLE IF NOT EXISTS users (
  id         TEXT PRIMARY KEY,
  public_id  TEXT NOT NULL UNIQUE,
  status     TEXT NOT NULL DEFAULT 'active',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  deleted_at TEXT
);

-- 身份别名：一个账号可绑定多个身份（邮箱 / 手机 / OAuth）
CREATE TABLE IF NOT EXISTS user_identities (
  id            TEXT PRIMARY KEY,
  user_id       TEXT NOT NULL,
  identity_type TEXT NOT NULL DEFAULT 'account',
  provider      TEXT NOT NULL,
  subject       TEXT NOT NULL,
  is_primary    INTEGER NOT NULL DEFAULT 0,
  status        INTEGER NOT NULL DEFAULT 1,
  superseded_by TEXT,
  last_seen_at  TEXT,
  created_at    TEXT NOT NULL,
  updated_at    TEXT NOT NULL,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_identity_active
  ON user_identities(provider, subject) WHERE status = 1;

-- 密码凭证：与 users 一对一；没有这一行即「匿名账号」
CREATE TABLE IF NOT EXISTS user_credentials (
  user_id       TEXT PRIMARY KEY,
  password_hash TEXT NOT NULL,
  algorithm     TEXT NOT NULL DEFAULT 'scrypt',
  updated_at    TEXT NOT NULL,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

-- 一次性验证码：秘密只存 sha256
CREATE TABLE IF NOT EXISTS email_verification_codes (
  id            TEXT PRIMARY KEY,
  email         TEXT NOT NULL,
  purpose       TEXT NOT NULL,
  code_hash     TEXT NOT NULL,
  status        TEXT NOT NULL DEFAULT 'pending',
  attempt_count INTEGER NOT NULL DEFAULT 0,
  max_attempts  INTEGER NOT NULL DEFAULT 5,
  expires_at    TEXT NOT NULL,
  consumed_at   TEXT,
  client_ip     TEXT,
  user_agent    TEXT,
  created_at    TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_codes_lookup
  ON email_verification_codes(email, purpose, created_at);
CREATE UNIQUE INDEX IF NOT EXISTS uq_codes_pending
  ON email_verification_codes(email, purpose) WHERE status = 'pending';

-- 会话票：明文只在签发响应出现一次，落库只有 sha256 与展示前缀
CREATE TABLE IF NOT EXISTS user_sessions (
  id             TEXT PRIMARY KEY,
  user_id        TEXT NOT NULL,
  identity_id    TEXT NOT NULL,
  token_hash     TEXT NOT NULL UNIQUE,
  token_prefix   TEXT NOT NULL,
  device_label   TEXT,
  platform       TEXT,
  client_ip      TEXT,
  user_agent     TEXT,
  status         TEXT NOT NULL DEFAULT 'active',
  revoked_reason TEXT,
  created_at     TEXT NOT NULL,
  last_seen_at   TEXT NOT NULL,
  expires_at     TEXT NOT NULL,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_sessions_user ON user_sessions(user_id, status);

-- 云同步：文件元数据
CREATE TABLE IF NOT EXISTS user_files (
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
CREATE INDEX IF NOT EXISTS idx_user_files_user ON user_files(user_id, deleted_at);

-- 云同步：设备游标（后续增量同步用）
CREATE TABLE IF NOT EXISTS sync_devices (
  id           TEXT PRIMARY KEY,
  user_id      TEXT NOT NULL,
  device_id    TEXT NOT NULL,
  device_label TEXT,
  platform     TEXT,
  last_cursor  INTEGER NOT NULL DEFAULT 0,
  last_sync_at TEXT,
  UNIQUE (user_id, device_id)
);
"#;
