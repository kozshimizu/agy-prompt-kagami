import test from "node:test";
import assert from "node:assert/strict";

import { buildStats } from "../skills/prompt-kagami/scripts/aggregate.mjs";
import {
  formatGeneratedAt,
  renderHtml,
  renderMarkdown,
  resolveLang,
} from "../skills/prompt-kagami/scripts/render.mjs";

function makeFixtureStats(withComparison = true) {
  const extracted = {
    timeZone: "Asia/Tokyo",
    summary: { discoveredSessions: 2, loadedSessions: 2 },
    sessions: [
      {
        id: "s1",
        title: "<script>alert('xss')</script> Prev",
        firstLocalDate: withComparison ? "2026-10-10" : "2026-11-20",
        lastLocalDate: withComparison ? "2026-10-10" : "2026-11-20",
        totalUserTurns: 2,
        textTurns: 2,
        imageOnlyTurns: 0,
        initialContextTokens: 14000,
        peakContextTokens: 32000,
        models: ["gemini-4-neon"],
      },
      {
        id: "s2",
        title: "Recent Session",
        firstLocalDate: "2026-12-01",
        lastLocalDate: "2026-12-01",
        totalUserTurns: 3,
        textTurns: 2,
        imageOnlyTurns: 1,
        initialContextTokens: 16000,
        peakContextTokens: 42000,
        models: ["gemini-4-neon"],
      },
    ],
    turns: [
      { id: "s1:0", sessionId: "s1", turnIndexInSession: 0, localDate: withComparison ? "2026-10-10" : "2026-11-20", charLen: 60, hasImage: false, isImageOnly: false },
      { id: "s1:1", sessionId: "s1", turnIndexInSession: 1, localDate: withComparison ? "2026-10-10" : "2026-11-20", charLen: 12, hasImage: false, isImageOnly: false },
      { id: "s2:0", sessionId: "s2", turnIndexInSession: 0, localDate: "2026-12-01", charLen: 110, hasImage: false, isImageOnly: false },
      { id: "s2:1", sessionId: "s2", turnIndexInSession: 1, localDate: "2026-12-01", charLen: 0, hasImage: true, isImageOnly: true },
      { id: "s2:2", sessionId: "s2", turnIndexInSession: 2, localDate: "2026-12-01", charLen: 18, hasImage: false, isImageOnly: false },
    ],
  };

  const classified = {
    modelTier: "flash",
    totalClassified: 4,
    repairRoundsUsed: 0,
    items: [
      { id: "s1:0", g: 2, go: "none", signals: ["clarify"] },
      { id: "s1:1", g: 3, go: "approve", signals: [] },
      { id: "s2:0", g: 1, go: "none", signals: ["challenge"] },
      { id: "s2:2", g: 3, go: "oneshot", signals: [] },
    ],
  };

  return buildStats(extracted, classified);
}

test("renderHtml defaults to English, outputs zero external CDN URLs, escapes XSS, and renders all 6 cards", () => {
  const stats = makeFixtureStats(true);
  const htmlEn = renderHtml(stats);
  const htmlJa = renderHtml(stats, "ja");

  assert.equal(/https?:\/\//i.test(htmlEn), false, "English HTML must contain ZERO external URLs");
  assert.equal(/https?:\/\//i.test(htmlJa), false, "Japanese HTML must contain ZERO external URLs");
  assert.equal(htmlEn.includes('<html lang="en">'), true);
  assert.equal(htmlJa.includes('<html lang="ja">'), true);

  assert.equal(htmlEn.includes("<script>alert('xss')</script>"), false, "Session title must be HTML-escaped");
  assert.equal(htmlEn.includes("&lt;script&gt;alert(&#39;xss&#39;)&lt;/script&gt;"), true);

  for (let i = 1; i <= 6; i++) {
    assert.equal(htmlEn.includes(`<h2>${i}.`), true, `Missing EN metric card ${i}`);
    assert.equal(htmlJa.includes(`<h2>${i}.`), true, `Missing JA metric card ${i}`);
  }
  assert.equal(htmlEn.includes("About this metric"), true);
  assert.equal(htmlJa.includes("この指標について"), true);
  assert.equal(htmlEn.includes('id="guide-dialog"'), true);
  assert.equal(htmlEn.includes('id="panel-recent"'), true);
  assert.throws(() => resolveLang("fr"), /Unsupported --lang/);
});

test("renderMarkdown and renderHtml handle missing comparison window and timezone-aware timestamps in both en and ja", () => {
  const stats = makeFixtureStats(false);
  const mdEn = renderMarkdown(stats, "en");
  const mdJa = renderMarkdown(stats, "ja");
  const htmlEn = renderHtml(stats, "en");
  const htmlJa = renderHtml(stats, "ja");

  assert.equal(stats.windows.hasComparison, false);
  assert.equal(mdEn.includes("no prior comparison window"), true);
  assert.equal(htmlEn.includes("No prior comparison window"), true);
  assert.equal(mdJa.includes("比較対象期間なし"), true);
  assert.equal(htmlJa.includes("比較期間データなし"), true);
  assert.equal(mdEn.includes("## 6. Context Weight & Session Length"), true);
  assert.equal(mdJa.includes("## 6. コンテキスト重量＆セッション長"), true);

  assert.equal(formatGeneratedAt("2026-12-02T00:25:47Z", "Asia/Tokyo"), "2026-12-02 09:25:47 JST");
  assert.equal(formatGeneratedAt("2026-12-02T00:25:47Z", "UTC"), "2026-12-02 00:25:47 UTC");
});
