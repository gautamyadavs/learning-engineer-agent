/**
 * Provider-Agnostic, Zero-Leak LE Agent Audit Service (`web/ai-service.js`)
 * Active Pilot Default: Google Gemini (`gemini-2.5-flash`)
 *
 * Connection Priority:
 * 1. Server-Side Edge Proxy (`proxyUrl` -> `proxy/cloudflare-worker.js`):
 *    Recommended for shared pilot testing! Your `GEMINI_API_KEY` (or `LLM_API_KEY`) stays 100%
 *    encrypted inside Cloudflare Worker secrets, gated by `SHARED_ACCESS_CODE` (`X-LE-Access-Code`).
 * 2. Owner Ephemeral RAM-Only Pilot Test Key (`ephemeralApiKey` in private JS closure):
 *    Allows instant solo testing with Gemini (or any OpenAI-compatible endpoint) in 10 seconds
 *    before deploying the proxy — NEVER written to `localStorage`, `sessionStorage`, or cookies.
 * 3. Deterministic Learning-Engineering Static Analyzer (`runDeterministicAudit`):
 *    Works offline with 0 API calls.
 */

import { LE_CONFIG } from './config.js';
import { getUnlockedPasscode } from './auth-gate.js';
import { buildCanonicalSystemInstruction } from './prompt-spec.js';
import {
  runDeterministicAudit,
  generateDeterministicPriorKnowledge,
  convertTokamakCataTableToDropdown,
  convertMarkdownCataChunkToMtf,
  locateMarkdownCataBlock,
  stripEmbeddedObjectivesBlockForQuiz,
  stripWorksheetMetadataLinesForQuiz,
  resolveMcqAnswerKeyLetter,
  isTrueFalseItemChunk,
  extractTrueFalseChoiceLines,
  resolveTrueFalseAnswerKey,
} from './heuristic-analyzer.js';
import { parseOliTokamakQuestions, normalizeQuestionFormat } from './scorer.js';

// Private closure memory — never persisted to Web Storage!
let ephemeralApiKey = '';
let ephemeralProvider = LE_CONFIG.PILOT_LLM_PROVIDER || 'gemini'; // 'gemini' | 'openai_compatible'
let ephemeralModel = LE_CONFIG.DEFAULT_LLM_MODEL || 'gemini-2.5-flash';
let ephemeralBaseUrl = 'https://api.openai.com/v1';
let customProxyUrl = LE_CONFIG.DEFAULT_PROXY_URL || '';
let customAccessCodeOverride = '';

// Cached proxy health metadata (`proxyUrl -> { rubricVersion, checkedAt }`) for self-healing version drift
const proxyHealthCache = new Map();
const PROXY_HEALTH_TTL_MS = 10 * 60 * 1000;

export function setCachedProxyVersionForTest(proxyUrl, rubricVersion) {
  const cleanUrl = String(proxyUrl || customProxyUrl || '')
    .trim()
    .replace(/\/+$/, '');
  if (!cleanUrl) return;
  if (rubricVersion === null) {
    proxyHealthCache.delete(cleanUrl);
    return;
  }
  proxyHealthCache.set(cleanUrl, {
    rubricVersion: String(rubricVersion),
    checkedAt: Date.now(),
  });
}

export function getProxyHealthStatus(proxyUrl = customProxyUrl) {
  const cleanUrl = String(proxyUrl || '')
    .trim()
    .replace(/\/+$/, '');
  const expectedVersion = LE_CONFIG.RUBRIC_VERSION || '1.0.0';
  const entry = cleanUrl ? proxyHealthCache.get(cleanUrl) : null;
  if (!entry) {
    return {
      proxyUrl: cleanUrl,
      rubricVersion: null,
      expectedVersion,
      isLagging: false,
      selfHealingActive: false,
    };
  }
  const isRealVersion =
    Boolean(entry.rubricVersion) &&
    entry.rubricVersion !== 'unreachable' &&
    entry.rubricVersion !== 'unknown';
  const isLagging = isRealVersion && entry.rubricVersion !== expectedVersion;
  return {
    proxyUrl: cleanUrl,
    rubricVersion: entry.rubricVersion,
    expectedVersion,
    isLagging,
    selfHealingActive: isLagging,
  };
}

export async function probeProxyHealthVersion(proxyUrl = customProxyUrl) {
  const cleanUrl = String(proxyUrl || '')
    .trim()
    .replace(/\/+$/, '');
  const expectedVersion = LE_CONFIG.RUBRIC_VERSION || '1.0.0';
  if (!cleanUrl) {
    return getProxyHealthStatus('');
  }
  const cached = proxyHealthCache.get(cleanUrl);
  if (cached && Date.now() - cached.checkedAt < PROXY_HEALTH_TTL_MS) {
    return getProxyHealthStatus(cleanUrl);
  }
  try {
    const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timer = ctrl ? setTimeout(() => ctrl.abort(), 2500) : null;
    const res = await fetch(cleanUrl, {
      method: 'GET',
      ...(ctrl ? { signal: ctrl.signal } : {}),
    });
    if (timer) clearTimeout(timer);
    if (res.ok) {
      const data = await res.json().catch(() => ({}));
      const ver = String(data?.rubricVersion || 'unknown');
      proxyHealthCache.set(cleanUrl, { rubricVersion: ver, checkedAt: Date.now() });
    } else {
      proxyHealthCache.set(cleanUrl, { rubricVersion: 'unreachable', checkedAt: Date.now() });
    }
  } catch {
    proxyHealthCache.set(cleanUrl, { rubricVersion: 'unreachable', checkedAt: Date.now() });
  }
  return getProxyHealthStatus(cleanUrl);
}

const SHARED_FIX_COUNTER_KEY = 'le_pilot_shared_fixes_used_v1';
let memoryFallbackFixesUsed = 0;

function readSharedFixesUsed() {
  try {
    if (typeof localStorage === 'undefined') return memoryFallbackFixesUsed;
    const val = Number(localStorage.getItem(SHARED_FIX_COUNTER_KEY) || '0');
    return Number.isFinite(val) && val > 0 ? Math.floor(val) : memoryFallbackFixesUsed;
  } catch {
    return memoryFallbackFixesUsed;
  }
}

function writeSharedFixesUsed(nextCount) {
  const clean = Math.max(0, Math.floor(nextCount));
  memoryFallbackFixesUsed = clean;
  try {
    if (typeof localStorage === 'undefined') return;
    localStorage.setItem(SHARED_FIX_COUNTER_KEY, String(clean));
  } catch {
    // Ignore storage quota / privacy mode restrictions; memoryFallbackFixesUsed still enforces cap!
  }
}

export function getConnectionStatus() {
  // User's own ephemeral RAM API key ALWAYS takes precedence so 0 credits hit the shared pilot proxy!
  if (ephemeralApiKey.trim()) {
    const provLabel = ephemeralProvider === 'openai_compatible' ? 'Your Custom LLM' : 'Your Gemini Key';
    return {
      mode: 'ephemeral_ram_key',
      label: `${provLabel} · Unlimited Fixes`,
      proxyUrl: '',
      provider: ephemeralProvider,
      model: ephemeralModel,
      hasEphemeralKey: true,
      unlimitedFixes: true,
    };
  }
  if (customProxyUrl.trim()) {
    return {
      mode: 'edge_proxy',
      label: 'Shared Pilot LLM · 20 Free Fixes',
      proxyUrl: customProxyUrl.trim(),
      provider: ephemeralProvider,
      model: ephemeralModel,
      hasEphemeralKey: false,
      unlimitedFixes: false,
    };
  }
  return {
    mode: 'deterministic_engine',
    label: 'Offline Rubric · Link API Key',
    proxyUrl: '',
    provider: ephemeralProvider,
    model: ephemeralModel,
    hasEphemeralKey: false,
    unlimitedFixes: true,
  };
}

export function getPilotFixQuotaState() {
  const status = getConnectionStatus();
  const limit = Number(LE_CONFIG.MAX_FREE_PILOT_FIXES || 20);
  const used = readSharedFixesUsed();
  const unlimited = status.mode !== 'edge_proxy';
  return {
    limit,
    used,
    remaining: unlimited ? Infinity : Math.max(0, limit - used),
    unlimited,
    mode: status.mode,
  };
}

export function recordSharedPilotFixUsage(delta = 1) {
  const status = getConnectionStatus();
  if (status.mode !== 'edge_proxy') return getPilotFixQuotaState();
  const current = readSharedFixesUsed();
  writeSharedFixesUsed(Math.max(0, current + delta));
  return getPilotFixQuotaState();
}

export function configureConnection({
  proxyUrl,
  sessionRamKey,
  provider,
  model,
  baseUrl,
  accessCode,
}) {
  if (typeof proxyUrl === 'string') {
    customProxyUrl = proxyUrl.trim().replace(/\/+$/, '');
  }
  if (typeof sessionRamKey === 'string' && sessionRamKey.trim()) {
    ephemeralApiKey = sessionRamKey.trim();
  }
  if (typeof provider === 'string' && provider.trim()) {
    ephemeralProvider = provider.trim();
  }
  if (typeof model === 'string' && model.trim()) {
    ephemeralModel = model.trim();
  }
  if (typeof baseUrl === 'string' && baseUrl.trim()) {
    ephemeralBaseUrl = baseUrl.trim().replace(/\/+$/, '');
  }
  if (typeof accessCode === 'string') {
    customAccessCodeOverride = accessCode.trim();
  }
  return getConnectionStatus();
}

export function clearEphemeralCredentials() {
  ephemeralApiKey = '';
  customAccessCodeOverride = '';
  return getConnectionStatus();
}

export function detectLearnerAudienceFromMarkdown(docMarkdown = '', linkedLoMarkdown = '') {
  const combined = `${linkedLoMarkdown}\n${docMarkdown}`;
  if (/\b(?:[1-5](?:st|nd|rd|th)[- ]grade|elementary|kindergarten|playground|puddle)\b/i.test(combined)) {
    return 'k5_elementary';
  }
  if (/\b(?:[6-9]th[- ]grade|1[0-2]th[- ]grade|middle\s+school|high\s+school|algebra\s+1|pre-algebra|fractions\s+tutor)\b/i.test(combined)) {
    return 'k12_secondary';
  }
  if (/\b(?:BSN|MSN|DNP|MD|NUR\s*\d+|septic\s+shock|vasopressor|norepinephrine|clinical\s+simulation|NCLEX|patient\s+triage)\b/i.test(combined)) {
    return 'grad_clinical';
  }
  if (/\b(?:staff\s+huddle|front\s+desk|onboarding|employee|workforce|micro-module|compliance\s+huddle|SOP)\b/i.test(combined)) {
    return 'adult_workforce';
  }
  return 'undergraduate';
}

const AUDIENCE_LABELS = {
  k5_elementary:
    'Elementary Learners (Grades K–5, ages 5–11): Use simple, concrete, everyday words, short sentences (<= 14 words), and familiar examples; NEVER use college/graduate jargon.',
  k12_secondary:
    'Middle / High School Learners (Grades 6–12, ages 11–18): Use clear age-appropriate grade-level vocabulary, concrete step-by-step scaffolding, and relatable scenarios.',
  undergraduate:
    'Undergraduate / College Learners: Use clear disciplinary terminology paired with intuitive explanations and concrete examples.',
  grad_clinical:
    'Graduate / Clinical / Professional Licensing Learners: Enforce strict clinical/domain safety, exact units and tolerances, and realistic case parameters.',
  adult_workforce:
    'Adult Workforce / Continuing-Education Staff: Use practical, action-oriented workplace language (e.g., verify, redact, escalate) without academic theory jargon.',
};

export function buildEducatorGoalsDirective(goals = {}, steerInstruction = '', docMarkdown = '', linkedLoMarkdown = '') {
  const rawLevel = goals?.learnerLevel || 'auto';
  const effectiveLevel =
    rawLevel === 'auto' ? detectLearnerAudienceFromMarkdown(docMarkdown, linkedLoMarkdown) : rawLevel;
  const parts = [];
  if (AUDIENCE_LABELS[effectiveLevel]) {
    parts.push(`TARGET LEARNER AUDIENCE: ${AUDIENCE_LABELS[effectiveLevel]}`);
  }
  if (goals?.domain && String(goals.domain).trim()) {
    parts.push(`SUBJECT DOMAIN: ${String(goals.domain).trim()}.`);
  }
  if (goals?.stakes === 'high_stakes_exam') {
    parts.push(
      'ASSESSMENT STAKES: High-stakes credentialing/licensing exam (withhold immediate answer-key feedback per AS-07; prioritize psychometric rigor and zero stem cues).',
    );
  } else if (goals?.stakes === 'checkpoint_quiz') {
    parts.push('ASSESSMENT STAKES: Graded end-of-module checkpoint quiz.');
  } else if (goals?.stakes === 'formative') {
    parts.push('ASSESSMENT STAKES: Low-stakes formative multi-try practice (prioritize misconception repair without Attempt-1 answer spoilers).');
  }
  if (steerInstruction && String(steerInstruction).trim()) {
    const cleanSteer = String(steerInstruction).trim();
    const adultPlainGuard =
      /\bsimpler\b/i.test(cleanSteer) && effectiveLevel !== 'k5_elementary'
        ? ' (Use clear, direct, jargon-free domain prose appropriate for this learner cohort—do NOT use childish K–5 phrasing.)'
        : '';
    parts.push(`AUTHOR REWRITE STEER INSTRUCTION (HIGHEST PRIORITY): ${cleanSteer}${adultPlainGuard}`);
  }
  return parts.join(' ');
}

