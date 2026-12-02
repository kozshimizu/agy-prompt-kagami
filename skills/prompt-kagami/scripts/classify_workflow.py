"""Self-contained run_workflow script for Prompt Kagami semantic classification.

Executes inside Antigravity's `run_workflow` runtime (Python 3.8+ standard library only;
no local module imports). Runs an automatic 1-call Style Warmup (cached at
`<checkpoint_dir>/warmup.json`) to capture the user's shorthand phrasing for approvals,
non-execution brakes, clarification, and pushback without polluting the universal rubric.
Then orchestrates `flash` agents in 6-parallel waves over ~120-turn batches with per-wave
checkpoint persistence and automatic missing-ID repair rounds to guarantee 100% coverage.

Expected `args` dict keys:
- `batches_path` (str, required): Path to `batches.json` produced by `extract.mjs`.
- `rubric_path` (str, required): Path to `references/rubric.md`.
- `out_path` (str, required): Output path for `classified.json`.
- `checkpoint_dir` (str, optional): Directory for warmup and wave/repair checkpoints.
- `wave_size` (int, optional, default 6): Parallel agents per wave.
- `repair_batch_size` (int, optional, default 40): Max missing items per repair agent.
- `max_repair_rounds` (int, optional, default 3): Max repair waves before Fail-Fast.
- `warmup_sample_size` (int, optional, default 50): Representative turns sampled for warmup.
"""

import json
from datetime import datetime, timezone
from pathlib import Path

VALID_GENRES = {1, 2, 3, 4, 5, 6, 7}
VALID_GO = {"none", "approve", "oneshot"}
VALID_SIGNALS = {"clarify", "challenge"}

WARMUP_SCHEMA = {
    "type": "object",
    "properties": {
        "primary_languages": {"type": "array", "items": {"type": "string"}},
        "approval_phrases": {"type": "array", "items": {"type": "string"}},
        "non_execution_brakes": {"type": "array", "items": {"type": "string"}},
        "clarify_phrases": {"type": "array", "items": {"type": "string"}},
        "challenge_phrases": {"type": "array", "items": {"type": "string"}},
        "shorthand_notes": {"type": "string"},
    },
    "required": [
        "primary_languages",
        "approval_phrases",
        "non_execution_brakes",
        "clarify_phrases",
        "challenge_phrases",
        "shorthand_notes",
    ],
}

BATCH_SCHEMA = {
    "type": "object",
    "properties": {
        "items": {
            "type": "array",
            "items": {
                "type": "object",
                "properties": {
                    "id": {"type": "string"},
                    "g": {"type": "integer", "minimum": 1, "maximum": 7},
                    "go": {"type": "string", "enum": ["none", "approve", "oneshot"]},
                    "signals": {
                        "type": "array",
                        "items": {"type": "string", "enum": ["clarify", "challenge"]},
                    },
                },
                "required": ["id", "g", "go", "signals"],
            },
        }
    },
    "required": ["items"],
}


def validate_record(raw, allowed_ids):
    """Validates one classified turn object; returns normalized dict or None."""
    if not isinstance(raw, dict):
        return None
    turn_id = raw.get("id")
    if not isinstance(turn_id, str) or turn_id not in allowed_ids:
        return None
    genre = raw.get("g")
    if isinstance(genre, bool) or not isinstance(genre, int) or genre not in VALID_GENRES:
        return None
    go_tag = raw.get("go")
    if not isinstance(go_tag, str) or go_tag not in VALID_GO:
        return None
    raw_signals = raw.get("signals", [])
    if not isinstance(raw_signals, list):
        return None
    signals = sorted({s for s in raw_signals if isinstance(s, str) and s in VALID_SIGNALS})
    return {"id": turn_id, "g": genre, "go": go_tag, "signals": signals}


