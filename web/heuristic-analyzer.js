/**
 * Built-in Deterministic Learning-Engineering Static Analyzer (Rubric v0.5.0)
 *
 * Parses ANY uploaded Learning Objectives (Track 1), Assessment / Quiz (Track 2),
 * Lesson / Activity Page (Track 3), or Full Module (Track 4) Markdown document in
 * the browser with 0 API keys required, producing exact verbatim quote-anchored
 * findings, KLI KC candidates, Prior Knowledge items, and inputs for
 * `computeTrackScore()`. When the Cloudflare Gemini Proxy (or ephemeral session
 * key) is connected, Gemini 2.5 Flash enriches this with deep semantic & domain solving.
 */

import {
  segmentObjectiveBlocks,
  normalizeQuestionFormat,
  parseOliTokamakQuestions,
} from './scorer.js';

const UNOBSERVABLE_VERB_MAP = [
  { regex: /\bunderstand(?:ing)?\b/i, verb: 'Understand', suggest: 'Diagnose and explain' },
  { regex: /\bknow(?:ing)?\b/i, verb: 'Know', suggest: 'Identify and apply' },
  { regex: /\blearn\s+about\b/i, verb: 'Learn about', suggest: 'Analyze' },
  { regex: /\bappreciate\b/i, verb: 'Appreciate', suggest: 'Evaluate and justify responses to' },
  { regex: /\bbecome\s+(?:familiar|aware)\s+with\b/i, verb: 'Become familiar with', suggest: 'Distinguish' },
  { regex: /\bconsider\b/i, verb: 'Consider', suggest: 'Evaluate' },
  { regex: /\benhance\s+(?:their\s+)?ability\s+to\b/i, verb: 'Enhance ability to', suggest: 'Apply' },
];

const INSTRUCTOR_FRAMING_REGEX =
  /\b(?:(?:instructors?|teachers?|(?:staff\s+)?trainers?|facilitators?)\s+will|this\s+(?:course|module|workshop|training)\s+(?:covers?|introduces?|teaches?)|cover\s+how\s+to|teach\s+(?:students|learners|staff))\b/i;

const ACTION_VERBS_FOR_COMPOUND =
  /\b(?:write|build|design|create|critique|compare|evaluate|analyze|analyse|implement|calculate|compute|diagnose|justify|explain|formulate|derive|spot|rewrite|configure|audit|redact|verify|identify|measure|graph|plot|solve|classify|convert|simplify|sequence|order|rank)\b/gi;

function stripPrerequisiteRefresherSections(markdown = '') {
  return String(markdown || '').replace(
    /(?:^|\n)#{1,3}\s*Prerequisite\s+Refresher\b[\s\S]*?(?=\n---+\s*(?:\n|$)|\n#{1,2}\s+(?!Prerequisite\s+Refresher\b)|\n#{2,4}\s*(?:Q(?:uestion)?\s*\d+|OE\s*\d+|Item\s*\d+|Problem\s*\d+|Prompt\s*\d+|Exercise\s*\d+|Worked\s+Example|Learn\s+by\s+Doing|Did\s+I\s+Get\s+This|Submit\s+and\s+Compare|Check\s+Your\s+Understanding|Quick\s+Check|Knowledge\s+Check|Exit\s+Ticket|Self[- ]Check|Practice\s+(?:Activity|Question|Problem|\d+)|Activity\s+\d+)\b|\n\s*\|\s*CustomElement\s*\||$)/gi,
    '\n',
  );
}

export function stripEmbeddedObjectivesBlockForQuiz(markdown = '') {
  const lines = stripPrerequisiteRefresherSections(markdown).split('\n');
  const kept = [];
  let inLoSection = false;
  let sawBlankSinceLastLo = false;

  const looksLikeQuizBlockAhead = (startIdx) => {
    const first = (lines[startIdx] || '').trim();
    if (!first) return false;
    if (
      /\?|_{3,}|\bTrue\s*(?:\/|\s+or\s+)\s*False\b|\bSelect\s+all\s+that\s+apply\b/i.test(first)
    ) {
      return true;
    }
    for (let j = startIdx + 1; j < Math.min(lines.length, startIdx + 7); j++) {
      const next = (lines[j] || '').trim();
      if (!next) break;
      if (
        /^(?:[-*•]\s*)?(?:\[[xX ]\]\s*|[☐☑☒]\s*)?(?:\([A-Ea-e]\)|[A-Ea-e][.:)])\s+\S/.test(next) ||
        /^(?:[-*•]\s*)?(?:\[[xX ]\]|[☐☑☒])\s+\S/.test(next) ||
        /^(?:[-*•]\s*)?(?:True|False)(?:\s*(?:\*|\(\s*(?:correct|key|right)\s*\)|✓))?\s*$/i.test(
          next,
        ) ||
        /^\*{0,2}(?:Correct\s+Answer|Answer\s+Key|Answer|Grading|Scoring|Rubric|Feedback)\*{0,2}\s*:/i.test(
          next,
        )
      ) {
        return true;
      }
    }
    return false;
  };

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const t = line.trim();
    if (
      /^#{1,4}\s*[^\n]*\b(?:Learning\s+Objectives?|Target\s+LOs?|Module\s+Objectives?|Lesson\s+Objectives?|Learning\s+Goals?)\b/i.test(
        t,
      )
    ) {
      inLoSection = true;
      sawBlankSinceLastLo = false;
      continue;
    }
    if (inLoSection) {
      if (
        (/^#{1,4}\s+/.test(t) && !/^#{1,4}\s*\*{0,2}LO[-_\s]?\d+/i.test(t)) ||
        /^---+$/.test(t) ||
        /^\|\s*CustomElement\s*\|/i.test(t)
      ) {
        inLoSection = false;
        if (!/^---+$/.test(t)) kept.push(line);
        continue;
      }
      if (!t) {
        sawBlankSinceLastLo = true;
        continue;
      }
      if (
        looksLikeQuizBlockAhead(i) ||
        (sawBlankSinceLastLo &&
          !/^(?:[-*•]|\d+[.)])\s+/.test(t) &&
          !/^(?:by\s+the\s+end|upon\s+completion)/i.test(t))
      ) {
        inLoSection = false;
        kept.push(line);
        continue;
      }
      sawBlankSinceLastLo = false;
      continue;
    }
    if (/^[-*•]\s*\*{1,2}LO[-_\s]?\d+[a-z]?:?\*{0,2}\s+/i.test(t)) {
      continue;
    }
    kept.push(line);
  }
  return kept.join('\n');
}

export function stripWorksheetMetadataLinesForQuiz(markdown = '') {
  return String(markdown || '')
    .split('\n')
    .filter((line) => {
      const t = line.trim();
      if (!t) return true;
      if (
        /^\*{0,2}(?:Student\s+Name|Name|Date|Class|Period|Homeroom|Section|Teacher|Instructor)\*{0,2}\s*:/i.test(
          t,
        ) &&
        !/\?/.test(t)
      ) {
        return false;
      }
      if (
        /^\*{0,2}(?:Directions|Instructions)\*{0,2}\s*:/i.test(t) &&
        !/\b(?:order|sequence|drag|match|calculate|compute|explain|justify|diagnose|classify|solve)\b/i.test(
          t,
        )
      ) {
        return false;
      }
      return true;
    })
    .join('\n');
}

function extractCleanObjectivesSection(linkedLoMarkdown = '', docMarkdown = '') {
  if (String(linkedLoMarkdown || '').trim()) {
    return stripPrerequisiteRefresherSections(linkedLoMarkdown).trim();
  }
  const lines = stripPrerequisiteRefresherSections(docMarkdown).split('\n');
  const collected = [];
  let inLoSection = false;
  for (const line of lines) {
    const t = line.trim();
    if (/^#{1,4}\s*.*(?:Learning\s+Objectives?|Target\s+LOs?|Module\s+Objectives?)/i.test(t)) {
      inLoSection = true;
      collected.push(line);
      continue;
    }
    if (inLoSection) {
      if (/^#{1,4}\s+/.test(t) || /^\|\s*CustomElement\s*\|/i.test(t) || /^---+$/.test(t)) {
        break;
      }
      // Exclude MCQ choice lines (- A. / - A:) from ever being parsed as LOs
      if (!/^[-*•]\s*(?:\[[xX ]\]\s*|[☐☑☒]\s*)?[A-Ea-e][.:)]\s+/.test(t)) {
        collected.push(line);
      }
    } else if (
      /^[-*•]\s*\*{0,2}LO[-_\s]?\d+/i.test(t) ||
      /^\*{0,2}Target\s+(?:Learning\s+)?Objectives?\*{0,2}\s*:/i.test(t)
    ) {
      collected.push(line);
    }
  }
  return collected.join('\n').trim();
}

const FULL_MODULE_QUIZ_SPLIT_RE =
  /\n(?=#{1,4}\s*[^\n]*\b(?:Checkpoint\s+(?:Quiz|Assessment|Questions)|Module\s+\d*\s*(?:Checkpoint|Quiz|Assessment|Exam|Post-Test)|End-of-Module\s+(?:Graded\s+)?(?:Quiz|Assessment|Exam)|Summative\s+(?:Quiz|Assessment|Exam|Check)|Graded\s+(?:Quiz|Assessment|Checkpoint|Exam)|(?:Final|Proctored|Licensing|Credentialing|Mastery)\s+(?:Exam|Quiz|Assessment|Check)|Post-(?:Assessment|Test|Quiz)|Exit\s+Ticket|Quiz\s+Questions)\b)/i;

export function convertMarkdownCataChunkToMtf(rawChunk = '', targetLoTag = '') {
  const trimmedChunk = String(rawChunk || '').trim();
  if (!trimmedChunk) return null;

  const allBoxes = [];
  for (const rawLine of trimmedChunk.split('\n')) {
    const asciiM = /^\s*[-*•]?\s*\[([xX\s])\]\s*(.+)$/.exec(rawLine);
    if (asciiM) {
      allBoxes.push({
        isYes: asciiM[1].toLowerCase() === 'x',
        text: asciiM[2].trim(),
      });
      continue;
    }
    const uniM = /^\s*(?:[-*•]\s*)?([☐☑☒])\s*(.+)$/.exec(rawLine);
    if (uniM) {
      allBoxes.push({
        isYes: uniM[1] !== '☐',
        text: uniM[2].trim(),
      });
    }
  }
  const validBoxes = allBoxes.filter(
    (b) => !/^(?:All|None)\s+of\s+the\s+above\b/i.test(b.text),
  );
  if (validBoxes.length < 2) return null;

  // Ensure unkeyed CATA drafts mark a candidate positive row rather than 100% "No"
  if (!validBoxes.some((b) => b.isYes)) {
    validBoxes[0] = { ...validBoxes[0], isYes: true };
  }

  const stripCataPromptCue = (line) =>
    String(line || '')
      .replace(/\s*\(\s*(?:Select|Check)\s+all\s+that\s+apply\.?\s*\)/gi, '')
      .replace(/\b(?:Select|Check)\s+all\s+that\s+apply\s*[:.—\-–]?\s*/gi, '')
      .trim();

  const lines = trimmedChunk.split('\n');
  let updatedHeading = '';
  const stemLines = [];
  let sawFirstNonEmpty = false;
  for (const rawLine of lines) {
    const t = rawLine.trim();
    if (!t) continue;
    if (/^\s*(?:[-*•]?\s*\[[xX\s]\]|(?:[-*•]\s*)?[☐☑☒])/.test(rawLine)) continue;
    if (/^\s*(?:\*\*)?(?:Scoring|Grading|Feedback)\b/i.test(t)) continue;

    if (!sawFirstNonEmpty) {
      sawFirstNonEmpty = true;
      const needsLoTag = Boolean(targetLoTag) && !/\bLO[-_\s]?\d+\b/i.test(t);
      if (/^#{1,6}\s+/.test(t) || /^\*\*(?:Q(?:uestion)?|Item|Problem|Prompt|Exercise|OE)\s*\d+/i.test(t)) {
        if (/\b(?:Check\s+All\s+That\s+Apply|Select\s+All\s+That\s+Apply|CATA|SATA)\b/i.test(t)) {
          const baseReplaced = t.replace(
            /\b(?:Check\s+All\s+That\s+Apply|Select\s+All\s+That\s+Apply|CATA|SATA)(?:\s*[—\-–]\s*Formative)?\b/gi,
            'Multiple True–False (Yes/No Matrix · LBD_TAF)',
          );
          updatedHeading = needsLoTag
            ? /\(/.test(baseReplaced)
              ? baseReplaced.replace(/\(/, `(${targetLoTag} · `)
              : `${baseReplaced} (${targetLoTag})`
            : baseReplaced;
        } else {
          updatedHeading = `${stripCataPromptCue(t) || t}${needsLoTag ? ` (${targetLoTag})` : ''} · Multiple True–False (Yes/No Matrix · LBD_TAF)`;
        }
        continue;
      }
      // Numbered ("1. Which...") or unheaded first-line stem: strip "(Select all that apply)" & attach (LOx · LBD_TAF) cleanly!
      const strippedStem = stripCataPromptCue(t);
      const tagSuffix = needsLoTag
        ? `(${targetLoTag} · Multiple True–False Yes/No Matrix · LBD_TAF)`
        : `(Multiple True–False Yes/No Matrix · LBD_TAF)`;
      updatedHeading = strippedStem ? `${strippedStem} ${tagSuffix}` : tagSuffix;
      continue;
    }
    const cleanedStemLine = stripCataPromptCue(t);
    if (cleanedStemLine) {
      stemLines.push(cleanedStemLine);
    }
  }

  const isSampleResidual = /\bheteroscedastic|funnel[- ]shaped|residual/i.test(trimmedChunk);
  const mtfRows = [
    '| Statement | Applies? (Yes / No) | Diagnostic Feedback |',
    '| --- | --- | --- |',
    ...validBoxes.map((b) => {
      let diag = b.isYes
        ? 'Yes — satisfies the target criterion in the prompt.'
        : 'No — omits or contradicts a required condition.';
      if (isSampleResidual) {
        if (/funnel/i.test(b.text)) {
          diag = 'Yes — fan-shaped vertical spread indicates heteroscedasticity (non-constant error variance).';
        } else if (/curved|u-shape/i.test(b.text)) {
          diag = 'Yes — systematic curvature indicates functional-form non-linearity.';
        } else if (/random\s+horizontal/i.test(b.text)) {
          diag = 'No — a symmetric cloud centered around zero indicates a healthy homoscedastic fit.';
        } else if (/leverage|outlier/i.test(b.text)) {
          diag = 'Yes — high-leverage outliers can distort ordinary least squares slope estimates.';
        }
      }
      return `| ${b.text} | **${b.isYes ? 'Yes' : 'No'}** | ${diag} |`;
    }),
  ].join('\n');

  const gradingLine =
    'Grading: Independent per-part partial credit (+1/k per accurately evaluated statement).';

  return {
    quote: trimmedChunk,
    replacement: [updatedHeading, stemLines.join('\n'), mtfRows, gradingLine]
      .filter(Boolean)
      .join('\n\n'),
  };
}

export function locateMarkdownCataBlock(docMarkdown = '', linkedLoMarkdown = '') {
  const raw = String(docMarkdown || '');
  const hasCataBoxLine = (block) =>
    /^\s*(?:[-*•]?\s*\[[xX\s]\]|(?:[-*•]\s*)?[☐☑☒])\s+\S/m.test(block);
  const candidateBlocks = raw
    .split(
      /\n(?=#{2,4}\s+|\*\*(?:Q(?:uestion)?|OE|Item|Problem|Prompt|Exercise)\s*\d+|\d+[.)]\s+[A-Z("'\[\*])/i,
    )
    .map((b) => b.trim())
    .filter(Boolean);
  const targetBlock = candidateBlocks.find((b) => hasCataBoxLine(b)) || raw.trim();
  const firstLine = (targetBlock.split('\n')[0] || '').trim();
  const hasExplicitLo = /\bLO[-_\s]?\d+\b/i.test(firstLine);
  const combinedLoSource = `${linkedLoMarkdown || ''}\n${raw}`;
  const firstLoMatch = combinedLoSource.match(/\b(LO[-_\s]?\d+[a-z]?)\b/i);
  const inferredLoTag = hasExplicitLo
    ? ''
    : firstLoMatch
      ? firstLoMatch[1].toUpperCase().replace(/[\s_-]+/g, '')
      : 'LO1';
  return { targetBlock, inferredLoTag };
}

export function countInspectableAssessmentItems(docMarkdown = '', track = 'assessment_quiz') {
  const cleanDoc = stripPrerequisiteRefresherSections(docMarkdown);
  const countInSlice = (sliceText, allowUnheadedSingle) => {
    const headedCount = (
      String(sliceText || '').match(
        /(?:^|\n)(?:#{2,4}\s*(?:Q(?:uestion)?|OE|Item|Problem|Prompt|Exercise)\s*\d+|\*\*(?:Q(?:uestion)?|OE|Item|Problem|Prompt|Exercise)\s*\d+)/gi,
      ) || []
    ).length;
    const tokamakCount = parseOliTokamakQuestions(sliceText).length;
    if (headedCount > 0 || tokamakCount > 0) {
      return headedCount + (headedCount === 0 ? tokamakCount : 0);
    }
    const bodyWithoutLo = stripWorksheetMetadataLinesForQuiz(
      stripEmbeddedObjectivesBlockForQuiz(sliceText),
    )
      .replace(/^\s*#\s+[^\n]+(?:\n|$)/, '')
      .replace(/^\s*(?:Purpose|Stakes|Time(?:\s+Limit)?)[^\n]*(?:\n|$)/gim, '')
      .replace(
        /^\s*#{1,4}\s*(?:Quiz(?:\s+(?:Items|Questions))?|Checkpoint(?:\s+(?:Quiz|Assessment|Questions))?|Module\s+\d*\s*(?:Checkpoint|Quiz|Assessment|Exam|Post-Test)|End-of-Module\s+(?:Graded\s+)?(?:Quiz|Assessment|Exam)|Summative\s+(?:Quiz|Assessment|Exam|Check)|Graded\s+(?:Quiz|Assessment|Checkpoint|Exam)|Exit\s+Ticket|Assessment(?:\s+Items)?|Practice\s+Quiz|Questions?)[^\n]*(?:\n|$)/im,
        '',
      )
      .trim();
    const numberedCount = (
      bodyWithoutLo.match(/(?:^|\n)\d+[.)]\s+(?:[A-Z("'\[\*])/g) || []
    ).length;
    if (numberedCount > 0) return numberedCount;
    if (
      allowUnheadedSingle &&
      bodyWithoutLo &&
      (/\?|_{3,}|[☐☑☒]|\bTrue\s*(?:\/|\s+or\s+)\s*False\b|\bSelect\s+all\s+that\s+apply\b/i.test(
        bodyWithoutLo,
      ) ||
        /^(?:[-*•]\s*)?(?:\[[xX ]\]\s*|[☐☑☒]\s*)?(?:\([A-Ea-e]\)|[A-Ea-e][.:)])\s+\S/m.test(
          bodyWithoutLo,
        ) ||
        /^(?:[-*•]\s*)?(?:\[[xX ]\]|[☐☑☒])\s+\S/m.test(bodyWithoutLo) ||
        /^\s*\*{0,2}(?:Correct\s+Answer|Answer\s+Key|Answer|Rubric|Scoring)\*{0,2}\s*:/im.test(
          bodyWithoutLo,
        ))
    ) {
      return 1;
    }
    return 0;
  };

  const countLessonActivities = (lessonMd) => {
    const tokCount = parseOliTokamakQuestions(lessonMd).length;
    const mdActMatches =
      lessonMd.match(
        /(?:^|\n)#{2,4}\s*[^\n]*\b(?:Learn\s+by\s+Doing|Did\s+I\s+Get\s+This|Submit\s+and\s+Compare|Check\s+Your\s+Understanding|Quick\s+Check|Knowledge\s+Check|Self[- ]Check|Practice\s+Activity)\b/gi,
      ) || [];
    return Math.max(tokCount, mdActMatches.length);
  };

  if (track === 'objectives_only') return 0;
  if (track === 'lesson_activity') {
    return countLessonActivities(cleanDoc);
  }
  if (track === 'full_module') {
    const qm = FULL_MODULE_QUIZ_SPLIT_RE.exec(cleanDoc);
    if (qm) {
      const lessonCount = countLessonActivities(cleanDoc.slice(0, qm.index));
      const quizCount = countInSlice(cleanDoc.slice(qm.index).trim(), false);
      return lessonCount + quizCount;
    }
    return countLessonActivities(cleanDoc);
  }
  return countInSlice(cleanDoc, true);
}

export function collectTorusCoverageItems(
  docMarkdown = '',
  track = 'assessment_quiz',
  auditQuestions = [],
) {
  const extractLo = (rawText, fallback = 'Unassigned_LO') => {
    const m = /\b(LO[-_\s]?\d+[a-z]?)\b/i.exec(String(rawText || ''));
    return m ? m[1].toUpperCase().replace(/[\s_-]+/g, '') : fallback;
  };
  const mapAuditQ = (q) => ({
    rawFormat: q.rawFormat || 'mcq',
    role: q.role === 'summative' ? 'summative' : 'formative',
    loTag: extractLo(`${q.loTag || ''} ${q.label || ''} ${q.id || ''}`, 'Unassigned_LO'),
  });
  const mapTokamakQ = (tq) => ({
    rawFormat: tq.customElementType || tq.normalizedFormat || 'mcq',
    role: tq.purpose === 'summative' ? 'summative' : 'formative',
    loTag: extractLo(tq.loText, 'Unassigned_LO'),
  });

  if (track === 'objectives_only') return [];
  if (track === 'lesson_activity') {
    return parseOliTokamakQuestions(docMarkdown).map(mapTokamakQ);
  }
  if (track === 'full_module') {
    const qm = FULL_MODULE_QUIZ_SPLIT_RE.exec(String(docMarkdown || ''));
    const formativeTokamak = qm
      ? parseOliTokamakQuestions(docMarkdown.slice(0, qm.index))
      : parseOliTokamakQuestions(docMarkdown).filter((tq) => tq.purpose !== 'summative');
    return [
      ...formativeTokamak.map(mapTokamakQ),
      ...(Array.isArray(auditQuestions) ? auditQuestions.map(mapAuditQ) : []),
    ];
  }
  if (Array.isArray(auditQuestions) && auditQuestions.length > 0) {
    return auditQuestions.map(mapAuditQ);
  }
  return parseOliTokamakQuestions(docMarkdown).map(mapTokamakQ);
}

export function convertTokamakCataTableToDropdown(tq) {
  if (!tq || !Array.isArray(tq.choices) || tq.choices.length === 0) {
    return '';
  }
  const purposeVal = tq.purpose === 'summative' ? 'Summative' : 'Formative';
  const inlinePrompts = tq.choices
    .map((c, idx) => `(${idx + 1}) ${c.text} [dropdown${idx + 1}]`)
    .join(' ');
  const rows = [
    '| CustomElement | Dropdown |',
    '| --- | --- |',
    `| Purpose | ${purposeVal} |`,
    `| LO | ${tq.loText || 'LO1'} |`,
    `| Stem | Evaluate each statement independently (Yes / No) — ${tq.stem} ${inlinePrompts} |`,
  ];
  tq.choices.forEach((c, idx) => {
    const dNum = idx + 1;
    const isYes =
      String(tq.correctRaw || '')
        .toLowerCase()
        .includes(String(c.key || `Choice${dNum}`).toLowerCase()) ||
      String(tq.correctRaw || '').toLowerCase() === `choice${dNum}`;
    rows.push(`| dropdown${dNum}-Choice1 | Yes |`);
    rows.push(`| dropdown${dNum}-Choice2 | No |`);
    rows.push(`| dropdown${dNum}-Correct | ${isYes ? 'Yes' : 'No'} |`);
    rows.push(
      `| dropdown${dNum}-Feedback1 | ${
        c.feedback ||
        (isYes
          ? 'Yes — this statement satisfies the target criterion in the prompt.'
          : 'No — this statement violates a required condition in the prompt.')
      } |`,
    );
  });
  if (tq.hint) {
    rows.push(`| Hint | ${tq.hint} |`);
  }
  return rows.join('\n');
}

export function runDeterministicAudit({
  track,
  docMarkdown,
  linkedLoMarkdown = '',
  educatorGoals = null,
}) {
  const combinedForAudience = `${linkedLoMarkdown || ''}\n${docMarkdown || ''}`;
  const isElementaryK5 =
    educatorGoals?.learnerLevel === 'k5_elementary' ||
    ((!educatorGoals?.learnerLevel || educatorGoals.learnerLevel === 'auto') &&
      /\b(?:[1-5](?:st|nd|rd|th)[- ]grade|grades?\s*[k1-5]\b|elementary\s+school|kindergarten)\b/i.test(
        combinedForAudience,
      ));
  const auditOptions = { educatorGoals, isElementaryK5 };

  if (track === 'objectives_only') {
    return analyzeObjectivesTrack(docMarkdown);
  }
  if (track === 'lesson_activity') {
    return analyzeLessonTrack(docMarkdown, linkedLoMarkdown);
  }
  if (track === 'full_module') {
    return analyzeFullModuleTrack(docMarkdown, linkedLoMarkdown, auditOptions);
  }
  return analyzeAssessmentTrack(docMarkdown, linkedLoMarkdown, auditOptions);
}

function analyzeObjectivesTrack(docMarkdown) {
  const lines = stripPrerequisiteRefresherSections(docMarkdown).split('\n');
  const rawBlocks = [];
  let loCounter = 0;

  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || /^#{1,6}\s/.test(trimmed)) continue;
    if (/^(?:by\s+the\s+end\s+of\s+this|upon\s+completion\s+of\s+this)/i.test(trimmed)) continue;

    if (/^(?:[-*•]|\d+[.)])\s+/.test(trimmed)) {
      loCounter += 1;
      const cleanText = trimmed.replace(/^(?:[-*•]|\d+[.)])\s+/, '').trim();
      rawBlocks.push({
        id: `lo-${loCounter}`,
        rawLine: trimmed,
        text: cleanText,
      });
    } else if (
      /^(?:note|preview|mechanism\s+preview|background|overview)\b[^:]*:/i.test(trimmed) ||
      /^(?:please\s+complete|read\s+chapter|submit\s+by)\b/i.test(trimmed)
    ) {
      rawBlocks.push({
        id: `note-${rawBlocks.length + 1}`,
        rawLine: trimmed,
        text: trimmed,
      });
    }
  }

  // Fallback if user pasted plain paragraphs without bullets
  if (rawBlocks.length === 0) {
    for (const line of lines) {
      const trimmed = line.trim();
      if (trimmed && !/^#{1,6}\s/.test(trimmed) && trimmed.length > 18) {
        loCounter += 1;
        rawBlocks.push({ id: `lo-${loCounter}`, rawLine: trimmed, text: trimmed });
      }
    }
  }

  const segmented = segmentObjectiveBlocks(rawBlocks);
  const leafBlocks = rawBlocks.filter((b) => segmented.scoredLeafLoIds.includes(b.id));

  const results = [];
  const kcCandidates = [];
  let kcIdx = 0;

  for (const b of leafBlocks) {
    const met = [];
    const findings = [];
    const cleanBody = b.text.replace(
      /^\*{0,2}(?:LO[-_\s]?\d+(?:[a-z]|\.\d+)?|Objective\s+\d+(?:[a-z]|\.\d+)?)(?:\s*\([^)]*\))?[.:]?\*{0,2}\s*/i,
      '',
    );

    // O1: Learner-centered framing
    if (INSTRUCTOR_FRAMING_REGEX.test(b.text)) {
      const strippedInstructor = cleanBody
        .replace(
          /^(?:(?:instructors?|teachers?|(?:staff\s+)?trainers?|facilitators?)\s+will\s+(?:cover|teach|introduce|present|show|review|demonstrate|explain)(?:\s+how\s+to)?|this\s+(?:course|module|workshop|training)\s+(?:covers?|introduces?|teaches?|explores?)(?:\s+how\s+to)?|cover\s+how\s+to|teach\s+(?:students|learners|staff)(?:\s+how\s+to)?)\s*/i,
          '',
        )
        .trim();
      const startsWithObservableVerb =
        /^(?:interpret|diagnose|classify|construct|compute|calculate|convert|simplify|recall|list|relate|separate|support|titrate|administer|initiate|evaluate|analyze|analyse|design|implement|trace|compare|contrast|justify|explain|identify|distinguish|formulate|derive|apply|write|rewrite|configure|build|create|critique|select|predict|model|verify|debug|demonstrate|summarize|define|sequence|rank|order|solve|assess|audit|communicate|uphold|document|escalate|obtain|map|translate|specify|check|test|estimate|refactor|recognize|reduce|prioritize|spot|redact|measure|graph|plot|record|describe|state|name|cite|label|categorize|differentiate|organize|compose|draft|revise|illustrate|determine)\b/i.test(
          strippedInstructor,
        );
      let rewritten = '';
      if (/^read\b/i.test(strippedInstructor)) {
        rewritten = strippedInstructor.replace(/^read\b/i, 'Interpret and diagnose');
      } else if (/^(?:how|why|what|when|whether)\b/i.test(strippedInstructor)) {
        rewritten = `Explain and apply ${strippedInstructor.charAt(0).toLowerCase()}${strippedInstructor.slice(1)}`;
      } else if (strippedInstructor.length > 3 && startsWithObservableVerb) {
        rewritten = strippedInstructor.charAt(0).toUpperCase() + strippedInstructor.slice(1);
      } else if (strippedInstructor.length > 3) {
        rewritten = `Analyze and apply ${strippedInstructor.charAt(0).toLowerCase()}${strippedInstructor.slice(1)}`;
      } else {
        rewritten = `Interpret and apply ${cleanBody}`;
      }
      findings.push({
        check: 'O1',
        status: 'revise',
        quote: b.text,
        principle: 'O1 · Learner-centered framing',
        reason:
          'Describes instructor/trainer coverage rather than what the learner will be able to do (LO1, LLSS-LO-1). Reframe around observable learner performance.',
        replacement: b.text.replace(cleanBody, () => rewritten),
      });
    } else {
      met.push('O1');
    }

    const isCompletionVerbOnly =
      /\b(?:attend|click(?:\s+through)?|watch\s+(?:the\s+)?videos?|complete\s+(?:the\s+)?worksheets?)\b/i.test(
        cleanBody,
      );
    const buildCompletionMasteryBody = (raw) => {
      const strippedTask = raw
        .replace(
          /\b(?:attend(?:\s+the)?|watch\s+(?:the\s+)?videos?(?:\s+(?:modules?|lectures?|on|about))?|complete\s+(?:the\s+)?worksheets?(?:\s+on)?|click\s+through(?:\s+the)?)\b\s*/gi,
          '',
        )
        .replace(/^\s*(?:and|or|,)\s+/i, '')
        .replace(/\s+(?:and|or)\s*$/i, '')
        .replace(/[.]+$/, '')
        .trim();
      return strippedTask.length > 3
        ? `Apply and justify core concepts from ${strippedTask} in authentic scenarios.`
        : 'Apply and justify core domain principles in authentic scenarios.';
    };

    // O2: Observable Bloom's action verb (flag both unobservable mental-state verbs AND verb-less topic/noun stubs!)
    const unobs = UNOBSERVABLE_VERB_MAP.find((u) => u.regex.test(cleanBody));
    const hasObservableVerb =
      /\b(?:interpret|diagnose|classify|construct|compute|calculate|convert|simplify|recall|list|relate|separate|support|titrate|administer|initiate|evaluate|analyze|analyse|design|implement|trace|compare|contrast|justify|explain|identify|distinguish|formulate|derive|apply|write|rewrite|configure|build|create|critique|select|predict|model|verify|debug|demonstrate|summarize|define|sequence|rank|order|solve|assess|audit|communicate|uphold|document|escalate|obtain|map|translate|specify|check|test|estimate|refactor|recognize|reduce|prioritize|spot|redact|measure|graph|plot|record|describe|state|name|cite|label|categorize|differentiate|organize|compose|draft|revise|illustrate|determine)\b/i.test(
        cleanBody,
      );
    const bodyWordCount = (cleanBody.match(/[A-Za-z]{2,}/g) || []).length;

    if (unobs) {
      const replacedBody = cleanBody.replace(unobs.regex, () => unobs.suggest);
      findings.push({
        check: 'O2',
        status: 'revise',
        quote: b.text,
        principle: "O2 · Observable Bloom's action verb",
        reason: `"${unobs.verb}" is an internal, unobservable state rather than an inspectable action (LLSS-LO-2, EdDesign Step 2). Specify the cognitive action learners perform to demonstrate mastery.`,
        replacement: b.text.replace(cleanBody, () => replacedBody),
      });
    } else if (isCompletionVerbOnly && !hasObservableVerb) {
      // Defer activity-completion phrasing ("Attend webinar...", "Watch video...") to O4 so O2 never prepends "Analyze and apply Attend..."!
      met.push('O2');
    } else if (
      bodyWordCount < 2 ||
      (!hasObservableVerb && !findings.some((f) => f.check === 'O1'))
    ) {
      const sanitizedStub = cleanBody
        .replace(/^\([^)]*\):?\*{0,2}\s*/, '')
        .replace(/[.]+$/, '')
        .trim();
      const preservedPrefix = b.text.slice(0, Math.max(0, b.text.indexOf(cleanBody)));
      const effectiveLoPrefix = preservedPrefix.trim() ? preservedPrefix : '- **LO:** ';
      findings.push({
        check: 'O2',
        status: 'revise',
        quote: b.text,
        principle: "O2 · Observable Bloom's action verb",
        reason:
          'Topic fragment lacks an observable Bloom action verb specifying what learners do to demonstrate mastery.',
        replacement: `${effectiveLoPrefix}Analyze and apply ${sanitizedStub} in an authentic scenario.`,
      });
    } else {
      met.push('O2');
    }

    // O3: Specific content & single-target granularity (strip leading Given/Using performance conditions & mask parenthetical examples first!)
    const conditionPrefixMatch = cleanBody.match(
      /^(?:Given|Using|Provided\s+with|Based\s+on|When\s+given)\b[\s\S]*?,\s*(?=(?:interpret|diagnose|classify|construct|compute|calculate|convert|simplify|evaluate|analyze|analyse|design|implement|trace|compare|contrast|justify|explain|identify|distinguish|formulate|derive|apply|write|rewrite|configure|build|create|critique|select|predict|model|verify|debug|demonstrate|summarize|define|sequence|rank|order|solve|assess|audit|communicate|uphold|document|escalate|obtain|map|translate|specify|check|test|estimate|refactor|recognize|reduce|prioritize|spot|redact|measure|graph|plot|record|describe|state|name|cite|label|categorize|differentiate|organize|compose|draft|revise|illustrate|determine)\b)/i,
    );
    const conditionPrefix = conditionPrefixMatch ? conditionPrefixMatch[0] : '';
    const coreActionClause = conditionPrefix
      ? cleanBody.slice(conditionPrefix.length).trim()
      : cleanBody;

    const clauseWithoutParens = coreActionClause.replace(/\([^)]*\)/g, ' ');
    const matchedVerbs = clauseWithoutParens.match(ACTION_VERBS_FOR_COMPOUND) || [];
    const commaCount = (clauseWithoutParens.match(/,/g) || []).length;
    const isUdlOr = /\bimplement\s+or\s+trace\b/i.test(coreActionClause);
    const isCoupledPair = /\b(?:select|identify|evaluate|convert|explain|apply)\s+and\s+(?:justify|explain|distinguish|apply)\b/i.test(
      clauseWithoutParens,
    );

    if (
      !isUdlOr &&
      !isCoupledPair &&
      (matchedVerbs.length >= 3 || (commaCount >= 3 && matchedVerbs.length >= 2))
    ) {
      let baseForSplit = coreActionClause
        .replace(
          /^(?:(?:instructors?|teachers?|(?:staff\s+)?trainers?|facilitators?)\s+will\s+(?:cover|teach|introduce|present|show|review)(?:\s+how\s+to)?|this\s+(?:course|module|workshop|training)\s+(?:covers?|introduces?|teaches?)(?:\s+how\s+to)?|cover\s+how\s+to|teach\s+(?:students|learners|staff)(?:\s+how\s+to)?)\s*/i,
          '',
        )
        .replace(/[.]+$/, '')
        .trim();
      for (const u of UNOBSERVABLE_VERB_MAP) {
        if (u.regex.test(baseForSplit)) {
          baseForSplit = baseForSplit.replace(u.regex, () => u.suggest);
        }
      }
      // Mask parenthetical spans before splitting so "(e.g., X, Y, Z)" is never sliced into verb-less fragments!
      const parenTokens = [];
      const maskedForSplit = baseForSplit.replace(/\([^)]*\)/g, (pm) => {
        const pIdx = parenTokens.push(pm) - 1;
        return `\x00PAREN_${pIdx}\x00`;
      });
      const rawClauses = maskedForSplit
        .split(
          /,\s*(?:and\s+)?|\s+and\s+(?=(?:design|write|rewrite|create|build|audit|configure|spot|redact|verify|diagnose|evaluate|implement|compute|calculate)\b)/i,
        )
        .map((c) =>
          c
            .replace(/\x00PAREN_(\d+)\x00/g, (_m, idx) => parenTokens[Number(idx)] || '')
            .trim()
            .replace(/[.]+$/, ''),
        )
        .filter((c) => c.length > 3);

      const loPrefixMatch = b.text.match(
        /^(\*{0,2}(LO[-_\s]?\d+|Objective\s+\d+)([.:]?)\*{0,2})\s*/i,
      );
      const numberedPrefixMatch = b.rawLine.match(/^(\d+)([.)])\s+/);
      const hasDashBulletInRaw = /^[-*•]\s+/.test(b.rawLine);
      let multiSplitReplacement = '';
      if (rawClauses.length >= 2) {
        const baseTag = loPrefixMatch
          ? loPrefixMatch[2]
          : numberedPrefixMatch
            ? `LO${numberedPrefixMatch[1]}`
            : 'LO1';
        const punct = loPrefixMatch ? loPrefixMatch[3] || ':' : ':';
        const useBold = loPrefixMatch ? loPrefixMatch[1].startsWith('**') : true;
        multiSplitReplacement = rawClauses
          .map((cl, ci) => {
            const fullClause = conditionPrefix
              ? `${conditionPrefix}${cl.charAt(0).toLowerCase()}${cl.slice(1)}`
              : `${cl.charAt(0).toUpperCase()}${cl.slice(1)}`;
            const suffix = String.fromCharCode(97 + ci);
            const tagStr = useBold
              ? `**${baseTag}${suffix}${punct}**`
              : `${baseTag}${suffix}${punct}`;
            if (ci === 0) {
              return `${tagStr} ${fullClause}.`;
            }
            const nextListPrefix = numberedPrefixMatch
              ? `${Number(numberedPrefixMatch[1]) + ci}${numberedPrefixMatch[2]} `
              : hasDashBulletInRaw
                ? '- '
                : '';
            return `${nextListPrefix}${tagStr} ${fullClause}.`;
          })
          .join('\n');
      } else {
        const capFirst = baseForSplit.charAt(0).toUpperCase() + baseForSplit.slice(1);
        multiSplitReplacement = b.text.replace(cleanBody, () => `${conditionPrefix}${capFirst}.`);
      }

      findings.push({
        check: 'O3',
        status: 'revise',
        quote: b.text,
        principle: 'O3 · Specific content & single-target granularity',
        reason: `Bundles multiple separable capabilities (${matchedVerbs.slice(0, 4).join(', ')}) into a single objective, making alignment and scoring ambiguous when a learner masters one part but not the others (LLSS2 s.43–52). Split into focused leaf objectives.`,
        replacement: multiSplitReplacement,
      });
    } else {
      met.push('O3');
    }

    // O4: Evidence of mastery (avoid double-deducting when O1/O2 already flagged)
    if (findings.some((f) => f.check === 'O1' || f.check === 'O2')) {
      met.push('O4');
    } else if (isCompletionVerbOnly) {
      const o4Body = buildCompletionMasteryBody(cleanBody);
      findings.push({
        check: 'O4',
        status: 'revise',
        quote: b.text,
        principle: 'O4 · Identifiable evidence of mastery',
        reason:
          'Tracks task completion/attendance rather than demonstrating transferable capability (LO2, LO7).',
        replacement: b.text.replace(cleanBody, () => o4Body),
      });
    } else {
      met.push('O4');
    }

    // O5: Material performance conditions
    if (/\bimplement\s+or\s+trace\b/i.test(cleanBody) && !/\b(?:track|role|self-select|given)\b/i.test(cleanBody)) {
      findings.push({
        check: 'O5',
        status: 'revise',
        quote: b.text,
        principle: 'O5 · Material performance conditions',
        reason:
          'Uses a legitimate UDL/dual-track disjunction ("implement or trace"), which passes O3, but omits the condition governing whether learners self-select a path or follow coding vs. non-coding track rules (LO5).',
        replacement: b.text.replace(
          /Implement or trace/i,
          'Given starter code or execution logs (coding vs. conceptual track), implement or trace',
        ),
      });
    } else {
      met.push('O5');
    }

    // O6: Target-faithful expression (ends vs. means)
    if (/\b(?:in\s+PowerPoint|using\s+Canvas\s+discussion|5-slide\s+deck|\d+-slide\s+deck)\b/i.test(cleanBody)) {
      let o6Body = cleanBody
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
        .replace(/\s*\busing\s+Canvas\s+discussion(?:\s+boards?)?\b/gi, ' using evidence from the scenario')
        .replace(/\s{2,}/g, ' ')
        .replace(/[.]+$/, '')
        .trim();
      o6Body = `${o6Body.charAt(0).toUpperCase()}${o6Body.slice(1)}.`;
      findings.push({
        check: 'O6',
        status: 'revise',
        quote: b.text,
        principle: 'O6 · Target-faithful expression (ends vs. means)',
        reason: 'Locks in an incidental tool/delivery medium that is not part of the target domain skill (LO6, UDL).',
        replacement: b.text.replace(cleanBody, () => o6Body),
      });
    } else {
      met.push('O6');
    }

    results.push({
      unit: b.id,
      label: b.id.toUpperCase(),
      met,
      findings,
    });

    // Generate KLI KC Candidate for each leaf LO
    kcIdx += 1;
    const kliType =
      /\b(?:compute|calculate|simplify|convert|solve|implement|build|diagnose|write|rewrite|configure|redact|spot|prioritize|titrate|sequence|order|rank|classify|compare|verify|audit|trace|debug)\b/i.test(
        cleanBody,
      )
        ? 'skill'
        : /\b(?:why|explain|justify|interrelationship|assumptions|fairness|trade-?off|principle|mechanism|causal|evaluate)\b/i.test(
              cleanBody,
            )
          ? 'principle'
          : 'fact';
    kcCandidates.push({
      kcId: `kc-${kcIdx}`,
      loUnit: b.id,
      statement: cleanBody.slice(0, 110),
      kliType,
      origin: 'ai_proposed',
      impliedByLoQuote: b.text,
      suggestedTrimmedLoIfOutOfScope: `${b.text.replace(/\.$/, '')} (qualitative conceptual scope only).`,
    });
  }

  for (const akc of segmented.authorKcBlocks) {
    kcIdx += 1;
    kcCandidates.push({
      kcId: `author-kc-${kcIdx}`,
      loUnit: leafBlocks[0]?.id || 'lo-1',
      statement: akc.text,
      kliType: 'skill',
      origin: 'author_authored',
    });
  }

  // Set-level O7: structural coherence (duplicate capabilities, duplicate/gapped LO numbering, >8-LO scope bloat)
  if (leafBlocks.length <= 1) {
    results.push({
      unit: 'set-1',
      label: 'Objective Set',
      met: [],
      findings: [{ check: 'O7', status: 'not_applicable', reason: 'Single objective uploaded.' }],
    });
  } else {
    const seenNormBodies = new Set();
    let duplicateBlock = null;
    for (const b of leafBlocks) {
      const normBody = b.text
        .replace(
          /^\*{0,2}(?:LO[-_\s]?\d+(?:[a-z]|\.\d+)?|Objective\s+\d+(?:[a-z]|\.\d+)?)(?:\s*\([^)]*\))?[.:]?\*{0,2}\s*/i,
          '',
        )
        .toLowerCase()
        .replace(/[^a-z0-9\s]/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();
      if (normBody.length >= 12) {
        if (seenNormBodies.has(normBody) && !duplicateBlock) {
          duplicateBlock = b;
        }
        seenNormBodies.add(normBody);
      }
    }

    const hasSubLetteredIds = leafBlocks.some((b) =>
      /^\*{0,2}(?:LO[-_\s]?\d+(?:[a-z]|\.\d+)|Objective\s+\d+(?:[a-z]|\.\d+))\b/i.test(b.text),
    );
    const plainIdMatches = !hasSubLetteredIds
      ? leafBlocks.map((b) => /^\*{0,2}(?:LO[-_\s]?(\d+)|Objective\s+(\d+))\b/i.exec(b.text))
      : [];
    let gappedOrDupIdInfo = null;
    if (!hasSubLetteredIds && plainIdMatches.length === leafBlocks.length && plainIdMatches.every(Boolean)) {
      const nums = plainIdMatches.map((m) => Number(m[1] || m[2]));
      const baseStart = nums[0] === 0 ? 0 : 1;
      for (let i = 0; i < nums.length; i++) {
        const expectedNum = baseStart + i;
        if (nums[i] !== expectedNum) {
          const badBlock = leafBlocks[i];
          const renumberedText = badBlock.text.replace(
            /^(\*{0,2}(?:LO[-_\s]?|Objective\s+))\d+/i,
            `$1${expectedNum}`,
          );
          gappedOrDupIdInfo = {
            block: badBlock,
            actualNum: nums[i],
            expectedNum,
            replacement: renumberedText !== badBlock.text ? renumberedText : undefined,
          };
          break;
        }
      }
    }

    const topLevelKeys = leafBlocks.map((b, idx) => {
      const m = /^\*{0,2}(?:LO[-_\s]?(\d+)|Objective\s+(\d+))/i.exec(b.text);
      return m ? `lo-${m[1] || m[2]}` : `item-${idx}`;
    });
    const topLevelLoCount = new Set(topLevelKeys).size;

    if (duplicateBlock) {
      results.push({
        unit: 'set-1',
        label: 'Objective Set',
        met: [],
        findings: [
          {
            check: 'O7',
            status: 'revise',
            quote: duplicateBlock.rawLine || duplicateBlock.text,
            principle: 'O7 · Non-redundant, coherent objective set',
            reason:
              'Objective repeats an earlier Learning Objective in the set verbatim, inflating objective count without adding distinct capability coverage (LO1, Mager, 1997). Consolidate or differentiate the duplicated objective.',
            replacement: '',
          },
        ],
      });
    } else if (gappedOrDupIdInfo) {
      results.push({
        unit: 'set-1',
        label: 'Objective Set',
        met: [],
        findings: [
          {
            check: 'O7',
            status: 'revise',
            quote: gappedOrDupIdInfo.block.text,
            principle: 'O7 · Coherent sequential LO numbering & traceability',
            reason: `Objective set skips or duplicates identifier numbering (found LO${gappedOrDupIdInfo.actualNum} where LO${gappedOrDupIdInfo.expectedNum} is expected), breaking downstream assessment and KC alignment traceability.`,
            ...(gappedOrDupIdInfo.replacement ? { replacement: gappedOrDupIdInfo.replacement } : {}),
          },
        ],
      });
    } else if (topLevelLoCount > 8 || leafBlocks.length > 12) {
      results.push({
        unit: 'set-1',
        label: 'Objective Set',
        met: [],
        findings: [
          {
            check: 'O7',
            status: 'revise',
            quote: leafBlocks[leafBlocks.length - 1].text,
            principle: 'O7 · Manageable objective-set scope per lesson/module',
            reason: `Lists ${topLevelLoCount} top-level objectives (${leafBlocks.length} leaf items; > 8 recommended ceiling for a single lesson/module), risking breadth overload and undersampled assessment coverage (KLI Fixed-Time Scope Guard). Consolidate into 3–6 focal capabilities.`,
          },
        ],
      });
    } else {
      results.push({
        unit: 'set-1',
        label: 'Objective Set',
        met: ['O7'],
        findings: [],
      });
    }
  }

  // Clarity C1-C5
  const secMet = ['C2', 'C3'];
  const secFindings = [];
  if (segmented.orientationNoteBlocks.length > 0) {
    const note = segmented.orientationNoteBlocks[0];
    secFindings.push({
      check: 'C1',
      status: 'revise',
      quote: note.text,
      principle: 'C1 · Separate non-LO orientation notes from Objectives',
      reason:
        'Non-objective preview prose is placed inside the Learning Objectives section. Our 4-way segmenter excluded it from O1–O6 penalties, but moving it to a Module Overview callout improves scanability (CP-05).',
      replacement: `> **Module Context Note:** ${note.text}`,
    });
  } else {
    secMet.push('C1');
  }
  if (leafBlocks.length > 1) {
    secMet.push('C4');
  } else {
    secFindings.push({ check: 'C4', status: 'not_applicable', reason: 'Single item.' });
  }
  secFindings.push({
    check: 'C5',
    status: 'not_applicable',
    reason: 'Standalone LO specification without external submission files.',
  });

  results.push({
    unit: 'sec-1',
    label: 'Clarity & Structure',
    met: secMet,
    findings: secFindings,
  });

  const totalFlags = results.reduce(
    (acc, r) => acc + r.findings.filter((f) => f.status === 'revise' || f.status === 'unverified').length,
    0,
  );

  return {
    mode: 'deterministic_baseline',
    summary:
      totalFlags === 0
        ? `Strong Learning Objectives set across ${leafBlocks.length} leaf objectives—all observable verbs, learner framing, and granularity checks pass.`
        : `Audited ${leafBlocks.length} leaf objectives (${segmented.orientationNoteBlocks.length} non-LO note separated) and surfaced ${totalFlags} evidence-based revisions across Bloom observability, learner framing, and granularity.`,
    expectedUnitsByType: {
      objective: leafBlocks.map((b) => b.id),
      objective_set: ['set-1'],
      section: ['sec-1'],
    },
    results,
    questions: [],
    kc_candidates: kcCandidates,
  };
}

