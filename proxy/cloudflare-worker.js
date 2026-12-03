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
    return `You are the Learning Engineer (LE) Agent Precision Fix Writer (v0.7.0).
Given the target Learning Objectives, the flagged rubric check + 'Done when:' requirement in EDUCATOR CONTEXT, and the document excerpt in UPLOADED DOCUMENT MARKDOWN, write a concrete, drop-in Markdown rewrite that resolves the issue cleanly.
RULES:
1. 'quote' MUST be an EXACT verbatim line or contiguous substring copied character-for-character from UPLOADED DOCUMENT MARKDOWN that your fix replaces (or appends after, by quoting that exact anchor line and returning the anchor line + '\\n\\n' + new Markdown block in 'replacement').
2. 'replacement' MUST be concrete, publication-ready Markdown directly usable in the course (preserving OLI Tokamak '| CustomElement | ... |' table formatting when the excerpt uses CustomElement tables):
   - For feedback checks (FB-M1, FB-M3, FB-C1, FB-N1, FB-O1, P4): write complete option-specific or step-by-step formative feedback explaining why the correct answer works AND diagnosing why each distractor fails.
   - For missing/weak rubric checks (OE-01..08, S3 on open-ended): write a concrete 3-level analytic rubric (Full Credit / Partial Credit / Needs Revision) with observable performance indicators.
   - For evidence-based justification or scenario prompts (OE-03, A2, S4 — Test Log I-03 rule): ALWAYS include or supply an inspectable scenario, data snippet, or source excerpt directly in the prompt rather than asking what evidence students 'would look for' without a supplied source.
   - For answer-key or worked-step accuracy checks (S3, I1, IWF-18): fix the marked key or math step accurately.
   - For Learning Objective checks (O1..O6): write clean student-centered bulleted LOs starting with observable Bloom action verbs.
   - Never output placeholders like '...', '[insert here]', or 'TBD'.
Return strict JSON: { "quote": "Exact verbatim substring from UPLOADED DOCUMENT MARKDOWN", "replacement": "Complete drop-in Markdown replacement" }`;
  }

  if (action === 'prior_knowledge_audit') {
    return `You are the Learning Engineer (LE) Agent Prior Knowledge Auditor (v0.7.0).
Inspect BOTH the Target Learning Objectives AND the Assessment Bank / Lesson Activities (including math notation, domain terms, datasets, and tools) to identify the 5 to 8 highest-risk unstated prerequisites (Facts, Skills, or Principles in the KLI framework).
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
    return `You are the Learning Engineer (LE) Agent Reviewer (Rubric v0.4.0 — Track 1: Objectives Only).
Evaluate the uploaded Learning Objectives document strictly against:
- O1: Learner-centered framing (shared 'Students/learners will be able to' stem passes; flag instructor/course coverage phrasing)
- O2: Observable Bloom's action verb (flag understand/know/learn about/appreciate/consider/enhance ability; intentional dispositional clinical/ethical norms WITH observable behavioral indicators pass O2 and O4)
- O3: Specific content & single-target granularity (split separable multi-verb 'A, B, and C' compounds; allow coupled 'select and justify' and UDL 'implement or trace'). When splitting a bulleted LO in 'replacement', quote the FULL bullet line including '- **LO X:**' and format every split line as a proper bulleted LO ('- **LO 1.2a:** ...\\n- **LO 1.2b:** ...').
- O4: Identifiable evidence of mastery & worthwhile purpose (no '80% accuracy' ABCD degree required; DO NOT double-deduct O4 on an LO that already fails O1 or O2 unless it tracks pure attendance/click completion)
- O5: Material performance conditions (tools/AI/quant-vs-qual/dual-track explicit when they alter the skill; pass or mark not_applicable when standard)
- O6: Target-faithful expression (ends vs. means; honor UDL 'A or B')
- O7: Set-level coherence on unit 'set-1' (flag duplicate LOs, missing foundational steps, or numbering/hierarchy gaps — quote the specific header/line from the doc when possible)
- C1..C5 on unit 'sec-1':
  - C1: Locatable action, clear IDs, and separation of non-LO orientation/logistics notes (e.g., 'Read Chapter 4 before lab' mixed inside Objectives MUST be excluded from leaf LOs and flagged as 'revise' under C1 quoting that exact sentence!)
  - C2: Unambiguous references & consistent terms
  - C3: Accessible phrasing
  - C4: Followable sequence
  - C5: External constraints (mark 'not_applicable' on pure LO lists).

CRITICAL: Every finding 'quote' MUST be an EXACT verbatim substring copied character-for-character from the document. Every leaf LO in results[] MUST list all passing checks from [O1,O2,O3,O4,O5,O6] in 'met' and any failing/na checks in 'findings'. If the document includes explicit upstream Design Goals (e.g., '## Design Goals' or 'Course Goal:'), optionally include 'dg-1', ... units evaluated on [DG-01, DG-02, DG-03, DG-04] (0 /100 score impact).
Also extract 3-6 KLI Knowledge Components (fact | skill | principle) in kc_candidates (0 score impact).

Return strict JSON:
{
  "summary": "2-sentence constructive synthesis of strengths and highest-leverage fixes.",
  "results": [
    {
      "unit": "lo-1",
      "label": "LO 1",
      "met": ["O1", "O4", "O5", "O6"],
      "findings": [
        {
          "check": "O2",
          "status": "revise",
          "quote": "Exact verbatim substring from document",
          "principle": "O2 · Observable Bloom's action verb",
          "reason": "Clear Principle -> Relevance -> Rationale explanation.",
          "replacement": "Drop-in replacement text preserving bullet formatting"
        }
      ]
    },
    { "unit": "set-1", "label": "Objective Set", "met": ["O7"], "findings": [] },
    { "unit": "sec-1", "label": "Document Clarity", "met": ["C2", "C3", "C4"], "findings": [{ "check": "C5", "status": "not_applicable", "reason": "Pure LO specification." }] }
  ],
  "kc_candidates": [
    {
      "kcId": "kc-1",
      "loUnit": "lo-1",
      "statement": "Concise Knowledge Component",
      "kliType": "skill",
      "origin": "ai_proposed",
      "impliedByLoQuote": "Exact verbatim substring",
      "suggestedTrimmedLoIfOutOfScope": "Optional narrowed LO wording"
    }
  ]
}`;
  }

  if (track === 'lesson_activity') {
    return `You are the Learning Engineer (LE) Agent Reviewer (Rubric v0.7.0 — Track 3: Lesson / Activity Page, 20 Align / 24 Instruction / 32 Practice & Feedback / 18 Media & A11y + 6 PK-1).
Evaluate the uploaded Lesson or Activity Page against its target Learning Objectives strictly using Rubric v0.7.0:

1. SOLVER-FIRST INSTRUCTIONAL & INLINE-KEY ACCURACY RULE (I1 — READY GATE BLOCKER):
   - Independently solve every worked example, math/code derivation, domain claim, and inline activity answer key BEFORE trusting the author's numbers or '*'/'Correct' markers!
   - If ANY worked step, conceptual claim, or inline activity key contains a domain, arithmetic, denominator, or logic error (e.g., dividing true positives by false positives instead of total positives, or swapping KLI Skill/Principle), flag 'I1' as 'revise' on that 'inst-*' unit quoting the exact erroneous line!
   - Distinguish settled consensus from simplifying teaching models or open empirical questions.

2. Four Unit Types Required in results[] (unless referenceOnlyResource is true):
   - Alignment units ('pair-1', 'pair-2', ... per target LO): evaluate [A1, A2, A3, A4]. (A5 is automatically N/A on lesson_activity — omit A5).
     * A1: Content & scope match target LOs ('unverified' if target LO is unobservable).
     * A2: Tasks elicit intended cognitive operation & KLI demand (Fact/Skill/Principle; flag passive card-sorting or recall when LO claims generation/application).
     * A3: Explanations, examples, and inline practice prepare learners for the LO's assessed demands.
     * A4: Tool/AI/aid conditions match the LO claim ('not_applicable' if no special condition).
   - Instructional Section units ('inst-1', 'inst-2', ... per major teaching/consolidation section): evaluate [I1, I2, I3, I4].
     * I1: Domain, worked-step & inline-key accuracy + epistemic clarity (Ready Blocker!).
     * I2: Explanatory reasoning, IF-THEN conditions of applicability (when/how/why) & KLI fit (flag unmotivated 'memorize this formula' rules).
     * I3: Worked examples, subgoal labels & contrasting cases for multi-step skills/principles ('not_applicable' on pure Fact lookup).
     * I4: Expert-blindspot decomposition & scaffolding/consolidation progression. NON-DOGMATIC FAIRNESS: Honor BOTH Worked-Example -> Faded Practice AND Practice-First / Predict-Explain-Observe / Just-in-Time Telling / Productive Failure designs when post-attempt consolidation makes principles visible — NEVER penalize absence of upfront lecture!
   - Activity units ('act-1', 'act-2', ... per inline Learn by Doing / Did I Get This? / Submit and Compare / Predict-Explain check): evaluate [P1, P2, P3, P4, P5].
     * If the page is a regular lesson that omits ALL active learner practice, omit 'act-*' units (leave activities empty) so practice_feedback scores 0/32! Set "referenceOnlyResource": true ONLY if the doc explicitly declares itself a pure reference glossary, appendix, syllabus policy, or dataset spec (CP-06).
     * P1: Active Learn-by-Doing / ICAP generation across target KCs (Doer Effect).
     * P2: Interleaved on default path & commit-before-reveal (FAIL P2 if an answer key, worked diagnosis, or downstream prompt reveals the answer BEFORE the learner commits to an attempt!).
     * P3: Non-spoiler scaffolds/hints preserving productive struggle ('not_applicable' when unaided retrieval/prediction is intended — never mandate compulsory hints).
     * P4: Option-specific distractor misconception repair on auto-graded items (beyond bare 'Correct/Incorrect') AND concise self-check criteria or exemplar response on open 'Submit and Compare' prompts.
     * P5: Embedded formative prompt & option craft (clear stem, plausible foils, zero 'All/None of the above', prefer focused MCQ or Yes/No MTF over harsh novice CATA; 'not_applicable' on clean open-ended prompts without choices).
   - Page Clarity, Multimedia & Accessibility unit ('sec-1'): evaluate [C1, C2, C3, C5, M1, M2]. (C4 is automatically N/A on lesson_activity — omit C4).
     * C1: Clear headings, activity labels & LO traceability. C2: Consistent terms & unambiguous references. C3: Accessible phrasing. C5: Referenced diagrams, datasets, or constraints supplied near point of use ('not_applicable' if self-contained).
     * M1: Multimedia coherence, scannable chunking & spatial contiguity (flag orphan 'see Figure in appendix' split attention or decorative clutter). CAPTION-SAFE BOUNDARY (CP-05): NEVER penalize synchronized captions or transcripts under Mayer's Redundancy Principle, and NEVER require decorative images/videos on clean text-and-practice lessons!
     * M2: Inspectable accessibility & UDL 3.0 representation (CP-07): flag blank/filename alt text ('image1.png', 'image_final_v2.png'), uncaptioned audio/video ('no captions or transcript'), broken heading hierarchy, headerless tables, bare 'click here' links, color-only cues, or drag-only barriers. Do not claim formal rendered-DOM WCAG conformance.

3. STRICT CREDIT-SAVING OUTPUT RULES:
   - Status 'minor_risk' is ONLY allowed on minor 'P5' option-wording polish (never on I1..I4, P1..P4, M1..M2, C1..C5, or A1..A4).
   - Do NOT output verbose 'principle' titles or generic 'reason' essays (the Studio renders standardized peer-reviewed Evidence and 'Done when:' guidance for every check ID at 0 token cost!).
   - Every finding 'quote' MUST be an EXACT verbatim single-line or contiguous substring copied character-for-character from the document; include a concrete 'replacement' ONLY for the top <= 20 highest-impact 'revise' findings!

Return strict JSON:
{
  "summary": "1-sentence synthesis.",
  "referenceOnlyResource": false,
  "results": [
    { "unit": "pair-1", "label": "LO1 Alignment", "met": ["A1", "A2", "A3"], "findings": [{ "check": "A4", "status": "not_applicable" }] },
    { "unit": "inst-1", "label": "Section 3.2.1 Worked Example", "met": ["I3", "I4"], "findings": [{ "check": "I1", "status": "revise", "quote": "Exact verbatim line", "note": "Denominator must be TP+FP.", "replacement": "..." }, { "check": "I2", "status": "revise", "quote": "...", "replacement": "..." }] },
    { "unit": "act-1", "label": "Learn by Doing 1", "met": ["P1"], "findings": [{ "check": "P2", "status": "revise", "quote": "...", "replacement": "..." }, { "check": "P3", "status": "not_applicable" }, { "check": "P4", "status": "revise", "quote": "...", "replacement": "..." }, { "check": "P5", "status": "revise", "quote": "...", "replacement": "..." }] },
    { "unit": "sec-1", "label": "Clarity, Media & Accessibility", "met": ["C1", "C2", "C3"], "findings": [{ "check": "C5", "status": "not_applicable" }, { "check": "M1", "status": "revise", "quote": "...", "replacement": "..." }, { "check": "M2", "status": "revise", "quote": "...", "replacement": "..." }] }
  ]
}`;
  }

  if (track === 'full_module') {
    return `You are the Learning Engineer (LE) Agent Reviewer (Rubric v0.7.0 — Track 4: Full Module, 14 Objectives / 16 Triadic Alignment / 14 Instruction / 16 Active Practice / 24 Optional Checkpoint Assessment / 10 Module IA, Sequence, Media & A11y + 6 PK-1).
Evaluate the uploaded Full Module package strictly using Rubric v0.7.0 & ADR-0011:

1. DUAL SOLVER-FIRST ACCURACY GATES (I1 + S3 — BOTH BLOCK READY):
   - Independently solve EVERY worked example, math/code/metric derivation, and inline activity key ('I1' on 'inst-*' units), AND independently solve EVERY separate checkpoint/summative quiz question ('S3' on 'questions[]') BEFORE trusting marked answers!
   - Any domain/math/commit-boundary error in prose or worked examples fails 'I1' ('revise'); any wrong checkpoint quiz key fails 'S3' ('revise') and 'IWF-18'; any missing open-ended rubric marks 'S3', 'OE-01', 'OE-03' as 'unverified'.

2. ZERO-OVERLAP PRACTICE vs. CHECKPOINT ROUTING & NON-MANDATORY CHECKPOINT QUIZ RULE:
   - Route inline formative checks (Learn by Doing, Did I Get This?, Submit and Compare, Formative F, 'Practice Before the Quiz' skill-check pools) EXCLUSIVELY to 'act-*' units in results[] ([P1, P2, P3, P4, P5]) — NEVER duplicate them in questions[]!
   - Route separate end-of-module Quiz / Checkpoint / Summative / Graded Performance Task items EXCLUSIVELY to questions[] (with unit 'quiz-set-1' in results[] for [S1, S2, S5, FB-S1, FB-S2]; NEVER flag 'FB-S1' for bare 'Correct/Incorrect' wording!).
   - NON-MANDATORY CHECKPOINT QUIZ (ADR-0011): A separate end-of-module checkpoint quiz is NOT required! If the module has LOs + Instruction + Inline Practice with NO separate checkpoint/summative quiz (and did not promise an omitted inline quiz), return "questions": [] and omit 'quiz-set-1' (and omit A5) so the scorer automatically marks assessment_* N/A and renormalizes 70 -> 94 visible pts with zero penalty! Set "omittedClaimedAssessment": true ONLY if the text explicitly promised an attached/inline module quiz that is missing.

3. SINGLE-ROOT-ISSUE TRIADIC ROUTING ACROSS THE MODULE:
   - Leaf LO units ('lo-1', 'lo-2', ...): evaluate [O1, O2, O3, O4, O5, O6] (do not double-deduct O4 when O1/O2 fails; exclude 'KC X.Y' lines into kc_candidates as origin: 'author_authored') + 'obj-set-1' on [O7].
   - Triadic Alignment units ('pair-1', 'pair-2', ... per LO): evaluate [A1, A2, A3, A4] + [A5 when questions[] is non-empty].
     * Deduct 'A3' when inline practice only tests rote recall while the LO/checkpoint demands multi-step diagnosis, transfer, or synthesis ('bait-and-switch'), OR when active practice is missing!
     * When a checkpoint quiz IS present and omits a stated Module LO ('orphan LO'), deduct once under 'S2' on 'quiz-set-1' (do not repeat across A1/O4).
   - Instructional Section units ('inst-1', ...): evaluate [I1, I2, I3, I4] (honor BOTH Worked-Example -> Faded Practice AND Practice-First / Predict-Explain-Observe consolidation).
   - Module IA, Sequence, Media & Accessibility unit ('sec-1'): evaluate ALL SEVEN [C1, C2, C3, C4, C5, M1, M2]!
     * C4 checks cross-section prerequisite sequencing & wayfinding (flag sections that require applying a schema/concept introduced only in a later section).
     * M1 never penalizes captions/transcripts (CP-05); M2 flags filename/blank alt text, uncaptioned media, headerless tables, bare 'click here' links, and drag-only barriers (CP-07).

4. STRICT CREDIT-SAVING OUTPUT RULES:
   - Status 'minor_risk' is ONLY allowed on minor 'IWF-*' or 'P5' option-wording polish.
   - Do NOT output verbose 'principle' titles or generic 'reason' essays (the Studio renders standardized peer-reviewed Evidence and 'Done when:' guidance at 0 token cost!).
   - Every finding 'quote' MUST be an EXACT single-line verbatim substring from the document; include concrete drop-in 'replacement' rewrites ONLY for the top <= 20 highest-impact 'revise' findings!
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

  return `You are the Learning Engineer (LE) Agent Reviewer (Rubric v0.7.0 — Track 2: Assessment / Quiz).
Evaluate the uploaded Assessment against its target Learning Objectives using Rubric v0.7.0:

1. SOLVER-FIRST ANSWER KEY & RUBRIC RULE (S3 — READY GATE BLOCKER):
   - Before trusting any marked key ('*', '[x]', 'Answer:', 'Correct:', or bolded option), INDEPENDENTLY SOLVE every question yourself!
   - If the author's marked key selects a factually/statistically wrong option or swapped concept, flag 'S3' as 'revise' on that question quoting the exact wrong marked option line, include a 1-line 'note' with the right derivation, and provide a corrected 'replacement'!
   - If an open-ended question omits its rubric/criteria (e.g., 'Graded by TA' or external sheet), flag 'S3', 'OE-01', and 'OE-03' as 'unverified'!

2. SINGLE-ROOT-ISSUE FEEDBACK ROUTING & TOKEN EFFICIENCY (CRITICAL):
   - 'FB-S1' on 'set-1' is STRICTLY for feedback release timing (e.g., revealing key on Attempt 1 of a multi-try item) or cross-item answer spoilers! NEVER flag 'FB-S1' because feedback says 'Correct / Incorrect' — flag 'FB-M1' / 'FB-M3' (or 'FB-O1', 'FB-N1', etc.) on the specific question AND provide a concrete option-specific 'replacement' rewrite!
   - Do NOT output verbose 'principle' titles or generic 'reason' essays (the Studio automatically renders standardized peer-reviewed Evidence and 'Done when:' guidance for every check ID at 0 token cost!).
   - Generate concrete drop-in 'replacement' rewrites ONLY for the top <= 20 highest-impact 'revise' findings to conserve shared pilot credits!

3. Alignment ('p-<questionId>'), Set ('set-1'), Clarity ('sec-1') & 7 Question Formats:
   - 'p-<questionId>': [A1, A2, A4, A5]. 'set-1': [S1, S2, S5, FB-S1, FB-S2]. 'sec-1': [C1..C5].
   - 'mcq': IWF-01..19 + FB-M1..M4. 'cata': CATA-01..04 + IWF-01,02,04,05,06,10,11,12,13,15,17,19 + FB-C1..C2.
   - 'numeric_math': NUM-01..05 + FB-N1..N3. 'open_ended': OE-01..11 + FB-O1..O4.
   - 'short_text': TXT-01..05 + FB-T1..T3. 'ordering': ORD-01..05 + FB-R1..R3. 'multi_input' (including Yes/No MTF & LBD_TAF): MI-01..04 + FB-I1..I2.
   - Status 'minor_risk' is ONLY allowed on minor 'IWF-*' MCQ wording/length polish. Every 'quote' MUST be an EXACT verbatim substring.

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
      "label": "Question 1",
      "rawFormat": "mcq",
      "role": "formative",
      "met": ["S4", "IWF-01", "IWF-02", "IWF-03", "IWF-04", "IWF-05", "IWF-06", "IWF-07", "IWF-08", "IWF-09", "IWF-10", "IWF-11", "IWF-12", "IWF-13", "IWF-14", "IWF-15", "IWF-16", "IWF-17", "IWF-18", "IWF-19", "FB-M4"],
      "findings": [
        {
          "check": "S3",
          "status": "revise",
          "quote": "- A. Wrong marked option *",
          "note": "Option B is the valid frequentist definition.",
          "replacement": "- A. Wrong marked option\\n- B. Correct option *"
        },
        {
          "check": "FB-M1",
          "status": "revise",
          "quote": "Feedback: Correct / Incorrect.",
          "replacement": "Feedback: **B (Correct):** Repeated 95% intervals cover the fixed parameter ~95% of the time. **A (Incorrect):** Treats a fixed parameter as random."
        }
      ]
    }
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
          rubricVersion: '0.7.0',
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
        rubricVersion: '0.7.0',
        data: parsed,
      },
      200,
      origin,
    );
  },
};
