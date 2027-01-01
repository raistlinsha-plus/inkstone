# Get started with Inkstone on Mac

**[Download 4.9.6 for Mac · Build 10360](https://github.com/raistlinsha-plus/inkstone/releases/tag/v4.9.6)** · [Release notes](DELIVERY-v4.9.6.en.md) · [User guide](USER-MANUAL.en.md) · [简体中文](QUICKSTART.md)

Inkstone is a local study for reading, writing and planning. Start with a note, quote a passage and schedule a task offline. Connect a model only when you want help with a question or draft.

[Install](#install-mac) · [Write your first note](#write-your-first-note) · [Ask AI](#ask-your-own-question) · [Read a link](#read-a-public-link) · [Run from source](#run-the-496-source) · [Project history](HISTORY.md)

[Try reading, two panes and personal planning](USER-MANUAL.en.md#new-in-49) · [Try a card, annotate a photo or compare replies](USER-MANUAL.en.md#new-in-48)

<a id="install-inkstone-400-for-mac"></a>
<a id="install-mac"></a>

<a id="install-inkstone-471-for-mac"></a>

<a id="install-inkstone-480-for-mac"></a>

<a id="install-inkstone-494-for-mac"></a>

## Install Inkstone 4.9.6 for Mac

Requires **Apple Silicon and macOS 13 or later**. Homebrew and GitHub use the same Developer ID–signed, Apple-notarized disk image. Windows support is experimental and source only.

**Upgrading?** Save edits and quick notes. [Verify a full library backup](USER-MANUAL.en.md#my-data) and rehearse a restore in a separate folder. Quit with ⌘Q. Keep the old app, a matching copy of the entire library data folder and separate copies of external originals. Closing the window can leave Inkstone running.

### Install with Homebrew

The [Inkstone tap](https://github.com/raistlinsha-plus/homebrew-tap) points to the current release. Homebrew verifies its checksum for you.

If you installed manually, check the available version with `brew info --cask raistlinsha-plus/tap/inkstone`. Wait if your copy is newer. After backing up and quitting, move the old Inkstone.app out of Applications. Keep it until you have checked your library.

```sh
brew install --cask raistlinsha-plus/tap/inkstone
```

Open Inkstone from Applications. For future updates, back up your library and quit Inkstone before running these commands.

```sh
brew update
brew upgrade --cask raistlinsha-plus/tap/inkstone
```

### Install from a disk image

1. Under **Assets** on the [release page](https://github.com/raistlinsha-plus/inkstone/releases/tag/v4.9.6), download the image ending in `-notarized.dmg` and `SHA256SUMS-notarized.txt` to the same folder.
2. Open Terminal in that folder and run `shasum -a 256 -c SHA256SUMS-notarized.txt`. Check that the downloaded 4.9.6 disk image is marked `OK`. If it fails, stop and check both downloads.
3. Open the disk image, drag Inkstone to Applications, then launch it there. Check the version and build before resuming work. After upgrading from the ad hoc build, macOS may ask for Accessibility or Automation access again. Grant only the permissions you need. If macOS blocks the app, consult [Apple’s guidance for the alert](https://support.apple.com/en-us/102445).

### After installing or upgrading

Check **4.9.6 · build 10360** in Applications, then open a familiar note and attachment. To roll back, save any new work separately and verify a fresh backup before quitting. Restore the previous app together with its pre-upgrade data. Keep the older app away from the upgraded database.

Try **AI Assistant → Work → Organize notes** to review saved texts offline. With a model connected, try **Plans changed** to update one existing event. [Follow the 4.9.6 examples](DELIVERY-v4.9.6.en.md)

Want a preview first? Try the [weekend photo walk](https://raistlinsha-plus.github.io/inkstone/?lang=en#photo) in your browser. It uses prepared answers and needs no installation or key.

## Start at the desk

A fresh installation opens in **AI chat**. Click **Inkstone** at the top left to open the desk. Click **Write a note**, type a few lines, check **Save to** and press ⌘Return. With a blank title, the first line supplies the name. **Save and open** takes you to the new note. If saving succeeds but the list stays stale, refresh it before trying anything else. [Recover a draft or check an interrupted save](USER-MANUAL.en.md#draft-safety)

Click **Inkstone** at the top left to return to the desk. **Resume** or Esc takes you back to work. To change where Inkstone opens, choose **More → Open at startup**. An existing library can open in a different view.

## Write your first note

For a named Markdown note, open **My documents** from the desk or choose **Documents** in the sidebar. No model is needed.

1. Choose **+ → Document**, name it “Chasing the sunset”, leave the format at Markdown and click **Create**.
2. Switch to **Source**, paste these lines and press ⌘S.

```md
Meet at the station’s south exit on Saturday at 3 pm. Walk along the boardwalk to the lighthouse for sunset at 6:10 pm.

- [ ] Charge the camera
- [ ] Pack the tripod
```

3. Switch to **Editor** to see two checkboxes. Choose **Split** to see the formatted note alongside the Markdown.
4. Press ⌘⇧F, search for “lighthouse” and open the matching passage. A word from the note is enough to find it even if you forget the title.

[See a photo journal after the change of plans](assets/v3/demo-en-editor.png) · [Import your own notes](USER-MANUAL.en.md#import-files-and-check-for-changes)

## Charge the camera on Friday night

In **Editor**, click **Track as task** beside “Charge the camera” and press ⌘S. Open **Calendar** in the sidebar. In **Week**, expand **Unscheduled** and drag the task to Friday evening. Check the start and end times and save. Mark it done in Tasks and the checkbox in your note updates too. [More about the calendar](USER-MANUAL.en.md#tasks-and-calendar)

### Keep an excerpt and set a plan

1. In the saved note, select the sentence about the meeting place. Press ⇧⌘J, choose a new note, add “Check the station entrance on Friday” and save. Open the new note and follow **Back to source**. F8 toggles focused reading.
2. Open **Tasks → Gantt**. On a task without a plan, drag across Thursday and Friday. Drag the middle of the bar one day right. It should preview Friday through Saturday. Esc cancels before release. Undo restores the previous plan after saving. The calendar time slot stays where you scheduled it.
3. Press ⌘⇧F. In **Search & resume**, find the note by a word from its text. You can also try [Desk groups](USER-MANUAL.en.md#desk-groups) to keep related items together without duplicating them.

## Ask your own question

**Optional.** In the same space as “Chasing the sunset”, create a second note called “Meeting update”. Save this message in it.

> The south exit is closed on Saturday. Meet under the clock in the station hall at 3:30 pm instead. We’re still going to the lighthouse for sunset at 6:10 pm.

1. In **AI chat**, select **Connect a chat model** if needed. Enter your provider’s endpoint, model ID and key. Remote providers receive your question, relevant context and selected excerpts and may charge for use. [Check settings and scope](USER-MANUAL.en.md#services-and-privacy)
2. Choose **Add sources** and select just those two notes. Check your selection, then ask “Are we still meeting at the south exit on Saturday? Did the sunset shoot move too?”
3. Open **Sources for this turn** and compare both passages. You’ll meet **under the clock at 3:30 pm**. Sunset is still **6:10 pm**. If you see just one source, check that both notes were saved and selected.

[See an answer with citations](assets/v3/demo-en-qa.png) · [Ask a follow-up](USER-MANUAL.en.md#ask-a-follow-up-about-your-notes) · [Try another pair of notes](../examples/v0.7.3/README.md)

### Revise an earlier question

Under a previous question, choose **Edit question**, change a detail and select **Resend**. The new question starts a branch. Your original exchange stays available. In the conversation list, use the row menu to rename a discussion. Review the title before confirming a deletion. [Branches, drafts and diagrams](USER-MANUAL.en.md#edit-question)

## More things to try

Pick one that interests you. Budget comparison, local rules and the sample graph work offline. AI revision, topic generation and regular chat use the services you choose.

[Offline examples](#try-it-without-a-model-key) · [Notes and graphs](#ask-your-own-notes-first) · [Drafting](#try-a-draft-with-your-own-model) · [Updating a brief](#bring-a-new-deadline-into-an-existing-brief)

## Read a public link

In **AI chat**, paste a public HTTPS address as plain text and ask a question on the same line. Try this example.

> https://github.com/raistlinsha-plus/inkstone What does this project do? Which files would you inspect next?

Check the domains above the message before sending. **Read links** controls this turn. The reader needs no Brave key. A model is required to answer and may charge for the request. In **Pages read**, check the repository information, README and root listing. A filename alone cannot confirm how a feature works. [Limits, privacy and missing pages](USER-MANUAL.en.md#direct-links)

## Try it without a model key

1. Open **My documents → From sources to your first answer → Try the example**. This opens a separate example space. Try searching for `阅读活动` (reading activity) in the Chinese sample notes. Open a result to read the passage.
2. Under **Offline chat walkthrough**, choose **Try sample chat**, open a citation and save the sample answer. This walkthrough uses a prepared answer.
3. Switch back to your own space. Select **Import documents** to copy a note into that space. Use **Editor** and **Source** to read or change the copy, then press ⌘S. The [chart sample](../examples/v0.6.6/首发体验.md) includes a column chart. Hover over it or Tab to the toolbar to compare the **Chart** and **Table** views.

## Ask your own notes first

Try the [activity plan](../examples/v0.7.3/阅读活动计划.md) and [retrospective](../examples/v0.7.3/阅读活动复盘.md) together. Ask your chat model “How many sessions were planned? How many took place? Were people happy with them?” The notes show four planned and two completed. Neither reports satisfaction.

**Try a local comparison.** In **Documents**, save two Markdown notes in the same space. Put `Budget: CNY 1200` in one and `Budget: CNY 1600` in the other. Use the settings beside the space name to open the workbench. Select both notes, choose **Read & compare**, check the CNY 400 difference and open each quote. Preview the working note before saving. This exercise needs no model key. [Try the full example with objections and tasks](USER-MANUAL.en.md#compare-two-proposals-in-the-workbench)

[Try two linked notes](DELIVERY-v3.8.0.en.md). Save and index them. Ask where a project lead works or compare project budgets. Check matching IDs and open the quotes. An answer table does not create a persistent sheet.

Choose **Manage this space → Knowledge topics** for draft preparation. After a change, choose **Check impact** in **General**. Eligible linked values can be updated with the graph. Review other locked cells separately.

## Try a question offline

Use the built-in example without importing notes or connecting a model.

1. In **Documents**, choose an active local space with no graph facts and open **Manage this space → Knowledge graph → Sources**.
2. Choose **What is the project's budget?** Check **1200 元** on line 3 of 项目计划.md. Then choose **Where does the lead work?** and check both quotes leading to **白鹭社**. These fictional notes leave your space unchanged.
3. With your own note, extract locally, verify one fact and choose **Save and ask**. If you already use Properties, start with your locked values. [Follow the walkthrough](DELIVERY-v3.4.0.en.md) for batch mapping, choosing a namesake once and resuming interrupted extraction.
4. If a source changes, [compare the old and new budget](KNOWLEDGE.en.md) before using the answer again.

## Try three offline workflows

In **Documents**, click a name under **Spaces** to switch spaces or click **+** next to **Spaces** to create one. On the active row, click the gear for **Space settings** or **⋯** for **Knowledge graph** and **Properties**. Try the examples in an empty space with the English interface.

1. **Find the same event in two notes.** Save two Markdown notes, each with the line `Event ID: RD-017`. Choose **Manage this space → Properties → Events**. Use **Local rules → Extract**. Select the first ID and choose **As a new entity → Confirm and lock**. Link the second ID to that entity and confirm it. In **Relations**, check both sources.
2. **Look up a project budget.** Save the four lines from the [budget exercise](DELIVERY-v3.3.0.en.md), keeping the Chinese labels. In **Manage this space → Knowledge graph → Schema**, choose **Projects & decisions → Add to schema → Save graph**. Under **Sources**, select that note and choose **Extract locally**. Review the ID and budget against the quotes and save the graph. In **Ask graph**, enter “What is the budget of PX-17?” and choose **Query graph**. Check the **1200 元** result against the note.
3. **Turn a correction into a task.** Open **Offline practice · Compare two notices**. Use Friday’s correction to move the Saturday shoot to the east gate at 15:30. Check that dinner and the deadline stay put. Choose **Save to space** before saving the note and task.

None of these exercises needs an API key. [Compare properties, graph queries and space Q&A](KNOWLEDGE.en.md) before choosing a model. AI extraction and regular chat may send text to your configured provider.

## Compare sources

**Compare two notes.** Switch sources in the [browser demo](https://raistlinsha-plus.github.io/inkstone/?lang=en#qa-demo) and open the citation to see why 09:40 changed to 09:50. It uses fictional notes and fixed answers without a model key. You can also [update a brief](https://raistlinsha-plus.github.io/inkstone/?lang=en#brief-demo) or [revise an invitation](https://raistlinsha-plus.github.io/inkstone/?lang=en#draft-demo).

**Use your own model.** Unzip the [exercise](https://raistlinsha-plus.github.io/inkstone/downloads/inkstone-2.0.4-workshop.zip) and import just the two notes in `en` into a new space. Keep the answer key in `START-HERE.md` outside the space. After connecting a model, open Announcement and choose **Ask about this document**. Next, attach the space in **AI chat**. Ask both times, “Where and when should guests arrive on 18 December?” Open each citation to see when the correction becomes available.

## Check the scope of a question

Open **AI chat** in the sidebar. Connect a chat service and select or enter a model ID, or open Documents for the offline exercise. Try a general question beside an open note, then ask for a summary of the note. Review the source indicator before sending each turn. [User guide](USER-MANUAL.en.md)

## Try a draft with your own model

1. In **Models and settings**, configure, test and enable your chat provider. Open **AI chat** without sources and ask “Write an invitation for a briefing at 9 am on Friday in North Hall. Speakers should arrive 10 minutes early.”
2. Under the completed answer, choose **Continue editing**. In **Requirements**, enter “Speakers should arrive 10 minutes early.” under **Keep verbatim**. In **What should change?**, ask for a client invitation under 110 characters. Choose **Generate revision**.
3. Use **Show changes** to check the time, place and who should arrive early. Edit the suggestion and **Accept this version**, or keep the current draft. Choose **Save as document** to keep a note in your space. [Drafts and version history](USER-MANUAL.en.md#draft-and-revise-without-sources)

## Bring a new deadline into an existing brief

1. Unzip the [sample notes](https://raistlinsha-plus.github.io/inkstone/downloads/brief/brief-en.zip) and import both Markdown files into the same space. Open Harbour brief, select the checklist paragraph and choose **File actions → Update from new sources**.
2. Add Weekly report and choose **Closing decision** or **End**. Check the excerpt, excluded text and receiving service. After confirming the request, verify that the checklist deadline moved and the walkthrough is still on 11 December. Check only the correct change, then choose **Apply selected**.
3. Once you have applied an update, edit and save the report. Reopen the brief and choose **Review changes**. If the conclusion still holds, choose **Reviewed · Keep original**. Otherwise review the passage and its evidence again. The link between imported notes starts with the first applied update. [Send scope, task dates and undo](DELIVERY-v1.8.3.en.md)

Generating a revision or suggestion sends the draft or selected passages, instructions and relevant excerpts to your provider. Charges may apply. Browsing excerpts and reviewing changes are local.

## Switch tasks while waiting for an answer

1. Open a saved note and choose **Ask about this document**. Ask for a summary with sources. Start a second conversation in **AI chat** and ask for a guest invitation. You can move between the two conversations while they run.
2. Return to the first conversation and open a citation to check the summary. If a stream breaks, read the text that arrived and retry manually if needed. A rate-limit message may include a suggested time to retry.
3. In **AI chat → Write → Meeting templates**, choose meeting materials and select two weekly reports. Ask for a 30-minute agenda and an invitation. Return to chat during generation, reopen the job, check the quotes and save each document separately. An informational meeting can have an empty action list.

## Next steps

- **Read and write.** Choose **Books → Open EPUB** in the left sidebar. Highlight a paragraph or write a note beside the text. In a regular note, choose **Open a second document** to work with two files.
- **Schedule work.** Open **Tasks → List → Today**, enter a title and press Enter. The new task is personal by default. Enter a time slot in its details and inspect the block in **Calendar**.
- **Maintain a topic.** In a note, choose **Create a topic → Review excerpts**. Inspect the sections or lines you plan to send, then confirm to generate a draft. Review quotations under **Documents → Knowledge topics** before publishing. On later runs you can select unsent passages.
- **Continue a question.** Choose a companion at the bottom of the **AI chat** sidebar. The mini assistant shares your draft with the main window. Expand it to review sources. [Companion preferences](USER-MANUAL.en.md#read-with-a-companion)
- **Verify a backup.** Open **My data and backups** in the space tools. Estimate the size, create and verify the archive, then rehearse a restore in a new directory. [Choose a backup or export](USER-MANUAL.en.md#my-data)

For a reproducible issue, include the tag, macOS version, chip, steps and a small fictional sample. [Known limitations](KNOWN-LIMITATIONS.md) · [Issue tracker](https://github.com/raistlinsha-plus/inkstone/issues)

<a id="run-the-400-source"></a>

<a id="run-the-471-source"></a>

<a id="run-the-472-source"></a>

<a id="run-the-480-source"></a>

<a id="run-the-494-source"></a>

## Run the 4.9.6 source

Install Xcode Command Line Tools, Node 24.14.0, npm 11.9.0 and Rust 1.99.1. The initial installation downloads dependencies. [Pinned toolchain](../toolchain.json)

```sh
git clone --branch v4.9.6 https://github.com/raistlinsha-plus/inkstone.git
cd inkstone
npm ci --registry=https://registry.npmjs.org
npm run desktop
```

Leave the command running while you try Inkstone. For a standalone local build, run `npm run bundle`. The app is created at `src-tauri/target/release/bundle/macos/Inkstone.app` using local ad hoc signing. [GitHub release](https://github.com/raistlinsha-plus/inkstone/releases/tag/v4.9.6)
