# Known limitations

**[Inkstone 4.9.6 · Mac build 10360](DELIVERY-v4.9.6.en.md)** · [User guide](USER-MANUAL.en.md) · [Installation](QUICKSTART.en.md) · [Development history](HISTORY.md) · [中文说明](DELIVERY-v4.9.6.md)

工作模式每批最多整理 20 篇已保存的笔记。跨文档归组限同一批次。阅读摘录仅供预览。每空间仅保留最近一批的撤销信息，超过 64 MiB 只能在本次运行中撤销。工作存档未加密，恢复后仅供查阅。仅本机查询支持的目标有限。多目标识别可能有遗漏。停止不能撤回已产生的外部效果。

- **Correcting originals.** Link up to 24 targets per run. Open personal tasks, one-time personal events and individual plain lines in managed Markdown or text notes are eligible. Keep notes within 2 MiB before and after each edit. Verify manual changes or ambiguous matches before continuing.
- **Offline review.** Select up to 10,000 saved text notes in batches of 20. Grouping applies within a batch. PDF and EPUB excerpts are for preview. Only the latest batch in each space can be undone. Undo records above 64 MiB last only for this session.
- **Work archives.** Full backups exclude Work history and personal templates by default. Enable either separately. The 128 MiB Work archive is unencrypted. Restored history is read-only. External jobs, grants, reminders, execution queues and local undo records stay behind.
- **Full access.** A trusted local thread can execute arbitrary shell commands as the current user, including destructive and network actions. Keep it off for untrusted content. The temporary browser uses a fresh session. Some windows lack accessible controls. A receipt does not prove a remote change.
- **Verification.** Two-provider blind evaluations and a full native Accessibility matrix are outstanding. Corrections are limited to linked objects and supported note passages.
- **Work.** Selected excerpts may be sent to the configured provider. Allow automation is per run and limited to the enabled actions. TextEdit support is experimental and requires macOS Accessibility permission. Check action receipts before retrying. Stopping cannot recall prior changes or transmissions. See [Work limits](DELIVERY-v4.9.6.en.md).
- **EPUB.** Use unencrypted, reflowable text books. Reader layout, navigation and illustration support depend on the book. Embedded scripts, online assets and exact fixed layouts are outside this reader. Keep the original file.
- **Two panes.** Edit two texts in one space or consult a read-only snapshot from another. The second view of one file and a detached snapshot are read-only. A snapshot holds up to 4 MiB and stays at the captured revision. Open single file uses manual saves. Check changes made outside Inkstone before closing.
- **Personal planning.** Your own tasks and events work without a space. Document tasks depend on access to their source. A missing or changed source can block a write.
- **Cards and annotations.** Following a source previews changes. Updating a saved quote takes confirmation. The review pass is bounded to 48 references and 10 documents, up to 300,000 characters per document. Local annotation accepts PNG and JPEG up to 8 MB, 8,192 pixels per side and 16 million pixels. Image replacement is atomic per note. A later conflict does not roll back earlier notes.
- **Take action.** One managed space, one to five saved texts, up to 16 evidence lines and eight selected items. Up to four model requests per plan. Saves to one target, with protected undo from recent history. Take action cannot publish decisions or operate other apps. Exact quotes can still support an incorrect interpretation. Check superseding notices and dates.
- **Compare and prompts.** Compare requires two enabled chat models. It sends the question independently and keeps results only while the dialog is open. Cancelling a request cannot guarantee a provider will waive charges. Prompts are stored locally in plain text across spaces, outside exported Markdown.
- **Desktop distribution.** The Mac package targets Apple Silicon on macOS 13 or later. The [Homebrew cask and recommended DMG](QUICKSTART.en.md#install-mac) install the same app, signed with Developer ID and notarized by Apple. Windows is experimental and source only. Keep the previous app and a matching verified backup before upgrading.
- **Link reading.** Paste up to three public HTTPS URLs in the current question. The local preview identifies hosts. On send, those sites can see a request from your device and selected excerpts can reach your model. Direct reading skips redirects, authenticated sessions and JavaScript. A GitHub repository overview can include metadata, a README and top-level entries via api.github.com. Provide the actual files for code review. Keyword web search is a separate service.
- **Task dates.** Moving a Gantt bar changes the plan only. A deadline, a time slot and a follow-up are separate fields. Saving a document task requires a writable, unchanged original. A conflict requires review.
- **Reading and writing.** Check a saved quote against the source after editing it. Desk groups hold references, so removing an original may leave an unavailable item. Global Quick note is an opt-in Mac preview while Inkstone is running. Test shortcut conflicts with your input method. Write from sources accepts one to five notes. Review the passages and destination before sending.
- **Backup and export.** A readable Markdown export, a knowledge transfer package and a full backup have different contents. Verify the ZIP and rehearse a restore before moving machines. Keep copies private.
- **Workbench.** Select 1–12 saved Markdown or text notes. Local extraction recognizes selected labels and patterns. Long or repeated entries can be omitted. Inspect passages before drawing conclusions. Compare two explicit CNY amounts, including 元 and 万元. Other currencies remain quotes. A saved working note can be undone while unchanged. A separately recorded decision remains in place.
- **Organization.** Batches contain up to 20 notes. Sample counts and estimated fees are planning aids. Model assistance can incur provider charges. Inspect identities, amounts, scope and supporting lines before saving. Stopping a batch cannot recall a submitted request.
- **Knowledge transfer.** A package can contain plaintext excerpts and personal decisions. It omits original files, service credentials, memory and standing permissions. Keep it private and use only trusted files. The package size limit is 48 MiB. Transfer depends on matching originals, skips ambiguous copies and preserves conflicting local records. Existing distinct graphs are not merged. Imported topics enter review. Generated comparison snapshots and tracking settings stay behind. Full backup is a separate operation.
- **Memory and briefings.** Previously selected replies are background. Verify factual claims in current sources. Auto-resume can miss a relevant task or suggest an unwanted one. Check the preview. Excluding memory cards for a turn still saves the chat. A briefing covers checked materials only. Watch terms can miss paraphrases.
- **Evaluation.** The [4.9.6 synthetic tests](../evals/v4.9.6/README.md) check evidence coverage in the top ten results. Answer quality requires separate evaluation. Read the [seven-way comparison](../evals/v3.7.2/RESULTS.md) for test conditions. Synthetic examples measure behavior on particular documents and questions. Long-term review effort and time saved on personal collections remain open questions.

## Earlier release notes

The sections below record constraints and test coverage at the versions shown.

## v3.7.0 · Mac build 10324

The [3.7.0 release](DELIVERY-v3.7.0.en.md) requires Apple Silicon and macOS 13 or later. The DMG is ad hoc signed without Apple notarization. Windows support is experimental and source only. Keep the previous app and a matching full library backup. Markdown exports, schema templates and extraction progress cannot restore all graph facts and review decisions.

- Decisions stay in the active managed space. A historical quote or user comment may be out of date. A fixed-scope comparison supports two to five eligible project notes and requires the local lookup rules to allow it.
- Answer cards use supported tables and ordered lists. Scripts and remote HTML widgets are never needed. Formula rendering supports a subset of TeX, and invalid formulas retain their source.
- The six new interface languages use machine-assisted drafts with targeted human edits. Some dynamic notices and companion content retain an existing language. See [localization coverage](../src/locales/README.md).
- The [six-way evaluation](../evals/v3.7/RESULTS.md) uses synthetic notes. Its quality scores are specific to that corpus, model and protocol.

- **Local lookup.** Specific question patterns, short labelled project notes and current indexed text only. Complex questions still need general retrieval or a model. One-time identity choices do not persist links.
- **Topic upgrades.** Review ongoing full-document permissions. To downgrade, restore the old app with its matching pre-upgrade library.
- **Impact review.** Version changes indicate possible work. Unversioned references and later edits that invalidate a write receipt may be absent. Linked undo requires the current graph session and matching revisions within ten minutes.
- **Changed sources.** Preview up to 20 edited graph sources at once. Local rules can miss model-generated or custom facts. A review can carry over only when a unique quote, field meaning and endpoint identities still match. Missing IDs can require a new decision. Review lost values and cross-note links before saving. Inaccessible, truncated or unreadable notes, overlong lines and notes exceeding 1,000 facts can be skipped. Saving rechecks permissions, versions and evidence. When the graph structure, ordering and unrelated facts are unchanged, the transaction can replace just the affected source facts. Other cases use a full save. A failed comparison rolls back the partial write and retries a full save. Verify locked table cells separately. [Practice with a changed budget](KNOWLEDGE.en.md)
- **Offline example.** A graph with no facts offers two built-in questions over fictional notes. Their shared identity has already been verified for this exercise. Results do not measure answer quality on real notes or models. Suggested questions require suitable reviewed facts. If there is no suggestion, save and try **Ask graph** with an explicit entity and field.
- **Mapping.** Preview up to 50 notes per batch. Only locked extracted values that can be matched to the current source are eligible. Check exclusions, aliases, dates and units. There is no automatic unit conversion, identity merge or approval. Adding to review still requires confirmation and a graph save. Remembered mappings are local to the space and may need rechecking after a field changes.
- **Namesakes.** One-question selection is available for supported ambiguous queries with at most eight matching candidates and verified context. It does not fix missing links, conflicts or incomplete totals. Space Q&A requires a saved opt-in and an eligible latest whole-space reply. The selection never merges records. The temporary result leaves chat history unchanged. A changed turn, graph or source can invalidate the choice.
- **Edits and recovery.** [Resume](DELIVERY-v3.4.0.en.md) covers interrupted local batches and recoverable results of model requests. A single local note can be retried directly. Missing access, source changes or a version mismatch can block reuse. Verify uncertain delivery with the provider before authorizing another request. Clearing progress discards unsaved batch results.
- **Scope and privacy.** The local graph uses supported question patterns over verified sources. Totals cover only the included records. Ordinary retrieval and model extraction can still send text to a configured provider and incur charges even when graph use in chat is off. The platform and signing limits below also apply to this build.

## v3.3.1 · release build 10311

- The [Mac release](DELIVERY-v3.3.1.en.md) requires Apple Silicon and macOS 13 or later. It has an ad hoc signature and no Apple notarization. Keep the previous app and a matching full library backup. Windows is experimental and available as source only.
- **Properties** processes up to 200 notes per local batch or 10 with AI assistance. Preview the service, fields and text before confirming. AI assistance sends a separate request per note. Partial excerpts, excluded text and edits can leave gaps. A locked value may outlive its source. Check the current line before unlocking, extracting and confirming it again.
- **Knowledge graph** uses reviewed evidence. Table links do not populate the graph automatically. Check identities, units, effective dates and the scope of any totals. Re-extract edited notes and resolve changes before relying on their facts. Graph model extraction has its own single-note preview.
- **Ask graph** runs locally and accepts a limited set of question patterns. **Use in space Q&A** starts off. Enabling it and saving lets ordinary Q&A use graph evidence. Even with it off, regular retrieval can still send relevant note passages to the configured service. See [properties, graph and Q&A](KNOWLEDGE.en.md).

## v3.3.0 · historical local build 10310

- [Local Apple Silicon build](DELIVERY-v3.3.0.en.md) with an ad hoc signature and no Apple notarization. The public app at the time was 3.1 and lacked this graph. Keep the previous app and its matching full library backup.
- Templates add definitions only. An existing field can have different units or identity rules. Check them before extracting. Automatic review carryover requires a unique matching quote and compatible facts. Changed or repeated lines can require new decisions.
- Confirm relations individually. Use IDs for namesakes and a single effective date for dated totals. A complete total still covers only the records in the graph. Personal judgments and unresolved facts do not count as confirmed values.
- **Ask graph** stays local and handles a limited set of question patterns. Check follow-up wording before querying. With graph use enabled, regular space Q&A can fall back to note search and send selected passages to the configured service. Model extraction has a separate one-note preview.
- The [offline comparison](../evals/v3.3/README.md) uses synthetic notes and simulated approval without external models. Evidence coverage cannot establish generated answer accuracy or real-world review effort.

## v3.2.0 · historical local build 10304

- [3.2 was distributed locally](DELIVERY-v3.2.0.en.md). The public 3.1 app at the time lacked the graph. Keep a full library backup before upgrading or rolling back.
- A graph can hold up to 1,000 sources, 20,000 entities and 100,000 facts within 48 MiB per space. Saved Markdown and TXT notes qualify. Excluded chunks, long lines, excerpts and changed sources can leave gaps.
- Check namesakes, relation direction, dates and units. Totals cover reviewed graph records only. The [regression](../src-tauri/src/graph/query/tests.rs) simulates approval on known synthetic notes. It cannot establish accuracy on new data.
- **Ask graph** stays local. Model extraction sends one confirmed preview and its schema. Regular space Q&A can send retrieved text to the configured provider. Disabling graph use leaves the original notes eligible for ordinary search.

## v3.1.0 · build 10299

- [Apple Silicon release](DELIVERY-v3.1.0.en.md) with an ad hoc signature. No Developer ID or Apple notarization. Keep a separate backup and the previous app. Windows remains experimental.
- Reading positions are local. Attachment copying is limited to 1,024 files and 100 MiB per managed note. Video order matching is local to one space and installation.
- The offline exercise uses fictional notices. The retrieval report measures evidence selection on synthetic notes. Independent model evaluation and a two-week user trial remain outstanding.

> [3.0 features and limits](DELIVERY-v3.0.0.en.md) · Resume recent work, check answers across batches, edit 32 MiB files, review maps, reschedule recurring plans and build a storyboard. Earlier milestones follow.

## v3.0.0 · build 10294

- The Apple Silicon DMG is ad hoc signed. It has no Developer ID signature or Apple notarization and macOS may block it. Windows is experimental and ships as source only.
- Edit text up to 32 MiB per note. Eligible local text up to 100 MiB can be read in pages. File size, index coverage and the model context window are separate limits.
- Video requires a compatible provider. The live trial returned an authentication error. Check prior requests and charges before retrying.

## v2.21.0 release history

- **Distribution.** The [stable release](https://github.com/raistlinsha-plus/inkstone/releases/tag/v2.21.0) includes source and a checksum. The [Apple Silicon Mac preview](https://github.com/raistlinsha-plus/inkstone/releases/tag/v2.21.0-macos-preview.1) requires macOS 13 or later, uses ad hoc signing and has no Developer ID signature or Apple notarization. macOS may block launch. No Windows installer is published.
- **Memory.** Temporary chats skip saved preferences but still use the configured provider. Forgetting a card cannot remove copies already sent, exported or backed up.
- **Documents.** UTF-8 editing supports up to 10 MiB per file. Large notes use segmented previews, with full reads for saving and recovery. Extraction reads the beginning of eligible Markdown and TXT files, at most about 48,000 characters locally and potentially less with a model. Check partial reads before treating a field as missing.
- **Relations and tasks.** Links are confirmed by the user. Explore one hop at a time. Bulk changes spanning source documents require a personal copy. [Guide and limits](DELIVERY-v2.21.0.en.md)

## v2.0.4 release history

Space overviews can sample notes. Exact record lookup requires current indexed passages. Keyword-only search may miss paraphrases. Inspect the original citations before relying on a comparison. The Apple Silicon test DMG is separate, ad hoc signed and unnotarized. Windows remains experimental. The [Windows Server smoke test](https://github.com/raistlinsha-plus/inkstone/actions/runs/49108742597) installed the app but timed out waiting for WebView2 to display it. No Windows installer is published. [Verification details](DELIVERY-v2.0.4.en.md)

## v2.0.0 candidate

The first 48-question run scored 42/48 in standalone chat and 43/48 in the sidebar. Check details and source dates before sharing a draft. Two text-to-image requests disconnected and the remaining eight were skipped. Eight of ten separate reference edits returned images. Check your provider's request history before retrying to avoid paying twice. The ad hoc Mac preview is unnotarized. Windows remains an engineering candidate. [2.0 release notes](DELIVERY-v2.0.0.en.md)

## v1.18.1 cumulative build

The Apple Silicon preview is ad hoc signed and has no Apple notarization. Windows 11 x64 remains an engineering candidate. A Mac PDF needs a text layer for text extraction. Model and image responses depend on the configured provider. Check source dates, quoted passages and the edited region of a picture before using the result. [Test coverage](DELIVERY-v1.18.1.en.md)

## Local v1.16.0 build

A new 48-question set scored 36/48 in standalone chat and 38/48 in the sidebar on first attempt. Check statements about missing information against the cited line. First-attempt chat accuracy, image delivery and the quality of edits still depend on the configured services. The image-edit benchmark used flat geometric shapes. Region protection preserved more reference detail than the raw model outputs. Text, faces and real objects still need separate evaluation. The two-space test uses synthetic inventory data. The PDF reader on Mac extracts an existing text layer. Scans still need OCR and Windows currently lacks a PDF extractor. The DOCX importer reads the main text and table paragraphs. Keep the original for layout, footnotes, comments and embedded pictures. Windows was not tested on a physical installation in this cycle. [Measurements and coverage](DELIVERY-v1.16.0.md)

## Local v1.12.2 candidate

Chat quality varies with the question, the entry point and the configured model. A selected document can still produce an incomplete answer even when its citations contain the needed fact. Image edit requests can fail before a candidate arrives. [Candidate evaluation](DELIVERY-v1.12.2.md) · [Knowledge-base tests](../evals/v1.12.2/KNOWLEDGE.zh-CN.md)

## v1.11.3 chat and meeting materials

On the same 48 new questions, standalone chat passed 36 first attempts and the document sidebar passed 29. Standalone chat had three connection failures and nine content or routing errors. The sidebar had four connection failures and fifteen content or routing errors. Revisions can lose an earlier requirement, and document answers can miss facts when multiple subjects are involved. Check the source passages and the requested format before using an answer. [Release evaluation](DELIVERY-v1.11.3.en.md)

A stream may fail before the first word or after part of an answer. Text already received stays in the conversation. Retry manually when appropriate. The provider may have processed the first request. Meeting tasks can also need a retry. Check the quotes, duration and recipients before saving an agenda or invitation.

## Revising drafts and briefs

Drafts and excerpts are local records. A draft can include unsent instructions and editable text in a portable backup. Keep backups private. Generated revisions can omit audience details. Check recipients, actions and deadlines before using a draft.

Only applied changes with retained, verifiable receipts can be traced. A note edited by hand may require manual comparison. A sent excerpt is evidence of a request, never proof of understanding. A sentence too long to fit may need to be split in the original. After a connection loss, check for a possible charge before retrying. [Examples and boundaries](DELIVERY-v1.8.3.en.md)

## Earlier results

Version 1.4 supports one library image in a general chat turn. Vision sends a confirmed JPEG preview. Generation requires an image-capable provider returning inline image data. [Image workflows in v1.4](DELIVERY-v1.4.0.en.md)

## Document Q&A

In v1.6 a follow-up can still miss an available answer when it switches to another event or asks for an equipment return point documented in another note. Name the event or item, check the selected sources and open the cited lines. In a separate test with two selected notes, the model answered both turns and identified a missing fee. This single conversation has limited coverage. [v1.6 evaluation and sample sizes](DELIVERY-v1.6.0.en.md)

In general writing, changing the recipient can lose an original participant’s action. In the tested handoff, the model kept the changed time and badge distribution but omitted speaker check-in. Review the actors, dates and actions before sending a revision.

### v1.5 results

Version 1.5 improves Chinese follow-ups about a single selected note. A pronoun may still refer to several people or places, and a question with several conditions may receive an incomplete answer. If that happens, name the subject, ask for the missing item and check the cited lines. English questions, comparisons across multiple documents and long tables need their own evaluations. [How to ask a follow-up](USER-MANUAL.en.md#ask-a-follow-up-about-your-notes)

An independent AI grader reviewed eight anonymized turns from four two-turn conversations against the synthetic Chinese notes and the passages actually cited. All four first answers were fully correct. Of the four follow-ups, one was fully correct, one was partially correct and two incorrectly declined to answer. Six turns reached the configured model and two stopped locally. These eight turns give a small-sample result of five fully correct answers. Human grading remains pending.

After a fix, the two previously missed follow-ups were retried with their original first turns restored. The answers cited all three available facts and identified the absent price. One also repeated an irrelevant fact from the first turn. The final change asking the model to stay on the current question received offline regression testing. The retries concern known cases and are reported separately from the blind score. Offline evidence coverage measures which source passages reach the answer model. [Evaluation details](DELIVERY-v1.5.0.en.md)

### Earlier baseline

In the frozen offline keyword replay, version 1.4.0 supplied 21 of 53 annotated answer points to the final context, including 2 of 13 follow-up points. RC.4 supplied 15 of 53. These counts measure the evidence available to the model. A scored live-model comparison on version 1.4.0 and an independent human review of its answers and citations are still pending. Follow citations to check dates, units and who or what a statement describes. [Beta evaluation](DELIVERY-v1.2.0-beta.1.en.md) · [Frozen replay](../evals/v1.0/rc5/README.md)

## Platform, language and tasks

The v1.5 Windows engineering workflow covers an x64 build, per-user installation and reopening a note. This build was developed on macOS. Installation and startup on Windows still require native verification. [Windows engineering scope (Chinese)](WINDOWS-ENGINEERING.zh-CN.md)

The public v1.7.0 source release targets macOS 13 or later on Apple Silicon. The separately distributed test DMG contains an ad hoc signed app with no Developer ID signature or Apple notarization. macOS may block first launch. Acceptance on a clean Mac remains pending. [Test DMG](https://github.com/raistlinsha-plus/inkstone/releases/tag/v1.7.0-macos-preview.1) · [Apple’s guide to security alerts](https://support.apple.com/en-us/102445) Native tests verified AppKit marked-text input and recovery after saving a conflicting document as a copy. System input-method candidate windows, manual VoiceOver use and long writing sessions still need testing. [Distribution procedure](MACOS_RELEASE.md) · [Public releases](https://github.com/raistlinsha-plus/inkstone/releases)

At this milestone the interface and the first companion season supported English and Simplified Chinese. System dialogs, older messages and provider errors can follow their original language. Independent cross-language retrieval measurements remain pending. Tasks live in managed Markdown notes. An undated task appears in Tasks; a due date, follow-up date or scheduled work session gives it a place in Calendar. [User manual](USER-MANUAL.en.md)

## Images and mind maps

Opting in to image analysis sends a preview and your question to the configured model. While the app is open, you can switch images and resume a pending result. Save it before quitting to keep it in the searchable image record. GIF and HEIF sequences use their primary or static preview. Supported mind maps use hierarchical layout with optional manual positions. Dragging into empty space stores branch offsets in file comments. Inkstone reads those offsets when the map is reopened. Other Mermaid or Markdown viewers can use their own layout. Edit prose-rich Markdown branches in source view. Mermaid maps with unsupported decorations use Mermaid’s own layout and retain source editing. [User manual](USER-MANUAL.en.md)

## Sources, storage and review

RAG reports document recall, evidence availability, citation/answer review and chart semantics separately. The synthetic cases are authored by the same development agent and are not independent user research. A high recall or rerank score does not establish answer correctness. Keyword evidence remains conservative for paraphrases. Vector-only is an evaluation baseline rather than a user-facing mode; it cannot bypass the BM25 evidence policy. API compatibility and provider billing vary. Missing usage/cost data stays unknown.

The app validates constrained chart data and source identity/hash. Answer checks flag selected numeric, date, unit and negation issues; any other claim still needs source review. An insufficient context budget can skip an oversized source intact to avoid sending a clipped table or negative condition.

The document sidebar supports one space or one document. Standalone chat can select one managed space and up to five documents from it, plus up to five local text attachments per turn. An attachment is a UTF-8 TXT, Markdown, JSON or MMD file up to 2 MiB. A conversation retains up to 12 attachment copies, and the assistant database caps attachment text at 32 MiB across conversations. Long files and entire spaces may only be represented by selected passages. Imported standalone images have local OCR. You can submit a preview to your configured vision model from the image viewer. PDF and DOCX import, background bidirectional sync, multi-user collaboration and cross-space document moves remain future scope.

Wiki compilation is limited to ready documents explicitly authorized in one managed space, with per-batch and daily call limits. Changed source versions can invalidate Wiki summaries or references. Old generated Wiki pages without input provenance need to be rebuilt during the candidate upgrade. Automatic web search needs a separate Brave Search key and reads a bounded number of directly accessible public HTTPS pages. Search abstracts are used for discovery, while citations require retrieved page text. Dynamic or authenticated sites, redirects and unsupported formats may be skipped. [Evaluation and live-service status](../evals/v0.8.6/README.md) · [Wiki and web scope](DELIVERY-v0.7.2.md)

Motuan, Yanzhou and Zhiwei are optional pixel companions in the editor margin. They support docking, compact bookmarks, work milestones, locally animated poses and reduced motion. Stories and CGs open in the companion workspace. A separate macOS desktop overlay remains future scope. A five-day observation of distraction and placement during ordinary writing is pending. [v0.9.6 companion behavior](DELIVERY-v0.9.6.md) Experience cards are not paginated, and timezone changes after a nonempty experience ledger are not supported.

Earlier retrieval evaluations are documented in the [v0.6.6 results](../evals/v0.6.6/RESULTS.md). Binary distribution requires completing the remaining upstream license-text review and macOS distribution checks. [Third-party notices](../THIRD_PARTY_NOTICES.md) · [Roadmap](ROADMAP.md)

## Earlier answer-quality evaluations

In RC.4, both a complete note and a note with missing evidence were used to test each of 20 questions. A blind AI review accepted both answers for 5 of the 20 pairs. Overall, 15 of the 40 answers passed, unchanged from RC.3. Only 2 of 13 partially supported questions passed in RC.4. Open the citations when asking a follow-up or when one part of a question appears unanswered. A separate 52-question replay passed 6 answers in RC.4 and 1 in RC.3. Human review remains pending. [RC.4 results](DELIVERY-v1.0.0-rc.4.md) · [Paired evaluation method](../evals/v1.0/rc4/README.md)

In the final RC.3 independent keyword-mode run, 44 of 46 questions with at least one supported answer received a blanket refusal. An independent AI review marked one of 52 answers fully correct. Human review is pending. The optional passage reader requires explicit opt-in. An exact quotation may still answer a different question. Review the linked passage for its subject, dates and units. [RC.3 evaluation](DELIVERY-v1.0.0-rc.3.md)

The earlier RC.2 development candidate frequently returns insufficient evidence on independently written Chinese questions. In a 52-question keyword-mode run, 49 stopped locally for lack of evidence, one requested clarification, and two reached the chat model. The final offline replay found candidates on all 51 searches, with evidence admitted on two. [RC.2 evaluation and release status](DELIVERY-v1.0.0-rc.2.md)
