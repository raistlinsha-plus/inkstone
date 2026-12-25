use super::*;

pub(super) fn clean(line: &str) -> &str {
    let s = line.trim().trim_start_matches('#').trim();
    let s = ["- ", "* ", "+ "]
        .iter()
        .find_map(|tag| s.strip_prefix(tag))
        .unwrap_or(s);
    s.trim().trim_matches('*').trim_end_matches('。').trim()
}
pub(super) fn pair(s: &str) -> Option<(&str, &str)> {
    let (key, value) = s.split_once(['：', ':'])?;
    let field = key.trim().trim_matches('*').trim();
    let value = value.trim().trim_matches(['*', ' ']).trim();
    if !valid(field, 40)
        || !valid(value, 256)
        || !field.starts_with(char::is_alphabetic)
        || field.contains([
            '#', '[', ']', '!', '！', '，', ',', '。', '；', '?', '？', '/', '\\',
        ])
        || value.starts_with("//")
        || matches!(
            field.to_ascii_lowercase().as_str(),
            "http" | "https" | "data" | "javascript" | "file"
        )
    {
        return None;
    }
    Some((field, value))
}
pub(super) fn typed(field: &str) -> Option<&'static str> {
    Some(match field {
        "项目" | "项目名称" | "Project" | "project" => "项目",
        "人物" | "姓名" | "Person" | "person" => "人物",
        "组织" | "机构" | "Organization" => "组织",
        "活动" | "Event" => "活动",
        "场地名称" | "Place" => "场地",
        "论文" | "书名" | "作品" | "Work" => "作品",
        "概念" | "Concept" => "概念",
        "合同" | "合同名称" | "Contract" => "合同",
        "会议" | "会议名称" | "Meeting" => "会议",
        "产品" | "产品名称" | "Product" => "产品",
        _ => return None,
    })
}
pub(super) fn title(doc: &Doc) -> &str {
    let title = doc.title.trim();
    title
        .strip_suffix(".md")
        .or_else(|| title.strip_suffix(".markdown"))
        .or_else(|| title.strip_suffix(".txt"))
        .unwrap_or(title)
}
pub(super) fn header(line: &str) -> Option<(&str, &str)> {
    pair(clean(line)).and_then(|(label, s)| Some((typed(label)?, s)))
}
pub(super) fn inferred_subject_type(field: &str) -> &'static str {
    match field {
        "任职于" | "就职于" | "工作单位" | "所属机构" | "所属单位" | "Employer" => {
            "人物"
        }
        "预算" | "负责人" | "项目负责人" | "项目经理" | "负责人编号" | "项目编号" | "项目状态"
        | "经费" | "Owner" | "Budget" => "项目",
        "作者" | "Author" | "出版日期" | "出版社" | "期刊" => "作品",
        "场地" | "举办于" | "主办单位" | "领读人" | "活动编号" | "活动日期" => {
            "活动"
        }
        _ => "文档",
    }
}

fn labelled(
    doc: &Doc,
    line: usize,
    quote: &str,
    subject: &str,
    kind: &str,
    key: &str,
    value: &str,
) -> Option<Fact> {
    if value.chars().count() > 150
        || value.contains(['。', '；', ';', '？', '！'])
        || (!entity_type(key).is_empty() && (value.chars().count() > 80 || value.contains('，')))
    {
        return None;
    }
    let kind = if kind == "文档" {
        inferred_subject_type(key)
    } else {
        kind
    };
    fact(doc, line, quote, subject, kind, key, value, "local")
}

