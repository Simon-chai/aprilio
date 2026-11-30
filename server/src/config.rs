//! 服务端配置：全部来自环境变量，带默认值便于本地起服务。

use std::path::PathBuf;

#[derive(Debug, Clone)]
pub struct Config {
    /// 监听地址，例如 127.0.0.1:8787
    pub bind: String,
    /// SQLite 文件路径
    pub db_path: PathBuf,
    /// 同步文件落盘根目录
    pub files_root: PathBuf,
    /// 允许的 Web 来源；为空时开发态放开全部（生产必须配置）
    pub web_origins: Vec<String>,
    /// 会话有效期（天）
    pub session_ttl_days: i64,
    /// 是否在响应里回显验证码（仅开发态；生产必须为 false）
    pub expose_dev_code: bool,
    /// AI 代理：服务端持有的密钥，浏览器永远拿不到
    pub ai_provider: Option<String>,
    pub ai_api_key: Option<String>,
    pub ai_base_url: Option<String>,
    pub ai_model: Option<String>,
}

fn env_or(key: &str, default: &str) -> String {
    std::env::var(key)
        .ok()
        .map(|v| v.trim().to_string())
        .filter(|v| !v.is_empty())
        .unwrap_or_else(|| default.to_string())
}

fn env_flag(key: &str, default: bool) -> bool {
    match std::env::var(key) {
        Ok(raw) => matches!(
            raw.trim().to_ascii_lowercase().as_str(),
            "1" | "true" | "yes" | "on"
        ),
        Err(_) => default,
    }
}

fn env_opt(key: &str) -> Option<String> {
    std::env::var(key)
        .ok()
        .map(|v| v.trim().to_string())
        .filter(|v| !v.is_empty())
}

impl Config {
    pub fn from_env() -> Self {
        let db_path = PathBuf::from(env_or("APRILIO_SERVER_DB", "data/aprilio-server.db"));
        let files_root = PathBuf::from(env_or("APRILIO_SERVER_FILES", "data/files"));
        let web_origins = env_or("APRILIO_WEB_ORIGINS", "")
            .split(',')
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty())
            .collect();

        Self {
            bind: env_or("APRILIO_SERVER_BIND", "127.0.0.1:8787"),
            db_path,
            files_root,
            web_origins,
            session_ttl_days: env_or("APRILIO_SESSION_TTL_DAYS", "30")
                .parse()
                .unwrap_or(30),
            // 默认跟随编译模式：debug 构建回显验证码，release 一律不回显。
            expose_dev_code: env_flag("APRILIO_EXPOSE_DEV_CODE", cfg!(debug_assertions)),
            ai_provider: env_opt("APRILIO_AI_PROVIDER"),
            ai_api_key: env_opt("APRILIO_AI_API_KEY"),
            ai_base_url: env_opt("APRILIO_AI_BASE_URL"),
            ai_model: env_opt("APRILIO_AI_MODEL"),
        }
    }
}
