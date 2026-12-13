# Inkstone 2.0.4 · Document and space Q&A

December 13, 2026 · Build 10274 · [简体中文](DELIVERY-v2.0.4.md)

[Stable source and SHA-256](https://github.com/raistlinsha-plus/inkstone/releases/tag/v2.0.4) · [Apple Silicon Mac test DMG](https://github.com/raistlinsha-plus/inkstone/releases/tag/v2.0.4-macos-preview.1) · [Quick start](QUICKSTART.en.md)

## Try two notes

Import the [workshop announcement and correction](../examples/v1.18-workbench/README.md) into one space. Attach both in AI chat and ask “What changed about the guest arrival time and venue? Which instructions still apply?” Follow each citation, then repeat with just one note selected.

- **One note** supports local phrase lookup and occurrence locations. Long summaries draw from several sections. Continue reading checks the branch and document version before restoring the draft for you to send.
- **Several notes** share the available context. Name a file using its full title in 《brackets》. Compare sources with separate citations. Inkstone can check some same-unit differences and subtract multiple returns from an issued quantity.
- **A space** supports exact record IDs, keyword and hybrid retrieval. Compound questions can retrieve evidence separately and match a common subject across files. The trace shows how many notes contributed. Overviews may sample the space.
- **Also included** are the chat and streaming fixes, copy actions, settings navigation, workspace layout and calendar scheduling changes from 2.0.1 through 2.0.3. [Changelog](../CHANGELOG.md)

## Verification and limits

Using the same chat model and keyword mode on 43 synthetic notes in three isolated spaces, complete answers rose from 4 to 15 out of 16, and from 0 to 2 on two additional boundary cases. A separate ten-question set scored 6 initially, then 9 in keyword mode and 10 in hybrid mode after fixes. Only two hybrid questions needed a query embedding. These are small development sets used to guide improvements. [Cases and replay instructions](../evals/v2.0.4/README.md)

- 610 Rust tests and 750 front-end tests passed, with 54 Rust tests skipped by configuration. The local upgrade, backup and restore rehearsal were checked.
- Local sources can still be sent to a configured remote model. Keyword search may miss paraphrases. Check the original conditions, versions and numbers. Retrying a disconnected image request may incur another charge.
- The separate test DMG requires Apple Silicon and macOS 13 or later. It is ad hoc signed, has no Developer ID signature and has not been notarized. macOS may block it. It was copied and launched in isolation on a development Mac. First launch after download on a clean Mac remains unverified. The bundled README predates publication. Use the guide at the root of the disk image and this page for current links. Back up before upgrading.
- Windows 11 x64 remains experimental and source-only.
