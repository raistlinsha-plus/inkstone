use super::*;

fn short(s: &str) -> bool {
    !s.trim().is_empty() && s.chars().count() <= 256 && !s.chars().any(char::is_control)
}
fn unique<'a>(values: impl Iterator<Item = &'a str>) -> bool {
    let mut seen = HashSet::new();
    values
        .into_iter()
        .all(|v| short(v) && seen.insert(v.trim().to_lowercase()))
}
pub(super) fn schema(s: &Schema) -> Result<(), String> {
    if s.bindings.len() > 40
        || !unique(s.bindings.iter().map(|b| b.field.as_str()))
        || !unique(s.bindings.iter().map(|b| b.target.as_str()))
        || s.bindings.iter().any(|b| !short(&b.digest))
        || s.types.len() > 128
        || s.fields.len() > 512
        || !unique(s.types.iter().map(String::as_str))
        || !unique(s.fields.iter().map(|f| f.id.as_str()))
    {
        return Err("本体类型或字段标识为空、重复或超限".into());
    }
    let mut labels = HashSet::new();
    for f in &s.fields {
        if f.identity && (f.many || f.temporal || f.kind != "text") {
            return Err(format!("识别键须为单值、非时态的文本字段：{}", f.name));
        }
        if f.aliases.len() > 32
            || f.aliases.iter().any(|alias| {
                !short(alias)
                    || alias.trim() != alias
                    || !labels.insert((&f.from, alias.trim().to_lowercase()))
                    || s.fields.iter().any(|other| {
                        other.from == f.from
                            && other.id != f.id
                            && extract::aliases(&other.id)
                                .iter()
                                .any(|a| a.eq_ignore_ascii_case(alias))
                    })
            })
        {
            return Err(format!("字段别称无效或与同类型字段重名：{}", f.name));
        }
        if !s.types.contains(&f.from)
            || !short(&f.name)
            || !labels.insert((&f.from, f.name.trim().to_lowercase()))
            || !matches!(f.kind.as_str(), "text" | "number" | "date" | "relation")
            || (f.kind == "relation" && !s.types.contains(&f.to))
            || f.hint.chars().count() > 1024
            || f.unit.chars().count() > 64
            || f.inverse.chars().count() > 256
        {
            return Err(format!("字段类型、名称或关系定义不正确：{}", f.name));
        }
    }
    Ok(())
}
pub(super) fn shape(g: &Graph) -> Result<(), String> {
    schema(&g.schema)?;
    if g.entities.len() > 20000
        || g.facts.len() > 100000
        || g.sources.len() > 1000
        || !unique(g.entities.iter().map(|e| e.id.as_str()))
        || !unique(g.facts.iter().map(|f| f.id.as_str()))
        || !unique(g.sources.iter().map(|s| s.doc.as_str()))
        || serde_json::to_vec(g).map_err(err)?.len() > 48 * 1024 * 1024
    {
        return Err("图谱数据重复或超限（1000 篇、2 万主体、10 万事实、48 MiB）".into());
    }
    for e in &g.entities {
        if !short(&e.name)
            || !g.schema.types.contains(&e.kind)
            || e.aliases.len() > 100
            || !unique(e.aliases.iter().map(String::as_str))
        {
            return Err("请检查主体的类型、名称和别名".into());
        }
    }
    let types: HashMap<_, _> = g.entities.iter().map(|e| (&e.id, &e.kind)).collect();
    let docs: HashMap<_, _> = g.sources.iter().map(|d| (&d.doc, &d.hash)).collect();
    let fields: HashMap<_, _> = g.schema.fields.iter().map(|f| (&f.id, f)).collect();
    for f in &g.facts {
        let field = fields.get(&f.predicate).ok_or("事实缺少字段定义")?;
        if types.get(&f.subject) != Some(&&field.from)
            || docs.get(&f.doc) != Some(&&f.hash)
            || !short(&f.hash)
            || f.line == 0
            || f.quote.trim().is_empty()
            || f.quote.chars().count() > 4096
            || !matches!(
                f.status.as_str(),
                "pending" | "accepted" | "rejected" | "history" | "note"
            )
            || !matches!(f.method.as_str(), "manual" | "local" | "ai" | "sheet")
            || (!f.date.is_empty()
                && chrono::NaiveDate::parse_from_str(&f.date, "%Y-%m-%d").is_err())
            || ((field.id == "duty" || field.temporal)
                && f.date.is_empty()
                && matches!(f.status.as_str(), "accepted" | "history"))
        {
            return Err(format!("请核对「{}」的主体、来源和适用日期", field.name));
        }
        if field.kind == "relation" {
            if types.get(&f.object) != Some(&&field.to) || !f.value.is_empty() {
                return Err("关系终点与本体不符".into());
            }
        } else if !f.object.is_empty() || !short(&f.value) {
            return Err("属性值不正确或超过 256 字".into());
        }
    }
    Ok(())
}
fn tight(v: &str) -> String {
    v.chars()
        .filter(|x| !x.is_whitespace())
        .collect::<String>()
        .to_lowercase()
}
fn contains(q: &str, v: &str) -> bool {
    let val = v.trim().to_lowercase();
    if val.is_empty() {
        return false;
    }
    q.to_lowercase().match_indices(&val).any(|(i, _)| {
        let ascii_id = |c: char| c.is_ascii_alphanumeric() || c == '_';
        let plain = q.to_lowercase();
        let head = &plain[..i];
        let tail = &plain[i + val.len()..];
        !(val.starts_with(ascii_id) && head.ends_with(ascii_id)
            || val.ends_with(ascii_id) && tail.starts_with(ascii_id)
            || (val.chars().all(|c| c.is_ascii_digit())
                && (head.ends_with(['-', '.'])
                    || tail
                        .strip_prefix('.')
                        .is_some_and(|t| t.starts_with(|c: char| c.is_ascii_digit())))))
    })
}
fn date_in(q: &str, v: &str, body: &str) -> bool {
    use chrono::Datelike;
    let Ok(d) = chrono::NaiveDate::parse_from_str(v, "%Y-%m-%d") else {
        return false;
    };
    let year = format!("{}年", d.year());
    for m in [d.month().to_string(), format!("{:02}", d.month())] {
        for day in [d.day().to_string(), format!("{:02}", d.day())] {
            if ['-', '/']
                .iter()
                .any(|sep| contains(q, &format!("{}{sep}{m}{sep}{day}", d.year())))
            {
                return true;
            }
            let md = format!("{m}月{day}日");
            if contains(q, &format!("{year}{md}"))
                || (!q.contains('年')
                    && contains(q, &md)
                    && body.lines().next().is_some_and(|h| h.contains(&year)))
            {
                return true;
            }
        }
    }
    false
}
pub(super) fn number_in(q: &str, value: &str, field: &Field) -> bool {
    if !query::valid_number(value, field) {
        return false;
    }
    // Match complete source tokens only. 1,200 cannot be cited as either 1
    // or 200, even when the provider drops the grouping separator.
    let n = value
        .trim()
        .strip_suffix(&field.unit)
        .unwrap_or(value)
        .trim();
    if field.unit == "元" && super::notation::converted_in(q, n) {
        return true;
    }
    if number_literal(q, n, field) {
        return true;
    }
    let unsigned = n.strip_prefix('-').unwrap_or(n);
    let (whole, rest) = unsigned
        .split_once('.')
        .map_or((unsigned, ""), |(s, _)| (s, &unsigned[s.len()..]));
    if whole.len() < 4 || whole.starts_with('0') || !whole.bytes().all(|x| x.is_ascii_digit()) {
        return false;
    }
    let mut grouped = String::new();
    if n.starts_with('-') {
        grouped.push('-');
    }
    for (i, d) in whole.chars().enumerate() {
        if i > 0 && (whole.len() - i) % 3 == 0 {
            grouped.push(',');
        }
        grouped.push(d);
    }
    grouped.push_str(rest);
    number_literal(q, &grouped, field)
}
fn number_literal(q: &str, n: &str, field: &Field) -> bool {
    if n.is_empty() {
        return false;
    }

    let count = matches!(field.id.as_str(), "registered" | "capacity") && field.unit == "人";
    q.match_indices(n).any(|(at, _)| {
        let left = &q[..at];
        let right = q[at + n.len()..].trim_start();
        let digit = |c: char| c.is_ascii_digit();
        if left.ends_with(|c: char| {
            c.is_ascii_alphanumeric() || matches!(c, '-' | '+' | '−' | '.' | '_')
        }) || left
            .strip_suffix([',', '，'])
            .is_some_and(|s| s.ends_with(digit))
            || right.starts_with(digit)
            || right
                .strip_prefix(['.', ',', '，'])
                .is_some_and(|t| t.starts_with(digit))
        {
            return false;
        }
        let boundary = |v: &str| {
            v.is_empty()
                || v.starts_with([
                    '。', '，', '、', '；', '：', '！', '？', '）', ')', ']', '】', '|', '.', ',',
                    ';', ':', '!', '?', '*', '”', '"',
                ])
        };
        if count && (right.starts_with("人次") || right.starts_with('人')) {
            return true;
        }
        if !field.unit.is_empty() {
            return (count && boundary(right))
                || right
                    .strip_prefix(&field.unit)
                    .is_some_and(|rest| boundary(rest.trim_start()));
        }
        boundary(right)
    })
}
pub(super) fn evidence(g: &Graph, inputs: &HashMap<String, Input>) -> Result<(), String> {
    let subjects: HashMap<_, _> = g.entities.iter().map(|e| (&e.id, e)).collect();
    let fields: HashMap<_, _> = g.schema.fields.iter().map(|p| (&p.id, p)).collect();
    let lines: HashMap<_, _> = inputs
        .iter()
        .map(|(id, i)| (id, i.text.lines().collect::<Vec<_>>()))
        .collect();
    for f in &g.facts {
        let input = inputs.get(&f.doc).ok_or("请重新核对失效的图谱来源")?;
        if input.hash != f.hash || lines[&f.doc].get(f.line - 1) != Some(&f.quote.as_str()) {
            return Err(format!("图谱来源已变更，请重读第 {} 行", f.line));
        }
        if matches!(f.status.as_str(), "rejected" | "pending" | "note") {
            continue;
        }
        let field = fields[&f.predicate];
        let line = tight(&f.quote);
        let cited = if let Some(e) = subjects.get(&f.object) {
            std::iter::once(&e.name)
                .chain(&e.aliases)
                .any(|s| contains(&f.quote, s) || contains(&line, &tight(s)))
        } else if field.kind == "number" {
            number_in(&f.quote, &f.value, field)
        } else if field.kind == "date" {
            date_in(&line, &f.value, &input.text)
        } else {
            contains(&f.quote, &f.value) || contains(&line, &tight(&f.value))
        };
        if !cited
            || (!f.date.is_empty()
                && !date_in(&line, &f.date, &input.text)
                && !line.contains(&f.date))
        {
            return Err(format!(
                "「{}」第 {} 行无法核实原值、关联对象或日期",
                field.name, f.line
            ));
        }
    }
    Ok(())
}

