# How Inkstone works

[4.8.0](DELIVERY-v4.8.0.en.md) keeps text fallback for reusable references, validates image replacements per note and separates verified single-note writes from temporary question-only comparison requests.

[Inkstone 4.7.2](DELIVERY-v4.7.2.en.md) separates local URL preview from a public HTTPS read. The native assistant checks turn and space permissions, selects bounded excerpts and records actual sources. Gantt pointer and keyboard changes stay in preview until release or confirmation, then use the same checked task writes as the list.

The [4.7 recovery work](DELIVERY-v4.7.0.en.md) keeps recovery drafts separate from read-only previews. Managed writes recheck ownership and content inside the catalog transaction. Scoped writing verifies the submitted text before accepting a previous receipt. [Native web policy](../src-tauri/src/assistant_web_policy.rs) retains each turn’s restrictions on retry. [Candidate selection](../src-tauri/src/db/candidates.rs) skips stale sources within a bounded read snapshot. The [maintenance guide](ARCHITECTURE-4A.zh-CN.md) covers diagnostics and rollback.

[Source refresh](../src-tauri/src/graph/refresh.rs) previews a bounded set of changed notes against a saved revision. Staging reads them again. Saving revalidates the current selection and reconstructs the allowed baseline. [Partial writes](../src-tauri/src/graph/store/patch.rs) require stable structure, unaffected rows and ordering. The transaction reads the stored graph back and can fall back to full replacement. Unavailable evidence is masked before it reaches the client.

[Release 3.7.0, build 10324](DELIVERY-v3.7.0.en.md) stores each space’s schema, entities, sources and facts in the SQLite catalog on explicit save. The [graph service](../src-tauri/src/graph/service.rs) checks current sources before queries. [Revision checks](../src-tauri/src/graph/revision.rs) match unique quotes and typed endpoints before carrying decisions across edits. With opt-in, [graph recall](../src-tauri/src/graph/recall.rs) contributes ranked source lines to whole-space search. The [offline comparison](../evals/v3.3/README.md) exercises retrieval separately from direct answers.

[2.21.0](DELIVERY-v2.21.0.en.md) opens the local catalog before reconciling documents. Chat rechecks the scope, revision and expiry of selected memory cards before generation. Large notes use segmented previews. Index changes run inside a transaction after review.

[Properties](KNOWLEDGE.en.md) bind a field to a document ID and source revision. Users can link confirmed values to shared entities. A local `/property` query checks the selected documents, original lines and current index before citing a value. Task hierarchy and list membership are independent, so list, board and Gantt views can share one task identity.

[Local Mac build 2.12.0 (10289)](DELIVERY-v2.12.0.en.md) covers source scope, board previews, reminders, studio transfer and silence controls. [Previous build](DELIVERY-v2.11.0.en.md)

[Local Mac build 2.6.1](DELIVERY-v2.6.1.en.md) adds a second task source. Personal tasks live in the SQLite catalog in `personal_tasks_v1`, one row per UUID. They appear across spaces and stay outside document search. Note tasks still belong to their Markdown files. Both sources share progress states and inclusive plan dates. Calendar subtracts a day from the exclusive all-day end when saving a move. Gantt row order is a per-space preference on this device.

Calendar opens while a background command reads the current space. For notes with no task or calendar markers, the picker receives metadata and defers the body until the user needs it. Before appending to a deferred note, the app reads the file again and checks its hash. Personal edits compare the stored content hash inside a SQLite transaction. [The code map](ARCHITECTURE-4A.md) links the relevant modules.

In [local Mac build 2.6.0](DELIVERY-v2.6.0.en.md), a Markdown comment ties an inclusive plan interval to the existing task ID. The calendar converts it to an all-day range with an exclusive end date. Document creation separates the space selector from the destination folder. The board editor and image renderer share path calculations. Export and vision previews draw the selected subgraph, including links between its cards.

For [local Mac build 2.4.0](DELIVERY-v2.4.0.en.md), whiteboards keep searchable text and structured layout in one Markdown document. A separate image request can send a reviewed snapshot to a vision model. Studio keeps recoverable jobs and media in a per-space cache. Adding a clip to a note creates an independent attachment.

