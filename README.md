# <img src="src-tauri/icons/icon.png" width="44" alt="" align="absmiddle"> Inkstone

**An open-source Mac app for local Markdown notes, AI chat, tasks, and a calendar.**

**[Download 4.0.0 for Mac](https://github.com/raistlinsha-plus/inkstone/releases/tag/v4.0.0)** · [Try a sample question](https://raistlinsha-plus.github.io/inkstone/?lang=en#photo) · [Screenshots](https://raistlinsha-plus.github.io/inkstone/?lang=en#screens) · [简体中文](docs/README.zh-CN.md)

Apple Silicon · macOS 13+ · [Build 10341](docs/DELIVERY-v4.0.0.en.md) · Ad hoc signed, without Apple notarization. [Install guide](docs/QUICKSTART.en.md#install-inkstone-400-for-mac)

- **Write and sketch.** Write in Markdown, draw mind maps, lay out photos on a whiteboard, or edit an image with AI.
- **Ask AI.** Revise a draft or ask about several notes at once. Click a citation to read the original.
- **Find and organize.** Search by keyword offline. Add semantic search, extract properties, build a knowledge graph, or draft a wiki when you need one.
- **Plan your week.** Put “charge the camera” on your calendar for Friday night.
- **Meet Motuan.** A little black cat can keep you company as you write.

[![A weekend photo walk in the Markdown editor, with a packing list and a table of shots](docs/assets/v3/demo-en-editor.png)](https://raistlinsha-plus.github.io/inkstone/?lang=en#screens)

## “Are we meeting at three or three thirty?”

Select your original plan and the update from your friend, then ask Inkstone.

> Meet under the station clock at 3:30. We’re still heading to the lighthouse for sunset at 6:10.

[Try these two notes →](https://raistlinsha-plus.github.io/inkstone/?lang=en#photo) The browser demo uses fictional notes and preset answers. No API key needed.

[![An answer compares the two meeting times, with the update open on the right](docs/assets/v3/demo-en-qa.png)](https://raistlinsha-plus.github.io/inkstone/?lang=en#photo)

## Find a note even if you forget the title

Remember the word “lighthouse”? Search locally by keyword (BM25). Only remember a trip to the coast? Add vector search to find notes by meaning.

Which books on your reading list share an author? Pull titles and authors from your reading notes into a [table of properties](docs/USER-MANUAL.en.md#extract-and-verify-properties). Check the source lines, link writers to their books in a [knowledge graph](docs/USER-MANUAL.en.md#knowledge-graph), or ask AI to draft a [reading wiki](docs/USER-MANUAL.en.md#maintain-knowledge-topics) with references to your notes.

## Get started

- **Write your first note.** Inkstone opens in AI chat. Go to **Documents → My documents** to start writing. Editing, keyword search, tasks, and calendars work offline.
- **Connect a model when you're ready.** AI chat, vector search, wiki drafts, and AI image editing use the services you configure. Remote providers may receive relevant text or images and charge for usage. [What gets sent](docs/USER-MANUAL.en.md#services-and-privacy)

[User guide](docs/USER-MANUAL.en.md#first-steps) · [Features](docs/PRODUCT.en.md#choose-a-workspace) · [Project history](docs/HISTORY.md) · [Changelog](CHANGELOG.md) · [Feedback](https://github.com/raistlinsha-plus/inkstone/issues)

[Watch the short tour](https://raistlinsha-plus.github.io/inkstone/downloads/inkstone-en.mp4) · [Media kit](https://raistlinsha-plus.github.io/inkstone/downloads/inkstone-press.zip)

<details>
<summary>Run from source · Development and verification</summary>

On an Apple Silicon Mac running macOS 13 or later, install Apple's command-line developer tools, Node **24.14.0**, npm **11.9.0** and Rust **1.99.1**. [Pinned toolchain](toolchain.json)

```sh
git clone --branch v4.0.0 https://github.com/raistlinsha-plus/inkstone.git
cd inkstone
npm ci --registry=https://registry.npmjs.org
npm run desktop
```

[Architecture](docs/PUBLIC-ARCHITECTURE.md) · [Search and Q&A (中文)](docs/QA-PIPELINE.zh-CN.md) · [Known limitations](docs/KNOWN-LIMITATIONS.md) · [Contribute](CONTRIBUTING.md)

</details>

[Apache 2.0](LICENSE) · [Third-party notices](THIRD_PARTY_NOTICES.md) · [Artwork](src/companion/assets/README.md)
