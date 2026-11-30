//! 账号相关 HTTP 路由。

use axum::extract::{Path, State};
use axum::http::{HeaderMap, StatusCode};
use axum::routing::{delete, get, post};
use axum::{Json, Router};
use serde::{Deserialize, Serialize};

use crate::auth::extractor::AuthedUser;
use crate::auth::service::{self, AuthSession};
use crate::error::{AppError, AppResult};
use crate::state::AppState;

pub fn router() -> Router<AppState> {
    Router::new()
        .route("/api/v1/auth/email-codes", post(issue_code))
        .route("/api/v1/auth/registrations", post(register))
        .route("/api/v1/auth/sessions", post(login).get(list_sessions))
        .route("/api/v1/auth/sessions/current", delete(logout))
        .route("/api/v1/auth/sessions/{id}", delete(revoke_session))
        .route("/api/v1/auth/password-resets", post(reset_password))
        .route("/api/v1/auth/me", get(me))
}

/* ------------------------------------------------------------------ */
/* 请求 / 响应                                                         */
/* ------------------------------------------------------------------ */

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct EmailCodeRequest {
    pub email: String,
    pub purpose: String,
}

#[derive(Debug, Serialize)]
pub struct EmailCodeResponse {
    pub expires_in_seconds: i64,
    pub resend_after_seconds: i64,
    /// 仅开发态回显：生产构建为 None
    #[serde(skip_serializing_if = "Option::is_none")]
    pub dev_code: Option<String>,
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct RegisterRequest {
    pub email: String,
    pub code: String,
    pub password: String,
    pub device_label: Option<String>,
    pub platform: Option<String>,
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct LoginRequest {
    pub email: String,
    pub password: String,
    pub device_label: Option<String>,
    pub platform: Option<String>,
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct ResetPasswordRequest {
    pub email: String,
    pub code: String,
    pub new_password: String,
    pub device_label: Option<String>,
    pub platform: Option<String>,
}

#[derive(Debug, Serialize)]
pub struct UserPayload {
    pub id: String,
    pub public_id: String,
    pub email: String,
}

#[derive(Debug, Serialize)]
pub struct SessionPayload {
    pub session_token: String,
    pub expires_at: String,
    pub user: UserPayload,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub outcome: Option<String>,
}

#[derive(Debug, Serialize)]
pub struct MeResponse {
    pub user: UserPayload,
    pub session: MeSession,
}

#[derive(Debug, Serialize)]
pub struct MeSession {
    pub id: String,
    pub expires_at: String,
}

impl From<AuthSession> for SessionPayload {
    fn from(value: AuthSession) -> Self {
        Self {
            session_token: value.token,
            expires_at: value.expires_at,
            user: UserPayload {
                id: value.user.id,
                public_id: value.user.public_id,
                email: value.user.email,
            },
            outcome: value.outcome.map(str::to_string),
        }
    }
}

#[derive(Debug, Serialize)]
pub struct SessionListResponse {
    pub total: usize,
    pub items: Vec<service::SessionItem>,
}

#[derive(Debug, Serialize)]
pub struct RevokeResponse {
    pub revoked: bool,
}

/* ------------------------------------------------------------------ */
/* 客户端信息                                                          */
/* ------------------------------------------------------------------ */

fn client_ip(headers: &HeaderMap) -> Option<String> {
    if let Some(raw) = headers.get("x-forwarded-for").and_then(|v| v.to_str().ok()) {
        if let Some(first) = raw.split(',').next() {
            let first = first.trim();
            if !first.is_empty() {
                return Some(first.to_string());
            }
        }
    }
    headers
        .get("x-real-ip")
        .and_then(|v| v.to_str().ok())
        .map(|v| v.trim().to_string())
}

fn user_agent(headers: &HeaderMap) -> Option<String> {
    headers
        .get(axum::http::header::USER_AGENT)
        .and_then(|v| v.to_str().ok())
        .map(|v| v.chars().take(256).collect())
}

fn opt(value: &Option<String>) -> Option<&str> {
    value.as_deref().map(str::trim).filter(|v| !v.is_empty())
}

/* ------------------------------------------------------------------ */
/* Handlers                                                            */
/* ------------------------------------------------------------------ */

async fn issue_code(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(payload): Json<EmailCodeRequest>,
) -> AppResult<(StatusCode, Json<EmailCodeResponse>)> {
    let (expires_in, resend_after, dev_code) = service::request_code(
        &state,
        &payload.email,
        &payload.purpose,
        client_ip(&headers).as_deref(),
        user_agent(&headers).as_deref(),
    )
    .await?;

    Ok((
        StatusCode::ACCEPTED,
        Json(EmailCodeResponse {
            expires_in_seconds: expires_in,
            resend_after_seconds: resend_after,
            dev_code,
        }),
    ))
}

async fn register(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(payload): Json<RegisterRequest>,
) -> AppResult<(StatusCode, Json<SessionPayload>)> {
    let session = service::register(
        &state,
        service::RegisterInput {
            email: &payload.email,
            code: &payload.code,
            password: &payload.password,
            device_label: opt(&payload.device_label),
            platform: opt(&payload.platform),
            client_ip: client_ip(&headers).as_deref(),
            user_agent: user_agent(&headers).as_deref(),
        },
    )
    .await?;

    Ok((StatusCode::CREATED, Json(session.into())))
}

async fn login(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(payload): Json<LoginRequest>,
) -> AppResult<Json<SessionPayload>> {
    let session = service::login(
        &state,
        &payload.email,
        &payload.password,
        opt(&payload.device_label),
        opt(&payload.platform),
        client_ip(&headers).as_deref(),
        user_agent(&headers).as_deref(),
    )
    .await?;
    Ok(Json(session.into()))
}

async fn reset_password(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(payload): Json<ResetPasswordRequest>,
) -> AppResult<Json<SessionPayload>> {
    let session = service::reset_password(
        &state,
        &payload.email,
        &payload.code,
        &payload.new_password,
        opt(&payload.device_label),
        opt(&payload.platform),
        client_ip(&headers).as_deref(),
        user_agent(&headers).as_deref(),
    )
    .await?;
    Ok(Json(session.into()))
}

async fn me(State(_state): State<AppState>, authed: AuthedUser) -> AppResult<Json<MeResponse>> {
    Ok(Json(MeResponse {
        user: UserPayload {
            id: authed.user_id,
            public_id: authed.public_id,
            email: authed.email.unwrap_or_default(),
        },
        session: MeSession {
            id: authed.session_id,
            expires_at: authed.expires_at,
        },
    }))
}

async fn logout(State(state): State<AppState>, authed: AuthedUser) -> AppResult<StatusCode> {
    service::logout(&state, &authed.session_id).await?;
    Ok(StatusCode::NO_CONTENT)
}

async fn list_sessions(
    State(state): State<AppState>,
    authed: AuthedUser,
) -> AppResult<Json<SessionListResponse>> {
    let items = service::list_sessions(&state, &authed.user_id, &authed.session_id).await?;
    Ok(Json(SessionListResponse {
        total: items.len(),
        items,
    }))
}

async fn revoke_session(
    State(state): State<AppState>,
    authed: AuthedUser,
    Path(session_id): Path<String>,
) -> AppResult<Json<RevokeResponse>> {
    if session_id.len() > 64 {
        return Err(AppError::bad_request("invalid_session", "会话标识不正确"));
    }
    let revoked = service::revoke_session(&state, &authed.user_id, &session_id).await?;
    Ok(Json(RevokeResponse { revoked }))
}
