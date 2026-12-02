---
name: prompt-kagami
description: >-
  Analyze local Antigravity conversation transcripts (transcript.jsonl / transcript_full.jsonl)
  strictly read-only for the current workspace and generate a deterministic Markdown report and
  zero-CDN single-file HTML dashboard of human AI-steering tendencies (7 genres, prompt length,
  decision depth, clarify/challenge signals, post-GO steering corrections, and context weight).
  Use when the user invokes /prompt-kagami or asks to analyze their prompting habits or AI steering
  insights for a workspace.
---

# Prompt Kagami (`/prompt-kagami`)

Read-only local analytics pipeline for Google Antigravity conversation transcripts.
Never modify, move, or delete files under `~/.gemini/antigravity/brain/`.

## Output & Arguments

Parse optional user directives from the prompt:
- `--out <dir>`: Output directory. Default: `./prompt-kagami` under the active workspace root.
- `--lang <en|ja>`: Report and dashboard language. Default: `en` (pass `--lang ja` when the user specifies `--lang ja` or requests Japanese output).
- `--split-date <YYYY-MM-DD>`: Optional local date boundary to override the default "last 30 days vs previous 30 days" comparison.
- `--exclude <id1,id2,...>`: Additional session IDs to exclude (the current `ANTIGRAVITY_CONVERSATION_ID` is excluded automatically unless `--include-self` is explicitly requested).
- `--tz <IANA-tz>`: Local timezone for date conversion (defaults to system local timezone).

Let `<SKILL_DIR>` be the directory containing this `SKILL.md` file, `<OUT_DIR>` be the resolved output directory, and `<WORK_DIR>` be `<OUT_DIR>/.work` (or the conversation scratch directory if preferred).

## Execution Steps

### Step 1: Discover workspace sessions (Read-Only)

Run [discover.mjs](./scripts/discover.mjs) to query `ConversationService/ListConversations` for the active project (`ANTIGRAVITY_PROJECT_ID`, `includeArchived: true`, `parentConversationId: ""`, paginated):

```bash
node "<SKILL_DIR>/scripts/discover.mjs" --out "<WORK_DIR>/sessions.json"
```

- Pass `--exclude <ids>` if the user requested exclusions, or `--session-ids <ids>` if analyzing explicit sessions offline.
- **Sandbox rule:** Try sandboxed first. If `ConversationService` is blocked by the terminal sandbox (connection refused / `Port ... not allowed for HTTP` / HTTP 403), rerun **only this single command** with `BypassSandbox: true`.

### Step 2: Extract transcripts and build batches (Read-Only)

Run [extract.mjs](./scripts/extract.mjs) in the sandbox (no network required):

```bash
node "<SKILL_DIR>/scripts/extract.mjs" \
  --sessions "<WORK_DIR>/sessions.json" \
  --out-extracted "<WORK_DIR>/extracted.json" \
  --out-batches "<WORK_DIR>/batches.json" \
  --batch-size 120
```

- Pass `--tz <tz>` if specified by the user.
- **Sandbox rule:** Try sandboxed first. The terminal sandbox typically permits only the current conversation's own brain directory; if `extract.mjs` reports missing/inaccessible transcripts for other workspace sessions, rerun **only this single command** with `BypassSandbox: true`.
- Verify the summary printed to stdout (sessions loaded, text turns, image-only turns, `transcript_full.jsonl` restorations, batch count). If zero text turns exist, stop and report clearly.

### Step 3: Semantic classification (`run_workflow` + `flash` 6-parallel waves)

Call the `run_workflow` tool with:
- `ScriptPath`: `"<SKILL_DIR>/scripts/classify_workflow.py"`
- `Description`: `"Prompt Kagami semantic classification (flash 6-parallel waves + repair)"`
- `Args`:
  ```json
  {
    "batches_path": "<WORK_DIR>/batches.json",
    "rubric_path": "<SKILL_DIR>/references/rubric.md",
    "out_path": "<WORK_DIR>/classified.json",
    "checkpoint_dir": "<WORK_DIR>/checkpoints",
    "wave_size": 6,
    "repair_batch_size": 40,
    "max_repair_rounds": 3
  }
  ```

Wait for the workflow completion notification. Confirm 100% coverage (`missing == 0`).

### Step 4: Deterministic aggregation (6 metrics)

Run [aggregate.mjs](./scripts/aggregate.mjs) in the sandbox:

```bash
node "<SKILL_DIR>/scripts/aggregate.mjs" \
  --extracted "<WORK_DIR>/extracted.json" \
  --classified "<WORK_DIR>/classified.json" \
  --out "<OUT_DIR>/stats.json"
```

- Pass `--split-date <YYYY-MM-DD>` if the user requested a custom split boundary.

### Step 5: Render Markdown report and zero-CDN HTML dashboard

Run [render.mjs](./scripts/render.mjs) in the sandbox:

```bash
node "<SKILL_DIR>/scripts/render.mjs" \
  --stats "<OUT_DIR>/stats.json" \
  --lang en \
  --out-md "<OUT_DIR>/report.md" \
  --out-html "<OUT_DIR>/dashboard.html"
```

- Pass `--lang ja` when Japanese report/dashboard output is requested.

### Step 6: Present results neutrally

Present clickable `file://` links to the generated files so the user can open the HTML dashboard directly in their browser:
- `[dashboard.html](file:///...)`
- `[report.md](file:///...)`
- `[stats.json](file:///...)`

Keep the chat summary concise and strictly factual (session count, turn count, comparison window, and links). Do **not** add preachy or judgmental ratings; the report and dashboard include objective trade-off guides for each metric.

## References

- Classification rules and edge cases: [references/rubric.md](./references/rubric.md)
- 6-metric definitions, SE research background, and trade-off reading guides: [references/metrics-guide.md](./references/metrics-guide.md)
