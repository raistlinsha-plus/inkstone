# Who employs the project lead?

[简体中文](KNOWLEDGE.md) · [Browser demo](https://raistlinsha-plus.github.io/inkstone/?lang=en#knowledge) · [Download both notes](https://raistlinsha-plus.github.io/inkstone/downloads/inkstone-3.7.0-knowledge.zip) · [Install or upgrade](DELIVERY-v3.7.0.en.md)

The budget is on one line of the project plan. To find the lead’s employer, you need a name in the plan and a matching person in a second note. Try both lookups offline with two fictional notes. No model key is needed.

| Your question | Where to start | What to verify |
| --- | --- | --- |
| Which plans have a budget? | Manage this space → Properties | Original lines, units, missing or conflicting values |
| Who employs the lead? | Manage this space → Knowledge graph | Identity, relation direction and a citation for each step |
| What changed across these plans? | AI chat with selected sources | Scope and passages supporting each claim |

**Try 3.7**　Write `$E=mc^2$` in Markdown. Ask for a branching table comparing two routes. Preview choices in the card and use the answer menu to record a decision. Open Decisions and comparisons in space settings to review evidence or rerun a saved comparison of two to five project notes. [Examples](DELIVERY-v3.7.0.en.md).

## Ask your own notes first

[Try two short notes](DELIVERY-v3.7.0.en.md). Save and index them. Ask where a project lead works or compare project budgets. Check matching IDs and open the quotes. An answer table does not create a persistent sheet.

Choose **Manage this space → Knowledge topics** for draft preparation. After a change, choose **Check impact** on the overview. Eligible linked values can be updated with the graph. Review other locked cells separately.

## Set up the notes

Import only [项目计划.md](../examples/knowledge/项目计划.md) and [成员资料.md](../examples/knowledge/成员资料.md) into an empty local space. Alternatively, save the text below in two notes. Keep the Chinese labels, headings and line breaks. Leave out the code fences.

**Project plan**

```markdown
# 项目：北岸阅读计划
负责人：许青
预算：1200元
```

**Member profile**

```markdown
# 人物：许青
任职于：白鹭社
```

Open **Manage this space** on the space home page. You can do either exercise independently.

## Extract properties into a table

1. In **Properties**, choose **Custom property** and add three fields using the exact labels in the notes. Use **Entity** for `负责人` (lead) and `任职于` (employed by), and **Number** for `预算` (budget).
2. Choose **Local rules**, check that **Extract** covers two notes, then run it. To limit the scope, select notes on the space home page and choose **Extract properties**.
3. Open the budget cell and compare **1200元** with line 3 of the plan. Choose **Confirm and lock**. Check the lead and employer the same way. Leave the missing budget in the profile blank.

![Properties table with the budget highlighted next to the original line](assets/v331/properties-en.png)

## Reuse the table in the graph

Choose **Map to graph** from Properties or **Knowledge graph → Map properties**. Add **Projects & decisions** if needed, then choose **Match by name**. Select the budget row and compare the project, currency, quote and line number. Check the other rows or deselect them. Choose **Add to review**, confirm the supported facts in **Review**, then **Save graph**. Mapping uses up to 50 notes per preview and leaves the original table intact. [Batch mapping and exclusions](DELIVERY-v3.4.0.en.md)

![Batch mapping preview showing entity, field, value and the original line](assets/v350/map-en.png)

If you map all three fields, skip the first two steps below. If you prefer to extract from the original notes, start at step 1 instead.

## Follow a relationship across notes

1. Open **Knowledge graph → Schema**. The schema defines entity types, attributes and relations. Preview **Projects & decisions**, choose **Add to schema**, then **Save graph**.
2. Under **Sources**, select the project plan and choose **Extract locally**. In **Review**, check the quotes, confirm the lead and budget, then save. Repeat for the employer in the profile.
3. **Verify identity.** Clear the search under **Review → All** and compare the two entries for 许青 (Xu Qing). In this exercise they represent the same person. Choose **Same entity → Confirm link** and save. For real notes, check IDs or other evidence. Choose **Decide later** if a name is all you have.
4. In **Ask graph**, paste `北岸阅读计划的预算是多少？` and choose **Query graph**. Check the budget of 1,200 yuan. Start a new question with `北岸阅读计划的负责人任职于哪里？` (Who employs the project lead?). Follow the answer **白鹭社** back to line 2 in each note.

![A saved graph query with the lead and employer as two supporting facts](assets/v331/graph-en.png)

The screenshots show the desktop interface with sample data. The browser demo uses preset results. An [offline test](../src-tauri/src/graph/tests.rs) reads these files and checks the direct answer before and after identity review, including both citations.

## What if the budget changes?

Edit line 3 of 项目计划.md to `预算：1500元` and save the note. Reopen the graph. The old budget no longer qualifies for a graph answer. Choose **Review changes**, select the plan and choose **Preview changes**. Inspect the counts, then choose **Stage and review**. Compare the budget with line 3 and verify any flagged links. This project has no ID, so the unchanged owner line may also need review. Save the graph, then repeat the question. The result should cite **1500元**. A locked table cell needs its own check. [Review changed sources](DELIVERY-v3.7.0.en.md)

If multiple people share a name, choose the source for this question when prompted. This choice leaves both records separate. Linking two notes still requires identity review.

## If an answer is missing

- **Incomplete path.** Check the schema, review identity and conflicting values, then save. Local queries use the saved graph.
- **Edited source.** Locked values survive extraction. Inspect the current line, unlock if needed, extract and confirm again. Review changed sources in the graph before saving.
- **Space Q&A.** **Use in space Q&A** starts off. Enable it and save to allow local answers for eligible whole-space questions. Reviewed relations can also help retrieve passages. Regular Q&A can keep searching when graph evidence falls short. A note, selection or attachment may restrict the scope.
- **Privacy.** Local rules and **Ask graph** work offline. Review the text, field definitions and destination before model-assisted extraction. Regular Q&A may also send content to your configured service and incur charges.

[User manual](USER-MANUAL.en.md#knowledge-graph) · [Project IDs and effective dates](DELIVERY-v3.3.0.en.md) · [Offline evaluation](../evals/v3.5/README.md) · [Proposed roadmap](ROADMAP.md)
