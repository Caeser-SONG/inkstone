use flate2::read::DeflateDecoder;
use regex::Regex;
use std::io::Read;

fn read_u16(data: &[u8], offset: usize) -> Result<u16, String> {
    let bytes = data
        .get(offset..offset + 2)
        .ok_or_else(|| "Word 文档结构不完整。".to_string())?;
    Ok(u16::from_le_bytes([bytes[0], bytes[1]]))
}

fn read_u32(data: &[u8], offset: usize) -> Result<u32, String> {
    let bytes = data
        .get(offset..offset + 4)
        .ok_or_else(|| "Word 文档结构不完整。".to_string())?;
    Ok(u32::from_le_bytes([bytes[0], bytes[1], bytes[2], bytes[3]]))
}

fn find_eocd(data: &[u8]) -> Option<usize> {
    if data.len() < 22 {
        return None;
    }
    let latest = data.len() - 22;
    let earliest = latest.saturating_sub(65535);
    (earliest..=latest)
        .rev()
        .find(|&index| data.get(index..index + 4) == Some(&[0x50, 0x4b, 0x05, 0x06]))
}

fn extract_zip_entry(data: &[u8], target: &str) -> Result<Vec<u8>, String> {
    let eocd = find_eocd(data).ok_or_else(|| "不是有效的 docx（zip）文件。".to_string())?;
    let total_entries = read_u16(data, eocd + 10)? as usize;
    let cd_offset = read_u32(data, eocd + 16)? as usize;
    let mut offset = cd_offset;
    for _ in 0..total_entries {
        if data.get(offset..offset + 4) != Some(&[0x50, 0x4b, 0x01, 0x02]) {
            break;
        }
        let method = read_u16(data, offset + 10)?;
        let compressed_size = read_u32(data, offset + 20)? as usize;
        let name_len = read_u16(data, offset + 28)? as usize;
        let extra_len = read_u16(data, offset + 30)? as usize;
        let comment_len = read_u16(data, offset + 32)? as usize;
        let local_offset = read_u32(data, offset + 42)? as usize;
        let name_bytes = data
            .get(offset + 46..offset + 46 + name_len)
            .ok_or_else(|| "Word 文档目录损坏。".to_string())?;
        let name = String::from_utf8_lossy(name_bytes);
        if name == target {
            if data.get(local_offset..local_offset + 4) != Some(&[0x50, 0x4b, 0x03, 0x04]) {
                return Err("Word 文档本地文件头损坏。".to_string());
            }
            let local_name_len = read_u16(data, local_offset + 26)? as usize;
            let local_extra_len = read_u16(data, local_offset + 28)? as usize;
            let start = local_offset + 30 + local_name_len + local_extra_len;
            let end = start
                .checked_add(compressed_size)
                .ok_or_else(|| "Word 文档大小异常。".to_string())?;
            let compressed = data
                .get(start..end)
                .ok_or_else(|| "Word 文档内容不完整。".to_string())?;
            let mut output = Vec::new();
            match method {
                0 => output.extend_from_slice(compressed),
                8 => {
                    let mut decoder = DeflateDecoder::new(compressed);
                    decoder
                        .read_to_end(&mut output)
                        .map_err(|error| format!("无法解压 Word 文档：{error}"))?;
                }
                other => return Err(format!("不支持的 Word 压缩方式：{other}")),
            }
            return Ok(output);
        }
        offset += 46 + name_len + extra_len + comment_len;
    }
    Err(format!("Word 文档缺少 {target}。"))
}

