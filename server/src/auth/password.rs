//! 密码哈希与策略。
//!
//! 存储格式与 Thoughts 对齐，便于两边运维经验复用：
//! `scrypt$n=16384,r=8,p=1$<b64_salt>$<b64_digest>`

use base64::engine::general_purpose::STANDARD as B64;
use base64::Engine as _;
use rand::RngCore;
use scrypt::{scrypt, Params};
use subtle::ConstantTimeEq;

pub const ALGORITHM: &str = "scrypt";
pub const PASSWORD_MIN_LENGTH: usize = 8;
pub const PASSWORD_MAX_LENGTH: usize = 256;

const LOG_N: u8 = 14; // n = 16384，单次约 16MB
const R: u32 = 8;
const P: u32 = 1;
const DKLEN: usize = 32;
const SALT_BYTES: usize = 16;

/// 常见弱密码小表：命中即拒绝（完整字典后续可替换为文件加载）。
const COMMON_PASSWORDS: &[&str] = &[
    "12345678",
    "123456789",
    "1234567890",
    "password",
    "password1",
    "password123",
    "qwerty123",
    "abc123456",
    "11111111",
    "88888888",
    "iloveyou",
    "admin123",
];

fn params() -> Params {
    Params::new(LOG_N, R, P, DKLEN).expect("scrypt 参数为常量，不会失败")
}

pub fn hash_password(password: &str) -> String {
    let mut salt = [0u8; SALT_BYTES];
    rand::thread_rng().fill_bytes(&mut salt);
    let mut digest = [0u8; DKLEN];
    scrypt(password.as_bytes(), &salt, &params(), &mut digest)
        .expect("scrypt 计算不应失败");
    format!(
        "{ALGORITHM}$n={},r={},p={}${}${}",
        (1u32 << LOG_N),
        R,
        P,
        B64.encode(salt),
        B64.encode(digest)
    )
}

/// 常量时间校验；格式不合法一律视为不匹配，不抛错。
pub fn verify_password(password: &str, stored: &str) -> bool {
    let Some(parsed) = parse(stored) else {
        return false;
    };
    let mut digest = [0u8; DKLEN];
    if scrypt(password.as_bytes(), &parsed.salt, &parsed.params, &mut digest).is_err() {
        return false;
    }
    digest.ct_eq(&parsed.digest).into()
}

/// 邮箱不存在时也花掉一次同等开销，避免用响应时间判断邮箱是否注册。
pub fn burn_password_check(password: &str) {
    let dummy = "scrypt$n=16384,r=8,p=1$AAAAAAAAAAAAAAAAAAAAAA==$AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=";
    let _ = verify_password(password, dummy);
}

struct Parsed {
    params: Params,
    salt: Vec<u8>,
    digest: Vec<u8>,
}

fn parse(stored: &str) -> Option<Parsed> {
    let parts: Vec<&str> = stored.split('$').collect();
    if parts.len() != 4 || parts[0] != ALGORITHM {
        return None;
    }
    let mut n = 0u32;
    let (mut r, mut p) = (0u32, 0u32);
    for item in parts[1].split(',') {
        let (key, value) = item.split_once('=')?;
        let value: u32 = value.parse().ok()?;
        match key.trim() {
            "n" => n = value,
            "r" => r = value,
            "p" => p = value,
            _ => return None,
        }
    }
    if n < 2 || !n.is_power_of_two() {
        return None;
    }
    let log_n = n.trailing_zeros() as u8;
    let params = Params::new(log_n, r, p, DKLEN).ok()?;
    let salt = B64.decode(parts[2]).ok()?;
    let digest = B64.decode(parts[3]).ok()?;
    if digest.len() != DKLEN || salt.is_empty() {
        return None;
    }
    Some(Parsed {
        params,
        salt,
        digest,
    })
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum PolicyViolation {
    TooShort,
    TooLong,
    EqualsEmail,
    TooCommon,
    ControlChar,
}

impl PolicyViolation {
    pub fn message(self) -> &'static str {
        match self {
            Self::TooShort => "密码至少 8 位",
            Self::TooLong => "密码最多 256 位",
            Self::EqualsEmail => "密码不能与邮箱相同",
            Self::TooCommon => "密码过于简单，请更换",
            Self::ControlChar => "密码不能包含控制字符",
        }
    }
}

pub fn check_password_policy(password: &str, email: &str) -> Result<(), PolicyViolation> {
    if password.chars().count() < PASSWORD_MIN_LENGTH {
        return Err(PolicyViolation::TooShort);
    }
    if password.chars().count() > PASSWORD_MAX_LENGTH {
        return Err(PolicyViolation::TooLong);
    }
    if password.chars().any(char::is_control) {
        return Err(PolicyViolation::ControlChar);
    }
    let lowered = password.to_ascii_lowercase();
    if lowered == email.to_ascii_lowercase() {
        return Err(PolicyViolation::EqualsEmail);
    }
    if COMMON_PASSWORDS.contains(&lowered.as_str()) {
        return Err(PolicyViolation::TooCommon);
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn hash_roundtrip() {
        let stored = hash_password("A-good-pass-2026");
        assert!(verify_password("A-good-pass-2026", &stored));
        assert!(!verify_password("wrong-pass-2026", &stored));
    }

    #[test]
    fn malformed_hash_is_rejected() {
        assert!(!verify_password("whatever", "not-a-hash"));
        assert!(!verify_password("whatever", ""));
    }

    #[test]
    fn policy_rejects_short_and_common() {
        assert_eq!(
            check_password_policy("short", "a@b.com"),
            Err(PolicyViolation::TooShort)
        );
        assert_eq!(
            check_password_policy("password123", "a@b.com"),
            Err(PolicyViolation::TooCommon)
        );
        assert!(check_password_policy("A-good-pass-2026", "a@b.com").is_ok());
    }
}
