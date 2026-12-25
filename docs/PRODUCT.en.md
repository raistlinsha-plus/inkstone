# Inkstone product tour

Write Markdown, sketch ideas and plan your week on your Mac. Your notes stay on your computer. Start with the editor alone, or connect a model to ask questions, revise drafts and organize your reading list.

[Quick start](QUICKSTART.en.md) · [User guide](USER-MANUAL.en.md#first-steps) · [4.0.0 · Mac build 10341](DELIVERY-v4.0.0.en.md) · [Development history](HISTORY.md) · [简体中文](PRODUCT.md)

## Choose a workspace

| What would you like to do? | Try this |
| --- | --- |
| [Write and sketch](#start-with-a-task) | Add a photo and a checklist to a Markdown note. Outline ideas in a mind map or draw a route on a whiteboard. |
| [Ask AI](#start-with-two-notes) | Chat, translate, edit a draft or ask about several notes. Follow a citation to the passage that informed the answer. |
| [Find and organize notes](#search-ask-or-compile-a-wiki) | Search by keyword locally. Add vector search, properties, a knowledge graph or a wiki when you need them. |
| [Plan your time](#charge-the-camera-on-friday-night) | Schedule a checklist item. See the same task in a list, on a board, in a Gantt chart or on your calendar. |
| [Meet a companion](#read-with-a-companion) | Let a little pet keep you company while you write. Tuck it away whenever you like. |

**You can start offline.** Write, draw, search by keyword, manage tasks and check your calendar without a model key. [What gets sent to a provider?](#files-services-and-backups)

## Start with a task

A fresh installation opens in **AI chat**. To start writing instead, open **Documents → My documents** and create a Markdown note called “Chasing the sunset.”

- **Plan a photo walk.** Write in the visual editor, edit the Markdown source or see both side by side. Type `/` on a blank line to add a table, picture, equation, mind map or Mermaid diagram. [Editor guide](USER-MANUAL.en.md#edit-markdown-and-charts)
- **Add a picture.** macOS recognizes text in imported images locally. For AI edits, check the reference image and provider before sending. Compare the result with the original, then replace just that occurrence. Other notes keep their original picture. [Working with images](USER-MANUAL.en.md#view-and-create-images)
- **Sketch the route.** In a standalone mind map, add branches for packing, walking and editing photos back home. Drag a branch to move it. On a whiteboard, connect the station, boardwalk and lighthouse. Select just the route to export a PNG for a friend. [Mind map shortcuts](USER-MANUAL.en.md#edit-a-standalone-mind-map)

| What to do | How to get there |
| --- | --- |
| ![A mind map with branches for preparations, shooting locations and sorting the photos later](assets/v3/demo-en-map.png) | ![A whiteboard showing the route from the station to the lighthouse and a note about camera gear](assets/v3/demo-en-board.png) |

## Start with two notes

**“Are we still meeting at the south exit?”** Save the original plan and your friend's update as separate notes. Select both in **AI chat** and ask. In this example, you’re meeting under the clock inside the station at 3:30 instead of 3. Sunset at the lighthouse is still on for 6:10.

[Try the photo walk example](https://raistlinsha-plus.github.io/inkstone/?lang=en#photo). Change the selected notes and open a citation to check the wording. The browser demo uses fictional notes and preset answers. No installation or key required. To generate answers about your own notes on Mac, [connect a chat model](USER-MANUAL.en.md#connect-a-model-and-choose-a-language).

## Charge the camera on Friday night

1. Choose **Track as task** next to “Charge the camera” in a checklist. You can also select an action from a conversation and confirm it to save it in a note.
2. Open **Calendar → Unscheduled**, drag the task onto Friday evening, check the time and save. The time you plan to do it can differ from the deadline.
3. When the battery is full, check the task off. The note updates too. Click the source note to return to that line.

[Tasks and calendar](USER-MANUAL.en.md#tasks-and-calendar) · [Turn a conversation into a task](USER-MANUAL.en.md#turn-a-conversation-into-a-task)

## Read with a companion

In **Study companion**, choose a character, enable the companion and click **Show desk pet**. Pet Motuan or greet Yanzhou or Zhiwei. For quieter writing, switch to **Focus** or hide the pet.

![Motuan, a little black cat, sitting by a window with a crumpled paper ball](assets/v3/study-motuan.png)

After saving a note, preview the experience you want to record and confirm it to unlock stories and illustrations over time. Your progress stays on your Mac. No model required. [Companion settings](USER-MANUAL.en.md#read-with-a-companion)

## Search, ask or compile a Wiki

- **You remember the word “lighthouse.”** Use local keyword search (BM25) to find the passage. If you remember only the gist, configure an embedding service and build a vector index to combine semantic and keyword search. Reranking is optional. [Search settings](USER-MANUAL.en.md#tune-space-search)
- **“Which lens did I use last time?”** Save your note and choose **Ask about this document**. To ask about several notes, select them from one space in **AI chat**. Check which sources the answer used. [Check citations](USER-MANUAL.en.md#ask-about-sources)
- **You want a guide to shooting at sunset.** In **Manage this space → Knowledge topics**, enable the wiki and choose the notes it can use. Ask for a draft, check the references in Documents, then edit and publish. You can give separate permission for automatic drafts and routine publishing. [Maintain knowledge topics](USER-MANUAL.en.md#maintain-knowledge-topics)

## Choose Properties, Knowledge graph or space Q&A

Have a few years of reading notes? Pick the tool that suits the question. You can use each independently.

| Question | Where to begin |
| --- | --- |
| Which notes mention this book? | Ask about the title in [space Q&A](USER-MANUAL.en.md#ask-about-sources). Open a citation to see the context. No graph setup required. |
| Can I list all the titles and authors? | Open [Properties](USER-MANUAL.en.md#extract-and-verify-properties) and choose **Reading**. Try local rules if each note has separate lines labeled “Book” and “Author.” You can also use a model, then check the source passages and lock the values. |
| Which books did this author write? | In the [knowledge graph](USER-MANUAL.en.md#knowledge-graph), define books, authors and their relationship. Verify each link against the source and save. Use **Ask graph** offline or enable **Use in space Q&A** and save. |

[Map locked properties in batches](USER-MANUAL.en.md#reuse-locked-properties-in-batches-in-34) if the original text still matches. Check identities, relationships and quotes before confirming facts in the graph. For larger collections, [organize notes in batches](USER-MANUAL.en.md#organize-an-existing-collection) or [transfer reviewed work to another space](USER-MANUAL.en.md#move-knowledge-between-spaces).

## Chat, read a note and prepare a meeting

- **Polish a travel diary.** Ask AI to keep the first paragraph and cut the rest to 300 words. Compare drafts, [find an earlier conversation](USER-MANUAL.en.md#find-a-discussion-and-control-memory) or choose which memories to use.
- **Compare routes.** Explore options with [answer cards](USER-MANUAL.en.md#write-formulas-and-explore-answer-cards). If two proposals include labeled budgets, use the local [Workbench](USER-MANUAL.en.md#compare-two-proposals-in-the-workbench) to compare amounts and objections. Save a separate working note with tasks.
- **Prepare a meeting.** Under **AI chat → Write → Meeting templates**, add your notes and set a duration. Check the agenda and invitation before saving either. [Meeting guide](USER-MANUAL.en.md#prepare-and-follow-up-on-a-meeting)

## Bring a source change into an existing brief

An invitation changed the date after you wrote the brief. Choose **Review changes** to compare the draft with the source and update just the affected passage. To catch changes that could affect a decision, turn on source tracking when saving the decision and enable the [local briefing](USER-MANUAL.en.md#catch-up-on-changes). The first check records the current versions for future comparisons.

[Revise an invitation](https://raistlinsha-plus.github.io/inkstone/examples.html?lang=en#draft-demo) · [Try the sample brief](https://raistlinsha-plus.github.io/inkstone/examples.html?lang=en#brief-demo)

## Files, services and backups

**Files.** A normal import creates a local copy and leaves the original alone. The advanced **Open local folder (edit originals)** mode edits files in place. On Mac you can also import editable copies of text PDFs and Word documents. [Supported formats](USER-MANUAL.en.md#import-files-and-check-for-changes) · [Backup and recovery](USER-MANUAL.en.md#back-up-and-recover)

**Models.** Chat, wiki drafts, model-assisted extraction, embeddings and reranking send relevant questions, text or excerpts to the services you configure. Image editing can send the entire picture. If you enable and use web search, Brave receives a public query. Check what a remote service receives and what it charges. Service keys stay in a private local preferences file. Portable backups exclude them. [Services and privacy](USER-MANUAL.en.md#services-and-privacy) · [Security policy](../SECURITY.md) · [Read-only tools](EXTERNAL-TOOLS.en.md)

**Installation.** The [4.0.0 release](DELIVERY-v4.0.0.en.md) requires an Apple Silicon Mac running macOS 13 or later. The app is ad hoc signed and lacks Apple notarization. macOS may block first launch. Windows support is experimental and source only. Choose from [eight interface languages](../src/locales/README.md) and set the reply language separately.

## More exercises

[Workshop Q&A demo](https://raistlinsha-plus.github.io/inkstone/examples.html?lang=en#qa-demo) · [Properties and graph guide](KNOWLEDGE.en.md) · [Retrieval experiments and limits](../evals/v3.7.2/RESULTS.md) · [Roadmap](ROADMAP.md) · [Known limits](KNOWN-LIMITATIONS.md)

<details>
<summary>Earlier examples, screenshots and walkthroughs</summary>

These resources describe earlier versions. See the [quick start](QUICKSTART.en.md) for current installation steps.

- [Sample notes in Chinese](../examples/v0.7.3/README.md) · [Reading night mind map](assets/v1.2.0-beta.3/en/mind-map.png) · [Sample file](assets/v1.2.0-beta.3/en/reading-night.mmd)
- [Document chart](assets/v1.2.0-beta.1/en/workspace.png) · [Task list](assets/v1.2.0-beta.1/en/tasks.png) · [Calendar](assets/v1.2.0-beta.1/en/calendar.png)
- [Editing chunks](DELIVERY-v1.10.0.en.md) · [Brief updates](DELIVERY-v1.8.3.en.md) · [Earlier evaluation](../evals/v2.0.4/README.md) · [Chat preferences and companions](DELIVERY-v2.21.0.en.md)
- [Cross-batch answers](DELIVERY-v3.0.0.en.md) · [Offline practice](DELIVERY-v3.1.0.en.md) · [Research templates](DELIVERY-v3.3.0.en.md) · [Budgets and changed sources](DELIVERY-v3.7.0.en.md) · [Changelog](../CHANGELOG.md)

</details>
