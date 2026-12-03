# Inkstone v1.6.0 · Stable source release

Public build 10235 targets Apple Silicon Macs running macOS 13 or later. When reviewing an image before its first send in a new conversation, you can leave the confirmation open while Inkstone saves the draft. Windows 11 x64 remains an engineering candidate pending native installation, input and upgrade tests. [GitHub release](https://github.com/raistlinsha-plus/inkstone/releases/tag/v1.6.0) · [Build from source](QUICKSTART.en.md) · [简体中文](DELIVERY-v1.6.0.md)

A separate **test DMG** is available for Apple Silicon Macs with macOS 13 or later. The app is ad hoc signed, has no Developer ID signature and has not been notarized by Apple. macOS may block the first launch. [Download the preview](https://github.com/raistlinsha-plus/inkstone/releases/tag/v1.6.0-macos-preview.1) · [Apple’s guide to security alerts](https://support.apple.com/en-us/102445)

## What you can do

- **Draft with your own model.** Start **AI chat** with no sources selected. Ask for a notice or translation, then revise the audience, length or tone in the same conversation. Check each participant's actions before sending a handoff.
- **Ask while editing.** Highlight a passage, choose **Ask about selection** and edit the question before sending. **Expand chat** keeps the same conversation and unsent draft. Open a citation, then use **Back to editor** to resume at the selection. If the original has changed, Inkstone prompts you to select the passage again.
- **Keep the result.** Choose **Organize answer**, review the note and citations, and set due dates for the actions you select. You can return from Calendar to the saved note. If a note changes on disk while you edit, saving the conflict as a copy lets you reopen either version.

[Try the workflow with two sample notes](../examples/v1.6-workbench/README.md) · [Desktop guide](USER-MANUAL.en.md)

## What the tests found

| Test with synthetic material | Result |
| --- | --- |
| First 24 document Q&A turns, using the same configured model | Beta.1 answered 11/24 completely and RC.2 answered 17/24 completely. Their citations supported 10/10 and 19/19 factual claims respectively. |
| Targeted replay of 12 of those turns | Complete answers rose from 5/12 on RC.2 to 10/12 on RC.3. Citations supported all 15 claims made on RC.3. Two turns still declined to answer an available fact when switching events or following equipment across notes. |
| One previously unseen two-turn conversation using two selected notes | RC.3 answered 2/2 completely, supplied all three requested facts and cited support for all four claims. It named the return location and identified the missing fee without borrowing a price from an unselected note. |
| Rewrite a handoff for a different recipient | The first draft was usable. The follow-up kept the new recipient and logistics but omitted one of the original participant's actions. |

One independent AI grader scored the outputs against a sealed rubric. The 12-turn replay used known questions. Its result and the separate two-turn exercise describe the tested model and cases. The stable app uses RC.3's application code.

The frontend passed 533 tests and its browser worker check. The Mac desktop suite passed 415 tests. Native Mac checks covered Chinese marked-text input, saving a conflicting draft as a copy and reopening the original. The upgrade from beta.1 also included a verified portable backup and restore rehearsal. System input-method candidate windows and spoken VoiceOver navigation still await manual testing.

First launch of a downloaded installer on a clean Mac remains a release check for a future notarized installer. [Distribution procedure](MACOS_RELEASE.md) · [Known limitations](KNOWN-LIMITATIONS.md)
