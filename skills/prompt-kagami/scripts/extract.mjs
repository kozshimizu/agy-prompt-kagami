/**
 * @fileoverview Strict read-only Antigravity transcript extractor and batch builder.
 *
 * Reads `<brainDir>/<sessionId>/.system_generated/logs/transcript.jsonl` strictly read-only:
 * - Extracts `<USER_REQUEST>...</USER_REQUEST>` from explicit `USER_INPUT` turns.
 * - Restores `content` from `transcript_full.jsonl` ONLY for rows where `truncated_fields`
 *   contains `"content"` (streamed on demand by `step_index`).
 * - Accurately separates image-only turns (`charLen: 0`, `hasImage: true`, `isImageOnly: true`)
 *   from text turns so image-only messages never pollute prompt-length stats or semantic genres.
 * - Converts UTC `created_at` timestamps into local timezone `YYYY-MM-DD` and local hour.
 * - Attaches `prevAiHint` (tail excerpt of the immediately preceding `PLANNER_RESPONSE` that
 *   contained visible text `content`, skipping tool-only planner steps).
 * - Captures deterministic session context metrics (`initialContextTokens`, `peakContextTokens`,
 *   using `input_tokens + cache_read_tokens` per planner step).
 * - Builds compact ~120-turn batches (`batches.json`) for `classify_workflow.py`.
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import readline from "node:readline";
import { parseArgs } from "node:util";
import { pathToFileURL } from "node:url";

const DEFAULT_BATCH_SIZE = 120;
const DEFAULT_HINT_CHARS = 280;
const DEFAULT_PREVIEW_CHARS = 1500;

const MEDIA_ARRAY_FIELDS = ["images", "media", "attachments", "media_items", "files", "parts"];
const USER_REQUEST_REGEX = /<USER_REQUEST>([\s\S]*?)<\/USER_REQUEST>/;
const STRIP_META_REGEX = /<(?:ADDITIONAL_METADATA|USER_SETTINGS_CHANGE|SYSTEM_REMINDER)>[\s\S]*?<\/(?:ADDITIONAL_METADATA|USER_SETTINGS_CHANGE|SYSTEM_REMINDER)>/g;
const MEDIA_TAG_REGEX = /<(?:image|media|attachment|attached_image|USER_ATTACHMENTS)\b[^>]*\/?>|<\/(?:image|media|attachment|attached_image|USER_ATTACHMENTS)>/gi;
const UPLOADED_IMAGE_META_REGEX = /The user has uploaded \d+ image\(s\):/i;
const IMAGE_PLACEHOLDER_LINE_REGEX = /^\[(?:image|attached image|screenshot)(?:\s*#?\d+)?\]$/i;

/**
 * Validates and resolves an IANA timezone string, failing fast if unsupported.
 *
 * @param {string | undefined} rawTz Optional explicit timezone.
 * @returns {string}
 */
export function resolveTimeZone(rawTz) {
  const tz = rawTz && rawTz.trim() ? rawTz.trim() : Intl.DateTimeFormat().resolvedOptions().timeZone;
  new Intl.DateTimeFormat("en-CA", { timeZone: tz }).format(new Date(0));
  return tz;
}

/**
 * Formats an ISO-8601 UTC timestamp into local `YYYY-MM-DD` date and `0..23` hour.
 *
 * @param {string} isoUtc UTC timestamp from `created_at`.
 * @param {string} timeZone Validated IANA timezone name.
 * @returns {{ localDate: string, localHour: number }}
 */
export function formatLocalDateTime(isoUtc, timeZone) {
  const date = new Date(isoUtc);
  if (Number.isNaN(date.getTime())) {
    throw new Error(`Invalid created_at timestamp: ${JSON.stringify(isoUtc)}`);
  }

  const formatter = new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    hourCycle: "h23",
  });

  const parts = Object.fromEntries(formatter.formatToParts(date).map((p) => [p.type, p.value]));
  const hour = Number(parts.hour);
  return {
    localDate: `${parts.year}-${parts.month}-${parts.day}`,
    localHour: hour === 24 ? 0 : hour,
  };
}