fn decode_xml_entities(input: &str) -> String {
    let entity_re = Regex::new(r"&(#x[0-9a-fA-F]+|#[0-9]+|[a-zA-Z]+);").expect("valid entity regex");
    entity_re
        .replace_all(input, |caps: &regex::Captures| {
            let value = &caps[1];
            match value {
                "amp" => "&".to_string(),
                "lt" => "<".to_string(),
                "gt" => ">".to_string(),
                "quot" => "\"".to_string(),
                "apos" => "'".to_string(),
                _ if value.starts_with("#x") || value.starts_with("#X") => {
                    u32::from_str_radix(&value[2..], 16)
                        .ok()
                        .and_then(char::from_u32)
                        .map(|character| character.to_string())
                        .unwrap_or_default()
                }
                _ if value.starts_with('#') => value[1..]
                    .parse::<u32>()
                    .ok()
                    .and_then(char::from_u32)
                    .map(|character| character.to_string())
                    .unwrap_or_default(),
                _ => caps[0].to_string(),
            }
        })
        .into_owned()
}

/// Converts the XML of word/document.xml into plain text, keeping paragraph separation.
pub fn document_xml_to_text(xml: &str) -> String {
    let paragraph_re = Regex::new(r"(?s)<w:p(?:\s[^>]*)?>(.*?)</w:p>").expect("valid paragraph regex");
    let token_re =
        Regex::new(r"(?s)<w:t(?:\s[^>]*)?>(.*?)</w:t>|<w:tab\s*/>|<w:br\s*/>|<w:cr\s*/>")
            .expect("valid token regex");
    let mut paragraphs = Vec::new();
    for paragraph in paragraph_re.captures_iter(xml) {
        let inner = paragraph.get(1).map(|value| value.as_str()).unwrap_or("");
        let mut text = String::new();
        for token in token_re.captures_iter(inner) {
            if let Some(content) = token.get(1) {
                text.push_str(&decode_xml_entities(content.as_str()));
            } else {
                let whole = token.get(0).map(|value| value.as_str()).unwrap_or("");
                if whole.starts_with("<w:tab") {
                    text.push('\t');
                } else {
                    text.push('\n');
                }
            }
        }
        let cleaned = text
            .split('\n')
            .map(|line| line.trim_end())
            .collect::<Vec<_>>()
            .join("\n")
            .trim()
            .to_string();
        if !cleaned.is_empty() {
            paragraphs.push(cleaned);
        }
    }
    paragraphs.join("\n\n")
}

pub fn extract_docx_text(bytes: &[u8]) -> Result<String, String> {
    if bytes.len() > 20 * 1024 * 1024 {
        return Err("Word 文件超过 20 MB，请拆分后再导入。".into());
    }
    let document = extract_zip_entry(bytes, "word/document.xml")?;
    let xml = String::from_utf8(document).map_err(|_| "Word 文档 XML 不是 UTF-8 编码。".to_string())?;
    let text = document_xml_to_text(&xml);
    if text.trim().is_empty() {
        return Err("Word 文档中没有可导入的文本。".into());
    }
    Ok(text)
}

#[cfg(test)]
mod tests {
    use super::*;
    use flate2::write::DeflateEncoder;
    use flate2::Compression;
    use std::io::Write;