#[test]
fn numeric_values_must_preserve_sign_scale_and_units() {
    let mut p = Field {
        id: "budget".into(),
        kind: "number".into(),
        unit: "元".into(),
        ..Default::default()
    };
    for bad in [
        "30万元",
        "30 美元",
        "30%",
        "130 元",
        "-30元",
        "30.5元",
        "30",
        "1,030元",
        "30元/天",
    ] {
        assert!(!number_in(bad, "30", &p), "{bad}");
    }
    assert!(number_in("预算为 30.75 元。", "30.75", &p));
    for (quote, value) in [
        ("预算 0.075 万元。", "750"),
        ("1,200万元", "12000000"),
        ("CNY 35.5", "35.5"),
    ] {
        assert!(number_in(quote, value, &p), "{quote}");
    }
    for bad in [
        "0.075万元/人",
        "-0.075万元",
        "1.075万元",
        "1,0.075万元",
        "0.075万美元",
        "USD 750",
        "CNY 750.01",
    ] {
        assert!(!number_in(bad, "750", &p), "{bad}");
    }
    p.id = "registered".into();
    p.unit = "人".into();
    for good in ["人数：30 人。", "人数：30人次", "| 30 |"] {
        assert!(number_in(good, "30", &p), "{good}");
    }
    assert!(!number_in("人数：30万人", "30", &p));
}

