# Classroom Assistant · DeepSeek Harness plugin

**A single classroom workspace for live transcripts, notes, Q&A, mind maps, and evidence-linked review.**

[中文说明](README.md) · [MIT License](LICENSE) · [Privacy](PRIVACY.md) · [Security](SECURITY.md)

> Community preview **v0.9.0**. Verified on Windows x64 + DeepSeek Harness Desktop **0.3.0-rc.4** + Microsoft Edge. Independent community plugin, not an official DeepSeek product.

Classroom Assistant is a DeepSeek Harness (DSH) plugin. It uses the speech provider and cloud model already configured in your DSH account, plus optional local Ollama, to turn a live lecture into a private, searchable and reviewable study workspace. It supplies no transcription API and needs no separate API key.

## Why it is worth trying

Many lecture tools stop at a generated summary or a static diagram. Classroom Assistant connects **listening → reviewing → testing → remembering** in one evidence-linked workflow:

- **More than a summary:** short mind-map nodes show structure; a five-part formal review gives conclusions, essentials, comparisons, examples and questions; transcript evidence lets you check what the teacher actually said.
- **A real study loop:** one-minute review, answer-then-reveal self-tests, mastery after three successful recalls, and a local `1/2/4/5/7/15/30`-day reminder queue.
- **User-controlled learning:** important / review-later marks, manual edits, terminology protection, cross-lecture links and version restore are explicit. Model drafts and your edits are versioned.
- **A clear local/cloud boundary:** automatic incremental maps ask only local Ollama; whole-map cloud review and formal review generation are user-triggered. The UI and privacy document describe what is sent.
- **One window for review:** dated lecture library, scrollable notes, draggable/zoomable map, bidirectional note/map location, transcript drawer, local search and reminders.

It is aimed at students and learners who want to organize real lectures while listening and revisit them later. It is **not** an unattended recording system, a vector/semantic knowledge base, or a replacement for checking facts against the teacher and textbook.

## Screenshots (synthetic acceptance data)

These are actual screenshots from the isolated UI regression with two synthetic lectures and mocked services. They contain no real classroom or personal information.

| Study review | Self-test with answer revealed |
|:---:|:---:|
| ![Study review](docs/screenshots/01-review-1440x1000.png) | ![Self-test](docs/screenshots/02-quiz-revealed.png) |
| **Map-only layout and knowledge path** | **Night theme** |
| ![Map layout](docs/screenshots/05-layout-map.png) | ![Night theme](docs/screenshots/06-theme-night.png) |
| **Local cross-lecture knowledge search** | **Export / print review** |
| ![Knowledge search](docs/screenshots/08-knowledge-search.png) | ![Export dialog](docs/screenshots/10-export-modal.png) |

## Features

### Listening and notes

- Open the dedicated classroom Edge window from the DSH “课堂助教 / Classroom Assistant” button, then start listening and grant microphone access.
- Cloud speech chunks, rolling summaries and follow-up Q&A; a dated library keeps every saved lecture.
- Each lecture stores transcripts, notes, map, Q&A and learning revisions locally.

### Mind maps and evidence

- Automatic/final map updates use **only the new transcript delta** with local `qwen3.5:2b` about every five minutes, with cooldown and schema validation. Existing node IDs and marks persist. A 2B model is only a rough skeleton and can miss or misread details.
- “立即绘制 / Draw now” asks your configured DeepSeek cloud model to review the whole current transcript and existing graph. Failures keep the previous map.
- Drag/pan, wheel zoom, fit, node paths/search/branch folding, node details, and clickable bidirectional linking between notes and nodes.
- Open the transcript drawer at a timestamp; retain important `★` and review-later `?` marks in the local lecture file.

### Learning and review

- **Three layers:** short map nodes → user-triggered formal review (remember this sentence / must master / confusing contrasts / examples & applications / questions) → original transcript evidence.
- **One-minute review, self-test and recall mode:** answer before reveal, three correct recalls for mastery, reset on “not yet”; whether an answer was revealed is never persisted.
- **Local reminder queue:** intervals `1, 2, 4, 5, 7, 15, 30` days. It is shown inside the workspace only; no OS notifications or email.
- **Cross-lecture local search:** literal AND matching. Links are explicitly selected and confirmed, not automatically generated or vector-based.
- **Glossary, manual edits, versions and restore:** keep model originals and revisions; old versions can be previewed and restored as a new version.
- **Reading tools:** outline, per-lecture reading position, focus/simplified modes, draggable split with snapping, font size 80–140%.
- **Four themes, three layouts, optional decorative background, optional local image background.**
- **Explicit export/print:** produces a clean printable review with answers at the end; no network or learning-data writes.

## Installation

### Requirements

