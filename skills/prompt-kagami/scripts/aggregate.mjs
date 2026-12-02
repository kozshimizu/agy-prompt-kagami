/**
 * @fileoverview Deterministic 6-metric aggregation engine for Prompt Kagami.
 *
 * Joins `extracted.json` and `classified.json` strictly by turn ID (failing fast if
 * any text turn lacks a valid classification) and computes all 6 statistical pillars
 * deterministically with zero LLM arithmetic:
 * 1. 7-genre distribution (5 core + 2 peripheral; overall + last 30d vs previous 30d)
 * 2. Prompt length distribution (text turns only + dedicated image-only counter)
 * 3. Pre-GO decision depth (4-line session state machine without special-case hacks)
 * 4. Active cognition signals (`clarify` / `challenge`)
 * 5. Post-GO steering corrections (`g === 5` counts after oneshot vs deliberated GO)
 * 6. Context weight (initial & peak tokens) and session length distribution
 */

import fs from "node:fs";
import path from "node:path";
import { parseArgs } from "node:util";
import { pathToFileURL } from "node:url";

export const GENRE_DEFS = [
  { g: 1, key: "explore", group: "core", label: "1. Explore & Understand", shortLabel: "Explore" },
  { g: 2, key: "design", group: "core", label: "2. Design & Spec", shortLabel: "Design" },
  { g: 3, key: "implement", group: "core", label: "3. Implement & Change", shortLabel: "Implement" },
  { g: 4, key: "verify", group: "core", label: "4. Verify & Debug", shortLabel: "Verify" },
  { g: 5, key: "steer", group: "core", label: "5. Steer & Correct", shortLabel: "Steer" },
  { g: 6, key: "meta", group: "peripheral", label: "6. Meta & Harness", shortLabel: "Meta" },
  { g: 7, key: "chores", group: "peripheral", label: "7. Chores & Other", shortLabel: "Chores" },
];

const ISO_DATE_REGEX = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Rounds a number to 1 decimal place.
 *
 * @param {number} n
 * @returns {number}
 */
export function round1(n) {
  return Math.round(n * 10) / 10;
}

/**
 * Computes percentage rounded to 1 decimal place; returns 0 when denominator is 0.
 *
 * @param {number} part
 * @param {number} total
 * @returns {number}
 */
export function pct1(part, total) {
  if (!total) return 0;
  return round1((part / total) * 100);
}

/**
 * Computes median of a numeric array; returns null when empty.
 *
 * @param {number[]} values
 * @returns {number | null}
 */
export function median(values) {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 1) return round1(sorted[mid]);
  return round1((sorted[mid - 1] + sorted[mid]) / 2);
}

/**
 * Computes arithmetic mean rounded to 1 decimal place; returns null when empty.
 *
 * @param {number[]} values
 * @returns {number | null}
 */
export function mean(values) {
  if (values.length === 0) return null;
  const sum = values.reduce((acc, v) => acc + v, 0);
  return round1(sum / values.length);
}

/**
 * Computes nearest-rank percentile `p` (0..100); returns null when empty.
 *
 * @param {number[]} values
 * @param {number} p Percentile between 0 and 100.
 * @returns {number | null}
 */
export function percentile(values, p) {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return round1(sorted[idx]);
}

/**
 * Adds a signed integer number of calendar days to an ISO `YYYY-MM-DD` date string.
 *
 * @param {string} isoDate Date in `YYYY-MM-DD`.
 * @param {number} deltaDays Days to add (may be negative).
 * @returns {string}
 */
export function addCalendarDays(isoDate, deltaDays) {
  const [y, m, d] = isoDate.split("-").map(Number);
  const utc = new Date(Date.UTC(y, m - 1, d + deltaDays));
  const yy = String(utc.getUTCFullYear()).padStart(4, "0");
  const mm = String(utc.getUTCMonth() + 1).padStart(2, "0");
  const dd = String(utc.getUTCDate()).padStart(2, "0");
  return `${yy}-${mm}-${dd}`;
}

