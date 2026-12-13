//! Explicitly opted-in, one attempt per operation. A fresh report directory prevents replays.
use super::*;
use serde_json::{json, Value};
use std::time::{Duration, Instant};

fn env(k: &str) -> Result<String, String> {
    std::env::var(k).map_err(|_| format!("Missing {k}"))
}

fn authorized_service() -> Result<(Provider, String, reqwest::Client), String> {
    let data = std::path::PathBuf::from(env("INKSTONE_LIVE_IMAGE_DATA")?);
    let model = env("INKSTONE_LIVE_IMAGE_MODEL")?;
    let config: Value = serde_json::from_slice(
        &fs::read(data.join("settings.json")).map_err(|_| "No saved settings")?,
    )
    .map_err(|_| "Invalid settings")?;
    let mut provider: Provider = serde_json::from_value(config["settings"]["chat"].clone())
        .map_err(|_| "No saved chat service")?;
    providers::validate(&provider)?;
    if !provider.enabled {
        return Err("Chat service is disabled".into());
    }
    let key = match local_credentials::lookup(&data, "chat", &provider.base_url)? {
        local_credentials::LocalKey::Saved(k) => k,
        _ => return Err("No credential for this endpoint".into()),
    };
    provider.model = model;
    let client = reqwest::Client::builder()
        .redirect(reqwest::redirect::Policy::none())
        // Match the desktop AppState client, including system proxy discovery.
        .connect_timeout(Duration::from_secs(15))
        .timeout(Duration::from_secs(120))
        .build()
        .map_err(|_| "HTTP client unavailable")?;
    Ok((provider, key, client))
}

#[tokio::test]
#[ignore = "requires an authorized image provider and a new local output directory"]
async fn synthetic_create_and_edit() -> Result<(), String> {
    let consent = env("INKSTONE_LIVE_IMAGE_OPT_IN")?;
    let create_only = consent == "office-create-once";
    if consent != "create-and-edit-once" && !create_only {
        return Err("Explicit image evaluation opt-in required".into());
    }
    let output = std::path::PathBuf::from(env("INKSTONE_LIVE_IMAGE_OUTPUT")?);
    let (provider, key, client) = authorized_service()?;
    fs::create_dir(&output).map_err(|_| "A new output directory is required")?;
    let synthetic = include_bytes!("../../native/fixtures/edit-geometric.png");
    let mut reference = format!("data:image/png;base64,{}", STANDARD.encode(synthetic));
    let mut outcomes = vec![];
    let catalog = output.join("isolated-library");
    const CREATE: &str = concat!(
        "Create a minimal flat square graphic. A solid dark teal circle sits in the upper right quadrant. ",
        "One short thin charcoal vertical bar sits in the lower left quadrant. ",
        "Uniform ivory background. No text, shadows, texture, or other objects."
    );
    const EDIT: &str = concat!(
        "Change only the teal circle to vivid violet purple. Preserve the circle size and position, ",
        "the lower-left charcoal bar, the ivory background, and the exact input composition. ",
        "No text, no new elements."
    );
    // Alternate layouts keep the predeclared recoloring check independent of position.
    let sample = std::env::var("INKSTONE_IMAGE_PANEL_LAYOUT").ok().map(|n| n.parse::<usize>().expect("numeric layout"));
    let positions = ["upper right", "upper left", "center right", "top center", "lower right", "bottom center", "center", "center left", "lower left", "top right"];
    let create = sample.map(|n| CREATE.replace("lower left quadrant", if n == 8 { "upper middle area" } else { "lower left quadrant" })
        .replace("upper right", positions.get(n).expect("layout in 0..10"))).unwrap_or_else(|| CREATE.to_string());
    let mut create = create;
    let mut edit_prompt = EDIT.replace("lower-left charcoal bar", "charcoal bar");
    if let Ok(case) = std::env::var("INKSTONE_IMAGE_OFFICE_CASE") {
        let samples: Vec<Value> = serde_json::from_str(include_str!("../../../evals/v1.18.1/images.json")).map_err(|_| "Invalid office samples")?;
        let sample = case.parse::<usize>().ok().and_then(|i| samples.get(i)).ok_or("Invalid office sample")?;
        create = sample["create"].as_str().ok_or("Missing creation request")?.to_owned();
        edit_prompt = sample["edit"].as_str().ok_or("Missing editing request")?.to_owned();
    }
    for (file, prompt) in [("create", create.as_str()), ("edit", edit_prompt.as_str())] {
        let edit = file == "edit";
        if edit && create_only { break; }
        let began = Instant::now();
        let input_hash = if edit {
            Some(files::hash(decode_pixels(&reference)?.0))
        } else {
            None
        };
        let attempted = AtomicBool::new(false);
        let result = generate(
            &client,
            &provider,
            Some(&key),
            prompt,
            edit.then_some(reference.as_str()),
            &AtomicBool::new(false),
            || attempted.store(true, Ordering::SeqCst),
        )
        .await;
        let mut entry = json!({
            "mode": file,
            "attempts": usize::from(attempted.load(Ordering::SeqCst)),
            "ms": began.elapsed().as_millis(),
            "inputHash": input_hash,
            "ok": result.is_ok()
        });
        match result {
            Ok(url) => {
                let (bytes, ext, _) = decode_pixels(&url)?;
                let asset = save_preview(&catalog, "inbox", "", file, &url)?;
                fs::write(output.join(format!("{file}.{ext}")), &bytes)
                    .map_err(|_| "Cannot save output")?;
                entry["hash"] = json!(files::hash(&bytes));
                entry["document"] = json!(asset.document.id);
                if !edit {
                    reference = url;
                }
            }
            Err(message) => entry["error"] = json!(message),
        }
        outcomes.push(entry);
        let report = json!({"model": provider.model, "outcomes": outcomes});
        let bytes = serde_json::to_vec_pretty(&report).map_err(|e| e.to_string())?;
        fs::write(output.join("report.json"), bytes).map_err(|_| "Cannot save report")?;
    }
    if outcomes.iter().all(|r| r["ok"] == true) {
        Ok(())
    } else {
        Err("See local report for provider outcomes".into())
    }
}

