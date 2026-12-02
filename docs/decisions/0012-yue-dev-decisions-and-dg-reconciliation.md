# ADR-0012: Cross-Team Reconciliation with Yue's Dev Decisions (`D1–D13`) & Unscored Design Goals (`DG-01..04`)

- **Status:** Accepted (`v0.5.1`)
- **Date:** 2026-12-02
- **Deciders:** Gautam Yadav (Scoring Quality & Calibration Lead), aligned with Yue Wang's *LE Agent MVP — Dev decisions (current)* (2026-11-26) and *Review rubric for calibration test v0.2* (2026-11-26)

---

## Context

On 2026-11-26, Yue published *LE Agent MVP — Dev decisions (current)* (`D1–D13`) and *Review rubric for calibration test v0.2 (same as agent)* in the shared *Learning Engineer Agent Building* Google Drive folder, establishing product/shell rules for the Q1 MVP (scoped initially to Tracks 1–2 MCQ & Open-Ended items) alongside Gautam's 4-track `100`-point scoring engine (`v0.5.0`).

Comparing Yue's Nov 26 documents with our GitHub repository surfaced four high-value improvements that make `rubric-v0.3.json`, `scorer.ts`, and the Protected Pilot Studio (`v0.5.1`) a clean, zero-conflict superset of both specifications:

1. **Upstream Design Goals (`D9`, `DG-01..04`):** Yue's calibration test rubric includes four upstream `design_goal` checks (`DG-01` through `DG-04`) that appear as unscored (`0`-point) cards outside the `/100` budget, with `DG-04` (*At least one LO serves the goal*) also contributing to project completeness.
2. **Unverified Checks & Completeness (`D6`, `D7`):** Yue's `D6` (*"Not yet", never "wrong"*) drops `unverified` checks (e.g., an unattached external rubric or not-yet-linked LO) from the quality-score denominator while reporting `checks_counted` and `checks_unverified` under Completeness—while keeping the `S3` (and `I1`) Ready-Blocker gates strictly active (`unverified` `S3` or `I1` still blocks `Ready`).
3. **Upstream-First Priority Ordering & Pattern Grouping (`D2`, `D4`):** Beyond pinning Ready-Blockers (`S3` and `I1`) at the top, Yue's `D2` specifies a deterministic upstream-first tie-breaking order (`design_goal` → `objectives` → `alignment` → `instruction` / `item` → `practice` / `feedback` → `clarity` / `media_a11y`), with `patternUnitIds` grouping repeated flaws across units (`D4`).
4. **On-Click Diff Drafts (`Q1 Recommended: a`) + Exportable Fix Brief (`User actions`):** Yue's `Q1` recommends keeping on-click diff previews + explicit author approval (never auto-rewriting text during Review) alongside a 1-click **Export Fix Brief** containing each finding's check ID, exact quote, why it matters, revision direction, and linked unit/LO.

---

## Decision

### 1. Canonical 114-Check Rubric (`v0.5.1` · 110 Scored `/100` Checks + 4 Unscored `DG-01..04` Checks)
We add `DG-01`, `DG-02`, `DG-03`, and `DG-04` to [rubric-v0.3.json](file:///home/antigravity/gautamyadavs/learning-engineer-agent/docs/rubric/rubric-v0.3.json) with `"dimension": "design_goals"`, `"base_points": 0`, `"scored": false`, and `"unit_type": "design_goal"`:
- **`DG-01`:** Audience and context are clear enough to design for.
- **`DG-02`:** Intended change is stated: what should be different, and for whom.
- **`DG-03`:** Plausible way to tell whether the goal was reached.
- **`DG-04`:** At least one Learning Objective (`LO`) serves the design goal (tracked in `completeness.designGoalsUnlinked` when revising/unverified).

Because `design_goals` is omitted from `dimension_budgets` (`0` points out of `/100`), `scoreReview()` evaluates any `design_goal` units into `designGoalBreakdowns` with zero distortion to existing Track 1–4 `/100` scores, while making `rubric-v0.3.json` (`v0.5.1`) a 100% superset of Yue's 65 calibration-test checks.

### 2. Configurable `unverifiedScoringMode` + Always-On `completeness` Telemetry (`D6` & `D7`)
In [`computeTrackScore`](file:///home/antigravity/gautamyadavs/learning-engineer-agent/src/lib/le-scoring/scorer.ts), we add:
- `unverifiedScoringMode?: 'zero_in_denominator' | 'exclude_from_denominator'` (default `'zero_in_denominator'` so all 22 existing `v0.3.0–v0.5.0` calibration tests remain invariant, while `'exclude_from_denominator'` executes Yue's exact `D6` denominator rule—excluding `unverified` unit-check judgments from `applicable` and renormalizing across verified checks when at least one check in a dimension is verified).
- **Invariant Dual Ready Gates:** Under **both** modes, `S3` (`require_defensible_s3_keys`) and `I1` (`require_accurate_i1_content`) block `ready = false` whenever `S3` or `I1` is `'needs_revision'` OR `'unverified'`.
- **`completeness` Output Object:** Every `TrackScoreOutput` now includes `completeness: { checksCounted, checksUnverified, designGoalsUnlinked }`, surfaced directly on the Studio score card (`X verified · Y unverified`).

### 3. Upstream-First Finding Ranking (`D2`) & Exportable Fix Brief (`formatFixBriefMarkdown`)
- `buildFlattenedFindings` in [web/app.js](file:///home/antigravity/gautamyadavs/learning-engineer-agent/web/app.js) sorts Ready-Blockers (`S3`, `I1`) first and then orders findings upstream-to-downstream (`design_goals` → `objectives` → `alignment` → `instruction` → `item` → `practice` → `feedback` → `media_a11y`), preserving optional `patternUnitIds` (`D4`).
- [`formatFixBriefMarkdown`](file:///home/antigravity/gautamyadavs/learning-engineer-agent/src/lib/le-scoring/scorer.ts) and the new **`Export Fix Brief`** button in [index.html](file:///home/antigravity/gautamyadavs/learning-engineer-agent/index.html) export a clean, tool-agnostic Markdown brief listing score, readiness, completeness, verified strengths, and every active finding's quote, rationale, and revision direction without requiring automated text replacement.

---

## Consequences

- **Zero Conflict Between Pilot Studio (`All 4 Tracks`) and Q1 MVP Shell (`Tracks 1–2`):** Both systems consume the exact same [rubric-v0.3.json](file:///home/antigravity/gautamyadavs/learning-engineer-agent/docs/rubric/rubric-v0.3.json) (`v0.5.1`) and [scorer.ts](file:///home/antigravity/gautamyadavs/learning-engineer-agent/src/lib/le-scoring/scorer.ts), toggling Q1 MVP behavior purely via config (`unverifiedScoringMode: 'exclude_from_denominator'` and format/track scope filters).
- **Shared Google Drive Accessibility:** All canonical `v0.5.1` machine-readable and human-readable artifacts (`rubric-v0.3.json`, `scorer.ts`, `ADR-0008..0012`, and the 114-check Google Docs specs) are synced in the shared *Learning Engineer Agent Building* Drive folder for immediate team review.
