//! 进程内共享状态。

use std::sync::Arc;

use sqlx::SqlitePool;
use tokio::sync::Mutex;

use crate::auth::mail::MailSender;
use crate::config::Config;
use crate::error::AppResult;

#[derive(Clone)]
pub struct AppState {
    pub pool: SqlitePool,
    pub cfg: Arc<Config>,
    /// 单写者闸门：所有写事务必须先拿锁，保证 SQLite 不会并发写。
    pub write_lock: Arc<Mutex<()>>,
    pub mailer: Arc<dyn MailSender>,
}

impl AppState {
    pub async fn bootstrap(cfg: Config) -> AppResult<Self> {
        let pool = crate::db::connect(&cfg).await?;
        let mailer = crate::auth::mail::build_mailer(&cfg);
        Ok(Self {
            pool,
            cfg: Arc::new(cfg),
            write_lock: Arc::new(Mutex::new(())),
            mailer,
        })
    }
}
