# 砚台 Inkstone 技术栈与版本演进

**[4.9.6 正式版 · Mac 构建 10360](DELIVERY-v4.9.6.md)** · [用户手册](USER-MANUAL.zh-CN.md) · [开发历程](HISTORY.zh-CN.md) · [工具链版本](../toolchain.json)

## 4.9.5–4.9.6 · 整理、更正与存档

- 桌面与外部入口共用 [内置技能目录](../src/assistant/work/skills.json)。只有带外部说明的内置技能可供外部入口使用。桌面端的[更正记录](../src-tauri/src/work/changes.rs)保留原值与更新结果，发生中断时可重新核对原件。
- [整理撤销](../src-tauri/src/organize/undo.rs)按空间保留最近一批的本机记录。超过 64 MiB 时仅保留本次运行的撤销能力。便携备份排除本机撤销记录。可选的[工作存档](../src-tauri/src/maintenance/portable_work.rs)只写入指定字段，恢复后不执行命令。
- [合成多跳检索测试](../evals/v4.9.6/README.md)检查前十条结果中的文档覆盖和近似编号干扰项。测试不调用外部模型。

## 4.9.4 · 电脑工具与查证

`work/host.rs` 在本机校验对话、授权和停止状态。`work_computer` 连接辅助功能和临时 WebKit 会话。`work/storage.rs` 独立读取磁盘容量。`retrieval/sag2` 负责多跳检索和可选多轮重排。外部工具按连接检查授权，仅提供本地多跳。

## 4.9.1 · 文件视图与书架

EPUB 文件和书架按同一书籍 ID 读取。旧隐藏记录保持不可见，移出书架的新记录仍在文件视图。空间列表按需查询摘要。模型目录报告截断与重复项，正式发布信息使用公开仓库的固定 GitHub API 地址。

## 4.9.0 · 阅读与编辑边界

- `src/document/SideDocument.tsx` 为第二篇文本建立独立的保存队列和版本检查。同文镜像只读。单文件以原生选择器发放的临时令牌授权，独立参考窗口不能调用主窗口业务命令。
- `src-tauri/src/epub.rs` 校验书籍资源并管理本地副本与阅读记录。`src/epub` 重建章节和选段，阅读时不运行书内脚本。
- `src-tauri/src/scoped_writing/agent.rs` 校验模型选择的只读工具。只有已选的资料参与本地查找，用户核对原文后再发送。个人计划保留原事项身份，跨空间操作需再验证来源。

## 4.8.0 · 正文、引用与写入

表格预览、范围与列宽在 `src/rich` 处理。图片批注通过 Canvas 生成 PNG，原生端在 `note_image/occurrence/annotation.rs` 复核版本、原图内容和每个位置。引用解析位于 `content/cardReferences.ts`，旧链接仍可回查。书房助手使用 `scoped_writing` 校验采纳项与目标，模型对比走 `assistant_commands::compare_question`，按每个模型的服务标识复核接收方，复用两路问答队列。

## 4.7.2 · 时间轴与公开网页

甘特图共用 `src/tasks/useTimelinePointer.ts` 处理指针捕获、失焦和释放，日期预览与保存分开，提交时仍核对任务和原文版本。问答在本机用 `preview_public_links` 解析域名。发送后，`src-tauri/src/web_retrieval/direct.rs` 读取公开 HTTPS 资料，`assistant_runtime/direct_links.rs` 核对本轮范围和来源，界面按实际读取结果生成可展开的回执。

## 4.7 · 运行边界和验证

仍使用 React、TypeScript、Vite、Tauri、Rust 和 SQLite。未引入新运行时。语言包和三个面板按需加载，业务层通过类型化命令访问桌面能力。目录写事务负责受管文件最终复核，草稿锁保护恢复副本，网页搜索权限按轮保存并在请求前复核。详见[架构与诊断](ARCHITECTURE-4A.zh-CN.md)及[操作说明](DELIVERY-v4.9.4.md)。

## 4.0 · 比较、草稿与保存

[工作台取材](../src-tauri/src/dossier.rs)在当前空间内读取 1–12 篇保存过的笔记。按行识别预算、支持、异议、既有决定和待办，保留文档 ID、行号、内容摘要与不完整提示。人民币金额沿用[图谱金额解析](../src-tauri/src/graph/notation.rs)，统一为整数分。用户可改选两笔金额，先看原句，再预览 Markdown。独立工作笔记与[决定记录](../src-tauri/src/decisions.rs)分别确认。

