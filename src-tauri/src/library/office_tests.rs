use super::*;
use std::io::{Cursor, Write};

fn word(xml: &str) -> Vec<u8> {
    let mut out = zip::ZipWriter::new(Cursor::new(Vec::new()));
    let options = zip::write::SimpleFileOptions::default()
        .compression_method(zip::CompressionMethod::Deflated);
    for (name, body) in [
        (
            "[Content_Types].xml",
            r#"<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>"#,
        ),
        (
            "_rels/.rels",
            r#"<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>"#,
        ),
        ("word/document.xml", xml),
    ] {
        out.start_file(name, options).unwrap();
        out.write_all(body.as_bytes()).unwrap();
    }
    out.finish().unwrap().into_inner()
}

fn word_xml(body: &str) -> String {
    format!(
        r#"<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>{body}</w:body></w:document>"#
    )
}

fn pdf(pages: &[&str]) -> Vec<u8> {
    let mut objects = vec![
        "<< /Type /Catalog /Pages 2 0 R >>".to_owned(),
        format!(
            "<< /Type /Pages /Count {} /Kids [{}] >>",
            pages.len(),
            (0..pages.len())
                .map(|i| format!("{} 0 R", 4 + 2 * i))
                .collect::<Vec<_>>()
                .join(" ")
        ),
        "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>".into(),
    ];
    for (i, text) in pages.iter().enumerate() {
        objects.push(format!("<< /Type /Page /Parent 2 0 R /MediaBox [0 0 400 500] /Resources << /Font << /F1 3 0 R >> >> /Contents {} 0 R >>",5+2*i));
        let stream = if text.is_empty() {
            "30 30 90 100 re f".into()
        } else {
            format!("BT /F1 12 Tf 20 300 Td ({text}) Tj ET")
        };
        objects.push(format!(
            "<< /Length {} >>\nstream\n{stream}\nendstream",
            stream.len()
        ));
    }
    let mut bytes = String::from("%PDF-1.4\n");
    let mut offsets = Vec::new();
    for (i, obj) in objects.iter().enumerate() {
        offsets.push(bytes.len());
        bytes.push_str(&format!("{} 0 obj\n{}\nendobj\n", i + 1, obj));
    }
    let table = bytes.len();
    bytes.push_str(&format!(
        "xref\n0 {}\n0000000000 65535 f \n",
        objects.len() + 1
    ));
    for pos in offsets {
        bytes.push_str(&format!("{pos:010} 00000 n \n"));
    }
    bytes.push_str(&format!(
        "trailer\n<< /Size {} /Root 1 0 R >>\nstartxref\n{table}\n%%EOF\n",
        objects.len() + 1
    ));
    bytes.into_bytes()
}

fn single(data: &Path, path: &Path) -> ImportItem {
    let result = import(
        data,
        "inbox",
        &[path.display().to_string()],
        true,
        true,
        &AtomicBool::new(false),
        |_| {},
    )
    .unwrap();
    assert_eq!(result.items.len(), 1);
    result.items.into_iter().next().unwrap()
}

