//! Ten deterministic scenarios on each of ten synthetic, disposable libraries.
use super::*;

#[test]
#[ignore = "dedicated 100-case local lookup evaluation"]
fn eval36() {
    let names = [
        "许青", "叶林", "王茜", "林冬", "曲秋", "燕南", "宋石", "肖舟", "卢衡", "田甜",
    ];
    for (i, name) in names.iter().enumerate() {
        let f = Fixture::new();
        let seed = 10 + i;
        let project = format!("北岸计划{seed}");
        let employer = format!("北岸社{seed}");
        let query = format!("{project}的负责人在哪里工作？");
        let x = 1100 + 19 * i;
        let y = 380 + 21 * i;
        let version = |n: usize| {
            format!("项目：{project}（P-{seed}）\n负责人：{name}（U-{seed}）\n预算：{n} 元")
        };
        let a = f.add("主计划.md", &version(x));
        let b = f.add(
            "次计划.md",
            &format!("项目：湖畔计划{seed}\n负责人：{name}\n预算：{y} 元"),
        );
        f.add("未定.md", &format!("项目：春日计划{seed}\n负责人：李璐"));
        let person = format!("# 人物：{name}（U-{seed}）\n任职于：{employer}");
        let member = f.add("成员.md", &person);
        f.add(
            "同名.md",
            &format!("# 人物：{name}（U-9{seed}）\n任职于：西园社"),
        );
        let scoped = |q: &str, ids: Vec<String>| {
            let s = Selection {
                project_id: Some("inbox".into()),
                document_ids: ids,
                ..Default::default()
            };
            answer(&f.state, &f.ws, q, &Rules::default(), 0, Some(&s))
                .unwrap()
                .unwrap()
        };

        // 1. Exact ID beats a namesake, and both citations must point at the matching notes.
        let r = f.query(&query).unwrap();
        assert_eq!(r.retrieval_mode, "local-link");
        assert!(r.text.contains(&employer) && !r.text.contains("西园社"));
        assert_eq!(r.sources.len(), 2);
        assert_eq!(r.sources[0].document_id.as_ref(), Some(&a.id));
        assert_eq!(r.sources[1].document_id.as_ref(), Some(&member.id));

        // 2. Without a stable owner ID, present only candidate headers.
        let r = f
            .query(&format!("湖畔计划{seed}的负责人在哪里工作？"))
            .unwrap();
        assert_eq!(r.retrieval_mode, "local-choice");
        assert_eq!(r.finish_reason, "no_evidence");
        assert!(!r.text.contains(&employer) && !r.text.contains("西园社"));
        assert_eq!(r.sources.len(), 3);
        assert!(r
            .sources
            .iter()
            .skip(1)
            .all(|s| !s.evidence && !s.text.contains("任职于")));

        // 3. The second document exists, but was not selected.
        let r = scoped(&query, vec![a.id.clone()]);
        assert_eq!(r.finish_reason, "no_evidence");
        assert!(!r.text.contains(&employer) && r.external_sources.len() == 1);

        // 4. Missing amounts never count as zero.
        let r = f.query(TABLE).unwrap();
        assert!(
            r.text.contains("未查到")
                && r.text.contains(&format!("已知小计 · {} 元", x + y))
                && r.text.contains("2/3")
                && r.sources.len() == 3
        );

        // 5. Only the fully covered, explicitly selected subset gets a total.
        let r = scoped("对比所选项目的预算", vec![a.id.clone(), b.id.clone()]);
        assert!(
            r.text.contains(&format!("所选项目合计 · {} 元", x + y))
                && !r.text.contains("春日计划")
                && r.external_sources.len() == 2
        );

        // 6. An opt-out suppresses this route.
        let disabled = Rules {
            local_lookup: false,
            ..Default::default()
        };
        assert!(answer(&f.state, &f.ws, &query, &disabled, 0, None)
            .unwrap()
            .is_none());

        // 7. Changing the file invalidates its old index before reindexing.
        let updated = version(x + 500);
        std::fs::write(f.ws.root.join(&a.path), &updated).unwrap();
        assert!(f.query(TABLE).is_none());

        // 8. Refreshing the index must use the new amount.
        db::index_text(
            &mut db::open(&f.ws.db).unwrap(),
            &a.path,
            &files::hash(&updated),
            &db::local_chunks(&updated, &a.path, 1024),
        )
        .unwrap();
        let r = f.query(TABLE).unwrap();
        assert!(
            r.text.contains(&format!("已知小计 · {} 元", x + y + 500))
                && !r.text.contains(&format!("{x} 元"))
        );

        // 9. A manually excluded member note must never reappear via a full-text read.
        exclude(&f, &member, &person);
        let r = f.query(&query).unwrap();
        assert!(
            r.finish_reason == "no_evidence"
                && r.sources.iter().filter(|hit| hit.evidence).count() == 1
                && r.sources
                    .iter()
                    .all(|hit| hit.document_id.as_ref() != Some(&member.id))
                && !r.text.contains(&employer)
                && !r.text.contains("西园社")
        );

        // 10. Removing the originating project also removes the path.
        library::trash(&f.state.data_dir, &a.id, false).unwrap();
        assert!(f.query(&query).is_none());
        eprintln!("group {seed}: 10/10");
    }
    eprintln!("v3.6 local lookup synthetic scenarios: 100/100");
}
