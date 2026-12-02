/**
 * @fileoverview Zero-CDN bilingual (en/ja) Markdown report and single-file HTML dashboard renderer.
 *
 * Renders language-neutral `stats.json` into:
 * 1. `report.md`: Deterministic tables + concise SE trade-off reference guides.
 * 2. `dashboard.html`: Single self-contained HTML file with inline CSS, GitHub PR-style pill
 *    badges, inline SVG charts, native `<dialog>` metric modals, and vanilla JS tab switching
 *    — ZERO external CDN, fonts, scripts, or image URLs.
 *
 * Defaults to `--lang en`; pass `--lang ja` for Japanese output without re-running classification.
 */

import fs from "node:fs";
import path from "node:path";
import { parseArgs } from "node:util";
import { pathToFileURL } from "node:url";

const GENRE_COLORS = {
  1: "#2563eb",
  2: "#7c3aed",
  3: "#059669",
  4: "#d97706",
  5: "#dc2626",
  6: "#0891b2",
  7: "#64748b",
};

const SUPPORTED_LANGS = new Set(["en", "ja"]);

/**
 * Validates and resolves the output locale (`en` default, `ja` supported). Fails fast otherwise.
 *
 * @param {string | undefined} rawLang
 * @returns {"en" | "ja"}
 */
export function resolveLang(rawLang) {
  const lang = (rawLang || "en").trim().toLowerCase();
  if (!SUPPORTED_LANGS.has(lang)) {
    throw new Error(`Unsupported --lang "${rawLang}". Supported values: en, ja`);
  }
  return /** @type {"en" | "ja"} */ (lang);
}

