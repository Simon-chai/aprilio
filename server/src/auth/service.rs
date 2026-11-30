//! 账号业务逻辑：验证码、注册、登录、会话、重置密码。
//!
//! 事务口径：SQLite 单写者。注册/重置这类多表写全程持有 `write_lock`，
//! 并在事务内完成；验证码「校验失败计数」是唯一需要独立提交的写，
//! 校验通过后的消费仍放进事务，保证「注册失败不消耗验证码」。

use std::collections::HashMap;
use std::sync::{Mutex, OnceLock};
use std::time::{Duration, Instant};

use sqlx::{Row, Sqlite, Transaction};
use uuid::Uuid;

use crate::db::{now, now_plus_days, now_plus_minutes};
use crate::error::{AppError, AppResult};
use crate::state::AppState;

use super::password::{burn_password_check, check_password_policy, hash_password, verify_password};
use super::token::{
    digest_eq, generate_code, hash_code, issue_token, CODE_RESEND_SECONDS, CODE_TTL_SECONDS,
};

pub const PROVIDER_EMAIL: &str = "email";
pub const IDENTITY_TYPE_ACCOUNT: &str = "account";
pub const PURPOSE_REGISTER: &str = "register";
pub const PURPOSE_RESET: &str = "reset_password";

#[derive(Debug, Clone)]
pub struct UserSummary {
    pub id: String,
    pub public_id: String,
    pub email: String,
}

#[derive(Debug, Clone)]
pub struct AuthSession {
    pub token: String,
    pub expires_at: String,
    pub user: UserSummary,
    /// 注册专有：created | linked
    pub outcome: Option<&'static str>,
}

/* ------------------------------------------------------------------ */
/* 邮箱归一化                                                          */
/* ------------------------------------------------------------------ */

pub fn normalize_email(raw: &str) -> AppResult<String> {
    let candidate = raw.trim().to_ascii_lowercase();
    if candidate.is_empty()
        || candidate.chars().count() > 254
        || candidate.chars().any(char::is_whitespace)
        || candidate.matches('@').count() != 1
    {
        return Err(AppError::bad_request("email_invalid", "邮箱格式不正确"));
    }
    let (local, domain) = candidate
        .split_once('@')
        .expect("count == 1 已保证存在 @");
    if local.is_empty()
        || domain.is_empty()
        || !domain.contains('.')
        || domain.starts_with('.')
        || domain.ends_with('.')
        || domain.contains("..")
    {
        return Err(AppError::bad_request("email_invalid", "邮箱格式不正确"));
    }
    Ok(candidate)
}

fn public_id() -> String {
    let raw = Uuid::new_v4().simple().to_string();
    format!("u_{}", &raw[..16])
}

/* ------------------------------------------------------------------ */
/* 验证码                                                              */
/* ------------------------------------------------------------------ */