/**
 * Resolves the comparison windows:
 * - Default: last 30 calendar days anchored at `maxLocalDate` vs the preceding 30 calendar days.
 * - Explicit `--split-date`: `< splitDate` vs `>= splitDate`.
 * Never fabricates an implicit split when the previous window has 0 turns.
 *
 * @param {string[]} allLocalDates Local dates from all turns.
 * @param {string | undefined} splitDate Optional explicit `YYYY-MM-DD` boundary.
 * @returns {{
 *   mode: "rolling_30d" | "split_date",
 *   minDate: string | null,
 *   maxDate: string | null,
 *   splitDate: string | null,
 *   previousRange: { start: string, end: string } | null,
 *   recentRange: { start: string, end: string } | null,
 *   previousLabel: string,
 *   recentLabel: string,
 *   hasComparison: boolean
 * }}
 */
export function resolveComparisonWindows(allLocalDates, splitDate) {
  if (splitDate !== undefined && splitDate !== null && splitDate !== "") {
    if (!ISO_DATE_REGEX.test(splitDate)) {
      throw new Error(`Invalid --split-date format (expected YYYY-MM-DD): ${splitDate}`);
    }
  }

  const sorted = [...allLocalDates].filter(Boolean).sort();
  if (sorted.length === 0) {
    return {
      mode: splitDate ? "split_date" : "rolling_30d",
      minDate: null,
      maxDate: null,
      splitDate: splitDate || null,
      previousRange: null,
      recentRange: null,
      previousLabel: "Previous",
      recentLabel: "Recent",
      hasComparison: false,
    };
  }

  const minDate = sorted[0];
  const maxDate = sorted[sorted.length - 1];

  if (splitDate) {
    const prevEnd = addCalendarDays(splitDate, -1);
    const prevCount = sorted.filter((d) => d < splitDate).length;
    const recentCount = sorted.filter((d) => d >= splitDate).length;
    return {
      mode: "split_date",
      minDate,
      maxDate,
      splitDate,
      previousRange: { start: minDate, end: prevEnd },
      recentRange: { start: splitDate, end: maxDate },
      previousLabel: `Before ${splitDate} (${minDate}..${prevEnd})`,
      recentLabel: `From ${splitDate} (${splitDate}..${maxDate})`,
      hasComparison: prevCount > 0 && recentCount > 0,
    };
  }

  const recentStart = addCalendarDays(maxDate, -29);
  const recentEnd = maxDate;
  const previousStart = addCalendarDays(maxDate, -59);
  const previousEnd = addCalendarDays(maxDate, -30);

  const prevCount = sorted.filter((d) => d >= previousStart && d <= previousEnd).length;
  const recentCount = sorted.filter((d) => d >= recentStart && d <= recentEnd).length;

  return {
    mode: "rolling_30d",
    minDate,
    maxDate,
    splitDate: null,
    previousRange: { start: previousStart, end: previousEnd },
    recentRange: { start: recentStart, end: recentEnd },
    previousLabel: `Previous 30d (${previousStart}..${previousEnd})`,
    recentLabel: `Last 30d (${recentStart}..${recentEnd})`,
    hasComparison: prevCount > 0 && recentCount > 0,
  };
}

/**
 * Checks whether a local date falls inside an inclusive `[start, end]` range.
 *
 * @param {string | null} date
 * @param {{ start: string, end: string } | null} range
 * @returns {boolean}
 */
function inDateRange(date, range) {
  if (!date || !range) return false;
  return date >= range.start && date <= range.end;
}