/**
 * Normalizes whitespace and returns the tail excerpt of an AI response for `prevAiHint`.
 *
 * @param {string} content Visible text from `PLANNER_RESPONSE.content`.
 * @param {number} maxChars Maximum character length of the excerpt.
 * @returns {string}
 */
export function extractTailHint(content, maxChars = DEFAULT_HINT_CHARS) {
  if (typeof content !== "string") return "";
  const normalized = content.replace(/\s+/g, " ").trim();
  if (normalized.length <= maxChars) return normalized;
  return "…" + normalized.slice(-(maxChars - 1)).trimStart();
}

/**
 * Detects whether a `USER_INPUT` JSONL record carries image/media attachments
 * and extracts the clean user-authored text strictly from `<USER_REQUEST>`.
 *
 * @param {Record<string, any>} entry Parsed JSONL line with `type === "USER_INPUT"`.
 * @returns {{ text: string, charLen: number, hasImage: boolean, isImageOnly: boolean }}
 */
export function extractUserRequest(entry) {
  const rawContent = typeof entry.content === "string" ? entry.content : "";

  let hasStructuredMedia = false;
  for (const field of MEDIA_ARRAY_FIELDS) {
    const val = entry[field];
    if (Array.isArray(val) && val.length > 0) {
      hasStructuredMedia = true;
      break;
    }
    if (typeof val === "number" && val > 0) {
      hasStructuredMedia = true;
      break;
    }
  }
  if (entry.has_images === true || entry.hasImage === true || entry.image_count > 0) {
    hasStructuredMedia = true;
  }

  const match = rawContent.match(USER_REQUEST_REGEX);
  let body = match ? match[1] : rawContent.replace(STRIP_META_REGEX, "");

  const hasMediaTagsInContent =
    MEDIA_TAG_REGEX.test(rawContent) || UPLOADED_IMAGE_META_REGEX.test(rawContent);
  MEDIA_TAG_REGEX.lastIndex = 0;

  let hadPlaceholderLine = false;
  const cleanedLines = body
    .replace(MEDIA_TAG_REGEX, "")
    .split(/\r?\n/)
    .filter((line) => {
      const trimmed = line.trim();
      if (IMAGE_PLACEHOLDER_LINE_REGEX.test(trimmed)) {
        hadPlaceholderLine = true;
        return false;
      }
      return true;
    });

  const text = cleanedLines.join("\n").trim();
  const charLen = [...text].length;

  const isExplicitEmptySubmission = charLen === 0 && (entry.source === "USER_EXPLICIT" || !entry.source);
  const hasImage =
    hasStructuredMedia || hasMediaTagsInContent || hadPlaceholderLine || isExplicitEmptySubmission;
  const isImageOnly = charLen === 0 && hasImage;

  return { text, charLen, hasImage, isImageOnly };
}

/**
 * Truncates long user text cleanly for LLM classification preview while preserving head and tail.
 *
 * @param {string} text Full cleaned user prompt text.
 * @param {number} maxChars Maximum preview characters.
 * @returns {string}
 */
export function buildClassificationPreview(text, maxChars = DEFAULT_PREVIEW_CHARS) {
  const chars = [...text];
  if (chars.length <= maxChars) return text;
  const headLen = Math.floor(maxChars * 0.7);
  const tailLen = maxChars - headLen - 24;
  return `${chars.slice(0, headLen).join("")}\n...[truncated ${chars.length - headLen - tailLen} chars]...\n${chars.slice(-tailLen).join("")}`;
}

/**
 * Streams `transcript_full.jsonl` read-only and returns only the requested `step_index` entries.
 * Fails fast if `transcript_full.jsonl` is missing when truncated fields require restoration.
 *
 * @param {string} fullPath Absolute path to `transcript_full.jsonl`.
 * @param {Set<number>} neededSteps Set of `step_index` values requiring full content.
 * @returns {Promise<Map<number, Record<string, any>>>}
 */