1. Windows x64 with DSH Desktop `0.3.0-rc.4`, signed in to your own DeepSeek account.
2. Microsoft Edge and a microphone. Only record lectures you are permitted to record.
3. **Recommended for automatic local maps:** install [Ollama](https://ollama.com/) and run `ollama pull qwen3.5:2b`. Without it, cloud speech, notes, Q&A, manual cloud map review and existing maps remain usable; automatic local generation reports that the model is unavailable and recovers after installation. This source repository does not ship Ollama binaries or model weights.

Cloud speech, rolling notes, Q&A, whole-map cloud review and formal review generation require network and consume quota on your own DSH/DeepSeek account. The plugin bundles no API key and does not read your password.

### Option A — ask your DSH agent

1. Clone or download and extract this repository to a stable folder.
2. Send its path to a DeepSeek Harness agent:

   > Use your DSH plugin manager to install the DSH bundle from this local folder: `dsh-classroom-assistant`. Enable it and tell me how to open it. Do not modify my existing classroom data.

   The plugin manager reads `package.json` (`dsh.bundle.patch`).

### Option B — DSH Plugins UI

1. Open **Plugins → Add plugin**.
2. Select the extracted `dsh-classroom-assistant` folder containing `package.json`.
3. Enable it. If the launcher is missing, fully quit and reopen DSH, then open a new session.

After installation, check `node selftest.mjs` (isolated, never reads real lectures). If you want local maps, `ollama list` should include `qwen3.5:2b` or check `http://127.0.0.1:11434/api/tags`. When reporting installation failures include OS, DSH version and error text only; never attach private classroom files or tokens.

## Usage

1. Click “课堂助教” in DSH; it opens the unified workspace in Edge.
2. Click “开始听课 →” and allow microphone access. New transcript segments appear about every 10 seconds and the rolling summary updates about every two minutes.
3. Click “立即更新笔记” to refresh notes now. Click “立即绘制” for user-triggered cloud review of the whole map. Routine local incremental updates are automatic.
4. Click a map node and then the time chip / “查看原文” to see evidence. Hover a node to mark important or review-later.
5. Click “结束并保存” and wait for finalization. Do not replace it by simply closing the window.
6. Choose a saved lecture by date in the sidebar and switch to “学习复习” for review. Click “整合成本课正式复习版” when you want a cloud-generated formal study version. Use quiz, reminders, versions, local search, map tools and export/print from the same window.
7. The top bar changes theme, side-by-side / notes-only / map-only layout, reading size and background. Unsent Q&A draft text is preserved when switching layouts.

See [PRIVACY.md](PRIVACY.md) for the full data-flow description.

## Privacy summary

- **Local data root:** `%USERPROFILE%\.dsh\classroom-assistant-data`, or `%DSH_HOME%\classroom-assistant-data` when `DSH_HOME` is set. Lectures live in `sessions\cloud-*.json`; `learning-reminders.json` and `learning-links.json` may sit beside the sessions.
- **Cloud:** microphone chunks go to the DSH-configured DeepSeek speech provider; rolling notes/Q&A use the configured cloud model. Clicking whole-map review or formal review generation also uses the configured cloud model.
- **Local:** automatic/final incremental maps call local Ollama at `127.0.0.1`. Quizzes, reminders, search, links, versions and export run locally except when a formal review is generated.
- **No audio files:** audio is buffered in memory and sent to DSH speech recognition; the plugin writes no audio. Recording software or OS audio behavior is outside the plugin.
- **Browser-only preferences:** reading position, split ratio, theme, font size and optional local background stay in the current browser profile and are not written to lecture JSON.
- **No telemetry/upload service:** no data is sent to the plugin author and there is no self-update downloader. Cloud functions still depend on your signed-in DeepSeek account.
- AI can be wrong. Transcripts may contain homophone errors, summaries may omit details, and the local 2B map is a skeletal draft. Cloud review/formal generation reduce omissions but do not guarantee correctness. Trust the teacher and course materials.

## Known limitations

- Verified only on Windows x64 with DSH Desktop `0.3.0-rc.4`. Other platforms/versions are not claimed supported.
- v0.9 source has **202 backend/pure checks**, **38 additional backend review checks**, and **28 isolated synthetic UI checks** passing. The UI suite uses mock services and synthetic lectures; it does not claim real-microphone coverage, real-model formal-review quality, or complete accessibility/pixel regression coverage.
- `qwen3.5:2b` produces only a rough incremental skeleton. “立即绘制” intentionally uses cloud review for the whole map. A full off-line re-generation of a 60-minute lecture is not part of this release.
- Formal review generation is one cloud call with an input limit; it does not silently truncate, split, or retry automatically. Failure/cancel/invalid output keeps the previous version.
- Reminders are a passive local queue, not OS push notifications.
- Cross-lecture search is literal substring/token matching, not synonym/vector retrieval.
- Model quality and charges depend on your configured DSH/DeepSeek account and network.

## Development and tests

Node.js 22+ and Microsoft Edge are recommended for development. There are no third-party npm runtime dependencies.

```powershell
node build-workspace.mjs
node selftest.mjs
node tests/review-backend-v090.mjs
node tests/v090-ui-harness.mjs --keep-screenshots
```

`selftest.mjs` uses a temporary isolated data directory and never reads real lectures. `tests/review-backend-v090.mjs` adds backend edge checks. `tests/v090-ui-harness.mjs` launches its own temporary Edge profile against a local mock origin with two **synthetic** lectures. `build-workspace.mjs` rebuilds the embedded single-file `workspace.html` from `design/classroom-workspace-v1.html` and the live/appearance/learning source files. Rebuild and commit it after front-end source changes.

Read [CONTRIBUTING.md](CONTRIBUTING.md) before a PR. Never submit real lectures, tokens, screenshots of private classes, or `.dsh` data.

## Community listing

Submitted for DSH Open community review: [plugin-add #1259](https://github.com/polang233/dsh-plugin-index/issues/1259). The [submission notes](docs/COMMUNITY-SUBMISSION.md) include the recommendation, intended audience, pinned Git source and screenshot captions. Listing is subject to maintainer review; submitting does not mean the plugin is already reviewed or listed.

## License

[MIT](LICENSE) © 2026 Classroom Assistant contributors.

DeepSeek Harness, DeepSeek, Microsoft Edge, Ollama and Qwen are product names or trademarks of their respective owners. This independent plugin is not affiliated with or endorsed by them.