    fn build_zip(entries: &[(&str, &[u8], bool)]) -> Vec<u8> {
        let mut out = Vec::new();
        let mut central = Vec::new();
        for (name, content, deflate) in entries {
            let local_offset = out.len() as u32;
            let stored: Vec<u8>;
            let data: &[u8];
            let method: u16;
            if *deflate {
                let mut encoder = DeflateEncoder::new(Vec::new(), Compression::default());
                encoder.write_all(content).unwrap();
                stored = encoder.finish().unwrap();
                data = &stored;
                method = 8;
            } else {
                data = content;
                method = 0;
            }
            let crc = 0u32;
            out.extend_from_slice(&[0x50, 0x4b, 0x03, 0x04]);
            out.extend_from_slice(&20u16.to_le_bytes());
            out.extend_from_slice(&0u16.to_le_bytes());
            out.extend_from_slice(&method.to_le_bytes());
            out.extend_from_slice(&0u16.to_le_bytes());
            out.extend_from_slice(&0u16.to_le_bytes());
            out.extend_from_slice(&crc.to_le_bytes());
            out.extend_from_slice(&(data.len() as u32).to_le_bytes());
            out.extend_from_slice(&(content.len() as u32).to_le_bytes());
            out.extend_from_slice(&(name.len() as u16).to_le_bytes());
            out.extend_from_slice(&0u16.to_le_bytes());
            out.extend_from_slice(name.as_bytes());
            out.extend_from_slice(data);

            central.extend_from_slice(&[0x50, 0x4b, 0x01, 0x02]);
            central.extend_from_slice(&20u16.to_le_bytes());
            central.extend_from_slice(&20u16.to_le_bytes());
            central.extend_from_slice(&0u16.to_le_bytes());
            central.extend_from_slice(&method.to_le_bytes());
            central.extend_from_slice(&0u16.to_le_bytes());
            central.extend_from_slice(&0u16.to_le_bytes());
            central.extend_from_slice(&crc.to_le_bytes());
            central.extend_from_slice(&(data.len() as u32).to_le_bytes());
            central.extend_from_slice(&(content.len() as u32).to_le_bytes());
            central.extend_from_slice(&(name.len() as u16).to_le_bytes());
            central.extend_from_slice(&0u16.to_le_bytes());
            central.extend_from_slice(&0u16.to_le_bytes());
            central.extend_from_slice(&0u16.to_le_bytes());
            central.extend_from_slice(&0u16.to_le_bytes());
            central.extend_from_slice(&0u32.to_le_bytes());
            central.extend_from_slice(&local_offset.to_le_bytes());
            central.extend_from_slice(name.as_bytes());
        }
        let cd_offset = out.len() as u32;
        let cd_size = central.len() as u32;
        out.extend_from_slice(&central);
        out.extend_from_slice(&[0x50, 0x4b, 0x05, 0x06]);
        out.extend_from_slice(&0u16.to_le_bytes());
        out.extend_from_slice(&0u16.to_le_bytes());
        out.extend_from_slice(&(entries.len() as u16).to_le_bytes());
        out.extend_from_slice(&(entries.len() as u16).to_le_bytes());
        out.extend_from_slice(&cd_size.to_le_bytes());
        out.extend_from_slice(&cd_offset.to_le_bytes());
        out.extend_from_slice(&0u16.to_le_bytes());
        out
    }

    const SAMPLE_XML: &str = r#"<?xml version="1.0" encoding="UTF-8"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
<w:body>
<w:p><w:r><w:t>第一段：雨落在青瓦上。</w:t></w:r></w:p>
<w:p><w:r><w:t xml:space="preserve">第二段含 &amp; 实体 &lt;测试&gt;。</w:t></w:r><w:r><w:tab/><w:t>缩进内容</w:t></w:r></w:p>
</w:body>
</w:document>"#;

    #[test]
    fn extracts_stored_docx_with_paragraphs_and_entities() {
        let zip = build_zip(&[("word/document.xml", SAMPLE_XML.as_bytes(), false)]);
        let text = extract_docx_text(&zip).unwrap();
        assert_eq!(text, "第一段：雨落在青瓦上。\n\n第二段含 & 实体 <测试>。\t缩进内容");
    }

    #[test]
    fn extracts_deflated_docx_entry() {
        let zip = build_zip(&[
            ("[Content_Types].xml", b"<Types></Types>", false),
            ("word/document.xml", SAMPLE_XML.as_bytes(), true),
        ]);
        let text = extract_docx_text(&zip).unwrap();
        assert!(text.starts_with("第一段：雨落在青瓦上。\n\n第二段"));
    }

    #[test]
    fn rejects_zip_without_document_xml() {
        let zip = build_zip(&[("word/styles.xml", b"<styles/>", false)]);
        let error = extract_docx_text(&zip).unwrap_err();
        assert!(error.contains("word/document.xml"));
    }

    #[test]
    fn rejects_non_zip_and_empty_documents() {
        assert!(extract_docx_text(b"not a zip").is_err());
        let empty = build_zip(&[("word/document.xml", b"<w:document><w:body><w:p/></w:body></w:document>", false)]);
        assert!(extract_docx_text(&empty).unwrap_err().contains("没有可导入的文本"));
    }
}