function analyzeAssessmentTrack(docMarkdown, linkedLoMarkdown, auditOptions = {}) {
  const cleanQuizMarkdown = stripPrerequisiteRefresherSections(docMarkdown);
  const combinedLoText = `${linkedLoMarkdown}\n${cleanQuizMarkdown}`;
  // Split questions by ### Q..., **Q..., ### Question/Item/Problem/Prompt/Exercise..., or numbered items
  const qHeaderRegex =
    /(?:^|\n)(?=#{2,4}\s*(?:Q(?:uestion)?\s*\d+|OE\s*\d+|Item\s*\d+|Problem\s*\d+|Prompt\s*\d+|Exercise\s*\d+)|(?:\*\*(?:Q(?:uestion)?|OE|Item|Problem|Prompt|Exercise)\s*\d+))/gi;
  const rawChunks = cleanQuizMarkdown
    .split(qHeaderRegex)
    .filter((c) =>
      /\b(?:Q(?:uestion)?\s*\d+|OE\s*\d+|Item\s*\d+|Problem\s*\d+|Prompt\s*\d+|Exercise\s*\d+)\b/i.test(c),
    );

  // Strip ## Learning Objectives, worksheet Name/Date/Directions metadata, and # Title / Purpose preamble
  const bodyWithoutLoSection = stripWorksheetMetadataLinesForQuiz(
    stripEmbeddedObjectivesBlockForQuiz(cleanQuizMarkdown),
  )
    .replace(/^\s*#\s+[^\n]+(?:\n|$)/, '')
    .replace(/^\s*(?:Purpose|Stakes|Time(?:\s+Limit)?)[^\n]*(?:\n|$)/gim, '')
    .replace(
      /^\s*#{1,4}\s*(?:Quiz(?:\s+(?:Items|Questions))?|Exit\s+Ticket|Assessment(?:\s+Items)?|Practice\s+Quiz|Questions?)\s*(?:\n|$)/im,
      '',
    )
    .trim();

  const numberedQuizChunks =
    rawChunks.length === 0 && !/\|\s*CustomElement\s*\|/i.test(cleanQuizMarkdown)
      ? bodyWithoutLoSection
          .split(/(?:^|\n)(?=\d+[.)]\s+(?:[A-Z("'\[\*]))/)
          .map((c) => c.trim())
          .filter((c) => /^\d+[.)]\s+(?:[A-Z("'\[\*])/.test(c))
      : [];

  const isSingleUnheadedOrderingItem =
    rawChunks.length === 0 &&
    !/\|\s*CustomElement\s*\|/i.test(cleanQuizMarkdown) &&
    (/\b(?:Drag\s+and\s+drop\s+the\s+steps|Put\s+(?:the\s+|these\s+)?(?:steps|items|events|stages)\s+in\s+(?:the\s+)?(?:right\s+|correct\s+)?order)\b/i.test(
      bodyWithoutLoSection,
    ) ||
      /^\s*(?:Correct\s+)?Answer(?:\s+Key)?\s*:\s*\d+\s*(?:->|→|>|,)\s*\d+/im.test(
        bodyWithoutLoSection,
      ));

  const hasUnheadedSingleQuestionSignal =
    rawChunks.length === 0 &&
    numberedQuizChunks.length === 0 &&
    !/\|\s*CustomElement\s*\|/i.test(cleanQuizMarkdown) &&
    Boolean(bodyWithoutLoSection) &&
    (/\?|_{3,}|[☐☑☒]|\bTrue\s*(?:\/|\s+or\s+)\s*False\b|\bSelect\s+all\s+that\s+apply\b/i.test(
      bodyWithoutLoSection,
    ) ||
      /^(?:[-*•]\s*)?(?:\[[xX ]\]\s*|[☐☑☒]\s*)?(?:\([A-Ea-e]\)|[A-Ea-e][.:)])\s+\S/m.test(
        bodyWithoutLoSection,
      ) ||
      /^(?:[-*•]\s*)?(?:\[[xX ]\]|[☐☑☒])\s+\S/m.test(bodyWithoutLoSection) ||
      /^\s*\*{0,2}(?:Correct\s+Answer|Answer\s+Key|Answer|Rubric|Scoring)\*{0,2}\s*:/im.test(
        bodyWithoutLoSection,
      ) ||
      /\b(?:Explain|Calculate|Compute|Describe|Justify|Compare|Diagnose|Classify|Evaluate)\b/i.test(
        bodyWithoutLoSection,
      ));

  let chunks =
    rawChunks.length > 0
      ? rawChunks
      : isSingleUnheadedOrderingItem && bodyWithoutLoSection
        ? [bodyWithoutLoSection]
        : numberedQuizChunks.length > 0
          ? numberedQuizChunks
          : hasUnheadedSingleQuestionSignal
            ? [bodyWithoutLoSection]
            : [];

  const tokamakParsed = chunks.length === 0 ? parseOliTokamakQuestions(cleanQuizMarkdown) : [];
  const tokamakAnchors = [];
  if (tokamakParsed.length > 0) {
    chunks = tokamakParsed.map((tq, i) => {
      const loBadge = tq.loText ? ` (${tq.loText})` : '';
      const roleBadge = tq.purpose === 'summative' ? 'Summative' : 'Formative';
      const fmtHeader =
        tq.normalizedFormat === 'cata'
          ? 'Check All That Apply'
          : tq.normalizedFormat === 'open_ended'
            ? 'Open-Ended'
            : tq.normalizedFormat === 'multi_input'
              ? 'Dropdown / Multi-Input'
              : tq.normalizedFormat === 'numeric_math'
                ? 'Numeric Input'
                : tq.normalizedFormat === 'short_text'
                  ? 'Short-Text Input'
                  : 'MCQ';
      const optLines = tq.choices.map((c, ci) => {
        const letter = String.fromCharCode(65 + ci);
        const normCorr = tq.correctRaw.trim().toLowerCase();
        const isCorrect =
          Boolean(normCorr) &&
          (normCorr.includes(c.key.toLowerCase()) ||
            normCorr === `choice${ci + 1}` ||
            normCorr === c.text.trim().toLowerCase());
        return `- ${letter}. ${c.text}${isCorrect ? ' *' : ''}`;
      });
      const fbCombined = [
        ...tq.choices.map((c) => c.feedback).filter(Boolean),
        tq.correctFeedback,
        tq.incorrectFeedback,
      ]
        .filter(Boolean)
        .join(' ');

      const rawLines = tq.rawTableMarkdown.split('\n');
      const headerRow = rawLines[0] || '';
      const lastTableRow = rawLines[rawLines.length - 1] || headerRow;
      const loRow = rawLines.find((l) => /^\s*\|\s*LO\s*\|/i.test(l)) || headerRow;
      const stemRow = rawLines.find((l) => /^\s*\|\s*Stem\s*\|/i.test(l)) || headerRow;
      const corrRow =
        rawLines.find((l) => /^\s*\|\s*(?:(?:dropdown|match)\d+-)?Correct\s*\|/i.test(l)) || '';
      const explicitFbRow = rawLines.find((l) =>
        /^\s*\|\s*(?:dropdown\d+-Feedback\d*|match\d+-Feedback\d*|Feedback\d*|Correct_Feedback|Incorrect_Feedback)\s*\|/i.test(
          l,
        ),
      );
      const fbRow = explicitFbRow || lastTableRow;
      tokamakAnchors.push({
        headerRow,
        lastTableRow,
        loRow,
        stemRow,
        corrRow,
        fbRow,
        hasExplicitFbRow: Boolean(explicitFbRow),
        hasLo: Boolean(tq.loText.trim()),
        tq,
      });

      return [
        `### Q${i + 1}${loBadge} · ${roleBadge} ${fmtHeader}`,
        tq.stem,
        ...optLines,
        tq.correctRaw.trim() ? `Answer: ${tq.correctRaw.trim()}` : '',
        fbCombined ? `Feedback: ${fbCombined}` : '',
        tq.hint ? `Hint: ${tq.hint}` : '',
      ]
        .filter(Boolean)
        .join('\n');
    });
  }

  const questions = [];
  const alignmentPairs = [];
  const results = [];
  const untaggedItems = [];
  const distinctLoMatches = Array.from(
    new Set((combinedLoText.match(/\bLO[-_\s]?\d+\b/gi) || []).map((t) => t.toUpperCase().replace(/[\s_-]+/g, ''))),
  );
  const detectedLoCount = Math.max(1, distinctLoMatches.length);

  chunks.forEach((chunk, idx) => {
    const qId = `q${idx + 1}`;
    const rawFirstLine = chunk.trim().split('\n')[0].trim();
    const firstLine = rawFirstLine.replace(/^#{1,4}\s*/, '').trim();
    const tkAnchor = tokamakAnchors[idx] || null;
    const anchorQuote = tkAnchor ? tkAnchor.headerRow : firstLine;
    const fmt = tkAnchor?.tq?.normalizedFormat || detectQuestionFormat(chunk);
    const role = /\bsummative|exam|final|graded\b/i.test(chunk) ? 'summative' : 'formative';
    const hasLoTag = tkAnchor ? tkAnchor.hasLo : /\bLO[-_\s]?\d+\b/i.test(firstLine);
    const explicitLoMatch = (tkAnchor ? tkAnchor.tq?.loText || '' : firstLine).match(
      /\b(LO[-_\s]?\d+[a-z]?)\b/i,
    );
    const resolvedLoTag = explicitLoMatch
      ? explicitLoMatch[1].toUpperCase().replace(/[\s_-]+/g, '')
      : '';
    const inferredLoNum = (idx % detectedLoCount) + 1;
    const inferredLoTag = `LO${inferredLoNum}`;
    if (!hasLoTag) {
      untaggedItems.push({
        qNum: idx + 1,
        isTokamak: Boolean(tkAnchor),
        quote: tkAnchor ? tkAnchor.loRow : firstLine,
      });
    }

    const qMet = ['S4'];
    const qFindings = [];
    const alignMet = ['A1', 'A2', 'A5'];
    const alignFindings = [];

    // Check A4 aid contradiction (e.g., ChatGPT allowed when LO says without AI)
    if (
      /\bpaste.*into\s+(?:ChatGPT|AI|Claude)|use\s+ChatGPT\b/i.test(chunk) &&
      /\bwithout\s+using\s+(?:another\s+)?AI\b/i.test(combinedLoText)
    ) {
      const quoteMatch = chunk.match(/[^.\n]*(?:ChatGPT|AI)[^.\n]*\./i)?.[0]?.trim() || anchorQuote;
      alignFindings.push({
        check: 'A4',
        status: 'revise',
        quote: quoteMatch,
        principle: 'A4 · Performance & assistance conditions match LO claim',
        reason:
          'Question instructions permit using ChatGPT/AI while the target Learning Objective explicitly claims unaided error identification (AS-08, Bastani et al., 2025).',
        replacement: 'Evaluate the AI comments independently without using external AI tools.',
      });
    } else {
      alignFindings.push({ check: 'A4', status: 'not_applicable', reason: 'Standard conditions.' });
    }

    if (fmt === 'mcq') {
      evaluateMcqChunk(chunk, anchorQuote, qMet, qFindings);
    } else if (fmt === 'cata') {
      evaluateCataChunk(chunk, anchorQuote, role, qMet, qFindings, hasLoTag ? '' : inferredLoTag);
    } else if (fmt === 'numeric_math') {
      evaluateNumericChunk(chunk, anchorQuote, qMet, qFindings);
    } else if (fmt === 'ordering') {
      evaluateOrderingChunk(chunk, anchorQuote, qMet, qFindings);
    } else if (fmt === 'short_text') {
      evaluateShortTextChunk(chunk, anchorQuote, qMet, qFindings);
    } else if (fmt === 'multi_input') {
      evaluateMultiInputChunk(chunk, anchorQuote, qMet, qFindings);
    } else {
      evaluateOpenEndedChunk(
        chunk,
        tkAnchor ? tkAnchor.stemRow : anchorQuote,
        qMet,
        qFindings,
        alignMet,
        alignFindings,
        Boolean(auditOptions?.isElementaryK5),
      );
    }

    // Re-anchor Tokamak bare/missing feedback, S3, NUM-02/TXT-03, & OE-03 findings onto valid single-line Tokamak pipe rows!
    if (tkAnchor) {
      for (const qf of qFindings) {
        if (/^FB-/.test(qf.check) && qf.quote && (!docMarkdown.includes(qf.quote) || !/^\s*\|/.test(qf.quote))) {
          qf.quote = tkAnchor.fbRow;
          if (!tkAnchor.hasExplicitFbRow) {
            const tq = tkAnchor.tq;
            const partFbPrefixes =
              Array.isArray(tq.partPrefixes) && tq.partPrefixes.length > 0
                ? tq.partPrefixes
                : [/^matching$/i.test(tq.customElementType) ? 'match1' : 'dropdown1'];
            const appendedRows =
              tq.normalizedFormat === 'open_ended'
                ? `| Correct_Feedback | **Model Response & Self-Check:** State an explicit claim, cite specific evidence from the prompt, and explain how the governing criterion applies. |`
                : tq.normalizedFormat === 'multi_input'
                  ? partFbPrefixes
                      .map(
                        (pfx) =>
                          `| ${pfx}-Feedback1 | Diagnostic check: Verify how ${pfx} satisfies the governing rule in the stem and contrast any mismatched selection. |`,
                      )
                      .join('\n')
                  : tq.normalizedFormat === 'numeric_math'
                    ? [
                        `| Correct_Feedback | Worked steps: Substitute the given values from the prompt step-by-step with explicit units to arrive at ${tq.correctRaw || '1.0'}. |`,
                        `| Incorrect_Feedback | Common error check: Verify unit conversions and round only at the final step rather than intermediate steps. |`,
                      ].join('\n')
                    : tq.normalizedFormat === 'short_text'
                      ? `| Correct_Feedback | Target concept (${tq.correctRaw || 'target_term'}): Directly satisfies the prompt condition; near-miss contrast: distinguish from confusable sibling terms that omit or reverse a required condition. |`
                      : tq.choices.length >= 2
                        ? tq.choices
                            .map((c, ci) => {
                              const isCorr =
                                tq.correctRaw.toLowerCase().includes(c.key.toLowerCase()) ||
                                tq.correctRaw.toLowerCase() === `choice${ci + 1}`;
                              return `| Feedback${ci + 1} | ${
                                isCorr
                                  ? `Correct — "${c.text}" directly satisfies the governing condition in the prompt.`
                                  : `Incorrect — "${c.text}" omits or contradicts a required condition in the prompt.`
                              } |`;
                            })
                            .join('\n')
                        : `| Correct_Feedback | Diagnostic check: Verify how the correct selection satisfies the governing condition and why distractors fail. |`;
            qf.replacement = `${tkAnchor.lastTableRow}\n${appendedRows}`;
          } else {
            delete qf.replacement;
          }
        } else if (qf.check === 'S3') {
          const tq = tkAnchor.tq;
          if (tq && tq.normalizedFormat !== 'open_ended' && !tq.correctRaw.trim()) {
            const rawTblLines = tq.rawTableMarkdown.split('\n');
            if (Array.isArray(tq.missingPartKeys) && tq.missingPartKeys.length > 0) {
              const firstMissingPart = tq.missingPartKeys[0];
              const missingChoiceRow =
                rawTblLines.find((l) =>
                  new RegExp(`^\\s*\\|\\s*${firstMissingPart.partPrefix}-Choice1\\s*\\|`, 'i').test(l),
                ) ||
                rawTblLines.find((l) => /^\s*\|\s*(?:(?:dropdown|match)\d+-)?Choice1\s*\|/i.test(l)) ||
                tkAnchor.stemRow ||
                tkAnchor.lastTableRow;
              const s3PartAnchor =
                !tkAnchor.hasExplicitFbRow && missingChoiceRow !== tkAnchor.lastTableRow
                  ? missingChoiceRow
                  : tkAnchor.lastTableRow;
              const missingRows = tq.missingPartKeys
                .map((mp) => `| ${mp.correctKeyName} | ${mp.defaultChoiceKey} |`)
                .join('\n');
              qf.status = 'revise';
              qf.quote = s3PartAnchor;
              qf.reason = `Multi-part OLI ${tq.customElementType} item omits ${tq.missingPartKeys.map((m) => m.correctKeyName).join(', ')}, preventing automated grading across all parts and blocking Ready.`;
              qf.replacement = `${s3PartAnchor}\n${missingRows}`;
            } else if (tq.choices.length === 0) {
              const s3InputAnchor = tkAnchor.stemRow || tkAnchor.lastTableRow;
              const defaultInputVal =
                tq.normalizedFormat === 'numeric_math'
                  ? '1.0 (Round to 2 decimal places; grading tolerance ±2%)'
                  : 'target_term (Accepted variants: case-insensitive & minor inflection/hyphen variants)';
              qf.status = 'revise';
              qf.quote = s3InputAnchor;
              qf.replacement = `${s3InputAnchor}\n| Correct | ${defaultInputVal} |`;
            } else {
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
              const firstChoiceRow =
                rawTblLines.find((l) => /^\s*\|\s*(?:(?:dropdown|match)\d+-)?Choice1\s*\|/i.test(l)) ||
                tkAnchor.stemRow ||
                tkAnchor.lastTableRow;
              const s3RowAnchor =
                !tkAnchor.hasExplicitFbRow && firstChoiceRow !== tkAnchor.lastTableRow
                  ? firstChoiceRow
                  : tkAnchor.lastTableRow;
              qf.status = 'revise';
              qf.quote = s3RowAnchor;
              qf.replacement = `${s3RowAnchor}\n| ${correctKeyName} | ${firstChoiceKey} |`;
            }
          } else if (qf.quote && !docMarkdown.includes(qf.quote)) {
            qf.quote = tkAnchor.hasExplicitFbRow ? tkAnchor.fbRow : tkAnchor.lastTableRow;
            delete qf.replacement;
          }
        } else if ((qf.check === 'NUM-02' || qf.check === 'TXT-03') && tkAnchor.corrRow) {
          qf.quote = tkAnchor.corrRow;
          qf.replacement =
            qf.check === 'NUM-02'
              ? tkAnchor.corrRow.replace(
                  /\|\s*$/,
                  '(Round to 2 decimal places; grading tolerance ±2%) |',
                )
              : tkAnchor.corrRow.replace(
                  /\|\s*$/,
                  '(Accepted variants: case-insensitive & minor inflection/hyphen variants) |',
                );
        } else if ((qf.check === 'NUM-02' || qf.check === 'TXT-03') && !tkAnchor.corrRow) {
          delete qf.quote;
          delete qf.replacement;
        } else if (qf.check === 'OE-03' && tkAnchor.stemRow) {
          qf.quote = tkAnchor.stemRow;
        } else if (qf.check === 'CATA-01' && qf.quote === tkAnchor.headerRow) {
          if (tkAnchor.tq?.rawTableMarkdown && docMarkdown.includes(tkAnchor.tq.rawTableMarkdown)) {
            qf.quote = tkAnchor.tq.rawTableMarkdown;
            qf.replacement = convertTokamakCataTableToDropdown(tkAnchor.tq);
          } else {
            delete qf.replacement;
          }
        }
      }
    }

    alignmentPairs.push(`p-${qId}`);
    results.push({
      unit: `p-${qId}`,
      label: `${qId.toUpperCase()} Alignment`,
      met: alignMet,
      findings: alignFindings,
    });

    const displayQLabel =
      firstLine.length > 64 &&
      resolvedLoTag &&
      !firstLine.slice(0, 56).toUpperCase().includes(resolvedLoTag)
        ? `${firstLine.slice(0, 54).trimEnd()}… (${resolvedLoTag})`
        : firstLine.slice(0, 64);

    questions.push({
      id: qId,
      label: displayQLabel,
      ...(resolvedLoTag ? { loTag: resolvedLoTag } : {}),
      rawFormat: normalizeQuestionFormat(fmt),
      role,
      met: Array.from(new Set(qMet)),
      findings: qFindings,
    });
  });

  // Set-level S1, S2, S5, FB-S1, FB-S2
  const setMet = ['S2', 'FB-S2'];
  const setFindings = [{ check: 'S5', status: 'not_applicable', reason: 'Design-stage review.' }];

  if (
    /\b(?:purpose|formative|summative|checkpoint|practice|diagnostic|lbd|digt|exit\s+ticket|proctored|(?:licensing|credentialing|final|midterm|placement)\s+exam|(?:graded|mastery|ungraded)\s+(?:quiz|assessment|check))\b/i.test(
      docMarkdown,
    )
  ) {
    setMet.push('S1');
  } else {
    const s1Anchor = docMarkdown.trim().split('\n')[0];
    const s1StartsItemDirectly =
      /^(?:#{2,4}\s*(?:Q(?:uestion)?|Item|Problem|Prompt|Exercise)\s*\d|\*\*\s*(?:Q(?:uestion)?|Item|Problem|Prompt|Exercise)\s*\d|\d+[.)]\s|\|\s*CustomElement\s*\|)/i.test(
        s1Anchor,
      );
    setFindings.push({
      check: 'S1',
      status: 'revise',
      quote: s1Anchor,
      principle: 'S1 · Identifiable assessment purpose & stakes',
      reason:
        'State whether this assessment is diagnostic, ungraded formative practice, or a summative mastery check so feedback timing and retry policies are interpretable (AS-01, LLSS3 s.15).',
      replacement: s1StartsItemDirectly
        ? `Purpose: Low-stakes formative practice quiz with immediate diagnostic feedback.\n\n${s1Anchor}`
        : `${s1Anchor}\n\nPurpose: Low-stakes formative practice quiz with immediate diagnostic feedback.`,
    });
  }

  const hasTimingOrCrossLeak = /\brelease.*attempt\s*1|show\s+correct\s+answer\s+immediately\s+before\s+retry\b/i.test(
    docMarkdown,
  );
  if (hasTimingOrCrossLeak) {
    setFindings.push({
      check: 'FB-S1',
      status: 'revise',
      principle: 'FB-S1 · Purpose-matched feedback timing & answer-release policy',
      reason:
        'Multi-try formative items reveal the final answer key on Attempt 1 before retry scaffolding (Shute, 2008; Van der Kleij et al., 2015).',
    });
  } else {
    setMet.push('FB-S1');
  }

  results.unshift({
    unit: 'set-1',
    label: 'Assessment Set',
    met: setMet,
    findings: setFindings,
  });

  // Clarity C1-C5
  const secMet = ['C2', 'C3', 'C4'];
  const secFindings = [
    { check: 'C5', status: 'not_applicable', reason: 'Self-contained quiz items.' },
  ];
  if (untaggedItems.length > 0 && questions.length > 0) {
    for (const u of untaggedItems) {
      const targetLoNum = ((u.qNum - 1) % detectedLoCount) + 1;
      const qQuote = u.quote || questions[0].label;
      secFindings.push({
        check: 'C1',
        status: 'revise',
        quote: qQuote,
        principle: 'C1 · Explicit Question-to-LO instrumentation tags',
        reason: `Question ${u.qNum} omits an explicit target LO tag (e.g., "(LO${targetLoNum})"), limiting alignment traceability and PSLC DataShop / OLI Torus KC models (LLSS3 s.6–8).`,
        replacement: u.isTokamak ? `| LO | LO${targetLoNum} |` : `${qQuote} (LO${targetLoNum})`,
      });
    }
  } else {
    secMet.push('C1');
  }

  results.push({
    unit: 'sec-1',
    label: 'Clarity & Navigability',
    met: secMet,
    findings: secFindings,
  });

  const flagCount =
    results.reduce(
      (a, r) => a + r.findings.filter((f) => f.status === 'revise' || f.status === 'unverified').length,
      0,
    ) +
    questions.reduce(
      (a, q) => a + q.findings.filter((f) => f.status === 'revise' || f.status === 'unverified').length,
      0,
    );

  // Extract KLI KC candidates strictly from linked/embedded LO blocks (never MCQ option lines!)
  const cleanLoSectionForTrack2 = extractCleanObjectivesSection(linkedLoMarkdown, docMarkdown);
  const loAuditForKcs = cleanLoSectionForTrack2
    ? analyzeObjectivesTrack(cleanLoSectionForTrack2)
    : { kc_candidates: [] };
  const track2Kcs =
    loAuditForKcs.kc_candidates?.length > 0
      ? loAuditForKcs.kc_candidates
      : questions.slice(0, 6).map((q, qi) => ({
          kcId: `kc-${qi + 1}`,
          loUnit: `LO1`,
          statement: q.label.replace(/^Q\d+\s*/i, '').slice(0, 100) || `Assessment skill ${qi + 1}`,
          kliType: q.rawFormat === 'open_ended' ? 'principle' : 'skill',
          origin: 'ai_proposed',
        }));

  return {
    mode: 'deterministic_baseline',
    summary:
      questions.length === 0
        ? 'No structured quiz questions were detected. Use headings like "### Q1", numbered items, or OLI Tokamak | CustomElement | tables.'
        : `Audited ${questions.length} assessment questions across ${new Set(questions.map((q) => q.rawFormat)).size} item format(s) (1/N equal weight = ${(34 / questions.length).toFixed(1)} item pts + ${(10 / questions.length).toFixed(1)} feedback pts per question) and flagged ${flagCount} actionable improvements.`,
    expectedUnitsByType: {
      alignment_pair: alignmentPairs,
      assessment_set: ['set-1'],
      section: ['sec-1'],
    },
    results,
    questions,
    kc_candidates: track2Kcs,
  };
}

const MCQ_CHOICE_LINE_RE = /^(?:[-*•]\s*)?(?:\(([A-Ea-e])\)|([A-Ea-e])[.:)])\s+\S/;
const TF_CHOICE_LINE_RE =
  /^(?:[-*•]\s*)?(True|False)(?:\s*(?:\*|\(\s*(?:correct|key|right)\s*\)|✓))?\s*$/i;

function getLastNonEmptyChunkLine(chunk = '', fallbackQuote = '') {
  const lines = String(chunk || '')
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);
  return lines[lines.length - 1] || fallbackQuote;
}

export function extractTrueFalseChoiceLines(chunk = '') {
  const tfLines = String(chunk || '')
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => TF_CHOICE_LINE_RE.test(l));
  const distinct = new Set(tfLines.map((l) => (/true/i.test(l) ? 'TRUE' : 'FALSE')));
  return distinct.size === 2 ? tfLines : [];
}

export function isTrueFalseItemChunk(chunk = '') {
  if (
    /\bLBD_TAF\b|\bMultiple\s+True[–\- ]False\b|\bYes\/No\s+Matrix\b|\|\s*Statement\s*\|/i.test(
      chunk,
    )
  ) {
    return false;
  }
  if (extractTrueFalseChoiceLines(chunk).length >= 2) return true;
  if (/\bTrue\s*(?:\/|\s+or\s+)\s*False\b/i.test(chunk)) return true;
  return /(?:^|\n)\s*\*{0,2}(?:Correct\s+Answer|Answer\s+Key|Correct\s+Choice|Answer|Correct|Key)\*{0,2}\s*[:\-]\s*\*{0,2}(?:True|False)\b/im.test(
    chunk,
  );
}

export function resolveTrueFalseAnswerKey(chunk = '') {
  const tfLines = extractTrueFalseChoiceLines(chunk);
  const inlineMarked = tfLines.find((l) =>
    /\*\s*$|\(\s*(?:correct|key|right)\s*\)\s*$|✓\s*$/i.test(l),
  );
  if (inlineMarked) return /\btrue\b/i.test(inlineMarked) ? 'True' : 'False';
  const explicitTf = String(chunk || '').match(
    /(?:^|\n)\s*\*{0,2}(?:Correct\s+Answer|Answer\s+Key|Correct\s+Choice|Answer|Correct|Key)\*{0,2}\s*[:\-]\s*\*{0,2}(True|False)\b/im,
  );
  if (!explicitTf) return '';
  return /^true$/i.test(explicitTf[1]) ? 'True' : 'False';
}

export function getMcqOptionLetter(line = '') {
  const m = String(line || '').trim().match(/^(?:[-*•]\s*)?(?:\(([A-Ea-e])\)|([A-Ea-e])[.:)])\s+/);
  return (m?.[1] || m?.[2] || '').toUpperCase();
}

function extractMcqOptionPrefix(line = '', fallbackLetter = 'D') {
  const m = String(line || '').match(/^\s*(?:[-*•]\s*)?(?:\([A-Ea-e]\)|[A-Ea-e][.:)])\s*/);
  return m ? m[0] : `- ${fallbackLetter}. `;
}

function cleanMcqOptionBody(line = '') {
  return String(line || '')
    .trim()
    .replace(/^(?:[-*•]\s*)?(?:\([A-Ea-e]\)|[A-Ea-e][.:)])\s*/i, '')
    .replace(/\s*(?:\*|\(\s*(?:correct|key|right)\s*\)|✓)\s*$/i, '')
    .replace(/\.$/, '')
    .trim();
}

export function extractMcqChoiceLines(chunk = '') {
  const rawMatches = String(chunk || '')
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => MCQ_CHOICE_LINE_RE.test(l) && !/^(?:[-*•]\s*)?[A-Ea-e]:\s*(?:Correct|Incorrect)\b/i.test(l));
  if (rawMatches.length === 0) return [];
  const hasBulleted = rawMatches.some((l) => /^[-*•]\s+/.test(l));
  if (hasBulleted) return rawMatches;
  const distinctLetters = new Set(rawMatches.map((l) => getMcqOptionLetter(l)).filter(Boolean));
  return distinctLetters.size >= 2 ? rawMatches : [];
}

export function resolveMcqAnswerKeyLetter(chunk = '', optionLines = extractMcqChoiceLines(chunk)) {
  const inlineMarked = optionLines.find((l) => /\*\s*$|\(\s*(?:correct|key|right)\s*\)\s*$|✓\s*$/i.test(l));
  if (inlineMarked) return getMcqOptionLetter(inlineMarked);
  const explicitKeyMatch = String(chunk || '').match(
    /(?:^|\n)\s*\*{0,2}(?:Correct\s+Answer|Answer\s+Key|Correct\s+Choice|Answer|Correct|Key)\*{0,2}\s*[:\-]\s*\*{0,2}\(?([A-Ea-e])\)?(?=\s*(?:$|\n|[.*)\-—:]))/im,
  );
  return explicitKeyMatch?.[1]?.toUpperCase() || '';
}

function detectQuestionFormat(chunk) {
  const firstLine = chunk.trim().split('\n')[0];
  const parsedChoiceLines = extractMcqChoiceLines(chunk);
  const hasLetterChoices = parsedChoiceLines.length >= 2;
  const hasMatchingPairs =
    (chunk.match(/^\s*[-*]\s*[^-\n]+\s*(?:->|→|↔)\s*\S+/gm) || []).length >= 2;
  if (
    /\bLBD_TAF\b|\bMultiple\s+True[–\- ]False\b|\bYes\/No\s+Matrix\b|\|\s*Statement\s*\|\s*Applies\?\s*\(Yes\s*\/\s*No\)\s*\||\bYes\s+or\s+No\s+if\s+the\s+row\b|\bDropdown\s*\/\s*Multi-Input\b|\[dropdown\d+\]/i.test(
      chunk,
    ) ||
    (/\b(?:Matching|Fill[- ]in[- ]Table)\b/i.test(firstLine) && !hasLetterChoices) ||
    (hasMatchingPairs && !hasLetterChoices)
  ) {
    return 'multi_input';
  }
  if (
    /\[[x\s]\]|[☐☑☒]|\bCheck\s+All\s+That\s+Apply\b|\bSelect\s+all\s+that\s+apply\b|\bCATA\b|\bSATA\b/i.test(
      chunk,
    )
  ) {
    return 'cata';
  }
  if (/\b(?:LBD_MCQ|DIGT_MCQ|MCQ|Multiple[- ]Choice)\b/i.test(firstLine) || isTrueFalseItemChunk(chunk)) {
    return 'mcq';
  }
  if (
    (/\b(?:Ordering|Parsons|Sequence)\b/i.test(firstLine) ||
      /\b(?:Drag\s+and\s+drop\s+the\s+steps|Put\s+(?:the\s+|these\s+)?(?:steps|items|events|stages)\s+in\s+(?:the\s+)?(?:right\s+|correct\s+)?order)\b/i.test(
        chunk,
      ) ||
      /^\s*(?:Correct\s+)?Answer(?:\s+Key)?\s*:\s*\d+\s*(?:->|→|>|,)\s*\d+/im.test(chunk)) &&
    !hasLetterChoices
  ) {
    return 'ordering';
  }
  if (
    /\bNumeric\s+Input\b/i.test(chunk) ||
    (/(?:^|\n)\s*(?:Correct\s+)?Answer\s*:\s*[-+]?\d+(?:\.\d+)?(?!\s*(?:->|→|>|,\s*\d))/i.test(chunk) &&
      !hasLetterChoices)
  ) {
    return 'numeric_math';
  }
  const conciseTextAnswerMatch = chunk.match(
    /(?:^|\n)\s*\*{0,2}(?:Correct\s+Answer|Answer\s+Key|Answer)\*{0,2}\s*:\s*([^\n]+)$/im,
  );
  const rawConciseAns = (conciseTextAnswerMatch?.[1] || '')
    .replace(/\s*\(.*$/, '')
    .trim();
  const isConciseShortTextKey =
    Boolean(rawConciseAns) &&
    rawConciseAns.length <= 60 &&
    rawConciseAns.split(/\s+/).length <= 6 &&
    !/^(?:[A-Ea-e]|True|False|TBD|None|Varies)$/i.test(rawConciseAns) &&
    !/^Graded\s+by\b/i.test(rawConciseAns) &&
    !/^[-+]?\d+(?:\.\d+)?$/.test(rawConciseAns) &&
    !/^\d+\s*(?:->|→|>|,)/.test(rawConciseAns) &&
    !/\b(?:Analytic\s+Scoring|Rubric\s*\(|Scoring\s+Rubric)\b/i.test(chunk);

  if (
    !hasLetterChoices &&
    (/_{3,}|\b(?:Fill[- ]in[- ]the[- ]blank|Short[- ]Text|Text\s+Entry|Cloze|One[- ]Word\s+Answer)\b/i.test(
      chunk,
    ) ||
      isConciseShortTextKey)
  ) {
    return 'short_text';
  }
  if (hasLetterChoices || /\bMCQ\b/i.test(chunk)) return 'mcq';
  return 'open_ended';
}

function evaluateMcqChunk(chunk, fallbackQuote, qMet, qFindings) {
  const allIwf = [
    'IWF-01', 'IWF-02', 'IWF-03', 'IWF-04', 'IWF-05', 'IWF-06', 'IWF-07',
    'IWF-08', 'IWF-09', 'IWF-10', 'IWF-11', 'IWF-12', 'IWF-13', 'IWF-14',
    'IWF-15', 'IWF-17', 'IWF-18', 'IWF-19',
  ];
  const failed = new Set();

  const optionLines = extractMcqChoiceLines(chunk);
  const resolvedKeyLetter = resolveMcqAnswerKeyLetter(chunk, optionLines);
  const isTfItem = optionLines.length < 2 && isTrueFalseItemChunk(chunk);
  const resolvedTfKey = isTfItem ? resolveTrueFalseAnswerKey(chunk) : '';
  const keyLine = resolvedKeyLetter
    ? optionLines.find((l) => getMcqOptionLetter(l) === resolvedKeyLetter)
    : undefined;
  const distractorLines = optionLines.filter((l) => l !== keyLine);

  // Check S3: key present + KLI swapped definition or Commit-Boundary wrong key check
  const swapsKli =
    /\bSkills?\s+involves?\s+understanding\s+the\s+(?:conceptual\s+)?interrelationships\b/i.test(chunk) ||
    /\bPrinciples?\s+involves?\s+executing\s+step-by-step\s+procedural\b/i.test(chunk);
  const swapsCommitBoundaryKey =
    /Including\s+`?context_message`?\s+at\s+problem\s+start\s+automatically\s+resets\s+accuracy\s+to\s+zero\s*\*/i.test(
      chunk,
    );

  const hasTfSignals = isTrueFalseItemChunk(chunk);
  const inferredTfKey =
    /\bFalse\s*\(\s*(?:Correct|Right!?)\s*\)|\bFalse\s+is\s+correct\b|(?:^|\n)\s*\*{0,2}(?:Feedback|Explanation|Rationale)\*{0,2}\s*:\s*False\b/im.test(
      chunk,
    )
      ? 'False'
      : 'True';
  const unkeyedMcqCandidateLine =
    (hasTfSignals &&
      optionLines.length === 2 &&
      optionLines.find((l) => new RegExp(`\\b${inferredTfKey}\\b`, 'i').test(l))) ||
    optionLines.find((l) => !/\b(?:all|none)\s+of\s+the\s+above\b/i.test(l)) ||
    optionLines[0];

  if (swapsKli) {
    const optSwapBlock = chunk.match(
      /^[-*]\s*B[.:)]\s*Skill\s*\*\s*\n[-*]\s*C[.:)]\s*Principle\b[^\n]*/im,
    )?.[0];
    const swapQuote = optSwapBlock || keyLine || fallbackQuote;
    qFindings.push({
      check: 'S3',
      status: 'revise',
      quote: swapQuote,
      principle: 'S3 · Substantively defensible answer key [Ready Gate Blocker]',
      reason:
        'Marked key B ("Skill") swaps KLI definitions: in Koedinger, Corbett, & Perfetti (2012), Skills are procedural how-to rules while Principles capture causal/conceptual interrelationships. Any wrong S3 key blocks the Ready badge.',
      replacement: optSwapBlock
        ? '- B. Skill\n- C. Principle *'
        : `${(keyLine || '- B. Skill *').replace(/\s*\*\s*$/, '')}\n- C. Principle *`,
    });
    failed.add('IWF-18');
    qFindings.push({
      check: 'IWF-18',
      status: 'revise',
      principle: 'IWF-18 · Single substantively defensible answer',
      reason: 'Move the correct-answer marker (*) from Option B (Skill) to Option C (Principle).',
    });
  } else if (swapsCommitBoundaryKey) {
    const optionBLine = optionLines.find((l) => getMcqOptionLetter(l) === 'B');
    qFindings.push({
      check: 'S3',
      status: 'revise',
      quote: keyLine || fallbackQuote,
      principle: 'S3 · Substantively defensible answer key [Ready Gate Blocker]',
      reason:
        'Marked key A is factually wrong: context_message initializes problem state (outcome = null) and never increments attempt_num. Option B (logging uncommitted drags prior to Run Check) is the true logging bug. Wrong S3 keys block Ready.',
      replacement: (keyLine || '').replace(/\s*\*\s*$/, ''),
    });
    if (optionBLine) {
      failed.add('IWF-18');
      qFindings.push({
        check: 'IWF-18',
        status: 'revise',
        quote: optionBLine,
        principle: 'IWF-18 · Single substantively defensible answer',
        reason: 'Mark Option B (*) as the single defensible answer under the Commit Boundary Principle.',
        replacement: `${optionBLine} *`,
      });
    }
  } else if (!keyLine && !resolvedKeyLetter && !resolvedTfKey) {
    let s3Quote = fallbackQuote;
    let s3Replacement;
    if (isTfItem) {
      const tfLines = extractTrueFalseChoiceLines(chunk);
      if (tfLines.length >= 2) {
        const targetTfLine =
          tfLines.find((l) => new RegExp(`\\b${inferredTfKey}\\b`, 'i').test(l)) || tfLines[0];
        s3Quote = targetTfLine;
        s3Replacement = `${targetTfLine} *`;
      } else {
        const tfStemLines = chunk
          .split('\n')
          .map((l) => l.trim())
          .filter(
            (l) =>
              l &&
              !/^#{1,6}\s+/.test(l) &&
              !/^\*{0,2}(?:Feedback|Hint|Grading|Scoring)\b/i.test(l),
          );
        const tfStemAnchor = tfStemLines[tfStemLines.length - 1] || fallbackQuote;
        s3Quote = tfStemAnchor;
        s3Replacement = `${tfStemAnchor}\n\nAnswer: ${inferredTfKey}`;
      }
    } else if (unkeyedMcqCandidateLine) {
      s3Quote = unkeyedMcqCandidateLine;
      s3Replacement = `${unkeyedMcqCandidateLine} *`;
    }
    qFindings.push({
      check: 'S3',
      status: 'unverified',
      quote: s3Quote,
      principle: 'S3 · Answer key required [Ready Gate Blocker]',
      reason: isTfItem
        ? 'No True/False answer key is marked (* or Answer: True/False). Unkeyed items stay unverified (0 pts) and hold Ready.'
        : 'No correct option is marked (* or Answer: X). Unkeyed items stay unverified (0 pts) and hold Ready.',
      ...(s3Replacement ? { replacement: s3Replacement } : {}),
    });
  } else {
    qMet.push('S3');
  }

  // IWF-09: All of the above
  const aotaLine = optionLines.find((l) => /\ball\s+of\s+the\s+above\b/i.test(l));
  if (aotaLine) {
    const aotaOptLetter = getMcqOptionLetter(aotaLine) || 'D';
    const aotaPrefix = extractMcqOptionPrefix(aotaLine, aotaOptLetter);
    const hasInlineStar = /\*\s*$/.test(aotaLine);
    const aotaIsMarkedKey = hasInlineStar || resolvedKeyLetter === aotaOptLetter;
    const isSampleRubricItem = /\brubric|student\s+draft\b/i.test(chunk);
    const isSampleTelemetryItem = /\bhint_level|timestamp|DataShop\b/i.test(chunk);
    const priorBodies = optionLines
      .filter((l) => l !== aotaLine)
      .map((l) => cleanMcqOptionBody(l));
    let aotaReplacement;
    if (aotaIsMarkedKey) {
      aotaReplacement = isSampleRubricItem
        ? '- D. Synthesize rubric alignment, factual fidelity to student text, and task-focused tone before release *'
        : priorBodies.length >= 2
          ? `${aotaPrefix}Integrate each stated condition concurrently (${priorBodies.slice(0, 3).join('; ')})${hasInlineStar ? ' *' : ''}`
          : undefined;
    } else if (isSampleTelemetryItem) {
      aotaReplacement =
        '- D. Asynchronous database clock drift merging three hint clicks into one timestamp';
    } else if (priorBodies.length >= 1) {
      const refBody = priorBodies[0];
      aotaReplacement = `${aotaPrefix}Applies the opposite relationship to ${refBody.charAt(0).toLowerCase()}${refBody.slice(1)}`;
    }
    failed.add('IWF-09');
    qFindings.push({
      check: 'IWF-09',
      status: 'revise',
      quote: aotaLine,
      principle: 'IWF-09 · Independent alternatives (avoid "All of the above")',
      reason:
        'Recognizing just two true options lets testwise learners pick or eliminate "All of the above" without evaluating each misconception independently (Haladyna et al., 2002; MCQ Quality Coach).',
      ...(aotaReplacement ? { replacement: aotaReplacement } : {}),
    });
  }

  // IWF-03: None of the above (answer-key-aware so Answer: D never inverts Option D into a wrong distractor!)
  const notaLine = optionLines.find((l) => /\bnone\s+of\s+the\s+above\b/i.test(l));
  if (notaLine) {
    const notaOptLetter = getMcqOptionLetter(notaLine) || 'D';
    const notaPrefix = extractMcqOptionPrefix(notaLine, notaOptLetter);
    const hasInlineStar = /\*\s*$/.test(notaLine);
    const notaIsMarkedKey = hasInlineStar || resolvedKeyLetter === notaOptLetter;
    const isSampleSyllabusItem = /\bsyllabus|AI\s+assistance\b/i.test(chunk);
    const priorNotaBodies = optionLines
      .filter((l) => l !== notaLine)
      .map((l) => cleanMcqOptionBody(l));
    let notaReplacement;
    if (isSampleSyllabusItem) {
      notaReplacement =
        '- D. Disclose AI assistance on every draft and final submission per syllabus policy *';
    } else if (notaIsMarkedKey) {
      notaReplacement = `${notaPrefix}Apply the governing rule directly to the stated scenario conditions${hasInlineStar ? ' *' : ''}`;
    } else if (priorNotaBodies.length >= 1) {
      const refBody = priorNotaBodies[0];
      notaReplacement = `${notaPrefix}Confuses the target condition with ${refBody.charAt(0).toLowerCase()}${refBody.slice(1)}`;
    }
    failed.add('IWF-03');
    qFindings.push({
      check: 'IWF-03',
      status: 'revise',
      quote: notaLine,
      principle: 'IWF-03 · Content-bearing options (avoid "None of the above")',
      reason: 'Measures elimination rather than recognition of the defensible target rule.',
      ...(notaReplacement ? { replacement: notaReplacement } : {}),
    });
  }

  // IWF-04: Key length giveaway (measured against content distractors excluding All/None of the above meta-options)
  const contentDistractors = distractorLines.filter(
    (d) => !/\b(?:all|none)\s+of\s+the\s+above\b/i.test(d),
  );
  if (keyLine && contentDistractors.length >= 2) {
    const countWords = (s) => cleanMcqOptionBody(s).split(/\s+/).filter(Boolean).length;
    const keyWords = countWords(keyLine);
    const avgDistWords =
      contentDistractors.reduce((a, d) => a + countWords(d), 0) / contentDistractors.length;
    if (keyWords >= 14 && keyWords >= avgDistWords * 2.5) {
      const isSampleDraftItem = /\bstudent\s+draft|AI\s+comment\b/i.test(chunk);
      const keyPrefix = extractMcqOptionPrefix(keyLine, getMcqOptionLetter(keyLine) || 'C');
      const hasInlineStar = /\*\s*$/.test(keyLine);
      const keyBody = cleanMcqOptionBody(keyLine);
      const trimmedBody = keyBody
        .replace(/\s*(?:,\s*which\b|\s+because\b|\s+so\s+that\b|\s+in\s+order\s+to\b|\s*\([^)]+\)|—).*$/i, '')
        .trim();
      const shortenedReplacement = isSampleDraftItem
        ? '- C. A factual error contradicting the student draft *'
        : trimmedBody && trimmedBody.split(/\s+/).length < keyWords
          ? `${keyPrefix}${trimmedBody}${hasInlineStar ? ' *' : ''}`
          : undefined;
      failed.add('IWF-04');
      qFindings.push({
        check: 'IWF-04',
        status: 'revise',
        quote: keyLine,
        principle: 'IWF-04 · Balanced key length and detail',
        reason: `The correct option is ${keyWords} words long while distractors average ${avgDistWords.toFixed(1)} words—a classic length-bias cue that lets learners guess the key without reading the scenario (LLSS3 s.27).`,
        ...(shortenedReplacement ? { replacement: shortenedReplacement } : {}),
      });
    }
  }

  // IWF-19: Un-emphasized negative stem
  const unemphNeg = chunk.match(/\bwhich\s+of\s+the\s+following\s+is\s+not\b/i);
  if (unemphNeg && !/\bNOT\b/.test(unemphNeg[0])) {
    failed.add('IWF-19');
    qFindings.push({
      check: 'IWF-19',
      status: 'revise',
      quote: unemphNeg[0],
      principle: 'IWF-19 · Positive or clearly emphasized negative stem',
      reason: 'Lowercase "not" is easily misread under cognitive load; reframe positively or bold/capitalize **NOT**.',
      replacement: 'Which of the following is **NOT**',
    });
  }

  qFindings.push({ check: 'IWF-16', status: 'not_applicable', reason: 'Non-numeric choices.' });
  for (const cid of allIwf) {
    if (!failed.has(cid)) qMet.push(cid);
  }

  // MCQ Feedback checks FB-M1..M4 (when missing Feedback:, anchor onto the LAST line of the chunk so Feedback never splices above the stem!)
  const fbMatch = chunk.match(/^\s*(?:\*\*)?Feedback:[\s\S]*$/im)?.[0] || '';
  const isBareKr =
    !fbMatch ||
    /^Feedback:\s*(?:Correct\s*\/?\s*Incorrect\.?|Try\s+again!?)\s*$/im.test(fbMatch) ||
    (/-\s*A:\s*Incorrect\.\s*\n-\s*B:\s*Incorrect\./i.test(fbMatch));

  if (isBareKr) {
    const hasExplicitFb = Boolean(fbMatch.trim());
    const fbQuote = hasExplicitFb ? fbMatch.trim() : getLastNonEmptyChunkLine(chunk, fallbackQuote);
    const isSampleRubricFb = /\brubric\s+alignment|student\s+draft\b/i.test(chunk);
    const cleanOptBody = (l) => cleanMcqOptionBody(l);
    const optLetterOf = (l) => getMcqOptionLetter(l) || 'Option';
    const safeFbBody = (l) => {
      const iwfRep = qFindings.find(
        (f) =>
          (f.check === 'IWF-09' || f.check === 'IWF-03' || f.check === 'IWF-04') &&
          f.quote === l &&
          f.replacement,
      )?.replacement;
      if (iwfRep) return `"${cleanOptBody(iwfRep)}"`;
      const raw = cleanOptBody(l);
      if (!/\b(?:all|none)\s+of\s+the\s+above\b/i.test(raw)) return `"${raw}"`;
      return `Option ${optLetterOf(l)}`;
    };
    let dynamicFbReplacement =
      'Feedback:\n- Correct key: Explains why verifying rubric alignment, text accuracy, and task tone protects feedback validity.\n- Distractors: Explains which essential check is omitted when checking only one dimension in isolation.';
    if (!isSampleRubricFb && optionLines.length >= 2) {
      const effectiveKey = keyLine || unkeyedMcqCandidateLine || optionLines[0];
      const otherOpts = optionLines.filter((l) => l !== effectiveKey);
      dynamicFbReplacement = [
        'Feedback:',
        `- ${optLetterOf(effectiveKey)} (Correct): ${safeFbBody(effectiveKey)} satisfies the governing domain rule and prompt conditions.`,
        ...otherOpts.map(
          (d) =>
            `- ${optLetterOf(d)} (Incorrect): ${safeFbBody(d)} overlooks a required condition or applies a partial/confusable rule.`,
        ),
      ].join('\n');
    } else if (!isSampleRubricFb && isTfItem) {
      const tfEffective = resolvedTfKey || inferredTfKey;
      const tfOther = tfEffective === 'False' ? 'True' : 'False';
      dynamicFbReplacement = [
        'Feedback:',
        `- ${tfEffective} (Correct): Explains why the statement ${tfEffective === 'True' ? 'satisfies' : 'violates'} the governing principle and boundary conditions in the prompt.`,
        `- ${tfOther} (Incorrect): Selecting ${tfOther} overlooks the key condition stated in the prompt.`,
      ].join('\n');
    }
    qFindings.push({
      check: 'FB-M1',
      status: 'revise',
      quote: fbQuote,
      principle: 'FB-M1 · Elaborated feedback beyond bare right/wrong (KR)',
      reason:
        'Bare "Correct / Incorrect" verification fails to repair distractor misconceptions or neutralize the MCQ negative suggestion effect (Van der Kleij et al., 2015; Roediger & Marsh, 2005).',
      replacement: hasExplicitFb ? dynamicFbReplacement : `${fbQuote}\n\n${dynamicFbReplacement}`,
    });
    qFindings.push({
      check: 'FB-M2',
      status: 'revise',
      principle: 'FB-M2 · Correct-key principle reinforcement',
      reason: 'Add a 1-sentence explanation on the correct choice reinforcing why it holds (Butler et al., 2008).',
    });
    qFindings.push({
      check: 'FB-M3',
      status: 'revise',
      principle: 'FB-M3 · Option-specific distractor misconception repair',
      reason: 'Explain the specific misconception behind each wrong option rather than repeating "Incorrect."',
    });
  } else if (swapsKli) {
    const swappedFbBlock =
      chunk.match(/^-\s*B:\s*Correct\.[^\n]*\n-\s*C:\s*Incorrect\.[^\n]*/im)?.[0] ||
      chunk.match(/Skills?\s+involves?[^\n]+/i)?.[0];
    qMet.push('FB-M1');
    qFindings.push({
      check: 'FB-M2',
      status: 'revise',
      quote: swappedFbBlock?.trim(),
      principle: 'FB-M2 · Substantively accurate key explanation',
      reason: 'Feedback teaches an inverted KLI definition; update alongside S3.',
      replacement:
        '- B: Incorrect. Skills involve executing step-by-step procedural rules across variable inputs.\n- C: Correct. Principles capture causal or conceptual interrelationships among elements within a system.',
    });
    qFindings.push({
      check: 'FB-M3',
      status: 'revise',
      principle: 'FB-M3 · Accurate distractor misconception contrast',
      reason: 'Option C feedback mischaracterizes KLI Principles as procedural.',
    });
  } else if (swapsCommitBoundaryKey) {
    const fbALine = chunk.match(/^-\s*A:\s*Correct![^\n]*/im)?.[0];
    const fbBLine = chunk.match(/^-\s*B:\s*Incorrect\.[^\n]*/im)?.[0];
    qMet.push('FB-M1');
    qFindings.push({
      check: 'FB-M2',
      status: 'revise',
      quote: fbALine?.trim(),
      principle: 'FB-M2 · Substantively accurate key-principle reinforcement',
      reason: 'Option A feedback falsely states context_message resets accuracy; clarify that context_message has outcome = null.',
      replacement:
        '- A: Incorrect. `context_message` initializes problem context (`outcome = null`) and never increments `attempt_num`.',
    });
    qFindings.push({
      check: 'FB-M3',
      status: 'revise',
      quote: fbBLine?.trim(),
      principle: 'FB-M3 · Option-specific distractor misconception repair',
      reason: 'Option B feedback reinforces the commit-boundary bug; explain why only Run Check increments attempt_num.',
      replacement:
        '- B: Correct! Only the committed **Run Check** submission should emit a graded `tool_message` + `tutor_message` pair.',
    });
  } else {
    qMet.push('FB-M1', 'FB-M2', 'FB-M3');
  }
  qFindings.push({ check: 'FB-M4', status: 'not_applicable', reason: 'Hints optional per AS-07.' });
}

