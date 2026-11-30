//! 统一错误模型：对外只暴露 `{ error: { code, message } }`，内部错误不泄漏细节。

use axum::http::StatusCode;
use axum::response::{IntoResponse, Response};
use axum::Json;
use serde_json::json;

#[derive(Debug, thiserror::Error)]
pub enum AppError {
    /// 可预期的业务错误：状态码 + 稳定错误码 + 中文文案
    #[error("{message}")]
    Api {
        status: StatusCode,
        code: &'static str,
        message: String,
    },
    /// 数据库 / IO / 序列化等内部故障
    #[error("内部错误：{0}")]
    Internal(String),
}

impl AppError {
    pub fn api(status: StatusCode, code: &'static str, message: impl Into<String>) -> Self {
        Self::Api {
            status,
            code,
            message: message.into(),
        }
    }

    pub fn bad_request(code: &'static str, message: impl Into<String>) -> Self {
        Self::api(StatusCode::BAD_REQUEST, code, message)
    }

    pub fn unauthorized(code: &'static str, message: impl Into<String>) -> Self {
        Self::api(StatusCode::UNAUTHORIZED, code, message)
    }

    pub fn conflict(code: &'static str, message: impl Into<String>) -> Self {
        Self::api(StatusCode::CONFLICT, code, message)
    }

    pub fn too_many(message: impl Into<String>) -> Self {
        Self::api(StatusCode::TOO_MANY_REQUESTS, "rate_limited", message)
    }

    pub fn internal(err: impl std::fmt::Display) -> Self {
        Self::Internal(err.to_string())
    }
}

impl From<sqlx::Error> for AppError {
    fn from(value: sqlx::Error) -> Self {
        AppError::Internal(format!("sqlx: {value}"))
    }
}

impl IntoResponse for AppError {
    fn into_response(self) -> Response {
        match self {
            AppError::Api {
                status,
                code,
                message,
            } => (status, Json(json!({ "error": { "code": code, "message": message } })))
                .into_response(),
            AppError::Internal(detail) => {
                // 细节只进日志，不回传客户端
                tracing::error!(error = %detail, "服务端内部错误");
                (
                    StatusCode::INTERNAL_SERVER_ERROR,
                    Json(json!({
                        "error": { "code": "internal_error", "message": "服务暂时不可用，请稍后重试" }
                    })),
                )
                    .into_response()
            }
        }
    }
}

pub type AppResult<T> = Result<T, AppError>;
