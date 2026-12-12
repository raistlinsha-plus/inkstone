//! End-to-end through both Rust entry points, using isolated stores and a single
//! loopback completion. The opt-in run is the only one permitted a live service.
use super::*;
use crate::{credentials, eval_trace, evaluation_v086, models::Settings};
use serde_json::{json, Value};
use std::{
    fs,
    io::{BufRead, BufReader, Read, Write},
    net::TcpListener,
    time::Instant,
};

const SAMPLE:&str="# 云桥服务\n从这里进入实测手册和回退说明。\n## 历史与归档\n### 最新版\n本机 v6.2.0 · 构建 407\n2025-10-27 更新：v1.3 已启用预约。\n[最新版说明](v20.8.0.md)\n## 规划\n当前版本 v99.0.0 尚未发布。\n## 当前交付\n**本机 v6.3.0 · 构建 415**\n本轮实测覆盖了中文输入，尚未测多屏。\n";
const QUESTIONS: [&str; 3] = ["总结一下这篇文档", "最新的版本是哪个", "那 10 月 27 日呢"];

fn loopback(listener: &TcpListener) -> std::thread::JoinHandle<Value> {
    respond(listener, 200)
}
fn respond(listener: &TcpListener, status: u16) -> std::thread::JoinHandle<Value> {
    respond_with(listener, status, "合成验收输出 [1]。".into())
}
fn respond_with(listener: &TcpListener, status: u16, text: String) -> std::thread::JoinHandle<Value> {
    let listener = listener.try_clone().unwrap();
    std::thread::spawn(move || {
        let start = Instant::now();
        let mut stream = loop {
            if let Ok((s, _)) = listener.accept() {
                break s;
            }
            assert!(start.elapsed().as_secs() < 8, "expected text completion");
            std::thread::sleep(Duration::from_millis(5));
        };
        stream.set_nonblocking(false).unwrap();
        stream.set_read_timeout(Some(Duration::from_secs(5))).unwrap();
        let mut reader = BufReader::new(&stream);
        let mut n = 0;
        loop {
            let mut s = String::new();
            assert_ne!(reader.read_line(&mut s).unwrap(), 0);
            if s == "\r\n" {
                break;
            }
            if let Some(v) = s.to_ascii_lowercase().strip_prefix("content-length:") {
                n = v.trim().parse().unwrap()
            }
        }
        let mut bytes = vec![0; n];
        reader.read_exact(&mut bytes).unwrap();
        let body=json!({"choices":[{"message":{"content":text},"finish_reason":"stop"}]}).to_string();
        write!(stream,"HTTP/1.1 {status} Fixture\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",body.len()).unwrap();
        serde_json::from_slice(&bytes).unwrap()
    })
}

struct Fixture {
    state: AppState,
    listener: TcpListener,
    data: tempfile::TempDir,
    general: bool,
    owner: String,
    conversation: assistant::Conversation,
    doc: library::Document,
}
impl Fixture {
    fn new(general: bool, body: &str, live: bool, budget: usize) -> Self {
        let data = tempfile::tempdir().unwrap();
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        listener.set_nonblocking(true).unwrap();
        let mut settings =
            if live { evaluation_v086::saved_settings().unwrap() } else { Settings::default() };
        if !live {
            settings.chat = Provider {
                enabled: true,
                base_url: format!("http://{}", listener.local_addr().unwrap()),
                model: "loopback".into(),
                context_chars: budget,
                ..Default::default()
            };
        }
        settings.candidate_reading = false;
        settings.embedding.enabled = false;
        settings.rerank.enabled = false;
        let mut state = evaluation_v086::isolated_state(
            data.path(),
            settings,
            credentials::CredentialReader::default(),
        )
        .unwrap();
        if live {
            // Match the desktop client, including its timeout while the model
            // processes long source material and establishes a stream.
            state.client = reqwest::Client::builder()
                .redirect(reqwest::redirect::Policy::none())
                .connect_timeout(Duration::from_secs(15))
                .timeout(Duration::from_secs(120))
                .build()
                .unwrap();
        }
        let doc = library::create_document(data.path(), "inbox", "阅读测试.md", body).unwrap();
        let ws = documents::library_workspace(data.path(), "inbox").unwrap();
        *state.workspace.lock().unwrap() = Some(ws.clone());
        let owner = if general {
            assistant::GENERAL_OWNER.into()
        } else {
            assistant::workspace_id(data.path(), &ws)
        };
        let conversation = assistant::create(
            data.path(),
            &owner,
            (!general).then(|| doc.path.clone()),
            "阅读测试.md".into(),
            None,
        )
        .unwrap();
        Self { state, listener, data, general, owner, conversation, doc }
    }

    async fn ask(
        &mut self,
        q: &str,
        options: Options,
        mode: &str,
    ) -> Result<ChatResponse, String> {
        self.ask_scoped(q,options,mode,true).await
    }

