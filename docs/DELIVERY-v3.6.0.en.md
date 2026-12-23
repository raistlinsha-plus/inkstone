# Inkstone 3.6.0 · Stable · Mac build 10322

[Get the Mac app and source](https://github.com/raistlinsha-plus/inkstone/releases/tag/v3.6.0) · [中文](DELIVERY-v3.6.0.md) · [Installation](QUICKSTART.en.md) · [User manual](USER-MANUAL.en.md)

Ask across your notes first. Keep a table, a relationship or a topic when it helps with the next question. This release combines the 3.5.1 settings work, local lookup from Alpha, shared review from Beta and the RC permission and recovery checks.

**Before upgrading** keep the previous app with a full backup of its matching library. The topic store is upgraded. Restore that backup before returning to the previous app. Upgrades from 3.5 retain topics, drafts and verification references. If an old grant does not establish ongoing full-text permission, select those documents again under space settings. Apple Silicon, macOS 13 or later. The DMG is ad hoc signed without Apple notarization and may be blocked by macOS. Windows is experimental, source only.

## Ask a question without building a graph

Save two short notes in one space and update its index. Try the [practice files](https://raistlinsha-plus.github.io/inkstone/downloads/inkstone-3.6.0-knowledge.zip). The Chinese example in the [parallel guide](DELIVERY-v3.6.0.md) uses P-17 for a project and U-03 for its lead. Ask where the lead works. Open the citations for the assignment and the employer. When identities are unclear, a choice for this question keeps the underlying people separate. Selecting only the project note does not give the lookup access to the member note.

![Check the local evidence path](assets/v360/lookup-linked-en.png)

Compare budgets across selected projects. Check the source for each amount and look for missing values. An incomplete set supports a subtotal only. The answer does not create a persistent table or graph.

![Compare projects with citations](assets/v360/lookup-compare-en.png)

Local lookup covers specific questions and short, consistently labelled notes. Turn it off under **Manage this space → Splitting & retrieval → Look up links and compare projects locally**. Check scope, index freshness and identifiers if a note is missing. General chat, model extraction and topic preparation can send content to your provider and incur charges.

## Manage knowledge topics in the space

Open **Manage this space → Knowledge topics**. Review the topic, provider and allowed sources. Read, compare, review and ask about topics under Documents.

- **On demand** sends the chosen excerpts, titles and line numbers for a manual topic request. Retaining a citation does not add ongoing permission to process the entire note.
- **Prepare drafts** uses only documents explicitly approved for ongoing processing. You decide when to publish.
- **Publish routine updates** still sends detected amounts, new claims and risky changes to review.
- **Pause** retains existing material. Withdraw ongoing permission to stop processing a document. Removing its verification source can clear dependent topics, history and drafts. Check the removal preview first. Selecting a passage does not revoke an earlier grant.

![Topic settings and source permissions](assets/v360/wiki-en.png)

From an answer, start a topic with the first eligible citation from each note. Review the preselected excerpts before sending. Background processing cannot replace a manually created topic or draft of the same name.

## Review a value once

Lock a locally extracted value in Properties. In **Knowledge graph → Map properties**, verify the project ID, column, unit and quote. Approve reuse of that column and save. Ambiguous identities, conflicting values, inferences and multiple values require separate checks.

![Approve a mapping for this space](assets/v360/mapping-en.png)

1. Change a saved budget from 1,200 to 1,500 yuan. The old graph evidence stops qualifying for answers.
2. Choose **Check impact** on the space overview or review changes in the graph. A document revision is a reason to inspect a reference, not proof that every statement changed.
3. Preview and stage. For eligible linked cells, confirm both updates together or update the graph alone. Saving checks both revisions inside one transaction.
4. Use **Undo batch** in the current graph window within ten minutes if the revisions are still unchanged. Restoring an old value does not make its evidence current. Review unlinked cells separately.

![Review a linked update](assets/v360/review-en.png)

The local check covers readable saved notes in the current space, explicit versioned Markdown citations, applicable brief write receipts, graph sources, accepted properties and published topics. It never edits notes, topics or task status. Plain text mentions, drafts, other spaces and receipts invalidated by later edits can be absent.

[Knowledge guide](KNOWLEDGE.en.md) · [Local lookup scenarios](../evals/v3.6/README.md) · [Evaluation baseline](../evals/v3.5/README.md) · [Roadmap](ROADMAP.md)