/// 返回 (有效期秒数, 重发冷却秒数, 开发态回显的验证码)
pub async fn request_code(
    state: &AppState,
    raw_email: &str,
    purpose: &str,
    client_ip: Option<&str>,
    user_agent: Option<&str>,
) -> AppResult<(i64, i64, Option<String>)> {
    let email = normalize_email(raw_email)?;
    if purpose != PURPOSE_REGISTER && purpose != PURPOSE_RESET {
        return Err(AppError::bad_request(
            "code_invalid",
            "验证码用途不正确",
        ));
    }

    // 同邮箱同用途 60 秒冷却：时间在 Rust 侧算，created_at 同为 UTC 文本可直接比较
    let exists: Option<i64> = sqlx::query_scalar(
        "SELECT 1 FROM email_verification_codes
          WHERE email = ? AND purpose = ? AND created_at > ? LIMIT 1",
    )
    .bind(&email)
    .bind(purpose)
    .bind(cooldown_start())
    .fetch_optional(&state.pool)
    .await?;
    if exists.is_some() {
        return Err(AppError::too_many(format!(
            "请 {CODE_RESEND_SECONDS} 秒后再获取验证码"
        )));
    }

    let taken = email_taken(state, &email).await?;

    if purpose == PURPOSE_REGISTER && taken {
        // 注册场景显式拒绝：用户需要知道该邮箱已注册才能改去登录
        return Err(AppError::conflict(
            "email_already_registered",
            "该邮箱已注册，请直接登录",
        ));
    }
    if purpose == PURPOSE_RESET && !taken {
        // 重置场景静默：不暴露邮箱是否存在，也不真正发码
        return Ok((CODE_TTL_SECONDS, CODE_RESEND_SECONDS, None));
    }

    let code = generate_code();
    let code_id = Uuid::new_v4().to_string();
    let expires_at = now_plus_minutes(CODE_TTL_SECONDS / 60);

    {
        let _guard = state.write_lock.lock().await;
        let mut tx = state.pool.begin().await?;
        // 部分唯一索引要求同一 (email, purpose) 只有一条 pending
        sqlx::query(
            "UPDATE email_verification_codes SET status = 'expired'
              WHERE email = ? AND purpose = ? AND status = 'pending'",
        )
        .bind(&email)
        .bind(purpose)
        .execute(&mut *tx)
        .await?;
        sqlx::query(
            "INSERT INTO email_verification_codes
               (id, email, purpose, code_hash, status, attempt_count, max_attempts,
                expires_at, client_ip, user_agent, created_at)
             VALUES (?, ?, ?, ?, 'pending', 0, 5, ?, ?, ?, ?)",
        )
        .bind(&code_id)
        .bind(&email)
        .bind(purpose)
        .bind(hash_code(&code))
        .bind(&expires_at)
        .bind(client_ip)
        .bind(user_agent)
        .bind(now())
        .execute(&mut *tx)
        .await?;
        tx.commit().await?;
    }

    if let Err(err) = state.mailer.send_code(&email, &code, purpose).await {
        tracing::error!(error = %err, "验证码发送失败");
        sqlx::query(
            "UPDATE email_verification_codes SET status = 'expired' WHERE id = ?",
        )
        .bind(&code_id)
        .execute(&state.pool)
        .await?;
        return Err(AppError::api(
            axum::http::StatusCode::SERVICE_UNAVAILABLE,
            "mail_unavailable",
            "验证码发送失败，请稍后再试",
        ));
    }

    let dev_code = if state.cfg.expose_dev_code {
        Some(code)
    } else {
        None
    };
    Ok((CODE_TTL_SECONDS, CODE_RESEND_SECONDS, dev_code))
}

fn cooldown_start() -> String {
    let moment = chrono::Utc::now() - chrono::Duration::seconds(CODE_RESEND_SECONDS);
    moment.format("%Y-%m-%d %H:%M:%S").to_string()
}

/// 校验验证码；失败时独立提交一次尝试计数（不能随主事务回滚）。
async fn verify_code(
    state: &AppState,
    email: &str,
    purpose: &str,
    code: &str,
) -> AppResult<String> {
    let row = sqlx::query(
        "SELECT id, code_hash, attempt_count, max_attempts, expires_at
           FROM email_verification_codes
          WHERE email = ? AND purpose = ? AND status = 'pending'
          ORDER BY created_at DESC LIMIT 1",
    )
    .bind(email)
    .bind(purpose)
    .fetch_optional(&state.pool)
    .await?;

    let Some(row) = row else {
        return Err(AppError::bad_request(
            "code_invalid",
            "验证码无效，请重新获取",
        ));
    };

    let id: String = row.get("id");
    let stored_hash: String = row.get("code_hash");
    let attempts: i64 = row.get("attempt_count");
    let max_attempts: i64 = row.get("max_attempts");
    let expires_at: String = row.get("expires_at");

    if expires_at < now() {
        sqlx::query("UPDATE email_verification_codes SET status = 'expired' WHERE id = ?")
            .bind(&id)
            .execute(&state.pool)
            .await?;
        return Err(AppError::bad_request(
            "code_expired",
            "验证码已过期，请重新获取",
        ));
    }
    if attempts >= max_attempts {
        sqlx::query("UPDATE email_verification_codes SET status = 'expired' WHERE id = ?")
            .bind(&id)
            .execute(&state.pool)
            .await?;
        return Err(AppError::bad_request(
            "code_attempts_exceeded",
            "尝试次数过多，请重新获取验证码",
        ));
    }
    if !digest_eq(&stored_hash, &hash_code(code)) {
        sqlx::query(
            "UPDATE email_verification_codes SET attempt_count = attempt_count + 1 WHERE id = ?",
        )
        .bind(&id)
        .execute(&state.pool)
        .await?;
        return Err(AppError::bad_request("code_invalid", "验证码不正确"));
    }

    Ok(id)
}

