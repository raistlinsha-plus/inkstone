# 图谱离线配对回归

在仓库根目录运行以下命令。测试默认跳过，显式执行时创建临时资料库，结束后清理，无需模型密钥。

```sh
cd src-tauri
cargo test --locked --lib graph::eval33 -- --ignored --nocapture --test-threads=1
```

## 冻结输入

- 旧集沿用 `evals/v3.1-rc/local.json`，100 篇活动记录，32 道可回答题、92 条必要原文，另有 8 道无答案题。
- 新集 `new.json` 含 40 篇项目、20 篇决策、20 篇文献、20 篇观点。每组 8 道题，覆盖项目编号与日期、决策、研究、按片区汇总和资料缺证。32 道可回答题共需 162 条原文，其中 120 条来自汇总题。除了原文条数，还要看逐题、逐组结果。
- `schema.json` 随新集冻结，包含项目、决策、研究相关字段和自定义片区。各自的清单在执行前校验 SHA-256，题目与原文在首次执行前已固定。这是开发者编写的合成回归集，结果只能反映这些输入。
- 逐篇真实创建托管文档、分块、建立词法索引、调用本机抽取并保存图谱。统一模拟接受抽取候选，保留抽取异常，未人工补事实、消歧或合并同名主体。只在评分时读取标准值和必需引文。

## 三种路径

同一资料库固定顺序逐题执行。普通问答按全空间、无选区、无其他范围限定的可用条件进行服务级评测。

| 模式 | 图谱开关 | 取证路径 |
| --- | --- | --- |
| plain | 关闭 | 直接执行检索 |
| fusion | 开启 | 直接执行检索，允许图谱参与融合 |
| full | 开启 | 先尝试本机图谱回答，若未返回则走融合检索。澄清和小计独立计数 |

检索使用 `search_inner` 的 hybrid 模式和 `generation_context` 的 6000 预算，未配置外部向量和重排模型。直答按服务实际返回的来源评分。两条路径均未生成模型回答。此处不覆盖用户界面、对话路由前置条件、人工审阅成本和模型首答正确率。

## 判读日志

- `KG33_INPUT` 记录输入摘要、抽取候选数和不完整来源数。
- `KG33_CASE` 记录题号、路径、耗时、返回来源数、必要引文覆盖及直答首行。仅当文档、行范围及引文均匹配时，才算该条命中。出现 `candidate_only=true` 表示原文仅供区分主体。
- `KG33_SUMMARY` 按模式给出总数与分组统计。逐题对照普通检索，`gained_vs_plain` 和 `lost_vs_plain` 分别列出新增或失去全部必要原句覆盖的题号。`gained_quotes_vs_plain` 和 `lost_quotes_vs_plain` 逐条记录新增和丢失的原句，格式为题号与该题从零开始的引文序号。图谱参与融合只说明有候选进入排序。
- `all_evidence`、`quotes` 沿用原始计数，分别反映必要原句均可见的题数和命中的原句数，包含歧义候选。排除候选后看 `non_candidate_complete` 和 `non_candidate_quotes`，这组数据仍包括检索上下文。
- `ambiguous` 统计歧义提示，`candidate_cases` 列出题号。`candidate_sources` 统计实际展示的候选原句，`candidate_quotes` 统计其中命中的必要原句，`candidate_complete` 统计所有必要原句均可核对的歧义题数。用户仍需确认对应主体。
- 仅完整状态的图谱回答计入 `direct`，分别检查直接值 `correct_value` 和直接值连同全部证据 `correct_with_evidence`。缺证题单独记录上下文为空和错误直答次数，空上下文不能推断模型会拒答。
- `sum_us`、`p50_us`、`p95_us` 为这 40 次检索或直答服务调用的合计和最近秩分位数，单位为微秒，排除准备数据及评分。顺序固定且共享缓存，耗时仅供同环境复核。
- `KG33_PENDING` 在三组结束后另做 8 次缺证汇总检查。将每片区首个项目的预算退回待核，其余四笔必须与独立按原文重算的小计和引用一致，待核项不能混入小计或引文。这 8 次不会进入上面的 40 题分母。

## Beta 配对结果