/**
 * Executes the deterministic per-session state machine for Metric 3 (Pre-GO Decision Depth)
 * and Metric 5 (Post-GO Steering Corrections) over full chronological sessions.
 *
 * Pre-GO depth rules:
 * - `g ∈ {1, 2, 5}` -> `deliberationCount += 1`
 * - `g === 3` (`go ∈ {"approve", "oneshot"}`) -> record GO event with `preTurns = deliberationCount`, reset to `0`
 * - `g === 3` (`go === "none"`) or `g === 4` -> reset `deliberationCount = 0`
 * - `g ∈ {6, 7}` -> pass-through without resetting `deliberationCount`
 *
 * Post-GO correction rules:
 * - For each recorded GO event (`g === 3 && go !== "none"`), count `g === 5` turns
 *   strictly after that GO event and before the next `g === 3` GO event (or session end).
 *
 * @param {Array<Record<string, any>>} joinedTurns Turns joined with classification fields.
 * @returns {Array<{ turnId: string, sessionId: string, localDate: string, go: "approve" | "oneshot", preTurns: number, postCorrections: number }>}
 */
export function computeGoEvents(joinedTurns) {
  const bySession = new Map();
  for (const turn of joinedTurns) {
    if (!bySession.has(turn.sessionId)) bySession.set(turn.sessionId, []);
    bySession.get(turn.sessionId).push(turn);
  }

  const goEvents = [];

  for (const sessionTurns of bySession.values()) {
    const ordered = [...sessionTurns].sort((a, b) => a.turnIndexInSession - b.turnIndexInSession);
    const sessionEvents = [];
    let deliberationCount = 0;
    let activeGoEvent = null;

    for (const turn of ordered) {
      if (turn.isImageOnly || turn.charLen === 0) continue;
      const g = turn.g;
      const go = turn.go;

      if (g === 5 && activeGoEvent !== null) {
        activeGoEvent.postCorrections += 1;
      }

      if (g === 1 || g === 2 || g === 5) {
        deliberationCount += 1;
      } else if (g === 3) {
        if (go === "approve" || go === "oneshot") {
          const ev = {
            turnId: turn.id,
            sessionId: turn.sessionId,
            localDate: turn.localDate,
            go,
            preTurns: deliberationCount,
            postCorrections: 0,
          };
          sessionEvents.push(ev);
          activeGoEvent = ev;
        }
        deliberationCount = 0;
      } else if (g === 4) {
        deliberationCount = 0;
      }
    }

    goEvents.push(...sessionEvents);
  }

  return goEvents;
}

/**
 * Summarizes post-GO `⑤` correction counts for a subset of GO events.
 *
 * @param {Array<{ postCorrections: number }>} events
 * @returns {{
 *   goCount: number,
 *   totalCorrections: number,
 *   avgCorrections: number | null,
 *   zeroCorrectionCount: number,
 *   zeroCorrectionPct: number,
 *   withCorrectionCount: number,
 *   withCorrectionPct: number
 * }}
 */
function summarizePostGoBucket(events) {
  const goCount = events.length;
  const totalCorrections = events.reduce((acc, e) => acc + e.postCorrections, 0);
  const zeroCorrectionCount = events.filter((e) => e.postCorrections === 0).length;
  const withCorrectionCount = goCount - zeroCorrectionCount;
  return {
    goCount,
    totalCorrections,
    avgCorrections: goCount > 0 ? round1(totalCorrections / goCount) : null,
    zeroCorrectionCount,
    zeroCorrectionPct: pct1(zeroCorrectionCount, goCount),
    withCorrectionCount,
    withCorrectionPct: pct1(withCorrectionCount, goCount),
  };
}

/**
 * Aggregates all 6 deterministic metrics for one slice (overall, previous, or recent).
 *
 * @param {Array<Record<string, any>>} sliceTurns All turns (text + image-only) in the slice.
 * @param {Array<Record<string, any>>} sliceGoEvents GO events whose `localDate` falls in the slice.
 * @param {Array<Record<string, any>>} sliceSessions Session summaries falling in the slice.
 * @returns {Record<string, any>}
 */
