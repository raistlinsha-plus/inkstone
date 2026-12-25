# Inkstone 4.0.0 stable · Mac build 10341

[Release and checksums](https://github.com/raistlinsha-plus/inkstone/releases/tag/v4.0.0) · [Try Workbench](https://raistlinsha-plus.github.io/inkstone/?lang=en#workbench) · [User manual](USER-MANUAL.en.md) · [中文](DELIVERY-v4.0.0.md)

For Apple Silicon Macs on macOS 13 or later. The DMG is ad hoc signed without Apple notarization. macOS may block it. Keep the previous app and its matching full backup. Verify recovery before upgrading. [Get started](QUICKSTART.en.md)

## Try a project review

![Workbench comparing a 1,200 yuan plan with a 1,600 yuan plan](assets/v400/workbench-en.png)

1. Save the two fictional proposals in the [user manual](USER-MANUAL.en.md#compare-two-proposals-in-the-workbench) in one space. In Documents, open space settings and select **Workbench**. Check North Bank first, then South Bank. Choose **Read & compare**.
2. A is ¥1,200. B is ¥1,600. Check the difference of +¥400. Swap the two sources to see −¥400. Select a document name and line number beside an objection to read nearby lines in place. Do both estimates include rent? **Open source** leaves Workbench.
3. Select the evidence and edit the proposal. A checked passage adds a citation. Choose **Add task** to create a follow-up with an optional due date. Adding a task locks its citation until you remove the task.
4. To keep your reasoning, choose **Record decision** during **Review & draft**. Check the citations and save separately. To include changes in the briefing, check **Prioritize changes when reviewing this space** when saving. You can revise the decision later under **Decisions and comparisons**.
5. Choose **Preview work note** and inspect the Markdown before choosing **Create note**. On the receipt, open the note or choose **Undo note** before opening it. Undo moves the unedited note to Trash and leaves decisions intact.

Workbench reads 1–12 saved text or Markdown notes locally. Each preview covers up to about 48,000 characters per note including line overhead, with at most six passages per category per note and 400 characters per passage. Choose up to 48 passages and 12 tasks. The decision dialog takes one reference per document. Only explicitly labeled amounts in yuan, ten-thousands of yuan or CNY qualify for the comparison. A and B follow selection order. Check dates, currencies, tax treatment and identities yourself. Labels and keyword matches can miss objections or misclassify context. Code fences, tracked tasks and lines citing other notes may be skipped. Read again if sources change.

## Since the last public release, 3.7.0

- **3.7.1 through 3.8.0** brought one-turn decision excerpts, optional follow-up searches and a single review for properties, graph facts and topic drafts. See the [guided example](DELIVERY-v3.8.0.en.md) and [seven-way comparison](../evals/v3.7.2/RESULTS.md).
- **3.8.1 and 3.8.2, integrated in 3.9**, added resumable batches of 20 for up to 10,000 notes and portable knowledge. Model assistance requires a separate review of scope and limits. Bring originals to the destination before rehearsing an import. Field definitions, hints, topics and decisions can contain private material. Protect the package and use full backups for recovery.
- **3.9** added branch-aware history search, opt-in continuity and editable preferences. Only eligible recent conversations contribute automatic progress. Check project facts against original documents.
- **3.9.1 and 3.9.2** added an optional local briefing, watch term, impact review and an editable weekly draft. Enable tracking to set a baseline, then return to Overview to check changes. Additional checks cover expiration, exclusion, narrow layouts and localization.
- **4.0** links a source review to an independent work note. Existing graph and Wiki workflows remain optional. Workbench uses no model requests.

## Reproduce the checks

Use the [pinned tools](../toolchain.json), then run `npm ci` and `npm run verify`. Run `cargo test --manifest-path src-tauri/Cargo.toml --lib dossier` for scope, arithmetic, replay and undo. Run `npx vitest run src/assistant/memoryHoldout.test.ts` for 480 templated memory-selection cases across eight languages. Synthetic developer tests measure program behaviour. Longitudinal user studies, live model answer quality and native-language review remain open. Screenshots use fictional examples. The browser demonstration does not write to your library.

[Features](PRODUCT.en.md) · [Development history](HISTORY.md) · [Known limitations](KNOWN-LIMITATIONS.md) · [Changelog](../CHANGELOG.md)
