# Inkstone 3.7.0 · Stable · Mac build 10324

[Get the Mac app and source](https://github.com/raistlinsha-plus/inkstone/releases/tag/v3.7.0) · [中文](DELIVERY-v3.7.0.md) · [Installation](QUICKSTART.en.md) · [User manual](USER-MANUAL.en.md)

This single release includes the 3.6.1 identity and amount checks, 3.6.2 scoped lookups and comparisons, and 3.7 decisions, answer cards, math and language controls.

**Before upgrading**, keep a copy of the previous app and its matching full library backup. The Mac DMG requires Apple Silicon and macOS 13 or later. It is ad hoc signed without Apple notarization. Windows support is experimental and source only.

## Record a decision

Use **Record a decision** in the menu under a completed answer in your managed space. Choose excerpts from this exchange or eligible earlier turns on the same branch. Add a passage to your rationale, objections or open questions. Speaker labels and timestamps distinguish chat excerpts from source evidence. Write your own conclusion and list objections and open questions. Check available passages and label each one as supporting, opposing or background evidence. Tracking is optional. To make the latest valid decision searchable as a note, choose **Save as a note** in the space, preview the filename and Markdown, then confirm. The new copy survives changes or deletion of the original decision.

Open **Manage this space → Decisions and comparisons**. Search your questions and reasons. Check changes against the original quotes and save a revision. Open history, copy Markdown or explicitly delete all versions. Entries stay local and do not feed the answer model automatically. Text you copied into your notes remains there even if you later remove its original source.

For a local comparison of two to five project notes, save the comparison. Review the source list and run it again after an edit. The list stays fixed and the old snapshot remains a historical record. Missing or excluded sources can block recalculation.

## Explore an answer

Try asking for a branching table with a stage in each row and a choice of a lake or town route in two columns. Click an option at each stage to see a possible itinerary. Open a larger preview or return to the original Markdown. Choices stay in the preview.

![Choose a route](assets/v370/branches-en.gif)

Cards also support comparisons, layers, steps and labelled two-by-two matrices. The app uses suitable Markdown tables and ordered lists from the completed answer. A card does not add a model call. Unsupported layouts, complex links and code keep the original rendering. The app never needs to execute model-supplied HTML or scripts for these views.

## Write math in Markdown

Insert an inline or display formula, then click it to edit and preview it. Try `$E=mc^2$` or a block such as `$$\int_0^1 x^2\,dx=\frac{1}{3}$$`. TeX delimiters `\(…\)`, `\[…\]` and existing math fences also work. For ambiguous escaped labels use dollar delimiters. Use `\vert` inside tables. Avoid blank paragraphs within a formula. Local KaTeX renders MathML with an 8,192-character limit. Invalid input keeps its source.

## Choose an interface language

Choose Simplified or Traditional Chinese, English, Japanese, Korean, Spanish, French or German in Settings, or follow the system. New translations use local machine assistance and targeted edits. Native-language review remains open. Some dynamic messages and companion stories retain an existing language. This does not change note text, response language or the set of supported local query patterns. See [language coverage](../src/locales/README.md).

## Follow an ID across three notes

The local lookup can follow a labelled project owner to an employee and a company address with up to two extra reads. Keep a unique ID on both sides of each link. See the [Chinese example](DELIVERY-v3.7.0.md). A graph can reuse previously verified relationships when current evidence and scope still agree. A one-time choice stays temporary. The amount parser recognizes 0.08 万元 as 800 yuan. Incomplete totals remain subtotals.

The [retrieval experiment](../evals/v3.7/RESULTS.md) compares six routes on the same synthetic notes, including the cost of preparing topics and graph facts.

## Ask a question without building a graph

Save two short notes in one space and update its index. Try the [practice files](https://raistlinsha-plus.github.io/inkstone/downloads/inkstone-3.7.0-knowledge.zip). The Chinese example in the [parallel guide](DELIVERY-v3.7.0.md) uses P-17 for a project and U-03 for its lead. Ask where the lead works. Open the citations for the assignment and the employer. When identities are unclear, a choice for this question keeps the underlying people separate. Selecting only the project note does not give the lookup access to the member note.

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