/// 在事务内把验证码置为已消费（条件更新保证只消费一次）。
async fn consume_code(
    tx: &mut Transaction<'_, Sqlite>,
    code_id: &str,
) -> AppResult<()> {
    let affected = sqlx::query(
        "UPDATE email_verification_codes
            SET status = 'consumed', consumed_at = ?
          WHERE id = ? AND status = 'pending'",
    )
    .bind(now())
    .bind(code_id)
    .execute(&mut **tx)
    .await?
    .rows_affected();

    if affected != 1 {
        return Err(AppError::bad_request(
            "code_invalid",
            "验证码无效，请重新获取",
        ));
    }
    Ok(())
}

/* ------------------------------------------------------------------ */
/* 注册                                                                */
/* ------------------------------------------------------------------ */

pub struct RegisterInput<'a> {
    pub email: &'a str,
    pub code: &'a str,
    pub password: &'a str,
    pub device_label: Option<&'a str>,
    pub platform: Option<&'a str>,
    pub client_ip: Option<&'a str>,
    pub user_agent: Option<&'a str>,
}

pub async fn register(state: &AppState, input: RegisterInput<'_>) -> AppResult<AuthSession> {
    let email = normalize_email(input.email)?;

    let _guard = state.write_lock.lock().await;

    // 1) 先校验验证码：失败计数需要独立提交
    let code_id = verify_code(state, &email, PURPOSE_REGISTER, input.code).await?;

    // 2) 密码策略：与验证码消费同一事务，失败则都不生效
    let mut tx = state.pool.begin().await?;
    if let Err(violation) = check_password_policy(input.password, &email) {
        return Err(AppError::bad_request(
            "password_policy_violation",
            violation.message(),
        ));
    }
    consume_code(&mut tx, &code_id).await?;

    if email_taken_tx(&mut tx, &email).await? {
        return Err(AppError::conflict(
            "email_already_registered",
            "该邮箱已注册，请直接登录",
        ));
    }

    let stamp = now();
    let user_id = Uuid::new_v4().to_string();
    let public_id = public_id();
    let identity_id = Uuid::new_v4().to_string();

    sqlx::query(
        "INSERT INTO users (id, public_id, status, created_at, updated_at)
         VALUES (?, ?, 'active', ?, ?)",
    )
    .bind(&user_id)
    .bind(&public_id)
    .bind(&stamp)
    .bind(&stamp)
    .execute(&mut *tx)
    .await?;

    sqlx::query(
        "INSERT INTO user_identities
           (id, user_id, identity_type, provider, subject, is_primary, status, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, 1, 1, ?, ?)",
    )
    .bind(&identity_id)
    .bind(&user_id)
    .bind(IDENTITY_TYPE_ACCOUNT)
    .bind(PROVIDER_EMAIL)
    .bind(&email)
    .bind(&stamp)
    .bind(&stamp)
    .execute(&mut *tx)
    .await?;

    sqlx::query(
        "INSERT INTO user_credentials (user_id, password_hash, algorithm, updated_at)
         VALUES (?, ?, ?, ?)",
    )
    .bind(&user_id)
    .bind(hash_password(input.password))
    .bind(super::password::ALGORITHM)
    .bind(&stamp)
    .execute(&mut *tx)
    .await?;

    let issued = issue_session_row(
        state,
        &mut tx,
        &user_id,
        &identity_id,
        input.device_label,
        input.platform,
        input.client_ip,
        input.user_agent,
    )
    .await?;

    tx.commit().await?;
    drop(_guard);

    tracing::info!(user = %public_id, "账号注册成功");

    Ok(AuthSession {
        token: issued.0,
        expires_at: issued.1,
        user: UserSummary {
            id: user_id,
            public_id,
            email,
        },
        outcome: Some("created"),
    })
}

