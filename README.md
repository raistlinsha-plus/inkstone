# Inkstone · Write it down. Ask it later.

**[Download 3.0 Beta 1 for Mac](https://github.com/raistlinsha-plus/inkstone/releases/tag/v3.0.0-beta.1)** · **[Try it in your browser](https://raistlinsha-plus.github.io/inkstone/?lang=en#qa-demo)** · [Quick start](docs/QUICKSTART.en.md) · [What's new](docs/DELIVERY-v3.0.0-beta.1.en.md) · [简体中文](docs/README.zh-CN.md)

A local Markdown notebook for your Mac. Ask a folder of notes what changed, jump to the lines behind the answer and put the next step on your calendar. Bring your own model for AI, or write, map and plan offline.

砚台是一款本地 Markdown 笔记工具。用脑图理清大纲，在白板上整理线索，向笔记提问，把答案变成任务。还有两只像素桌宠。[中文介绍](docs/README.zh-CN.md) · [免安装体验](https://raistlinsha-plus.github.io/inkstone/?lang=zh-CN)

[![Inkstone notebook, mind maps and pixel companions](docs/assets/v3/en.png)](https://raistlinsha-plus.github.io/inkstone/?lang=en)

**Try a 30-second mystery.** [Which meeting time is right?](https://raistlinsha-plus.github.io/inkstone/?lang=en#qa-demo) Switch from one note to two and follow the citation that changes 09:40 to 09:50. The web demo uses fictional notes and fixed answers. No key needed.

**Before installing** · Apple Silicon, macOS 13+. The beta is ad hoc signed without Apple notarization. macOS may block it. Back up and verify your library first. [Stable 2.21 source](https://github.com/raistlinsha-plus/inkstone/releases/tag/v2.21.0)

## Sketch a weekend trip, then keep the plan current

| Turn a Markdown outline into a map | Arrange the route on a whiteboard |
| --- | --- |
| ![Trip outline](docs/assets/v3/demo-en-map.png) | ![Route board](docs/assets/v3/demo-en-board.png) |
| **See what changed in the outline** | **Reconcile edits made in another app** |
| ![Review changes](docs/assets/v3/demo-en-review.png) | ![Merge local edits](docs/assets/v3/demo-en-merge.png) |

**Meet Motuan and Aji.** Collect tiny stories as you read, or keep your pixel companions quiet while you work.

![Motuan and Aji in their shared pixel style](docs/assets/v3/companions.png)

## What can you do in Inkstone?

**Start offline.** Write, search your notes, sketch and plan without an API key. Connect your own model when you want AI help. Remote services may receive selected content and charge for requests.

| Feature | Try it |
| --- | --- |
| [Markdown editor](docs/USER-MANUAL.en.md) | Switch between visual editing, source and split view. Move a whole section, preview replacements and keep tables, math, code and Mermaid diagrams in your notes. Edit UTF-8 text up to 32 MiB per file. |
| [AI chat & writing](docs/DELIVERY-v3.0.0-beta.1.en.md) | Start a conversation without opening a notebook. Compare drafts, carry selected preferences or a progress card into the next chat, or start a temporary session. |
| [Local knowledge base](https://raistlinsha-plus.github.io/inkstone/?lang=en#qa-demo) | Ask one note, several documents or an entire space. Open the cited passage, compare chunking strategies and review extracted fields against the original lines. |
| [Mind maps](docs/USER-MANUAL.en.md) | Turn an outline into a map. Use Tab for a child and Enter for a sibling, rename nodes and switch branch styles. |
| [Whiteboards](docs/DELIVERY-v2.6.0.en.md) | Put notes, images and excerpts on a canvas. Connect shapes, align a selection and export it as PNG. Ask about the text or share a preview with a multimodal model. |
| [Tasks & Gantt](docs/DELIVERY-v3.0.0-beta.1.en.md) | Capture a personal task without a document. Nest subtasks, add the same task to several lists, move it across Kanban columns or drag out a date range in Gantt. |
| [Calendar](docs/DELIVERY-v2.6.1.en.md) | Switch between week, month and agenda. Reschedule a plan without changing the deadline. Return to Gantt to see the new dates. |
| [Desktop pets](docs/DELIVERY-v3.0.0-beta.1.en.md) | Read with Motuan, visit the study or unlock Aji after seven active days. You can switch companions or turn off interruptions. |
| [Image & video studio](docs/DELIVERY-v2.11.0.en.md) | Generate an illustration, compare versions and save a project. Short video generation is experimental and needs a compatible service. |

**Beyond text** · [Find photos with local OCR](docs/USER-MANUAL.en.md) · [Build a topic Wiki](docs/PRODUCT.en.md) · [Check sources after a revision](https://raistlinsha-plus.github.io/inkstone/?lang=en#brief-demo) · [Back up and restore](docs/USER-MANUAL.en.md#back-up-and-recover)

## Try it from source

On an Apple Silicon Mac running macOS 13 or later, install Apple's command-line developer tools, Node **24.14.0**, npm **11.9.0** and Rust **1.99.1**. [Pinned toolchain](toolchain.json)

```sh
git clone --branch v3.0.0-beta.1 https://github.com/raistlinsha-plus/inkstone.git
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
| Release notes and verification | [Release notes](docs/DELIVERY-v3.0.0-beta.1.en.md) | [交付与验证](docs/DELIVERY-v3.0.0-beta.1.md) |
| Future work | [Roadmap](docs/ROADMAP.md) | [路线图](docs/ROADMAP.zh-CN.md) |

[Architecture](docs/PUBLIC-ARCHITECTURE.md) · [Q&A internals (中文)](docs/QA-PIPELINE.zh-CN.md) · [Known limitations](docs/KNOWN-LIMITATIONS.md) · [Share feedback on the walkthrough](https://github.com/raistlinsha-plus/inkstone/discussions) · [Report an issue](https://github.com/raistlinsha-plus/inkstone/issues) · [Contributing](CONTRIBUTING.md)

## License

Inkstone source is licensed under **Apache-2.0**. Dependencies retain their own licenses. [License](LICENSE) · [Third-party notices](THIRD_PARTY_NOTICES.md) · [Artwork credits](src/companion/assets/README.md)