export async function executeAuditAction({
  action,
  track,
  docMarkdown,
  linkedLoMarkdown = '',
  rubric,
  educatorGoals = null,
  extraContext = null,
}) {
  const status = getConnectionStatus();
  const goalsDirective = buildEducatorGoalsDirective(
    educatorGoals || extraContext?.educatorGoals || {},
    extraContext?.steerInstruction || '',
    docMarkdown,
    linkedLoMarkdown,
  );
  const enrichedContext =
    goalsDirective || extraContext
      ? {
          ...(extraContext || {}),
          ...(goalsDirective ? { EDUCATOR_GOALS_DIRECTIVE: goalsDirective } : {}),
        }
      : null;

  if (status.mode === 'ephemeral_ram_key') {
    const rawData = await callDirectLlmWithRamKey({
      action,
      track,
      docMarkdown,
      linkedLoMarkdown,
      extraContext: enrichedContext,
    });
    if (action === 'review' || action === 'recheck') {
      return normalizeModelReviewPayload(
        rawData,
        track,
        rubric,
        `${ephemeralProvider}_ram (${ephemeralModel})`,
      );
    }
    if (action === 'generate_fix') {
      return normalizeSingleFixPayload(rawData, docMarkdown, linkedLoMarkdown, enrichedContext);
    }
    if (action === 'draft_los') {
      return normalizeDraftedLosPayload(rawData);
    }
    return rawData;
  }

  if (status.mode === 'edge_proxy') {
    const headers = { 'Content-Type': 'application/json' };
    const effectiveCode = customAccessCodeOverride || getUnlockedPasscode();
    if (effectiveCode) {
      headers['X-LE-Access-Code'] = effectiveCode;
    }

    const proxyHealth = await probeProxyHealthVersion(status.proxyUrl);
    const proxyContext = proxyHealth.isLagging
      ? {
          ...(enrichedContext || {}),
          CLIENT_RUBRIC_SPEC_OVERRIDE: buildCanonicalSystemInstruction(
            action,
            track,
            LE_CONFIG.RUBRIC_VERSION,
          ),
        }
      : enrichedContext;

    const res = await fetch(status.proxyUrl, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        action,
        track,
        docMarkdown,
        linkedLoMarkdown,
        extraContext: proxyContext,
      }),
    });

    const body = await res.json().catch(() => ({}));
    if (!res.ok) {
      // Zero-Redeploy Live Fallback: If proxy is still on v0.5.0 before `npx wrangler deploy`
      // and rejects `action: 'generate_fix'`, seamlessly run a fast excerpt-scoped `recheck`
      // instructing Gemini to emit the exact `replacement` for this check!
      if (
        action === 'generate_fix' &&
        res.status === 400 &&
        /Unsupported action/i.test(body.error || '')
      ) {
        const fbRes = await fetch(status.proxyUrl, {
          method: 'POST',
          headers,
          body: JSON.stringify({
            action,
            track,
            docMarkdown,
            linkedLoMarkdown,
            extraContext: {
              ...(proxyContext || {}),
              WRITE_FIX_OVERRIDE: `EDUCATOR CLICKED "WRITE FIX" FOR CHECK "${
                extraContext?.checkId || ''
              }" (${extraContext?.headline || ''}).${
                extraContext?.steerInstruction
                  ? ` EDUCATOR STEER REQUEST: "${extraContext.steerInstruction}".`
                  : ''
              } You MUST include a finding with "check": "${
                extraContext?.checkId || ''
              }", "status": "revise", "quote": an exact verbatim substring from UPLOADED DOCUMENT MARKDOWN${
                extraContext?.targetQuote
                  ? ` (prefer ${JSON.stringify(extraContext.targetQuote)})`
                  : ''
              }, and a NON-EMPTY, publication-ready Markdown "replacement" string satisfying: ${
                extraContext?.doneWhen || 'rubric criterion'
              }. NEVER omit "replacement"!`,
            },
          }).replace('"action":"generate_fix"', '"action":"recheck"'),
        });
        const fbBody = await fbRes.json().catch(() => ({}));
        if (!fbRes.ok) {
          throw new Error(fbBody.error || `Edge proxy returned HTTP ${fbRes.status}.`);
        }
        return extractSingleFixFromReviewPayload(
          fbBody.data,
          docMarkdown,
          linkedLoMarkdown,
          enrichedContext,
        );
      }

      if (
        res.status === 400 &&
        /Unsupported action or track/i.test(body.error || '') &&
        (track === 'lesson_activity' || track === 'full_module')
      ) {
        throw new Error(
          'Your deployed Cloudflare Worker is still on v0.3.2 (Tracks 1–2). Run "git pull && npx wrangler deploy" once in Terminal (or link your own Gemini API key) to activate live Gemini across all 4 tracks.',
        );
      }
      throw new Error(body.error || `Edge proxy returned HTTP ${res.status}.`);
    }

    if (action === 'review' || action === 'recheck') {
      return normalizeModelReviewPayload(
        body.data,
        track,
        rubric,
        `${body.provider || 'llm'}_proxy (${body.model || LE_CONFIG.DEFAULT_LLM_MODEL})`,
      );
    }
    if (action === 'generate_fix') {
      return normalizeSingleFixPayload(body.data, docMarkdown, linkedLoMarkdown, enrichedContext);
    }
    if (action === 'draft_los') {
      return normalizeDraftedLosPayload(body.data);
    }
    return body.data;
  }

  // Fallback / Offline Mode: Deterministic Rule-Based Engine (0 API calls)
  if (action === 'review' || action === 'recheck') {
    return runDeterministicAudit({
      track,
      docMarkdown,
      linkedLoMarkdown,
      rubric,
      educatorGoals: educatorGoals || extraContext?.educatorGoals || null,
    });
  }

  if (action === 'generate_fix') {
    return synthesizeContextAwareFallbackFix(docMarkdown, linkedLoMarkdown, enrichedContext);
  }

  if (action === 'prior_knowledge_audit') {
    return {
      prior_knowledge_items: generateDeterministicPriorKnowledge({
        track,
        docMarkdown,
        linkedLoMarkdown,
        seededPrerequisites: extraContext?.seededPrerequisites || [],
        suppressedOutOfScope: extraContext?.suppressedOutOfScope || [],
      }),
    };
  }

  if (action === 'remediation_draft') {
    const gaps = extraContext?.openGapStatements || ['Foundational prerequisite concepts'];
    return {
      remediationMarkdown: gaps
        .map(
          (g, idx) =>
            `### ${idx + 1}. Quick Bridge: ${g}\n- **Core Idea:** Clarify the underlying representation and units before attempting Module tasks.\n- **Worked Micro-Example:** Walk through one concrete 2-step substitution verifying assumptions.\n- **Self-Check:** Explain in one sentence how changing the input parameter alters the expected output.`,
        )
        .join('\n\n'),
    };
  }

  if (action === 'draft_los') {
    if (/\bcluster-randomized|observational\s+cohort|power\s+analysis\b/i.test(docMarkdown)) {
      return {
        candidateLosMarkdown: `## Target Learning Objectives\n\nBy the end of this module, learners will be able to:\n- **LO1:** Distinguish cluster-randomized experimental designs from observational cohort and case-control studies given a research scenario.\n- **LO2:** Sequence and justify the parameter inputs required to compute statistical power and minimum sample size.`,
      };
    }
    const precleanedDoc = stripWorksheetMetadataLinesForQuiz(
      stripEmbeddedObjectivesBlockForQuiz(docMarkdown),
    );
    const rawLines = String(precleanedDoc || '')
      .split('\n')
      .map((l) => l.trim())
      .filter(Boolean);
    const topicLines = [];
    for (const l of rawLines) {
      if (
        /^#\s+/.test(l) ||
        /^---+$/.test(l) ||
        /^(?:[-*•]\s*)?(?:\[[xX ]\]\s*|[☐☑☒]\s*)?(?:\([A-Ea-e]\)|[A-Ea-e][.:)])\s+/.test(l) ||
        /^(?:[-*•]\s*)?(?:\[[xX ]\]|[☐☑☒])\s+/.test(l) ||
        /^(?:[-*•]\s*)?(?:True|False)(?:\s*(?:\*|\(\s*(?:correct|key|right)\s*\)|✓))?\s*$/i.test(l) ||
        /^\*{0,2}(?:Feedback|Answer|Correct\s+Answer|Answer\s+Key|Scoring|Grading|Rubric|Hint|Purpose|Stakes|Time|Self-Check|Directions|Instructions)\b/i.test(
          l,
        ) ||
        /^\|\s*(?:CustomElement|---|Purpose|LO|Choice|Feedback|Correct|dropdown|match)/i.test(l)
      ) {
        continue;
      }
      if (
        /^#{2,4}\s*(?:Quiz(?:\s+(?:Items|Questions))?|Exit\s+Ticket|Assessment|Practice(?:\s+Quiz)?|Questions?|Worked\s+Example|Quick\s+Check|Check\s+Your\s+Understanding|Learn\s+by\s+Doing|Did\s+I\s+Get\s+This|Submit\s+and\s+Compare)\b/i.test(
          l,
        )
      ) {
        continue;
      }
      const cleaned = l
        .replace(
          /^(?:#{1,4}\s*|\*{2}\s*)(?:(?:Q(?:uestion)?|Item|Problem|Prompt|Exercise|OE)\s*\d+\b[.:)*]*\s*(?:\([^)]*\))?\s*[:·\-–]?\s*)/i,
          '',
        )
        .replace(/^#{1,4}\s+/, '')
        .replace(/^\|\s*Stem\s*\|\s*/i, '')
        .replace(/\s*\|\s*$/, '')
        .replace(/^\d+[.)]\s*(?:\(LO[-_\s]?\d+\)\s*)?/i, '')
        .replace(/\s*\(\s*(?:Select|Check)\s+all\s+that\s+apply\.?\s*\)/gi, '')
        .replace(/^(?:Select|Check)\s+all\s+that\s+apply\s*[:.—\-–]?\s*/i, '')
        .replace(/^(?:True\s*(?:\/|\s+or\s+)\s*False)\s*[:.—\-–]?\s*/i, '')
        .replace(/\s*(?:\*|\(\s*(?:correct|key|right)\s*\)|✓)\s*$/i, '')
        .replace(/_{3,}/g, 'the target concept')
        .trim();
      if (
        cleaned.length >= 12 &&
        !/^\(?(?:LO[-_\s]?\d+\s*[·\-–]?\s*)?(?:Formative|Summative)?\s*(?:MCQ|CATA|SATA|Check\s+All\s+That\s+Apply|Select\s+All\s+That\s+Apply|True\/False|Quiz|Item|Ordering|Numeric\s+Input|Short[- ]Text|Short\s+Answer|Open[- ]Ended)\)?$/i.test(
          cleaned,
        )
      ) {
        topicLines.push(cleaned);
      }
      if (topicLines.length >= 3) break;
    }

    const formatTopicAsBloomObjective = (rawTopic, idx) => {
      const stripped = rawTopic.replace(/[?.!]+$/, '').trim().slice(0, 110);
      if (/^(?:what|how|why)\b/i.test(stripped)) {
        return `- **LO${idx + 1}:** Explain ${stripped.charAt(0).toLowerCase()}${stripped.slice(1)}.`;
      }
      if (/^which\b/i.test(stripped)) {
        return `- **LO${idx + 1}:** Determine ${stripped.charAt(0).toLowerCase()}${stripped.slice(1)}.`;
      }
      if (
        /^(?:explain|calculate|compute|identify|classify|diagnose|compare|evaluate|select|determine|simplify|solve|interpret|describe|predict|order|arrange)\b/i.test(
          stripped,
        )
      ) {
        return `- **LO${idx + 1}:** ${stripped.charAt(0).toUpperCase()}${stripped.slice(1)}.`;
      }
      return `- **LO${idx + 1}:** Apply governing domain principles to ${stripped.charAt(0).toLowerCase()}${stripped.slice(1)}.`;
    };

    const bullets =
      topicLines.length > 0
        ? topicLines.map((topic, idx) => formatTopicAsBloomObjective(topic, idx))
        : [
            '- **LO1:** Apply the core concepts and rules demonstrated in this instructional unit.',
            '- **LO2:** Diagnose common errors using specific evidence from given scenarios.',
          ];
    return {
      candidateLosMarkdown: `## Target Learning Objectives\n\nBy the end of this module, learners will be able to:\n${bullets.join('\n')}`,
    };
  }

  throw new Error(`Unsupported action: ${action}`);
}

async function callDirectLlmWithRamKey({
  action,
  track,
  docMarkdown,
  linkedLoMarkdown,
  extraContext,
}) {
  const systemPrompt = buildCanonicalSystemInstruction(
    action,
    track,
    LE_CONFIG.RUBRIC_VERSION,
  );
  const userText = [
    `Track: ${track}`,
    `Action: ${action}`,
    linkedLoMarkdown
      ? `=== TARGET LEARNING OBJECTIVES (REFERENCE ANCHORS) ===\n${linkedLoMarkdown}`
      : '',
    extraContext ? `=== EDUCATOR CONTEXT ===\n${JSON.stringify(extraContext)}` : '',
    `=== UPLOADED DOCUMENT MARKDOWN ===\n${docMarkdown.slice(0, 45000)}`,
  ]
    .filter(Boolean)
    .join('\n\n');

  if (ephemeralProvider === 'openai_compatible') {
    const endpoint = `${ephemeralBaseUrl}/chat/completions`;
    const res = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${ephemeralApiKey}`,
      },
      body: JSON.stringify({
        model: ephemeralModel || 'gpt-4.1-mini',
        temperature: 0.15,
        response_format: { type: 'json_object' },
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: userText },
        ],
      }),
    });
    if (!res.ok) {
      throw new Error(`LLM endpoint returned HTTP ${res.status}. Verify your session API key & model.`);
    }
    const json = await res.json();
    const content = json?.choices?.[0]?.message?.content || '{}';
    return JSON.parse(content);
  }

  // Default Pilot Provider: Direct Browser -> Google Gemini TLS with x-goog-api-key header (never in URL!)
  const model = ephemeralModel || LE_CONFIG.DEFAULT_LLM_MODEL || 'gemini-2.5-flash';
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
    model,
  )}:generateContent`;

  const generationConfig = {
    temperature: 0.15,
    responseMimeType: 'application/json',
  };
  if (/^gemini-2\.5/i.test(model)) {
    generationConfig.thinkingConfig = {
      thinkingBudget: action === 'generate_fix' ? 256 : 1024,
    };
  }

  const res = await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-goog-api-key': ephemeralApiKey,
    },
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: systemPrompt }] },
      contents: [{ role: 'user', parts: [{ text: userText }] }],
      generationConfig,
    }),
  });

  if (!res.ok) {
    throw new Error(`Gemini API returned HTTP ${res.status}. Verify your Gemini API key.`);
  }

  const json = await res.json();
  const text = json?.candidates?.[0]?.content?.parts?.[0]?.text || '{}';
  return JSON.parse(text);
}

function normalizeDraftedLosPayload(raw) {
  let md = String(raw?.candidateLosMarkdown || '').trim();
  if (!md) return { candidateLosMarkdown: '' };
  md = md.replace(
    /^(\s*[-*]\s*(?:\*\*LO\s*[\d.]+\w*:?\*\*\s*))Students?\s+will\s+be\s+able\s+to\s+(?:\*\*)?([a-z])/gim,
    (_, prefix, firstChar) => `${prefix}${firstChar.toUpperCase()}`,
  );
  if (!/^#{1,4}\s+/m.test(md)) {
    md = `## Target Learning Objectives\n\nBy the end of this module, learners will be able to:\n${md}`;
  }
  return { candidateLosMarkdown: md };
}

export function safeNormalizeLlmQuestionFormat(rawFmt) {
  try {
    return normalizeQuestionFormat(String(rawFmt || 'mcq'));
  } catch {
    const s = String(rawFmt || '').toLowerCase();
    if (/\b(?:cata|check[_\s-]*all|multi[_\s-]*select|select[_\s-]*all)\b/.test(s)) return 'cata';
    if (/\b(?:open|essay|free|written|long|rubric|constructed)\b/.test(s)) return 'open_ended';
    if (/\b(?:num|math|calc|quant|formula)\b/.test(s)) return 'numeric_math';
    if (/\b(?:order|seq|rank|drag|sort)\b/.test(s)) return 'ordering';
    if (/\b(?:multi[_\s-]*input|multi[_\s-]*part|dropdown|match|matrix|table)\b/.test(s)) {
      return 'multi_input';
    }
    if (/\b(?:short|blank|cloze|text[_\s-]*entry|fill)\b/.test(s)) return 'short_text';
    return 'mcq';
  }
}

