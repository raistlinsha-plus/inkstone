//! Bounded lookup of one project, a person and (only on an explicit
//! office-address question) a named employer. No inferred person IDs.
use super::*;

#[derive(Debug, Clone, Copy, Eq, PartialEq)]
pub(super) enum Kind {
    Project,
    Person,
    Organization,
}

#[derive(Debug, Clone, Copy, Eq, PartialEq)]
enum Goal {
    Employer,
    Organization,
    Joined,
    Office,
}

#[derive(Debug)]
pub(super) struct Plan {
    pub name: String,
    role: Column,
    goal: Goal,
    ambiguous_location: bool,
    organization_hint: Option<String>,
}

pub(super) fn plan(q: &str) -> Option<Plan> {
    // Keep both clauses. Only a recognized pronoun refers to the first
    // answer. Unknown filters, additional requests and negation stay out.
    let (name, role, next) =
        if let Some((first, second)) = q.split_once(['?', '？', '，', ',', '。']) {
            let (name, role) = [
                ("是谁带队的", Column::Lead),
                ("由谁带队", Column::Lead),
                ("谁带队", Column::Lead),
                ("领队是谁", Column::Lead),
                ("谁负责", Column::Owner),
                ("负责人是谁", Column::Owner),
            ]
            .into_iter()
            .find_map(|(suffix, role)| first.trim().strip_suffix(suffix).map(|s| (s, role)))?;
            let next = ["这个人", "这位负责人", "此人", "他", "她", "其"]
                .iter()
                .find_map(|prefix| second.trim().strip_prefix(prefix))?;
            (name, role, next)
        } else if let Some(subject) = q
            .strip_prefix("where does the owner of ")
            .and_then(|s| s.strip_suffix(" work"))
        {
            (subject, Column::Owner, "在哪里工作")
        } else {
            [("负责人", Column::Owner), ("领队", Column::Lead)]
                .into_iter()
                .find_map(|(word, role)| q.rsplit_once(word).map(|(s, t)| (s, role, t)))?
        };
    let name = name
        .trim_end()
        .strip_suffix('的')
        .unwrap_or(name.trim_end())
        .trim();
    if !plain(name)
        || [
            "不要",
            "别查",
            "忽略",
            "不查",
            "排除",
            "截至",
            "去年",
            "上次",
            "只看",
            "仅用",
            "文档",
            "文件",
            "曾经",
            "当时",
            "以前",
            "假设",
            "翻译",
            "帮我整理",
            "帮我写",
            "总结",
        ]
        .iter()
        .any(|word| name.contains(word))
    {
        return None;
    }
    let next = next.trim();
    let mut organization_hint = None;
    let goal = match next {
        "任职于哪里"
        | "在哪里工作"
        | "在哪工作"
        | "在哪家单位工作"
        | "在哪个单位工作"
        | "在哪家公司工作"
        | "工作单位是什么"
        | "的工作单位是哪里"
        | "的任职单位是什么"
        | "任职于哪家单位"
        | "任职于哪家公司" => Goal::Employer,
        "在哪个组织" | "属于哪个组织" | "的所属组织是什么" => Goal::Organization,
        "加入了哪个组织" | "加入过哪个组织" | "加入了哪个社团" => Goal::Joined,
        "的任职单位办公地址是什么"
        | "所在单位的办公地址是什么"
        | "的工作单位办公地点在哪里"
        | "任职单位的办公地址在哪里"
        | "所在单位的办公地点在哪里" => Goal::Office,
        _ => {
            let tail = next
                .strip_prefix("在哪个")
                .or_else(|| next.strip_prefix("属于哪个"))?;
            let hint = tail
                .strip_suffix("组织")
                .or_else(|| tail.strip_suffix("社"))?;
            if !(2..=8).contains(&hint.chars().count())
                || !hint.chars().all(char::is_alphanumeric)
                || !assertive(hint)
            {
                return None;
            }
            organization_hint = Some(hint.to_string());
            Goal::Organization
        }
    };
    Some(Plan {
        name: name.into(),
        organization_hint,
        role,
        goal,
        ambiguous_location: matches!(next, "在哪里工作" | "在哪工作"),
    })
}

