//! 云同步接口骨架：文件元数据 + 内容存取。
//!
//! 本期形态是「本机 → 云端」的单向可用路径，接口按双向同步设计：
//! - `manifest` 给出当前云端全量清单（后续可加 cursor 做增量）；
//! - `PUT/GET/DELETE files/{*path}` 幂等，按 sha256 去重语义天然支持重试。
//!
//! 内容存储落 `files_root/<user_id>/<rel_path>`。换对象存储时只改本文件的
//! 读写实现，接口与客户端不变。

use axum::body::{Body, Bytes};
use axum::extract::{Path, State};
use axum::http::{header, StatusCode};
use axum::response::{IntoResponse, Response};
use axum::routing::{get, put};
use axum::{Json, Router};
use serde::Serialize;
use sha2::{Digest, Sha256};
use uuid::Uuid;

use crate::auth::extractor::AuthedUser;
use crate::db::now;
use crate::error::{AppError, AppResult};
use crate::state::AppState;

const MAX_FILE_BYTES: usize = 20 * 1024 * 1024;

pub fn router() -> Router<AppState> {
    Router::new()
        .route("/api/v1/sync/manifest", get(manifest))
        .route(
            "/api/v1/sync/files/{*path}",
            put(upload).get(download).delete(remove),
        )
}

#[derive(Debug, Serialize, sqlx::FromRow)]
pub struct FileItem {
    pub rel_path: String,
    pub sha256: String,
    pub byte_size: i64,
    pub revision: i64,
    pub updated_at: String,
}

#[derive(Debug, Serialize)]
pub struct ManifestResponse {
    pub files: Vec<FileItem>,
    pub cursor: i64,
    pub total_bytes: i64,
}

#[derive(Debug, Serialize)]
pub struct UploadResponse {
    pub rel_path: String,
    pub sha256: String,
    pub byte_size: i64,
    pub revision: i64,
    pub deduplicated: bool,
}

/// 拒绝绝对路径、`..`、空段与超长路径，杜绝目录穿越。
fn safe_rel_path(raw: &str) -> AppResult<String> {
    let normalized = raw.replace('\\', "/");
    let trimmed = normalized.trim_matches('/');
    if trimmed.is_empty() || trimmed.chars().count() > 512 {
        return Err(AppError::bad_request("invalid_path", "文件路径不正确"));
    }
    if trimmed
        .split('/')
        .any(|segment| segment.is_empty() || segment == "." || segment == "..")
    {
        return Err(AppError::bad_request("invalid_path", "文件路径不正确"));
    }
    Ok(trimmed.to_string())
}

fn hex_digest(bytes: &[u8]) -> String {
    let mut hasher = Sha256::new();
    hasher.update(bytes);
    format!("{:x}", hasher.finalize())
}

async fn manifest(
    State(state): State<AppState>,
    authed: AuthedUser,
) -> AppResult<Json<ManifestResponse>> {
    let files = sqlx::query_as::<_, FileItem>(
        "SELECT rel_path, sha256, byte_size, revision, updated_at
           FROM user_files
          WHERE user_id = ? AND deleted_at IS NULL
          ORDER BY rel_path",
    )
    .bind(&authed.user_id)
    .fetch_all(&state.pool)
    .await?;

    let total_bytes = files.iter().map(|f| f.byte_size).sum();

    Ok(Json(ManifestResponse {
        files,
        cursor: 0,
        total_bytes,
    }))
}

