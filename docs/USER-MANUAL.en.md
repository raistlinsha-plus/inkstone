# Inkstone desktop user guide · v4.9.3

**Mac Build 10357** · [Download 4.9.3](https://github.com/raistlinsha-plus/inkstone/releases/tag/v4.9.3) · [Release notes](DELIVERY-v4.9.3.en.md) · [Install and verify](QUICKSTART.en.md#install-mac) · [Development history](HISTORY.md) · [简体中文手册](USER-MANUAL.zh-CN.md)

[New in 4.9](#new-in-49) · [EPUB](#epub) · [Two documents](#two-documents) · [Personal plans](#personal-plan) · [Take action](#review-actions)

Inkstone is a local study for reading, writing and planning. Work on your Mac and connect services when you need them. The public build requires Apple Silicon and macOS 13 or later. It is ad hoc signed and has no Apple notarization.

Just installed? [Write offline](#first-steps). Have Markdown files? [Import a copy](#import-files-and-check-for-changes). Upgrading? [Check a backup](#my-data), then explore [the desk](#local-study).

| I want to… | Go to |
| --- | --- |
| Resume work | [Desk and quick notes](#local-study) · [Reading notes](#reading-notes) · [Desk groups](#desk-groups) · [Recovery drafts](#draft-safety) |
| Research and draft | [Public links and GitHub](#direct-links) · [Write from selected text](#scoped-writing) |
| Write or draw | [Markdown](#edit-markdown-and-charts) · [Formulas](#write-formulas-and-explore-answer-cards) · [Mind maps](#edit-a-standalone-mind-map) · [Whiteboards](#sketch-a-route-on-a-whiteboard) · [Images](#view-and-create-images) |
| Chat or ask about notes | [Connect a model](#services-and-privacy) · [Ask about sources](#ask-about-sources) · [Revise a draft](#draft-and-revise-without-sources) · [Edit a question](#edit-question) · [Memory](#find-a-discussion-and-control-memory) |
| Search and organize | [Search settings](#tune-space-search) · [Properties](#extract-and-verify-properties) · [Graph](#knowledge-graph) · [Wiki](#maintain-knowledge-topics) · [Batch review](#organize-an-existing-collection) |
| Plan my week | [Tasks and calendar](#tasks-and-calendar) · [Gantt](#gantt) · [Companions](#read-with-a-companion) |
| Compare notes and catch up | [Workbench](#compare-two-proposals-in-the-workbench) · [Source changes](#catch-up-on-changes) · [Update a brief](#update-a-paragraph-from-a-weekly-report) · [Meetings](#prepare-and-follow-up-on-a-meeting) |
| Look after my files | [Back up](#back-up-and-recover) · [Move knowledge](#move-knowledge-between-spaces) · [Connect a tool](#connect-a-local-tool) · [Troubleshoot](#when-a-result-looks-wrong) |

<a id="new-in-49"></a>

## Try 4.9 with a reading group

## Inkstone 4.9.3 · Another date change, one calendar entry

In **AI assistant → Work**, choose **Compare sources** and attach both venue confirmations. Turn on **Search this space** if you also want to check your earlier notes. Try this request.

> Our reading group has moved again. Compare the old plan with the new confirmation. Show each change, its source and what I need to confirm. Leave my calendar alone for now.

- **Trace the change.** Bring a passage and selected sources from Chat. Follow multiple leads in one authorized space. Ask for a separate check of facts and counterexamples.
- **Correct the original.** Open a completed run, select the task or event and review the difference. Later manual edits are protected. Check the originals again when sources change.
- **Save a template.** Keep the steps, input types and output format. A reminder brings you back to choose fresh materials and permissions.

### Review a correction in Work

1. Select the answer version and passage in Chat. Bring just the sources you need into Work and edit the text before starting.
2. Add EPUB excerpts, PDF pages with selectable text or documents. Only **Search this space** permits finding other material in the active space. Wiki and graph matches lead back to verifiable text. For hybrid retrieval, select **Use space search services** after checking the embedding and reranking endpoints. Queries and candidate passages may be sent to these services. Public links require a separate choice.
3. Use **Analyze only** for findings, **Review first** to select drafts or **Allow automation** to authorize specific actions in this run. Pause to revise the goal, save and resume to check again. Choose save locations and blank TextEdit windows yourself. After changing model or provider, switch back or start a new run and reselect sources.
4. Reopen a completed run to inspect a task, calendar entry or selected note passage. Review each change before applying it. If the original has changed, check the current version. Undo protects later edits. Corrections cover unfinished personal tasks and one-time events from this run, plus a selected plain line in a managed note. Local tracking runs while the Work sidebar is open.
5. Save the procedure as a template. Choose a reminder or share it with specific connections. Check your own instructions for private information first. Open Work after a reminder is due and choose fresh sources. Opening a template only prepares a draft.

### Write and share

Keep a read-only snapshot from another space beside the active note. It stays out of model context unless you explicitly select material. Rename or move supported headings in the outline map. Check mixed imports item by item. Select passages and review the local image or Markdown preview before sharing.

- **Chat and Work have separate histories.** Bring a passage from an answer into Work. Return to a document while the assistant checks sources.
- **Choose access per run.** Review changes by default, stay read-only or choose Allow automation for specific actions. Confirm once in a native dialog and revoke at any time.
- **Connect a local client.** The Mac app includes a CLI and an MCP server. Enable read-only work requests separately for each connection. [Setup guide](EXTERNAL-TOOLS.en.md)
- **Keep planning quiet.** Open Source notices to inspect or dismiss an unreadable calendar block. You can restore a notice later.

### Before and after a run

1. Enable a default chat model and optionally test its tools. Your goal, excerpts and selected material can reach that provider and incur charges, including in read-only mode.
2. Attach up to five UTF-8 MD, TXT or CSV files of up to 256 KiB each. Work takes at most the first 12,000 characters per file. Saved space text and pasted passages form a snapshot of up to 64,000 characters. The model budget can shorten long sources further. Put public links in the goal and enable link reading to use them.
3. Read-only work allows up to four model requests and eight tool calls. Other runs allow twelve requests and thirty calls. The model loop is limited to ten minutes. Support depends on the provider. Check conclusions against the cited text.
4. Review up to twelve items, including at most one Markdown report and one TextEdit draft. Personal tasks and events work without a space. Choose a new file for the report. Restart with fresh input if the selected files change.
5. Allow automation applies only to selected action types for one run. Unexpected types return to review. Pausing or restarting clears approval. Resuming repeats research. Stopping preserves completed work. Check uncertain outcomes before proceeding. Local history includes goals, excerpts and results. Save important outputs separately. Removing a record leaves delivered items in place.
6. TextEdit integration is experimental. It requires macOS Accessibility access and a selected blank TextEdit document. Window selection expires after 60 seconds. Use ⌃⌥⌘. to interrupt or copy the text manually. Inkstone leaves saving and sending to you. It cannot run arbitrary commands. Manage OS permissions in System Settings.
7. Create a connection in Settings → External tools. Save the token when it appears. If work requests are enabled, a client can submit read-only goals for desktop approval and retrieve its own results. Desktop permissions stay separate. Revoke a connection to invalidate its token.

## From the bookshelf to a first draft

Open **Bookshelf** and pick a book, then look in **Docs → All files**. The book there opens at the same reading position. Hide it from the shelf to tidy your reading list. Your notes and the file stay put.

- **Find the right space.** Expand a space in Docs, follow its folder tree or use Recent and Favorites. Use the gear on the current space to inspect its settings.
- **Ask a follow-up.** The conversation list lives beside the navigation rail. Switch answers in place, reopen a draft in the mini assistant and expand it before confirming changes.
- **Choose a model.** Search a provider’s catalog, filter by capability and add several models together. Review the selection before saving.

New installations separate Tasks and Calendar. Upgrades retain earlier preferences. Adjust these under More.

<a id="epub"></a>

### Read a book and keep the source

1. Choose **Books → Open EPUB**. You can also use Import or drop a local EPUB into Inkstone. Choose a reflowable EPUB 2 or 3 book up to 96 MiB. The reader presents the text by chapter. It does not reproduce publisher styling or fixed layouts. Protected books, scripts, remote resources and multimedia are unsupported.
2. The book stays read-only. **Open EPUB** remembers its location and reading progress locally. To have Inkstone keep the file in its library backups, choose **Import copy** in the reader. Keep your own original.
3. Use the contents to jump to a chapter, search for a phrase, adjust the text size, spacing and width or bookmark a chapter. Reopen the book to resume. Select text or use the pen next to a paragraph. Highlight the passage, add a comment, or write notes alongside the chapter and insert a sourced quotation.
4. Choose a writable space to save a knowledge card. You can export highlights as Markdown without a model. Removing the book from the shelf leaves notes and highlights intact. Reopen the same edition to return to the passage. If the text cannot be located uniquely, use the saved excerpt to check it yourself.
5. To use a model, choose **Ask passage**. Start with the selection. Include surrounding text or chapter text only when needed. Inspect the actual excerpt, question, service and model before sending. A request takes up to 16,000 characters of source text, subject to the model's context limit. This does not ask about the entire book. Send only material you have permission to share.

<a id="two-documents"></a>

### Write with two documents in view

1. In your reading notes, choose **Open a second document**. Find another text in the same space by name or path. Open the reading group agenda and edit the two documents independently. The regular split mode still shows two views of a single document.
2. Swap panes or drag the divider. Focus the divider and use the arrow keys to resize it, or double-click for equal widths. A narrow view switches to tabs. Markdown offers Source and Visual modes. The other pane displays a read-only mirror if you select the same file.
3. Collapse the second pane to keep it available. Closing it attempts to save changes. If the source changed elsewhere, check the draft or use **Save copy & close**. Resolve existing recovery drafts in the main pane before opening the document beside another.
4. **Open read-only snapshot** opens the text in a separate window. It shows the content at that moment, up to 4 MiB. Reopen it to see later edits.
5. To edit a single file outside a space, choose **Open file** in the title bar. Edit its source, press ⌘S to save to the original or **Save copy** to keep a separate file. The surrounding folder stays outside the library. If the original changes externally, save a copy and compare.

<a id="personal-plan"></a>

### Plan the meeting without choosing a space

Open **Tasks** and switch between List, Board, Gantt and Calendar. Add a personal task or event directly. To change a document item, check its source first. **Filter sources** changes what you see without switching the document workspace. Archived spaces, Trash and loose files are outside this overview. Personal items are local. Select them explicitly for ICS export. Inkstone does not sync changes to a system calendar. [Tasks and calendar](#tasks-and-calendar)

<a id="review-actions"></a>

### Check a proposed action against its source

With a managed space open, choose **AI chat → Take action**. Try two separate lines in a test note. Write “No need to notify the guests.” and “Please check the refund.” Ask for the remaining tasks.

| Control | What a model receives |
| --- | --- |
| Review sources, filter text or Manual | Nothing. Select up to five saved documents and read more locally if needed. |
| Choose tools | Your goal and the number of sources. The host runs approved read tools locally in those excerpts. Check which tools ran and the candidate lines. |
| Find evidence | Your instructions and **all loaded excerpts**, including text hidden by the filter. |
| Draft plan | Your instructions and up to 16 checked lines. Check the selected passages even when a tool picked them. |

1. Check the receiving model and service first. A run allows up to four model requests and six local tool calls. Sent requests may be billed even if stopped. Missing or malformed results can be handled with manual selection. Choose up to eight lines for **Manual**.
2. Read the full source line beside each suggestion. The host uses the selected line number to retrieve the quotation. A missing or ambiguous reference can be rejected. Model suggestions start unchecked. Check for a negation, changed date, missing owner, condition or later correction. Local checks can miss nuances. The example should leave only the refund to do. Turn an uncertain action into an open question.
3. Select the items to keep, up to eight. Editing a suggestion or schedule clears its selection. Add a deadline, follow-up, plan dates or a work session explicitly. Use **Minimize** to work elsewhere in the same space, then reopen the running action. Closing the plan discards unsaved changes.
4. Choose a new Markdown note, a new knowledge card or the end of another Markdown note. Select **Preview changes**. Check the destination, number of items and complete additions. **Save selected** confirms one write. The preview expires after five minutes. If a source or target changed, save any pending edits, recheck versions and reselect the items.
5. After an interruption, inspect **History** and the destination first. History retains the last 25 settled writes and pending operations. Undo can remove an unchanged append or move a newly created note to Trash. If the target changed later, review it manually.

<a id="new-in-48"></a>

## 4.8 walkthrough · Use the same passage twice

### Keep a decision and an up-to-date plan

1. In a managed space, save a note with “Meet at the station at 3:30.” Select that sentence, add a reading note and choose **Save as card**. Add your interpretation. The result is a separate Markdown note ending in `.card.md`.
2. In your itinerary open **Note connections → Embed**. Typing `[[` also opens connections. Filter by **Cards only**, check the path if titles match, then choose a heading or passage.
3. Choose **Follow source** for the itinerary and **Keep snapshot** in the meeting record. **Copy as text** makes an independent editable copy.
4. Change the time in the source to 4:00 and save it. Return to the itinerary and open **Review**. Compare the saved excerpt with the current text. Following surfaces changes for review. **Replace this quote** updates one occurrence on disk. The snapshot keeps the earlier decision intact.
5. If a passage is missing or ambiguous, open the source and select it again. Check entries outside a partial scan manually. Review static excerpts and selected attachments before sharing.

### Tables, images and diagrams

- Insert a table from the toolbar. The default is three rows by three columns. In the rich editor use Tab and Shift+Tab to move between cells. Paste a rectangle from a spreadsheet, check expansion and overwritten cells, then apply or cancel. One undo reverses the paste. Select multiple rows or columns for bulk actions. Drag column edges to resize the current view without changing Markdown.
- Save a note with a local image. Choose **Annotate locally** in the image controls. Drag an arrow, rectangle or crop, or type a label and click to place it. Rotate, undo and redo offline. **Save PNG** exports a copy. **Replace here** creates a separate image and changes one occurrence. **More locations** lists matching images in this space. Review each note after a partial failure. Open **Edit document images** in each affected note to undo its most recent replacement.
- Find a node in a mind map, move through matches and press Escape to leave search. Use `erDiagram` or `timeline` in Mermaid fences. Restricted content falls back to source.

### Turn meeting notes into tasks

Open AI chat with a managed space and choose **Take action**. Try a short example such as “Mia will confirm the venue by Friday. The budget needs review.”

1. Choose one to five saved texts. Use the [scope table](#review-actions) to decide between local selection, tool selection, finding evidence and drafting.
2. Review the original lines. For an offline workflow, select the evidence yourself and choose **Manual**. Leave unsupported claims as open questions.
3. Edit each item. Mark venue confirmation as a document task with a specific due date. Set follow-up dates, Gantt plans and execution times separately. A deadline alone does not reserve a time slot.
4. Pick one destination. Select **Preview changes**, inspect the additions, then choose **Save selected**.
5. After an interruption check the write history and target before trying again. Undo removes an unchanged append or moves a newly created note to Trash. Later edits block automatic undo.

### Reuse prompts and compare models

- Press `/` in an empty composer or open **Prompts**. Search by name or content. Use the arrow keys and Enter to prepend instructions to your draft. Sending is manual. Save the current draft as a prompt, edit or delete your own entries. Up to 80 custom prompts are stored as plain text on this device across spaces. Keep credentials out.
- Enable at least two chat models in Settings. In **Compare**, review the question, endpoints and two or three models. Up to two run concurrently. Stop or retry a single response. Each provider may charge per request. The only user content sent is the question in this dialog. History, web and library context stay out.
- **Use for chat** switches the model and keeps the original composer draft. Copy any replies you want to keep before closing the temporary comparison. For saved alternatives regenerate a reply in the regular conversation. In narrower windows look under **Tools**.

## First steps

A fresh installation opens in **AI chat**. Click **Inkstone** at the top left to open the desk. Choose **Write a note** to start typing, or choose **My documents** on the desk or **Documents** on the left for the steps below. Hover over a navigation icon or Tab to it to read the label. Upgrades preserve existing layouts and custom space names.

1. In **My documents**, choose **+ → Document**. Enter “Chasing the sunset”, leave the format at Markdown and select **Create**.
2. In **Editor**, type “Saturday at 3 pm by the south exit. Bring the tripod.” Press ⌘S, then search for “tripod” with ⌘⇧F. Pick the passage to return to the note.
3. Add “Charge the camera” with **Insert → Task** and save. In **Calendar → Week**, drag the item from **Unscheduled** to Friday evening and save the time slot. [Try this with a Markdown checklist](QUICKSTART.en.md#write-your-first-note)

[See a photo journal](assets/v3/demo-en-editor.png) · [Try a sample answer in the browser](https://raistlinsha-plus.github.io/inkstone/?lang=en#photo)

### Try a prepared answer offline

Open **My documents → From sources to your first answer → Try the example**. If the section is collapsed, expand its heading. This creates a separate sample space. Its notes contain Chinese text. Search for `阅读活动` (reading activity) and open a result to jump to the original passage. In **Offline chat walkthrough**, choose **Try sample chat**, open a citation and save the sample answer. This exercise uses a prepared answer and works without a model key. If you change the example, **Create a new practice copy** lets you start over and keep your edits. Switch back to your own space when you are ready.

### Find your way around

Use search in the top bar or press ⌘⇧F to search note text. In the left sidebar, open **More → Pins and order** to toggle **Put AI chat first** and **Pin search to sidebar**. The document list and task filters share a divider you can drag to resize. Use the sidebar button at the top left of the window to hide either list. Each remembers its own setting. Calendar opens at full width.

Closing the main window minimizes it to the Dock. Click the Dock icon to resume. Save drafts, forms and image candidates before choosing **Quit** from the Dock menu or pressing ⌘Q.

These steps use the English interface on Mac. The app stores your notes on this computer. When you connect a service for AI features, [review what it receives](#check-what-a-service-receives) before sending.

<a id="local-study"></a>

## Pick up where you left off

Click **Inkstone** at the top left to visit the desk. Your work stays open. Select **Resume** or press Esc to return. Under **More → Open at startup**, choose Desk, Last workspace view, AI chat, Documents, Tasks or Calendar. Last workspace view restores documents, chats, tasks and the calendar. Other views reopen in Documents.

### Keep a quick note

1. Select **Write a note**, check **Save to**, then enter the text. Leave the title blank to use the first line. Press ⌘Return to save, or choose **Save and open** to keep writing. Closing a blank form creates no document.
2. Reopen Quick note on the same Mac to resume a locally stored draft. If local draft storage fails, save the note or choose **Copy note** and paste it somewhere safe. If a warning appears when closing or quitting, cancel to keep writing. Wait for a pending save before quitting.
3. If the note was saved but the list did not refresh or the note did not open, retry only that step. If the save result is unknown, check the destination space for the title and first line before trying again.
4. To capture a thought from another app, enable **Global Quick note (macOS preview)** in settings. It is off by default and requires Inkstone to be running. Choose ⌥⌘N, ⌥⌘J or ⌥⌘K. Switch combinations if another app uses yours. The shortcut returns to the same draft. Saving tries to return focus to your previous app. **Save and open** keeps you in Inkstone.

### Control recent items and reading

- Press ⌘⇧F to open **Search & resume**. **Hide recent** also hides recent items and **Revisit a note** on the desk. Pause position recording to stop automatic resume. **Reading positions and privacy → Clear all reading positions** asks for confirmation before removing positions across spaces.
- **Revisit a note** suggests an ordinary local note from the current space. Only its title and update time appear until you open it. **Exclude this note** affects suggestions alone. **Reset exclusions** restores eligibility in this space. The control disappears when there are no candidates. Personal tasks continue to span spaces.
- In appearance settings choose **Rice paper**, **Rainy night** or the system theme. Choose or hide a companion in the preferences at the bottom of the chat sidebar.

<a id="desk-groups"></a>

### Collect related items in a desk group

For a photo walk, keep your route, equipment mind map, location whiteboard and saved planning conversation together. Groups contain references. They neither copy files nor grant a model access.

1. In the space, press ⌘⇧F, open **Desk groups** and choose **Enable desk experiment**. Select **New group**.
2. Name the group, choose available items from this space, order them with the arrows and choose **Save group**. An item you open becomes **Active**. Choose **Resume** to return to it.
3. Renaming a note preserves its identity. For an unavailable item, check the trash and whether the space is read-only. Reload before editing a group changed in another window. Removing references or dissolving the group keeps the originals. Turning off the experiment leaves existing groups available for viewing and opening.

## Import and edit documents

### Choose a space and destination

In **Documents**, click a name under **Spaces** to switch spaces. Click **+** next to **Spaces** to create a space or open the **Spaces** menu to find **My spaces**.

For an active local space, click the **Space settings** gear beside its name or **Manage this space** on the space home page.

- In **General → Edit profile**, choose a color, enter a description and click **Save profile**. Pin a space for quick access, or open **Manage spaces & archives** to archive or restore one.
- Choose **Rename** beside the title to change the space name. In a narrow window, look for the pencil icon.
- Open **Knowledge graph** or **Properties** in the navigation bar. In a narrow window, look for **Graph** or **Fields**. You can use the arrow keys to reach a tool, then press Enter or Space to open it. If loading fails, choose **Retry**. Close the tool to return to space management.
- To work with just a few notes, select ready Markdown or TXT documents on the space home page. Choose **Extract properties** or **Extract to graph**. The number on each button counts eligible notes. Check the selection before starting extraction.

A space can collect notes from different folders. **Import documents** makes copies and saves edits in the space. To edit originals in place, choose **Spaces and files → Open local folder (edit originals)**. Back up external folders separately.

In **My spaces**, search by name and use a row’s **⋯** menu to pin, rename or archive it. Use the arrow keys and Enter for commands, or Esc to return to the row. Archived spaces are readable. Restore one under **Archived** to edit it. Browse with the breadcrumb and create a document, subfolder or mind map in the chosen folder. Move existing notes from their document menus.

### Import files and check for changes

1. Choose **Import documents** and select files or a folder. Check the space, destination folder, standalone images, attachments and skipped items. Use paths to tell files with the same name apart. Enable duplicate detection to skip identical content while keeping different files with the same name. Choose **Import copies**. Dropping files from Finder into the window targets the root of the current space.
2. Text formats include Markdown, TXT, JSON and MMD. Select the option to copy eligible images at relative paths under the source folder, up to 8 MiB per image. Editable text is limited to 32 MiB per note and 32 MiB across at most 2,000 files per batch. Originals and attachments have separate limits. Select overflow files in a new batch.
3. Open each PDF or DOCX import as an editable note. Check the page order, paragraphs and tables against the original. PDF text is grouped by page and Word text by body paragraph. Scanned pages and embedded pictures do not receive automatic OCR. For a retained PDF, open single-page recognition, enter the page number and run it locally. Check the text against the page, correct it and append it to the note. The PDF stays intact. Stop waiting or close the panel to leave. Recognition can finish in the background, but late results cannot write to your note. Wait for it to finish before starting another page. Choose **Export retained original** to retrieve a retained file.
4. For partial failures, choose **Retry failed files**. For a folder, use **Check again and import** to preserve relative image paths. After an interruption, choose **Retry unfinished items**.
5. In the note’s **… → Check source updates**, start with changed passages and expand the full text if needed. If both copies have changed, compare them before applying an update or choosing **Keep both**.

Filter by title in **Space documents**, or use **Resume** on the space home page. Large folders show 60 entries at a time. Choose **Load more** to browse. Title search works across pages. If a note seems missing, clear the type filter and check the trash.

Open **Search & resume → Reading positions and privacy** to clear all saved positions or turn them off. Each space remembers up to 20 notes. Citation targets take priority. A version change invalidates the saved position. Use the arrow keys to pick a search result. Enter opens that item even if more history results arrive. Search hits on a specific answer open a read-only preview. **Continue from here** changes the branch used for follow-ups and default exports.

Save As copies the managed note’s own attachments. Restore missing files or fix their links first.

<a id="draft-safety"></a>

### Review a previous draft

When a saved note has a recovery draft, choose **View disk version**. Switch between **Disk version** and **Previous draft** to compare or copy text. Leaving this read-only preview keeps the draft. Quick note uses separate draft storage.

| Goal | Action |
| --- | --- |
| Keep both versions | Choose **Save draft copy and edit**. If the copy was saved but the original draft still needs attention, choose **Continue** to reuse that copy. Then edit the disk version. |
| Keep writing the draft | Choose **Recover draft**. If the file also changed, use **Save as** or review individual changes in **Compare and merge** when available. |
| Keep only the file | Choose **Discard previous draft** and confirm only when you no longer need it. This cannot be undone. |
| Another window has been writing | Protect your input with **Copy content** or **Save as**, then choose **Check again**. If the text was saved but indexing failed, update just the index. |

**View disk version** previews the file. **Load disk version** in a conflict warning replaces your current edits after confirmation. Managed saves check identity, status and version. Check whether the space was archived or the document trashed. Avoid editing the same file simultaneously in another app.

<a id="reading-notes"></a>

### Keep an excerpt and your own thoughts

1. In a saved Markdown document in a managed space, select a passage. Choose **Add thought** or press ⇧⌘J. Check the quotation and add your own interpretation.
2. Create a new note or confirm an append to another note in the space. Check the quote, time and source in the destination. F8 toggles focused reading. Reading preferences affect display only.
3. Follow **Back to source**. When a passage has moved or the same words occur twice, compare the surrounding text before relinking. The excerpt survives deletion of the source. Another note with the same name cannot take its place.

### Edit Markdown and charts

Before replacing a repeated name, page through the matches. Clear any occurrences that should stay as written, check the selected count, then apply the replacements. Review the changes before saving.

Create or open a Markdown note. Use **Editor** to write, **Source** for Markdown or **Split** to compare both. Choose **Insert** or type `/` at the start of a paragraph to add a list, table, JSON, mind map, Mermaid diagram, chart, schedule or calendar. Apply changes inside a block before saving the document with ⌘S. If a preview fails, check the syntax in the source.

Hover over a Mermaid diagram or mind map, or Tab to its controls, to zoom, fit or export SVG. Tall diagrams scroll with the document. Open the outline mind map for an overview of the note’s headings.

1. Import the [sample note](../examples/v0.6.6/首发体验.md) and open its chart, or use **Insert** to create a data chart in a Markdown note. In **Editor** and **Split**, hover over the chart or Tab to its toolbar.
2. Switch between **Chart**, **Table** and **Source**. Check the category, series and unit before comparing values. An empty cell represents missing data.
3. Choose **Edit chart** to edit the data, then **Apply chart changes** and ⌘S to save the note. Return to **Chart** to export SVG or PNG. **Chart description** opens a text version of the values. To edit a chart in a model response, first save the answer as a document.

## Write formulas and explore answer cards

Try `$E=mc^2$` inline, or enclose a display equation between two separate `$$` lines. In chat, ask for a branching table comparing two reading routes. When a preview card appears, open it to explore alternatives, priorities or steps. You can also save a text reply or record a decision from it. See the [worked examples](DELIVERY-v3.7.0.en.md).

## Edit a standalone mind map

Open a `.mindmap.md` file or a supported Mermaid `.mmd` diagram that starts with `mindmap`. Double-click a node or select it and press F2 to rename it in place. Press Tab to add a child or Enter to add a sibling. Type the name and press Enter to apply it, or Esc to cancel. Review the branch before confirming deletion.

Drag a topic into empty space to place its whole branch there. Inkstone saves that position with the map. To change the hierarchy, drop the branch in the middle of another topic to make it a child, or near its top or bottom edge to put it before or after. Drag the background to pan. Choose **Auto layout** to clear manual positions, or press ⌘Z to undo the last edit. [Practice with the reading night map](assets/v1.2.0-beta.3/en/reading-night.mmd)

While naming a topic, press Shift+Enter to save and start another sibling. Press ⌘+Enter (Ctrl+Enter on other platforms) to save and start a child. Enter saves just the current name. Esc cancels the unconfirmed entry. The buttons below the name field also let you save and start a sibling or child.

Right-click the topic you want to organize, or select it and press Shift+F10. Choose **Move up** or **Move down** to shift the whole branch by one sibling. With a topic selected, Option+Up or Option+Down also moves its branch. Use the arrow keys to choose a command, Enter to apply it, or Esc to close the menu.

To see the main branches of a large map, click the fold control at the edge of a branch or select it and press ⌘/ (Ctrl+/ on Windows keyboards). Its badge shows how many topics are hidden. Expand it again to see the original branch.

Under **Style**, choose **Jade**, **Color branches** or **Ink**. The theme is stored in the map file and survives saving and reopening. A single top-level H1 can be renamed at the root of a Markdown map. Maps with several top-level branches use the filename as their shared title. Use source view for branches that contain prose or complex Markdown. Mermaid maps with advanced syntax such as icons or directives retain their native preview and can be edited in source or split view. For an ordinary note, open its outline mind map to inspect the document structure.

## Sketch a route on a whiteboard

In **Documents**, choose **New → Whiteboard**. Create a board for your photo walk. Double-click a blank spot to add a sticky note. Add one each for the station, boardwalk and lighthouse. Select a note, then drag from its edge to the next one to connect them in walking order. Double-click to edit a label and press ⌘ Enter to finish. Save with ⌘S.

[See the route](assets/v3/demo-en-board.png) · [See a packing list as a mind map](assets/v3/demo-en-map.png)

## View and create images

### Save originals and recognize text

In Documents, open **+ → Open images…**. Choose one or several images in Finder, browse them with **Previous** and **Next**, then use **Add to space** to retain a local copy. For batch imports, choose the image files in **Import documents**. If you add the same original to the space again, Inkstone shows where it is already saved. Choose **Open existing image** to see its saved text and description.

Open a saved image to browse the other images in the same space in name order, zoom in, or export the original. HEIC, HEIF, JPEG, PNG, WebP and GIF files are supported up to 64 MiB per original. The preview displays the primary image or a static frame. macOS recognizes text locally on import. Search and Q&A use this text. For a visual description, open **Analyze image**, check the preview and model, and select **Send image**. This sends the preview to the configured chat endpoint. Select **Save description for search** to include the answer in the document.

Use arrow keys to browse. **View text** separates OCR from saved model descriptions. Switch images while waiting, then save the results you need before quitting. If recognition times out, a faster mode may run. Check its text against the picture. If recognition fails, the original and preview remain available. Choose **Retry text recognition** later.

### Use a picture in chat

1. Open **AI chat** and choose **Add sources → Ask about a space image**. Pick one picture from the current space. You can also select a note in the same turn, for example to check a date in meeting minutes against a whiteboard photo.
2. Choose **Recognized text (OCR)** for the words, **Saved description** for an existing description, or **Image preview** to let a vision model see the picture. For a visual request, review the pixels, model and endpoint before sending. Escape returns to the composer.
3. Follow a citation back to the picture or note. Removing the image from the composer keeps the note selected.

If a preview cannot load, choose available OCR or a saved description. A changed preview, model or endpoint requires fresh approval to send pixels.

### Generate and save an image

1. Choose **Create image** beside the chat composer and describe the image. Enter your image generation model ID and compatible endpoint. You can reuse the chat key for its configured endpoint, or enter a separate service key.
2. Generate and inspect the preview. Revise the prompt, cancel, or name the result and choose a space and folder. Choose **Save to space** to add the image to the library.
3. Open the saved result to view it, export the original or inspect locally recognized text. The provider must return an inline Base64 PNG, JPEG or WebP image. Services that return only a download URL require a different model or endpoint.

You can also choose **Illustrate draft** while revising. On the saved result, choose **Insert into a note** and select the destination. Reopen saved images under **Images saved from this chat**. Ask to change only the background of the last image, or choose **Create image → Edit an image**. Check the reference and service. A region selection can still send the full picture. Use a mask only with a compatible service. Zoom in to inspect edges, colors and placement.

If the folder list fails to load after generation, retry the list to keep the current preview. Pressing Escape or closing the image dialog while a request is running offers **Keep waiting** and **Stop this generation**. Stopping keeps your input. The service may already have processed the request. Closing or replacing an unsaved result asks for confirmation. Generation depends on the running app. After a disconnection, check existing candidates, provider records and charges before retrying. Another request may be billed.

### Replace one occurrence in a note

1. Save a Markdown note that references a local image. Choose **File actions → Edit document images…** and select the occurrence by line, or click a visible image in the note. Save external images to the space and reference them locally first.
2. Ask for a change such as “Turn the circle purple. Keep its size and background.” Review the reference and image editing service, then confirm. Compare the result with the original or edit a candidate further.
3. **Save as an asset** saves the image alone. **Replace this occurrence** saves the candidate and updates the one selected reference. Other occurrences retain the original. If the note or original image changed, open the saved candidate and select the occurrence again.
4. Reopen the same note’s image actions for **Undo last image replacement**. It checks the revision, so review later edits first. Canceling generation or losing the service leaves the original reference in place.

**Making a video?** If the status is unclear, check the provider’s order history and charges before marking it as not accepted. Sending a new order still requires confirmation.

## Tasks and calendar

### Capture work or track a checklist

Use **Tasks → List** to see personal and document work from active managed spaces together. The first visit opens **Today**. Type a title and press Enter. Tasks created in **Today** are due today and those created in **Upcoming** are due tomorrow. Use **All tasks** to leave the date open.

New captures default to personal tasks. To add one to a document, choose a note under **Save to**. The destination stays selected for consecutive entries. Check it before you press Return.

Use **Insert → Task** in a Markdown note. For an existing checkbox choose **Track as task** in the editor or split preview, then open the task to add a deadline, follow-up or time slot. Checking it toggles `[ ]` or `[x]` in the source. **Stop tracking** leaves an ordinary checkbox. The note, task list and calendar share this record.

**Capture an errand.** In **Tasks → Personal tasks**, type an errand and press Return. It follows you across spaces. To add a task to a note, type its title under **All tasks** and choose **Save to**. Click a day in Gantt to plan, drag a row grip to reorder and click a date heading to open Calendar. In task details, type a date or click its calendar icon. Try [collecting prints and planning a photo edit](DELIVERY-v2.6.1.en.md).

**Break work down.** Choose **Add subtask** to nest a step. A task can belong to several lists under **My lists**. Its status follows it between the list, board and Gantt views.

<a id="gantt"></a>

### Reschedule in Gantt

Choose **Tasks → Gantt**, then Day, Week or Month. Plans include both endpoints. Move a Wednesday–Friday bar one day right and check that the preview says Thursday–Saturday. **The due date, time slot and follow-up date stay unchanged.**

| Goal | Pointer | Keyboard |
| --- | --- | --- |
| Add a plan | Click one day on an unplanned row or drag across several days | Enter start and end dates in the task details |
| Move the whole plan | Drag the middle, including on a one-day bar | Focus the bar and press ← or → for one day |
| Adjust one end | Drag either short vertical handle. The minimum is one day. | Hold Option for the start or Shift for the end and press ← or → |
| Reorder rows | Drag the dotted grip vertically | Focus the grip and press ↑ or ↓. Nested tasks reorder within the same parent. |

Check the preview. Release to save a drag or press Return to apply keyboard changes. Esc cancels before you commit. Use Undo at the top right after saving. Click a plan bar to enter exact dates.

Drag the **empty part of a planned row** horizontally to pan. Select **Today** to return. Date headings open Calendar. If a bar is missing, check for plans outside the current period. Personal tasks are saved locally. Document tasks write to their Markdown source. Refresh and inspect a changed source, duplicate ID or plan conflict before trying again.

### Turn a conversation into a task

1. On your own message use **Create tasks from the original message**. For an answer, choose **More answer actions (…) → Create tasks from answer**. Select the sentence that describes the work, then choose **Add selection**.
2. For a long message, **Extract with chat model** can propose actions. By default the request includes the displayed message. When extracting from an answer, select **Include my question in extraction** to send the question too. Each extraction handles up to 8,000 characters and returns up to eight actions. Check the wording and speaker. You can stop extraction and select text by hand.
3. Review each original quote and select the actions to keep. In regular chat use **Save personal tasks**, or choose a writable Markdown note under **Save to**. Check the source and destination after an edit. A task survives deletion of its conversation, but the original message may become unavailable.
4. Open the task in **Tasks** or **Calendar**, edit the title or scheduled time, and choose **Save and break down with AI**. After the note is saved, the edited title and schedule appear in a question you can review and send. If the save fails, the task details stay open with your edits ready to retry.

The chat source is available locally. Deleting a conversation leaves tasks saved in notes intact.

### Schedule work in Week or Month

Track “Charge the camera” in your photo checklist. Set Saturday as the due date and reserve an hour on Friday evening. The due date and the time you plan to do the work can differ. Add a follow-up date if you are waiting for a reply. Due dates and follow-ups appear in the all-day area. A scheduled work session appears at its actual time.

1. Choose **Calendar** and expand **Unscheduled**. For longer lists, filter by task or note title. In the search box press Esc to clear a filter and Esc again to collapse. Click a task to enter a slot without dragging.
2. In **Week**, drag the task to a time on Friday evening. In **Month**, drag it onto a date to suggest 09:00–10:00 in the calendar’s time zone. Both open a form. Check the start, end and time zone, then save. Canceling leaves the task unchanged. Scheduling preserves its due date.
3. In Month, click the date number for that week, a blank area for a new all-day event or an existing item for its details. In Week, move or resize an unfinished task’s time block. Drop unscheduled tasks on the workspace calendar. Calendars embedded in notes do not accept these drops.
4. Click the source note from Tasks or Calendar to return to the line. If the marker is missing or duplicated, check the note. Save or cancel before switching items. You can visit another page and resume the form in the same space. Save before quitting.

Calendar brings together personal events and document events from active spaces. New events default to the personal calendar. Check **Save new events to** to use a document instead. Existing items update their own source. Select personal events and task markers explicitly when exporting ICS. Reopening Calendar restores the previous view, date and filters.

## Read with a companion

Open the companion preferences from the chat sidebar. Pick a character or turn off its appearance. Chat works either way. The mini assistant shares the draft with the main window. Expand to review sources or confirm edits. Earlier journal data remains local and does not become evidence for an answer.

## Services and privacy

### Connect a model and choose a language

1. Choose **Connect a chat model** in **AI chat**. Select a provider template or enter a compatible endpoint and key. Fetch the models or type the model ID. Use HTTPS for remote services. HTTP is available for local loopback addresses. Choose **Save and return to chat**, then check the sources before sending. Embeddings, reranking and image services are optional.
2. Later, add or test services under **Models and settings**. Check the assignments under **Default models**. Open **Workbench and advanced settings** for language, external tools, web search and chat parameters. Service edits and advanced parameters are saved separately. If one page has pending edits, follow the prompt to return to it first.
3. Under **Language / 语言**, choose **Use system language** or select Simplified Chinese, Traditional Chinese, English, Japanese, Korean, Spanish, French or German. New installations use a supported language from the system preferences and fall back to English. Notes, task titles, quotes, conversations and topics retain their original text. Events keep their time zones. System dialogs and provider errors may appear in other languages.

Open **Answer preferences** to select an answer language for one space or globally. The default follows your question. A request such as “summarize this in English” takes priority. Citations preserve the original passage. A provider’s performance on cross-language retrieval depends on the selected model and available evidence.

### Check what a service receives

Local editing and keyword search work without a key. For remote services, check the model, endpoint, source labels and conversation history. Relevant passages from local notes may leave your Mac. Requests can incur charges.

| Feature | What may be sent |
| --- | --- |
| Chat and writing | The question, necessary conversation context and evidence used. For an unrelated question, start a fresh conversation with no sources. |
| Embeddings and reranking | Indexing sends selected passages. A vector query sends the search text. An optional Cohere-compatible reranker receives the question and candidate passages. |
| Candidate verification | Under **Workbench and advanced settings → Chat model**, enable **Verify candidate passages with the chat model** to send unresolved subquestions, necessary titles and up to eight passages from selected sources (4,000 source characters total) when local checks fall short. Off by default. At most one extra request per turn. Review this choice after changing the endpoint. |
| Web search | Authorize and save a Brave Search API key under **Automatic web search**. Testing uses a fixed public query and may count toward the quota. With **Search the web as needed** enabled, the question and permissions determine whether a query goes out. |
| Images and knowledge topics | Recognition of text in standalone images runs on your Mac. Before analyzing an image, editing a reference or compiling a topic, check which preview, images or documents will be sent. |

Turning off web search for a turn affects public web queries only. Chat, candidate verification, embeddings and reranking follow their own settings. Routine rewriting, planning and general comparisons can usually proceed without a web lookup. If a time-sensitive or explicit web request cannot be verified, check the warning and sources. Try later or add a reliable note.

<a id="direct-links"></a>

### Read a public link or a GitHub repository

If you have the URL, you can read it directly without a Brave key. Automatic search is a separate service for discovering pages. Answering still requires a chat model.

1. In **AI chat**, paste up to three distinct public HTTPS links as plain text in the current question. Separate them from the question with a space. Code, quotations, hidden Markdown destinations, past messages and local sources do not choose addresses for the reader.
2. Try “https://github.com/raistlinsha-plus/inkstone What does this project do? Which claims would require inspecting the code?” Review the domains above the input. The preview runs locally. Turn off **Read links** or remove the URL to avoid visiting it.
3. Sending contacts the destination. For a public GitHub repository home page, Inkstone also contacts `api.github.com` for repository details, the latest stable release, the README and root listing. Your chosen model receives the question and selected excerpts. Remote services may charge for the request.
4. Expand **Pages read**, inspect each source and decide whether to open the original. A directory listing shows names only. Supply relevant source files separately to assess implementation. If the README is missing or only part of a page was read, rely on the sources actually listed.

The reader extracts a limited amount of static text. It does not execute scripts or follow redirects or links in a page. Login pages, private repositories, intranet sites and sensitive parameters are unsuitable. Never paste credentials, tokens or signed URLs. If a read fails, remove unsafe addresses, use the final public URL or paste the text.

Turn and space permissions still apply. A source-only rule, a prohibition or an unverifiable permission blocks access. Changing models, retrying or switching to general chat cannot loosen an existing restriction. Recheck the domains on retry. To keep sensitive text on this Mac, work in the editor and avoid sending it to a remote model.

### Store or migrate keys

Enter an API key in the settings for chat, embeddings, reranking or Brave Search and choose **Save**. For an existing installation, select the service at its saved address and choose **Import from old Keychain**. If macOS asks for your login keychain password, **Allow** is sufficient for that read. Import saves the key immediately. Repeat for each service you use. You can also enter the key directly. Enter the key again when changing endpoints.

On Mac, Inkstone stores these keys in `~/Library/Preferences/local.inkstone.desktop/credentials.json` with owner-only file permissions (`0600`). The file contains the keys in plaintext and can be read by programs running with your account’s permissions. Treat it as private. Normal chat, indexing, Wiki generation and search read the local configuration. The portable space backup omits the keys.

## Ask about sources

Before sending, check **Sources for this turn** beside the composer. Automatic mode in the document sidebar considers the question and conversation. For “Write one sentence acknowledging receipt”, check for **Chat · No note attached**. Choose **No notes** or **This note only** to set the scope explicitly. [Check key storage and sending scope](#services-and-privacy).

| What to look up | How to start | What to check |
| --- | --- | --- |
| A name, ID or exact phrase | Press ⌘⇧F for keyword search, or open a saved note and choose **Ask about this document**. | Keep the full identifier, suffix or original phrase. Inspect each match in context. |
| A passage | Select text in the editor or source and choose **Ask about selection**. | Edit the question and excerpt before sending. Change the scope to ask about text outside the selection. |
| A long note | Choose **This note only** and ask for a section-by-section summary. | Check citations from the middle and end. If **Continue reading** appears, review the current branch, note version and restored question before sending. |
| Several documents | In **AI chat → Add sources**, select up to five notes in one space. Temporary text files are also available. | Specify the fields, such as venue, time and owner. Check a source for each field and review the source labels again before following up. |
| A whole space | Choose a space under **Add sources** and select **Use entire space**. | Use 《full titles》 to single out notes. Check how many notes supplied evidence. An overview may sample the space. |

Enter sends, Shift+Enter adds a line and Enter confirms a candidate while a Chinese input method is composing. Choose **Expand chat** in the document sidebar to continue the same conversation. After checking a citation, return to the conversation and then choose **Back to editor** to restore your writing position and selection. Reselect the passage if the note changed.

### Check the arrival time against two notes

Try the [web demo](https://raistlinsha-plus.github.io/inkstone/?lang=en#qa-demo) with prepared answers and no key. To try live questions on the desktop, connect a chat model. Unzip the [workshop notes](https://raistlinsha-plus.github.io/inkstone/downloads/inkstone-2.0.4-workshop.zip) and import only `Announcement.md` and `Correction.md` from `en` into one empty space. Leave `START-HERE.md` outside because it contains the answers.

1. Open Announcement and ask only that note, “When and where can guests enter on 18 December?” It says **Pine Hall at 09:40**. Cypress Hall at 09:20 was for a previous workshop.
2. Attach both notes in **AI chat**. Ask “What changed for the venue and guest entry? What about volunteers?” Check the correction for **Bamboo Hall at 09:50**. Volunteers still arrive at 09:15. The workshop still starts at 10:00.
3. Switch to the entire practice space. Ask “When and where can guests enter? When does the workshop end?” Look for the correction’s citation. It explicitly leaves the closing time undecided. The start time cannot answer that question.

### Ask a follow-up about your notes

In the same conversation, ask “Which hall is the morning session in?” Check the citation, then ask “What about the afternoon? Is registration required?” If the last turn mentioned several subjects, specify the one you mean. Earlier answers help resolve references. Verify each claim against the current text.

Open **Sources for this turn** or follow citations to check the version, subject, time and conditions. For differences, totals or stock remaining after returns, check the units, inputs and individual returns. For conflicting sources, compare dates and scope. A relevant passage may support only part of an answer. If evidence is missing, add a note, ask for the missing field by name or leave it open in your draft.

Open **More answer actions (…) → Context for this turn** to see the services attempted, text character counts, source counts for the final request and the number of distinct sources cited. Token counts appear when a provider returns them. Older conversations may lack a request record. Open the actual source to check each claim.

### Copy, save or draft from an answer

Hover over your message or Tab to **Copy question**. Below an answer, copy the text or choose **Copy Markdown with sources** when available. Use **Save as document** to preview the Markdown and check the destination. When exporting a conversation, Markdown uses your chosen scope. JSON includes every branch and source snapshot. Inspect it before sharing.

For a completed answer with local citations, choose **Draft from answer**. Select up to 12,000 characters of answer passages. Check their cited excerpts and choose **Create local draft**. For example, use the revised venue and time to write three sentences for guests, keeping the closing time open. If citations conflict, evidence is missing or a source has changed, save a separate copy of any work you need and ask again with the current sources. **Plain draft without citations** drops verification marks. A model revision of a sourced draft can include up to 12,000 characters of draft and excerpts combined.

Open **AI chat** or ask a question about a managed note. On a completed answer, choose **Organize answer**, preview the note and citations, and choose a destination space. Select individual actions, edit their titles and due dates, then choose **Apply selected**. Use **Open note** to view the saved result.

<a id="scoped-writing"></a>

## Write from selected text

- **Revise a sentence.** Select text and choose **Rewrite selection**. Review the instruction, text, destination service and cost notice. Only this instruction and selection go into the dedicated rewrite request. Surrounding paragraphs, history, memory, web results, embeddings and reranking stay out. Review the differences and confirm replacement before saving. If the original changed, copy useful suggestions and reselect. Use Source mode for repeated phrases.
- **Draft from several notes.** Choose **New → Write from sources** or use the document selection actions. Pick one to five notes from the same space. Adjust the range in each and review the actual excerpts before sending. Check the draft and references, then save as a new note. Originals remain intact. The action creates no tasks or decisions automatically.
- **Resolve an uncertain save.** Keep the preview open and choose **Check and retry**. Inkstone checks the previous title and text against the save receipt and can retry the same save without regenerating. If you edited the draft meanwhile, check the previous result and choose **Save current draft separately**. After a successful save, use **Refresh list only** or open the note. Closing an unsaved preview loses its edits.

Canceling before submission prevents a generation request. Requests already delivered cannot be recalled. After a timeout, check the service record and charges. The selection-only limit applies to this rewrite tool. For regular chat, check sources, history and memory separately.

## Draft and revise without sources

Ask directly in **AI chat**, or choose **Write** under **Tools** in a narrow window. Select **Draft**, **Revise**, **Message** or **Checklist**. Enter the content, audience and length. Optionally select **Include an image brief** or **Extract to-dos**. **Review in chat** puts the draft in the composer for you to check and send. Generating an image, saving a note and creating tasks each require confirmation. Send any email yourself.

Choose where the change belongs. To work on an answer in **AI chat**, choose **Continue editing**. To update an existing Markdown note from a new report, open **File actions** in that note. Draft versions stay with the conversation. Updating a note requires a separate review of the selected paragraphs.

### Adapt an invitation for clients

Enable your chat model in **Models and settings**. Start a new **AI chat** with no sources. Try “Write an invitation for a briefing at 9 am on Friday in North Hall. Speakers should arrive 10 minutes early.” Wait for the answer, then adapt it for clients.

1. Choose **Continue editing** under the answer. This is available for completed direct answers up to 12,000 characters without attached sources or citations. Each answer candidate and conversation branch has a separate draft. You can edit the current text yourself and choose **Keep manual changes as a version**.
2. Expand **Requirements** and check **Audience** and **Character limit**. Under **Keep verbatim**, enter one phrase per line, such as “Speakers should arrive 10 minutes early.” Put ongoing conditions in **Persistent instructions** and the next change in **What should change?**
3. Expand **Send draft and instructions only** to check the model, endpoint and instructions. **Generate revision** makes one potentially billable text request. **Stop generating → Stop now** keeps your draft and instructions. The provider may already have received the request. Review any interrupted instructions before retrying.
4. Select **Show changes** to compare paragraphs. If a required phrase is missing or the draft exceeds the limit, edit the suggestion or adjust the requirements. Check who needs to arrive early. **Accept this version** updates the draft. **Keep current draft** discards the suggestion. Use **Save as document** to create a note.
5. In **History**, choose an earlier version and **Restore as new version** to keep writing. Inkstone retains the most recent 20 versions locally. Reopen the same answer to continue. Deleting the conversation removes its drafts, so save a separate copy if you need one.

To edit a particular passage, select its words in a direct answer and open **Revise a passage** from the additional answer actions. Check the displayed text before generating. Preview the full draft to check where the revision will appear, then save a copy. If there is no selection or the text cannot be located, explicitly choose a paragraph. On a sourced answer, use **Check a claim** to inspect its evidence.

### Refer to an earlier answer or retry

Try “Take option three in the second reply. Keep the date and use one sentence.” If the reference is unclear, find the answer in the current branch, bring its text back to the composer and review the instructions before sending.

While a reply is streaming, open another conversation to work on a different question. Two conversations can generate at once. A third waits in the queue. Return to the original chat for its answer. If the connection drops, review the text received before choosing whether to retry.

If a reply stops or loses its connection, use **Regenerate** below that reply. When another chat model is configured, choose **Regenerate with a different model**. In the document sidebar look under **More answer actions (…)**. Retrying sends the original question again and can incur another charge. You can keep composing your next question in the same input field.

<a id="edit-question"></a>

## Edit a question and keep the original conversation

1. In the conversation list, choose **More conversation actions (…) → Rename conversation** on a row. Use a recognizable title such as “Photo walk · station change” and select **Save title**. Archive a conversation to put it away for later.
2. Find a previous question and choose **Edit question** beside it. Edit in place. Return adds a line. Esc or **Cancel** keeps the original. Finish composing accented or East Asian text before submitting.
3. Review the original source scope and web restrictions. Any unsent text in the main composer stays in place. Choose **Resend** or press ⌘Return on Mac or Ctrl+Enter. If the question includes a URL, check which domains will be visited before confirming. Another model request can incur charges.
4. The revised question starts a new branch from the same parent. The earlier question, answer and later turns stay on their old branch. Open **Other branches** and select the last follow-up from the original branch to return. Choose **Regenerate** instead if you want another answer to exactly the same question.
5. Before leaving, resend or cancel your edit. If the request was not sent, you can keep editing in place. Restore an archived conversation before editing a question.
6. When an answer includes a Mermaid diagram, check the rendered relationships against its explanation. If a diagram cannot render, inspect its source or ask for corrected Mermaid syntax. A diagram can illustrate a claim without verifying it.

**Delete a conversation.** Save any answers you need first. Choose **More conversation actions (…) → Delete conversation…** on that row. Check the title and counts. Memories and task progress stay available but lose their link to the chat unless you select the option to remove them too. **Delete conversation** removes the chat, answer variants, source snapshots, drafts and related revision drafts. Your documents, companion progress, older backups and exported files remain.

## Find a discussion and control memory

Open **Search past discussions** from the chat tools. Search for a phrase, part of a reply or a file name. Read the selected reply and branch summary. Use **Open original** for context. Where available, **Use my words this turn** attaches an earlier question for one turn. The discussion can remind you what you were doing. Verify factual amounts in the sources.

1. Under **Memory and progress**, choose the scope and expiration. With **Resume manually** you select a card. With **Auto-resume**, a new plain chat may pick one relevant task added in the last 14 days after enabling it. Try a line such as `Next step: charge the camera`. Inspect or remove the suggestion before sending. Restricted source questions use applicable formatting preferences only.
2. For a preference, type `Remember: use tables for comparisons` on its own. Confirm when a local action is shown. If you see no confirmation, open **Manage memory** and check manually. Inspect a card’s **Usage history**, correct it or forget it.
3. **Exclude all this turn** skips cards once. The conversation is still saved. Choose **Temporary chat** to keep a conversation out of regular history. A connected provider still receives your questions. Forgetting a card leaves saved conversations and prior provider requests intact.

**Keep an answer preference.** Open **AI chat → … → Memory and progress**. Choose a scope and expiration. In manual mode, select the progress card you want to resume. Temporary chat skips long-term memory but still sends your question to the selected provider.

## Tune space search

Use **Search & resume** for note text or narrow a full search to a document. When earlier hits are stale, Inkstone looks for valid replacements. If some results may be missing, narrow the scope, use a more specific term or refresh the index. A fallback to keywords can miss passages with similar meanings but different wording.

If an answer misses a document, choose **Test this question in the space** on the answer, or open the **Space settings** gear beside its name. A chunk is a passage indexed for retrieval. Check that the note is indexed before changing the chunks or model.

Each index card in **General** counts documents. Select **Documents**, **Included**, **Keyword ready** or **Vector ready** to see the matching list. If keyword search misses documents, click the number of unsearchable documents to check for skipped files, missing chunks or indexes that need review. **Vector ready** uses the current model. **Vector storage by chunk** counts individual chunks and includes older vectors.

1. In **General → Sources and search**, choose the current space or document, then **Build index** or **Update index**. Automatic refresh reads a limited amount. Update large spaces manually and check the status by document. After an interruption, update again to skip notes that are still current.
2. Test a distinctive phrase. If a note is included but has no chunks, check for extractable text, exclusions and unfinished indexing. Standalone JSON files are skipped by default. Index an individual file as the current document to include it.
3. Keywords can miss paraphrases. To try hybrid retrieval, configure an embedding model, build vectors for the selected notes and rephrase the question. Inspect the passages and citations. Vector counts alone cannot tell you whether a question has an answer.
4. Open a matched chunk or go to **Files & index** and compare it with the original. Choose **Merge with next** to reconnect a sentence, split unrelated material or **Exclude from search** for a repetitive contents list. Choose **Return to test question** to compare. Use **Roll back last update** when a record is available.
5. Before changing many notes, try one under **Retrieval → Splitting preview**. Read the overwrite warning before automatically splitting a single note again. Repeat the question under **Retrieval & testing**. Set space-specific models, instructions and web permissions under **Answers**. After asking again, expand **Compare the answer before changing rules** to check citations.

When changing embedding models, **Clear vectors only** removes vectors from the space and rollback copies while preserving keyword search, manual chunks, exclusions and rollback history. **Clear index** also removes manual work and rollback history. Check the service and cost before rebuilding vectors.

> **Exclude from search** affects space retrieval only. Asking about the document directly, exporting it or backing it up can still include those passages.

## Extract and verify properties

**Which tool should I use?** Open **Manage this space**. Choose [Properties](#extract-and-verify-properties) to compare a field across notes or [Knowledge graph](#knowledge-graph) to follow a relation such as a paper’s author. [Compare both with space Q&A](KNOWLEDGE.en.md).

**Trace a value to a note.** Open **Manage this space → Properties**. Extract with local rules and review each value. Once indexing finishes, select the space in chat and enter `/property Event ID`. Citations require confirmed values that still match the source. To tune retrieval, compare chunking strategies in space management before applying a change.

1. In an active local space, open **Manage this space → Properties**. For a new table, choose **Events**, **Reading**, **Research** or **Custom property**. With **Events** in English, save `Event ID: RD-017` and `Place: East gate` on separate lines in a Markdown note. Local rules match field labels outside code fences.
2. Choose **Local rules → Sample 3** for a small batch. Check the count on **Extract** before continuing. To target specific notes, select them on the space home page and choose **Extract properties**. This temporarily ignores the saved search and filters but keeps the sort order. Use the regular **Properties** entry to reopen the saved view.
3. Open a cell, check its source line and choose **Confirm and lock**. To connect two notices, choose **As a new entity** for the first ID and select the same entity for the second. Inspect both notes under **Relations**. A linked ID in this table does not create graph facts automatically.
4. Under **Ask the table**, choose **Place** and group by the linked **Event ID**. Filter for **Conflicting** or **Missing** and compare the original lines. In space chat, the local command `/property Event ID` needs current indexed text, a locked extracted value and matching evidence. A manually entered value alone cannot supply that citation.

**After an edit.** Locked cells survive extraction. For **Source changed**, open the current note, check the original line and choose **Unlock** before extracting and confirming it again. Use **New or changed** to find affected notes. Check **Partial** rows for text outside the excerpt. A note with excluded or unverified chunks may be skipped.

**Before sending.** Local rules handle up to 200 notes per batch. **AI assisted → Preview** prepares up to 10. Check the service, model, field definitions and text for each note. Confirming sends separate requests to the configured service and may incur charges. Review the candidates before accepting them.

### Reuse locked properties in batches in 3.4

1. In **Properties**, select the notes, check the scope and choose **Map to graph**. If the button is missing, verify and lock a current extracted value with a source line. You can also open **Knowledge graph → Map properties**.
2. **Match by name** looks for a unique graph field for each column. Check the entity type, units, dates and any notice about adding field aliases. Choose **Skip this column** for fields you do not need. **Remember for this space** keeps your choices locally for this space. Check them again if definitions change.
3. Work through up to 50 notes per batch. Select a row to check its quote and inspect **Excluded** for reasons. Check the selection count before choosing **Add to review**. Existing decisions are preserved. Conflicting, outdated and hand-entered values alone cannot be used. Confirm and save in the graph. This process leaves the table unchanged and keeps namesakes separate.

### Resume an interrupted extraction in 3.4

Return to **Properties** or graph **Sources** in the same space. For an unfinished local batch, check the counts and choose **Resume extraction**. Inkstone checks field definitions, versions and source access. Changed or inaccessible notes are skipped. Retry a single local note directly.

After **Model extraction paused**, **Restore results** recovers completed items only. If delivery is unknown, check the provider’s request history and charges before previewing and confirming another submission. For a version or field mismatch, try restoring the previous settings and choose **Check progress again**. **Clear progress → Confirm clear** discards unsaved results for this batch. Review and save your work after extraction. Progress records cannot replace a backup.

## Knowledge graph

On the home page of an active local space, open **Manage this space → Knowledge graph**. Use this entry point when following older exercises. Start with the [budget and author exercises](DELIVERY-v3.3.0.en.md). To follow relations across notes, try the [event and duty roster](DELIVERY-v3.2.0.en.md). Both work without a model key.

### Try an answer before adding your own notes in 3.4

- With an empty graph, open **Sources → See an answer with sources**. Try both questions. Find the budget of **1200 元** on line 3 of 项目计划.md. Check both notes for the employer **白鹭社**. The example runs without a key and leaves your space unchanged.
- Under **Use your own notes**, add missing fields from **Projects & decisions** or **Research & claims**. Select one note and choose **Extract locally**. Confirm one supported fact in **Review**. If there is a suggested question, choose **Save and ask** to run it after saving successfully. For a saved graph, use **Ask this question**. Other pending items remain available.
- Without a suggestion, save and open **Ask graph**. Give the entity, field and date where needed. Follow the [budget, mapping and namesake exercises](DELIVERY-v3.4.0.en.md) to check the results.

### Choose what to track

Under **Schema**, preview **Projects & decisions** or **Research & claims**. Choose **Add to schema** and save the graph. Templates add missing definitions. Copy the sample into a note yourself. Check existing fields for compatible types and units. You can also define your own fields.

| Goal | Setting | Example |
| --- | --- | --- |
| Recognize different labels | Enter **Field aliases**. Keep names and aliases unique within each type. | Both 项目预算 and Budget can refer to 预算. |
| Distinguish projects with the same name | Select **Use as identity key** on a single-value text field. For composite keys, all parts must be known. | Project ID PX-17 |
| Track changes over time | Select **Track by effective date**. Add an Effective date column to a table or prefix the line with the date. | `2026-05-01，进度：试用` |
| Look up projects by owner | Define a relation and its target type. Check the inverse label and whether multiple values are allowed. | Link a project to a person through its owner. |

**Reuse schema** copies types and field definitions, including extraction hints. Check the hints for private details before sharing. Entities, quotes, facts and decisions about namesakes stay in the original space.

### From notes to reviewed facts

1. **Extract.** In **Sources**, start with one to three saved Markdown or TXT notes and choose **Extract locally**. Notes with excluded or unresolved chunks may be skipped. For a partially failed batch, read the messages and choose **Retry failed notes**. For **Preview model extraction**, select one note. Check the model, service address, excerpt and schema hints before choosing **Send this note**. This sends the previewed text and schema to the service and may incur charges.
2. **Review.** Open the source title and line number to verify the evidence. Bulk approval covers visible local properties without conflicts. Confirm each relation and model candidate individually. To fill a gap, select an entity in **Explore** and choose **Add fact**. Pick a field, note and source line. Enter the exact value or relation target. **Map a verified property** offers confirmed values matching this revision. Check numbers, units, dates and relation directions. Personal judgments without source support stay out of local answers and totals.
3. **Resolve namesakes.** Under **Review**, clear the search and choose **Pending** or **All** to see suggestions. Compare sources and IDs side by side. If they match, choose **Same entity**, check the retained name and choose **Confirm link**. Merging preserves review decisions. Resolve conflicts separately. Choose **Different entities** and save to remember a distinct pair, or choose **Decide later** if unsure.
4. **Resolve conflicts.** Under **Review → Conflicts**, compare the quotes for a single-value field. Choose **Select value**, check how many confirmed alternatives will move to history and how many candidates will be rejected, then choose **Confirm current value**. Leave a conflict pending if unsure. Use **Reopen** to revisit a decision.
5. **Save.** After a split, rename or alias change, check facts that returned to pending. You can undo changes before saving. Choose **Save graph** before querying.

### Choose the scope

- **Ask graph** searches only the saved graph in this space. Try “What is the budget of PX-17?” Open **Supporting facts** to verify the source. For multiple matches, compare the source lines and try a full ID, exact date or more specific relation.
- **Choose a record for one question in 3.4.** Under **Which record did you mean?**, check the note, line and quote. Select a record and choose **Use for this question**. You can cancel or choose again. Inkstone rechecks versions and permissions and runs the original question again. If evidence is missing, inspect the source. The records stay separate. With graph use enabled, the latest eligible whole-space reply also supports this choice. The preview leaves your saved conversation unchanged.
- **Follow up.** With a verified answer for one identified entity, ask about a different field. For a full total with one explicit season, try “What about autumn?” Check the preview before querying, or choose **Edit full question**. For a dated field, write a new question with the date. Copy any questions you want to keep before switching views.
- **Totals and subtotals.** If your projects have a region field and confirmed regions and budgets, you can ask for a regional total. For dated numbers, specify one effective date. Check included, excluded and unresolved records for duplicates, outstanding corrections and incomplete sources. Even a complete total covers only records in the graph.
- **Use in space Q&A** starts off. Save the change to allow direct local answers to eligible whole-space questions. Regular Q&A can continue searching notes when the graph lacks evidence. Explicit attribute filters and confirmed relations can supply passages alongside keyword, vector and Wiki results. Evidence checks still apply. Do not rely on direct answers with specific notes, attachments, a selection, restricted follow-up sources, explicit web requests, general chat, keyword-only search or strict reranking. Regular Q&A can send selected passages to your configured service.

### After editing a note

A changed note loses its old evidence in current queries. In **Sources**, extract the note again and inspect **Review source changes**. Check the changed and unverified counts before choosing **Cancel update** or **Add batch to draft**. On save, prior decisions can carry over if the quote is unique and the entity, field and value still match. Review changed facts, save the graph and repeat the question to check the citations.

Removing a source clears its facts and orphaned entities. Recheck names, aliases and relations for shared entities. The original note stays searchable. Keep a full library backup. Markdown exports and schema templates alone cannot restore the graph.

## Review changed sources

1. Reopen **Manage this space → Knowledge graph** after editing a note. Old evidence is hidden. Save or undo earlier edits first.
2. Choose **Review changes**, select up to 20 notes, then **Preview changes**. Compare kept, changed, new and retired counts. Paths distinguish duplicate titles.
3. Stage the selection to review affected lines first. Use **Show all pending** to include earlier work. Restore access to unavailable notes before trying again.
4. Confirm or reject the evidence. Undo a step or choose **Discard batch** to discard every unsaved change since staging. Save pending work or use **Save and ask** when a question is suggested.

[Try changing a budget](DELIVERY-v3.7.0.en.md)

## Maintain knowledge topics

For a recurring question, collect sources into a topic, prepare a draft and publish the checked findings. Choose **Ask about this topic** and check its name and published revision. Suggested questions fill the composer so you can edit them before sending.

### Choose passages for a topic

In a note, choose **Create a topic**, select a new or existing topic and its sources, then **Review excerpts**. Jump to **Start** or **End**, choose a section or use **Set range**. For a long single line you can select up to 1,200 characters at a time. Line and character numbers start at 1 and include both endpoints. **Preview range** lets you check for complete sentences. Inspect the text excluded from this request.

Switching excerpts is local. Choose **Confirm sources and prepare draft** to send the selected material to your configured provider. A manual excerpt does not grant future full-document access. Existing ongoing grants are unchanged. Compare with the previous publication before publishing. The new draft replaces the published topic and does not automatically merge its earlier citations.

The reading record covers manual runs for this topic and source version. Use **Select unsent text** to inspect gaps before starting another run. A source change invalidates the old progress. If delivery is unconfirmed, sending again may incur another charge.

### Manage space-wide permissions and review

1. Open **Manage this space → Knowledge topics**. Review the topic and provider. Choose **On demand**, **Prepare drafts** or **Publish routine updates**. Select the documents allowed for ongoing full-text processing separately.
2. Save the scope and maintenance settings. Read topics or review drafts in Documents. You can also start a draft from an eligible citation on an answer. Check the excerpt before confirming.
3. Open **Pending review** and select a change. Compare it with the earlier publication and check each document, line and excerpt. For conflicting values, check dates and scope. A claim supported by one note applies only within that note’s context.
4. Choose **Publish changes** after checking. For weak evidence, use **Publish source excerpts only** where available or reject and compile again. Published topics link to sources. Line numbers on old excerpts refer to earlier versions.
5. When a source changes, compare previous citations with current lines. To revoke a source, choose **Review items to clear**, inspect the affected topics, revisions and pending changes, then **Confirm save and clear**. Related history is also cleared. The original note stays in the space. Compile again from the remaining sources.

From a source note, open the affected topic, compare the changed statements with the new passages and publish only the checked items. Reopen the review for the remainder. When the source changes during review, refresh the proposal before accepting it. Recompile using the current scope after a source is revoked.

## Compare two proposals in the workbench

One note can provide both support and objections. Select the two distinct passages and inspect each against its original before recording a decision. If the brief covers more than twelve notes, explicitly choose the twelve to compare.

Should your book club meet on the lawn by the river or pay an extra CNY 400 for an indoor space? The 4.0 exercises call these venues North Bank and South Bank.

Create two Markdown notes in the same writable space. Copy each block into a separate note and save both. The comparison runs locally without a model key.

**North Bank.md** · Reading on the lawn

```md
# Project: North Bank reading group
Budget: CNY 1200
Support: Books can be reused
Objection: We have no indoor option if it rains
Task: Confirm an indoor backup venue
```

**South Bank.md** · Renting a room

```md
# Project: South Bank reading group
Budget: CNY 1600
Support: Indoor venue confirmed
Objection: Rent cuts into our book allowance
Task: Request a breakdown of rent
```

1. In **Documents**, open the settings beside your space name. Under **Manage this space**, open **Workbench**, select North Bank followed by South Bank, then choose **Read & compare**. You can choose 1–12 saved `.md`, `.markdown` or `.txt` documents.
2. Inspect amounts A and B. The first two clear amounts in source order are used initially. Choose a different pair if needed. The difference is B − A. South Bank costs CNY 400 more. Select a document name and line number to see the surrounding lines in place. Check the project, currency and amount. Choosing **Open source** leaves Workbench and discards unsaved edits. The comparison understands CNY, including 元 and 万元. Other currencies remain visible as quotes without conversion.
3. Read the arguments for and against each proposal. Write a recommendation such as “Check the indoor backup at North Bank before spending the extra CNY 400.” This is your judgment. Select the supporting passages. Use **Add task** beside a proposed action, edit its title and set an optional due date. You can also choose **New task**. Checking a passage alone adds a citation. Adding a task locks its citation. To deselect the passage, remove the linked treview first. Each note can include up to 48 passages and 12 tasks.
4. To preserve the reasoning, choose **Record decision** during **Review & draft**. Check the evidence and confirm in the separate dialog. Later, open **Decisions and comparisons** to check the original lines. Its separate fixed-scope comparison can revisit two to five project notes.
5. Choose **Preview work note** to inspect the Markdown. Copy the text, return to editing or choose **Create note**. The new note contains your selected tasks as `- [ ]` lines. The source notes stay intact. If you picked the wrong tasks, choose **Undo note** on the result screen before opening the note. This moves the unchanged working note to Trash. A separately saved decision stays in place. After editing a saved note, review changes in the note itself.

**No difference shown?** Check for two explicit budget labels with numeric amounts in the same supported currency. A line like “plus travel” needs an actual number. For a source with an original budget and a revision, choose the applicable amount yourself. A partial view may omit long or repeated entries. Open the note before concluding that something is absent.

## Organize an existing collection

Start with the two notes above. In **Manage this space → Organize**, select your materials and choose any combination of outputs.

| Question | Choose | Before saving |
| --- | --- | --- |
| What does each project cost? | Properties | Check values, quoted lines, units and existing columns. Review any manually edited cells separately. |
| Who leads the project, and where do they work? | Knowledge graph | Check direction and identity codes. Matching names alone can be ambiguous. Try the [two-note exercise](DELIVERY-v3.8.0.en.md). |
| What objections did reviewers raise? | Topic drafts | Check arguments on both sides and outstanding questions. Review and publish separately under **Knowledge topics**. |

- **Try local processing first.** Each batch holds up to 20 notes. For larger collections, open **Batch queue** and select the whole space or matching notes. Review the local sample, estimated workload and batch count. Check each batch before saving. You can pause, continue or retry failures.
- **Choose model help deliberately.** Local rules work best with explicit labels. For prose, inspect the passages, destination service and overall request limit before approving a model batch. Your per-request estimate is for planning. The provider determines the charge. Stopping cannot recall a request already sent.
- **Check permissions separately.** Watching changes locally, sending passages to a model and publishing a topic have separate controls. Enable graph use for space questions only when you want it. After a source edit, check affected records from Overview. Resolve excluded text, stale passages and ambiguous identities before relying on the results.

## Ask your own notes first

[Try two short notes](DELIVERY-v3.7.0.en.md). Save and index them. Ask where a project lead works or compare project budgets. Check matching IDs and open the quotes. An answer table does not create a persistent sheet.

Choose **Manage this space → Knowledge topics** for draft preparation. After a change, choose **Check impact** in **General**. Eligible linked values can be updated with the graph. Review other locked cells separately.

## Catch up on changes

To see affected decisions in your briefing, check **Prioritize changes when reviewing this space** when saving a decision. Tracking must still be active. Open **Manage this space → Changes**, enter “North Bank” as your watch term and choose **Enable local briefing**. This sets a baseline. Change the North Bank budget, save the note and return to **General** to see the notice. Use **Only matches and impacts** to narrow the list. Check the source, then review any affected decisions. **Draft update** prepares editable text you can copy. Nothing is sent automatically. Mark individual items or the displayed page as read. **Turn off and clear** removes local tracking for the briefing.

## Move knowledge between spaces

[Make a full backup](#back-up-and-recover) first. Knowledge transfer moves reviewed work between spaces that have the same original materials. Back up documents, attachments and application state separately.

1. In the source space, open **Manage this space → Backup & transfer → Export**. Properties, graph and topics are selected initially. Opt in separately for decisions. Choose **Preview contents**, inspect the list and save the `.inkknowledge` file. Keep it private. It may include quotations and personal records. Memory cards, credentials and ongoing permissions stay behind. Decisions retain verifiable revisions. Generated comparison snapshots and tracking settings stay in the original space.
2. Add the original files to the destination space and let indexing finish. Open **Knowledge transfer → Import**, select the categories, then **Choose file and preview**. Preview is read-only. A renamed file can match when its contents are identical and the match is unique. The app skips ambiguous duplicates.
3. Inspect available, existing, conflicting and unverified entries. A different existing graph is kept intact. Use another space if you need both graphs. Missing or unverified originals cannot serve as current citations. Preview again after restoring a missing original, changing a selection, editing sources or letting the 15-minute preview expire.
4. Only use a trusted package. Select **Import available items**. Check properties, graph and decisions, then review imported drafts under **Knowledge topics**. Graph use in space questions starts off. Repeating an identical import marks existing items and preserves conflicting local edits.

## Update a paragraph from a weekly report

1. Import a Markdown brief and a report into the same space. Select a paragraph in the brief and choose **File actions → Update from new sources**, or select a space and open **AI chat → Write → Update a brief**. Check the selected paragraphs. Select manually if the passage occurs twice. Headings, tables, pictures, tasks and code stay in place.
2. For **Sources**, choose 1–5 notes or one current published topic. For notes, choose a section or **End**. Check the line numbers, dates, conditions and excluded text. For practice, unzip and import both [sample notes](https://raistlinsha-plus.github.io/inkstone/downloads/brief/brief-en.zip). Select the checklist paragraph in Harbour brief and the **Closing decision** section in Weekly report.
3. Enter instructions such as “Update only the checklist deadline. Keep the walkthrough date and all open decisions.” Choose **Preview request**, check the paragraphs, excerpts, model and endpoint, then **Send and suggest changes**. The brief is for comparison. Each confirmation can make one billable text request.
4. Open **Evidence** next to a suggestion. Check that 14 December applies to the checklist and the walkthrough stays on 11 December. If you use **Edit wording**, check the quotes, save, then select that suggestion again. **Apply selected** writes only the checked paragraphs. Issues marked for review stay out of the note.
5. To change an existing task, choose **Review related tasks** on the receipt and verify the deadline or follow-up date separately. Scheduled work sessions stay in place. Use **Local updates** to resume or undo. For a full reversal, undo date changes first, then the note changes. Clearing a record also clears its source links and undo information while leaving saved files in place.

### When the source changes again

After applying an update, reopen the brief when a source changes and choose **Review changes**. This check covers passages with an adoption record. Importing two files alone creates no link. Compare **In this brief** with **Current sources**. The original sentence may have moved, changed, become ambiguous or disappeared.

- If the conclusion still holds, choose **Reviewed · Keep original**. Reviewing and keeping the original are local operations. A later source change can alert you again.
- If a revision is needed, choose **Prepare update** and check the current excerpts before generating. If a paragraph was edited by hand or occurs more than once, select it and the sources again. For an outdated topic, use **Review topic**, review and publish the update, then compare against the latest publication.
- **Sent** records a transfer and **Cited** identifies text used as evidence. Neither confirms that the whole report has been checked. Use **Next unsent** when available. **Delivery unknown** means a retry might incur another charge. Recheck the range after a source changes.

[Try a one-paragraph update in the web demo](https://raistlinsha-plus.github.io/inkstone/?lang=en#brief-demo)

## Prepare and follow up on a meeting

Open **AI chat → Write → Meeting templates**. Enter your instructions and duration, then select the notes. Open **Choose section or end** for each note and inspect what is included and left out. Each note contributes up to 3,000 characters. Choose **Prepare and review sources** before sending for an agenda, suggested actions and an invitation draft. You can go back to chat during generation. Reopen the local job later and review the agenda and invitation before saving each to the space.

Save the minutes. Choose **Review meeting minutes** in **File actions** or **AI chat → Write → Meeting templates**. Check the selected note, model and sending scope. Review **Decisions**, **Actions** and **Open questions** against the source lines, especially owners and due dates. A meeting held only to share information may have no actions. Choose **Save follow-up note** to keep the review.

To write tasks, enable **Try individual task updates** for this review. Choose a new or existing task for each confirmed action and check the space, note and date. Confirm individually, then open the task or choose **Undo this action**. If someone edited the task, inspect the current version first. Next time, choose **Follow up a previous meeting** and select the last minutes to see unfinished work. Keep a proposed delay under open questions until it is decided.

## Connect a local tool

Open **Models and settings → Workbench and advanced settings → External tools**. Give each tool a read-only connection to one managed space. Access covers current and future ready documents. Use a dedicated space to share fewer files. The tool can use `inkstone-cli` to search the existing keyword index and read cited lines. Revoke its separate connection token at any time. Manage text already retrieved and subsequent transfers in the external tool.

In the source checkout, build it with `cargo build --locked --release --manifest-path src-tauri/Cargo.toml -p inkstone-cli`. Run `src-tauri/target/release/inkstone-cli --help` for its commands. [Pairing and query examples](EXTERNAL-TOOLS.en.md)

<a id="my-data"></a>

## Back up and recover

Open **My data and backups** in the document workspace’s space tools.

| Goal | What to check |
| --- | --- |
| Keep a library copy before upgrading | Choose **Estimate backup size**. Check the directory, count, missing items and limits. Use a new filename and keep the previous verified ZIP. |
| Check what can be restored | Compare creation and verification times. Check notes, attachments, recovery drafts, history, reading references and desk groups. Investigate missing links even if counts match. Verify again if the ZIP changed. |
| Read your notes in another editor | Expand **Portable export · notes and attachments**, select a space and choose **Review export**. Include retained originals as needed. Unzip and open the reading index at the root. Test images and relative links. To import again, choose only the document subfolder. This export omits history and chats. |

Keep external originals and studio files separately. Quick drafts, reading positions, exclusions, device settings, credentials and local tool grants do not transfer in a full backup. Save quick drafts as notes first. Calendar projections and keyword indexes can be rebuilt locally. Regenerating embeddings may involve remote requests and charges.

### Share only the files you intend

- For text alone use **Export file**. Choose **Export with attachments** for the note and eligible embedded images. Select **Include linked notes and their links in this space** only when you intend to follow those links recursively.
- **Export space** on the space home page includes available documents and, by default, retained PDF, Word and photo originals. Clear the originals option to narrow the scope. Check image previews, recognized text and saved descriptions. Trash, history and other spaces stay out of this ZIP.
- Under **Review ZIP contents**, check the count, names and missing items. Resolve omissions or adjust the scope and refresh the list. Unzip once to inspect pictures, text, URLs and links before sharing. To bring these files into another space, use **Import documents** there and select the extracted folder.

### Verify a backup and recover work

Save forms, apply or cancel edits inside blocks and wait for active replies to finish. Open **My data and backups**. A full backup covers text, attachments, folders, history and recovery drafts across managed spaces. It may also include chats, topics and other local records. Check the verification report. Store backups, external originals and credentials separately. Sharing archives cannot restore a whole library.

1. Select **Choose parent folder**, enter a new ZIP name and select **Create and verify backup**. Check the path and file count. The limit is 50,000 files, 128 MiB per file and 2 GiB total before compression.
2. First select the local space that should receive the copy. Under **Verify an existing backup**, select a backup ZIP and choose **Verify manifest and files**. Once verified, use **Recover one note** to filter by title or space. You can include a note in the backup’s trash. Check its contents and attachment count, then **Save a new copy**.
3. The copy goes into the current space. Existing documents stay intact. Single-note recovery copies the note and its own attachments only. History, chunk rules and task-calendar relationships are outside its scope. Check images, links across notes and tasks. Update the index as needed.
4. For a full rehearsal, choose a parent folder and a new directory name. Select **Create restored copy**. Inspect the result. Inkstone keeps using the original working library. On a different Mac, configure service keys again and rebuild indexes as needed.

Before upgrading, keep the previous app and a matching library snapshot. Before rolling back, save new work and attachments separately and verify a fresh backup of the current library. A rehearsal does not switch libraries. Never replace new work with an earlier snapshot. [Local upgrade and rollback guide](LOCAL-INSTALLATION.md)

## When a result looks wrong

| What you see | What to check |
| --- | --- |
| Search finds a note, but the answer lacks evidence | Open the citations and check the selected scope. For hybrid retrieval, use **View document index** to check that the note has a current index. |
| A Wiki topic misses a conclusion | Review the allowed sources, pending changes and dated excerpts. Add or update a source and compile it again. |
| A reply is empty or interrupted | Check provider status, model ID, endpoint, key and any text received. Retry from the original turn if needed. |
| A task is missing from this week | Open **All tasks**, check its due date, follow-up date, time slot and time zone. Tasks with no dates appear in the task list. |
| A note was deleted or import was interrupted | Restore the copy from the trash. Check affected versions, attachments and topics before permanent deletion. For interrupted operations, open **Recovery and diagnostics**. |
| A companion is missing | Open companion preferences at the bottom of the chat sidebar. Check whether the character is hidden or set to **None**. |

## Practice and reference

**Try an offline correction.** Open **Offline practice · Compare two notices**. Use Friday’s correction to move the Saturday shoot to the east gate at 15:30. Check that dinner and the deadline stay put. Before saving the note and task, check **Save to space**. If the space was archived, choose another destination. Your task stays in the form. Both notices are fictional. No API key is required.

**Try a whiteboard and a Gantt chart.** Try the [photo walk](DELIVERY-v2.6.0.en.md) to create documents in a folder, draw a flowchart, export a selection and schedule tasks on a Gantt chart. For quick notes, clipping, gallery, boards, Studio and the desktop companion, follow the [2.4 weekend journal](DELIVERY-v2.4.0.en.md).

[Workbench walkthrough](WORKBENCH-v2.0.zh-CN.md) and [library guide](2.0-LIBRARY.zh-CN.md) (Chinese) · [Two-note workshop](../examples/v1.18-workbench/README.md) · [Cross-document exercise](../examples/v0.7.3/README.md) · [Evaluation cases](../evals/v2.0.4/README.md) · [Known limits](KNOWN-LIMITATIONS.md#document-qa) · [Changelog](../CHANGELOG.md)

These older screenshots illustrate the workspaces. Current controls may differ. [Document workspace in English](assets/v1.2.0-beta.1/en/workspace.png) · [Answer with citations in the English chat workspace](assets/v1.2.0-beta.1/en/answers.png) · [A generated reading-event poster, ready to save in the Event posters folder](assets/v1.4.0/en/create-image.png) · [Tasks in the English interface](assets/v1.2.0-beta.1/en/tasks.png) · [Calendar in the English interface](assets/v1.2.0-beta.1/en/calendar.png)

For earlier workflows and test results see the release archives. [v1.18.1](DELIVERY-v1.18.1.en.md) · [v1.16.0](DELIVERY-v1.16.0.md) · [v1.11.3](DELIVERY-v1.11.3.en.md) · [v1.7.0](DELIVERY-v1.7.0.en.md) · [v1.5.0](DELIVERY-v1.5.0.en.md) · [v1.4.1](DELIVERY-v1.4.1.md) · [v0.9.6](DELIVERY-v0.9.6.md)