## 3.8–3.9 · 分批整理、迁移与接续

| 入口 | 关键代码 | 数据边界 |
| --- | --- | --- |
| 自动整理 | [批次调度](../src-tauri/src/organize/queue.rs) · [写入与撤销](../src-tauri/src/organize/apply.rs) | 估算和变更检查在本机运行。模型请求有范围和次数限制，批次需用户核对 |
| 知识迁移 | [迁移服务](../src-tauri/src/knowledge_transfer.rs) · [真实临时库测试](../src-tauri/src/knowledge_transfer/tests.rs) | 指定类别导出。系统面板选文件，只读预演，重新核对内容摘要与目标后写入。敏感配置和持续授权留在原库 |
| 问答记忆 | [本机查找](../src-tauri/src/assistant_recall.rs) · [输入识别](../src/assistant/memoryIntent.ts) | 已选分支、记忆条目和本轮引用分开。对话背景不能代替原文证据 |
| 本机简报 | [自上次以来](../src/space/Digest.tsx) · [来源影响](../src-tauri/src/source_impacts.rs) | 按空间核对与标记变化，周报草稿留给用户编辑和复制 |

## 早期图谱和源码对照

[领域模板](../src/knowledge/graph/domains.json)供图谱面板和原生回归测试共用。显式保存后，空间本体、主体、来源与事实写入本地 SQLite 目录库。[变更核对](../src-tauri/src/graph/revision.rs)重新定位原句，核验主体与字段，再判断能否沿用裁决。[离线配对评测](../evals/v3.3/README.md)分别检查普通检索、图谱融合和允许本机直答的问答路径。

[v3.3.1 交付背景](DELIVERY-v3.3.1.md)。 从 v2.0.0 到 v2.0.4，`package-lock.json` 与 `src-tauri/Cargo.lock` 里变化的只有 Inkstone 自身的版本号。这期间的问答、日历和设置变化来自应用代码。排查这几版的行为差异，可直接从后文的改动模块入手。

## 3.7.0 · 按需查找与复核

[操作指南](DELIVERY-v3.7.0.md)。本机查询由 local_lookup.rs 识别特定问法，在允许的索引范围查找短项目笔记，按需补查成员资料。受限来源、冲突或不完整值不能作为确定答案。图谱字段对应由 graph/linked.rs 再核验，属性表和图谱共用目录库事务。专题保留核验出处，后台全文取材另行授权。source_impacts.rs 只读检查已保存版本和明确引用。

## 3.5.0 的实现变化

[预览](../src-tauri/src/graph/refresh.rs)按本机空间、版本、授权与来源摘要限制重扫范围。[事务写入](../src-tauri/src/graph/store/patch.rs)在主体、定义及无关记录不变时更新受影响行。图谱保存后重新检查记录和索引，不能证明等价时使用完整事务。提取会话的本机进度与持久图谱分开存储。

## 3.1.0 的实现变化

- 切换文档时核对编辑版本，等待在途正文与问答草稿写入。受管笔记的另存由 Rust 暂存附件，核对清单与内容摘要后再创建新笔记。
- 历史命中通过只读接口预览，继续之前核对目标分支和待写草稿。视频提交按空间核查未决订单，只有明确核实后才能手动解除受理未知的状态。
- 阅读位置按空间和文档身份记录，恢复时核对版本。精确编号比较和修订记录会额外核对原文证据。见[本地评测](../evals/v3.1-rc/README.md)。

## 3.0.0 的实现变化

- 编辑与阅读沿用 Milkdown 和 CodeMirror。可编辑 UTF-8 文本上限 32 MiB。更大的本地文本由 `large_reader.rs` 分页读取，冲突比较见 `src/document/reconcile.ts`。
- `space_inventory.rs` 在跨批汇总前复核资料范围、版本和证据预算。`PropertyQuestions.tsx` 用本地规则解析字段和日期筛选，试问题集由 `TrialSet.tsx` 管理。
- 应用内阿霁与 macOS 原生绘制共用 `src-tauri/native/aji.h` 的色板和像素。正式版修正引用预览的本地化显示。