export async function hydrateTruncatedSteps(fullPath, neededSteps) {
  const restored = new Map();
  if (neededSteps.size === 0) return restored;

  if (!fs.existsSync(fullPath)) {
    throw new Error(
      `Truncated USER_INPUT requires restoration from missing file: ${fullPath}`
    );
  }

  const rl = readline.createInterface({
    input: fs.createReadStream(fullPath, { encoding: "utf8" }),
    crlfDelay: Infinity,
  });

  for await (const line of rl) {
    if (!line.trim()) continue;
    let obj;
    try {
      obj = JSON.parse(line);
    } catch {
      continue;
    }
    if (typeof obj.step_index === "number" && neededSteps.has(obj.step_index)) {
      restored.set(obj.step_index, obj);
      if (restored.size === neededSteps.size) break;
    }
  }

  rl.close();
  return restored;
}

/**
 * Extracts all user turns and deterministic context metrics from one session's transcript files.
 *
 * @param {{ id: string, title?: string, createTime?: string | null, updateTime?: string | null, archived?: boolean }} sessionMeta
 * @param {string} transcriptPath Path to `transcript.jsonl`.
 * @param {string} fullPath Path to `transcript_full.jsonl`.
 * @param {{ timeZone: string, hintChars?: number, previewChars?: number }} options
 * @returns {Promise<{ session: Record<string, any>, turns: Array<Record<string, any>> }>}
 */
export async function extractSessionTranscript(sessionMeta, transcriptPath, fullPath, options) {
  const hintChars = options.hintChars ?? DEFAULT_HINT_CHARS;
  const previewChars = options.previewChars ?? DEFAULT_PREVIEW_CHARS;

  const rawEntries = [];
  const neededFullSteps = new Set();

  const rl = readline.createInterface({
    input: fs.createReadStream(transcriptPath, { encoding: "utf8" }),
    crlfDelay: Infinity,
  });

  for await (const line of rl) {
    if (!line.trim()) continue;
    let entry;
    try {
      entry = JSON.parse(line);
    } catch (err) {
      throw new Error(`Malformed JSONL in ${transcriptPath}: ${err.message}`);
    }
    rawEntries.push(entry);

    const isExplicitUser =
      entry.type === "USER_INPUT" && (entry.source === "USER_EXPLICIT" || !entry.source);
    const truncated = Array.isArray(entry.truncated_fields) && entry.truncated_fields.includes("content");
    if (isExplicitUser && truncated && typeof entry.step_index === "number") {
      neededFullSteps.add(entry.step_index);
    }
  }
  rl.close();

  const restoredMap = await hydrateTruncatedSteps(fullPath, neededFullSteps);

  const turns = [];
  const modelsSet = new Set();
  let lastAiHint = "";
  let initialContextTokens = null;
  let peakContextTokens = 0;
  let totalOutputTokens = 0;
  let plannerResponses = 0;
  let restoredCount = 0;
  let turnIndexInSession = 0;

  for (const rawEntry of rawEntries) {
    if (rawEntry.type === "PLANNER_RESPONSE") {
      plannerResponses++;
      if (typeof rawEntry.model === "string" && rawEntry.model) {
        modelsSet.add(rawEntry.model);
      }

      const inTok = typeof rawEntry.input_tokens === "number" ? rawEntry.input_tokens : 0;
      const cacheTok = typeof rawEntry.cache_read_tokens === "number" ? rawEntry.cache_read_tokens : 0;
      const outTok = typeof rawEntry.output_tokens === "number" ? rawEntry.output_tokens : 0;
      const stepContextTokens = inTok + cacheTok;

      if (stepContextTokens > 0) {
        if (initialContextTokens === null) initialContextTokens = stepContextTokens;
        if (stepContextTokens > peakContextTokens) peakContextTokens = stepContextTokens;
      }
      totalOutputTokens += outTok;

      if (typeof rawEntry.content === "string" && rawEntry.content.trim().length > 0) {
        lastAiHint = extractTailHint(rawEntry.content, hintChars);
      }
      continue;
    }

    if (rawEntry.type !== "USER_INPUT") continue;
    if (rawEntry.source && rawEntry.source !== "USER_EXPLICIT") continue;

    const restoredEntry =
      typeof rawEntry.step_index === "number" ? restoredMap.get(rawEntry.step_index) : undefined;
    const effectiveEntry = restoredEntry ?? rawEntry;
    const restoredFromFull = Boolean(restoredEntry);
    if (restoredFromFull) restoredCount++;

    const { text, charLen, hasImage, isImageOnly } = extractUserRequest(effectiveEntry);
    const createdAtUtc = effectiveEntry.created_at ?? rawEntry.created_at;
    const { localDate, localHour } = formatLocalDateTime(createdAtUtc, options.timeZone);
    const stepIndex = typeof rawEntry.step_index === "number" ? rawEntry.step_index : turnIndexInSession;

    turns.push({
      id: `${sessionMeta.id}:${stepIndex}`,
      sessionId: sessionMeta.id,
      stepIndex,
      turnIndexInSession,
      createdAtUtc,
      localDate,
      localHour,
      charLen,
      hasImage,
      isImageOnly,
      restoredFromFull,
      prevAiHint: lastAiHint,
      textPreview: isImageOnly ? "" : buildClassificationPreview(text, previewChars),
    });

    turnIndexInSession++;
  }

  const textTurns = turns.filter((t) => !t.isImageOnly);
  const imageOnlyTurns = turns.length - textTurns.length;
  const dates = turns.map((t) => t.localDate).sort();

  return {
    session: {
      id: sessionMeta.id,
      title: sessionMeta.title ?? "(untitled)",
      archived: Boolean(sessionMeta.archived),
      firstLocalDate: dates[0] ?? null,
      lastLocalDate: dates[dates.length - 1] ?? null,
      totalUserTurns: turns.length,
      textTurns: textTurns.length,
      imageOnlyTurns,
      restoredFromFullCount: restoredCount,
      initialContextTokens,
      peakContextTokens: peakContextTokens > 0 ? peakContextTokens : null,
      totalOutputTokens,
      plannerResponses,
      models: [...modelsSet],
    },
    turns,
  };
}