export function aggregateSlice(sliceTurns, sliceGoEvents, sliceSessions) {
  const totalTurns = sliceTurns.length;
  const imageOnlyTurns = sliceTurns.filter((t) => t.isImageOnly);
  const textTurns = sliceTurns.filter((t) => !t.isImageOnly && t.charLen > 0);
  const textCount = textTurns.length;
  const textWithImageCount = textTurns.filter((t) => t.hasImage).length;

  const genreCounts = new Map(GENRE_DEFS.map((d) => [d.g, 0]));
  const lengthsByGenre = new Map(GENRE_DEFS.map((d) => [d.g, []]));
  let clarifyCount = 0;
  let challengeCount = 0;
  let eitherSignalCount = 0;
  let bothSignalCount = 0;

  for (const t of textTurns) {
    genreCounts.set(t.g, (genreCounts.get(t.g) ?? 0) + 1);
    lengthsByGenre.get(t.g).push(t.charLen);
    const hasClarify = t.signals.includes("clarify");
    const hasChallenge = t.signals.includes("challenge");
    if (hasClarify) clarifyCount++;
    if (hasChallenge) challengeCount++;
    if (hasClarify || hasChallenge) eitherSignalCount++;
    if (hasClarify && hasChallenge) bothSignalCount++;
  }

  const genres = GENRE_DEFS.map((def) => {
    const count = genreCounts.get(def.g) ?? 0;
    return {
      ...def,
      count,
      pct: pct1(count, textCount),
    };
  });

  const coreCount = genres.filter((x) => x.group === "core").reduce((a, b) => a + b.count, 0);
  const peripheralCount = genres
    .filter((x) => x.group === "peripheral")
    .reduce((a, b) => a + b.count, 0);

  const allTextLengths = textTurns.map((t) => t.charLen);
  const shortCount = allTextLengths.filter((len) => len <= 20).length;
  const longCount = allTextLengths.filter((len) => len >= 100).length;

  const lengthByGenre = GENRE_DEFS.map((def) => {
    const arr = lengthsByGenre.get(def.g);
    return {
      g: def.g,
      label: def.label,
      shortLabel: def.shortLabel,
      count: arr.length,
      median: median(arr),
      mean: mean(arr),
    };
  });

  const totalGo = sliceGoEvents.length;
  const zeroOneshot = sliceGoEvents.filter((e) => e.preTurns === 0 && e.go === "oneshot");
  const zeroApprove = sliceGoEvents.filter((e) => e.preTurns === 0 && e.go === "approve");
  const d1to2 = sliceGoEvents.filter((e) => e.preTurns >= 1 && e.preTurns <= 2);
  const d3to5 = sliceGoEvents.filter((e) => e.preTurns >= 3 && e.preTurns <= 5);
  const d6plus = sliceGoEvents.filter((e) => e.preTurns >= 6);
  const deliberatedApprove = sliceGoEvents.filter((e) => e.preTurns >= 1 && e.go === "approve");
  const deliberatedOneshot = sliceGoEvents.filter((e) => e.preTurns >= 1 && e.go === "oneshot");
  const preTurnsValues = sliceGoEvents.map((e) => e.preTurns);

  const initialTokensList = sliceSessions
    .map((s) => s.initialContextTokens)
    .filter((v) => typeof v === "number" && v > 0);
  const peakTokensList = sliceSessions
    .map((s) => s.peakContextTokens)
    .filter((v) => typeof v === "number" && v > 0);
  const sessionTurnsList = sliceSessions.map((s) => s.totalUserTurns);

  const sessionLengthBuckets = [
    { key: "1-5", label: "1-5 turns", count: sessionTurnsList.filter((n) => n >= 1 && n <= 5).length },
    { key: "6-15", label: "6-15 turns", count: sessionTurnsList.filter((n) => n >= 6 && n <= 15).length },
    { key: "16-30", label: "16-30 turns", count: sessionTurnsList.filter((n) => n >= 16 && n <= 30).length },
    { key: "31+", label: "31+ turns", count: sessionTurnsList.filter((n) => n >= 31).length },
  ].map((b) => ({ ...b, pct: pct1(b.count, sliceSessions.length) }));

  const peakTokenBuckets = [
    { key: "<30k", label: "<30k", count: peakTokensList.filter((n) => n < 30_000).length },
    { key: "30k-80k", label: "30k-80k", count: peakTokensList.filter((n) => n >= 30_000 && n < 80_000).length },
    { key: "80k-150k", label: "80k-150k", count: peakTokensList.filter((n) => n >= 80_000 && n < 150_000).length },
    { key: "150k+", label: "150k+", count: peakTokensList.filter((n) => n >= 150_000).length },
  ].map((b) => ({ ...b, pct: pct1(b.count, peakTokensList.length) }));

  const initialContextSeries = [...sliceSessions]
    .filter((s) => typeof s.initialContextTokens === "number" && s.initialContextTokens > 0)
    .sort((a, b) => (a.firstLocalDate || "").localeCompare(b.firstLocalDate || ""))
    .map((s) => ({
      sessionId: s.id,
      date: s.firstLocalDate,
      title: s.title,
      tokens: s.initialContextTokens,
      peakTokens: s.peakContextTokens,
      turns: s.totalUserTurns,
    }));

  const modelCounts = new Map();
  for (const s of sliceSessions) {
    for (const m of s.models || []) {
      modelCounts.set(m, (modelCounts.get(m) ?? 0) + 1);
    }
  }
  const models = [...modelCounts.entries()]
    .map(([model, sessionCount]) => ({ model, sessionCount }))
    .sort((a, b) => b.sessionCount - a.sessionCount);

  return {
    counts: {
      sessions: sliceSessions.length,
      totalTurns,
      textTurns: textCount,
      imageOnlyTurns: imageOnlyTurns.length,
      imageOnlyPct: pct1(imageOnlyTurns.length, totalTurns),
      textWithImageTurns: textWithImageCount,
    },
    genres: {
      items: genres,
      coreCount,
      corePct: pct1(coreCount, textCount),
      peripheralCount,
      peripheralPct: pct1(peripheralCount, textCount),
    },
    promptLength: {
      count: textCount,
      median: median(allTextLengths),
      mean: mean(allTextLengths),
      p90: percentile(allTextLengths, 90),
      shortCount,
      shortPct: pct1(shortCount, textCount),
      longCount,
      longPct: pct1(longCount, textCount),
      byGenre: lengthByGenre,
      imageOnly: {
        count: imageOnlyTurns.length,
        totalTurns,
        pct: pct1(imageOnlyTurns.length, totalTurns),
        textWithImageCount,
      },
    },
    decisionDepth: {
      totalGo,
      oneshotTotal: sliceGoEvents.filter((e) => e.go === "oneshot").length,
      approveTotal: sliceGoEvents.filter((e) => e.go === "approve").length,
      medianPreTurns: median(preTurnsValues),
      meanPreTurns: mean(preTurnsValues),
      buckets: {
        zeroTotal: { count: zeroOneshot.length + zeroApprove.length, pct: pct1(zeroOneshot.length + zeroApprove.length, totalGo) },
        zeroOneshot: { count: zeroOneshot.length, pct: pct1(zeroOneshot.length, totalGo) },
        zeroApprove: { count: zeroApprove.length, pct: pct1(zeroApprove.length, totalGo) },
        d1to2: { count: d1to2.length, pct: pct1(d1to2.length, totalGo) },
        d3to5: { count: d3to5.length, pct: pct1(d3to5.length, totalGo) },
        d6plus: { count: d6plus.length, pct: pct1(d6plus.length, totalGo) },
      },
    },
    signals: {
      textTurns: textCount,
      clarify: { count: clarifyCount, pct: pct1(clarifyCount, textCount) },
      challenge: { count: challengeCount, pct: pct1(challengeCount, textCount) },
      either: { count: eitherSignalCount, pct: pct1(eitherSignalCount, textCount) },
      both: { count: bothSignalCount, pct: pct1(bothSignalCount, textCount) },
    },
    postGoCorrections: {
      allGo: summarizePostGoBucket(sliceGoEvents),
      zeroOneshot: summarizePostGoBucket(zeroOneshot),
      zeroApprove: summarizePostGoBucket(zeroApprove),
      deliberatedApprove: summarizePostGoBucket(deliberatedApprove),
      deliberatedOneshot: summarizePostGoBucket(deliberatedOneshot),
    },
    contextAndSessions: {
      sessionCount: sliceSessions.length,
      initialContext: {
        measuredSessions: initialTokensList.length,
        median: median(initialTokensList),
        mean: mean(initialTokensList),
        min: initialTokensList.length ? Math.min(...initialTokensList) : null,
        max: initialTokensList.length ? Math.max(...initialTokensList) : null,
        series: initialContextSeries,
      },
      peakContext: {
        measuredSessions: peakTokensList.length,
        median: median(peakTokensList),
        mean: mean(peakTokensList),
        max: peakTokensList.length ? Math.max(...peakTokensList) : null,
        buckets: peakTokenBuckets,
      },
      sessionLength: {
        median: median(sessionTurnsList),
        mean: mean(sessionTurnsList),
        max: sessionTurnsList.length ? Math.max(...sessionTurnsList) : null,
        buckets: sessionLengthBuckets,
      },
      models,
    },
  };
}

