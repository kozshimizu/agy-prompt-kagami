# Prompt Kagami Classification Rubric

Authoritative per-turn labeling specification for `classify_workflow.py` (`flash` model).
Follow these rules strictly; do not guess or inflate optional signals.

---

## 1. Mutually Exclusive 7 Genres (`g`: integer `1..7`)

Assign exactly ONE primary intent per turn. For terse replies (e.g., `"ok"`, `"option A"`, `"go ahead"`, `"next"`), always check `prevAiHint` (tail excerpt of the immediately preceding AI reply) and any provided user style notes to determine context.

### Core Engineering (1–5)

- **`1` — Explore & Understand**
  - Reading code, verifying specs/docs, comparing alternatives, checking facts, or investigating root causes **without** ordering edits yet.
  - Examples: `"How does auth work here?"`, `"Compare A vs B from official docs"`, `"Investigate why this error happens (do not fix yet)"`.
  - Boundary: Deciding architecture/scope belongs to `2`. Requesting a bug fix belongs to `4`.

- **`2` — Design & Spec**
  - Requirements, architecture/trade-off discussion, scope reduction, plan review, and **pre-implementation Issue / ADR / spec drafting and review**.
  - Examples: `"Propose two minimal designs — discussion only"`, `"Drop feature X to keep it simple"`, `"Draft an issue first"`, `"Trim section 3 of the plan"`.
  - **CRITICAL NEGATIVE-BRAKE GUARD:** Prompts with an explicit non-execution brake (e.g., `"don't edit files yet"`, `"discussion only"`, `"plan only, no code"`) MUST be classified as `2` (or `1` if pure lookup/research), **NEVER `3`**, even if the prompt mentions words like "implement" or "edit".

- **`3` — Implement & Change**
  - Directing actual creation/modification/refactoring of code, tests, or configs, or approving a plan to start implementation.
  - Examples: `"Sounds good, go ahead and implement"`, `"Implement JWT validation in auth.ts"`, `"Refactor parser.mjs"`, `"Proceed with step 2"`.
  - Boundary: Pre-implementation Issue/plan drafting is `2`. Bug/error fixes are `4`. Post-implementation `git commit/push/PR`/Issue close is `7`.

- **`4` — Verify & Debug**
  - Manual/UI/log/test verification results (including `"works great!"`), error/bug reports, stack traces, and requests to diagnose & fix broken behavior.
  - Examples: `"Tested it, button does nothing"`, `"Fix TypeError on line 42"`, `"Run the test suite and show results"`.
  - Boundary: Code/environment defects are `4`. Stopping AI misunderstandings, unrequested edits, or rule violations is `5`.

- **`5` — Steer & Correct**
  - Correcting AI misunderstandings, stopping premature/unrequested actions, enforcing violated rules/constraints, correcting off-target/verbose responses, or reverting a wrong approach.
  - Examples: `"Stop—I said don't edit yet"`, `"You missed the point"`, `"Too verbose, keep it concise"`, `"Do not add external dependencies—rewrite with stdlib"`.

### Peripheral (6–7)

- **`6` — Meta & Harness**
  - Configuring or refining the AI workflow itself: `AGENTS.md`, `CLAUDE.md`, `GEMINI.md`, rules, skills, plugins, hooks, prompt templates, or agent behavior conventions.
  - Examples: `"Add that rule to AGENTS.md"`, `"Package this procedure as a skill"`, `"Prune outdated agent rules"`.
  - Boundary: If the repository *itself* is an AI plugin/skill product, designing/implementing the product's own features is `2`/`3`; adjusting the workspace's agent harness is `6`.

- **`7` — Chores & Other**
  - Routine non-design/non-implementation ops (`git commit`, `push`, branch, PR creation, closing Issues, running simple commands, moving files) plus greetings, thanks, or unclassifiable chatter.
  - Examples: `"Commit and push"`, `"Close the issue"`, `"Thanks!"`, `"Create a new branch"`.

---

## 2. Execution Decision Tag (`go`: `"none" | "approve" | "oneshot"`)

Assign `"approve"` or `"oneshot"` **ONLY when `g === 3` (Implement & Change)** triggers execution. For all other genres (`1, 2, 4, 5, 6, 7`), always set `"none"`.

- **`"approve"`**: Approving or green-lighting a preceding AI plan/proposal/next-step offer shown in `prevAiHint` (e.g., `"Yes, implement that"`, `"Go with A"`, `"Proceed"`).
- **`"oneshot"`**: Directly instructing code creation/modification/refactoring without waiting for an AI plan/proposal to approve (e.g., `"Add a dark-mode toggle to header.tsx"`, `"Refactor this parser"`).
- **`"none"`**: Not an implementation execution trigger (all `g !== 3`, or non-triggering `g === 3` follow-up notes).

---

## 3. Active Cognition Signals (`signals`: `("clarify" | "challenge")[]`)

Orthogonal to genre (`g`). Default to `[]`; include a signal **only** when clearly evidenced in the user prompt (no inflation). Both may be included if both clearly apply.

- **`"clarify"` (Comprehension / Why Question)**
  - The user pauses to ask about something unclear or asks *why/how* something works or why a choice was made.
  - Examples: `"I don't understand this part"`, `"What does X mean? Give a concrete example"`, `"Why did we choose A over B?"`.
  - Exclude routine task-oriented lookups (`"List files in src/"`, `"Check the CLI docs"`).

- **`"challenge"` (Critical Pushback / Risk Probing)**
  - The user critically questions AI reasoning, necessity, overengineering, edge cases, side effects, metric validity, or information freshness.
  - Examples: `"Do we actually need this?"`, `"Won't this break on empty input?"`, `"Isn't this benchmark outdated?"`, `"Wouldn't that metric reward careless behavior?"`.
  - Exclude simple aesthetic preference tweaks (`"Make it blue"`) or raw pasted stack traces without critique.
