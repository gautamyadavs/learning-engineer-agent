# Round-2 5-Persona End-to-End Retake & `v0.8.1` Roundtrip Verification Audit

**Date:** 2026-12-03  
**Version Verified:** `v0.8.1` (`54/54` tests passing across `13` suites in `src/lib/le-scoring/scorer.test.ts`)

---

## 1. Executive Summary

Following the `v0.8.0` UX & WCAG 2.2 AA release, we executed a full **Round-2 5-Persona Revision-Loop Think-Aloud** (`Upload/Paste → 🎯 Goals & Readability Strip → Run AI Audit (v1) → Inline Highlight Popover → ✨ Steer Chips → Accept Fix → Save v2 → Recheck Current Version (v2) → KLI KCs + CSV → Prior Know. (+6)`).

Round 2 uncovered **12 concrete defects and UX friction points** across `Recheck` roundtrips (`P0-1..P0-4`), audience register & cross-question isolation (`P1-1..P1-4`), co-resolved satellite card overload (`P1-5`), keyboard focus retention (`P1-6`, `P2-1`), and OLI Tokamak readability telemetry (`P2-2`). All **12/12** issues are resolved and regression-tested in **`v0.8.1`**.

---

## 2. All 12 Round-2 Retake Issues Resolved in `v0.8.1`

| ID | Persona & Scenario | Root Cause in `v0.8.0` | Verified `v0.8.1` Resolution |
| --- | --- | --- | --- |
| **`P0-1`** | **Dr. Mei-Ling Zhou** (OLI Tokamak `CATA → Dropdown` `Recheck`) | Converted `\| CustomElement \| Dropdown \|` table fell through `detectQuestionFormat` to `'open_ended'`, triggering false **`S3 [unverified]`** and revoking `Ready` on `Recheck`. | Propagates `tkAnchor?.tq?.normalizedFormat` in `analyzeAssessmentTrack` and recognizes `Dropdown / Multi-Input` + `[dropdownN]` in `detectQuestionFormat` → stays `'multi_input'` (`Ready = true`, `0` false `S3`). |
| **`P0-2`** | **Maria Alvarez** (PLUS Peer-Tutoring Lesson `P4` `Recheck`) | `P4` open self-check fix kept `Self-Check Guidance: None provided.` on line 1, causing `Recheck` to re-penalize `P4`. | Replaces `Self-Check Guidance: None provided.` directly with `Self-Check Criteria: Verify your response (1)...` → passes `P4` cleanly on `v2` `Recheck`. |
| **`P0-3`** | **Prof. Amara Okafor** (BSN Sepsis Numeric `Q1`) | `parsedAnsScalar` used `\s*` before `[a-zA-Z%/]+`, capturing `\nFeedback` from the next line (`"28.13\nFeedback."`). | Restricts unit whitespace to horizontal `[ \t]*` on the `Answer:` line only (`"arrive at 28.13."`). |
| **`P0-4`** | **Carlos Mendez** (Workforce L&D Compound `LO2`) | `O3` dropped clauses 2..4 (`"Spot hallucinated appointment policies."`) and collided with `O1` on the same line; `rewrite` and `configure` were missing from `hasObservableVerb`. | Splits compound LOs into sub-lettered `- **LO2a:** .. - **LO2d:**` leaf bullets with instructor framing stripped, adds `rewrite`/`configure` to `hasObservableVerb`, and folds `O1` into `O3` (`v2` reaches `94/94` visible `Ready`). |
| **`P1-1`** | **Maria Alvarez & Prof. Okafor** (`Simpler for Learners` Steer) | `Simpler` steer flipped `isYoungerAudience = true` on adult/clinical/undergraduate cohorts, injecting K–5 kiddie words (`"Right!"`, `"science or math rule"`). | Separates `isElementaryAudience` (`k5_elementary` only) from `wantsPlainLanguage` (respectful, domain-neutral plain language for college, clinical, and workforce cohorts). |
| **`P1-2`** | **Mr. Devon Brooks & Prof. Okafor** (Cross-Question Bleed) | `locateUnitBlockSlice` (`±750` chars / `blockStart + 1200`) crossed `### Q2` boundaries; `FB-N1` and `FB-O1` ingested adjacent MCQ options. | `computeUnitBlockBounds` clamps strictly to the target `### Q...` or `\| CustomElement \|` block even when `f.range` is present, and `FB-N*` / `FB-O*` never read MCQ `parsedOpts`. |
| **`P1-3`** | **Carlos Mendez** (`O1..O6` Steer Formatting) | `O1..O6` steers emitted `"**LO2:** - **LO:** ..."` and lowercase `"**LO1:** identify..."`. | Strips existing bullet/LO prefix once, capitalizes leading Bloom verb, and re-attaches original `- **LOX:**` prefix cleanly. |
| **`P1-4`** | **Mr. Devon Brooks** (Offline `✨ Write Fix` on `IWF-09`, `NUM-02`, `CATA-02`) | Appended `> **Suggested Revision (...):** ... LO1:**` meta-notes into student prose without repairing the item. | Added direct drop-in option/stem/answer replacements for `IWF-09`, `P5`, `IWF-03`, `IWF-04`, `CATA-02`, and `NUM-02`, and stripped `*` from `loHint`. |
| **`P1-5`** | **Mr. Devon Brooks** (`12–15` Satellite Cards on a 2-Item Quiz) | Co-resolved sibling checks (`FB-M2/M3`, `FB-N2`, `OE-06..08` + `A5`, `FB-O2/O3`, `CATA-02`, `O1` on `O3`) spawned separate cards, inviting duplicate credit spend. | `foldCoResolvedFindings` bundles co-resolved siblings onto the primary card (`+N linked: ...` pill + summed `+X.X pts` gain), cutting a 12-finding 2-item quiz to **4 focused 1-to-1 cards** while keeping `computeTrackScore()` 100% unchanged. |
| **`P1-6`** | **Prof. Amara Okafor** (`WCAG 2.4.3` Focus in `KLI KCs` & `Prior Know.`) | Early returns in `renderRailContent` bypassed focus restoration on `pk` and `kcs` tabs, dropping focus to `<body>`. | Extended `captureRailFocusDescriptor` / `restoreRailFocusDescriptor` across `data-practice-mins`, `data-kc-choice`, `data-pk-dec`, `data-pk-resolve`, and `data-pk-delete` (advancing focus to next PK item on delete). |
| **`P2-1`** | **Prof. Okafor & Carlos Mendez** (`#inline-hl-popover` `Tab` & Multi-Check) | Focus stayed on `<mark>` while popover sat at end of `.paper-sheet` (`Tab` skipped popover), and multi-check spans showed only 1 finding. | Focuses primary popover button on open, cycles `Tab`/`Shift+Tab` inside `#inline-hl-popover`, restores focus to live `<mark>` on `Escape`/action, and renders multi-check pill tabs (`data-popover-switch`) when `> 1` active finding shares a span. |
| **`P2-2`** | **Dr. Mei-Ling Zhou** (OLI Tokamak `#doc-metrics-strip`) | `.replace(/^\|.*\|$/gm, ' ')` stripped all `CustomElement` table prose (`Prose Grade: null`) while counting schema keys in `Words:`. | `extractAuthorableProseForMetrics` extracts `Stem`, `Choice*`, `Feedback*`, and `Hint` cells while excluding schema keys (`Prose Grade: ~X.X` live on Tokamak docs). |