## 2.21.0 的实现变化

| 功能 | 关键路径与边界 |
| --- | --- |
| 目录和问答 | SQLite 先返回目录，后台核对原文。发送前 Rust 按范围、修订和有效期复核记忆。多模态输入单独确认服务与发送内容。 |
| 长文与切片 | CodeMirror 保留源码变更区间，WebKit 分段呈现长文。试切支持按标题、标识符、段落、长度和自动切分，确认后在事务中更新检索数据。 |
| 属性表 | `src/knowledge/Attributes.tsx` 呈现候选与原句，`src-tauri/src/attributes.rs` 核验来源。实体关联由用户确认，文档内容保持原样。 |
| 任务和同伴 | `src/tasks/tree.ts` 处理层级和清单归属，列表、看板与甘特使用同一任务身份。阿霁在应用与 AppKit 小窗共用像素图。 |

## 2.12.0 的实现变化

| 工作 | 实现与验证 |
| --- | --- |
| 查原文与排除资料 | Rust 在模型前检查请求意图、选篇与排除语义，单独处理逐行匹配。用本机模拟接收端断言请求数和正文，详见[问答流程](QA-PIPELINE.zh-CN.md)。 |
| 白板 | React 冻结选区和预览，board_ask.rs 在提交前核对当前默认服务与模型，文字和图像走独立命令。卡片复用白板撤销栈。 |
| 创作 | 三类列表分开处理错误。studio/works/transfer.rs 通过清单、分卷和标识映射恢复独立副本。 |
| 日程 | React 表单将重复和提醒计入草稿，提醒逐项处理，任务范围与布局解耦，月历按天核对可见项和总数。 |
| 设置与同伴 | 向量地址确认改为显式状态。成长与桌面通知分别保存，清空通知时也清理待投递纸签。 |

## 2.6.1 到 2.11.0 的实现变化

| 功能 | 机制 | 数据边界 |
| --- | --- | --- |
| 看板与小书房 | React Pointer Events 捕获、命中列检测。桌面同伴使用 AppKit 非激活浮窗 | 文件拖入仍由 Tauri 处理。浮窗只获得摆设和纸签状态 |
| 模型与搜索 | 服务和模型联合标识，分用途筛选，SQLite 查历史消息 | 最近内容和作品记录不自动加入模型请求 |
| 笔记与白板 | Milkdown 编辑命令与 Markdown 源码协作，KaTeX 渲染公式，PDFKit 单页图像与 Vision 识别 | 确认后将识别结果追加至笔记，保留原件 |
| 资料盘点 | 原文行匹配、检索候选和固定篇目清单三种路径 | 批次预算受文档和字数限制，分批确认 |
| 作品 | Rust 保存 ZIP 和版本关系，导入时重建 ID | 校验路径和文件内容，限制包大小，不写入服务认证信息 |
| 重复安排 | 按日历日期推进并按时区换算，SQLite 同一事务生成多条个人任务 | 原行校验后提交，每次均可单独修改。提醒去重记录仅在本机 |

## 一、构建与运行环境

`toolchain.json` 固定 Node.js 24.14.0、npm 11.9.0、Rust 1.99.1 和默认目标 `aarch64-apple-darwin`。Rust 工程采用 2021 edition，桌面应用和命令行工具同属 `src-tauri/Cargo.toml` 声明的工作区。前端由 TypeScript 编译检查、Vite 生成静态资源，桌面端由 Tauri 加载。安装好的 Mac 应用使用系统 WebKit，日常运行无需另开 Node.js 开发服务器。

