// Explicit operator test. No workspace data or saved prompts are read.
use crate::{evaluation_v086::*, studio::*};
use tauri::Manager;

#[tokio::test]
#[ignore = "One live, potentially billable four second clip. Opt in explicitly."]
async fn configured_video() {
    assert_eq!(
        std::env::var("INKSTONE_VIDEO_ACCEPTANCE").as_deref(),
        Ok("one-clip")
    );
    let tmp = tempfile::tempdir().unwrap();
    let state = isolated_state(tmp.path(), saved_settings().unwrap(), Default::default()).unwrap();
    let app = tauri::test::mock_builder()
        .manage(state)
        .build(tauri::test::mock_context(tauri::test::noop_assets()))
        .unwrap();
    CREDENTIAL_DIRECTORY
        .scope(saved_credential_directory().unwrap(), async {
            let models = video_models(app.state()).unwrap();
            assert_eq!(models.len(), 1);
            let reference = models[0]["reference"].as_str().unwrap().to_string();
            let id = uuid::Uuid::new_v4().to_string();
            let mut result = video_create(
                app.state(),
                "validation".into(),
                reference,
                "A small folded paper boat rocking on a still pond. Static camera, daylight."
                    .into(),
                None,
                4,
                "1280x720".into(),
                id.clone(),
                None,
            )
            .await
            .unwrap();
            for _ in 0..24 {
                if serde_json::to_value(&result).unwrap()["status"] == "completed"
                    || serde_json::to_value(&result).unwrap()["status"] == "failed"
                {
                    break;
                }
                tokio::time::sleep(std::time::Duration::from_secs(5)).await;
                result = video_check(app.state(), "validation".into(), id.clone())
                    .await
                    .unwrap();
            }
            assert_eq!(
                serde_json::to_value(&result).unwrap()["status"],
                "completed"
            );
            assert_eq!(
                serde_json::to_value(
                    video_download(app.state(), "validation".into(), id)
                        .await
                        .unwrap()
                )
                .unwrap()["status"],
                "downloaded"
            );
        })
        .await;
}
