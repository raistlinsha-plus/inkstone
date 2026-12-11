# Inkstone v1.8.3 · From a first draft to the next project update

[简体中文](DELIVERY-v1.8.3.md) · [Try the sample files](../examples/v1.8-workbench/README.md) · [User guide](USER-MANUAL.en.md)

This cumulative source release includes the document and chat changes since the previous public version, [reviewed updates to briefs and linked tasks](DELIVERY-v1.8.0.en.md), and the three changes below. The Mac preview is a separate download.

### v1.8.1 · Keep working on one answer

Ask for an internal announcement in AI chat. Choose **Continue editing** on a plain answer. Change a line yourself or ask for a guest invitation that preserves the speaker’s early arrival. Compare the two drafts and edit the suggestion before accepting it. Restoring an earlier version makes a new one. Answers with citations keep their source review actions.

![Compare a draft with a proposed revision](assets/v1.8.3/01-revision-700-en.png)

Each candidate has a separate local draft with up to 20 versions. The draft sent for a revision is limited to 12,000 characters and must fit your model’s context. Backups may include unsent instructions. Check names, responsibilities and dates after switching audiences.

### v1.8.2 · Trace an accepted change

After accepting a deadline from a report, edit the report and reopen the brief. Choose **Review changes** to compare the passage with its current source. Keep your wording or prepare a new update. Scheduling a task remains a separate decision.

![Compare the brief with current evidence](assets/v1.8.3/02-impact-700-en.png)

Only accessible sources with verifiable adoption records can be traced. Repeated or hand-edited paragraphs may require manual selection. Review and republish a changed knowledge topic before using its new version. Opening a comparison is local.

### v1.8.3 · Start at the end

For a meeting, brief or knowledge topic, inspect the proposed excerpts before sharing them. Jump to the end, check the line and character ranges and see what falls outside the selection. Meetings and briefs take one excerpt per note, up to 3,000 characters. Split any sentence too long to include safely. Topic compilation has its own limits, including six calls per space per day.

![Inspect the end of a meeting note](assets/v1.8.3/03-meeting-700-en.png)

![Review a topic excerpt](assets/v1.8.3/04-topic-700-en.png)

Coverage depends on retained local records, the activity and the source version. A provider response cannot prove comprehension. An interrupted request may have been billed. Reopening does not automatically resend material. Check the selection again after a source changes. Screenshots use fictional content.

### What we checked

On the same text service, six writing scenarios and six source questions each had two turns. Checks included expected wording, length and citations. Writing scored 11/12 on both v1.8.0 and the revised chat code. Source questions went from 11/12 to 12/12. One revision shortened “parents attending as observers” to “parents.” We reused cases during debugging. These are small regression checks, not a blind benchmark. A separate synthetic long-note exercise checked character offsets and source quotes in a knowledge topic.

In a set of 16 synthetic brief updates, 15 initially met the checks for both paragraphs. One suggestion retained a previous date alongside a pending review. After a same-subject check and a prompt change, a second run on the same set passed both paragraphs in all 16 cases. All 48 quotes matched the source. Both runs exercised applying one change, reopening and undoing it in all 16 cases. These checks do not measure time saved.

The Apple Silicon preview (build 10246, macOS 13+) uses ad hoc signing, has no Developer ID signature and has not been notarized by Apple. First launch on an independent clean Mac, native Windows 11 x64 acceptance and longitudinal user testing remain open. [Limitations](KNOWN-LIMITATIONS.md) · [Roadmap](ROADMAP.md)
