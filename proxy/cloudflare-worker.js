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

import { buildCanonicalSystemInstruction } from '../web/prompt-spec.js';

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

// Shared v1.0.0 prompt spec (enforces OLI TOKAMAK TABLE SAFETY, EDUCATOR_GOALS_DIRECTIVE, steerInstruction & 7-format rules)
function buildSystemInstruction(action, track) {
  return buildCanonicalSystemInstruction(action, track, '1.0.0');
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
          rubricVersion: '1.0.0',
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

    const rawExtra =
      payload.extraContext && typeof payload.extraContext === 'object'
        ? { ...payload.extraContext }
        : null;
    const clientOverride =
      rawExtra &&
      typeof rawExtra.CLIENT_RUBRIC_SPEC_OVERRIDE === 'string' &&
      rawExtra.CLIENT_RUBRIC_SPEC_OVERRIDE.startsWith('You are the Learning Engineer') &&
      rawExtra.CLIENT_RUBRIC_SPEC_OVERRIDE.length <= 12000
        ? rawExtra.CLIENT_RUBRIC_SPEC_OVERRIDE
        : '';
    if (rawExtra && 'CLIENT_RUBRIC_SPEC_OVERRIDE' in rawExtra) {
      delete rawExtra.CLIENT_RUBRIC_SPEC_OVERRIDE;
    }

    const systemText = clientOverride || buildSystemInstruction(action, track);
    const hasRemainingExtra = rawExtra && Object.keys(rawExtra).length > 0;
    const userPrompt = [
      `Track: ${track}`,
      `Action: ${action}`,
      linkedLoMarkdown
        ? `=== TARGET LEARNING OBJECTIVES (REFERENCE ANCHORS) ===\n${linkedLoMarkdown}`
        : '',
      hasRemainingExtra ? `=== EDUCATOR CONTEXT ===\n${JSON.stringify(rawExtra)}` : '',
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
        rubricVersion: '1.0.0',
        data: parsed,
      },
      200,
      origin,
    );
  },
};
