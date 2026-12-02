# Prompt Kagami — 6-Metric Reference & Trade-off Guide

Prompt Kagami intentionally avoids automated grades or preachy ratings. Interpret every metric jointly with **work type** (greenfield, maintenance, research), **engineer experience level**, and **adjacent metrics**.

---

## 1. 7-Genre Distribution
- **Definition:** Share of text-bearing turns across 5 core engineering acts (`Explore & Understand`, `Design & Spec`, `Implement & Change`, `Verify & Debug`, `Steer & Correct`) and 2 peripheral acts (`Meta & Harness`, `Chores & Other`), overall and rolling 30-day vs previous 30-day.
- **Why it matters:** Empirical agentic-coding studies (MSR / Human Oversight 2026) show human effort has shifted from typing code to exploration, framing, supervision, verification, and harness curation.
- **Trade-offs:**
  - *High Explore/Design:* Strong upfront clarity; overdone on trivial tasks, it slows throughput.
  - *Extreme Implement concentration with thin Explore/Design/Verify/Steer:* Efficient for trivial chores, but among juniors or unfamiliar domains often signals blind delegation.
  - *High Steer/Correct:* Active oversight catching drift, or manually repeating rules instead of codifying them into `Meta & Harness` (`AGENTS.md` / hooks / tests).

## 2. Prompt Length Distribution
- **Definition:** Character-length statistics over text-bearing turns (`charLen > 0`, extracted strictly from `<USER_REQUEST>`): median, mean, p90, short rate (`<=20` chars), long rate (`>=100` chars), and per-genre medians. Zero-text image-only submissions are excluded from length/genre stats and tracked separately.
- **Why it matters:** Deterministic proxy for prompt specificity and interaction cadence.
- **Trade-offs:**
  - *High long-prompt share:* Detailed specs, constraints, and acceptance criteria; repeated boilerplate context belongs in repo harness files.
  - *High short-prompt share:* Crisp flow when context is shared via prior discussion; without discussion in unfamiliar domains, risks underspecified "vague oracle" prompting.

## 3. Pre-Execution Discussion Depth
- **Definition:** Deterministic count of `{Explore, Design, Steer}` turns immediately preceding an `Implement & Change` GO turn within the same session (reset on `Implement` or `Verify & Debug`; `Meta` and `Chores` pass through). Buckets: `0 turns [oneshot / instant approve]`, `1–2`, `3–5`, `6+`.
- **Why it matters:** Anthropic's AI Fluency Index (2026) found upfront approach consultation occurs in only ~10% of sessions, while iterative multi-turn dialogues trigger 4–5.6x more critical verification behaviors.
- **Trade-offs:**
  - *High `0 turns`:* Fast and pragmatic for small, well-understood changes; risky for complex architecture or junior engineers (overengineering and comprehension debt).
  - *High `3–5` / `6+`:* Deliberate scope trimming and alignment; watch for unnecessary ceremony on trivial edits.

## 4. Active Cognition Signals (`clarify` / `challenge`)
- **Definition:** Orthogonal rates of `clarify` (asking about unclear concepts or rationale) and `challenge` (probing AI reasoning, overengineering, edge cases, side effects, or staleness).
- **Why it matters:** 2026 research on Comprehension Debt (Osmani), Cognitive Debt (Storey), and the Polished Output Trap (Anthropic) shows polished AI output suppresses human scrutiny. Top AI PR revert causes are unintended side effects (22%) and overengineering (22%).
- **Trade-offs:**
  - *High:* Strong protection against comprehension debt and AI sycophancy; especially healthy in unfamiliar domains and junior/mid onboarding.
  - *Near zero:* Normal for senior engineers delegating routine territory, but a high-leverage 1-on-1 discussion signal for junior/mid engineers or new domains ("rubber-stamping without understanding").

## 5. Post-Execution Steering Corrections
- **Definition:** Count of `Steer & Correct` turns occurring after an `Implement & Change` GO turn and before the next implementation GO (or session end), comparing `0-turn oneshot` vs `deliberated approve`.
- **Why it matters:** Captures Ambiguity Tax / Repair Multiplier (2026 Spec-Driven research): whether upfront alignment measurably reduces post-execution rework.
- **Trade-offs (always read alongside Metrics 3 & 4):**
  - *Higher after oneshot, lower after deliberated GO:* Upfront discussion is paying off directly.
  - *Zero discussion + zero `clarify`/`challenge` + suspiciously zero corrections:* Often indicates unverified pass-through rather than perfection.
  - *High corrections even after deliberated GO:* Unclear written specs, or context rot / harness bloat dropping agreed rules (cross-check Metric 6).

## 6. Context Weight & Session Length
- **Definition:** Per-session initial context weight (`input_tokens + cache_read_tokens` on the first `PLANNER_RESPONSE`, measuring system prompt + always-on rules + MCP definitions), peak context tokens, and turns-per-session distribution.
- **Why it matters:** 2026 empirical studies (Catastrophic Remembering: rule files grow +226% on average; ETH Zurich `AGENTS.md` benchmarks; Context Rot) show bloated always-on rules and sprawling sessions dilute attention and trigger silent rule drops and hallucinations.
- **Trade-offs:**
  - *Heavy or rising initial tokens:* Audit always-on rules (`AGENTS.md`) and global MCP schemas for pruning or progressive disclosure.
  - *Long sessions:* Continuous context for deep threads, but higher late-session Context Rot risk compared to One Task, One Session hygiene.
