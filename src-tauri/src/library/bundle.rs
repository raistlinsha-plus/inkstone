//! The preview and final ZIP use the same writer. Rebuild after the save panel
//! and compare the exact staged files before publishing anything to disk.
use super::*;

#[derive(Clone, Copy, Deserialize, Default)]
pub struct Options {
    pub linked: bool,
    pub originals: bool,
}
#[derive(Serialize)]
pub struct Preview {
    pub files: Vec<String>,
    pub warnings: Vec<String>,
    pub digest: String,
    pub bytes: u64,
    pub documents: usize,
    pub originals: usize,
}
fn portable_source(url: &str) -> Option<(&str, &str)> {
    if let Some(v1) = url.strip_prefix("inkstone-source:v1/") {
        let mut parts = v1.split('/');
        let id = parts.next()?;
        let hash = parts.next()?;
        let (from, to) = parts.next()?.split_once('-')?;
        let start = from.parse::<usize>().ok()?;
        if parts.next().is_some()
            || start == 0
            || start > to.parse::<usize>().ok()?
            || uuid::Uuid::parse_str(id).is_err()
            || hash.len() != 64
            || !hash.bytes().all(|v| v.is_ascii_hexdigit())
        {
            return None;
        }
        return Some((id, hash));
    }
    crate::reading_notes::reading_link(url)
}

