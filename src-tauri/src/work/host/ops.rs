use super::*;
use std::{
    fs,
    io::{Read, Seek, Write},
    process::{Command, Stdio},
    time::Instant,
};

pub(super) fn tools() -> Vec<Value> {
    fn tool(name: &str, description: &str, keys: &[&str]) -> Value {
        let params = keys
            .iter()
            .map(|k| ((*k).to_owned(), json!({"type":"string"})))
            .collect::<serde_json::Map<_, _>>();
        json!({"type":"function","function":{"name":name,"description":description,"parameters":{"type":"object","properties":params,"required":keys,"additionalProperties":false}}})
    }
    let mut list = vec![
        tool(
            "fs_list",
            "按大小列出目录中的文件。路径用 ~/Downloads 或绝对路径。不跟随链接。",
            &["path"],
        ),
        tool("fs_read", "读取普通文本文件的前 8000 字符。", &["path"]),
        tool(
            "fs_create",
            "仅在已有目录内新建 UTF-8 文本并回读，不覆盖。",
            &["path", "text"],
        ),
    ];
    if cfg!(target_os = "macos") {
        list.push(tool(
            "fs_move",
            "在同一卷内移动单个文件至已有目录，传完整新路径，不覆盖。优先用此工具以便撤销。",
            &["from", "to"],
        ));
        list.push(tool("terminal_run","用当前用户在指定目录运行一条 /bin/sh 命令，限时 60 秒。仅在用户明确要求、其他工具不足时使用，禁止后台或交互式进程、提权、获取密码。输出需结合目标核对。",&["directory","command"]));
    }
    list
}
fn safe_text(s: &str) -> bool {
    !s.chars().any(|c| {
        c.is_control()
            || matches!(c,'\u{202a}'..='\u{202e}'|'\u{2066}'..='\u{2069}'|'\u{200b}'..='\u{200f}')
    })
}
fn path(s: &str) -> Res<PathBuf> {
    if !safe_text(s) || s.len() > 2048 {
        return Err("路径无效。".into());
    }
    let p = if s == "~" || s.starts_with("~/") {
        PathBuf::from(std::env::var_os("HOME").ok_or("主目录不存在")?)
            .join(s.trim_start_matches('~').trim_start_matches('/'))
    } else {
        PathBuf::from(s)
    };
    if !p.is_absolute()
        || p.components()
            .any(|c| matches!(c, std::path::Component::ParentDir))
    {
        return Err("请使用绝对路径或 ~/ 开头的路径。".into());
    }
    // Purely lexical until the user approves the operation. In particular,
    // probing path components here could already trigger macOS consent.
    Ok(p)
}
fn no_links(p: &Path) -> Res<()> {
    let mut cur = PathBuf::new();
    for component in p.components() {
        cur.push(component);
        if cur.is_symlink() {
            return Err("不跟随符号链接，请选实际路径。".into());
        }
    }
    Ok(())
}
fn stamp(p: &Path) -> Res<String> {
    no_links(p)?;
    let m = fs::symlink_metadata(p).map_err(|_| "找不到文件或目录。")?;
    fingerprint(&m)
}
fn fingerprint(m: &fs::Metadata) -> Res<String> {
    if m.is_symlink() || (!m.is_file() && !m.is_dir()) {
        return Err("目标必须为普通文件或目录。".into());
    }
    #[cfg(unix)]
    let id = {
        use std::os::unix::fs::MetadataExt;
        format!("{}:{}", m.dev(), m.ino())
    };
    #[cfg(not(unix))]
    let id = format!("{:?}", m.created());
    if m.is_dir() {
        return Ok(format!("dir:{id}"));
    }
    Ok(format!("{id}:{}:{:?}", m.len(), m.modified().ok()))
}
fn dest(p: &Path) -> Res<String> {
    no_links(p)?;
    if !vacant(p) {
        return Err("目标已存在或无法核对，没有覆盖。".into());
    }
    let dir = p
        .parent()
        .filter(|d| d.is_dir())
        .ok_or("请提供已有文件夹中的完整文件名。")?;
    stamp(dir)
}
fn validate(p: &Path, expected: &str) -> Res<()> {
    if path(p.to_str().ok_or(CHANGED)?)? != p || stamp(p)? != expected {
        return Err("目标已变化，请重新检查。".into());
    }
    Ok(())
}
/// A rejection precedes any side effect. After dispatch we conservatively
/// require verification, regardless of language or child stdout/stderr.
#[derive(Debug)]
pub(super) enum Fault {
    Rejected(String),
    Unknown(String),
}
impl From<String> for Fault {
    fn from(s: String) -> Self {
        Self::Rejected(s)
    }
}
impl From<&str> for Fault {
    fn from(s: &str) -> Self {
        Self::Rejected(s.into())
    }
}
impl Fault {
    fn unknown(s: impl Into<String>) -> Self {
        Self::Unknown(s.into())
    }
    pub(super) fn message(self) -> String {
        match self {
            Self::Rejected(s) | Self::Unknown(s) => s,
        }
    }
    pub(super) fn uncertain(&self) -> bool {
        matches!(self, Self::Unknown(_))
    }
}
type Attempt<T> = Result<T, Fault>;