/// Load the already generated, synthetic source. Never read a personal note or image.
fn prior_synthetic(directory: &Path) -> Result<Vec<u8>, String> {
    let report: Value = serde_json::from_slice(
        &fs::read(directory.join("report.json")).map_err(|_| "Synthetic create report missing")?,
    )
    .map_err(|_| "Invalid synthetic create report")?;
    let source = fs::read(directory.join("create.png")).map_err(|_| "Synthetic PNG missing")?;
    let entry = &report["outcomes"][0];
    if entry["mode"] != "create" || entry["ok"] != true || entry["hash"] != files::hash(&source) {
        return Err("Source does not match the recorded synthetic generation".into());
    }
    Ok(source)
}

fn isolated_app(data: &Path) -> Result<tauri::App<tauri::test::MockRuntime>, String> {
    let state =
        crate::evaluation_v086::isolated_state(data, Default::default(), Default::default())?;
    tauri::test::mock_builder()
        .manage(state)
        .build(tauri::test::mock_context(tauri::test::noop_assets()))
        .map_err(|_| "Unable to open isolated app".into())
}

#[tokio::test]
#[ignore = "one authorized edit using an existing synthetic source; never creates another image"]
async fn synthetic_note_occurrence_edit() -> Result<(), String> {
    use crate::note_image::occurrence::{
        note_image_gallery, note_image_reference, note_image_replace, note_image_undo,
    };
    use tauri::Manager;

    if std::env::var("INKSTONE_LIVE_IMAGE_OPT_IN").as_deref() != Ok("edit-note-once") {
        return Err("Explicit note edit evaluation opt-in required".into());
    }
    let prior = std::path::PathBuf::from(env("INKSTONE_LIVE_IMAGE_PRIOR")?);
    let output = std::path::PathBuf::from(env("INKSTONE_LIVE_IMAGE_OUTPUT")?);
    let original = prior_synthetic(&prior)?;
    let (provider, key, client) = authorized_service()?;
    fs::create_dir(&output).map_err(|_| "A new output directory is required")?;
    let data = output.join("isolated-library");
    let app = isolated_app(&data)?;
    let space = library::create_project(&data, "配图验收")?.id;
    let note_text = "# 合成简报\n\n![第一处](shared.png)\n\n![第二处](shared.png)\n";
    let first = library::create_document(&data, &space, "合成简报.md", note_text)?;
    let shared_reference = format!("../{}/shared.png", first.id);
    let other_text = format!("# 另一篇合成简报\n\n![共享图]({shared_reference})\n");
    let second = library::create_document(&data, &space, "另一篇简报.md", &other_text)?;
    let root = library::project_root(&data, &space)?;
    let first_path = root.join(&first.path);
    let other_path = root.join(&second.path);
    let source_path = first_path
        .parent()
        .ok_or("No note directory")?
        .join("shared.png");
    fs::write(&source_path, &original).map_err(|_| "Cannot save synthetic source")?;
    let other_source = other_path
        .parent()
        .ok_or("No note directory")?
        .join(&shared_reference)
        .canonicalize()
        .map_err(|_| "Missing shared reference")?;
    if other_source != source_path {
        return Err("Fixture notes should address the same shared PNG".into());
    }
    let value = |v| serde_json::to_value(v).map_err(|e| e.to_string());
    let gallery = value(note_image_gallery(app.state(), first.id.clone())?)?;
    assert_eq!(gallery["entries"].as_array().unwrap().len(), 2);
    let target = &gallery["entries"][1]["selection"];
    let selection = || serde_json::from_value(target.clone()).map_err(|e| e.to_string());
    let reference = serde_json::to_value(note_image_reference(app.state(), selection()?).await?)
        .map_err(|e| e.to_string())?;
    let expected = reference["hash"]
        .as_str()
        .ok_or("Missing reference digest")?;
    let input = reference_pixels(
        &data,
        EditReference::Note {
            target: selection()?,
            hash: expected.into(),
        },
    )?;
    let (bytes, _, mime) = decode_pixels(&input)?;
    assert_eq!(mime, "image/jpeg");
    fs::write(output.join("reference.jpg"), &bytes).map_err(|_| "Cannot save synthetic preview")?;
    let mut report = json!({"model":provider.model,"mode":"edit-note-once","sourceHash":files::hash(&original),
        "referenceMime":mime,"referenceHash":files::hash(&bytes),"referenceBytes":bytes.len(),
        "selectedLine":gallery["entries"][1]["line"],"attempts":0,"ok":false});
    let persist = |r: &Value| {
        files::write_atomic(
            &output.join("report.json"),
            &serde_json::to_vec_pretty(r).map_err(|e| e.to_string())?,
        )
        .map_err(|e| e.to_string())
    };
    persist(&report)?;
    let attempted = AtomicBool::new(false);
    let began = Instant::now();
    let outcome = generate(&client, &provider, Some(&key),
        "Recolor only the dark teal circle in the upper right to vivid violet purple. Keep its exact position, size, and circular shape. Preserve the charcoal vertical bar in the lower left and the flat ivory background. No letters or new objects.",
        Some(&input), &AtomicBool::new(false), || attempted.store(true, Ordering::SeqCst)).await;
    report["attempts"] = json!(usize::from(attempted.load(Ordering::SeqCst)));
    report["ms"] = json!(began.elapsed().as_millis());
    let preview = match outcome {
        Ok(url) => url,
        Err(err) => {
            report["error"] = json!(err);
            report["notePreserved"] =
                json!(fs::read(&first_path).ok().as_deref() == Some(note_text.as_bytes()));
            persist(&report)?;
            return Err("Source preserved; see isolated report for provider outcome".into());
        }
    };
    let (edited, ext, _) = decode_pixels(&preview)?;
    fs::write(output.join(format!("edit.{ext}")), &edited).map_err(|_| "Cannot save edit")?;
    report["editHash"] = json!(files::hash(&edited));
    persist(&report)?;
    let asset = save_result(&data, &space, "", "紫色变体", &preview, None)?.document;
    assert!(saved_image_matches(&data, &asset, &files::hash(&edited)));
    note_image_replace(app.state(), selection()?, asset.id.clone(), expected.into())?;
    let changed = fs::read_to_string(&first_path).map_err(|_| "Missing note after replacement")?;
    assert!(changed.starts_with("# 合成简报\n\n![第一处](shared.png)\n\n![第二处](assets/"));
    assert_eq!(fs::read(&other_path).unwrap(), other_text.as_bytes());
    assert_eq!(fs::read(&source_path).unwrap(), original);
    drop(app);
    let reopened = isolated_app(&data)?;
    let after = value(note_image_gallery(reopened.state(), first.id.clone())?)?;
    assert_eq!(after["canUndo"], true);
    let revision = after["revision"].as_str().ok_or("No persistent receipt")?;
    note_image_undo(reopened.state(), first.id.clone(), revision.into())?;
    assert_eq!(fs::read(first_path).unwrap(), note_text.as_bytes());
    assert_eq!(fs::read(other_path).unwrap(), other_text.as_bytes());
    assert!(saved_image_matches(&data, &asset, &files::hash(&edited)));
    report["ok"] = json!(true);
    report["asset"] = json!(asset.id);
    report["onlySelectedOccurrenceChanged"] = json!(true);
    report["otherNoteAndOriginalPreserved"] = json!(true);
    report["undoAfterReopen"] = json!(true);
    report["variantRetainedAfterUndo"] = json!(true);
    persist(&report)
}