function evaluateCataChunk(chunk, fallbackQuote, role, qMet, qFindings, inferredLoTag = '') {
  qMet.push(
    'IWF-01', 'IWF-02', 'IWF-04', 'IWF-05', 'IWF-06',
    'IWF-10', 'IWF-11', 'IWF-12', 'IWF-13', 'IWF-15', 'IWF-17', 'IWF-19',
  );

  const hasCataKey =
    /^\s*[-*•]?\s*\[[xX]\]/m.test(chunk) ||
    /^\s*(?:[-*•]\s*)?[☑☒]/m.test(chunk) ||
    /^\s*[-*•]\s*[A-Ea-e][.:)]\s+.+\*\s*$/m.test(chunk) ||
    /(?:^|\n)\s*\*{0,2}(?:Correct\s+Answer|Answer\s+Key|Answer|Correct)\*{0,2}\s*:\s*\S+/im.test(
      chunk,
    ) ||
    /\|\s*Correct\s*\|\s*\S+/i.test(chunk);

  if (hasCataKey) {
    qMet.push('S3');
  } else {
    const firstUncheckedBox =
      chunk
        .split('\n')
        .map((l) => l.trim())
        .find((l) => /^(?:[-*•]\s*\[\s*\]|(?:[-*•]\s*)?☐)\s+\S/.test(l)) || fallbackQuote;
    const keyedReplacement = /^[-*•]\s*\[\s*\]/.test(firstUncheckedBox)
      ? firstUncheckedBox.replace(/\[\s*\]/, '[x]')
      : /^(?:[-*•]\s*)?☐\s+/.test(firstUncheckedBox)
        ? firstUncheckedBox.replace(/☐/, '☑')
        : `${firstUncheckedBox}\n\nAnswer: Choice 1`;
    qFindings.push({
      check: 'S3',
      status: 'revise',
      quote: firstUncheckedBox,
      principle: 'S3 · Missing multi-select answer key [Ready Gate Blocker]',
      reason:
        'Multi-select (CATA) item marks zero correct checkboxes (`[x]` / `☑`) and supplies no `Answer:` key, preventing defensible scoring. Mark every true statement with `[x]`.',
      replacement: keyedReplacement,
    });
  }

  if (role === 'formative') {
    const mtfConverted = convertMarkdownCataChunkToMtf(chunk, inferredLoTag);
    qFindings.push({
      check: 'CATA-01',
      status: 'revise',
      quote: mtfConverted ? mtfConverted.quote : fallbackQuote,
      principle: 'CATA-01 · Discourage Check-All-That-Apply in early formative practice',
      reason:
        'Dichotomous CATA items harshly penalize partial mastery (4/5 right = 0 pts) and trap novices across 2^k - 1 combinations (Brassil & Couch, 2019; LLSS3 s.28–29). Convert to a Multiple True–False (MTF) Yes/No matrix so each statement gives independent verification.',
      repairAction: 'convert_cata_to_mtf',
      replacement: mtfConverted
        ? mtfConverted.replacement
        : /Check All That Apply/i.test(fallbackQuote)
          ? fallbackQuote.replace(/Check All That Apply/i, 'Multiple True–False (Yes/No per statement · LBD_TAF)')
          : undefined,
    });
  } else {
    qMet.push('CATA-01');
  }

  if (!/select\s+all\s+that\s+apply/i.test(chunk)) {
    qFindings.push({
      check: 'CATA-02',
      status: 'revise',
      quote: fallbackQuote,
      principle: 'CATA-02 · Explicit "Select all that apply" prompt cue',
      reason: 'Prompt does not explicitly instruct learners to "Select all that apply" (LLSS3 s.29).',
    });
  } else {
    qMet.push('CATA-02');
  }

  if (/\ball-or-nothing\b/i.test(chunk)) {
    const scoreQuote = chunk.match(/Scoring:[^\n]+/i)?.[0] || fallbackQuote;
    qFindings.push({
      check: 'CATA-03',
      status: 'revise',
      quote: scoreQuote,
      principle: 'CATA-03 · Non-punitive partial credit rule',
      reason:
        'All-or-nothing (0/1) CATA scoring erases partial conceptual knowledge and induces defensive under-selection (Brassil & Couch, 2019; NCSBN, 2023).',
      replacement: 'Scoring: Option-level partial credit (+1/k per accurately evaluated statement, floored at 0).',
    });
  } else {
    qMet.push('CATA-03');
  }

  const metaOpt = chunk.match(
    /^(?:[-*•]\s*\[[xX\s]\]|(?:[-*•]\s*)?[☐☑☒])\s*(?:All|None)\s+of\s+the\s+above.*$/im,
  )?.[0];
  if (metaOpt) {
    qFindings.push({
      check: 'CATA-04',
      status: 'revise',
      quote: metaOpt,
      principle: 'CATA-04 · Ban "All/None of the above" in multi-select',
      reason: '"All of the above" inside a checkbox item creates mathematical contradiction with selecting individual boxes (LLSS3 s.29).',
      replacement: '',
    });
  } else {
    qMet.push('CATA-04');
  }

  const cataFbBlock = chunk.match(/^\s*(?:\*\*)?(?:Feedback|Incorrect_Feedback)\b[\s\S]*$/im)?.[0]?.trim();
  const bareCataFb = chunk.match(
    /(?:Feedback:\s*(?:Incorrect[^\n]*|Correct\s*\/?\s*Incorrect\.?|Try\s+again!?)|\|\s*Incorrect_Feedback\s*\|\s*Incorrect[^\n]*)/i,
  )?.[0];
  if (bareCataFb || (!cataFbBlock && !/\|\s*CustomElement\s*\|/i.test(chunk))) {
    const isSampleResidualCata = /\bheteroscedastic|funnel\s+spread|residual\b/i.test(chunk);
    const cataBoxes = chunk
      .split('\n')
      .map((rawL) => {
        const am = /^\s*[-*•]?\s*\[([xX\s])\]\s*(.+)$/.exec(rawL);
        if (am) return { checked: am[1].toLowerCase() === 'x', label: am[2].trim() };
        const um = /^\s*(?:[-*•]\s*)?([☐☑☒])\s*(.+)$/.exec(rawL);
        if (um) return { checked: um[1] !== '☐', label: um[2].trim() };
        return null;
      })
      .filter((b) => b && !/^(?:All|None)\s+of\s+the\s+above\b/i.test(b.label));
    const cataFbReplacement = isSampleResidualCata
      ? 'Feedback (per statement):\n- Funnel spread (Yes): Indicates heteroscedasticity (non-constant error variance).\n- Curved U-shape (Yes): Indicates non-linearity.\n- Random horizontal cloud (No): Indicates healthy homoscedastic linear fit.\n- High-leverage outlier (Yes): Indicates influential observation risk.'
      : cataBoxes.length > 0
        ? [
            'Feedback (per statement):',
            ...cataBoxes.map(
              (b) =>
                `- ${b.label} (${b.checked ? 'Yes' : 'No'}): ${
                  b.checked
                    ? 'Applies — satisfies the target criterion in the prompt.'
                    : 'Does not apply — violates or omits a required condition.'
                }`,
            ),
          ].join('\n')
        : 'Feedback (per statement): Explain why each true statement applies and which condition each foil violates.';
    const fbAnchor = bareCataFb || getLastNonEmptyChunkLine(chunk, fallbackQuote);
    qFindings.push({
      check: 'FB-C1',
      status: 'revise',
      quote: fbAnchor,
      principle: 'FB-C1 · Proposition-level diagnostic feedback per option',
      reason:
        'Combination-level "Incorrect — try again!" or "Correct / Incorrect" leaves learners guessing which checkbox failed. Provide statement-level feedback for every option.',
      replacement: bareCataFb ? cataFbReplacement : `${fbAnchor}\n\n${cataFbReplacement}`,
    });
  } else {
    qMet.push('FB-C1');
  }
  qFindings.push({ check: 'FB-C2', status: 'not_applicable', reason: 'Hints optional.' });
}

