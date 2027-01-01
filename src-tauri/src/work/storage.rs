//! Native read-only answers. Neither a model response nor a prior observation
//! can stand in for a fresh measurement of the startup container.
use super::*;
use std::process::Command;

#[derive(Clone, Serialize, Deserialize, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Storage {
    total: u64,
    free: u64,
    used: u64,
    sampled_at: u64,
    scope: String,
}
use regex::Regex;
use std::sync::LazyLock;
static AMOUNT: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(
    r"(?i)(?:(\d+|一|二|两|三|四|五|六|七|八|九|十|two|three)\s*(?:个|份|部|张|段|[x×*]|files? of)\s*(?:每(?:个|份))?\s*)?(\d+(?:\.\d+)?)\s*(tib|gib|mib|tb|gb|mb|g|兆|吉)"
).unwrap()
});
#[derive(PartialEq, Debug)]
enum Amount {
    Unknown,
    None,
    Bytes(f64),
}
fn size(s: &str) -> Amount {
    let mut total = 0.;
    let mut start = 0;
    let mut rest = String::new();
    for c in AMOUNT.captures_iter(s) {
        let m = c.get(0).unwrap();
        let gap = &s[start..m.start()];
        if s[m.end()..].starts_with(|c: char| c.is_ascii_alphanumeric())
            || gap.ends_with(['-', '.', '~', '～', ',']) && start == 0
            || start > 0
                && !matches!(
                    gap.trim(),
                    "加" | "加上" | "和" | "+" | "＋" | "及" | "再加" | "and" | "plus" | "、"
                )
        {
            return Amount::Unknown;
        }
        let count = match c.get(1).map(|x| x.as_str()) {
            None | Some("一") => 1.,
            Some("两" | "二" | "two") => 2.,
            Some("三" | "three") => 3.,
            Some("四") => 4.,
            Some("五") => 5.,
            Some("六") => 6.,
            Some("七") => 7.,
            Some("八") => 8.,
            Some("九") => 9.,
            Some("十") => 10.,
            Some(n) => n.parse::<f64>().unwrap_or(0.),
        };
        let scale = match c[3].to_lowercase().as_str() {
            "tib" => 1099511627776.,
            "gib" => 1073741824.,
            "mib" => 1048576.,
            "tb" => 1e12,
            "mb" | "兆" => 1e6,
            _ => 1e9,
        };
        let bytes = c[2].parse::<f64>().unwrap_or(0.) * count * scale;
        if bytes <= 0. || !bytes.is_finite() || total + bytes > u64::MAX as f64 {
            return Amount::Unknown;
        }
        total += bytes;
        rest.push_str(gap);
        start = m.end();
    }
    rest.push_str(&s[start..]);
    if rest.contains(|c: char| c.is_ascii_digit())
        || [
            "几个",
            "若干",
            "多份",
            "几份",
            "左右",
            "每个",
            "each",
            "或者",
            "或是",
            " to ",
            " or ",
            "一共几",
        ]
        .iter()
        .any(|v| rest.contains(v))
    {
        Amount::Unknown
    } else if total > 0. {
        Amount::Bytes(total)
    } else {
        Amount::None
    }
}
#[derive(Debug, Clone, Copy, PartialEq)]
pub(super) enum Query {
    Disk,
    Battery,
    Both,
}
static EXCLUDE: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(
    r"如何|怎么|为什么|什么是|教程|解释|不要|不用查|别查|可用性|工作空间|[档识云]空间|外接|外置|移动硬盘|分区|网盘|云盘|内存|远程|手机|另一台|电量|充电|脚本|命令|清理|删除|保存|整理|生成|报告|备忘录|写入|文件夹|目录|复制|发送|打开|上传|下载目录|搜索|比较|购买|扩容|推荐|[/:]|localstorage|\b(how (to|do|can)|what is a|explain|external|memory|remote|script|folder|server|partition|clean|delete|write|report|compare|save|upload|windows|linux|icloud)\b"
).unwrap()
});
static DISK: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(
    r"(磁盘|硬盘|硬碟|系统盘|启动盘|存储)(的|当前|还|使用|总|可用|剩余|空间|有|实际|到底|还剩|已用)*(容量|空间|多大|还剩|剩余|多少|占用|可用|够不够|放下|装下)|(?:本机|这台|电脑|我的|mac|本地).{0,12}(?:剩余空间|可用空间|空间还剩|空间还有|剩多少空间|空间有多大|剩多少\s*(?:个\s*)?g)|\b(?:disk (?:space|usage|capacity|free)|free disk|df -h|(?:my|this|available|free|remaining|much) storage|storage (?:space|usage|capacity|left)|(?:this mac|my computer).{0,25}(?:space|gb))\b"
).unwrap()
});
static FOLLOW: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(
    r"^(?:那|再|还|这个|这样|帮我|有|能|能否|可以|可不可以|存入|存下|装下|存|放|装|放得下|装得下|得下|下|够不够|够|不|吗|呢|了|的|文件|视频|照片|剩|空间|多少|可用|差|几个|个|每个|若干|或|或者|加上|加|再加|和|及|兆|两|二|一|三|四|五|六|七|八|九|十|份|[0-9\s+.×*、，,?？!！]|gib|tib|mib|gb|tb|mb|g|will|it|i|can|another|fit|files?|of|enough|for|have|left|there|is|space|do|and|plus|or|two|three)+$"
).unwrap()
});
static JOIN: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"并且|然后|顺便|以及|同时| and then ").unwrap());
pub(super) fn query(goal: &str, follow: bool) -> Option<Query> {
    let lower = goal.trim().to_lowercase();
    let s = lower
        .rsplit_once(['，', '。', '！'])
        .filter(|(p, v)| {
            !v.is_empty()
                && ["请", "麻烦", "只想", "只需要"]
                    .iter()
                    .any(|k| v.trim_start().starts_with(k))
                && ![
                    "并且", "同时", "顺便", "发送", "打开", "写入", "删除", "外接", "远程", "另外",
                ]
                .iter()
                .any(|k| p.contains(k))
        })
        .map_or(lower.as_str(), |(_, v)| v);
    if EXCLUDE.is_match(s) {
        return None;
    }
    // Every clause must be a supported observation. Never complete a partial request.
    if JOIN.is_match(s) {
        let mut clauses = JOIN
            .split(s)
            .map(|part| observation(part.trim_matches([' ', '，', ',']), false));
        let first = clauses.next()??;
        return clauses.try_fold(first, |a, b| Some(if a == b? { a } else { Query::Both }));
    }
    observation(s, follow)
}
fn observation(s: &str, follow: bool) -> Option<Query> {
    // An observation may answer only a supported goal. Leave cross-domain requests
    // to the Work planner instead of completing the disk-only part silently.
    if [
        "开机时长",
        "调整",
        "开机时间",
        "日历",
        "日程",
        "账单",
        "余额",
        "电量",
        "健康报告",
        "速度",
        "发给",
        "运行",
        "复制",
        "移动到",
    ]
    .iter()
    .any(|k| s.contains(k))
    {
        return None;
    }
    let battery = s.contains("电池健康") || s.contains("battery health");
    let disk = DISK.is_match(s)
        || follow
            && (matches!(
                s.trim_end_matches(['?', '？', '。', '!', '！']),
                "再查"
                    | "刷新"
                    | "重新查询"
                    | "再查一次"
                    | "还剩多少"
                    | "剩余多少"
                    | "用了多少"
                    | "refresh"
            ) || AMOUNT.is_match(s) && FOLLOW.is_match(s));
    if !battery
        && (s.contains("和") || s.contains(" and "))
        && AMOUNT.find_iter(s).count() < 2
        && !s.contains("已用")
        && !s.contains("used")
    {
        return None;
    }
    if !battery && (s.contains("电池") || s.contains("battery")) {
        return None;
    }
    match (disk, battery) {
        (true, true) => Some(Query::Both),
        (true, false) => Some(Query::Disk),
        (false, true) if !s.contains(['和', '及', '并']) && !s.contains(" and ") => {
            Some(Query::Battery)
        }
        _ => None,
    }
}
pub(super) fn intent(goal: &str, follow: bool) -> bool {
    query(goal, follow) == Some(Query::Disk)
}