/// A verified value alone does not bind a claim to its predicate and subject.
/// Preserve unsupported user assertions as notes, never as graph evidence.
pub(super) fn supported(g: &Graph, f: &Fact, input: &Input) -> bool {
    let Some(subject) = g.entities.iter().find(|e| e.id == f.subject) else {
        return false;
    };
    let Some(field) = g.schema.fields.iter().find(|p| p.id == f.predicate) else {
        return false;
    };
    let object = g.entities.iter().find(|e| e.id == f.object);
    let names = |e: &Entity, s: &str| {
        std::iter::once(&e.name)
            .chain(&e.aliases)
            .any(|n| tight(n) == tight(s))
    };
    let labels: Vec<_> = std::iter::once(field.name.as_str())
        .chain(field.aliases.iter().map(String::as_str))
        .chain(extract::aliases(&field.id).iter().copied())
        .map(tight)
        .collect();
    let matches_value = |raw: &str| {
        let pass = |s: &str| {
            let token = s.trim().trim_matches(['*', ' ']).trim();
            if let Some(e) = object {
                names(e, token)
            } else if field.kind == "number" {
                if field.unit == "元"
                    && (token.ends_with("万元")
                        || token.starts_with("cny")
                        || token.starts_with("CNY "))
                {
                    // tight() removed spaces and case. Recheck the original line
                    // as well, so binding to a normalized token cannot forge CNY.
                    let literal = if let Some(n) = token.strip_prefix("cny") {
                        format!("CNY {n}")
                    } else {
                        token.into()
                    };
                    return super::notation::fen(&literal).is_some_and(|n| {
                        super::notation::fen(&format!("{}元", f.value)) == Some(n)
                    }) && number_in(&f.quote, &f.value, field);
                }
                let raw = if field.unit == "人"
                    && matches!(field.id.as_str(), "registered" | "capacity")
                {
                    token.strip_suffix("人次").unwrap_or(token)
                } else {
                    token
                };
                let n = raw.strip_suffix(&field.unit).unwrap_or(raw).trim();
                number_in(token, &f.value, field)
                    && extract::decimal(n).as_deref()
                        == Some(f.value.strip_suffix(&field.unit).unwrap_or(&f.value).trim())
            } else if field.kind == "date" {
                date_in(&tight(token), &f.value, &input.text)
            } else {
                tight(token) == tight(&f.value)
            }
        };
        pass(raw) || (field.many && raw.split('、').any(pass))
    };
    let mut header = None;
    let mut in_section = false;
    let mut allowed = false;
    for (n, line) in extract::eligible_lines(&input.text) {
        if n >= f.line {
            allowed = n == f.line && line == f.quote;
            break;
        }
        let line = line.trim();
        if line.starts_with('|') {
            let mut cells = line.trim_matches('|').split('|');
            let kind = cells.next().unwrap_or_default().trim();
            if g.schema.types.iter().any(|k| {
                kind.eq_ignore_ascii_case(k) || kind.eq_ignore_ascii_case(extract::kind_alias(k))
            }) {
                header = (kind.eq_ignore_ascii_case(&field.from)
                    || kind.eq_ignore_ascii_case(extract::kind_alias(&field.from)))
                .then_some(line);
            }
            continue;
        }
        header = None;
        let heading = line.starts_with('#');
        let title = line.trim_start_matches('#').trim();
        if let Some((kind, name)) = title.split_once(['：', ':']) {
            if g.schema.types.iter().any(|k| {
                k.eq_ignore_ascii_case(kind.trim())
                    || extract::kind_alias(k).eq_ignore_ascii_case(kind.trim())
            }) {
                in_section = (kind.trim().eq_ignore_ascii_case(&field.from)
                    || kind
                        .trim()
                        .eq_ignore_ascii_case(extract::kind_alias(&field.from)))
                    && names(subject, name);
                continue;
            }
        }
        if heading {
            in_section = names(subject, title);
        }
    }
    if !allowed {
        return false;
    }
    let raw = f.quote.trim();
    let require_date = field.temporal || field.id == "duty" || !f.date.is_empty();
    if raw.starts_with('|') {
        let Some(header) = header else {
            return false;
        };
        let cells: Vec<_> = raw.trim_matches('|').split('|').collect();
        let headers: Vec<_> = header.trim_matches('|').split('|').collect();
        if require_date {
            // A due date or another cell in this row is not the effective date.
            let mut dates = headers.iter().enumerate().skip(1).filter(|(_, h)| {
                let h = h.trim_matches(['*', ' ']);
                h == "生效日期" || h.eq_ignore_ascii_case("effective date")
            });
            let day = dates.next().and_then(|(i, _)| {
                extract::calendar_day(cells.get(i)?.trim_matches(['*', ' ']), None)
            });
            if dates.next().is_some() || day.as_deref() != Some(f.date.as_str()) {
                return false;
            }
        }
        return cells.len() == headers.len()
            && names(subject, cells[0])
            && headers.iter().zip(cells.iter()).skip(1).any(|(k, v)| {
                labels.contains(&tight(k.trim_matches(['*', ' '])))
                    && !extract::uncertain(v)
                    && matches_value(v)
            });
    }
    if extract::uncertain(raw) {
        return false;
    }
    let compact = tight(raw);
    if let Some(o) = object {
        for sub in std::iter::once(&subject.name).chain(&subject.aliases) {
            for name in std::iter::once(&o.name).chain(&o.aliases) {
                let (s, v) = (tight(sub), tight(name));
                let q = compact.trim_end_matches(['。', '.']);
                let ok = match field.id.as_str() {
                    _ if require_date && field.id != "duty" => false,
                    "owner" => q == format!("{s}由{v}负责") || q == format!("{v}负责{s}"),
                    "author" => q == format!("{v}撰写{s}") || q == format!("{v}著有{s}"),
                    "leader" => q == format!("{s}由{v}领读"),
                    "duty" => extract::dated_line(q.trim_start_matches('-')).is_some_and(
                        |(date, body)| date == f.date && body == format!("{s}由{v}值班"),
                    ),
                    _ => false,
                };
                if ok {
                    return true;
                }
            }
        }
    }
    for sentence in raw.split(['。', ';', '；', '!', '！']) {
        let sentence = sentence
            .trim()
            .trim_start_matches("- ")
            .trim_end_matches('.');
        let dated = extract::dated_line(sentence);
        // A date from a different sentence on the same line cannot qualify
        // this property, even when it is a literal match elsewhere in the quote.
        if require_date && dated.as_ref().is_none_or(|(date, _)| *date != f.date) {
            continue;
        }
        let s = tight(dated.as_ref().map_or(sentence, |(_, body)| *body));
        for label in &labels {
            if label.is_empty() {
                continue;
            }
            let Some((left, right)) = s.split_once(label) else {
                continue;
            };
            let left = left.trim_end_matches('的');
            if !(left.is_empty() && in_section || names(subject, left)) {
                continue;
            }
            let right = right.strip_prefix(['为', '是']).unwrap_or(right);
            let value = right.strip_prefix(['：', ':']).unwrap_or(right);
            if matches_value(value) {
                return true;
            }
        }
    }
    false
}

