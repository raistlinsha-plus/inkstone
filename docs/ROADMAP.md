# Inkstone roadmap

**[GitHub release 4.9.6](https://github.com/raistlinsha-plus/inkstone/releases/tag/v4.9.6) · Mac build 10360** · [简体中文](ROADMAP.zh-CN.md) · [Development history](HISTORY.md) · [Changelog](../CHANGELOG.md) · [Earlier plans](#earlier-plans)

The Mac app requires Apple Silicon and macOS 13 or later. The Homebrew cask and GitHub DMG install the same app, signed with Developer ID and notarized by Apple. [Installation](QUICKSTART.en.md) · [4.9.6 guide](DELIVERY-v4.9.6.en.md)

## What is available in 4.9.6

The previous GitHub release was 4.9.4. The table shows where each change entered the product. The [history](HISTORY.md) explains the individual stages.

| Stage | Available now | Boundary to keep in mind |
| --- | --- | --- |
| [4.0.0](DELIVERY-v4.0.0.en.md) · GitHub 10341 | Compare two CNY amounts, inspect opposing evidence and prepare a working note with tasks. [Try it offline](USER-MANUAL.en.md#compare-two-proposals-in-the-workbench). | Up to twelve saved notes in one space. Recording a decision requires its own confirmation. |
| 4.0.1 · Local 10342 | Review individual replacements, choose export contents and keep separate quotations from one note when recording a decision. | The two slots in a budget comparison still require distinct sources. |
| [4.0.2–4.6](DELIVERY-v4.6.0.en.md) · Local 10349 | Recover from a failed quick note action, return to the desk, annotate a passage, organize a desk group, choose a reading palette, review a rewrite and verify a backup. | Global Quick note on Mac and desk groups remain opt-in. Portable Markdown export omits conversations, settings and full history. |
| [4.7.0](DELIVERY-v4.7.0.en.md) · Local 10350 | Compare recovery drafts, check the receipt before retrying a save, keep web restrictions across retries and continue past stale search results. | A changed source can require a new review. Leave a PDF scan without appending its results while local processing finishes. |
| [4.7.1](DELIVERY-v4.7.1.en.md) · Local 10351 | Reschedule in Gantt with the pointer or keyboard. Read up to three supplied public HTTPS links and inspect the sources in chat. | Moving a plan preserves deadlines. Direct reading requires no Brave key. A configured chat model receives selected excerpts and may charge for the response. |
| [4.7.2](DELIVERY-v4.7.2.en.md) · GitHub 10352 | Rename or delete conversations from the list. Edit a question at its original position. View flowcharts with line breaks in labels. | The earlier branch remains available after editing. Mermaid preview continues to block external resources, callbacks and configuration directives. |
| [4.8.0](DELIVERY-v4.8.0.en.md) · GitHub 10353 | Table paste, local image markup, reusable cards, Take action, prompts and model comparison. | Confirm source updates and preview the destination. Each plan writes to one note. |
| [4.9.0](DELIVERY-v4.9.0.en.md) · GitHub 10354 | Read EPUBs, write in two panes, plan across spaces and let the assistant find evidence. | Detached snapshots are read-only. Check proposed evidence and select tasks explicitly. |
| [4.9.1](DELIVERY-v4.9.1.en.md) · GitHub 10355 | Browse space trees, open Bookshelf and select models in batches. | Hiding a book keeps the file. Import a copy to back it up. |
| [4.9.2](DELIVERY-v4.9.2.en.md) · GitHub 10356 | Work runs, scoped access, CLI, MCP and dismissible source notices. | Desktop control is limited to a blank TextEdit window on Mac. |
| [4.9.3](DELIVERY-v4.9.3.en.md) · GitHub 10357 | Search a chosen space, review evidence, correct earlier tasks and events and save templates. | Automation expires with the run. |
| [4.9.4](DELIVERY-v4.9.4.en.md) · GitHub 10358 | Work threads and Mac actions · SAG2 | Computer access is bound to one local thread. |
| [4.9.5](DELIVERY-v4.9.5.en.md) · Local 10359 | Review notes offline and carry selected quotes into Work. | Included in 4.9.6. Wiki drafts require publication. |
| [4.9.6](DELIVERY-v4.9.6.en.md) · GitHub 10360 | Resume a review, update linked plans or paragraphs and optionally back up Work. | Confirm each change. The unencrypted Work archive restores read-only history. |

## Proposed next steps

These are open questions and suggested checks. No delivery dates or future version numbers have been assigned here.

| Question | Next check | Evidence to collect |
| --- | --- | --- |
| Can someone stop writing on one day and resume on another? | Try Mac global capture from several apps with different input methods. Reopen desk groups after renaming or removing a note. | Lost input, wrong focus, stale references and time to resume in multi-day use. |
| Can a reader trust a change after an interruption? | Interrupt a save, open the note in a second window and rehearse recovery from a full backup. Check changed files before undo. | Both versions remain recoverable. Retrying a completed step creates no duplicate task or note. |
| Can readers tell which sources support an answer? | Present changed budgets with conflicting dates and units. Try public pages that are incomplete, inaccessible or contain instructions. Check the permission shown before sending and after a retry. | Wrong comparisons, missing citations and any request outside the approved scope. A list of filenames alone cannot verify implementation details. |
| Can a large collection be reviewed with less repeated work? | Compare ordinary search, on-demand retrieval and prepared topics or graphs on the same unseen material. Review changed quotes and ambiguous names first. | Answer quality, quotation support, missed evidence, requests, initial review time and ongoing maintenance measured separately. |
| Can someone explain why a prior detail appeared? | Check branch changes, corrected or expired memory, temporary chats, single-turn removal and space switches. | Unwanted recall and missed context recorded separately. |
| Can another reader verify exported work? | Open the portable export in another editor, then reimport the document folder. Explore how to show human edits and source revisions alongside a conclusion. | Working links and attachments, accurate item counts and clear limits on what the export can restore. Credentials and permissions stay separate. |

Further checks include screen readers, keyboard-only operation and long labels across the eight interface languages. Distribution work still needs independent device checks. There is no announced date for an Apple-notarized Mac installer or a Windows installer. [Known limitations](KNOWN-LIMITATIONS.md) · [Contributing](../CONTRIBUTING.md)

## What reached 4.0

The entries below preserve earlier release records and proposals. Dates, trial lengths and acceptance criteria describe their original context.

- **3.8.1–3.8.2, included in 3.9.** Preview a larger organization queue and rehearse knowledge transfer in the destination before writing. Keep conflicting local content.
- **3.9–3.9.2.** Find previous discussions, choose how to resume work, inspect memory use and check a local briefing before drafting a weekly update.
- **4.0.** Review selected sources, compare two CNY amounts, inspect arguments for and against, and save a separate working note with tasks. Recording a decision is a separate action.

## Earlier local milestones

- **3.7.1** adds one-turn decision excerpts, source review, citation navigation and keyboard access for formulas. Screen layouts were checked in eight languages. Native speaker review, screen reader testing and review time measurements remain open.
- **3.7.2** adds optional local lookups and visible search details. See the [seven-arm comparison and limits](../evals/v3.7.2/RESULTS.md). Further tests should cover free-form notes, ambiguous IDs and stale evidence.
- **3.7.3–3.8.0** adds relevant memories, manual progress, batch organization, optional model support, local revision checks and undo.

## Earlier 3.x milestones

- [3.3.0](DELIVERY-v3.3.0.en.md) added domain templates, side-by-side review, change previews and follow-ups.
- [3.2.0](DELIVERY-v3.2.0.en.md) introduced space-specific graph definitions, extraction, local queries and optional graph assistance for space Q&A.
- [3.1.0](DELIVERY-v3.1.0.en.md) added offline practice, per-note reading positions, independent attachment copies and history previews.
- [3.0.0](DELIVERY-v3.0.0.en.md) covered returning to recent work, cross-batch answers, 32 MiB editing, map review, recurring plans and storyboards.

## Historical release · 2.21.0 (10292)

[Stable source and checksum](https://github.com/raistlinsha-plus/inkstone/releases/tag/v2.21.0) · [Apple Silicon Mac preview](https://github.com/raistlinsha-plus/inkstone/releases/tag/v2.21.0-macos-preview.1) · [Installation](QUICKSTART.en.md)

[2.21.0](DELIVERY-v2.21.0.en.md) adds scoped memory, 10 MiB editing, configurable chunking, reviewed properties and relations, nested tasks, overlapping lists and Aji. It includes [source checks and transfer](DELIVERY-v2.12.0.en.md) and [project tools](DELIVERY-v2.11.0.en.md). The separate macOS 13+ preview uses ad hoc signing and lacks Apple notarization.

## Original proposal from 2.6.1 to 3.0

The [December 17 proposal in Chinese](ROADMAP-v3.0.zh-CN.md) prioritizes a fix for Mac task drags opening the import dialog, followed by navigation and companion polish. Later milestones cover model selection, Markdown editing, verifiable answers, creative projects, the desktop companion and personal routines. Version numbers, estimates and acceptance targets remain provisional. Shipped builds are listed below.

## Local Mac build · 2.6.1 (10281)

[Personal tasks and Calendar](DELIVERY-v2.6.1.en.md) give errands and note checklists the same three progress states. Click a day in Gantt, drag in either direction, reorder rows or move plans in month and week views. Edit text inside whiteboard shapes and find document actions in the header menu. Personal tasks live in the local catalog. Each space remembers its own Gantt order on this device.

## Local Mac build · 2.6.0 (10280)

[Plan a weekend photo walk](DELIVERY-v2.6.0.en.md) with the two stages delivered together. Phase 2.5 adds personal Gantt bars alongside deadlines, follow-ups and calendar slots. Phase 2.6 separates space management from file creation and adds flowchart templates, adjustable connectors, alignment and selection export. Dense diagrams may need manual routing adjustments. Plans cover personal dates without dependency scheduling.

## Local Mac build · 2.4.0 (10278)

The [four-stage update](DELIVERY-v2.4.0.en.md) connects chat, notes, a whiteboard and a media studio. It also adds a task board and a Mac desktop companion. Video order handling was tested with an isolated service. Live video compatibility remains open.

## Historical release · 2.0.4 (10274)

Inkstone published the [v2.0.4 stable source and checksum](https://github.com/raistlinsha-plus/inkstone/releases/tag/v2.0.4) on 13 December 2026. This release improves answers about documents and spaces. It includes the chat, copy, settings and calendar changes from v2.0.1 through v2.0.3. [Try the two-note demo](https://raistlinsha-plus.github.io/inkstone/?lang=en#qa-demo) · [Release scope and limits](DELIVERY-v2.0.4.en.md)

| Platform | Availability |
| --- | --- |
| Apple Silicon Mac, macOS 13 or later | Build from source or try the separate [test DMG](https://github.com/raistlinsha-plus/inkstone/releases/tag/v2.0.4-macos-preview.1). The app uses ad hoc signing, lacks a Developer ID signature and has not been notarized by Apple. macOS may block first launch. |
| Windows 11 x64 | Experimental source only. No public installer is available. [Engineering checks in Chinese](WINDOWS-ENGINEERING.zh-CN.md) |

### What shipped and what was tested

- **Document questions.** Look up a phrase in one note, compare several notes with separate citations, or search a space by record ID. The trace shows how many notes contributed. An overview can sample a subset. Limiting sources to local notes can still send passages to the configured remote model.
- **Answers and citations.** With the same model and keyword mode on 43 synthetic notes across three isolated spaces, complete answers rose from 4 to 15 out of 16. Two additional boundary cases improved from 0 to 2. A separate set of 10 questions received 6 complete answers on the first run. After fixes, keyword mode scored 9 and hybrid mode scored 10. Only 2 of those 10 hybrid runs requested a query embedding. These development cases cannot predict results on unseen material. [Cases and test method](../evals/v2.0.4/README.md)
- **Automated and local checks.** 610 Rust tests and 750 front-end tests passed. The configuration skipped 54 additional Rust tests. Local checks covered an upgrade, backup and restore rehearsal. The test app was copied and launched in isolation on a development Mac.

### Checks still open

1. **Unseen material.** Test paraphrases, conflicting revisions, missing evidence and comparisons across new documents. Score first answers and the passages supporting each claim separately.
2. **Mac distribution.** Use the same download on a clean Apple Silicon Mac with Gatekeeper enabled. Verify first launch, an existing library upgrade, recovery and rollback. A notarized installer would also require a review of third-party licenses and artwork, Developer ID signing and Apple notarization. [macOS release procedure](MACOS_RELEASE.md)
3. **Windows hardware.** Investigate the WebView2 timeout in the [Windows Server run](https://github.com/raistlinsha-plus/inkstone/actions/runs/49108742597). Separately check installation, Chinese input, saving and reopening a note, upgrades and rollback on Windows 11 x64.

### What remains undecided

The 2.0.4 plan left the next version and its scope open. There is still no committed date for a notarized Mac installer or a Windows installer. The user counts, timelines and acceptance thresholds below belong to earlier proposals.

Use a fictional document you can share when reporting a problem or contributing an independent evaluation. [Contributing](../CONTRIBUTING.md)

## Earlier plans

The archive runs from newer to older releases. Each plan records what the team proposed at that point. Follow the delivery notes for what actually shipped.

### Local Mac builds from v2.0.3 back to v2.0.1

All three builds contributed to v2.0.4. The [changelog in Chinese](../CHANGELOG.md) lists their changes.

- **v2.0.3 (10273)** added navigation from a date to its week and scheduling by dragging an unscheduled task onto the month calendar.
- **v2.0.2 (10272)** aligned the four work areas and kept unsaved settings when switching panes.
- **v2.0.1 (10271)** improved general chat and copying. Separate messages distinguish reasoning in progress, exhausted output budgets and lost connections. [Chat tests in Chinese](../evals/v2.0.1/README.md)

### v2.0.0 public candidate

The candidate introduced source previews beside the composer, draft citation review, export lists and scheduling from the week view. Open questions at the time included answer quality on unfamiliar questions, image service reliability and recovery after an upgrade. [Candidate results and limits](DELIVERY-v2.0.0.en.md)

### After v1.18.1

The public candidate combined six development milestones from v1.16.1 through v1.18.1. The proposed 2.0 checks covered a new user’s first question, source scope, drafts ready to share and upgrades from earlier public releases. [Release coverage](DELIVERY-v1.18.1.en.md) · [Detailed roadmap in Chinese](ROADMAP-v2.0.zh-CN.md)

### Towards 2.0

The local Mac v1.16.0 build combined five milestones starting with v1.12.3. The priorities at the time were first answers to unseen questions, additional source formats, reliable image editing with fresh reference images and trials with first-time users. [Measured outcomes in Chinese](DELIVERY-v1.16.0.md) · [Roadmap to 2.0 in Chinese](ROADMAP-v2.0.zh-CN.md)

### Earlier plan at v1.12.1

The [local delivery record in Chinese](DELIVERY-v1.12.1.md) covers knowledge topics, meeting follow-up and changing a single image. The proposed sequence below changed during development.

- **v1.14.0 proposal.** Trace a missed answer to its source chunk, preview a rule change, compare answers and restore the previous rules.
- **v1.13.0 proposal.** Observe four people following up in the same space across two real meetings at least seven days apart. Ask five new users to configure a model, ask a first question, search and switch between concurrent chats before deciding the defaults for navigation and automatic writes.
- **v1.12.3 proposal.** Check suggestions mistaken for decisions, task retries and image-provider failures. The target was 22 complete, correct first drafts from 24 new meeting transcripts.
- **v1.12.2 proposal.** Address unrelated notes entering sidebar chat, constraints lost during revisions and incomplete multi-part answers. Each entry point had a target of 44 out of 48 new first answers, with at least 10 out of 12 per category.

### v1.11.3 and v1.10.0

v1.11.3 (10257) supported parallel chats, saved-text reading, per-space retrieval settings and preparing meeting materials from notes. Users could open a second chat while the first was generating and then return to check the reply. [Release guide](DELIVERY-v1.11.3.en.md) · [Space management](DELIVERY-v1.10.0.en.md)

On 48 new prompts, standalone chat passed 36 and the sidebar passed 29 on the first run. Both fell short of the target of 44. The team prioritized everyday questions with a document open, multi-turn edits and checking facts against the correct passage. Windows 11 x64 installation, Chinese input and upgrade checks remained open. [Test results in Chinese](../evals/v1.11.3/RESULTS.zh-CN.md)

<a name="planning-history"></a>

### Workspace and image tools from v1.8.3 back to v1.4.0

- **v1.8.3 (10246).** Revision history, review of changed sources and long excerpts became available for briefs, meetings and knowledge topics. [Guide and evaluation](DELIVERY-v1.8.3.en.md) The initial v1.9 proposal was to separate decisions, follow-ups and open questions in meeting notes, then reuse tasks without duplicates or lost edits. The v1.9 cycle later focused on chat and space retrieval. Meeting follow-up appears in the [v1.12.1 delivery record in Chinese](DELIVERY-v1.12.1.md).
- **v1.7.0.** Knowledge topics, passage revisions, the office agent and reference-image editing shipped together. Plans for v1.8 covered updates to related outputs when a source changed and protection for manual edits. Windows still needed native acceptance. [v1.7 release notes](DELIVERY-v1.7.0.en.md)
- **v1.5.0 (10227).** The stable source improved follow-up evidence retrieval and included the Mac window changes from v1.4.1. Windows 11 x64 entered engineering validation. Multi-image comparison was proposed for v1.7. [Follow-up questions](DELIVERY-v1.5.0.en.md)
- **v1.4.0 (10225).** Users could bring project images into chat and preview generated pictures before saving them. Follow-up evidence and independent Mac distribution testing were priorities in this cycle. [Stable release](DELIVERY-v1.4.0.en.md)

### Proposed releases after 1.2

These were proposals from 28 November 2026. See the [v1.3 delivery record in Chinese](DELIVERY-v1.3.0.md) for how image questions were implemented.

| Proposal | First deliverable | Acceptance check |
| --- | --- | --- |
| **v1.4 candidate · Save generated images to a project** | If v1.3 trials confirm demand, support one user-configured image generation service. Start in chat, preview a result and choose its destination space and folder. | Request an image, preview, save and reopen it from the space. Cancellation writes no file and failures can be retried. Saved images use the existing viewing and retrieval flows. |
| **v1.3 · Use images in a conversation** | First, pick an image from the current space in general chat and choose local OCR, a saved description or an explicit image request to the user's vision model. Then support questions spanning an image and a note, with links back to both sources. | Ask a question about an iPhone HEIC and a meeting note. Text-only mode sends the selected text. Users can inspect the destination model and cancel an image request. Index a description only after explicit save. Once source access is revoked, new queries cannot retrieve its evidence. |

Traditional Chinese was proposed as the first additional interface language. The plan called for checking terminology, input methods, dates and an end-to-end task flow. It also proposed collecting demand for searchable PDF import and another language separately. The existing CLI allowed read-only access within one space. Exposing image citation targets through it was an idea for later evaluation. [External tools guide](EXTERNAL-TOOLS.en.md) · [Language design in Chinese](design/localization.zh-CN.md) · [Later PDF import checks in Chinese](DELIVERY-v1.16.0.md)

### From beta.3 to a stable release

v1.2.0-beta.3 (10218) supported project folders, photo text search and editing mind maps on a canvas. Tasks and calendar entries linked back to the corresponding lines in Markdown notes. [Release notes](DELIVERY-v1.2.0-beta.3.en.md)

The 28 November 2026 plan followed the same materials through writing, mind maps, image questions, tasks and calendars. The proposed intervals below started when work on the candidate began. [Local stable line in Chinese](DELIVERY-v1.2.0.md)

| Milestone | What users get | Release criteria |
| --- | --- | --- |
| **v1.2.x · Maintenance** (as needed) | Resolve recurring problems reported in daily use. | Reproduce the reported steps, add regression coverage and test with an existing library before releasing a patch. |
| **v1.2.0 · Stable** (review after at least one week of candidate use) | A documented path from first import to a cited answer and a scheduled task, with matching bilingual guides, examples and screenshots. | Close all cases of lost data, images sent without confirmation, out-of-scope citations and failures that block typing, saving or restoring. Issue rc.2 and rerun affected journeys if these surface during the trial. |
| **v1.2.0-rc.1 · Everyday reliability** (weeks 1–2) | Fix reproducible issues with Chinese composition, node dragging, saved themes and menu focus. Exercise the upgrade on an existing library. | Run the core journeys below on the same candidate build. Keep native Mac observations, restore results and paired answer evaluations. |

#### What to verify in rc.1

| Journey | Acceptance check |
| --- | --- |
| Writing, controls and mind maps | Compose, dismiss a candidate and commit text mid-document and inside a list with macOS Pinyin and a second Chinese input method. Check caret and scroll position. Switch bold text through source, split and rich-text views. Dismiss space menus by clicking outside or pressing Escape, and check keyboard focus returns to the trigger. For both standalone mind-map formats, change theme, drag to empty space, reparent, undo and reopen. Check position, hierarchy and theme. |
| Files, images and upgrades | Back up a beta.3 library, upgrade, then restore the backup on the old version. Compare folders, HEIC/HEIF original hashes, OCR, saved descriptions and citation targets. Check file destination and count after a cancelled import, duplicate import or failed model request followed by retry. |
| Answers and actions | Compare beta.3 and the candidate on the same frozen questions with the same model. Have an independent reviewer score answer correctness and citation support separately, including follow-ups, partial evidence and unsupported claims. With permission, use a synthetic image to verify a real vision call. Cancelling must send zero images. Turn a quoted action into a task, reschedule it, mark it complete in the calendar and return to the source. All three views must point to the same task. |
| First use and accessibility | On an additional Mac, complete first import, Wiki source review and the core journeys in Simplified Chinese and English. Exercise narrow windows, light and dark modes, keyboard navigation and VoiceOver. Observe the optional companion over at least five days of ordinary use, recording any obscured text or interrupted writing. |

The frozen offline keyword replay placed 21 of 53 annotated answer points in the model context, including 2 of 13 follow-up points. The plan called for tracing where passages disappeared, reporting evidence coverage separately from live answer correctness and citation support, and investigating and retesting any regression before release. [Evaluation record](../evals/v1.0/rc5/README.md) · [Known limitations](KNOWN-LIMITATIONS.md) · [Native UI regression checklist in Chinese](design/v1.2-frontend-roadmap.zh-CN.md)

### Earlier milestones

- [The plans for RC.5, 1.1 and 1.2 (中文)](design/v1.2-integration.zh-CN.md) document the task, localization and context changes integrated in v1.2.0-beta.1.
- [v1.0.0-rc.4](DELIVERY-v1.0.0-rc.4.md) added quotation checks and paired evaluation. Its live scores describe that candidate.
- [v0.9.4 through v0.9.6](DELIVERY-v0.9.6.md) delivered Wiki claim review, return to editing position and three optional companions.
- [v0.9.3 workspace typography](DELIVERY-v0.9.3.md) aligned document and sidebar controls.
- [v0.9.2 Wiki](DELIVERY-v0.9.2.md) adds recent changes beside topics and separates earlier snippets from currently verifiable citations.
- [v0.9.1 evidence selection](DELIVERY-v0.9.1.md) improves compound questions, comparison, and follow-ups and adds 40 frozen cases.
- [v0.9.0-beta.2 first use](DELIVERY-v0.9.0-beta.2.md) adds an independent offline example and an in-context chat setup.
- [v0.9.0-beta.1 distribution checks](DELIVERY-v0.9.0-beta.1.md) recorded a reversible local upgrade and the signing limits of a Mac test build.
- [v0.8.7 Wiki review and saved citations](DELIVERY-v0.8.7.md) compares a proposal to its base and verifies managed sources from saved answers.
- [v0.8.6 grounded answers](DELIVERY-v0.8.6.md) keeps a selected scope intact, labels the evidence at each turn, and adds a separate answer and citation evaluation.
- [v0.8.5 first use and local upgrade](DELIVERY-v0.8.5.md) adds offline sample search and a reversible local upgrade workflow.
- [v0.8.4 appearance and contrast](DELIVERY-v0.8.4.md) improves light and dark appearance across the app and rich previews.
- [v0.8.3 companion workspace](DELIVERY-v0.8.3.md) adds Motuan’s in-app pet, season reader and album.
- [v0.8.2 documents and Wiki](DELIVERY-v0.8.2.md) refines editing, appearance and source review.
- [v0.8.1 question workbench](DELIVERY-v0.8.1.md) introduces contextual navigation and citation-to-document return.
- [v0.8.0 release preparation](DELIVERY-v0.8.0.md) records verification and remaining distribution gates.
