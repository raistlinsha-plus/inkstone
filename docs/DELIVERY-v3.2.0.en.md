# Inkstone 3.2 · Knowledge graph and space Q&A

[简体中文](DELIVERY-v3.2.0.md) · [Desktop guide](USER-MANUAL.en.md#knowledge-graph) · [Previous public release](DELIVERY-v3.1.0.en.md)

**v3.2.0 stable, Mac build 10304, local distribution only.** Historical build. For current instructions see [3.5.0](DELIVERY-v3.5.0.en.md) and [Properties and knowledge graph](KNOWLEDGE.en.md). Open both tools from **Manage this space**.

## Who was on duty during the tour?

Use a new space and save the following fictional Markdown note. Keep the Chinese source text and line breaks so the example matches the local extraction rules. Omit the code fences.

```markdown
# 2026年枫桥分馆春季导览记录
活动编号 YH-0505。
枫桥分馆春季导览，状态为已举办，登记人数33人。
报名名额为40人。
场地为枫桥分馆207室。
活动日期为4月8日。
主持人代号为HX64。
```

1. From the space’s document list, open **Knowledge graph → Sources**. Select this note and choose **Extract locally**.
2. In **Review**, check the event ID, date, branch and status. The event had 33 registrations and a capacity of 40. Confirm the properties, then separately confirm the venue relation to 枫桥分馆207室. Choose **Save graph**. The next extraction can reuse the room once the reviewed venue is unambiguous.
3. Save this roster as a separate note and extract just that note. Confirm each duty relation with its date, then save the graph.

```text
2026 年 4 月 8 日，枫桥分馆 207 室由陈曦值班。
2026 年 4 月 9 日，枫桥分馆 207 室由顾云值班。
```

Open **Ask graph**, enter “Who was on duty at the venue on the day of YH-0505?” and choose **Query graph**. Look for **陈曦**. Check the cited lines for the event’s venue and date, then the April 8 shift. 顾云 was on duty on April 9. This exercise needs no model key.

## Choose how to ask

- **Ask graph** runs locally on the saved graph in this space. It supports specific property lookups, comparisons, two-step relations and numeric totals. Check included, excluded and unresolved records before using a subtotal.
- **Use in space Q&A** starts off. Enable it and save the graph to allow direct local answers to eligible whole-space questions. For other queries, names, aliases, IDs and confirmed relations can surface original lines alongside keyword, optional vector and Wiki results. An overlapping passage gets graph credit once. Ranked candidates still go through evidence selection.
- **Data sent to providers.** Regular Q&A may send selected source text to the configured service. Model extraction separately requires a one-note preview and confirmation of the text and schema. Turning off graph use leaves the original notes available to ordinary search.

## What the regression covers

The [3.1 development set](../evals/v3.1-rc/README.md) contains nine spring event records. Its seven held events total 206 registrations, excluding a merged event with 15 and a canceled event with 28. The two-note exercise above covers just one event with 33 registrations.

The [graph regression](../src-tauri/src/graph/query/tests.rs) simulates approval after local extraction. It checks 24 identifier, comparison and aggregation questions against 84 required pieces of evidence. This checks structured queries and provenance on a known set. It cannot establish human review quality, live model accuracy or performance on unseen records.

## Builds and recovery

Local milestones were 3.2.0-dev.1 (10300), 3.2.0-alpha.1 (10301), 3.2.0-beta.1 (10302), 3.2.0-rc.1 (10303) and 3.2.0 stable (10304).

Save work and quit before upgrading. Keep the previous app and a matching full backup. Restore into a separate location and check notes, attachments, drafts and graph evidence. Individual Markdown files and schema templates cannot restore review decisions. Before rolling back, preserve the new library separately and pair the previous app with its pre-upgrade snapshot. See [backup and recovery](USER-MANUAL.en.md#back-up-and-recover).