/**
 * Packs text-bearing turns into ordered classification batches of at most `batchSize` turns,
 * keeping sessions contiguous whenever possible so the classifier sees natural session flow.
 *
 * @param {Array<Record<string, any>>} allTurns All extracted turns across sessions.
 * @param {number} batchSize Maximum turns per batch.
 * @returns {Array<{ batchIndex: number, items: Array<Record<string, any>> }>}
 */
export function buildClassificationBatches(allTurns, batchSize = DEFAULT_BATCH_SIZE) {
  if (!Number.isInteger(batchSize) || batchSize < 1) {
    throw new Error(`Invalid batch size: ${batchSize}`);
  }

  const textTurns = allTurns.filter((t) => !t.isImageOnly && t.charLen > 0);
  const bySession = new Map();
  for (const t of textTurns) {
    if (!bySession.has(t.sessionId)) bySession.set(t.sessionId, []);
    bySession.get(t.sessionId).push({
      id: t.id,
      sessionId: t.sessionId,
      turnIndex: t.turnIndexInSession,
      hasImage: t.hasImage,
      prevAiHint: t.prevAiHint,
      text: t.textPreview,
    });
  }

  const batches = [];
  let current = [];

  for (const sessionItems of bySession.values()) {
    if (current.length > 0 && sessionItems.length <= batchSize && current.length + sessionItems.length > batchSize) {
      batches.push({ batchIndex: batches.length, items: current });
      current = [];
    }

    for (const item of sessionItems) {
      current.push(item);
      if (current.length >= batchSize) {
        batches.push({ batchIndex: batches.length, items: current });
        current = [];
      }
    }
  }

  if (current.length > 0) {
    batches.push({ batchIndex: batches.length, items: current });
  }

  return batches;
}

/**
 * CLI entry point.
 *
 * @param {string[]} argv CLI arguments.
 */
