# v1.11.1 问答回归题

`questions.json` 包含四组各 12 道的合成问题。首次评阅后，这 48 题用于检查修复。`transfer.json` 增加四组各 4 道的独立题。两组问题均在首次执行各自的测试前记录 SHA-256。每道题同时包含输入、需要时的文档或前七轮对话，以及判分要求。

测试使用隔离文档库。独立问答和文档侧栏分别运行一遍，发往配置好的文本服务。普通问答不给资料，文档题选中该篇，禁用联网搜索。版本事实与部分历史状态查询可由本机完成。每次作答记录结果、耗时和引用位置。题目和答案内容均为虚构数据。连接错误、服务失败、未遵循明确格式、错引和漏答在分母中各计一次失败。

在已授权使用本机配置的开发环境中可执行下列命令。每次为报告指定新路径，防止覆盖上次结果。入口支持 `standalone` 和 `sidebar`，题组支持 `original` 和 `transfer`。

```sh
INKSTONE_QA_ENTRY=standalone \
INKSTONE_QA_SET=transfer \
INKSTONE_QA_REPORT=/tmp/inkstone-transfer-standalone.jsonl \
cargo test --locked --manifest-path src-tauri/Cargo.toml --lib qa1111_release_panel -- --ignored
```