| 资料 | 模式 | 排除候选后齐证题 / 32 | 排除候选后原文 | 另有候选原句命中 | 正确且齐证直答 | 缺证题空上下文 |
| --- | --- | ---: | ---: | ---: | ---: | ---: |
| 旧 | 普通 | 27 | 78 / 92 | 0 | — | 8 / 8 |
| 旧 | 仅融合 | 27 | 78 / 92 | 0 | — | 8 / 8 |
| 旧 | 允许直答 | 32 | 92 / 92 | 0 | 24 / 24 | 8 / 8 |
| 新 | 普通 | 24 | 81 / 162 | 0 | — | 8 / 8 |
| 新 | 仅融合 | 24 | 81 / 162 | 0 | — | 8 / 8 |
| 新 | 允许直答 | 26 | 156 / 162 | 6 | 26 / 26 | 8 / 8 |

仅融合分别为旧集 36 题、新集 32 题带来图谱候选，两套资料的齐证题数均未增加。旧集允许直答时，24 题直接回答，另 8 道更正题取到相关原文。新集的 8 道汇总题全部齐证，其中 5 道汇总题和另 3 道研究题相对普通检索新增了完整证据。

首轮开发时，决策 01、03、05、07 和研究 03、06 收到歧义提示，却看不到普通检索能找到的原文。Beta 将这 6 条原文作为候选展示，6 道题仍待用户区分同名主体。新集 32 道可回答题中，26 道直接回答且证据齐全，另 6 道能核对候选原句。计入候选后原句可见度为 162 / 162。

两条图谱路径都保留了普通检索已齐证的全部题目，每道题的命中原句数也不低于普通检索。仅融合时，旧集统计 05–08 各有 9 条必要记录，检索上下文只能放入 6 条。两次复核分别有 10 条和 8 条必要原句被等量的其他必要原句替换，逐题仍为 6 / 9。允许直答后这 4 道题均为 9 / 9。

回归检查要求两条图谱路径都不得丢掉普通检索已齐证的题目，也不得降低任何一题命中的原句数。允许直答时还要求逐条保留普通检索命中的必要原句。排除候选后的齐证题数、原文数、正确且齐证直答数和缺证题空上下文仍按表中下限检查。上述 6 道题必须返回歧义提示及匹配原句，图谱答复不得携带确定引用，会话必须标记为 `no_evidence`，候选原句均须标记为 `evidence=false`。任何完整直答返回错误值或缺少必要引文都会报错。

## English summary

The command above runs an opt-in offline comparison on two frozen synthetic collections. Each has 100 notes, 32 answerable questions and eight questions with no recorded answer. The test uses local extraction, simulated approval and three service paths on the same data. It does not call a model or measure generated answer accuracy.

In Beta, fusion alone maintained baseline coverage on both collections. With graph answers enabled, the older collection yielded 24 correct direct answers plus eight cases with retrieved evidence. The new collection yielded 26 correct direct answers backed by 156 required quotes. Six ambiguous cases surfaced six additional matching lines for inspection. They still require disambiguation and earn no answer credit. Neither graph path may reduce the number of required quotes visible for any question. The direct-answer path must also retain every specific baseline match. In the older collection, two runs of fusion alone swapped ten and eight required lines respectively across four aggregate questions, each still covering six of nine lines. Eight separate pending-budget checks require a verified subtotal excluding the unreviewed amount.

## 独立留出与修复后的回归

RC 代码冻结后，独立编写者在未接触实现和旧测试的条件下，按示例语法编写了 `holdout.json`。共 12 篇虚构项目和文献、15 道可答题（36 条必要原句）、3 道缺证题。数据和问题使用独立清单摘要，测试只在评分时使用预期值。

- 首测时普通检索、只融合各有 12/15 道原文齐全。允许直答时 11/15 道齐全，3 道图谱直答的值均对，但仅 1 道同时附齐原句。u09 与 u12 缺少把项目名与属性关联起来的原始标题。
- 修正标题引用、类型前缀、单位和常见问法后，同一题集复测为 15/15 道原文齐全，12 道直答值与原句均通过，另 3 道由普通检索找到原文。三种方式对 3 道缺证题均未提供错误直答。此轮是已知题回归，不能作为独立盲测成绩。
- 全部结果限于模拟核对的合成材料，不代表模型作答质量、真实用户完成率或未经人工核对的提取准确率。
