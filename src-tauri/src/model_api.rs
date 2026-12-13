use serde::Serialize;
use std::{
    collections::HashMap,
    io::Write,
    process::{Command, Stdio},
};

#[derive(Serialize)]
pub struct EnvironmentKey {
    name: &'static str,
    value: String,
    source: &'static str,
}

const ENVIRONMENT_KEYS: &[(&str, &[&str])] = &[
    ("deepseek", &["DEEPSEEK_API_KEY"]),
    ("kimi", &["MOONSHOT_API_KEY", "KIMI_API_KEY"]),
    ("mimo", &["MIMO_API_KEY", "XIAOMI_MIMO_API_KEY"]),
    ("minimax", &["MINIMAX_API_KEY", "MINIMAX_CN_API_KEY"]),
];

fn environment_value(name: &str) -> Option<(String, &'static str)> {
    let nonempty = |value: String| {
        let value = value.trim();
        (!value.is_empty()).then(|| value.to_owned())
    };
    if let Some(value) = std::env::var(name).ok().and_then(nonempty) {
        return Some((value, "进程环境"));
    }
    #[cfg(target_os = "macos")]
    {
        let output = Command::new("/bin/launchctl")
            .args(["getenv", name])
            .output()
            .ok()?;
        if output.status.success() {
            return String::from_utf8(output.stdout)
                .ok()
                .and_then(nonempty)
                .map(|value| (value, "macOS 登录会话"));
        }
    }
    None
}

#[cfg(target_os = "macos")]
fn zsh_model_keys() -> HashMap<String, (String, &'static str)> {
    let Some(directory) = std::env::var_os("ZDOTDIR")
        .map(std::path::PathBuf::from)
        .or_else(dirs::home_dir)
    else {
        return HashMap::new();
    };
    // Read only literal assignments of known keys. Never source shell scripts.
    let pattern = regex::Regex::new(
        r#"^\s*(?:export[ \t]+)?([A-Z0-9_]+)\s*=\s*(?:'([^']*)'|"([^"\$`]+)"|([^\s#"'\$`]+))[ \t]*(?:#.*)?$"#,
    ).expect("literal shell assignment matcher");
    let mut keys = HashMap::new();
    for file in [".zshenv", ".zprofile", ".zshrc", ".zlogin"] {
        let Ok(contents) = std::fs::read_to_string(directory.join(file)) else {
            continue;
        };
        for line in contents.lines() {
            let Some(parts) = pattern.captures(line) else {
                continue;
            };
            let name = &parts[1];
            if !ENVIRONMENT_KEYS
                .iter()
                .any(|(_, names)| names.contains(&name))
            {
                continue;
            }
            let value = (2..=4)
                .find_map(|index| parts.get(index))
                .map(|part| part.as_str().trim());
            if let Some(value) =
                value.filter(|value| !value.is_empty() && !value.chars().any(char::is_control))
            {
                keys.insert(name.to_owned(), (value.to_owned(), file));
            } else {
                keys.remove(name);
            }
        }
    }
    keys
}

#[tauri::command]
pub async fn read_model_environment() -> Result<HashMap<&'static str, EnvironmentKey>, String> {
    tauri::async_runtime::spawn_blocking(|| {
        #[cfg(target_os = "macos")]
        let shell_keys = zsh_model_keys();
        ENVIRONMENT_KEYS
            .iter()
            .filter_map(|&(provider, names)| {
                names.iter().find_map(|&name| {
                    let found = environment_value(name);
                    #[cfg(target_os = "macos")]
                    let found = found.or_else(|| shell_keys.get(name).cloned());
                    found.map(|(value, source)| {
                        (
                            provider,
                            EnvironmentKey {
                                name,
                                value,
                                source,
                            },
                        )
                    })
                })
            })
            .collect()
    })
    .await
    .map_err(|_| "无法读取模型环境配置。".to_string())
}

#[derive(Serialize)]
pub struct ModelResponse {
    status: u16,
    body: String,
}

fn call_model_api(
    url: String,
    api_key: String,
    mimo_auth: bool,
    body: Option<String>,
    timeout_seconds: u64,
) -> Result<ModelResponse, String> {
    let url = tauri::Url::parse(&url).map_err(|_| "接口地址无效。")?;
    let endpoint = if body.is_some() {
        "/chat/completions"
    } else {
        "/models"
    };
    if !matches!(url.scheme(), "http" | "https")
        || url.host().is_none()
        || !url.username().is_empty()
        || url.password().is_some()
        || !url.path().ends_with(endpoint)
        || url.fragment().is_some()
    {
        return Err("不支持的模型接口地址。".to_owned());
    }
    if api_key.is_empty() || api_key.chars().any(char::is_control) {
        return Err("API Key 缺失或格式无效。".to_owned());
    }
    let auth = if mimo_auth {
        format!("api-key: {api_key}")
    } else {
        format!("Authorization: Bearer {api_key}")
    };
    // Pass credentials and request content through stdin so they never appear in process arguments.
    let mut config = format!(
        "header = {}\n",
        serde_json::to_string(&auth).map_err(|_| "无法编码请求。")?
    );
    if let Some(ref body) = body {
        config.push_str("header = \"Content-Type: application/json\"\n");
        config.push_str(&format!(
            "data-binary = {}\n",
            serde_json::to_string(body).map_err(|_| "无法编码请求。")?
        ));
    }
    #[cfg(target_os = "macos")]
    let curl = "/usr/bin/curl";
    #[cfg(not(target_os = "macos"))]
    let curl = "curl";
    let max_timeout = if body.is_some() { 180 } else { 15 };
    let timeout = timeout_seconds.clamp(1, max_timeout).to_string();
    let mut process = Command::new(curl)
        .args([
            "--disable",
            "--silent",
            "--globoff",
            "--proto",
            "=http,https",
            "--connect-timeout",
            "8",
            "--max-time",
            timeout.as_str(),
            "--max-filesize",
            "10485760",
            "--write-out",
            "\n%{http_code}",
            "--config",
            "-",
            "--url",
        ])
        .arg(url.as_str())
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .map_err(|_| "无法启动本地模型网络请求。")?;
    let written = process
        .stdin
        .take()
        .ok_or("无法打开模型请求输入。")?
        .write_all(config.as_bytes());
    let output = process
        .wait_with_output()
        .map_err(|_| "无法读取模型服务响应。")?;
    if !output.status.success() {
        return Err(match output.status.code() {
            Some(28) => "连接模型服务超时。",
            _ => "无法连接模型服务，请检查网络和接口地址。",
        }
        .into());
    }
    written.map_err(|_| "无法发送模型请求。")?;
    let response = String::from_utf8(output.stdout).map_err(|_| "模型服务返回了无效内容。")?;
    let (body, code) = response.rsplit_once('\n').ok_or("模型服务未返回状态。")?;
    let status = code
        .parse::<u16>()
        .ok()
        .filter(|code| (200..600).contains(code))
        .ok_or("模型服务返回了无效状态。")?;
    Ok(ModelResponse {
        status,
        body: body.to_owned(),
    })
}

#[tauri::command]
pub async fn request_model_api(
    url: String,
    api_key: String,
    mimo_auth: bool,
    body: Option<String>,
    timeout_seconds: u64,
) -> Result<ModelResponse, String> {
    tauri::async_runtime::spawn_blocking(move || {
        call_model_api(url, api_key, mimo_auth, body, timeout_seconds)
    })
    .await
    .map_err(|_| "模型网络请求异常。".to_string())?
}
