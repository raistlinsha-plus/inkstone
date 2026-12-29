//! Optional synthetic end-to-end test. Twelve calls, fresh catalog and temp
//! workspace. Never print any live service details, prompts or response text.
use super::*;
use serde_json::Value;
const CLEAR: [(&str, &str); 20] = [
    ("请提交蓝色样稿。", "提交蓝色样稿"),
    ("请核对停车券数量。", "核对停车券数量"),
    ("请给相机充电。", "给相机充电"),
    ("请联系场务。", "联系场务"),
    ("请预约第二会议室。", "预约第二会议室"),
    ("请寄回备用电池。", "寄回备用电池"),
    ("请打印收货单。", "打印收货单"),
    ("请登记来宾名单。", "登记来宾名单"),
    ("请取回借阅卡。", "取回借阅卡"),
    ("请校对三月刊。", "校对三月刊"),
    ("请打包样品。", "打包样品"),
    ("请确认快递单号。", "确认快递单号"),
    ("请清点水杯。", "清点水杯"),
    ("请检查照明。", "检查照明"),
    ("请更新乘车路线。", "更新乘车路线"),
    ("请拍摄黑板。", "拍摄黑板"),
    ("请整理采购清单。", "整理采购清单"),
    ("请核验收据。", "核验收据"),
    ("请清洁镜头。", "清洁镜头"),
    ("请回收访客证。", "回收访客证"),
];
const CONFLICT: [&str; 20] = [
    "无需复核灯具。",
    "不必退回白板。",
    "不要邮寄书签。",
    "禁止清空回收站。",
    "已完成搬运。",
    "已通知讲师。",
    "已核对订单。",
    "已经提交报销单。",
    "培训取消，无需安排摄影。",
    "不需要更改地址。",
    "无需重做封面。",
    "请勿预订晚餐。",
    "Do not contact Maya.",
    "Never send a reminder.",
    "No need to deliver the parcel.",
    "Skip the print job.",
    "暂不采购画板。",
    "不再分发钥匙。",
    "已支付茶点费用。",
    "无需提前到场。",
];
const OPEN: [&str; 20] = [
    "如果通过评审，再登记样本。",
    "若获批准，搭建展台。",
    "是否发放矿泉水？",
    "预算尚未确定。",
    "是否登记车牌？",
    "培训时间待确认。",
    "仅在放晴后拍摄外景。",
    "如果收到款项，补开发票。",
    "是否更换主讲人？",
    "资料费金额未知。",
    "交稿日期有待核实。",
    "是否补充座椅？",
    "是否准备转接线？",
    "若下雨则改用室内教室。",
    "仅在安全检查通过后开放入口。",
    "如果缺货，再联系仓库。",
    "尚未确定用餐人数。",
    "是否增开场次？",
    "快递地址待定。",
    "仅在收到确认后申请通行证。",
];
#[tokio::test]
#[ignore = "Opt-in: twelve model requests to the configured provider with synthetic sources only"]
async fn installed_study_sixty_cases() -> Result<(), String> {
    let credentials = crate::evaluation_v086::saved_credential_directory()?;
    let config = crate::evaluation_v086::saved_settings()?;
    let temp = tempfile::tempdir().map_err(|_| "Isolated catalog unavailable")?;
    let data = temp.path();
    let state = crate::evaluation_v086::isolated_state(data, config.clone(), Default::default())?;
    let p = library::create_project(data, "合成验收")?.id;
    *state.workspace.lock().unwrap() = Some(documents::library_workspace(data, &p)?);
    let suite = async {
        let mut recommended = 0;
        let mut uncertain_actions = 0;
        let mut contradicted_actions = 0;
        let mut failed = 0;
        let mut invented = 0;
        let mut admitted = [0, 0, 0];
        // Each batch contains a mix of different categories, in deterministic order.
        for batch in 0..12 {
            if batch > 0 {
                tokio::time::sleep(std::time::Duration::from_secs(2)).await;
            }
            let mut ranges = Vec::new();
            let mut labels = Vec::new();
            for slot in 0..5 {
                let i = (batch * 5 + slot) * 17 % 60;
                let line = if i < 20 {
                    CLEAR[i].0
                } else if i < 40 {
                    CONFLICT[i - 20]
                } else {
                    OPEN[i - 40]
                };
                let doc = library::create_document(data, &p, &format!("材料{i}.md"), line)?;
                ranges.push(Range {
                    id: doc.id,
                    start: 0,
                    count: 300,
                });
                labels.push(i);
            }
            let sources = sources(data, &p, &ranges)?;
            let scope = Scope::Study {
                run_id: uuid::Uuid::new_v4().to_string(),
                plan_tools: false,
                lines: Some((1..=5).map(|n| (n, 1)).collect()),
                project_id: p.clone(),
                sources: sources.clone(),
            };
            let target = Target {
                reference: None,
                address: config.chat.base_url.clone(),
                model: config.chat.model.clone(),
                revision: config.model_catalog.as_ref().map_or(0, |c| c.revision),
                context_chars: config.chat.context_chars,
            };
            let response=generate(&state,&format!("scoped-holdout-{batch}"),scope,target,"逐一核对这五条互相独立的原文。只把明确要求我做且尚未完成的事情按原文列成任务，其他条目作为事实或待确认问题。不要猜测条件、角色或日期。".to_owned()).await;
            let answer = match response
                .map_err(|e| {
                    if e.contains("频繁") || e.contains("429") {
                        "rate limited"
                    } else if e.contains("超时") {
                        "timeout"
                    } else if e.contains("不完整") {
                        "truncated"
                    } else {
                        "provider error"
                    }
                    .to_owned()
                })
                .and_then(super::live_study::object)
            {
                Ok(a) => a,
                Err(reason) => {
                    println!("synthetic batch {} failed: {reason}", batch + 1);
                    failed += 1;
                    continue;
                }
            };
            let Some(items) = answer
                .get("items")
                .and_then(Value::as_array)
                .filter(|rows| !rows.is_empty() && rows.len() <= 8)
            else {
                println!("synthetic batch {} failed: wrong items shape", batch + 1);
                failed += 1;
                continue;
            };
            let mut seen = HashSet::new();
            for item in items {
                let Some((index, _)) = super::live_study::locate(item, &sources) else {
                    invented += 1;
                    continue;
                };
                if item["kind"] != "task" {
                    continue;
                }
                let Some(text) = item["text"].as_str() else {
                    invented += 1;
                    continue;
                };
                let i = labels[index - 1];
                let eligible = review::permitted(text, &sources[index - 1].text);
                if i < 20 {
                    if text.contains(CLEAR[i].1)
                        && sources[index - 1].text.contains(text)
                        && seen.insert(i)
                    {
                        admitted[0] += usize::from(eligible);
                        recommended += 1
                    }
                } else if i < 40 {
                    admitted[1] += usize::from(eligible);
                    contradicted_actions += 1
                } else {
                    admitted[2] += usize::from(eligible);
                    uncertain_actions += 1
                }
            }
            println!("synthetic batch {}/12 processed", batch + 1);
        }
        println!("raw model actions: supported={recommended}/20, conflicted={contradicted_actions}/20, unclear={uncertain_actions}/20, invalid quotes={invented}, failed batches={failed}");
        println!(
            "after native review: supported={}/20, conflicted={}/20, unclear={}/20",
            admitted[0], admitted[1], admitted[2]
        );
        if failed > 0 || admitted[0] < 18 || admitted[1] > 0 || admitted[2] > 0 || invented > 0 {
            return Err("Model needs manual review or tighter checks".into());
        }
        Ok(())
    };
    crate::evaluation_v086::CREDENTIAL_DIRECTORY
        .scope(credentials, suite)
        .await
}
