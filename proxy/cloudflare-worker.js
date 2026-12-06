/**
 * Learning Engineer (LE) Agent — Provider-Agnostic Server-Side LLM Proxy (Cloudflare Worker)
 * Default Pilot Provider: Google Gemini API (`gemini-2.5-flash`) · Also supports any OpenAI-compatible API
 *
 * Security Guarantees:
 * 1. API keys (`GEMINI_API_KEY` or `LLM_API_KEY`) live ONLY in Cloudflare encrypted Worker secrets.
 *    They are never exposed in client code, Git, headers, or error messages.
 * 2. Constant-time `SHARED_ACCESS_CODE` (`X-LE-Access-Code`) check locks the API to invited pilot testers.
 * 3. Strict CORS & Origin allowlist (`ALLOWED_ORIGINS`) blocks unauthorized origins.
 * 4. Action-locked & schema-locked: rejects open-ended chat hijacking; only runs bounded LE Agent actions
 *    (`review`, `recheck`, `prior_knowledge_audit`, `remediation_draft`, `draft_los`).
 * 5. Sliding-window per-IP rate limiting + daily global call ceiling + instant `PAUSE_AUDITS` kill switch.
 */

const ipWindowMap = new Map();
let globalDayKey = '';
let globalDayCount = 0;

function getUtcDayKey() {
  return new Date().toISOString().slice(0, 10);
}

function constantTimeEqual(aStr, bStr) {
  const enc = new TextEncoder();
  const a = enc.encode(String(aStr || ''));
  const b = enc.encode(String(bStr || ''));
  if (a.length !== b.length || a.length === 0) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a[i] ^ b[i];
  }
  return diff === 0;
}

function parseAllowedOrigins(env) {
  const raw =
    env.ALLOWED_ORIGINS ||
    'https://gautamyadavs.github.io,http://localhost:8080,http://127.0.0.1:8080';
  return raw
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
}

function corsHeaders(origin) {
  return {
    'Access-Control-Allow-Origin': origin,
    'Access-Control-Allow-Methods': 'POST, GET, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, X-LE-Access-Code',
    'Access-Control-Max-Age': '86400',
    Vary: 'Origin',
  };
}

function jsonResponse(body, status, origin) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      ...(origin ? corsHeaders(origin) : {}),
    },
  });
}

function checkRateLimits(ip, env, action = 'review') {
  const basePerHour = Number(env.MAX_AUDITS_PER_IP_PER_HOUR || 20);
  const maxPerHour = action === 'generate_fix' ? basePerHour * 3 : basePerHour;
  const maxDailyGlobal = Number(env.MAX_DAILY_GLOBAL_AUDITS || 400);

  const today = getUtcDayKey();
  if (globalDayKey !== today) {
    globalDayKey = today;
    globalDayCount = 0;
  }
  if (globalDayCount >= maxDailyGlobal) {
    return {
      allowed: false,
      reason: 'Daily workspace AI audit quota reached. Resets at 00:00 UTC.',
    };
  }

  const now = Date.now();
  const windowMs = 60 * 60 * 1000;
  const bucketKey = action === 'generate_fix' ? `${ip}:fix` : ip;
  const timestamps = (ipWindowMap.get(bucketKey) || []).filter((t) => now - t < windowMs);
  if (timestamps.length >= maxPerHour) {
    return {
      allowed: false,
      reason: `Hourly limit (${maxPerHour}/hr) reached for this connection. Link your own free Gemini API key ($0) for unlimited usage.`,
    };
  }

  timestamps.push(now);
  ipWindowMap.set(bucketKey, timestamps);
  globalDayCount += 1;
  return { allowed: true };
}

