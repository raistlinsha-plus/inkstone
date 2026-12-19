//! Materialize a read-only office original and an editable, citable Markdown note.
use super::*;
use std::io::{Cursor, Read};

pub(super) struct Original {
    pub relative: String,
    pub bytes: Vec<u8>,
}

pub(super) fn extension(path: &Path) -> Option<&'static str> {
    let ext = path.extension()?.to_str()?;
    if ext.eq_ignore_ascii_case("pdf") {
        Some("pdf")
    } else if ext.eq_ignore_ascii_case("docx") {
        Some("docx")
    } else {
        None
    }
}

pub(super) fn original_link(path: &Path) -> bool {
    extension(path).is_some()
        && path
            .file_stem()
            .and_then(|s| s.to_str())
            .and_then(|s| s.strip_prefix("inkstone-source-"))
            .is_some_and(|s| s.len() == 64 && s.bytes().all(|b| b.is_ascii_hexdigit()))
}

pub(super) fn checked_original(path: &Path) -> Result<Vec<u8>, String> {
    let bytes = read_attachment(path)?;
    let expected = format!("inkstone-source-{}", files::hash(&bytes));
    if path.file_stem().and_then(|n| n.to_str()) != Some(expected.as_str()) {
        return Err("保留的原件内容已变化，请重新核对".into());
    }
    Ok(bytes)
}

#[cfg(target_os = "macos")]
fn pdf(bytes: &[u8]) -> Result<Vec<String>, String> {
    use std::ffi::{c_char, CStr};
    extern "C" {
        fn ink_pdf_pages(bytes: *const u8, length: usize) -> *mut c_char;
        fn ink_pdf_free(value: *mut c_char);
    }
    // PDFKit returns an owned UTF-8 JSON string for either a page list or a user-facing error.
    let ptr = unsafe { ink_pdf_pages(bytes.as_ptr(), bytes.len()) };
    if ptr.is_null() {
        return Err("无法读取 PDF 文字层".into());
    }
    let result =
        unsafe { serde_json::from_slice::<serde_json::Value>(CStr::from_ptr(ptr).to_bytes()) };
    unsafe { ink_pdf_free(ptr) };
    let result = result.map_err(err)?;
    if let Some(reason) = result.as_str() {
        return Err(reason.into());
    }
    serde_json::from_value(result).map_err(err)
}
#[cfg(not(target_os = "macos"))]
fn pdf(_: &[u8]) -> Result<Vec<String>, String> {
    Err("当前平台尚无 PDF 文字提取器，请导入转存的 Markdown 或 TXT".into())
}

fn docx(bytes: &[u8]) -> Result<Vec<String>, String> {
    use quick_xml::events::Event;
    use quick_xml::name::ResolveResult;
    let mut archive = zip::ZipArchive::new(Cursor::new(bytes)).map_err(|_| "DOCX 已损坏或加密")?;
    let part = archive
        .by_name("word/document.xml")
        .map_err(|_| "DOCX 缺少正文")?;
    let mut xml = Vec::new();
    part.take(8 * 1024 * 1024 + 1)
        .read_to_end(&mut xml)
        .map_err(err)?;
    if xml.len() > 8 * 1024 * 1024 {
        return Err("DOCX 正文结构过大，请分卷导入".into());
    }
    let mut reader = quick_xml::NsReader::from_reader(xml.as_slice());
    let mut sections = Vec::new();
    let mut current = String::new();
    let mut in_text = false;
    let mut in_para = false;
    let mut in_body = false;
    let mut complete_body = false;
    loop {
        let (ns, event) = reader
            .read_resolved_event()
            .map_err(|_| "DOCX 正文 XML 无效")?;
        let word = matches!(ns, ResolveResult::Bound(n) if matches!(n.as_ref(),
            "http://schemas.openxmlformats.org/wordprocessingml/2006/main" |
            "http://purl.oclc.org/ooxml/wordprocessingml/main"));
        match event {
            Event::DocType(_) => return Err("DOCX 正文包含不受支持的 DTD".into()),
            Event::Start(ref n) if word => match n.local_name().as_ref() {
                "body" => in_body = true,
                "p" if in_body => {
                    in_para = true;
                }
                "t" if in_para => in_text = true,
                _ => {}
            },
            Event::Empty(ref n) if word && in_para => match n.local_name().as_ref() {
                "tab" => current.push(' '),
                "br" | "cr" => current.push('\n'),
                _ => {}
            },
            Event::Text(s) if in_text => current.push_str(&s.into_inner()),
            Event::CData(s) if in_text => current.push_str(&s.into_inner()),
            Event::GeneralRef(r) if in_text => {
                if let Some(c) = r.resolve_char_ref().map_err(err)? {
                    current.push(c);
                } else {
                    let name = r.into_inner();
                    current.push_str(
                        quick_xml::escape::resolve_xml_entity(&name).ok_or("不支持的 XML 实体")?,
                    );
                }
            }
            Event::End(ref n) if word => match n.local_name().as_ref() {
                "body" if in_body => {
                    in_body = false;
                    complete_body = true;
                }
                "t" => in_text = false,
                "p" if in_para => {
                    sections.push(std::mem::take(&mut current));
                    in_para = false;
                }
                _ => {}
            },
            Event::Empty(ref n) if word && n.local_name().as_ref() == "body" => {
                complete_body = true
            }
            Event::Empty(ref n) if word && in_body && n.local_name().as_ref() == "p" => {
                sections.push(String::new())
            }
            Event::Eof => break,
            _ => {}
        }
    }
    if !complete_body || in_body || in_para {
        return Err("DOCX 缺少完整正文".into());
    }
    Ok(sections)
}

