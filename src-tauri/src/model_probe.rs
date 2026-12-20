use serde::Serialize;
use std::process::Command;

#[derive(Serialize, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ProbeResult {
    pub ok: bool,
    pub status: u16,
    pub message: String,
}

pub fn normalize_base_url(input: &str) -> String {
    let trimmed = input.trim().trim_end_matches('/');
    if trimmed.starts_with("http://") || trimmed.starts_with("https://") {
        trimmed.to_string()
    } else {
        format!("https://{trimmed}")
    }
}

pub fn models_url(base_url: &str) -> String {
    format!("{}/models", normalize_base_url(base_url))
}

/// Performs a real HTTP probe (GET /models) through macOS curl so the Tauri WebView is not limited by CORS.
#[tauri::command]
pub fn test_model_connection(
    provider: String,
    base_url: String,
    api_key: String,
) -> Result<ProbeResult, String> {
    let url = base_url.trim();
    let key = api_key.trim();
    let name = provider.trim();
    if url.is_empty() || key.is_empty() {
        return Err("请先填写服务地址、API Key 与模型名。".into());
    }
    let endpoint = models_url(url);
    let mut command = Command::new("/usr/bin/curl");
    command
        .args([
            "--silent",
            "--show-error",
            "--location",
            "--max-time",
            "8",
            "--output",
            "-",
            "--write-out",
            "\n%{http_code}",
        ]);
    if name.eq_ignore_ascii_case("anthropic") {
        command
            .arg("-H")
            .arg(format!("x-api-key: {key}"))
            .arg("-H")
            .arg("anthropic-version: 2023-06-01");
    } else {
        command.arg("-H").arg(format!("Authorization: Bearer {key}"));
    }
    let output = command
        .arg(&endpoint)
        .output()
        .map_err(|error| format!("无法发起连接测试：{error}"))?;
    if !output.status.success() {
        let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();
        return Err(if stderr.is_empty() {
            "连接失败：无法访问服务地址，请检查地址是否正确。".to_string()
        } else {
            format!("连接失败：{stderr}")
        });
    }
    let stdout = String::from_utf8_lossy(&output.stdout);
    let mut parts = stdout.rsplitn(2, '\n');
    let status_text = parts.next().unwrap_or("").trim();
    let body = parts.next().unwrap_or("");
    let status = status_text.parse::<u16>().unwrap_or(0);
    if status == 0 {
        return Err("连接失败：没有收到有效的 HTTP 响应。".into());
    }
    let ok = (200..300).contains(&status);
    let message = if ok {
        "连接成功".to_string()
    } else {
        let snippet: String = body.trim().chars().take(80).collect();
        if snippet.is_empty() {
            format!("服务返回 HTTP {status}")
        } else {
            format!("服务返回 HTTP {status}：{snippet}")
        }
    };
    Ok(ProbeResult { ok, status, message })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn normalizes_urls_for_probing() {
        assert_eq!(normalize_base_url("api.openai.com/v1/"), "https://api.openai.com/v1");
        assert_eq!(normalize_base_url("http://127.0.0.1:4199/test-model/"), "http://127.0.0.1:4199/test-model");
        assert_eq!(models_url("api.openai.com/v1"), "https://api.openai.com/v1/models");
    }

    #[test]
    fn rejects_missing_fields_before_network() {
        let error = test_model_connection("openai-compatible".into(), "".into(), "key".into()).unwrap_err();
        assert!(error.contains("请先填写"));
        let error = test_model_connection("openai-compatible".into(), "https://example.com/v1".into(), " ".into()).unwrap_err();
        assert!(error.contains("请先填写"));
    }
}
