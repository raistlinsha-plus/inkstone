# Inkstone · 砚台

[简体中文](docs/README.zh-CN.md) · [Product tour](https://raistlinsha-plus.github.io/inkstone/?lang=en) · [Try the demo](https://raistlinsha-plus.github.io/inkstone/?lang=en#reading) · [Join the discussion](https://github.com/raistlinsha-plus/inkstone/discussions/39)

**A local-first Markdown editor and AI workspace for Mac.** Think out loud in chat, sketch a mind map or whiteboard, then plan the week with tasks and a calendar. Motuan the cat and Aji the dragon can keep you company.

砚台把 Markdown 编辑、AI 问答、本地知识库、思维导图、白板、任务、日历和像素桌宠放进同一个 Mac 工作台。

[![Inkstone illustrated tour with a Markdown note, weekend plan and two pixel pets](https://raistlinsha-plus.github.io/inkstone/downloads/inkstone-overview-en.png)](https://raistlinsha-plus.github.io/inkstone/?lang=en)

[**v2.21.0 stable source**](https://github.com/raistlinsha-plus/inkstone/releases/tag/v2.21.0) · [**Mac preview DMG**](https://github.com/raistlinsha-plus/inkstone/releases/tag/v2.21.0-macos-preview.1) · [Quick start](docs/QUICKSTART.en.md) · [Release guide](docs/DELIVERY-v2.21.0.en.md)

The separate preview is for Apple Silicon Macs running macOS 13 or later. The app is ad hoc signed, without a Developer ID signature or Apple notarization. macOS may block the first launch. [Mac security alerts](https://support.apple.com/en-us/102445) · Windows 11 x64 is a source-only engineering candidate.

## What can you do in Inkstone?

**Start offline.** Write, search your notes, sketch and plan without an API key. Connect your own model when you want AI help. Remote services may receive selected content and charge for requests.

| Feature | Try it |
| --- | --- |
| [Markdown editor](docs/USER-MANUAL.en.md) | Switch between visual editing, source and split view. Move a whole section, preview replacements and keep tables, math, code and Mermaid diagrams in your notes. Edit UTF-8 text up to 10 MiB per file. |
| [AI chat & writing](docs/DELIVERY-v2.21.0.en.md) | Start a conversation without opening a notebook. Compare drafts, carry selected preferences or a progress card into the next chat, or start a temporary session. |
| [Local knowledge base](https://raistlinsha-plus.github.io/inkstone/?lang=en#qa-demo) | Ask one note, several documents or an entire space. Open the cited passage, compare chunking strategies and review extracted fields against the original lines. |
| [Mind maps](docs/USER-MANUAL.en.md) | Turn an outline into a map. Use Tab for a child and Enter for a sibling, rename nodes and switch branch styles. |
| [Whiteboards](docs/DELIVERY-v2.6.0.en.md) | Put notes, images and excerpts on a canvas. Connect shapes, align a selection and export it as PNG. Ask about the text or share a preview with a multimodal model. |
| [Tasks & Gantt](docs/DELIVERY-v2.21.0.en.md) | Capture a personal task without a document. Nest subtasks, add the same task to several lists, move it across Kanban columns or drag out a date range in Gantt. |
| [Calendar](docs/DELIVERY-v2.6.1.en.md) | Switch between week, month and agenda. Reschedule a plan without changing the deadline. Return to Gantt to see the new dates. |
| [Desktop pets](docs/DELIVERY-v2.21.0.en.md) | Read with Motuan, visit the study or unlock Aji after seven active days. You can switch companions or turn off interruptions. |
| [Image & video studio](docs/DELIVERY-v2.11.0.en.md) | Generate an illustration, compare versions and save a project. Short video generation is experimental and needs a compatible service. |

**Beyond text** · [Find photos with local OCR](docs/USER-MANUAL.en.md) · [Build a topic Wiki](docs/PRODUCT.en.md) · [Check sources after a revision](https://raistlinsha-plus.github.io/inkstone/?lang=en#brief-demo) · [Back up and restore](docs/USER-MANUAL.en.md#back-up-and-recover)

## Two notices, one reading group

The first note gives a time and a venue. The second moves the meeting to **14 March at 11:00**. Can you still put Tide Books in the invitation? The new note says nothing about the venue. Check the two lines side by side before you decide.

[![Inkstone 2.21.0 showing the two start times for event RD-017 and the exact line behind the change](docs/assets/v2.21.0/en.png)](https://raistlinsha-plus.github.io/inkstone/?lang=en#reading)

[**Try the interactive example**](https://raistlinsha-plus.github.io/inkstone/?lang=en#reading) · [Get the two Markdown files](examples/v2.21-reading/README.md)

In **Documents**, open the space menu and choose **Properties → Events**. Extract the labeled lines locally, inspect the evidence and confirm the values you trust. Select that space in chat and type `/property RD-017` to check the confirmed and indexed lines.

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
