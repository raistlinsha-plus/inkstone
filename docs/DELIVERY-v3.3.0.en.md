# Inkstone 3.3 · Trace a project budget back to a revised note

[简体中文](DELIVERY-v3.3.0.md) · [Desktop guide](USER-MANUAL.en.md#knowledge-graph) · [3.2 two-note exercise](DELIVERY-v3.2.0.en.md)

**Local v3.3.0 stable, Apple Silicon Mac build 10310.** Historical build. For current instructions see [3.5.0](DELIVERY-v3.5.0.en.md) and [Properties and knowledge graph](KNOWLEDGE.en.md). Open both tools from **Manage this space**.

## Check a budget

Create and save a Markdown note in an empty space. Copy the fictional example below, including the heading, line breaks and unit. Omit the code fences. Keep the Chinese labels to match the built-in template.

```markdown
# 项目：远航计划
项目编号：PX-17
预算：1,200元
2026-05-01，进度：试用
```

1. In the document list, open **Knowledge graph → Schema → Projects & decisions**. Preview the new types, fields and sample. Choose **Add to schema**, then **Save graph**. Templates add missing definitions. Check the types, units and identity keys of any existing fields with matching names.
2. In **Sources**, select the saved note and choose **Extract locally**. Open **Review** and confirm the ID, budget and progress against the quoted lines. Check that **1,200** is one number and **2026-05-01** is the effective date for progress. Choose **Save graph**.
3. In **Ask graph**, enter “What is the budget of PX-17?” and choose **Query graph**. Expect **1200 元**. Find the quoted line in **Supporting facts** and click its note title and line number to open the source. No key is required. You can leave **Use in space Q&A** off.
4. Change the budget to `1,350元` and save the note. Extract it again. Under **Review source changes**, check the counts for kept, changed, new and unverified facts before choosing **Add batch to draft**. Review the new amount, save the graph and ask again. Check that both the answer and citation now show **1350 元**.

A prior decision can carry over only if the quote is unique and its entity, field and value still match. If two amounts compete for one field, compare the lines under **Review → Conflicts**. Select a value and check how many alternatives will move to history or be rejected before choosing **Confirm current value**. Leave the conflict unresolved if unsure.

## Check a research relation

Under **Schema**, preview **Research & claims**, add it and save. Save the following example as a separate note. Extract it, review its author and claim relations individually and save the graph. Ask “Who is the author of REF-08?” Expect **许青**.

```markdown
# 文献：阅读观察
文献编号：REF-08
作者：许青
提出观点：分段复习更易记忆
```

Below the author result, choose **Follow up** and enter “What about Claim?” Check that the preview still refers to **REF-08** and choose **Query graph**. Look for the claim “分段复习更易记忆” in the source. Choose **Previous question** to see the author again. For a different entity or a dated field, choose **New question** and enter the complete question.

If **Review** suggests a match, compare both sources. For namesakes choose **Different entities** and save. When both names refer to one person, choose **Same entity**, check the retained name and choose **Confirm link**. Choose **Decide later** if unsure. Keep the reference ID in your question even after distinguishing two authors with the same name.

## How evidence reaches an answer

- **Ask graph** uses the saved graph in this space and stays local. Check the expanded question before submitting a follow-up. Write the full question if the entity, season or date is wrong. For dated totals, specify a single effective date. Inspect included, excluded and unresolved records before quoting a subtotal. Personal judgments are excluded from local answers and totals.
- **Use in space Q&A** starts off. Turn it on and save to allow direct local answers to eligible whole-space questions. Regular Q&A can continue searching the notes when the graph lacks evidence. Entities matching explicit attributes and confirmed relations can contribute passages alongside keyword, vector and Wiki results. Ranking and evidence checks still apply. If you specify notes, a selection or attachments, check the answer against that scope.
- **Sending text** depends on the operation. Regular Q&A may send selected passages to your model service. Model extraction requires a separate preview and confirmation for one note and its schema. The original notes remain searchable with graph use turned off.

The [offline comparison](../evals/v3.3/README.md) uses two synthetic collections to compare ordinary retrieval, graph-assisted retrieval and retrieval with direct graph answers enabled. It simulates candidate approval and checks required passages and direct answer values separately. It does not test external model responses or measure the cost of resolving identities in real notes.

## Local builds and recovery

| Stage | Build | Focus |
| --- | ---: | --- |
| 3.2.1 | 10305 | Missing evidence, quote checks, duplicate records and corrected totals |
| 3.2.2 | 10306 | Identity review, conflict decisions, change previews and retries |
| 3.3.0-alpha.1 | 10307 | Domain templates, identity keys, field aliases and effective dates |
| 3.3.0-beta.1 | 10308 | Attribute filters, relation retrieval and follow-ups |
| 3.3.0-rc.1 | 10309 | Bilingual interaction and offline regression checks |
| 3.3.0 | 10310 | Local upgrade and library recovery |

Save your work and quit before upgrading. Keep the old app and a full library backup from the same point in time. Restore to a separate location and check notes, attachments, drafts and graph citations. Before rolling back, save a separate copy of the newer library, then restore the old app with its matching snapshot. A Markdown export or a schema template alone cannot restore review decisions. See [installation and upgrades](LOCAL-INSTALLATION.md).