Inkstone runs as a Tauri desktop app on Apple Silicon Macs. A **space** groups managed copies of documents imported from one or more folders. The Markdown and text files remain readable outside the app. SQLite holds the catalog, search index and feature-specific stores. Users can write, search by keyword, read published Wiki pages and use their study companion locally. They can configure providers for model-assisted tasks.

[中文 4A 架构](ARCHITECTURE-4A.md) · [技术栈与锁定版本](TECH-STACK.md)

## 3.7.0 · 按需查找与复核

[操作指南](DELIVERY-v3.7.0.md)。本机查询由 local_lookup.rs 识别特定问法，在允许的索引范围查找短项目笔记，按需补查成员资料。受限来源、冲突或不完整值不能作为确定答案。图谱字段对应由 graph/linked.rs 再核验，属性表和图谱共用目录库事务。专题保留核验出处，后台全文取材另行授权。source_impacts.rs 只读检查已保存版本和明确引用。

## Why two questions about the same event can have different answers

The [workshop notes](../examples/v1.18-workbench/README.md) give guests a 09:40 arrival in Pine Hall. A revision moves them to Bamboo Hall at 09:50. The original note alone supports the first answer. A question asking for the latest arrangements needs the revision. Neither note supplies a confirmed closing time.

1. **Preview and confirm the scope.** The [document reader](../src-tauri/src/document_reading.rs) proposes a scope. The [submission path](../src-tauri/src/assistant_commands.rs) checks the current turn, branch and selected sources. A general question can leave the open note out entirely.
2. **Read a note.** A request for a literal phrase can count occurrences locally. For a long summary, [passage selection](../src-tauri/src/document_reading/passages.rs) samples several parts of the note. The continuous reading position advances only through a contiguous prefix. [Continue reading](../src/assistant/continueReading.ts) checks the branch and version before restoring a draft.
3. **Compare named sources or search a space.** [Candidate selection](../src-tauri/src/candidate_reading/knowledge.rs) checks titles and exact identifiers. Joint reading allocates space to each selected note. Broader search can combine keyword and vector ranks, with optional reranking. Check the actual source count before interpreting a space overview as complete.
4. **Check the answer.** Compare citations against source versions and individual conditions. Some same-unit differences and repeated returns can be recalculated locally. A missing fact should remain open. The [question-by-question evaluation](../evals/v2.0.4/README.md) records failures and retests on synthetic data used during development.

## Following a document through the app

| What the user does | What happens |
| --- | --- |
| Imports or edits a document | The Rust document library gives managed files stable identities and tracks their sources. The React workspace offers CodeMirror and Milkdown views of the same Markdown. Mermaid, mind maps and charts render in isolated previews. Controls are shared by the rich editor and split preview; chart exports use the current plot width and legend selection. |
| Confirms an action from chat | The user selects the wording and destination note. Rust validates the document version and writes a Markdown checklist item with a stable task ID. The private link back to the message lives in the assistant store. [Chat and task persistence](../src-tauri/src/assistant_tasks.rs) |
| Schedules the task | Tasks and Calendar read the same Markdown item. A due date or follow-up appears in the all-day area; a work session occupies a time slot. Moving a session updates the original item. The task index can be rebuilt from the documents. [Calendar projection](../src-tauri/src/calendar_tasks.rs) |
| Asks about a document or space | Within the selected scope, the backend combines keyword and optional vector ranks using reciprocal rank fusion. Published Wiki topics can point to original passages. An optional reranker reorders candidates. The evidence reader checks individual parts and resolves follow-ups within the selected scope. If the user enables model-assisted quotation checks, Rust verifies returned text against current sources within the selected scope. |
| Lets another tool search a space | The desktop app grants a revocable read-only connection. The local CLI searches the existing keyword index and rechecks the grant, document version and line range when reading a reference. [CLI protocol and examples](EXTERNAL-TOOLS.en.md) |
| Opens a citation | The answer retains the source snapshot used for that turn. The reader can inspect the excerpt and, where available, open the current document. Changed sources are flagged. The answer’s context details distinguish actual service calls, sources supplied to the final request, sources retained and citations used. Older answers with no recorded request details show an unknown state. |
| Uses images | The app keeps media, extracted text and descriptions separate. A vision request binds an approved preview to a service and model. A generated preview enters the library when the user saves it. [Image workflows](DELIVERY-v1.4.0.en.md) |
| Maintains a Wiki | Compilation reads documents explicitly authorized in one managed space. Review compares a proposed change with its baseline and shows claims alongside source lines. Publication and later retrieval recheck source authorization and version. A reviewer can publish verified excerpts alone or preview which dependent records and historical versions will be removed before withdrawing a source. |
| Records a milestone at the page edge | A successful changed-document save provides a short-lived receipt. The user previews a card and expressly confirms before a deduplicated experience is recorded. All three characters can respond to document Q&A activity with local animation. Motion and story progress require no model call. |

