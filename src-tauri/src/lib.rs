mod docx;
mod keychain;
mod model_probe;
mod native_store;

use base64::{engine::general_purpose::STANDARD, Engine as _};
use std::process::Command;
use std::{
    fs,
    time::{SystemTime, UNIX_EPOCH},
};

/// Extracts plain text from a local Word document.
/// `.docx` is parsed natively (zip + word/document.xml); `.doc` uses macOS textutil.
#[tauri::command]
fn extract_word_text(filename: String, contents_base64: String) -> Result<String, String> {
    let lower_name = filename.to_lowercase();
    if !(lower_name.ends_with(".doc") || lower_name.ends_with(".docx")) {
        return Err("只支持 .doc 或 .docx Word 文档。".into());
    }
    let bytes = STANDARD
        .decode(contents_base64)
        .map_err(|_| "无法读取 Word 文件内容。".to_string())?;
    if bytes.len() > 20 * 1024 * 1024 {
        return Err("Word 文件超过 20 MB，请拆分后再导入。".into());
    }
    if lower_name.ends_with(".docx") {
        return docx::extract_docx_text(&bytes);
    }
    let stamp = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_err(|_| "无法创建临时导入文件。".to_string())?
        .as_nanos();
    let path = std::env::temp_dir().join(format!(
        "inkstone-import-{}-{stamp}.doc",
        std::process::id()
    ));
    fs::write(&path, bytes).map_err(|error| format!("无法暂存 Word 文件：{error}"))?;
    let output = Command::new("/usr/bin/textutil")
        .args(["-convert", "txt", "-stdout"])
        .arg(&path)
        .output();
    let _ = fs::remove_file(&path);
    let output = output.map_err(|error| format!("无法启动 Word 导入：{error}"))?;
    if !output.status.success() {
        return Err(format!(
            "无法读取 Word 文档：{}",
            String::from_utf8_lossy(&output.stderr).trim()
        ));
    }
    let text = String::from_utf8_lossy(&output.stdout)
        .replace("\r\n", "\n")
        .trim()
        .to_string();
    if text.is_empty() {
        return Err("Word 文档中没有可导入的文本。".into());
    }
    Ok(text)
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .invoke_handler(tauri::generate_handler![
            extract_word_text,
            keychain::save_model_api_key,
            keychain::read_model_api_key,
            keychain::model_api_key_status,
            keychain::delete_model_api_key,
            model_probe::test_model_connection,
            native_store::load_native_store,
            native_store::migrate_web_store,
            native_store::put_native_entry,
            native_store::remove_native_entry,
            native_store::save_native_chapter
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