#[cfg(target_os = "macos")]
fn battery_info() -> Option<(u64, u64, u64)> {
    let out = Command::new("/usr/sbin/ioreg")
        .args(["-r", "-c", "AppleSmartBattery", "-a"])
        .output()
        .ok()?;
    if !out.status.success() {
        return None;
    }
    let s = std::str::from_utf8(&out.stdout).ok()?;
    let design = plist_num(s, "DesignCapacity")?;
    let nominal = plist_num(s, "NominalChargeCapacity")?;
    (design > 0 && nominal > 0).then_some((nominal, design, plist_num(s, "CycleCount")?))
}
#[cfg(not(target_os = "macos"))]
fn battery_info() -> Option<(u64, u64, u64)> {
    None
}
pub(super) fn measure(mut r: Record, q: Query) -> Record {
    let en = if r.locale.is_empty() {
        r.run.goal.is_ascii()
    } else {
        !r.locale.starts_with("zh")
    };
    r.run.local_query = match q {
        Query::Disk => "disk",
        Query::Both => "both",
        Query::Battery => "battery",
    }
    .into();
    let mut errors = Vec::new();
    let mut answers = Vec::new();
    if q != Query::Battery {
        match read() {
            Ok(d) => {
                answers.push(d.localized(&r.run.goal, en));
                r.run.storage = Some(d);
            }
            Err(e) => errors.push(e),
        }
    }
    if q != Query::Disk {
        if let Some((n, d, c)) = battery_info() {
            let pct = n as f64 / d as f64 * 100.;
            answers.push(if en{format!("**Battery health ≈ {pct:.1}%** · {c} cycles. Estimated from nominal and design capacity.")}else{format!("**电池健康度约 {pct:.1}%** · 已循环 {c} 次。按当前满充容量与设计容量估算。")});
        } else {
            errors.push(
                if en {
                    "Could not read battery health."
                } else {
                    "未能读取电池健康度。此项需要可读取电池信息的 Mac。 "
                }
                .into(),
            )
        }
    }
    r.run.answer = answers.join("\n\n");
    r.run
        .finish(if errors.is_empty() { "done" } else { "failed" });
    r.run.outcome = if errors.is_empty() {
        "verified"
    } else if answers.is_empty() {
        "unverified"
    } else {
        "partial"
    }
    .into();
    r.run.error = errors.join("\n");
    r.run.note(if en {
        "Local read · No model calls"
    } else {
        "本机查询 · 未调用模型"
    });
    r
}
impl Storage {
    fn checked(total: u64, free: u64, scope: &str) -> Res<Self> {
        if total == 0 || free > total {
            return Err("系统返回的磁盘读数无效，请重新查询。".into());
        }
        Ok(Self {
            total,
            free,
            used: total - free,
            sampled_at: now(),
            scope: scope.into(),
        })
    }
    #[cfg(test)]
    fn answer(&self, goal: &str) -> String {
        self.localized(goal, goal.is_ascii())
    }
    fn localized(&self, goal: &str, en: bool) -> String {
        let amount = size(&goal.to_lowercase());
        let gb = |n: u64| n as f64 / 1e9;
        if en {
            let mut output=format!("**{:.1} GB available ({:.1}%).**\n\nStartup storage has {:.1} GB in total, with {:.1} GB used.",gb(self.free),self.free as f64 * 100. / self.total as f64,gb(self.total),gb(self.used));
            if let Amount::Bytes(bytes) = amount {
                let diff = self.free as f64 - bytes;
                output.push_str(&format!(
                    "\n\nAbout {:.2} GB {}. Leave some headroom for the system.",
                    diff.abs() / 1e9,
                    if diff < 0. { "short" } else { "would remain" }
                ));
            }
            if amount == Amount::Unknown {
                output.push_str(
                    "\n\nHow many files, and what size is each? Include a unit for each size.",
                )
            }
            return output;
        }
        let mut text = format!(
            "**还剩 {:.1} GB，占总容量的 {:.1}%。**\n\n{}共 {:.1} GB，已使用 {:.1} GB。",
            gb(self.free),
            self.free as f64 * 100. / self.total as f64,
            self.scope,
            gb(self.total),
            gb(self.used)
        );
        if let Amount::Bytes(bytes) = amount {
            let diff = self.free as f64 - bytes;
            text.push_str(&format!(
                "\n\n按当前空闲空间计算，{}约 {:.2} GB。建议为系统运行留出余量。",
                if diff < 0. {
                    "还差"
                } else {
                    "存入后还剩"
                },
                diff.abs() / 1e9
            ));
        }
        if amount == Amount::Unknown {
            text.push_str("\n\n请确认文件数量和每个文件的大小，并分别标明单位，方便计算能否存下。")
        }
        text
    }
}
#[cfg(target_os = "macos")]
fn plist_num(raw: &str, key: &str) -> Option<u64> {
    let value = raw.split_once(&format!("<key>{key}</key>"))?.1.trim_start();
    value
        .strip_prefix("<integer>")?
        .split_once("</integer>")?
        .0
        .parse()
        .ok()
}
#[cfg(target_os = "macos")]
pub(crate) fn read() -> Res<Storage> {
    let fail = "没有读到这台 Mac 的启动磁盘容量，请稍后重新查询。";
    let out = Command::new("/usr/sbin/diskutil")
        .args(["info", "-plist", "/System/Volumes/Data"])
        .output()
        .map_err(|_| fail)?;
    if !out.status.success() {
        return Err(fail.into());
    }
    let raw = String::from_utf8(out.stdout).map_err(|_| fail)?;
    Storage::checked(
        plist_num(&raw, "APFSContainerSize").ok_or(fail)?,
        plist_num(&raw, "APFSContainerFree").ok_or(fail)?,
        "启动磁盘共享 APFS 容器",
    )
}
#[cfg(all(unix, not(target_os = "macos")))]
pub(crate) fn read() -> Res<Storage> {
    let fail = "无法读取根分区容量。";
    let out = Command::new("/bin/df")
        .args(["-kP", "/"])
        .env("LC_ALL", "C")
        .output()
        .map_err(|_| fail)?;
    if !out.status.success() {
        return Err(fail.into());
    }
    let raw = String::from_utf8(out.stdout).map_err(|_| fail)?;
    let mut it = raw.lines().last().ok_or(fail)?.split_whitespace().rev();
    let number = |n: Option<&str>| {
        n.and_then(|s| s.parse::<u64>().ok())
            .and_then(|v| v.checked_mul(1024))
            .ok_or(fail)
    };
    let free = number(it.nth(2))?;
    let total = number(it.nth(1))?;
    Storage::checked(total, free, "根分区（按用户可用空间计算）")
}
#[cfg(windows)]
pub(crate) fn read() -> Res<Storage> {
    let fail = "无法读取系统盘容量。";
    let out = Command::new(r"C:\Windows\System32\WindowsPowerShell\v1.0\powershell.exe")
        .args([
            "-NoProfile",
            "-NonInteractive",
            "-Command",
            "$d=[System.IO.DriveInfo]::new($env:SystemDrive);$d.TotalSize;$d.AvailableFreeSpace",
        ])
        .output()
        .map_err(|_| fail)?;
    if !out.status.success() {
        return Err(fail.into());
    }
    let raw = String::from_utf8(out.stdout).map_err(|_| fail)?;
    let mut it = raw.split_whitespace().map(|s| s.parse::<u64>().ok());
    Storage::checked(
        it.next().flatten().ok_or(fail)?,
        it.next().flatten().ok_or(fail)?,
        "系统盘",
    )
}
#[cfg(not(any(windows, unix)))]
pub(crate) fn read() -> Res<Storage> {
    Err("此平台尚不支持容量读取。".into())
}