#[tokio::test]
#[ignore = "authorized office image edit on synthetic references only"]
async fn office_reference_edit() -> Result<(), String> {
    if env("INKSTONE_LIVE_IMAGE_OPT_IN")? != "office-reference-once" { return Err("Explicit opt-in required".into()); }
    let index: usize = env("INKSTONE_IMAGE_OFFICE_CASE")?.parse().map_err(|_| "Invalid index")?;
    let samples: Vec<Value> = serde_json::from_str(include_str!("../../../evals/v1.18.1/images.json")).map_err(|_| "Invalid samples")?;
    let prompt = samples.get(index).and_then(|v| v["edit"].as_str()).ok_or("Unknown case")?;
    let output = std::path::PathBuf::from(env("INKSTONE_LIVE_IMAGE_OUTPUT")?);
    let (provider, key, client) = authorized_service()?;
    let bytes = match index {
        0 | 1 | 2 | 4 | 5 | 9 => fs::read(Path::new(env!("CARGO_MANIFEST_DIR")).join(format!("../evals/v1.18.1/inputs/{index}.png"))).map_err(|_| "Missing synthetic reference")?,
        _ => prior_synthetic(&std::path::PathBuf::from(env("INKSTONE_LIVE_IMAGE_PRIOR")?))?,
    };
    let reference = format!("data:image/png;base64,{}", STANDARD.encode(&bytes));
    fs::create_dir(&output).map_err(|_| "New output required")?;
    let began = Instant::now();
    let result = generate(&client, &provider, Some(&key), prompt, Some(&reference), &AtomicBool::new(false), ||{}).await;
    let mut report = json!({"index":index, "model":provider.model, "inputHash":files::hash(&bytes), "ok":result.is_ok(), "ms":began.elapsed().as_millis()});
    match result {
        Ok(url) => {
            let (data, ext, _) = decode_pixels(&url)?;
            fs::write(output.join(format!("edit.{ext}")), &data).map_err(|_| "Cannot save preview")?;
            report["hash"] = json!(files::hash(&data));
        }
        Err(error) => report["error"] = json!(error),
    }
    fs::write(output.join("report.json"), serde_json::to_vec(&report).map_err(|e| e.to_string())?).map_err(|_|"Cannot save report")?;
    Ok(())
}