export function normalizeModelReviewPayload(raw, track, rubric, modeLabel) {
  const validCheckIds = new Set(rubric.checks.map((c) => c.id));
  const validStatuses = new Set(['revise', 'unverified', 'not_applicable', 'meets', 'minor_risk']);

  const sanitizeUnit = (u, fallbackId) => {
    const seen = new Set();
    const cleanFindings = [];
    for (const f of Array.isArray(u.findings) ? u.findings : []) {
      const cid = String(f.check || '').trim();
      if (!validCheckIds.has(cid) || seen.has(cid)) continue;
      let st = validStatuses.has(f.status) ? f.status : 'revise';
      if (st === 'minor_risk' && !cid.startsWith('IWF-') && cid !== 'P5') {
        st = 'revise';
      }
      seen.add(cid);
      const conciseNote = String(f.note || f.reason || '').trim();
      cleanFindings.push({
        check: cid,
        status: st,
        quote: typeof f.quote === 'string' && f.quote.trim() ? f.quote.trim() : undefined,
        principle: f.principle || cid,
        reason: conciseNote || 'Review against rubric criterion.',
        note: typeof f.note === 'string' && f.note.trim() ? f.note.trim() : undefined,
        replacement: typeof f.replacement === 'string' ? f.replacement : undefined,
        repairAction: f.repairAction,
      });
    }

    const cleanMet = [];
    for (const m of Array.isArray(u.met) ? u.met : []) {
      const cid = String(m || '').trim();
      if (!validCheckIds.has(cid) || seen.has(cid)) continue;
      seen.add(cid);
      cleanMet.push(cid);
    }

    return {
      unit: String(u.unit || u.id || fallbackId),
      label: String(u.label || u.unit || u.id || fallbackId),
      met: cleanMet,
      findings: cleanFindings,
    };
  };

  const rawResults = Array.isArray(raw?.results) ? raw.results : [];
  const results = rawResults.map((r, i) => sanitizeUnit(r, `u-${i + 1}`));

  // Track 1 & Track 4 Invariant: Prevent O4 double-deduction when O1 or O2 already failed on the same leaf LO
  if (track === 'objectives_only' || track === 'full_module') {
    for (const r of results) {
      if (/^(?:set|obj-set|quiz-set|sec)/i.test(r.unit)) continue;
      const hasO1OrO2Revise = r.findings.some(
        (f) => (f.check === 'O1' || f.check === 'O2') && f.status === 'revise',
      );
      if (hasO1OrO2Revise) {
        const o4Idx = r.findings.findIndex(
          (f) =>
            f.check === 'O4' &&
            f.status === 'revise' &&
            !/\b(?:attend|watch|click|complete\s+worksheet)\b/i.test(f.quote || ''),
        );
        if (o4Idx !== -1) {
          r.findings.splice(o4Idx, 1);
          if (!r.met.includes('O4')) r.met.push('O4');
        }
      }
    }
  }

  const rawQuestions = Array.isArray(raw?.questions) ? raw.questions : [];
  const questions = rawQuestions.map((q, i) => {
    const base = sanitizeUnit(q, `q${i + 1}`);
    const rawFormat = safeNormalizeLlmQuestionFormat(q.rawFormat);
    const s3Unverified = base.findings.find((f) => f.check === 'S3' && f.status === 'unverified');

    if (rawFormat === 'open_ended' && s3Unverified) {
      for (const oeCid of ['OE-01', 'OE-03']) {
        base.met = base.met.filter((m) => m !== oeCid);
        if (!base.findings.some((f) => f.check === oeCid)) {
          base.findings.push({
            check: oeCid,
            status: 'unverified',
            quote: s3Unverified.quote,
            principle: oeCid,
            reason: 'Scoring rubric not yet attached.',
          });
        }
      }
    }

    const resolvedLoTagMatch = `${q.loTag || ''} ${q.label || ''} ${base.label || ''}`.match(
      /\b(LO[-_\s]?\d+[a-z]?)\b/i,
    );
    return {
      id: base.unit,
      label: base.label,
      rawFormat,
      role: q.role === 'summative' ? 'summative' : 'formative',
      ...(resolvedLoTagMatch
        ? { loTag: resolvedLoTagMatch[1].toUpperCase().replace(/[\s_-]+/g, '') }
        : {}),
      met: base.met,
      findings: base.findings,
    };
  });

  // Single-Root-Issue Deduplication: Strip duplicate FB-S1 findings caused by bare 'Correct/Incorrect'
  // wording when question-level FB-M1/O1/C1/N1/T1/R1/I1 already flags bare feedback (fixes Screenshot 1 duplicate!)
  const hasQuestionBareFbFlag = questions.some((q) =>
    q.findings.some((f) => /^FB-(?:M1|O1|C1|N1|T1|R1|I1)$/.test(f.check) && f.status === 'revise'),
  );
  for (const r of results) {
    if (!/^(?:set|quiz-set)/i.test(r.unit)) continue;
    const fbS1Idx = r.findings.findIndex(
      (f) =>
        f.check === 'FB-S1' &&
        (hasQuestionBareFbFlag || /\bCorrect\s*\/\s*Incorrect\b|\bbare\b|\buninformative\b/i.test(`${f.quote || ''} ${f.reason || ''}`)) &&
        !/\battempt\s*1|cross-item|leak|sibling|spoiler/i.test(`${f.reason || ''}`),
    );
    if (fbS1Idx !== -1) {
      r.findings.splice(fbS1Idx, 1);
      if (!r.met.includes('FB-S1')) r.met.push('FB-S1');
    }
  }

  if (track === 'objectives_only') {
    const objUnits = results
      .map((r) => r.unit)
      .filter((id) => id !== 'set-1' && id !== 'sec-1' && !/^set|^sec/i.test(id));
    if (objUnits.length === 0) {
      objUnits.push('lo-1');
      results.unshift({
        unit: 'lo-1',
        label: 'Learning Objective 1',
        met: [],
        findings: [
          { check: 'O1', status: 'revise', reason: 'No complete learner-centered objective detected.' },
          { check: 'O2', status: 'revise', reason: 'Missing observable Bloom action verb.' },
          { check: 'O3', status: 'revise', reason: 'Missing specific content target.' },
          { check: 'O4', status: 'unverified', reason: 'Insufficient content to verify mastery evidence.' },
          { check: 'O5', status: 'not_applicable', reason: 'No conditions stated.' },
          { check: 'O6', status: 'unverified', reason: 'Insufficient content.' },
        ],
      });
    }
    if (!results.some((r) => r.unit === 'set-1')) {
      results.push({
        unit: 'set-1',
        label: 'Objective Set',
        met: objUnits.length > 1 ? ['O7'] : [],
        findings:
          objUnits.length > 1
            ? []
            : [{ check: 'O7', status: 'not_applicable', reason: 'Single objective.' }],
      });
    }
    if (!results.some((r) => r.unit === 'sec-1')) {
      results.push({
        unit: 'sec-1',
        label: 'Clarity',
        met: ['C1', 'C2', 'C3', 'C4'],
        findings: [{ check: 'C5', status: 'not_applicable', reason: 'LO list.' }],
      });
    }
    return {
      mode: modeLabel,
      summary: String(raw?.summary || 'Completed Learning Objective audit.'),
      expectedUnitsByType: {
        objective: objUnits,
        objective_set: ['set-1'],
        section: ['sec-1'],
      },
      results,
      questions: [],
      kc_candidates: Array.isArray(raw?.kc_candidates) ? raw.kc_candidates : [],
    };
  }

  if (track === 'lesson_activity') {
    const hasCheckPrefix = (r, re) =>
      r.met.some((c) => re.test(c)) || r.findings.some((f) => re.test(f.check));

    const alignUnits = [];
    const instUnits = [];
    const actUnits = [];
    const secUnits = [];

    for (const r of results) {
      if (r.unit === 'sec-1' || hasCheckPrefix(r, /^(?:C[1-5]|M[12])$/)) {
        secUnits.push(r.unit);
      }
      if (/^(?:pair|p-|lo-)/i.test(r.unit) || hasCheckPrefix(r, /^A[1-5]$/)) {
        alignUnits.push(r.unit);
      }
      if (/^inst/i.test(r.unit) || hasCheckPrefix(r, /^I[1-4]$/)) {
        instUnits.push(r.unit);
      }
      if (/^(?:act|lbd|digt|f\d|predict)/i.test(r.unit) || hasCheckPrefix(r, /^P[1-5]$/)) {
        actUnits.push(r.unit);
      }
    }

    if (alignUnits.length === 0) {
      alignUnits.push('pair-1');
      results.unshift({
        unit: 'pair-1',
        label: 'LO Alignment',
        met: [],
        findings: [
          { check: 'A1', status: 'unverified', reason: 'Alignment could not be verified from provided text.' },
          { check: 'A2', status: 'unverified', reason: 'Cognitive operation alignment unverified.' },
          { check: 'A3', status: 'unverified', reason: 'Instructional preparation unverified.' },
          { check: 'A4', status: 'not_applicable', reason: 'Standard conditions.' },
        ],
      });
    }

    if (instUnits.length === 0) {
      instUnits.push('inst-1');
      results.push({
        unit: 'inst-1',
        label: 'Instructional Explanation',
        met: [],
        findings: [
          { check: 'I1', status: 'unverified', reason: 'No inspectable instructional explanation or worked example found.' },
          { check: 'I2', status: 'revise', reason: 'Add explanatory reasoning and IF-THEN applicability conditions.' },
          { check: 'I3', status: 'revise', reason: 'Add a concrete worked example or contrasting case.' },
          { check: 'I4', status: 'revise', reason: 'Add structured scaffolding or post-attempt consolidation.' },
        ],
      });
    }

    if (secUnits.length === 0) {
      secUnits.push('sec-1');
      results.push({
        unit: 'sec-1',
        label: 'Clarity, Media & Accessibility',
        met: ['C1', 'C2', 'C3', 'M1', 'M2'],
        findings: [{ check: 'C5', status: 'not_applicable', reason: 'Self-contained lesson.' }],
      });
    }

    return {
      mode: modeLabel,
      summary: String(
        raw?.summary ||
          `Completed Lesson & Active Learning Page audit (Rubric v${LE_CONFIG.RUBRIC_VERSION}).`,
      ),
      referenceOnlyResource: Boolean(raw?.referenceOnlyResource),
      expectedUnitsByType: {
        alignment_pair: Array.from(new Set(alignUnits)),
        instructional_section: Array.from(new Set(instUnits)),
        activity: Array.from(new Set(actUnits)),
        section: Array.from(new Set(secUnits)),
      },
      results,
      questions: [],
      kc_candidates: Array.isArray(raw?.kc_candidates) ? raw.kc_candidates : [],
    };
  }

  if (track === 'full_module') {
    const hasCheckPrefix = (r, re) =>
      r.met.some((c) => re.test(c)) || r.findings.some((f) => re.test(f.check));

    const objUnits = [];
    const objSetUnits = [];
    const alignUnits = [];
    const instUnits = [];
    const actUnits = [];
    const quizSetUnits = [];
    const secUnits = [];

    for (const r of results) {
      if (hasCheckPrefix(r, /^O[1-6]$/) || (/^lo[-_\d]/i.test(r.unit) && !hasCheckPrefix(r, /^A[1-5]$/))) {
        objUnits.push(r.unit);
      }
      if (r.unit === 'obj-set-1' || hasCheckPrefix(r, /^O7$/)) {
        objSetUnits.push(r.unit);
      }
      if (/^(?:pair|p-)/i.test(r.unit) || hasCheckPrefix(r, /^A[1-5]$/)) {
        alignUnits.push(r.unit);
      }
      if (/^inst/i.test(r.unit) || hasCheckPrefix(r, /^I[1-4]$/)) {
        instUnits.push(r.unit);
      }
      if (/^(?:act|lbd|digt|f\d|predict)/i.test(r.unit) || hasCheckPrefix(r, /^P[1-5]$/)) {
        actUnits.push(r.unit);
      }
      if (
        questions.length > 0 &&
        (r.unit === 'quiz-set-1' || r.unit === 'set-1' || hasCheckPrefix(r, /^(?:S[125]|FB-S[12])$/))
      ) {
        quizSetUnits.push(r.unit);
      }
      if (r.unit === 'sec-1' || hasCheckPrefix(r, /^(?:C[1-5]|M[12])$/)) {
        secUnits.push(r.unit);
      }
    }

    if (objUnits.length === 0) {
      objUnits.push('lo-1');
      results.unshift({
        unit: 'lo-1',
        label: 'Module LO 1',
        met: [],
        findings: [
          { check: 'O1', status: 'unverified', reason: 'No inspectable module Learning Objective unit detected.' },
          { check: 'O2', status: 'revise', reason: 'Add observable Bloom action verb objectives.' },
          { check: 'O3', status: 'unverified', reason: 'Missing objective target.' },
          { check: 'O4', status: 'unverified', reason: 'Missing mastery evidence.' },
          { check: 'O5', status: 'not_applicable', reason: 'Standard conditions.' },
          { check: 'O6', status: 'unverified', reason: 'Missing objective.' },
        ],
      });
    }
    if (objSetUnits.length === 0) {
      objSetUnits.push('obj-set-1');
      results.push({
        unit: 'obj-set-1',
        label: 'Module Objective Set',
        met: objUnits.length > 1 ? ['O7'] : [],
        findings:
          objUnits.length > 1
            ? []
            : [{ check: 'O7', status: 'not_applicable', reason: 'Single module LO.' }],
      });
    }
    if (alignUnits.length === 0) {
      alignUnits.push('pair-1');
      results.push({
        unit: 'pair-1',
        label: 'Module Triadic Alignment',
        met: [],
        findings: [
          { check: 'A1', status: 'unverified', reason: 'Module alignment could not be verified.' },
          { check: 'A2', status: 'unverified', reason: 'Cognitive operation alignment unverified.' },
          { check: 'A3', status: 'unverified', reason: 'Practice preparation unverified.' },
          { check: 'A4', status: 'not_applicable', reason: 'Standard conditions.' },
          ...(questions.length > 0 ? [{ check: 'A5', status: 'unverified', reason: 'Scoring alignment unverified.' }] : []),
        ],
      });
    }
    if (instUnits.length === 0) {
      instUnits.push('inst-1');
      results.push({
        unit: 'inst-1',
        label: 'Module Instruction',
        met: [],
        findings: [
          { check: 'I1', status: 'unverified', reason: 'No inspectable module instruction or worked example detected.' },
          { check: 'I2', status: 'revise', reason: 'Add explanatory reasoning and IF-THEN conditions.' },
          { check: 'I3', status: 'revise', reason: 'Add worked examples or contrasting cases.' },
          { check: 'I4', status: 'revise', reason: 'Add scaffolding or consolidation.' },
        ],
      });
    }
    if (questions.length > 0 && quizSetUnits.length === 0) {
      quizSetUnits.push('quiz-set-1');
      results.push({
        unit: 'quiz-set-1',
        label: 'Checkpoint Quiz Set',
        met: ['S1', 'S2', 'FB-S1', 'FB-S2'],
        findings: [{ check: 'S5', status: 'not_applicable', reason: 'Module checkpoint.' }],
      });
    }
    if (secUnits.length === 0) {
      secUnits.push('sec-1');
      results.push({
        unit: 'sec-1',
        label: 'Module IA, Sequence, Media & A11y',
        met: ['C1', 'C2', 'C3', 'C4', 'M1', 'M2'],
        findings: [{ check: 'C5', status: 'not_applicable', reason: 'Self-contained module.' }],
      });
    }

    return {
      mode: modeLabel,
      summary: String(
        raw?.summary || `Completed Full Module audit (Rubric v${LE_CONFIG.RUBRIC_VERSION}).`,
      ),
      feedbackWithheldForSecureExam: Boolean(raw?.feedbackWithheldForSecureExam),
      referenceOnlyResource: Boolean(raw?.referenceOnlyResource),
      omittedClaimedAssessment: Boolean(raw?.omittedClaimedAssessment),
      expectedUnitsByType: {
        objective: Array.from(new Set(objUnits)),
        objective_set: Array.from(new Set(objSetUnits)),
        alignment_pair: Array.from(new Set(alignUnits)),
        instructional_section: Array.from(new Set(instUnits)),
        activity: Array.from(new Set(actUnits)),
        ...(questions.length > 0 ? { assessment_set: Array.from(new Set(quizSetUnits)) } : {}),
        section: Array.from(new Set(secUnits)),
      },
      results,
      questions,
      kc_candidates: Array.isArray(raw?.kc_candidates) ? raw.kc_candidates : [],
    };
  }

  if (!results.some((r) => r.unit === 'set-1')) {
    results.unshift({
      unit: 'set-1',
      label: 'Assessment Set',
      met: ['S1', 'S2', 'FB-S1', 'FB-S2'],
      findings: [{ check: 'S5', status: 'not_applicable', reason: 'Design review.' }],
    });
  }
  if (!results.some((r) => r.unit === 'sec-1')) {
    results.push({
      unit: 'sec-1',
      label: 'Clarity',
      met: ['C1', 'C2', 'C3', 'C4'],
      findings: [{ check: 'C5', status: 'not_applicable', reason: 'Self-contained quiz.' }],
    });
  }

  const alignUnits = results
    .map((r) => r.unit)
    .filter((id) => id !== 'set-1' && id !== 'sec-1');

  if (alignUnits.length === 0 && questions.length > 0) {
    for (const q of questions) {
      const pId = `p-${q.id}`;
      alignUnits.push(pId);
      results.push({
        unit: pId,
        label: `${q.label} Alignment`,
        met: ['A1', 'A2', 'A5'],
        findings: [{ check: 'A4', status: 'not_applicable', reason: 'Standard conditions.' }],
      });
    }
  }

  return {
    mode: modeLabel,
    summary: String(raw?.summary || 'Completed Assessment & Feedback audit.'),
    feedbackWithheldForSecureExam: Boolean(raw?.feedbackWithheldForSecureExam),
    expectedUnitsByType: {
      alignment_pair: alignUnits,
      assessment_set: ['set-1'],
      section: ['sec-1'],
    },
    results,
    questions,
    kc_candidates: Array.isArray(raw?.kc_candidates) ? raw.kc_candidates : [],
  };
}

function checkPrefixGroup(cid) {
  const c = String(cid || '').toUpperCase();
  const dash = c.indexOf('-');
  if (dash !== -1) return c.slice(0, dash + 1);
  return c.slice(0, 1);
}

export function normalizeSingleFixPayload(raw, docMarkdown, linkedLoMarkdown, extraContext) {
  if (raw && typeof raw.replacement === 'string' && raw.replacement.trim().length > 0) {
    return {
      quote: String(raw.quote || extraContext?.targetQuote || '').trim(),
      replacement: raw.replacement.trim(),
    };
  }
  return extractSingleFixFromReviewPayload(raw, docMarkdown, linkedLoMarkdown, extraContext);
}

export function extractSingleFixFromReviewPayload(
  raw,
  docMarkdown,
  linkedLoMarkdown,
  extraContext,
) {
  const targetCheck = String(extraContext?.checkId || '').trim().toUpperCase();
  const targetQuote = String(extraContext?.targetQuote || '').trim();
  const candidates = [];

  for (const q of Array.isArray(raw?.questions) ? raw.questions : []) {
    for (const f of Array.isArray(q?.findings) ? q.findings : []) {
      if (typeof f?.replacement === 'string' && f.replacement.trim().length > 0) {
        candidates.push(f);
      }
    }
  }
  for (const r of Array.isArray(raw?.results) ? raw.results : []) {
    for (const f of Array.isArray(r?.findings) ? r.findings : []) {
      if (typeof f?.replacement === 'string' && f.replacement.trim().length > 0) {
        candidates.push(f);
      }
    }
  }

  const exact = candidates.find((f) => String(f.check || '').toUpperCase() === targetCheck);
  if (exact) {
    return {
      quote: String(exact.quote || targetQuote).trim(),
      replacement: exact.replacement.trim(),
    };
  }

  if (targetQuote) {
    const byQuote = candidates.find(
      (f) =>
        typeof f.quote === 'string' &&
        (f.quote.includes(targetQuote) || targetQuote.includes(f.quote.trim())),
    );
    if (byQuote) {
      return {
        quote: String(byQuote.quote || targetQuote).trim(),
        replacement: byQuote.replacement.trim(),
      };
    }
  }

  if (targetCheck) {
    const grp = checkPrefixGroup(targetCheck);
    const sameFamily = candidates.find((f) => checkPrefixGroup(f.check) === grp);
    if (sameFamily) {
      return {
        quote: String(sameFamily.quote || targetQuote).trim(),
        replacement: sameFamily.replacement.trim(),
      };
    }
  }

  if (candidates.length > 0) {
    return {
      quote: String(candidates[0].quote || targetQuote).trim(),
      replacement: candidates[0].replacement.trim(),
    };
  }

  return synthesizeContextAwareFallbackFix(docMarkdown, linkedLoMarkdown, extraContext);
}

