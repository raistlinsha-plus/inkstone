use super::*;
use crate::model_catalog::*;
use std::io::Read;

fn test_app(root: &Path) -> tauri::App<tauri::test::MockRuntime> {
    let mut state =
        crate::evaluation_v086::isolated_state(root, Default::default(), Default::default())
            .unwrap();
    state.client = reqwest::Client::builder()
        .no_proxy()
        .redirect(reqwest::redirect::Policy::none())
        .timeout(std::time::Duration::from_secs(3))
        .build()
        .unwrap();
    tauri::test::mock_builder()
        .manage(state)
        .build(tauri::test::mock_context(tauri::test::noop_assets()))
        .unwrap()
}

#[tokio::test]
async fn rejected_vs_uncertain_survive_restart_and_damaged_neighbours() {
    let t = tempfile::tempdir().unwrap();
    let a = test_app(t.path());
    let socket = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
    let address = format!("http://{}/v1", socket.local_addr().unwrap());
    let task = std::thread::spawn(move || {
        for reject in [true, false] {
            let (mut s, _) = socket.accept().unwrap();
            s.set_read_timeout(Some(std::time::Duration::from_secs(5)))
                .unwrap();
            let mut data = vec![];
            loop {
                let mut block = [0u8; 4096];
                let n = s.read(&mut block).unwrap();
                assert!(n > 0);
                data.extend_from_slice(&block[..n]);
                let received = String::from_utf8_lossy(&data);
                if let Some((h, b)) = received.split_once("\r\n\r\n") {
                    let len = h
                        .to_lowercase()
                        .lines()
                        .find_map(|l| {
                            l.strip_prefix("content-length: ")
                                .and_then(|s| s.parse::<usize>().ok())
                        })
                        .unwrap_or(0);
                    if b.len() >= len {
                        break;
                    }
                }
            }
            let body = String::from_utf8_lossy(&data);
            assert!(body.starts_with("POST /v1/videos "));
            assert!(body.contains("1280x720"));
            assert!(!body.to_lowercase().contains("authorization:"));
            if reject {
                s.write_all(
                    b"HTTP/1.1 401 Unauthorized\r\nConnection: close\r\nContent-Length: 0\r\n\r\n",
                )
                .unwrap();
            }
        }
    });
    let service = Service {
        id: Uuid::new_v4().to_string(),
        enabled: true,
        name: "Test".into(),
        address,
        models: vec![Model {
            id: "test-clip".into(),
            uses: vec!["video".into()],
            ..Default::default()
        }],
        ..Default::default()
    };
    save_catalog(
        &a.state(),
        Catalog {
            services: vec![service],
            ..Default::default()
        },
        Default::default(),
    )
    .unwrap();
    let reference = video_models(a.state()).unwrap()[0]["reference"]
        .as_str()
        .unwrap()
        .to_owned();
    for case in ["HTTP 401", "disconnect"] {
        let id = Uuid::new_v4().to_string();
        let err = video_create(
            a.state(),
            "audit".into(),
            reference.clone(),
            case.into(),
            None,
            4,
            "1280x720".into(),
            id.clone(),
            None,
        )
        .await
        .err()
        .unwrap();
        let history = video_list(a.state(), "audit".into()).await.unwrap();
        let run = history.iter().find(|row| row.id == id).unwrap();
        let remote = Record::load(&root(t.path(), "audit").unwrap(), &id)
            .unwrap()
            .remote;
        println!(
            "case={case} error={err} video_list.status={} remote={remote:?}",
            run.status
        );
        assert_eq!(
            run.status,
            if case == "HTTP 401" {
                "rejected"
            } else {
                "unknown"
            }
        );
        assert!(remote.is_none());
    }
    task.join().unwrap();
    drop(a);
    let b = test_app(t.path());
    let history = video_list(b.state(), "audit".into()).await.unwrap();
    assert_eq!(history.len(), 2);
    assert!(history
        .iter()
        .any(|item| item.status == "rejected" && item.rejection_code == Some(401)));
    assert!(history
        .iter()
        .any(|item| item.status == "unknown" && item.rejection_code.is_none()));

    let unresolved = history
        .iter()
        .find(|item| item.status == "unknown")
        .unwrap();
    let previous = unresolved.id.clone();
    let blocked = video_create(
        b.state(),
        "audit".into(),
        reference.clone(),
        " disconnect ".into(),
        None,
        4,
        "1280x720".into(),
        Uuid::new_v4().to_string(),
        None,
    )
    .await
    .err()
    .unwrap();
    assert_eq!(blocked, format!("VIDEO_PENDING:{previous}"));
    assert!(video_remove(b.state(), "audit".into(), previous.clone())
        .await
        .is_err());
    assert_eq!(
        video_confirm_absent(b.state(), "audit".into(), previous.clone())
            .await
            .unwrap()
            .status,
        "cleared"
    );
    assert!(video_confirm_absent(b.state(), "audit".into(), previous)
        .await
        .is_err());
    let dir = root(t.path(), "audit").unwrap();
    assert!(guard_submission(&dir, unresolved, None).is_ok());
    let mut image_job = Record::load(&dir, &unresolved.id).unwrap();
    image_job.run.has_image = true;
    image_job.run.status = "completed".into();
    image_job.reference_hash = Some("first".into());
    image_job.save(&dir).unwrap();
    assert!(guard_submission(&dir, &image_job.run, Some("first")).is_err());
    assert!(guard_submission(&dir, &image_job.run, Some("other")).is_ok());
    assert!(
        video_remove(b.state(), "audit".into(), unresolved.id.clone())
            .await
            .is_err()
    );
    image_job.reference_hash = None;
    image_job.save(&dir).unwrap();
    assert!(guard_submission(&dir, &image_job.run, Some("other")).is_err());

    let img = json!({"prompt":"fixture","origin":{"model":"sample"},"url":"data:image/png;base64,iVBORw0KGgo="});
    creation_put(b.state(), "audit".into(), Uuid::new_v4().to_string(), img)
        .await
        .unwrap();
    fs::write(
        root(t.path(), "audit")
            .unwrap()
            .join(format!("{}.job", Uuid::new_v4())),
        b"{",
    )
    .unwrap();
    let runs = video_list(b.state(), "audit".into()).await.unwrap();
    let imgs = creation_list(b.state(), "audit".into()).await.unwrap();

    assert_eq!(runs.len(), 2);
    assert!(guard_submission(&dir, unresolved, None).is_err());
    assert_eq!(imgs.len(), 1);
}