---

## 3. Round-3 Post-Fix Verification Summary (All 5 Personas)

1. **Persona 1 (Maria Alvarez · PLUS Peer-Tutoring Lesson):** `Simpler for Learners` on `P4` produces respectful, domain-neutral college tutor criteria; accepting `M2` + `P4` and clicking `Recheck` on `v2` clears `P4` completely (`94/94` visible `✓ Ready`).
2. **Persona 2 (Mr. Devon Brooks · 5th-Grade Water Cycle Quiz):** `Findings` rail drops from `12–15` noisy satellite cards to **`4` clear 1-to-1 cards** (`Q1 IWF-09`, `Q1 FB-M1 [+2 linked]`, `Q2 S3 [+4 linked]`, `Q2 FB-O1 [+2 linked]`); `Q2` fixes stay 100% isolated from `Q1` puddle choices; `IWF-09` replaces `- D. All of the above` with a clean K–5 distractor.
3. **Persona 3 (Dr. Mei-Ling Zhou · CMU OLI Tokamak 6th-Grade Fractions):** `#doc-metrics-strip` displays live `Prose Grade` on `CustomElement` tables; `CATA-02` folds cleanly under `CATA-01`; `v2` `Recheck` after `CATA → Dropdown` conversion keeps `multi_input` format and **`✓ Ready` (`true`)** with zero false `S3`.
4. **Persona 4 (Prof. Amara Okafor · BSN Clinical Sepsis & Screen Reader):** `Q1` numeric `FB-N1` outputs clean `28.13` without `\nFeedback` corruption or `Q2` option leakage; keyboard focus stays anchored across `Findings`, `KLI KCs`, `Prior Know. (+6)`, and `#inline-hl-popover`.
5. **Persona 5 (Carlos Mendez · Workforce L&D Objectives):** `LO2` folds `O1` into `O3` (`+1 linked: O1`), splits all 4 tasks into `- **LO2a:** .. - **LO2d:**` leaf bullets with trainer framing removed, and reaches **`94/94` visible `✓ Ready`** on `v2` `Recheck`.
