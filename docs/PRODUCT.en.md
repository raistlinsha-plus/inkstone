# Inkstone product tour

**A local study on your Mac.** Keep a quote with your own thoughts and a link back to the passage. Put a checklist item on your calendar, then follow it back to the note a few days later. You can do all of this offline without a model key.

[Download 4.9.6](https://github.com/raistlinsha-plus/inkstone/releases/tag/v4.9.6) · [Release notes · Mac build 10360](DELIVERY-v4.9.6.en.md) · [Quick start](QUICKSTART.en.md) · [User guide](USER-MANUAL.en.md#first-steps) · [Development history](HISTORY.md) · [简体中文](PRODUCT.md)

Requires an Apple Silicon Mac running macOS 13 or later. The [Homebrew cask and recommended DMG](QUICKSTART.en.md#install-mac) install the same app, signed with Developer ID and notarized by Apple. Windows support is experimental and source only.

## New in 4.9.6 · Continue a review or update a plan

**Organize knowledge offline.** Select two saved text notes in Documents and choose **Organize knowledge**. Open a source, check the original line and choose what to save. Wiki drafts need separate approval. Use **Check changes** after editing either note. You can reopen an unchanged batch on the same Mac. [Try the full workflow](DELIVERY-v4.9.6.en.md)

**When plans change**, open Work → Plans changed. Paste the notice, check the proposed changes, link the original event and confirm its edits individually. Choose Revise a draft to update an existing paragraph. An optional Work archive preserves receipts and sources for reading on a restored copy. The archive is unencrypted and carries no execution grants.

## Check sources and control Mac actions

Open **AI Assistant → Work**. Ask “Free disk space?” and then “Will 30 GB fit?” Both turns read the startup disk again, even without a model. The storage bar shows the measurement time and space available.

- **Stay in the thread.** Queue a follow-up, interrupt or stop. Expand the steps to inspect tool use and open a source to read the original.
- **Follow a lead.** Why did the project slip? Try local multi-hop search to follow an issue number from meeting minutes to a second note. Opt in to additional reranking when appropriate.
- **Work on your Mac.** Connect a model and approve steps individually. Inspect a window, use a temporary browser or run a command in a chosen directory. Full access lets a trusted thread change files outside the library, use the network and interact with apps. Revoke it from the title bar or press ⌃⌥⌘. to stop.
- **Connect a local client.** CLI and MCP multi-hop searches stay within the connection’s document scope. External clients cannot inherit computer access.

See [permissions, limits and examples](DELIVERY-v4.9.4.en.md).

## From the bookshelf to a first draft

Open **Bookshelf** and pick a book, then look in **Docs → All files**. The book there opens at the same reading position. Hide it from the shelf to tidy your reading list. Your notes and the file stay put.

- **Find the right space.** Expand a space in Docs, follow its folder tree or use Recent and Favorites. Use the gear on the current space to inspect its settings.
- **Ask a follow-up.** The conversation list lives beside the navigation rail. Switch answers in place, reopen a draft in the mini assistant and expand it before confirming changes.
- **Choose a model.** Search a provider’s catalog, filter by capability and add several models together. Review the selection before saving.

## The 4.9 workspace

| Workflow | What stays on the Mac | What to check |
| --- | --- | --- |
| [Read a book](USER-MANUAL.en.md#epub) | Open a reflowable EPUB, find text, bookmark a chapter, annotate a paragraph, write beside it and export excerpts. | Import a copy to include the book in backups. Inspect the passage before asking a model. |
| [Compare two files](USER-MANUAL.en.md#two-documents) | Edit two different notes, mirror one read-only, or open a single local file in source view. | A detached window displays a read-only snapshot. Save a single file explicitly. |
| [Plan your day](USER-MANUAL.en.md#personal-plan) | Personal tasks and events share a timeline with tracked work in active spaces. Search or filter without changing spaces. | Document items update their source. Select personal items explicitly for ICS export. |
| [Review actions](USER-MANUAL.en.md#review-actions) | Local tools inspect only approved excerpts. You can select lines and write manually. | Optional model requests have separate scopes. Check each original line and approve a preview for one destination. |

## From a reusable passage to a scheduled task

- **Reuse a passage.** When an event moves, review the new time in your itinerary and keep the original snapshot in your decision record. You can also copy plain text. [Try the interactive example](https://raistlinsha-plus.github.io/inkstone/?lang=en#whats-new)
- **Edit in place.** Preview a block of spreadsheet data before pasting and undo it in one step. Annotate an image offline and choose which occurrences to replace. Find mind map nodes and preview Mermaid ER diagrams and timelines.
- **Turn evidence into work.** Choose one to five notes, review the original lines and save selected items as a note, card or dated document tasks. Work manually or with a model. Inspect the receipt and undo an unchanged write.
- **Compare replies.** Save reusable prompts and ask two or three models the same question. Compare sends only the question in the dialog and keeps the original draft.

## Choose a workspace

| I want to… | Start here | Do I need a service? |
| --- | --- | --- |
| [Capture an idea or pick up where I left off](#start-with-a-task) | Desk → Write a note, or Search & resume | Local |
| [Import, annotate and draw](#read-and-annotate-a-document) | Documents → Import or New | Local. Rewriting a selection uses a model |
| [Plan the week](#charge-the-camera-on-friday-night) | Tasks → List, Board, Gantt or Calendar → Unscheduled | Local |
| [Compare proposals and record a decision](#compare-two-proposals) | Manage this space → Workbench | Local |
| [Find passages and organize books](#search-ask-or-compile-a-wiki) | Keyword search, properties, graph and knowledge topics | Local rules and keywords. Generative tools use a model |
| [Ask questions, write or read a webpage](#start-with-two-notes) | AI chat or a selection in a document | A chat model. Web access is separate |
| [Make pictures and short videos](#from-a-reference-image-to-a-finished-work) | Images, creation studio and works | Local viewing and OCR. Generation uses a service |
| [Meet a companion](#read-with-a-companion) | AI chat → Companion preferences at the bottom of the sidebar | Local and optional |
| [Share or move my library](#files-services-and-backups) | Documents → Space tools → My data and backup | Local. Review what goes into the package |

## Start with a task

**Write your first note.** On an empty desk, choose **Write a note** and type “Chasing the sunset this weekend.” Leave the title blank to use the first line. Press ⌘ Enter to save or choose **Save and open** to keep writing. Closing an empty note creates nothing. Quick note drafts stay on this device.

- **Capture an idea from another app.** With Inkstone running, opt into Global Quick note in Settings and choose ⌥⌘N, ⌥⌘J or ⌥⌘K. The shortcut reopens the same draft. Saving tries to return you to the previous app. **Save and open** keeps you in Inkstone.
- **Resume work.** Click Inkstone at the top left for the desk. Choose **Resume** or press Esc to return. Set a startup destination in **More**. Search & resume finds notes, tasks, conversations and creations. Hide recent items, pause position recording or clear reading positions. Hiding recent items also hides **Revisit a note**, which suggests a local note from this space only when asked. Exclude titles or reset the exclusions.
- **Keep a project together.** Opt into Desk groups in Search & resume. Order references to notes, maps, whiteboards and chats in one space. Missing items are flagged. Disbanding a group keeps the originals. Adding an item grants no model access.
- **If a note seems missing**, retry just the list refresh or opening step after a successful save. Check the destination space if the outcome is unknown. If local draft storage fails, save or copy the text first. Esc, closing and ⌘Q all check for unsaved input. [Quick notes and the desk](DELIVERY-v4.7.0.en.md#quick-notes-and-the-desk)

## Read and annotate a document

**Choose where edits go.** Pin, rename, archive and restore spaces. Organize notes in folders, filter by title, move files or recover from Trash. Check related attachments, versions and wiki material before permanent deletion. A regular import leaves the original alone and edits a local copy. **Open local folder (edit originals)** writes directly to your files. Back those up separately.

1. **Bring in material.** Choose files or folders, or drag from Finder. Review Markdown, TXT, JSON and MMD files and relative images. Skip identical content and retry failed imports. On Mac, extract editable copies of text PDFs and DOCX files. Check layout and tables and export retained originals as needed. Recognize a scanned PDF page locally, correct the result, then append it. Stopping the wait prevents late results from being added. [Formats and batch limits](USER-MANUAL.en.md#import-files-and-check-for-changes)
2. **Keep the passage with your thoughts.** Select text in a saved, managed Markdown note. Choose **Add thought** or press ⇧⌘J. Save a new note or confirm an append to another one. The quote and source remain readable in the body. The link survives renames. If edits leave several matches, check the surrounding text before relinking. Deleting the original leaves the quote. A different file with the same name cannot take its place.
3. **Settle in to read.** F8 hides surrounding panels. Adjust reading width, font and spacing, or choose Rice paper, Rainy night or the system theme. Display preferences leave the source unchanged. [Desk and reading guide](DELIVERY-v4.6.0.en.md)
4. **Follow changes.** Compare an imported copy with the updated original and keep both if needed. Restoring an earlier version preserves the current copy in history. For conflicting edits, save a separate copy or use **Compare and merge** when available.

**Found a recovery draft?** **View disk version** lets you switch between two read-only texts and copy either. Leaving keeps the draft. Choose **Recover draft** to resume it or **Save draft copy and edit** to keep both and edit the disk version. Confirming **Discard previous draft** is irreversible. In a conflict warning, **Load disk version** discards current edits after confirmation. [Recovery options](DELIVERY-v4.7.0.en.md#when-a-document-has-a-recovery-draft)

### Write and sketch a route

- **Markdown.** Switch between visual editing, source and split view. Navigate the outline. Type `/` on a new line for lists, tables, JSON, equations, maps, Mermaid diagrams, events or a calendar. Page through replacement matches, skip individual edits and confirm the final count. Check charts against a data table, text description or source. Apply edits, press ⌘S, and export SVG or PNG. [Editor guide](USER-MANUAL.en.md#edit-markdown-and-charts)
- **Standalone mind maps.** Tab adds a child, Enter adds a sibling and F2 renames a node. Enter several nodes in succession, drag branches, change parents, collapse sections, change styles or restore automatic layout. The outline map shows the headings of an entire note. [Mind map shortcuts](USER-MANUAL.en.md#edit-a-standalone-mind-map)
- **Whiteboards.** Combine sticky notes, photos, shapes, drawings and connectors. Collapse groups or export just the selected route as a PNG. When asking a model, check whether the request includes text or an image. [Whiteboard example](USER-MANUAL.en.md#sketch-a-route-on-a-whiteboard)

| What to do | How to get there |
| --- | --- |
| ![A mind map with branches for preparations, shooting locations and sorting the photos later](assets/v3/demo-en-map.png) | ![A whiteboard showing the route from the station to the lighthouse and a note about camera gear](assets/v3/demo-en-board.png) |

## Charge the camera on Friday night

1. Choose **Track as task** next to “Charge the camera” in a checklist. You can also select an action from a conversation and confirm it to save it in a note.
2. Open **Calendar → Unscheduled**, drag the task onto Friday evening, check the time and save. The time you plan to do it can differ from the deadline.
3. When the battery is full, check the task off. The note updates too. Click the source note to return to that line.

| Next step | Actions and effects |
| --- | --- |
| Lists and boards | Personal tasks appear across spaces. Document tasks write back to Markdown. Stopping tracking keeps the checkbox. Nest subtasks, add tasks to multiple lists and move between statuses on the board. Pick actions from chat manually or with a model. Verify the speaker and quote before saving. |
| Week, month and agenda | Keep deadlines, follow-ups and scheduled times separate. Drag or select tasks, then check times and time zones. Create all-day or timed events, filter and export ICS. Calendars embedded in notes cannot accept drops from Unscheduled. |
| Recurrence and reminders | For recurring events, check whether a change affects this occurrence, this and later ones or the whole series. For tasks, only personal tasks offer repetition and in-app reminders. Open the app that day for reminders. |
| Gantt | In day, week or month view, drag the middle to move a bar or the ends to resize it. Drag in an unplanned row to schedule it. Drag empty space in a planned row to pan. Reorder siblings with the row grip. Deadlines, follow-ups and scheduled times stay intact. |

Check the date preview before releasing. Press Esc to cancel or undo after saving. Focus a bar and use ← → to move by day, Option to adjust the start, Shift to adjust the end and Enter to confirm. Check changed originals or duplicate IDs first. [Tasks and calendar](USER-MANUAL.en.md#tasks-and-calendar) · [Turn a conversation into a task](USER-MANUAL.en.md#turn-a-conversation-into-a-task) · [Gantt controls](USER-MANUAL.en.md#gantt)

## Compare two proposals

In **Manage this space → Workbench**, select 1–12 saved Markdown or plain text notes. Try the [offline reading club exercise](USER-MANUAL.en.md#compare-two-proposals-in-the-workbench). Venue A costs 1,200 yuan and venue B lists 0.16 万元, or 1,600 yuan. B − A is 400 yuan. Open the nearby lines to see if both include the rental fee.

![The local Workbench comparing budgets and objections from two proposals](assets/v400/workbench-en.png)

Choose supporting passages, objections and actions. Write your recommendation, add tasks and preview the Markdown before copying it or creating a working note. You can withdraw an unchanged new note before opening it. A decision can keep several distinct quotes from the same note. Separately confirmed decisions remain available for review and revision.

The preview reads roughly 48,000 characters per note. Select up to 48 excerpts and 12 tasks. Only explicit CNY budgets qualify for subtraction. Check currencies, taxes, similar project names and implied objections against the originals.

## Search, ask or compile a Wiki

- **You remember the word “lighthouse.”** Use local keyword search (BM25) to find the passage. If you remember only the gist, configure an embedding service and build a vector index to combine semantic and keyword search. Reranking is optional. [Search settings](USER-MANUAL.en.md#tune-space-search)
- **“Which lens did I use last time?”** Save your note and choose **Ask about this document**. To ask about several notes, select them from one space in **AI chat**. Check which sources the answer used. [Check citations](USER-MANUAL.en.md#ask-about-sources)
- **You want a guide to shooting at sunset.** In **Manage this space → Knowledge topics**, enable the wiki and choose the notes it can use. Ask for a draft, check the references in Documents, then edit and publish. You can give separate permission for automatic drafts and routine publishing. [Maintain knowledge topics](USER-MANUAL.en.md#maintain-knowledge-topics)

**Missing results?** If results are partial or the search fell back to keywords, narrow the scope or update the index. Merge, split or exclude passages, then retry the same question and compare results. Roll back the last update when available. Excluded passages can still be used in direct document questions, exports and backups.

## Choose Properties, Knowledge graph or space Q&A

Have a few years of reading notes? Pick the tool that suits the question. You can use each independently.

| Question | Where to begin |
| --- | --- |
| Which notes mention this book? | Ask about the title in [space Q&A](USER-MANUAL.en.md#ask-about-sources). Open a citation to see the context. No graph setup required. |
| Can I list all the titles and authors? | Open [Properties](USER-MANUAL.en.md#extract-and-verify-properties) and choose **Reading**. Try local rules if each note has separate lines labeled “Book” and “Author.” You can also use a model, then check the source passages and lock the values. |
| Which books did this author write? | In the [knowledge graph](USER-MANUAL.en.md#knowledge-graph), define books, authors and their relationship. Verify each link against the source and save. Use **Ask graph** offline or enable **Use in space Q&A** and save. |

[Map locked properties in batches](USER-MANUAL.en.md#reuse-locked-properties-in-batches-in-34) if the original text still matches. Check identities, relationships and quotes before confirming facts in the graph. For larger collections, [organize notes in batches](USER-MANUAL.en.md#organize-an-existing-collection) or [transfer reviewed work to another space](USER-MANUAL.en.md#move-knowledge-between-spaces).

**Organize in batches.** Preview locally, then review properties, relationships and topic drafts in batches of up to 20 notes, with up to 10,000 in the queue. Pause, resume and retry failures. Ongoing local checks, model assistance and topic publishing have separate permissions. Review the passages and request cap before using a model. Check the impact of later edits in the overview before relying on old evidence.

**Move reviewed knowledge.** Bring the originals into the destination first. Preview a `.inkknowledge` package with properties, the graph, topics and selected decisions. Relinking requires a unique match with identical content. A conflicting graph is skipped. Imported topics need review. Protect packages containing private excerpts.

## Start with two notes

**“Are we still meeting at the south exit?”** Save the original plan and your friend's update as separate notes. Select both in **AI chat** and ask. In this example, you’re meeting under the clock inside the station at 3:30 instead of 3. Sunset at the lighthouse is still on for 6:10.

[Try the photo walk example](https://raistlinsha-plus.github.io/inkstone/?lang=en#photo). Change the selected notes and open a citation to check the wording. The browser demo uses fictional notes and preset answers. No installation or key required. To generate answers about your own notes on Mac, [connect a chat model](USER-MANUAL.en.md#connect-a-model-and-choose-a-language).

- **Choose what to include.** Chat without notes or ask about a selection, a whole note, up to five documents from one space or the entire space. You can attach a temporary text file. Check the source labels, citations and actual coverage. Continue reading long texts in stages. A space overview may sample only some notes. Expand the document sidebar chat and return to the editor where you left off.
- **Organize conversations.** Rename or delete a specific chat in the conversation list. Check the title, revision drafts, memories and progress before deleting. You can keep memories and progress and unlink them. Deleting removes questions, answers across branches and drafts. Saved documents, tasks and companion progress remain. Archive a chat to put it away.
- **Edit a question in place.** Find the turn, edit the question there and resend it. The original branch remains available for comparison. Sending again may incur another charge. [Edit a question and keep the original](USER-MANUAL.en.md#edit-question)
- **Read diagrams.** Mermaid flowchart labels in replies support common line breaks. HTML with attributes, external resources, callbacks and configuration directives remain blocked.
- **Resume a discussion.** Search earlier chats, preview a message and choose the reply to continue from. Stop a response, regenerate it or try another model. Select memories and progress, set expiry dates, correct or forget items. Excluding memories for one turn still saves the chat. Temporary chat skips long-term history. Check facts such as budgets against the original sources.

### Read a link or search the web

| What you have | What to check |
| --- | --- |
| A specific address | Paste up to three public HTTPS links in the current question. Review hostnames locally or turn off **Read links**. Check **Pages read** after sending. No Brave key is needed. The question and selected excerpts go to your chat model. |
| Public information to look up | Authorize Brave Search, enter a key and review **Search the web as needed** for this turn. Brave receives the search terms when used. Search stays off in sources-only mode and when space rules prohibit it or cannot be verified. Retries and model switches preserve the restrictions. |

Reading supports public static text. Long pages may be excerpted. For public GitHub repository homepages, Inkstone also asks `api.github.com` for repository details, the README and top-level entries. Supply code separately for an implementation review. Inkstone skips embedded links, redirects, scripts and browser login sessions. Keep tokens, signed addresses and internal URLs out of the prompt. [Link reading](USER-MANUAL.en.md#direct-links)

## Chat, read a note and prepare a meeting

| Goal | Where to start | What gets saved |
| --- | --- | --- |
| Write a diary or invitation | **AI chat → Write** helps revise, adapt to readers or length, convert to lists, compare drafts and preview [answer cards](USER-MANUAL.en.md#write-formulas-and-explore-answer-cards) | Copy, export or save a selected answer. [Find discussions and manage memory](USER-MANUAL.en.md#find-a-discussion-and-control-memory) |
| Change one sentence | **Rewrite selection** sends just the instruction and selection, omitting surrounding text, history, memory, retrieval and web search. If a sentence repeats, select it in source mode | Review the differences and confirm replacement. Undo before further edits. Reselect if the original changed |
| Combine notes | **New → Write from sources** takes 1–5 notes from one space. Adjust each passage and review the provider, charges, draft and citations | Save a new note. If the outcome is uncertain, use **Check and retry** to check the receipt without regenerating. Save edits to the title or body separately. [Saving a draft](DELIVERY-v4.7.0.en.md#write-from-sources) |
| Run a meeting | [Meeting templates](USER-MANUAL.en.md#prepare-and-follow-up-on-a-meeting) use materials, requirements and duration to prepare an agenda and invitation. Check decisions, actions and open questions against the minutes | Save the agenda and invitation separately. Try creating, updating or undoing tasks one by one. Bring unfinished work to the next meeting |

## Bring a source change into an existing brief

An invitation changed the date after you wrote the brief. Choose **Review changes** to compare the draft with the source and update just the affected passage. To catch changes that could affect a decision, turn on source tracking when saving the decision and enable the [local briefing](USER-MANUAL.en.md#catch-up-on-changes). The first check records the current versions for future comparisons.

Choose the target paragraphs and 1–5 notes or one valid published topic. Review the supporting passages and apply only checked changes. Confirm linked task dates separately. To undo both, revert dates first and text second. Add watch terms to your local briefing, review affected decisions and copy a weekly report. If a briefing covers more than 12 notes, choose which 12 to compare. [Brief exercise](USER-MANUAL.en.md#update-a-paragraph-from-a-weekly-report)

[Revise an invitation](https://raistlinsha-plus.github.io/inkstone/examples.html?lang=en#draft-demo) · [Try the sample brief](https://raistlinsha-plus.github.io/inkstone/examples.html?lang=en#brief-demo)

## From a reference image to a finished work

1. **View and read.** Browse pictures from Finder or keep originals and previews in a space. macOS recognizes text locally. Retry OCR, check the result or export the original. For questions, choose OCR text, a saved description or an image preview. Check which service will see the picture. [Image formats and controls](USER-MANUAL.en.md#view-and-create-images)
2. **Change one illustration.** Use a compatible service to generate an image, edit a reference or select a region. Even a regional edit may send the whole picture. Compare versions, save the result as an asset or replace just that occurrence. Undo the last replacement if the note version still matches.
3. **Make a short video.** Reuse or save a workflow template in the studio. Start with text or a first frame. Check progress, download, preview and export. Once the provider finishes, retrieve the file. If a submission is uncertain, check acceptance and charges with the provider first.
4. **Keep alternatives.** Find recent creations, add them to a work, arrange storyboards, compare versions side by side, choose one or branch into a new edit. Export a ZIP or split package. Importing restores an independent copy.

## Read with a companion

Open companion preferences at the bottom of the **AI chat** sidebar. Choose Motuan, Aji, Yanzhou or Zhiwei. You can also hide the character and keep chatting.

The mini assistant shares your draft with the main window. Expand it to review sources or confirm edits. Older journal entries stay on this Mac and are excluded from answer sources. [Companion preferences](USER-MANUAL.en.md#read-with-a-companion)

## Files, services and backups

**Choose what to include.** Check coverage in **My data and backup**. Before upgrading, save quick notes and pending work and keep the old app with a matching verified backup.

| Goal | Choose | Check before sending or restoring |
| --- | --- | --- |
| Share a note or space | File, attachment bundle or space export | Check images, OCR, retained originals and linked notes. Following links may include more material |
| Read in another editor | Portable space export | Unzip and start with the reading index at the root. Check Markdown, relative links and attachments. Reimport only the document subfolder. This export omits full history, chats and settings |
| Recover a draft or move a library | Full backup ZIP | Estimate size, create and verify. Review managed files, attachments, versions, recovery drafts, quote links and desk groups. Recover one note as a copy or rehearse the whole restore in a separate folder. Keep external originals, credentials and device preferences separately |

[Backup and recovery](USER-MANUAL.en.md#back-up-and-recover) · [Installation and rollback](LOCAL-INSTALLATION.md)

**Check the recipient.** Configure compatible local or remote services by purpose, test them and set default models. Chat, writing, candidate checks, extraction and topic drafts may send questions, history or text. Embedding services receive passages or queries. Rerankers receive the question and candidate passages. Turning off web search affects only search. Other requests follow their own settings. Remote services may charge. Stopping cannot recall a submitted request.

**Credentials and read-only tools.** Model and search keys are stored in a private local preferences file in plain text. Programs running under the same account may read it. Portable backups exclude keys. Authorize a local tool for one managed space to search keywords and read cited lines through `inkstone-cli`. Access includes current and future ready documents. Consider a dedicated space. Revoking access cannot recall text already read. [Services and privacy](USER-MANUAL.en.md#services-and-privacy) · [Security policy](../SECURITY.md) · [Read-only tools](EXTERNAL-TOOLS.en.md)

**Languages.** The [eight interface languages](../src/locales/README.md) can follow the system. Simplified Chinese and English are built in. Six other languages load on demand with a retry option. Set a reply language globally or by space. Sources and quotes retain their original language.

## More exercises

[Workshop Q&A demo](https://raistlinsha-plus.github.io/inkstone/examples.html?lang=en#qa-demo) · [Properties and graph guide](KNOWLEDGE.en.md) · [Retrieval experiments and limits](../evals/v3.7.2/RESULTS.md) · [Technology stack](TECH-STACK.md) · [Roadmap](ROADMAP.md) · [Known limits](KNOWN-LIMITATIONS.md)

<details>
<summary>Earlier examples, screenshots and walkthroughs</summary>

These resources describe earlier versions. See the [quick start](QUICKSTART.en.md) for current installation steps.

- [4.0 Workbench exercise](DELIVERY-v4.0.0.en.md) · [Sample notes in Chinese](../examples/v0.7.3/README.md) · [Reading night mind map](assets/v1.2.0-beta.3/en/mind-map.png) · [Sample file](assets/v1.2.0-beta.3/en/reading-night.mmd)
- [Document chart](assets/v1.2.0-beta.1/en/workspace.png) · [Task list](assets/v1.2.0-beta.1/en/tasks.png) · [Calendar](assets/v1.2.0-beta.1/en/calendar.png)
- [Editing chunks](DELIVERY-v1.10.0.en.md) · [Brief updates](DELIVERY-v1.8.3.en.md) · [Earlier evaluation](../evals/v2.0.4/README.md) · [Chat preferences and companions](DELIVERY-v2.21.0.en.md)
- [Cross-batch answers](DELIVERY-v3.0.0.en.md) · [Offline practice](DELIVERY-v3.1.0.en.md) · [Research templates](DELIVERY-v3.3.0.en.md) · [Budgets and changed sources](DELIVERY-v3.7.0.en.md) · [Changelog](../CHANGELOG.md)

</details>