export const LOCALES = {
  en: {
    htmlLang: "en",
    genres: {
      1: "1. Explore & Understand",
      2: "2. Design & Spec",
      3: "3. Implement & Change",
      4: "4. Verify & Debug",
      5: "5. Steer & Correct",
      6: "6. Meta & Harness",
      7: "7. Chores & Other",
    },
    sessionBuckets: {
      "1-5": "1–5 turns",
      "6-15": "6–15 turns",
      "16-30": "16–30 turns",
      "31+": "31+ turns",
    },
    ui: {
      reportTitle: "Prompt Kagami Report",
      period: "Period",
      generated: "Generated",
      rangeSep: " .. ",
      tabOverall: "Overall",
      noComparisonBadge: "No prior comparison window (overall only)",
      noComparisonMd: "no prior comparison window — overall only",
      compareMdPrefix: "Comparison: ",
      dataMdLabel: "Dataset",
      sessionsUnit: "sessions",
      turnsUnit: "turns",
      charUnit: " chars",
      turnShort: "T",
      aboutLink: "About this metric",
      closeLabel: "Close",
      dlgDef: "Definition",
      dlgCriteria: "Items & Judgment Criteria",
      dlgWhy: "Why It Matters (SE Perspective)",
      dlgHigh: "When High — Strengths & Risks",
      dlgLow: "When Low — Strengths & Risks",
      kpiSessions: "Sessions",
      kpiTextTurns: "Classified Text Turns",
      kpiImageOnly: "Image-Only Turns",
      kpiGoTurns: "Execution GO Turns",
      kpiSignals: "clarify / challenge Rate",
      coreGroup: "Core",
      periphGroup: "Peripheral",
      corePill: (pct, cnt) => `Core 5: ${pct}% (${cnt})`,
      periphPill: (pct, cnt) => `Peripheral 2: ${pct}% (${cnt})`,
      deltaNote: "Badges show comparison period delta",
      thGroup: "Group",
      thGenre: "Genre",
      thCount: "Count",
      thShare: "Share",
      thDelta: "Delta",
      thMetric: "Metric",
      thOverall: "Overall",
      thMedian: "Median",
      thMean: "Mean",
      thMax: "Max",
      thMeasured: "Measured Sessions",
      thDepthBucket: "Pre-Execution {1,2,5} Turns",
      thSignal: "Signal",
      thExecType: "Execution Type",
      thExecCount: "Count",
      thSteerSum: "Total Steer",
      thSteerAvg: "Avg Steer",
      thSteerZero: "Zero-Steer %",
      thSteerWith: "With-Steer %",
      thSessionBucket: "Session Length",
      lenMedian: "Median",
      lenMean: "Mean",
      lenP90: "90th percentile",
      lenShort: "Short (<=20)",
      lenLong: "Long (>=100)",
      lenImageOnly: "Image-only",
      lenByGenreMd: "Prompt Length by Genre (Overall)",
      goPillTotal: (n) => `Execution GO: ${n}`,
      goPillOneshot: (n) => `oneshot: ${n}`,
      goPillApprove: (n) => `approve: ${n}`,
      goPreMedian: (v) => `Pre-turn median ${v}`,
      goDepthEmpty: "No execution GO turns",
      depthSegs: {
        zeroOneshot: "0 turns (oneshot)",
        zeroApprove: "0 turns (instant approve)",
        zeroTotal: "0 turns (total)",
        d1to2: "1–2 turns",
        d3to5: "3–5 turns",
        d6plus: "6+ turns",
      },
      sigClarify: "clarify (Questions)",
      sigChallenge: "challenge (Pushback)",
      sigEither: "Either signal",
      postGoSub: "Steer & Correct turns right after oneshot vs deliberated execution",
      postGoLabels: {
        zeroOneshot: "0-turn oneshot",
        deliberatedApprove: "Deliberated approve",
        zeroApprove: "0-turn instant approve",
        deliberatedOneshot: "Deliberated oneshot",
        allGo: "All execution GO",
      },
      ctxInitMed: "Initial Context Median",
      ctxInitMax: "Initial Context Max",
      ctxPeakMed: "Peak Context Median",
      ctxLenMed: "Session Turns Median",
      ctxLenMax: "Session Turns Max",
      ctxTrendTitle: "Initial Turn Context Weight Trend",
      ctxLenTitle: "User Turns per Session",
      ctxEmpty: "No token telemetry recorded.",
      ctxMdHeading: "Context Weight (`input_tokens + cache_read_tokens`)",
      ctxMdInitRow: "Initial Turn Weight (Harness + MCP baseline)",
      ctxMdPeakRow: "Peak Session Context",
      ctxMdLenHeading: "User Turns per Session",
      footer: "Prompt Kagami (agy-prompt-kagami) — Local Zero-CDN Deterministic Report",
    },
    guides: {
      genres: {
        title: "1. 7-Genre Distribution",
        meaning:
          "Mutually exclusive classification of text-bearing turns across 5 core engineering acts and 2 peripheral acts, using the preceding AI reply excerpt for short-turn disambiguation.",
        items: [
          { label: "1. Explore & Understand", tone: "g1", desc: "Reading code, verifying specs/docs, comparing options, or root-cause analysis without requesting edits." },
          { label: "2. Design & Spec", tone: "g2", desc: "Architecture/trade-off discussion, scope trimming, and pre-implementation Issue/plan drafting & review (includes negative-brake prompts like 'discussion only')." },
          { label: "3. Implement & Change", tone: "g3", desc: "Approving a plan to start coding or directly ordering new code, changes, or refactoring." },
          { label: "4. Verify & Debug", tone: "g4", desc: "Manual/UI/log/test verification results and bug/error reports or fix requests." },
          { label: "5. Steer & Correct", tone: "g5", desc: "Correcting AI misunderstandings, stopping unrequested actions, enforcing violated rules, or redirecting off-target output." },
          { label: "6. Meta & Harness", tone: "g6", desc: "Maintaining AGENTS.md / rules, skills, plugins, hooks, or agent workflow conventions." },
          { label: "7. Chores & Other", tone: "g7", desc: "Git commit/push/PR, closing Issues, routine commands, greetings, or unclassifiable chatter." },
        ],
        why: "Empirical agentic-coding studies (MSR / Human Oversight 2026) show engineering effort has shifted from typing code to exploration, framing, intervention, verification, and harness design.",
        high: [
          "High Explore/Design: strong upfront alignment (can slow down trivial edits if overdone)",
          "Extreme Implement focus: fast routine throughput or blind delegation skipping design/review",
          "High Steer/Correct: catching drift actively, or manually repeating rules instead of codifying them into Meta & Harness",
        ],
        low: [
          "Thin Explore/Design/Verify/Steer with heavy Implement: high risk of rubber-stamping among juniors or unfamiliar domains",
          "Low Meta: rules may be edited directly outside chat, or harness discipline is not yet established",
        ],
      },
      promptLength: {
        title: "2. Prompt Length Distribution",
        meaning:
          "Character-length distribution over text-bearing turns extracted strictly from <USER_REQUEST> (metadata stripped; truncated entries restored from transcript_full.jsonl).",
        items: [
          { label: "Median / Mean", tone: "neutral", desc: "Median and arithmetic mean across text turns (>0 chars). Median stays robust against huge pasted logs." },
          { label: "Short (<=20)", tone: "g4", desc: "Share of terse replies ('ok', 'option A', 'go ahead') of 20 characters or fewer." },
          { label: "Long (>=100)", tone: "g1", desc: "Share of detailed prompts (>=100 chars) carrying context, constraints, or logs." },
          { label: "Image-only", tone: "g7", desc: "Zero-text screenshot/image submissions. Excluded from text length and genre stats to avoid guessing." },
        ],
        why: "Deterministic proxy for initial prompt specificity and conversational tempo.",
        high: [
          "High long-prompt share: thorough context, constraints, and acceptance criteria (common in senior spec-first workflows)",
          "If the same background is repeated often, consider moving it into AGENTS.md or a skill",
        ],
        low: [
          "High short-prompt share: crisp cadence when context is already aligned via discussion",
          "Without prior alignment in unfamiliar domains, risks underspecified 'vague oracle' prompting",
          "Image-only turns: natural in UI/manual verification, though adding a 1-line focus note reduces misinterpretation",
        ],
      },
      decisionDepth: {
        title: "3. Pre-Execution Discussion Depth",
        meaning:
          "Deterministic count of {Explore, Design, Steer} turns immediately before an Implement & Change GO turn in the same session (resets on Implement or Verify & Debug; Meta and Chores pass through).",
        items: [
          { label: "0 turns (oneshot)", tone: "oneshot", desc: "Direct coding instruction with zero prior discussion and no preceding AI plan approval." },
          { label: "0 turns (instant approve)", tone: "approve", desc: "Immediate approval of an AI proposal/next step with zero prior discussion turns." },
          { label: "1–2 turns", tone: "g1", desc: "Brief 1–2 turn alignment or lookup before starting implementation." },
          { label: "3–5 turns", tone: "g2", desc: "Multi-turn architecture comparison, scope trimming, and spec confirmation before coding." },
          { label: "6+ turns", tone: "g3", desc: "Deep upfront deliberation and plan iteration prior to implementation." },
        ],
        why: "Anthropic's AI Fluency Index (2026) found upfront approach consultation happens in only 10.1% of conversations, while multi-turn iteration multiplies critical verification behaviors 4–5.6x.",
        high: [
          "Heavy 3–5 / 6+ share: strong architectural rigor and scope refinement before code is written",
          "Watch for over-deliberation on trivial changes; match depth to task risk",
        ],
        low: [
          "Heavy 0-turn share: fast and sensible for small, well-understood tasks",
          "For complex features or junior engineers, skewing to 0 turns increases overengineering and comprehension debt",
        ],
      },
      signals: {
        title: "4. Active Cognition Signals",
        meaning:
          "Orthogonal flags independent of the 7 genres, marking turns where the human explicitly paused to question or push back rather than accepting AI output passively.",
        items: [
          { label: "clarify (Questions)", tone: "clarify", desc: "Asking about unclear explanations, concepts, or rationale ('I don't get X', 'Why A over B?'). Excludes routine lookup tasks." },
          { label: "challenge (Pushback)", tone: "challenge", desc: "Critically probing AI reasoning, necessity, overengineering, edge cases, side effects, or freshness." },
          { label: "Either signal", tone: "g6", desc: "Share of text turns with at least one of clarify or challenge." },
        ],
        why: "2026 studies on Comprehension Debt (Osmani), Cognitive Debt (Storey), and Polished Output Trap (Anthropic) show fluent AI output lowers human scrutiny. Side effects (22%) and overengineering (22%) top AI PR revert causes.",
        high: [
          "Strong defense against comprehension debt and AI sycophancy",
          "Especially healthy for onboarding, unfamiliar stacks, and critical design reviews",
        ],
        low: [
          "Natural for senior engineers delegating routine, deeply familiar territory",
          "Near 0% among junior/mid engineers or new domains is a clear 1-on-1 cue to check for silent rubber-stamping",
        ],
      },
      postGoCorrections: {
        title: "5. Post-Execution Steer & Correct",
        meaning:
          "Count of Steer & Correct turns occurring after an Implement & Change GO turn and before the next implementation GO (or session end), split by execution type.",
        items: [
          { label: "0-turn oneshot", tone: "oneshot", desc: "Steer & Correct turns following a zero-discussion direct implementation instruction." },
          { label: "Deliberated approve", tone: "approve", desc: "Steer & Correct turns following an implementation approved after >=1 discussion turn." },
          { label: "0-turn instant approve", tone: "g4", desc: "Steer & Correct turns following an immediate plan approval with 0 prior turns." },
          { label: "Avg Steer / Zero-Steer %", tone: "neutral", desc: "Mean Steer & Correct count per execution and share of executions requiring zero corrections." },
        ],
        why: "Reflects Ambiguity Tax / Repair Multiplier (2026 Spec-Driven research): whether upfront discussion measurably lowers post-execution course corrections.",
        high: [
          "Higher after oneshot, lower after deliberated GO: clear evidence that upfront alignment reduces rework",
          "High even after deliberated GO: vague specs, or context rot / harness bloat dropping agreed rules (check Metric 6)",
        ],
        low: [
          "Low alongside active discussion and clarify/challenge: alignment is landing cleanly",
          "Zero discussion + zero clarify/challenge + suspiciously zero corrections: possible unverified pass-through",
        ],
      },
      contextAndSessions: {
        title: "6. Context Weight & Session Length",
        meaning:
          "Deterministic token telemetry (input_tokens + cache_read_tokens) from PLANNER_RESPONSE steps and user-turn counts per session.",
        items: [
          { label: "Initial Context", tone: "g6", desc: "Total tokens on each session's first response — baseline weight of system prompt + always-on rules (AGENTS.md) + MCP tool schemas." },
          { label: "Peak Context", tone: "g2", desc: "Highest total token count reached within a session (higher peaks increase late-session attention dilution)." },
          { label: "Session Length", tone: "neutral", desc: "User turns per session (1–5 / 6–15 / 16–30 / 31+), reflecting One Task, One Session hygiene." },
        ],
        why: "2026 studies (Catastrophic Remembering: rule files grow +226% on average; ETH Zurich AGENTS.md benchmarks; Context Rot) show bloated rules and long chats dilute attention and cause silent rule drops.",
        high: [
          "Heavy or rising initial tokens: audit always-on rules and global MCP tools for pruning or progressive disclosure",
          "Many long sessions: higher risk of late-session Context Rot and forgotten constraints",
        ],
        low: [
          "Lean initial tokens and short-to-medium sessions: consistently fresh context and high instruction adherence",
          "Over-splitting sessions trades off against repeating shared background",
        ],
      },
    },
  },
  ja: {
    htmlLang: "ja",
    genres: {
      1: "① 調査・理解",
      2: "② 設計・仕様決め",
      3: "③ 実装・変更",
      4: "④ 検証・不具合対応",
      5: "⑤ 軌道修正・ブレーキ",
      6: "⑥ メタ・AI環境調整",
      7: "⑦ 雑務・その他",
    },
    sessionBuckets: {
      "1-5": "1〜5ターン",
      "6-15": "6〜15ターン",
      "16-30": "16〜30ターン",
      "31+": "31ターン以上",
    },
    ui: {
      reportTitle: "Prompt Kagami レポート",
      period: "期間",
      generated: "生成",
      rangeSep: " 〜 ",
      tabOverall: "全体",
      noComparisonBadge: "比較期間データなし（全体表示）",
      noComparisonMd: "比較対象期間なし・全体のみ",
      compareMdPrefix: "比較: ",
      dataMdLabel: "対象データ",
      sessionsUnit: "セッション",
      turnsUnit: "ターン",
      charUnit: "字",
      turnShort: "T",
      aboutLink: "この指標について",
      closeLabel: "閉じる",
      dlgDef: "定義",
      dlgCriteria: "各項目の説明・判定基準",
      dlgWhy: "なぜ重要か（SE 視点）",
      dlgHigh: "多い場合の傾向・リスク",
      dlgLow: "少ない場合の傾向・リスク",
      kpiSessions: "対象セッション",
      kpiTextTurns: "分類対象テキストターン",
      kpiImageOnly: "画像のみ送信",
      kpiGoTurns: "実行 GO ターン",
      kpiSignals: "clarify / challenge 率",
      coreGroup: "本業",
      periphGroup: "周辺",
      corePill: (pct, cnt) => `本業 5: ${pct}% (${cnt})`,
      periphPill: (pct, cnt) => `周辺 2: ${pct}% (${cnt})`,
      deltaNote: "バッジは比較期間の増減",
      thGroup: "区分",
      thGenre: "ジャンル",
      thCount: "件数",
      thShare: "比率",
      thDelta: "増減",
      thMetric: "指標",
      thOverall: "全体",
      thMedian: "中央値",
      thMean: "平均",
      thMax: "最大",
      thMeasured: "計測セッション数",
      thDepthBucket: "実行前の {①②⑤} 往復数",
      thSignal: "シグナル",
      thExecType: "実行区分",
      thExecCount: "実行数",
      thSteerSum: "⑤計",
      thSteerAvg: "平均⑤",
      thSteerZero: "⑤ゼロ率",
      thSteerWith: "⑤あり率",
      thSessionBucket: "セッション長区分",
      lenMedian: "中央値",
      lenMean: "平均",
      lenP90: "90パーセンタイル",
      lenShort: "20字以下短文",
      lenLong: "100字以上長文",
      lenImageOnly: "画像のみ",
      lenByGenreMd: "ジャンル別プロンプト長（全体）",
      goPillTotal: (n) => `実行 GO: ${n}件`,
      goPillOneshot: (n) => `oneshot: ${n}`,
      goPillApprove: (n) => `approve: ${n}`,
      goPreMedian: (v) => `事前往復 中央値 ${v}`,
      goDepthEmpty: "実行 GO ターンなし",
      depthSegs: {
        zeroOneshot: "0往復 一発",
        zeroApprove: "0往復 即承認",
        zeroTotal: "0往復（合計）",
        d1to2: "1〜2往復",
        d3to5: "3〜5往復",
        d6plus: "6+往復",
      },
      sigClarify: "clarify 理解質問",
      sigChallenge: "challenge ツッコミ",
      sigEither: "いずれか該当",
      postGoSub: "一発実行と議論あり承認の直後に起きた ⑤軌道修正 の比較",
      postGoLabels: {
        zeroOneshot: "0往復 oneshot",
        deliberatedApprove: "議論あり approve",
        zeroApprove: "0往復 即承認",
        deliberatedOneshot: "議論あり oneshot",
        allGo: "全 実行 GO",
      },
      ctxInitMed: "初回コンテキスト中央値",
      ctxInitMax: "初回コンテキスト最大",
      ctxPeakMed: "最大到達中央値",
      ctxLenMed: "セッション長中央値",
      ctxLenMax: "セッション長最大",
      ctxTrendTitle: "初回ターン コンテキスト重量推移",
      ctxLenTitle: "1 セッションあたりのターン数分布",
      ctxEmpty: "トークン計測データがありません。",
      ctxMdHeading: "コンテキスト重量（`input_tokens + cache_read_tokens`）",
      ctxMdInitRow: "初回ターン重量（ハーネス＋MCP ベースライン）",
      ctxMdPeakRow: "セッション最大到達コンテキスト",
      ctxMdLenHeading: "1 セッションあたりのユーザーターン数分布",
      footer: "Prompt Kagami (agy-prompt-kagami) — Local Zero-CDN Deterministic Report",
    },
    guides: {
      genres: {
        title: "1. 7 ジャンルの割合",
        meaning:
          "テキストありターンを本業 5 と周辺 2 の排他 7 ジャンルへ意味分類（直前 AI 返答の末尾抜粋も踏まえて文脈判定）した構成比です。",
        items: [
          { label: "① 調査・理解", tone: "g1", desc: "コード読解、仕様確認、技術比較、一次仕様の裏取り依頼" },
          { label: "② 設計・仕様決め", tone: "g2", desc: "方針議論、スコープ整理、実装前の Issue・計画書作成＆確認（「方針確認のみ」「まだ編集しないで」等の非実行指定も含む）" },
          { label: "③ 実装・変更", tone: "g3", desc: "計画承認後の実装 GO、新規実装・変更・リファクタリングの直接指示" },
          { label: "④ 検証・不具合対応", tone: "g4", desc: "動作確認・テスト・実機 UI・ログ確認、およびエラー・バグ報告と修正依頼" },
          { label: "⑤ 軌道修正・ブレーキ", tone: "g5", desc: "AI の認識ズレ訂正、暴走停止、ルール違反指摘、冗長応答の矯正・やり直し指示" },
          { label: "⑥ メタ・AI環境調整", tone: "g6", desc: "AGENTS.md / ルール・スキル・プラグイン・ハーネス・AI 運用設定の整備" },
          { label: "⑦ 雑務・その他", tone: "g7", desc: "commit / push / PR / Issue クローズ等の周辺操作、単純コマンド、挨拶・雑談" },
        ],
        why: "AI 駆動開発では人間の役割が「コードを書く」から「探索・設計・介入・検証・仕組み化」へ移行します。ターン配分がそのまま操縦スタイルを映します。",
        high: [
          "①調査・②設計が多い：仕様詰め・設計重視型（小変更でも重くなりやすい）",
          "③実装に極端集中：定型消化、または設計を飛ばした丸投げ傾向",
          "⑤矯正が多い：ズレを止められている一方、同じ注意を手打ちし続けている可能性（⑥メタ後に⑤が減れば仕組み化成功）",
        ],
        low: [
          "①②④⑤が薄く③ばかり：ジュニア層や未知領域では「考えず丸投げ・見ずに進行」のサイン",
          "⑥メタが少ない：対話外でルール編集しているか、まだルール整備前",
        ],
      },
      promptLength: {
        title: "2. プロンプト長分布",
        meaning:
          "各 USER_INPUT から <USER_REQUEST> 本文のみを抽出し（システムメタデータ除外・長文省略行は transcript_full.jsonl から復元）、テキストありターンの文字数分布を集計します。",
        items: [
          { label: "中央値 / 平均", tone: "neutral", desc: "テキストありターン（1 字以上）の文字数の中央値と算術平均。ログ貼付等の極端な長文に引っ張られない中央値を主軸に見る" },
          { label: "20字以下短文", tone: "g4", desc: "「OK」「Aで」「次進めて」など 20 文字以下の短い指示の割合" },
          { label: "100字以上長文", tone: "g1", desc: "背景・制約・条件・ログ等をしっかり書き込んだ 100 文字以上のターンの割合" },
          { label: "画像のみ", tone: "g7", desc: "文字ゼロで画像・スクショのみ送信したターン。推測分類せず文字数統計・7ジャンルから除外して別枠カウント" },
        ],
        why: "指示の具体性（Initial Prompt Specificity）と対話テンポを表す決定論指標です。",
        high: [
          "長文（100字以上）が多い：背景・制約・完了条件を丁寧に渡せている（シニアの仕様提示型に多い）",
          "毎回同じ前提を長文で書いているなら AGENTS.md 等へルール化する余地あり",
        ],
        low: [
          "短文（20字以下）が多い：議論で文脈共有済みなら軽快に回せている証拠",
          "議論なし・未知領域での短文連打は前提不足の丸投げになりやすい",
          "画像のみ送信：UI / 実機確認で自然に出るが、意図を 1 行添えないと注目箇所がズレやすい",
        ],
      },
      decisionDepth: {
        title: "3. 実行前の議論の深さ",
        meaning:
          "③実装・変更の実行指示（GO）の直前に、同一セッション内で {①調査, ②設計, ⑤軌道修正} を何回往復したかを決定論集計します（④検証・不具合でリセット、⑥メタ・⑦雑務はカウント維持のまま素通り）。",
        items: [
          { label: "0往復 一発 (oneshot)", tone: "oneshot", desc: "事前議論ゼロで、AI の提案を待たずに人間側からいきなり実装・変更を直接指示した実行" },
          { label: "0往復 即承認 (approve)", tone: "approve", desc: "事前議論ゼロで、AI が提示した計画・次ステップ提案を即座に承認して着手させた実行" },
          { label: "1〜2往復", tone: "g1", desc: "実行前に 1〜2 ターンの調査・設計・確認を挟んでからの実行" },
          { label: "3〜5往復", tone: "g2", desc: "方針比較・仕様絞り込み・計画確認を複数往復してから着手した実行" },
          { label: "6+往復", tone: "g3", desc: "設計・要件・スコープ整理を 6 往復以上じっくり議論してから着手した実行" },
        ],
        why: "Anthropic AI Fluency Index（2026）では実行前相談は全会話の 10.1% のみで、反復を挟むほど批判的検証行動が 4〜5.6 倍に増えると報告されています。",
        high: [
          "3〜5往復・6+往復が多い：重要設計や要件整理を慎重に詰められている",
          "軽微な修正まで長議論になると進行が重くなるため、タスク難度でのメリハリが鍵",
        ],
        low: [
          "0往復が多い：熟知領域の小変更・定型作業なら高効率で合理的",
          "複雑な設計やジュニア層で 0 往復に偏ると、AI の独断・過剰設計・理解負債を招きやすい",
        ],
      },
      signals: {
        title: "4. 能動思考シグナル",
        meaning:
          "7 ジャンルとは独立した直交フラグとして、AI の出力を鵜呑みにせず人間側が立ち止まったターンを判定した割合です（該当根拠がある場合のみ付与）。",
        items: [
          { label: "clarify 理解質問", tone: "clarify", desc: "「意味が分からない」「どういう仕組み？」「なぜそうなるの？」など、理解確認や根拠・経緯への質問（単なる作業的な調査依頼は対象外）" },
          { label: "challenge ツッコミ", tone: "challenge", desc: "「本当に必要？」「異常系で破綻しない？」「最新の一次情報と合っている？」など、AI の推論・過剰設計・副作用・鮮度への批判的ツッコミ" },
          { label: "いずれか該当", tone: "g6", desc: "clarify または challenge のどちらか 1 つ以上が該当したテキストターンの割合" },
        ],
        why: "2026 年研究（理解負債・認知負債・Polished Output Trap）では、見栄えの良い AI 出力ほど人間の批判的思考が急落します。AI PR リバート上位も副作用（22%）と過剰設計（22%）です。",
        high: [
          "理解負債や AI の迎合（Sycophancy）を強く抑止できている",
          "未知領域や育成段階のエンジニアにとって極めて健全（既知の定型では確認過多になる場合も）",
        ],
        low: [
          "専門ど真ん中で即判断できるシニアなら自然",
          "ジュニア〜ミドル層や新領域でほぼ 0% の場合、「分からないまま流している」リスクを 1on1 等で確認するきっかけになる",
        ],
      },
      postGoCorrections: {
        title: "5. 実行後の ⑤軌道修正",
        meaning:
          "③実装・変更の実行指示（GO）の直後から、次の実行指示（またはセッション終了）までに発生した ⑤軌道修正・ブレーキ の回数を集計します。",
        items: [
          { label: "0往復 oneshot", tone: "oneshot", desc: "事前議論なしで一発実行指示した直後に起きた ⑤軌道修正 の回数・平均" },
          { label: "議論あり approve", tone: "approve", desc: "1 往復以上の事前議論を経て承認実行した直後に起きた ⑤軌道修正 の回数・平均" },
          { label: "0往復 即承認", tone: "g4", desc: "事前議論なしで AI 提案を即承認実行した直後の ⑤軌道修正 の回数・平均" },
          { label: "平均⑤ / ⑤ゼロ率", tone: "neutral", desc: "1 回の実行あたりに発生した ⑤軌道修正 の平均回数と、1 回も ⑤ が起きずに済んだ実行の割合" },
        ],
        why: "2026 年後半の Spec-Driven 研究の Ambiguity Tax（曖昧さ税）に対応し、事前議論が実際の手戻りを減らしているかを本人のデータで映します。",
        high: [
          "oneshot 後に多く議論あり後に少ない：事前議論が手戻りを明確に減らしているサイン",
          "議論あり後でも多い：仕様の言語化不足、またはコンテキスト劣化・ハーネス肥大化で合意落ち（指標 6 と照合）",
        ],
        low: [
          "議論あり＋質問ありで少ない：事前合意が綺麗に機能している",
          "議論 0 ＋ 質問/ツッコミ 0 ＋ ⑤も不自然に 0：優秀なのではなく「確認せずスルーして進んでいる」疑い",
        ],
      },
      contextAndSessions: {
        title: "6. コンテキスト重量＆セッション長",
        meaning:
          "各セッションの PLANNER_RESPONSE に記録されたトークン数（input_tokens + cache_read_tokens）とユーザーターン数から、ハーネス重量と会話の膨張度合いを集計します。",
        items: [
          { label: "初回コンテキスト", tone: "g6", desc: "セッション最初の応答で AI に渡された総トークン数。システムプロンプト＋常時ルール（AGENTS.md 等）＋MCP ツール定義のベースライン重量を表す" },
          { label: "最大到達コンテキスト", tone: "g2", desc: "1 セッション内でコンテキストが最も膨らんだ時点の総トークン数（長尺ほど後半の Attention 希釈リスク増）" },
          { label: "セッション長区分", tone: "neutral", desc: "1 セッションあたりのユーザーターン数分布（1〜5 / 6〜15 / 16〜30 / 31+）。One Task, One Session で切れているかの目安" },
        ],
        why: "2026 年研究（Catastrophic Remembering：ルールは平均 +226% 膨張、Context Rot）で、常時ルールや長尺セッションが太るほど Attention が希釈され、ルール無視やハルシネーションが起きることが実証されています。",
        high: [
          "初回トークンが重い・右肩上がり：常時ルール（AGENTS.md 等）や MCP 定義が肥大化している可能性",
          "長大セッションが多い：後半で Context Rot（合意やルールのすっぽ抜け）が起きやすい",
        ],
        low: [
          "初回トークンが軽く短〜中セッション中心：常に新鮮なコンテキストで指示追従が安定しやすい",
          "細切れすぎると毎回前提を共有するコストが増えるトレードオフがある",
        ],
      },
    },
  },
};