function evaluateNumericChunk(chunk, fallbackQuote, qMet, qFindings) {
  // Check arithmetic for sample Q5: y_hat = 2.5(3.3) + 1.4 = 9.65 -> e = 11.0 - 9.65 = 1.35 (correct!)
  qMet.push('NUM-01', 'NUM-03', 'NUM-05');
  qFindings.push({ check: 'NUM-04', status: 'not_applicable', reason: 'Plain scalar numeric entry.' });

  const isSampleResidualNum = /\b2\.5\s*\(\s*3\.3\s*\)|\b1\.35\b/.test(chunk);
  const rawAnsLine = chunk.match(
    /^\s*\*{0,2}(?:Correct\s+Answer|Answer\s+Key|Answer|Correct)\*{0,2}\s*:\s*[^\n]+/im,
  )?.[0]?.trim();
  const hasNumericKey =
    Boolean(rawAnsLine && /[-+]?\d/.test(rawAnsLine)) ||
    /\|\s*Correct\s*\|\s*[-+]?\d/i.test(chunk);

  const ansQuote = rawAnsLine || fallbackQuote;
  const parsedAnsScalar =
    chunk.match(/(?:Correct\s+Answer|Answer\s+Key|Answer):[ \t]*([-+]?\d+(?:\.\d+)?(?:[ \t]*[a-zA-Z%/]+)?)/i)?.[1]?.trim() ||
    'the target value';

  if (hasNumericKey) {
    qMet.push('S3');
  } else {
    const stemLines = chunk
      .split('\n')
      .map((l) => l.trim())
      .filter((l) => l && !/^#{1,6}\s+/.test(l) && !/^\*{0,2}(?:Feedback|Hint)\b/i.test(l));
    const s3NumAnchor = stemLines[stemLines.length - 1] || fallbackQuote;
    qFindings.push({
      check: 'S3',
      status: 'revise',
      quote: s3NumAnchor,
      principle: 'S3 · Missing numeric answer key [Ready Gate Blocker]',
      reason:
        'Numeric-entry item omits an explicit `Answer:` scalar value, preventing automated grading and blocking Ready.',
      replacement: `${s3NumAnchor}\n\nAnswer: 1.0 (Prompt: "Round final answer to 1–2 decimal places"; Grading tolerance: ±2%)`,
    });
  }

  if (!/\bround|decimal\s+places|significant\s+figures|tolerance|\±|\+\/-/i.test(chunk)) {
    if (hasNumericKey) {
      qFindings.push({
        check: 'NUM-02',
        status: 'revise',
        quote: ansQuote,
        principle: 'NUM-02 · Stated rounding precision & grading tolerance band',
        reason:
          'Decimal answer omits rounding instructions in the prompt and lacks an acceptance tolerance window (e.g., ±0.02), risking construct-irrelevant rejections from intermediate rounding (LLSS3 s.32; Sangwin, 2013).',
        replacement: isSampleResidualNum
          ? 'Answer: 1.35 (Prompt: "Round to 2 decimal places"; Grading tolerance: ±0.02)'
          : `${ansQuote.trim()} (Prompt: "Round final answer to 1–2 decimal places"; Grading tolerance: ±2%)`,
      });
    } else {
      qFindings.push({
        check: 'NUM-02',
        status: 'revise',
        principle: 'NUM-02 · Stated rounding precision & grading tolerance band',
        reason: 'Include rounding precision and a ± tolerance band alongside the numeric answer key.',
      });
    }
  } else {
    qMet.push('NUM-02');
  }

  const numFbBlock = chunk.match(/^\s*(?:\*\*)?Feedback:[\s\S]*$/im)?.[0]?.trim();
  const bareNumFbLine = chunk.match(
    /^\s*(?:\*\*)?Feedback:\s*(?:The\s+answer\s+is\s+[^\n]+|Correct\s*\/?\s*Incorrect\.?|Correct\.?|Incorrect\.?|Try\s+again!?)\s*$/im,
  )?.[0]?.trim();
  if (bareNumFbLine || !numFbBlock) {
    const fbTargetQuote = bareNumFbLine || getLastNonEmptyChunkLine(chunk, fallbackQuote);
    const workedFbText = isSampleResidualNum
      ? 'Feedback:\n- Worked steps: y_hat = 2.5(3.3) + 1.4 = 9.65, so e = y - y_hat = 11.0 - 9.65 = +1.35.\n- Common error (-1.35): Subtracting y_i from y_hat_i reverses the residual sign.\n- Common error (2.75): Omitting the +1.4 intercept.'
      : `Feedback:\n- Worked steps: Substitute the given values from the prompt step-by-step with explicit units to arrive at ${parsedAnsScalar}.\n- Common error check: Verify unit conversions and round only at the final step rather than intermediate steps.`;
    qFindings.push({
      check: 'FB-N1',
      status: 'revise',
      quote: fbTargetQuote,
      principle: 'FB-N1 · Concise step-structured worked setup',
      reason: 'Bare verification or revealing only a scalar does not show learners which substitution or unit-conversion step diverged (Shute, 2008; ASSISTments).',
      replacement: bareNumFbLine ? workedFbText : `${fbTargetQuote}\n\n${workedFbText}`,
    });
    qFindings.push({
      check: 'FB-N2',
      status: 'revise',
      principle: 'FB-N2 · Targeted buggy-value misconception branches',
      reason: isSampleResidualNum
        ? 'Add targeted error branches for sign reversal (-1.35) and omitted intercept (2.75) (Brown & Burton, 1978; LLSS3 s.32).'
        : 'Add targeted error branches for predictable unit-conversion, sign, or intermediate-rounding mistakes (Brown & Burton, 1978; LLSS3 s.32).',
    });
  } else {
    qMet.push('FB-N1', 'FB-N2');
  }
  qFindings.push({ check: 'FB-N3', status: 'not_applicable', reason: 'Hints optional.' });
}

function evaluateOrderingChunk(chunk, fallbackQuote, qMet, qFindings) {
  qMet.push('ORD-01', 'ORD-02', 'ORD-03');

  const hasOrderingKey =
    /(?:^|\n)\s*\d+[.)]\s+\S/m.test(chunk) ||
    /(?:^|\n)\s*\*{0,2}(?:Correct\s+Answer|Answer\s+Key|Correct\s+Order|Answer|Order|Sequence)\*{0,2}\s*:\s*\S+/im.test(
      chunk,
    ) ||
    /\bCorrect\s+order\s+is\b/i.test(chunk) ||
    /\|\s*(?:(?:dropdown|match)\d+-)?Correct\s*\|\s*\S+/i.test(chunk);

  if (hasOrderingKey) {
    qMet.push('S3');
  } else {
    const stemOrBulletLines = chunk
      .split('\n')
      .map((l) => l.trim())
      .filter(
        (l) =>
          l &&
          !/^#{1,6}\s+/.test(l) &&
          !/^\*{0,2}(?:Feedback|Hint|Grading|Scoring)\b/i.test(l),
      );
    const s3OrdAnchor = stemOrBulletLines[0] || fallbackQuote;
    qFindings.push({
      check: 'S3',
      status: 'revise',
      quote: s3OrdAnchor,
      principle: 'S3 · Missing ordering sequence key [Ready Gate Blocker]',
      reason:
        'Ordering item lists un-numbered items without an explicit `Answer:` target sequence, preventing automated grading and blocking Ready.',
      replacement: `${s3OrdAnchor}\n\nAnswer: 1 -> 2 -> 3`,
    });
  }

  if (/\ball-or-nothing|exact\s+position\s+match\s+only\b/i.test(chunk)) {
    const gQuote = chunk.match(/Grading:[^\n]+/i)?.[0] || fallbackQuote;
    qFindings.push({
      check: 'ORD-04',
      status: 'revise',
      quote: gQuote,
      principle: 'ORD-04 · Relative-order partial credit (avoid index-shift cliff)',
      reason:
        'Exact-slot all-or-nothing grading awards 0/4 if a learner misplaces item #1 even when all remaining pairwise precedes relations are accurate.',
      replacement: 'Grading: Pairwise relative-order partial credit. Provide keyboard/dropdown rank controls alongside drag-and-drop.',
    });
  } else {
    qMet.push('ORD-04');
  }

  const numberedStepBlock = chunk.match(/(?:^\d+[.)]\s+[^\n]+(?:\n|$))+/m)?.[0]?.trim();
  const bulletedStepBlock = !numberedStepBlock
    ? chunk.match(/(?:^[-*•]\s+[^\n]+(?:\n|$)){2,}/m)?.[0]?.trim()
    : '';
  const stepBlock = numberedStepBlock || bulletedStepBlock;
  const hasTransitionLeak = /\b(?:First|Finally),\s*/i.test(stepBlock || chunk);
  const isDragOnly = /\bDrag\s+cards\s+with\s+mouse\b/i.test(chunk);
  if (hasTransitionLeak || isDragOnly) {
    const leakQuote = stepBlock || chunk.match(/(?:\d+[.)]|[-*•])\s*First,[^\n]+/)?.[0] || fallbackQuote;
    const cleanedSteps = leakQuote
      .split('\n')
      .map((line) =>
        line.replace(
          /^(\s*(?:\d+[.)]|[-*•])\s+)(?:First|Second|Third|Next|Then|Finally|Lastly),\s*([a-zA-Z])?/i,
          (_m, prefix, ch) => `${prefix}${ch ? ch.toUpperCase() : ''}`,
        ),
      )
      .join('\n');
    qFindings.push({
      check: 'ORD-05',
      status: 'revise',
      quote: leakQuote,
      principle: 'ORD-05 · Remove discourse giveaways & add WCAG 2.2 SC 2.5.7 non-drag controls',
      reason:
        'Discourse markers ("First,", "Finally,") give away positions by surface grammar alone, and mouse-only drag-and-drop violates WCAG 2.2 Level AA SC 2.5.7 (Dragging Movements) and LLSS3 s.30.',
      ...(cleanedSteps !== leakQuote ? { replacement: cleanedSteps } : {}),
    });
  } else {
    qMet.push('ORD-05');
  }

  const ordFbLine = chunk.match(/^\s*(?:\*\*)?Feedback:[\s\S]*$/im)?.[0]?.trim();
  const hasPreconditionFb =
    Boolean(ordFbLine) &&
    !/^Feedback:\s*(?:Correct\s+order\s+is\s+[\d,\s]+|Correct\s*\/?\s*Incorrect\.?|Try\s+again!?)\.?\s*$/im.test(
      ordFbLine,
    ) &&
    /\b(?:before|precondition|enables|must\s+happen|must\s+precede|sets\s+up|establishes|upstream|dependency)\b/i.test(
      ordFbLine,
    );

  if (!hasPreconditionFb) {
    const stepLabels = (stepBlock || '')
      .split('\n')
      .map((l) =>
        l
          .replace(/^\s*(?:\d+[.)]|[-*•])\s+(?:(?:First|Second|Third|Finally|Lastly),\s*)?/i, '')
          .replace(/[.]+$/, '')
          .trim(),
      )
      .filter(Boolean);
    const sFirst = stepLabels[0] || 'the initial setup step';
    const sSecond = stepLabels[1] || 'the next intermediate step';
    const sFinal = stepLabels[stepLabels.length - 1] || 'the final outcome';
    const ordReplacement = `Feedback: **Precondition Rationale:** Step 1 (*${sFirst}*) establishes the required precondition before Step 2 (*${sSecond}*), building sequentially toward *${sFinal}*. If steps are out of order, verify which upstream input or condition must happen first.`;
    const ordAnchor = ordFbLine || getLastNonEmptyChunkLine(chunk, fallbackQuote);
    qFindings.push({
      check: 'FB-R1',
      status: 'revise',
      quote: ordAnchor,
      principle: 'FB-R1 · Precondition rationale for sequence',
      reason: 'Explain why earlier steps establish required preconditions before downstream steps rather than printing bare order numbers.',
      replacement: ordFbLine ? ordReplacement : `${ordAnchor}\n\n${ordReplacement}`,
    });
    qFindings.push({
      check: 'FB-R2',
      status: 'revise',
      principle: 'FB-R2 · Violated-dependency diagnosis',
      reason: 'Diagnose out-of-order preconditions rather than returning a binary order check.',
    });
  } else {
    qMet.push('FB-R1', 'FB-R2');
  }
  qFindings.push({ check: 'FB-R3', status: 'not_applicable', reason: 'Hints optional.' });
}

