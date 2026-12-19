# Inkstone 3.1 RC 1 · Local evidence selection

The first four rows count questions with **all** required quotes in the selected context. Candidate and context counts are individual quotes. Both runs use the same synthetic development set. No model answers were scored. The last four aggregation cases require nine records each, beyond the six-excerpt context. An empty context on an unanswerable question is not a measure of model refusal.

题集有 100 篇合成登记记录、40 个固定问题，每类 8 题。使用本地 BM25、现有证据筛选和 6000 字符预算。下表按“某题所需的每条原句都进入回答上下文”计数。候选列和末列按原句条数计。测试只取证，没有向模型发送问题或私人资料。

| 题型 | 首轮原句齐全 | 修订后原句齐全 | 修订后候选原句 | 修订后进入上下文 |
| --- | ---: | ---: | ---: | ---: |
| 编号 | 7/8 | 7/8 | 16/16 | 14/16 |
| 比较 | 0/8 | 8/8 | 16/16 | 16/16 |
| 统计 | 4/8 | 4/8 | 52/52 | 40/52 |
| 更正 | 2/8 | 8/8 | 8/8 | 8/8 |

无答案题单列。首轮 8/8、修订后 8/8 没有选入上下文。这项结果不能推断模型是否会正确拒答。修订后仍缺原句的题目为 编号-02、统计-05、统计-06、统计-07、统计-08。

首轮比较题能找到原句，但进入上下文的原句为零。复核后增加完整编号、年份、数量单位及同文档同版本更正的校验。两轮使用同一组材料与计分方式。开发者已看过结果，复测属于开发回归。每次最多选六条摘录，后四道统计题各要核对九篇记录。跨篇总数仍应逐批对照原件并核对排除项。换题盲测、同名跨空间干扰、端到端生成与引文核验需要另外进行。

## 本机性能记录

Apple Silicon M1，8 GB 内存，Rust 测试构建，本地合成数据。每档 30 次标题列表读取。500、2000、10000 篇的 P50 分别为 1.19、5.72、16.48 毫秒，P95 分别为 2.57、8.32、20.29 毫秒。

1000 篇、5000 个任务首次刷新耗时 386 毫秒。其余项目各采样 20 次。缓存刷新、单篇保存、重建的 P50 分别为 180、36、284 毫秒，P95 分别为 211、132、347 毫秒。这里计量数据操作，未测量界面绘制。运行中有其他进程，不能直接对比其他环境。

## 恢复范围

升级回执标明来源为 2.0.4、2.12.0、2.21.0 的旧库样本分别含 659、683、688 篇。这些备份由当时执行升级的 2.4.0、2.21.0、3.0.0-beta.1 生成。先核对回执和逐文件摘要，再隔离解包，由 3.1 候选版重建归档、验证和恢复，比较文档身份、非数据库文件与关键数据表。重新解包原件验证回退材料可读。三份样本均无草稿。未直接导入旧 ZIP 或启动旧客户端进行全流程回退，缺少独立的 3.0.0 正式版旧库样本。

## Reproduce locally

From `src-tauri`, run these opt-in local tests. The input and its recorded digest are in [local.json](local.json) and [manifest.json](manifest.json).

```sh
cargo test --locked --lib rc31_local_retrieval -- --ignored --nocapture
cargo test --locked --lib space_catalog_benchmark -- --ignored --nocapture
cargo test --locked --lib thousand_document_task_baseline -- --ignored --nocapture
```
