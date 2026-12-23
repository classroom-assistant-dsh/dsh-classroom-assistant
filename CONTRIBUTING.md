# Contributing

Thanks for helping make the classroom workspace more useful.

## Development

- Runtime: Node.js 22+ (tests use built-in WebSocket/fetch where applicable)
  and Microsoft Edge.
- `node build-workspace.mjs` rebuilds the shipped single-file `workspace.html`
  from the approved design plus the checked-in live/appearance/learning source
  files. Rebuild and include output when changing any front-end source.
- `node selftest.mjs` runs pure/backend tests with isolated temporary data.
- `node tests/v090-ui-harness.mjs --keep-screenshots` runs isolated synthetic
  Edge UI checks. It must never be pointed at a real classroom data directory.
- `node tests/review-backend-v090.mjs` runs additional backend edge checks.

## Pull requests

1. Keep cloud actions explicit and separately documented from local-only work.
2. Do not add telemetry or upload lecture data without a clear, consent-based
   design and documentation update.
3. Never use real private lectures as fixtures, screenshots, issues or commits.
   The checked-in two-lecture fixture is synthetic and must stay synthetic.
4. Preserve old saved sessions and marks when changing storage formats.
5. Update the README/PRIVACY notes if behavior or data flow changes.

This project is not affiliated with DeepSeek, Microsoft, Ollama or Qwen;
product names are used only to describe compatibility.
