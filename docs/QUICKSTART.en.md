# Get started with Inkstone on Mac

**[Download 4.0.0 for Mac · Build 10340](https://github.com/raistlinsha-plus/inkstone/releases/tag/v4.0.0)** · [Release notes](DELIVERY-v4.0.0.en.md) · [User guide](USER-MANUAL.en.md) · [简体中文](QUICKSTART.md)

For Apple Silicon with macOS 13 or later. The DMG uses an ad hoc signature and has no Apple notarization. Back up your library before upgrading. Windows support is experimental and source only.

[Install on Mac](#install-inkstone-400-for-mac) · [Run from source](#run-the-400-source) · [Development history](HISTORY.md)

**Start with a local comparison.** In **Documents**, save two Markdown notes in the same space. Put `Budget: CNY 1200` in one and `Budget: CNY 1600` in the other. Use the settings beside the space name to open the workbench. Select both notes, choose **Read & compare**, check the CNY 400 difference and open each quote. Preview the working note before saving. This exercise needs no model key. [Try the full example with objections and tasks](USER-MANUAL.en.md#compare-two-proposals-in-the-workbench)

## Ask your own notes first

[Try two linked notes](DELIVERY-v3.8.0.en.md). Save and index them. Ask where a project lead works or compare project budgets. Check matching IDs and open the quotes. An answer table does not create a persistent sheet.

Choose **Manage this space → Knowledge topics** for draft preparation. After a change, choose **Check impact** on the overview. Eligible linked values can be updated with the graph. Review other locked cells separately.

## Try a question offline

Use the built-in example without importing notes or connecting a model.

1. In **Documents**, choose an active local space with no graph facts and open **Manage this space → Knowledge graph → Sources**.
2. Choose **What is the project's budget?** Check **1200 元** on line 3 of 项目计划.md. Then choose **Where does the lead work?** and check both quotes leading to **白鹭社**. These fictional notes leave your space unchanged.
3. With your own note, extract locally, verify one fact and choose **Save and ask**. If you already use Properties, start with your locked values. [Follow the walkthrough](DELIVERY-v3.4.0.en.md) for batch mapping, choosing a namesake once and resuming interrupted extraction.
4. If a source changes, [compare the old and new budget](KNOWLEDGE.en.md) before using the answer again.

## Try three offline workflows

In **Documents**, click the space name to switch or create a space. Click **Manage space** beside its name or **Manage this space** on the space home page to open its tools. Try the examples in an empty space with the English interface.

1. **Find the same event in two notes.** Save two Markdown notes, each with the line `Event ID: RD-017`. Choose **Manage this space → Properties → Events**. Use **Local rules → Extract**. Select the first ID and choose **As a new entity → Confirm and lock**. Link the second ID to that entity and confirm it. In **Relations**, check both sources.
2. **Look up a project budget.** Save the four lines from the [budget exercise](DELIVERY-v3.3.0.en.md), keeping the Chinese labels. In **Manage this space → Knowledge graph → Schema**, choose **Projects & decisions → Add to schema → Save graph**. Under **Sources**, select that note and choose **Extract locally**. Review the ID and budget against the quotes and save the graph. In **Ask graph**, enter “What is the budget of PX-17?” and choose **Query graph**. Check the **1200 元** result against the note.
3. **Turn a correction into a task.** Open **Offline practice · Compare two notices**. Use Friday’s correction to move the Saturday shoot to the east gate at 15:30. Check that dinner and the deadline stay put. Choose **Save to space** before saving the note and task.

None of these exercises needs an API key. [Compare properties, graph queries and space Q&A](KNOWLEDGE.en.md) before choosing a model. AI extraction and regular chat may send text to your configured provider.

## Compare sources

**Compare two notes.** Switch sources in the [browser demo](https://raistlinsha-plus.github.io/inkstone/?lang=en#qa-demo) and open the citation to see why 09:40 changed to 09:50. It uses fictional notes and fixed answers without a model key. You can also [update a brief](https://raistlinsha-plus.github.io/inkstone/?lang=en#brief-demo) or [revise an invitation](https://raistlinsha-plus.github.io/inkstone/?lang=en#draft-demo).

**Use your own model.** Unzip the [exercise](https://raistlinsha-plus.github.io/inkstone/downloads/inkstone-2.0.4-workshop.zip) and import just the two notes in `en` into a new space. Keep the answer key in `START-HERE.md` outside the space. After connecting a model, open Announcement and choose **Ask about this document**. Next, attach the space in **AI chat**. Ask both times, “Where and when should guests arrive on 18 December?” Open each citation to see when the correction becomes available.

## Install Inkstone 4.0.0 for Mac

Open the [4.0.0 release page](https://github.com/raistlinsha-plus/inkstone/releases/tag/v4.0.0) and download `Inkstone-v4.0.0-macos-arm64.dmg` and its `SHA256SUMS.txt` under **Assets**. In that directory, verify the file with `shasum -a 256 -c SHA256SUMS.txt`. If you already have Inkstone, save your work, back up your library and quit the old app before replacing it. Open the disk image and drag Inkstone into Applications. This package is for macOS 13 or later on Apple Silicon.

The app is ad hoc signed, has no Developer ID signature and has not been notarized by Apple. macOS may block the first launch. For the meaning of the alert shown on your Mac, see Apple’s guidance. [Safely open apps on your Mac](https://support.apple.com/en-us/102445)

## Run the 4.0.0 source

Install Xcode Command Line Tools, Node 24.14.0, npm 11.9.0 and Rust 1.99.1. The initial installation downloads dependencies. [Pinned toolchain](../toolchain.json)

```sh
git clone --branch v4.0.0 https://github.com/raistlinsha-plus/inkstone.git
cd inkstone
npm ci --registry=https://registry.npmjs.org
npm run desktop
```

Leave the command running while you try Inkstone. For a standalone local build, run `npm run bundle`. The app is created at `src-tauri/target/release/bundle/macos/Inkstone.app` using local ad hoc signing. [GitHub release](https://github.com/raistlinsha-plus/inkstone/releases/tag/v4.0.0)

## Check the scope of a question

A new empty library opens in AI chat. Connect a chat service and select or enter a model ID, or open Documents for the offline exercise. Try a general question beside an open note, then ask for a summary of the note. Review the source indicator before sending each turn. [User guide](USER-MANUAL.en.md)

## Try it without a model key

1. Open **My documents → From sources to your first answer → Try the example**. This opens a separate example space. Try searching for `阅读活动` (reading activity) in the Chinese sample notes. Open a result to read the passage.
2. Under **Offline chat walkthrough**, choose **Try sample chat**, open a citation and save the sample answer. This walkthrough uses a prepared answer.
3. Switch back to your own space. Select **Import documents** to copy a note into that space. Use **Editor** and **Source** to read or change the copy, then press ⌘S. The [chart sample](../examples/v0.6.6/首发体验.md) includes a column chart. Hover over it or Tab to the toolbar to compare the **Chart** and **Table** views.

## Try a draft with your own model

1. In **Models and settings**, configure, test and enable your chat provider. Open **AI chat** without sources and ask “Write an invitation for a briefing at 9 am on Friday in North Hall. Speakers should arrive 10 minutes early.”
2. Under the completed answer, choose **Continue editing**. In **Requirements**, enter “Speakers should arrive 10 minutes early.” under **Keep verbatim**. In **What should change?**, ask for a client invitation under 110 characters. Choose **Generate revision**.
3. Use **Show changes** to check the time, place and who should arrive early. Edit the suggestion and **Accept this version**, or keep the current draft. Choose **Save as document** to keep a note in your space. [Drafts and version history](USER-MANUAL.en.md#draft-and-revise-without-sources)

## Bring a new deadline into an existing brief

1. Unzip the [sample notes](https://raistlinsha-plus.github.io/inkstone/downloads/brief/brief-en.zip) and import both Markdown files into the same space. Open Harbour brief, select the checklist paragraph and choose **File actions → Update from new sources**.
2. Add Weekly report and choose **Closing decision** or **End**. Check the excerpt, excluded text and receiving service. After confirming the request, verify that the checklist deadline moved and the walkthrough is still on 11 December. Check only the correct change, then choose **Apply selected**.
3. Once you have applied an update, edit and save the report. Reopen the brief and choose **Review changes**. If the conclusion still holds, choose **Reviewed · Keep original**. Otherwise review the passage and its evidence again. The link between imported notes starts with the first applied update. [Send scope, task dates and undo](DELIVERY-v1.8.3.en.md)

Generating a revision or suggestion sends the draft or selected passages, instructions and relevant excerpts to your provider. Charges may apply. Browsing excerpts and reviewing changes are local.

## Ask your own question

1. Open a note and choose **Ask about this document**. Highlight a passage and choose **Ask about selection** to start with just that passage in the question draft.
2. To compare more than one note, use **AI chat → Add sources**. For example, import the [activity plan](../examples/v0.7.3/阅读活动计划.md) and [retrospective](../examples/v0.7.3/阅读活动复盘.md). Select both, then ask “How many sessions were planned, how many took place, and was satisfaction measured?”
3. Open both citations. The sample plan specifies four sessions and the retrospective records two completed. Satisfaction is unreported. Use **Save as document** to keep your answer, or return to the source note and carry on writing.

Keyword search runs locally. A real answer sends the question, relevant context and selected excerpts to your configured chat provider. Embeddings, reranking and Brave Search can be configured separately.

## Switch tasks while waiting for an answer

1. Open a saved note and choose **Ask about this document**. Ask for a summary with sources. Start a second conversation in **AI chat** and ask for a guest invitation. You can move between the two conversations while they run.
2. Return to the first conversation and open a citation to check the summary. If a stream breaks, read the text that arrived and retry manually if needed. A rate-limit message may include a suggested time to retry.
3. In **AI chat → Write → Meeting templates**, choose meeting materials and select two weekly reports. Ask for a 30-minute agenda and an invitation. Return to chat during generation, reopen the job, check the quotes and save each document separately. An informational meeting can have an empty action list.

## Next steps

- **Schedule work.** Open **Tasks → Today**, enter a title and press Enter. Open the new task and schedule a time slot. Inspect the block in **Calendar**, then open its source note.
- **Maintain a topic.** In a note, choose **Create a topic → Review excerpts**. Inspect the sections or lines you plan to send, then confirm to generate a draft. Review quotations under **Documents → Knowledge topics** before publishing. On later runs you can select unsent passages.
- **Read with a companion.** Open **Study companion**, choose a character and show the desk pet. Confirm an experience after saving a note to begin the character’s journal.
- **Verify a backup.** Open **Backup and restore rehearsal** in the space home, create and verify the archive, then restore a rehearsal copy to an empty destination.

For a reproducible issue, include the tag, macOS version, chip, steps and a small fictional sample. [Known limitations](KNOWN-LIMITATIONS.md) · [Issue tracker](https://github.com/raistlinsha-plus/inkstone/issues)