export async function main(argv = process.argv.slice(2)) {
  const { values } = parseArgs({
    args: argv,
    options: {
      sessions: { type: "string" },
      "out-extracted": { type: "string" },
      "out-batches": { type: "string" },
      "brain-dir": { type: "string" },
      tz: { type: "string" },
      "batch-size": { type: "string" },
      "hint-chars": { type: "string" },
      "preview-chars": { type: "string" },
    },
    strict: true,
  });

  if (!values.sessions || !values["out-extracted"] || !values["out-batches"]) {
    throw new Error(
      "Missing required arguments: --sessions <path> --out-extracted <path> --out-batches <path>"
    );
  }

  const timeZone = resolveTimeZone(values.tz);
  const batchSize = values["batch-size"] ? Number(values["batch-size"]) : DEFAULT_BATCH_SIZE;
  const hintChars = values["hint-chars"] ? Number(values["hint-chars"]) : DEFAULT_HINT_CHARS;
  const previewChars = values["preview-chars"] ? Number(values["preview-chars"]) : DEFAULT_PREVIEW_CHARS;
  const brainDir = path.resolve(
    values["brain-dir"] ?? path.join(os.homedir(), ".gemini", "antigravity", "brain")
  );

  const manifestRaw = fs.readFileSync(path.resolve(values.sessions), "utf8");
  const manifest = JSON.parse(manifestRaw);
  if (!Array.isArray(manifest.sessions)) {
    throw new Error(`Invalid sessions manifest (missing sessions array): ${values.sessions}`);
  }

  const loadedSessions = [];
  const skippedSessions = [];
  const allTurns = [];

  for (const sessionMeta of manifest.sessions) {
    const logsDir = path.join(brainDir, sessionMeta.id, ".system_generated", "logs");
    const transcriptPath = path.join(logsDir, "transcript.jsonl");
    const fullPath = path.join(logsDir, "transcript_full.jsonl");

    if (!fs.existsSync(transcriptPath)) {
      skippedSessions.push({ id: sessionMeta.id, reason: "transcript_not_accessible_or_missing" });
      continue;
    }

    const { session, turns } = await extractSessionTranscript(
      sessionMeta,
      transcriptPath,
      fullPath,
      { timeZone, hintChars, previewChars }
    );
    loadedSessions.push(session);
    allTurns.push(...turns);
  }

  if (manifest.sessions.length > 0 && loadedSessions.length === 0) {
    throw new Error(
      `0 of ${manifest.sessions.length} session transcripts were readable under ${brainDir}. ` +
        `If running inside the terminal sandbox, retry extract.mjs with BypassSandbox=true.`
    );
  }

  const batches = buildClassificationBatches(allTurns, batchSize);
  const textTurnsCount = allTurns.filter((t) => !t.isImageOnly && t.charLen > 0).length;
  const imageOnlyCount = allTurns.filter((t) => t.isImageOnly).length;
  const restoredTotal = allTurns.filter((t) => t.restoredFromFull).length;

  const extractedPayload = {
    schemaVersion: 1,
    extractedAt: new Date().toISOString(),
    timeZone,
    projectId: manifest.projectId ?? null,
    excludedIds: manifest.excludedIds ?? [],
    summary: {
      discoveredSessions: manifest.sessions.length,
      loadedSessions: loadedSessions.length,
      skippedSessions: skippedSessions.length,
      totalUserTurns: allTurns.length,
      textTurns: textTurnsCount,
      imageOnlyTurns: imageOnlyCount,
      restoredFromFullCount: restoredTotal,
    },
    skippedSessions,
    sessions: loadedSessions,
    turns: allTurns,
  };

  const batchesPayload = {
    schemaVersion: 1,
    generatedAt: new Date().toISOString(),
    batchSize,
    totalTextTurns: textTurnsCount,
    batchCount: batches.length,
    batches,
  };

  const outExtracted = path.resolve(values["out-extracted"]);
  const outBatches = path.resolve(values["out-batches"]);
  fs.mkdirSync(path.dirname(outExtracted), { recursive: true });
  fs.mkdirSync(path.dirname(outBatches), { recursive: true });
  fs.writeFileSync(outExtracted, JSON.stringify(extractedPayload, null, 2) + "\n", "utf8");
  fs.writeFileSync(outBatches, JSON.stringify(batchesPayload, null, 2) + "\n", "utf8");

  console.log(
    `[extract] tz=${timeZone} sessions=${loadedSessions.length}/${manifest.sessions.length} ` +
      `turns=${allTurns.length} (text=${textTurnsCount}, imageOnly=${imageOnlyCount}, restoredFull=${restoredTotal}) ` +
      `batches=${batches.length}`
  );
}

const isDirectRun =
  process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;

if (isDirectRun) {
  main().catch((err) => {
    console.error(`[extract] ERROR: ${err.message}`);
    process.exit(1);
  });
}
