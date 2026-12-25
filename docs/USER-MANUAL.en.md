# Inkstone desktop user guide · v4.0.0

**4.0.0 · Build 10341**　[Release notes](DELIVERY-v4.0.0.en.md) · [Installation and first run](QUICKSTART.en.md) · [Development history](HISTORY.md) · [简体中文手册](USER-MANUAL.zh-CN.md)

Just installed? [Write a note offline](#first-steps). Have Markdown files already? [Import a copy](#import-files-and-check-for-changes). Connect a model when you want AI help.

| I want to… | Go to |
| --- | --- |
| Write or draw | [Markdown](#edit-markdown-and-charts) · [Formulas](#write-formulas-and-explore-answer-cards) · [Mind maps](#edit-a-standalone-mind-map) · [Whiteboards](#sketch-a-route-on-a-whiteboard) · [Images](#view-and-create-images) |
| Chat or ask about notes | [Connect a model](#services-and-privacy) · [Ask about sources](#ask-about-sources) · [Revise a draft](#draft-and-revise-without-sources) · [Memory](#find-a-discussion-and-control-memory) |
| Search and organize | [Search settings](#tune-space-search) · [Properties](#extract-and-verify-properties) · [Graph](#knowledge-graph) · [Wiki](#maintain-knowledge-topics) · [Batch review](#organize-an-existing-collection) |
| Plan my week | [Tasks and calendar](#tasks-and-calendar) · [Companions](#read-with-a-companion) |
| Compare notes and catch up | [Workbench](#compare-two-proposals-in-the-workbench) · [Source changes](#catch-up-on-changes) · [Update a brief](#update-a-paragraph-from-a-weekly-report) · [Meetings](#prepare-and-follow-up-on-a-meeting) |
| Look after my files | [Back up](#back-up-and-recover) · [Move knowledge](#move-knowledge-between-spaces) · [Connect a tool](#connect-a-local-tool) · [Troubleshoot](#when-a-result-looks-wrong) |

## First steps

A new, empty installation opens in **AI chat**. Choose **Documents** on the left and open **My documents** to try local files first. Hover over a navigation icon or Tab to it to read the label. Upgrades preserve existing layouts and custom space names.

1. In **My documents**, choose **New → Document**. Enter “Chasing the sunset”, leave the format at Markdown and select **Create**.
2. In **Editor**, type “Saturday at 3 pm by the south exit. Bring the tripod.” Press ⌘S, then search for “tripod” with ⌘⇧F. Pick the passage to return to the note.
3. Add “Charge the camera” with **Insert → Task** and save. In **Calendar → Week**, drag the item from **Unscheduled** to Friday evening and save the time slot. [Try this with a Markdown checklist](QUICKSTART.en.md#write-your-first-note)

[See a photo journal](assets/v3/demo-en-editor.png) · [Try a sample answer in the browser](https://raistlinsha-plus.github.io/inkstone/?lang=en#photo)

### Try a prepared answer offline

Open **My documents → From sources to your first answer → Try the example**. If the section is collapsed, expand its heading. This creates a separate sample space. Its notes contain Chinese text. Search for `阅读活动` (reading activity) and open a result to jump to the original passage. In **Offline chat walkthrough**, choose **Try sample chat**, open a citation and save the sample answer. This exercise uses a prepared answer and works without a model key. Switch back to your own space when you are ready.

### Find your way around

Use search in the top bar or press ⌘⇧F to search note text. In the left sidebar, open **More** to toggle **Put AI chat first** and **Pin search to sidebar**. The document list and task filters share a divider you can drag to resize. Use the sidebar button at the top left of the window to hide either list. Each remembers its own setting. Calendar opens at full width.

Closing the main window minimizes it to the Dock. Click the Dock icon to resume. Save drafts, forms and image candidates before choosing **Quit** from the Dock menu or pressing ⌘Q.

These steps use the English interface on Mac. The app stores your notes on this computer. When you connect a service for AI features, [review what it receives](#check-what-a-service-receives) before sending.

## Import and edit documents

### Choose a space and destination

In the **Documents** sidebar, click the space name to switch spaces, choose **New space** or open **My spaces**.

For an active local space, click **Manage space** beside its name or **Manage this space** on the space home page.

- Choose **Rename** beside the title to change the space name. In a narrow window, look for the pencil icon.
- Open **Knowledge graph** or **Properties** in the navigation bar. In a narrow window, look for **Graph** or **Fields**. You can use the arrow keys to reach a tool, then press Enter or Space to open it. If loading fails, choose **Retry**. Close the tool to return to space management.
- To work with just a few notes, select ready Markdown or TXT documents on the space home page. Choose **Extract properties** or **Extract to graph**. The number on each button counts eligible notes. Check the selection before starting extraction.

A space can collect notes from different folders. **Import documents** makes copies and saves edits in the space. To edit originals in place, choose **Spaces and files → Open local folder (edit originals)**. Back up external folders separately.

In **My spaces**, search by name and use a row’s **⋯** menu to pin, rename or archive it. Use the arrow keys and Enter for commands, or Esc to return to the row. Archived spaces are readable. Restore one under **Archived** to edit it. Browse with the breadcrumb and create a document, subfolder or mind map in the chosen folder. Move existing notes from their document menus.

### Import files and check for changes

1. Choose **Import documents** and select files or a folder. Check the space, destination folder, standalone images, attachments and skipped items. Use paths to tell files with the same name apart. Enable duplicate detection to skip identical content while keeping different files with the same name. Choose **Import copies**. Dropping files from Finder into the window targets the root of the current space.
2. Text formats include Markdown, TXT, JSON and MMD. Select the option to copy eligible images at relative paths under the source folder, up to 8 MiB per image. Editable text is limited to 32 MiB per note and 32 MiB across at most 2,000 files per batch. Originals and attachments have separate limits. Select overflow files in a new batch.
3. Open each PDF or DOCX import as an editable note. Check the page order, paragraphs and tables against the original. PDF text is grouped by page and Word text by body paragraph. Scanned pages and embedded pictures do not receive automatic OCR. For a scan without a text layer, first obtain a text copy. Choose **Export retained original** to retrieve a retained file.
4. For partial failures, choose **Retry failed files**. For a folder, use **Check again and import** to preserve relative image paths. After an interruption, choose **Retry unfinished items**.
5. In the note’s **… → Check source updates**, start with changed passages and expand the full text if needed. If both copies have changed, compare them before applying an update or choosing **Keep both**.

Filter by title in **Space documents**, or use **Resume** on the space home page. Large folders show 60 entries at a time. Choose **Load more** to browse. Title search works across pages. If a note seems missing, clear the type filter and check the trash.

Open **Search & resume → Reading positions and privacy** to clear all saved positions or turn them off. Each space remembers up to 20 notes. Citation targets take priority. A version change invalidates the saved position. Use the arrow keys to pick a search result. Enter opens that item even if more history results arrive. Search hits on a specific answer open a read-only preview. **Continue from here** changes the branch used for follow-ups and default exports.

Save As copies the managed note’s own attachments. Restore missing files or fix their links first.

### Edit Markdown and charts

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

In Documents, open **Create and organize → Open images…**. Choose one or several images in Finder, browse them with **Previous** and **Next**, then use **Add to space** to retain a local copy. For batch imports, choose the image files in **Import documents**. If you add the same original to the space again, Inkstone shows where it is already saved. Choose **Open existing image** to see its saved text and description.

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

Use **Tasks** to see tasks across the current space. The first visit opens **Today**. Click the plus or **Add a task…**, type a title and press Enter or choose **Add**. The field is ready for another task. Tasks captured in **Today** are due today, and tasks captured in **Upcoming** are due tomorrow. Capture a task in **All tasks** to leave its date open.

The first quick capture creates **Tasks.md** in that space unless you select an existing note under **Save to**. Renaming the default note keeps future captures linked to it.

Use **Insert → Task** in a Markdown note. For an existing checkbox choose **Track as task** in the editor or split preview, then open the task to add a deadline, follow-up or time slot. Checking it toggles `[ ]` or `[x]` in the source. **Stop tracking** leaves an ordinary checkbox. The note, task list and calendar share this record.

**Capture an errand.** In **Tasks → Personal tasks**, type an errand and press Return. It follows you across spaces. To add a task to a note, type its title under **All tasks** and choose **Save to**. Click a day in Gantt to plan, drag a row grip to reorder and click a date heading to open Calendar. In task details, type a date or click its calendar icon. Try [collecting prints and planning a photo edit](DELIVERY-v2.6.1.en.md).

**Break work down.** Choose **Add subtask** to nest a step. A task can belong to several lists under **My lists**. Its status follows it between the list, board and Gantt views.

### Turn a conversation into a task

1. On your own message use **Create tasks from the original message**. For an answer, choose **More answer actions (…) → Create tasks from answer**. Select the sentence that describes the work, then choose **Add selection**.
2. For a long message, **Extract with chat model** can propose actions. By default the request includes the displayed message. When extracting from an answer, select **Include my question in extraction** to send the question too. Each extraction handles up to 8,000 characters and returns up to eight actions. Check the wording and speaker. You can stop extraction and select text by hand.
3. Review the proposed actions, change their titles or deadlines, choose an active space and a writable Markdown note, then select **Save to note**. If that space has no writable notes, **Task list (created on save)** creates the task note when you confirm. If the note changed during review, reload it and check the destination before saving. Resolve any recovery draft first. Submitting the same quote to the same note again keeps one task.
4. Open the task in **Tasks** or **Calendar**, edit the title or scheduled time, and choose **Save and break down with AI**. After the note is saved, the edited title and schedule appear in a question you can review and send. If the save fails, the task details stay open with your edits ready to retry.

The chat source is available locally. Deleting a conversation leaves tasks saved in notes intact.

### Schedule work in Week or Month

Track “Charge the camera” in your photo checklist. Set Saturday as the due date and reserve an hour on Friday evening. The due date and the time you plan to do the work can differ. Add a follow-up date if you are waiting for a reply. Due dates and follow-ups appear in the all-day area. A scheduled work session appears at its actual time.

1. Open **Calendar** in the main navigation and expand **Unscheduled**. For longer lists, filter by task or note title. In the search box press Esc to clear a filter and Esc again to collapse. Click a task to enter a slot without dragging.
2. In **Week**, drag the task to a time on Friday evening. In **Month**, drag it onto a date to suggest 09:00–10:00 in the calendar’s time zone. Both open a form. Check the start, end and time zone, then save. Canceling leaves the task unchanged. Scheduling preserves its due date.
3. In Month, click the date number for that week, a blank area for a new all-day event or an existing item for its details. In Week, move or resize an unfinished task’s time block. Drop unscheduled tasks on the workspace calendar. Calendars embedded in notes do not accept these drops.
4. Click the source note from Tasks or Calendar to return to the line. If the marker is missing or duplicated, check the note. Save or cancel before switching items. You can visit another page and resume the form in the same space. Save before quitting.

Calendar also shows events from documents in this space. Check **Save new events to** when adding an event. Edits go back to the source note. Export ICS for another calendar. Reopening Calendar restores the previous view, date and filters.

## Read with a companion

1. Open **Study companion → Meet a companion**. Select Motuan, Yanzhou or Zhiwei and enable the companion. Under **Desk pet** choose **Show desk pet** and open a note.
2. Drag the pet to either edge. You can also Tab to it, use Left and Right to switch sides and Up and Down to adjust the height. Inkstone remembers the position. A narrow editor displays a bookmark. Choose **Hide desk pet** for more space.
3. Pet Motuan or greet Yanzhou or Zhiwei. In **Gentle company**, the companion responds when a document question starts or finishes. **Focus**, **Reduce motion** or the macOS Reduce Motion setting keeps it still.
4. Edit and save a note in a managed space, then choose **Record this achievement** on the pet. Review the text and type, mark your consent and choose **Confirm and record**. Return to your selection after confirming or canceling. Only confirmed cards count. Record up to two per day, once per document.
5. Check **Growth** for the remaining experiences, active days or reflections. In **Stories**, resume or skip chapters. Revisit unlocked artwork in **Gallery**. Older records may show a chapter as unlocked when its completion status is unknown.

Choose **Why this action?** on the pet to see what prompted a pose. Review confirmed cards in the journal. Season one has three chapters per character. Changing languages preserves the profile, story position and growth. Experiences and dialogue stay separate from document evidence.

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

## Find a discussion and control memory

Open **Search past discussions** from the chat tools. Search for a phrase, part of a reply or a file name. Read the selected reply and branch summary. Use **Open original** for context. Where available, **Use my words this turn** attaches an earlier question for one turn. The discussion can remind you what you were doing. Verify factual amounts in the sources.

1. Under **Memory and progress**, choose the scope and expiration. With **Resume manually** you select a card. With **Auto-resume**, a new plain chat may pick one relevant task added in the last 14 days after enabling it. Try a line such as `Next step: charge the camera`. Inspect or remove the suggestion before sending. Restricted source questions use applicable formatting preferences only.
2. For a preference, type `Remember: use tables for comparisons` on its own. Confirm when a local action is shown. If you see no confirmation, open **Manage memory** and check manually. Inspect a card’s **Usage history**, correct it or forget it.
3. **Exclude all this turn** skips cards once. The conversation is still saved. Choose **Temporary chat** to keep a conversation out of regular history. A connected provider still receives your questions. Forgetting a card leaves saved conversations and prior provider requests intact.

**Keep an answer preference.** Open **AI chat → … → Memory and progress**. Choose a scope and expiration. In manual mode, select the progress card you want to resume. Temporary chat skips long-term memory but still sends your question to the selected provider.

## Tune space search

If an answer misses a document, choose **Test this question in the space** on the answer, or open **Manage space** beside its name. A chunk is a passage indexed for retrieval. Check that the note is indexed before changing the chunks or model.

Each card at the top of **Overview** counts documents. Select **Documents**, **Included**, **Keyword ready** or **Vector ready** to see the matching list. If keyword search misses documents, click the number of unsearchable documents to check for skipped files, missing chunks or indexes that need review. **Vector ready** uses the current model. **Vector storage by chunk** counts individual chunks and includes older vectors.

1. In **Overview → Sources and search**, choose the current space or document, then **Build index** or **Update index**. Automatic refresh reads a limited amount. Update large spaces manually and check the status by document. After an interruption, update again to skip notes that are still current.
2. Test a distinctive phrase. If a note is included but has no chunks, check for extractable text, exclusions and unfinished indexing. Standalone JSON files are skipped by default. Index an individual file as the current document to include it.
3. Keywords can miss paraphrases. To try hybrid retrieval, configure an embedding model, build vectors for the selected notes and rephrase the question. Inspect the passages and citations. Vector counts alone cannot tell you whether a question has an answer.
4. Open a matched chunk or go to **Documents & chunks** and compare it with the original. Choose **Merge with next** to reconnect a sentence, split unrelated material or **Exclude from search** for a repetitive contents list. Choose **Return to test question** to compare. Use **Roll back last update** when a record is available.
5. Before changing many notes, try one under **Splitting & retrieval → Splitting preview**. Read the overwrite warning before automatically splitting a single note again. Repeat the question under **Retrieval & testing**. Set space-specific models, instructions and web permissions under **Answer rules**. After asking again, expand **Compare the answer before changing rules** to check citations.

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
3. Read the arguments for and against each proposal. Write a recommendation such as “Check the indoor backup at North Bank before spending the extra CNY 400.” This is your judgment. Select the supporting passages. Use **Add task** beside a proposed action, edit its title and set an optional due date. You can also choose **New task**. Checking a passage alone adds a citation. Adding a task locks its citation. To deselect the passage, remove the linked task first. Each note can include up to 48 passages and 12 tasks.
4. To preserve the reasoning, choose **Record decision** during **Review & draft**. Check the evidence and confirm in the separate dialog. Later, open **Decisions and comparisons** to check the original lines. Its separate fixed-scope comparison can revisit two to five project notes.
5. Choose **Preview work note** to inspect the Markdown. Copy the text, return to editing or choose **Create note**. The new note contains your selected tasks as `- [ ]` lines. The source notes stay intact. If you picked the wrong tasks, choose **Undo note** on the result screen before opening the note. This moves the unchanged working note to Trash. A separately saved decision stays in place. After editing a saved note, review changes in the note itself.

**No difference shown?** Check for two explicit budget labels with numeric amounts in the same supported currency. A line like “plus travel” needs an actual number. For a source with an original budget and a revision, choose the applicable amount yourself. A partial view may omit long or repeated entries. Open the note before concluding that something is absent.

## Organize an existing collection

Start with the two notes above. In **Manage this space → Auto organize**, select your materials and choose any combination of outputs.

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

Choose **Manage this space → Knowledge topics** for draft preparation. After a change, choose **Check impact** on the overview. Eligible linked values can be updated with the graph. Review other locked cells separately.

## Catch up on changes

To see affected decisions in your briefing, check **Prioritize changes when reviewing this space** when saving a decision. Tracking must still be active. Open **Manage this space → Since last check-in**, enter “North Bank” as your watch term and choose **Enable local briefing**. This sets a baseline. Change the North Bank budget, save the note and return to **Overview** to see the notice. Use **Only matches and impacts** to narrow the list. Check the source, then review any affected decisions. **Draft update** prepares editable text you can copy. Nothing is sent automatically. Mark individual items or the displayed page as read. **Turn off and clear** removes local tracking for the briefing.

## Move knowledge between spaces

[Make a full backup](#back-up-and-recover) first. Knowledge transfer moves reviewed work between spaces that have the same original materials. Back up documents, attachments and application state separately.

1. In the source space, open **Manage this space → Knowledge transfer → Export**. Properties, graph and topics are selected initially. Opt in separately for decisions. Choose **Preview contents**, inspect the list and save the `.inkknowledge` file. Keep it private. It may include quotations and personal records. Memory cards, credentials and ongoing permissions stay behind. Decisions retain verifiable revisions. Generated comparison snapshots and tracking settings stay in the original space.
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

## Back up and recover

### Share only the files you intend

- For text alone use **Export file**. Choose **Export with attachments** for the note and eligible embedded images. Select **Include linked notes and their links in this space** only when you intend to follow those links recursively.
- **Export space** on the space home page includes available documents and, by default, retained PDF, Word and photo originals. Clear the originals option to narrow the scope. Check image previews, recognized text and saved descriptions. Trash, history and other spaces stay out of this ZIP.
- Under **Review ZIP contents**, check the count, names and missing items. Resolve omissions or adjust the scope and refresh the list. Unzip once to inspect pictures, text, URLs and links before sharing. To bring these files into another space, use **Import documents** there and select the extracted folder.

### Verify a backup and recover work

Save forms, apply or cancel edits inside blocks and wait for active replies to finish. Open **Spaces and files → Backup and restore rehearsal**. A full backup covers text, attachments, folders, history and recovery drafts across managed spaces. It may also include chats, topics and other local records. Check the verification report. Store backups, external originals and credentials separately. Sharing archives cannot restore a whole library.

1. Select **Choose parent folder**, enter a new ZIP name and select **Create and verify backup**. Check the path and file count. The limit is 50,000 files, 128 MiB per file and 2 GiB total before compression.
2. First select the local space that should receive the copy. Under **Verify an existing backup**, select a backup ZIP and choose **Verify manifest and files**. Once verified, use **Recover one note** to filter by title or space. You can include a note in the backup’s trash. Check its contents and attachment count, then **Save a new copy**.
3. The copy goes into the current space. Existing documents stay intact. Single-note recovery copies the note and its own attachments only. History, chunk rules and task-calendar relationships are outside its scope. Check images, links across notes and tasks. Update the index as needed.
4. For a full rehearsal, choose a parent folder and a new directory name. Select **Create restored copy**. Inspect the result. Inkstone keeps using the original working library. On a different Mac, configure service keys again and rebuild indexes as needed.

Before upgrading, keep the previous app and a matching library snapshot. Save new work and attachments separately before rolling back with the corresponding upgrade record. [Local upgrade and rollback guide](LOCAL-INSTALLATION.md)

## When a result looks wrong

| What you see | What to check |
| --- | --- |
| Search finds a note, but the answer lacks evidence | Open the citations and check the selected scope. For hybrid retrieval, use **View document index** to check that the note has a current index. |
| A Wiki topic misses a conclusion | Review the allowed sources, pending changes and dated excerpts. Add or update a source and compile it again. |
| A reply is empty or interrupted | Check provider status, model ID, endpoint, key and any text received. Retry from the original turn if needed. |
| A task is missing from this week | Open **All tasks**, check its due date, follow-up date, time slot and time zone. Tasks with no dates appear in the task list. |
| A note was deleted or import was interrupted | Restore the copy from the trash. Check affected versions, attachments and topics before permanent deletion. For interrupted operations, open **Recovery and diagnostics**. |
| A desk pet stays still | Check focus mode and Reduce motion, including the macOS setting. Widen the editor if the pet is docked as a bookmark. |
| Recording an experience is unavailable | Check the message, whether the note was saved successfully, whether that saved version is still current and the daily limit. |

## Practice and reference

**Try an offline correction.** Open **Offline practice · Compare two notices**. Use Friday’s correction to move the Saturday shoot to the east gate at 15:30. Check that dinner and the deadline stay put. Before saving the note and task, check **Save to space**. If the space was archived, choose another destination. Your task stays in the form. Both notices are fictional. No API key is required.

**Try a whiteboard and a Gantt chart.** Try the [photo walk](DELIVERY-v2.6.0.en.md) to create documents in a folder, draw a flowchart, export a selection and schedule tasks on a Gantt chart. For quick notes, clipping, gallery, boards, Studio and the desktop companion, follow the [2.4 weekend journal](DELIVERY-v2.4.0.en.md).

[Workbench walkthrough](WORKBENCH-v2.0.zh-CN.md) and [library guide](2.0-LIBRARY.zh-CN.md) (Chinese) · [Two-note workshop](../examples/v1.18-workbench/README.md) · [Cross-document exercise](../examples/v0.7.3/README.md) · [Evaluation cases](../evals/v2.0.4/README.md) · [Known limits](KNOWN-LIMITATIONS.md#document-qa) · [Changelog](../CHANGELOG.md)

These older screenshots illustrate the workspaces. Current controls may differ. [Document workspace in English](assets/v1.2.0-beta.1/en/workspace.png) · [Answer with citations in the English chat workspace](assets/v1.2.0-beta.1/en/answers.png) · [A generated reading-event poster, ready to save in the Event posters folder](assets/v1.4.0/en/create-image.png) · [Tasks in the English interface](assets/v1.2.0-beta.1/en/tasks.png) · [Calendar in the English interface](assets/v1.2.0-beta.1/en/calendar.png)

For earlier workflows and test results see the release archives. [v1.18.1](DELIVERY-v1.18.1.en.md) · [v1.16.0](DELIVERY-v1.16.0.md) · [v1.11.3](DELIVERY-v1.11.3.en.md) · [v1.7.0](DELIVERY-v1.7.0.en.md) · [v1.5.0](DELIVERY-v1.5.0.en.md) · [v1.4.1](DELIVERY-v1.4.1.md) · [v0.9.6](DELIVERY-v0.9.6.md)
