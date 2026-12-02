import test from "node:test";
import assert from "node:assert/strict";

import {
  buildStats,
  computeGoEvents,
  resolveComparisonWindows,
} from "../skills/prompt-kagami/scripts/aggregate.mjs";

test("resolveComparisonWindows computes rolling 30d vs previous 30d and refuses implicit split when previous is empty", () => {
  const shortRepo = resolveComparisonWindows(["2026-11-20", "2026-12-01"]);
  assert.equal(shortRepo.mode, "rolling_30d");
  assert.equal(shortRepo.hasComparison, false);

  const twoMonthRepo = resolveComparisonWindows(["2026-10-15", "2026-10-25", "2026-11-20", "2026-12-01"]);
  assert.equal(twoMonthRepo.hasComparison, true);
  assert.deepEqual(twoMonthRepo.recentRange, { start: "2026-11-02", end: "2026-12-01" });
  assert.deepEqual(twoMonthRepo.previousRange, { start: "2026-10-03", end: "2026-11-01" });

  const explicit = resolveComparisonWindows(["2026-11-10", "2026-11-20"], "2026-11-15");
  assert.equal(explicit.mode, "split_date");
  assert.equal(explicit.hasComparison, true);
  assert.deepEqual(explicit.previousRange, { start: "2026-11-10", end: "2026-11-14" });
  assert.deepEqual(explicit.recentRange, { start: "2026-11-15", end: "2026-11-20" });

  assert.throws(() => resolveComparisonWindows(["2026-12-01"], "2026/12/01"), /Invalid --split-date/);
});

test("computeGoEvents implements exact 4-line pre-GO state machine and post-GO correction counter", () => {
  const turns = [
    { id: "s1:0", sessionId: "s1", turnIndexInSession: 0, localDate: "2026-12-01", charLen: 50, isImageOnly: false, g: 1, go: "none" },
    { id: "s1:1", sessionId: "s1", turnIndexInSession: 1, localDate: "2026-12-01", charLen: 50, isImageOnly: false, g: 2, go: "none" },
    { id: "s1:2", sessionId: "s1", turnIndexInSession: 2, localDate: "2026-12-01", charLen: 20, isImageOnly: false, g: 6, go: "none" },
    { id: "s1:3", sessionId: "s1", turnIndexInSession: 3, localDate: "2026-12-01", charLen: 20, isImageOnly: false, g: 7, go: "none" },
    { id: "s1:4", sessionId: "s1", turnIndexInSession: 4, localDate: "2026-12-01", charLen: 10, isImageOnly: false, g: 3, go: "approve" },
    { id: "s1:5", sessionId: "s1", turnIndexInSession: 5, localDate: "2026-12-01", charLen: 15, isImageOnly: false, g: 4, go: "none" },
    { id: "s1:6", sessionId: "s1", turnIndexInSession: 6, localDate: "2026-12-01", charLen: 25, isImageOnly: false, g: 5, go: "none" },
    { id: "s1:7", sessionId: "s1", turnIndexInSession: 7, localDate: "2026-12-01", charLen: 40, isImageOnly: false, g: 3, go: "oneshot" },
    { id: "s1:8", sessionId: "s1", turnIndexInSession: 8, localDate: "2026-12-01", charLen: 30, isImageOnly: false, g: 5, go: "none" },
    { id: "s1:9", sessionId: "s1", turnIndexInSession: 9, localDate: "2026-12-01", charLen: 30, isImageOnly: false, g: 5, go: "none" },
    { id: "s2:0", sessionId: "s2", turnIndexInSession: 0, localDate: "2026-12-01", charLen: 40, isImageOnly: false, g: 3, go: "oneshot" },
  ];

  const events = computeGoEvents(turns);
  assert.equal(events.length, 3);

  assert.equal(events[0].turnId, "s1:4");
  assert.equal(events[0].preTurns, 2);
  assert.equal(events[0].postCorrections, 1);

  assert.equal(events[1].turnId, "s1:7");
  assert.equal(events[1].preTurns, 1);
  assert.equal(events[1].postCorrections, 2);

  assert.equal(events[2].turnId, "s2:0");
  assert.equal(events[2].preTurns, 0);
  assert.equal(events[2].postCorrections, 0);
});

