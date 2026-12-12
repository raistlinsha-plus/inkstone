# Inkstone v1.11.1 · Concurrent conversations, search and model providers

The local Mac build, 10255, includes the changes developed in v1.10.1, v1.10.2, v1.11.0 and v1.11.1.

## Start another chat while an answer is coming in

Send the first question in AI chat, then select **New conversation** to work on a second task. Up to two chats can generate at once. A third request joins the queue. Open a conversation to check progress, stop its answer or generate another candidate. The provider may impose its own rate limit. Review saved output before retrying a request.

## Find a document or a previous conversation

Click **Search** in the title bar or press `⌘⇧F` on Mac or `Ctrl+Shift+F` on Windows. **Space files** finds document titles and indexed passages. **Chat history** finds conversation titles and earlier questions from general chat and the selected space. Choose a result to open it. Press Esc to return to your draft. Detailed search retains the space’s retrieval controls.

After upgrading, the rail presents **Documents, AI chat, Search, Tasks, Calendar** in that order. Open **More** to move AI chat to the top. Unpin Search to keep the title bar as your search entry. You can choose where to start separately: the last workspace, AI chat or Documents.

## Connect a model and send a question

Open **Models and settings**, choose or add a provider, then fetch its model list or enter a model ID. Test the model you intend to use. Choose defaults for chat, embeddings, reranking and image requests. Review the impact of switching embeddings before rebuilding a space. A live image test may incur a provider charge.

Start a general chat for a writing task. To revise an earlier turn, ask for a specific proposal from that conversation. Use **Ask about this document** or attach a source when you want an answer grounded in a note. Ask which Inkstone version is installed to see information supplied by the running app.

## What the checks found

Three of four concurrent requests to the configured provider finished. One failed to connect. Local loopback checks also covered out-of-order completion, stopping one chat and restoring a backup. On 16 previously unseen questions, a blind review accepted 7 of 16 first answers from standalone chat and 7 of 16 from the sidebar. Connection and provider errors counted against the score. Four answers found the right facts but exceeded the requested one sentence. After a change to concise summaries, four further answers to two new prompts met the sentence, number and source-line requirements. These are reported separately. The original rail order remains the upgrade default. AI chat can be placed first in **More**.

Read the [whole-document and space settings guide](DELIVERY-v1.10.0.en.md), [local installation guide](LOCAL-INSTALLATION.md) or [Chinese release notes](DELIVERY-v1.11.1.md).
