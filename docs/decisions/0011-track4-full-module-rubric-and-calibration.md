# 0011 — Track 4 (`full_module`) 100-Point Rubric, Triadic Alignment, Non-Mandatory Checkpoint Renormalization & Dual `I1`+`S3` Ready Gates

- **Status:** Accepted · 2026-11-29
- **Date:** 2026-11-29
- **Builds on:** [`0003`](0003-separate-review-apply-recheck.md), [`0004`](0004-no-invented-status.md), [`0008`](0008-two-level-audit-and-prior-knowledge-workflow.md), [`0009`](0009-track2-assessment-rubric-feedback-and-item-types.md), [`0010`](0010-track3-lesson-activity-rubric-and-calibration.md)
- **Implements:** [`docs/rubric/rubric-v0.3.json`](../rubric/rubric-v0.3.json), [`src/lib/le-scoring/scorer.ts`](../../src/lib/le-scoring/scorer.ts)

## Context

With Tracks 1 (`objectives_only`), 2 (`assessment_quiz`), and 3 (`lesson_activity`) calibrated and locked (`v0.4.0`), Track 4 (`full_module`) remained the final provisional track in `docs/rubric/rubric-v0.3.json`. A cross-corpus audit of Google Drive specifications (`CORE-01..08`, CMU Eberly Alignment Triangle, OLI/Torus Information Architecture, `OLI Module 9: WHERETO`, `2026 EdDesign Steps 1–5`, `2026 Course Authoring Rubric`, and `05-840 Module 7 Full Package`) alongside peer-reviewed instructional-design and cognitive-science literature surfaced three structural calibration needs:

1. **Inverted Provisional Pillar Weights:** The provisional Track 4 placeholder (`12 / 16 / 10 / 8 / 38 / 10 / 6`) allocated `38 pts` to summative assessment vs. only `18 pts` combined for instruction (`10`) and inline active practice (`8`)—under-weighting the causal **Doer Effect** (Koedinger et al., 2015, 2016; Van Campenhout et al., 2023) and worked-example/KLI instruction inside a module.
2. **Evidence Against Mandatory End-of-Module Checkpoint Quizzes:** Neither `CORE-04`/`CORE-05` (*"A source's local assignment quota is not sufficient to make it universally required; no universal unaided test requirement"*) nor empirical retrieval-practice research warrants forcing every module to include a separate summative checkpoint quiz:
   - Meta-analytic retrieval-practice gains ($g = 0.61$; Adesope, Trevisan, & Sundararajan, 2017; Dunlosky et al., 2013) arise from **active retrieval + explanatory feedback** (which embedded formative `Learn by Doing` / `Did I Get This?` practice provides), not from summative grade stakes.
   - Controlled classroom and cohort studies show **ungraded** retrieval checks match or exceed **graded** module quizzes on cumulative final exams and licensure transfer while lowering test anxiety (Khanna, 2015; Khanna & Cortese, 2016; Hinze & Rapp, 2014; University of Utah School of Medicine `PMC9584017`, 2022: `+4%` final exam, $d = 0.88$, and `+11` USMLE Step 1 points after switching module quizzes to ungraded), whereas excessive module-by-module summative testing can induce over-testing fatigue and "binge-and-purge" study habits (Foss & Pirozzolo, 2017; Thomsen et al., 2022).
   - Project-based and multi-module curricula (e.g., `2026 Course Authoring` Modules 1–4, flipped-classroom pre-work modules, and mastery workshops) legitimately assess summative transfer via cross-module capstones or unit exams outside an individual module file.
3. **Non-Duplication Across the Module Alignment Triangle (`CORE-04`):** Because Track 4 inspects Objectives, Instruction, Formative Practice, and (when present) Checkpoint Assessments together, it requires explicit routing rules so one underlying issue is never double- or triple-penalized across dimensions.

## Decisions

### 1. Track 4 (`full_module`) 100-Point Dimension Budget (`30 / 30 / 24 / 10 / 6` = `100`)
Reusing the locked **101 check IDs** with zero `MOD-*` check bloat:
- **Stage 1 — Module Goals (`14 pts`) & Triadic Alignment (`16 pts`) = `30 pts`:**
  - **`objectives` (`14 pts`):** `O1–O6` (`unit_type: "objective"`) + `O7` (`unit_type: "objective_set"`), 4-way LO/KC segmentation (`leaf_lo`, `umbrella_header`, `author_kc`, `orientation_note`), and `enable_kli_kc_enhancement: true` feeding directly into `PK-1`.
  - **`alignment` (`16 pts`):** **All 5 alignment checks (`A1–A5`) active** (`A1` content/scope, `A2` cognitive & KLI `Fact`/`Skill`/`Principle` demand, `A3` instruction & practice prepare learners for assessed demands, `A4` tool/AI condition consistency across practice and assessment, `A5` graded credit rules when checkpoint assessment is present).