async fn upload(
    State(state): State<AppState>,
    authed: AuthedUser,
    Path(raw_path): Path<String>,
    body: Bytes,
) -> AppResult<Json<UploadResponse>> {
    let rel_path = safe_rel_path(&raw_path)?;
    if body.len() > MAX_FILE_BYTES {
        return Err(AppError::bad_request("file_too_large", "单个文件不能超过 20MB"));
    }

    let sha256 = hex_digest(&body);
    let byte_size = body.len() as i64;

    let existing: Option<(String, i64)> = sqlx::query_as(
        "SELECT sha256, revision FROM user_files
          WHERE user_id = ? AND rel_path = ?",
    )
    .bind(&authed.user_id)
    .bind(&rel_path)
    .fetch_optional(&state.pool)
    .await?;

    let target = state
        .cfg
        .files_root
        .join(&authed.user_id)
        .join(&rel_path);

    let unchanged = existing
        .as_ref()
        .map(|(hash, _)| hash == &sha256)
        .unwrap_or(false);
    if !unchanged {
        if let Some(parent) = target.parent() {
            tokio::fs::create_dir_all(parent).await.map_err(AppError::internal)?;
        }
        let tmp = target.with_extension("uploading");
        tokio::fs::write(&tmp, &body)
            .await
            .map_err(AppError::internal)?;
        tokio::fs::rename(&tmp, &target)
            .await
            .map_err(AppError::internal)?;
    }

    let stamp = now();
    let _guard = state.write_lock.lock().await;
    if existing.is_some() {
        sqlx::query(
            "UPDATE user_files
                SET sha256 = ?, byte_size = ?, deleted_at = NULL,
                    revision = revision + 1, updated_at = ?
              WHERE user_id = ? AND rel_path = ?",
        )
        .bind(&sha256)
        .bind(byte_size)
        .bind(&stamp)
        .bind(&authed.user_id)
        .bind(&rel_path)
        .execute(&state.pool)
        .await?;
    } else {
        sqlx::query(
            "INSERT INTO user_files
               (id, user_id, rel_path, sha256, byte_size, revision, created_at, updated_at)
             VALUES (?, ?, ?, ?, ?, 1, ?, ?)",
        )
        .bind(Uuid::new_v4().to_string())
        .bind(&authed.user_id)
        .bind(&rel_path)
        .bind(&sha256)
        .bind(byte_size)
        .bind(&stamp)
        .bind(&stamp)
        .execute(&state.pool)
        .await?;
    }
    drop(_guard);

    let revision: i64 = sqlx::query_scalar(
        "SELECT revision FROM user_files WHERE user_id = ? AND rel_path = ?",
    )
    .bind(&authed.user_id)
    .bind(&rel_path)
    .fetch_one(&state.pool)
    .await?;

    Ok(Json(UploadResponse {
        rel_path,
        sha256,
        byte_size,
        revision,
        deduplicated: unchanged,
    }))
}

async fn download(
    State(state): State<AppState>,
    authed: AuthedUser,
    Path(raw_path): Path<String>,
) -> AppResult<Response> {
    let rel_path = safe_rel_path(&raw_path)?;

    let found: Option<i64> = sqlx::query_scalar(
        "SELECT 1 FROM user_files
          WHERE user_id = ? AND rel_path = ? AND deleted_at IS NULL",
    )
    .bind(&authed.user_id)
    .bind(&rel_path)
    .fetch_optional(&state.pool)
    .await?;
    if found.is_none() {
        return Err(AppError::api(
            StatusCode::NOT_FOUND,
            "file_not_found",
            "云端没有这个文件",
        ));
    }

    let target = state
        .cfg
        .files_root
        .join(&authed.user_id)
        .join(&rel_path);
    let bytes = tokio::fs::read(&target).await.map_err(|err| {
        tracing::error!(error = %err, "云端文件读取失败");
        AppError::api(
            StatusCode::NOT_FOUND,
            "file_not_found",
            "云端没有这个文件",
        )
    })?;

    Ok((
        [
            (header::CONTENT_TYPE, "application/octet-stream"),
            (header::CACHE_CONTROL, "no-store"),
        ],
        Body::from(bytes),
    )
        .into_response())
}

async fn remove(
    State(state): State<AppState>,
    authed: AuthedUser,
    Path(raw_path): Path<String>,
) -> AppResult<Json<serde_json::Value>> {
    let rel_path = safe_rel_path(&raw_path)?;
    let target = state
        .cfg
        .files_root
        .join(&authed.user_id)
        .join(&rel_path);

    let _guard = state.write_lock.lock().await;
    let affected = sqlx::query(
        "UPDATE user_files SET deleted_at = ?, updated_at = ?
          WHERE user_id = ? AND rel_path = ? AND deleted_at IS NULL",
    )
    .bind(now())
    .bind(now())
    .bind(&authed.user_id)
    .bind(&rel_path)
    .execute(&state.pool)
    .await?
    .rows_affected();
    drop(_guard);

    // 磁盘删除失败不影响软删结果（留待清理任务）
    if affected > 0 {
        let _ = tokio::fs::remove_file(&target).await;
    }

    Ok(Json(serde_json::json!({ "removed": affected > 0 })))
}
