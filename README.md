**English** | [日本語](./README.ja.md)

# Prompt Kagami

A local, read-only Antigravity plugin that turns your workspace chat transcripts into a Markdown report and a standalone HTML dashboard.

No scores. No grading. Just a mirror of how you steer AI.

![Prompt Kagami Dashboard](./assets/dashboard.png)

## Use Cases

- **Personal reflection:** See whether you lean toward upfront design or fast one-shot execution, and how your habits shifted over the last 30 days.
- **1-on-1s & mentoring:** Spot when a junior engineer is approving AI output without asking clarifying questions or pushing back, and discuss it with concrete numbers.
- **Team workflow & harness check:** Catch repeated manual corrections that belong in `AGENTS.md` or tests, and check whether always-on rules or MCP tools are bloating initial context weight.

## Install

Clone into Antigravity's global plugins directory, or install via CLI. No restart needed.

```bash
# macOS / Linux
git clone https://github.com/kozshimizu/agy-prompt-kagami ~/.gemini/config/plugins/agy-prompt-kagami
```

```powershell
# Windows (PowerShell)
git clone https://github.com/kozshimizu/agy-prompt-kagami "$HOME\.gemini\config\plugins\agy-prompt-kagami"
```

```bash
# Antigravity CLI
agy plugin install https://github.com/kozshimizu/agy-prompt-kagami
```

On Windows, if `agy plugin install` fails with an `Access is denied` rename error, close the Antigravity app first and run the command again.

## Usage

Run `/prompt-kagami` in any Antigravity workspace:

```text
/prompt-kagami
/prompt-kagami --lang ja
/prompt-kagami --out ./memo/kagami
/prompt-kagami --split-date 2026-11-15
/prompt-kagami --exclude <session-id-1>,<session-id-2>
/prompt-kagami --tz Asia/Tokyo
```

Outputs are written to `./prompt-kagami/` by default:

- `dashboard.html` — Single-file interactive dashboard, zero external CDN
- `report.md` — Markdown report
- `stats.json` — Raw deterministic counts

Reports default to English. Pass `--lang ja` for Japanese.

## What It Measures

1. **7-Genre Distribution** — Explore, Design, Implement, Verify/Debug, Steer/Correct, Meta/Harness, Chores. Overall plus last 30 days vs previous 30 days.
2. **Prompt Length** — Median, mean, short `<=20`, long `>=100`, and per-genre medians. Image-only turns are counted separately.
3. **Pre-Execution Discussion Depth** — How many Explore/Design/Steer turns preceded each implementation GO.
4. **Active Cognition Signals** — `clarify` questions and `challenge` pushback rates.
5. **Post-Execution Corrections** — Steer/Correct turns right after oneshot vs deliberated implementation.
6. **Context Weight & Session Length** — First-turn token baseline, peak context, and turns per session.

Every card in the dashboard includes an **About this metric** modal with judgment criteria and high/low trade-offs.

## Using with Claude Code or Other Agents

This plugin is built for Google Antigravity, but only `discover.mjs` and `extract.mjs` are Antigravity-specific. `rubric.md`, `aggregate.mjs`, and `render.mjs` are completely tool-agnostic JSON pipelines.

Want to run it on Claude Code (`~/.claude/projects/*.jsonl`), Codex, or Cursor? Convert your logs into the same `extracted.json` + `batches.json` format and classify with any model you like — honestly, just point your coding agent at this repo and ask it to adapt the extractor and runner for you.

## Requirements & Privacy

- Node.js 22+ and Python 3.8+, standard libraries only.
- Strictly read-only on `~/.gemini/antigravity/brain/`. Nothing is uploaded outside Antigravity's built-in `run_workflow`.

## License

[MIT](./LICENSE)
