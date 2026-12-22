# Inkstone 3.3.1 · Stable release · Build 10311

[Downloads and checksums](https://github.com/raistlinsha-plus/inkstone/releases/tag/v3.3.1) · [简体中文](DELIVERY-v3.3.1.md) · [Browser demo](https://raistlinsha-plus.github.io/inkstone/?lang=en#knowledge) · [Two-note walkthrough](KNOWLEDGE.en.md)

Historical release. For the current Mac download and upgrade instructions, see [3.5.0](DELIVERY-v3.5.0.en.md).

## Coming from 3.1

- **Compare extracted properties.** Select notes in the document list, choose **Extract properties**, run local rules and review a cell against its source before locking it. Search skips stale values. Confirmation rechecks the source. A temporary selection preserves your saved view.
- **Follow evidence across notes.** Open **Manage this space → Knowledge graph**. Define entities and fields or apply a project or research template. Check identities, conflicts and effective dates, then save. Ask locally about the lead, employer or budget and follow the citations. **Use in space Q&A** is off by default. Enabling it lets eligible queries use reviewed relations.
- **Manage a space.** Use the picker to switch or create spaces and open **My spaces**. Rename the current space or open its properties and graph under **Manage this space**. The overview separates keyword and current-model document coverage from stored vector chunks. Failed loads can be retried. Quitting prompts you about unsaved graph, rule and exercise edits.

This release brings the local 3.2 and 3.3 graph work and the 3.3.1 fixes to GitHub. [Changelog](../CHANGELOG.md) · [Manual](USER-MANUAL.en.md) · [Proposed roadmap](ROADMAP.md)

## Install, verify and roll back

The DMG requires an Apple Silicon Mac running macOS 13 or later. It has an ad hoc signature and no Apple notarization. macOS may block it. Windows support is experimental and source only.

1. Save your work. [Back up and verify your library](USER-MANUAL.en.md#back-up-and-recover). Keep the old app and a full snapshot from the same point in time. Markdown files alone omit graph data and review decisions.
2. Download `Inkstone-v3.3.1-macos-arm64.dmg` and `SHA256SUMS.txt` from the same release. Run `shasum -a 256 -c SHA256SUMS.txt` in that folder. Once it reports OK, quit the previous version and drag Inkstone to Applications.
3. Check the app version and existing spaces. Try the graph in a new practice space. To roll back, export new work first, then restore the previous app and matching library snapshot.
4. For source, check out tag `v3.3.1` or download `inkstone-3.3.1-source.tar.gz` and `SOURCE-SHA256.txt`. Run `shasum -a 256 -c SOURCE-SHA256.txt`. That checksum applies only to the attached archive.

## Verification and limits

The [offline comparison](../evals/v3.3/README.md) measures evidence retrieval and direct answers separately using synthetic data and simulated reviews. The [walkthrough regression](../src-tauri/src/graph/tests.rs) covers identity review and both citations. These tests do not measure live model quality. Model-assisted extraction and regular Q&A may send data to your provider and incur charges. [Known limitations](KNOWN-LIMITATIONS.md)