pub(super) fn correct_legacy(run: &mut Run) {
    if run.outcome.is_empty()
        && run.status == "done"
        && run.items.is_empty()
        && run.sources.is_empty()
        && run.log.iter().any(|l| l.contains("· 0 次工具请求"))
        && intent(&run.goal, false)
    {
        run.status = "failed".into();
        run.outcome = "unverified".into();
        run.error = "旧版没有读取磁盘，未能核实容量。请重新查询。".into();
        run.log.retain(|l| l != "已完成查证");
        for s in &mut run.log {
            *s = s.replace("已核对结果", "旧版调用记录")
        }
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn goals() {
        for s in [
            "本机的磁盘容量情况",
            "我的硬盘多大？",
            "查看这台电脑还剩多少空间",
            "Free disk space?",
        ] {
            assert!(intent(s, false), "{s}")
        }
        for s in [
            "如何查询磁盘容量",
            "外接磁盘容量",
            "我的文档空间",
            "我的空间",
            "本机磁盘容量并写到备忘录",
            "怎么查看硬盘容量",
            "比较两台电脑的磁盘容量",
            "本机硬盘容量和内存",
            "本机的磁盘容量情况并生成报告",
            "磁盘清理后容量",
            "远程服务器的磁盘容量",
            "列出占用最大的文件夹",
        ] {
            assert!(!intent(s, false), "{s}")
        }
        assert!(intent("还能存下 30 GB 吗？", true));
        assert!(!intent("我的空间有几篇笔记", true));
        assert!(!intent("还有多少可用模型", true));
        assert!(!intent("还能存下 30 GB 吗？", false));
    }
    #[test]
    fn capacity() {
        let d = Storage::checked(245_107_195_904, 18_215_317_504, "示例").unwrap();
        assert!(d.answer("还能存下 30 GB 吗？").contains("还差约 11.78 GB"));
        assert!(d.answer("Will 30 GB fit?").contains("11.78 GB short"));
        assert!(Storage::checked(0, 0, "").is_err());
        assert!(Storage::checked(3, 4, "").is_err());
    }
    #[test]
    fn quantities_and_topics() {
        let d = Storage::checked(100_000_000_000, 40_000_000_000, "测试").unwrap();
        for (goal, expected) in [
            (
                "硬盘还剩多少，能装下 2 个 30 GB 的文件吗",
                "还差约 20.00 GB",
            ),
            ("30 GB 加 20 GB 呢？", "还差约 10.00 GB"),
            ("两个30GB", "还差约 20.00 GB"),
            ("20 GiB + 1.5 GB", "17.03 GB"),
            ("30 GB 或 20 GB", "请确认"),
            ("几个30GB", "请确认"),
        ] {
            assert!(intent(goal, true), "{goal}");
            assert!(d.answer(goal).contains(expected), "{}", d.answer(goal));
        }
        for goal in [
            "还剩多少张票？",
            "刷新日历",
            "Tell me about fitness.",
            "如何查看电脑的磁盘容量？",
            "检查本机工作空间的剩余容量",
            "What is localStorage?",
            "我的流量包还剩30GB",
        ] {
            assert_eq!(query(goal, true), None, "{goal}");
        }
        for n in [109, 110, 111] {
            assert!(intent(
                &format!("{}这台 Mac 还剩多少 GB？", "啊".repeat(n)),
                false
            ))
        }
        assert_eq!(
            query("磁盘容量和电池健康度分别是多少？", false),
            Some(Query::Both)
        );
        assert_eq!(query("只查电池健康度", true), Some(Query::Battery));
        for s in [
            "查看磁盘容量以及电池健康状况",
            "电池健康度，然后看本机剩余空间",
            "disk space and then battery health",
        ] {
            assert_eq!(query(s, false), Some(Query::Both), "{s}");
        }
        for s in [
            "查磁盘容量然后查假期",
            "磁盘容量并且看电池健康度同时看我的日历",
            "电池健康度顺便删除旧报告",
            "disk space and then email my team",
        ] {
            assert_eq!(query(s, true), None, "{s}");
        }
    }
    #[test]
    fn legacy_status() {
        let mut r = Run {
            goal: "本机的磁盘容量情况".into(),
            status: "done".into(),
            log: vec![
                "已核对结果 · 1 次模型请求 · 0 次工具请求".into(),
                "已完成查证".into(),
            ],
            ..Default::default()
        };
        let mut normal = r.clone();
        normal.goal = "什么是磁盘容量".into();
        correct_legacy(&mut normal);
        assert_eq!(normal.status, "done");
        correct_legacy(&mut r);
        assert_eq!(r.status, "failed");
        assert_eq!(r.outcome, "unverified");
    }
    #[cfg(target_os = "macos")]
    #[test]
    fn mac_battery_if_present() {
        if let Some((n, d, _)) = battery_info() {
            assert!(d > 0 && n > 0);
        }
    }
    #[cfg(target_os = "macos")]
    #[test]
    fn mac_disk() {
        let d = read().unwrap();
        assert_eq!(d.used + d.free, d.total);
        println!("APFS: {} / {}", d.free, d.total);
        assert!(plist_num("<key>T</key><integer>-3</integer>", "T").is_none());
    }
}
