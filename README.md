# <img src="src-tauri/icons/icon.png" width="44" alt="" align="absmiddle"> Inkstone · 砚台

**A local-first study for Mac.** Read an EPUB with your notes beside it. Write in Markdown, check AI answers against the original lines and schedule the next step.

**[Download 4.9.6 for Mac](https://github.com/raistlinsha-plus/inkstone/releases/tag/v4.9.6)** · [Try two notes in your browser](https://raistlinsha-plus.github.io/inkstone/?lang=en#photo) · [All features](docs/PRODUCT.en.md) · [User manual](docs/USER-MANUAL.en.md) · **[简体中文](docs/README.zh-CN.md)**

Apple Silicon · macOS 13+ · [Build 10360](docs/DELIVERY-v4.9.6.en.md) · The installer ending in `-notarized.dmg` is signed with Developer ID and notarized by Apple. [Install and verify](docs/QUICKSTART.en.md#install-mac)

**New installation** · [Inkstone Homebrew tap](https://github.com/raistlinsha-plus/homebrew-tap) · [Switch from a DMG](docs/QUICKSTART.en.md#install-with-homebrew)

```sh
brew install --cask raistlinsha-plus/tap/inkstone
```

Your notes live on your Mac. **Reading, writing, keyword search, tasks and the calendar work offline.** Connect a model of your choice for AI chat or drafting. You can start with existing files.

## New in 4.9.6 · Pick up where you left off

- **Reschedule an event.** In **AI Assistant → Work → Plans changed**, paste a revised invitation. Compare the proposed changes, link the existing event and confirm the new time. Use **Revise a draft** to update a paragraph in a saved report.
- **Organize notes offline.** Select saved notes and choose **Organize knowledge**. Follow the citations back to the original lines, review Wiki drafts and graph facts, then save your choices. Restart Inkstone and resume the same batch on this Mac.
- **Take a copy of your work.** Include local Work history or personal templates in a library backup. Both options are off by default. Protect the unencrypted archive. Restored history is read-only and carries no computer permissions.

[Walk through the changes since 4.9.4](docs/DELIVERY-v4.9.6.en.md) · [Back up before upgrading](docs/USER-MANUAL.en.md#my-data)

## Check sources and control Mac actions

Open **AI Assistant → Work**. Ask “Free disk space?” and then “Will 30 GB fit?” Both turns read the startup disk again, even without a model. The storage bar shows the measurement time and space available.

- **Stay in the thread.** Queue a follow-up, interrupt or stop. Expand the steps to inspect tool use and open a source to read the original.
- **Follow a lead.** Why did the project slip? Try local multi-hop search to follow an issue number from meeting minutes to a second note. Opt in to additional reranking when appropriate.
- **Work on your Mac.** Connect a model and approve steps individually. Inspect a window, use a temporary browser or run a command in a chosen directory. Full access lets a trusted thread change files outside the library, use the network and interact with apps. Revoke it from the title bar or press ⌃⌥⌘. to stop.
- **Connect a local client.** CLI and MCP multi-hop searches stay within the connection’s document scope. External clients cannot inherit computer access.

![Reviewing sources in a Work thread with example data](docs/assets/v494/work-en.png)

See [permissions, limits and examples](docs/DELIVERY-v4.9.4.en.md).

## From the bookshelf to a first draft

Open **Bookshelf** and pick a book, then look in **Docs → All files**. The book there opens at the same reading position. Hide it from the shelf to tidy your reading list. Your notes and the file stay put.

- **Find the right space.** Expand a space in Docs, follow its folder tree or use Recent and Favorites. Use the gear on the current space to inspect its settings.
- **Ask a follow-up.** The conversation list lives beside the navigation rail. Switch answers in place, reopen a draft in the mini assistant and expand it before confirming changes.
- **Choose a model.** Search a provider’s catalog, filter by capability and add several models together. Review the selection before saving.

<details>
<summary>See the bookshelf, file list, chat and model picker</summary>

**Resume the same chapter**

![Resume the same chapter](docs/assets/v491/shelf-en.png)

**Find books and notes together**

![Find books and notes together](docs/assets/v491/files-en.png)

**Browse conversation history beside the answer**

![Browse conversation history beside the answer](docs/assets/v491/chat-en.png)

**Select models across groups before adding them**

![Select models across groups before adding them](docs/assets/v491/discover-en.png)

*Screens use sample documents and a simulated provider catalog.*

</details>

## Reading, writing and planning

- **Read an EPUB offline.** Find a phrase, highlight it and add your own thoughts. Keep a sourced note or a knowledge card. If you ask a model, preview the exact text first. [Reading guide](docs/USER-MANUAL.en.md#epub)
- **Put two documents side by side.** Edit a draft while checking another note, swap panes or open a read-only snapshot. Open a single local text file without importing its folder. [Working with two files](docs/USER-MANUAL.en.md#two-documents)
- **Plan without choosing a space.** Add a personal task or event directly. See tracked work from active spaces alongside it. Editing a document task updates its own Markdown source. [Planning guide](docs/USER-MANUAL.en.md#personal-plan)
- **Catch a missing “do not”.** Let the assistant choose local read tools for selected notes. Compare each proposed action with its full source line. Model suggestions start unchecked. Preview the exact additions before confirming. [Take action](docs/USER-MANUAL.en.md#review-actions)

## Write, reuse and compare

- **Reuse a passage.** When an event moves, review the new time in your itinerary and keep the original snapshot in your decision record. You can also copy plain text. [Try the interactive example](https://raistlinsha-plus.github.io/inkstone/?lang=en#whats-new)
- **Edit in place.** Preview a block of spreadsheet data before pasting and undo it in one step. Annotate an image offline and choose which occurrences to replace. Find mind map nodes and preview Mermaid ER diagrams and timelines.
- **Turn evidence into work.** Choose one to five notes, review the original lines and save selected items as a note, card or dated document tasks. Work manually or with a model. Inspect the receipt and undo an unchanged write.
- **Compare replies.** Save reusable prompts and ask two or three models the same question. Compare sends only the question in the dialog and keeps the original draft.

[Walk through all four workflows](docs/USER-MANUAL.en.md#new-in-48)

## One project, from the first note to the last task

**“Are we meeting at three or three thirty?”** Your plan and a friend's update disagree. Select both notes and ask. The answer links back to the line that moved the meeting to 3:30 under the station clock. Open the citation before you change your plan.

[Try the example](https://raistlinsha-plus.github.io/inkstone/?lang=en#photo) with fictional notes and preset answers, or [download the two Markdown files](https://raistlinsha-plus.github.io/inkstone/downloads/inkstone-photo-en.zip) and ask your own question in the app.

**Now plan the shoot.** Sketch the route on a whiteboard, work out the shots in a mind map and add “charge batteries” to Friday's list. Drag a bar to move the whole plan or pull an end to shorten it. Moving a plan leaves its deadline intact.

[![Six tasks in Inkstone 4.7.2, from checking tides to editing photos, across a week in Gantt view](docs/assets/v472/gantt-en.png)](docs/USER-MANUAL.en.md#gantt)

## Conversations and planning

- **Manage a conversation where you see it.** Rename or delete a chat from its row. Edit a question in place and send it as a new branch, keeping the original answer. Mermaid diagrams in answers support common line breaks. [Edit a question](docs/USER-MANUAL.en.md#edit-question)
- **Read a public link in chat.** Paste a public HTTPS address and a question. Check the host before sending, then expand the sources. A public GitHub repository overview can include its metadata, latest stable release, README and top-level entries. Direct reading needs a chat model and no search key. [Scope and limits](docs/USER-MANUAL.en.md#direct-links)
- **Reschedule with a preview.** Drag bars, handles or a row grip. Pan the background of a planned row. Use the keyboard, cancel with Escape or undo the last change. [Gantt guide](docs/USER-MANUAL.en.md#gantt)
- **Coming from 4.0?** This release also brings a desk for recent work, reading notes linked to passages, focused writing, recovery draft comparison and backup rehearsals. [Review the upgrade steps](docs/DELIVERY-v4.9.6.en.md)

## What you can do

| Start with | In Inkstone |
| --- | --- |
| A book | Open local reflowable EPUB 2 and 3 books. Search, bookmark chapters, resume reading and export highlights to Markdown. |
| A folder of notes | Import copies into spaces or open a folder to edit originals. Bring in text PDFs and Word documents on Mac. Find recent work, organize, archive and restore. |
| A thought while reading | Capture a quick note, press F8 to focus, save a quote with your own comment and return to its source. Group related notes, boards, maps and chats on an optional desk. |
| A draft | Switch between source, rich text, split and outline views. Work with tables, checklists, images, links, formulas and code. Compare recovery drafts before saving. |
| A visual idea | Draw mind maps and whiteboards. Arrange photos, connect ideas, manage images or use a configured image service to generate and edit artwork. |
| A detail you half remember | Search locally by keyword or add semantic retrieval and reranking. Ask about selected documents, inspect evidence and revisit a conversation branch. |
| A writing assignment | Rewrite a selection with a diff or draft from one to five notes. Preview the passages and recipient before sending. Save the result when ready. |
| A growing library | Extract properties, verify facts against lines, navigate a knowledge graph and maintain cited topic wikis. Review changed sources, process batches and transfer selected knowledge. |
| A decision | Use Workbench to compare proposals, costs and objections. Keep links to evidence, record decisions and create follow-up tasks. Prepare meetings and weekly reports. |
| A deadline | Manage personal and document tasks with subtasks, lists, boards, Gantt and calendar views. Keep work dates, time slots, deadlines and follow-ups distinct. |
| A return visit | Resume a discussion, review changes and control optional memory. Choose a reading theme, interface language or a quiet desktop companion. |
| Your own workflow | Choose model services, [connect a local tool](docs/EXTERNAL-TOOLS.en.md), export a space with attachments, verify backups and rehearse a restore. |

[Explore every feature](docs/PRODUCT.en.md) · [Step-by-step manual](docs/USER-MANUAL.en.md) · [Known limitations](docs/KNOWN-LIMITATIONS.md)

## Start with one note

1. [Install Inkstone](docs/QUICKSTART.en.md). Use Quick note or import a Markdown file. Keep a verified full backup before upgrading.
2. Search for a phrase from the note and open the original. Add a task, then place it on the calendar.
3. If you want AI help, connect a model and select your sources. **Remote services may receive relevant text or images and charge for use.** Opening a public link contacts the site. [Services and privacy](docs/USER-MANUAL.en.md#services-and-privacy)

[Project history](docs/HISTORY.md) · [Changelog](CHANGELOG.md) · [Roadmap](docs/ROADMAP.md) · [Report an issue](https://github.com/raistlinsha-plus/inkstone/issues) · [Short tour](https://raistlinsha-plus.github.io/inkstone/downloads/inkstone-en.mp4) · [Media kit](https://raistlinsha-plus.github.io/inkstone/downloads/inkstone-press.zip)

<details>
<summary>Run from source · Development and verification</summary>

On an Apple Silicon Mac running macOS 13 or later, install Apple's command-line developer tools, Node **24.14.0**, npm **11.9.0** and Rust **1.99.1**. [Pinned toolchain](toolchain.json)

```sh
git clone --branch v4.9.6 https://github.com/raistlinsha-plus/inkstone.git
cd inkstone
npm ci --registry=https://registry.npmjs.org
npm run desktop
```

[Architecture](docs/PUBLIC-ARCHITECTURE.md) · [Search and Q&A (中文)](docs/QA-PIPELINE.zh-CN.md) · [Known limitations](docs/KNOWN-LIMITATIONS.md) · [Contribute](CONTRIBUTING.md)

</details>

[Apache 2.0](LICENSE) · [Third-party notices](THIRD_PARTY_NOTICES.md) · [Artwork](src/companion/assets/README.md)