#[cfg(target_os = "macos")]
#[test]
fn twenty_real_files_across_text_scan_tables_conflicts_and_portable_export() {
    let data = tempfile::tempdir().unwrap();
    let source = tempfile::tempdir().unwrap();
    let s = source.path();
    let root = project_root(data.path(), "inbox").unwrap();
    let pdfs: &[(&str, &[&str], &str)] = &[
        ("一期.pdf", &["Hearth"], "Hearth"),
        ("二期.PDF", &["North", "South"], "第 2 页"),
        ("空页.pdf", &[""], "尚未执行 OCR"),
        ("混合.pdf", &["", "Open 9 AM"], "Open 9 AM"),
        ("原始规范.pdf", &["Revision 1"], "Revision 1"),
        ("有 空格.pdf", &["Gap"], "Gap"),
        ("A/同名.pdf", &["Notice A"], "Notice A"),
        ("B/同名.pdf", &["Notice B"], "Notice B"),
    ];
    let words: &[(&str, &str, &str)] = &[
        (
            "邀请.docx",
            "<w:p><w:r><w:t>周五入园</w:t></w:r></w:p>",
            "周五入园",
        ),
        (
            "跑次.DOCX",
            "<w:p><w:r><w:t>北</w:t></w:r><w:r><w:t>门</w:t></w:r></w:p>",
            "北门",
        ),
        (
            "段落.docx",
            "<w:p/><w:p><w:r><w:t>下一段</w:t></w:r></w:p>",
            "段落 2",
        ),
        (
            "表格.docx",
            "<w:tbl><w:tr><w:tc><w:p><w:r><w:t>货架 18</w:t></w:r></w:p></w:tc></w:tr></w:tbl>",
            "货架 18",
        ),
        (
            "实体.docx",
            "<w:p><w:r><w:t>甲&amp;乙&#x7532;</w:t></w:r></w:p>",
            "甲&乙甲",
        ),
        (
            "示例.docx",
            "<w:p><w:r><w:t>![示例](sample.png)</w:t></w:r></w:p>",
            "!\\[示例\\]",
        ),
        ("空稿.docx", "<w:p/>", "未检测到正文文字"),
        (
            "有跳格.docx",
            "<w:p><w:r><w:t>A</w:t><w:tab/><w:t>B</w:t><w:br/><w:t>C</w:t></w:r></w:p>",
            "A B\nC",
        ),
    ];
    let mut files: Vec<_> = pdfs.iter().map(|(n, t, e)| (*n, pdf(t), *e)).collect();
    files.extend(words.iter().map(|(n, x, e)| (*n, word(&word_xml(x)), *e)));
    let first = files[0].1.clone();
    let mut retained = Vec::new();
    for (name, bytes, expected) in files {
        let path = s.join(name);
        fs::create_dir_all(path.parent().unwrap()).unwrap();
        fs::write(&path, &bytes).unwrap();
        let item = single(data.path(), &path);
        assert_eq!(item.status, "imported", "{name}: {}", item.message);
        let doc = get(data.path(), &item.document_id.unwrap()).unwrap();
        assert!(doc.title.ends_with(".md"));
        let note = files::read_text(&root.join(&doc.path)).unwrap();
        assert!(note.contains(expected), "{name} {note}");
        assert_eq!(export_office_original(data.path(), &doc, None).unwrap().1, bytes);
        assert_eq!(
            check_source_update(data.path(), &doc.id).unwrap().status,
            "unchanged"
        );
        retained.push(doc);
    }

    // The last four fixtures cover invalid files and repeat / bounded inputs.
    fs::write(s.join("损坏.pdf"), b"broken").unwrap();
    fs::write(s.join("损坏.docx"), b"broken").unwrap();
    fs::write(s.join("副本.pdf"), &first).unwrap();
    fs::write(s.join("超限.docx"), vec![0; 8 * 1024 * 1024 + 1]).unwrap();
    for name in ["损坏.pdf", "损坏.docx", "超限.docx"] {
        assert_eq!(
            single(data.path(), &s.join(name)).status,
            "failed",
            "{name}"
        );
    }
    assert_eq!(
        single(data.path(), &s.join("副本.pdf")).document_id,
        Some(retained[0].id.clone())
    );

    // Save and independently reopen an exported package after removing its source.
    let doc = &retained[1];
    let archive = s.join("导出.zip");
    export_bundle(data.path(), "inbox", Some(&doc.id), &archive).unwrap();
    fs::remove_file(&doc.source).unwrap();
    let imported = tempfile::tempdir().unwrap();
    zip::ZipArchive::new(fs::File::open(archive).unwrap())
        .unwrap()
        .extract(imported.path())
        .unwrap();
    let second = tempfile::tempdir().unwrap();
    let imported_folder = imported.path().join("Inkstone文档");
    let again = single(second.path(), &imported_folder);
    let copy = get(second.path(), &again.document_id.unwrap()).unwrap();
    assert_eq!(
        export_office_original(second.path(), &copy, None).unwrap().1,
        export_office_original(data.path(), doc, None).unwrap().1
    );
    assert!(files::read_text(
        &project_root(second.path(), "inbox")
            .unwrap()
            .join(&copy.path)
    )
    .unwrap()
    .contains("South"));

    // Test true indexed retrieval with a page marker preserved in the returned chunk.
    let ws = crate::documents::library_workspace(data.path(), "inbox").unwrap();
    let note = files::read_text(&root.join(&doc.path)).unwrap();
    let mut db = crate::db::open(&ws.db).unwrap();
    crate::db::index_text(
        &mut db,
        &doc.path,
        &files::hash(&note),
        &crate::db::local_chunks(&note, &doc.path, 1800),
    )
    .unwrap();
    let matches: i64 = db
        .query_row(
            "SELECT count(*) FROM chunk_fts WHERE chunk_fts MATCH 'south'",
            [],
            |r| r.get(0),
        )
        .unwrap();
    assert!(matches > 0);
    let imported_doc = root.join(&doc.path);
    fs::write(&imported_doc, "自己的手稿，已去除原件链接。").unwrap();
    assert!(!export_office_original(data.path(), doc, None).unwrap().1.is_empty());
    assert_eq!(
        files::read_text(&imported_doc).unwrap(),
        "自己的手稿，已去除原件链接。"
    );

    // Source change, local hand edit, keep both and undo with the original bytes.
    let doc = &retained[4];
    let path = Path::new(&doc.source);
    let old = fs::read(path).unwrap();
    let new = pdf(&["Revision 2"]);
    fs::write(path, &new).unwrap();
    let p = check_source_update(data.path(), &doc.id).unwrap();
    assert!(p.can_update, "{}", p.message);
    apply_source_update(
        data.path(),
        &doc.id,
        &p.managed_fingerprint,
        p.source_fingerprint.as_deref().unwrap(),
        false,
    )
    .unwrap();
    assert_eq!(export_office_original(data.path(), doc, None).unwrap().1, new);
    let current = updates::managed(data.path(), doc).unwrap();
    let version = history(data.path(), &doc.id).unwrap().remove(0);
    restore_version(data.path(), &doc.id, &version.id, &current.fingerprint).unwrap();
    assert_eq!(export_office_original(data.path(), doc, None).unwrap().1, old);
    let local = root.join(&doc.path);
    fs::write(
        &local,
        format!("{}\n我的手改", files::read_text(&local).unwrap()),
    )
    .unwrap();
    fs::write(path, pdf(&["Revision 3"])).unwrap();
    let p = check_source_update(data.path(), &doc.id).unwrap();
    assert_eq!(p.status, "conflict");
    assert!(apply_source_update(
        data.path(),
        &doc.id,
        &p.managed_fingerprint,
        p.source_fingerprint.as_deref().unwrap(),
        false
    )
    .is_err());
    let copy = apply_source_update(
        data.path(),
        &doc.id,
        &p.managed_fingerprint,
        p.source_fingerprint.as_deref().unwrap(),
        true,
    )
    .unwrap()
    .document;
    assert_ne!(copy.id, doc.id);
    assert!(files::read_text(&local).unwrap().contains("我的手改"));
    let folder = "已审核";
    for (action, id) in [("folder", None), ("move", Some(copy.id.clone()))] {
        crate::organization::change_layout(
            data.path(),
            "inbox".into(),
            Some(action.into()),
            Some(folder.into()),
            id,
        )
        .unwrap();
    }
    assert_eq!(
        crate::organization::document_folder(&conn(data.path()).unwrap(), "inbox", &copy.id)
            .unwrap(),
        folder
    );
    rename(data.path(), &copy.id, "新名称.md").unwrap();
    trash(data.path(), &copy.id, false).unwrap();
    trash(data.path(), &copy.id, true).unwrap();
    assert_eq!(
        export_office_original(data.path(), &get(data.path(), &copy.id).unwrap(), None)
            .unwrap()
            .1,
        fs::read(path).unwrap()
    );
}