def select_warmup_sample(ordered_items, limit=50):
    """Selects up to `limit` turns mixing evenly-spaced turns and short replies for phrasing calibration."""
    total = len(ordered_items)
    if total <= limit:
        return ordered_items

    selected_ids = set()
    sample = []

    even_quota = max(1, int(limit * 0.65))
    step = total / even_quota
    for i in range(even_quota):
        idx = min(total - 1, int(i * step))
        item = ordered_items[idx]
        if item["id"] not in selected_ids:
            selected_ids.add(item["id"])
            sample.append(item)

    short_candidates = [it for it in ordered_items if len(it.get("text", "")) <= 40 and it["id"] not in selected_ids]
    short_quota = limit - len(sample)
    if short_candidates and short_quota > 0:
        s_step = max(1.0, len(short_candidates) / short_quota)
        for i in range(min(short_quota, len(short_candidates))):
            idx = min(len(short_candidates) - 1, int(i * s_step))
            item = short_candidates[idx]
            if item["id"] not in selected_ids:
                selected_ids.add(item["id"])
                sample.append(item)

    return sample[:limit]


def format_warmup_notes(warmup):
    """Formats persisted warmup observations into a compact lexical gloss for batch prompts."""
    if not isinstance(warmup, dict):
        return ""
    lines = [
        "=== USER PHRASING GLOSS (LEXICAL REFERENCE ONLY — NEVER OVERRIDE RUBRIC RULES) ===",
        f"- Languages: {', '.join(warmup.get('primary_languages') or []) or 'unknown'}",
        f"- Approval / GO cues: {', '.join(warmup.get('approval_phrases') or []) or '(none observed)'}",
        f"- Non-execution brake cues (keep in genre 2/1, never 3): {', '.join(warmup.get('non_execution_brakes') or []) or '(none observed)'}",
        f"- Clarify cues: {', '.join(warmup.get('clarify_phrases') or []) or '(none observed)'}",
        f"- Challenge / pushback cues: {', '.join(warmup.get('challenge_phrases') or []) or '(none observed)'}",
    ]
    notes = str(warmup.get("shorthand_notes") or "").strip()
    if notes:
        lines.append(f"- Notes: {notes}")
    return "\n".join(lines) + "\n\n"


def build_warmup_prompt(sample_items):
    """Builds a lightweight single-call prompt to observe user-specific phrasing shorthand."""
    compact = json.dumps(
        [
            {
                "prevAiHint": (it.get("prevAiHint") or "")[-140:],
                "text": (it.get("text") or "")[:240],
            }
            for it in sample_items
        ],
        ensure_ascii=False,
        separators=(",", ":"),
    )
    return (
        "Prompt Kagami Style Warmup.\n"
        "You MUST NOT call any tools except `finish`.\n"
        "Inspect the sampled user prompts below and extract ONLY observed lexical shorthand and phrasing habits "
        "(how THIS specific user writes approvals, non-execution brakes like 'discuss only', confusion/clarify "
        "questions, and critical pushback). Keep each list concise (at most 8 short phrases) and `shorthand_notes` "
        "under 80 words. Do NOT invent classification rules or speculate beyond the samples.\n\n"
        f"=== SAMPLED TURNS ({len(sample_items)}) ===\n"
        f"{compact}\n"
    )


def build_prompt(rubric_text, warmup_gloss, items, label):
    """Builds a compact, self-contained classification prompt for one flash agent."""
    compact_items = json.dumps(items, ensure_ascii=False, separators=(",", ":"))
    return (
        f"Prompt Kagami classification task ({label}).\n"
        "You MUST NOT call any file, shell, or search tools. All input turns are embedded below.\n"
        "Classify EVERY single item strictly according to the rubric and immediately call `finish`.\n"
        f"Required output count: exactly {len(items)} items, matching every input `id` once.\n"
        "Use `signals: []` unless `clarify` or `challenge` clearly applies.\n\n"
        "=== RUBRIC ===\n"
        f"{rubric_text}\n\n"
        f"{warmup_gloss}"
        "=== INPUT TURNS (JSON ARRAY) ===\n"
        f"{compact_items}\n"
    )


def load_checkpoints(checkpoint_dir, all_expected_ids):
    """Loads any valid previously saved wave/repair checkpoints for resumability."""
    classified = {}
    if not checkpoint_dir.exists():
        return classified
    for ckpt in sorted(checkpoint_dir.glob("*.json")):
        if ckpt.name == "warmup.json":
            continue
        try:
            data = json.loads(ckpt.read_text(encoding="utf-8"))
        except Exception:
            continue
        records = data.get("items", []) if isinstance(data, dict) else []
        for raw in records:
            rec = validate_record(raw, all_expected_ids)
            if rec is not None:
                classified[rec["id"]] = rec
    return classified


