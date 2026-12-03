# RC 文档取证复验

第二份独立题包只有 4 篇新合成资料、4 组双轮会话。7 轮有据，共 8 个必要事实，1 轮需要说明资料不足。出题方在 RC 代码锁定前封存，题面 SHA-256 为 `e76275a37cc9b2294a830d4ae8ca9299b5739eaf4c2f1dd0ee7120b7eb9d4cb7`。首次离线比较中，beta.2（`102bd45`）与第一版 RC 修复（`9e6bd53`）均覆盖 2/8 个事实、2/7 有据轮次取齐，越界为 0/8。第一版 RC 在此前已分析的 24 轮中覆盖 13/29 个事实，beta.2 为 10/29。旧 40 个目标轮次保持 47/53，干扰 2/40，越界 0/40。

在带有同一测试适配器的各版根目录，设 `INKSTONE_RC_GROUNDING_REPORT` 为新的绝对报告路径后，运行以下命令。

```sh
cargo test --offline --locked --manifest-path src-tauri/Cargo.toml --lib evaluation_v086::beta2::offline_rc_followups -- --ignored --exact
```

独立 24 轮的真实本机对照另有专用入口。使用者先在同一台机器启动兼容 Chat Completions 的模型服务，在两个构建中依次执行以下命令。每次换一个新报告路径，两次使用同端口、同模型别名和同服务端采样设置。

```sh
INKSTONE_BETA2_LOOPBACK_PORT=19876 INKSTONE_BETA2_LOOPBACK_MODEL=qwen2.5-1.5b-instruct-local INKSTONE_BETA2_BLIND_REPORT=/absolute/new-local-model-report.json cargo test --offline --locked --manifest-path src-tauri/Cargo.toml --lib evaluation_v086::beta2::loopback -- --ignored --exact
```

该入口把地址固定到 IPv4 回环接口，在临时目录创建合成占位令牌且随进程测试清理，不读取日常设置或凭据。冻结的 24 轮真实答卷使用 beta.2 的盲评脚本和评分规则。模型名称、量化、采样、已完成请求与人工评分须随结果披露。

## 短文档原文补充

只对当前明确选择的单篇短文档回读全文，要求文档身份、版本、引用行和当前范围都通过生产校验。当前问题的独立实词须同时落在原行，并有能区分该行的词。相邻行还须与已选行以同一个明确对象开头。命名条件检查已经明确排除某行时维持排除；草稿和对比请求沿用原限制。该路径返回带行号的相关原文；提示模型逐项核对并指出缺失。

旧冻结保留 47/53，追问 13/13，干扰 2/40，越界 0/40。旧题仍为 27/34 和 9/9。已曝光的 24 轮回归取证为 15/29（14/22 轮所需要点取齐）；其中首轮 10/13，追问 5/16。已曝光的 8 轮回归为 4/8（3/7 轮取齐）。三道应拒答或澄清的题均未附无关原文，两批共 32 轮均无范围越界，新增外部 HTTP 为零。上述两组回归发生在初次测量和漏因分析之后。未加命名条件否决保护的实验曾有 9/40 干扰轮，故未保留。
