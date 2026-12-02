# Learning Engineer (LE) Agent — Protected Pilot Studio & Rubric `v0.5.1`

**Live Protected Pilot Studio:** [https://gautamyadavs.github.io/learning-engineer-agent/](https://gautamyadavs.github.io/learning-engineer-agent/)

Password-protected, WCAG 2.2 AA accessible learning-engineering annotation studio, canonical 100-point rubric specification (`v0.5.1` — all 4 tracks calibrated + unscored upstream Design Goals `DG-01..04` = 114 checks), model-independent deterministic scoring engine (supporting both standalone completeness and Yue `D6` unverified denominator modes), 1-click **Export Fix Brief**, KLI Knowledge Component (`KC`) scope reconciliation, and two-level Prior Knowledge Audit (`PK-1`).

## Supported Evaluation Tracks (`v0.5.1` — All 4 Tracks Live)

| Track | ID | Budget (`/100`) | Status |
| --- | --- | --- | --- |
| **Track 1** | `objectives_only` | `Objectives 74` + `Clarity 20` + `Prior Knowledge (PK-1) 6` = **`100`** (+ optional `0`-pt `DG-01..04`) | **Live & Calibrated** |
| **Track 2** | `assessment_quiz` | `Alignment 20` + `Shared 14` + `Item & Scoring 34` + `Learner Feedback 14` + `Clarity 12` + `Prior Knowledge (PK-1) 6` = **`100`** | **Live & Calibrated** (7 question formats + `S3` Ready gate) |
| **Track 3** | `lesson_activity` | `Alignment 20` + `Instruction & Accuracy 24` + `Active Practice & Feedback 32` + `Clarity, Media & A11y 18` + `Prior Knowledge (PK-1) 6` = **`100`** | **Live & Calibrated** (`I1–I4`, `P1–P5`, `M1–M2` + `I1` Ready gate) |
| **Track 4** | `full_module` | `Objectives 14` + `Triadic Alignment 16` + `Instruction & Accuracy 14` + `Active Practice & FB 16` + `Optional Checkpoint Assessment 24 (6+12+6)` + `Module IA, Sequence, Media & A11y 10` + `Prior Knowledge (PK-1) 6` = **`100`** (+ optional `0`-pt `DG-01..04`) | **Live & Calibrated** (Dual `I1`+`S3` Ready gates + `70→94` auto-renormalization when no separate checkpoint quiz is included) |

## Core Architecture & Security Guarantees

1. **Cryptographic Pilot Passcode Gate (`ADR-0002`, [`web/auth-gate.js`](./web/auth-gate.js)):**
   - The Studio UI stays hidden and `inert` behind a `120,000`-iteration `PBKDF2-HMAC-SHA256` passcode gate until unlocked.
   - Plaintext passcodes are never committed to Git; rotate anytime via `npm run set-passcode -- "NewPasscode"`.
   - One-click **`Lock`** button wipes active tab memory immediately.
2. **LLM-Independent Core + Gemini Pilot Default ([`proxy/cloudflare-worker.js`](./proxy/cloudflare-worker.js), [`docs/llm-pilot-setup-guide.md`](./docs/llm-pilot-setup-guide.md)):**
   - Rubric definitions and `/100` scoring (`src/lib/le-scoring/scorer.ts`) are 100% vendor-neutral.
   - **Google Gemini (`gemini-2.5-flash`)** is pre-configured for pilot testing, alongside a built-in OpenAI-compatible adapter (`LLM_PROVIDER = "openai_compatible"`).
   - Server-side proxy enforces CORS allowlisting (`https://gautamyadavs.github.io`), constant-time `SHARED_ACCESS_CODE` verification (`X-LE-Access-Code`), per-IP + daily global rate caps, and a `PAUSE_AUDITS` kill switch.
3. **Explicit Human-in-the-Loop Authoring & Cross-Team Reconciliation (`ADR-0003`, `ADR-0008`–`0012`):**
   - Nothing runs automatically—authors explicitly click **`Run AI Audit`**, customize or accept fixes (`Edit Fix` / `Accept Fix`), inspect line diffs in **`Preview Diff & Save New Version`**, export a tool-agnostic **`Export Fix Brief (.md)`**, and click **`Recheck`** separately.
   - Zero-credit Missing-LO Pre-Review Gate pauses before spending any LLM calls when an uploaded quiz, lesson, or module lacks target Learning Objectives.
   - Track 4 (`full_module`) audits the complete Backward-Design triangle (`O1–O7`, `A1–A5`, `I1–I4`, `P1–P5`, `C1–C5` + `M1–M2`), enforces dual `I1` + `S3` accuracy Ready gates, and never mandates a separate end-of-module checkpoint quiz—automatically renormalizing `70 → 94` visible points when a module uses embedded formative practice without a separate summative quiz.

## Repository Layout

```text
index.html                        Protected GitHub Pages Annotation Studio (All 4 Tracks + PK-1)
styles.css                        WCAG 2.2 AA editorial design system
web/
  auth-gate.js                    120k-iteration PBKDF2-SHA256 pilot passcode gate
  app.js                          Studio controller, ARIA keyboard/modal manager, Fix Brief & diff versioning
  ai-service.js                   Provider-agnostic LLM client (Gemini pilot default) + sanitizer
  heuristic-analyzer.js           Offline client-side rubric parser & quote anchorer (Tracks 1–4)
  docx-loader.js                  Zero-dependency browser .docx / .md / Google Docs HTML converter
  scorer.js                       Auto-synced browser build of src/lib/le-scoring/scorer.ts
  rubric-v0.3.json                Auto-synced copy of docs/rubric/rubric-v0.3.json (v0.5.1)
proxy/
  cloudflare-worker.js            Provider-agnostic edge proxy (Gemini + OpenAI-compatible, v0.5.1)
  wrangler.toml                   Proxy CORS, rate limits & model configuration
scripts/
  set-passcode.mjs                CLI tool to rotate PBKDF2 salt & hash in web/config.js
  sync-browser-scorer.mjs         Compiles scorer.ts & copies rubric JSON to web/
src/
  lib/le-scoring/
    scorer.ts                     Canonical TypeScript deterministic scoring & PK engine (v0.5.1)
    scorer.test.ts                26-test unit & real-course Drive calibration suite (All 4 Tracks + ADR-0012)
docs/
  llm-pilot-setup-guide.md        Step-by-step Gemini API linking & pilot passcode guide
  rubric/rubric-v0.3.json         Canonical v0.5.1 machine-readable rubric (114 checks: 110 scored + DG-01..04)
  decisions/                      Architecture & Rubric Decision Records (ADRs 0001–0012)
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