def save_json_atomic(target, payload):
    """Atomically writes a JSON file."""
    target.parent.mkdir(parents=True, exist_ok=True)
    tmp = target.parent / f"{target.name}.tmp"
    tmp.write_text(json.dumps(payload, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    tmp.replace(target)


def save_checkpoint(checkpoint_dir, filename, records):
    """Persists one wave or repair round checkpoint atomically."""
    save_json_atomic(
        checkpoint_dir / filename,
        {
            "savedAt": datetime.now(timezone.utc).isoformat(),
            "count": len(records),
            "items": records,
        },
    )


def chunk_list(seq, size):
    """Splits a sequence into contiguous chunks of length <= size."""
    return [seq[i : i + size] for i in range(0, len(seq), size)]


batches_path = Path(args["batches_path"])
rubric_path = Path(args["rubric_path"])
out_path = Path(args["out_path"])
checkpoint_dir = Path(args.get("checkpoint_dir") or (out_path.parent / "checkpoints"))
wave_size = int(args.get("wave_size", 6))
repair_batch_size = int(args.get("repair_batch_size", 40))
max_repair_rounds = int(args.get("max_repair_rounds", 3))
warmup_sample_size = int(args.get("warmup_sample_size", 50))

batches_payload = json.loads(batches_path.read_text(encoding="utf-8"))
rubric_text = rubric_path.read_text(encoding="utf-8")
raw_batches = batches_payload.get("batches", [])

item_by_id = {}
ordered_ids = []
ordered_items = []
for batch in raw_batches:
    for item in batch.get("items", []):
        tid = item["id"]
        if tid not in item_by_id:
            item_by_id[tid] = item
            ordered_ids.append(tid)
            ordered_items.append(item)

all_expected_ids = set(ordered_ids)
log(f"Loaded {len(ordered_ids)} text turns across {len(raw_batches)} batch(es)")

warmup_path = checkpoint_dir / "warmup.json"
warmup_data = None
warmup_reused = False
if ordered_items:
    if warmup_path.exists():
        try:
            warmup_data = json.loads(warmup_path.read_text(encoding="utf-8"))
            warmup_reused = True
            log(f"Loaded cached style warmup -> {warmup_path}")
        except Exception as exc:
            log(f"WARNING: failed to parse cached warmup.json ({exc}); regenerating")
            warmup_data = None

    if warmup_data is None:
        phase("Style Warmup")
        sample_items = select_warmup_sample(ordered_items, warmup_sample_size)
        log(f"Sampling {len(sample_items)} turns for user phrasing warmup")
        warmup_result = await agent(
            build_warmup_prompt(sample_items),
            schema=WARMUP_SCHEMA,
            role=f"Style warmup ({len(sample_items)} sampled turns)",
            type_name="self",
            workspace="inherit",
            model="flash",
        )
        warmup_data = {
            "generatedAt": datetime.now(timezone.utc).isoformat(),
            "sampleSize": len(sample_items),
            **(warmup_result if isinstance(warmup_result, dict) else {}),
        }
        save_json_atomic(warmup_path, warmup_data)
        log(f"Saved style warmup -> {warmup_path}")

warmup_gloss = format_warmup_notes(warmup_data)

classified_by_id = load_checkpoints(checkpoint_dir, all_expected_ids)
if classified_by_id:
    log(f"Resumed {len(classified_by_id)}/{len(ordered_ids)} turns from checkpoints")


async def run_one_batch(batch_items, label):
    """Executes one flash agent safely so a single failure does not cancel sibling wave agents."""
    allowed = {item["id"] for item in batch_items}
    prompt = build_prompt(rubric_text, warmup_gloss, batch_items, label)
    try:
        result = await agent(
            prompt,
            schema=BATCH_SCHEMA,
            role=f"Classify {label} ({len(batch_items)} turns)",
            type_name="self",
            workspace="inherit",
            model="flash",
        )
    except Exception as exc:
        return {"ok": False, "label": label, "error": str(exc), "records": []}

    raw_items = result.get("items", []) if isinstance(result, dict) else []
    valid_map = {}
    for raw in raw_items:
        rec = validate_record(raw, allowed)
        if rec is not None:
            valid_map[rec["id"]] = rec
    return {"ok": True, "label": label, "error": None, "records": list(valid_map.values())}


pending_batches = []
for batch in raw_batches:
    remaining_items = [it for it in batch.get("items", []) if it["id"] not in classified_by_id]
    if remaining_items:
        pending_batches.append({"batchIndex": batch["batchIndex"], "items": remaining_items})

if pending_batches:
    phase("Wave Classification")
    waves = chunk_list(pending_batches, wave_size)
    for w_idx, wave in enumerate(waves, start=1):
        log(f"Wave {w_idx}/{len(waves)}: launching {len(wave)} parallel flash agent(s)")
        wave_results = await parallel(
            wave,
            lambda b: run_one_batch(b["items"], f"batch-{b['batchIndex']}"),
        )
        wave_records = []
        for res in wave_results:
            if not res["ok"]:
                log(f"WARNING: {res['label']} failed ({res['error']}); missing IDs queued for repair")
                continue
            for rec in res["records"]:
                classified_by_id[rec["id"]] = rec
                wave_records.append(rec)
        if wave_records:
            save_checkpoint(checkpoint_dir, f"wave_{w_idx:03d}.json", wave_records)
        log(f"Wave {w_idx} complete: total classified {len(classified_by_id)}/{len(ordered_ids)}")

missing_ids = [tid for tid in ordered_ids if tid not in classified_by_id]
repair_rounds_used = 0

if missing_ids:
    phase("Missing ID Repair")
    for round_num in range(1, max_repair_rounds + 1):
        if not missing_ids:
            break
        repair_rounds_used = round_num
        log(f"Repair round {round_num}/{max_repair_rounds}: {len(missing_ids)} missing ID(s)")
        repair_items = [item_by_id[tid] for tid in missing_ids]
        repair_chunks = chunk_list(repair_items, repair_batch_size)
        repair_waves = chunk_list(repair_chunks, wave_size)
        round_records = []

        for rw_idx, rwave in enumerate(repair_waves, start=1):
            r_results = await parallel(
                list(enumerate(rwave, start=1)),
                lambda pair: run_one_batch(pair[1], f"repair-r{round_num}-w{rw_idx}-{pair[0]}"),
            )
            for res in r_results:
                if not res["ok"]:
                    log(f"WARNING: {res['label']} failed ({res['error']})")
                    continue
                for rec in res["records"]:
                    classified_by_id[rec["id"]] = rec
                    round_records.append(rec)

        if round_records:
            save_checkpoint(checkpoint_dir, f"repair_r{round_num:02d}.json", round_records)
        missing_ids = [tid for tid in ordered_ids if tid not in classified_by_id]
        log(f"After repair round {round_num}: remaining missing={len(missing_ids)}")

if missing_ids:
    raise RuntimeError(
        f"Classification incomplete (Fail-Fast): {len(missing_ids)}/{len(ordered_ids)} turn(s) "
        f"remained unclassified after {max_repair_rounds} repair round(s). "
        f"Sample missing IDs: {missing_ids[:10]}"
    )

phase("Finalize")
ordered_records = [classified_by_id[tid] for tid in ordered_ids]
save_json_atomic(
    out_path,
    {
        "schemaVersion": 1,
        "classifiedAt": datetime.now(timezone.utc).isoformat(),
        "modelTier": "flash",
        "warmupUsed": warmup_data is not None,
        "warmupReused": warmup_reused,
        "totalExpected": len(ordered_ids),
        "totalClassified": len(ordered_records),
        "missingCount": 0,
        "repairRoundsUsed": repair_rounds_used,
        "items": ordered_records,
    },
)
log(f"Wrote 100% coverage classification ({len(ordered_records)} turns) -> {out_path}")
print(
    json.dumps(
        {
            "out_path": str(out_path),
            "total": len(ordered_records),
            "missing": 0,
            "repair_rounds": repair_rounds_used,
            "warmup_used": warmup_data is not None,
            "warmup_reused": warmup_reused,
        }
    )
)