#[test]
fn invalid_word_body_fails_before_publishing_a_document() {
    let data = tempfile::tempdir().unwrap();
    let input = tempfile::tempdir().unwrap();
    for (i,xml) in ["<not-word/>","<w:document xmlns:w='http://schemas.openxmlformats.org/wordprocessingml/2006/main'><w:body><w:p>", "<!DOCTYPE w [<!ENTITY x 'data'>]><w/>"].iter().enumerate() {
        let file=input.path().join(format!("malformed-{i}.docx"));
        fs::write(&file,word(xml)).unwrap();
        assert_eq!(single(data.path(),&file).status,"failed");
    }
    assert!(list(data.path()).unwrap().documents.is_empty());
}

#[test]
fn same_batch_identical_word_originals_share_one_ready_document() {
    let data = tempfile::tempdir().unwrap();
    let source = tempfile::tempdir().unwrap();
    let bytes = word(&word_xml("<w:p><w:r><w:t>送件清单</w:t></w:r></w:p>"));
    let paths: Vec<_> = ["原始.docx", "移交副本.docx"].iter().map(|name| {
        let p = source.path().join(name);
        fs::write(&p, &bytes).unwrap();
        p.display().to_string()
    }).collect();
    let preview = preview_import(data.path(),Some("inbox"),&paths,true,true).unwrap();
    assert_eq!(preview.existing,1);
    let result = import(data.path(), "inbox", &paths,true,true,&AtomicBool::new(false), |_|{}).unwrap();
    assert_eq!(result.items.len(),2);
    assert!(result.items.iter().any(|i| i.status=="skipped"));
    assert_eq!(result.items[0].document_id, result.items[1].document_id);
    let doc=get(data.path(),result.items[0].document_id.as_ref().unwrap()).unwrap();
    assert_eq!(export_office_original(data.path(), &doc,None).unwrap().1,bytes);
}