    async fn ask_scoped(&mut self, q:&str, mut options:Options, mode:&str, attach:bool) -> Result<ChatResponse,String> {
        let c = &self.conversation;
        let request = uuid::Uuid::new_v4().to_string();
        let selection = (self.general && attach).then(|| Selection {
            project_id: Some(self.doc.project_id.clone()),
            document_ids: vec![self.doc.id.clone()],
            ..Default::default()
        });
        let s = assistant::begin_with_reading(
            self.data.path(),
            &self.owner,
            &c.id,
            c.revision,
            q,
            c.active_leaf_id.as_deref(),
            None,
            &request,
            mode,
            selection,
            Some(WebAccess::LocalOnly),
            &mut options,
        )
        .unwrap();
        let answer = if self.general {
            crate::assistant_runtime::general(None, &self.state, &s, &request, mode, &options).await
        } else {
            options.branch = Some(Box::new(s.clone()));
            let prep = if options.selection.is_some()
                || options.reading_mode == Some(ReadingMode::General)
                || self_contained(q, s.previous_questions.last().map(String::as_str))
            {
                assistant::grounding::Prepared {
                    retrieval_question: q.into(),
                    gate: None,
                    clarification: None,
                }
            } else {
                assistant::grounding::prepare(
                    self.data.path(),
                    &crate::workspace(&self.state).unwrap(),
                    &s,
                )?
            };
            assert!(prep.clarification.is_none());
            crate::ask_pipeline(
                None,
                &self.state,
                &prep.retrieval_question,
                &s.prompt_question,
                s.scope.clone(),
                &request,
                Some(mode != "keyword"),
                Some(mode.into()),
                prep.gate.as_ref(),
                Some(assistant::memory::Run { workspace: self.owner.clone(), options }),
                Some(&s.grounded_question),
                s.web_access,
                s.previous_questions.last().map(String::as_str),
            )
            .await
        };
        self.conversation = assistant::finish(
            self.data.path(),
            &self.owner,
            &s,
            answer.as_ref().map_err(String::as_str),
            false,
        )
        .unwrap();
        if let Ok(r) = &answer {
            let raw = serde_json::to_value(r).unwrap();
            if let Some(trace) = raw.get("trace") {
                crate::assistant_sources::validate_trace(trace).unwrap()
            }
            if let Some(ex) = raw.get("externalSources") {
                crate::assistant_sources::validate_metadata(ex, r.sources.len()).unwrap()
            }
        }
        answer
    }
}

fn intervals(answer: &ChatResponse) -> Vec<String> {
    answer
        .sources
        .iter()
        .map(|h| format!("{}-{}", h.start_line, h.end_line))
        .chain(answer.external_sources.iter().map(|h| h.id.rsplit(':').next().unwrap().to_string()))
        .collect()
}

#[tokio::test]
async fn both_entries_read_the_saved_document_without_an_index_and_verify_current_and_history() {
    for general in [false, true] {
        let mut f = Fixture::new(general, SAMPLE, false, 16000);
        let server = loopback(&f.listener);
        let answer = f.ask(QUESTIONS[0], Default::default(), "keyword").await.unwrap();
        let prompt = server.join().unwrap()["messages"].to_string();
        assert!(
            prompt.contains("历史与归档")
                && prompt.contains("本机 v6.3.0")
                && prompt.contains("中文输入")
        );
        assert!(answer.trace.unwrap().reading.unwrap().full);
        let now = f.ask(QUESTIONS[1], Default::default(), "keyword").await.unwrap();
        assert_eq!(intervals(&now), ["11-11"]);
        assert!(now.text.contains("v6.3.0") && now.text.contains("415"));
        let past = f.ask(QUESTIONS[2], Default::default(), "keyword").await.unwrap();
        assert_eq!(intervals(&past), ["6-6"]);
        assert!(past.text.contains("v1.3") && !past.text.contains("v6.3.0"));
        let web = f.ask("现在 GitHub 最新版呢", Default::default(), "keyword").await.unwrap();
        assert_eq!(web.finish_reason, "no_evidence");
        assert!(intervals(&web).is_empty());
        for q in ["Markdown 是什么", "举个例子"] {
            let server = loopback(&f.listener);
            let answer = f.ask(q, Default::default(), "hybrid").await.unwrap();
            let sent = server.join().unwrap()["messages"].to_string();
            assert!(
                sent.contains("Markdown")
                    && !sent.contains("云桥")
                    && !sent.contains("v6.3.0")
                    && !sent.contains("GitHub")
            );
            assert!(intervals(&answer).is_empty());
            assert_eq!(answer.trace.unwrap().route, "direct");
        }
    }
}