pub(super) enum Operation {
    List(PathBuf),
    Read(PathBuf),
    Create(PathBuf, String),
    Move(Move),
    Command(PathBuf, String),
    Native(String, Value),
}
impl Operation {
    pub(super) fn parse(name: &str, v: &Value, _run: &str) -> Res<Self> {
        let arg = |k: &str| v[k].as_str().ok_or("参数无效。");
        let file = |k: &str| path(arg(k)?);
        match name {
            "fs_list" => Ok(Self::List(file("path")?)),
            "fs_read" => Ok(Self::Read(file("path")?)),
            "fs_create" => {
                let text = arg("text")?;
                if text.chars().any(|c| {
                    matches!(c,'\u{202a}'..='\u{202e}'|'\u{2066}'..='\u{2069}')
                        || c.is_control() && !matches!(c, '\n' | '\t' | '\r')
                }) {
                    return Err("正文包含不可见控制字符，未新建文件。".into());
                }
                Ok(Self::Create(file("path")?, text.into()))
            }
            "fs_move" if cfg!(target_os = "macos") => Ok(Self::Move(Move {
                from: file("from")?,
                to: file("to")?,
                stamp: String::new(),
            })),
            "terminal_run" if cfg!(target_os = "macos") => {
                let cmd = arg("command")?;
                if !safe_text(cmd) || cmd.trim().is_empty() || cmd.len() > 1800 {
                    return Err("仅支持单行命令。".into());
                }
                Ok(Self::Command(file("directory")?, cmd.into()))
            }
            s if s.starts_with("browser_") || s.starts_with("desktop_") => {
                Ok(Self::Native(s.into(), v.clone()))
            }
            _ => Err("本机不支持这项操作。".into()),
        }
    }
    pub(super) fn writes(&self) -> bool {
        match self {
            Self::List(..) | Self::Read(..) => false,
            Self::Native(n, _) => !matches!(
                n.as_str(),
                "desktop_apps" | "desktop_windows" | "desktop_observe" | "browser_observe"
            ),
            _ => true,
        }
    }
    pub(super) fn label(&self) -> &'static str {
        match self {
            Self::List(..) => "查看目录",
            Self::Read(..) => "读取文件",
            Self::Create(..) => "新建文件",
            Self::Move(..) => "移动文件",
            Self::Command(..) => "运行命令",
            Self::Native(n, _) => match n.as_str() {
                "desktop_apps" => "查看应用",
                "desktop_windows" => "定位窗口",
                "desktop_observe" => "检查窗口",
                "desktop_new_note" => "新建备忘录",
                "desktop_press" => "点击控件",
                "desktop_set_text" => "填入文本",
                "browser_open" => "打开网页",
                "browser_observe" => "查看网页",
                "browser_press" => "点击页面控件",
                "browser_set_text" => "填写网页",
                _ => "操作电脑",
            },
        }
    }
    pub(super) fn describe(&self, key: &str) -> Res<String> {
        Ok(match self{
            Self::List(p)|Self::Read(p)=>format!("{}：{}",self.label(),p.display()),
            Self::Create(p,s)=>format!("新建文件（不覆盖）：{}\n正文：{}",p.display(),s),
            Self::Move(m)=>format!("移动文件（不覆盖）\n从 {}\n到 {}",m.from.display(),m.to.display()),
            Self::Command(d,s)=>format!("运行任意本机命令。此命令可以访问目录外的文件、联网、删除数据，可能无法恢复。\n工作目录：{}\n完整命令：\n{s}",d.display()),
            Self::Native(n,v)=>work_computer::describe(n,v,key)?
        })
    }
    pub(super) fn prepare(&mut self) -> Res<Option<Move>> {
        if let Self::Move(m) = self {
            m.stamp = stamp(&m.from)?;
            if !m.from.is_file() {
                return Err("只能移动普通文件。".into());
            }
            dest(&m.to)?;
            return Ok(Some(m.clone()));
        }
        Ok(None)
    }
    pub(super) fn target(&self) -> String {
        match self {
            Self::Create(p, _) => name(p),
            Self::Move(m) => format!("{} → {}", name(&m.from), name(&m.to)),
            Self::Command(dir, _) => name(dir),
            Self::Native(n, v) if n == "browser_open" => {
                reqwest::Url::parse(v["url"].as_str().unwrap_or(""))
                    .ok()
                    .and_then(|u| u.host_str().map(String::from))
                    .unwrap_or_default()
            }
            _ => self.label().to_string(),
        }
    }
    pub(super) fn execute(self, key: &str, cancel: &AtomicBool) -> Attempt<(String, Option<Move>)> {
        let write = self.writes();
        if cancel.load(Ordering::SeqCst) {
            return Err(DENIED.into());
        }
        let output = match self {
            Self::List(p) => {
                let s = stamp(&p)?;
                let mut result = vec![];
                for entry in fs::read_dir(&p).map_err(|_| "无法读取目录。")?.take(5001) {
                    if cancel.load(Ordering::Acquire) {
                        return Err(DENIED.into());
                    }
                    let Ok(e) = entry else { continue };
                    let Ok(m) = fs::symlink_metadata(e.path()) else {
                        continue;
                    };
                    if m.is_symlink() {
                        continue;
                    }
                    result.push((
                        if m.is_dir() { 0 } else { m.len() },
                        e.file_name().to_string_lossy().into_owned(),
                        m.is_dir(),
                    ))
                }
                validate(&p, &s)?;
                result.sort_unstable_by(|a, b| b.0.cmp(&a.0).then(a.1.cmp(&b.1)));
                let count = result.len();
                let mut out = format!(
                    "按文件大小显示前 {} 项，扫描上限 5001 项，未递归统计文件夹。\n",
                    count.min(80)
                );
                for (bytes, n, dir) in result.into_iter().take(80) {
                    out.push_str(&format!(
                        "{n:?} {} {bytes} B\n",
                        if dir { "目录" } else { "文件" }
                    ))
                }
                out
            }
            Self::Read(p) => {
                let s = stamp(&p)?;
                let mut buf = Vec::new();
                let mut options = fs::OpenOptions::new();
                #[cfg(target_os = "macos")]
                {
                    use std::os::unix::fs::OpenOptionsExt;
                    options.custom_flags(0x20000000); // O_NOFOLLOW_ANY
                }
                let file = options.read(true).open(&p).map_err(|_| "无法打开文件。")?;
                let meta = file.metadata().map_err(|_| CHANGED)?;
                if !meta.is_file() || fingerprint(&meta)? != s {
                    return Err(CHANGED.into());
                }
                file.take(32000)
                    .read_to_end(&mut buf)
                    .map_err(|_| "无法读取文本。")?;
                validate(&p, &s)?;
                if buf.contains(&0) {
                    return Err("仅支持文本文件。".into());
                }
                String::from_utf8_lossy(&buf).chars().take(8000).collect()
            }
            Self::Create(p, text) => {
                dest(&p)?;
                let mut options = fs::OpenOptions::new();
                #[cfg(target_os = "macos")]
                {
                    use std::os::unix::fs::OpenOptionsExt;
                    options.custom_flags(0x20000000); // O_NOFOLLOW_ANY
                }
                if cancel.load(Ordering::Acquire) {
                    return Err(DENIED.into());
                }
                let mut f = options
                    .read(true)
                    .write(true)
                    .create_new(true)
                    .open(&p)
                    .map_err(|_| "无法新建文件，未覆盖已有内容。")?;
                f.write_all(text.as_bytes())
                    .and_then(|_| f.sync_all())
                    .map_err(|_| Fault::unknown("结果待核对，文件可能只写入了一部分。"))?;
                let mut bytes = Vec::new();
                let same_file = f
                    .metadata()
                    .ok()
                    .and_then(|m| fingerprint(&m).ok())
                    .is_some_and(|s| validate(&p, &s).is_ok());
                if !same_file
                    || f.rewind().is_err()
                    || f.take(text.len() as u64 + 1)
                        .read_to_end(&mut bytes)
                        .is_err()
                    || bytes != text.as_bytes()
                {
                    return Err(Fault::unknown("结果待核对，文本回读不一致。"));
                }
                format!("已新建并回读核对 {}", p.display())
            }
            Self::Move(m) => {
                validate(&m.from, &m.stamp)?;
                if !m.from.is_file() {
                    return Err("只能移动普通文件。".into());
                }
                if cancel.load(Ordering::Acquire) {
                    return Err(DENIED.into());
                }
                move_exclusive(&m.from, &m.to, &m.stamp, Some(cancel))?;
                return Ok((format!("已移动并核对 {}", m.to.display()), Some(m)));
            }
            Self::Command(dir, cmd) => {
                no_links(&dir)?;
                if !dir.is_dir() {
                    return Err("工作目录不存在。".into());
                }
                shell(&dir, &cmd, cancel)?
            }
            Self::Native(n, v) => work_computer::execute(&n, &v, cancel, key).map_err(|s| {
                if write {
                    Fault::Unknown(s)
                } else {
                    Fault::Rejected(s)
                }
            })?,
        };
        Ok((output, None))
    }
}
#[cfg(target_os = "macos")]
fn move_exclusive(
    from: &Path,
    to: &Path,
    expected: &str,
    cancel: Option<&AtomicBool>,
) -> Attempt<()> {
    use std::{ffi::CString, os::unix::ffi::OsStrExt};
    extern "C" {
        fn renamex_np(
            from: *const std::ffi::c_char,
            to: *const std::ffi::c_char,
            flags: u32,
        ) -> i32;
    }
    validate(from, expected)?;
    dest(to)?;
    let a = CString::new(from.as_os_str().as_bytes()).map_err(|_| CHANGED)?;
    let b = CString::new(to.as_os_str().as_bytes()).map_err(|_| CHANGED)?;
    // RENAME_EXCL prevents replacement even if the destination appears after the check.
    // RENAME_NOFOLLOW_ANY also rejects a symlink introduced after validation.
    if cancel.is_some_and(|c| c.load(Ordering::SeqCst)) {
        return Err(DENIED.into());
    }
    if unsafe { renamex_np(a.as_ptr(), b.as_ptr(), 0x4 | 0x10) } != 0 {
        return Err("无法移动，目标已存在、跨卷或没有权限。".into());
    }
    if from.exists() || validate(to, expected).is_err() {
        return Err(Fault::unknown("结果待核对，移动后文件状态发生变化。"));
    }
    Ok(())
}
#[cfg(not(target_os = "macos"))]
fn move_exclusive(_: &Path, _: &Path, _: &str, _: Option<&AtomicBool>) -> Attempt<()> {
    Err("当前平台不支持可撤销移动。".into())
}
pub(super) fn matches_file(p: &Path, signature: &str) -> bool {
    validate(p, signature).is_ok() && p.is_file()
}
pub(super) fn vacant(p: &Path) -> bool {
    no_links(p).is_ok()
        && fs::symlink_metadata(p).is_err_and(|e| e.kind() == std::io::ErrorKind::NotFound)
}
pub(super) fn can_undo(moves: &[Move]) -> Res<()> {
    if moves.is_empty() {
        return Err(CHANGED.into());
    }
    for m in moves {
        validate(&m.to, &m.stamp)?;
        dest(&m.from)?;
    }
    Ok(())
}
pub(super) fn undo(moves: &[Move]) -> Res<()> {
    can_undo(moves)?;
    for m in moves.iter().rev() {
        move_exclusive(&m.to, &m.from, &m.stamp, None).map_err(Fault::message)?
    }
    Ok(())
}
fn shell(dir: &Path, cmd: &str, cancel: &AtomicBool) -> Attempt<String> {
    if cancel.load(Ordering::Acquire) {
        return Err(DENIED.into());
    }
    let mut command = Command::new("/bin/sh");
    command
        .env_clear()
        .env(
            "PATH",
            "/usr/bin:/bin:/usr/sbin:/sbin:/opt/homebrew/bin:/usr/local/bin",
        )
        .env("LANG", "en_US.UTF-8")
        .current_dir(dir)
        .args(["-c", cmd])
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    if let Some(home) = std::env::var_os("HOME") {
        command.env("HOME", home);
    }
    #[cfg(unix)]
    {
        use std::os::unix::process::CommandExt;
        command.process_group(0);
    }
    let mut child = command.spawn().map_err(|_| "无法启动命令。")?;
    fn capture(mut stream: impl Read + Send + 'static) -> std::sync::mpsc::Receiver<String> {
        let (tx, rx) = std::sync::mpsc::channel();
        std::thread::spawn(move || {
            let mut head = Vec::new();
            let mut buf = [0; 4096];
            let mut truncated = false;
            while let Ok(n) = stream.read(&mut buf) {
                if n == 0 {
                    break;
                }
                let keep = n.min(12000 - head.len());
                head.extend_from_slice(&buf[..keep]);
                truncated |= keep < n;
            }
            let mut s = String::from_utf8_lossy(&head).into_owned();
            if truncated {
                s.push_str("\n[输出已截断]")
            }
            let _ = tx.send(s);
        });
        rx
    }
    let stdout = capture(child.stdout.take().unwrap());
    let stderr = capture(child.stderr.take().unwrap());
    let start = Instant::now();
    let exited = loop {
        if cancel.load(Ordering::Acquire) || start.elapsed() > Duration::from_secs(60) {
            break false;
        }
        #[cfg(target_os = "macos")]
        {
            extern "C" {
                fn ink_terminal_exited(pid: i32) -> i32;
            }
            match unsafe { ink_terminal_exited(child.id() as i32) } {
                0 => {}
                status => break status == 1,
            }
        }
        #[cfg(not(target_os = "macos"))]
        match child.try_wait() {
            Ok(None) => {}
            status => break status.is_ok(),
        }
        std::thread::sleep(Duration::from_millis(65));
    };
    // Close the entire group even if the shell exited successfully and a
    // background child redirected its output. Signals cannot undo prior writes,
    // or stop processes that detached from the dedicated process group.
    #[cfg(unix)]
    if cfg!(target_os = "macos") || !exited {
        extern "C" {
            fn kill(pid: i32, sig: i32) -> i32;
        }
        unsafe {
            kill(-(child.id() as i32), 9);
        }
    }
    if !exited {
        let _ = child.kill();
    }
    let status = child
        .wait()
        .map_err(|_| Fault::unknown("结果待核对，无法获取退出状态。"))?;
    if !exited {
        return Err(Fault::unknown(
            "结果待核对，命令中断，已提交的更改或脱离进程组的任务可能保留。",
        ));
    }
    let read = |rx: std::sync::mpsc::Receiver<String>| {
        rx.recv_timeout(Duration::from_millis(500))
            .map_err(|_| Fault::unknown("结果待核对，输出流尚未关闭，请检查后台进程。"))
    };
    let text = format!("退出状态 {status}\n{}\n{}", read(stdout)?, read(stderr)?);
    if !status.success() {
        return Err(Fault::unknown(format!(
            "命令未正常完成，部分更改可能保留。{text}"
        )));
    }
    Ok(text)
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn path_probes_only_run_after_approval() {
        let d = tempfile::tempdir().unwrap();
        let p = d.path().canonicalize().unwrap().join("later");
        let cancelled = AtomicBool::new(false);
        let read = Operation::parse("fs_read", &json!({"path":p}), "x").unwrap();
        assert!(read.describe("x").unwrap().contains("later"));
        let create = Operation::parse("fs_create", &json!({"path":p,"text":"工作"}), "x").unwrap();
        create.execute("x", &cancelled).unwrap();
        let collision =
            Operation::parse("fs_create", &json!({"path":p,"text":"覆盖"}), "x").unwrap();
        assert!(collision.execute("x", &cancelled).is_err());
        assert_eq!(read.execute("x", &cancelled).unwrap().0, "工作");
    }
    #[cfg(unix)]
    #[test]
    fn symlink_probe_is_deferred_and_refused() {
        let d = tempfile::tempdir().unwrap();
        let p = d.path().canonicalize().unwrap().join("link");
        std::os::unix::fs::symlink(d.path(), &p).unwrap();
        let op = Operation::parse("fs_list", &json!({"path":p}), "x").unwrap();
        assert!(op.execute("x", &AtomicBool::new(false)).is_err());
    }
    #[cfg(target_os = "macos")]
    #[test]
    fn shell_exit_reaps_background_process_group() {
        let d = tempfile::tempdir().unwrap();
        let dir = d.path().canonicalize().unwrap();
        shell(
            &dir,
            "(sleep 0.4 && touch unexpected) </dev/null >/dev/null 2>&1 &",
            &AtomicBool::new(false),
        )
        .unwrap();
        std::thread::sleep(Duration::from_millis(650));
        assert!(!dir.join("unexpected").exists());
    }
    #[cfg(target_os = "macos")]
    #[test]
    fn move_and_undo() {
        let d = tempfile::tempdir().unwrap();
        let dir = d.path().canonicalize().unwrap();
        let from = dir.join("A");
        let to = dir.join("B");
        fs::write(&from, "original").unwrap();
        let mut op = Operation::parse("fs_move", &json!({"from":from,"to":to}), "x").unwrap();
        op.prepare().unwrap();
        let receipt = op.execute("x", &AtomicBool::new(false)).unwrap().1.unwrap();
        fs::write(&from, "collision").unwrap();
        assert!(undo(std::slice::from_ref(&receipt)).is_err());
        fs::remove_file(&from).unwrap();
        undo(&[receipt]).unwrap();
        assert_eq!(fs::read_to_string(from).unwrap(), "original");
    }
    #[cfg(unix)]
    #[test]
    fn terminal_status_and_stop() {
        let dir = std::env::temp_dir();
        let flag = AtomicBool::new(false);
        assert!(shell(&dir, "printf inkstone", &flag)
            .unwrap()
            .contains("inkstone"));
        for cmd in [
            "exit 9",
            "printf 结果待核对 >&2; exit 9",
            "printf failed >&2; exit 9",
        ] {
            assert!(shell(&dir, cmd, &flag).unwrap_err().uncertain());
        }
        std::thread::scope(|s| {
            s.spawn(|| {
                std::thread::sleep(Duration::from_millis(125));
                flag.store(true, Ordering::SeqCst)
            });
            assert!(shell(&dir, "sleep 5", &flag).is_err());
        });
    }
}