/**
 * Escapes HTML special characters to prevent markup corruption or injection.
 *
 * @param {unknown} value
 * @returns {string}
 */
export function escapeHtml(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function fmtNum(value, suffix = "") {
  if (value === null || value === undefined) return "—";
  return `${Number(value).toLocaleString("en-US")}${suffix}`;
}

function fmtTokens(tokens) {
  if (tokens === null || tokens === undefined) return "—";
  if (tokens >= 1000) return `${(tokens / 1000).toFixed(1)}k`;
  return String(tokens);
}

function fmtDelta(delta, unit = "pt") {
  if (delta === null || delta === undefined) return "—";
  if (delta > 0) return `+${delta}${unit}`;
  return `${delta}${unit}`;
}

/**
 * Formats an ISO-8601 UTC timestamp in the report's target timezone with short TZ label.
 *
 * @param {string} isoUtc
 * @param {string} timeZone
 * @returns {string}
 */
export function formatGeneratedAt(isoUtc, timeZone) {
  const date = new Date(isoUtc);
  if (Number.isNaN(date.getTime())) return String(isoUtc ?? "");
  const tz = timeZone || "UTC";
  const locale = tz === "Asia/Tokyo" ? "ja-JP" : "en-CA";
  const fmt = new Intl.DateTimeFormat(locale, {
    timeZone: tz,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
    timeZoneName: "short",
  });
  const parts = Object.fromEntries(fmt.formatToParts(date).map((p) => [p.type, p.value]));
  const tzName = tz === "UTC" ? "UTC" : parts.timeZoneName || tz;
  return `${parts.year}-${parts.month}-${parts.day} ${parts.hour}:${parts.minute}:${parts.second} ${tzName}`;
}

/**
 * Formats localized comparison window labels from `stats.windows` metadata.
 *
 * @param {Record<string, any>} windows
 * @param {"en" | "ja"} lang
 * @returns {{ previousLabel: string, recentLabel: string }}
 */
export function formatWindowLabels(windows, lang) {
  const prev = windows.previousRange;
  const rec = windows.recentRange;
  if (!prev || !rec) {
    return lang === "ja"
      ? { previousLabel: "前期間", recentLabel: "直近期間" }
      : { previousLabel: "Previous", recentLabel: "Recent" };
  }
  if (windows.mode === "split_date") {
    return lang === "ja"
      ? { previousLabel: `前半（〜${prev.end}）`, recentLabel: `後半（${rec.start}〜）` }
      : { previousLabel: `Before ${windows.splitDate} (${prev.start}..${prev.end})`, recentLabel: `From ${windows.splitDate} (${rec.start}..${rec.end})` };
  }
  return lang === "ja"
    ? { previousLabel: `前30日（${prev.start}〜${prev.end}）`, recentLabel: `直近30日（${rec.start}〜${rec.end}）` }
    : { previousLabel: `Previous 30d (${prev.start}..${prev.end})`, recentLabel: `Last 30d (${rec.start}..${rec.end})` };
}

/**
 * Renders the Markdown report (`report.md`) deterministically from `stats.json`.
 *
 * @param {Record<string, any>} stats Parsed `stats.json`.
 * @param {"en" | "ja"} [lang="en"] Output language.
 * @returns {string}
 */
export function renderMarkdown(stats, lang = "en") {
  const loc = LOCALES[resolveLang(lang)];
  const ui = loc.ui;
  const ov = stats.overall;
  const cmp = stats.comparison;
  const hasCmp = Boolean(cmp);
  const wLabels = formatWindowLabels(stats.windows, resolveLang(lang));
  const lines = [];

  const addGuideMd = (g) => {
    lines.push("");
    lines.push(`> **${ui.aboutLink} (${g.title})**`);
    lines.push(`> - **${ui.dlgDef}:** ${g.meaning}`);
    for (const it of g.items) {
      lines.push(`>   - **${it.label}:** ${it.desc}`);
    }
    lines.push(`> - **${ui.dlgWhy}:** ${g.why}`);
    lines.push(`> - **${ui.dlgHigh}:** ${g.high.join(" / ")}`);
    lines.push(`> - **${ui.dlgLow}:** ${g.low.join(" / ")}`);
    lines.push("");
  };

  lines.push(`# ${ui.reportTitle}`);
  lines.push("");
  lines.push(`- **${ui.generated}:** ${formatGeneratedAt(stats.generatedAt, stats.timeZone)}`);
  lines.push(
    `- **${ui.period}:** ${stats.windows.minDate ?? "—"}${ui.rangeSep}${stats.windows.maxDate ?? "—"}` +
      (hasCmp
        ? ` (${ui.compareMdPrefix}${wLabels.previousLabel} vs ${wLabels.recentLabel})`
        : ` (${ui.noComparisonMd})`)
  );
  lines.push(
    `- **${ui.dataMdLabel}:** ${ov.counts.sessions} ${ui.sessionsUnit} / ${ov.counts.totalTurns} ${ui.turnsUnit} ` +
      `(${ui.kpiTextTurns}: ${ov.counts.textTurns}, ${ui.kpiImageOnly}: ${ov.counts.imageOnlyTurns} [${ov.counts.imageOnlyPct}%])`
  );
  lines.push("");
  lines.push("---");
  lines.push("");

  lines.push(`## ${loc.guides.genres.title}`);
  lines.push("");
  if (hasCmp) {
    lines.push(
      `| ${ui.thGroup} | ${ui.thGenre} | ${ui.thCount} | ${ui.thShare} | ${wLabels.previousLabel} | ${wLabels.recentLabel} | ${ui.thDelta} |`
    );
    lines.push("| :--- | :--- | ---: | ---: | ---: | ---: | ---: |");
    ov.genres.items.forEach((item, idx) => {
      const p = cmp.previous.genres.items[idx];
      const r = cmp.recent.genres.items[idx];
      const d = cmp.deltas.genres[idx];
      lines.push(
        `| ${item.group === "core" ? ui.coreGroup : ui.periphGroup} | ${loc.genres[item.g]} | ${item.count} | ${item.pct}% | ${p.pct}% (${p.count}) | ${r.pct}% (${r.count}) | ${fmtDelta(d.deltaPt)} |`
      );
    });
  } else {
    lines.push(`| ${ui.thGroup} | ${ui.thGenre} | ${ui.thCount} | ${ui.thShare} |`);
    lines.push("| :--- | :--- | ---: | ---: |");
    for (const item of ov.genres.items) {
      lines.push(
        `| ${item.group === "core" ? ui.coreGroup : ui.periphGroup} | ${loc.genres[item.g]} | ${item.count} | ${item.pct}% |`
      );
    }
  }
  lines.push("");
  lines.push(
    `- ${ui.corePill(ov.genres.corePct, ov.genres.coreCount)} / ${ui.periphPill(ov.genres.peripheralPct, ov.genres.peripheralCount)}`
  );
  addGuideMd(loc.guides.genres);

  lines.push(`## ${loc.guides.promptLength.title}`);
  lines.push("");
  if (hasCmp) {
    lines.push(`| ${ui.thMetric} | ${ui.thOverall} | ${wLabels.previousLabel} | ${wLabels.recentLabel} |`);
    lines.push("| :--- | ---: | ---: | ---: |");
    lines.push(`| ${ui.lenMedian} | ${fmtNum(ov.promptLength.median, ui.charUnit)} | ${fmtNum(cmp.previous.promptLength.median, ui.charUnit)} | ${fmtNum(cmp.recent.promptLength.median, ui.charUnit)} |`);
    lines.push(`| ${ui.lenMean} | ${fmtNum(ov.promptLength.mean, ui.charUnit)} | ${fmtNum(cmp.previous.promptLength.mean, ui.charUnit)} | ${fmtNum(cmp.recent.promptLength.mean, ui.charUnit)} |`);
    lines.push(`| ${ui.lenP90} | ${fmtNum(ov.promptLength.p90, ui.charUnit)} | ${fmtNum(cmp.previous.promptLength.p90, ui.charUnit)} | ${fmtNum(cmp.recent.promptLength.p90, ui.charUnit)} |`);
    lines.push(`| ${ui.lenShort} | ${ov.promptLength.shortPct}% (${ov.promptLength.shortCount}) | ${cmp.previous.promptLength.shortPct}% | ${cmp.recent.promptLength.shortPct}% |`);
    lines.push(`| ${ui.lenLong} | ${ov.promptLength.longPct}% (${ov.promptLength.longCount}) | ${cmp.previous.promptLength.longPct}% | ${cmp.recent.promptLength.longPct}% |`);
    lines.push(`| ${ui.lenImageOnly} | ${ov.promptLength.imageOnly.pct}% (${ov.promptLength.imageOnly.count}/${ov.promptLength.imageOnly.totalTurns}) | ${cmp.previous.promptLength.imageOnly.pct}% | ${cmp.recent.promptLength.imageOnly.pct}% |`);
  } else {
    lines.push(`| ${ui.thMetric} | ${ui.thOverall} |`);
    lines.push("| :--- | ---: |");
    lines.push(`| ${ui.lenMedian} | ${fmtNum(ov.promptLength.median, ui.charUnit)} |`);
    lines.push(`| ${ui.lenMean} | ${fmtNum(ov.promptLength.mean, ui.charUnit)} |`);
    lines.push(`| ${ui.lenP90} | ${fmtNum(ov.promptLength.p90, ui.charUnit)} |`);
    lines.push(`| ${ui.lenShort} | ${ov.promptLength.shortPct}% (${ov.promptLength.shortCount}) |`);
    lines.push(`| ${ui.lenLong} | ${ov.promptLength.longPct}% (${ov.promptLength.longCount}) |`);
    lines.push(`| ${ui.lenImageOnly} | ${ov.promptLength.imageOnly.pct}% (${ov.promptLength.imageOnly.count}/${ov.promptLength.imageOnly.totalTurns}) |`);
  }
  lines.push("");
  lines.push(`### ${ui.lenByGenreMd}`);
  lines.push("");
  lines.push(`| ${ui.thGenre} | ${ui.thCount} | ${ui.thMedian} | ${ui.thMean} |`);
  lines.push("| :--- | ---: | ---: | ---: |");
  for (const row of ov.promptLength.byGenre) {
    lines.push(`| ${loc.genres[row.g]} | ${row.count} | ${fmtNum(row.median, ui.charUnit)} | ${fmtNum(row.mean, ui.charUnit)} |`);
  }
  addGuideMd(loc.guides.promptLength);

  lines.push(`## ${loc.guides.decisionDepth.title}`);
  lines.push("");
  lines.push(
    `${ui.goPillTotal(ov.decisionDepth.totalGo)} (${ui.goPillOneshot(ov.decisionDepth.oneshotTotal)} / ${ui.goPillApprove(ov.decisionDepth.approveTotal)}, ${ui.goPreMedian(fmtNum(ov.decisionDepth.medianPreTurns))})`
  );
  lines.push("");
  const depthRows = [
    [ui.depthSegs.zeroTotal, "zeroTotal"],
    [`  └ ${ui.depthSegs.zeroOneshot}`, "zeroOneshot"],
    [`  └ ${ui.depthSegs.zeroApprove}`, "zeroApprove"],
    [ui.depthSegs.d1to2, "d1to2"],
    [ui.depthSegs.d3to5, "d3to5"],
    [ui.depthSegs.d6plus, "d6plus"],
  ];
  if (hasCmp) {
    lines.push(`| ${ui.thDepthBucket} | ${ui.thOverall} | ${wLabels.previousLabel} | ${wLabels.recentLabel} |`);
    lines.push("| :--- | ---: | ---: | ---: |");
    for (const [label, key] of depthRows) {
      const o = ov.decisionDepth.buckets[key];
      const p = cmp.previous.decisionDepth.buckets[key];
      const r = cmp.recent.decisionDepth.buckets[key];
      lines.push(`| ${label} | ${o.pct}% (${o.count}) | ${p.pct}% (${p.count}) | ${r.pct}% (${r.count}) |`);
    }
  } else {
    lines.push(`| ${ui.thDepthBucket} | ${ui.thCount} | ${ui.thShare} |`);
    lines.push("| :--- | ---: | ---: |");
    for (const [label, key] of depthRows) {
      const o = ov.decisionDepth.buckets[key];
      lines.push(`| ${label} | ${o.count} | ${o.pct}% |`);
    }
  }
  addGuideMd(loc.guides.decisionDepth);

  lines.push(`## ${loc.guides.signals.title}`);
  lines.push("");
  if (hasCmp) {
    lines.push(`| ${ui.thSignal} | ${ui.thOverall} | ${wLabels.previousLabel} | ${wLabels.recentLabel} | ${ui.thDelta} |`);
    lines.push("| :--- | ---: | ---: | ---: | ---: |");
    lines.push(`| ${ui.sigClarify} | ${ov.signals.clarify.pct}% (${ov.signals.clarify.count}) | ${cmp.previous.signals.clarify.pct}% | ${cmp.recent.signals.clarify.pct}% | ${fmtDelta(cmp.deltas.clarifyPt)} |`);
    lines.push(`| ${ui.sigChallenge} | ${ov.signals.challenge.pct}% (${ov.signals.challenge.count}) | ${cmp.previous.signals.challenge.pct}% | ${cmp.recent.signals.challenge.pct}% | ${fmtDelta(cmp.deltas.challengePt)} |`);
    lines.push(`| ${ui.sigEither} | ${ov.signals.either.pct}% (${ov.signals.either.count}) | ${cmp.previous.signals.either.pct}% | ${cmp.recent.signals.either.pct}% | ${fmtDelta(Math.round((cmp.recent.signals.either.pct - cmp.previous.signals.either.pct) * 10) / 10)} |`);
  } else {
    lines.push(`| ${ui.thSignal} | ${ui.thCount} | ${ui.thShare} |`);
    lines.push("| :--- | ---: | ---: |");
    lines.push(`| ${ui.sigClarify} | ${ov.signals.clarify.count} | ${ov.signals.clarify.pct}% |`);
    lines.push(`| ${ui.sigChallenge} | ${ov.signals.challenge.count} | ${ov.signals.challenge.pct}% |`);
    lines.push(`| ${ui.sigEither} | ${ov.signals.either.count} | ${ov.signals.either.pct}% |`);
  }
  addGuideMd(loc.guides.signals);

  lines.push(`## ${loc.guides.postGoCorrections.title}`);
  lines.push("");
  const pg = ov.postGoCorrections;
  lines.push(`| ${ui.thExecType} | ${ui.thExecCount} | ${ui.thSteerSum} | ${ui.thSteerAvg} | ${ui.thSteerZero} | ${ui.thSteerWith} |`);
  lines.push("| :--- | ---: | ---: | ---: | ---: | ---: |");
  for (const key of ["zeroOneshot", "deliberatedApprove", "zeroApprove", "deliberatedOneshot", "allGo"]) {
    const row = pg[key];
    lines.push(
      `| ${ui.postGoLabels[key]} | ${row.goCount} | ${row.totalCorrections} | ${fmtNum(row.avgCorrections)} | ${row.zeroCorrectionPct}% (${row.zeroCorrectionCount}) | ${row.withCorrectionPct}% (${row.withCorrectionCount}) |`
    );
  }
  addGuideMd(loc.guides.postGoCorrections);

  lines.push(`## ${loc.guides.contextAndSessions.title}`);
  lines.push("");
  const cs = ov.contextAndSessions;
  lines.push(`### ${ui.ctxMdHeading}`);
  lines.push("");
  lines.push(`| ${ui.thMetric} | ${ui.thMeasured} | ${ui.thMedian} | ${ui.thMean} | ${ui.thMax} |`);
  lines.push("| :--- | ---: | ---: | ---: | ---: |");
  lines.push(`| ${ui.ctxMdInitRow} | ${cs.initialContext.measuredSessions} | ${fmtTokens(cs.initialContext.median)} | ${fmtTokens(cs.initialContext.mean)} | ${fmtTokens(cs.initialContext.max)} |`);
  lines.push(`| ${ui.ctxMdPeakRow} | ${cs.peakContext.measuredSessions} | ${fmtTokens(cs.peakContext.median)} | ${fmtTokens(cs.peakContext.mean)} | ${fmtTokens(cs.peakContext.max)} |`);
  lines.push("");
  lines.push(`### ${ui.ctxMdLenHeading}`);
  lines.push("");
  lines.push(
    `${ui.thMedian}: **${fmtNum(cs.sessionLength.median)}** / ${ui.thMean}: **${fmtNum(cs.sessionLength.mean)}** / ${ui.thMax}: **${fmtNum(cs.sessionLength.max)}**`
  );
  lines.push("");
  lines.push(`| ${ui.thSessionBucket} | ${ui.kpiSessions} | ${ui.thShare} |`);
  lines.push("| :--- | ---: | ---: |");
  for (const b of cs.sessionLength.buckets) {
    lines.push(`| ${loc.sessionBuckets[b.key] || b.label} | ${b.count} | ${b.pct}% |`);
  }
  addGuideMd(loc.guides.contextAndSessions);

  return lines.join("\n") + "\n";
}

function renderPill(label, tone) {
  return `<span class="pill pill-${escapeHtml(tone)}">${escapeHtml(label)}</span>`;
}

function renderDeltaPill(delta, unit = "pt") {
  if (delta === null || delta === undefined) return "";
  const tone = delta > 0 ? "pos" : delta < 0 ? "neg" : "neutral";
  return renderPill(fmtDelta(delta, unit), tone);
}

function renderCardHeaderHtml(headingText, guideKey, aboutLabel) {
  return `<div class="card-head">
      <h2>${escapeHtml(headingText)}</h2>
      <button type="button" class="info-link" data-guide="${escapeHtml(guideKey)}">${escapeHtml(aboutLabel)}</button>
    </div>`;
}

function renderGuideDialogHtml(loc) {
  const ui = loc.ui;
  const sections = Object.entries(loc.guides)
    .map(([key, g]) => {
      const itemRows = g.items
        .map(
          (it) =>
            `<div class="dlg-item"><div class="dlg-item-tag">${renderPill(it.label, it.tone)}</div><div class="dlg-item-desc">${escapeHtml(it.desc)}</div></div>`
        )
        .join("");
      const highItems = g.high.map((t) => `<li>${escapeHtml(t)}</li>`).join("");
      const lowItems = g.low.map((t) => `<li>${escapeHtml(t)}</li>`).join("");
      return `<template id="guide-tpl-${escapeHtml(key)}">
        <div class="dlg-head">
          <h3>${escapeHtml(g.title)}</h3>
          <button type="button" class="dlg-close" aria-label="${escapeHtml(ui.closeLabel)}">×</button>
        </div>
        <div class="dlg-body">
          <div class="dlg-sec">
            <div class="dlg-label">${escapeHtml(ui.dlgDef)}</div>
            <p>${escapeHtml(g.meaning)}</p>
          </div>
          <div class="dlg-sec">
            <div class="dlg-label">${escapeHtml(ui.dlgCriteria)}</div>
            <div class="dlg-items">${itemRows}</div>
          </div>
          <div class="dlg-sec">
            <div class="dlg-label">${escapeHtml(ui.dlgWhy)}</div>
            <p>${escapeHtml(g.why)}</p>
          </div>
          <div class="tradeoffs">
            <div class="to-box">
              <strong>${escapeHtml(ui.dlgHigh)}</strong>
              <ul>${highItems}</ul>
            </div>
            <div class="to-box">
              <strong>${escapeHtml(ui.dlgLow)}</strong>
              <ul>${lowItems}</ul>
            </div>
          </div>
        </div>
      </template>`;
    })
    .join("\n");

  return `${sections}
  <dialog id="guide-dialog" class="guide-dialog" aria-modal="true"></dialog>`;
}

function renderGenreBarsHtml(slice, loc, deltas = null) {
  const items = slice.genres.items;
  const maxPct = Math.max(25, ...items.map((i) => i.pct));

  const rows = items
    .map((item, idx) => {
      const widthPct = item.count > 0 ? Math.max(1.5, (item.pct / maxPct) * 100) : 0;
      const color = GENRE_COLORS[item.g] || "#64748b";
      const deltaObj = deltas ? deltas[idx] : null;
      const deltaHtml = deltaObj ? renderDeltaPill(deltaObj.deltaPt) : "";
      const fillHtml =
        widthPct > 0
          ? `<div class="g-fill" style="width:${widthPct.toFixed(1)}%;background:${color}"></div>`
          : "";
      return `<div class="g-row">
        <div class="g-tag">${renderPill(loc.genres[item.g], `g${item.g}`)}</div>
        <div class="g-track">${fillHtml}</div>
        <div class="g-stat"><strong>${item.pct}%</strong> <span class="muted-cnt">(${item.count})</span> ${deltaHtml}</div>
      </div>`;
    })
    .join("");

  return `<div class="g-chart" role="list" aria-label="${escapeHtml(loc.guides.genres.title)}">${rows}</div>`;
}

function renderDecisionDepthSvg(slice, loc) {
  const b = slice.decisionDepth.buckets;
  const seg = loc.ui.depthSegs;
  const segments = [
    { label: seg.zeroOneshot, pct: b.zeroOneshot.pct, count: b.zeroOneshot.count, color: "#f97316" },
    { label: seg.zeroApprove, pct: b.zeroApprove.pct, count: b.zeroApprove.count, color: "#eab308" },
    { label: seg.d1to2, pct: b.d1to2.pct, count: b.d1to2.count, color: "#3b82f6" },
    { label: seg.d3to5, pct: b.d3to5.pct, count: b.d3to5.count, color: "#8b5cf6" },
    { label: seg.d6plus, pct: b.d6plus.pct, count: b.d6plus.count, color: "#059669" },
  ];

  const totalW = 560;
  let cursorX = 20;
  const rects = segments
    .filter((s) => s.pct > 0)
    .map((s) => {
      const w = (s.pct / 100) * totalW;
      const out = `<rect x="${cursorX.toFixed(1)}" y="12" width="${Math.max(2, w).toFixed(1)}" height="28" fill="${s.color}"><title>${escapeHtml(s.label)}: ${s.pct}% (${s.count})</title></rect>`;
      cursorX += w;
      return out;
    })
    .join("");

  const legend = segments
    .map((s, idx) => {
      const x = 20 + (idx % 2) * 285;
      const y = 60 + Math.floor(idx / 2) * 22;
      return `<g transform="translate(${x},${y})"><rect width="12" height="12" rx="3" fill="${s.color}" /><text x="18" y="10" class="svg-val">${escapeHtml(s.label)}: ${s.pct}% (${s.count})</text></g>`;
    })
    .join("");

  const emptyHint =
    slice.decisionDepth.totalGo === 0
      ? `<text x="300" y="30" text-anchor="middle" class="svg-muted">${escapeHtml(loc.ui.goDepthEmpty)}</text>`
      : "";

  return `<svg viewBox="0 0 600 128" class="chart-svg" role="img" aria-label="${escapeHtml(loc.guides.decisionDepth.title)}">
    <rect x="20" y="12" width="${totalW}" height="28" rx="6" class="svg-track" />
    ${rects}${emptyHint}${legend}
  </svg>`;
}

function renderInitialContextTrendSvg(series, loc) {
  if (!series || series.length === 0) {
    return `<div class="empty-note">${escapeHtml(loc.ui.ctxEmpty)}</div>`;
  }

  const sampled =
    series.length <= 60
      ? series
      : series.filter((_, idx) => idx % Math.ceil(series.length / 60) === 0 || idx === series.length - 1);

  const width = 580;
  const height = 150;
  const padL = 48;
  const padR = 16;
  const padT = 16;
  const padB = 28;
  const plotW = width - padL - padR;
  const plotH = height - padT - padB;
  const maxVal = Math.max(10_000, ...sampled.map((d) => d.tokens));

  const coords = sampled.map((d, idx) => {
    const x = sampled.length === 1 ? padL + plotW / 2 : padL + (idx / (sampled.length - 1)) * plotW;
    const y = padT + plotH - (d.tokens / maxVal) * plotH;
    return { x, y, ...d };
  });

  const polyline = coords.map((c) => `${c.x.toFixed(1)},${c.y.toFixed(1)}`).join(" ");
  const dots = coords
    .map(
      (c) =>
        `<circle cx="${c.x.toFixed(1)}" cy="${c.y.toFixed(1)}" r="3.5" fill="#0891b2"><title>${escapeHtml(c.date || "")} ${escapeHtml(c.title)}: ${fmtTokens(c.tokens)} tok</title></circle>`
    )
    .join("");

  const firstDate = sampled[0].date || "";
  const lastDate = sampled[sampled.length - 1].date || "";

  return `<svg viewBox="0 0 ${width} ${height}" class="chart-svg" role="img" aria-label="${escapeHtml(loc.ui.ctxTrendTitle)}">
    <line x1="${padL}" y1="${padT}" x2="${padL}" y2="${padT + plotH}" class="svg-axis" />
    <line x1="${padL}" y1="${padT + plotH}" x2="${width - padR}" y2="${padT + plotH}" class="svg-axis" />
    <text x="${padL - 6}" y="${padT + 8}" text-anchor="end" class="svg-muted">${fmtTokens(maxVal)}</text>
    <text x="${padL - 6}" y="${padT + plotH}" text-anchor="end" class="svg-muted">0</text>
    <text x="${padL}" y="${height - 6}" class="svg-muted">${escapeHtml(firstDate)}</text>
    <text x="${width - padR}" y="${height - 6}" text-anchor="end" class="svg-muted">${escapeHtml(lastDate)}</text>
    ${coords.length > 1 ? `<polyline fill="none" stroke="#0891b2" stroke-width="2" points="${polyline}" />` : ""}
    ${dots}
  </svg>`;
}

function renderSlicePanelsHtml(slice, loc, cmp = null) {
  const ui = loc.ui;
  const deltas = cmp ? cmp.deltas.genres : null;
  const pl = slice.promptLength;
  const sig = slice.signals;
  const pg = slice.postGoCorrections;
  const cs = slice.contextAndSessions;

  const genreMedianRows = pl.byGenre
    .map(
      (r) =>
        `<tr><td>${renderPill(loc.genres[r.g], `g${r.g}`)}</td><td class="num">${r.count}</td><td class="num">${fmtNum(r.median, ui.charUnit)}</td><td class="num">${fmtNum(r.mean, ui.charUnit)}</td></tr>`
    )
    .join("");

  const pgRows = [
    [renderPill(ui.postGoLabels.zeroOneshot, "oneshot"), pg.zeroOneshot],
    [renderPill(ui.postGoLabels.deliberatedApprove, "approve"), pg.deliberatedApprove],
    [renderPill(ui.postGoLabels.zeroApprove, "g4"), pg.zeroApprove],
    [renderPill(ui.postGoLabels.deliberatedOneshot, "g2"), pg.deliberatedOneshot],
    [renderPill(ui.postGoLabels.allGo, "neutral"), pg.allGo],
  ]
    .map(
      ([badgeHtml, row]) =>
        `<tr><td>${badgeHtml}</td><td class="num">${row.goCount}</td><td class="num">${row.totalCorrections}</td><td class="num"><strong>${fmtNum(row.avgCorrections)}</strong></td><td class="num">${row.zeroCorrectionPct}%</td></tr>`
    )
    .join("");

  const sessionLenRows = cs.sessionLength.buckets
    .map(
      (b) =>
        `<div class="mini-bar-row"><span class="mini-lbl">${renderPill(loc.sessionBuckets[b.key] || b.label, "neutral")}</span><div class="mini-track"><div class="mini-fill" style="width:${b.pct}%"></div></div><span class="mini-val">${b.pct}% (${b.count})</span></div>`
    )
    .join("");

  return `
  <div class="kpi-strip">
    <div class="kpi"><span class="k">${escapeHtml(ui.kpiSessions)}</span><span class="v">${slice.counts.sessions}</span></div>
    <div class="kpi"><span class="k">${escapeHtml(ui.kpiTextTurns)}</span><span class="v">${slice.counts.textTurns}</span></div>
    <div class="kpi"><span class="k">${escapeHtml(ui.kpiImageOnly)}</span><span class="v">${slice.counts.imageOnlyTurns} <span class="v-sub">(${slice.counts.imageOnlyPct}%)</span></span></div>
    <div class="kpi"><span class="k">${escapeHtml(ui.kpiGoTurns)}</span><span class="v">${slice.decisionDepth.totalGo}</span></div>
    <div class="kpi"><span class="k">${escapeHtml(ui.kpiSignals)}</span><span class="v">${slice.signals.clarify.pct}% / ${slice.signals.challenge.pct}%</span></div>
  </div>
  <div class="grid">
    <section class="card card-wide">
      ${renderCardHeaderHtml(loc.guides.genres.title, "genres", ui.aboutLink)}
      <div class="subline subline-pills">
        ${renderPill(ui.corePill(slice.genres.corePct, slice.genres.coreCount), "core")}
        ${renderPill(ui.periphPill(slice.genres.peripheralPct, slice.genres.peripheralCount), "periph")}
        ${cmp ? `<span class="sub-note">${escapeHtml(ui.deltaNote)}</span>` : ""}
      </div>
      ${renderGenreBarsHtml(slice, loc, deltas)}
    </section>

    <section class="card">
      ${renderCardHeaderHtml(loc.guides.promptLength.title, "promptLength", ui.aboutLink)}
      <div class="stat-row">
        <div class="stat-pill"><span class="k">${escapeHtml(ui.lenMedian)}</span><span class="v">${fmtNum(pl.median, ui.charUnit)}</span></div>
        <div class="stat-pill"><span class="k">${escapeHtml(ui.lenMean)}</span><span class="v">${fmtNum(pl.mean, ui.charUnit)}</span></div>
        <div class="stat-pill"><span class="k">${escapeHtml(ui.lenShort)}</span><span class="v">${pl.shortPct}%</span></div>
        <div class="stat-pill"><span class="k">${escapeHtml(ui.lenLong)}</span><span class="v">${pl.longPct}%</span></div>
        <div class="stat-pill pill-muted"><span class="k">${escapeHtml(ui.lenImageOnly)}</span><span class="v">${pl.imageOnly.pct}% (${pl.imageOnly.count})</span></div>
      </div>
      <table class="tbl">
        <thead><tr><th>${escapeHtml(ui.thGenre)}</th><th class="num">${escapeHtml(ui.thCount)}</th><th class="num">${escapeHtml(ui.thMedian)}</th><th class="num">${escapeHtml(ui.thMean)}</th></tr></thead>
        <tbody>${genreMedianRows}</tbody>
      </table>
    </section>

    <section class="card">
      ${renderCardHeaderHtml(loc.guides.decisionDepth.title, "decisionDepth", ui.aboutLink)}
      <div class="subline subline-pills">
        ${renderPill(ui.goPillTotal(slice.decisionDepth.totalGo), "neutral")}
        ${renderPill(ui.goPillOneshot(slice.decisionDepth.oneshotTotal), "oneshot")}
        ${renderPill(ui.goPillApprove(slice.decisionDepth.approveTotal), "approve")}
        <span class="sub-note">${escapeHtml(ui.goPreMedian(fmtNum(slice.decisionDepth.medianPreTurns)))}</span>
      </div>
      ${renderDecisionDepthSvg(slice, loc)}
    </section>

    <section class="card">
      ${renderCardHeaderHtml(loc.guides.signals.title, "signals", ui.aboutLink)}
      <div class="signal-bars">
        <div class="mini-bar-row">
          <span class="mini-lbl">${renderPill(ui.sigClarify, "clarify")}</span>
          <div class="mini-track"><div class="mini-fill fill-blue" style="width:${Math.min(100, sig.clarify.pct)}%"></div></div>
          <span class="mini-val"><strong>${sig.clarify.pct}%</strong> (${sig.clarify.count}) ${cmp ? renderDeltaPill(cmp.deltas.clarifyPt) : ""}</span>
        </div>
        <div class="mini-bar-row">
          <span class="mini-lbl">${renderPill(ui.sigChallenge, "challenge")}</span>
          <div class="mini-track"><div class="mini-fill fill-purple" style="width:${Math.min(100, sig.challenge.pct)}%"></div></div>
          <span class="mini-val"><strong>${sig.challenge.pct}%</strong> (${sig.challenge.count}) ${cmp ? renderDeltaPill(cmp.deltas.challengePt) : ""}</span>
        </div>
        <div class="mini-bar-row">
          <span class="mini-lbl">${renderPill(ui.sigEither, "g6")}</span>
          <div class="mini-track"><div class="mini-fill fill-teal" style="width:${Math.min(100, sig.either.pct)}%"></div></div>
          <span class="mini-val"><strong>${sig.either.pct}%</strong> (${sig.either.count})</span>
        </div>
      </div>
    </section>

    <section class="card">
      ${renderCardHeaderHtml(loc.guides.postGoCorrections.title, "postGoCorrections", ui.aboutLink)}
      <div class="subline">${escapeHtml(ui.postGoSub)}</div>
      <table class="tbl">
        <thead><tr><th>${escapeHtml(ui.thExecType)}</th><th class="num">${escapeHtml(ui.thExecCount)}</th><th class="num">${escapeHtml(ui.thSteerSum)}</th><th class="num">${escapeHtml(ui.thSteerAvg)}</th><th class="num">${escapeHtml(ui.thSteerZero)}</th></tr></thead>
        <tbody>${pgRows}</tbody>
      </table>
    </section>

    <section class="card card-wide">
      ${renderCardHeaderHtml(loc.guides.contextAndSessions.title, "contextAndSessions", ui.aboutLink)}
      <div class="stat-row">
        <div class="stat-pill"><span class="k">${escapeHtml(ui.ctxInitMed)}</span><span class="v">${fmtTokens(cs.initialContext.median)}</span></div>
        <div class="stat-pill"><span class="k">${escapeHtml(ui.ctxInitMax)}</span><span class="v">${fmtTokens(cs.initialContext.max)}</span></div>
        <div class="stat-pill"><span class="k">${escapeHtml(ui.ctxPeakMed)}</span><span class="v">${fmtTokens(cs.peakContext.median)}</span></div>
        <div class="stat-pill"><span class="k">${escapeHtml(ui.ctxLenMed)}</span><span class="v">${fmtNum(cs.sessionLength.median, ui.turnShort)}</span></div>
        <div class="stat-pill"><span class="k">${escapeHtml(ui.ctxLenMax)}</span><span class="v">${fmtNum(cs.sessionLength.max, ui.turnShort)}</span></div>
      </div>
      <div class="two-col">
        <div>
          <h3>${escapeHtml(ui.ctxTrendTitle)}</h3>
          ${renderInitialContextTrendSvg(cs.initialContext.series, loc)}
        </div>
        <div>
          <h3>${escapeHtml(ui.ctxLenTitle)}</h3>
          <div class="signal-bars">${sessionLenRows}</div>
        </div>
      </div>
    </section>
  </div>`;
}

/**
 * Renders the zero-CDN single-file HTML dashboard (`dashboard.html`) from `stats.json`.
 *
 * @param {Record<string, any>} stats Parsed `stats.json`.
 * @param {"en" | "ja"} [lang="en"] Output language.
 * @returns {string}
 */
export function renderHtml(stats, lang = "en") {
  const resolvedLang = resolveLang(lang);
  const loc = LOCALES[resolvedLang];
  const ui = loc.ui;
  const ov = stats.overall;
  const cmp = stats.comparison;
  const hasCmp = Boolean(cmp);
  const wLabels = formatWindowLabels(stats.windows, resolvedLang);

  const tabsHtml = hasCmp
    ? `<div class="tabs" role="tablist">
        <button class="tab active" data-tab="overall" role="tab" aria-selected="true">${escapeHtml(ui.tabOverall)}</button>
        <button class="tab" data-tab="recent" role="tab" aria-selected="false">${escapeHtml(wLabels.recentLabel)}</button>
        <button class="tab" data-tab="previous" role="tab" aria-selected="false">${escapeHtml(wLabels.previousLabel)}</button>
      </div>`
    : `<div class="tabs"><span class="badge">${escapeHtml(ui.noComparisonBadge)}</span></div>`;

  const panelOverall = `<div class="tab-panel active" id="panel-overall">${renderSlicePanelsHtml(ov, loc, cmp)}</div>`;
  const panelRecent = hasCmp
    ? `<div class="tab-panel" id="panel-recent">${renderSlicePanelsHtml(cmp.recent, loc, null)}</div>`
    : "";
  const panelPrevious = hasCmp
    ? `<div class="tab-panel" id="panel-previous">${renderSlicePanelsHtml(cmp.previous, loc, null)}</div>`
    : "";

  return `<!DOCTYPE html>
<html lang="${loc.htmlLang}">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>Prompt Kagami — AI Steering Dashboard</title>
<style>
  :root {
    --bg: #f8fafc;
    --surface: #ffffff;
    --surface-2: #f1f5f9;
    --border: #e2e8f0;
    --text: #0f172a;
    --muted: #475569;
    --accent: #2563eb;
    --track: #e2e8f0;
  }
  [data-theme="dark"] {
    --bg: #0b1120;
    --surface: #111827;
    --surface-2: #1e293b;
    --border: #263244;
    --text: #f1f5f9;
    --muted: #94a3b8;
    --accent: #60a5fa;
    --track: #1e293b;
  }
  * { box-sizing: border-box; }
  body {
    margin: 0;
    background: var(--bg);
    color: var(--text);
    font-family: system-ui, -apple-system, "Segoe UI", "Hiragino Sans", "Yu Gothic UI", sans-serif;
    line-height: 1.55;
  }
  .wrap { max-width: 1180px; margin: 0 auto; padding: 24px 20px 56px; }
  header {
    display: flex;
    flex-wrap: wrap;
    justify-content: space-between;
    align-items: flex-start;
    gap: 16px;
    margin-bottom: 20px;
    border-bottom: 1px solid var(--border);
    padding-bottom: 16px;
  }
  h1 { margin: 0 0 4px; font-size: 1.5rem; letter-spacing: -0.02em; }
  h2 { margin: 0 0 10px; font-size: 1.05rem; }
  h3 { margin: 0 0 8px; font-size: 0.9rem; color: var(--muted); }
  .meta { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 6px; font-size: 0.85rem; color: var(--muted); }
  .kpi-strip {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(170px, 1fr));
    gap: 12px;
    margin-bottom: 18px;
  }
  .kpi {
    background: var(--surface);
    border: 1px solid var(--border);
    border-radius: 10px;
    padding: 12px 14px;
  }
  .kpi .k { display: block; font-size: 0.78rem; color: var(--muted); }
  .kpi .v { display: block; font-size: 1.35rem; font-weight: 700; margin-top: 2px; }
  .kpi .v-sub { font-size: 0.88rem; font-weight: 500; color: var(--muted); }
  .pill {
    display: inline-flex;
    align-items: center;
    padding: 2px 9px;
    border-radius: 999px;
    font-size: 0.75rem;
    font-weight: 600;
    line-height: 1.45;
    white-space: nowrap;
    border: 1px solid transparent;
  }
  .pill-g1, .pill-clarify { background: rgba(37, 99, 235, 0.13); color: #1d4ed8; border-color: rgba(37, 99, 235, 0.34); }
  .pill-g2, .pill-challenge { background: rgba(124, 58, 237, 0.13); color: #6d28d9; border-color: rgba(124, 58, 237, 0.34); }
  .pill-g3, .pill-approve, .pill-pos { background: rgba(5, 150, 105, 0.13); color: #047857; border-color: rgba(5, 150, 105, 0.34); }
  .pill-g4, .pill-oneshot { background: rgba(217, 119, 6, 0.14); color: #b45309; border-color: rgba(217, 119, 6, 0.36); }
  .pill-g5, .pill-neg { background: rgba(220, 38, 38, 0.13); color: #b91c1c; border-color: rgba(220, 38, 38, 0.34); }
  .pill-g6 { background: rgba(8, 145, 178, 0.13); color: #0e7490; border-color: rgba(8, 145, 178, 0.34); }
  .pill-g7, .pill-periph, .pill-neutral { background: rgba(100, 116, 139, 0.14); color: #475569; border-color: rgba(100, 116, 139, 0.32); }
  .pill-core { background: rgba(37, 99, 235, 0.10); color: #1e40af; border-color: rgba(37, 99, 235, 0.28); }
  [data-theme="dark"] .pill-g1, [data-theme="dark"] .pill-clarify { background: rgba(59, 130, 246, 0.18); color: #93c5fd; border-color: rgba(59, 130, 246, 0.42); }
  [data-theme="dark"] .pill-g2, [data-theme="dark"] .pill-challenge { background: rgba(139, 92, 246, 0.18); color: #c4b5fd; border-color: rgba(139, 92, 246, 0.42); }
  [data-theme="dark"] .pill-g3, [data-theme="dark"] .pill-approve, [data-theme="dark"] .pill-pos { background: rgba(16, 185, 129, 0.18); color: #6ee7b7; border-color: rgba(16, 185, 129, 0.42); }
  [data-theme="dark"] .pill-g4, [data-theme="dark"] .pill-oneshot { background: rgba(245, 158, 11, 0.18); color: #fcd34d; border-color: rgba(245, 158, 11, 0.42); }
  [data-theme="dark"] .pill-g5, [data-theme="dark"] .pill-neg { background: rgba(239, 68, 68, 0.18); color: #fca5a5; border-color: rgba(239, 68, 68, 0.42); }
  [data-theme="dark"] .pill-g6 { background: rgba(6, 182, 212, 0.18); color: #67e8f9; border-color: rgba(6, 182, 212, 0.42); }
  [data-theme="dark"] .pill-g7, [data-theme="dark"] .pill-periph, [data-theme="dark"] .pill-neutral { background: rgba(148, 163, 184, 0.16); color: #cbd5e1; border-color: rgba(148, 163, 184, 0.34); }
  [data-theme="dark"] .pill-core { background: rgba(59, 130, 246, 0.15); color: #93c5fd; border-color: rgba(59, 130, 246, 0.36); }
  .subline-pills { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; }
  .sub-note { font-size: 0.78rem; color: var(--muted); }
  .g-chart { display: flex; flex-direction: column; gap: 10px; margin-top: 6px; }
  .g-row { display: grid; grid-template-columns: 196px 1fr 180px; gap: 12px; align-items: center; }
  .g-tag { display: flex; justify-content: flex-start; }
  .g-track { height: 14px; background: var(--track); border-radius: 7px; overflow: hidden; }
  .g-fill { height: 100%; border-radius: 7px; }
  .g-stat { display: flex; align-items: center; justify-content: flex-end; gap: 6px; font-size: 0.84rem; font-variant-numeric: tabular-nums; white-space: nowrap; }
  .muted-cnt { color: var(--muted); font-size: 0.8rem; }
  .tabs { display: flex; flex-wrap: wrap; gap: 8px; margin-bottom: 18px; }
  .tab {
    background: var(--surface);
    color: var(--muted);
    border: 1px solid var(--border);
    border-radius: 999px;
    padding: 6px 14px;
    font-size: 0.84rem;
    cursor: pointer;
  }
  .tab.active {
    background: var(--accent);
    color: #ffffff;
    border-color: var(--accent);
    font-weight: 600;
  }
  .badge {
    display: inline-block;
    background: var(--surface-2);
    color: var(--muted);
    border-radius: 999px;
    padding: 5px 12px;
    font-size: 0.8rem;
  }
  .tab-panel { display: none; }
  .tab-panel.active { display: block; }
  .grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 16px; }
  .card {
    background: var(--surface);
    border: 1px solid var(--border);
    border-radius: 12px;
    padding: 16px 18px;
  }
  .card-wide { grid-column: span 2; }
  .subline { font-size: 0.84rem; color: var(--muted); margin-bottom: 12px; }
  .stat-row { display: flex; flex-wrap: wrap; gap: 8px; margin-bottom: 12px; }
  .stat-pill {
    background: var(--surface-2);
    border-radius: 8px;
    padding: 6px 10px;
    min-width: 96px;
  }
  .stat-pill .k { display: block; font-size: 0.72rem; color: var(--muted); }
  .stat-pill .v { display: block; font-size: 0.98rem; font-weight: 700; }
  .pill-muted { border: 1px dashed var(--border); background: transparent; }
  .chart-svg { width: 100%; height: auto; display: block; }
  .svg-label { fill: var(--text); font-size: 12px; font-weight: 500; }
  .svg-val { fill: var(--text); font-size: 12px; }
  .svg-muted { fill: var(--muted); font-size: 11px; }
  .svg-track { fill: var(--track); }
  .svg-axis { stroke: var(--border); stroke-width: 1; }
  .tbl { width: 100%; border-collapse: collapse; font-size: 0.84rem; margin-top: 4px; }
  .tbl th, .tbl td { padding: 6px 8px; border-bottom: 1px solid var(--border); text-align: left; }
  .tbl th { color: var(--muted); font-weight: 600; font-size: 0.78rem; }
  .tbl .num { text-align: right; font-variant-numeric: tabular-nums; }
  .signal-bars { display: flex; flex-direction: column; gap: 10px; margin: 8px 0 4px; }
  .mini-bar-row { display: grid; grid-template-columns: 168px 1fr 165px; gap: 10px; align-items: center; font-size: 0.84rem; }
  .mini-track { height: 12px; background: var(--track); border-radius: 6px; overflow: hidden; }
  .mini-fill { height: 100%; background: var(--accent); border-radius: 6px; }
  .fill-blue { background: #2563eb; }
  .fill-purple { background: #7c3aed; }
  .fill-teal { background: #0891b2; }
  .mini-val { display: flex; justify-content: flex-end; align-items: center; gap: 5px; font-variant-numeric: tabular-nums; white-space: nowrap; }
  .two-col { display: grid; grid-template-columns: 1.2fr 1fr; gap: 18px; margin-top: 8px; }
  .empty-note { color: var(--muted); font-size: 0.85rem; padding: 14px 0; }
  .card-head {
    display: flex;
    justify-content: space-between;
    align-items: baseline;
    gap: 12px;
    margin-bottom: 10px;
  }
  .card-head h2 { margin: 0; }
  .info-link {
    background: none;
    border: none;
    padding: 2px 4px;
    color: var(--accent);
    font-size: 0.78rem;
    cursor: pointer;
    white-space: nowrap;
    text-decoration: underline;
    text-underline-offset: 3px;
  }
  .info-link:hover { opacity: 0.8; }
  .guide-dialog {
    width: min(700px, calc(100vw - 32px));
    max-height: calc(100vh - 48px);
    padding: 0;
    border: 1px solid var(--border);
    border-radius: 14px;
    background: var(--surface);
    color: var(--text);
    box-shadow: 0 24px 64px rgba(0, 0, 0, 0.35);
    overflow: hidden;
  }
  .guide-dialog::backdrop {
    background: rgba(15, 23, 42, 0.58);
    backdrop-filter: blur(3px);
  }
  .dlg-head {
    display: flex;
    justify-content: space-between;
    align-items: center;
    gap: 12px;
    padding: 16px 20px;
    border-bottom: 1px solid var(--border);
  }
  .dlg-head h3 { margin: 0; font-size: 1.02rem; color: var(--text); }
  .dlg-close {
    background: var(--surface-2);
    color: var(--text);
    border: 1px solid var(--border);
    border-radius: 8px;
    width: 30px;
    height: 30px;
    font-size: 1.1rem;
    line-height: 1;
    cursor: pointer;
  }
  .dlg-close:hover { border-color: var(--accent); }
  .dlg-body {
    padding: 18px 20px 22px;
    overflow-y: auto;
    max-height: calc(100vh - 120px);
    font-size: 0.88rem;
  }
  .dlg-sec { margin-bottom: 14px; }
  .dlg-label {
    font-size: 0.76rem;
    font-weight: 700;
    color: var(--muted);
    margin-bottom: 4px;
  }
  .dlg-sec p { margin: 0; }
  .dlg-items {
    display: flex;
    flex-direction: column;
    gap: 8px;
    background: var(--surface-2);
    border-radius: 10px;
    padding: 10px 12px;
  }
  .dlg-item {
    display: grid;
    grid-template-columns: 204px 1fr;
    gap: 10px;
    align-items: start;
    font-size: 0.83rem;
  }
  .dlg-item-tag { display: flex; align-items: center; }
  .dlg-item-desc { line-height: 1.5; }
  .tradeoffs { display: grid; grid-template-columns: 1fr 1fr; gap: 12px; margin-top: 10px; }
  .to-box { background: var(--surface-2); border-radius: 10px; padding: 12px 14px; }
  .to-box strong { display: block; font-size: 0.8rem; margin-bottom: 6px; color: var(--muted); }
  .to-box ul { margin: 0; padding-left: 18px; }
  .to-box li { margin-bottom: 5px; font-size: 0.83rem; }
  .to-box li:last-child { margin-bottom: 0; }
  footer { margin-top: 28px; font-size: 0.78rem; color: var(--muted); text-align: center; }
  @media (max-width: 860px) {
    .grid, .two-col, .tradeoffs { grid-template-columns: 1fr; }
    .card-wide { grid-column: span 1; }
    .g-row { grid-template-columns: 168px 1fr; }
    .g-stat { grid-column: span 2; justify-content: flex-start; }
    .mini-bar-row { grid-template-columns: 148px 1fr 130px; }
    .dlg-item { grid-template-columns: 1fr; gap: 4px; }
  }
  @media print {
    .tabs, .info-link { display: none; }
    body { background: #ffffff; color: #000000; }
  }
</style>
</head>
<body>
<div class="wrap">
  <header>
    <div>
      <h1>Prompt Kagami</h1>
      <div class="meta">
        ${renderPill(`${ui.period} ${stats.windows.minDate || "—"}${ui.rangeSep}${stats.windows.maxDate || "—"}`, "core")}
        ${renderPill(`${ui.generated} ${formatGeneratedAt(stats.generatedAt, stats.timeZone)}`, "neutral")}
      </div>
    </div>
  </header>

  ${tabsHtml}
  ${panelOverall}
  ${panelRecent}
  ${panelPrevious}

  ${renderGuideDialogHtml(loc)}

  <footer>${escapeHtml(ui.footer)}</footer>
</div>
<script>
(function () {
  var root = document.documentElement;
  if (window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)").matches) {
    root.setAttribute("data-theme", "dark");
  }
  var dlg = document.getElementById("guide-dialog");
  document.addEventListener("click", function (ev) {
    var trigger = ev.target && ev.target.closest ? ev.target.closest(".info-link[data-guide]") : null;
    if (trigger && dlg) {
      var tpl = document.getElementById("guide-tpl-" + trigger.getAttribute("data-guide"));
      if (tpl) {
        dlg.innerHTML = "";
        dlg.appendChild(tpl.content.cloneNode(true));
        dlg.showModal();
      }
      return;
    }
    if (ev.target && ev.target.closest && ev.target.closest(".dlg-close") && dlg && dlg.open) {
      dlg.close();
      return;
    }
    if (ev.target === dlg && dlg.open) {
      dlg.close();
    }
  });
  document.querySelectorAll(".tab[data-tab]").forEach(function (btn) {
    btn.addEventListener("click", function () {
      var target = btn.getAttribute("data-tab");
      document.querySelectorAll(".tab[data-tab]").forEach(function (b) {
        var active = b === btn;
        b.classList.toggle("active", active);
        b.setAttribute("aria-selected", active ? "true" : "false");
      });
      document.querySelectorAll(".tab-panel").forEach(function (p) {
        p.classList.toggle("active", p.id === "panel-" + target);
      });
    });
  });
})();
</script>
</body>
</html>
`;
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
      stats: { type: "string" },
      "out-md": { type: "string" },
      "out-html": { type: "string" },
      lang: { type: "string", default: "en" },
    },
    strict: true,
  });

  if (!values.stats || !values["out-md"] || !values["out-html"]) {
    throw new Error(
      "Missing required arguments: --stats <stats.json> --out-md <report.md> --out-html <dashboard.html>"
    );
  }

  const lang = resolveLang(values.lang);
  const stats = JSON.parse(fs.readFileSync(path.resolve(values.stats), "utf8"));
  const md = renderMarkdown(stats, lang);
  const html = renderHtml(stats, lang);

  const outMd = path.resolve(values["out-md"]);
  const outHtml = path.resolve(values["out-html"]);
  fs.mkdirSync(path.dirname(outMd), { recursive: true });
  fs.mkdirSync(path.dirname(outHtml), { recursive: true });
  fs.writeFileSync(outMd, md, "utf8");
  fs.writeFileSync(outHtml, html, "utf8");

  console.log(`[render] lang=${lang} wrote ${outMd} (${md.length} chars) and ${outHtml} (${html.length} chars)`);
}

const isDirectRun =
  process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;

if (isDirectRun) {
  try {
    main();
  } catch (err) {
    console.error(`[render] ERROR: ${err.message}`);
    process.exit(1);
  }
}