export function synthesizeContextAwareFallbackFix(
  docMarkdown = '',
  linkedLoMarkdown = '',
  extraContext = {},
) {
  const checkId = String(extraContext?.checkId || '').toUpperCase();
  const steer = String(extraContext?.steerInstruction || '').trim();
  const goalsDirective = String(extraContext?.EDUCATOR_GOALS_DIRECTIVE || '');
  const isElementaryAudience =
    /\b(?:Elementary\s+Learners|K[–-]5)\b/i.test(goalsDirective) ||
    /\b(?:elementary|k-5|grade\s+[1-5]|[2345]th[- ]grade)\b/i.test(steer);
  const wantsPlainLanguage =
    /\b(?:simpler|plain[ -]language|accessible\s+vocabulary|everyday\s+words)\b/i.test(steer);
  const wantsConcise = /\b(?:concise|shorter|brief|1-sentence|tighten)\b/i.test(steer);
  const wantsCataToMtf =
    checkId === 'CATA-01' || /\b(?:convert\s+cata|yes\/no|mtf|dropdown)\b/i.test(steer);
  const wantsScenarioData =
    checkId === 'OE-03' ||
    (!/^(?:A[23]|C5)$/.test(checkId) &&
      /\b(?:scenario|stimulus|data\s+snippet|concrete\s+example|excerpt)\b/i.test(steer));

  const lines = String(docMarkdown || '')
    .split('\n')
    .map((l) => l.trimEnd());
  const nonEmptyLines = lines.filter((l) => l.trim().length > 0);
  const anchorLine =
    String(extraContext?.targetQuote || '').trim() ||
    nonEmptyLines[nonEmptyLines.length - 1] ||
    docMarkdown.trim();

  // 0. OLI Tokamak CATA -> Dropdown OR Markdown Checkbox CATA -> Yes/No MTF conversion
  if (wantsCataToMtf) {
    const tokamakItems = parseOliTokamakQuestions(docMarkdown);
    const cataItem = tokamakItems.find((t) => t.normalizedFormat === 'cata') || tokamakItems[0];
    if (cataItem && cataItem.rawTableMarkdown && docMarkdown.includes(cataItem.rawTableMarkdown)) {
      return {
        quote: cataItem.rawTableMarkdown,
        replacement: convertTokamakCataTableToDropdown(cataItem),
      };
    }
    const { targetBlock, inferredLoTag } = locateMarkdownCataBlock(docMarkdown, linkedLoMarkdown);
    const mtfConverted = convertMarkdownCataChunkToMtf(targetBlock, inferredLoTag);
    if (mtfConverted) {
      return mtfConverted;
    }
    if (anchorLine) {
      return {
        quote: anchorLine,
        replacement: [
          `${anchorLine}`,
          `*Evaluate each statement independently (Yes / No · partial credit per row):*`,
          `| Statement | Applies? (Yes / No) | Diagnostic Feedback |`,
          `| --- | --- | --- |`,
          `| Statement 1 satisfies the core condition in the prompt | **Yes** | Directly meets the governing criterion. |`,
          `| Statement 2 reverses or omits a required condition | **No** | Contradicts the boundary condition in the prompt. |`,
          `Grading: Independent per-part partial credit (+1/2 pt per accurately evaluated row).`,
        ].join('\n'),
      };
    }
  }

  // 0b. Self-contained inspectable stimulus / scenario data (Test Log I-03 / OE-03)
  if (wantsScenarioData && anchorLine) {
    const isTokamakStem = /^\s*\|\s*Stem\s*\|/i.test(anchorLine);
    if (isTokamakStem) {
      const innerStem = anchorLine
        .replace(/^\s*\|\s*Stem\s*\|\s*/i, '')
        .replace(/\s*\|\s*$/, '')
        .trim();
      return {
        quote: anchorLine,
        replacement: `| Stem | **Scenario Excerpt:** Sample Group A (n = 48, randomized) mean = 78.4 (SD = 6.1) vs. Group B (n = 50, self-selected) mean = 74.1 (SD = 6.8). Based on this concrete excerpt, ${innerStem.charAt(0).toLowerCase()}${innerStem.slice(1)} |`,
      };
    }
    return {
      quote: anchorLine,
      replacement: `${anchorLine}\n\n> **Inspectable Scenario / Data Stimulus:** Use the following concrete case values directly in your response: *Condition A (baseline = 12 units, post-change = 18 units) vs. Control Condition B (baseline = 12 units, post-change = 13 units).* Cite specific numbers from this excerpt to support your claim.`,
    };
  }

  // Extract MCQ options strictly within the current excerpt (supporting bulleted "- A." and bare "A." / "(A)" + explicit "Answer: C" lines!)
  const optionRe =
    /^\s*(?:[-*•]\s*)?(?:\[([xX ])\]\s*)?(?:\(([A-Ea-e])\)|([A-Ea-e])[.:)])\s+(.+?)\s*(\*)?$/;
  const explicitKeyLetter = resolveMcqAnswerKeyLetter(docMarkdown, []);
  const parsedOpts = [];
  for (const line of nonEmptyLines) {
    if (/^\s*(?:[-*•]\s*)?[A-Ea-e]:\s*(?:Correct|Incorrect)\b/i.test(line)) continue;
    const m = optionRe.exec(line);
    if (m) {
      const letter = (m[2] || m[3] || '').toUpperCase();
      const bodyText = m[4].trim();
      const isKey =
        Boolean(m[5]) ||
        String(m[1] || '').toLowerCase() === 'x' ||
        /\(\s*(?:correct|key|right)\s*\)|✓\s*$/i.test(bodyText) ||
        (Boolean(explicitKeyLetter) && letter === explicitKeyLetter);
      parsedOpts.push({
        letter,
        text: bodyText.replace(/\s*(?:\*|\(\s*(?:correct|key|right)\s*\)|✓)\s*$/i, '').trim(),
        isKey,
      });
    }
  }

  const tokamakSliceItems = parseOliTokamakQuestions(docMarkdown);

  // 1a. Numeric Feedback checks (FB-N1..FB-N3) on standard Markdown — NEVER pull adjacent MCQ options!
  if (/^FB-N/.test(checkId) && tokamakSliceItems.length === 0) {
    const parsedScalar =
      String(docMarkdown || '')
        .match(/Answer:[ \t]*([-+]?\d+(?:\.\d+)?(?:[ \t]*[a-zA-Z%/]+)?)/i)?.[1]
        ?.trim() || 'the target value';
    const numFb = isElementaryAudience
      ? `Feedback:\n- **Step-by-Step Math:** Plug in the numbers from the question carefully with their labels to get **${parsedScalar}**.\n- **Common Slip:** Double-check your units and wait until the very last step to round.`
      : wantsConcise
        ? `Feedback: Substitute the prompt values with explicit units to obtain ${parsedScalar}, and round only at the final step.`
        : wantsPlainLanguage
          ? `Feedback:\n- **Worked Setup:** Plug the given numbers and units into the formula step-by-step to reach **${parsedScalar}**.\n- **Unit & Rounding Check:** Confirm unit conversions match before dividing/multiplying, and round only at the final step.`
          : `Feedback:\n- **Worked steps:** Substitute the given values from the prompt step-by-step with explicit units to arrive at ${parsedScalar}.\n- **Common error check:** Verify unit conversions and round only at the final step rather than intermediate steps.`;
    const isExistingFbLine = /^\s*(?:\*\*)?Feedback\b/i.test(anchorLine);
    return {
      quote: anchorLine,
      replacement: isExistingFbLine ? numFb : `${anchorLine}\n\n${numFb}`,
    };
  }

  // 1b. Formative Feedback checks (FB-S1..S2, FB-M1..M4, FB-C1..C2, FB-O1..O4, FB-N1..N3, FB-T1..T3, FB-R1..R3, FB-I1..I2, P4)
  if (/^(?:FB-|P4$)/.test(checkId)) {
    if (checkId === 'FB-S1' && anchorLine) {
      const policyLine = isElementaryAudience || wantsPlainLanguage
        ? 'Feedback Timing: Give a helpful hint on Try 1 without giving away the answer, then show the full explanation after students finish.'
        : wantsConcise
          ? 'Feedback Policy: Provide a conceptual hint on Attempt 1; release full answer rationale after final submission.'
          : 'Feedback Release Policy: On Attempt 1, provide a targeted conceptual hint without revealing the final answer key; release full worked rationale after final submission.';
      return {
        quote: anchorLine,
        replacement: /attempt\s*1|show\s+correct\s+answer\s+immediately/i.test(anchorLine)
          ? policyLine
          : `${anchorLine}\n\n${policyLine}`,
      };
    }
    if (checkId === 'FB-S2' && anchorLine) {
      const toneLine = isElementaryAudience || wantsPlainLanguage
        ? 'Feedback Tone: Focus on what step to try next rather than labeling learners.'
        : 'Feedback Attribution Policy: Frame all diagnostic feedback around task strategy and verifiable next steps rather than fixed learner traits.';
      return {
        quote: anchorLine,
        replacement: `${anchorLine}\n\n${toneLine}`,
      };
    }
    const isTokamakFbRow =
      /^\s*\|\s*(?:dropdown\d+-Feedback\d*|match\d+-Feedback\d*|Feedback\d*|Correct_Feedback|Incorrect_Feedback)\s*\|/i.test(
        anchorLine,
      );
    if (isTokamakFbRow) {
      const rowKey = anchorLine.match(/^\s*\|\s*([^|]+?)\s*\|/)?.[1] || 'Feedback1';
      const innerCell = anchorLine
        .replace(/^\s*\|\s*[^|]+?\s*\|\s*/, '')
        .replace(/\s*\|\s*$/, '')
        .trim();
      const holdsRubric = /\b(?:Rubric|Scoring|pts?)\b/i.test(innerCell);
      if (holdsRubric || /^FB-O/.test(checkId)) {
        const modelSuffix = isElementaryAudience
          ? '**Model Response & Self-Check:** State the main idea in your own words and point to a clue from the question.'
          : wantsPlainLanguage
            ? '**Model Response & Self-Check:** State a clear claim, cite specific numbers or details from the prompt, and explain your decision.'
            : '**Model Response & Self-Check:** State an explicit conclusion, cite specific values from the prompt output, and explain how the decision criterion applies.';
        return {
          quote: anchorLine,
          replacement: `| ${rowKey} | ${innerCell ? `${innerCell} — ${modelSuffix}` : modelSuffix} |`,
        };
      }
      return {
        quote: anchorLine,
        replacement: `| ${rowKey} | ${
          isElementaryAudience
            ? 'Check the clue in the question! Explain why this choice matches (or misses) the main idea.'
            : wantsPlainLanguage
              ? 'Check how this choice fits the scenario details and why competing choices miss a required step.'
              : 'Diagnostic check: Verify how this option aligns with the target rule and identify which constraint in the stem rules out competing choices.'
        } |`,
      };
    }

    // OLI Tokamak table that omitted feedback rows altogether: append single-line pipe row(s) at the bottom of the table!
    if (tokamakSliceItems.length > 0) {
      const tq = tokamakSliceItems[0];
      const rawTblLines = tq.rawTableMarkdown.split('\n');
      const lastTblRow = rawTblLines[rawTblLines.length - 1] || anchorLine;
      const isMatchingTbl = /^matching$/i.test(tq.customElementType || '');
      const multiInputPrefixes =
        Array.isArray(tq.partPrefixes) && tq.partPrefixes.length > 0
          ? tq.partPrefixes
          : [isMatchingTbl ? 'match1' : 'dropdown1'];
      const appendedRows =
        tq.normalizedFormat === 'open_ended' || /^FB-O/.test(checkId)
          ? `| Correct_Feedback | ${
              isElementaryAudience
                ? '**Model Response & Self-Check:** State the main idea in your own words and point to a clue from the question.'
                : '**Model Response & Self-Check:** State an explicit claim, cite specific evidence from the prompt, and explain how the governing criterion applies.'
            } |`
          : tq.normalizedFormat === 'multi_input' || /^FB-I/.test(checkId)
            ? multiInputPrefixes
                .map(
                  (pfx, idx) =>
                    `| ${pfx}-Feedback1 | Diagnostic check (Part ${idx + 1}): Verify how ${pfx} satisfies the governing condition in the stem and contrast any mismatched selection. |`,
                )
                .join('\n')
            : tq.normalizedFormat === 'numeric_math' || /^FB-N/.test(checkId)
              ? [
                  `| Correct_Feedback | Worked steps: Substitute the given values from the prompt step-by-step with explicit units to arrive at ${tq.correctRaw || '1.0'}. |`,
                  `| Incorrect_Feedback | Common error check: Verify unit conversions and round only at the final step rather than intermediate steps. |`,
                ].join('\n')
              : tq.normalizedFormat === 'short_text' || /^FB-T/.test(checkId)
                ? `| Correct_Feedback | Target concept (${tq.correctRaw || 'target_term'}): Directly satisfies the prompt condition; near-miss contrast: distinguish from confusable sibling terms that omit or reverse a required condition. |`
                : tq.choices.length >= 2
                  ? tq.choices
                      .map((c, ci) => {
                        const isCorr =
                          tq.correctRaw.toLowerCase().includes(c.key.toLowerCase()) ||
                          tq.correctRaw.toLowerCase() === `choice${ci + 1}`;
                        return `| Feedback${ci + 1} | ${
                          isCorr
                            ? isElementaryAudience
                              ? `Right! "${c.text}" matches the main clue in the question.`
                              : `Correct — "${c.text}" directly satisfies the governing condition in the prompt.`
                            : isElementaryAudience
                              ? `Not quite — "${c.text}" misses an important clue in the question.`
                              : `Incorrect — "${c.text}" omits or contradicts a required condition in the prompt.`
                        } |`;
                      })
                      .join('\n')
                  : `| Correct_Feedback | Diagnostic check: Verify how the correct selection satisfies the governing condition and why distractors fail. |`;
      return {
        quote: lastTblRow,
        replacement: `${lastTblRow}\n${appendedRows}`,
      };
    }

    // Ordering sequence precondition feedback (FB-R1 / FB-R2)
    if (/^FB-R/.test(checkId)) {
      const stepLines = nonEmptyLines
        .filter((l) => /^\s*(?:\d+[.)]|[-*•])\s+/.test(l) && !/^\s*[-*•]?\s*Feedback\b/i.test(l))
        .map((l) =>
          l
            .replace(/^\s*(?:\d+[.)]|[-*•])\s+(?:(?:First|Second|Third|Next|Then|Finally|Lastly),\s*)?/i, '')
            .replace(/[.]+$/, '')
            .trim(),
        );
      const s1 = stepLines[0] || 'the initial step';
      const s2 = stepLines[1] || 'the intermediate step';
      const sLast = stepLines[stepLines.length - 1] || 'the final outcome';
      const ordFb = isElementaryAudience
        ? `Feedback: **Sequence Why It Works:** Step 1 (*${s1}*) must happen before Step 2 (*${s2}*) so each stage sets up the next one leading to *${sLast}*. If two steps are swapped, check what has to warm up, cool down, or start first!`
        : wantsPlainLanguage
          ? `Feedback: **Sequence Rationale:** *${s1}* establishes the precondition required before *${s2}*, building step-by-step toward *${sLast}*. Re-check which input must be defined first if your order differed.`
          : `Feedback: **Precondition & Dependency Rationale:** *${s1}* establishes the required precondition before *${s2}*, which in turn enables *${sLast}*. Out-of-order steps violate upstream dependencies.`;
      const existingFbInSlice = nonEmptyLines.find((l) => /^\s*(?:\*\*)?Feedback\b/i.test(l));
      const targetAnchor = existingFbInSlice ? existingFbInSlice.trim() : anchorLine;
      const isExistingFb = /^\s*(?:\*\*)?Feedback\b/i.test(targetAnchor);
      return {
        quote: targetAnchor,
        replacement: isExistingFb ? ordFb : `${targetAnchor}\n\n${ordFb}`,
      };
    }

    // Short-text / Fill-in-the-blank contrastive near-miss feedback (FB-T1 / FB-T2)
    if (/^FB-T/.test(checkId)) {
      const parsedAns =
        String(docMarkdown || '')
          .match(/^\s*(?:Correct\s+Answer|Answer\s+Key|Answer):[ \t]*([^\n(]+)/im)?.[1]
          ?.trim() || 'the target term';
      const txtFb = isElementaryAudience
        ? `Feedback: **Right idea — ${parsedAns}!** *${parsedAns}* matches the clue in the sentence. **Common slip (near-miss contrast):** Don't confuse *${parsedAns}* with the opposite step—re-read whether things are heating up or cooling down!`
        : wantsPlainLanguage
          ? `Feedback: **Target term — ${parsedAns}:** Directly satisfies the condition described in the prompt. **Near-miss contrast:** Distinguish *${parsedAns}* from closely related terms that apply under opposite or adjacent conditions.`
          : `Feedback: **Target concept (${parsedAns}):** Satisfies the exact mechanism specified in the prompt. **Near-miss foil contrast:** Contrast *${parsedAns}* against confusable sibling terms that omit or reverse a required boundary condition.`;
      const existingFbInSlice = nonEmptyLines.find((l) => /^\s*(?:\*\*)?Feedback\b/i.test(l));
      const targetAnchor = existingFbInSlice ? existingFbInSlice.trim() : anchorLine;
      const isExistingFb = /^\s*(?:\*\*)?Feedback\b/i.test(targetAnchor);
      return {
        quote: targetAnchor,
        replacement: isExistingFb ? txtFb : `${targetAnchor}\n\n${txtFb}`,
      };
    }

    // Multi-input / Matching / Dropdown part-level diagnostic feedback (FB-I1)
    if (/^FB-I/.test(checkId)) {
      const pairLines = Array.from(
        String(docMarkdown || '').matchAll(/^\s*[-*]\s*([^-\n]+?)\s*(?:->|→|↔)\s*(.+)$/gm),
      ).map((m) => ({ left: m[1].trim(), right: m[2].trim() }));
      const miFb =
        pairLines.length > 0
          ? [
              'Feedback (per part):',
              ...pairLines.map(
                (p) =>
                  `- **${p.left} → ${p.right}:** Verifies why *${p.left}* maps to *${p.right}* under the governing rule.`,
              ),
            ].join('\n')
          : 'Feedback (per part): Explain for each part or dropdown why the correct selection satisfies the prompt condition and clarify any mismatched pair.';
      const existingFbInSlice = nonEmptyLines.find((l) => /^\s*(?:\*\*)?Feedback\b/i.test(l));
      const targetAnchor = existingFbInSlice ? existingFbInSlice.trim() : anchorLine;
      const isExistingFb = /^\s*(?:\*\*)?Feedback\b/i.test(targetAnchor);
      return {
        quote: targetAnchor,
        replacement: isExistingFb ? miFb : `${targetAnchor}\n\n${miFb}`,
      };
    }

    const allowsMcqOptionFeedback =
      /^FB-M/.test(checkId) ||
      (checkId === 'P4' && !/^Self-Check\s+Guidance:/i.test(anchorLine));

    if (allowsMcqOptionFeedback && parsedOpts.length >= 2) {
      const keyOpt = parsedOpts.find((o) => o.isKey) || parsedOpts[0];
      const safeLabel = (o) =>
        /\b(?:all|none)\s+of\s+the\s+above\b/i.test(o.text) ? `Option ${o.letter}` : `*${o.text}*`;
      const parts = parsedOpts.map((o) =>
        o === keyOpt
          ? isElementaryAudience
            ? `**${o.letter} (Right!):** ${safeLabel(o)} matches the clue in the problem.`
            : wantsConcise
              ? `**${o.letter} (Correct):** ${safeLabel(o)} satisfies the target condition.`
              : wantsPlainLanguage
                ? `**${o.letter} (Correct):** ${safeLabel(o)} directly fits the key condition in the scenario.`
                : `**${o.letter} (Correct):** ${safeLabel(o)} directly satisfies the governing principle and problem conditions.`
          : isElementaryAudience
            ? `**${o.letter} (Not quite):** ${safeLabel(o)} misses an important step—check the clue in the question again.`
            : wantsConcise
              ? `**${o.letter} (Incorrect):** ${safeLabel(o)} misses a required stem constraint.`
              : wantsPlainLanguage
                ? `**${o.letter} (Incorrect):** ${safeLabel(o)} leaves out a key detail from the scenario—re-check the stated conditions before choosing.`
                : `**${o.letter} (Incorrect):** ${safeLabel(o)} overlooks a key constraint in the stem; re-check how the target variable or condition applies before selecting.`,
      );
      const fbBlock = `Feedback: ${parts.join(' ')}`;
      const isExistingFbLine = /^\s*(?:\*\*)?(?:Feedback|Self-Check\s+Guidance)\b/i.test(anchorLine);
      return {
        quote: anchorLine,
        replacement: isExistingFbLine ? fbBlock : `${anchorLine}\n\n${fbBlock}`,
      };
    }

    if (allowsMcqOptionFeedback && isTrueFalseItemChunk(docMarkdown)) {
      const tfRight = resolveTrueFalseAnswerKey(docMarkdown) || 'True';
      const tfWrong = tfRight === 'True' ? 'False' : 'True';
      const tfBlock = isElementaryAudience
        ? `Feedback: **${tfRight} (Right!):** Matches the science clue in the statement. **${tfWrong} (Not quite):** Flips the clue—re-read what happens in the statement!`
        : wantsConcise
          ? `Feedback: **${tfRight} (Correct):** Matches the governing condition in the statement. **${tfWrong} (Incorrect):** Reverses the stated condition.`
          : `Feedback: **${tfRight} (Correct):** Evaluates the statement accurately against the governing condition in the prompt. **${tfWrong} (Incorrect):** Reverses or overlooks a required condition in the statement.`;
      const isExistingFbLine = /^\s*(?:\*\*)?(?:Feedback|Self-Check\s+Guidance)\b/i.test(anchorLine);
      return {
        quote: anchorLine,
        replacement: isExistingFbLine ? tfBlock : `${anchorLine}\n\n${tfBlock}`,
      };
    }

    // P4 on closed-key inline Numeric or Short-Text checks
    if (checkId === 'P4' && !/^Self-Check\s+Guidance:/i.test(anchorLine)) {
      const inlineAns = String(docMarkdown || '')
        .match(/(?:^|\n)\s*\*{0,2}(?:Correct\s+Answer|Answer\s+Key|Answer)\*{0,2}\s*:\s*([^\n(]+)/im)?.[1]
        ?.trim();
      if (inlineAns && !/^(?:TBD|None|Varies)$/i.test(inlineAns)) {
        const isNumInline = /^[-+]?\d+(?:\.\d+)?(?:\s*[A-Za-z%/°]+)?$/.test(inlineAns);
        const closedInlineFb = isNumInline
          ? isElementaryAudience || wantsPlainLanguage
            ? `Feedback: **Step-by-Step Check (${inlineAns}):** Plug the numbers and units from the question into the lesson rule to get **${inlineAns}**, and check units before rounding.`
            : `Feedback: **Worked Setup (${inlineAns}):** Substitute the given quantities from the prompt step-by-step with explicit units to arrive at **${inlineAns}**, and verify unit conversions before rounding.`
          : `Feedback: **Target Concept (${inlineAns}):** Directly satisfies the governing condition taught in this section. **Near-miss contrast:** Distinguish *${inlineAns}* from confusable terms that omit or reverse a required condition.`;
        const isExistingFb = /^\s*(?:\*\*)?Feedback\b/i.test(anchorLine);
        return {
          quote: anchorLine,
          replacement: isExistingFb ? closedInlineFb : `${anchorLine}\n\n${closedInlineFb}`,
        };
      }
    }

    const isSelfCheckAnchor = /^Self-Check\s+Guidance:/i.test(anchorLine) || checkId === 'P4';
    const headerPrefix = isSelfCheckAnchor ? 'Self-Check Criteria' : 'Model Response & Self-Check';
    const openFb = isElementaryAudience
      ? `${headerPrefix}:\n- **Main Idea:** Names the main idea from the lesson clearly in everyday words.\n- **Clue from the Question:** Uses a specific detail or example from the prompt.\n- **Double-Check:** Explains what changes and why.`
      : wantsConcise
        ? `${headerPrefix}: Verify your response (1) states the core principle, (2) cites specific scenario evidence, and (3) explains why the outcome follows.`
        : wantsPlainLanguage
          ? `${headerPrefix}:\n- **Key Takeaway:** State the main principle or approach from this section in clear, direct language.\n- **Scenario Evidence:** Point to the specific detail or cue in the scenario that guided your response.\n- **Impact Check:** Explain how your response supports a better outcome than the alternative.`
          : `${headerPrefix}:\n- **Core Mechanism:** States the governing principle or relationship accurately.\n- **Evidence / Setup:** Connects the claim to specific values or features in the scenario.\n- **Next-Step Check:** Verify boundary conditions and explain why competing alternatives fall short.`;
    const existingFbInSlice = nonEmptyLines.find((l) =>
      /^\s*(?:\*\*)?(?:Feedback|Self-Check\s+Guidance)\b/i.test(l),
    );
    const nonScoringPromptLine = [...nonEmptyLines]
      .reverse()
      .find(
        (l) =>
          !/^#{1,6}\s+/.test(l.trim()) &&
          !/^\s*(?:\*\*)?(?:Scoring|Grading|Rubric)\b/i.test(l),
      );
    const effectiveFbAnchor = existingFbInSlice
      ? existingFbInSlice.trim()
      : /^\s*(?:\*\*)?(?:Scoring|Grading|Rubric)\b/i.test(anchorLine) && nonScoringPromptLine
        ? nonScoringPromptLine.trim()
        : anchorLine;
    const isExistingFbLine = /^\s*(?:\*\*)?(?:Feedback|Self-Check\s+Guidance)\b/i.test(
      effectiveFbAnchor,
    );
    return {
      quote: effectiveFbAnchor,
      replacement: isExistingFbLine ? openFb : `${effectiveFbAnchor}\n\n${openFb}`,
    };
  }

  // 2. Open-Ended Rubric & Scoring Criteria checks (OE-01..10, or S3 on open-ended / Tokamak Notebook)
  const isTfExcerpt = parsedOpts.length < 2 && isTrueFalseItemChunk(docMarkdown);
  const hasCataCheckboxes = /^\s*[-*•]?\s*(?:\[[xX ]\]|[☐☑☒])\s+\S/m.test(docMarkdown);
  const isOrderingSlice = /\b(?:Ordering|Arrange\s+the|Sequence\s+the|Chronological|Rank\s+the)\b/i.test(
    docMarkdown,
  );
  const isMultiInputSlice = /\b(?:Matching|Multi[- ]Input|Dropdown)\b/i.test(docMarkdown);
  const isNumericOrShortBlank =
    /\b(?:Numeric|Fill[- ]in|Short[- ]Text|Text\s+Entry|Cloze)\b/i.test(docMarkdown) ||
    /_{3,}/.test(docMarkdown);
  const isClosedTokamakSlice =
    tokamakSliceItems.length > 0 && tokamakSliceItems[0].normalizedFormat !== 'open_ended';
  const looksLikeOpenEnded =
    !isClosedTokamakSlice &&
    ((!isTfExcerpt &&
      !hasCataCheckboxes &&
      parsedOpts.length === 0 &&
      !isOrderingSlice &&
      !isMultiInputSlice &&
      !isNumericOrShortBlank &&
      (tokamakSliceItems.length === 0 || tokamakSliceItems[0].normalizedFormat === 'open_ended')) ||
      /\b(?:Open[- ]Ended|essay|short[- ]answer|explain\s+in\s+\d+|Graded\s+by)\b/i.test(docMarkdown));
  if (/^OE-0[1-9]|^OE-10/.test(checkId) || (checkId === 'S3' && looksLikeOpenEnded)) {
    if (tokamakSliceItems.length > 0) {
      const tq = tokamakSliceItems[0];
      const rawTblLines = tq.rawTableMarkdown.split('\n');
      const existingCfRow = rawTblLines.find((l) => /^\s*\|\s*Correct_Feedback\s*\|/i.test(l));
      const lastTblRow = rawTblLines[rawTblLines.length - 1] || anchorLine;
      const singleLineRubric =
        '| Correct_Feedback | Rubric (2 pts): Full Credit (2 pts) cites stimulus evidence and justifies why the governing principle applies; Partial (1 pt) states claim without link; Needs Revision (0 pts) restates prompt. |';
      return existingCfRow
        ? { quote: existingCfRow, replacement: singleLineRubric }
        : { quote: lastTblRow, replacement: `${lastTblRow}\n${singleLineRubric}` };
    }
    const rubricBlock = isElementaryAudience
      ? `**Scoring Checklist (2 pts):**\n- **2 pts (Got It!):** Explains the main idea clearly AND uses a specific detail from the question to tell why.\n- **1 pt (Almost):** Names the main idea OR gives a detail from the question, but hasn't connected them yet.\n- **0 pts (Try Again):** Repeats the question without explaining why.`
      : wantsPlainLanguage
        ? `**Scoring Criteria (2 pts):**\n- **Full Credit (2 pts):** Clearly states the main concept, cites a specific detail from the scenario, and explains why it applies.\n- **Partial Credit (1 pt):** Names the right concept OR cites a scenario detail, but leaves the explanation incomplete.\n- **Needs Revision (0 pts):** Restates the prompt without applying the concept or citing evidence.`
        : `**Analytic Scoring Rubric:**\n- **Full Credit (2 pts):** Accurately applies the target concept, cites specific evidence from the prompt, and justifies why the conclusion holds.\n- **Partial Credit (1 pt):** Identifies the relevant concept OR cites relevant evidence, but leaves the causal/analytic link incomplete.\n- **Needs Revision (0 pts):** Restates prompt surface features without applying the target concept or supporting evidence.`;
    const placeholderScoringInSlice = nonEmptyLines.find((l) =>
      /^\s*(?:Scoring|Grading|Rubric):\s*(?:Graded\s+by\b|TBD\b|None\b)/i.test(l),
    );
    const effectiveQuote = placeholderScoringInSlice ? placeholderScoringInSlice.trim() : anchorLine;
    const isPlaceholderScoring =
      Boolean(placeholderScoringInSlice) ||
      /\b(?:Graded\s+by\s+(?:TA|teacher|instructor)|for\s+good\s+effort|rubric\s+TBD|scoring\s+guide\s*:\s*none)\b/i.test(
        effectiveQuote,
      );
    return {
      quote: effectiveQuote,
      replacement: isPlaceholderScoring ? rubricBlock : `${effectiveQuote}\n\n${rubricBlock}`,
    };
  }

  // 2a. Unkeyed Tokamak / MCQ / True-False / CATA / Ordering / Multi-Input / Numeric / Short-Text S3 & inline P5 fallback: mark candidate key cleanly!
  const isUnkeyedKeyCheck =
    checkId === 'S3' ||
    (checkId === 'P5' && !/\b(?:all|none)\s+of\s+the\s+above\b/i.test(anchorLine));
  if (isUnkeyedKeyCheck && isClosedTokamakSlice) {
    const tq = tokamakSliceItems[0];
    const rawTblLines = tq.rawTableMarkdown
      .split('\n')
      .map((l) => l.trim())
      .filter(Boolean);
    if (Array.isArray(tq.missingPartKeys) && tq.missingPartKeys.length > 0) {
      const mp0 = tq.missingPartKeys[0];
      const partChoiceRow =
        rawTblLines.find((l) =>
          new RegExp(`^\\|\\s*${mp0.partPrefix}-Choice1\\s*\\|`, 'i').test(l),
        ) ||
        rawTblLines.find((l) => /^\|\s*(?:(?:dropdown|match)\d+-)?Choice1\s*\|/i.test(l)) ||
        rawTblLines.find((l) => /^\|\s*Stem\s*\|/i.test(l)) ||
        anchorLine;
      const missingRows = tq.missingPartKeys
        .map((mp) => `| ${mp.correctKeyName} | ${mp.defaultChoiceKey} |`)
        .join('\n');
      return {
        quote: partChoiceRow,
        replacement: `${partChoiceRow}\n${missingRows}`,
      };
    }
    if (tq.choices.length === 0) {
      const stemOrLastRow =
        rawTblLines.find((l) => /^\|\s*Stem\s*\|/i.test(l)) ||
        rawTblLines[rawTblLines.length - 1] ||
        anchorLine;
      const inputCorrVal =
        tq.normalizedFormat === 'numeric_math'
          ? '1.0 (Round to 2 decimal places; grading tolerance ±2%)'
          : 'target_term (Accepted variants: case-insensitive & minor inflection/hyphen variants)';
      return {
        quote: stemOrLastRow,
        replacement: `${stemOrLastRow}\n| Correct | ${inputCorrVal} |`,
      };
    }
    const firstChoiceRow =
      rawTblLines.find((l) => /^\|\s*(?:(?:dropdown|match)\d+-)?Choice1\s*\|/i.test(l)) ||
      rawTblLines.find((l) => /^\|\s*Stem\s*\|/i.test(l)) ||
      rawTblLines[rawTblLines.length - 1] ||
      anchorLine;
    const firstChoiceKey =
      tq.choices[0]?.key ||
      (/^dropdown$/i.test(tq.customElementType)
        ? 'dropdown1-Choice1'
        : /^matching$/i.test(tq.customElementType)
          ? 'match1-Choice1'
          : 'Choice1');
    const correctKeyName = /^dropdown$/i.test(tq.customElementType)
      ? 'dropdown1-Correct'
      : /^matching$/i.test(tq.customElementType)
        ? 'match1-correct'
        : 'Correct';
    return {
      quote: firstChoiceRow,
      replacement: `${firstChoiceRow}\n| ${correctKeyName} | ${firstChoiceKey} |`,
    };
  }
  if (
    isUnkeyedKeyCheck &&
    hasCataCheckboxes &&
    !/^\s*[-*•]?\s*(?:\[[xX]\]|[☑☒])/m.test(docMarkdown)
  ) {
    const firstBox = nonEmptyLines.find((l) => /^\s*[-*•]?\s*(?:\[\s*\]|☐)\s+\S/.test(l));
    if (firstBox) {
      return {
        quote: firstBox.trim(),
        replacement: firstBox.trim().replace(/\[\s*\]|☐/, (m) => (m === '☐' ? '☑' : '[x]')),
      };
    }
  }
  if (isUnkeyedKeyCheck && isTfExcerpt && !resolveTrueFalseAnswerKey(docMarkdown)) {
    const inferredTf =
      /\bFalse\s*\(\s*(?:Correct|Right!?)\s*\)|\bFalse\s+is\s+correct\b/i.test(docMarkdown)
        ? 'False'
        : 'True';
    const tfChoiceLines = extractTrueFalseChoiceLines(docMarkdown);
    if (tfChoiceLines.length >= 2) {
      const targetTfLine =
        tfChoiceLines.find((l) => new RegExp(`\\b${inferredTf}\\b`, 'i').test(l)) ||
        tfChoiceLines[0];
      return {
        quote: targetTfLine.trim(),
        replacement: `${targetTfLine.trim()} *`,
      };
    }
    const stemCandidates = nonEmptyLines.filter(
      (l) =>
        !/^#{1,6}\s+/.test(l.trim()) &&
        !/^\s*\*{0,2}(?:Feedback|Hint|Grading|Scoring|Self-Check)\b/i.test(l),
    );
    const tfStemTarget = stemCandidates[stemCandidates.length - 1]?.trim() || anchorLine;
    return {
      quote: tfStemTarget,
      replacement: `${tfStemTarget}\n\nAnswer: ${inferredTf}`,
    };
  }
  if (isUnkeyedKeyCheck && parsedOpts.length >= 2 && !parsedOpts.some((o) => o.isKey)) {
    const rawOptLines = nonEmptyLines.filter((l) => optionRe.test(l));
    const candidateOptLine =
      rawOptLines.find((l) => !/\b(?:all|none)\s+of\s+the\s+above\b/i.test(l)) || rawOptLines[0];
    if (candidateOptLine) {
      return {
        quote: candidateOptLine.trim(),
        replacement: `${candidateOptLine.trim()} *`,
      };
    }
  }
  if (isUnkeyedKeyCheck && (isOrderingSlice || isMultiInputSlice || isNumericOrShortBlank)) {
    const stemCandidates = nonEmptyLines.filter(
      (l) =>
        !/^#{1,6}\s+/.test(l.trim()) &&
        !/^\s*\*{0,2}(?:Feedback|Hint|Grading|Scoring|Self-Check)\b/i.test(l),
    );
    const stemTarget =
      (isOrderingSlice || isMultiInputSlice
        ? stemCandidates[0]
        : stemCandidates[stemCandidates.length - 1]) || anchorLine;
    const isNumSlice = /\bNumeric\b/i.test(docMarkdown);
    return {
      quote: stemTarget.trim(),
      replacement: isOrderingSlice
        ? `${stemTarget.trim()}\n\nAnswer: 1 -> 2 -> 3`
        : isMultiInputSlice
          ? `${stemTarget.trim()}\n\n- Part 1 -> Target match 1\n- Part 2 -> Target match 2\nAnswer: Part 1 -> Target match 1; Part 2 -> Target match 2`
          : isNumSlice
            ? `${stemTarget.trim()}\n\nAnswer: 1.0 (Prompt: "Round final answer to 1–2 decimal places"; Grading tolerance: ±2%)`
            : `${stemTarget.trim()}\n\nAnswer: target_term (Accepted variants: target_term, TARGET_TERM — case-insensitive & minor inflection/hyphen variants)`,
    };
  }

  // 2b. Direct Item-Writing Flaw Repairs (IWF-09, P5, IWF-03, IWF-04, CATA-02, NUM-02, ORD-04, ORD-05) — zero meta-blockquotes!
  const optPrefixExtractRe = /^\s*(?:[-*•]\s*)?(?:\([A-Ea-e]\)|[A-Ea-e][.:)])\s*/;
  if ((checkId === 'IWF-09' || checkId === 'P5') && /\ball\s+of\s+the\s+above\b/i.test(anchorLine)) {
    const optPrefix = anchorLine.match(optPrefixExtractRe)?.[0] || '- D. ';
    const hasInlineStar = /\*\s*$/.test(anchorLine);
    const optLet = anchorLine.match(/(?:\(([A-Ea-e])\)|([A-Ea-e])[.:)])/)?.slice(1).find(Boolean)?.toUpperCase() || 'D';
    const isMarkedKey = hasInlineStar || (Boolean(explicitKeyLetter) && explicitKeyLetter === optLet);
    const otherOpts = parsedOpts.filter((o) => !/\ball\s+of\s+the\s+above\b/i.test(o.text));
    if (isMarkedKey && otherOpts.length >= 2) {
      const joined = otherOpts
        .slice(0, 3)
        .map((o) => o.text.replace(/[.]+$/, ''))
        .join('; ');
      return {
        quote: anchorLine,
        replacement: `${optPrefix}${
          isElementaryAudience || wantsPlainLanguage
            ? `Combines each key step together (${joined})`
            : `Integrates each stated condition concurrently (${joined})`
        }${hasInlineStar ? ' *' : ''}`,
      };
    }
    const refText = otherOpts[0]?.text?.replace(/[.]+$/, '') || 'the stated variable';
    return {
      quote: anchorLine,
      replacement: `${optPrefix}${
        isElementaryAudience
          ? `Changes even when there is no heating, cooling, or change in conditions`
          : wantsConcise
            ? `Reverses the stated relationship for ${refText.charAt(0).toLowerCase()}${refText.slice(1)}`
            : `Applies the opposite relationship to ${refText.charAt(0).toLowerCase()}${refText.slice(1)}`
      }`,
    };
  }

  if ((checkId === 'IWF-03' || checkId === 'P5') && /\bnone\s+of\s+the\s+above\b/i.test(anchorLine)) {
    const optPrefix = anchorLine.match(optPrefixExtractRe)?.[0] || '- D. ';
    const hasInlineStar = /\*\s*$/.test(anchorLine);
    const notaLet =
      anchorLine.match(/(?:\(([A-Ea-e])\)|([A-Ea-e])[.:)])/)?.slice(1).find(Boolean)?.toUpperCase() ||
      'D';
    const isNotaKey = hasInlineStar || (Boolean(explicitKeyLetter) && explicitKeyLetter === notaLet);
    const otherOpts = parsedOpts.filter((o) => !/\bnone\s+of\s+the\s+above\b/i.test(o.text));
    if (isNotaKey) {
      return {
        quote: anchorLine,
        replacement: `${optPrefix}${
          isElementaryAudience || wantsPlainLanguage
            ? 'Applies the main rule directly to the clue given in the scenario'
            : 'Applies the target rule directly to the stated scenario constraints'
        }${hasInlineStar ? ' *' : ''}`,
      };
    }
    const refText = otherOpts[0]?.text?.replace(/[.]+$/, '') || '';
    return {
      quote: anchorLine,
      replacement: `${optPrefix}${
        refText
          ? `Applies the opposite relationship to ${refText.charAt(0).toLowerCase()}${refText.slice(1)}`
          : 'Confuses the target mechanism with an unrelated surface feature in the prompt'
      }`,
    };
  }

  if (checkId === 'IWF-04' && optPrefixExtractRe.test(anchorLine)) {
    const optPrefix = anchorLine.match(optPrefixExtractRe)?.[0] || '- C. ';
    const hasInlineStar = /\*\s*$/.test(anchorLine);
    const body = anchorLine
      .replace(optPrefixExtractRe, '')
      .replace(/\s*\*\s*$/, '')
      .replace(/\s*(?:,\s*which\b|\s+because\b|\s+so\s+that\b|\s+in\s+order\s+to\b|\s*\([^)]+\)|—).*$/i, '')
      .trim();
    const words = body.split(/\s+/);
    const conciseBody = words.length > 9 ? words.slice(0, 8).join(' ') : body;
    return {
      quote: anchorLine,
      replacement: `${optPrefix}${conciseBody}${hasInlineStar ? ' *' : ''}`,
    };
  }

  if (checkId === 'CATA-02' && anchorLine && !/select\s+all\s+that\s+apply/i.test(anchorLine)) {
    if (/^\s*\|\s*Stem\s*\|/i.test(anchorLine)) {
      return {
        quote: anchorLine,
        replacement: anchorLine.replace(/\s*\|\s*$/, ' (Select all that apply.) |'),
      };
    }
    return {
      quote: anchorLine,
      replacement: `${anchorLine} *(Select all that apply.)*`,
    };
  }

  if (checkId === 'NUM-02' && anchorLine) {
    if (/^\s*Answer:/i.test(anchorLine)) {
      return {
        quote: anchorLine,
        replacement: `${anchorLine.trim()} (Prompt: "Round final answer to 1–2 decimal places"; Grading tolerance: ±2%)`,
      };
    }
    return {
      quote: anchorLine,
      replacement: `${anchorLine} *(Round your final answer to 1–2 decimal places; accepted tolerance ±2%.)*`,
    };
  }

  if (checkId === 'ORD-04' && anchorLine) {
    const gradingLine = nonEmptyLines.find((l) => /^\s*(?:Grading|Scoring):/i.test(l));
    const targetAnchor = gradingLine ? gradingLine.trim() : anchorLine;
    const ordRule = isElementaryAudience || wantsPlainLanguage
      ? 'Grading: Partial credit (+1 pt for each step pair placed in the right relative order; keyboard/dropdown rank controls included).'
      : wantsConcise
        ? 'Grading: Pairwise relative-order partial credit (+1 pt per ordered pair; keyboard/dropdown rank controls).'
        : 'Grading: Pairwise relative-order partial credit (+1 pt per accurately ordered adjacent pair). Provide keyboard/dropdown rank controls alongside drag-and-drop.';
    return {
      quote: targetAnchor,
      replacement: /^\s*(?:Grading|Scoring):/i.test(targetAnchor)
        ? ordRule
        : `${targetAnchor}\n${ordRule}`,
    };
  }

  if (checkId === 'ORD-05' && anchorLine) {
    const stepBlockMatch = String(docMarkdown || '')
      .match(/(?:^(?:\d+[.)]|[-*•])\s+[^\n]+(?:\n|$))+/m)?.[0]
      ?.trim();
    const targetBlock = /^(?:\d+[.)]|[-*•])\s+/.test(anchorLine)
      ? anchorLine
      : stepBlockMatch || anchorLine;
    let cleaned = targetBlock
      .split('\n')
      .map((line) =>
        line
          .replace(
            /^(\s*(?:\d+[.)]|[-*•])\s+)(?:First|Second|Third|Next|Then|Finally|Lastly),\s*([a-zA-Z])?/i,
            (_m, prefix, ch) => `${prefix}${ch ? ch.toUpperCase() : ''}`,
          )
          .replace(/\bDrag\s+cards\s+with\s+mouse\b/gi, 'Order the steps using drag-and-drop or keyboard rank menus'),
      )
      .join('\n');
    if (cleaned === targetBlock && /\bDrag\s+cards\s+with\s+mouse\b/i.test(docMarkdown)) {
      const dragLine = nonEmptyLines.find((l) => /\bDrag\s+cards\s+with\s+mouse\b/i.test(l));
      if (dragLine) {
        return {
          quote: dragLine.trim(),
          replacement: dragLine
            .trim()
            .replace(
              /\bDrag\s+cards\s+with\s+mouse\b/gi,
              'Order the steps using drag-and-drop or keyboard/dropdown rank controls',
            ),
        };
      }
    }
    if (cleaned === targetBlock) {
      cleaned = `${targetBlock.replace(/[.]+$/, '')} *(Order steps using drag-and-drop or keyboard rank menus; zero leading sequence-transition cues.)*`;
    }
    return { quote: targetBlock, replacement: cleaned };
  }

  // 2c. Lesson & Module Instruction, Alignment, Practice & Media checks (A2, A3, A4, I1, I2, I4, P1, P2, P3, C4, C5, M1)
  if ((checkId === 'A2' || checkId === 'A3') && anchorLine) {
    const firstLoLine = String(linkedLoMarkdown || docMarkdown || '')
      .split('\n')
      .find((l) => /\bLO[-_\s]?\d+\b/i.test(l));
    const cleanTopic = firstLoLine
      ? firstLoLine
          .replace(/^[-*•\s]+/, '')
          .replace(/\*{0,2}LO[-_\s]?\d+[a-z]?:?\*{0,2}\s*/i, '')
          .replace(/[.]+$/, '')
          .trim()
      : 'the core principle from this section';
    const lastContentLine = nonEmptyLines[nonEmptyLines.length - 1]?.trim() || anchorLine;
    const practiceBlock = isElementaryAudience
      ? `## Quick Check (LO1)\nTry this! Which choice best shows how to ${cleanTopic.charAt(0).toLowerCase()}${cleanTopic.slice(1)}?\n- A. Use the clue from the lesson example to explain what happens and why *\n- B. Guess without checking the lesson clue\nFeedback: **A (Right!):** Uses the lesson clue to explain why the change happens. **B (Not quite):** Check the clue in the example above before choosing.`
      : wantsConcise
        ? `## Check Your Understanding (LO1)\nApply this section's rule: which action best demonstrates how to ${cleanTopic.charAt(0).toLowerCase()}${cleanTopic.slice(1)}?\n- A. Identify the governing condition in the scenario and justify the resulting outcome *\n- B. Apply the rule without checking boundary conditions\nFeedback: **A (Correct):** Verifies the governing condition before concluding. **B (Incorrect):** Skips the required boundary condition check.`
        : `## Check Your Understanding (LO1)\n*Commit to your prediction before reading the feedback.*\nWhich approach accurately applies this section's principle to ${cleanTopic.charAt(0).toLowerCase()}${cleanTopic.slice(1)}?\n- A. Verify the governing conditions in the scenario first and explain how they determine the outcome *\n- B. Rely on surface keywords without checking the underlying conditions\nFeedback: **A (Correct):** Checking the governing conditions directly connects scenario evidence to the target mechanism. **B (Incorrect):** Surface keywords can mislead when boundary conditions change.`;
    if (/^Practice\s+Prompt\s*\(Recall\s+Only\):/i.test(anchorLine)) {
      return {
        quote: anchorLine,
        replacement:
          'Practice Prompt (Application & Diagnosis): Given a concrete scenario trace, identify which governing condition holds and justify your conclusion using specific evidence from the prompt.',
      };
    }
    return {
      quote: lastContentLine,
      replacement: `${lastContentLine}\n\n${practiceBlock}`,
    };
  }

  if (checkId === 'A4' && anchorLine) {
    return {
      quote: anchorLine,
      replacement: isElementaryAudience || wantsPlainLanguage
        ? 'Complete this step on your own using the lesson checklist, without external AI tools.'
        : 'Evaluate the scenario independently without external AI assistance so performance matches the unaided Learning Objective condition.',
    };
  }

  if (checkId === 'I1' && anchorLine) {
    if (typeof extraContext?.currentReplacement === 'string' && extraContext.currentReplacement.trim()) {
      const base = extraContext.currentReplacement.trim();
      let steered = base;
      if (isElementaryAudience || wantsPlainLanguage) {
        steered = base
          .replace(/\(Subgoal\s*[—\-–]\s*([^)]+)\)/gi, '($1)')
          .replace(/\bgoverning preconditions\b/gi, 'key starting clues');
        if (steered === base) steered = `${base.replace(/[.]+$/, '')} (verified step-by-step in plain language).`;
      } else if (wantsConcise) {
        steered = base.replace(/\s*\([^)]{20,}\)/g, '');
        if (steered === base) steered = `${base.replace(/[.]+$/, '')} (verified).`;
      }
      return {
        quote: anchorLine,
        replacement: steered,
      };
    }
    return {
      quote: anchorLine,
      replacement:
        '- **Corrected Worked Step:** Distinguish procedural **Skills** (executing step-by-step rules across variable inputs) from conceptual **Principles** (explaining causal or relational mechanisms across a system).',
    };
  }

  if (checkId === 'I2' && anchorLine) {
    const formulaTail = anchorLine
      .replace(/^Memorize\s+the\s+formula\s*:?\s*/i, '')
      .replace(/[.]+$/, '')
      .trim();
    const formulaRef = formulaTail && formulaTail.length < 90 ? ` (${formulaTail})` : '';
    return {
      quote: anchorLine,
      replacement: isElementaryAudience
        ? `**When to Use This Rule:** **IF** you spot the clue in the problem${formulaRef}, **THEN** follow each step in order so you can explain *why* the answer makes sense.`
        : wantsConcise
          ? `**IF** the scenario satisfies the governing assumptions${formulaRef}, **THEN** apply the relationship step-by-step and verify units rather than memorizing the formula by rote.`
          : wantsPlainLanguage
            ? `**When & Why This Works:** **IF** a problem gives you known starting values${formulaRef}, **THEN** combine all matching cases in the denominator step-by-step so base rates and boundary conditions are never overlooked.`
            : `**IF** a scenario satisfies the governing preconditions${formulaRef}, **THEN** apply the relationship by normalizing across all relevant cases (true + false detections) so underlying base rates and causal assumptions remain explicit.`,
    };
  }

  if (checkId === 'I4' && anchorLine) {
    return {
      quote: anchorLine,
      replacement: isElementaryAudience || wantsPlainLanguage
        ? '**Worked Step-by-Step Breakdown:** (1) List the known values from the prompt; (2) Substitute them into the rule one step at a time; (3) Check that the final units and sign make sense.'
        : '**Explicit Subgoal Breakdown:** (1) Identify the governing quantities and units in the prompt; (2) Substitute into the intermediate relation explicitly; (3) Verify boundary conditions before interpreting the result.',
    };
  }

  if (checkId === 'P1' && anchorLine) {
    return {
      quote: anchorLine,
      replacement: isElementaryAudience || wantsPlainLanguage
        ? 'Write a 1–2 sentence prediction explaining what will happen next and which clue in the scenario tells you why.'
        : 'Predict the outcome for this scenario and justify in 1–2 sentences which governing condition drives the result before inspecting the worked solution.',
    };
  }

  if (checkId === 'P2' && anchorLine) {
    return {
      quote: anchorLine,
      replacement: isElementaryAudience
        ? '*Pick your own answer first, then open the explanation to check your thinking!*'
        : wantsConcise
          ? '*Commit to an answer below before revealing worked feedback.*'
          : '*Commit to one prediction below before revealing the step-by-step worked feedback.*',
    };
  }

  if (checkId === 'P3' && anchorLine) {
    return {
      quote: anchorLine,
      replacement: isElementaryAudience || wantsPlainLanguage
        ? 'Hint 1: Re-read the key clue in the question and ask which step happens first before narrowing down the choices.'
        : 'Hint 1: Identify the governing constraint in the stem and test how changing that variable affects the outcome before eliminating distractors.',
    };
  }

  if (checkId === 'C4' && anchorLine) {
    return {
      quote: anchorLine,
      replacement: wantsConcise
        ? 'Sequence Roadmap: Introduce foundational concepts and worked examples first before multi-step application.'
        : 'Module Sequence Roadmap: Introduce foundational definitions and a worked example in Section 1 first, then apply them to multi-step practice in Section 2.',
    };
  }

  if (checkId === 'C5' && anchorLine) {
    return {
      quote: anchorLine,
      replacement:
        'Inline Stimulus Data: Group A = 18/20 (90% accuracy) vs. Group B = 12/20 (60% accuracy) — all required reference values are provided directly above.',
    };
  }

  if (checkId === 'M1' && anchorLine) {
    if (/bottom\s+of\s+the\s+appendix/i.test(anchorLine)) {
      return {
        quote: anchorLine,
        replacement: anchorLine.replace(
          /\s*at\s+the\s+bottom\s+of\s+the\s+appendix\.?/i,
          ' directly beside this explanation (with synchronized closed captions & inline transcript).',
        ),
      };
    }
    return {
      quote: anchorLine,
      replacement: `${anchorLine.replace(/[.]+$/, '')} (placed directly beside the corresponding diagram with synchronized closed captions & inline transcript).`,
    };
  }

  // 3. Learning Objective checks (O1..O6) — preserve single LO prefix & ensure observable Bloom verb!
  if (/^O[1-6]$/.test(checkId) && anchorLine) {
    const prefixMatch = anchorLine.match(
      /^(\s*(?:[-*•]|\d+[.)])?\s*(?:\*{0,2}(?:LO[-_\s]?\d+(?:[a-z]|\.\d+)?|Objective\s+\d+(?:[a-z]|\.\d+)?)(?:\s*\([^)]*\))?[.:]?\*{0,2}\s*)?)(.*)$/i,
    );
    const rawPrefix = prefixMatch ? prefixMatch[1] : '';
    let body = (prefixMatch ? prefixMatch[2] : anchorLine).trim();

    body = body.replace(
      /^(?:(?:instructors?|teachers?|(?:staff\s+)?trainers?|facilitators?)\s+will\s+(?:cover|teach|introduce|present|show|review|demonstrate|explain)(?:\s+how\s+to)?|this\s+(?:course|module|lesson|workshop|training)\s+(?:covers?|introduces?|teaches?|explores?)(?:\s+how\s+to)?|learners?\s+will\s+be\s+able\s+to)\s+/i,
      '',
    );

    // O4: Rewrite passive activity/completion tasks into observable learner capabilities (P1-2)
    body = body
      .replace(
        /^(?:attend|participate\s+in|sit\s+through)\s+(?:the\s+|a\s+)?(?:[\w-]+\s+){0,4}?(?:webinar|lecture|session|workshop|seminar|training|class)(?:\s+(?:on|about|covering)\s+|\s+and\s+(?:learn|discuss|review)\s+)?/i,
        'Apply and evaluate ',
      )
      .replace(
        /^watch\s+(?:the\s+|a\s+)?(?:[\w-]+\s+){0,3}?video(?:\s+(?:on|about|covering)\s+)?/i,
        'Explain and apply ',
      )
      .replace(
        /^complete\s+(?:the\s+|a\s+)?(?:[\w-]+\s+){0,3}?worksheet(?:\s+(?:on|about|covering|for)\s+)?/i,
        'Solve and justify problems on ',
      )
      .replace(
        /^click\s+(?:through\s+)?(?:the\s+|a\s+)?(?:[\w-]+\s+){0,3}?(?:slides?|module|tutorial)(?:\s+(?:on|about|covering)\s+)?/i,
        'Identify and apply key principles of ',
      );

    // O6: Strip incidental delivery tools / slide-deck counts while preserving domain capability (P1-2)
    if (
      checkId === 'O6' ||
      /\b(?:in\s+PowerPoint|using\s+Canvas\s+discussion|\d+-slide\s+deck)\b/i.test(body)
    ) {
      body = body
        .replace(
          /\b(?:create|build|design|make|prepare)\s+(?:a\s+)?\d+-slide\s+(?:PowerPoint\s+)?deck(?:\s+in\s+PowerPoint)?\s+(?:summarizing|explaining|comparing|analyzing|evaluating|presenting|on)\s+/i,
          (m) => {
            if (/comparing/i.test(m)) return 'Compare and justify ';
            if (/analyzing/i.test(m)) return 'Analyze and explain ';
            if (/evaluating/i.test(m)) return 'Evaluate and justify ';
            return 'Summarize and explain ';
          },
        )
        .replace(/\s*\b(?:a\s+)?\d+-slide\s+(?:PowerPoint\s+)?deck\b/gi, ' a structured summary')
        .replace(/\s*\bin\s+PowerPoint\b/gi, '')
        .replace(
          /\s*\busing\s+Canvas\s+discussion(?:\s+boards?)?\b/gi,
          ' using evidence from the scenario',
        )
        .replace(/\s{2,}/g, ' ')
        .trim();
    }

    const targetVerb = isElementaryAudience
      ? 'identify and explain'
      : wantsPlainLanguage
        ? 'identify and apply'
        : wantsConcise
          ? 'evaluate'
          : 'analyze and justify';
    body = body.replace(
      /\b(?:understand|know\s+about|know|learn\s+about|appreciate|be\s+familiar\s+with)\b/gi,
      targetVerb,
    );

    if (/^(?:how|why|whether|what|when|where)\b/i.test(body)) {
      const leadVerb = isElementaryAudience
        ? 'Identify and explain'
        : wantsPlainLanguage
          ? 'Explain and apply'
          : wantsConcise
            ? 'Explain'
            : 'Explain and analyze';
      body = `${leadVerb} ${body.charAt(0).toLowerCase()}${body.slice(1)}`;
    } else if (
      /^(?:the|a|an|basic|core|key|principles?\s+of|fundamentals?\s+of|concepts?\s+of|overview\s+of)\b/i.test(
        body,
      )
    ) {
      const leadVerb = isElementaryAudience
        ? 'Identify and explain'
        : wantsPlainLanguage
          ? 'Identify and apply'
          : 'Analyze and apply';
      body = `${leadVerb} ${body.charAt(0).toLowerCase()}${body.slice(1)}`;
    }

    // Mask parenthetical (...) spans before checking/splitting compound O3 clauses (P0-1)
    const parenTokens = [];
    const maskedBody = body.replace(/[.]+$/, '').replace(/\([^)]*\)/g, (m) => {
      const tok = `__PAREN_${parenTokens.length}__`;
      parenTokens.push(m);
      return tok;
    });
    const verbOutsideParensCount = (
      maskedBody.match(
        /\b(?:build|diagnose|write|rewrite|design|implement|evaluate|compute|calculate|convert|simplify|classify|construct|justify|audit|configure|spot|redact|verify|analyze|analyse|compare|identify|explain|trace|debug|solve|prioritize|titrate)\b/gi,
      ) || []
    ).length;

    const clauses = maskedBody
      .split(
        /,\s*(?:and\s+)?|\s+and\s+(?=(?:design|write|rewrite|create|build|audit|configure|spot|redact|verify|diagnose|evaluate|implement|compute|calculate|identify|measure|graph|convert|simplify|classify|construct|justify|analyze|compare|explain|trace|debug|solve)\b)/i,
      )
      .map((c) =>
        c
          .replace(/__PAREN_(\d+)__/g, (_m, idx) => parenTokens[Number(idx)] || '')
          .trim(),
      )
      .filter((c) => c.length > 3);

    if (
      clauses.length >= 3 &&
      (checkId === 'O3' ? verbOutsideParensCount >= 2 : verbOutsideParensCount >= 3)
    ) {
      const numberedPrefix = rawPrefix.match(/^(\s*)(\d+)([.)])\s+/);
      const baseTagMatch = rawPrefix.match(/\b(LO[-_\s]?\d+|Objective\s+\d+)\b/i);
      const baseTag = baseTagMatch
        ? baseTagMatch[1]
        : numberedPrefix
          ? `LO${numberedPrefix[2]}`
          : 'LO1';
      const hasLeadingBullet = /^\s*[-*•]\s+/.test(rawPrefix);
      const splitLines = clauses.map((cl, ci) => {
        const capClause = cl.charAt(0).toUpperCase() + cl.slice(1);
        const suffix = String.fromCharCode(97 + ci);
        if (numberedPrefix) {
          const indent = numberedPrefix[1] || '';
          const num = Number(numberedPrefix[2]) + ci;
          const punc = numberedPrefix[3];
          return `${indent}${num}${punc} **${baseTag}${suffix}:** ${capClause}.`;
        }
        const bullet = ci === 0 ? (hasLeadingBullet ? '- ' : '') : '- ';
        return `${bullet}**${baseTag}${suffix}:** ${capClause}.`;
      });
      return { quote: anchorLine, replacement: splitLines.join('\n') };
    }

    if (wantsConcise) {
      body = body.replace(/\s+(?:in\s+order\s+to|across\s+diverse|using\s+multiple)\b.*$/i, '');
    }
    if (body.length > 0) {
      body = `${body.charAt(0).toUpperCase()}${body.slice(1).replace(/[.]+$/, '')}.`;
      const effectivePrefix = rawPrefix || '- **LO:** ';
      let candidate = `${effectivePrefix}${body}`;
      if (candidate === anchorLine && steer) {
        if (isElementaryAudience || wantsPlainLanguage) {
          const simplerBody = body
            .replace(/^Diagnose\b/i, 'Identify and explain')
            .replace(/^Synthesize\b/i, 'Combine and explain')
            .replace(/^Evaluate\b/i, 'Check and compare')
            .replace(/\bheteroscedasticity\b/gi, 'uneven error spread (heteroscedasticity)');
          candidate =
            simplerBody !== body
              ? `${effectivePrefix}${simplerBody}`
              : `${effectivePrefix}${body.replace(/\.$/, '')} using clear, concrete examples.`;
        } else if (wantsConcise) {
          const words = body.replace(/\.$/, '').split(/\s+/);
          candidate =
            words.length > 6
              ? `${effectivePrefix}${words.slice(0, Math.max(5, words.length - 2)).join(' ')}.`
              : `${effectivePrefix}${body.replace(/\.$/, '')} concisely.`;
        }
      }
      if (candidate === anchorLine) {
        candidate =
          checkId === 'O5'
            ? `${effectivePrefix}Given a concrete scenario and explicit tool conditions, ${body.charAt(0).toLowerCase()}${body.slice(1)}`
            : `${effectivePrefix}${body.replace(/\.$/, '')} using observable evidence from the scenario.`;
      }
      return { quote: anchorLine, replacement: candidate };
    }
  }

  // Helper for active Steer transformations when refining an existing replacement
  const applySteerToCandidate = (baseText) => {
    const cleanBase = String(baseText || '').trim();
    if (!cleanBase || !steer) return cleanBase;
    if (isElementaryAudience || wantsPlainLanguage) {
      let simplified = cleanBase
        .replace(/\*\*Analytic Scoring Rubric:\*\*/gi, isElementaryAudience ? '**Scoring Checklist (2 pts):**' : '**Scoring Criteria (2 pts):**')
        .replace(/\(Subgoal\s*[—\-–]\s*([^)]+)\)/gi, '($1)')
        .replace(/\bgoverning preconditions\b/gi, 'key starting clues')
        .replace(/\bgoverning conditions\b/gi, 'main conditions')
        .replace(/\bgoverning principle\b/gi, 'core rule')
        .replace(/\bheteroscedasticity\b/gi, 'uneven error spread (heteroscedasticity)')
        .replace(/\bcausal\/analytic link\b/gi, 'clear reason why')
        .replace(/\bconcurrently\b/gi, 'together')
        .replace(/\bsubstantively\b/gi, 'clearly');
      if (simplified === cleanBase) {
        simplified = /^\|.*\|$/.test(cleanBase)
          ? cleanBase.replace(/\s*\|\s*$/, ' (stated in clear, everyday terms) |')
          : `${cleanBase.replace(/[.]+$/, '')} (in clear, everyday terms).`;
      }
      return simplified;
    }
    if (wantsConcise) {
      let tightened = cleanBase
        .replace(/\bin order to\b/gi, 'to')
        .replace(/\bdue to the fact that\b/gi, 'because')
        .replace(/\bstep-by-step worked\b/gi, 'worked')
        .replace(/\bdirectly satisfies the governing principle and problem conditions\b/gi, 'satisfies the prompt condition')
        .replace(/\s*\((?!Correct|Incorrect|Right|Not quite|LO\d|\d+\s*pt)[^)]{20,}\)/g, '');
      if (tightened === cleanBase) {
        const words = cleanBase.split(/\s+/);
        if (words.length > 12 && !/^\|/.test(cleanBase)) {
          const keepStar = /\*\s*$/.test(cleanBase) ? ' *' : '';
          tightened = `${words.slice(0, Math.max(8, words.length - 3)).join(' ').replace(/[.,;:]+$/, '')}.${keepStar}`;
        } else {
          tightened = `${cleanBase.replace(/[.]+$/, '')} (concise form).`;
        }
      }
      return tightened;
    }
    return cleanBase;
  };

  // If caller already has a concrete pre-computed replacement AND requested a Steer refinement, apply it cleanly before generic fallbacks!
  if (
    steer &&
    typeof extraContext?.currentReplacement === 'string' &&
    extraContext.currentReplacement.trim()
  ) {
    return {
      quote: anchorLine,
      replacement: applySteerToCandidate(extraContext.currentReplacement),
    };
  }

  // 3-set. Objective Set coherence (O7) & Prior Knowledge Bridge (PK-1)
  if (checkId === 'O7' && anchorLine) {
    const isHeading = /^#{1,4}\s+/.test(anchorLine);
    const o7Line = isElementaryAudience || wantsPlainLanguage
      ? '- **LO0 (Starting Step):** Identify the key parts in a simple example first before explaining multi-step changes (keeping module goals focused on 3–5 clear targets).'
      : '- **LO0 (Foundational):** Identify governing inputs and boundary assumptions first before executing multi-step analysis (consolidating overlapping objectives into 3–6 focal module LOs).';
    return {
      quote: anchorLine,
      replacement: isHeading ? `${anchorLine}\n${o7Line}` : o7Line,
    };
  }

  if (checkId === 'PK-1' && anchorLine) {
    const firstNonHeading = nonEmptyLines[0]?.trim() || anchorLine;
    const pkBlock = isElementaryAudience
      ? `## Quick Warm-Up (Prerequisite Refresher)\n- **Key Idea:** Review the everyday meaning of each clue word before starting.\n- **Mini Example:** Trace one simple example step-by-step.\n- **Quick Check:** Tell in one sentence what happens first.`
      : `## Prerequisite Refresher\n- **Core Concept:** Clarify foundational notation, units, and baseline assumptions required by this unit.\n- **Worked Micro-Example:** Walk through one 2-step substitution verifying starting conditions.\n- **Quick Self-Check:** Predict how changing one input parameter shifts the outcome before proceeding.`;
    return {
      quote: firstNonHeading,
      replacement: `${firstNonHeading}\n\n${pkBlock}`,
    };
  }

  // 3a. Short-text checks (TXT-01..05), Multi-Input checks (MI-01..04), Numeric checks (NUM-01..05), Ordering checks (ORD-01..03), CATA-02..04, OE-11
  if (checkId === 'TXT-03') {
    const ansLineInSlice = nonEmptyLines.find((l) => /^\s*Answer:/i.test(l));
    const effectiveAns = ansLineInSlice ? ansLineInSlice.trim() : anchorLine;
    const rawTerm =
      effectiveAns
        .replace(/^\s*Answer:\s*/i, '')
        .replace(/\s*\(.*$/, '')
        .trim() || 'target term';
    if (/^\s*Answer:/i.test(effectiveAns)) {
      return {
        quote: effectiveAns,
        replacement: `${effectiveAns} (Accepted variants: ${rawTerm.toLowerCase()}, ${rawTerm.toUpperCase()} — case-insensitive & minor inflection/hyphen variants)`,
      };
    }
    return {
      quote: effectiveAns,
      replacement: `${effectiveAns}\nAccepted variants: case-insensitive, standard abbreviations, and singular/plural inflections.`,
    };
  }

  if (/^TXT-0[1245]$/.test(checkId) && anchorLine) {
    if (checkId === 'TXT-01') {
      return {
        quote: anchorLine,
        replacement: `${anchorLine.replace(/[?:.]*$/, '')}: enter the single canonical 1–2 word term defined by this condition: ________.`,
      };
    }
    if (checkId === 'TXT-02') {
      const cleanedBlank = anchorLine.replace(/_{2,}/g, '').replace(/\s{2,}/g, ' ').replace(/[.?!]+$/, '').trim();
      return {
        quote: anchorLine,
        replacement: `${cleanedBlank || 'The process that directly satisfies the stated condition'} is called ________.`,
      };
    }
    if (checkId === 'TXT-04') {
      const neutralBlank = anchorLine
        .replace(/\ban\s+_{2,}/gi, 'a(n) ________')
        .replace(/\ba\s+_{2,}/gi, 'a(n) ________')
        .replace(/_{2,}/g, '________');
      return {
        quote: anchorLine,
        replacement:
          neutralBlank !== anchorLine
            ? neutralBlank
            : `${anchorLine.replace(/[.]+$/, '')} — enter a(n) ________ (uniform blank length; zero article cues).`,
      };
    }
    return {
      quote: anchorLine,
      replacement: `${anchorLine}\nGrading: Trim leading/trailing whitespace and punctuation, and accept minor 1-character typographical variants that preserve the target term.`,
    };
  }

  if (checkId === 'MI-04') {
    const gradingLine = nonEmptyLines.find((l) => /^\s*(?:Grading|Scoring):/i.test(l));
    const targetAnchor = gradingLine ? gradingLine.trim() : anchorLine;
    const partialLine =
      'Grading: Independent per-part partial credit (+1/k per accurately matched or selected part).';
    return {
      quote: targetAnchor,
      replacement: /^\s*(?:Grading|Scoring):/i.test(targetAnchor)
        ? partialLine
        : `${targetAnchor}\n${partialLine}`,
    };
  }

  if (/^MI-0[1-3]$/.test(checkId) && anchorLine) {
    const miMap = {
      'MI-01': `${anchorLine}\n*Use the shared scenario context above to evaluate each labeled part independently:*`,
      'MI-02': `${anchorLine}\n- **Additional Foil Option:** Plausible near-miss choice included so the final part cannot be solved by process of elimination alone.`,
      'MI-03': `${anchorLine}\n- **Part 1 (Primary Case):** [Select matching response] · **Part 2 (Contrast Case):** [Select matching response] *(keyboard-accessible menus)*`,
    };
    return { quote: anchorLine, replacement: miMap[checkId] };
  }

  if (/^NUM-0[1345]$/.test(checkId) && anchorLine) {
    const numMap = {
      'NUM-01': `${anchorLine.replace(/[.]+$/, '')} *(State your numerical answer in the specified units and round to 2 decimal places.)*`,
      'NUM-03': `${anchorLine}\n*Given parameters:* Baseline = 15.0 units, Rate = 4.0 units/step (chosen so inverse or omitted operations yield distinct diagnostic values).`,
      'NUM-04': `${anchorLine}\nGrading: Accept equivalent decimal and percentage forms within ±2% numerical tolerance.`,
      'NUM-05': `${anchorLine}\nGrading: Award carry-forward method credit on downstream parts when the learner's Step 1 value is substituted accurately.`,
    };
    return { quote: anchorLine, replacement: numMap[checkId] };
  }

  if (/^ORD-0[1-3]$/.test(checkId) && anchorLine) {
    const ordMap = {
      'ORD-01': `${anchorLine.replace(/[.:]*$/, '')} — arrange the steps in strict precondition-to-outcome execution order (1 = earliest prerequisite, 4 = final verification):`,
      'ORD-02': `${anchorLine}\n1. Verify initial preconditions and inputs\n2. Execute primary transformation\n3. Check boundary constraints\n4. Record verified output`,
      'ORD-03': `${anchorLine} *(Each step establishes a required input precondition for the next step so one unambiguous sequence holds.)*`,
    };
    return { quote: anchorLine, replacement: ordMap[checkId] };
  }

  if (/^CATA-0[2-4]$/.test(checkId) && anchorLine) {
    if (checkId === 'CATA-02') {
      return {
        quote: anchorLine,
        replacement: `${anchorLine.replace(/[.]+$/, '')} *(Select all statements that independently apply; partial credit awarded per option.)*`,
      };
    }
    if (checkId === 'CATA-03') {
      return {
        quote: anchorLine,
        replacement: `${anchorLine.replace(/[.]+$/, '')} *(Evaluate each option independently against the stem criterion—no mutually exclusive opposite trap pairs.)*`,
      };
    }
    return {
      quote: anchorLine,
      replacement: `${anchorLine}\nGrading: Independent per-option partial credit (+1/k per accurately evaluated statement rather than all-or-nothing scoring).`,
    };
  }

  if (checkId === 'OE-11' && anchorLine) {
    const scopeCue = isElementaryAudience || wantsPlainLanguage
      ? '*(Write 1–2 complete sentences using at least one clue from the question.)*'
      : '*(Expected response scope: 2–3 complete sentences citing at least one concrete piece of evidence from the prompt.)*';
    return {
      quote: anchorLine,
      replacement: `${anchorLine} ${scopeCue}`,
    };
  }

  // 3a-iwf. Remaining SAQUET Item-Writing Flaws (IWF-01..IWF-19) — concrete stem/option rewrites!
  if (/^IWF-(?:0[1-9]|1[0-9])$/.test(checkId) && anchorLine) {
    const optPfx = anchorLine.match(optPrefixExtractRe)?.[0] || '';
    const hasStar = /\*\s*$/.test(anchorLine);
    const starSuffix = hasStar ? ' *' : '';
    const cleanOptText = anchorLine
      .replace(optPrefixExtractRe, '')
      .replace(/\s*\*\s*$/, '')
      .trim();

    if (checkId === 'IWF-01') {
      return {
        quote: anchorLine,
        replacement: `${anchorLine.replace(/[.:?]*$/, '')}: Which option best explains the outcome under these conditions?`,
      };
    }
    if (checkId === 'IWF-02') {
      const emphasized = anchorLine
        .replace(/\bnot\b/gi, '**NOT**')
        .replace(/\bexcept\b/gi, '**EXCEPT**');
      return {
        quote: anchorLine,
        replacement:
          emphasized !== anchorLine
            ? emphasized
            : `Which option accurately satisfies the target condition stated in the scenario?`,
      };
    }
    if (checkId === 'IWF-03' || checkId === 'IWF-09') {
      const pfx = optPfx || '- D. ';
      return {
        quote: anchorLine,
        replacement: `${pfx}Reverses the governing relationship between the stated input condition and expected outcome${starSuffix}`,
      };
    }
    if (checkId === 'IWF-04' || checkId === 'IWF-07' || checkId === 'IWF-08' || checkId === 'IWF-12') {
      const pfx = optPfx || '- B. ';
      const words = cleanOptText.split(/\s+/).filter(Boolean);
      const balanced =
        words.length > 10
          ? words.slice(0, 9).join(' ').replace(/[.,;:]+$/, '')
          : `${cleanOptText.replace(/[.]+$/, '')} under the stated scenario constraints`;
      return {
        quote: anchorLine,
        replacement: `${pfx}${balanced}${starSuffix}`,
      };
    }
    if (checkId === 'IWF-05' || checkId === 'IWF-06') {
      const deCued = anchorLine
        .replace(/\b(a|an)\s*$/i, 'a(n)')
        .replace(/\ban\s+(?=[^aeiouAEIOU\s])/g, 'a ');
      return {
        quote: anchorLine,
        replacement:
          deCued !== anchorLine
            ? deCued
            : `${optPfx || ''}${cleanOptText.replace(/[.]+$/, '')} (phrased with parallel article & non-repeating terminology)${starSuffix}`,
      };
    }
    if (checkId === 'IWF-10') {
      const deAbs = anchorLine.replace(
        /\b(?:always|never|completely|exclusively|impossible)\b/gi,
        'consistently under the stated boundary conditions',
      );
      return {
        quote: anchorLine,
        replacement:
          deAbs !== anchorLine
            ? deAbs
            : `${optPfx || '- B. '}Applies only when the boundary condition in the stem is omitted${starSuffix}`,
      };
    }
    if (checkId === 'IWF-11') {
      const deVague = anchorLine.replace(
        /\b(?:often|sometimes|usually|rarely|occasionally|frequently)\b/gi,
        'in more than 80% of observed trials',
      );
      return {
        quote: anchorLine,
        replacement:
          deVague !== anchorLine
            ? deVague
            : `${optPfx || '- B. '}Occurs in more than 80% of trials under the specified condition${starSuffix}`,
      };
    }
    if (checkId === 'IWF-13' || checkId === 'IWF-14') {
      return {
        quote: anchorLine,
        replacement: `${optPfx || '- B. '}10–19 units (mutually exclusive intervals ordered monotonically)${starSuffix}`,
      };
    }
    if (checkId === 'IWF-15') {
      return {
        quote: anchorLine,
        replacement: `${optPfx || '- D. '}Satisfies both the primary boundary condition and the target mechanism directly${starSuffix}`,
      };
    }
    if (checkId === 'IWF-16' || checkId === 'IWF-17' || checkId === 'IWF-19') {
      return {
        quote: anchorLine,
        replacement: `${cleanOptText.replace(/[.?!]+$/, '')} — evaluate this single, self-contained claim using only the data given in this item.`,
      };
    }
    // IWF-18 (Verified single unambiguous answer key)
    return {
      quote: anchorLine,
      replacement: optPfx
        ? `${optPfx}${cleanOptText} *`
        : `${anchorLine}\nAnswer: A (verified against the governing stem condition)`,
    };
  }

  // 3a-set. Assessment Set & Accuracy/Clarity checks (S1..S5, A1, A5, I3, P5, C1..C3, M2)
  if (checkId === 'S1' && anchorLine) {
    const purposeLine = /\b(?:high-stakes|secure|credentialing)\b/i.test(goalsDirective)
      ? 'Purpose: Summative proctored mastery assessment.'
      : /\bcheckpoint\b/i.test(goalsDirective)
        ? 'Purpose: Graded end-of-module checkpoint quiz.'
        : 'Purpose: Low-stakes formative practice quiz with diagnostic feedback.';
    if (/^#{1,3}\s+Learning\s+Objectives\b/i.test(anchorLine)) {
      return {
        quote: anchorLine,
        replacement: `${purposeLine}\n\n${anchorLine}`,
      };
    }
    return {
      quote: anchorLine,
      replacement: `${anchorLine}\n\n${purposeLine}`,
    };
  }

  if (checkId === 'S2' && anchorLine) {
    const omittedLoMatch = anchorLine.match(/\b(LO[-_\s]?\d+[a-z]?)\b/i);
    const targetLoTag = omittedLoMatch
      ? omittedLoMatch[1].replace(/\s+/g, '').toUpperCase()
      : 'LO2';
    const loSourceLines = String(linkedLoMarkdown || docMarkdown || '').split('\n');
    const matchedLoLine = loSourceLines.find((l) =>
      new RegExp(`\\b${targetLoTag}\\b`, 'i').test(l),
    );
    const cleanLoClaim = matchedLoLine
      ? matchedLoLine
          .replace(/^[-*•\d.)\s]+/, '')
          .replace(/\*{0,2}LO[-_\s]?\d+[a-z]?:?\*{0,2}\s*/i, '')
          .replace(/[.]+$/, '')
          .trim()
      : `the target capability specified in ${targetLoTag}`;
    const existingQCount = (
      String(docMarkdown || '').match(/^(?:#{2,4}\s*|\*\*\s*)?(?:Question|Item|Problem|Q)\s*\d+\b/gim) ||
      []
    ).length;
    const nextQNum = existingQCount + 1;
    const draftedItem = [
      `### Question ${nextQNum} (${targetLoTag})`,
      `Given a scenario testing how learners ${cleanLoClaim.charAt(0).toLowerCase()}${cleanLoClaim.slice(1)}, which action best satisfies all governing conditions?`,
      `- A. Verify the governing conditions in the scenario and justify the conclusion with specific evidence *`,
      `- B. Rely on surface keywords without checking the underlying boundary conditions`,
      `- C. Reverse the governing relationship between the input condition and outcome`,
      `Feedback: **A (Correct):** Directly verifies the governing conditions for ${targetLoTag} using scenario evidence. **B (Incorrect):** Surface cues fail when boundary conditions shift. **C (Incorrect):** Reverses the target relationship.`,
    ].join('\n');
    const isScopeOmissionNote = /^Scope\s+Note:[^\n]*omitted/i.test(anchorLine);
    const isQuizSectionHeading =
      !isScopeOmissionNote &&
      /^#{1,4}\s*(?:Checkpoint|Module|Practice|Summative|Assessment|Quiz)\b/i.test(anchorLine);
    const effectiveS2Quote = isQuizSectionHeading
      ? nonEmptyLines[nonEmptyLines.length - 1]?.trim() || anchorLine
      : anchorLine;
    return {
      quote: effectiveS2Quote,
      replacement: isScopeOmissionNote
        ? `Scope Note: Checkpoint quiz samples all stated Module LOs.\n\n${draftedItem}`
        : `${effectiveS2Quote}\n\n${draftedItem}`,
    };
  }

  if (checkId === 'S3' && anchorLine) {
    if (optPrefixExtractRe.test(anchorLine)) {
      const stripped = anchorLine.replace(/\s*\*\s*$/, '').trim();
      return {
        quote: anchorLine,
        replacement: /\*\s*$/.test(anchorLine) ? stripped : `${stripped} *`,
      };
    }
    return {
      quote: anchorLine,
      replacement: `${anchorLine}\nAnswer: Verified key aligned directly to the governing condition in the prompt.`,
    };
  }

  if (checkId === 'S4' && anchorLine) {
    return {
      quote: anchorLine,
      replacement: `${anchorLine.replace(/[.?]*$/, '')} (all required terms and context values are defined directly in this scenario without idiom or external-trivia assumptions).`,
    };
  }

  if (checkId === 'S5' && anchorLine) {
    return {
      quote: anchorLine,
      replacement: `${anchorLine}\nRetry & Form Policy: Parallel isomorphic item parameters are generated on retry attempts to assess conceptual transfer rather than answer memorization.`,
    };
  }

  if (checkId === 'A1' && anchorLine) {
    const firstLo = String(linkedLoMarkdown || '')
      .split('\n')
      .find((l) => /\bLO\s*\d|[-*]\s+\S/.test(l));
    const cleanLo = firstLo
      ? firstLo.replace(/^[-*•\s]+/, '').replace(/\*+/g, '').replace(/[.]+$/, '').trim()
      : 'LO1 target capability';
    return {
      quote: anchorLine,
      replacement: `${anchorLine.replace(/[.]+$/, '')} — directly targeting ${cleanLo}.`,
    };
  }

  if (checkId === 'A5' && anchorLine) {
    return {
      quote: anchorLine,
      replacement: `${anchorLine}\nGrading Alignment: 100% of graded points evaluate accuracy on the target domain capability rather than formatting mechanics or completion speed.`,
    };
  }

  if (checkId === 'I3' && anchorLine) {
    const workedEx = isElementaryAudience || wantsPlainLanguage
      ? `**Worked Example:**\n1. **Clue:** Spot the starting values in the prompt.\n2. **Step:** Apply the lesson rule one step at a time.\n3. **Check:** Confirm the answer matches what happens in the example.`
      : `**Worked Micro-Example:**\n1. **Setup:** Identify the known quantities and governing assumptions in the scenario.\n2. **Application:** Substitute step-by-step while tracking units.\n3. **Verification:** Confirm boundary conditions hold for the resulting output.`;
    return {
      quote: anchorLine,
      replacement: `${anchorLine}\n\n${workedEx}`,
    };
  }

  if (checkId === 'P5' && anchorLine) {
    if (optPrefixExtractRe.test(anchorLine)) {
      const pfx = anchorLine.match(optPrefixExtractRe)?.[0] || '- B. ';
      return {
        quote: anchorLine,
        replacement: `${pfx}Plausible misconception foil that omits a required boundary condition in the prompt`,
      };
    }
    return {
      quote: anchorLine,
      replacement: `${anchorLine}\nAnswer: Option A (verified inline practice key with diagnostic distractor contrast).`,
    };
  }

  // 3b. Question-to-LO explicit tagging & Clarity checks (C1, C2, C3)
  if (checkId === 'C1' && anchorLine) {
    if (/^\s*\|\s*LO\s*\|/i.test(anchorLine)) {
      return { quote: anchorLine, replacement: '| LO | LO1 |' };
    }
    if (
      /^(?:#{2,4}\s*)?(?:Q(?:uestion)?|Item|Problem|Prompt|Exercise)\s*\d+/i.test(anchorLine) &&
      !/\bLO[-_\s]?\d+\b/i.test(anchorLine)
    ) {
      return { quote: anchorLine, replacement: `${anchorLine} (LO1)` };
    }
    if (/\b(?:read\s+chapter|before\s+lab|syllabus|office\s+hours|due\s+by)\b/i.test(anchorLine)) {
      return {
        quote: anchorLine,
        replacement: `**Course Preparation Note (Separate from Learning Objectives):** ${anchorLine.replace(/^[-*•\s]+/, '')}`,
      };
    }
    return {
      quote: anchorLine,
      replacement: `${anchorLine} (LO1)`,
    };
  }

  if (checkId === 'C2' && anchorLine) {
    const clarified = anchorLine.replace(
      /\b(it|this|that|they)\b/i,
      'the target variable in the prompt',
    );
    return {
      quote: anchorLine,
      replacement:
        clarified !== anchorLine
          ? clarified
          : `${anchorLine.replace(/[.]+$/, '')} (using consistent, unambiguous domain terminology throughout).`,
    };
  }

  if (checkId === 'C3' && anchorLine) {
    const plain = anchorLine
      .replace(/\bin order to\b/gi, 'to')
      .replace(/\butilize\b/gi, 'use')
      .replace(/\bdemonstrate proficiency in\b/gi, 'apply');
    return {
      quote: anchorLine,
      replacement:
        plain !== anchorLine
          ? plain
          : `${anchorLine.replace(/[.]+$/, '')} — stated in clear, direct learner-facing prose.`,
    };
  }

  // 4. Accessibility alt-text, link-text & captions check (M2)
  if (checkId === 'M2' && anchorLine) {
    let fixedM2 = anchorLine;
    if (/!\[[^\]]*\]\([^)]+\)/.test(fixedM2)) {
      let idx = 0;
      fixedM2 = fixedM2.replace(/!\[\s*([^\]]*)\]\(([^)]+)\)/g, (full, alt, url) => {
        if (
          alt.trim() &&
          !/^(?:image[_a-z0-9.\-]*|img[_a-z0-9.\-]*|screenshot[_a-z0-9.\-]*|fig(?:ure)?[_0-9.\-]+|photo[_a-z0-9.\-]*)$/i.test(
            alt.trim(),
          ) &&
          !steer
        ) {
          return full;
        }
        idx += 1;
        const suffix = idx > 1 ? ` (Diagram ${idx})` : '';
        return isElementaryAudience || wantsPlainLanguage
          ? `![Diagram showing the main steps and labels explained in this section${suffix}](${url})`
          : `![Diagram illustrating the key variables, directional relationships, and comparison thresholds referenced in the surrounding section${suffix}](${url})`;
      });
    }
    if (/\[(?:click\s+here|here|link)\]\(([^)]+)\)/i.test(fixedM2)) {
      fixedM2 = fixedM2.replace(
        /(?:(?:to\s+(?:read|view|open|download|access)|for)\s+([^,.\n]+?),\s*)?\[(?:click\s+here|here|link)\]\(([^)]+)\)/gi,
        (_m, contextPhrase, url) => {
          if (contextPhrase && contextPhrase.trim()) {
            const cleanCtx = contextPhrase.trim().replace(/^the\s+/i, '');
            const titled = cleanCtx.charAt(0).toUpperCase() + cleanCtx.slice(1);
            return `Consult the [${titled}](${url})`;
          }
          return `[Lesson Reference Resource](${url})`;
        },
      );
    }
    if (/\b(?:no\s+captions\s+or\s+transcript|audio\s+narration\s+only)\b/i.test(fixedM2)) {
      fixedM2 = fixedM2.replace(
        /\b(?:audio\s+narration\s+only(?:\s*[—\-–,]\s*no\s+captions\s+or\s+transcript)?|no\s+captions\s+or\s+transcript)\b/i,
        'with synchronized closed captions & text transcript',
      );
    }
    if (/\b(?:shown\s+in\s+(?:red|green)|color-coded\s+only)\b/i.test(fixedM2)) {
      fixedM2 = fixedM2.replace(
        /\b(?:shown\s+in\s+(?:red|green)|color-coded\s+only)\b/gi,
        'marked with explicit text labels and high-contrast icons',
      );
    }
    if (fixedM2 !== anchorLine) {
      return { quote: anchorLine, replacement: fixedM2 };
    }
    return {
      quote: anchorLine,
      replacement: `${anchorLine} *(Includes descriptive alt text, synchronized captions, and keyboard-accessible controls.)*`,
    };
  }

  // 4b. Upstream Design Goals (DG-01..04 · Unscored 0-pt Advisory Checks)
  if (/^DG-0[1-4]$/.test(checkId) && anchorLine) {
    const dgMap = {
      'DG-01':
        '**Design Context & Audience:** Designed for target learners in an active instructional session (20–30 min) with explicit prerequisite and tool boundaries.',
      'DG-02':
        '**Intended Capability Change:** Learners shift from passive recognition to applying governing domain rules and justifying decisions on authentic scenarios.',
      'DG-03':
        '**Success Indicator:** Goal attainment is verified when learners solve transfer scenarios accurately and cite relevant evidence without bottom-out hints.',
      'DG-04':
        '- **LO-Aligned Design Goal:** Apply the core mechanism from this goal to evaluate concrete scenarios and justify valid solutions.',
    };
    return {
      quote: anchorLine,
      replacement: `${anchorLine}\n\n${dgMap[checkId]}`,
    };
  }

  // 5. Preserve pre-computed replacement (applying any requested Steer transformation)
  if (typeof extraContext?.currentReplacement === 'string' && extraContext.currentReplacement.trim()) {
    return {
      quote: anchorLine,
      replacement: applySteerToCandidate(extraContext.currentReplacement),
    };
  }

  // Final defensive concrete rewrite (zero Revision Note meta-blockquotes!)
  const firstLo = String(linkedLoMarkdown || '')
    .split('\n')
    .find((l) => /\bLO\s*\d|[-*]\s+\S/.test(l));
  const loHint = firstLo
    ? firstLo.replace(/^[-*•\s]+/, '').replace(/\*+/g, '').replace(/[.]+$/, '').trim()
    : 'the target Learning Objective';
  return {
    quote: anchorLine,
    replacement: `${anchorLine.replace(/[.]+$/, '')} — explicitly structured to verify ${loHint} with observable evidence.`,
  };
}