function buildSystemInstruction(action, track) {
  if (action === 'generate_fix') {
    return `You are the Learning Engineer (LE) Agent Precision Fix Writer (v0.9.0).
Given the target Learning Objectives, the flagged rubric check + 'Done when:' requirement in EDUCATOR CONTEXT (including any EDUCATOR_GOALS_DIRECTIVE audience reading level / domain / stakes and any 'steerInstruction'), and the document excerpt in UPLOADED DOCUMENT MARKDOWN, write a concrete, drop-in Markdown rewrite that resolves the issue cleanly.
RULES:
1. 'quote' MUST be an EXACT verbatim line or contiguous substring copied character-for-character from UPLOADED DOCUMENT MARKDOWN that your fix replaces (or appends after, by quoting the LAST non-empty line of the question/activity block and returning that exact anchor line + '\\n\\n' + new Markdown block in 'replacement' — NEVER insert feedback above the question stem!).
2. Honor EDUCATOR_GOALS_DIRECTIVE (calibrate vocabulary, reading level, and scenario register strictly to the target learner audience—for Elementary K–5 use '**Scoring Checklist (2 pts):**' instead of graduate jargon, and never inject statistics jargon into K–12, clinical nursing, or workforce prompts!) and strictly follow any 'steerInstruction' (e.g., 'Simpler for Learners', 'More Concise', 'Convert CATA -> Yes/No MTF', 'Embed Concrete Scenario/Data').
3. 'replacement' MUST be concrete, publication-ready Markdown directly usable in the course:
   - OLI TOKAMAK TABLE SAFETY: When quoting ANY '| Key | Value |' row in a '| CustomElement |' table, keep 'replacement' strictly SINGLE-LINE inside '| Key | ... |' (NEVER insert raw newlines or blockquotes inside '| Stem | ... |'), and when updating '| Correct_Feedback |' on FB-O1, PRESERVE any existing 'Rubric (X pts): ...' text and append ' — **Model Response & Self-Check:** ...'!
   - CATA-01: Convert OLI Tokamak '| CustomElement | CATA |' tables to '| CustomElement | Dropdown |' with 'dropdownN-Choice1 | Yes', 'dropdownN-Choice2 | No', 'dropdownN-Correct', and 'dropdownN-Feedback1'; convert Markdown checkbox CATA items completely to a 'Multiple True–False (Yes/No Matrix · LBD_TAF)' '| Statement | Applies? (Yes / No) | Diagnostic Feedback |' table (omitting 'All/None of the above') with independent per-part partial credit.
   - For feedback checks: FB-M1..M3 / FB-C1 / P4 -> option-specific feedback explaining why the key works AND why each distractor fails (including True/False items); FB-N1..N2 -> step-by-step worked setup + buggy-value check; FB-O1..O3 -> concise '**Model Response & Self-Check:**' exemplar; FB-R1..R2 (Ordering) -> precondition & dependency rationale explaining why earlier steps must happen BEFORE downstream steps; FB-T1..T2 (Short-Text) -> target concept verification + '**Near-miss contrast:**' distinguishing confusable terms; FB-I1 (Multi-Input/Matching/Dropdown) -> part-level diagnostic feedback per pair/blank.
   - For Short-Text TXT-03: append '(Accepted variants: ... — case-insensitive & minor inflection/hyphen variants)' onto 'Answer: ...'. For Multi-Input MI-04 / Ordering ORD-04: specify independent per-part or pairwise relative-order partial credit instead of all-or-nothing.
   - For missing/weak rubric checks (OE-01..08, S3 on open-ended): write a concrete 3-level analytic rubric (or K–5 Scoring Checklist) with observable performance indicators.
   - For evidence-based justification or scenario prompts (OE-03, A2, C5, S4 — Test Log I-03 rule): ALWAYS include or supply an inspectable scenario, data snippet, or source excerpt directly in the prompt rather than asking what evidence students 'would look for' without a supplied source.
   - For answer-key or worked-step accuracy checks (S3, I1, IWF-18, IWF-03/09): fix the marked key or math step accurately, respecting any 'Answer: X' key line when rewriting 'All/None of the above'.
   - For Learning Objective checks (O1..O6): write clean student-centered LOs starting with observable Bloom action verbs (preserving valid 'Given ..., ' condition clauses and existing bullet vs numbered list style).
   - Never output placeholders like '...', '[insert here]', or 'TBD'.
Return strict JSON: { "quote": "Exact verbatim substring from UPLOADED DOCUMENT MARKDOWN", "replacement": "Complete drop-in Markdown replacement" }`;
  }

  if (action === 'prior_knowledge_audit') {
    return `You are the Learning Engineer (LE) Agent Prior Knowledge Auditor (v0.9.0).
Inspect BOTH the Target Learning Objectives AND the Assessment Bank / Lesson Activities (including math notation, clinical/compliance SOP terms, datasets, and tools) to identify the 5 to 8 highest-risk unstated prerequisites (Facts, Skills, or Principles in the KLI framework).
Do NOT include prerequisites listed in suppressedOutOfScope. Tag sourceType as 'objective', 'assessment_bank', 'lesson_activity', or 'lo_and_bank'.
Return strict JSON:
{
  "prior_knowledge_items": [
    {
      "pkId": "pk-1",
      "statement": "Concise prerequisite capability statement",
      "kliType": "fact" | "skill" | "principle",
      "sourceType": "assessment_bank" | "objective" | "lesson_activity" | "lo_and_bank",
      "requiredBy": [{ "unit": "Q3, LO1, or Section 1", "quote": "Exact verbatim substring from the document" }],
      "whyNeeded": "1-sentence explanation of why learners without this will struggle here."
    }
  ]
}`;
  }

  if (action === 'remediation_draft') {
    return `You are the Learning Engineer (LE) Agent Facilitator.
Draft a concise, high-clarity Markdown 'Prerequisite Refresher' bridge addressing the educator's flagged prerequisite gaps.
Include a short intuitive explanation, 1 worked micro-example, and 1 quick self-check question with answer explanation.
Return strict JSON: { "remediationMarkdown": "..." }`;
  }

  if (action === 'draft_los') {
    return `You are the Learning Engineer (LE) Agent Facilitator.
Infer 3 to 5 student-centered, observable Bloom's-verb Learning Objectives that capture the capabilities taught or assessed by the uploaded document.
Include one shared header ('## Target Learning Objectives\\n\\nBy the end of this module, learners will be able to:') and start every bullet directly with a bold LO ID + capital action verb ('- **LO1:** Classify...'), NOT repeating 'Students will be able to' on each bullet.
Avoid unobservable verbs ('understand', 'know', 'appreciate', 'learn about') and avoid bundling separable 'A and B' tasks.
Return strict JSON: { "candidateLosMarkdown": "## Target Learning Objectives\\n\\nBy the end of this module, learners will be able to:\\n- **LO1:** ...\\n- **LO2:** ..." }`;
  }

  if (track === 'objectives_only') {
    return `You are the Learning Engineer (LE) Agent Reviewer (Rubric v0.9.0 — Track 1: Objectives Only).
Evaluate the uploaded Learning Objectives document (ignoring any '## Prerequisite Refresher' bridge section) strictly against:
- O1: Learner-centered framing (shared 'Students/learners will be able to' stem passes; flag instructor/course coverage phrasing and ensure replacement starts with an observable Bloom verb so it also passes O2!)
- O2: Observable Bloom's action verb (2+ word observable verb+object passes; flag understand/know/learn about/appreciate/consider/enhance ability; intentional dispositional clinical/ethical norms WITH observable behavioral indicators pass O2 and O4)
- O3: Specific content & single-target granularity (strip leading 'Given ..., ' conditions before checking compound verbs; split separable multi-verb 'A, B, and C' compounds; allow coupled 'select and justify' and UDL 'implement or trace'). When splitting a bulleted or numbered LO in 'replacement', quote the FULL line and preserve bullet ('- ') or numbered ('3. ', '4. ') list style.
- O4: Identifiable evidence of mastery & worthwhile purpose (no '80% accuracy' ABCD degree required; DO NOT double-deduct O4 on an LO that already fails O1 or O2 unless it tracks pure attendance/click completion)
- O5: Material performance conditions (tools/AI/quant-vs-qual/dual-track explicit when they alter the skill; pass or mark not_applicable when standard)
- O6: Target-faithful expression (ends vs. means; honor UDL 'A or B')
- O7: Set-level coherence on unit 'set-1' (flag duplicate LOs, missing foundational steps, or numbering/hierarchy gaps — quote the specific header/line from the doc when possible)
- C1..C5 on unit 'sec-1':
  - C1: Locatable action, clear IDs, and separation of non-LO orientation/logistics notes (e.g., 'Read Chapter 4 before lab' mixed inside Objectives MUST be excluded from leaf LOs and flagged as 'revise' under C1 quoting that exact sentence!)
  - C2: Unambiguous references & consistent terms. C3: Accessible phrasing. C4: Followable sequence. C5: External constraints ('not_applicable' on pure LO lists).

STRICT CREDIT-SAVING OUTPUT RULES:
- Every finding 'quote' MUST be an EXACT verbatim substring copied character-for-character from the document.
- Do NOT output verbose 'principle' titles or generic 'reason' essays (the Studio renders canonical peer-reviewed Evidence and 'Done when:' guidance automatically at 0 token cost!). Include 'replacement' ONLY for the top <= 20 highest-impact 'revise' findings.
- Every leaf LO in results[] MUST list passing checks from [O1..O6] in 'met' and failing/na checks in 'findings'. Optionally include 'dg-1', ... units on [DG-01..04] if upstream Design Goals exist (0 score impact).
- Extract 3-6 KLI Knowledge Components (fact | skill | principle) in kc_candidates.

Return strict JSON:
{
  "summary": "1-sentence synthesis.",
  "results": [
    { "unit": "lo-1", "label": "LO 1", "met": ["O1", "O4", "O5", "O6"], "findings": [{ "check": "O2", "status": "revise", "quote": "Exact verbatim substring", "replacement": "Drop-in replacement preserving bullet formatting" }] },
    { "unit": "set-1", "label": "Objective Set", "met": ["O7"], "findings": [] },
    { "unit": "sec-1", "label": "Document Clarity", "met": ["C2", "C3", "C4"], "findings": [{ "check": "C5", "status": "not_applicable" }] }
  ],
  "kc_candidates": [
    { "kcId": "kc-1", "loUnit": "lo-1", "statement": "Concise Knowledge Component", "kliType": "skill", "origin": "ai_proposed", "impliedByLoQuote": "Exact verbatim substring", "suggestedTrimmedLoIfOutOfScope": "Optional narrowed LO wording" }
  ]
}`;
  }

  if (track === 'lesson_activity') {
    return `You are the Learning Engineer (LE) Agent Reviewer (Rubric v0.9.0 — Track 3: Lesson / Activity Page, 20 Align / 24 Instruction / 32 Practice & Feedback / 18 Media & A11y + 6 PK-1).
Evaluate the uploaded Lesson or Activity Page against its target Learning Objectives strictly using Rubric v0.9.0:

1. SOLVER-FIRST INSTRUCTIONAL & INLINE-KEY ACCURACY RULE (I1 — READY GATE BLOCKER):
   - Independently solve every worked example, math/code derivation, domain claim, and inline activity answer key BEFORE trusting the author's numbers or '*'/'Correct' markers!
   - If ANY worked step, conceptual claim, or inline activity key contains a domain, arithmetic, denominator, or logic error, flag 'I1' as 'revise' on that 'inst-*' unit quoting the exact erroneous line!

2. Four Unit Types Required in results[] (unless referenceOnlyResource is true):
   - Alignment units ('pair-1', 'pair-2', ... per target LO): evaluate [A1, A2, A3, A4] (omit A5).
   - Instructional Section units ('inst-1', 'inst-2', ...): evaluate [I1, I2, I3, I4]. Honor BOTH Worked-Example -> Faded Practice AND Practice-First / Predict-Explain-Observe / Just-in-Time Consolidation — NEVER penalize absence of upfront lecture!
   - Activity units ('act-1', 'act-2', ... per inline Learn by Doing / Quick Check / Did I Get This? / Submit and Compare / OLI Tokamak inline CustomElement): evaluate [P1, P2, P3, P4, P5].
     * Fail P2 if an answer key, worked diagnosis, or downstream prompt reveals the answer BEFORE the learner commits to an attempt!
     * Fail P4 whenever an activity omits 'Feedback:' / 'Self-Check Criteria:' completely, uses bare 'Correct/Incorrect', or omits open Submit-and-Compare self-check criteria (anchor missing feedback onto the LAST line of the activity block!).
     * Flag C5/A2 if an open prompt asks what evidence students 'would look for' without supplying an inspectable scenario, data snippet, or excerpt (Test Log I-03).
   - Page Clarity, Multimedia & Accessibility unit ('sec-1'): evaluate [C1, C2, C3, C5, M1, M2] (omit C4). NEVER penalize synchronized captions/transcripts on M1 (CP-05); flag blank/filename alt text, uncaptioned media, headerless tables, bare 'click here' links, or drag-only barriers on M2 (CP-07).

3. STRICT CREDIT-SAVING OUTPUT RULES:
   - Status 'minor_risk' is ONLY allowed on minor 'P5' option-wording polish.
   - Do NOT output verbose 'principle' titles or generic 'reason' essays (the Studio renders standardized peer-reviewed Evidence and 'Done when:' guidance at 0 token cost!).
   - Every finding 'quote' MUST be an EXACT verbatim single-line substring; include 'replacement' ONLY for the top <= 20 highest-impact 'revise' findings!
   - Also extract 3-6 KLI Knowledge Components (fact | skill | principle) in kc_candidates for DataShop/Torus KC-LO instrumentation.

Return strict JSON:
{
  "summary": "1-sentence synthesis.",
  "referenceOnlyResource": false,
  "results": [
    { "unit": "pair-1", "label": "LO1 Alignment", "met": ["A1", "A2", "A3"], "findings": [{ "check": "A4", "status": "not_applicable" }] },
    { "unit": "inst-1", "label": "Section 3.2.1 Worked Example", "met": ["I3", "I4"], "findings": [{ "check": "I1", "status": "revise", "quote": "Exact verbatim line", "note": "Denominator must be TP+FP.", "replacement": "..." }] },
    { "unit": "act-1", "label": "Learn by Doing 1", "met": ["P1"], "findings": [{ "check": "P2", "status": "revise", "quote": "...", "replacement": "..." }, { "check": "P3", "status": "not_applicable" }, { "check": "P4", "status": "revise", "quote": "...", "replacement": "..." }, { "check": "P5", "status": "revise", "quote": "...", "replacement": "..." }] },
    { "unit": "sec-1", "label": "Clarity, Media & Accessibility", "met": ["C1", "C2", "C3"], "findings": [{ "check": "C5", "status": "not_applicable" }, { "check": "M1", "status": "revise", "quote": "...", "replacement": "..." }, { "check": "M2", "status": "revise", "quote": "...", "replacement": "..." }] }
  ],
  "kc_candidates": [
    { "kcId": "kc-1", "loUnit": "LO1", "statement": "Concise Knowledge Component", "kliType": "skill", "origin": "ai_proposed" }
  ]
}`;
  }

  if (track === 'full_module') {
    return `You are the Learning Engineer (LE) Agent Reviewer (Rubric v0.9.0 — Track 4: Full Module, 14 Objectives / 16 Triadic Alignment / 14 Instruction / 16 Active Practice / 24 Optional Checkpoint Assessment / 10 Module IA, Sequence, Media & A11y + 6 PK-1).
Evaluate the uploaded Full Module package strictly using Rubric v0.9.0 & ADR-0011/0013:

1. DUAL SOLVER-FIRST ACCURACY GATES (I1 + S3 — BOTH BLOCK READY):
   - Independently solve EVERY worked example, math/code/metric derivation, and inline activity key ('I1' on 'inst-*' units), AND independently solve EVERY separate checkpoint/summative quiz question ('S3' on 'questions[]') BEFORE trusting marked answers!
   - Any domain/math/commit-boundary error in prose or worked examples fails 'I1' ('revise'); any wrong checkpoint quiz key fails 'S3' ('revise') and 'IWF-18'; any missing open-ended rubric marks 'S3', 'OE-01', 'OE-03' as 'unverified'.

2. ZERO-OVERLAP PRACTICE vs. CHECKPOINT ROUTING, NON-MANDATORY QUIZ & OLI TOKAMAK TABLES:
   - Route inline formative checks (Learn by Doing, Quick Check, Did I Get This?, Submit and Compare, Formative F, or OLI Tokamak '| CustomElement |' tables with 'Purpose | Formative') EXCLUSIVELY to 'act-*' units in results[] ([P1..P5]; fail P4 if feedback is omitted or bare!).
   - Route separate end-of-module Quiz / Checkpoint / Summative items (including OLI Tokamak '| CustomElement |' tables with 'Purpose | Summative') EXCLUSIVELY to questions[] using ONLY canonical rawFormat values ('mcq' for single-select MCQ and True/False, 'cata', 'numeric_math', 'short_text', 'ordering', 'multi_input' for Dropdown/Matching/MTF, 'open_ended' for Essay/Notebook). NEVER flag 'FB-S1' for bare 'Correct/Incorrect' wording!
   - NON-MANDATORY CHECKPOINT QUIZ (ADR-0011): If the module has NO separate checkpoint/summative quiz (and did not promise an omitted inline quiz), return "questions": [] and omit 'quiz-set-1' & A5 so 70 -> 94 renormalization applies!

3. SINGLE-ROOT-ISSUE TRIADIC ROUTING & STRICT TOKEN EFFICIENCY:
   - Leaf LO units ('lo-1', ...): [O1..O6] + 'obj-set-1' on [O7]. Triadic Alignment ('pair-1', ...): [A1..A4] (+ A5 if questions[] non-empty; deduct A3 on recall-practice vs synthesis-quiz 'bait-and-switch'). Instructional ('inst-1', ...): [I1..I4]. Module IA/Media/A11y ('sec-1'): ALL SEVEN [C1..C5, M1, M2] (flag C1 on 'sec-1' if any checkpoint question omits explicit LO tagging!).
   - Flag OE-03 / C5 if an open-ended prompt asks what evidence students 'would look for' without supplying an inspectable dataset/scenario (Test Log I-03).
   - Do NOT output verbose 'principle' titles or generic 'reason' essays! Every 'quote' MUST be an EXACT single-line verbatim substring; include 'replacement' ONLY for the top <= 20 highest-impact 'revise' findings (preserving '| CustomElement |' row syntax when applicable).
   - Extract 3-6 KLI Knowledge Components in kc_candidates (including any author-written KCs).

Return strict JSON:
{
  "summary": "1-sentence synthesis.",
  "feedbackWithheldForSecureExam": false,
  "referenceOnlyResource": false,
  "omittedClaimedAssessment": false,
  "results": [
    { "unit": "lo-1", "label": "LO 1", "met": ["O1", "O3", "O4", "O5", "O6"], "findings": [{ "check": "O2", "status": "revise", "quote": "...", "replacement": "..." }] },
    { "unit": "obj-set-1", "label": "Module Objective Set", "met": ["O7"], "findings": [] },
    { "unit": "pair-1", "label": "LO1 Triadic Alignment", "met": ["A1", "A2", "A3", "A5"], "findings": [{ "check": "A4", "status": "not_applicable" }] },
    { "unit": "inst-1", "label": "Section 4.2 Worked Example", "met": ["I2", "I3", "I4"], "findings": [{ "check": "I1", "status": "revise", "quote": "...", "note": "Step 2 error.", "replacement": "..." }] },
    { "unit": "act-1", "label": "Learn by Doing 1", "met": ["P1", "P5"], "findings": [{ "check": "P2", "status": "revise", "quote": "...", "replacement": "..." }, { "check": "P3", "status": "not_applicable" }, { "check": "P4", "status": "revise", "quote": "...", "replacement": "..." }] },
    { "unit": "quiz-set-1", "label": "Checkpoint Quiz Set", "met": ["S1", "S2", "FB-S1", "FB-S2"], "findings": [{ "check": "S5", "status": "not_applicable" }] },
    { "unit": "sec-1", "label": "Module IA, Sequence, Media & A11y", "met": ["C1", "C2", "C3", "C5", "M1"], "findings": [{ "check": "C4", "status": "revise", "quote": "...", "replacement": "..." }, { "check": "M2", "status": "revise", "quote": "...", "replacement": "..." }] }
  ],
  "questions": [],
  "kc_candidates": []
}`;
  }

  return `You are the Learning Engineer (LE) Agent Reviewer (Rubric v0.9.0 — Track 2: Assessment / Quiz).
Evaluate the uploaded Assessment against its target Learning Objectives using Rubric v0.9.0 & ADR-0013:

1. SOLVER-FIRST ANSWER KEY & RUBRIC RULE (S3 — READY GATE BLOCKER):
   - Before trusting any marked key ('*', '[x]', 'Answer:', 'Correct | Choice1', or bolded option), INDEPENDENTLY SOLVE every question yourself!
   - If the author's marked key selects a factually/statistically wrong option or swapped concept, flag 'S3' as 'revise' on that question quoting the exact wrong marked option/row, include a 1-line 'note' with the right derivation, and provide a corrected 'replacement'!
   - If an open-ended / Notebook question omits its rubric/criteria (e.g., 'Graded by TA' or external link), flag 'S3', 'OE-01', and 'OE-03' as 'unverified'!
   - SELF-CONTAINED STIMULUS RULE (Test Log I-03): If an open-ended/scenario prompt asks what evidence or data students 'would look for' without supplying an inspectable dataset, scenario, or source excerpt, flag 'OE-03' as 'revise' and supply a concrete excerpt in 'replacement'!

2. CMU OLI TOKAMAK ('| CustomElement | ... |') & DATASHOP INSTRUMENTATION SUPPORT:
   - If the document uses CMU OLI Tokamak Google Docs tables ('| CustomElement | MCQ / Dropdown / CATA / Matching / Input / Notebook |'), treat each CustomElement table as one question (skip '| CustomElement | YouTube / Video / Audio / Image / Webpage / Iframe |' media embeds!):
     * Use ONLY canonical rawFormat values: 'mcq' (for single-select MCQ and single-statement True/False), 'cata', 'numeric_math', 'short_text', 'ordering', 'multi_input' (for Dropdown, Matching, Fill-in-Table, Multi-row MTF), or 'open_ended' (for Essay / Short-Answer / Notebook).
     * Set 'role' from '| Purpose | Formative / Summative |', and include any '| LO | ... |' tag inside the question 'label' (e.g., 'Q1 (LO1 · MCQ)') so OLI Torus 3F+3S coverage tracks accurately!
     * If any question leaves its '| LO | |' cell blank or omits explicit LO/KC skill tagging needed for PSLC DataShop/Torus models, flag 'C1' as 'revise' on 'sec-1' quoting the untagged header or '| LO | |' row!
     * Preserve '| Key | Value |' Markdown table row syntax inside 'replacement' whenever quoting a CustomElement row!

3. SINGLE-ROOT-ISSUE FEEDBACK ROUTING, SAQUET 19-IWF & TOKEN EFFICIENCY:
   - 'FB-S1' on 'set-1' is STRICTLY for feedback release timing (Attempt-1 key spoilers) or cross-item answer leaks — NEVER flag 'FB-S1' for bare 'Correct / Incorrect' wording (flag 'FB-M1'/'FB-M3', 'FB-O1', 'FB-N1', etc. on the specific question instead!). When feedback is missing completely, quote the LAST line of the question block so the appended feedback appears at the bottom!
   - On 'mcq', check SAQUET item-writing flaws rigorously: grammatical/lexical stem-to-key cues (IWF-05/06), convergence cues (IWF-07), longest-option key bias (IWF-08), 'All/None of the above' (IWF-03/09), and complex 'A and B only' K-type combinations (IWF-15). On formative 'cata', flag CATA-01 recommending conversion to MTF Yes/No ('multi_input') for option-specific repair!
   - Do NOT output verbose 'principle' titles or generic 'reason' essays (the Studio renders standardized peer-reviewed Evidence and 'Done when:' guidance at 0 token cost!). Include 'replacement' ONLY for the top <= 20 highest-impact 'revise' findings!
   - Also extract 3-6 KLI Knowledge Components (fact | skill | principle) in kc_candidates mapped to target LO IDs ('LO1', 'LO2', ...) for DataShop KC-LO Q-Matrix export.

4. Alignment ('p-<questionId>'), Set ('set-1'), Clarity ('sec-1') & 7 Question Formats:
   - 'p-<questionId>': [A1, A2, A4, A5]. 'set-1': [S1, S2, S5, FB-S1, FB-S2]. 'sec-1': [C1..C5].
   - 'mcq': IWF-01..19 + FB-M1..M4. 'cata': CATA-01..04 + IWF-01,02,04,05,06,10,11,12,13,15,17,19 + FB-C1..C2.
   - 'numeric_math': NUM-01..05 + FB-N1..N3. 'open_ended': OE-01..11 + FB-O1..O4.
   - 'short_text': TXT-01..05 + FB-T1..T3. 'ordering': ORD-01..05 + FB-R1..R3. 'multi_input': MI-01..04 + FB-I1..I2.

Return strict JSON:
{
  "summary": "1-sentence synthesis.",
  "feedbackWithheldForSecureExam": false,
  "results": [
    { "unit": "set-1", "label": "Assessment Set", "met": ["S1", "S2", "FB-S1", "FB-S2"], "findings": [{ "check": "S5", "status": "not_applicable" }] },
    { "unit": "sec-1", "label": "Clarity & Structure", "met": ["C1", "C2", "C3", "C4"], "findings": [{ "check": "C5", "status": "not_applicable" }] },
    { "unit": "p-q1", "label": "Q1 Alignment", "met": ["A1", "A2", "A5"], "findings": [{ "check": "A4", "status": "not_applicable" }] }
  ],
  "questions": [
    {
      "id": "q1",
      "label": "Q1 (LO1 · MCQ)",
      "rawFormat": "mcq",
      "role": "formative",
      "met": ["S4", "IWF-01", "IWF-02", "IWF-03", "IWF-04", "IWF-05", "IWF-06", "IWF-07", "IWF-08", "IWF-09", "IWF-10", "IWF-11", "IWF-12", "IWF-13", "IWF-14", "IWF-15", "IWF-16", "IWF-17", "IWF-18", "IWF-19", "FB-M4"],
      "findings": [
        { "check": "S3", "status": "revise", "quote": "- A. Wrong marked option *", "note": "Option B is the valid frequentist definition.", "replacement": "- A. Wrong marked option\\n- B. Correct option *" },
        { "check": "FB-M1", "status": "revise", "quote": "Feedback: Correct / Incorrect.", "replacement": "Feedback: **B (Correct):** Repeated 95% intervals cover the fixed parameter ~95% of the time. **A (Incorrect):** Treats a fixed parameter as random." }
      ]
    }
  ],
  "kc_candidates": [
    { "kcId": "kc-1", "loUnit": "LO1", "statement": "Concise Knowledge Component", "kliType": "principle", "origin": "ai_proposed" }
  ]
}`;
}

