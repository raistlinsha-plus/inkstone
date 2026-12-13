# Inkstone · 砚台

[简体中文](docs/README.zh-CN.md) · **English**

Inkstone is a local-first Markdown and AI workbench for Apple Silicon Macs. Bring your own model for everyday chat, read a document with citations or ask across one space. Turn a checked answer into a guest notice, illustrate it and schedule a checklist item in the same note.

[**v2.0.0 source candidate and checksum**](https://github.com/raistlinsha-plus/inkstone/releases/tag/v2.0.0) · [**Mac test DMG**](https://github.com/raistlinsha-plus/inkstone/releases/tag/v2.0.0-macos-preview.1) · [Desktop quick start](docs/QUICKSTART.en.md) · [Release notes](docs/DELIVERY-v2.0.0.en.md) · [Latest stable source (v1.11.3)](https://github.com/raistlinsha-plus/inkstone/releases/tag/v1.11.3)

**v2.0.0 is a prerelease.** In the first evaluation, chat scored 42/48 in standalone mode and 43/48 in the sidebar. Image generation disconnected twice in a row. Check the [test results and limitations](docs/DELIVERY-v2.0.0.en.md) before relying on either service.

The separate test DMG is for Apple Silicon Macs running macOS 13 or later. The app uses ad hoc signing, has no Developer ID signature and has not been notarized by Apple. macOS may block the first launch. [About Mac security alerts](https://support.apple.com/en-us/102445) Windows 11 x64 is a source-only engineering candidate.

## Try it with two notes

Import the workshop announcement and correction into one space. Open the announcement and ask when guests may enter. It says **09:40**. Now ask the whole space for the latest room and time. Follow the citation to check **Bamboo Hall at 09:50**. Draft a guest notice and drag the checklist item into the calendar. Before sharing, review which files the ZIP will include.

[Workshop exercise and Markdown files](examples/v1.18-workbench/README.md) · [Desktop guide](docs/USER-MANUAL.en.md) · [What changed in 2.0](docs/DELIVERY-v2.0.0.en.md)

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
| Follow up on an answer | Turn a passage into a task, review its wording and select the destination note. In **Tasks**, add a due date or schedule time to work. In **Calendar**, drag the work session to reschedule it or open the source line. |
| Maintain a project Wiki | Select the notes a Wiki may use, review proposed changes against the excerpts, and publish a topic or just its verified excerpts. Revisit the sources when they change. |
| Read with a companion | Choose an optional pixel-art character for the page margin. Confirm completed work to unlock story chapters and illustrations, or enable focus mode for quiet writing. |

[See the task list](docs/assets/v1.2.0-beta.1/en/tasks.png) · [See the calendar](docs/assets/v1.2.0-beta.1/en/calendar.png) · [Product tour](docs/PRODUCT.en.md)

## Try it from source

The commands below use the public candidate. For the stable release, substitute `v1.11.3` for `v2.0.0`. On an Apple Silicon Mac running macOS 13 or later, install Apple's command-line developer tools, Node **24.14.0**, npm **11.9.0** and Rust **1.99.1**. [Pinned toolchain](toolchain.json)

```sh
git clone --branch v2.0.0 https://github.com/raistlinsha-plus/inkstone.git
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
| Release notes and verification | [Release notes](docs/DELIVERY-v2.0.0.en.md) | [交付与验证](docs/DELIVERY-v2.0.0.md) |
| Future work | [Roadmap](docs/ROADMAP.md) | [路线图](docs/ROADMAP.zh-CN.md) |

[Architecture](docs/PUBLIC-ARCHITECTURE.md) · [Known limitations](docs/KNOWN-LIMITATIONS.md) · [Share feedback on the walkthrough](https://github.com/raistlinsha-plus/inkstone/discussions) · [Report an issue](https://github.com/raistlinsha-plus/inkstone/issues) · [Contributing](CONTRIBUTING.md)

## License

Inkstone source is licensed under **Apache-2.0**. Dependencies retain their own licenses. [License](LICENSE) · [Third-party notices](THIRD_PARTY_NOTICES.md) · [Artwork credits](src/companion/assets/README.md)
