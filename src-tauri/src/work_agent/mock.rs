use super::*;
use tokio::{
    io::{AsyncBufReadExt, AsyncReadExt, AsyncWriteExt, BufReader},
    net::{TcpListener, TcpStream},
};

pub(crate) async fn setup() -> (tempfile::TempDir, AppState, TcpListener) {
    let server = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let config = crate::models::Settings {
        chat: Provider {
            base_url: format!("http://{}/v1", server.local_addr().unwrap()),
            model: "local-mock".into(),
            enabled: true,
            ..Default::default()
        },
        ..Default::default()
    };
    let dir = tempfile::tempdir().unwrap();
    let mut state =
        crate::evaluation_v086::isolated_state(dir.path(), config, Default::default()).unwrap();
    state.client = reqwest::Client::builder()
        .no_proxy()
        .timeout(Duration::from_secs(3))
        .build()
        .unwrap();
    (dir, state, server)
}

pub(crate) async fn receive(listener: &TcpListener) -> (TcpStream, Value) {
    let (s, _) = tokio::time::timeout(Duration::from_secs(4), listener.accept())
        .await
        .unwrap()
        .unwrap();
    let mut reader = BufReader::new(s);
    let mut n = 0;
    loop {
        let mut line = String::new();
        assert_ne!(reader.read_line(&mut line).await.unwrap(), 0);
        if line == "\r\n" {
            break;
        }
        if let Some(len) = line.to_lowercase().strip_prefix("content-length:") {
            n = len.trim().parse::<usize>().unwrap();
        }
        assert!(!line.to_lowercase().starts_with("authorization:"));
    }
    let mut body = vec![0; n];
    reader.read_exact(&mut body).await.unwrap();
    (reader.into_inner(), serde_json::from_slice(&body).unwrap())
}

pub(crate) async fn reply(s: TcpStream, status: u16, payload: Value) {
    write(s, status, payload).await.unwrap();
}

pub(crate) async fn write(mut s: TcpStream, status: u16, payload: Value) -> std::io::Result<()> {
    let body = payload.to_string();
    let res=format!("HTTP/1.1 {status} Mock\r\nContent-Type: application/json\r\nConnection: close\r\nContent-Length: {}\r\n\r\n{}",body.len(),body);
    s.write_all(res.as_bytes()).await
}

pub(crate) fn call(id: &str, name: &str, args: Value) -> Value {
    json!({"id":id,"type":"function","function":{"name":name,"arguments":args.to_string()}})
}

pub(crate) fn request(calls: Vec<Value>) -> Value {
    json!({"choices":[{"finish_reason":"tool_calls","message":{"role":"assistant","content":null,
        "reasoning_content":"private-reasoning","tool_calls":calls}}],"usage":{"total_tokens":12}})
}

pub(crate) fn answer(text: &str) -> Value {
    json!({"choices":[{"finish_reason":"stop","message":{"role":"assistant","content":text}}],
        "usage":{"total_tokens":51}})
}
