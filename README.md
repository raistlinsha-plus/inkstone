# Inkstone · 砚台

[简体中文](docs/README.zh-CN.md) · **English**

A local-first Markdown and AI workspace for Mac. Compare notes, check exactly which line changed and plan the follow-up. Bring your own model or use the editor, local search and tasks offline.

[**v2.21.0 stable source**](https://github.com/raistlinsha-plus/inkstone/releases/tag/v2.21.0) · [**Mac preview DMG**](https://github.com/raistlinsha-plus/inkstone/releases/tag/v2.21.0-macos-preview.1) · [Quick start](docs/QUICKSTART.en.md) · [Release guide](docs/DELIVERY-v2.21.0.en.md)

The separate preview is for Apple Silicon Macs running macOS 13 or later. The app is ad hoc signed, without a Developer ID signature or Apple notarization. macOS may block the first launch. [Mac security alerts](https://support.apple.com/en-us/102445) · Windows 11 x64 is a source-only engineering candidate.

## Two notices, one reading group

The first note gives a time and a venue. The second moves the meeting to **14 March at 11:00**. Can you still put Tide Books in the invitation? The new note says nothing about the venue. Check the two lines side by side before you decide.

[![Inkstone 2.21.0 showing the two start times for event RD-017 and the exact line behind the change](docs/assets/v2.21.0/en.png)](https://raistlinsha-plus.github.io/inkstone/?lang=en#reading)

[**Try the interactive example**](https://raistlinsha-plus.github.io/inkstone/?lang=en#reading) · [Get the two Markdown files](examples/v2.21-reading/README.md)

In **Documents**, open the space menu and choose **Properties → Events**. Extract the labeled lines locally, inspect the evidence and confirm the values you trust. Select that space in chat and type `/property RD-017` to check the confirmed and indexed lines.

| New in 2.21 | Try it |
| --- | --- |
| Chat with continuity | Save a response preference, pick a progress card to resume a project, or start a temporary chat. Review what goes to your provider. |
| Markdown and retrieval | Reorder a section, preview replacements and edit UTF-8 text up to 10 MiB. Compare retrieval by heading, separator or length before rebuilding. |
| Tasks across lists | Add “Confirm the venue” to both Reading group and This week. Move it once on the board and see the same task in Gantt. |
| A second companion | Unlock Aji, a pixel dragon, after seven distinct active days. Keep Motuan or switch whenever you like. |

## Ask the same question with different sources

“Where and when should guests arrive on 18 December? When does the workshop end?” In the [browser demo](https://raistlinsha-plus.github.io/inkstone/?lang=en#qa-demo), switch sources and open a citation. It uses fictional notes and preset answers. No installation or API key is needed.

| What you check | What the notes support |
| --- | --- |
| Announcement alone | Guests enter Pine Hall at 09:40. The 09:20 entry belongs to a previous workshop. |
| Include the correction | Guests now enter Bamboo Hall at 09:50. Volunteers still arrive at 09:15 and the workshop still starts at 10:00. |
| Closing time | The venue has yet to confirm it. Leave it open in the invitation. |

To try your own model, unzip the [exercise](https://raistlinsha-plus.github.io/inkstone/downloads/inkstone-2.0.4-workshop.zip) and import just the two Markdown files in `en` into an empty space. Keep `START-HERE.md` outside the space because it contains the answers. Ask the open note first, then ask the whole space. Remote providers may receive your question and relevant excerpts.

**Also in 2.0.4** · Look up a full record ID, name notes inside 《brackets》 or search by topic with keyword or hybrid retrieval. On 18 synthetic development questions, complete answers rose from 4 in 2.0.3 to 17 in 2.0.4. These cases informed development. Results on other documents will vary. [Method and missed answers](evals/v2.0.4/README.md)

## One changed deadline, one paragraph to update

A weekly report ends with a new checklist deadline. Does that also change the demo or launch date?

1. In the brief, open **Update from new sources**. Choose the weekly report, jump to the end and inspect the excerpt before sending.
2. Review the proposed change alongside its source. Accept the checklist paragraph. The demo stays on 11 December and the launch date remains open.
3. Edit the report again. Follow the source update back to the paragraph you accepted, then keep your wording or start a new review.

[Try it and undo it in your browser](https://raistlinsha-plus.github.io/inkstone/?lang=en#brief-demo) · [Use the same Markdown files on your Mac](examples/v1.8-workbench/README.md) · [v1.8.3 release notes](docs/DELIVERY-v1.8.3.en.md)

![Reviewing a changed source and the linked passage in a project brief](docs/assets/v1.8.3/02-impact-700-en.png)

**Starting with a blank page?** Ask for an internal announcement in AI chat, then revise it for guests. Compare drafts side by side, keep your own edits and restore earlier versions. [See the editor](docs/assets/v1.8.3/01-revision-700-en.png) · [Try a revision](https://raistlinsha-plus.github.io/inkstone/?lang=en#draft-demo)

The browser demo uses fictional notes and preset answers. No API key is needed. Desktop screenshots use sample data.

## Work with your notes

| When you want to… | In Inkstone |
| --- | --- |
| Write or collect material | Import copies of Markdown, TXT, JSON or Mermaid files into a space. Edit Markdown visually or alongside its source, including tables, diagrams, mind maps and charts. |
| Share or recover one note | Check the files included in a ZIP before exporting. Recover an individual note from a verified backup as a separate copy. |
| Work with photos | Import HEIC/HEIF, JPEG or PNG images. Search the text macOS recognizes locally, or ask a vision model about the image and save its description for later Q&A. |
| Draft or revise | In **AI chat**, choose **Write** to draft, revise or prepare a checklist. Ask for a translation, a shorter version or a change of audience. |
| Check a claim | Choose **Ask about this document**. Check the scope beside the composer before sending. Follow each citation back to the passage and inspect which sources the answer used. Standalone **AI chat** can also work with files selected for a single turn. |
| Compare notes or find a record | Attach the notes, or choose a space and name files in 《brackets》. Include the full record ID for exact lookup. For a topic, use a question in your own words and inspect the cited passages. Space overviews may sample documents. |
| Follow up on an answer | Turn a passage into a task, review its wording and select the destination note. In **Tasks**, add a due date or schedule time to work. In **Calendar**, drag the work session to reschedule it or open the source line. |
| Maintain a project Wiki | Select the notes a Wiki may use, review proposed changes against the excerpts, and publish a topic or just its verified excerpts. Revisit the sources when they change. |
| Read with a companion | Choose an optional pixel-art character for the page margin. Confirm completed work to unlock story chapters and illustrations, or enable focus mode for quiet writing. |

[See the task list](docs/assets/v1.2.0-beta.1/en/tasks.png) · [See the calendar](docs/assets/v1.2.0-beta.1/en/calendar.png) · [Product tour](docs/PRODUCT.en.md)

## Try it from source

On an Apple Silicon Mac running macOS 13 or later, install Apple's command-line developer tools, Node **24.14.0**, npm **11.9.0** and Rust **1.99.1**. [Pinned toolchain](toolchain.json)

```sh
git clone --branch v2.21.0 https://github.com/raistlinsha-plus/inkstone.git
cd inkstone
npm ci --registry=https://registry.npmjs.org
npm run desktop
```

1. New installations open in **AI chat**. For local browsing, open **Documents → My documents**. Try **From sources to your first answer → Try the example** to search local text without a model key.
2. To use AI, add your compatible chat provider in **Models and settings**. Import a plan and its follow-up, ask what changed, and open a citation to check the answer. You can set the interface to English or Simplified Chinese and choose the answer language separately.
3. Run `npm run bundle` to build a standalone app for your Mac. This local build uses an ad hoc signature. Before replacing an existing installation, back up and verify your spaces. [Backup and recovery](docs/USER-MANUAL.en.md#back-up-and-recover)

## Your files and your models

Editing, task tracking, keyword search and companion stories work offline. Inkstone keeps documents, conversations, indexes and Wiki state on your Mac. Model-backed Q&A, Wiki compilation, embeddings and reranking send the relevant question or material to the services you configure. Optional Brave Search receives a public search query when enabled. Reference-image editing may send the entire image to your provider. Check the scope and receiving service before sending. Provider charges depend on your account.

Provider keys live in an owner-only local preferences file. Portable backups omit the keys. Older installations can import individual service keys from Keychain in Settings. To let a terminal or external AI tool search your notes, grant read-only access to a specific space. [Security policy](SECURITY.md) · [CLI guide](docs/EXTERNAL-TOOLS.en.md)

## Documentation and feedback

| | English | 简体中文 |
| --- | --- | --- |
| First steps | [Quickstart](docs/QUICKSTART.en.md) | [快速开始](docs/QUICKSTART.md) |
| Daily use | [User manual](docs/USER-MANUAL.en.md) | [操作手册](docs/USER-MANUAL.zh-CN.md) |
| Features | [Product tour](docs/PRODUCT.en.md) | [产品介绍](docs/PRODUCT.md) |
| Release notes and verification | [Release notes](docs/DELIVERY-v2.21.0.en.md) | [交付与验证](docs/DELIVERY-v2.21.0.md) |
| Future work | [Roadmap](docs/ROADMAP.md) | [路线图](docs/ROADMAP.zh-CN.md) |

[Architecture](docs/PUBLIC-ARCHITECTURE.md) · [Q&A internals (中文)](docs/QA-PIPELINE.zh-CN.md) · [Known limitations](docs/KNOWN-LIMITATIONS.md) · [Share feedback on the walkthrough](https://github.com/raistlinsha-plus/inkstone/discussions) · [Report an issue](https://github.com/raistlinsha-plus/inkstone/issues) · [Contributing](CONTRIBUTING.md)

## License

Inkstone source is licensed under **Apache-2.0**. Dependencies retain their own licenses. [License](LICENSE) · [Third-party notices](THIRD_PARTY_NOTICES.md) · [Artwork credits](src/companion/assets/README.md)