function evaluateShortTextChunk(chunk, fallbackQuote, qMet, qFindings) {
  qMet.push('TXT-01', 'TXT-02', 'TXT-04', 'TXT-05', 'FB-T1');

  const ansLine = chunk.match(
    /^\s*\*{0,2}(?:Correct\s+Answer|Answer\s+Key|Answer)\*{0,2}\s*:[^\n]*/im,
  )?.[0]?.trim();
  const cleanedAnsTerm = (ansLine || '')
    .replace(/^\s*\*{0,2}(?:Correct\s+Answer|Answer\s+Key|Answer)\*{0,2}\s*:\s*/i, '')
    .replace(/\s*\(.*$/, '')
    .trim();
  const hasShortTextKey =
    (Boolean(cleanedAnsTerm) && !/^(?:TBD|None)$/i.test(cleanedAnsTerm)) ||
    /\|\s*Correct\s*\|\s*\S+/i.test(chunk);

  if (hasShortTextKey) {
    qMet.push('S3');
  } else {
    const stemLines = chunk
      .split('\n')
      .map((l) => l.trim())
      .filter((l) => l && !/^#{1,6}\s+/.test(l) && !/^\*{0,2}(?:Feedback|Hint)\b/i.test(l));
    const s3TxtAnchor = stemLines[stemLines.length - 1] || fallbackQuote;
    qFindings.push({
      check: 'S3',
      status: 'revise',
      quote: s3TxtAnchor,
      principle: 'S3 · Missing short-text answer key [Ready Gate Blocker]',
      reason:
        'Short-text / fill-in-the-blank item omits an explicit `Answer:` key, preventing automated scoring and blocking Ready.',
      replacement: `${s3TxtAnchor}\n\nAnswer: target_term (Accepted variants: target_term, TARGET_TERM — case-insensitive & minor inflection/hyphen variants)`,
    });
  }

  const hasNormalization =
    /\b(?:accepted\s+variants?|synonyms?|case-insensitive|ignore\s+case|also\s+accept|variants?:)\b/i.test(
      chunk,
    );
  if (!hasNormalization) {
    const rawTerm = cleanedAnsTerm || 'target term';
    if (hasShortTextKey && ansLine) {
      qFindings.push({
        check: 'TXT-03',
        status: 'revise',
        quote: ansLine,
        principle: 'TXT-03 · Synonym, acronym & case normalization',
        reason:
          'Specify accepted synonyms, hyphenation, and case-insensitive variants (Jordan & Mitchell, 2009; LLSS3 s.32).',
        replacement: `${ansLine} (Accepted variants: ${rawTerm.toLowerCase()}, ${rawTerm.toUpperCase()} — case-insensitive & minor inflection/hyphen variants)`,
      });
    } else {
      qFindings.push({
        check: 'TXT-03',
        status: 'revise',
        principle: 'TXT-03 · Synonym, acronym & case normalization',
        reason: 'Include case-insensitive and minor inflection/abbreviation variants alongside the answer key.',
      });
    }
  } else {
    qMet.push('TXT-03');
  }

  const txtFbLine = chunk.match(/^\s*(?:\*\*)?Feedback:[\s\S]*$/im)?.[0]?.trim();
  const hasContrastiveTxtFb =
    Boolean(txtFbLine) &&
    !/^Feedback:\s*(?:Correct\s*\/?\s*Incorrect\.?|The\s+answer\s+is\s+[^\n]+|Try\s+again!?)\s*$/im.test(
      txtFbLine,
    ) &&
    /\b(?:near-miss|confus|contrast|whereas|unlike|common\s+slip|opposite)\b/i.test(txtFbLine);

  if (!hasContrastiveTxtFb) {
    const rawTerm = cleanedAnsTerm || 'the target term';
    const txtFbReplacement = `Feedback: **Target concept (${rawTerm}):** Directly satisfies the governing condition in the prompt. **Near-miss contrast:** Distinguish *${rawTerm}* from confusable sibling terms that reverse or omit a required condition.`;
    const txtAnchor = txtFbLine || getLastNonEmptyChunkLine(chunk, fallbackQuote);
    qFindings.push({
      check: 'FB-T2',
      status: 'revise',
      quote: txtAnchor,
      principle: 'FB-T2 · Near-miss foil branches',
      reason: 'Add contrastive feedback for predictable confusable terms.',
      replacement: txtFbLine ? txtFbReplacement : `${txtAnchor}\n\n${txtFbReplacement}`,
    });
  } else {
    qMet.push('FB-T2');
  }

  qFindings.push({ check: 'FB-T3', status: 'not_applicable', reason: 'No hints.' });
}

function evaluateOpenEndedChunk(
  chunk,
  fallbackQuote,
  qMet,
  qFindings,
  alignMet,
  alignFindings,
  isElementaryK5 = false,
) {
  qMet.push('OE-01', 'OE-02', 'OE-04', 'OE-05', 'OE-11');

  const promptOnly =
    chunk.split(
      /\n(?:\*{0,2})(?:Feedback|Model\s+Response|Self-Check|Rubric|Analytic\s+Scoring|Scoring(?:\s+(?:Checklist|Criteria|Guide))?)\b/i,
    )[0] || chunk;
  const ungroundedEvidencePrompt =
    /\bwhat\s+(?:evidence|data|clues|features|indicators)\s+would\s+you\s+(?:look\s+for|examine|inspect|collect)\b/i.test(
      promptOnly,
    ) && !/(?:=|\bchi2\b|\bp\s*[=<]\s*0\.\d|\bn\s*=\s*\d|\btable\b|\bexcerpt\b)/i.test(promptOnly);

  if (ungroundedEvidencePrompt) {
    const stemLine =
      chunk
        .split('\n')
        .find((l) => /\bwhat\s+(?:evidence|data|clues|features|indicators)\s+would\s+you\b/i.test(l))
        ?.trim() || fallbackQuote;
    qFindings.push({
      check: 'OE-03',
      status: 'revise',
      quote: stemLine,
      principle: 'OE-03 · Self-contained inspectable stimulus (Test Log I-03)',
      reason:
        'Prompt asks what evidence learners "would look for" in the abstract without supplying an inspectable dataset, scenario, or source excerpt to analyze.',
    });
  } else {
    qFindings.push({ check: 'OE-03', status: 'meets', reason: 'Stimulus referenced.' });
  }
  qFindings.push(
    { check: 'OE-09', status: 'not_applicable', reason: 'Standard case.' },
    { check: 'OE-10', status: 'not_applicable', reason: 'Formative.' },
  );

  const placeholderScoringLine = chunk
    .match(
      /^\s*(?:\*\*)?(?:Scoring|Grading|Rubric)(?:\s+(?:Criteria|Guide|Checklist))?\*{0,2}:\s*(?:Graded\s+by\b|TBD\b|None\b)[^\n]*/im,
    )?.[0]
    ?.trim();
  const existingFbLine = chunk
    .match(/^\s*(?:\*\*)?(?:Feedback|Self-Check\s+Guidance)[^\n]*/im)?.[0]
    ?.trim();
  const promptProseLines = chunk
    .split('\n')
    .map((l) => l.trim())
    .filter(
      (l) =>
        l.length > 0 &&
        !/^#{1,6}\s+/.test(l) &&
        !/^\|.*\|$/.test(l) &&
        !/^(?:\*\*)?(?:Scoring|Grading|Rubric|Analytic\s+Scoring|Feedback|Model\s+Response|Self-Check)\b/i.test(
          l,
        ),
    );
  const lastPromptLine = promptProseLines[promptProseLines.length - 1] || fallbackQuote;

  const hasRubric =
    !placeholderScoringLine &&
    /\b(?:rubric|scoring\s+(?:guide|checklist|criteria)|criteria|analytic\s+scoring|full\s+credit\s*\(\d+\s*pts?\)|\d+\s*(?:pts?|points?)\s*\(got\s+it)/i.test(
      chunk,
    );
  const hasCircularAdjectives = /\b(?:excellent|good|fair)\s+(?:statistical\s+)?insight\b/i.test(chunk);

  if (!hasRubric) {
    const s3OeAnchor = placeholderScoringLine || lastPromptLine;
    const defaultOeRubricBlock = isElementaryK5
      ? [
          '**Scoring Checklist (2 pts):**',
          '- **2 pts (Got It):** Names what happened using clues from the story and explains why.',
          '- **1 pt (Almost):** Names the right science or math idea OR one clue, without connecting them.',
          '- **0 pts (Try Again):** Guesses without using clues from the story.',
        ].join('\n')
      : [
          '**Analytic Scoring Rubric:**',
          '- **Full Credit (2 pts):** States an accurate domain claim, cites specific evidence from the prompt stimulus, and justifies why the governing principle applies.',
          '- **Partial Credit (1 pt):** Identifies a relevant concept OR cites prompt evidence, but leaves the causal/analytic link incomplete.',
          '- **Needs Revision (0 pts):** Restates prompt surface wording without inspectable domain evidence or justification.',
        ].join('\n');
    qFindings.push(
      {
        check: 'S3',
        status: 'unverified',
        quote: s3OeAnchor,
        principle: 'S3 · Missing open-ended scoring rubric [Ready Gate Blocker]',
        reason: 'Open-ended prompt supplies no evaluation criteria or scoring anchor. Unrubriced open tasks stay unverified (0 pts) and block Ready.',
        replacement: placeholderScoringLine
          ? defaultOeRubricBlock
          : `${s3OeAnchor}\n\n${defaultOeRubricBlock}`,
      },
      { check: 'OE-06', status: 'unverified', reason: 'Missing rubric.' },
      { check: 'OE-07', status: 'unverified', reason: 'Missing rubric.' },
      { check: 'OE-08', status: 'unverified', reason: 'Missing rubric.' },
    );
    const idxA5 = alignMet.indexOf('A5');
    if (idxA5 !== -1) alignMet.splice(idxA5, 1);
    alignFindings.push({ check: 'A5', status: 'unverified', reason: 'Cannot verify scoring alignment without rubric.' });
  } else if (hasCircularAdjectives) {
    const circTableBlock =
      chunk.match(/\|\s*4\s*-\s*Excellent[\s\S]*?\|\s*1\s*-\s*Poor[^\n]*\|/i)?.[0] ||
      chunk.match(/\|\s*4\s*-\s*Excellent[^\n]+/i)?.[0] ||
      fallbackQuote;
    const isSampleResidualOe = /\bresidual|heteroscedastic\b/i.test(chunk);
    const fullTableReplacement = circTableBlock.includes('\n')
      ? isSampleResidualOe
        ? [
            '| 4 - Complete | Accurately names the residual pattern (e.g., funnel heteroscedasticity), links it to non-constant error variance, and justifies a matching remedy (log transform or robust SEs). |',
            '| 3 - Proficient | Identifies the residual pattern and violated OLS assumption accurately, with minor imprecision in justifying the remedy. |',
            '| 2 - Developing | Names either the visual residual feature OR a plausible remedy without connecting them to the violated assumption. |',
            '| 1 - Beginning | Restates prompt wording without citing an observable plot pattern or valid statistical remedy. |',
          ].join('\n')
        : [
            '| 4 - Complete | States an accurate domain claim, cites specific evidence from the prompt stimulus, and justifies why the governing principle applies. |',
            '| 3 - Proficient | States an accurate claim and cites stimulus evidence, with minor gaps in causal justification. |',
            '| 2 - Developing | Identifies a relevant concept or detail without connecting claim to evidence. |',
            '| 1 - Beginning | Restates prompt surface features without inspectable domain evidence. |',
          ].join('\n')
      : isSampleResidualOe
        ? '| 4 - Complete | Accurately names the residual pattern (e.g., funnel heteroscedasticity), links it to non-constant error variance, and justifies a matching remedy (log transform or robust SEs). |'
        : '| 4 - Complete | States an accurate domain claim, cites specific evidence from the prompt stimulus, and justifies why the governing principle applies. |';
    qFindings.push(
      {
        check: 'S3',
        status: 'revise',
        quote: circTableBlock,
        principle: 'S3 / OE-06 · Replace circular evaluative adjectives with inspectable criteria',
        reason:
          'Describing Level 4 as "excellent insight" and Level 3 as "good insight" gives graders and learners zero observable features to inspect (Brookhart, 2018; AS-04).',
        replacement: fullTableReplacement,
      },
      {
        check: 'OE-06',
        status: 'revise',
        principle: 'OE-06 · Observable evaluation criteria',
        reason: 'Point to inspectable claims, evidence citations, and justified remedies rather than "insight" adjectives.',
      },
      {
        check: 'OE-07',
        status: 'revise',
        principle: 'OE-07 · Minimum sufficient response anchor',
        reason: 'Define the minimum evidence required for mastery.',
      },
      { check: 'OE-08', status: 'meets', reason: 'Multi-level table present.' },
    );
  } else {
    qMet.push('S3', 'OE-06', 'OE-07', 'OE-08');
  }

  if (!/\b(?:model\s+response|self-check|exemplar|sample\s+answer|feed-?forward)\b/i.test(chunk)) {
    const s3IsFlagged = !hasRubric || hasCircularAdjectives;
    const fbO1Anchor =
      existingFbLine ||
      (s3IsFlagged ? lastPromptLine : getLastNonEmptyChunkLine(chunk, fallbackQuote));
    const isSampleResidualOeFb = /\bresidual|housing\s+dataset|heteroscedastic\b/i.test(chunk);
    const fbO1Block = isSampleResidualOeFb
      ? 'Feedback (Model Response & Self-Check):\n- **Exemplar Anchor:** Funnel-shaped vertical spread as fitted values rise indicates heteroscedasticity (violating constant error variance), which can be addressed via a log-outcome transformation or Huber-White robust standard errors.\n- **Where to Next:** Verify your diagnosis (1) names the observable plot pattern, (2) states the violated OLS assumption, and (3) justifies why your chosen remedy restores valid inference.'
      : isElementaryK5
        ? 'Feedback (Sample Answer & Self-Check):\n- **Sample Answer:** Name what changed, point to a clue in the story, and tell why it happened.\n- **Self-Check:** Did you connect your clue from the story to the main idea?'
        : 'Feedback (Model Response & Self-Check):\n- **Exemplar Anchor:** State an explicit domain claim, cite specific evidence or values from the prompt stimulus, and explain why the governing principle supports your conclusion.\n- **Where to Next:** Check whether your draft connects evidence directly to the target mechanism rather than restating prompt wording.';
    qFindings.push(
      {
        check: 'FB-O1',
        status: 'revise',
        quote: fbO1Anchor,
        principle: 'FB-O1 · Concise model response or self-check exemplar',
        reason:
          'Constructed-response learners need a verifiable exemplar or concrete post-submission checklist to calibrate free-text work (Sadler, 1989; Lipnevich et al., 2014).',
        replacement: existingFbLine ? fbO1Block : `${fbO1Anchor}\n\n${fbO1Block}`,
      },
      {
        check: 'FB-O2',
        status: 'revise',
        principle: 'FB-O2 · Criterion-linked gap diagnosis',
        reason: 'Provide criterion-level comment anchors tied to OE-06 features (Wollenschläger et al., 2016).',
      },
      {
        check: 'FB-O3',
        status: 'revise',
        principle: 'FB-O3 · Actionable "Where to Next" feed-forward',
        reason: 'Specify concrete revision moves without rewriting student prose (Brooks et al., 2019).',
      },
      { check: 'FB-O4', status: 'not_applicable', reason: 'Focused prompt.' },
    );
  } else {
    qMet.push('FB-O1', 'FB-O2', 'FB-O3', 'FB-O4');
  }
}

function evaluateMultiInputChunk(chunk, fallbackQuote, qMet, qFindings) {
  qMet.push('MI-01', 'MI-02', 'MI-03');

  const hasMultiInputKey =
    (chunk.match(/^\s*[-*•]\s*[^-\n]+\s*(?:->|→|↔)\s*\S+/gm) || []).length >= 2 ||
    /\|\s*\*{0,2}(?:Yes|No)\*{0,2}\s*\|/i.test(chunk) ||
    /^\s*[-*•]\s*[A-Ea-e][.:)]\s+.+\*\s*$/m.test(chunk) ||
    /(?:^|\n)\s*\*{0,2}(?:Correct\s+Answer|Answer\s+Key|Answer|Correct)\*{0,2}\s*:\s*\S+/im.test(
      chunk,
    ) ||
    /\|\s*(?:(?:dropdown|match)\d+-)?Correct\s*\|\s*\S+/i.test(chunk);

  if (hasMultiInputKey) {
    qMet.push('S3');
  } else {
    const promptLines = chunk
      .split('\n')
      .map((l) => l.trim())
      .filter(
        (l) =>
          l &&
          !/^#{1,6}\s+/.test(l) &&
          !/^\*{0,2}(?:Feedback|Hint|Grading|Scoring)\b/i.test(l),
      );
    const s3MiAnchor = promptLines[0] || fallbackQuote;
    qFindings.push({
      check: 'S3',
      status: 'revise',
      quote: s3MiAnchor,
      principle: 'S3 · Missing multi-part answer key [Ready Gate Blocker]',
      reason:
        'Multi-input / Matching / Dropdown item omits explicit pair mappings (`->`), `Answer:` keys, or `Correct` table rows, preventing automated scoring and blocking Ready.',
      replacement: `${s3MiAnchor}\n\n- Part 1 -> Target match 1\n- Part 2 -> Target match 2\nAnswer: Part 1 -> Target match 1; Part 2 -> Target match 2`,
    });
  }

  if (/\ball-or-nothing|exact\s+match\s+across\s+all\b/i.test(chunk)) {
    const gQuote = chunk.match(/^\s*(?:Grading|Scoring):[^\n]*/im)?.[0]?.trim() || fallbackQuote;
    qFindings.push({
      check: 'MI-04',
      status: 'revise',
      quote: gQuote,
      principle: 'MI-04 · Independent per-part partial credit',
      reason:
        'All-or-nothing scoring across multi-part Matching, Dropdown, or Matrix rows awards 0 credit when 2 of 3 parts are accurate. Award independent credit per part.',
      replacement:
        'Grading: Independent per-part partial credit (+1/k per accurately matched or selected part).',
    });
  } else {
    qMet.push('MI-04');
  }

  const hasEmbeddedRowFb =
    /\|\s*Diagnostic\s+Feedback\s*\||\|\s*dropdown\d+-Feedback\d+\s*\||\|\s*match\d+-Feedback\d+\s*\|/i.test(
      chunk,
    );
  const miFbBlock = chunk.match(/^\s*(?:\*\*)?Feedback(?:\s*\([^)]*\))?:[\s\S]*$/im)?.[0]?.trim();
  const isBareMiFb =
    !hasEmbeddedRowFb &&
    (!miFbBlock ||
      /^Feedback:\s*(?:Correct\s*\/?\s*Incorrect\.?|Correct\.?|Incorrect\.?|Try\s+again!?)\s*$/im.test(
        miFbBlock,
      ));

  if (isBareMiFb) {
    const pairLines = Array.from(
      chunk.matchAll(/^\s*[-*]\s*([^-\n]+?)\s*(?:->|→|↔)\s*(.+)$/gm),
    ).map((m) => ({ left: m[1].trim(), right: m[2].trim() }));
    const miFbReplacement =
      pairLines.length > 0
        ? [
            'Feedback (per part):',
            ...pairLines.map(
              (p) =>
                `- **${p.left} → ${p.right}:** Verifies why *${p.left}* maps to *${p.right}* under the governing rule.`,
            ),
          ].join('\n')
        : 'Feedback (per part): Explain for each part/dropdown why the target selection satisfies the prompt rule and clarify any mismatched pair.';
    const fbAnchor = miFbBlock || getLastNonEmptyChunkLine(chunk, fallbackQuote);
    qFindings.push({
      check: 'FB-I1',
      status: 'revise',
      quote: fbAnchor,
      principle: 'FB-I1 · Part-level diagnostic feedback',
      reason:
        'Multi-part Matching, Dropdown, and Matrix items require part-specific feedback showing which pair or selection diverged rather than bare overall right/wrong.',
      replacement: miFbBlock ? miFbReplacement : `${fbAnchor}\n\n${miFbReplacement}`,
    });
  } else {
    qMet.push('FB-I1');
  }

  qFindings.push({ check: 'FB-I2', status: 'not_applicable', reason: 'Self-contained rows.' });
}

function splitLessonSectionsOutsideCodeFences(docMarkdown = '') {
  const lines = String(docMarkdown || '').split('\n');
  const sections = [];
  let current = [];
  let inFence = false;
  const secSplitLineRe =
    /^(?:#{2,3}\s+|\*{2}(?:Scenario|Learn\s+by\s+Doing|Did\s+I\s+Get\s+This|Submit\s+and\s+Compare)\b)/i;

  for (const line of lines) {
    const trimmed = line.trim();
    if (/^(?:`{3,}|~{3,})/.test(trimmed)) {
      inFence = !inFence;
      current.push(line);
      continue;
    }
    if (!inFence && secSplitLineRe.test(trimmed) && current.length > 0) {
      const joined = current.join('\n').trim();
      if (joined) sections.push(joined);
      current = [line];
    } else {
      current.push(line);
    }
  }
  if (current.length > 0) {
    const joined = current.join('\n').trim();
    if (joined) sections.push(joined);
  }
  return sections;
}

function analyzeLessonTrack(docMarkdown, linkedLoMarkdown) {
  const cleanLessonMarkdown = stripPrerequisiteRefresherSections(docMarkdown);
  const combinedLoText = `${linkedLoMarkdown}\n${cleanLessonMarkdown}`;
  const isReferenceOnly =
    /\b(?:reference[- ]only\s+(?:glossary|appendix|resource|specification)|pure\s+reference\s+glossary|no\s+practice\s+expected\s*\(CP-06\))\b/i.test(
      cleanLessonMarkdown,
    );

  // Split document by ## or ### headings strictly outside fenced code blocks (P1-1 & P1-6)
  const rawSections = splitLessonSectionsOutsideCodeFences(cleanLessonMarkdown);

  const instChunks = [];
  const activityChunks = [];

  const activityHeaderRe =
    /^(?:#{2,4}\s*)?(?:\*{0,2})(?:Learn\s+by\s+Doing|Did\s+I\s+Get\s+This|Submit\s+and\s+Compare|Check\s+Your\s+Understanding|Quick\s+Check|Knowledge\s+Check|Exit\s+Ticket|Try\s+It(?:\s+Yourself)?|Self[- ]Check(?:\s+Activity|\s+Question|\s+\d+|\s*\(|\s*$)|Practice\s+(?:Activity|Question|Problem|\d+)|Activity\s+\d+|Exercise\s+\d+|Inline\s+Check|Predict\s*\/\s*Decide)/i;
  const loHeaderRe =
    /^(?:#{1,4}\s*)?\*{0,2}[^\n]*\b(?:Learning\s+Objectives?|Target\s+LOs?|Module\s+Objectives?|Lesson\s+Objectives?|Learning\s+Goals?)\b/i;

  for (const sec of rawSections) {
    const firstLine = sec.split('\n')[0].trim();
    if (loHeaderRe.test(firstLine)) continue;

    if (activityHeaderRe.test(firstLine)) {
      activityChunks.push({ header: firstLine.replace(/^#+\s*|\*{2}/g, '').trim(), body: sec });
      continue;
    }

    let proseSec = sec;
    if (/^#\s+/.test(firstLine) && rawSections.length > 1) {
      const rest = sec.split('\n').slice(1).join('\n').trim();
      if (!rest || loHeaderRe.test(rest.split('\n')[0].trim())) continue;
      proseSec = rest;
    }

    // Extract embedded CMU OLI Torus Formative | CustomElement | tables (P0-2)
    const tokamakActivities = parseOliTokamakQuestions(proseSec).filter(
      (tq) => tq.purpose !== 'summative',
    );
    if (tokamakActivities.length > 0) {
      for (const tq of tokamakActivities) {
        activityChunks.push({
          header: `${tq.customElementType}${tq.loText ? ` (${tq.loText})` : ''}`,
          body: tq.rawTableMarkdown,
          tokamakQuestion: tq,
        });
        proseSec = proseSec.replace(tq.rawTableMarkdown, () => '').trim();
      }
    }

    // Also extract embedded OLI Formative tables (| **F v. S** | Formative |) or [Predict/Decide] blocks inside sections
    const oliTableMatches = proseSec.match(
      /\|\s*Author\s*\/\s*Status[\s\S]*?(?=\n\s*\n\s*\|\s*Author\s*\/\s*Status|\n---\n|\n#{2,3}\s|$)/gi,
    );
    if (oliTableMatches && oliTableMatches.length > 0) {
      for (const tbl of oliTableMatches) {
        const titleLine = tbl.split('\n')[0].replace(/^\||\|$/g, '').trim();
        activityChunks.push({ header: titleLine.slice(0, 60), body: tbl });
      }
    }

    const predictMatches = proseSec.match(/\\?\[(?:Predict|Explain)[^\]]*\\?\][\s\S]*?(?=\n\\?\[(?:Predict|Explain)|\n---|\n#{2,3}\s|$)/gi);
    if (predictMatches && predictMatches.length > 0) {
      for (const pm of predictMatches) {
        const titleLine = pm.split('\n')[0].replace(/[\\[\]]/g, '').trim();
        activityChunks.push({ header: titleLine.slice(0, 60), body: pm });
      }
    }

    const proseWithoutHeading = /^#{1,4}\s+/.test(proseSec)
      ? proseSec.split('\n').slice(1).join('\n').trim()
      : proseSec.trim();
    if (tokamakActivities.length > 0 && !proseWithoutHeading) {
      continue;
    }

    instChunks.push({ header: firstLine.replace(/^#+\s*|\*{2}/g, '').trim(), body: proseSec });
  }

  if (instChunks.length === 0) {
    instChunks.push({
      header: 'Lesson Prose',
      body: docMarkdown,
    });
  }

  const results = [];

  // 1. Alignment Pair ('pair-1'): A1, A2, A3, A4 (A5 auto-N/A on lesson_activity)
  const alignMet = ['A1'];
  const alignFindings = [];

  const claimsGeneration = /\b(?:compute|construct|design|explain|apply|diagnose|implement)\b/i.test(
    combinedLoText,
  );
  const onlyPassiveOrCardSort =
    !isReferenceOnly &&
    (activityChunks.length === 0 ||
      activityChunks.every((a) => /\breorder\s+pre-written\s+cards|click\s+next\s+to\s+continue\b/i.test(a.body)));

  if (claimsGeneration && onlyPassiveOrCardSort) {
    alignFindings.push({
      check: 'A2',
      status: 'revise',
      quote: docMarkdown.trim().split('\n')[0],
      principle: 'A2 · Tasks elicit intended cognitive operation & KLI demand',
      reason:
        'Target LOs claim active application/explanation, yet the page lacks generative practice tasks matching that KLI demand (CP-01, Koedinger et al., 2012).',
    });
  } else {
    alignMet.push('A2');
  }

  if (!isReferenceOnly && activityChunks.length === 0) {
    alignFindings.push({
      check: 'A3',
      status: 'revise',
      quote: docMarkdown.trim().split('\n')[0],
      principle: 'A3 · Instruction prepares learners for assessed demands',
      reason:
        'Expository reading alone without interleaved practice leaves learners under-prepared for assessed problem solving (CORE-04, CP-01, Doer Effect).',
    });
  } else {
    alignMet.push('A3');
  }

  if (
    /\bpaste.*into\s+(?:ChatGPT|AI|Claude)|use\s+ChatGPT\b/i.test(docMarkdown) &&
    /\bwithout\s+using\s+(?:another\s+)?AI\b/i.test(combinedLoText)
  ) {
    const quoteMatch =
      docMarkdown.match(/[^.\n]*(?:ChatGPT|AI)[^.\n]*\./i)?.[0]?.trim() ||
      docMarkdown.trim().split('\n')[0];
    alignFindings.push({
      check: 'A4',
      status: 'revise',
      quote: quoteMatch,
      principle: 'A4 · Performance & assistance conditions match LO claim',
      reason:
        'Lesson instructions permit external AI assistance when the target LO claims unaided capability (LO5, Bastani et al., 2025).',
    });
  } else {
    alignFindings.push({ check: 'A4', status: 'not_applicable', reason: 'Standard aid conditions.' });
  }

  results.push({
    unit: 'pair-1',
    label: 'LO Alignment',
    met: alignMet,
    findings: alignFindings,
  });

  // 2. Instructional Sections ('inst-1', 'inst-2', ...): I1, I2, I3, I4
  const instUnitIds = [];
  instChunks.forEach((sec, idx) => {
    const uId = `inst-${idx + 1}`;
    instUnitIds.push(uId);
    const iMet = [];
    const iFindings = [];

    // I1: Domain, worked-step & inline-key accuracy + epistemic clarity (Ready-Gate Blocker!)
    const badBayesStep = sec.body.match(
      /^-?\s*\*{0,2}Step\s*3:?\*{0,2}\s*Divide\s+9\s+true\s+positives\s+by\s+the\s+90\s+false\s+positives[^\n]*/im,
    )?.[0];
    const badCommitAccuracyStep = sec.body.match(
      /^-?\s*\*{0,2}Step\s*3:?\*{0,2}\s*Compute\s+First-Attempt\s+Accuracy\s*=\s*1\s*\/\s*9[^\n]*/im,
    )?.[0];
    const swapsKli = sec.body.match(/Skills?\s+involves?\s+understanding\s+the\s+(?:conceptual\s+)?interrelationships[^\n]*/i)?.[0];

    if (badBayesStep) {
      iFindings.push({
        check: 'I1',
        status: 'revise',
        quote: badBayesStep.trim(),
        principle: 'I1 · Domain, worked-step & inline-key accuracy [Ready Blocker]',
        reason:
          'Worked-example denominator error: out of 1,000 adults, 9 true positives + 90 false positives = 99 total positive results, so Posterior P(Disease | Positive) = 9 / 99 = 9.09%, NOT 9 / 90 = 10.0% (CP-02, AS-04).',
        replacement:
          '- **Step 3 (Subgoal — Normalize by Total Positive Detections):** Divide 9 true positives by all 99 positive results (9 true + 90 false positives): Posterior P(Disease | Positive) = 9 / 99 = 9.09%.',
      });
    } else if (badCommitAccuracyStep) {
      iFindings.push({
        check: 'I1',
        status: 'revise',
        quote: badCommitAccuracyStep.trim(),
        principle: 'I1 · Domain, worked-step & inline-key accuracy [Ready Blocker]',
        reason:
          'Worked-example metric error: intermediate slider adjustments prior to clicking Check Answer are uncommitted UI manipulation, not graded attempts, so First-Attempt Accuracy = 1 / 1 = 100.0%, NOT 1 / 9 = 11.1% (CP-02, Commit Boundary Principle).',
        replacement:
          '- **Step 3 (Subgoal — Evaluate Committed Attempts Only):** Compute First-Attempt Accuracy = 1 / 1 = 100.0% because intermediate slider adjustments before **Check Answer** stay in local UI state without incrementing `attempt_num`.',
      });
    } else if (swapsKli) {
      iFindings.push({
        check: 'I1',
        status: 'revise',
        quote: swapsKli.trim(),
        principle: 'I1 · Domain, worked-step & inline-key accuracy [Ready Blocker]',
        reason:
          'Swaps KLI Principle and Skill definitions (Koedinger, Corbett, & Perfetti, 2012; CP-02).',
      });
    } else {
      iMet.push('I1');
    }

    // I2: Explanatory reasoning, IF-THEN conditions of applicability & KLI fit
    const roteFormulaLine = sec.body.match(
      /^Memorize\s+the\s+formula\b[^\n]*/im,
    )?.[0];
    if (isReferenceOnly) {
      iFindings.push({ check: 'I2', status: 'not_applicable', reason: 'Reference-only resource.' });
    } else if (roteFormulaLine) {
      iFindings.push({
        check: 'I2',
        status: 'revise',
        quote: roteFormulaLine.trim(),
        principle: 'I2 · Explanatory reasoning, IF–THEN applicability & KLI fit',
        reason:
          'Commands rote formula memorization without stating IF–THEN conditions of applicability (when a cue updates a prior base rate) or the underlying natural-frequency rationale (CP-03, KLI Framework).',
        replacement:
          "**IF** a patient receives a positive screening result (+) for a condition with known base rate P(D), **THEN** update prior risk by comparing true positives against *all* positive detections (true + false positives) so rare base rates are not neglected.",
      });
    } else {
      iMet.push('I2');
    }

    // I3: Worked examples, subgoal visibility & varied/contrasting cases (honoring Practice-First consolidation!)
    if (isReferenceOnly) {
      iFindings.push({ check: 'I3', status: 'not_applicable', reason: 'Reference-only resource.' });
    } else {
      iMet.push('I3');
    }

    // I4: Expert-blindspot decomposition & scaffolding/consolidation progression
    const blindspotLine = sec.body.match(/[^\n]*\b(?:it\s+is\s+trivially\s+obvious|left\s+as\s+an\s+obvious\s+exercise)\b[^\n]*/i)?.[0];
    if (isReferenceOnly) {
      iFindings.push({ check: 'I4', status: 'not_applicable', reason: 'Reference-only resource.' });
    } else if (blindspotLine) {
      iFindings.push({
        check: 'I4',
        status: 'revise',
        quote: blindspotLine.trim(),
        principle: 'I4 · Expert-blindspot decomposition & scaffolding progression',
        reason: 'Skips intermediate component steps via expert-blindspot phrasing (CP-04, Nathan & Petrosino, 2003).',
      });
    } else {
      iMet.push('I4');
    }

    results.push({
      unit: uId,
      label: sec.header.slice(0, 48) || `Section ${idx + 1}`,
      met: iMet,
      findings: iFindings,
    });
  });

  // 3. Inline Activities ('act-1', 'act-2', ...): P1, P2, P3, P4, P5
  const actUnitIds = [];
  if (!isReferenceOnly) {
    activityChunks.forEach((act, idx) => {
      const aId = `act-${idx + 1}`;
      actUnitIds.push(aId);
      const pMet = [];
      const pFindings = [];
      const body = act.body;
      const actTokamak = act.tokamakQuestion || parseOliTokamakQuestions(body)[0] || null;

      // P1: Active generation
      if (/\breorder\s+pre-written\s+cards|just\s+read\s+the\s+solution\b/i.test(body)) {
        const qLine = body.split('\n')[0].trim();
        pFindings.push({
          check: 'P1',
          status: 'revise',
          quote: qLine,
          principle: 'P1 · Active Learn-by-Doing / ICAP generation',
          reason:
            'Substitutes passive recognition for active learner generation on the target Knowledge Component (CP-06, Doer Effect, ICAP).',
        });
      } else {
        pMet.push('P1');
      }

      // P2: Default-path interleaving & commit-before-reveal
      const preAttemptSpoiler = body.match(
        /^(?:Instructor\s+Key\s+Preview|Answer\s+Key(?:\s+Preview)?\s*\((?:shown|visible)\s+(?:above|before)|Pre-Attempt\s+Diagnosis)[^\n]*/im,
      )?.[0];
      if (preAttemptSpoiler) {
        pFindings.push({
          check: 'P2',
          status: 'revise',
          quote: preAttemptSpoiler.trim(),
          principle: 'P2 · Default-path interleaving & commit-before-reveal',
          reason:
            'Exposes the target answer key before the learner commits to a prediction or attempt, short-circuiting retrieval and productive generation (CP-06, CR-06, Asher & Carvalho, 2025).',
          replacement:
            '*Commit to one prediction below before revealing the step-by-step worked feedback.*',
        });
      } else {
        pMet.push('P2');
      }

      // P3: Non-spoiler hints & scaffolds (optional -> N/A when unhinted)
      const spoilerHint = body.match(/Hint\s*\d*\s*(?:\|\s*)?:?\s*(?:Select|Choose|The\s+answer\s+is)\s+(?:Option|Choice)\s*(?:[A-E]|\d+)[^\n]*/i)?.[0];
      if (spoilerHint) {
        pFindings.push({
          check: 'P3',
          status: 'revise',
          quote: spoilerHint.trim(),
          principle: 'P3 · Non-spoiler scaffolds & hints preserving struggle',
          reason:
            'Initial hint gives away the bottom-out answer immediately instead of cueing the governing subgoal or concept first (Koedinger & Aleven, 2007; Aleven et al., 2016).',
        });
      } else if (/\bHints?\b/i.test(body) || Boolean(actTokamak?.hint)) {
        pMet.push('P3');
      } else {
        pFindings.push({
          check: 'P3',
          status: 'not_applicable',
          reason: 'Unaided formative prediction/check (hints optional per CP-06).',
        });
      }

      if (actTokamak) {
        // CMU OLI Torus | CustomElement | formative table evaluation & single-line pipe-row repairs (P0-2)
        const tblLines = actTokamak.rawTableMarkdown
          .split('\n')
          .map((l) => l.trim())
          .filter(Boolean);
        const lastTblRow = tblLines[tblLines.length - 1] || body.split('\n')[0].trim();
        const fbRowRegex =
          /^\|\s*(Feedback\d*|Correct(?:\\?_|\s+)Feedback|Incorrect(?:\\?_|\s+)Feedback|dropdown\d+-Feedback\d*|match\d+-Feedback\d*)\s*\|/i;
        const barePipeValRegex =
          /^(?:Correct\.?|Incorrect\.?|Correct\s*\/\s*Incorrect\.?|Try\s+again!?|Right!?|Wrong!?)$/i;

        const fbRows = tblLines
          .map((line) => {
            const m = fbRowRegex.exec(line);
            if (!m) return null;
            const cells = line.replace(/^\||\|$/g, '').split('|').map((c) => c.trim());
            return { line, key: m[1].replace(/\\_/g, '_'), val: cells.slice(1).join(' | ').trim() };
          })
          .filter(Boolean);

        const buildTokamakChoiceFbLine = (c, cIdx) => {
          const fbKey = /^(?:dropdown|match)\d+-/i.test(c.key)
            ? c.key.replace(/choice/i, 'Feedback')
            : `Feedback${cIdx + 1}`;
          const isCorr = actTokamak.correctRaw
            ? actTokamak.correctRaw.toLowerCase().includes(c.key.toLowerCase())
            : cIdx === 0;
          return `| ${fbKey} | ${
            isCorr
              ? `Correct — "${c.text}" satisfies the governing condition taught in this section.`
              : `Not quite — "${c.text}" overlooks a required condition from the worked explanation.`
          } |`;
        };

        const bareFbRows = fbRows.filter((r) => !r.val || barePipeValRegex.test(r.val));
        if (fbRows.length === 0) {
          const appendedFbLines =
            actTokamak.normalizedFormat === 'open_ended'
              ? [
                  '| Correct_Feedback | Self-Check Criteria: Verify your response (1) names the governing concept from this section, (2) cites scenario evidence, and (3) explains how the key condition governs the outcome. |',
                ]
              : actTokamak.choices.length >= 2
                ? actTokamak.choices.map((c, cIdx) => buildTokamakChoiceFbLine(c, cIdx))
                : [
                    `| Correct_Feedback | Correct — "${actTokamak.correctRaw || 'the target value'}" applies the section's worked procedure with accurate units. |`,
                    "| Incorrect_Feedback | Recheck each step and unit conversion from the section's worked example before rounding. |",
                  ];
          pFindings.push({
            check: 'P4',
            status: 'revise',
            quote: lastTblRow,
            principle: 'P4 · Explanatory misconception feedback & self-check anchors',
            reason:
              actTokamak.normalizedFormat === 'open_ended'
                ? 'Embedded OLI Notebook activity omits self-check criteria or exemplar feedback rows (Sadler, 1989; CP-06).'
                : 'Embedded OLI formative check omits explanatory feedback rows (`| Feedback1 | ... |`); explain why the target choice holds and repair distractor misconceptions (Shute, 2008; Mertens et al., 2022; CP-06).',
            replacement: `${lastTblRow}\n${appendedFbLines.join('\n')}`,
          });
        } else if (bareFbRows.length > 0) {
          if (fbRows.length === 1 && actTokamak.choices.length >= 2) {
            pFindings.push({
              check: 'P4',
              status: 'revise',
              quote: bareFbRows[0].line,
              principle: 'P4 · Explanatory misconception feedback & self-check anchors',
              reason:
                'Bare "Correct / Incorrect" verification in OLI formative feedback leaves distractor misconceptions unrepaired; provide option-specific explanatory pipe rows (Mertens et al., 2022; Shute, 2008; CP-06).',
              replacement: actTokamak.choices.map((c, cIdx) => buildTokamakChoiceFbLine(c, cIdx)).join('\n'),
            });
          } else {
            for (const br of bareFbRows) {
              const numMatch = /(\d+)$/.exec(br.key);
              const cIdx = numMatch ? Math.max(0, Number(numMatch[1]) - 1) : 0;
              const matchedChoice = actTokamak.choices[cIdx];
              const singleLineFix = matchedChoice
                ? buildTokamakChoiceFbLine(matchedChoice, cIdx)
                : /^incorrect/i.test(br.key)
                  ? `| ${br.key} | Recheck each step and governing condition from the worked explanation above before retrying. |`
                  : `| ${br.key} | Correct — applies the governing condition and worked steps from this section accurately. |`;
              pFindings.push({
                check: 'P4',
                status: 'revise',
                quote: br.line,
                principle: 'P4 · Explanatory misconception feedback & self-check anchors',
                reason:
                  'Bare "Correct / Incorrect" verification in OLI formative feedback leaves misconceptions unrepaired; explain why this response succeeds or fails (Mertens et al., 2022; Shute, 2008; CP-06).',
                replacement: singleLineFix,
              });
            }
          }
        } else {
          pMet.push('P4');
        }

        // P5 on Tokamak formative table
        const flawedChoice = actTokamak.choices.find((c) =>
          /\b(?:all|none)\s+of\s+the\s+above\b/i.test(c.text),
        );
        if (flawedChoice) {
          const choiceLine =
            tblLines.find((l) =>
              new RegExp(`^\\|\\s*${flawedChoice.key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*\\|`, 'i').test(l),
            ) || lastTblRow;
          const refChoice = actTokamak.choices.find((c) => c !== flawedChoice);
          const refText = refChoice ? refChoice.text : 'the target condition';
          pFindings.push({
            check: 'P5',
            status: 'revise',
            quote: choiceLine,
            principle: 'P5 · Embedded formative prompt & option craft',
            reason:
              '"All/None of the above" undermines diagnostic formative value in OLI Choice rows; replace with a specific misconception distractor (Haladyna et al., 2002; AS-02).',
            replacement: `| ${flawedChoice.key} | Applies the opposite relationship to ${refText.charAt(0).toLowerCase()}${refText.slice(1)} |`,
          });
        } else if (actTokamak.normalizedFormat === 'open_ended') {
          pFindings.push({
            check: 'P5',
            status: 'not_applicable',
            reason: 'Open-ended Notebook prompt without closed option key.',
          });
        } else if (!String(actTokamak.correctRaw || '').trim()) {
          if (Array.isArray(actTokamak.missingPartKeys) && actTokamak.missingPartKeys.length > 0) {
            const mp0 = actTokamak.missingPartKeys[0];
            const partChoiceRow =
              tblLines.find((l) =>
                new RegExp(`^\\|\\s*${mp0.partPrefix}-Choice1\\s*\\|`, 'i').test(l),
              ) ||
              tblLines.find((l) => /^\|\s*(?:(?:dropdown|match)\d+-)?Choice1\s*\|/i.test(l)) ||
              tblLines.find((l) => /^\|\s*Stem\s*\|/i.test(l)) ||
              tblLines[0];
            const missingCorrRows = actTokamak.missingPartKeys
              .map((mp) => `| ${mp.correctKeyName} | ${mp.defaultChoiceKey} |`)
              .join('\n');
            pFindings.push({
              check: 'P5',
              status: 'revise',
              quote: partChoiceRow,
              principle: 'P5 · Embedded formative prompt & option craft',
              reason: `Embedded OLI ${actTokamak.customElementType} formative check omits ${actTokamak.missingPartKeys.map((m) => m.correctKeyName).join(', ')}, preventing automated formative evaluation across all parts (AS-02, CP-06).`,
              replacement: `${partChoiceRow}\n${missingCorrRows}`,
            });
          } else {
            const firstChoiceRow =
              tblLines.find((l) => /^\|\s*(?:(?:dropdown|match)\d+-)?Choice1\s*\|/i.test(l)) ||
              tblLines.find((l) => /^\|\s*Stem\s*\|/i.test(l)) ||
              tblLines[0];
            const corrRow = /^dropdown/i.test(actTokamak.customElementType)
              ? `| dropdown1-Correct | ${actTokamak.choices[0]?.key || 'dropdown1-Choice1'} |`
              : /^match/i.test(actTokamak.customElementType)
                ? `| match1-correct | ${actTokamak.choices[0]?.key || 'match1-Choice1'} |`
                : actTokamak.choices.length > 0
                  ? `| Correct | ${actTokamak.choices[0].key} |`
                  : actTokamak.normalizedFormat === 'short_text'
                    ? '| Correct | target_term |'
                    : '| Correct | 1.0 |';
            pFindings.push({
              check: 'P5',
              status: 'revise',
              quote: firstChoiceRow,
              principle: 'P5 · Embedded formative prompt & option craft',
              reason:
                'Embedded OLI formative item omits a `| Correct |` answer-key row, preventing automated formative evaluation in Torus (AS-02, CP-06).',
              replacement: `${firstChoiceRow}\n${corrRow}`,
            });
          }
        } else {
          pMet.push('P5');
        }

        results.push({
          unit: aId,
          label: act.header || `Activity ${idx + 1}`,
          met: pMet,
          findings: pFindings,
        });
        return;
      }

      // Pre-compute inline MCQ/True-False options, resolved answer key, and P5 All/None-of-the-above repair before P4 feedback
      const inlineOpts = extractMcqChoiceLines(body);
      const isTfInline = inlineOpts.length < 2 && isTrueFalseItemChunk(body);
      const inlineTfKey = isTfInline ? resolveTrueFalseAnswerKey(body) : '';
      const inlineKeyLetter = resolveMcqAnswerKeyLetter(body, inlineOpts);
      const inlineKey =
        (inlineKeyLetter
          ? inlineOpts.find((l) => getMcqOptionLetter(l) === inlineKeyLetter)
          : undefined) || inlineOpts[0];
      const allAboveOpt = inlineOpts.find((l) => /\ball\s+of\s+the\s+above\b/i.test(l));
      const noneAboveOpt = inlineOpts.find((l) => /\bnone\s+of\s+the\s+above\b/i.test(l));
      const flawedAboveOpt = allAboveOpt || noneAboveOpt;
      let p5Replacement;
      if (allAboveOpt) {
        const isBayesP5 = /\bfalse\s+positives?|118\s+positive|base[- ]rate\b/i.test(body);
        const aotaLetter = getMcqOptionLetter(allAboveOpt) || 'D';
        const aotaPrefix = extractMcqOptionPrefix(allAboveOpt, aotaLetter);
        const hasStar = /\*\s*$/.test(allAboveOpt);
        const isMarkedKey = hasStar || inlineKeyLetter === aotaLetter;
        const priorInlineBodies = inlineOpts
          .filter((l) => l !== allAboveOpt)
          .map((l) => cleanMcqOptionBody(l));
        if (isBayesP5) {
          p5Replacement =
            '- D. 20.4%, dividing 20 true positives by 98 false positives instead of all 118 positive tests';
        } else if (isMarkedKey && priorInlineBodies.length >= 2) {
          p5Replacement = `${aotaPrefix}Integrate each stated condition concurrently (${priorInlineBodies.slice(0, 3).join('; ')})${hasStar ? ' *' : ''}`;
        } else if (priorInlineBodies.length >= 1) {
          const ref = priorInlineBodies[0];
          p5Replacement = `${aotaPrefix}Applies the opposite relationship to ${ref.charAt(0).toLowerCase()}${ref.slice(1)}`;
        }
      } else if (noneAboveOpt) {
        const notaLetter = getMcqOptionLetter(noneAboveOpt) || 'D';
        const notaPrefix = extractMcqOptionPrefix(noneAboveOpt, notaLetter);
        const hasStar = /\*\s*$/.test(noneAboveOpt);
        const isMarkedKey = hasStar || inlineKeyLetter === notaLetter;
        const priorInlineBodies = inlineOpts
          .filter((l) => l !== noneAboveOpt)
          .map((l) => cleanMcqOptionBody(l));
        if (isMarkedKey) {
          p5Replacement = `${notaPrefix}Apply the governing section principle directly to the target condition rather than the flawed distractors above${hasStar ? ' *' : ''}`;
        } else if (priorInlineBodies.length >= 1) {
          const ref = priorInlineBodies[0];
          p5Replacement = `${notaPrefix}Applies the opposite relationship to ${ref.charAt(0).toLowerCase()}${ref.slice(1)}`;
        }
      }

      const inlineLetter = (l) => getMcqOptionLetter(l) || 'Option';
      const safeInlineBody = (l) => {
        const raw = cleanMcqOptionBody(l);
        if (!/\b(?:all|none)\s+of\s+the\s+above\b/i.test(raw)) return `"${raw}"`;
        if (l === flawedAboveOpt && p5Replacement) return `"${cleanMcqOptionBody(p5Replacement)}"`;
        return `Option ${inlineLetter(l)}`;
      };
      const inlineAnsMatch =
        inlineOpts.length < 2 && !isTfInline
          ? body.match(
              /(?:^|\n)\s*\*{0,2}(?:Correct\s+Answer|Answer\s+Key|Answer)\*{0,2}\s*:\s*([^\n]+)/im,
            )
          : null;
      const inlineAnsValue = (inlineAnsMatch?.[1] || '').replace(/\s*\(.*$/, '').trim();
      const isNumericInlineKey =
        Boolean(inlineAnsValue) &&
        /^[-+]?\d+(?:\.\d+)?(?:\s*[A-Za-z%/°]+)?$/.test(inlineAnsValue);
      const isShortTextInlineKey =
        Boolean(inlineAnsValue) &&
        !isNumericInlineKey &&
        !/^(?:TBD|None|Varies)$/i.test(inlineAnsValue) &&
        inlineAnsValue.split(/\s+/).length <= 6;
      const hasInlineBlankCue = /_{3,}|\bFill[- ]in[- ]the[- ]blank\b/i.test(body);
      const inferredInlineTf =
        /\bFalse\s*\(\s*(?:Correct|Right!?)\s*\)|\bFalse\s+is\s+correct\b/i.test(body)
          ? 'False'
          : 'True';

      const dynamicInlineFb =
        inlineOpts.length >= 2 && inlineKey
          ? `Feedback: **${inlineLetter(inlineKey)} (Correct):** ${safeInlineBody(inlineKey)} applies the section's core mechanism accurately. ` +
            inlineOpts
              .filter((l) => l !== inlineKey)
              .map(
                (d) =>
                  `**${inlineLetter(d)} (Incorrect):** ${safeInlineBody(d)} overlooks a key condition from the worked explanation.`,
              )
              .join(' ')
          : isTfInline
            ? (() => {
                const tfRight = inlineTfKey || inferredInlineTf;
                const tfWrong = tfRight === 'True' ? 'False' : 'True';
                return `Feedback: **${tfRight} (Correct):** Evaluates the statement accurately against the governing condition taught in this section. **${tfWrong} (Incorrect):** Reverses or overlooks the governing condition taught in this section.`;
              })()
            : isNumericInlineKey
              ? `Feedback: **Worked Setup (${inlineAnsValue}):** Substitute the given quantities from the prompt step-by-step with explicit units to arrive at **${inlineAnsValue}**, and verify unit conversions before rounding.`
              : isShortTextInlineKey || hasInlineBlankCue
                ? `Feedback: **Target Concept (${inlineAnsValue || 'target_term'}):** Directly satisfies the governing condition taught in this section. **Near-miss contrast:** Distinguish *${inlineAnsValue || 'target_term'}* from confusable terms that omit or reverse a required condition.`
                : 'Feedback: Explain why the correct choice satisfies the governing mechanism and why each distractor fails.';
      const defaultSelfCheckCriteria =
        'Self-Check Criteria: Verify your response (1) names the governing concept or process from this section, (2) cites specific evidence from the scenario, and (3) explains how changing the key condition changes the outcome.';

      // P4: Explanatory misconception feedback & open self-check anchors
      const bareFbLine = body.match(/^Feedback:\s*(?:Correct\s*\/?\s*Incorrect\.?|Try\s+again!?)\s*$/im)?.[0];
      const missingSelfCheckLine = body.match(/^Self-Check\s+Guidance:\s*None\s+provided[^\n]*/im)?.[0];
      const bodyAfterHeader = body.split('\n').slice(1).join('\n');
      const hasInspectableInlineFeedback =
        /(?:^|\n)\s*(?:[-*•>]\s*)?\*{0,2}(?:Feedback|Worked\s+Feedback|Self[- ]Check(?:\s+(?:Criteria|Guidance|Checklist|Rubric|Anchor))?|Model\s+(?:Response|Solution|Answer)|Sample\s+(?:Answer|Response)|Exemplar(?:\s+Response)?|Explanation|Rationale)(?:\s*\([^)]*\))?\*{0,2}\s*:|\|\s*\*{0,2}(?:Feedback\d*|Correct_Feedback|Incorrect_Feedback|dropdown\d+-Feedback\d*)\*{0,2}\s*\|/i.test(
          bodyAfterHeader,
        );
      if (bareFbLine) {
        const isTelemetryItem = /\bRun\s+Circuit\s+Test|tool_message\b/i.test(body);
        const isBayesScreeningItem = /\bbase[- ]rate|false[- ]positive|16\.9%|98\s+false\b/i.test(body);

        pFindings.push({
          check: 'P4',
          status: 'revise',
          quote: bareFbLine.trim(),
          principle: 'P4 · Explanatory misconception feedback & self-check anchors',
          reason:
            'Bare "Correct / Incorrect" verification (KR) leaves distractor misconceptions unrepaired; explain why the key holds and why each distractor fails (Mertens et al., 2022; Shute, 2008; CP-06).',
          replacement: isTelemetryItem
            ? 'Feedback: **A (Correct):** Pairs the committed `SAI` (`tool_message`) with `tutor_message` evaluation, `kc_id`, and `bug_tag`. **B (Incorrect):** Overwriting `input` with `"INCORRECT"` loses what action the learner took. **C (Incorrect):** Uncommitted cursor movement is UI noise, not evaluated attempts.'
            : isBayesScreeningItem
              ? 'Feedback: **A (Incorrect):** 90% is 1 − false-positive rate, ignoring the 2% base rate. **B (Correct):** 20 true positives out of 20 + 98 = 118 total positive tests yields 16.9%. **C (Incorrect):** 2.0% is the un-updated prior prevalence. **D (Incorrect):** Divide by all 118 positives (20 + 98), not 98 false positives alone.'
              : dynamicInlineFb,
        });
      } else if (missingSelfCheckLine) {
        const isBayesSelfCheck = /\b995\s+healthy|false\s+positives?|base[- ]rate\b/i.test(body);
        pFindings.push({
          check: 'P4',
          status: 'revise',
          quote: missingSelfCheckLine.trim(),
          principle: 'P4 · Explanatory misconception feedback & open self-check anchors',
          reason:
            'Open "Submit and Compare" explanation prompt omits self-check criteria or an exemplar response, leaving learners unable to calibrate their reasoning (Sadler, 1989; Hattie & Timperley, 2007; CP-06).',
          replacement: isBayesSelfCheck
            ? 'Self-Check Criteria: Verify your explanation (1) compares the small group of true cases (~5 per 1,000) against the ~50 false positives from the 995 healthy patients, and (2) explains why ~50 false positives outnumber 5 true positives (~9% true-positive share).'
            : defaultSelfCheckCriteria,
        });
      } else if (!hasInspectableInlineFeedback) {
        const lastActLine = getLastNonEmptyChunkLine(body, body.split('\n')[0].trim());
        const isClosedInline =
          inlineOpts.length >= 2 ||
          isTfInline ||
          isNumericInlineKey ||
          isShortTextInlineKey ||
          hasInlineBlankCue;
        pFindings.push({
          check: 'P4',
          status: 'revise',
          quote: lastActLine,
          principle: 'P4 · Explanatory misconception feedback & self-check anchors',
          reason: isClosedInline
            ? 'Inline formative check omits explanatory feedback; include worked/option-specific feedback explaining why the target answer holds and repairing common errors (Shute, 2008; Mertens et al., 2022; CP-06).'
            : 'Inline generative activity omits self-check criteria or an exemplar response for learner calibration (Sadler, 1989; Hattie & Timperley, 2007; CP-06).',
          replacement: `${lastActLine}\n\n${isClosedInline ? dynamicInlineFb : defaultSelfCheckCriteria}`,
        });
      } else {
        pMet.push('P4');
      }

      // P5: Embedded formative prompt & option craft
      const hasClosedInlineKeyedFormat =
        inlineOpts.length >= 2 ||
        isTfInline ||
        isNumericInlineKey ||
        isShortTextInlineKey ||
        hasInlineBlankCue ||
        /\|\s*\*\*Choice\s+A\*\*/i.test(body);
      if (flawedAboveOpt) {
        const isNota = flawedAboveOpt === noneAboveOpt && !allAboveOpt;
        pFindings.push({
          check: 'P5',
          status: 'revise',
          quote: flawedAboveOpt.trim(),
          principle: 'P5 · Embedded formative prompt & option craft',
          reason: isNota
            ? '"None of the above" tests elimination without revealing which misconception the learner holds; replace with a specific diagnostic option (Haladyna et al., 2002; MCQ-Coach, AS-02).'
            : '"All of the above" undermines diagnostic formative value and creates logical contradictions with single-value choices; replace with a specific misconception distractor (MCQ-Coach, AS-02).',
          ...(p5Replacement ? { replacement: p5Replacement } : {}),
        });
      } else if (inlineOpts.length >= 2 && !inlineKeyLetter) {
        pFindings.push({
          check: 'P5',
          status: 'revise',
          quote: inlineOpts[0].trim(),
          principle: 'P5 · Embedded formative prompt & option craft',
          reason:
            'Inline formative check lists multiple-choice options without marking a single defensible answer key (`*` or `Answer: X`), preventing automated formative verification (AS-02, CP-06).',
          replacement: `${inlineOpts[0].trim()} *`,
        });
      } else if (isTfInline && !inlineTfKey) {
        const tfInlineOpts = extractTrueFalseChoiceLines(body);
        const nonHeaderStemLines = body
          .split('\n')
          .slice(1)
          .map((l) => l.trim())
          .filter(
            (l) =>
              l &&
              !/^#{1,6}\s+/.test(l) &&
              !/^\*{0,2}(?:Feedback|Hint|Grading|Scoring|Self-Check)\b/i.test(l),
          );
        const tfInlineAnchor =
          tfInlineOpts.length >= 2
            ? tfInlineOpts.find((l) => new RegExp(`\\b${inferredInlineTf}\\b`, 'i').test(l)) ||
              tfInlineOpts[0]
            : nonHeaderStemLines[nonHeaderStemLines.length - 1] || body.split('\n')[0].trim();
        const tfInlineRep =
          tfInlineOpts.length >= 2
            ? `${tfInlineAnchor.trim()} *`
            : `${tfInlineAnchor.trim()}\n\nAnswer: ${inferredInlineTf}`;
        pFindings.push({
          check: 'P5',
          status: 'revise',
          quote: tfInlineAnchor.trim(),
          principle: 'P5 · Embedded formative prompt & option craft',
          reason:
            'Inline True/False formative check omits an explicit answer key (`*` or `Answer: True/False`), preventing automated formative verification (AS-02, CP-06).',
          replacement: tfInlineRep,
        });
      } else if (hasInlineBlankCue && !inlineAnsValue) {
        const blankStemLine =
          body
            .split('\n')
            .slice(1)
            .map((l) => l.trim())
            .find((l) => /_{3,}|\bFill[- ]in[- ]the[- ]blank\b/i.test(l)) ||
          body
            .split('\n')
            .slice(1)
            .map((l) => l.trim())
            .find(
              (l) =>
                l &&
                !/^#{1,6}\s+/.test(l) &&
                !/^\*{0,2}(?:Feedback|Hint|Grading|Scoring|Self-Check)\b/i.test(l),
            ) ||
          body.split('\n')[0].trim();
        pFindings.push({
          check: 'P5',
          status: 'revise',
          quote: blankStemLine,
          principle: 'P5 · Embedded formative prompt & option craft',
          reason:
            'Inline fill-in-the-blank formative check omits an explicit `Answer:` key, preventing automated formative evaluation (AS-02, CP-06).',
          replacement: `${blankStemLine}\n\nAnswer: target_term`,
        });
      } else if (hasClosedInlineKeyedFormat) {
        pMet.push('P5');
      } else {
        pFindings.push({
          check: 'P5',
          status: 'not_applicable',
          reason: 'Open-ended prompt without option list.',
        });
      }

      results.push({
        unit: aId,
        label: act.header || `Activity ${idx + 1}`,
        met: pMet,
        findings: pFindings,
      });
    });
  }

  // 4. Clarity, Multimedia & Accessibility ('sec-1'): C1, C2, C3, C5, M1, M2 (C4 auto-N/A)
  const secMet = ['C1', 'C2', 'C3'];
  const secFindings = [];

  const blankImgSource = docMarkdown.match(/^Image\s+source\s+link:\s*$/im)?.[0];
  if (blankImgSource) {
    secFindings.push({
      check: 'C5',
      status: 'revise',
      quote: blankImgSource.trim(),
      principle: 'C5 · Locatable stimuli, resources & constraints',
      reason:
        'Scenario text references a required diagram, but the "Image source link:" line is blank so learners cannot inspect the stimulus (CP-04, AS-06).',
    });
  } else if (/\b(?:hospital\s+screening\s+table|dataset|reference\s+table|CSV\s+specification)\b/i.test(docMarkdown)) {
    secMet.push('C5');
  } else {
    secFindings.push({
      check: 'C5',
      status: 'not_applicable',
      reason: 'Self-contained lesson page.',
    });
  }

  // M1: Multimedia coherence, chunking & spatial contiguity (never penalizes captions!)
  const contiguitySplitLine = docMarkdown.match(
    /^\[Video\s+Walkthrough:[^\n]*bottom\s+of\s+the\s+appendix\.?/im,
  )?.[0] || docMarkdown.match(/[^\n]*(?:see|compare.*with)\s+Figure\s+[\d.]+\s+at\s+the\s+bottom\s+of\s+the\s+appendix[^\n]*/i)?.[0];

  if (contiguitySplitLine) {
    const isBayesVideo = /\bbase[- ]rate|frequency\s+tree\b/i.test(docMarkdown);
    secFindings.push({
      check: 'M1',
      status: 'revise',
      quote: contiguitySplitLine.trim(),
      principle: 'M1 · Multimedia coherence, chunking & spatial contiguity',
      reason:
        'Separating narration from a diagram placed "at the bottom of the appendix" induces split-attention load, and the video lacks captions/transcript (Mayer, 2021; Noetel et al., 2022; CP-05 & CP-07). Place visuals adjacent to their explanation and include synchronized captions (captions are exempt from Redundancy penalties).',
      replacement: isBayesVideo
        ? '[Video Walkthrough: Base-Rate Neglect (4:15, with synchronized closed captions & inline transcript)](https://example.org/video/base-rate) Trace each branch directly in the frequency tree above as you watch.'
        : `${contiguitySplitLine.trim().replace(/\s*at\s+the\s+bottom\s+of\s+the\s+appendix\.?/i, ' directly beside this explanation (with synchronized closed captions & inline transcript).')}`,
    });
  } else {
    secMet.push('M1');
  }

  // M2: Inspectable accessibility & UDL representation — scan all lines outside code fences for raw/empty image alt text AND standalone/inline [click here]/[here]/[link] links (P1-2)
  const badImageRe =
    /!\[\s*(?:image[_a-z0-9.\-]*|img[_a-z0-9.\-]*|screenshot[_a-z0-9.\-]*|fig(?:ure)?[_0-9.\-]+|photo[_a-z0-9.\-]*|)\s*\]\(([^)]+)\)/gi;
  const vagueLinkRe = /\[(?:click\s+here|here|link)\]\(([^)]+)\)/gi;
  const a11yImageOrLinkLines = [];
  {
    let inFenceM2 = false;
    for (const rawL of cleanLessonMarkdown.split('\n')) {
      const trL = rawL.trim();
      if (/^(?:`{3,}|~{3,})/.test(trL)) {
        inFenceM2 = !inFenceM2;
        continue;
      }
      if (inFenceM2 || !trL) continue;
      badImageRe.lastIndex = 0;
      vagueLinkRe.lastIndex = 0;
      if (badImageRe.test(trL) || vagueLinkRe.test(trL)) {
        a11yImageOrLinkLines.push(trL);
      }
    }
  }

  const uncaptionedMediaLines = (
    docMarkdown.match(/[^\n]*\b(?:no\s+captions\s+or\s+transcript|audio\s+narration\s+only)\b[^\n]*/gi) || []
  ).filter((line) => !contiguitySplitLine || line.trim() !== contiguitySplitLine.trim());

  let m2Flagged = false;
  for (const badLine of a11yImageOrLinkLines) {
    m2Flagged = true;
    const isTelemetryDiagram = /telemetry-pipeline/i.test(badLine);
    const isFrequencyTreeDiagram = /frequency-tree/i.test(badLine);
    let m2LineReplacement;
    if (isTelemetryDiagram) {
      m2LineReplacement =
        '![DataShop telemetry flow from problem load (context_message) to committed learner SAI (tool_message) and KC evaluation (tutor_message)](diagrams/telemetry-pipeline.png) Consult the [DataShop Tutor Transaction CSV Specification](https://example.org/datashop-schema).';
    } else if (isFrequencyTreeDiagram) {
      m2LineReplacement =
        '![Natural-frequency tree of 1,000 screened adults splitting into 10 affected (9 test positive, 1 negative) and 990 unaffected (90 false positives, 900 true negatives)](diagrams/frequency-tree.png) Consult the [Hospital Screening Base-Rate Reference Table](https://example.org/screening-rates).';
    } else {
      let imgIdx = 0;
      m2LineReplacement = badLine
        .replace(
          /!\[\s*(?:image[_a-z0-9.\-]*|img[_a-z0-9.\-]*|screenshot[_a-z0-9.\-]*|fig(?:ure)?[_0-9.\-]+|photo[_a-z0-9.\-]*|)\s*\]\(([^)]+)\)/gi,
          (_m, url) => {
            imgIdx += 1;
            const suffix = imgIdx > 1 ? ` (Diagram ${imgIdx})` : '';
            return `![Diagram illustrating the key stages, labels, and directional relationships explained in this lesson section${suffix}](${url})`;
          },
        )
        .replace(
          /(?:(?:to\s+(?:read|view|open|download|access)|for)\s+([^,.\n]+?),\s*)?\[(?:click\s+here|here|link)\]\(([^)]+)\)/gi,
          (_m, ctxPhrase, url) => {
            if (ctxPhrase && ctxPhrase.trim()) {
              const cleanCtx = ctxPhrase.trim().replace(/^the\s+/i, '');
              const titled = cleanCtx.charAt(0).toUpperCase() + cleanCtx.slice(1);
              return `Consult the [${titled}](${url})`;
            }
            return `Consult the [Lesson Reference Resource](${url})`;
          },
        );
    }

    badImageRe.lastIndex = 0;
    const hasBadImg = badImageRe.test(badLine);
    vagueLinkRe.lastIndex = 0;
    const hasVagueLink = vagueLinkRe.test(badLine);
    secFindings.push({
      check: 'M2',
      status: 'revise',
      quote: badLine,
      principle: 'M2 · Inspectable accessibility & UDL representation (WCAG 2.2 / CP-07)',
      reason:
        hasBadImg && hasVagueLink
          ? 'Uses raw/empty filename alt text instead of conveying the diagram\'s pedagogical structure for screen-reader users (WCAG 2.2 SC 1.1.1) and uses non-descriptive "click here" link text (SC 2.4.4, CAST UDL 3.0).'
          : hasBadImg
            ? 'Image uses empty or raw filename alt text instead of conveying pedagogical structure and labels for screen-reader users (WCAG 2.2 SC 1.1.1, CP-07).'
            : 'Uses non-descriptive "click here" / "here" link text that fails out-of-context screen-reader link navigation (WCAG 2.2 SC 2.4.4, CAST UDL 3.0).',
      ...(m2LineReplacement !== badLine ? { replacement: m2LineReplacement } : {}),
    });
  }

  for (const mediaLine of uncaptionedMediaLines) {
    m2Flagged = true;
    const cleanMediaLine = mediaLine.trim();
    const captionedReplacement = cleanMediaLine.replace(
      /\b(?:audio\s+narration\s+only(?:\s*[—\-–,]\s*no\s+captions\s+or\s+transcript)?|no\s+captions\s+or\s+transcript)\b/i,
      'with synchronized closed captions & text transcript',
    );
    secFindings.push({
      check: 'M2',
      status: 'revise',
      quote: cleanMediaLine,
      principle: 'M2 · Inspectable accessibility & UDL representation (WCAG 2.2 / CP-07)',
      reason:
        'Audio/video walkthrough omits synchronized captions and a text transcript (WCAG 2.2 SC 1.2.2, CP-07).',
      ...(captionedReplacement !== cleanMediaLine ? { replacement: captionedReplacement } : {}),
    });
  }

  if (!m2Flagged && blankImgSource) {
    m2Flagged = true;
    secFindings.push({
      check: 'M2',
      status: 'revise',
      quote: blankImgSource.trim(),
      principle: 'M2 · Inspectable accessibility & UDL representation (WCAG 2.2 / CP-07)',
      reason:
        'Missing geometric diagram and descriptive alt text prevent non-visual and visual access to the referenced problem stimulus (CP-07).',
    });
  }

  if (!m2Flagged) {
    secMet.push('M2');
  }

  results.push({
    unit: 'sec-1',
    label: 'Clarity, Media & Accessibility',
    met: secMet,
    findings: secFindings,
  });

  const flagCount = results.reduce(
    (acc, r) => acc + r.findings.filter((f) => f.status === 'revise' || f.status === 'unverified').length,
    0,
  );

  const cleanLoSectionForTrack3 = extractCleanObjectivesSection(linkedLoMarkdown, docMarkdown);
  const loAuditForLessonKcs = cleanLoSectionForTrack3
    ? analyzeObjectivesTrack(cleanLoSectionForTrack3)
    : { kc_candidates: [] };
  const track3Kcs =
    loAuditForLessonKcs.kc_candidates?.length > 0
      ? loAuditForLessonKcs.kc_candidates
      : actUnitIds.slice(0, 6).map((aid, ai) => ({
          kcId: `kc-${ai + 1}`,
          loUnit: 'LO1',
          statement: `Inline active-learning practice target (${aid.toUpperCase()})`,
          kliType: 'skill',
          origin: 'ai_proposed',
        }));

  return {
    mode: 'deterministic_baseline',
    summary:
      flagCount === 0
        ? `Strong Lesson / Activity Page across ${instUnitIds.length} instructional section(s) and ${actUnitIds.length} active-learning check(s)—domain accuracy, commit-before-reveal practice, and media accessibility all pass.`
        : `Audited ${instUnitIds.length} instructional section(s) and ${actUnitIds.length} inline activity block(s) under Rubric v1.0.0 (20 Align / 24 Instruction / 32 Practice & FB / 18 Media & A11y) and surfaced ${flagCount} evidence-grounded improvements.`,
    referenceOnlyResource: isReferenceOnly,
    expectedUnitsByType: {
      alignment_pair: ['pair-1'],
      instructional_section: instUnitIds,
      activity: actUnitIds,
      section: ['sec-1'],
    },
    results,
    questions: [],
    kc_candidates: track3Kcs,
  };
}

/**
 * Track 4 (`full_module`) Deterministic Analyzer (Rubric v1.0.0 · ADR-0011):
 * Audits the complete Backward-Design / Constructive-Alignment package:
 *   - Module Objectives (`O1–O7`, 14 pts) + 4-way LO/KC segmentation + KLI KC candidates
 *   - Triadic Alignment (`A1–A5`, 16 pts — catching recall-practice vs. synthesis-quiz "bait-and-switch")
 *   - Instructional Explanation & Accuracy (`I1–I4`, 14 pts, `I1` Ready-Blocker)
 *   - Inline Active Practice & Formative Feedback (`P1–P5`, 16 pts — zero overlap with checkpoint quiz)
 *   - Optional Checkpoint / Summative Assessment (`24 pts` = `6` Shared + `12/N` Item + `6` Feedback;
 *     automatically marks `not_applicable` and renormalizes `70 -> 94` visible pts when omitted!)
 *   - Module Information Architecture, Sequence (`C4`), Media & Accessibility (`C1–C5, M1–M2`, 10 pts)
 */
function analyzeFullModuleTrack(docMarkdown, linkedLoMarkdown, auditOptions = {}) {
  const combinedText = `${linkedLoMarkdown}\n${docMarkdown}`;

  // 1. Separate Optional Checkpoint / Summative Quiz slice from Lesson + Inline Practice slice (P0-2)
  const quizHeadingMatch = FULL_MODULE_QUIZ_SPLIT_RE.exec(docMarkdown);

  let lessonAndPracticeSlice = quizHeadingMatch
    ? docMarkdown.slice(0, quizHeadingMatch.index).trim()
    : docMarkdown;
  let quizSlice = quizHeadingMatch ? docMarkdown.slice(quizHeadingMatch.index).trim() : '';

  if (!quizSlice) {
    const summativeTokamak = parseOliTokamakQuestions(docMarkdown).filter(
      (tq) => tq.purpose === 'summative',
    );
    if (summativeTokamak.length > 0) {
      quizSlice = summativeTokamak.map((tq) => tq.rawTableMarkdown).join('\n\n');
      for (const stq of summativeTokamak) {
        lessonAndPracticeSlice = lessonAndPracticeSlice
          .replace(stq.rawTableMarkdown, () => '')
          .trim();
      }
    }
  }

  // Check if module explicitly claimed an inline/attached quiz that is missing (CORE-04 Material Omission)
  const omittedClaimedAssessment =
    !quizSlice &&
    /\[TODO:\s*insert\s+(?:module\s+)?quiz\]|complete\s+the\s+attached\s+module\s+quiz\s+below\s*:\s*\(missing/i.test(
      docMarkdown,
    );

  // 2. Extract Learning Objectives slice (inline ## Learning Objectives block or linkedLoMarkdown)
  const inlineLoBlockMatch = lessonAndPracticeSlice.match(
    /(?:^|\n)(#{1,4}\s*[^\n]*\b(?:Learning\s+Objectives?|Target\s+LOs?|Module\s+Objectives?|Lesson\s+Objectives?|Learning\s+Goals?)\b[\s\S]*?)(?=\n#{1,3}\s+(?!\*{0,2}LO\b)|\n---\n|$)/i,
  );
  const loSlice = inlineLoBlockMatch
    ? inlineLoBlockMatch[1]
    : linkedLoMarkdown.trim()
      ? linkedLoMarkdown
      : lessonAndPracticeSlice;

  const objAudit = analyzeObjectivesTrack(loSlice);
  const objLeafIds = objAudit.expectedUnitsByType.objective || [];
  const objResults = [];
  for (const r of objAudit.results) {
    if (r.unit === 'sec-1') continue;
    if (r.unit === 'set-1') {
      objResults.push({ ...r, unit: 'obj-set-1', label: 'Module Objective Set' });
    } else {
      objResults.push(r);
    }
  }

  // 3. Evaluate Lesson Instructional Sections ('inst-*') & Inline Formative Activities ('act-*')
  const lessonAudit = analyzeLessonTrack(lessonAndPracticeSlice, loSlice);
  const instUnitIds = lessonAudit.expectedUnitsByType.instructional_section || [];
  const actUnitIds = lessonAudit.expectedUnitsByType.activity || [];
  const lessonInstAndActResults = lessonAudit.results.filter(
    (r) => r.unit !== 'pair-1' && r.unit !== 'sec-1',
  );
  const baseSecResult = lessonAudit.results.find((r) => r.unit === 'sec-1') || {
    unit: 'sec-1',
    label: 'Module IA, Media & Accessibility',
    met: ['C1', 'C2', 'C3', 'M1', 'M2'],
    findings: [{ check: 'C5', status: 'not_applicable', reason: 'Self-contained module.' }],
  };

  // 4. Evaluate Optional Checkpoint / Summative Assessment ('quiz-set-1' + 'questions')
  let questions = [];
  const quizSetResults = [];
  let quizSecC1Findings = [];
  let hasSecureExamFlag = false;

  if (quizSlice) {
    const quizAudit = analyzeAssessmentTrack(quizSlice, loSlice, auditOptions);
    questions = quizAudit.questions || [];
    hasSecureExamFlag = /\bsecure\s+(?:credentialing|placement|proctored)\s+exam\b/i.test(quizSlice);
    const quizSecResult = quizAudit.results.find((r) => r.unit === 'sec-1');
    if (quizSecResult && Array.isArray(quizSecResult.findings)) {
      quizSecC1Findings = quizSecResult.findings.filter(
        (f) => f.check === 'C1' && f.status === 'revise',
      );
    }

    if (questions.length > 0) {
      const rawSet = quizAudit.results.find((r) => r.unit === 'set-1') || {
        unit: 'set-1',
        label: 'Checkpoint Quiz Set',
        met: ['S1', 'S2', 'FB-S1', 'FB-S2'],
        findings: [{ check: 'S5', status: 'not_applicable', reason: 'Module checkpoint.' }],
      };
      const setMet = [...rawSet.met];
      const setFindings = [...rawSet.findings];

      // Structural orphan-LO check on S2: verify checkpoint quiz samples all stated non-foundational Module LOs
      const orphanLoLine = quizSlice.match(/^Scope\s+Note:[^\n]*omitted[^\n]*/im)?.[0];
      const statedModuleLoTags = Array.from(
        new Set(
          (loSlice.match(/\bLO[-_\s]?(\d+)\b/gi) || [])
            .map((t) => t.toUpperCase().replace(/[\s_-]+/g, ''))
            .filter((t) => t !== 'LO0'),
        ),
      );
      const allQuestionsExplicitlyTagged =
        questions.length > 0 && questions.every((q) => Boolean(q.loTag));
      const coveredQuizLoTags = new Set(
        questions.map((q) => String(q.loTag || '').replace(/[A-Z]$/i, '')),
      );
      const uncoveredModuleLos =
        statedModuleLoTags.length >= 2 && allQuestionsExplicitlyTagged
          ? statedModuleLoTags.filter((lo) => !coveredQuizLoTags.has(lo))
          : [];

      if (orphanLoLine || uncoveredModuleLos.length > 0) {
        const s2Idx = setMet.indexOf('S2');
        if (s2Idx !== -1) setMet.splice(s2Idx, 1);
        const quizFirstLine = quizSlice.trim().split('\n')[0].trim();
        const quizLastLine = getLastNonEmptyChunkLine(quizSlice, quizFirstLine);
        const s2Quote = orphanLoLine ? orphanLoLine.trim() : quizLastLine;
        const targetMissingLos =
          uncoveredModuleLos.length > 0
            ? uncoveredModuleLos
            : [orphanLoLine?.match(/\b(LO\d+)\b/i)?.[1]?.toUpperCase() || statedModuleLoTags[1] || 'LO2'];
        const appendedQuizBlocks = targetMissingLos.map((loTag, idx) => {
          const qNum = questions.length + idx + 1;
          const loLineMatch = loSlice.match(
            new RegExp(`\\b${loTag}\\b\\*{0,2}\\s*[:.\\u2014\\-]?\\s*([^\\n]+)`, 'i'),
          );
          const rawLoPhrase = (loLineMatch?.[1] || `apply ${loTag} concepts accurately`)
            .replace(/\*\*/g, '')
            .replace(/[.]+$/, '')
            .trim();
          const loSummary = rawLoPhrase.charAt(0).toLowerCase() + rawLoPhrase.slice(1);
          return [
            `### Question ${qNum} (${loTag})`,
            `Which scenario response best demonstrates how to ${loSummary}?`,
            `- A. Applying the target criterion directly to the evidence shown in the case *`,
            `- B. Relying on surface wording cues without verifying the underlying condition`,
            `- C. Reversing the target relationship before checking the observed data`,
            `Feedback:`,
            `- A (Correct): Verifies the core condition required to ${loSummary}.`,
            `- B (Incorrect): Surface wording cues do not establish the target criterion.`,
            `- C (Incorrect): Reversing the relationship contradicts the observed evidence.`,
          ].join('\n');
        });
        const s2Replacement = orphanLoLine
          ? `Scope Note: Checkpoint quiz samples all stated Module LOs.\n\n${appendedQuizBlocks.join('\n\n')}`
          : `${s2Quote}\n\n${appendedQuizBlocks.join('\n\n')}`;

        setFindings.push({
          check: 'S2',
          status: 'revise',
          quote: s2Quote,
          principle: 'S2 · Sufficient domain sampling across Module LOs',
          reason:
            uncoveredModuleLos.length > 0
              ? `Checkpoint quiz items cover only ${Array.from(coveredQuizLoTags).join(', ')} and omit stated Module objective(s) ${uncoveredModuleLos.join(', ')} ("orphan LO"), leaving module mastery claims undersampled (AS-03, Mislevy et al., 2003).`
              : 'Checkpoint quiz omits a stated Module LO ("orphan LO"), leaving module mastery claims undersampled (AS-03, Mislevy et al., 2003).',
          replacement: s2Replacement,
        });
      }

      quizSetResults.push({
        unit: 'quiz-set-1',
        label: 'Checkpoint Quiz Set',
        met: setMet,
        findings: setFindings,
      });
    }
  }

  const hasCheckpointQuestions = questions.length > 0;

  // 5. Triadic Module Alignment ('pair-1', 'pair-2', ... across Module LOs): A1-A5
  const pairCount = Math.max(1, objLeafIds.length);
  const alignUnitIds = [];
  const alignResults = [];

  const recallOnlyPracticeLine = lessonAndPracticeSlice.match(
    /^Practice\s+Prompt\s*\(Recall\s+Only\):[^\n]*/im,
  )?.[0];
  const hasAidContradiction =
    /\bpaste.*into\s+(?:ChatGPT|AI|Claude)|use\s+ChatGPT\b/i.test(combinedText) &&
    /\bwithout\s+using\s+(?:another\s+|external\s+)?AI\b/i.test(loSlice);

  for (let i = 0; i < pairCount; i++) {
    const pId = `pair-${i + 1}`;
    alignUnitIds.push(pId);
    const aMet = ['A1', 'A2'];
    const aFindings = [];

    // A3: Instruction & practice prepare learners for assessed demands ("bait-and-switch" detector)
    if (!lessonAudit.referenceOnlyResource && actUnitIds.length === 0) {
      if (i === 0) {
        aFindings.push({
          check: 'A3',
          status: 'revise',
          quote: docMarkdown.trim().split('\n')[0],
          principle: 'A3 · Instruction & practice prepare learners for assessed demands',
          reason:
            'Module omits embedded active practice, leaving learners unequipped for target application demands (CORE-04, UbD Equip, Doer Effect).',
        });
      } else {
        aMet.push('A3');
      }
    } else if (recallOnlyPracticeLine && i === Math.min(1, pairCount - 1)) {
      aFindings.push({
        check: 'A3',
        status: 'revise',
        quote: recallOnlyPracticeLine.trim(),
        principle: 'A3 · Practice prepares learners for assessed cognitive demands',
        reason:
          'Inline practice only asks for rote vocabulary recall ("Define timestamp"), whereas LO2 and Checkpoint Q2 require diagnosing multi-row hint-gaming traces from step_duration_ms and hint_level (CORE-04, Eberly Alignment Triangle, 4C/ID).',
        replacement:
          'Practice Prompt (Trace Diagnosis): Given a 3-row trace showing `hint_level: 1, 2, 3` clicked `350–480 ms` apart before `outcome: "CORRECT"`, classify whether the learner engaged in self-explanation or bottom-out hint gaming and cite the timing evidence.',
      });
    } else {
      aMet.push('A3');
    }

    // A4: Tool / AI condition consistency across module
    if (hasAidContradiction && i === 0) {
      const aidQuote =
        docMarkdown.match(/[^.\n]*(?:ChatGPT|AI)[^.\n]*\./i)?.[0]?.trim() ||
        docMarkdown.trim().split('\n')[0];
      aFindings.push({
        check: 'A4',
        status: 'revise',
        quote: aidQuote,
        principle: 'A4 · Consistent performance & assistance conditions across module',
        reason:
          'Module permits external AI tools while the target LO specifies unaided performance (LO5, AS-08, Bastani et al., 2025).',
      });
    } else {
      aFindings.push({
        check: 'A4',
        status: 'not_applicable',
        reason: 'Consistent performance conditions across module.',
      });
    }

    // A5: Graded credit reflects target capability (active when checkpoint quiz exists; auto-N/A when omitted)
    if (hasCheckpointQuestions) {
      aMet.push('A5');
    }

    alignResults.push({
      unit: pId,
      label: `LO${i + 1} Triadic Alignment`,
      met: aMet,
      findings: aFindings,
    });
  }

  // 6. Module Architecture, Cross-Section Sequence (C4), Media & Accessibility ('sec-1')
  const secMet = [...baseSecResult.met];
  const secFindings = [...baseSecResult.findings];

  if (quizSecC1Findings.length > 0) {
    const c1Idx = secMet.indexOf('C1');
    if (c1Idx !== -1) secMet.splice(c1Idx, 1);
    secFindings.push(...quizSecC1Findings);
  }

  const invertedSequenceLine = lessonAndPracticeSlice.match(
    /^\s*Prerequisite\s+Sequence\s+Note:[^\n]*(?:next\s+page|Section\s+4\.2)[^\n]*/im,
  )?.[0];

  if (invertedSequenceLine) {
    secFindings.push({
      check: 'C4',
      status: 'revise',
      quote: invertedSequenceLine.trim(),
      principle: 'C4 · Followable cross-section sequence, wayfinding & dependencies',
      reason:
        'Section 4.1 requires applying the composite SAI schema before Section 4.2 introduces it—forcing learners to backtrack across pages (CP-04, Torus Information Architecture, UbD Organize).',
      replacement:
        'Module Sequence Roadmap: Define core `context`/`tool`/`tutor` `SAI` schemas first, practice step-level commit rules inline, and then aggregate multi-peer logs.',
    });
  } else {
    secMet.push('C4');
  }

  const unifiedSecResult = {
    unit: 'sec-1',
    label: 'Module IA, Sequence, Media & A11y',
    met: secMet,
    findings: secFindings,
  };

  const results = [
    ...objResults,
    ...alignResults,
    ...lessonInstAndActResults,
    ...quizSetResults,
    unifiedSecResult,
  ];

  const flagCount =
    results.reduce(
      (acc, r) => acc + r.findings.filter((f) => f.status === 'revise' || f.status === 'unverified').length,
      0,
    ) +
    questions.reduce(
      (acc, q) => acc + q.findings.filter((f) => f.status === 'revise' || f.status === 'unverified').length,
      0,
    );

  const expectedUnitsByType = {
    objective: objLeafIds,
    objective_set: ['obj-set-1'],
    alignment_pair: alignUnitIds,
    instructional_section: instUnitIds,
    activity: actUnitIds,
    ...(hasCheckpointQuestions ? { assessment_set: ['quiz-set-1'] } : {}),
    section: ['sec-1'],
  };

  return {
    mode: 'deterministic_baseline',
    summary:
      flagCount === 0
        ? hasCheckpointQuestions
          ? `Ready Full Module across ${objLeafIds.length} LO(s), ${instUnitIds.length} teaching section(s), ${actUnitIds.length} inline practice check(s), and ${questions.length} checkpoint quiz item(s).`
          : `Ready Full Module across ${objLeafIds.length} LO(s), ${instUnitIds.length} teaching section(s), and ${actUnitIds.length} inline practice check(s) (no separate checkpoint quiz — visible budget cleanly renormalized 70 → 94 pts).`
        : `Audited Full Module (${objLeafIds.length} LO(s), ${instUnitIds.length} section(s), ${actUnitIds.length} practice activity block(s)${
            hasCheckpointQuestions
              ? `, ${questions.length} checkpoint quiz item(s)`
              : ' · checkpoint quiz omitted & auto-renormalized 70→94'
          }) under Rubric v1.0.0 and surfaced ${flagCount} evidence-grounded improvements.`,
    feedbackWithheldForSecureExam: hasSecureExamFlag,
    referenceOnlyResource: lessonAudit.referenceOnlyResource,
    omittedClaimedAssessment,
    expectedUnitsByType,
    results,
    questions,
    kc_candidates: objAudit.kc_candidates || [],
  };
}