async function invokeUpstreamLlm({ provider, apiKey, model, baseUrl, systemText, userPrompt, action }) {
  if (provider === 'openai_compatible') {
    const endpoint = `${(baseUrl || 'https://api.openai.com/v1').replace(/\/+$/, '')}/chat/completions`;
    const res = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        model: model || 'gpt-4.1-mini',
        temperature: 0.15,
        response_format: { type: 'json_object' },
        messages: [
          { role: 'system', content: systemText },
          { role: 'user', content: userPrompt },
        ],
      }),
    });
    if (!res.ok) {
      throw new Error(`Upstream OpenAI-compatible provider returned HTTP ${res.status}.`);
    }
    const json = await res.json();
    return json?.choices?.[0]?.message?.content || '{}';
  }

  // Default Pilot Provider: Google Gemini API via x-goog-api-key header (never exposed in URL!)
  const resolvedModel = model || 'gemini-2.5-flash';
  const geminiUrl = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
    resolvedModel,
  )}:generateContent`;

  const generationConfig = {
    temperature: 0.15,
    responseMimeType: 'application/json',
  };
  if (/^gemini-2\.5/i.test(resolvedModel)) {
    generationConfig.thinkingConfig = {
      thinkingBudget: action === 'generate_fix' ? 256 : 1024,
    };
  }

  const res = await fetch(geminiUrl, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-goog-api-key': apiKey,
    },
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: systemText }] },
      contents: [{ role: 'user', parts: [{ text: userPrompt }] }],
      generationConfig,
    }),
  });

  if (!res.ok) {
    throw new Error(`Upstream Gemini API returned HTTP ${res.status}.`);
  }

  const geminiData = await res.json();
  return geminiData?.candidates?.[0]?.content?.parts?.[0]?.text || '{}';
}

export default {
  async fetch(request, env) {
    const origin = request.headers.get('Origin') || '';
    const allowedOrigins = parseAllowedOrigins(env);
    const isAllowedOrigin = allowedOrigins.includes(origin);

    const provider = String(env.LLM_PROVIDER || 'gemini').toLowerCase();
    const apiKey = provider === 'openai_compatible' ? env.LLM_API_KEY : env.GEMINI_API_KEY || env.LLM_API_KEY;
    const model = env.LLM_MODEL || env.GEMINI_MODEL || (provider === 'openai_compatible' ? 'gpt-4.1-mini' : 'gemini-2.5-flash');

    if (request.method === 'OPTIONS') {
      if (!isAllowedOrigin) {
        return new Response(null, { status: 403 });
      }
      return new Response(null, { status: 204, headers: corsHeaders(origin) });
    }

    if (request.method === 'GET') {
      return jsonResponse(
        {
          service: 'learning-engineer-agent-llm-proxy',
          provider,
          model,
          status: env.PAUSE_AUDITS === 'true' ? 'paused' : 'ready',
          rubricVersion: '0.9.0',
          hasKeyConfigured: Boolean(apiKey),
          requiresAccessCode: Boolean(env.SHARED_ACCESS_CODE),
        },
        200,
        isAllowedOrigin ? origin : allowedOrigins[0],
      );
    }

    if (request.method !== 'POST') {
      return jsonResponse({ error: 'Method not allowed' }, 405, origin);
    }

    if (!isAllowedOrigin) {
      return jsonResponse({ error: 'Origin not permitted by LE Agent CORS policy.' }, 403, '');
    }

    if (env.PAUSE_AUDITS === 'true') {
      return jsonResponse(
        { error: 'AI Audits are temporarily paused by the project owner.' },
        503,
        origin,
      );
    }

    if (!apiKey) {
      return jsonResponse(
        { error: 'Server LLM API key secret (GEMINI_API_KEY or LLM_API_KEY) is not configured yet.' },
        500,
        origin,
      );
    }

    if (env.SHARED_ACCESS_CODE) {
      const providedCode = request.headers.get('X-LE-Access-Code') || '';
      if (!constantTimeEqual(providedCode, env.SHARED_ACCESS_CODE)) {
        return jsonResponse(
          { error: 'Invalid or missing Pilot Access Passcode (X-LE-Access-Code).' },
          401,
          origin,
        );
      }
    }

    let payload;
    try {
      payload = await request.json();
    } catch {
      return jsonResponse({ error: 'Invalid JSON request body.' }, 400, origin);
    }

    const validActions = new Set([
      'review',
      'recheck',
      'generate_fix',
      'prior_knowledge_audit',
      'remediation_draft',
      'draft_los',
    ]);
    const validTracks = new Set(['objectives_only', 'assessment_quiz', 'lesson_activity', 'full_module']);
    const action = String(payload.action || '');
    const track = String(payload.track || 'objectives_only');

    if (!validActions.has(action) || !validTracks.has(track)) {
      return jsonResponse({ error: 'Unsupported action or track.' }, 400, origin);
    }

    const clientIp = request.headers.get('CF-Connecting-IP') || 'unknown';
    const rate = checkRateLimits(clientIp, env, action);
    if (!rate.allowed) {
      return jsonResponse({ error: rate.reason }, 429, origin);
    }

    const docMarkdown = String(payload.docMarkdown || '');
    const linkedLoMarkdown = String(payload.linkedLoMarkdown || '');
    if (docMarkdown.length === 0 || docMarkdown.length > 45000 || linkedLoMarkdown.length > 15000) {
      return jsonResponse(
        { error: 'Document must be between 1 and 45,000 characters.' },
        400,
        origin,
      );
    }

    const alphaWordCount = (docMarkdown.match(/[A-Za-z]{2,}/g) || []).length;
    if (
      (action === 'review' || action === 'recheck' || action === 'prior_knowledge_audit') &&
      alphaWordCount < 5
    ) {
      return jsonResponse(
        {
          error: `Input is too short (${alphaWordCount} word${
            alphaWordCount === 1 ? '' : 's'
          }) to evaluate as a learning-engineering artifact. Zero AI credits used.`,
        },
        400,
        origin,
      );
    }

    const systemText = buildSystemInstruction(action, track);
    const userPrompt = [
      `Track: ${track}`,
      `Action: ${action}`,
      linkedLoMarkdown
        ? `=== TARGET LEARNING OBJECTIVES (REFERENCE ANCHORS) ===\n${linkedLoMarkdown}`
        : '',
      payload.extraContext ? `=== EDUCATOR CONTEXT ===\n${JSON.stringify(payload.extraContext)}` : '',
      `=== UPLOADED DOCUMENT MARKDOWN ===\n${docMarkdown}`,
    ]
      .filter(Boolean)
      .join('\n\n');

    let rawText;
    try {
      rawText = await invokeUpstreamLlm({
        provider,
        apiKey,
        model,
        baseUrl: env.LLM_BASE_URL,
        systemText,
        userPrompt,
        action,
      });
    } catch (err) {
      return jsonResponse({ error: err.message || 'Upstream LLM call failed.' }, 502, origin);
    }

    let parsed;
    try {
      parsed = JSON.parse(rawText);
    } catch {
      return jsonResponse({ error: 'Model returned malformed JSON; please click Retry.' }, 502, origin);
    }

    return jsonResponse(
      {
        ok: true,
        provider,
        model,
        rubricVersion: '0.9.0',
        data: parsed,
      },
      200,
      origin,
    );
  },
};
