# Inkstone product tour

**[4.0.0 · Mac build 10341](DELIVERY-v4.0.0.en.md)** · [Quick start](QUICKSTART.en.md) · [User guide](USER-MANUAL.en.md) · [Development history](HISTORY.md) · [简体中文](PRODUCT.md)

Run a project review from your own Markdown notes. Compare two budgets, read the objections, explain your choice and save the follow-up tasks in a separate note. If someone changes a quote next week, use the local briefing to find what deserves another look.

## Start with a task

| Goal | Where to begin | What you get |
| --- | --- | --- |
| Compare two proposals and agree on next steps | [Documents → Manage this space → Workbench](USER-MANUAL.en.md#compare-two-proposals-in-the-workbench) | A local comparison with links to passages. Save a working note and record a decision separately. |
| Turn a collection of notes into reusable material | [Auto organize → Batch queue](USER-MANUAL.en.md#organize-an-existing-collection) | Choose reviewed properties, relationships or topic drafts, individually or together. |
| Find the wording you agreed on last time | [AI chat → Search past discussions](USER-MANUAL.en.md#find-a-discussion-and-control-memory) | Original words and summaries from selected branches. Exclude memory cards before sending. |
| Catch up and draft a weekly update | [Since last check-in](USER-MANUAL.en.md#catch-up-on-changes) | Watch terms, affected records and an editable draft to copy. |
| Move reviewed work to another space | [Knowledge transfer](USER-MANUAL.en.md#move-knowledge-between-spaces) | A local package of selected categories. Verify the destination originals before importing. |

Inkstone runs on Apple Silicon Macs with macOS 13 or later. Write notes, search keywords, compare labelled amounts, schedule work and organize labelled text offline. Connect your own provider for generative chat, rewriting or model-assisted organization. Choose Simplified Chinese, Traditional Chinese, English, Japanese, Korean, Spanish, French or German for the interface. Set the reply language separately. [Localization coverage](../src/locales/README.md)

**[Chat preferences, tasks and companions](DELIVERY-v2.21.0.en.md)** · Set an expiration for a chat preference, extract properties and trace a shared event to its original notes. Nest tasks and put the same task on multiple lists. Seven active days unlock Aji, an optional dragon companion.

**Formulas and answer cards.**　Write `$E=mc^2$` in Markdown. Ask for a branching table comparing two routes. Preview choices in the card and use the answer menu to record a decision. Open Decisions and comparisons in space settings to review evidence or rerun a saved comparison of two to five project notes. [Examples](DELIVERY-v3.7.0.en.md).

## Choose Properties, Knowledge graph or space Q&A

| Question | Where to start | How to check |
| --- | --- | --- |
| Do two notices list the same venue? | In **Manage this space → Properties**, choose **Events** and use **Local rules** to extract Event ID and Place. | Check each source line, confirm and lock the fields, and link both IDs to the same entity. In **Ask the table**, group by that link to find conflicting places. |
| What is the budget of PX-17? | In **Manage this space → Knowledge graph**, add the **Projects & decisions** schema, save and extract locally. | Review the facts, save and use **Ask graph**. Follow the citation to the note. Preview changes after an edit. Verify the new budget and save. |
| Why did the budget change? | Select the space in AI chat. To include reviewed graph evidence, first enable **Use in space Q&A** in the graph and save. | Compare the cited revision with the original plan. Two amounts alone cannot establish the reason for the change. |

Table links do not create graph facts automatically. Map eligible locked values in batches. Verify the subject and quote before confirming and saving. Local rules and **Ask graph** work offline. Model extraction and regular Q&A may send text to your chosen service. See the [properties and knowledge graph guide](KNOWLEDGE.en.md).

## Chat, read a note and prepare a meeting

| What you want to do | Where to start | What to check |
| --- | --- | --- |
| Ask an everyday question or revise an earlier draft | Open **AI chat**. For a revision, refer to the turn and option you want to change. | Open another conversation while you wait, then return to read the result. |
| Summarize an open note and distinguish current material from history | Save the note and choose **Ask about this document**. | Open the cited text and check dates, versions and which person or project each fact describes. |
| Turn verified facts into a guest notice | Check the correction in a space answer, draft the notice and save its artwork | Schedule the checklist item and return to its original line |
| Prepare a meeting from weekly reports | In **AI chat → Write → Meeting templates**, choose meeting materials, add the reports and specify the duration. | Reopen the job, review the quotes, then save the agenda and invitation separately. |
| Inspect how a space retrieves sources | Open space management to inspect retrieval settings and document chunks. | Preview splits, merges and exclusions before applying them. [Guide to editing chunks](DELIVERY-v1.10.0.en.md) |

Try [the two-note workshop](https://raistlinsha-plus.github.io/inkstone/?lang=en#qa-demo) to see how the source selection changes an answer. In keyword mode, v2.0.4 gave complete answers to 17 of 18 synthetic development questions. One answer added writing instructions the user never gave. Results depend on your notes and model. [Evaluation and limitations](../evals/v2.0.4/README.md)

## Bring a source change into an existing brief

A weekly report opens with a walkthrough on 11 December. Its final section moves the checklist deadline to 14 December. Select that section, compare it with the old wording and apply only the change to the checklist. When the report changes again, return to the source from your brief and decide whether it needs another edit. [Try the fictional brief](https://raistlinsha-plus.github.io/inkstone/?lang=en#brief-demo).

| What changed | Where to start | What to check |
| --- | --- | --- |
| The invitation is now for clients. Only speakers need to arrive early. | Since v1.8.1, choose **Continue editing** under a direct answer. | Set the audience, character limit and required wording. Compare drafts, edit by hand or restore an earlier version. [Try the invitation](https://raistlinsha-plus.github.io/inkstone/?lang=en#draft-demo) |
| A source changed after you used it in a brief. | Since v1.8.2, choose **Review changes** in the brief. | Compare the current draft with the source. Keep the wording if a sentence simply moved, or prepare a new suggestion if the decision changed. |
| A long report leaves the decision until the end. | In v1.8.3, review excerpts for briefs, meetings and topics. | Check sections, line numbers and excluded passages. Topics also support custom ranges and selecting unsent text. Verify the quotes before writing or publishing. |

[Brief updates and limitations](DELIVERY-v1.8.3.en.md) · [Changelog](../CHANGELOG.md)

## Start with two notes

Import a project plan and a retrospective into one space. Search for a phrase to open the original paragraph. Once you configure your model, ask how many events were planned and how many took place. Follow the citations to compare the plan with the retrospective. Save the answer as a note, return to your writing position, and select either source for the project Wiki when you are ready. [Sample notes and questions in Chinese](../examples/v0.7.3/README.md)

## Choose a workspace

| Workspace | What you can do | Where the result goes |
| --- | --- | --- |
| Documents | Import notes and images into a folder, find or pin a file, and search or rename spaces in **My spaces**. | Notes have editable local copies. A space export includes original images, previews and saved descriptions. |
| Mind maps | Open a standalone map and double-click a topic to edit it. Drag branches onto other topics to reorganize them, or into open space to place them by hand. | A text file holds the topic hierarchy, theme and manual positions. Reopen the map or export an SVG to share it. |
| Editor | Write Markdown visually, in source or in split view. Insert tables, JSON, Mermaid diagrams, mind maps, calendars and charts. | Content stays in the note. Hover over a chart or focus it with Tab to switch to its data table or export SVG or PNG. |
| Tasks | Quickly add an item, insert one into a note, or select an action from a conversation and confirm it. | Each tracked item has a Markdown checklist line. Its title, completion, deadline and schedule are shared across views. **Save and break down with AI** carries the saved title and schedule into a draft question. |
| Calendar | See work sessions, deadlines and follow-ups in the week view. Drag a session to change when you will work. | Schedule edits go back to the source. Open an item's document link to jump to the line. Document calendar entries also support ICS export. |
| Search and document Q&A | Use keyword search offline or ask about a specific document or space. | Results point to the relevant passage. A saved answer retains the cited excerpt for comparison with the current text. |
| AI chat | Ask questions, translate or revise a draft. Add sources for a turn. Use text recognized in a picture, its description or a preview you confirm. | Keep chat history and source references. Save an answer as a note, or preview and save a generated or edited image to a space. |
| Meeting templates and briefs in Write | Prepare meeting materials or update a brief from notes or a published topic. | Review the agenda, invitation and actions, or apply edits paragraph by paragraph. Confirm changes to task deadlines and follow-up dates separately. |
| Knowledge topics | Select sources in a space, inspect proposed topics and check conflicting accounts. | Published topics link to their evidence. Reject a proposal or publish only verified excerpts when appropriate. |
| Study companion | Choose an optional page-edge character and decide which completed work to record. | Confirmed experiences, story progress and unlocked artwork stay on your Mac. |

[Reading night mind map](assets/v1.2.0-beta.3/en/mind-map.png) · [Open the sample file](assets/v1.2.0-beta.3/en/reading-night.mmd) · [Document chart](assets/v1.2.0-beta.1/en/workspace.png) · [Task list](assets/v1.2.0-beta.1/en/tasks.png) · [Calendar](assets/v1.2.0-beta.1/en/calendar.png)

## Search, ask or compile a Wiki

- **To find words you remember**, start with local keyword search. If you configure an embedding endpoint and prepare the index, Inkstone can combine keyword and vector results. Reranking is also optional. The result records which retrieval method was used. External tools can get read-only search access to a space with its own authorization. [CLI reference](EXTERNAL-TOOLS.en.md)
- **To answer a question**, choose **Ask about this document**, or use **AI chat** for a separate conversation. Pick up to five documents from one space and attach up to five local text files to a standalone turn. A turn can also use Brave Search if you authorize it. Check the cited lines and the context details before relying on the result, especially for multi-part questions. [Known limits](KNOWN-LIMITATIONS.md)
- **To maintain a topic**, choose materials and maintenance permissions under **Manage this space → Knowledge topics**. Return to Documents to review drafts. If two sources differ, check both passages before publishing. Historical excerpts remain available for comparison when a source changes.

## Read with a companion

Choose Motuan, Yanzhou or Zhiwei in **Study companion**. The character docks on either edge of the editor and folds into a bookmark when space is tight. It can react when a document answer is ready. Use focus mode or reduce motion for quieter writing.

After saving a note, you can preview a milestone in the companion menu and confirm what to record. A document can contribute one experience in a day, with up to two across documents per day. The progress view shows what unlocks the next stage. Revisit chapters in the story view and unlocked art in the album. These actions run locally without separate model calls.

## Files, services and backups

A managed space holds copies, so importing notes from different locations preserves the originals. The advanced **Open local folder (edit originals)** mode edits the chosen files in place. Supported imports include Markdown, TXT, JSON and MMD files, plus HEIC, HEIF, JPEG, PNG, WebP and GIF images. On Mac you can also import editable copies of text PDFs and Word files. macOS recognizes image text locally for search and Q&A. From the image viewer you can send the preview to a configured vision model and save the resulting description. [Quickstart](QUICKSTART.en.md) · [Backup and recovery](USER-MANUAL.en.md#back-up-and-recover)

Model-assisted chat, Wiki compilation, embeddings and reranking send the question, excerpts or source material for the relevant task to your configured providers. Brave receives a public search query when enabled and used. Inkstone keeps service keys in an owner-only local preferences file. Existing installations can import an old Keychain entry per service. Portable backups omit these keys. [Security policy](../SECURITY.md)

The [4.0.0 release](DELIVERY-v4.0.0.en.md) includes source code, an Apple Silicon Mac DMG and checksums. The DMG is ad hoc signed without Apple notarization. macOS may block first launch. Windows support is experimental and source only. [Installation and exercises](QUICKSTART.en.md) · [User manual](USER-MANUAL.en.md) · [Roadmap](ROADMAP.md)

## More exercises

[3.0 cross-batch answers and editing](DELIVERY-v3.0.0.en.md) · [3.1 offline practice and history previews](DELIVERY-v3.1.0.en.md) · [3.3 project and research templates](DELIVERY-v3.3.0.en.md) · [3.7 budgets and changed sources](DELIVERY-v3.7.0.en.md)