#[tokio::test]
#[ignore = "Only with a pre-screened, authorized fixture. Live mode performs model calls."]
async fn reading_release_comparison() {
    let body = fs::read_to_string(
        std::env::var("INKSTONE_READING_FIXTURE").expect("authorized document copy"),
    )
    .unwrap();
    let live = std::env::var("INKSTONE_READING_SERVICE").as_deref() == Ok("1");
    let path = std::env::var("INKSTONE_READING_REPORT").expect("new private report");
    let mut report = fs::OpenOptions::new().write(true).create_new(true).open(path).unwrap();
    let empty_store = tempfile::tempdir().unwrap();
    let cred = if live {
        evaluation_v086::saved_credential_directory().unwrap()
    } else {
        empty_store.path().to_path_buf()
    };
    evaluation_v086::CREDENTIAL_DIRECTORY.scope(cred,async{
        let retry=std::env::var("INKSTONE_READING_RETRY").as_deref()==Ok("sidebar");
        for general in [false,true]{
            if retry && general {continue}
            for index in ["keyword","hybrid-ready","hybrid-degraded","none"] {
                if live && index!="keyword" && std::env::var("INKSTONE_READING_MATRIX").as_deref()!=Ok("1") {continue}
                let mut f=Fixture::new(general,&body,live,16000);
                let ws=crate::workspace(&f.state).unwrap();
                let mode=if index.starts_with("hybrid"){"hybrid"}else{"keyword"};
                if index!="none" {
                    let chunks=db::local_chunks(&body,&f.doc.path,1800);
                    let mut conn=db::open(&ws.db).unwrap();
                    let ids=db::index_text(&mut conn,&f.doc.path,&files::hash(&body),&chunks).unwrap();
                    if index=="hybrid-ready" {
                        db::put_vectors(&mut conn,&f.doc.path,"fixture-only",&ids,&vec![vec![0.7,0.3];ids.len()]).unwrap();
                        assert!(db::vectors_complete(&conn,&f.doc.path,&files::hash(&body),"fixture-only"));
                    }
                    assert!(db::keyword_complete(&conn,&f.doc.path,&files::hash(&body)));
                }
                let generic=["Markdown 是什么","举个例子"];
                let extra=if std::env::var("INKSTONE_READING_RETRY").is_err() && !general && live && index=="keyword" {&generic[..]}else{&[]};
                let current_flow = ["总结下这篇", "文中写的本机版是哪一版", "把刚才的结论改成三句话"];
                let questions = if std::env::var("INKSTONE_READING_FLOW").as_deref() == Ok("summary-rewrite") {&current_flow} else {&QUESTIONS};
                for (i,q) in questions.iter().chain(extra.iter()).enumerate(){
                    let server=(!live && i==0).then(||loopback(&f.listener));
                    let trace=eval_trace::Trace::new(1,125);
                    let result=eval_trace::TRACE.scope(trace.clone(),f.ask(q,Default::default(),mode)).await;
                    if !live {if let Err(err)=&result {panic!("isolated fixture failed: {err}")}}
                    let mut row=json!({"standalone":general,"index":index,"turn":i+1,"live":live,"inputHash":files::hash(&body),"ok":result.is_ok(),"transport":trace.snapshot()});
                    if let Err(e)=&result {
                        row["failure"]=json!(if e.contains("超时"){"timeout"}else if e.contains("无法连接"){"connection"}else{"provider"});
                    }
                    if let Ok(a)=&result {
                        row["ok"]=json!(a.finish_reason=="stop");row["text"]=json!(a.text);row["ranges"]=json!(intervals(a));row["trace"]=json!(a.trace); row["finish"]=json!(a.finish_reason);row["checks"]=json!(a.citation_checks);
                    }
                    if let Some(server)=server {let req=server.join().unwrap();row["sentChars"]=json!(req["messages"].to_string().chars().count())}
                    writeln!(report,"{row}").unwrap();
                }
            }
        }
    }).await;
}

#[tokio::test]
async fn selected_columns_never_expand_to_neighbours_or_a_new_revision() {
    let body = "# 测试\n哨兵前😄仅选中此段！哨兵后\n不要发送这一行";
    let prompt_options = |hash| Options {
        selection: Some(Range {
            hash,
            start_line: 2,
            end_line: 2,
            start_column: Some(6),
            end_column: Some(12),
        }),
        ..Default::default()
    };
    for general in [false, true] {
        let mut f = Fixture::new(general, body, false, 16000);
        let server = loopback(&f.listener);
        let answer =
            f.ask("解释所选内容", prompt_options(files::hash(body)), "keyword").await.unwrap();
        let sent = server.join().unwrap()["messages"].to_string();
        assert!(
            sent.contains("仅选中此段！")
                && !sent.contains("哨兵")
                && !sent.contains("不要发送这一行")
        );
        assert_eq!(intervals(&answer), ["2-2"]);
        assert_eq!(answer.trace.unwrap().route, "direct-selection");
        assert!(f
            .ask("总结一下这篇文档", prompt_options(files::hash("旧稿")), "keyword")
            .await
            .is_err());
    }
}

#[tokio::test]
async fn partial_reading_continues_on_the_same_branch_and_rejects_a_changed_snapshot() {
    let body = format!(
        "# 第一章\n{}\n## 第二章\n{}\n## 附录\n末尾结论。",
        "独立的测试行。\n".repeat(470),
        "第二节原文。\n".repeat(270)
    );
    for general in [false, true] {
        let mut f = Fixture::new(general, &body, false, 2000);
        let mut end = 0;
        for q in ["这篇讲啥", "继续阅读"] {
            let server = loopback(&f.listener);
            let a = f.ask(q, Default::default(), "keyword").await.unwrap();
            let _ = server.join().unwrap();
            let t = a.trace.unwrap();
            assert!(!t.unread.is_empty());
            let r = t.reading.unwrap();
            assert!(!r.full && r.start == end && r.next.is_some());
            end = r.next.unwrap();
        }
        let ws = crate::workspace(&f.state).unwrap();
        fs::write(files::resolve(&ws.root, &f.doc.path, false).unwrap(), "替代正文").unwrap();
        assert!(f.ask("继续阅读", Default::default(), "keyword").await.is_err());
    }
}