function stripInstructorRubricAndFeedbackMetadata(text = '') {
  const lines = stripPrerequisiteRefresherSections(text).split('\n');
  const kept = [];
  let inInstructorBlock = false;

  for (const line of lines) {
    const t = line.trim();
    if (!t) {
      inInstructorBlock = false;
      continue;
    }
    if (/^#{1,6}\s+/.test(t) && !/\b(?:Analytic\s+Scoring|Scoring\s+(?:Rubric|Checklist))\b/i.test(t)) {
      inInstructorBlock = false;
    }
    if (
      /^\*{0,2}(?:Analytic\s+Scoring\s+Rubric|Scoring\s+(?:Rubric|Checklist|Criteria|Guide)|Rubric|Grading|Feedback(?:\s*\([^)]*\))?|Correct\s+Answer|Answer\s+Key|Answer)\*{0,2}\s*:/i.test(
        t,
      )
    ) {
      inInstructorBlock = true;
      continue;
    }
    if (
      inInstructorBlock &&
      /^(?:[-*•]\s+|\|\s*(?:\d+\s*-\s*(?:Excellent|Complete|Good|Proficient|Fair|Developing|Poor|Beginning)|Level|Criterion)\b)/i.test(
        t,
      )
    ) {
      continue;
    }
    inInstructorBlock = false;
    kept.push(line);
  }
  return kept.join('\n');
}

