# Learning Engineer (LE) Agent — Protected Pilot Studio & Rubric `v1.0.0`

**Live Protected Pilot Studio:** [https://gautamyadavs.github.io/learning-engineer-agent/](https://gautamyadavs.github.io/learning-engineer-agent/)

Password-protected, WCAG 2.2 AA accessible learning-engineering annotation studio, canonical 100-point rubric specification (`v1.0.0` — all 4 tracks calibrated + unscored upstream Design Goals `DG-01..04` = 114 checks with 100% concrete repair coverage), shared canonical `web/prompt-spec.js` with **Self-Healing Proxy Client**, full `.docx` ZIP relationship extraction (`word/_rels/document.xml.rels` images, hyperlinks & checkboxes), Grammarly-inspired **Pedagogical Goals & Audience** calibration (`K–5`, `6–12`, `Undergrad`, `Grad/Clinical`, `Workforce L&D` + instructor-metadata-isolated readability & active-time strip), **Pedagogical Steer Chips** + **Inline Highlight Quick-Popover**, **All-4-Track KLI Knowledge Components (`KCs`)** + **PSLC DataShop `KC–LO Q-Matrix` CSV** exporter, native **CMU OLI Tokamak `| CustomElement | ... |`** authoring table parser (`MCQ`, `CATA`, `Dropdown`, `Matching`, `Input`, `Notebook`, `Ordering`) + full `CATA → Dropdown` Yes/No MTF conversion + **Torus `3F + 3S`** coverage advisory across Tracks 2–4, **20-fix shared pilot credit cap** with `\$0` personal RAM-only API key unlock, 1-click **Export Fix Brief**, and dual-source Prior Knowledge Audit (`PK-1`) with item **`Delete`** exclusion.

## Supported Evaluation Tracks (`v1.0.0` — All 4 Tracks Live)

| Track | ID | Budget (`/100`) | Status |
| --- | --- | --- | --- |
| **Track 1** | `objectives_only` | `Objectives 74` + `Clarity 20` + `Prior Knowledge (PK-1) 6` = **`100`** (+ optional `0`-pt `DG-01..04`) | **Live & Calibrated** |
| **Track 2** | `assessment_quiz` | `Alignment 20` + `Shared 14` + `Item & Scoring 34` + `Learner Feedback 14` + `Clarity 12` + `Prior Knowledge (PK-1) 6` = **`100`** | **Live & Calibrated** (7 question formats + OLI Tokamak `CustomElement` + `S3` Ready gate) |
| **Track 3** | `lesson_activity` | `Alignment 20` + `Instruction & Accuracy 24` + `Active Practice & Feedback 32` + `Clarity, Media & A11y 18` + `Prior Knowledge (PK-1) 6` = **`100`** | **Live & Calibrated** (`I1–I4`, `P1–P5`, `M1–M2` + `I1` Ready gate) |
| **Track 4** | `full_module` | `Objectives 14` + `Triadic Alignment 16` + `Instruction & Accuracy 14` + `Active Practice & FB 16` + `Optional Checkpoint Assessment 24 (6+12+6)` + `Module IA, Sequence, Media & A11y 10` + `Prior Knowledge (PK-1) 6` = **`100`** (+ optional `0`-pt `DG-01..04`) | **Live & Calibrated** (Dual `I1`+`S3` Ready gates + `70→94` auto-renormalization when no separate checkpoint quiz is included) |

## Core Architecture & Security Guarantees

1. **Cryptographic Pilot Passcode Gate (`ADR-0002`, [`web/auth-gate.js`](./web/auth-gate.js)):**
   - The Studio UI stays hidden and `inert` behind a `120,000`-iteration `PBKDF2-HMAC-SHA256` passcode gate until unlocked.
   - Plaintext passcodes are never committed to Git; rotate anytime via `npm run set-passcode -- "NewPasscode"`.
   - One-click **`Lock`** button wipes active tab memory immediately.
2. **20-Fix Shared Credit Cap + `$0` Personal RAM-Only API Key Unlock + Zero-Credit Sufficiency Gate ([`web/ai-service.js`](./web/ai-service.js), [`proxy/cloudflare-worker.js`](./proxy/cloudflare-worker.js)):**
   - Zero-credit **`checkInputSufficiencyGate`** catches 1-word stubs, gibberish, casual prose, and track mismatches locally (`— / 100 · Not Scorable · Needs Content`) before spending any LLM tokens.
   - First **20 AI rewrite fixes** run on shared pilot credits (`★ Pilot AI suggestion · Free sample`); fix `21+` blurs AI rewrites while keeping **Impact**, **Evidence**, and **`Done when:`** visible at 0 credit cost, with a 1-click **`Unlock for $0 · Link Your API Key`** modal.
   - Linking a personal Gemini or OpenAI-compatible API key holds it strictly in ephemeral JavaScript RAM (`x-goog-api-key` TLS header direct to Google—never written to `localStorage`, cookies, URLs, or our proxy) and bypasses the shared proxy completely.
   - Canonical peer-reviewed **Evidence** and **`Done when:`** completion sentences for all 114 checks live locally in [`web/check-guidance.js`](./web/check-guidance.js), eliminating vague LLM prose filler and cutting output token usage by ~60%.
3. **CMU Learning Engineering Ecosystem & Non-Destructive Bidirectional Sync (`ADR-0003`, `ADR-0008`–`0013`):**
   - Nothing runs automatically—authors explicitly click **`Run AI Audit`**, generate or customize fixes (`✨ Write Fix` / `Edit Fix` / `Accept Fix`), mark draft resolutions (`Mark Resolved` — preserved as `user_marked_resolved_unverified` distinct from `verified_resolved` until **`Recheck`** runs), export a tool-agnostic **`Export Fix Brief (.md)`**, or export a **PSLC DataShop / Torus `KC–LO Q-Matrix (.csv)`**.
   - Dual-source **Prior Knowledge Audit (`PK-1`)** scans both Target Learning Objectives and the Assessment/Lesson Bank, tagging each prerequisite's source and offering **`✕ Delete`** to exclude unneeded prerequisites outright.
   - Enforces a strict **Non-Destructive GitHub ↔ Google Drive Sync Protocol (`ADR-0013`)**: collaborator docs (such as Yue's specs and test logs) are inspected via `Modified` timestamps and reconciled additively into GitHub without ever overwriting collaborator-owned files.

## Repository Layout

```text
index.html                        Protected GitHub Pages Annotation Studio (All 4 Tracks + PK-1)
styles.css                        WCAG 2.2 AA editorial design system
web/
  auth-gate.js                    120k-iteration PBKDF2-SHA256 pilot passcode gate
  app.js                          Studio controller, Top-3 Impact UX, Supported Strengths, 20-fix cap & Torus/DataShop tools
  check-guidance.js               Zero-credit canonical Impact, peer-reviewed Evidence & Done-when for all 114 checks
  ai-service.js                   Provider-agnostic LLM client, ✨ Write Fix generator, RAM key unlock & FB-S1 deduplicator
  heuristic-analyzer.js           Offline client-side rubric & OLI Tokamak CustomElement parser (Tracks 1–4)
  docx-loader.js                  Zero-dependency browser .docx / .md / Google Docs HTML converter
  scorer.js                       Auto-synced browser build of src/lib/le-scoring/scorer.ts
  rubric-v0.3.json                Auto-synced copy of docs/rubric/rubric-v0.3.json (v0.7.0)
proxy/
  cloudflare-worker.js            Provider-agnostic edge proxy (Gemini + OpenAI-compatible, v0.7.0)
  wrangler.toml                   Proxy CORS, rate limits & model configuration
scripts/
  set-passcode.mjs                CLI tool to rotate PBKDF2 salt & hash in web/config.js
  sync-browser-scorer.mjs         Compiles scorer.ts & copies rubric JSON to web/
src/
  lib/le-scoring/
    scorer.ts                     Canonical TypeScript deterministic scoring, OLI Tokamak/Torus/DataShop & PK engine (v0.7.0)
    scorer.test.ts                39-test unit, sufficiency gate, OLI Tokamak/Torus/DataShop & Drive calibration suite (v0.7.0)
docs/
  llm-pilot-setup-guide.md        Step-by-step Gemini API linking & pilot passcode guide
  rubric/rubric-v0.3.json         Canonical v0.7.0 machine-readable rubric (114 checks: 110 scored + DG-01..04)
  decisions/                      Architecture & Rubric Decision Records (ADRs 0001–0013)
```

## Local Development

Requires Node.js `>= 22` (zero external `npm` runtime dependencies):

```bash
# Run deterministic scorer unit & calibration suite
npm test

# Rotate pilot access passcode (writes PBKDF2 salt + hash only)
npm run set-passcode -- "YourPilotPasscode"

# Serve locally
python3 -m http.server 8123
```