/* ------------------------------------------------------------------ */
/* 登录 / 登出                                                         */
/* ------------------------------------------------------------------ */

pub async fn login(
    state: &AppState,
    raw_email: &str,
    password: &str,
    device_label: Option<&str>,
    platform: Option<&str>,
    client_ip: Option<&str>,
    user_agent: Option<&str>,
) -> AppResult<AuthSession> {
    let email = normalize_email(raw_email)?;
    let throttle_key = format!("{email}|{}", client_ip.unwrap_or("-"));
    ensure_login_allowed(&throttle_key)?;

    let row = sqlx::query(
        "SELECT u.id AS user_id, u.public_id, u.status AS user_status,
                i.id AS identity_id, c.password_hash
           FROM user_identities i
           JOIN users u ON u.id = i.user_id
           LEFT JOIN user_credentials c ON c.user_id = u.id
          WHERE i.provider = ? AND i.subject = ? AND i.status = 1
          LIMIT 1",
    )
    .bind(PROVIDER_EMAIL)
    .bind(&email)
    .fetch_optional(&state.pool)
    .await?;

    let Some(row) = row else {
        // 邮箱不存在：照样花掉一次 scrypt 开销，避免时序泄漏
        burn_password_check(password);
        record_login_failure(&throttle_key);
        return Err(AppError::unauthorized(
            "password_wrong",
            "邮箱或密码不正确",
        ));
    };

    let stored: Option<String> = row.get("password_hash");
    let ok = stored
        .as_deref()
        .map(|hash| verify_password(password, hash))
        .unwrap_or(false);
    if !ok {
        record_login_failure(&throttle_key);
        return Err(AppError::unauthorized(
            "password_wrong",
            "邮箱或密码不正确",
        ));
    }

    let user_status: String = row.get("user_status");
    if user_status != "active" {
        return Err(AppError::unauthorized("account_disabled", "账号不可用"));
    }

    let user_id: String = row.get("user_id");
    let identity_id: String = row.get("identity_id");
    let public_id: String = row.get("public_id");

    let issued = {
        let _guard = state.write_lock.lock().await;
        let mut tx = state.pool.begin().await?;
        let issued = issue_session_row(
            state,
            &mut tx,
            &user_id,
            &identity_id,
            device_label,
            platform,
            client_ip,
            user_agent,
        )
        .await?;
        tx.commit().await?;
        issued
    };

    Ok(AuthSession {
        token: issued.0,
        expires_at: issued.1,
        user: UserSummary {
            id: user_id,
            public_id,
            email,
        },
        outcome: None,
    })
}

pub async fn logout(state: &AppState, session_id: &str) -> AppResult<()> {
    let _guard = state.write_lock.lock().await;
    sqlx::query(
        "UPDATE user_sessions SET status = 'revoked', revoked_reason = 'logout'
          WHERE id = ? AND status = 'active'",
    )
    .bind(session_id)
    .execute(&state.pool)
    .await?;
    Ok(())
}