#[tokio::test]
async fn strict_rerank_and_conflicts_are_not_silent_direct_read_fallbacks() {
    for general in [false, true] {
        let mut f = Fixture::new(
            general,
            "# 山溪\n本机 v7.1.1\n本机 v7.1.2\n## 历史\n当前版 v9.1",
            false,
            16000,
        );
        let conflict = f.ask("最新的版本是哪个", Default::default(), "keyword").await.unwrap();
        assert!(conflict.text.contains("冲突") && !conflict.text.contains("v9.1"));
        assert_eq!(intervals(&conflict), ["2-2", "3-3"]);
        {
            let mut settings = f.state.settings.lock().unwrap();
            settings.rerank.enabled = true;
            settings.rerank.strict = true;
        }
        let strict = f.ask("总结下这篇", Default::default(), "rerank").await.unwrap();
        assert_eq!(strict.finish_reason, "no_evidence");
        assert!(strict.text.contains("严格重排"));
        assert!(f.listener.accept().is_err());
    }
}

#[tokio::test]
async fn mixed_rewrite_rechecks_the_document_and_preserves_the_branch_draft() {
    for general in [false, true] {
        let mut f = Fixture::new(general, SAMPLE, false, 16000);
        for (q, expected) in
            [("实测怎样，还该补测什么", "建议"), ("改成给客户看的两句", "合成验收输出")]
        {
            let server = loopback(&f.listener);
            let answer = f.ask(q, Default::default(), "keyword").await.unwrap();
            let sent = server.join().unwrap()["messages"].to_string();
            assert!(sent.contains(expected) && sent.contains("尚未测多屏"));
            assert!(!intervals(&answer).is_empty());
        }
    }
}

#[tokio::test]
async fn selected_section_is_bounded_and_duplicate_headings_are_not_guessed() {
    let text="# 汇总\n## 第一章\n前章不能外发。\n## 第二章\n目标段落。\n### 子节\n段内事实。\n## 第三章\n后章不能外发。\n### 子节\n同名部分。";
    for general in [false, true] {
        let mut f = Fixture::new(general, text, false, 16000);
        let server = loopback(&f.listener);
        let a = f.ask("只总结第二章", Default::default(), "keyword").await.unwrap();
        let sent = server.join().unwrap()["messages"].to_string();
        assert_eq!(intervals(&a), ["4-7"]);
        assert!(
            sent.contains("目标段落") && sent.contains("段内事实") && !sent.contains("不能外发")
        );
        let unclear = f.ask("只总结「子节」这一小节", Default::default(), "keyword").await.unwrap();
        assert_eq!(unclear.finish_reason, "no_evidence");
        assert!(f.listener.accept().is_err());
    }
}

#[tokio::test]
async fn failed_generation_keeps_local_lines_and_regeneration_cannot_expand_selection() {
    for general in [false, true] {
        let mut f = Fixture::new(general, SAMPLE, false, 16000);
        let range = Range {
            hash: files::hash(SAMPLE),
            start_line: 10,
            end_line: 12,
            start_column: None,
            end_column: None,
        };
        let server = respond(&f.listener, 400);
        let options = Options {
            reading_mode: Some(ReadingMode::Grounded),
            retrieval_override: Some("keyword".into()),
            model: Some("override".into()),
            selection: Some(range.clone()),
            ..Default::default()
        };
        let a = f.ask("总结一下这篇文档", options, "hybrid").await.unwrap();
        assert_eq!(a.finish_reason, "provider_error");
        assert!(a.text.contains("本机原文摘录"));
        assert!(!a.trace.unwrap().reading.unwrap().full);
        let sent = server.join().unwrap();
        assert!(!sent["messages"].to_string().contains("历史与归档"));
        assert_eq!(sent["model"], "override");
        assistant::validate_snapshot(&f.data.path().join("assistant.sqlite3")).unwrap();
        let mut options = Options::default();
        let c = &f.conversation;
        let request = uuid::Uuid::new_v4().to_string();
        let s = assistant::begin_with_reading(
            f.data.path(),
            &f.owner,
            &c.id,
            c.revision,
            "",
            None,
            c.active_leaf_id.as_deref(),
            &request,
            "hybrid",
            None,
            None,
            &mut options,
        )
        .unwrap();
        assert_eq!(options.reading_mode, Some(ReadingMode::Grounded));
        assert_eq!(options.selection, Some(range));
        assert_eq!(options.model.as_deref(), Some("override"));
        assert_eq!(options.retrieval_override.as_deref(), Some("keyword"));
        assert_eq!(s.grounded_question, "总结一下这篇文档");
        let _ = assistant::finish(f.data.path(), &f.owner, &s, Err("验收结束"), true).unwrap();
    }
}

