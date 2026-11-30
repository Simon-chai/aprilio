//! 会话票与验证码的生成 / 摘要。

use rand::distributions::{Alphanumeric, DistString};
use rand::Rng;
use sha2::{Digest, Sha256};

pub const TOKEN_PREFIX: &str = "aprilio_sess_";
pub const TOKEN_RANDOM_LENGTH: usize = 32;
/// 展示用前缀长度：设备列表里只露这一段
pub const TOKEN_DISPLAY_LENGTH: usize = 12;

pub const CODE_TTL_SECONDS: i64 = 600;
pub const CODE_RESEND_SECONDS: i64 = 60;

pub struct IssuedToken {
    /// 明文只在签发响应里出现这一次
    pub token: String,
    pub hash: String,
    pub prefix: String,
}

pub fn issue_token() -> IssuedToken {
    let token = format!(
        "{TOKEN_PREFIX}{}",
        Alphanumeric.sample_string(&mut rand::thread_rng(), TOKEN_RANDOM_LENGTH)
    );
    let prefix = token.chars().take(TOKEN_DISPLAY_LENGTH).collect();
    IssuedToken {
        hash: hash_token(&token),
        prefix,
        token,
    }
}

pub fn hash_token(token: &str) -> String {
    let mut hasher = Sha256::new();
    hasher.update(token.as_bytes());
    format!("{:x}", hasher.finalize())
}

pub fn hash_code(code: &str) -> String {
    hash_token(code)
}

pub fn generate_code() -> String {
    let value: u32 = rand::thread_rng().gen_range(0..1_000_000);
    format!("{value:06}")
}

/// 常量时间比较两个摘要（验证码 / token 的摘要比较）。
pub fn digest_eq(a: &str, b: &str) -> bool {
    use subtle::ConstantTimeEq;
    a.as_bytes().ct_eq(b.as_bytes()).into()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn token_is_prefixed_and_hashed_once() {
        let issued = issue_token();
        assert!(issued.token.starts_with(TOKEN_PREFIX));
        assert_eq!(issued.hash, hash_token(&issued.token));
        assert_eq!(issued.prefix.len(), TOKEN_DISPLAY_LENGTH);
        assert_ne!(issued.hash, issued.token);
    }

    #[test]
    fn code_is_six_digits() {
        for _ in 0..32 {
            let code = generate_code();
            assert_eq!(code.len(), 6);
            assert!(code.chars().all(|c| c.is_ascii_digit()));
        }
    }
}
