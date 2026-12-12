# v1.11.3 双入口问答验收

`questions.json` 收录 48 道新题及预先写好的评分标准，包含普通写作与推理、跨轮改稿、文档阅读和事实核对各 12 道。题库只使用合成资料。三个必过题在 `gate` 字段标记，分别核查当前文档摘要、历史版本归属、本机运行版本。首次运行前已生成 SHA-256，可在本目录运行 `shasum -a 256 -c SHA256SUMS` 验证。

两入口均执行桌面发送命令，在独立临时库中经过实际会话选枝、入队、持久化和资料处理。侧栏始终打开一篇文档，普通问题和跨轮题也使用产品的自动模式。独立问答只为阅读和事实题附上指定的测试文档。两个入口均关闭网页搜索，检索选关键词，不启用向量模型。跨轮题用同一段已保存的合成会话做输入。

明确获准调用本机已配置模型时，可在项目根目录运行以下命令。报告路径必须是新文件。设置 `INKSTONE_QA_ENTRY` 为 `standalone` 或 `sidebar`，分别执行。另有四组各三题的独立确认集 `confirmation.json`，在复验前另行封存。设置 `INKSTONE_QA_SET` 为 `confirmation` 可运行这 12 题。设置 `INKSTONE_QA_SET` 为 `original` 或 `transfer` 会调用同一发送命令复测 v1.11.1 的旧 48 题或 16 道迁移题。

```sh
INKSTONE_QA_ENTRY=standalone \
INKSTONE_QA_SET=new \
INKSTONE_QA_REPORT=/tmp/inkstone-new-standalone.jsonl \
cargo test --locked --manifest-path src-tauri/Cargo.toml --lib qa1113_release_panel -- --ignored
```

每题每入口保留第一次结果，记录服务尝试、答复用时、首字耗时（若发生）、可定位引用和回答。评分时隐藏入口，核查完整内容、格式和来源。每个入口的新题通过目标为 44/48，每组目标为 10/12，另行检查三个必过题。连接和服务错误均留在首答分母；主动重试单列。日常 Inkstone 文档、用户对话和密钥都不写入评测产物。

可把六份首答报告、两份确认报告及两份完成修正后对原新题的复跑报告（使用 `repeat` 前缀）按“题组-入口.jsonl”命名后运行 `python3 evals/v1.11.3/blind.py prepare 报告目录`。评阅者只读取 `blind-review.json`，为每条回答写入匿名编号、通过与否及理由。将结果汇总为 `grades.jsonl` 后运行同一脚本的 `score` 子命令，按入口及类别还原统计。