fn set_rules(data: &std::path::Path, project: &str, model: &str, tag: &str) {
    let rules = crate::space_rules::Rules {
        prompt: tag.into(),
        model: model.into(),
        allow_web: false,
        mode: "rerank".into(),
        ..Default::default()
    };
    assistant::open(data)
        .unwrap()
        .execute(
            "INSERT INTO space_answer_rules(owner,revision,current_rules) VALUES(?1,1,?2)",
            [format!("managed:{project}"), serde_json::to_string(&rules).unwrap()],
        )
        .unwrap();
}

#[tokio::test]
async fn selected_project_overrides_the_browsed_one_and_free_chat_drops_both() {
    let mut f = Fixture::new(true, "# A 库不外发", false, 16000);
    let data = f.data.path();
    let b = library::create_project(data, "空间 B").unwrap();
    f.doc = library::create_document(data, &b.id, "乙.md", "# 乙方手册\nB 库唯一正文。").unwrap();
    set_rules(data, "inbox", "model-a", "ALPHA-INSTRUCTIONS");
    set_rules(data, &b.id, "model-b", "BETA-INSTRUCTIONS");
    let server = loopback(&f.listener);
    let a = f.ask("总结一下这篇文档", Default::default(), "keyword").await.unwrap();
    let packet = server.join().unwrap();
    let prompt = packet["messages"].to_string();
    assert_eq!(packet["model"], "model-b");
    assert!(
        prompt.contains("BETA-INSTRUCTIONS")
            && prompt.contains("B 库唯一正文")
            && !prompt.contains("ALPHA-INSTRUCTIONS")
            && !prompt.contains("A 库不外发")
    );
    assert!(a.external_sources.iter().all(|e| e.project_id.as_deref() == Some(&b.id)));
    for q in ["Markdown 是什么", "举个例子"] {
        let server = loopback(&f.listener);
        let a = f.ask(q, Default::default(), "hybrid").await.unwrap();
        let p = server.join().unwrap();
        let messages = p["messages"].to_string();
        assert!(a.external_sources.is_empty() && a.sources.is_empty());
        assert!(
            !messages.contains("INSTRUCTIONS")
                && !messages.contains("B 库")
                && !messages.contains("A 库")
        );
        assert_eq!(p["model"], "loopback");
    }
    assistant::validate_snapshot(&f.data.path().join("assistant.sqlite3")).unwrap();
}

#[test]
fn effective_model_is_bound_to_the_approved_address_and_override() {
    let f = Fixture::new(false, SAMPLE, false, 16000);
    f.state.settings.lock().unwrap().candidate_reading = true;
    set_rules(f.data.path(), "inbox", "model-b", "BETA-INSTRUCTIONS");
    let mut cfg = crate::settings(&f.state).unwrap().chat;
    let approved =
        crate::candidate_reading::ModelApproval::new(&cfg, "managed:inbox", Some("turn-model"));
    cfg.model = "turn-model".into();
    assert!(crate::candidate_reading::provider_allowed(&f.state, &cfg, Some(&approved)).unwrap());
    assert!(!crate::candidate_reading::provider_allowed(&f.state, &cfg, None).unwrap());
    cfg.model = "unapproved".into();
    assert!(!crate::candidate_reading::provider_allowed(&f.state, &cfg, Some(&approved)).unwrap());
    cfg.model = "turn-model".into();
    f.state.settings.lock().unwrap().chat.base_url = "http://127.0.0.1:1".into();
    assert!(!crate::candidate_reading::provider_allowed(&f.state, &cfg, Some(&approved)).unwrap());
}

#[test]
fn keyword_selection_does_not_trigger_remote_retrieval_even_with_a_workspace_default() {
    for default in ["hybrid", "rerank"] {
        let opts = Options { retrieval_override: Some("keyword".into()), ..Default::default() };
        assert_eq!(retrieval_mode(&opts, Some("hybrid"), default).unwrap(), Some("keyword"));
        assert_eq!(
            retrieval_mode(&Options::default(), Some("keyword"), default).unwrap(),
            Some("keyword")
        );
    }
    let invalid = Options { retrieval_override: Some("other".into()), ..Default::default() };
    assert!(retrieval_mode(&invalid, Some("keyword"), "hybrid").is_err());
}

#[tokio::test]
async fn ordinary_writing_translation_math_and_science_followups_do_not_send_the_library() {
    for general in [false, true] {
        let mut f = Fixture::new(general, "# 机密测试哨兵\n不得带进普通聊天", false, 16000);
        set_rules(f.data.path(), "inbox", "scoped-only", "DO-NOT-INCLUDE");
        for (q, expected) in [
            ("帮我写一封周五开会的邀请邮件", "周五开会"),
            ("再短一点", "周五开会"),
            ("再正式一点", "周五开会"),
            ("翻译成英文：祝你周末愉快。", "祝你周末愉快"),
            ("2+3 等于多少", "2+3"),
            ("为什么天空是蓝色的", "天空"),
            ("举个例子", "天空"),
            ("再短一点", "天空"),
        ] {
            let server = loopback(&f.listener);
            let a = f.ask(q, Default::default(), "keyword").await.unwrap();
            let packet = server.join().unwrap();
            let sent = packet["messages"].to_string();
            assert_eq!(packet["model"], "loopback", "{q}");
            assert!(
                sent.contains(expected)
                    && !sent.contains("机密测试哨兵")
                    && !sent.contains("DO-NOT-INCLUDE"),
                "{q}"
            );
            assert!(intervals(&a).is_empty());
            assert_eq!(a.trace.unwrap().route, "direct");
        }
    }
}

