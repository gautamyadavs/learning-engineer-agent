# ADR-0013: Learning Engineering Ecosystem Alignment & Non-Destructive Bidirectional GitHub ↔ Google Drive Sync (`v0.7.0`)

- **Status:** Accepted
- **Date:** 2026-12-02
- **Owners:** Gautam Yadav (`gautamyadavs`) · Reconciled with Yue Wang (`yuewang5@andrew.cmu.edu`) & CMU HCII Learning Engineering Group

---

## 1. Context & Ecosystem Audit

We audited the broader **Learning Engineering Google Group / Tools Competition Inventory**, **CMU HCII Learning Engineering Group monthly meeting notes**, **CMU OLI Tokamak → Torus (`v33`) authoring pipeline**, **PSLC DataShop KC learning-curve requirements**, **Ken Koedinger's lab active-learning & feedback-timing analyses**, and **Yue Wang's Skill Library Architecture & Round 1+2 Test Logs** to verify pedagogical alignment and identify high-leverage capabilities to incorporate into `v0.7.0`.

### 1.1 Landscape Comparison Across Learning Engineering Group Tools

| Ecosystem Tool / Initiative | Primary Focus | What LE Agent (`v0.7.0`) Shares & Extends |
| --- | --- | --- |
| **CMU OLI Tokamak → Torus (`v33`)** | Google Docs table authoring (`\| CustomElement \| MCQ / Dropdown / CATA / Matching / Notebook \|`) imported into Torus; `3 Formative + 3 Summative` auto-graded rule per LO | Native `parseOliTokamakQuestions` parser + `summarizeTorusLoCoverage` `3F + 3S` advisory banner (`Notebook` excluded from auto-graded mastery count; `CATA` discouraged for novice formative practice via `CATA-01`) |
| **PSLC DataShop + UpGrade / Terracotta** | Fine-grained `KC` learning curves (`AFM`/`BKT`) & randomized A/B experiments; frequently blocked by missing `LO`/`KC` item tags in authoring docs | `C1` instrumentation traceability check + KLI Fixed-Time KC Scope Reconciliation + 1-click **`Export KC–LO CSV`** (`formatKcLoInstrumentationCsv`) Q-Matrix exporter |
| **MyProse (Ishizaki, CMU)** & **Playlab.ai** | Writer-agency visual revision choices (`MyProse`) and gated educator AI workspaces with bounded credit budgets (`Playlab.ai`) | Zero-credit canonical **Evidence + `Done when:`** cards, **Top 3 Highest-Impact** focus view, human-gated **`✨ Write Fix` / `Edit Fix` / `Accept Fix`**, **20-fix shared pilot cap** + `$0` RAM-only personal API key unlock |
| **MCQ-quality-coach (SAQUET 19-IWF)** & **CourseTune / TLA** | Isolated MCQ item-writing-flaw checks (`SAQUET`) or curriculum competency mapping (`CourseTune`) | Unified 114-check deterministic `/100` scorer spanning **all 4 tracks** (Objectives, 7-format Assessments, Lesson/Activity Doer-Effect Pages, and Full Modules) + Dual-Source Prior Knowledge (`PK-1`) |
| **Ken Koedinger Lab Active-Learning Studies** | Empirical separation of inline formative practice (`quiz = 0`) vs. checkpoint quizzes (`quiz = 1`), Doer Effect (`P1–P5`), and immediate vs. delayed feedback timing | Zero-overlap `act-*` vs. `questions[]` routing (`ADR-0011`), solver-first `I1` + `S3` Ready-Blocker gates, and strict separation of timing (`FB-S1`) vs. option-specific misconception repair (`FB-M1..M3`) |
| **Yue Wang's `LE Skill Library Architecture v0.1` & `Round 1+2 Test Log`** | 5 non-ordinal finding kinds (`T2.1`), `user_marked_resolved` vs. `verified_resolved` separation (`T5.2` / `NOVEL-02`), and self-contained evidence stimuli (`I-03`) | Collapsible **`✓ Supported Strengths`** drawer, explicit `Mark Resolved` (`user_marked_resolved_unverified`) & `Staged (Unverified)` states preserved in **Export Fix Brief** until `Recheck`, and `I-03` inspectable-source rule in `generate_fix` |

---

## 2. Concrete `v0.7.0` Decisions Shipped

1. **Native CMU OLI Tokamak Table Parsing & Format Aliases (`src/lib/le-scoring/scorer.ts`, `web/heuristic-analyzer.js`):**
   - `normalizeQuestionFormat` maps `notebook` / `oli_notebook` → `'open_ended'` and `matching` / `oli_matching` / `oli_dropdown` → `'multi_input'`.
   - `parseOliTokamakQuestions` parses `| CustomElement | MCQ / Dropdown / CATA / Matching / Notebook |` Markdown tables exported from Google Docs (`Purpose`, `LO`, `Stem`, `Choice1..N`, `Correct`, `Feedback1..N`, `Hint1`), skipping non-question media embeds (`YouTube`) and passing `checkInputSufficiencyGate` natively.
2. **CMU OLI Torus `3F + 3S` Auto-Graded Coverage Advisory (`summarizeTorusLoCoverage`, `web/app.js`):**
   - Surfaces an unscored **CMU OLI Torus `3F + 3S` Coverage** advisory card inside **Rubric Breakdown** on Tracks 2 & 4 showing auto-graded Formative (`F`) and Summative (`S`) counts per LO while keeping `Notebook` (`open_ended`) synthesis prompts tracked separately (`ungradedSynthesisCount`) so authors are never misled before importing into Torus.