/**
 * Joins extracted turns with classification records and builds the complete `stats.json` payload.
 * Fails fast if any text turn is missing from `classified.items`.
 *
 * @param {Record<string, any>} extracted Parsed `extracted.json`.
 * @param {Record<string, any>} classified Parsed `classified.json`.
 * @param {{ splitDate?: string }} [options]
 * @returns {Record<string, any>}
 */
export function buildStats(extracted, classified, options = {}) {
  const classifiedMap = new Map();
  for (const item of classified.items || []) {
    classifiedMap.set(item.id, item);
  }

  const missingIds = [];
  const joinedTurns = (extracted.turns || []).map((t) => {
    if (t.isImageOnly || t.charLen === 0) {
      return { ...t, g: null, go: "none", signals: [] };
    }
    const cls = classifiedMap.get(t.id);
    if (!cls) {
      missingIds.push(t.id);
      return t;
    }
    return {
      ...t,
      g: cls.g,
      go: cls.go,
      signals: Array.isArray(cls.signals) ? cls.signals : [],
    };
  });

  if (missingIds.length > 0) {
    throw new Error(
      `Fail-Fast: ${missingIds.length} text turn(s) missing from classified.json. Sample: ${missingIds.slice(0, 10).join(", ")}`
    );
  }

  const allLocalDates = joinedTurns.map((t) => t.localDate);
  const windows = resolveComparisonWindows(allLocalDates, options.splitDate);
  const allGoEvents = computeGoEvents(joinedTurns);
  const sessions = extracted.sessions || [];

  const overall = aggregateSlice(joinedTurns, allGoEvents, sessions);

  let comparison = null;
  if (windows.hasComparison) {
    const prevTurns = joinedTurns.filter((t) => inDateRange(t.localDate, windows.previousRange));
    const recentTurns = joinedTurns.filter((t) => inDateRange(t.localDate, windows.recentRange));
    const prevGo = allGoEvents.filter((e) => inDateRange(e.localDate, windows.previousRange));
    const recentGo = allGoEvents.filter((e) => inDateRange(e.localDate, windows.recentRange));
    const prevSessions = sessions.filter((s) =>
      inDateRange(s.lastLocalDate || s.firstLocalDate, windows.previousRange)
    );
    const recentSessions = sessions.filter((s) =>
      inDateRange(s.lastLocalDate || s.firstLocalDate, windows.recentRange)
    );

    const previous = aggregateSlice(prevTurns, prevGo, prevSessions);
    const recent = aggregateSlice(recentTurns, recentGo, recentSessions);

    const genreDeltas = GENRE_DEFS.map((def, idx) => ({
      g: def.g,
      label: def.label,
      previousPct: previous.genres.items[idx].pct,
      recentPct: recent.genres.items[idx].pct,
      deltaPt: round1(recent.genres.items[idx].pct - previous.genres.items[idx].pct),
    }));

    comparison = {
      previousLabel: windows.previousLabel,
      recentLabel: windows.recentLabel,
      previous,
      recent,
      deltas: {
        genres: genreDeltas,
        clarifyPt: round1(recent.signals.clarify.pct - previous.signals.clarify.pct),
        challengePt: round1(recent.signals.challenge.pct - previous.signals.challenge.pct),
        shortPromptPt: round1(recent.promptLength.shortPct - previous.promptLength.shortPct),
        longPromptPt: round1(recent.promptLength.longPct - previous.promptLength.longPct),
        zeroGoPt: round1(
          recent.decisionDepth.buckets.zeroTotal.pct - previous.decisionDepth.buckets.zeroTotal.pct
        ),
        initialContextMedianDiff:
          recent.contextAndSessions.initialContext.median !== null &&
          previous.contextAndSessions.initialContext.median !== null
            ? round1(
                recent.contextAndSessions.initialContext.median -
                  previous.contextAndSessions.initialContext.median
              )
            : null,
      },
    };
  }

  return {
    schemaVersion: 1,
    generatedAt: new Date().toISOString(),
    timeZone: extracted.timeZone,
    projectId: extracted.projectId ?? null,
    excludedIds: extracted.excludedIds ?? [],
    extractionSummary: extracted.summary,
    classificationSummary: {
      modelTier: classified.modelTier ?? "flash",
      totalClassified: classified.totalClassified ?? classifiedMap.size,
      repairRoundsUsed: classified.repairRoundsUsed ?? 0,
    },
    windows,
    overall,
    comparison,
  };
}