fn concrete(subject: &str) -> bool {
    (2..=50).contains(&subject.chars().count())
        && notation::identity(subject).is_some()
        && !subject.contains(['、', '和', '及', '或'])
        && ![
            "他", "她", "我", "该", "其", "这", "那", "本次", "已", "现", "将", "原", "在",
        ]
        .iter()
        .any(|p| subject.starts_with(p))
        && ![
            "曾", "原", "曾经", "目前", "已经", "现", "不", "未", "将", "暂", "正",
        ]
        .iter()
        .any(|p| subject.ends_with(p))
}
fn prose(doc: &Doc, line: usize, quote: &str) -> Option<Fact> {
    let s = clean(quote);
    if conditional(s) || s.contains(['，', '。', '；', ';', '!', '?', '：', ':']) {
        return None;
    }
    // Match direction explicitly. In particular a passive clause must never
    // project a role in the opposite direction.
    if let Some((subject, tail)) = s.split_once('由') {
        for (verb, kind, field) in [("负责", "项目", "负责人"), ("领读", "活动", "领读人")]
        {
            if let Some(target) = tail.strip_suffix(verb) {
                let target = target.trim();
                let subject = subject.trim();
                if concrete(subject) && notation::identity(target).is_some() {
                    return labelled(doc, line, quote, subject, kind, field, target);
                }
            }
        }
        return None;
    }
    for field in [
        "任职于",
        "就职于",
        "项目负责人",
        "负责人",
        "项目经理",
        "预算",
        "经费",
        "作者",
        "所属单位",
        "主办单位",
        "工作单位",
        "举办于",
        "采用方案",
    ] {
        let Some((before, after)) = s.split_once(field) else {
            continue;
        };
        let subject = before.trim().trim_end_matches('的');
        let rest = after.trim();
        let val = match rest.strip_prefix(['为', '是']) {
            Some(v) => v.trim(),
            None if matches!(field, "任职于" | "就职于" | "举办于" | "预算" | "经费") => {
                rest
            }
            _ => continue,
        };
        if !concrete(subject) {
            continue;
        }
        if matches!(field, "预算" | "经费") && notation::fen(val).is_none() {
            continue;
        }
        if !entity_type(field).is_empty() && notation::identity(val).is_none() {
            continue;
        }
        return labelled(
            doc,
            line,
            quote,
            subject,
            inferred_subject_type(field),
            field,
            val,
        );
    }
    None
}

fn cells(line: &str) -> Option<Vec<&str>> {
    let row = line.trim();
    if !row.contains('|') || row.contains("\\|") {
        return None;
    }
    let cols: Vec<_> = row.trim_matches('|').split('|').map(str::trim).collect();
    (2..=16).contains(&cols.len()).then_some(cols)
}

pub(super) fn scan(doc: &Doc) -> Vec<Fact> {
    let mut out = Vec::new();
    let mut context = ("文档", title(doc));
    let mut prev: Option<(usize, Vec<&str>)> = None;
    let mut table = None::<(usize, Vec<&str>)>;
    for (line, quote) in eligible_lines(&doc.text) {
        if let Some(cols) = cells(quote) {
            let divider = cols.iter().all(|s| {
                s.trim_matches(':').len() >= 3 && s.trim_matches(':').chars().all(|c| c == '-')
            });
            if divider {
                table = prev
                    .take()
                    .filter(|(n, h)| {
                        n + 1 == line
                            && h.len() == cols.len()
                            && typed(h[0]).is_some()
                            && h.iter().all(|f| valid(f, 40))
                    })
                    .map(|(_, h)| (line, h));
                continue;
            }
            if let Some((n, header)) = table.as_mut() {
                if *n + 1 == line && header.len() == cols.len() {
                    *n = line;
                    let kind = typed(header[0]).unwrap_or("文档");
                    for (field, value) in header.iter().zip(&cols).skip(1) {
                        if let Some(row) = labelled(doc, line, quote, cols[0], kind, field, value) {
                            out.push(row);
                        }
                    }
                    continue;
                }
            }
            table = None;
            prev = Some((line, cols));
            continue;
        }
        table = None;
        prev = None;
        let body = clean(quote);
        if let Some((kind, subject)) = header(quote) {
            context = (kind, subject);
            continue;
        }
        if quote.trim().starts_with('#') {
            if quote.trim().starts_with("# ") || context.0 == "文档" {
                context = ("文档", body)
            }
            continue;
        }
        if let Some((field, value)) = pair(body) {
            let (kind, subject, field) = match field.rsplit_once('的') {
                Some((name, key)) if concrete(name) && inferred_subject_type(key) != "文档" => {
                    (inferred_subject_type(key), name, key)
                }
                _ => (context.0, context.1, field),
            };
            if let Some(row) = labelled(doc, line, quote, subject, kind, field, value) {
                out.push(row)
            }
        } else if let Some(row) = prose(doc, line, quote) {
            out.push(row)
        }
    }
    out
}
