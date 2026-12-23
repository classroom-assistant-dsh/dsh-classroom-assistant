# Security and privacy

## Reporting

Please report a suspected vulnerability privately through
[GitHub Security Advisories](https://github.com/classroom-assistant-dsh/dsh-classroom-assistant/security/advisories/new).
Do not include real lecture transcripts, audio, API tokens, or personal data in
a public issue.

## Trust boundary

This is a local DSH plugin. It launches a companion workspace in Microsoft Edge
and exposes local HTTP routes used by that workspace. The desktop-side
management routes require DSH host authentication. The companion workspace
uses a random, per-process capability token in its URL; treat that URL like a
password while the plugin is running. Restarting the plugin invalidates it.

The plugin has no telemetry and no software-update downloader. It does not ask
for a DeepSeek password or API key: cloud speech, notes, manual map review, and
formal review generation use DSH's configured account/model.

Do not publish the contents of `.dsh`, a classroom data directory, your
browser profile, or logs from your own machine. Use synthetic data when
reporting a bug if possible.