#[test]
fn retained_office_original_requires_explicit_zip_consent_even_after_link_removal() {
    let app = tempfile::tempdir().unwrap();
    let source = tempfile::tempdir().unwrap();
    let path = source.path().join("私有来源.docx");
    fs::write(&path, word(&word_xml("<w:p><w:r><w:t>private</w:t></w:r></w:p>"))).unwrap();
    let id = single(app.path(), &path).document_id.unwrap();
    let note = get(app.path(), &id).unwrap();
    for stripped in [false, true] {
        if stripped {
            let target = project_root(app.path(),"inbox").unwrap().join(&note.path);
            fs::write(target, "# 公开版本").unwrap();
        }
        let preview = |originals| bundle::plan(app.path(),"inbox",Some(&id), bundle::Options{linked:false,originals}, None).unwrap();
        assert_eq!(preview(false).files, [note.title.clone()]);
        assert_eq!(preview(false).originals, 0);
        assert_eq!(preview(true).originals, 1);
        assert!(preview(true).files.iter().any(|n|n.ends_with(".docx")));
    }
}

#[cfg(target_os="macos")]
#[test]
fn page_vision_is_local_and_scoped() {
    let bytes=pdf(&["First","Inkstone notebook"]);
    assert!(crate::library_commands::scan_page(&bytes,3).is_err());
    let r=crate::library_commands::scan_page(&bytes,2).unwrap();
    assert!(r["jpeg"].as_str().unwrap().len()>1000);
    assert!(r["text"].as_str().unwrap().to_lowercase().contains("notebook"));
}
