# Privacy and data flow

The short version: **lecture data stays local except for the specific cloud
actions you use; automatic incremental mind maps use a local Ollama model.**

| Action or data | Destination / storage |
|---|---|
| Microphone chunks | Buffered in memory and sent to the DeepSeek speech provider configured in DSH. The plugin does not write an audio file. |
| Transcripts, rolling notes, Q&A | Cloud speech/LLM providers are used while listening; saved sessions live in the local classroom data directory. |
| Automatic / final mind-map increments | Only the new transcript delta and current graph structure are sent to the local Ollama model (`127.0.0.1:11434` by default). No cloud model is used for this step. |
| User-clicked “立即绘制” | Sends the whole current lecture transcript and current graph to the configured cloud model for review. Output is schema-validated and merged locally. |
| Formal review (“整合成本课正式复习版”) | Only on an explicit click: current lecture transcript, rolling summary, graph, current formal review (if any), and this lecture's glossary/manual overrides go to the configured cloud model. It is one request with a length limit; failures preserve the previous version. Other lectures, reminders, links, search terms, and audio are not sent. |
| Quiz progress, reminders, glossary, versions, manual edits, marks | Local classroom files; some structured learning state is in `learning-reminders.json` and `learning-links.json` beside the sessions. |
| Reading position, split ratio, theme, background image | Browser-local preferences only; not written into lecture JSON and not uploaded. |

The default data root is `%USERPROFILE%\.dsh\classroom-assistant-data`, or
`%DSH_HOME%\classroom-assistant-data` when `DSH_HOME` is set. Sessions are
`sessions/cloud-*.json`. Never share your `.dsh` directory or a real lecture
file when reporting a problem.

Never use this software to record people or classes without the permission
required in your jurisdiction or institution. AI transcripts and summaries
can be wrong; check the teacher's words and course materials.