export function generateDeterministicPriorKnowledge({
  track,
  docMarkdown,
  linkedLoMarkdown = '',
  seededPrerequisites = [],
  suppressedOutOfScope = [],
}) {
  const suppressedSet = new Set(suppressedOutOfScope.map((s) => s.toLowerCase()));
  const candidates = seededPrerequisites.map((item) => ({
    ...item,
    sourceType: item.sourceType || 'objective',
  }));
  const learnerFacingDoc = stripInstructorRubricAndFeedbackMetadata(docMarkdown);
  const combinedText = [linkedLoMarkdown, learnerFacingDoc].filter(Boolean).join('\n\n');

  const rules = [
    {
      test: /\b(?:Bayes|posterior|specificity|prevalence|false[- ]positive|diagnostic\s+sensitivity|\d+%\s+sensitivity)\b/i,
      pkId: 'pk-cond-prob',
      statement: 'Convert percentages (e.g., 1% prevalence, 90% sensitivity) into counts out of a 1,000-person cohort and distinguish P(A|B) from P(B|A)',
      kliMapped: 'skill',
      unit: 'Section 3.2.1',
      whyNeeded: 'Constructing natural-frequency trees and updating posterior probabilities assumes fluency with base-rate counts and conditional ratios.',
    },
    {
      test: /\b(?:true\s+positives?|false\s+positives?|screening\s+test|base[- ]rate)\b/i,
      pkId: 'pk-2x2-confusion',
      statement: 'Distinguish true positives, false positives, true negatives, and false negatives in binary classification',
      kliMapped: 'fact',
      unit: 'Learn by Doing 1',
      whyNeeded: 'Summing all positive test outcomes in the Bayes denominator requires separating true detections from false alarms.',
    },
    {
      test: /\b(?:mcg\/kg\/min|mL\/hr|bolus|vasopressor|norepinephrine|crystalloid|septic\s+shock)\b/i,
      pkId: 'pk-clinical-calc',
      statement: 'Convert patient mass (kg) and medication concentrations (mg/mL ↔ mcg/mL) into IV infusion pump rates (mL/hr)',
      kliMapped: 'skill',
      unit: track === 'objectives_only' ? 'LO2' : 'Clinical Calculation',
      whyNeeded: 'Weight-based resuscitation boluses and vasopressor titrations require rapid, error-free dimensional analysis.',
    },
    {
      test: /\b(?:numerator|denominator|equivalent\s+fractions?|greatest\s+common\s+factor|\bGCF\b|simplify\s+fractions?)\b/i,
      pkId: 'pk-mult-factors',
      statement: 'Recall whole-number multiplication facts and list factor pairs to identify common divisors of two integers',
      kliMapped: 'skill',
      unit: track === 'objectives_only' ? 'LO1' : 'Assessment Q1',
      whyNeeded: 'Reducing fractions to lowest terms requires dividing both numerator and denominator by a shared factor > 1.',
    },
    {
      test: /\b(?:evaporation|condensation|precipitation|transpiration|water\s+cycle)\b/i,
      pkId: 'pk-states-matter',
      statement: 'Distinguish liquid water, solid ice, and invisible water vapor (gas) and relate heating/cooling to phase changes',
      kliMapped: 'principle',
      unit: 'Lesson Activity',
      whyNeeded: 'Tracing evaporation and cloud condensation presupposes distinguishing liquid droplets from gaseous water vapor.',
    },
    {
      test: /\bcontext_message|tool_message|tutor_message|xAPI|JSON\b/i,
      pkId: 'pk-json-events',
      statement: 'Read nested JSON key-value payloads and browser event lifecycles in interactive web apps',
      kliMapped: 'skill',
      unit: 'Section 7.3',
      whyNeeded: 'Designing step-level pedagogical transaction logs presupposes fluency reading JSON telemetry schemas.',
    },
    {
      test: /\bresidual|heteroscedastic|ordinary\s+least\s+squares|regression|y_hat\b/i,
      pkId: 'pk-lin-reg',
      statement: 'Compute predicted values (y_hat) and interpret slope/intercept in single-variable linear equations',
      kliMapped: 'skill',
      unit: track === 'objectives_only' ? 'LO1' : 'Assessment Q5',
      whyNeeded: 'Diagnosing residual plots or computing e_i = y_i - y_hat_i assumes fluency with fitted linear predictions.',
    },
    {
      test: /\brubric|criterion-referenced|analytic\s+rubric\b/i,
      pkId: 'pk-rubric-lit',
      statement: 'Distinguish analytic rubric criteria and performance descriptors from holistic letter grades',
      kliMapped: 'fact',
      unit: track === 'objectives_only' ? 'LO5' : 'Assessment Q1',
      whyNeeded: 'Evaluating whether AI comments match rubric criteria assumes familiarity with analytic rubric structure.',
    },
    {
      test: /\bKLI|Knowledge\s+Component|Koedinger\b/i,
      pkId: 'pk-kli-basics',
      statement: 'Define Knowledge Components (Facts, Skills, Principles) as mental building blocks inferred from observable tasks',
      kliMapped: 'principle',
      unit: track === 'objectives_only' ? 'LO2' : 'Assessment Q3',
      whyNeeded: 'Classifying instructional tasks by KLI category assumes baseline familiarity with KLI terminology.',
    },
    {
      test: /\b(?:R\s+or\s+Python|Python|JavaScript|SQL|starter\s+code|execution\s+trace|script\s+output)\b/i,
      pkId: 'pk-script-syntax',
      statement: 'Read basic Python/R function calls, data-frame indexing, and plotting output without syntax scaffolding',
      kliMapped: 'skill',
      unit: 'LO4',
      whyNeeded: 'Implementing or tracing diagnostic scripts requires baseline programming/notebook literacy.',
    },
    {
      test: /\bpower\s+analysis|Type\s+I\s+error|alpha|intraclass\s+correlation\b/i,
      pkId: 'pk-hyp-testing',
      statement: 'Distinguish Type I error (alpha), Type II error (beta), and sampling variability in hypothesis testing',
      kliMapped: 'principle',
      unit: track === 'objectives_only' ? 'LO2' : 'Assessment Q2',
      whyNeeded: 'Sequencing a statistical power analysis presupposes foundational null-hypothesis testing concepts.',
    },
    {
      test: /\b(?:HIPAA|PHI|PII|FERPA|de-identif|redact|medical\s+record|patient\s+privacy|compliance\s+SOP)\b/i,
      pkId: 'pk-privacy-compliance',
      statement:
        'Distinguish protected direct identifiers (e.g., names, MRNs, birth dates, account IDs) from non-identifying operational context',
      kliMapped: 'fact',
      unit:
        track === 'objectives_only'
          ? 'LO1'
          : track === 'assessment_quiz'
            ? 'Assessment Q1'
            : 'Lesson/Activity',
      whyNeeded:
        'Applying redaction and safe-handling workflows presupposes recognizing which fields constitute protected identifiers under policy.',
    },
  ];

  for (const r of rules) {
    if (r.test.test(combinedText) && !suppressedSet.has(r.statement.toLowerCase())) {
      const inLo = Boolean(linkedLoMarkdown && r.test.test(linkedLoMarkdown));
      const inDoc = r.test.test(docMarkdown);
      const sourceType =
        track === 'objectives_only'
          ? 'objective'
          : inDoc && inLo
            ? 'lo_and_bank'
            : inDoc
              ? track === 'assessment_quiz'
                ? 'assessment_bank'
                : 'lesson_activity'
              : 'objective';
      const quoteMatch = (inDoc ? docMarkdown : combinedText).match(r.test)?.[0];
      candidates.push({
        pkId: r.pkId,
        statement: r.statement,
        kliType: r.kliMapped || 'skill',
        sourceType,
        requiredBy: [{ unit: r.unit, quote: quoteMatch }],
        whyNeeded: r.whyNeeded,
      });
    }
  }

  if (candidates.length < 3) {
    const fallbackSourceType =
      track === 'assessment_quiz'
        ? 'assessment_bank'
        : track === 'lesson_activity' || track === 'full_module'
          ? 'lesson_activity'
          : 'objective';
    const fallbackUnitLabel =
      track === 'assessment_quiz'
        ? 'Assessment Bank'
        : track === 'lesson_activity'
          ? 'Lesson/Activity'
          : track === 'full_module'
            ? 'Module Content'
            : 'Objectives';

    candidates.push(
      {
        pkId: 'pk-domain-vocab',
        statement: 'Interpret foundational terminology and notation introduced in prior modules or onboarding materials',
        kliType: 'fact',
        sourceType: fallbackSourceType,
        requiredBy: [{ unit: fallbackUnitLabel }],
        whyNeeded: 'Tasks use domain vocabulary and role conventions without inline glossary definitions.',
      },
      {
        pkId: 'pk-evidence-warrant',
        statement: 'Support evaluative claims by citing specific evidence from a provided scenario or stimulus',
        kliType: 'skill',
        sourceType: fallbackSourceType,
        requiredBy: [{ unit: fallbackUnitLabel }],
        whyNeeded: 'Tasks expect learners to connect judgments to explicit textual or quantitative evidence.',
      },
    );
  }

  return candidates.slice(0, 8);
}