3. **PSLC DataShop / Torus `KC–LO Q-Matrix` CSV Exporter (`formatKcLoInstrumentationCsv`, `web/app.js`):**
   - Adds a 1-click **`Export KC–LO CSV`** button inside the **KLI KCs** panel exporting `kc_id`, `parent_lo_unit`, `kli_type`, `scope_decision`, `origin`, `kc_statement`, `auto_graded_formative_items`, `auto_graded_summative_items`, and `torus_3f_3s_status` so DataShop KC models are populated from day one.
4. **Yue Skill Library (`T2.1`, `T5.2` / `NOVEL-02`) & Test Log (`I-03`) Alignment:**
   - **`T2.1` Supported Strengths:** Collapsible **`✓ Supported Strengths`** drawer at the bottom of the Issues rail listing rubric checks verified on the current draft.
   - **`T5.2` / `NOVEL-02` Verification State Honesty:** Authors can click **`Mark Resolved`** (`resolved_unverified`) or **`Accept Fix`** (`staged_unverified`); both badges and **`Export Fix Brief (.md)`** explicitly label these `[USER MARKED RESOLVED — UNVERIFIED UNTIL RECHECK]` and `[STAGED — UNVERIFIED UNTIL SAVE & RECHECK]`—never promoting a finding to `verified_resolved` until a fresh **`Recheck`** confirms it.
   - **`I-03` Self-Contained Evidence Prompts:** `generate_fix` system instructions in `web/ai-service.js` and `proxy/cloudflare-worker.js` require evidence-based justification rewrites (`OE-03`, `A2`, `S4`) to include a concrete inspectable scenario, data snippet, or excerpt rather than asking what evidence students *"would look for"* without supplying a source.

---

## 3. Permanent Non-Destructive Bidirectional GitHub ↔ Google Drive Sync Protocol

To keep **GitHub (`gautamyadavs/learning-engineer-agent`)** and the shared **Google Drive (*Learning Engineer Agent Building*, `1tG49IuAYe91ow4F4mhiV4n-sAyOrfgtL`)** continuously synchronized while **guaranteeing zero overwrites of Yue's or any teammate's work**, every update cycle MUST follow these four rules:

1. **Read-First Timestamp & Comment Inspection (`gdrive readonly`):**
   - Before syncing any rubric, scorer, or documentation change, run `gdrive readonly ls 1tG49IuAYe91ow4F4mhiV4n-sAyOrfgtL` and `gdrive readonly info <FILE_ID>` on Yue's active design & calibration docs (`1SMdXYGib3BFI1EJsISzwS4DrRLtpnMcD_OZbJIERhgM`, `19mTxDxtt67_6oSjkD_FMFyZMMRjQRVHNEgOr7wcFr8k`, `1sR7YUt9ERo_6M5PTmrS08UNYuDsD2T3QiP9XJ47shxM`, `1XA524l4qxnRjhXcDTa4YHNujPv2G9LBfRZ86ulzhOTc`, `19dPii5OSL1LNj6l8-7ei8-G3xvKY5B6zD_USMjvybCI`) plus `gdrive readonly list-comments` on shared docs.
2. **Hard Zero-Overwrite Collaborator Boundary:**
   - **NEVER** run `gdrive mutate update`, `gdocs mutate replace-all-content`, `gsheets mutate clear`, `trash`, or `mv` on any file owned by `yuewang5@andrew.cmu.edu`, `mbett@andrew.cmu.edu`, or any other collaborator.
   - Never access restricted holdout/calibration folders (`01_LO_CALIBRATION_DEVELOPMENT_NO_AGENT_ACCESS`, `99_RESTRICTED_SOURCES_HOLD_NO_AGENT_USE`, `06_LE_COMMUNITY_SOURCE_DISCOVERY_NOT_FOR_AGENT`, `99_SUPERSEDED_DO_NOT_LOAD_IN_AGENT`).
3. **Additive Reconciliation Into GitHub First:**
   - Whenever Yue or a teammate adds a new document, tab, rubric rule, or comment in Google Drive, export/read it via `readonly`, reconcile it **additively** into `docs/decisions/00XX-*.md`, `docs/rubric/rubric-v0.3.json`, `src/lib/le-scoring/scorer.ts`, and regression tests in `src/lib/le-scoring/scorer.test.ts`, verify `npm test` passes 100%, and commit/push to GitHub.
4. **Scoped Publication Back to Our Dedicated Shared Drive Package (`1ho_Qbq4gxv0DeKXMTaHPR3hw_4bTOgCT`):**
   - Publish updated machine-readable artifacts (`rubric-v0.3.json`, `scorer.ts`, `scorer.test.ts`, `check-guidance.js`, and new `ADR-00XX` files) exclusively inside our dedicated Gautam-owned subfolder (`1ho_Qbq4gxv0DeKXMTaHPR3hw_4bTOgCT`) and append/update status rows narrowly in Gautam-owned tracking sheets (`1qDqNFOvRIPbjmjVbtgIWfm1w7EEc_ciLDkmU97VX4Lk`) after checking collaborator comments first.