- **Stage 3 — Instructional Explanation & Accuracy (`14 pts`) + Active Practice & Feedback (`16 pts`) = `30 pts`:**
  - **`instructional_content` (`14 pts`):** `I1` (`7` base, **Ready-Gate Blocker**), `I2` (`6` base, `IF–THEN` KLI reasoning), `I3` (`6` base, subgoal worked examples & contrasting cases), `I4` (`5` base, expert-blindspot decomposition & Worked-Example or Practice-First consolidation).
  - **`practice_feedback` (`16 pts`):** `P1–P5` (`4, 3, 3, 3, 3` pts when all 5 apply) evaluating inline `Learn by Doing`, `Did I Get This?`, `Submit and Compare`, and OLI skill-check practice (`referenceOnlyResource: true` renormalizes per `CP-06` for pure reference appendices).
- **Stage 2 — Module Checkpoint / Summative Assessment (`24 pts` when included; auto-renormalized when omitted):**
  - **`assessment_shared` (`6 pts`):** `S1` (purpose/stakes), `S2` (domain sampling across module LOs), `S3` (**Ready-Gate Blocker** — verified keys/rubrics), `S4` (fair stimulus access), `S5` (evidence limits).
  - **`assessment_format` (`12 pts`):** Equal `12 / N` per checkpoint question across all 7 supported question formats (`mcq`, `open_ended`, `cata`, `numeric_math`, `short_text`, `ordering`, `multi_input`).
  - **`assessment_feedback` (`6 pts`):** `2 pts` set-level (`FB-S1..S2`, `set_level_share = 1/3`) + `4 / N` question-level (`FB-*`, `question_level_share = 2/3`); marks `not_applicable` and renormalizes `88 → 94` when `feedbackWithheldForSecureExam: true` (`AS-07`).
- **Module Architecture, Wayfinding, Multimedia & Accessibility (`10 pts` — `clarity`):**
  - **All 7 checks (`C1–C5, M1–M2`) active** (`~1.43 pts` each when all 7 apply): activates `C4` (*followable cross-section sequence, wayfinding & prerequisite dependencies*; Torus IA, UbD `Organize`) alongside `C1–C3, C5` and caption-safe `M1–M2` (`CP-05`, `CP-07`).
- **Prior Knowledge Readiness (`6 pts` — `prior_knowledge`):** `PK-1` (`Audit Prior Knowledge` + Paths A/B/C), seeded by Track 4's KLI KC scope choices.

### 2. Non-Mandatory Checkpoint Quiz & Automatic `70 → 94` Renormalization
A separate checkpoint or summative quiz is **not mandatory in any track**. On Track 4 (`full_module`):
- When a module includes checkpoint/summative `questions` (`N >= 1`), all `24 pts` (`assessment_shared 6 + assessment_format 12 + assessment_feedback 6`) plus `A5` evaluate normally (`94` visible + `6` `PK-1` = `100`).
- When a module includes **no** separate checkpoint/summative `questions` (`N === 0` and no `assessment_set` units) and does **not** claim an inline quiz was attached (`!omittedClaimedAssessment`), `assessment_shared`, `assessment_format`, `assessment_feedback`, and `A5` automatically mark `not_applicable` with **zero penalty**, proportionally renormalizing the active `70` visible points (`Objectives 14 + Alignment 16 + Instruction 14 + Practice 16 + Clarity 10`) to `94` visible points (`scale = 94/70`, `+ 6 PK-1 = 100`).
- Only when a module explicitly promises an inline/attached quiz or rubric that is missing from the submission (`omittedClaimedAssessment: true`, `CORE-04` Material Omission Rule) does `missingExpectedBlocks` record the omission and hold `Ready = false`.

### 3. Zero-Overlap Role Routing, Single-Root-Issue Consolidation & Dual `I1`+`S3` Ready Gates
- **Zero-Overlap Item Routing:** Every interactive prompt in a module routes to **either** `activity` (`practice_feedback` `P1–P5` for inline `Learn by Doing` / `Did I Get This?` / `Formative` / `Practice Before the Quiz`) **or** `question` (`1/N` `assessment_format` for graded `Quiz` / `Checkpoint` / `Summative` items)—never both.
- **Single-Root-Issue Routing (`CORE-04`):** Unassessed "orphan" LOs on a module quiz deduct once under `S2`; "bait-and-switch" modules where recall-only practice precedes unaided synthesis/debugging exam items deduct once under `A3`; tangential off-LO sections/items deduct under `A1`; out-of-order cross-section prerequisites deduct under `C4`.
- **Dual Accuracy Gates:** On Track 4, `ready = true` requires `displayScore >= 80`, `loContextSatisfied`, zero `missingExpectedBlocks`, `I1` earned/N/A, **and** `S3` earned/N/A (whenever checkpoint questions are present).