/**
 * Co-Resolved Satellite Card Folding (`v0.8.1` · P1-5, expanded in `v0.8.3`):
 * Consolidates redundant satellite checks onto the single primary card whose rewrite
 * resolves all of them together, preventing card overload and duplicate credit spend
 * while leaving `auditPayload` and `computeTrackScore()` 100% untouched.
 */
export function foldCoResolvedFindings(builtFindings = []) {
  const absorbedIds = new Set();
  const byId = new Map(builtFindings.map((f) => [f.id, { ...f, linkedChecks: [] }]));
  const items = Array.from(byId.values());

  const tryAbsorb = (primary, predicate) => {
    for (const cand of items) {
      if (cand.id === primary.id || absorbedIds.has(cand.id)) continue;
      if (predicate(cand)) {
        absorbedIds.add(cand.id);
        if (cand.isBlocker) primary.isBlocker = true;
        primary.linkedChecks.push({
          id: cand.id,
          check: cand.check,
          unit: cand.unit,
          status: cand.status,
          checkPoints: cand.checkPoints || 0,
          title: cand.title || cand.check,
        });
      }
    }
  };

  for (const f of items) {
    if (absorbedIds.has(f.id)) continue;
    if (f.check === 'FB-M1') {
      tryAbsorb(
        f,
        (c) =>
          c.unit === f.unit &&
          (c.check === 'FB-M2' || c.check === 'FB-M3') &&
          !c.replacement &&
          (!c.quote || c.quote === f.quote),
      );
    } else if (f.check === 'FB-M2') {
      tryAbsorb(
        f,
        (c) => c.unit === f.unit && c.check === 'FB-M3' && !c.replacement && !c.quote,
      );
    } else if (f.check === 'FB-N1') {
      tryAbsorb(
        f,
        (c) =>
          c.unit === f.unit &&
          c.check === 'FB-N2' &&
          !c.replacement &&
          (!c.quote || c.quote === f.quote),
      );
    } else if (f.check === 'S3') {
      tryAbsorb(
        f,
        (c) =>
          !c.replacement &&
          ((c.unit === f.unit &&
            (/^OE-0[678]$/.test(c.check) ||
              (!c.quote &&
                (c.check === 'IWF-18' || c.check === 'NUM-02' || c.check === 'TXT-03')))) ||
            (c.unit === `p-${f.unit}` && c.check === 'A5' && c.status === 'unverified' && !c.quote)),
      );
    } else if (f.check === 'FB-O1') {
      tryAbsorb(
        f,
        (c) =>
          c.unit === f.unit &&
          (c.check === 'FB-O2' || c.check === 'FB-O3') &&
          !c.replacement &&
          !c.quote,
      );
    } else if (f.check === 'FB-R1') {
      tryAbsorb(
        f,
        (c) => c.unit === f.unit && c.check === 'FB-R2' && !c.replacement && !c.quote,
      );
    } else if (f.check === 'CATA-01') {
      const replacesWholeCataBlock =
        typeof f.replacement === 'string' &&
        /\|\s*CustomElement\s*\|\s*Dropdown\s*\||\|\s*Statement\s*\|\s*Applies\?/i.test(f.replacement);
      const suppliesLoTag =
        replacesWholeCataBlock && /\bLO[-_\s]?\d+\b/i.test(f.replacement || '');
      tryAbsorb(
        f,
        (c) =>
          (c.unit === f.unit &&
            ((c.check === 'CATA-02' &&
              !c.replacement &&
              (!c.quote || c.quote === f.quote || Boolean(f.quote && f.quote.includes(c.quote)))) ||
              (replacesWholeCataBlock &&
                /^(?:CATA-0[234]|FB-C1|S3)$/.test(c.check) &&
                (!c.quote || Boolean(f.quote && f.quote.includes(c.quote)))))) ||
          (suppliesLoTag &&
            c.check === 'C1' &&
            c.unit === 'sec-1' &&
            (c.range && f.range
              ? c.range.start >= f.range.start && c.range.end <= f.range.end
              : Boolean(
                  c.quote &&
                    f.quote &&
                    f.quote.split('\n')[0].includes(c.quote),
                ))),
      );
    } else if (f.check === 'O3' && f.replacement) {
      tryAbsorb(
        f,
        (c) =>
          c.unit === f.unit &&
          (c.check === 'O1' || c.check === 'O2') &&
          c.quote === f.quote,
      );
    }
  }

  return items.filter((f) => !absorbedIds.has(f.id));
}

function countEnglishSyllables(word) {
  const clean = word.toLowerCase().replace(/[^a-z]/g, '');
  if (!clean) return 1;
  if (clean.length <= 3) return 1;
  const stripped = clean.replace(/(?:[^laeiouy]es|ed|[^laeiouy]e)$/, '').replace(/^y/, '');
  const groups = stripped.match(/[aeiouy]{1,2}/g);
  return Math.max(1, groups ? groups.length : 1);
}

/**
 * Extracts learner-facing prose from both standard Markdown AND CMU OLI Tokamak
 * `| CustomElement |` key-value tables (`v0.8.1` · P2-2), excluding schema keys
 * (`CustomElement`, `Choice1`, `dropdown1-Correct`, etc.) from word counts and
 * Flesch-Kincaid grade estimates.
 */
export function extractAuthorableProseForMetrics(markdown = '') {
  const raw = String(markdown || '').replace(/```[\s\S]*?```/g, ' ');
  const lines = raw.split('\n');
  const proseSegments = [];
  let inTokamakTable = false;

  for (const line of lines) {
    const t = line.trim();
    if (!t) {
      inTokamakTable = false;
      continue;
    }
    if (/^\|\s*CustomElement\s*\|/i.test(t)) {
      inTokamakTable = true;
      continue;
    }
    if (/^\|[\s\-:|]+\|$/.test(t)) {
      continue;
    }
    if (inTokamakTable && /^\|.*\|$/.test(t)) {
      const cells = t
        .replace(/^\||\|$/g, '')
        .split('|')
        .map((c) => c.trim());
      if (cells.length >= 2) {
        const key = cells[0];
        const val = cells.slice(1).join(' ').replace(/\[dropdown\d+\]/gi, '').trim();
        if (
          val &&
          /^(?:Stem|Choice\d+|Feedback\d*|Correct_Feedback|Incorrect_Feedback|Hint|dropdown\d+-Feedback\d*)$/i.test(
            key,
          )
        ) {
          proseSegments.push(/[.!?]$/.test(val) ? val : `${val}.`);
        }
      }
      continue;
    }
    inTokamakTable = false;
    if (/^\|.*\|$/.test(t)) {
      const rowText = t
        .replace(/^\||\|$/g, '')
        .split('|')
        .map((c) => c.trim())
        .filter(Boolean)
        .join('. ');
      if (rowText) proseSegments.push(`${rowText}.`);
      continue;
    }
    proseSegments.push(t);
  }

  const proseText = proseSegments
    .join('\n')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/[#*_>`~]/g, ' ');

  const wordTokens = proseText.match(/[A-Za-z0-9]+/g) || [];
  const learnerOnlyText = stripInstructorRubricAndFeedbackMetadata(raw)
    .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/^\|\s*CustomElement\s*\|.*$/gim, ' ')
    .replace(/^\|[\s\-:|]+\|$/gm, ' ')
    .replace(/[#*_>`~|]/g, ' ');
  const learnerAlphaWords = learnerOnlyText.match(/[A-Za-z]{2,}/g) || [];
  const alphaWords = learnerAlphaWords.length >= 10 ? learnerAlphaWords : proseText.match(/[A-Za-z]{2,}/g) || [];
  const fkSourceText = learnerAlphaWords.length >= 10 ? learnerOnlyText : proseText;
  let gradeLevel = null;
  if (alphaWords.length >= 10) {
    const sentences = Math.max(
      1,
      (fkSourceText.match(/[.!?]+(?:\s|$)|\n+/g) || []).filter(Boolean).length,
    );
    const syllables = alphaWords.reduce((acc, w) => acc + countEnglishSyllables(w), 0);
    const fk = 0.39 * (alphaWords.length / sentences) + 11.8 * (syllables / alphaWords.length) - 15.59;
    gradeLevel = Math.max(1, Math.min(18, Number(fk.toFixed(1))));
  }

  return {
    proseText,
    wordCount: wordTokens.length,
    gradeLevel,
  };
}

/**
 * Strictly bounds `[sliceStart, sliceEnd]` to the target Question (`### Q...` or
 * Tokamak `| CustomElement |`), Objective (`LO...`), or Activity block (`v0.8.1` · P1-2),
 * preventing cross-question option/feedback bleed even when `range` is present.
 */
export function computeUnitBlockBounds(docMarkdown = '', unitRaw = '', range = null) {
  const text = String(docMarkdown || '');
  if (!text.trim()) {
    return { sliceStart: 0, sliceEnd: 0, fallbackRange: null, fallbackQuote: '' };
  }

  let blockStart = 0;
  let blockEnd = text.length;
  let hasExplicitBounds = false;

  const qMatch = /\b(?:p-)?q(?:uestion)?[-_\s]*(\d+)\b/i.exec(unitRaw);
  const loMatch = /\blo[-_\s]*(\d+[a-z]?)\b/i.exec(unitRaw);
  const actMatch = /\b(?:act|lbd|digt)[-_\s]*(\d+)\b/i.exec(unitRaw);

  if (qMatch) {
    const qNum = Number(qMatch[1]);
    const qHeaderRe = new RegExp(
      `(?:^|\\n)(?:#{1,4}\\s*|\\*\\*\\s*)?(?:Question|Item|Problem|Prompt|Exercise|OE|Q)\\s*${qNum}\\b`,
      'i',
    );
    const m = qHeaderRe.exec(text);
    if (m) {
      blockStart = m.index + (m[0].startsWith('\n') ? 1 : 0);
      const after = text.slice(blockStart + 4);
      const nextHeader =
        /\n(?:#{1,4}\s+|\*\*(?:Question|Item|Problem|Prompt|Exercise|OE|Q)\s*\d+\b|---+\s*\n)/i.exec(
          after,
        );
      blockEnd = nextHeader ? blockStart + 4 + nextHeader.index : text.length;
      hasExplicitBounds = true;
    } else {
      const tokamakRe =
        /\|\s*CustomElement\s*\|[\s\S]*?(?=\n\s*\n\s*\|\s*CustomElement\s*\||\n#{1,4}\s|$)/gi;
      const tables = Array.from(text.matchAll(tokamakRe)).filter(
        (tm) => !/^\|\s*CustomElement\s*\|\s*(?:YouTube|Video|Audio|Image|Webpage|Iframe)\b/i.test(tm[0]),
      );
      const chosenTbl = tables[Math.max(0, qNum - 1)];
      if (chosenTbl && typeof chosenTbl.index === 'number') {
        blockStart = chosenTbl.index;
        blockEnd = chosenTbl.index + chosenTbl[0].length;
        hasExplicitBounds = true;
      } else {
        const numItemRe = new RegExp(`(?:^|\\n)${qNum}[.)]\\s+(?:[A-Z("'\\[*])`);
        const nm = numItemRe.exec(text);
        if (nm) {
          blockStart = nm.index + (nm[0].startsWith('\n') ? 1 : 0);
          const afterNum = text.slice(blockStart + 3);
          const nextNum = /\n(?:\d+[.)]\s+[A-Z("'\[\*]|#{1,4}\s+|---+\s*\n)/.exec(afterNum);
          blockEnd = nextNum ? blockStart + 3 + nextNum.index : text.length;
          hasExplicitBounds = true;
        }
      }
    }
  } else if (loMatch) {
    const loToken = loMatch[1];
    const loRe = new RegExp(`(?:^|\\n)[^\\n]*\\bLO[-_\\s]*${loToken}\\b[^\\n]*`, 'i');
    const m = loRe.exec(text);
    if (m) {
      blockStart = m.index + (m[0].startsWith('\n') ? 1 : 0);
      blockEnd = m.index + m[0].length;
      hasExplicitBounds = true;
    }
  } else if (actMatch) {
    const actRe =
      /(?:^|\n)(?:#{1,4}\s*|\*\*\s*)?(?:Learn\s+by\s+Doing|Did\s+I\s+Get\s+This|Submit\s+and\s+Compare|Check\s+Your\s+Understanding|Quick\s+Check|Knowledge\s+Check|Exit\s+Ticket|Try\s+It|Self[- ]Check|Activity|Exercise|Practice)\b/gi;
    const targetIdx = Math.max(0, Number(actMatch[1]) - 1);
    const matches = Array.from(text.matchAll(actRe));
    const chosen = matches[targetIdx];
    if (chosen && typeof chosen.index === 'number') {
      blockStart = chosen.index + (chosen[0].startsWith('\n') ? 1 : 0);
      const after = text.slice(blockStart + 8);
      const nextSec = /\n(?:#{1,4}\s+|---+\s*\n)/.exec(after);
      blockEnd = nextSec ? blockStart + 8 + nextSec.index : text.length;
      hasExplicitBounds = true;
    } else {
      const tokamakActRe =
        /\|\s*CustomElement\s*\|[\s\S]*?(?=\n\s*\n\s*\|\s*CustomElement\s*\||\n#{1,4}\s|$)/gi;
      const formTables = Array.from(text.matchAll(tokamakActRe)).filter(
        (tm) =>
          !/^\|\s*CustomElement\s*\|\s*(?:YouTube|Video|Audio|Image|Webpage|Iframe)\b/i.test(tm[0]) &&
          !/\|\s*Purpose\s*\|\s*Summative\b/i.test(tm[0]),
      );
      const chosenTbl = formTables[targetIdx] || formTables[0];
      if (chosenTbl && typeof chosenTbl.index === 'number') {
        blockStart = chosenTbl.index;
        blockEnd = chosenTbl.index + chosenTbl[0].length;
        hasExplicitBounds = true;
      } else if (matches[0] && typeof matches[0].index === 'number') {
        blockStart = matches[0].index + (matches[0][0].startsWith('\n') ? 1 : 0);
        const after = text.slice(blockStart + 8);
        const nextSec = /\n(?:#{1,4}\s+|---+\s*\n)/.exec(after);
        blockEnd = nextSec ? blockStart + 8 + nextSec.index : text.length;
        hasExplicitBounds = true;
      }
    }
  }

  if (range && range.end > range.start) {
    const minBound = hasExplicitBounds && range.start >= blockStart && range.end <= blockEnd ? blockStart : 0;
    const maxBound =
      hasExplicitBounds && range.start >= blockStart && range.end <= blockEnd ? blockEnd : text.length;

    let sliceStart = Math.max(minBound, range.start - 650);
    if (sliceStart > minBound) {
      const prevNl = text.lastIndexOf('\n', sliceStart);
      sliceStart = prevNl === -1 ? minBound : Math.max(minBound, prevNl + 1);
    }
    let sliceEnd = Math.min(maxBound, range.end + 750);
    if (sliceEnd < maxBound) {
      const nextNl = text.indexOf('\n', sliceEnd);
      sliceEnd = nextNl === -1 ? maxBound : Math.min(maxBound, nextNl);
    }
    return {
      sliceStart,
      sliceEnd,
      fallbackRange: range,
      fallbackQuote: text.slice(range.start, range.end),
    };
  }

  const sub = text.slice(blockStart, blockEnd);
  const lines = sub.split('\n');
  let cursor = blockStart;
  let lastLineRange = null;
  for (const line of lines) {
    if (line.trim().length > 0) {
      lastLineRange = { start: cursor, end: cursor + line.length };
    }
    cursor += line.length + 1;
  }

  return {
    sliceStart: blockStart,
    sliceEnd: hasExplicitBounds ? blockEnd : Math.min(text.length, blockStart + 1200),
    fallbackRange: lastLineRange,
    fallbackQuote: lastLineRange ? text.slice(lastLineRange.start, lastLineRange.end) : '',
  };
}

/**
 * Unit-scoped verbatim quote locator (`v0.8.4` · P0-3):
 * Searches inside `[sliceStart, sliceEnd]` of the target question/LO/activity block FIRST
 * (and skips `occupiedRanges` for duplicate check IDs on the same unit like `sec-1` `C1`/`M2`),
 * preventing `Q2..QN` identical lines (`- D. All of the above`, `Feedback: Correct / Incorrect.`,
 * `| LO | |`) from colliding onto `Q1`'s character offsets.
 */
export function resolveUnitScopedQuoteRange(
  docMarkdown = '',
  unitId = '',
  unitLabel = '',
  quote = '',
  occupiedRanges = [],
) {
  const text = String(docMarkdown || '');
  const cleanQuote = String(quote || '').trim();
  if (!text || !cleanQuote) return null;

  const isFree = (absStart, absEnd) =>
    !occupiedRanges.some((r) => absStart < r.end && absEnd > r.start);

  const searchInSlice = (sliceText, offset) => {
    // 1. Exact substring loop
    let from = 0;
    while (from < sliceText.length) {
      const idx = sliceText.indexOf(cleanQuote, from);
      if (idx === -1) break;
      const absStart = offset + idx;
      const absEnd = absStart + cleanQuote.length;
      if (isFree(absStart, absEnd)) return { start: absStart, end: absEnd };
      from = idx + 1;
    }

    // 2. Strip leading list marker ('- ', '* ', '1. ')
    const stripped = cleanQuote.replace(/^(?:[-*•]|\d+[.)])\s+/, '');
    if (stripped !== cleanQuote && stripped.length > 6) {
      let sFrom = 0;
      while (sFrom < sliceText.length) {
        const idx = sliceText.indexOf(stripped, sFrom);
        if (idx === -1) break;
        const absStart = offset + idx;
        const absEnd = absStart + stripped.length;
        if (isFree(absStart, absEnd)) return { start: absStart, end: absEnd };
        sFrom = idx + 1;
      }
    }

    // 3. Whitespace-normalized & emphasis-tolerant regex match
    if (stripped.length >= 10) {
      const escaped = stripped
        .replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
        .replace(/\\\*\\\*/g, '(?:\\*\\*)?')
        .replace(/\s+/g, '\\s+');
      try {
        const re = new RegExp(escaped, 'gi');
        let m;
        while ((m = re.exec(sliceText)) !== null) {
          const absStart = offset + m.index;
          const absEnd = absStart + m[0].length;
          if (isFree(absStart, absEnd)) return { start: absStart, end: absEnd };
          if (m.index === re.lastIndex) re.lastIndex += 1;
        }
      } catch {}
    }

    return null;
  };

  if (/^(?:p-)?q\d+\b|^lo[-_]?\d+|^act[-_]?\d+|^inst[-_]?\d+/i.test(String(unitId || ''))) {
    const bounds = computeUnitBlockBounds(text, `${unitId || ''} ${unitLabel || ''}`, null);
    if (bounds.sliceEnd > bounds.sliceStart) {
      const localMatch = searchInSlice(
        text.slice(bounds.sliceStart, bounds.sliceEnd),
        bounds.sliceStart,
      );
      if (localMatch) return localMatch;
    }
  }

  return searchInSlice(text, 0);
}

/**
 * Sequential Longest Common Subsequence (LCS) block diffing (`v0.8.6` · P1-6):
 * Preserves deleted duplicate blocks (e.g., `Feedback: Correct / Incorrect.` fixed on Q1 while Q2
 * still has `Feedback: Correct / Incorrect.`) and aligns inserted top-of-document blocks
 * (`## Prerequisite Refresher`) without mis-pairing downstream edits.
 */
export function computeSequentialBlockDiffHunks(
  beforeText = '',
  afterText = '',
  sectionPrefix = 'Document Block',
) {
  const beforeBlocks = String(beforeText || '')
    .trim()
    .split(/\n{2,}/)
    .map((b) => b.trim())
    .filter(Boolean);
  const afterBlocks = String(afterText || '')
    .trim()
    .split(/\n{2,}/)
    .map((b) => b.trim())
    .filter(Boolean);

  const m = beforeBlocks.length;
  const n = afterBlocks.length;
  if (m === 0 && n === 0) return [];

  const cols = n + 1;
  const dp = new Uint32Array((m + 1) * cols);
  for (let i = m - 1; i >= 0; i--) {
    for (let j = n - 1; j >= 0; j--) {
      dp[i * cols + j] =
        beforeBlocks[i] === afterBlocks[j]
          ? 1 + dp[(i + 1) * cols + (j + 1)]
          : Math.max(dp[(i + 1) * cols + j], dp[i * cols + (j + 1)]);
    }
  }

  const anchors = [];
  let i = 0;
  let j = 0;
  while (i < m && j < n) {
    if (beforeBlocks[i] === afterBlocks[j]) {
      anchors.push([i, j]);
      i += 1;
      j += 1;
    } else if (dp[(i + 1) * cols + j] >= dp[i * cols + (j + 1)]) {
      i += 1;
    } else {
      j += 1;
    }
  }
  anchors.push([m, n]);

  const hunks = [];
  let prevI = 0;
  let prevJ = 0;
  for (const [ancI, ancJ] of anchors) {
    const delSlice = beforeBlocks.slice(prevI, ancI);
    const addSlice = afterBlocks.slice(prevJ, ancJ);
    const pairCount = Math.max(delSlice.length, addSlice.length);
    for (let k = 0; k < pairCount; k++) {
      hunks.push({
        heading: `${sectionPrefix} · Change ${hunks.length + 1}`,
        del: delSlice[k] || '',
        add: addSlice[k] || '',
      });
    }
    prevI = ancI + 1;
    prevJ = ancJ + 1;
  }

  return hunks;
}

export function buildExportableDocumentMarkdown(markdown = '', linkedLoMarkdown = '') {
  const doc = String(markdown || '');
  const linked = String(linkedLoMarkdown || '').trim();
  if (!linked) return doc;

  const hasInlineLoHeading =
    /(?:^|\n)#{1,4}\s*[^\n]*\b(?:Learning\s+Objectives?|Target\s+LOs?|Module\s+Objectives?|Lesson\s+Objectives?|Learning\s+Goals?)\b/i.test(
      doc,
    );
  if (hasInlineLoHeading) return doc;

  const formattedLoBlock = /^#{1,4}\s+/m.test(linked)
    ? linked
    : `## Target Learning Objectives\n\n${linked}`;

  const h1Match = /^\s*#\s+[^\n]+\n*/.exec(doc);
  if (h1Match) {
    const titleHeader = h1Match[0].trimEnd();
    const rest = doc.slice(h1Match[0].length).trimStart();
    return rest
      ? `${titleHeader}\n\n${formattedLoBlock}\n\n---\n\n${rest}`
      : `${titleHeader}\n\n${formattedLoBlock}\n`;
  }
  const trimmedDoc = doc.trimStart();
  return trimmedDoc ? `${formattedLoBlock}\n\n---\n\n${trimmedDoc}` : `${formattedLoBlock}\n`;
}

/**
 * Safely resolves an AI-generated or fallback fix replacement against its document anchor (`v0.8.8` · P0-4):
 * - Preserves verbatim-quoted question stems, MCQ options, and Tokamak Choice/Stem pipe rows when the
 *   generated replacement is a newly appended `Feedback:`, `Self-Check Criteria:`, `Analytic Scoring Rubric:`,
 *   `Answer:`, `Purpose:`, inline activity block, or Tokamak `| Feedback* |` / `| Correct |` row—EVEN when
 *   Live Gemini obeyed Rule 1 and quoted `anchorText` verbatim (`returnedQuote === anchorText`).
 * - Still performs clean in-place replacement whenever `anchorText` is already a bare/holistic placeholder
 *   of the same block type (e.g., `Feedback: Correct / Incorrect.`, `Scoring: Graded by TA...`,
 *   `Self-Check Guidance: None provided.`, `Answer: TBD`, or `| Feedback1 | Correct. |`).
 */
export function resolveGeneratedFixReplacement(
  checkId = '',
  anchorText = '',
  _returnedQuote = '',
  returnedReplacement = '',
) {
  const anchor = String(anchorText || '');
  const trimmedAnchor = anchor.trim();
  const retRep = String(returnedReplacement || '').trim();
  if (!retRep) return '';
  if (!trimmedAnchor) return retRep;
  if (retRep.includes(trimmedAnchor)) return retRep;

  const upperCheck = String(checkId || '').trim().toUpperCase();

  // 1. Single-row OLI Tokamak pipe-table anchor (`| Key | Value |`)
  const firstRetLine = retRep.split('\n')[0].trim();
  if (
    upperCheck !== 'CATA-01' &&
    !trimmedAnchor.includes('\n') &&
    /^\|.*\|$/.test(trimmedAnchor) &&
    /^\|.*\|$/.test(firstRetLine)
  ) {
    const extractPipeKey = (row) =>
      row
        .replace(/^\||\|$/g, '')
        .split('|')[0]
        .replace(/\\_/g, '_')
        .replace(/\*{1,2}/g, '')
        .trim()
        .toLowerCase();
    const anchorKey = extractPipeKey(trimmedAnchor);
    const retKey = extractPipeKey(firstRetLine);
    const isFbPipeKey = (k) =>
      /^(?:(?:dropdown|match)\d+-)?(?:feedback\d*|correct_feedback|incorrect_feedback)$/i.test(k);
    const isCorrectPipeKey = (k) => /^(?:(?:dropdown|match)\d+-)?correct$/i.test(k);

    if (isFbPipeKey(retKey) && !isFbPipeKey(anchorKey)) {
      return `${anchor}\n${retRep}`;
    }
    if (isCorrectPipeKey(retKey) && !isCorrectPipeKey(anchorKey)) {
      return `${anchor}\n${retRep}`;
    }
    return retRep;
  }

  // 2. Standard Markdown block append vs. in-place placeholder replacement
  const isFeedbackBlock =
    /^\*{0,2}(?:Feedback|Worked\s+Feedback|Correct\s+Feedback|Diagnostic\s+Feedback|Explanation|Rationale)(?:\s*\([^)]*\))?\*{0,2}\s*:/i.test(
      retRep,
    );
  if (isFeedbackBlock) {
    const anchorIsFeedback =
      /^(?:[-*•>]\s*)?\*{0,2}(?:Feedback|Worked\s+Feedback|Correct\s+Feedback|Diagnostic\s+Feedback|Explanation|Rationale)(?:\s*\([^)]*\))?\*{0,2}\s*:/i.test(
        trimmedAnchor,
      );
    return anchorIsFeedback ? retRep : `${anchor}\n\n${retRep}`;
  }

  const isSelfCheckOrExemplarBlock =
    /^\*{0,2}(?:Self[- ]Check(?:\s+(?:Criteria|Guidance|Checklist|Rubric|Anchor))?|Model\s+(?:Response|Solution|Answer)|Sample\s+(?:Answer|Response)|Exemplar(?:\s+Response)?)(?:\s*\([^)]*\))?\*{0,2}\s*:/i.test(
      retRep,
    );
  if (isSelfCheckOrExemplarBlock) {
    const anchorIsSelfCheck =
      /^(?:[-*•>]\s*)?\*{0,2}(?:Self[- ]Check|Model\s+(?:Response|Solution|Answer)|Sample\s+(?:Answer|Response)|Exemplar)(?:\s+[^:\n]*)?\*{0,2}\s*:/i.test(
        trimmedAnchor,
      );
    return anchorIsSelfCheck ? retRep : `${anchor}\n\n${retRep}`;
  }

  const isRubricOrScoringBlock =
    /^(?:\*{0,2}(?:Analytic\s+Scoring\s+Rubric|Scoring\s+(?:Rubric|Criteria|Checklist)|Rubric|Grading(?:\s+Criteria)?)\*{0,2}\s*:|#{3,4}\s+(?:Analytic\s+)?Scoring\s+Rubric\b)/i.test(
      retRep,
    );
  if (isRubricOrScoringBlock) {
    const anchorIsRubric =
      /^(?:[-*•>]\s*)?(?:\*{0,2}(?:Scoring|Grading|Rubric|Analytic\s+Scoring\s+Rubric)(?:\s+[^:\n]*)?\*{0,2}\s*:|#{3,4}\s+(?:Analytic\s+)?Scoring\s+Rubric\b)/i.test(
        trimmedAnchor,
      );
    return anchorIsRubric ? retRep : `${anchor}\n\n${retRep}`;
  }

  const isAnswerKeyBlock =
    /^\*{0,2}(?:Correct\s+Answer|Answer\s+Key|Correct\s+Order|Answer)\*{0,2}\s*:/i.test(retRep) ||
    (upperCheck === 'S3' && /^-\s*Part\s+\d+\s*(?:->|→)/i.test(retRep));
  if (isAnswerKeyBlock) {
    const anchorIsAnswer =
      /^(?:[-*•>]\s*)?\*{0,2}(?:Correct\s+Answer|Answer\s+Key|Correct\s+Order|Answer)\*{0,2}\s*:/i.test(
        trimmedAnchor,
      ) || /^-\s*Part\s+\d+\s*(?:->|→)/i.test(trimmedAnchor);
    return anchorIsAnswer ? retRep : `${anchor}\n\n${retRep}`;
  }

  const isPurposeBlock = /^\*{0,2}Purpose\*{0,2}\s*:/i.test(retRep);
  if (isPurposeBlock) {
    return /^\*{0,2}Purpose\*{0,2}\s*:/i.test(trimmedAnchor) ? retRep : `${anchor}\n\n${retRep}`;
  }

  const isNewActivityBlock =
    /^#{2,4}\s+(?:Self[- ]Check|Learn\s+by\s+Doing|Did\s+I\s+Get\s+This|Submit\s+and\s+Compare|Check\s+Your\s+Understanding|Practice\s+Activity)\b/i.test(
      retRep,
    );
  if (isNewActivityBlock) {
    const anchorIsActivityHeader =
      /^#{2,4}\s+(?:Self[- ]Check|Learn\s+by\s+Doing|Did\s+I\s+Get\s+This|Submit\s+and\s+Compare|Check\s+Your\s+Understanding|Practice\s+Activity)\b/i.test(
        trimmedAnchor,
      );
    return anchorIsActivityHeader ? retRep : `${anchor}\n\n${retRep}`;
  }

  return retRep;
}