#[test]
fn anchors_require_a_matching_role_subject_and_argument() {
    let mut g = Graph {
        schema: default_schema(),
        ..Default::default()
    };
    g.entities.push(Entity {
        id: "p".into(),
        name: "北岛".into(),
        kind: "项目".into(),
        aliases: vec!["北方计划".into()],
    });
    g.entities.push(Entity {
        id: "o".into(),
        name: "许青".into(),
        kind: "人物".into(),
        ..Default::default()
    });
    let ok = |raw: &str| {
        let fact = Fact {
            subject: "p".into(),
            object: "o".into(),
            predicate: "owner".into(),
            line: raw.lines().count(),
            quote: raw.lines().last().unwrap().into(),
            ..Default::default()
        };
        supported(
            &g,
            &fact,
            &Input {
                text: raw.into(),
                ..Default::default()
            },
        )
    };
    for s in [
        "# 项目：北岛\n负责人：许青",
        "北方计划的负责人：许青",
        "北岛由许青负责。",
        "|项目|负责人|联系人|\n|---|---|---|\n|北岛|许青|李明|",
    ] {
        assert!(ok(s), "{s}");
    }
    for s in [
        "# 项目：南岛\n负责人：许青",
        "# 项目：北岛\n联系人：许青",
        "北岛联系人：许青。",
        "北岛的负责人：李明，联系人：许青。",
        "北岛的负责人不是许青。",
        "|项目|负责人|联系人|\n|---|---|---|\n|北岛|李明|许青|",
        "# 项目：北岛\n# 项目：南岛\n负责人：许青",
    ] {
        assert!(!ok(s), "{s}");
    }
}

