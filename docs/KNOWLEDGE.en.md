# Who employs the project lead?

[简体中文](KNOWLEDGE.md) · [Browser demo](https://raistlinsha-plus.github.io/inkstone/?lang=en#knowledge) · [Download both notes](https://raistlinsha-plus.github.io/inkstone/downloads/inkstone-3.3.1-knowledge.zip) · [Install or upgrade](DELIVERY-v3.3.1.en.md)

The budget is on one line of the project plan. To find the lead’s employer, you need a name in the plan and a matching person in a second note. Try both lookups offline with two fictional notes. No model key is needed.

| Your question | Where to start | What to verify |
| --- | --- | --- |
| Which plans have a budget? | Manage this space → Properties | Original lines, units, missing or conflicting values |
| Who employs the lead? | Manage this space → Knowledge graph | Identity, relation direction and a citation for each step |
| What changed across these plans? | AI chat with selected sources | Scope and passages supporting each claim |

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

Table links stay in the table. You can explicitly map individual confirmed values to graph fields when the source still matches. In this example, extract from the notes directly and skip that mapping step.

## Follow a relationship across notes

1. Open **Knowledge graph → Schema**. The schema defines entity types, attributes and relations. Preview **Projects & decisions**, choose **Add to schema**, then **Save graph**.
2. Under **Sources**, select the project plan and choose **Extract locally**. In **Review**, check the quotes, confirm the lead and budget, then save. Repeat for the employer in the profile.
3. **Verify identity.** Clear the search under **Review → All** and compare the two entries for 许青 (Xu Qing). In this exercise they represent the same person. Choose **Same entity → Confirm link** and save. For real notes, check IDs or other evidence. Choose **Decide later** if a name is all you have.
4. In **Ask graph**, paste `北岸阅读计划的预算是多少？` and choose **Query graph**. Check the budget of 1,200 yuan. Start a new question with `北岸阅读计划的负责人任职于哪里？` (Who employs the project lead?). Follow the answer **白鹭社** back to line 2 in each note.

![A saved graph query with the lead and employer as two supporting facts](assets/v331/graph-en.png)

Both screenshots show the desktop interface with sample data. The browser demo uses preset results. An [offline test](../src-tauri/src/graph/tests.rs) reads these files and checks the direct answer before and after identity review, including both citations.

## If an answer is missing

- **Incomplete path.** Check the schema, review identity and conflicting values, then save. Local queries use the saved graph.
- **Edited source.** Locked values survive extraction. Inspect the current line, unlock if needed, extract and confirm again. Review changed sources in the graph before saving.
- **Space Q&A.** **Use in space Q&A** starts off. Enable it and save to allow local answers for eligible whole-space questions. Reviewed relations can also help retrieve passages. Regular Q&A can keep searching when graph evidence falls short. A note, selection or attachment may restrict the scope.
- **Privacy.** Local rules and **Ask graph** work offline. Review the text, field definitions and destination before model-assisted extraction. Regular Q&A may also send content to your configured service and incur charges.

[User manual](USER-MANUAL.en.md#knowledge-graph) · [Project IDs and effective dates](DELIVERY-v3.3.0.en.md) · [Offline evaluation](../evals/v3.3/README.md) · [Proposed roadmap](ROADMAP.md)