// Only read complete affirmative sentences inside a short titled note. The
// rest of an arbitrary passage could contain a correction or a negation.
pub(super) fn sentence(body: &str, kind: Kind) -> Option<Note> {
    let mut lines = body.trim_end().lines();
    let heading = lines.next()?.strip_prefix("# ")?.trim();
    let text = lines.next()?.trim().trim_end_matches('。');
    if lines.next().is_some() || !assertive(text) {
        return None;
    }
    let (name, column, value) = match kind {
        Kind::Person if matches!(heading, "人物介绍" | "成员介绍" | "个人简介") => {
            let (name, org) = ["最近加入了", "最近加入", "加入了", "加入过"]
                .iter()
                .find_map(|word| text.split_once(word))?;
            (name, Column::Joined, org)
        }
        Kind::Project if plain(heading) => {
            let text = text.strip_prefix("这次").unwrap_or(text);
            let (head, tail) = text.split_once('，').unwrap_or((text, ""));
            // Ignore a trailing logistical detail, not a second assertion.
            // A number outside the person's name is never a personal ID.
            if !tail.is_empty()
                && (!["编号", "集合", "出发"].iter().any(|s| tail.contains(s))
                    || ["领队", "带队", "负责", "任职", "改为", "换为", "。", "；"]
                        .iter()
                        .any(|s| tail.contains(s)))
            {
                return None;
            }
            let name = head
                .strip_suffix("是领队")
                .or_else(|| head.strip_suffix("带队"))?;
            (heading, Column::Lead, name)
        }
        _ => return None,
    };
    let (name, id) = identity(name)?;
    if !plain(value) || !assertive(value) {
        return None;
    }
    Some(Note {
        name: name.into(),
        key: id.map(str::to_owned),
        key_line: 2,
        fields: HashMap::from([(column, (value.to_owned(), 2))]),
        body: body.lines().map(str::to_owned).collect(),
        ..Default::default()
    })
}

fn assertive(s: &str) -> bool {
    let lower = s.to_ascii_lowercase();
    ![
        "不在",
        "不再",
        "并非",
        "不是",
        "没有",
        "未任职",
        "未入职",
        "离职",
        "此前",
        "曾经",
        "待核实",
        "未确认",
        "可能",
        "计划加入",
        "待确认",
        "未加入",
        "原本",
        "原来",
        "改由",
        "离开",
        "不确定",
        "或是",
        "拟定",
        "怀疑",
        "尚不",
        "如果",
        "不负责",
        "未曾",
        "无意",
        "暂无",
        "已撤回",
        "传闻",
        "据说",
        "拟由",
        "将由",
        "将加入",
        "拟加入",
        "或许",
        "已退出",
        "取消",
        "退出",
        "撤销",
        "辞去",
        "待定",
        "尚未",
        "并未",
        "否认",
        "更正",
        "？",
        "?",
        "no longer",
        "not ",
        "former ",
        "unknown",
        "tbd",
    ]
    .iter()
    .any(|v| lower.contains(v))
        && !["未知", "不详", "无", "none"].contains(&lower.as_str())
}

fn known(s: &str) -> bool {
    plain(s) && assertive(s)
}

fn found(text: String, hits: Vec<SearchResult>, certain: bool, steps: usize) -> Found {
    Found {
        text,
        hits,
        mode: "local-link",
        outcome: if certain { "complete" } else { "partial" },
        via_wiki: false,
        certain,
        steps,
    }
}

// Allow normal retrieval when it is available and the bounded reader only
// has partial evidence. Never let ambiguous identities through this branch.
fn partial(
    reader: &Reader<'_>,
    text: String,
    hits: Vec<SearchResult>,
    steps: usize,
) -> Result<Option<Found>, String> {
    Ok((!crate::chat_runs::settings(reader.state)?.chat.enabled)
        .then(|| found(text, hits, false, steps)))
}