fn literal(text: &str) -> String {
    // Do not turn extracted text, e.g. an example image URL, into a live Markdown link.
    let mut rendered = String::new();
    for c in text.trim().chars() {
        if matches!(
            c,
            '\\' | '[' | ']' | '<' | '>' | '#' | '*' | '_' | '`' | '~' | '|'
        ) {
            rendered.push('\\');
        }
        if !c.is_control() || c == '\n' || c == '\t' {
            rendered.push(c);
        }
    }
    rendered
}

pub(super) fn extract(path: &Path, ext: &str) -> Result<(String, Original), String> {
    let bytes = read_attachment(path)?;
    let relative = format!("assets/inkstone-source-{}.{ext}", files::hash(&bytes));
    let sections = if ext == "pdf" {
        pdf(&bytes)?
    } else {
        docx(&bytes)?
    };
    let mut note = format!("[另存 {} 来源原件]({relative})\n", ext.to_uppercase());
    if ext == "docx" && sections.iter().all(|s| s.trim().is_empty()) {
        note.push_str("\n未检测到正文文字，图片未执行 OCR。\n");
    }
    for (i, source) in sections.iter().enumerate() {
        let n = i + 1;
        if ext == "pdf" {
            note.push_str(&format!("\n## 第 {n} 页\n\n"));
        } else {
            if source.trim().is_empty() {
                continue;
            }
            note.push_str(&format!("\n## 段落 {n}\n\n"));
        }
        if source.trim().is_empty() {
            note.push_str("本页没有可提取文字，尚未执行 OCR。");
        } else {
            note.push_str(&literal(source));
        }
        note.push('\n');
        if note.len() as u64 > files::MAX_FILE {
            return Err("转换后的正文超过 32 MiB，请分卷导入".into());
        }
    }
    Ok((note, Original { relative, bytes }))
}

pub(super) fn linked_paths(text: &str) -> Vec<String> {
    let mut found = Vec::new();
    for event in Parser::new(text) {
        let Event::Start(Tag::Link { dest_url, .. }) = event else {
            continue;
        };
        let Some((url, _)) = local_url(&dest_url) else {
            continue;
        };
        let Ok(path) = decoded(url) else { continue };
        if original_link(Path::new(&path)) && !found.contains(&path) {
            found.push(path);
        }
    }
    found
}

// Preserve one imported original independently of edits to the note's Markdown link.
const POINTER: &str = ".inkstone-office-source";
pub(super) fn remember(directory: &Path, relative: &str) -> Result<(), String> {
    files::validate_relative(relative)?;
    if !original_link(Path::new(relative)) {
        return Err("原件登记路径无效".into());
    }
    files::write_atomic(&directory.join(POINTER), relative.as_bytes())
}
pub(super) fn saved_original(directory: &Path) -> Result<Option<String>, String> {
    let path = directory.join(POINTER);
    if !path.try_exists().map_err(err)? {
        return Ok(None);
    }
    let meta = fs::symlink_metadata(&path).map_err(err)?;
    if !meta.is_file() || meta.len() > 1024 {
        return Err("原件登记文件无效".into());
    }
    let relative = fs::read_to_string(path).map_err(err)?;
    files::validate_relative(&relative)?;
    if !original_link(Path::new(&relative)) {
        return Err("原件登记路径无效".into());
    }
    Ok(Some(relative))
}

pub(super) fn portable_originals(input: &Input, text: &str) -> Result<Vec<Original>, String> {
    let mut result = Vec::new();
    let mut total = 0;
    for relative in linked_paths(text) {
        files::validate_relative(&relative)?;
        let file = input
            .path
            .parent()
            .ok_or("文档目录不可用")?
            .join(&relative)
            .canonicalize()
            .map_err(|_| "文档包中缺少原件")?;
        if !file.starts_with(&input.allowed) {
            return Err("原件超出所选目录".into());
        }
        let bytes = checked_original(&file)?;
        total += bytes.len();
        if total > 100 * 1024 * 1024 {
            return Err("本篇原件超过 100 MB".into());
        }
        result.push(Original { relative, bytes });
    }
    Ok(result)
}