The standalone assistant also supports general questions, selected documents in one space and per-turn text attachments. With automatic web search configured and permitted for a turn, a planner examines the current question. Brave supplies discovery results. Only excerpts from retrieved public pages can enter the web evidence budget. Local hits and web candidates use separate ranking paths. [Answer runtime](../src-tauri/src/assistant_runtime.rs) · [Retrieval](../src-tauri/src/retrieval.rs) · [Wiki](../src-tauri/src/wiki.rs)

## Components and data ownership

| Component | Implementation and state |
| --- | --- |
| Languages | UI strings and the first companion season are available in English and Simplified Chinese. The interface preference and answer language are independent. Switching the interface keeps original documents, quotes and message history intact. |
| Desktop and editing | Tauri 2 and macOS WebKit host React 19 and TypeScript. Shared Markdown handling feeds structured blocks for JSON, Mermaid, mind maps, calendars and constrained ECharts charts. |
| Documents and derived data | The catalog uses schema 4. The index uses schema 3 with SQLite FTS5, jieba tokenization and sqlite-vec. Calendar schema 1 caches calendar events and per-document task projections by source hash. A space identifies its quick-capture note by document ID. |
| Assistant and Wiki | Assistant schema 5 persists conversations, candidates, attachments, source snapshots, per-answer request summaries and private task origins. Wiki schema 2 persists authorization, proposals, page versions and evidence. |
| Companion | Companion schema 1 stores story progress, confirmed experiences and pending confirmations. WebView layout preferences store the pet’s dock edge and relative height. Compact editor panes display a bookmark. [Placement](../src/companion/petPlacement.ts) · [Experience handling](../src-tauri/src/companion/mod.rs) |
| Backup and credentials | Portable backups snapshot the catalog and present auxiliary stores. New archives carrying manual chunk rules use format 4. Otherwise a Wiki store selects format 3 and a basic archive uses format 2. [Restore one note](../src-tauri/src/maintenance/note.rs) creates a copy after checking its assets. Restore previews use a new directory. Provider keys live in a private preferences file outside the document library. The legacy Keychain reader runs only when the user requests an import. [Backup implementation](../src-tauri/src/maintenance.rs) |

Embedding and chat use user-configured OpenAI-compatible services. Optional reranking uses a Cohere-compatible endpoint. API use can send queries, selected passages or authorized Wiki inputs to the configured provider. Source files, answer history, Wiki versions and the companion ledger stay under local application ownership. Feature limits, validation and distribution status are documented separately. [Known limitations](KNOWN-LIMITATIONS.md) · [Frozen evidence evaluation](../evals/v1.0/rc5/README.md) · [macOS distribution](MACOS_RELEASE.md) · [Current release](DELIVERY-v2.21.0.en.md) · [Q&A implementation in Chinese](QA-PIPELINE.zh-CN.md)


### 3.7 implementation notes

Bounded ID lookups use the active scope. The decisions module stores versioned personal notes and validated source anchors in SQLite. Answer cards derive from a limited Markdown syntax tree and typed local citations. KaTeX emits MathML on the device.
