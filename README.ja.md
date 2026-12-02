[English](./README.md) | **日本語**

# Prompt Kagami

Google Antigravity のローカル対話ログを Read-Only で集計し、AI の操縦傾向を Markdown と単一 HTML ダッシュボードへ出力するプラグインです。

採点や説教はしません。事実だけを並べる鏡です。

![Prompt Kagami ダッシュボード](./assets/dashboard.png)

## こんな使い方に向いています

- **個人の振り返り:** 自分が「設計先行型」か「一発実行→修正型」か、直近 30 日でどう変わったかを客観的に見る。
- **1on1・ジュニア育成:** 分からないことの質問（`clarify`）やツッコミ（`challenge`）がほぼゼロのまま実行ばかり進んでいないか、事実ベースで対話する。
- **チーム開発・ハーネス点検:** 毎回手で直している軌道修正をルールやテストへ落とすべきか、常時ルールや MCP で初回コンテキストが太りすぎていないかを点検する。

## インストール

グローバルプラグインフォルダへ `git clone` するか、`agy` CLI で入れます。再起動は不要です。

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

Windows で `agy plugin install` が `Access is denied` で失敗する場合は、Antigravity アプリを一度終了してから実行してください。

## 使い方

分析したいワークスペースで `/prompt-kagami` を実行します。

```text
/prompt-kagami
/prompt-kagami --lang ja
/prompt-kagami --out ./memo/kagami
/prompt-kagami --split-date 2026-11-15
/prompt-kagami --exclude <session-id-1>,<session-id-2>
/prompt-kagami --tz Asia/Tokyo
```

出力先はデフォルトで `./prompt-kagami/` です。

- `dashboard.html` — 外部 CDN ゼロの単一 HTML ダッシュボード
- `report.md` — Markdown レポート
- `stats.json` — 決定論集計の生 JSON

出力言語はデフォルト英語、`--lang ja` で日本語になります。

## 集計する 6 指標

1. **7 ジャンルの割合** — 調査・設計・実装・検証不具合・軌道修正・メタ調整・雑務。全体と直近 30 日 vs 前 30 日。
2. **プロンプト長分布** — 中央値・平均・20 字以下短文率・100 字以上長文率・ジャンル別中央値。画像のみ送信は別枠集計。
3. **実行前の議論の深さ** — 実装指示の直前に挟んだ調査・設計・軌道修正の往復数。
4. **能動思考シグナル** — `clarify`（理解質問）と `challenge`（批判的ツッコミ）の比率。
5. **実行後の ⑤軌道修正** — 一発実行と議論あり承認の直後に起きた軌道修正の比較。
6. **コンテキスト重量＆セッション長** — 初回ターン重量・最大到達トークン・セッションあたりターン数。

ダッシュボードの各カード右上にある **この指標について** から、判定基準と多い／少ないときのトレードオフを確認できます。

## Claude Code や他エージェントで使う場合

Google Antigravity 向けに作っていますが、Antigravity 固有なのは入口の `discover.mjs` と `extract.mjs` だけです。後ろの `rubric.md`・`aggregate.mjs`・`render.mjs` は完全にツール非依存の JSON パイプラインになっています。

Claude Code（`~/.claude/projects/*.jsonl`）や Codex・Cursor 等で使いたい場合は、ログを同じ `extracted.json` / `batches.json` 形式へ変換して好きなモデルで分類すればそのまま動きます。正直、このリポをそのまま自分の LLM に食わせて「Claude Code 用にアダプタ作って」と頼めばすぐ設定できるはずです。

## 要件・プライバシー

- Node.js 22+・Python 3.8+。外部 npm / pip 依存ゼロ。
- `~/.gemini/antigravity/brain/` は厳格 Read-Only。意味分類は Antigravity 内蔵の `run_workflow` で完結します。

## ライセンス

[MIT](./LICENSE)
