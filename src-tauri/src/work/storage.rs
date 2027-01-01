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
fn any(s: &str, words: &[&str]) -> bool {
    words.iter().any(|x| s.contains(x))
}
fn size(s: &str) -> Option<f64> {
    let units = [
        ("gib", 1_073_741_824.),
        ("tib", 1_099_511_627_776.),
        ("gb", 1e9),
        ("tb", 1e12),
        ("mb", 1e6),
        ("g", 1e9),
        ("兆", 1e6),
    ];
    for (suffix, scale) in units {
        if let Some((l, _)) = s.split_once(suffix) {
            let n = l.trim_end_matches(|c: char| !c.is_ascii_digit() && c != '.');
            if n.len() != l.len() {
                continue;
            }
            let v = n
                .rsplit(|c: char| !c.is_ascii_digit() && c != '.')
                .next()?
                .parse::<f64>()
                .ok()?;
            if v > 0.0 && v <= 1e9 {
                return Some(v * scale);
            }
        }
    }
    None
}
pub(super) fn intent(goal: &str, follow: bool) -> bool {
    let s = goal.to_lowercase().replace([' ', '\n'], "");
    if s.chars().count() > 110
        || any(
            &s,
            &[
                "为什么",
                "怎么",
                "哪些",
                "如何处理",
                "建议",
                "扩容",
                "帮我写",
                "写到",
                "发送",
                "发给",
                "并且",
                "然后",
                "接着",
                "顺便",
                "同时",
                "备忘录",
                "记录",
                "复制",
                "打开",
                "发到",
                "任务",
                "日程",
                "文件大小",
                "可用性",
                "空间设置",
                "工作空间",
                "空间管理",
                "空间里",
                "分区",
                "内存",
                "云盘",
                "icloud",
                "linux",
                "windows",
                "另一台",
                "购买",
                "推荐",
                "下单",
                "升级",
                "andthen",
                "howdo",
                "howcan",
                "whatisa",
                "compare",
                "memory",
                "mail",
                "partition",
                "save",
                "upload",
                "如何",
                "什么是",
                "解释",
                "教程",
                "区别",
                "示例",
                "不要查",
                "不用查",
                "命令",
                "外接",
                "移动硬盘",
                "u盘",
                "网络盘",
                "网盘",
                "文件夹",
                "目录",
                "清理",
                "删除",
                "整理",
                "找出",
                "查找",
                "保存",
                "写入",
                "生成",
                "报告",
                "记到",
                "最大的",
                "大文件",
                "列出",
                "比较",
                "搜索",
                "上传",
                "下载目录",
                "/",
                "http",
                "代码",
                "脚本",
                "服务器",
                "远程",
                "其他电脑",
                "别人",
                "手机",
                "howto",
                "explain",
                "external",
                "folder",
                "delete",
                "clean",
                "script",
                "write",
                "summary",
                "report",
                "listfiles",
                "remote",
                "server",
                "演示",
                "操作步骤",
            ],
        )
    {
        return false;
    }
    let disk = any(
        &s,
        &[
            "磁盘",
            "硬盘",
            "存储空间",
            "diskspace",
            "diskusage",
            "diskcapacity",
            "storage",
            "diskfree",
            "df-h",
            "freedisk",
            "硬碟",
        ],
    );
    let here = any(
        &s,
        &["本机", "这台", "电脑", "mac", "我的", "系统盘", "本地"],
    );
    let capacity = any(
        &s,
        &[
            "容量",
            "空间",
            "还剩",
            "多大",
            "可用",
            "占用",
            "剩余",
            "可放",
            "装下",
            "够不够",
            "存下",
            "放下",
            "能存",
            "能装",
            "多少g",
            "多少gb",
            "多少个g",
            "diskspace",
            "diskusage",
            "diskcapacity",
            "storage",
            "diskfree",
            "freedisk",
            "df-h",
        ],
    );
    (disk && capacity)
        || (here
            && any(
                &s,
                &[
                    "剩多少空间",
                    "剩余空间",
                    "空间还剩",
                    "可用空间",
                    "空间还有",
                    "空间有多大",
                ],
            )
            && !s.contains("文档空间")
            && !s.contains("知识空间")
            && capacity)
        || (follow
            && (disk && capacity
                || any(
                    &s,
                    &[
                        "放得下",
                        "能放",
                        "装下",
                        "能装",
                        "能存",
                        "存下",
                        "还剩多少",
                        "多少g",
                        "用了多少",
                        "剩余多少",
                        "放下",
                        "够不够",
                    ],
                )
                || any(
                    &s,
                    &[
                        "够吗",
                        "还差",
                        "装得下",
                        "再查",
                        "刷新",
                        "重新查询",
                        "enough",
                        "fit",
                    ],
                )
                || size(&s).is_some() && s.chars().count() <= 16))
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
    pub(super) fn answer(&self, goal: &str) -> String {
        let gb = |n: u64| n as f64 / 1e9;
        if goal.is_ascii() {
            let mut output=format!("**{:.1} GB available ({:.1}%).**\n\nStartup storage has {:.1} GB in total, with {:.1} GB used.",gb(self.free),self.free as f64 * 100. / self.total as f64,gb(self.total),gb(self.used));
            if let Some(bytes) = size(&goal.to_lowercase().replace(' ', "")) {
                let diff = self.free as f64 - bytes;
                output.push_str(&format!(
                    "\n\nAbout {:.2} GB {}. Leave some headroom for the system.",
                    diff.abs() / 1e9,
                    if diff < 0. { "short" } else { "would remain" }
                ));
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
        if let Some(bytes) = size(&goal.to_lowercase().replace(' ', "")) {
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
    fn mac_disk() {
        let d = read().unwrap();
        assert_eq!(d.used + d.free, d.total);
        println!("APFS: {} / {}", d.free, d.total);
        assert!(plist_num("<key>T</key><integer>-3</integer>", "T").is_none());
    }
}