#[test]
fn effective_dates_are_bound_to_the_right_column_or_sentence() {
    let mut g = Graph {
        schema: default_schema(),
        ..Default::default()
    };
    g.schema.fields.push(Field {
        id: "phase".into(),
        from: "项目".into(),
        name: "进度".into(),
        temporal: true,
        kind: "text".into(),
        ..Default::default()
    });
    for (id, name, kind) in [
        ("p", "远航", "项目"),
        ("r", "枫桥分馆207室", "场地"),
        ("c", "陈曦", "人物"),
    ] {
        g.entities.push(Entity {
            id: id.into(),
            name: name.into(),
            kind: kind.into(),
            ..Default::default()
        });
    }
    let check = |text: &str, day: &str, duty: bool| {
        let (subject, predicate, value, object) = if duty {
            ("r", "duty", "", "c")
        } else {
            ("p", "phase", "试用", "")
        };
        supported(
            &g,
            &Fact {
                subject: subject.into(),
                predicate: predicate.into(),
                value: value.into(),
                object: object.into(),
                date: day.into(),
                line: text.lines().count(),
                quote: text.lines().last().unwrap().into(),
                ..Default::default()
            },
            &Input {
                text: text.into(),
                ..Default::default()
            },
        )
    };
    let table =
        "|项目|生效日期|截止日期|进度|\n|---|---|---|---|\n|远航|2026-05-01|2026-05-20|试用|";
    for raw in [
        table,
        &table.replace("生效日期", "Effective date"),
        "2026-05-01，远航的进度为试用。截止日期：2026-05-20",
    ] {
        assert!(check(raw, "2026-05-01", false), "{raw}");
        assert!(!check(raw, "2026-05-20", false), "{raw}");
    }
    assert!(!check(
        &table.replace("截止日期", "生效日期"),
        "2026-05-01",
        false
    ));
    assert!(!check(
        &table.replace("生效日期", "创建日期"),
        "2026-05-01",
        false
    ));
    assert!(!check(
        "2026-05-01，会议。远航的进度为试用。",
        "2026-05-01",
        false
    ));
    for raw in [
        "2026 年 4 月 8 日，枫桥分馆 207 室由陈曦值班。",
        "|场地|值班人|生效日期|\n|---|---|---|\n|枫桥分馆207室|陈曦|2026-04-08|",
    ] {
        assert!(check(raw, "2026-04-08", true), "{raw}");
        assert!(!check(raw, "2026-04-09", true), "{raw}");
    }
    assert!(!check(
        "2026年4月9日登记，2026年4月8日，枫桥分馆207室由陈曦值班。",
        "2026-04-09",
        true
    ));
}
