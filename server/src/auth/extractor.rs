//! Bearer 鉴权提取器：所有需要登录的路由声明 `AuthedUser` 即自动校验。

use axum::extract::FromRequestParts;
use axum::http::header::AUTHORIZATION;
use axum::http::request::Parts;

use crate::auth::token::hash_token;
use crate::error::AppError;
use crate::state::AppState;

pub struct AuthedUser {
    pub user_id: String,
    pub public_id: String,
    pub email: Option<String>,
    pub session_id: String,
    /// 会话签发给哪个身份：本次只读展示用不到，同步/审计接口会用到
    #[allow(dead_code)]
    pub identity_id: String,
    pub expires_at: String,
}

#[derive(sqlx::FromRow)]
struct SessionRow {
    id: String,
    user_id: String,
    identity_id: String,
    expires_at: String,
    public_id: String,
    status: String,
    email: Option<String>,
}

pub fn bearer_token(headers: &axum::http::HeaderMap) -> Option<String> {
    let raw = headers.get(AUTHORIZATION)?.to_str().ok()?.trim();
    let token = raw.strip_prefix("Bearer ").or_else(|| raw.strip_prefix("bearer "))?;
    let token = token.trim();
    if token.is_empty() {
        None
    } else {
        Some(token.to_string())
    }
}

impl FromRequestParts<AppState> for AuthedUser {
    type Rejection = AppError;

    async fn from_request_parts(
        parts: &mut Parts,
        state: &AppState,
    ) -> Result<Self, Self::Rejection> {
        let token = bearer_token(&parts.headers)
            .ok_or_else(|| AppError::unauthorized("unauthorized", "请先登录"))?;
        let hash = hash_token(&token);

        let row = sqlx::query_as::<_, SessionRow>(
            "SELECT s.id, s.user_id, s.identity_id, s.expires_at,
                    u.public_id, u.status, i.subject AS email
               FROM user_sessions s
               JOIN users u ON u.id = s.user_id
               LEFT JOIN user_identities i ON i.id = s.identity_id
              WHERE s.token_hash = ? AND s.status = 'active'",
        )
        .bind(&hash)
        .fetch_optional(&state.pool)
        .await
        .map_err(AppError::internal)?;

        let row = row.ok_or_else(|| AppError::unauthorized("unauthorized", "登录状态无效"))?;

        if row.expires_at < crate::db::now() {
            return Err(AppError::unauthorized("session_expired", "登录已过期，请重新登录"));
        }
        if row.status != "active" {
            return Err(AppError::unauthorized("unauthorized", "账号不可用"));
        }

        Ok(AuthedUser {
            user_id: row.user_id,
            public_id: row.public_id,
            email: row.email,
            session_id: row.id,
            identity_id: row.identity_id,
            expires_at: row.expires_at,
        })
    }
}
