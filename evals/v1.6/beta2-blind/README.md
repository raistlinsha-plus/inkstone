# v1.6 beta.2 文档问答对照

文中的历史短提交号用于辨识开发批次。公开的 v1.6.0 标签包含本版适配器、冻结题目和评分标准，可用于复跑当前实现。早期批次采用了本地开发检出。

基线生产代码为 `fe7e93a`。独立题目与评分规则先封存于 `a599cdc`，基线适配器提交为 `4563f2a`，检索候选为 `102bd45`。两个构建均使用关键词模式和同一套 12 组双轮会话。每组在隔离临时空间中运行，依次提交两轮，记录授权文档、原文和答复。题面含 16 篇合成文档、29 项必要事实、22 个有据轮次以及 2 个应拒答或澄清的轮次。

## 取证结果

| 离线指标 | 基线 | beta.2 |
| --- | ---: | ---: |
| 旧冻结 40 个目标轮次，进入最终上下文的必要事实 | 39/53 | 47/53 |
| 其中部分可答轮次 | 9/13 | 12/13 |
| 其中完全可答轮次 | 30/40 | 35/40 |
| 其中双轮追问 | 13/13 | 13/13 |
| 最终上下文出现带标签干扰 / 越出范围的轮次 | 4/40，0/40 | 2/40，0/40 |
| 首个漏失位置，筛选 / 组装上下文 | 7，7 | 4，2 |
| 旧 40 题，完整取证轮次 / 覆盖事实 | 27/34，38/48 | 27/34，38/48 |
| 旧 12 题，完整取证轮次 / 覆盖事实 | 9/9，11/11 | 9/9，11/11 |
| 首次运行独立 24 轮，完整取证轮次 / 覆盖事实 | 10/22，10/29 | 10/22，10/29 |
| 独立题首轮 / 第二轮覆盖事实 | 9/13，1/16 | 9/13，1/16 |
| 独立题原句进入 top-8 / 越界轮次 | 28/29，0/24 | 28/29，0/24 |

候选在旧冻结题恢复了八个事实；新题首次运行未见增益。19 项漏失中，18 项已经进入前八候选，1 项未召回。离线入口调用生产关键词检索、追问范围校验和最终上下文组装，记录的助手消息正文为空。因而后续轮次能继承问题和被引用的原文，无法复现真实模型此前答了什么。两版均有一次本地澄清，均使用 0 次 HTTP。这些数字衡量原文覆盖；答案准确性、错误拒答和引用支持率须用新生成的真实答卷评分。

候选的 64 题预计算向量开发集仍有 49/52 道正例取齐，12 道无目标事实题均未组装上下文。使用 v1.5 的两条已记录首轮回答重放对应追问，两轮的 3/3 必需原文进入上下文，新增 HTTP 为 0。

## 复测

在指定版的仓库根目录准备通常的前端资源与 Rust 编译环境，报告必须使用未占用的绝对路径。先运行无网络检查。

```sh
(cd evals/v1.6/beta2-blind && shasum -a 256 -c SHA256SUMS)
cargo test --offline --locked --manifest-path src-tauri/Cargo.toml --lib evaluation_v086::beta2::sealed_packet -- --exact
INKSTONE_BETA2_BLIND_REPORT=/absolute/new-offline.json cargo test --offline --locked --manifest-path src-tauri/Cargo.toml --lib evaluation_v086::beta2::offline -- --ignored --exact
```

旧冻结题运行 `evaluation_v086::rc4::offline_frozen_packet` 并设置 `INKSTONE_RC4_OFFLINE_REPORT`；用 `evals/v1.0/rc4/report.py summary` 和 `evals/v1.0/rc5/trace.py` 汇总。旧 40 题、12 题分别运行 `evaluation_v086::offline_extended_holdout` 和 `evaluation_v086::offline_grounded_holdout`，加 `--ignored --exact` 并分别设置 `INKSTONE_091_REPORT` 和 `INKSTONE_086_REPORT`。

经单独授权后，分别在基线适配器和候选上运行以下入口。两次使用同一已保存的对话模型配置，仅发送合成资料；每个构建最多 24 次 HTTP 尝试和 20 分钟。记录实际尝试数、未完成轮次、模型与供应商错误。

```sh
INKSTONE_BETA2_BLIND_REPORT=/absolute/new-live.json INKSTONE_BETA2_BLIND_LIVE=1 cargo test --offline --locked --manifest-path src-tauri/Cargo.toml --lib evaluation_v086::beta2::live -- --ignored --exact
python3 evals/v1.6/beta2-blind/blind.py /absolute/baseline-live.json /absolute/candidate-live.json /absolute/new-review-directory
```

每组独立随机交换 A/B，两轮内顺序一致。把 `review.json` 与 `rubric.md` 交给评分方；组织者单独保管 `private-key.json`，等逐项评分定稿后再解盲。脚本验证题集、范围、答卷完整性和聊天配置摘要。首次答卷即使不完整也保留分母并报告原因。曝光后再次开发的结果要另列为回归。
