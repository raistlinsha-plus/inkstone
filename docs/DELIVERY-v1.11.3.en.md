# Inkstone v1.11.3 · Chat recovery and meeting materials

The stable v1.11.3 source release includes the v1.11.2 and v1.11.3 changes. The Mac build number is 10257. [简体中文](DELIVERY-v1.11.3.md) · [Quickstart](QUICKSTART.en.md)

## Choose a release

| Release | What you get |
| --- | --- |
| [Stable v1.11.3 source](https://github.com/raistlinsha-plus/inkstone/releases/tag/v1.11.3) | Download the tagged source and build it locally. |
| [Apple Silicon Mac preview DMG](https://github.com/raistlinsha-plus/inkstone/releases/tag/v1.11.3-macos-preview.1) | Requires macOS 13 or later. The app uses an ad hoc signature, has no Developer ID signature and has not been notarized by Apple. macOS may block the first launch. Back up your spaces before upgrading. [Backup and installation](LOCAL-INSTALLATION.md) |
| Windows 11 x64 | Source-only engineering candidate. Installation, Chinese input, upgrade and rollback still need verification on Windows 11. |

## Ask a question or read a document

- **Start a conversation.** Use **AI chat** to write, translate or calculate with your own model. Open a second conversation while the first is running and return when you like. Both entry points show queued requests and when the app is waiting for the model. To revise a draft, you can point back to a turn and option, such as “Use the second option from your last answer and keep the date.”
- **Read a saved note.** Choose **Ask about this document** and ask for a summary. Open the source behind a claim to check whether a version number appears in the current instructions or in a historical section. In an independent chat with no attached sources, asking to read the current document opens the source picker.
- **Recover an interrupted answer.** A broken stream leaves the text received so far in the conversation. You decide when to retry an incomplete answer. Rate limits can show a suggested retry time. Authentication failures link to the service used for that turn. Copyable diagnostics include the phase, elapsed time, HTTP status and local request ID.

## Prepare a meeting

In **Office tasks**, select meeting materials, attach your reports and ask for a 30-minute agenda and an invitation. Return to chat while the request runs. Reopen the job to check the quotes, then save the agenda and invitation separately. An informational meeting can have an empty action list.

In one live-model exercise, two fictional reports produced a 30-minute agenda and a guest invitation. Both cited passages matched the sources. A separate informational meeting took two manual retries and returned an empty action list.

## First-attempt results

Both chat entry points received the same 48 new prompts, with 12 questions each on writing, revising across turns, reading a document and checking facts. Responses were scored under anonymous IDs. Tests on previously seen prompts are recorded separately.

| Entry point | Passed on first attempt | Connection failures | Content or routing errors |
| --- | ---: | ---: | ---: |
| Standalone chat | 36/48 | 3 | 9 |
| Document sidebar | 29/48 | 4 | 15 |

Both fell short of the 44/48 target per entry point. Calculations with a document open, implicit requests to revise a prior draft and questions covering several subjects in a single note can still fail. When tested on a long note from a working space, both initial summary requests encountered connection errors. Standalone chat succeeded on the first manual retry and the sidebar on the second. These figures describe the model and service used in this evaluation. [Score breakdown and retests (Chinese)](../evals/v1.11.3/RESULTS.zh-CN.md)

All 12 controlled failure tests across the two entry points passed. In 100 runs with two conversations interleaved, each of the 200 requests returned to the correct chat with no extra requests. [Conversations, search and model services](DELIVERY-v1.11.1.en.md) · [Adjust document chunks](DELIVERY-v1.10.0.en.md)
