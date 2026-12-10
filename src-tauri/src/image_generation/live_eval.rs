//! Explicitly opted-in, one attempt per operation. A fresh report directory prevents replays.
use super::*;
use serde_json::{json, Value};
use std::time::{Duration, Instant};

#[tokio::test]
#[ignore = "requires an authorized image provider and a new local output directory"]
async fn synthetic_create_and_edit() -> Result<(), String> {
    if std::env::var("INKSTONE_LIVE_IMAGE_OPT_IN").as_deref() != Ok("create-and-edit-once") {
        return Err("Explicit image evaluation opt-in required".into());
    }
    let env = |k: &str| std::env::var(k).map_err(|_| format!("Missing {k}"));
    let data = std::path::PathBuf::from(env("INKSTONE_LIVE_IMAGE_DATA")?);
    let output = std::path::PathBuf::from(env("INKSTONE_LIVE_IMAGE_OUTPUT")?);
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
        .timeout(Duration::from_secs(240))
        .build()
        .map_err(|_| "HTTP client unavailable")?;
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
    for (file, prompt) in [("create", CREATE), ("edit", EDIT)] {
        let began = Instant::now();
        let edit = file == "edit";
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