pub fn plan(
    data: &Path,
    project: &str,
    document: Option<&str>,
    options: Options,
    destination: Option<(&Path, &str)>,
) -> Result<Preview, String> {
    if destination.is_some_and(|(target, _)| target.extension().is_none_or(|x| x != "zip")) {
        return Err("请保存为 ZIP 包".into());
    }
    let mut warnings = vec![];
    let root = project_root(data, project)?;
    let all = list(data)?
        .documents
        .into_iter()
        .filter(|d| d.project_id == project && d.status == "ready")
        .collect::<Vec<_>>();
    let mut included = all
        .iter()
        .filter(|d| document.is_none_or(|id| d.id == id))
        .map(|d| d.id.clone())
        .collect::<HashSet<_>>();
    if document.is_some() && options.linked {
        let mut scanned = HashSet::new();
        loop {
            let mut expanded = false;
            for d in &all {
                if !included.contains(&d.id) || !scanned.insert(d.id.clone()) {
                    continue;
                }
                let path = files::resolve(&root, &d.path, false)?;
                if let Ok(content) = files::read_text(&path) {
                    for event in Parser::new(&content) {
                        if let Event::Start(Tag::Link { dest_url, .. }) = event {
                            if let Some((id, _)) = portable_source(&dest_url) {
                                if let Some(target) = all.iter().find(|o| o.id == id) {
                                    expanded |= included.insert(target.id.clone());
                                }
                            }
                            if let Some((url, _)) = local_url(&dest_url) {
                                if let Ok(decoded) = decoded(url) {
                                    if let Ok(target) =
                                        path.parent().unwrap().join(decoded).canonicalize()
                                    {
                                        if let Some(other) =
                                            all.iter().find(|o| root.join(&o.path) == target)
                                        {
                                            expanded |= included.insert(other.id.clone());
                                        }
                                    }
                                }
                            }
                        }
                    }
                }
            }
            if !expanded {
                break;
            }
        }
    }
    let docs = all
        .iter()
        .filter(|d| included.contains(&d.id))
        .collect::<Vec<_>>();
    if docs.is_empty() {
        return Err("没有可导出的文档".into());
    }
    let temp = base(data).join(format!(".export-{}", uuid::Uuid::new_v4()));
    let folder = temp.join("Inkstone文档");
    fs::create_dir_all(&folder).map_err(err)?;
    let result = (|| {
        let mut original_files = HashSet::new();
        let mut mapped = HashMap::new();
        let mut destinations = HashMap::new();
        let mut source_hashes = HashMap::new();
        let mut checked_links = Vec::new();
        let mut names = HashSet::new();
        for d in &docs {
            let mut name = d.title.clone();
            if Path::new(&name).file_name().and_then(|n| n.to_str()) != Some(&name)
                || name.contains(['/', '\\'])
                || name.eq_ignore_ascii_case("assets")
            {
                return Err("文档标题无效，请先重命名".into());
            }
            let mut n = 2;
            while !names.insert(name.to_lowercase()) {
                name = format!(
                    "{}-{n}.{}",
                    Path::new(&d.title)
                        .file_stem()
                        .unwrap_or_default()
                        .to_string_lossy(),
                    Path::new(&d.path)
                        .extension()
                        .unwrap_or_default()
                        .to_string_lossy()
                );
                n += 1;
            }
            destinations.insert(d.id.clone(), name.clone());
            mapped.insert(root.join(&d.path).canonicalize().map_err(err)?, name);
        }
        for d in &docs {
            let path = files::resolve(&root, &d.path, false)?;
            let mut content = files::read_text(&path)?;
            source_hashes.insert(d.id.clone(), files::hash(&content));
            let mut missing_sources = 0;
            let media_assets =
                media_assets::read(&path, path.parent().ok_or("图片目录不可用")?, &content)?;
            let mut photo_files = HashMap::new();
            if options.originals && updates::markdown(&d.path) {
                let input = Input {
                    path: path.clone(),
                    allowed: path.parent().ok_or("原件目录不可用")?.to_owned(),
                };
                let mut originals = office::portable_originals(&input, &content)?;
                if originals.is_empty() {
                    if let Some(relative) = office::saved_original(&input.allowed)? {
                        let path = files::resolve(&input.allowed, &relative, false)?;
                        originals.push(office::Original {
                            relative,
                            bytes: office::checked_original(&path)?,
                        });
                    }
                }
                for original in originals {
                    let name = Path::new(&original.relative)
                        .file_name()
                        .ok_or("原件文件名无效")?
                        .to_string_lossy();
                    let dest = format!("assets/{name}");
                    original_files.insert(dest.clone());
                    let out = folder.join(&dest);
                    fs::create_dir_all(out.parent().unwrap()).map_err(err)?;
                    files::write_atomic(&out, &original.bytes)?;
                    photo_files.insert(
                        input
                            .allowed
                            .join(original.relative)
                            .canonicalize()
                            .map_err(err)?,
                        dest,
                    );
                }
            }
            if !media_assets.is_empty() && !options.originals {
                // Without an original the export is a plain Markdown document,
                // not a complete portable photo record.
                content = content.replacen(media_assets::MARKER, "", 1);
            }
            for asset in media_assets {
                if !options.originals && asset.name.starts_with("original.") {
                    continue;
                }
                files::validate_relative(&d.id)?;
                let dest = format!("assets/{}/{}", d.id, asset.name);
                if asset.name.starts_with("original.") {
                    original_files.insert(dest.clone());
                }
                let target = folder.join(&dest);
                fs::create_dir_all(target.parent().unwrap()).map_err(err)?;
                fs::copy(&asset.path, target).map_err(err)?;
                photo_files.insert(asset.path, dest);
            }
            if updates::markdown(&d.path) {
                let mut missing = vec![];
                let mut failure = None;
                content = rewrite_links(
                    content,
                    |url, image| {
                        if !image && url.starts_with("inkstone-source:") {
                            if let Some((id, hash)) = portable_source(url) {
                                if let Some(name) = destinations.get(id) {
                                    checked_links.push((
                                        d.title.clone(),
                                        id.to_owned(),
                                        hash.to_owned(),
                                    ));
                                    return Some(encoded(name));
                                }
                            }
                            // No managed identifier or absolute path in a shared note.
                            missing_sources += 1;
                            return Some("#inkstone-omitted".into());
                        }
                        let (relative, suffix) = local_url(url)?;
                        let source = decoded(relative)
                            .ok()
                            .and_then(|rel| path.parent()?.join(rel).canonicalize().ok())
                            .filter(|f| f.starts_with(&root) && f.is_file());
                        if let Some(source) = source.as_ref() {
                            if let Some(name) =
                                photo_files.get(source).or_else(|| mapped.get(source))
                            {
                                return Some(format!("{}{}", encoded(name), suffix));
                            }
                            if !image {
                                match crate::studio::video_note::export_clip(
                                    &path, relative, source, &folder,
                                ) {
                                    Ok(true) => return Some(format!("{relative}{suffix}")),
                                    Ok(false) => (),
                                    Err(e) => failure = Some(e),
                                }
                            }
                            let ext = source
                                .extension()
                                .and_then(|x| x.to_str())
                                .unwrap_or_default()
                                .to_lowercase();
                            if image
                                && matches!(ext.as_str(), "png" | "jpg" | "jpeg" | "webp" | "gif")
                                && (options.originals
                                    || !matches!(source.file_stem().and_then(|x|x.to_str()),Some(name) if name.eq_ignore_ascii_case("original")))
                            {
                                let name = format!(
                                    "assets/{}-{}",
                                    &files::hash(source.to_string_lossy().as_bytes())[..12],
                                    source.file_name()?.to_string_lossy()
                                );
                                if source
                                    .file_stem()
                                    .is_some_and(|f| f.eq_ignore_ascii_case("original"))
                                {
                                    original_files.insert(name.clone());
                                }
                                let dest = folder.join(&name);
                                if let Err(e) = files::require_document_path(source)
                                    .and_then(|_| {
                                        fs::create_dir_all(folder.join("assets")).map_err(err)
                                    })
                                    .and_then(|_| fs::copy(source, dest).map_err(err))
                                {
                                    failure = Some(format!("{} 附件复制失败：{e}", d.title));
                                }
                                return Some(format!("{}{}", encoded(&name), suffix));
                            }
                        }
                        let reason = if source.is_none() {
                            "缺失或范围外"
                        } else {
                            "未纳入"
                        };
                        missing.push(format!("{} · {reason} · {relative}", d.title));
                        // Do not expose internal relative paths or create misleading
                        // links to unrelated files in the recipient's folder.
                        Some("#inkstone-omitted".into())
                    },
                    &mut warnings,
                );
                if let Some(error) = failure {
                    return Err(error);
                }
                warnings.extend(missing);
                if missing_sources > 0 {
                    warnings.push(format!("{} · {missing_sources} 条出处未纳入", d.title));
                    content.push_str(&format!(
                        "\n\n> {missing_sources} 条出处未包含在此包中。原有摘录已保留。\n"
                    ));
                }
            }
            files::write_atomic(
                &folder.join(mapped.get(&path).ok_or("导出映射丢失")?),
                content.as_bytes(),
            )?;
        }
        let mut changed = vec![];
        for (from, id, hash) in checked_links {
            if source_hashes.get(&id) != Some(&hash) {
                if let Some(to) = destinations.get(&id) {
                    let line = format!("{from} → {to} · 原文版本已变化，请重新核对");
                    warnings.push(line.clone());
                    changed.push(line);
                }
            }
        }
        // Keep navigation outside the reimportable document tree. A user
        // may already have a real note called 阅读目录.md.
        let mut root_index = None;
        if document.is_none() {
            let mut index=String::from("# 阅读目录\n\n解压后请保留附件目录。文档间的链接指向本次导出的版本，原有摘录保留在文档内。此包不含会话历史和版本记录。\n\n");
            let escape = |s: &str| {
                s.chars()
                    .map(|c| match c {
                        '\\' | '[' | ']' | '<' | '>' | '*' | '_' | '\u{60}' => format!("\\{c}"),
                        '\r' | '\n' => " ".into(),
                        _ => c.to_string(),
                    })
                    .collect::<String>()
            };
            let mut list: Vec<_> = destinations.values().collect();
            list.sort();
            for name in list {
                index.push_str(&format!(
                    "- [{}](Inkstone文档/{})\n",
                    escape(name),
                    encoded(name)
                ));
            }
            if !changed.is_empty() {
                index.push_str("\n## 需重新核对的出处\n\n");
                changed.sort();
                changed.dedup();
                for line in changed {
                    index.push_str(&format!("- {}\n", escape(&line)));
                }
            }
            let mut filename = "阅读目录.md".to_owned();
            let mut i = 2;
            while names.contains(&filename.to_lowercase()) || folder.join(&filename).exists() {
                filename = format!("阅读目录-{i}.md");
                i += 1;
            }
            files::write_atomic(&folder.join(&filename), index.as_bytes())?;
            root_index = Some(filename);
        }
        let mut entries = vec![];
        for item in walkdir::WalkDir::new(&folder).follow_links(false) {
            let entry = item.map_err(err)?;
            if !entry.file_type().is_file() {
                continue;
            }
            let name = entry
                .path()
                .strip_prefix(&folder)
                .map_err(err)?
                .to_string_lossy()
                .replace('\\', "/");
            let (size, hash) = crate::maintenance::hash_file(entry.path())?;
            entries.push((name, size, hash));
        }
        entries.sort();
        warnings.sort();
        warnings.dedup();
        let digest = files::hash(serde_json::to_vec(&(&entries, &warnings)).map_err(err)?);
        let preview = Preview {
            digest,
            documents: docs.len(),
            originals: entries
                .iter()
                .filter(|v| original_files.contains(&v.0))
                .count(),
            bytes: entries.iter().map(|v| v.1).sum(),
            files: entries.iter().map(|v| v.0.clone()).collect(),
            warnings,
        };
        let Some((target, expected)) = destination else {
            return Ok(preview);
        };
        if expected != preview.digest {
            return Err("文件或范围已变化，请刷新清单再导出".into());
        }
        let archive = temp.join("export.zip");
        let mut zip = zip::ZipWriter::new(fs::File::create(&archive).map_err(err)?);
        let options = zip::write::SimpleFileOptions::default()
            .compression_method(zip::CompressionMethod::Stored)
            .unix_permissions(0o644);
        for (name, _, _) in entries {
            let path = if root_index.as_ref() == Some(&name) {
                name.clone()
            } else {
                format!("Inkstone文档/{name}")
            };
            zip.start_file(path, options).map_err(err)?;
            std::io::copy(
                &mut fs::File::open(folder.join(name)).map_err(err)?,
                &mut zip,
            )
            .map_err(err)?;
        }
        zip.finish().map_err(err)?;
        files::write_atomic_from(target, fs::File::open(archive).map_err(err)?)?;
        Ok(preview)
    })();
    let _ = fs::remove_dir_all(temp);
    result
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn reading_export_is_relative_and_never_auto_includes_an_unselected_source() {
        let data = tempfile::tempdir().unwrap();
        let source = create_document(data.path(), "inbox", "阅读目录.md", "来源").unwrap();
        let link = format!(
            "[出处](inkstone-source:v2/{}/{}/1-1/0-2/{}/{}/{})",
            source.id,
            files::hash("来源"),
            files::hash("来源"),
            files::hash(""),
            files::hash("")
        );
        let note = create_document(data.path(), "inbox", "笔记.md", &link).unwrap();
        let args = Options::default();
        let one = plan(data.path(), "inbox", Some(&note.id), args, None).unwrap();
        assert_eq!(one.documents, 1);
        assert!(one.warnings.iter().any(|v| v.contains("出处未纳入")));
        let all = plan(data.path(), "inbox", None, args, None).unwrap();
        assert!(all.files.contains(&"阅读目录-2.md".to_owned()));
        let target = data.path().join("export.zip");
        plan(
            data.path(),
            "inbox",
            None,
            args,
            Some((&target, &all.digest)),
        )
        .unwrap();
        let mut zip = zip::ZipArchive::new(fs::File::open(&target).unwrap()).unwrap();
        let mut directory = String::new();
        std::io::Read::read_to_string(&mut zip.by_name("阅读目录-2.md").unwrap(), &mut directory)
            .unwrap();
        assert!(directory.contains(&format!("](Inkstone文档/{})", encoded("阅读目录.md"))));
        assert!(zip.by_name("Inkstone文档/阅读目录-2.md").is_err());
        let mut exported = String::new();
        std::io::Read::read_to_string(
            &mut zip.by_name("Inkstone文档/笔记.md").unwrap(),
            &mut exported,
        )
        .unwrap();
        assert!(exported.contains(&encoded("阅读目录.md")));
        assert!(!exported.contains("inkstone-source:"));
    }
    #[test]
    fn single_bundle_is_closed_by_default_and_stale_previews_cannot_publish() {
        let data = tempfile::tempdir().unwrap();
        let project = project_root(data.path(), "inbox").unwrap();
        let public = create_document(data.path(), "inbox", "notice.md", "notice").unwrap();
        let private =
            create_document(data.path(), "inbox", "private.md", "should not be shared").unwrap();
        let note = project.join(&public.path);
        let dir = note.parent().unwrap();
        let img = dir.join("photo.png");
        fs::write(&img, b"first").unwrap();
        fs::write(
            &note,
            format!(
                "[私有](../{}/private.md)\n\n![照片](photo.png)\n\n![缺失](lost.png)",
                private.id
            ),
        )
        .unwrap();
        let doc = Some(public.id.as_str());
        let args = Options::default();
        let preview = plan(data.path(), "inbox", doc, args, None).unwrap();
        assert_eq!(preview.documents, 1);
        assert_eq!(preview.files.len(), 2);
        assert!(preview.warnings.iter().any(|w| w.contains("lost.png")));
        assert!(!preview.files.contains(&"private.md".to_owned()));
        let target = data.path().join("public.zip");
        plan(
            data.path(),
            "inbox",
            doc,
            args,
            Some((&target, &preview.digest)),
        )
        .unwrap();
        let mut zip = zip::ZipArchive::new(fs::File::open(&target).unwrap()).unwrap();
        assert_eq!(zip.len(), 2);
        assert!(zip.by_name("Inkstone文档/private.md").is_err());
        let mut note = String::new();
        std::io::Read::read_to_string(
            &mut zip.by_name("Inkstone文档/notice.md").unwrap(),
            &mut note,
        )
        .unwrap();
        assert!(!note.contains(&private.id));
        let expanded = plan(
            data.path(),
            "inbox",
            doc,
            Options {
                linked: true,
                ..args
            },
            None,
        )
        .unwrap();
        assert!(expanded.files.contains(&"private.md".to_owned()));
        let old_zip = fs::read(&target).unwrap();
        fs::write(&img, b"other").unwrap();
        assert!(plan(
            data.path(),
            "inbox",
            doc,
            args,
            Some((&target, &preview.digest))
        )
        .is_err());
        assert_eq!(fs::read(target).unwrap(), old_zip);
    }
}