test("buildStats computes all 6 metrics accurately, excludes image-only from length/genres, and fails fast on missing IDs", () => {
  const extracted = {
    timeZone: "Asia/Tokyo",
    summary: { discoveredSessions: 2, loadedSessions: 2 },
    sessions: [
      {
        id: "s-prev",
        title: "Old session",
        firstLocalDate: "2026-10-15",
        lastLocalDate: "2026-10-15",
        totalUserTurns: 3,
        textTurns: 2,
        imageOnlyTurns: 1,
        initialContextTokens: 12000,
        peakContextTokens: 28000,
        models: ["gemini-4-neon"],
      },
      {
        id: "s-recent",
        title: "New session",
        firstLocalDate: "2026-11-25",
        lastLocalDate: "2026-11-25",
        totalUserTurns: 3,
        textTurns: 3,
        imageOnlyTurns: 0,
        initialContextTokens: 18000,
        peakContextTokens: 45000,
        models: ["gemini-4-neon"],
      },
    ],
    turns: [
      { id: "s-prev:0", sessionId: "s-prev", turnIndexInSession: 0, localDate: "2026-10-15", charLen: 15, hasImage: false, isImageOnly: false },
      { id: "s-prev:1", sessionId: "s-prev", turnIndexInSession: 1, localDate: "2026-10-15", charLen: 0, hasImage: true, isImageOnly: true },
      { id: "s-prev:2", sessionId: "s-prev", turnIndexInSession: 2, localDate: "2026-10-15", charLen: 120, hasImage: false, isImageOnly: false },
      { id: "s-recent:0", sessionId: "s-recent", turnIndexInSession: 0, localDate: "2026-11-25", charLen: 80, hasImage: false, isImageOnly: false },
      { id: "s-recent:1", sessionId: "s-recent", turnIndexInSession: 1, localDate: "2026-11-25", charLen: 10, hasImage: false, isImageOnly: false },
      { id: "s-recent:2", sessionId: "s-recent", turnIndexInSession: 2, localDate: "2026-11-25", charLen: 45, hasImage: false, isImageOnly: false },
    ],
  };

  const classified = {
    modelTier: "flash",
    totalClassified: 5,
    repairRoundsUsed: 0,
    items: [
      { id: "s-prev:0", g: 3, go: "oneshot", signals: [] },
      { id: "s-prev:2", g: 5, go: "none", signals: ["challenge"] },
      { id: "s-recent:0", g: 2, go: "none", signals: ["clarify", "challenge"] },
      { id: "s-recent:1", g: 3, go: "approve", signals: [] },
      { id: "s-recent:2", g: 4, go: "none", signals: [] },
    ],
  };

  const stats = buildStats(extracted, classified);
  assert.equal(stats.overall.counts.totalTurns, 6);
  assert.equal(stats.overall.counts.textTurns, 5);
  assert.equal(stats.overall.counts.imageOnlyTurns, 1);
  assert.equal(stats.overall.promptLength.count, 5);
  assert.equal(stats.overall.promptLength.median, 45);
  assert.equal(stats.overall.promptLength.shortCount, 2);
  assert.equal(stats.overall.promptLength.longCount, 1);
  assert.equal(stats.overall.signals.clarify.count, 1);
  assert.equal(stats.overall.signals.challenge.count, 2);
  assert.equal(stats.overall.postGoCorrections.zeroOneshot.avgCorrections, 1);
  assert.equal(stats.overall.postGoCorrections.deliberatedApprove.avgCorrections, 0);
  assert.equal(stats.overall.contextAndSessions.initialContext.median, 15000);
  assert.equal(stats.windows.hasComparison, true);
  assert.equal(stats.comparison.deltas.initialContextMedianDiff, 6000);

  assert.throws(
    () => buildStats(extracted, { items: classified.items.slice(0, 4) }),
    /Fail-Fast: 1 text turn/
  );
});