#[test]
fn ordinary_turns_never_override_source_restrictions_or_an_unresolved_pronoun() {
    let default = Options::default();
    for q in
        ["帮我写一封周五开会的邀请邮件", "2+3 等于多少", "为什么天空是蓝色的", "翻译成英文：早上好"]
    {
        assert!(plain(q, None, None, &default, ReadingMode::Auto), "{q}");
        assert!(!plain(q, None, None, &default, ReadingMode::Grounded));
        assert!(!plain(q, None, None, &default, ReadingMode::Mixed));
    }
    for q in [
        "请根据会议纪要帮我写一封邀请邮件",
        "翻译上文",
        "这份文件里 2+3 等于多少",
        "为什么项目延期",
        "把这段翻译成英文",
        "再短一点",
        "再举一个例子",
    ] {
        assert!(!plain(q, Some("总结这篇文档"), None, &default, ReadingMode::Auto), "{q}");
    }
    assert!(!plain("结合项目记录再短一点", Some("讲个笑话"), None, &default, ReadingMode::Auto));
}

#[tokio::test]
async fn unrelated_products_with_the_same_channel_are_not_a_version_conflict() {
    let mut f = Fixture::new(
        true,
        "# 交付清单\n白桦 本机 v4.1\n青松 本机 v2.3\n## 历史归档\n青松 本机 v1.6",
        false,
        16000,
    );
    let both = f.ask("最新的版本是哪个", Default::default(), "keyword").await.unwrap();
    assert!(!both.text.contains("冲突") && both.text.contains("指定"));
    let one = f.ask("青松最新的版本是哪个", Default::default(), "keyword").await.unwrap();
    assert_eq!(intervals(&one), ["3-3"]);
    assert!(one.text.contains("v2.3") && !one.text.contains("v4.1"));
}

#[path = "conversation_quality_tests.rs"]
mod conversation_quality;

#[tokio::test]
async fn writing_with_an_open_document_and_unbound_reading_use_distinct_routes() {
    for standalone in [false, true] {
        let mut f = Fixture::new(standalone, "# 保密\n不要发送这份哨兵资料", false, 16000);
        for q in ["帮我写一句英文确认收件", "请把“项目文档已收到”翻译成英文"] {
            let server = loopback(&f.listener);
            let answer = f.ask_scoped(q, Options::default(), "keyword", true).await.unwrap();
            let payload = server.join().unwrap();
            assert!(!payload["messages"].to_string().contains("哨兵资料"));
            assert!(answer.sources.is_empty() && answer.external_sources.is_empty());
            assert_eq!(answer.trace.unwrap().route, "direct");
        }
        let missing = f.ask_scoped("把第十九轮的第三个方案写成邀请", Options::default(), "keyword", false).await.unwrap();
        assert!(missing.text.contains("第19轮") && missing.text.contains("复制"));
        assert_eq!(missing.finish_reason, "no_evidence");
        if standalone {
            let pick = f.ask_scoped("总结下这篇文档", Options::default(), "keyword", false).await.unwrap();
            assert!(pick.text.contains("添加") && intervals(&pick).is_empty());
        }
    }
}

#[test]
fn document_picker_follows_explicit_requests_and_preserves_supplied_text_or_chat_edits() {
    assert!(question_needs_document("总结一下这篇文档", true));
    assert!(question_needs_document("总结一下", false));
    assert!(question_needs_document("总结下这篇", false));
    assert!(question_needs_document("请列出文中“采购人”的责任", false));
    assert!(!question_needs_document("请总结“下午去看展览”", false));
    assert!(question_needs_document("Summarize the open document.", true));
    assert!(!question_needs_document("总结一下", true));
    assert!(!question_needs_document("请把“总结这篇文档”译成英文", false));
    assert!(!question_needs_document("请总结这篇文章：今天海边晴朗，适合步行。", false));
    assert!(!question_needs_document("帮我写一句英文确认收件", false));
}

#[test]
fn numeric_problems_can_supply_their_own_inputs_with_a_document_open() {
    for question in ["计算 18 × 4，只输出数字。", "1.5 小时换算为多少分钟？", "花费 14 元和 31 元，合计多少？"] {
        assert!(generic(question), "{question}");
    }
    for question in ["依据这份账单，14 元和 31 元的条目是哪些？", "报告里的时长换算为多少分钟？"] {
        assert!(!generic(question), "{question}");
    }
}

