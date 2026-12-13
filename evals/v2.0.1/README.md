# Inkstone 2.0.1 普通问答回归

这是 Mac 本机构建 10271。复制问题或回答时，鼠标移到消息上，点击下面的复制图标。键盘可以用 Tab 聚焦，触屏直接点按。对勾表示成功。生成中只能复制已收到的部分。单独复制代码会去掉围栏。需要附带资料时选择「更多回答操作 → 复制 Markdown 与来源」。

## 模型与联网

在已适配的 AIHubMix 和 DashScope 端点，Qwen4 35B A3B 和 Qwen4 Max 的普通问答使用直接回答模式，生成上限为 16,384 token。上限可能增加长回答的费用。网页判断同样请求直接输出。此次实测使用 Qwen4 35B A3B，未对其他服务做同等实测。带文档、图片或网页证据的回答保留原模型参数。未知兼容端点不会收到额外的思考参数。不会自动切换服务。

明确要求联网或需要时效核验的请求，仍需网页证据。一般比较、排名、行程可直接生成。日历只核算公历日期与星期，不能核实班次、票价或营业时间。提问涉及未选定的私人材料时，仍需提供材料。

仅在符合条件的中文降序排名和最近值匹配中，程序会把模型整理的两组数值在本机进行定点运算。表格给出对象数、候选数、统一单位及绝对差，并列最小值一并展示。对未指定日期和数值的国家陆地面积匹配题，地名与单位匹配时用 † 标注本机收录的[世界银行 2023 年陆地面积](https://data.worldbank.org/indicator/AG.LND.TOTL.K2)，来源为 FAOSTAT，许可为 CC BY 4.0。数据覆盖 215 个国家和地区，未提供省级数据。模型可能遗漏项目、抄错数据或混用统计口径。需要正式使用时请提供权威数据并复核范围。

## 复测

默认自动化测试使用模拟服务。真实评测显式调用已配置模型，可能产生费用。测试数据写入临时会话，不修改用户会话。在仓库根目录运行以下命令，报告路径须不存在。

```sh
mkdir -p artifacts
INKSTONE_QA_SET=v201 INKSTONE_QA_ENTRY=standalone \
INKSTONE_QA_REPORT="$PWD/artifacts/v201-repeat.jsonl" RUST_MIN_STACK=33554432 \
cargo test --locked --manifest-path src-tauri/Cargo.toml --lib qa1113_release_panel -- --ignored --nocapture
```

[六道合成题](questions.json)包含行程、作品比较、数值排序、上下文修改、简述和明确离线要求。逐项检查 finish、首字耗时、请求次数和实际正文，按 expect 人工复核。收到 stop 不能证明事实正确。另可选用 v200 题集及 INKSTONE_QA_ONLY 筛选 general-01 到 general-12。真实对话和上游原始返回不包含在题集中。

## 设计参考

- [Cherry Studio 的请求参数顺序](https://github.com/CherryHQ/cherry-studio/blob/17311fd30c165acdfb4aac585046849e0f77e1e8/docs/dev/references/ai/params-pipeline.md#L257-L285)与[系统提示组装](https://github.com/CherryHQ/cherry-studio/blob/17311fd30c165acdfb4aac585046849e0f77e1e8/src/main/ai/runtime/aiSdk/params/assembleSystemPrompt.ts#L34-L76)。
- [DeepSeek Harness 服务适配](https://github.com/deepseek-ai/deepseek-harness/blob/bb6cdc38265d7e445b9ae6e18ff025cc918a9b87/docs/user/guide/providers.zh.md#L134-L198)与[流式回答处理](https://github.com/deepseek-ai/deepseek-harness/blob/bb6cdc38265d7e445b9ae6e18ff025cc918a9b87/packages/llm/llm-deepseek/README.zh.md#L54-L63)。
- [阿里云模型服务的思考和长度参数](https://docs.modelstudio.console.alibabacloud.com/en/model-studio/qwen-api-via-openai-chat-completions)。

本次在现有 Rust 和 React 实现中独立编写，没有引入上述客户端的源代码或依赖。
