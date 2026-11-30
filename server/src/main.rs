//! aprilio 服务端：账号、AI 代理、云同步。
//!
//! 独立二进制，与桌面端共享 SQLite / AI 协议经验，但不进安装包。

mod ai;
mod auth;
mod config;
mod db;
mod error;
mod state;
mod sync;

use axum::http::{header, HeaderValue, Method};
use axum::routing::get;
use axum::{Json, Router};
use tower_http::cors::{Any, CorsLayer};
use tower_http::limit::RequestBodyLimitLayer;
use tower_http::trace::TraceLayer;

use crate::config::Config;
use crate::state::AppState;

#[tokio::main]
async fn main() {
    // 本地开发：自动加载 .env。两种启动方式都覆盖：
    // - 在 server/ 下 `cargo run`（cwd=server）
    // - 在仓库根 `cargo run --manifest-path server/Cargo.toml`
    // 用 from_path 而不是 dotenv()/from_filename()：后者会向上遍历父目录，
    // 可能误读仓库外的 .env。已存在的进程环境变量优先（dotenvy 不覆盖）。
    let _ = dotenvy::from_path("server/.env").or_else(|_| dotenvy::from_path(".env"));

    tracing_subscriber::fmt()
        .with_env_filter(
            tracing_subscriber::EnvFilter::try_from_default_env()
                .unwrap_or_else(|_| "aprilio_server=info,tower_http=warn".into()),
        )
        .init();

    let cfg = Config::from_env();
    let bind = cfg.bind.clone();
    let origins = cfg.web_origins.clone();

    let state = AppState::bootstrap(cfg)
        .await
        .expect("服务端初始化失败（数据库或目录不可用）");

    let app = Router::new()
        .route("/api/v1/health", get(health))
        .merge(auth::routes::router())
        .merge(ai::routes::router())
        .merge(sync::routes::router())
        .layer(cors_layer(&origins))
        .layer(TraceLayer::new_for_http())
        // 同步上传需要比普通 JSON 更大的体积上限
        .layer(RequestBodyLimitLayer::new(32 * 1024 * 1024))
        .with_state(state);

    let listener = tokio::net::TcpListener::bind(&bind)
        .await
        .unwrap_or_else(|err| panic!("无法监听 {bind}: {err}"));

    tracing::info!(addr = %bind, "aprilio 服务端启动");

    axum::serve(listener, app)
        .with_graceful_shutdown(async {
            let _ = tokio::signal::ctrl_c().await;
            tracing::info!("收到退出信号");
        })
        .await
        .expect("服务端异常退出");
}

async fn health() -> Json<serde_json::Value> {
    Json(serde_json::json!({
        "status": "ok",
        "service": "aprilio-server",
        "version": env!("CARGO_PKG_VERSION"),
    }))
}

/// 生产必须配置 `APRILIO_WEB_ORIGINS`；留空时仅放开开发态。
fn cors_layer(origins: &[String]) -> CorsLayer {
    let layer = CorsLayer::new()
        .allow_methods([
            Method::GET,
            Method::POST,
            Method::PUT,
            Method::DELETE,
            Method::OPTIONS,
        ])
        .allow_headers([
            header::AUTHORIZATION,
            header::CONTENT_TYPE,
            header::ACCEPT,
        ]);

    if origins.is_empty() {
        tracing::warn!("未配置 APRILIO_WEB_ORIGINS，CORS 放开全部来源（仅限本地开发）");
        layer.allow_origin(Any)
    } else {
        let list: Vec<HeaderValue> = origins
            .iter()
            .filter_map(|origin| origin.parse::<HeaderValue>().ok())
            .collect();
        layer.allow_origin(list)
    }
}