/**
 * CLI entry point.
 *
 * @param {string[]} argv CLI arguments.
 */
export function main(argv = process.argv.slice(2)) {
  const { values } = parseArgs({
    args: argv,
    options: {
      extracted: { type: "string" },
      classified: { type: "string" },
      out: { type: "string" },
      "split-date": { type: "string" },
    },
    strict: true,
  });

  if (!values.extracted || !values.classified || !values.out) {
    throw new Error(
      "Missing required arguments: --extracted <path> --classified <path> --out <stats.json>"
    );
  }

  const extracted = JSON.parse(fs.readFileSync(path.resolve(values.extracted), "utf8"));
  const classified = JSON.parse(fs.readFileSync(path.resolve(values.classified), "utf8"));
  const stats = buildStats(extracted, classified, { splitDate: values["split-date"] });

  const outPath = path.resolve(values.out);
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  fs.writeFileSync(outPath, JSON.stringify(stats, null, 2) + "\n", "utf8");

  console.log(
    `[aggregate] sessions=${stats.overall.counts.sessions} textTurns=${stats.overall.counts.textTurns} ` +
      `imageOnly=${stats.overall.counts.imageOnlyTurns} goEvents=${stats.overall.decisionDepth.totalGo} ` +
      `comparison=${stats.windows.hasComparison ? stats.windows.mode : "none"} -> ${outPath}`
  );
}

const isDirectRun =
  process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;

if (isDirectRun) {
  try {
    main();
  } catch (err) {
    console.error(`[aggregate] ERROR: ${err.message}`);
    process.exit(1);
  }
}