#[test]
fn writing_an_acknowledgement_uses_only_the_brief_and_draft_edits_keep_their_parent() {
    assert!(generic("帮我回一句，确认已收到这份活动邀请。"));
    assert!(!generic("请根据这篇文档帮我回一句，确认已收到附件中的日期"));
    assert!(plain_followup("上一稿再加一句提醒，其它照旧"));
    assert!(!plain_followup("依据资料核对上一稿的日期"));
}


#[test]
fn self_supplied_questions_and_references_retain_their_distinct_sources() {
    for q in ["每箱 12 件，五箱取走 7 件，还剩多少？", "把编号 05、07、01 按降序排列。",
              "用一句话解释为什么潮湿的地面会干。", "把“离开柜台”说得礼貌一点。"] {
        assert!(generic(q), "{q}");
    }
    assert!(!generic("根据本周盘点报告，还剩多少件物品？"));
    assert!(plain_followup("沿用刚才的决定，把值班人和登记人各写一行。"));
    assert!(!plain_followup("请根据这份材料修改刚才的分工。"));
    assert_eq!(version_tokens("已验收 r3.8，下一版 R4.0。"), ["r3.8", "R4.0"]);
}

#[tokio::test]
async fn choosing_a_single_document_can_answer_named_items_without_sending_other_records() {
    let body = "# 交接册\n青筒放在北柜。赤袋尚待确认归还日期。\n未被询问的暗号是冬幕。";
    let mut f = Fixture::new(true, body, false, 16000);
    let packet = json!({"quotes":[{"line":2,"quote":"放在北柜"},{"line":2,"quote":"确认归还日期"}],"missing":[]});
    let server = respond_with(&f.listener, 200, packet.to_string());
    let answer = f.ask("青筒和赤袋分别是什么情况？", Default::default(), "keyword").await.unwrap();
    let sent = server.join().unwrap()["messages"].to_string();
    assert!(sent.contains("青筒放在北柜") && sent.contains("赤袋尚待确认"));
    assert!(!sent.contains("冬幕"));
    assert!(answer.text.contains("赤袋尚待确认归还日期") && answer.text.contains("青筒放在北柜"));
    assert_eq!(intervals(&answer), ["2-2","2-2"]);
    let receipt = answer.trace.unwrap().reading.unwrap();
    assert!(!receipt.full && receipt.sent_chars < receipt.total_chars);
}

#[tokio::test]
async fn both_entries_read_all_relevant_rows_when_the_group_is_not_named() {
    let text = "# 陶具交接\n青窑由涂晴点收，放入内柜。\n紫窑由方涟点收，存放位置待确认。";
    for general in [true, false] {
        let mut f = Fixture::new(general, text, false, 16000);
        let packet = json!({"quotes":[{"line":2,"quote":"涂晴点收"},{"line":3,"quote":"存放位置待确认"}],"missing":["紫窑的存放位置"]});
        let server = respond_with(&f.listener, 200, packet.to_string());
        let answer = f.ask("两种陶具各由谁点收，存放位置在哪？", Default::default(), "keyword").await.unwrap();
        let sent = server.join().unwrap()["messages"].to_string();
        assert!(sent.contains("涂晴点收") && sent.contains("方涟点收"));
        assert!(answer.text.contains("青窑由涂晴点收") && answer.text.contains("存放位置待确认") && answer.text.contains("紫窑的存放位置"));
        assert_eq!(intervals(&answer), ["2-2", "3-3"]);
    }
}

#[tokio::test]
async fn short_notice_keeps_closing_exception_when_the_provider_is_unavailable() {
    for general in [true, false] {
        let text = "# 申领提醒\n需要持票。\n周五在南门登记。\n行动不便者可委托他人。";
        let mut f = Fixture::new(general, text, false, 16000);
        let server = respond(&f.listener, 503);
        let answer = f.ask("概括这篇文档。", Default::default(), "keyword").await.unwrap();
        server.join().unwrap();
        assert_eq!(answer.finish_reason, "provider_error");
        assert!(answer.text.contains("本机原文摘录") && answer.text.contains("可委托他人"));
        assert!(intervals(&answer).contains(&"4-4".into()));
    }
}

#[tokio::test]
async fn declarations_on_the_same_line_keep_their_own_date_and_current_status() {
    let text = "# 值班工具\n5 月 3 日验收 v1.2；当前版本 v2.4。\n> 当前版本 v98.7。\n[规划版本 v50.2](plans.md)";
    for general in [true, false] {
        let mut f = Fixture::new(general, text, false, 16000);
        let answer = f.ask("文档里 5 月 3 日验收的是哪个版本，和现在分别是哪一个？", Default::default(), "keyword").await.unwrap();
        let parts: Vec<_> = answer.text.split("\n\n").collect();
        assert_eq!(parts.len(), 2, "{}", answer.text);
        assert!(parts[0].contains("v2.4") && !parts[0].contains("v1.2"));
        assert!(parts[1].contains("v1.2") && !parts[1].contains("v2.4"));
        assert_eq!(intervals(&answer), ["2-2","2-2"]);
        assert!(f.listener.accept().is_err());
    }
}


