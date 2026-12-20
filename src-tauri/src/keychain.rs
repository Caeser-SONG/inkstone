use serde::Serialize;
use std::process::{Command, Output};

/// macOS Keychain service / account used for the global model API key.
/// Stored with: security add-generic-password -a model-config -s com.inkstone.studio.api-key
pub const KEYCHAIN_SERVICE: &str = "com.inkstone.studio.api-key";
pub const KEYCHAIN_ACCOUNT: &str = "model-config";

#[derive(Serialize, Clone, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct KeyStatus {
    pub configured: bool,
    pub masked: String,
}

fn run_security(args: &[&str]) -> Result<Output, String> {
    Command::new("/usr/bin/security")
        .args(args)
        .output()
        .map_err(|error| format!("无法访问系统钥匙串：{error}"))
}

fn is_not_found(output: &Output) -> bool {
    if output.status.code() == Some(44) {
        return true;
    }
    let stderr = String::from_utf8_lossy(&output.stderr).to_lowercase();
    stderr.contains("could not be found") || stderr.contains("specified item could not be found")
}

fn mask_secret(_secret: &str) -> String {
    "••••••••".to_string()
}

#[tauri::command]
pub fn save_model_api_key(api_key: String) -> Result<KeyStatus, String> {
    let key = api_key.trim();
    if key.is_empty() {
        return Err("API Key 不能为空。".into());
    }
    let output = run_security(&[
        "add-generic-password",
        "-U",
        "-a",
        KEYCHAIN_ACCOUNT,
        "-s",
        KEYCHAIN_SERVICE,
        "-w",
        key,
    ])?;
    if !output.status.success() {
        let message = String::from_utf8_lossy(&output.stderr).trim().to_string();
        return Err(format!("无法写入系统钥匙串：{message}"));
    }
    Ok(KeyStatus {
        configured: true,
        masked: mask_secret(key),
    })
}

#[tauri::command]
pub fn read_model_api_key() -> Result<Option<String>, String> {
    let output = run_security(&[
        "find-generic-password",
        "-a",
        KEYCHAIN_ACCOUNT,
        "-s",
        KEYCHAIN_SERVICE,
        "-w",
    ])?;
    if output.status.success() {
        let value = String::from_utf8_lossy(&output.stdout).trim().to_string();
        return Ok(if value.is_empty() { None } else { Some(value) });
    }
    if is_not_found(&output) {
        return Ok(None);
    }
    let message = String::from_utf8_lossy(&output.stderr).trim().to_string();
    Err(format!("无法读取系统钥匙串：{message}"))
}

#[tauri::command]
pub fn model_api_key_status() -> Result<KeyStatus, String> {
    match read_model_api_key()? {
        Some(secret) => Ok(KeyStatus {
            configured: true,
            masked: mask_secret(&secret),
        }),
        None => Ok(KeyStatus {
            configured: false,
            masked: String::new(),
        }),
    }
}

#[tauri::command]
pub fn delete_model_api_key() -> Result<KeyStatus, String> {
    let output = run_security(&[
        "delete-generic-password",
        "-a",
        KEYCHAIN_ACCOUNT,
        "-s",
        KEYCHAIN_SERVICE,
    ])?;
    if output.status.success() || is_not_found(&output) {
        return Ok(KeyStatus {
            configured: false,
            masked: String::new(),
        });
    }
    let message = String::from_utf8_lossy(&output.stderr).trim().to_string();
    Err(format!("无法删除系统钥匙串中的 API Key：{message}"))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::os::unix::process::ExitStatusExt;

    #[test]
    fn masks_never_expose_secret() {
        let masked = mask_secret("sk-very-secret-value");
        assert_eq!(masked, "••••••••");
        assert!(!masked.contains("sk-"));
    }

    #[test]
    fn detects_missing_keychain_item() {
        let output = Output {
            status: std::process::ExitStatus::from_raw(44 << 8),
            stdout: Vec::new(),
            stderr: b"security: SecKeychainSearchCopyNext: The specified item could not be found in the keychain.".to_vec(),
        };
        assert!(is_not_found(&output));
    }

    #[test]
    fn keychain_constants_are_documented() {
        assert_eq!(KEYCHAIN_SERVICE, "com.inkstone.studio.api-key");
        assert_eq!(KEYCHAIN_ACCOUNT, "model-config");
    }
}