`src-tauri/tauri.conf.json` 指定应用标识 `local.inkstone.desktop`、系统最低版本 macOS 13.0 和打包资源。v4.9.6 发布源码和 Apple Silicon Mac 磁盘映像。[Homebrew Cask](https://github.com/raistlinsha-plus/homebrew-tap/blob/main/Casks/inkstone.rb) 指向采用 Developer ID 签名、通过 Apple 公证的 DMG，按 SHA-256 校验。Windows 11 x64 仍属工程候选。安装包可用性需按平台分别验证。

以下组件版本取自两份锁文件。前端文件从 `src` 起算，原生模块从 `src-tauri/src` 起算。定位构建入口可看根目录 `package.json` 与 `scripts/desktop.mjs`。

## 二、界面、编辑和内容呈现

| 组件及锁定版本 | 在应用中的职责 | 主要文件 |
| --- | --- | --- |
| React 与 React DOM 19.3.1，TypeScript 5.9.3 | 页面状态、编辑会话、焦点、快捷键和渐进显示 | `App.tsx`、`shell`、`assistant/useAssistant.ts` |
| Tauri Rust 2.12.5，JS API 与 CLI 2.12.4，dialog 2.8.3 | 桌面窗口、前后端命令、事件与系统选取对话框 | `platform/ipc.ts`、`lib.rs`、`src-tauri/capabilities/default.json` |
| CodeMirror view 6.43.15、state 6.7.6、lang-markdown 6.5.2，Milkdown Crepe 与 Kit 7.22.3 | 源码和正文编辑，共享 Markdown，切换时转换选区与光标位置 | `TextEditor.tsx`、`rich/positions.ts`、`rich/markdown.ts` |
| unified 11.0.5、remark-parse 11.0.0、remark-gfm 4.0.1、jsonc-parser 3.3.1 | Markdown 结构、清单、表格和 JSON 操作，结构化切片可交给 Web Worker | `content/blocks.ts`、`parser.worker.ts`、`preview/JsonTree.tsx` |
| Mermaid 11.17.2、markmap-view 0.18.12、ECharts 6.1.0、DOMPurify 3.4.17 | 流程图、脑图、受约束图表与 SVG 导出净化 | `preview/Graph.tsx`、`preview/EditableMindCanvas.tsx`、`preview/chart-runtime.ts`、`preview/svg.ts` |
| FullCalendar React 7.1.3、temporal-polyfill 1.0.1 | 月周视图、日期与时间换算、任务拖放 | `calendar/CalendarBoard.tsx`、`content/calendar.ts`、`tasks/TaskForm.tsx` |

正文和源码依靠文本位置与结构映射切换。特别要保留清单后的任务注释、脑图布局信息和代码示例。遇到“切换视图后标记消失”，先查保存前后源码，再查 `rich/comments.ts` 和 `rich/trackedTasks.ts` 的呈现与往返处理。日历中的时间偏差则要同时检查用户时区、表单输入和 Rust 对时段的校验。

## 三、本机数据与原生能力

- **持久化。** rusqlite 0.41.1 使用内置 SQLite。目录、会话、Wiki、角色、日历和工作区检索库分别管理。SHA-256 内容哈希用于检查文件版本和备份条目。各库的结构版本、写入顺序和失败恢复见[4A 架构](ARCHITECTURE-4A.zh-CN.md)。
- **搜索。** SQLite FTS5、jieba-rs 0.7.4 和 sqlite-vec 0.1.9 支撑全文与向量检索。`db.rs` 的 `merge_candidates` 按排名融合候选，`retrieval.rs` 等模块继续判断是否可作依据。只查关键词可以在本机完成。索引中的向量可清除，人工切片和排除边界需保留。
- **文件。** pulldown-cmark 0.13.6 在 Rust 侧解析 Markdown 结构和链接。zip 9.0.5 与 quick-xml 0.42.0 用于 DOCX 解包和 XML 处理，ZIP 也用于导出与备份。Mac 通过 PDFKit 读取 PDF 文字层，`library/office.rs` 把页或段落转换为笔记并保留原件。扫描页缺少文字层时，不能依靠这条路径取得正文。
- **系统接口。** `src-tauri/build.rs` 在 Mac 构建中编译 Objective-C 模块。图片文字识别使用 Vision，见 `src-tauri/native/media.m` 和 `media/ocr.rs`。Windows 实现在 `windows_media.rs`。日期和时区由 chrono 0.4.45 与 chrono-tz 0.10.4 校验。

## 四、模型服务与传输

### 先确定实际使用的服务

模型由使用者接入。`model_catalog.rs` 分开记录服务连接和模型，支持聊天、向量、重排、生成图片、编辑图片、白板读图和视频生成七种用途。模型引用包含服务 ID 和由完整地址、模型名生成的摘要。保存服务目录时核对配置修订号，后端按服务和地址决定凭据位置。定位某轮模型时还要检查空间规则与本轮选择。

Mac 使用应用私有的 `credentials.json`，按凭据用途或槽位和地址哈希定位，并检查路径与访问权限。旧钥匙串项可显式导入，见 `local_credentials.rs`、`providers.rs` 和 keyring 3.6.3。Windows 路径由 `windows_credentials.rs` 使用当前用户的 DPAPI 保护密钥。便携资料备份排除模型凭据。

### 每种请求会带出什么

| 用途 | 发送内容与边界 |
| --- | --- |
| 聊天与改稿 | OpenAI 兼容的 `chat/completions` 接收消息。按路径可包含问题、对话上下文、所选原文、表达偏好或待改文字。图片文字、已保存描述与视觉问答分开选用，视觉问答另核对 JPEG 预览及目标模型 |
| 向量与重排 | `embeddings` 接收待建索引的分块或查询。Cohere 兼容重排端点接收问题及候选片段，空间搜索单次最多选 24 条并限制每条长度 |
| 候选原句核对 | 用户启用候选原句核对且符合条件时，`candidate_reading.rs` 的 `review` 可向聊天服务另发一次结构化请求。原句最多取 8 段、合计 4,000 字符，还受实际上下文余量约束 |
| 公开网页 | `web_retrieval.rs` 依据联网授权和当前问题规划公开查询，检查后交给 Brave Search，再读取可用网页。禁止公开搜索后，已配置的远程聊天或向量服务仍可能接收相关输入 |
| 图片生成与编辑 | `image_generation.rs` 调用 `images/generations` 或 `images/edits`。编辑会发送确认的参考图，可附遮罩。服务拒绝遮罩时不会自动去掉遮罩重发。AIHubMix 上的 Gemini 图片模型走 `image_generation/chat_image.rs`，读取聊天响应里的内嵌图片，仅支持本地遮罩合成 |
| 白板读图 | `studio.rs` 校验目标地址和模型后，把已预览的 JPEG 与问题交给支持图片输入的聊天接口 |
| 视频生成 | 发送提示词、画幅、时长、模型及可选首帧。创建前保存本地任务，拿到任务号后按原服务查询并下载 MP4 |

应用直接使用 reqwest 0.12.28、rustls 和 Tokio 1.54.1。锁文件中的 reqwest 0.13.5 属于另一条依赖关系。远程聊天与向量地址要求 HTTPS，本机回环允许 HTTP。html5ever 0.39.0 用于网页处理。`request_receipt.rs` 记录调用类别、输入字符数、状态、来源条数及服务实际返回的用量。缺失的 token 统计保持未知。请求回执与会话正文分开保存，不能从回执反推完整提示词。

## 五、从 0.x 到 1.x 的技术变化

早期沿革按 `CHANGELOG.md` 的版本条目整理。本仓库可直接比对的公开源码标签从 v0.6.6 开始。下文按影响数据格式或使用路径的阶段归纳，部分阶段随后续版本合并交付。

| 阶段 | 当时改变了什么，今天从哪里继续查 |
| --- | --- |
| 0.1 至 0.5 | 从 Mac 本机文本编辑、索引与自配模型起步。0.2 至 0.3 加入正文与源码、复制导入及结构化预览。0.4 系列引入日历内容和全文、向量混合检索。0.5 把 Markdown 回答、图表与写回文档连接起来 |
| 0.5.1 至 0.6.6 | 空间成为受管理资料的组织单位。补齐多来源导入、冲突检查、链接修复、完整备份校验和恢复预演。拆出界面、类型化命令和解析 Worker。v0.6.6 已能定位 `library.rs`、`maintenance.rs` 和 `parser.worker.ts` |
| 0.7 系列 | 引入持久会话和角色库，备份格式从 1 扩到 2。0.7.1 保存表达偏好，0.7.2 加入 Wiki、网页检索和会话附件，支持格式 3。0.7.3 增加独立问答，随后引入检索基线、联网诊断、证据选句和同伴动效 |
| 0.8 至 0.9 | 增量 Wiki 审阅、回答来源追溯、离线引导与可回退本机升级进入工作台。对照 v0.8.7 和 v0.9.6，均可见会话库版本 4、Wiki 版本 2。此时 rusqlite 已从 0.7 系列早期的 0.37 升到 0.41.1。0.9 系列细化逐项来源核对、输入法处理、编辑焦点和页边同伴 |
| 1.0 候选至 1.2 测试版 | 引入本地原句核对和授权只读 CLI。清单任务、日历与聊天建立可追溯关联，加入逐回答请求回执，会话库升到版本 5。模型凭据管理转到应用私有配置，编辑器增加独立脑图画布 |
| 1.4 至 1.6 | 图片问答、生成预览与入库分开，1.4.1 调整 Mac 窗口关闭与退出。1.5 加强追问来源核对。1.6 推进 Windows 移植与命令行共用逻辑，新增平台凭据实现 |
| 1.7 至 1.8 | 段落改稿、专题和会议材料有独立操作记录。更新已有简报时，建议、逐条采用、任务改期和撤销分开处理。随后补上来源变化复核、文末取材与阅读进度。1.8.4 统一两个问答入口的单篇直读，1.8.5 增加空间索引覆盖检查 |
| 1.9 至 1.11 | 空间可保存问答要求与检索规则，1.10 加入可调整和回退的手工切片，切片规则可带入格式 4 备份。1.11.1 加入并行会话和模型目录，1.11.2 增加请求诊断与断流恢复，1.11.3 至 1.11.5 完善会议任务恢复、带引文改稿和专题结论复核。可查 `space_rules.rs`、`chunk_manager/portable.rs`、`chat_runs.rs` 与 `chat_transport.rs` |
| 1.12 至 1.16 | 1.12 加入会议跟进与单处图片编辑，1.13 支持 PDF、DOCX 转笔记，1.14 可对照空间试查，1.15 串联起草与配图，1.16 可直接跟踪普通清单行。正文视图隐藏注释，源码保留标记 |
| 1.16.1 至 1.18.1 | 六个阶段合并为构建 10269。重点是区分资料范围、从失败回合返回设置、重复导入复用副本、切片试查、带引文起草、按任务标记回原文和图片后台识别 |

## 六、2.0 系列逐版改动

以下短哈希对应开发分支逐版提交。公开的 v2.0.0 是候选源码，2.0.1 至 2.0.3 是本机增量。正式源码标签 v2.0.4 指向合并提交 `e9215f4`，`src` 和 `src-tauri` 两个目录与 2.0.4 开发提交一致。可运行 `git diff v2.0.0 v2.0.4 -- src src-tauri` 复核两个公开标签间的代码改动。

### 2.0.0 · 10270 · `02544a3`

文档侧栏增加本轮范围预判。`assistant/WritingStart.tsx` 将写作任务放回输入框，`assistant/DraftEvidence.tsx` 帮助检查段落依据。文档库增加导出前的文件清单、单篇备份恢复和分批建索引，清除向量时保留人工边界。周历引入待安排任务。Mac 文字识别增加超时处理，原图和预览可以先使用。

### 2.0.1 · 10271 · `c05e531`

`general_prompt.rs` 为普通对话提供任务要求和明确日期的公历校验。`nearest.rs` 对符合条件的中文排名与最近值问题在本机排序、计算最小绝对差。其中部分国家或地区的陆地面积可核对随包收录的 2023 年数据，见 `src-tauri/data/land-area-2023.tsv` 与 `NOTICE`。其他估值的范围与口径仍需核实。

`providers.rs` 的 `answer_body` 默认请求上限为 4,096 个输出 token。普通对话仅在列入 `supports_direct_qwen` 的 AIHubMix 或 DashScope 地址，并使用 `qwen4-35b-a3b` 或 `qwen4-max` 时，才请求关闭思考并提高到 16,384。带资料回答保留默认值。这里的输出上限与按字符估算的输入预算独立。

`providers/chat_response.rs` 分离思考与正文，处理流式事件和 JSON 返回。特定建连失败可有限重连，已发送后断流则提示核对已收正文。界面新增 `CopyTextButton.tsx`，可复制提问、回答和单个代码块，带来源的 Markdown 留在更多操作中。

### 2.0.2 · 10272 · `f726a3c`

`workbench-layout.css` 统一问答、文档、任务和日历的标题与控件布局。回答操作同行常显，提问操作整组响应悬停与键盘焦点，触屏可直接操作。`ModelServices.tsx` 和 `SettingsModal.tsx` 在同一弹窗切换服务与高级参数，按 Esc 返回服务页后恢复焦点并保留输入。两个保存命令各管自己的表单，另一侧有编辑时会提示先处理。

### 2.0.3 · 10273 · `be3dea3`

月历与周历共用 `calendar/UnscheduledTasks.tsx`。月历日期数字切到对应周，空白处新建全天日程。拖入待安排任务后，月历预填当地 09:00 至 10:00，周历按落点预填。取消不写入，跨月保存成功后才切换到目标月份。项目月历按窗口可用高度布局，文档内嵌月历仍跟随正文。

### 2.0.4 · 10274 · `d48aefe`

`document_reading/passages.rs` 负责长文定位和概览取材，`candidate_reading/knowledge.rs` 处理点名、编号与跨篇覆盖。`evidence_reader/calculation` 新增同单位比较及分次归还核算。前端 `assistant/continueReading.ts` 用当前分支、候选和阅读记录恢复单篇范围，核验版本后交给用户发送。资料选择与证据判断另见[问答技术详解](QA-PIPELINE.zh-CN.md)。

## 七、2.1 至 2.4 · Mac 本机合并交付

| 阶段 | 实现入口 | 数据如何往返 |
| --- | --- | --- |
| 2.1 | `modelDiscovery.ts`、`shell/QuickNote.tsx`、`assistant/NoteClip.tsx`、`assistant_tasks.rs` | 名称推断只给模型用途建议。摘录保存前校验目标版本，正文中的随机标记与本机会话映射分开保存。 |
| 2.2 | `library/NoteTools.tsx`、`content/noteSnapshot.ts`、`note_tools.rs`、`tasks/TaskBoard.tsx` | Markdown 相对链接和附件摘要用于定位引用。脑图保留来源快照，手动确认后更新节点。任务卡复用原有任务行和写入版本检查。 |
| 2.3 | `board/board.ts`、`board/snapshot.ts`、`files.rs`、`content/indexing.ts` | 白板可读文字和布局同存于 Markdown。检索跳过布局块并保留行号。选区文字生成草稿，画面由 Canvas 单独渲染。 |
| 2.4 | `assistant/creationFlow.ts`、`studio.rs`、`studio/video_note.rs`、`companion/MotuanStudy.tsx`、`src-tauri/native/motuan.m` | 工作流模板留在本机 WebView。候选图、视频和任务元数据按空间落盘。插入笔记时独立保存 MP4。桌面同伴用 AppKit 非激活面板。 |

## 八、2.5 至 2.6 · 个人甘特、文档创建与白板

| 使用动作 | 实现入口 | 保持一致的规则 |
| --- | --- | --- |
| 拖划任务计划 | `tasks/TaskTimeline.tsx`、`content/tasksPlan.ts`、`content/tasks.ts`、`tasks/project.ts` | 按本地自然日计算，起止日均计入。顶层 `inkstone-plan:v1` 注释通过 ID 关联任务，保存后重读比对。日历全天事件的排他结束日加一天，原跟进、截止和执行时段单独保留。 |
| 检索任务 | `content/tasks.ts`、`calendar_tasks.rs` | 前后端把有效计划日期投影为可读文本。代码块和引用中的注释示例不加入计划。重复、异常记录需回原文核对。 |
| 指定位置新建 | `library/LibraryMenus.tsx`、`library/CreateEntry.tsx`、`library/SpaceNameDialog.tsx` | 空间切换与内容类型分开。确认标题、目录、格式后提交。脑图和白板写专用后缀，普通文档校验保留名称。 |
| 画流程与复制 | `board/Whiteboard.tsx`、`board/board.ts`、`board/geometry.ts` | 版本 1 Markdown 加 JSON 布局块。可选字段保存形状、文字样式、起止侧、路径、箭头与虚线。复制重新分配 ID，只重建选区内部连线。 |
| 查看与分享画面 | `board/geometry.ts`、`board/snapshot.ts`、`board/BoardDialogs.tsx` | 画布和导出共用端点、路径与标签位置。折线使用有限候选路径绕开卡片。Canvas 只重绘目标子图，PNG 供本机导出，JPEG 经发送确认后供视觉模型使用。 |

[新建与白板操作示例](DELIVERY-v2.6.0.md) · [前一版本的存储与迁移范围](DELIVERY-v2.4.0.md)

## 九、2.6.1 · 个人任务、排期和原位编辑

| 需求 | 实现入口 | 核对点 |
| --- | --- | --- |
| 随手记一件事 | `personal_tasks.rs`、`tasks/personal.ts`、`App.tsx` | 本机目录库 `library/catalog.sqlite3` 的 `personal_tasks_v1` 每行存 UUID 与单条任务内容。保存复用任务解析器，在 SQLite 事务内核对旧内容摘要。前端用 `personal:` 区分来源，无文件路径，不建立文档索引。 |
| 三种进度 | `content/taskProgress.ts`、`content/tasks.ts`、`calendar_tasks.rs`、`tasks/progress.ts` | 勾选框表示已完成。未完成任务用顶层 `inkstone-progress:v1` 注释按 ID 标记进行中，其他为待开始。等回复、跟进日独立。前后端将有效进度投影为可读文字。 |
| 首次排期和排序 | `tasks/TaskTimeline.tsx`、`tasks/timelineOrder.tsx`、`tasks/TaskList.tsx` | 空轨道点击建一天，按拖动两端的较早和较晚日期生成区间。拖行首或按上下键跨组排序，筛选时保留其他行的相对位置。WebView 的 `localStorage` 按空间保存顺序，恢复按日期或名称排序时清除。 |
| 双向改期 | `calendar/CalendarBoard.tsx`、`calendar/ProjectCalendar.tsx`、`content/tasksPlan.ts` | 日历和甘特互传日期。日历中拖动全天计划时核对任务来源摘要、完成状态和标记冲突。写回时把排他结束日减一天，重新使用甘特计划字段。时段、跟进和截止仍独立。 |
| 打开日历 | `App.tsx`、`calendar_commands.rs`、`tasks/personal.ts` | 先切换视图，Tauri 的 `spawn_blocking` 在后台读取。无任务或日历标记的笔记先传元数据，追加任务时才重读并核对摘要。按请求序号忽略过期结果，刷新时复用未变记录。首次打开仍需读取空间。 |
| 日期选择 | `calendar/DateField.tsx` | 同一控件支持本地化月面板、键盘翻月、手输日期时间、最小日期和范围高亮。保留原有日期字段格式。 |
| 原位输入 | `board/Whiteboard.tsx`、`board/whiteboard.css`、`App.tsx` | 隐藏文本撑开当前行和末尾空行，原生 textarea 在同一区域接收选词、换行和撤销。编辑时图形提供焦点提示。白板模式把整篇问答与保存移入文件菜单。 |

[个人任务实操与数据范围](DELIVERY-v2.6.1.md) · [问答取材边界](QA-PIPELINE.zh-CN.md) · [资料迁移](LOCAL-INSTALLATION.md)

## 十、如何复核

`npm ci` 按锁文件安装，`npm run desktop` 启动开发版，`npm run bundle` 生成独立应用。Vite 8.3.5 负责构建，Vitest 4.1.12 与 Testing Library React 16.3.3 用于前端回归。`npm run verify -- --plan` 查看检查计划，`npm run verify` 执行默认检查，涉及工具链、前端、类型、Rust 与 CLI、Worker、构建、原型和文档。

可从 `ModelServices.test.tsx` 核对设置草稿保护，从 `calendar/ProjectCalendar.test.tsx` 检查取消排期和跨月保存，从 `parallel_chat_tests.rs` 检查排队与停止。真实服务、原生输入法、辅助功能及跨机安装需查看各自验收记录。

项目源码采用 Apache-2.0。组件与随包数据有各自许可，分发时按 `LICENSE`、`NOTICE`、`THIRD_PARTY_NOTICES.md` 及 `licenses` 对照实际打包内容核验。

---

[架构与代码索引](ARCHITECTURE-4A.md) · [工具链](../toolchain.json) · [前端依赖](../package-lock.json) · [原生依赖](../src-tauri/Cargo.lock) · [版本变更](../CHANGELOG.md)


### 3.7 实现说明

`local_lookup_follow.rs` 在同一授权范围内按编号进行有限补查。`decisions.rs` 使用本机 SQLite、版本号和原文摘要保存个人决定。旧版本是历史记录。`answerVisual.ts` 从 Markdown 语法树读取表格与步骤，组件只接收有限的文本与引用编号。公式在本机通过 KaTeX 输出 MathML。