pub(super) fn link(
    reader: &Reader<'_>,
    plan: &Plan,
    en: bool,
    choice: Option<&Choice>,
    limit: usize,
) -> Result<Option<Found>, String> {
    let name = &plan.name;
    let Some(projects) = reader.find(Kind::Project, name, name)? else {
        return Ok(None);
    };
    let mut candidates = projects.iter().filter(|n| {
        n.name.eq_ignore_ascii_case(name)
            || n.key
                .as_deref()
                .is_some_and(|k| k.eq_ignore_ascii_case(name))
    });
    let Some(project) = candidates.next() else {
        return Ok(None);
    };
    if candidates.next().is_some()
        || project.key.as_deref().is_some_and(|id| {
            projects.iter().any(|p| {
                p.id != project.id
                    && p.key
                        .as_ref()
                        .is_some_and(|key| key.eq_ignore_ascii_case(id))
            })
        })
    {
        return Ok(None);
    }
    // A roster's owner can be reported as such, never silently promoted to team lead.
    let role = if project.get(plan.role).is_some() {
        plan.role
    } else if plan.role == Column::Lead {
        Column::Owner
    } else {
        Column::Lead
    };
    let Some((owner, key)) = project.get(role).filter(|v| known(v)).and_then(identity) else {
        return Ok(None);
    };
    let mut hits = vec![project.cite(&[role], 0)];
    if plan.role == Column::Owner && role == Column::Lead {
        let text = if en {
            format!(
                "The note names {owner} as team lead [1]. It does not identify the project owner."
            )
        } else {
            format!("原文只写明{owner}是领队 [1]，无法确认项目负责人。请核对负责人记录。")
        };
        return partial(reader, text, hits, 0);
    }
    let Some(people) = reader.find(Kind::Person, owner, key.unwrap_or(owner))? else {
        return Ok(None);
    };
    let possible: Vec<_> = people
        .iter()
        .filter(|n| {
            n.name == owner
                || key.is_some_and(|id| n.key.as_ref().is_some_and(|k| k.eq_ignore_ascii_case(id)))
        })
        .collect();
    if choice.is_some_and(|c| {
        key.is_some() || project.id != c.project_id || project.hash != c.project_hash
    }) {
        return Err(CHANGED.into());
    }
    let matches: Vec<_> = possible
        .iter()
        .copied()
        .filter(|n| match choice {
            Some(c) => n.id == c.member_id && n.hash == c.member_hash,
            None => {
                key.is_some_and(|id| n.key.as_ref().is_some_and(|k| k.eq_ignore_ascii_case(id)))
            }
        })
        .collect();
    let prefix = if en {
        format!("The owner of {} is {owner} [1].", project.name)
    } else if plan.role != role {
        format!("{}登记的负责人是{owner} [1]，未单列领队。", project.name)
    } else {
        format!("{}的{}是{owner} [1]。", project.name, role.key(false))
    };
    let person = match matches.as_slice() {
        [p] if p.name == owner => *p,
        _ => {
            if choice.is_some() {
                return Err(CHANGED.into());
            }
            let mut text = prefix
                + if en {
                    " Check the employee IDs before linking these notes."
                } else if possible.len() > 1 {
                    "应对应哪份人员记录？请核对编号，同名记录仍然分开。"
                } else {
                    "还无法核实人员身份，请核对人员编号。"
                };
            for p in possible
                .iter()
                .filter(|n| n.fields.values().all(|(_, line)| *line > n.key_line))
                .take(LIMIT - 1)
            {
                let mut hit = p.cite(&[], hits.len());
                hit.evidence = false;
                hits.push(hit);
                text.push_str(&format!("\n\n- {} [{}]", p.label(), hits.len()));
            }
            let mode = if key.is_none() && hits.len() > 1 {
                "local-choice"
            } else {
                "local-link"
            };
            return Ok(Some(Found {
                text,
                hits,
                mode,
                outcome: if possible.len() > 1 || mode == "local-choice" {
                    "ambiguous"
                } else {
                    "partial"
                },
                via_wiki: false,
                certain: false,
                steps: 1,
            }));
        }
    };
    if plan.ambiguous_location && person.get(Column::Address).is_some() {
        return Ok(Some(found(
            prefix
                + if en {
                    " Do you mean the employer or the office address?"
                } else {
                    "要查任职单位，还是办公地址？"
                },
            hits,
            false,
            1,
        )));
    }
    let employer = person.get(Column::Employer).filter(|s| known(s));
    let joined = person.get(Column::Joined).filter(|s| known(s));
    let scope = if choice.is_some() {
        if en {
            "For this question only, "
        } else {
            "仅按本次选择，"
        }
    } else {
        ""
    };
    let organization = plan.goal == Goal::Organization;
    if plan.goal == Goal::Joined || employer.is_none() {
        if let Some(org) = joined {
            hits.push(person.cite(&[Column::Joined], 1));
            let text = if en {
                format!("{scope}{prefix} The note records that {owner} joined {org} [2]. This does not establish employment.")
            } else {
                format!("{scope}{prefix}资料记载{owner}加入过{org} [2]。")
            };
            if plan.goal == Goal::Joined {
                return Ok(Some(found(text, hits, true, 1)));
            }
            let text = if en {
                text
            } else {
                text + "这不能证明当前仍为成员或存在任职关系。"
            };
            return partial(reader, text, hits, 1);
        }
        if choice.is_some() {
            return Err(CHANGED.into());
        }
        return partial(
            reader,
            prefix
                + if en {
                    " No verified employer was found."
                } else {
                    "所选资料不足以核实这段关系。"
                },
            hits,
            1,
        );
    }
    let company = employer.unwrap();
    if plan
        .organization_hint
        .as_ref()
        .is_some_and(|hint| !company.contains(hint))
    {
        return partial(reader, prefix + "原文没有确认所问的组织类型。", hits, 1);
    }
    hits.push(person.cite(&[Column::Employer], 1));
    let path = format!("{} [1] → {} → {company} [2]", project.name, person.label());
    if plan.goal == Goal::Office {
        let mut steps = 1;
        if limit >= 3 {
            if let Some((company_name, Some(org_id))) = identity(company) {
                steps += 1;
                if let Some(orgs) = reader.find(Kind::Organization, company_name, org_id)? {
                    let mut eligible = orgs.iter().filter(|o| {
                        o.key
                            .as_deref()
                            .is_some_and(|k| k.eq_ignore_ascii_case(org_id))
                    });
                    if let Some(org) = eligible
                        .next()
                        .filter(|o| o.name == company_name && eligible.next().is_none())
                    {
                        if let Some(address) = org.get(Column::Address).filter(|v| known(v)) {
                            hits.push(org.cite(&[Column::Address], 2));
                            return Ok(Some(found(format!("{scope}{prefix}其任职单位{company} [2] 的办公地址是**{address}** [3]。\n\n{path} → {address} [3]"),hits,true,steps)));
                        }
                    }
                }
            }
        }
        return partial(reader,format!("{scope}{prefix}{owner}任职于{company} [2]。无法核实该单位的办公地址，请核对组织编号和资料范围。"),hits,steps);
    }
    let text = if en {
        format!("{scope}{owner} works at **{company}** [2].\n\n{path}")
    } else if choice.is_some() {
        format!("按本次选中的人员资料，{owner} [1] 的任职单位是{company} [2]。")
    } else if organization || plan.role != Column::Owner {
        format!("{prefix}{owner}任职于**{company}** [2]。\n\n{path}")
    } else {
        format!("{owner}在**{company}**任职 [2]。\n\n{path}")
    };
    Ok(Some(found(text, hits, true, 1)))
}