async fn issue_session_row(
    state: &AppState,
    tx: &mut Transaction<'_, Sqlite>,
    user_id: &str,
    identity_id: &str,
    device_label: Option<&str>,
    platform: Option<&str>,
    client_ip: Option<&str>,
    user_agent: Option<&str>,
) -> AppResult<(String, String)> {
    let issued = issue_token();
    let session_id = Uuid::new_v4().to_string();
    let stamp = now();
    let expires_at = now_plus_days(state.cfg.session_ttl_days);

    sqlx::query(
        "INSERT INTO user_sessions
           (id, user_id, identity_id, token_hash, token_prefix, device_label, platform,
            client_ip, user_agent, status, created_at, last_seen_at, expires_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', ?, ?, ?)",
    )
    .bind(&session_id)
    .bind(user_id)
    .bind(identity_id)
    .bind(&issued.hash)
    .bind(&issued.prefix)
    .bind(device_label)
    .bind(platform)
    .bind(client_ip)
    .bind(user_agent)
    .bind(&stamp)
    .bind(&stamp)
    .bind(&expires_at)
    .execute(&mut **tx)
    .await?;

    Ok((issued.token, expires_at))
}

/* ------------------------------------------------------------------ */
/* 重置密码                                                            */
/* ------------------------------------------------------------------ */

pub async fn reset_password(
    state: &AppState,
    raw_email: &str,
    code: &str,
    new_password: &str,
    device_label: Option<&str>,
    platform: Option<&str>,
    client_ip: Option<&str>,
    user_agent: Option<&str>,
) -> AppResult<AuthSession> {
    let email = normalize_email(raw_email)?;
    let _guard = state.write_lock.lock().await;

    let code_id = verify_code(state, &email, PURPOSE_RESET, code).await?;
    let mut tx = state.pool.begin().await?;
    if let Err(violation) = check_password_policy(new_password, &email) {
        return Err(AppError::bad_request(
            "password_policy_violation",
            violation.message(),
        ));
    }
    consume_code(&mut tx, &code_id).await?;

    let row = sqlx::query(
        "SELECT u.id AS user_id, u.public_id, i.id AS identity_id
           FROM user_identities i JOIN users u ON u.id = i.user_id
          WHERE i.provider = ? AND i.subject = ? AND i.status = 1 LIMIT 1",
    )
    .bind(PROVIDER_EMAIL)
    .bind(&email)
    .fetch_optional(&mut *tx)
    .await?;

    let Some(row) = row else {
        return Err(AppError::bad_request(
            "code_invalid",
            "验证码无效，请重新获取",
        ));
    };

    let user_id: String = row.get("user_id");
    let public_id: String = row.get("public_id");
    let identity_id: String = row.get("identity_id");
    let stamp = now();

    sqlx::query(
        "INSERT INTO user_credentials (user_id, password_hash, algorithm, updated_at)
         VALUES (?, ?, ?, ?)
         ON CONFLICT(user_id) DO UPDATE SET
           password_hash = excluded.password_hash,
           algorithm = excluded.algorithm,
           updated_at = excluded.updated_at",
    )
    .bind(&user_id)
    .bind(hash_password(new_password))
    .bind(super::password::ALGORITHM)
    .bind(&stamp)
    .execute(&mut *tx)
    .await?;

    // 重置密码后所有旧设备下线
    sqlx::query(
        "UPDATE user_sessions SET status = 'revoked', revoked_reason = 'password_reset'
          WHERE user_id = ? AND status = 'active'",
    )
    .bind(&user_id)
    .execute(&mut *tx)
    .await?;

    let issued = issue_session_row(
        state,
        &mut tx,
        &user_id,
        &identity_id,
        device_label,
        platform,
        client_ip,
        user_agent,
    )
    .await?;
    tx.commit().await?;
    drop(_guard);

    Ok(AuthSession {
        token: issued.0,
        expires_at: issued.1,
        user: UserSummary {
            id: user_id,
            public_id,
            email,
        },
        outcome: None,
    })
}

/* ------------------------------------------------------------------ */
/* 会话列表                                                            */
/* ------------------------------------------------------------------ */

#[derive(Debug, Clone, serde::Serialize)]
pub struct SessionItem {
    pub id: String,
    pub device_label: Option<String>,
    pub platform: Option<String>,
    pub created_at: String,
    pub last_seen_at: String,
    pub expires_at: String,
    pub is_current: bool,
}

pub async fn list_sessions(
    state: &AppState,
    user_id: &str,
    current_session_id: &str,
) -> AppResult<Vec<SessionItem>> {
    let rows = sqlx::query(
        "SELECT id, device_label, platform, created_at, last_seen_at, expires_at
           FROM user_sessions
          WHERE user_id = ? AND status = 'active' AND expires_at > ?
          ORDER BY last_seen_at DESC",
    )
    .bind(user_id)
    .bind(now())
    .fetch_all(&state.pool)
    .await?;

    Ok(rows
        .into_iter()
        .map(|row| SessionItem {
            is_current: row.get::<String, _>("id") == current_session_id,
            id: row.get("id"),
            device_label: row.get("device_label"),
            platform: row.get("platform"),
            created_at: row.get("created_at"),
            last_seen_at: row.get("last_seen_at"),
            expires_at: row.get("expires_at"),
        })
        .collect())
}

pub async fn revoke_session(state: &AppState, user_id: &str, session_id: &str) -> AppResult<bool> {
    let _guard = state.write_lock.lock().await;
    let affected = sqlx::query(
        "UPDATE user_sessions SET status = 'revoked', revoked_reason = 'user_revoked'
          WHERE id = ? AND user_id = ? AND status = 'active'",
    )
    .bind(session_id)
    .bind(user_id)
    .execute(&state.pool)
    .await?
    .rows_affected();
    Ok(affected > 0)
}

/* ------------------------------------------------------------------ */
/* 内部工具                                                            */
/* ------------------------------------------------------------------ */

async fn email_taken(state: &AppState, email: &str) -> AppResult<bool> {
    let found: Option<i64> = sqlx::query_scalar(
        "SELECT 1 FROM user_identities
          WHERE provider = ? AND subject = ? AND status = 1 LIMIT 1",
    )
    .bind(PROVIDER_EMAIL)
    .bind(email)
    .fetch_optional(&state.pool)
    .await?;
    Ok(found.is_some())
}

async fn email_taken_tx(tx: &mut Transaction<'_, Sqlite>, email: &str) -> AppResult<bool> {
    let found: Option<i64> = sqlx::query_scalar(
        "SELECT 1 FROM user_identities
          WHERE provider = ? AND subject = ? AND status = 1 LIMIT 1",
    )
    .bind(PROVIDER_EMAIL)
    .bind(email)
    .fetch_optional(&mut **tx)
    .await?;
    Ok(found.is_some())
}

/* ------------------------------------------------------------------ */
/* 登录失败限流（进程内，够单实例部署用；多实例换 Redis）              */
/* ------------------------------------------------------------------ */

const LOGIN_WINDOW: Duration = Duration::from_secs(15 * 60);
const LOGIN_MAX_FAILURES: usize = 5;

fn failures() -> &'static Mutex<HashMap<String, Vec<Instant>>> {
    static CELL: OnceLock<Mutex<HashMap<String, Vec<Instant>>>> = OnceLock::new();
    CELL.get_or_init(|| Mutex::new(HashMap::new()))
}

fn ensure_login_allowed(key: &str) -> AppResult<()> {
    let map = failures().lock().expect("登录限流表未被毒化");
    if let Some(list) = map.get(key) {
        let recent = list.iter().filter(|at| at.elapsed() < LOGIN_WINDOW).count();
        if recent >= LOGIN_MAX_FAILURES {
            return Err(AppError::too_many("尝试次数过多，请 15 分钟后再试"));
        }
    }
    Ok(())
}

fn record_login_failure(key: &str) {
    let mut map = failures().lock().expect("登录限流表未被毒化");
    let entry = map.entry(key.to_string()).or_default();
    entry.retain(|at| at.elapsed() < LOGIN_WINDOW);
    entry.push(Instant::now());
}



#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn normalizes_and_validates_email() {
        assert_eq!(
            normalize_email("  LinZhiYuan@Example.COM ").unwrap(),
            "linzhiyuan@example.com"
        );
        assert!(normalize_email("no-at-sign").is_err());
        assert!(normalize_email("a@b").is_err());
        assert!(normalize_email("a@@b.com").is_err());
        assert!(normalize_email("a b@c.com").is_err());
    }
}
