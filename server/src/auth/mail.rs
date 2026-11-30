//! 可插拔邮件发送器。
//!
//! 本期只交付开发态实现（写日志）。生产接入 SMTP 时新增一个 `SmtpMailer`，
//! 在 `build_mailer` 里按配置返回即可，注册链路与接口契约不变。
//! 日志里只出现掩码邮箱，不记验证码以外的任何账号信息。

use std::sync::Arc;

use async_trait::async_trait;

use crate::config::Config;

#[async_trait]
pub trait MailSender: Send + Sync {
    async fn send_code(&self, to: &str, code: &str, purpose: &str) -> Result<(), String>;
}

/// 开发态：验证码写进服务端日志，调试时直接从终端抄。
pub struct ConsoleMailer;

#[async_trait]
impl MailSender for ConsoleMailer {
    async fn send_code(&self, to: &str, code: &str, purpose: &str) -> Result<(), String> {
        tracing::info!(
            email = %mask_email(to),
            code,
            purpose,
            "验证码（开发态发送器：未真实发送邮件）"
        );
        Ok(())
    }
}

/// 生产未配置 SMTP 时的兜底：明确失败，不假装发送成功。
/// 本期默认走 ConsoleMailer，这个实现留给部署方按需切换。
#[allow(dead_code)]
pub struct UnconfiguredMailer;

#[async_trait]
impl MailSender for UnconfiguredMailer {
    async fn send_code(&self, _to: &str, _code: &str, _purpose: &str) -> Result<(), String> {
        Err("邮件服务未配置".to_string())
    }
}

pub fn build_mailer(cfg: &Config) -> Arc<dyn MailSender> {
    // 生产部署时在此按 cfg 选择 SmtpMailer；当前仅开发态实现。
    let _ = cfg;
    Arc::new(ConsoleMailer)
}

/// `linzhiyuan@example.com` → `li***@example.com`
pub fn mask_email(email: &str) -> String {
    match email.split_once('@') {
        Some((local, domain)) => {
            let head: String = local.chars().take(2).collect();
            format!("{head}***@{domain}")
        }
        None => "***".to_string(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn masks_local_part() {
        assert_eq!(mask_email("linzhiyuan@example.com"), "li***@example.com");
        assert_eq!(mask_email("bad-input"), "***");
    }
}