#[test]
fn ambient_sidebar_retains_local_evidence_for_the_seen_record_questions() {
    let cases: Vec<Value> = serde_json::from_str(include_str!("../../evals/v1.12.2/questions.json")).unwrap();
    let mut failures = Vec::new();
    let mut count = 0;
    for case in cases.iter().filter(|case|case["group"] == "evidence") {
        let q = case["question"].as_str().unwrap();
        let f = Fixture::new(false, case["body"].as_str().unwrap(), false, 12000);
        let options = Options::default();
        if plain(q, None, None, &options, ReadingMode::Auto)
            || ambient_conversation(&f.state, &f.doc.path, q, None, &options, ReadingMode::Auto).unwrap()
        {
            failures.push((case["id"].as_str().unwrap(), q));
        }
        count += 1;
    }
    assert_eq!(count, 12);
    assert!(failures.is_empty(), "missing local subjects: {failures:?}");
}

#[test]
fn source_line_ranges_and_output_line_instructions_have_different_targets() {
    for q in ["看第 2–4 行", "看第二至第三行", "第 9 章里写了什么", "总结第五节"] {
        assert!(range_request(q), "{q}");
    }
    for q in ["第一行写忙完的事，第二行写接下来做什么", "第二件事请另起一行", "请在第二节填写草稿"] {
        assert!(!range_request(q), "{q}");
    }
}

#[tokio::test]
async fn named_item_and_empty_field_are_read_from_the_selected_note() {
    let text = "# 器具登记\n木钳由岑楠复核。\n入库日为周六，归架人尚未填写。";
    for general in [false, true] {
        let mut f = Fixture::new(general, text, false, 16000);
        let packet = json!({"quotes":[{"line":2,"quote":"木钳由岑楠复核。"},{"line":3,"quote":"入库日为周六，归架人尚未填写。"}],"missing":[]});
        let server = respond_with(&f.listener, 200, packet.to_string());
        let answer = f.ask("木钳是谁复核，哪天入库？", Default::default(), "keyword").await.unwrap();
        let sent = server.join().unwrap()["messages"].to_string();
        assert!(sent.contains("木钳由岑楠复核"));
        assert!(answer.text.contains("岑楠") && answer.text.contains("周六"));
    }
}


#[tokio::test]
async fn source_brief_uses_only_its_selected_record_and_free_history_stays_private() {
    let prompt = "写一句给来客看的提醒，说明两种钥匙。";
    for general in [false, true] {
        let mut f = Fixture::new(general, "# 钥匙\n普通人可以借黄钥匙。\n红钥匙仅供管理员。", false, 16000);
        library::create_document(f.data.path(), "inbox", "另一份通知.md", "# 钥匙\n金渠暗号只属于另一附件").unwrap();
        let server = loopback(&f.listener);
        let answer = f.ask(prompt, Default::default(), "keyword").await.unwrap();
        let messages = server.join().unwrap()["messages"].to_string();
        assert!(messages.contains("普通人可以借黄钥匙"), "{messages}");
        assert!(!messages.contains("金渠暗号"));
        assert!(answer.trace.as_ref().is_some_and(|trace| trace.route == "direct-document"));
    }
    let options = Options::default();
    let f = Fixture::new(false, "# 柜门\n档架标签是玄禾。", false, 16000);
    assert!(ambient_conversation(&f.state, &f.doc.path, prompt, None, &options, ReadingMode::Auto).unwrap());
    assert!(plain("标签用纸变了吗？现在用什么？", Some("请用一句话回答"), None,
        &options, ReadingMode::Auto) || plain_followup("标签用纸变了吗？现在用什么？"));
    assert!(generic("不用文档，写一句关于两种钥匙的笑话。"));
}


#[test]
fn an_unrelated_open_note_does_not_match_an_incidental_body_noun() {
    let f = Fixture::new(false, "# 春季安排\n雨伞昨天送到仓库。", false, 16000);
    assert!(generic("举出三个日常会用到沙漏的例子"));
    assert!(!generic("根据这篇资料列出三个日常工具"));
    assert!(ambient_conversation(&f.state, &f.doc.path, "半透明雨伞能透光吗？", None,
        &Options::default(), ReadingMode::Auto).unwrap());
}

#[test]
fn recall_of_a_conversation_is_not_a_fresh_web_fact() {
    assert!(matches!(super::super::web_route("我刚刚说的颜色是什么？", crate::assistant_sources::WebAccess::LocalOnly), super::super::WebRoute::Skip));
}

#[tokio::test]
async fn rewriting_a_local_version_declaration_only_reads_its_source_line() {
    for general in [false, true] {
        let mut f = Fixture::new(general, SAMPLE, false, 16000);
        let first = f.ask("文中写的本机版是哪一版", Default::default(), "keyword").await.unwrap();
        assert!(first.text.contains("v6.3.0"));
        let server = loopback(&f.listener);
        let response = f.ask("把刚才的结论改成三句话", Default::default(), "keyword").await.unwrap();
        let wire = server.join().unwrap()["messages"].to_string();
        assert!(wire.contains("v6.3.0") && !wire.contains("v99.0.0") && !wire.contains("尚未测多屏"));
        assert_eq!(intervals(&response), intervals(&first));
    }
}
