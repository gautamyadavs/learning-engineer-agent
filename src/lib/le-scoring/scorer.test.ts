import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { deflateRawSync } from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';

import {
  checkMissingLoGate,
  checkInputSufficiencyGate,
  segmentObjectiveBlocks,
  normalizeQuestionFormat,
  computeTrackScore,
  evaluatePriorKnowledgeAudit,
  markRemainingPrerequisitesHave,
  reconcileKliKcScope,
  preparePriorKnowledgeSeedFromKcs,
  buildRemediationPlacementPreview,
  buildPromotePrerequisiteToLoPreview,
  formatFixBriefMarkdown,
  parseOliTokamakQuestions,
  summarizeTorusLoCoverage,
  formatKcLoInstrumentationCsv,
  detectPracticeMinutesInMarkdown,
  checkFixedTimeKcCeiling,
} from './scorer.ts';
import type { RubricSpec, PriorKnowledgeItem } from './scorer.ts';
import { SAMPLE_DOCUMENTS } from '../../../web/samples.js';
import {
  docxXmlToCleanMarkdown,
  extractDocxToMarkdown,
  htmlToCleanMarkdown,
  shouldConvertPastedHtmlToMarkdown,
} from '../../../web/docx-loader.js';
import { getCheckGuidance } from '../../../web/check-guidance.js';
import {
  CANONICAL_RUBRIC_VERSION,
  buildCanonicalSystemInstruction,
} from '../../../web/prompt-spec.js';
import {
  normalizeModelReviewPayload,
  safeNormalizeLlmQuestionFormat,
  normalizeSingleFixPayload,
  extractSingleFixFromReviewPayload,
  synthesizeContextAwareFallbackFix,
  detectLearnerAudienceFromMarkdown,
  buildEducatorGoalsDirective,
  executeAuditAction,
  getConnectionStatus,
  configureConnection,
  clearEphemeralCredentials,
  getPilotFixQuotaState,
  recordSharedPilotFixUsage,
  probeProxyHealthVersion,
  getProxyHealthStatus,
  setCachedProxyVersionForTest,
} from '../../../web/ai-service.js';
import {
  runDeterministicAudit,
  generateDeterministicPriorKnowledge,
  convertTokamakCataTableToDropdown,
  convertMarkdownCataChunkToMtf,
  foldCoResolvedFindings,
  extractAuthorableProseForMetrics,
  computeUnitBlockBounds,
  resolveUnitScopedQuoteRange,
  computeSequentialBlockDiffHunks,
  stripEmbeddedObjectivesBlockForQuiz,
  stripWorksheetMetadataLinesForQuiz,
  buildExportableDocumentMarkdown,
  resolveGeneratedFixReplacement,
  locateMarkdownCataBlock,
  countInspectableAssessmentItems,
  collectTorusCoverageItems,
} from '../../../web/heuristic-analyzer.js';
import {
  isActiveFinding,
  getPostAnchorSeparatorLength,
  isPurePostAnchorAppend,
  areFindingsMutuallyCombinableOnSameRange,
  buildMergedAcceptedSpliceGroups,
  reanchorFindingsList,
  stageAllAvailableFixes,
  applyAcceptedFixesTransition,
  renderAnnotatedDocumentHtml,
} from '../../../web/studio-state.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const rubricPath = resolve(__dirname, '../../../docs/rubric/rubric-v0.3.json');
const rubric: RubricSpec = JSON.parse(readFileSync(rubricPath, 'utf8'));

describe('rubric-v0.3.json structural invariants', () => {
  it('allocates exactly 100 points (94 visible + 6 PK-1) on all 4 tracks and validates all 7 question formats + DG-01..04', () => {
    assert.equal(rubric.rubric_version, '1.0.0');
    assert.equal(rubric.checks.length, 114);
    assert.equal(rubric.credit_rule?.document_checks, 'proportional_unit_credit');
    assert.equal(
      rubric.credit_rule?.assessment_question_distribution,
      'equal_1_over_N_per_question',
    );

    const checkIds = new Set(rubric.checks.map((c) => c.id));
    for (const [trackKey, spec] of Object.entries(rubric.tracks)) {
      const total = Object.values(spec.dimension_budgets).reduce((a, b) => a + b, 0);
      assert.equal(total, 100, `Track ${trackKey} must total 100 points`);
      assert.equal(spec.dimension_budgets.prior_knowledge, 6);
    }

    assert.ok(rubric.question_formats);
    const expectedFormats = [
      'mcq',
      'open_ended',
      'cata',
      'numeric_math',
      'short_text',
      'ordering',
      'multi_input',
    ] as const;
    for (const fmt of expectedFormats) {
      const fSpec = rubric.question_formats![fmt];
      assert.ok(fSpec, `Missing format spec for ${fmt}`);
      for (const cid of [...fSpec.item_check_ids, ...fSpec.feedback_check_ids]) {
        assert.ok(checkIds.has(cid), `Format ${fmt} references unknown check ${cid}`);
      }
    }
  });
});

describe('Missing-LO pre-review gate (0 LLM calls)', () => {
  it('blocks Assessment/Lesson/Module review with 3 frictionless options when LOs are absent', () => {
    const res = checkMissingLoGate({
      track: 'assessment_quiz',
      docMarkdown: '# Quiz 1\n\n1. Which graph shows a skewed distribution?',
    });
    assert.equal(res.readyToReview, false);
    assert.equal(res.llmCallsMade, 0);
    assert.deepEqual(res.promptActions, [
      'pick_workspace_lo_doc',
      'paste_inline_los',
      'facilitator_draft_los',
    ]);
  });

  it('passes silently for linked Workspace LO docs AND inline OLI Learning Objective table rows', () => {
    const linked = checkMissingLoGate({
      track: 'assessment_quiz',
      docMarkdown: '# Quiz 1\n\n1. Explain residual error.',
      linkedWorkspaceLoDocId: 'doc-lo-1',
      linkedWorkspaceLoMarkdown: '## Learning Objectives\n- LO1: Interpret residual plots.',
    });
    assert.equal(linked.readyToReview, true);
    assert.equal(linked.loSource, 'linked_workspace_doc');

    const oliTable = checkMissingLoGate({
      track: 'assessment_quiz',
      docMarkdown: '| **Learning Objective** | Use CTA to dissect LOs into KCs | |\n| --- | --- | --- |',
    });
    assert.equal(oliTable.readyToReview, true);
    assert.equal(oliTable.loSource, 'inline');
  });
});

describe('Track 1: 4-way Objective segmentation, KLI KC piping & PK Audit', () => {
  it('separates leaf LOs, umbrella parent headers, author-written KCs, and orientation notes', () => {
    const seg = segmentObjectiveBlocks([
      {
        id: 'p01-note',
        text: 'Mechanism preview for P02 (N01): token generation and retrieval contribute to a response.',
      },
      { id: 'goal-4', text: '4. Consider contextual features of learning environments' },
      {
        id: 'goal-4.1',
        parentId: 'goal-4',
        text: '4.1 Identify and explain strategies to create a positive learning climate',
      },
      {
        id: 'kc-1.1',
        text: 'KC 1.1: Distinguish between perceived affordances, feedforward, and inherent feedback',
      },
    ]);

    assert.deepEqual(seg.scoredLeafLoIds, ['goal-4.1']);
    assert.deepEqual(seg.umbrellaHeaderIds, ['goal-4']);
    assert.equal(seg.authorKcBlocks.length, 1);
    assert.equal(seg.orientationNoteBlocks.length, 1);
  });

  it('eliminates frozen-score cliff via 100% proportional unit credit on a 28-sub-LO syllabus', () => {
    const leafUnits = Array.from({ length: 28 }, (_, i) => `lo-${i + 1}`);
    const results = leafUnits.map((u, idx) => ({
      unit: u,
      met: [
        'O1',
        ...(idx < 26 ? ['O2'] : []),
        ...(idx < 25 ? ['O3'] : []),
        'O4',
        'O5',
        'O6',
      ],
      findings: [
        ...(idx >= 26 ? [{ check: 'O2', status: 'revise' as const, reason: 'Enhance ability.' }] : []),
        ...(idx >= 25 ? [{ check: 'O3', status: 'revise' as const, reason: 'Laundry list.' }] : []),
      ],
    }));

    const out = computeTrackScore({
      rubric,
      track: 'objectives_only',
      loContextSatisfied: true,
      expectedUnitsByType: {
        objective: leafUnits,
        objective_set: ['set-1'],
        section: ['sec-1'],
      },
      unitResults: [
        ...results,
        { unit: 'set-1', met: [], findings: [{ check: 'O7', status: 'revise', reason: 'Dupes.' }] },
        {
          unit: 'sec-1',
          met: ['C1', 'C2', 'C3', 'C4'],
          findings: [{ check: 'C5', status: 'not_applicable', reason: 'Pure LOs.' }],
        },
      ],
    });

    assert.equal(out.displayScore, 82);
  });

  it('pipes KLI KC prerequisite / out_of_scope choices into Prior Knowledge Audit and caps at 10', () => {
    const kcSummary = reconcileKliKcScope(
      [
        {
          kcId: 'author-kc-2.1',
          loUnit: 'lo2',
          statement: "Apply Fitts's Law qualitatively",
          kliType: 'skill',
          origin: 'author_authored',
        },
        {
          kcId: 'ai-kc-prereq',
          loUnit: 'lo3',
          statement: 'Distinguish client state from server latency',
          kliType: 'principle',
          origin: 'ai_proposed',
        },
      ],
      { 'ai-kc-prereq': 'prerequisite' },
    );

    const pkSeed = preparePriorKnowledgeSeedFromKcs(kcSummary);
    assert.equal(pkSeed.seededPrerequisiteItems.length, 1);

    const twelveItems: PriorKnowledgeItem[] = Array.from({ length: 12 }, (_, idx) => ({
      pkId: `pk-${idx + 1}`,
      statement: `Prerequisite #${idx + 1}`,
      kliType: 'skill',
      requiredBy: [{ unit: 'q1' }],
      whyNeeded: 'Assumed by quiz scenario.',
    }));

    const batchTriaged = markRemainingPrerequisitesHave({
      auditHasRun: true,
      items: twelveItems,
      triage: { 'pk-1': { decision: 'most_lack' } },
    });

    const promotePreview = buildPromotePrerequisiteToLoPreview({
      loDocMarkdown: '## Learning Objectives\n\n- **LO1:** Evaluate model residuals.',
      newLoId: 'LO0',
      proposedLoStatement: 'Interpret slope and intercept in linear equations.',
    });

    const companionPreview = buildRemediationPlacementPreview({
      placement: 'companion_workspace_doc',
      currentDocTitle: 'Quiz 1',
      currentDocMarkdown: '# Quiz 1',
      remediationMarkdown: 'Quick algebra refresher.',
    });
    assert.equal(companionPreview.companionWorkspaceDoc?.track, 'lesson_activity');

    const resolved = evaluatePriorKnowledgeAudit({
      auditHasRun: true,
      items: twelveItems,
      triage: {
        ...batchTriaged,
        'pk-1': {
          decision: 'most_lack',
          resolution: {
            path: 'promoted_to_lo',
            promotedLoId: 'LO0',
            promotedLoText: promotePreview.promotedLoLine,
            targetLoDocId: 'doc-lo',
            appliedVersionId: 'v2',
          },
        },
      },
    });
    assert.equal(resolved.pkCheckEarned, true);
    assert.equal(resolved.totalItems, 10);
    assert.equal(resolved.triggersNewLoBaseline, true);
  });
});

describe('Track 2: 7-format 1/N equal distribution, Feedback dimension & secure-exam N/A renormalization', () => {
  it('distributes 34/N item pts and 10/N format-feedback pts equally across all 7 question formats', () => {
    // 7 questions: 1 of each supported format, all meeting 100% of their applicable checks
    // (with minor_risk on Q1 MCQ verifying minor_risk deducts 0 pts!)
    const out = computeTrackScore({
      rubric,
      track: 'assessment_quiz',
      loContextSatisfied: true,
      expectedUnitsByType: {
        alignment_pair: ['p1', 'p2', 'p3', 'p4', 'p5', 'p6', 'p7'],
        assessment_set: ['set-1'],
        section: ['sec-1'],
      },
      unitResults: [
        ...['p1', 'p2', 'p3', 'p4', 'p5', 'p6', 'p7'].map((u) => ({
          unit: u,
          met: ['A1', 'A2', 'A5'],
          findings: [{ check: 'A4', status: 'not_applicable' as const, reason: 'No special tools.' }],
        })),
        {
          unit: 'set-1',
          met: ['S1', 'S2', 'FB-S1', 'FB-S2'],
          findings: [{ check: 'S5', status: 'not_applicable', reason: 'Formative.' }],
        },
        {
          unit: 'sec-1',
          met: ['C1', 'C2', 'C3', 'C4'],
          findings: [{ check: 'C5', status: 'not_applicable', reason: 'Inline quiz.' }],
        },
      ],
      questions: [
        {
          id: 'q1-mcq',
          rawFormat: 'LBD_MCQ',
          role: 'formative',
          met: [
            'S3', 'S4',
            'IWF-01', 'IWF-02', 'IWF-03', 'IWF-05', 'IWF-06', 'IWF-07', 'IWF-08', 'IWF-09',
            'IWF-10', 'IWF-11', 'IWF-12', 'IWF-13', 'IWF-14', 'IWF-15', 'IWF-17', 'IWF-18', 'IWF-19',
            'FB-M1', 'FB-M2', 'FB-M3',
          ],
          findings: [
            { check: 'IWF-04', status: 'minor_risk', reason: 'Key is 3 words longer than foils.' },
            { check: 'IWF-16', status: 'not_applicable', reason: 'Non-numeric options.' },
            { check: 'FB-M4', status: 'not_applicable', reason: 'Hints omitted.' },
          ],
        },
        {
          id: 'q2-oe',
          rawFormat: 'open_ended',
          met: [
            'S3', 'S4',
            'OE-01', 'OE-02', 'OE-03', 'OE-04', 'OE-05', 'OE-06', 'OE-07', 'OE-08', 'OE-09', 'OE-10', 'OE-11',
            'FB-O1', 'FB-O2', 'FB-O3', 'FB-O4',
          ],
        },
        {
          id: 'q3-cata',
          rawFormat: 'CATA',
          role: 'summative',
          met: [
            'S3', 'S4',
            'CATA-01', 'CATA-02', 'CATA-03', 'CATA-04',
            'IWF-01', 'IWF-02', 'IWF-04', 'IWF-05', 'IWF-06', 'IWF-10',
            'IWF-11', 'IWF-12', 'IWF-13', 'IWF-15', 'IWF-17', 'IWF-19',
            'FB-C1',
          ],
          findings: [{ check: 'FB-C2', status: 'not_applicable', reason: 'No hints.' }],
        },
        {
          id: 'q4-num',
          rawFormat: 'numeric_math',
          met: ['S3', 'S4', 'NUM-01', 'NUM-02', 'NUM-03', 'NUM-05', 'FB-N1', 'FB-N2'],
          findings: [
            { check: 'NUM-04', status: 'not_applicable', reason: 'Plain scalar entry.' },
            { check: 'FB-N3', status: 'not_applicable', reason: 'No hints.' },
          ],
        },
        {
          id: 'q5-txt',
          rawFormat: 'fill_in_the_blank',
          met: ['S3', 'S4', 'TXT-01', 'TXT-02', 'TXT-03', 'TXT-04', 'TXT-05', 'FB-T1', 'FB-T2'],
          findings: [{ check: 'FB-T3', status: 'not_applicable', reason: 'No hints.' }],
        },
        {
          id: 'q6-ord',
          rawFormat: 'parsons',
          met: ['S3', 'S4', 'ORD-01', 'ORD-02', 'ORD-03', 'ORD-04', 'ORD-05', 'FB-R1', 'FB-R2', 'FB-R3'],
        },
        {
          id: 'q7-mtf',
          rawFormat: 'LBD_TAF', // OLI Yes/No MTF matrix -> must normalize to multi_input!
          met: ['S3', 'S4', 'MI-01', 'MI-02', 'MI-03', 'MI-04', 'FB-I1'],
          findings: [{ check: 'FB-I2', status: 'not_applicable', reason: 'Independent MTF rows.' }],
        },
      ],
    });

    assert.equal(normalizeQuestionFormat('LBD_TAF'), 'multi_input');
    assert.equal(out.advisoryNotes.length, 1); // minor_risk recorded as advisory, 0 deduction
    assert.ok(Math.abs(out.visiblePointsEarned - 94) < 1e-9);
    assert.equal(out.displayScore, 94);
    assert.equal(out.ready, true);

    // Every single question got exact 34/7 item points and 10/7 feedback points!
    for (const qb of out.questionBreakdowns) {
      assert.ok(Math.abs(qb.itemPointsAvailable - 34 / 7) < 1e-9);
      assert.ok(Math.abs(qb.itemPointsEarned - 34 / 7) < 1e-9);
      assert.ok(Math.abs(qb.feedbackPointsAvailable - 10 / 7) < 1e-9);
      assert.ok(Math.abs(qb.feedbackPointsEarned - 10 / 7) < 1e-9);
    }
  });

  it('renormalizes visible budget cleanly to 94 pts when secure credentialing exam withholds feedback', () => {
    const out = computeTrackScore({
      rubric,
      track: 'assessment_quiz',
      loContextSatisfied: true,
      feedbackWithheldForSecureExam: true,
      expectedUnitsByType: {
        alignment_pair: ['p1'],
        assessment_set: ['set-1'],
        section: ['sec-1'],
      },
      unitResults: [
        { unit: 'p1', met: ['A1', 'A2', 'A4', 'A5'] },
        { unit: 'set-1', met: ['S1', 'S2', 'S5'] },
        { unit: 'sec-1', met: ['C1', 'C2', 'C3', 'C4', 'C5'] },
      ],
      questions: [
        {
          id: 'q1',
          rawFormat: 'mcq',
          role: 'summative',
          met: [
            'S3', 'S4',
            'IWF-01', 'IWF-02', 'IWF-03', 'IWF-04', 'IWF-05', 'IWF-06', 'IWF-07', 'IWF-08', 'IWF-09',
            'IWF-10', 'IWF-11', 'IWF-12', 'IWF-13', 'IWF-14', 'IWF-15', 'IWF-16', 'IWF-17', 'IWF-18', 'IWF-19',
          ],
        },
      ],
    });

    assert.equal(out.dimensionSubtotals.assessment_feedback.available, 0);
    assert.ok(Math.abs(out.visiblePointsAvailable - 94) < 1e-9);
    assert.ok(Math.abs(out.visiblePointsEarned - 94) < 1e-9);
    assert.equal(out.displayScore, 94);
  });
});

describe('Track 2 Real-World 3-Course Google Drive Stress Tests', () => {
  it('Course 1 (Faculty PD Quiz: 10 MCQs + 2 OE, zero feedback, wrong key Q9, aid contradiction Q6, circular/missing rubrics)', () => {
    // Mirrors [Gautam] Doc A assessment section:
    // - 10 MCQs + 2 OE = 12 questions (each worth 34/12 = 2.833 item pts, 10/12 = 0.833 fb pts)
    // - Zero learner feedback anywhere -> 0 / 14 on assessment_feedback!
    // - Q9 wrong key (A marked instead of B) + OE2 missing rubric -> S3 fails on Q9 & unverified on OE2
    // - Q6 permits ChatGPT while LO5 bans AI -> fails A4
    // - Q7, Q8, Q9 reference broken LOs (LO1 Understand, LO3 Instructor-centered, LO6 Appreciate); Q10 untagged trivia -> fails A1/A2
    // - Q2 All of the above (IWF-09), Q4 & Q6 huge key-length cue (IWF-04), Q7 un-emphasized NOT (IWF-19), Q8 None of the above (IWF-03)
    // - OE1 circular rubric ("Shows excellent insight") -> fails OE-06, OE-07
    const allMcqChecks = rubric.question_formats!.mcq.item_check_ids;
    const makeMcq = (id: string, failedChecks: string[], s3Pass = true) => ({
      id,
      rawFormat: 'mcq' as const,
      met: [
        ...(s3Pass ? ['S3'] : []),
        'S4',
        ...allMcqChecks.filter((c) => c !== 'IWF-16' && !failedChecks.includes(c)),
      ],
      findings: [
        ...(!s3Pass ? [{ check: 'S3', status: 'revise' as const, reason: 'Marked key A contradicts equitable practice (B).' }] : []),
        ...(id === 'q10' ? [] : [{ check: 'IWF-16', status: 'not_applicable' as const, reason: 'Non-numeric.' }]),
        ...(id === 'q10' ? [{ check: 'IWF-16', status: 'meets' as const, reason: '1, 3, 5, 7 ordered.' }] : []),
        ...failedChecks.map((c) => ({ check: c, status: 'revise' as const, reason: `Flagged ${c}` })),
        { check: 'FB-M1', status: 'revise' as const, reason: 'No learner feedback provided.' },
        { check: 'FB-M2', status: 'revise' as const, reason: 'No key explanation.' },
        { check: 'FB-M3', status: 'revise' as const, reason: 'No distractor misconception feedback.' },
        { check: 'FB-M4', status: 'not_applicable' as const, reason: 'No hints.' },
      ],
    });

    const docAScore = computeTrackScore({
      rubric,
      track: 'assessment_quiz',
      loContextSatisfied: true,
      expectedUnitsByType: {
        alignment_pair: ['q1', 'q2', 'q3', 'q4', 'q5', 'q6', 'q7', 'q8', 'q9', 'q10', 'oe1', 'oe2'],
        assessment_set: ['set-1'],
        section: ['sec-1'],
      },
      unitResults: [
        // Alignment across the 12 items
        ...['q1', 'q2', 'q4', 'q5', 'oe1'].map((u) => ({
          unit: u,
          met: ['A1', 'A2', 'A5'],
          findings: [{ check: 'A4', status: 'not_applicable' as const, reason: 'No special aid condition.' }],
        })),
        {
          unit: 'q3', // definition recall for application LO2
          met: ['A1', 'A5'],
          findings: [
            { check: 'A2', status: 'revise', reason: 'Tests term recall rather than judging rubric alignment (LO2).' },
            { check: 'A4', status: 'not_applicable', reason: 'No aid rule.' },
          ],
        },
        {
          unit: 'q6', // Violates LO5 "without using another AI tool"
          met: ['A1', 'A2', 'A5'],
          findings: [
            { check: 'A4', status: 'revise', reason: 'Permits pasting into ChatGPT when LO5 requires unaided identification.' },
          ],
        },
        ...['q7', 'q8', 'q9'].map((u) => ({
          unit: u,
          met: [],
          findings: [
            { check: 'A1', status: 'unverified' as const, reason: 'Referenced LO1/LO3/LO6 is unobservable or instructor-centered.' },
            { check: 'A2', status: 'unverified' as const, reason: 'Cannot verify target operation from vague LO.' },
            { check: 'A4', status: 'not_applicable' as const, reason: 'No aid rule.' },
            { check: 'A5', status: 'revise' as const, reason: 'Key/shortcut fails to reflect target capability.' },
          ],
        })),
        {
          unit: 'q10',
          met: [],
          findings: [
            { check: 'A1', status: 'revise', reason: 'Untagged pilot-speed trivia outside module LOs.' },
            { check: 'A2', status: 'revise', reason: 'Rote trivia memorization.' },
            { check: 'A4', status: 'not_applicable', reason: 'No aid rule.' },
            { check: 'A5', status: 'revise', reason: 'Credits memorizing arbitrary pilot day count.' },
          ],
        },
        {
          unit: 'oe2',
          met: ['A1', 'A2'],
          findings: [
            { check: 'A4', status: 'not_applicable', reason: 'No aid rule.' },
            { check: 'A5', status: 'unverified', reason: 'No scoring rubric provided.' },
          ],
        },
        {
          unit: 'set-1',
          met: ['S2'],
          findings: [
            { check: 'S1', status: 'revise', reason: 'Formative vs. summative stakes not stated.' },
            { check: 'S5', status: 'not_applicable', reason: 'Design draft.' },
            { check: 'FB-S1', status: 'revise', reason: 'No feedback delivery/timing specified.' },
            { check: 'FB-S2', status: 'revise', reason: 'No task/process feedback provided.' },
          ],
        },
        {
          unit: 'sec-1',
          met: ['C2', 'C3', 'C4'],
          findings: [
            { check: 'C1', status: 'revise', reason: 'Q10 omits target LO tag; OE2 lacks deliverable format.' },
            { check: 'C5', status: 'revise', reason: 'OE2 omits length and submission expectations.' },
          ],
        },
      ],
      questions: [
        makeMcq('q1', []),
        makeMcq('q2', ['IWF-09']), // All of the above
        makeMcq('q3', []),
        makeMcq('q4', ['IWF-04']), // 24-word key vs 3-word distractors
        makeMcq('q5', []),
        makeMcq('q6', ['IWF-04']), // 19-word key vs 1-word distractors
        makeMcq('q7', ['IWF-19']), // un-emphasized 'not'
        makeMcq('q8', ['IWF-03']), // None of the above key
        makeMcq('q9', ['IWF-18'], false), // Wrong key marked!
        makeMcq('q10', []),
        {
          id: 'oe1',
          rawFormat: 'open_ended',
          met: ['S4', 'OE-01', 'OE-02', 'OE-03', 'OE-04', 'OE-05', 'OE-11'],
          findings: [
            { check: 'S3', status: 'revise', reason: 'Rubric uses circular adjectives ("excellent insight") rather than defensible criteria.' },
            { check: 'OE-06', status: 'revise', reason: 'Uses evaluative adjectives instead of inspectable features.' },
            { check: 'OE-07', status: 'revise', reason: 'Does not define minimum sufficient evidence.' },
            { check: 'OE-08', status: 'revise', reason: 'Cannot distinguish right claim with missing quote.' },
            { check: 'OE-09', status: 'not_applicable', reason: 'Single target judgment.' },
            { check: 'OE-10', status: 'not_applicable', reason: 'Low stakes.' },
            { check: 'FB-O1', status: 'revise', reason: 'No model response or anchor.' },
            { check: 'FB-O2', status: 'revise', reason: 'No criterion-referenced feedback.' },
            { check: 'FB-O3', status: 'revise', reason: 'No feed-forward guidance.' },
            { check: 'FB-O4', status: 'not_applicable', reason: 'Single target.' },
          ],
        },
        {
          id: 'oe2',
          rawFormat: 'open_ended',
          met: ['S4', 'OE-11'],
          findings: [
            { check: 'S3', status: 'unverified', reason: 'No scoring guide supplied.' },
            { check: 'OE-01', status: 'revise', reason: 'Deliverable components/length unspecified.' },
            { check: 'OE-02', status: 'revise', reason: 'Unbounded scope ("Design an AI-use policy").' },
            { check: 'OE-03', status: 'not_applicable', reason: 'Own course context.' },
            { check: 'OE-04', status: 'revise', reason: 'Does not ask for rationale linking policy to course goals.' },
            { check: 'OE-05', status: 'not_applicable', reason: 'No restrictive cap.' },
            { check: 'OE-06', status: 'unverified', reason: 'Missing rubric.' },
            { check: 'OE-07', status: 'unverified', reason: 'Missing rubric.' },
            { check: 'OE-08', status: 'unverified', reason: 'Missing rubric.' },
            { check: 'OE-09', status: 'unverified', reason: 'Missing rubric.' },
            { check: 'OE-10', status: 'not_applicable', reason: 'Low stakes.' },
            { check: 'FB-O1', status: 'revise', reason: 'Missing exemplar/checklist.' },
            { check: 'FB-O2', status: 'revise', reason: 'Missing criterion feedback.' },
            { check: 'FB-O3', status: 'revise', reason: 'Missing feed-forward.' },
            { check: 'FB-O4', status: 'not_applicable', reason: 'Draft.' },
          ],
        },
      ],
    });

    assert.equal(docAScore.dimensionSubtotals.assessment_feedback.earned, 0);
    assert.equal(docAScore.ready, false);
    assert.ok(docAScore.displayScore >= 45 && docAScore.displayScore <= 60);
  });

  it('Course 2 (LEFP Week 2 OLI Formative Set: catches inverted KLI Skill/Principle key+feedback, copy-pasted feedback on MCQ5, cross-item cues, and rewards LBD_TAF MTF matrix)', () => {
    const allMcqChecks = rubric.question_formats!.mcq.item_check_ids.filter((c) => c !== 'IWF-16');

    const lefpScore = computeTrackScore({
      rubric,
      track: 'assessment_quiz',
      loContextSatisfied: true,
      expectedUnitsByType: {
        alignment_pair: ['mcq3-1', 'mcq3-2', 'mcq3-3', 'mcq8-1', 'mcq5', 'tf1'],
        assessment_set: ['set-1'],
        section: ['sec-1'],
      },
      unitResults: [
        // Modality-claim note: LO says "design measurable LOs" while MCQ3-1..3-3 test KLI classification (prerequisite KC, not full LO authoring)
        ...['mcq3-1', 'mcq3-2', 'mcq3-3', 'mcq8-1'].map((u) => ({
          unit: u,
          met: ['A1', 'A5'],
          findings: [
            { check: 'A2', status: 'revise' as const, reason: 'Classifies KLI terms via MCQ rather than eliciting LO design claimed by parent LO.' },
            { check: 'A4', status: 'not_applicable' as const, reason: 'Formative.' },
          ],
        })),
        ...['mcq5', 'tf1'].map((u) => ({
          unit: u,
          met: ['A1', 'A2', 'A5'],
          findings: [{ check: 'A4', status: 'not_applicable' as const, reason: 'Formative.' }],
        })),
        {
          unit: 'set-1',
          met: ['S1', 'S2', 'FB-S2'],
          findings: [
            { check: 'S5', status: 'not_applicable', reason: 'OLI formative LBD/DIGT.' },
            { check: 'FB-S1', status: 'revise', reason: 'MCQ3-1 distractor feedback leaks keys to sibling MCQ3-2/3-3, and MCQ5 Distractor A/C feedback reveals Key B verbatim on Attempt 1.' },
          ],
        },
        {
          unit: 'sec-1',
          met: ['C1', 'C2', 'C3', 'C4'],
          findings: [{ check: 'C5', status: 'not_applicable', reason: 'Embedded OLI formative activities.' }],
        },
      ],
      questions: [
        ...['mcq3-1', 'mcq3-2', 'mcq3-3'].map((id) => ({
          id,
          rawFormat: 'LBD_MCQ',
          role: 'formative' as const,
          met: ['S3', 'S4', ...allMcqChecks.filter((c) => c !== 'IWF-08'), 'FB-M1', 'FB-M2', 'FB-M3'],
          findings: [
            { check: 'IWF-08', status: 'revise' as const, reason: 'Identical 4-option set across 3 adjacent items enables cross-item elimination.' },
            { check: 'IWF-16', status: 'not_applicable' as const, reason: 'Non-numeric.' },
            { check: 'FB-M4', status: 'not_applicable' as const, reason: 'Hints N/A.' },
          ],
        })),
        {
          id: 'mcq8-1', // Inverted KLI Skill vs Principle definition!
          rawFormat: 'LBD_MCQ',
          role: 'formative',
          met: ['S4', ...allMcqChecks.filter((c) => c !== 'IWF-18'), 'FB-M1'],
          findings: [
            { check: 'S3', status: 'revise', reason: 'Swaps KLI Skill (procedural) and Principle (conceptual interrelationships) definitions; key should be Principle (C).' },
            { check: 'IWF-18', status: 'revise', reason: 'Marked key B contradicts KLI framework.' },
            { check: 'IWF-16', status: 'not_applicable', reason: 'Non-numeric.' },
            { check: 'FB-M2', status: 'revise', reason: 'Key feedback teaches inverted KLI Skill definition.' },
            { check: 'FB-M3', status: 'revise', reason: 'Distractor C feedback misdefines KLI Principle as procedural.' },
            { check: 'FB-M4', status: 'not_applicable', reason: 'No hints.' },
          ],
        },
        {
          id: 'mcq5', // Copy-pasted feedback across A, B, C + huge key length bias + missing Table 1 stimulus check
          rawFormat: 'LBD_MCQ',
          role: 'formative',
          met: ['S3', ...allMcqChecks.filter((c) => c !== 'IWF-04' && c !== 'IWF-02'), 'FB-M1', 'FB-M2'],
          findings: [
            { check: 'S4', status: 'unverified', reason: 'Verify Table 1 of Zhu & Simon is visible above this item on the OLI page.' },
            { check: 'IWF-02', status: 'revise', reason: 'Option C ("nothing about the design") is an implausible throwaway distractor.' },
            { check: 'IWF-04', status: 'revise', reason: 'Correct option B is 30 words with parenthetical proof vs. 8-12 word foils.' },
            { check: 'IWF-16', status: 'not_applicable', reason: 'Non-numeric.' },
            { check: 'FB-M3', status: 'revise', reason: 'Identical correct-answer text is copy-pasted onto Distractors A and C without addressing either choice.' },
            { check: 'FB-M4', status: 'not_applicable', reason: 'No hints.' },
          ],
        },
        {
          id: 'tf1', // OLI LBD_TAF 6-row Yes/No MTF matrix -> cleanly scored as multi_input (earns 100%!)
          rawFormat: 'LBD_TAF',
          role: 'formative',
          met: ['S3', 'S4', 'MI-01', 'MI-02', 'MI-03', 'MI-04', 'FB-I1'],
          findings: [{ check: 'FB-I2', status: 'not_applicable', reason: 'Self-contained MTF protocol rows.' }],
        },
      ],
    });

    const tf1Breakdown = lefpScore.questionBreakdowns.find((q) => q.questionId === 'tf1')!;
    assert.equal(tf1Breakdown.format, 'multi_input');
    assert.ok(Math.abs(tf1Breakdown.itemPointsEarned - 34 / 6) < 1e-9);
    assert.equal(lefpScore.displayScore, 82); // Fair proportional credit for 5 strong items,
    assert.equal(lefpScore.ready, false);     // ...yet blocked from Ready (>=80) until S3 wrong key on mcq8-1 is fixed!
  });

  it('Course 3 (OLI Module 6 Mixed F/S ICAP Bank: handles mixed F/S roles, deducts missing item Skill tags on C1 only, and flags throwaway Passive foils on IWF-02)', () => {
    const allMcqChecks = rubric.question_formats!.mcq.item_check_ids.filter((c) => c !== 'IWF-16');

    const oli6Score = computeTrackScore({
      rubric,
      track: 'assessment_quiz',
      loContextSatisfied: true,
      expectedUnitsByType: {
        alignment_pair: ['f1', 'f2', 's1', 's2'],
        assessment_set: ['set-1'],
        section: ['sec-1'],
      },
      unitResults: [
        ...['f1', 'f2', 's1', 's2'].map((u) => ({
          unit: u,
          met: ['A1', 'A2', 'A5'],
          findings: [{ check: 'A4', status: 'not_applicable' as const, reason: 'Standard quiz.' }],
        })),
        {
          unit: 'set-1',
          met: ['S1', 'S2', 'FB-S1', 'FB-S2'],
          findings: [{ check: 'S5', status: 'not_applicable', reason: 'Module checkpoint.' }],
        },
        {
          unit: 'sec-1',
          met: ['C2', 'C3', 'C4'],
          findings: [
            { check: 'C1', status: 'revise', reason: 'Authoring table leaves Skill/LO ID column blank on items (Google Docs "1. 1. 1." numbering ignored).' },
            { check: 'C5', status: 'not_applicable', reason: 'Authoring bank.' },
          ],
        },
      ],
      questions: [
        // f1, f2: subtle Interactive vs parallel-Constructive foils -> pass all IWF & FB checks!
        ...['f1', 'f2'].map((id) => ({
          id,
          rawFormat: 'mcq',
          role: 'formative' as const,
          met: ['S3', 'S4', ...allMcqChecks, 'FB-M1', 'FB-M2', 'FB-M3'],
          findings: [
            { check: 'IWF-16', status: 'not_applicable' as const, reason: 'Non-numeric.' },
            { check: 'FB-M4', status: 'not_applicable' as const, reason: 'Hints optional.' },
          ],
        })),
        // s1, s2: summative items flagged by reviewer ("These are too easy") due to obvious Passive lecture foils (IWF-02)
        ...['s1', 's2'].map((id) => ({
          id,
          rawFormat: 'mcq',
          role: 'summative' as const,
          met: ['S3', 'S4', ...allMcqChecks.filter((c) => c !== 'IWF-02'), 'FB-M1', 'FB-M2', 'FB-M3'],
          findings: [
            { check: 'IWF-02', status: 'revise' as const, reason: 'Passive "Listen to a lecture" distractor is an obvious throwaway foil; use near-boundary Active vs. Constructive foils.' },
            { check: 'IWF-16', status: 'not_applicable' as const, reason: 'Non-numeric.' },
            { check: 'FB-M4', status: 'not_applicable' as const, reason: 'Summative.' },
          ],
        })),
      ],
    });

    assert.equal(oli6Score.displayScore, 90); // Strong well-feedbacked bank (90/94 visible), loses ~3 pts on C1 blank Skill tags + ~1 pt on s1/s2 IWF-02 foils
    assert.equal(oli6Score.ready, true);
  });
});

describe('Track 3 (lesson_activity): v0.4.0 20/24/32/18/6 rubric, I1 Ready gate, CP-06 renormalization & Drive calibration', () => {
  it('passes Missing-LO gate for Google Docs bold Learning Objectives headers and numbered LO prefixes', () => {
    const plusHeader = checkMissingLoGate({
      track: 'lesson_activity',
      docMarkdown:
        '**Title:** Determining What Students Know\n\n**Learning Objectives:**\nUpon completion of this module, you will be able to:\n* Explain how to assess prior knowledge',
    });
    assert.equal(plusHeader.readyToReview, true);
    assert.equal(plusHeader.loSource, 'inline');

    const numberedLo = checkMissingLoGate({
      track: 'lesson_activity',
      docMarkdown:
        '# Module 7\n1. **LO3 (7.3):** Design fine-grained step-level interaction logging for interactive tools.',
    });
    assert.equal(numberedLo.readyToReview, true);
    assert.equal(numberedLo.loSource, 'inline');
  });

  it('computes exact 20 + 24 + 32 + 18 + 6 = 100 math and blocks Ready when I1 flags a worked-example/key error', () => {
    const pkItems: PriorKnowledgeItem[] = [
      {
        pkId: 'pk-1',
        statement: 'Read JSON key-value syntax',
        kliType: 'fact',
        requiredBy: [{ unit: 'inst-1' }],
        whyNeeded: 'Used in log payload examples.',
      },
    ];

    // Section inst-2 has an I1 domain/math error (3.5 pts lost out of 7 on I1 -> 90.5 -> 91 displayScore),
    // which MUST block ready === true despite >= 80 score!
    const withI1Error = computeTrackScore({
      rubric,
      track: 'lesson_activity',
      loContextSatisfied: true,
      expectedUnitsByType: {
        alignment_pair: ['pair-1'],
        instructional_section: ['inst-1', 'inst-2'],
        activity: ['act-1', 'act-2'],
        section: ['sec-1'],
      },
      unitResults: [
        { unit: 'pair-1', met: ['A1', 'A2', 'A3', 'A4'] }, // A5 auto-N/A -> 20/20
        { unit: 'inst-1', met: ['I1', 'I2', 'I3', 'I4'] },
        {
          unit: 'inst-2',
          met: ['I2', 'I3', 'I4'],
          findings: [
            {
              check: 'I1',
              status: 'revise',
              reason: 'Worked example computes P(A|B) using P(A) denominator instead of P(B).',
            },
          ],
        }, // I1 earns 3.5/7 -> instructional_content = 20.5/24
        { unit: 'act-1', met: ['P1', 'P2', 'P3', 'P4', 'P5'] },
        { unit: 'act-2', met: ['P1', 'P2', 'P3', 'P4', 'P5'] }, // 32/32
        { unit: 'sec-1', met: ['C1', 'C2', 'C3', 'C5', 'M1', 'M2'] }, // C4 auto-N/A -> 18/18 (3 pts each)
      ],
      priorKnowledgeAudit: {
        auditHasRun: true,
        items: pkItems,
        triage: { 'pk-1': { decision: 'have' } },
      },
    });

    assert.equal(withI1Error.dimensionSubtotals.alignment.earned, 20);
    assert.equal(withI1Error.dimensionSubtotals.instructional_content.earned, 20.5);
    assert.equal(withI1Error.dimensionSubtotals.practice_feedback.earned, 32);
    assert.equal(withI1Error.dimensionSubtotals.clarity.earned, 18);
    assert.equal(withI1Error.priorKnowledgePointsEarned, 6);
    assert.equal(withI1Error.exactScore, 96.5);
    assert.equal(withI1Error.displayScore, 97);
    assert.equal(withI1Error.ready, false, 'I1 domain/worked-step error must block Ready badge');

    // Fixing I1 on inst-2 unlocks full 100/100 and Ready = true
    const repaired = computeTrackScore({
      rubric,
      track: 'lesson_activity',
      loContextSatisfied: true,
      expectedUnitsByType: {
        alignment_pair: ['pair-1'],
        instructional_section: ['inst-1', 'inst-2'],
        activity: ['act-1', 'act-2'],
        section: ['sec-1'],
      },
      unitResults: [
        { unit: 'pair-1', met: ['A1', 'A2', 'A3', 'A4'] },
        { unit: 'inst-1', met: ['I1', 'I2', 'I3', 'I4'] },
        { unit: 'inst-2', met: ['I1', 'I2', 'I3', 'I4'] },
        { unit: 'act-1', met: ['P1', 'P2', 'P3', 'P4', 'P5'] },
        { unit: 'act-2', met: ['P1', 'P2', 'P3', 'P4', 'P5'] },
        { unit: 'sec-1', met: ['C1', 'C2', 'C3', 'C5', 'M1', 'M2'] },
      ],
      priorKnowledgeAudit: {
        auditHasRun: true,
        items: pkItems,
        triage: { 'pk-1': { decision: 'have' } },
      },
    });

    assert.equal(repaired.exactScore, 100);
    assert.equal(repaired.ready, true);
  });

  it('distinguishes passive lecture pages (0/32 practice, not Ready) from CP-06 referenceOnlyResource pages (62 -> 94 renormalization)', () => {
    const passiveLecture = computeTrackScore({
      rubric,
      track: 'lesson_activity',
      loContextSatisfied: true,
      expectedUnitsByType: {
        alignment_pair: ['pair-1'],
        instructional_section: ['inst-1'],
        activity: [], // Author omitted all active practice!
        section: ['sec-1'],
      },
      unitResults: [
        { unit: 'pair-1', met: ['A1', 'A2', 'A3'], findings: [{ check: 'A4', status: 'not_applicable', reason: 'No tool conditions.' }] },
        { unit: 'inst-1', met: ['I1', 'I2', 'I3', 'I4'] },
        { unit: 'sec-1', met: ['C1', 'C2', 'C3', 'M1', 'M2'], findings: [{ check: 'C5', status: 'not_applicable', reason: 'Self-contained.' }] },
      ],
    });

    assert.equal(passiveLecture.dimensionSubtotals.practice_feedback.earned, 0);
    assert.equal(passiveLecture.dimensionSubtotals.practice_feedback.available, 32);
    assert.deepEqual(passiveLecture.missingExpectedBlocks, ['practice_feedback']);
    assert.equal(passiveLecture.displayScore, 62);
    assert.equal(passiveLecture.ready, false);

    // Explicitly declared reference glossary/appendix per CP-06 renormalizes 62 -> 94 visible pts
    const referenceGlossary = computeTrackScore({
      rubric,
      track: 'lesson_activity',
      loContextSatisfied: true,
      referenceOnlyResource: true,
      expectedUnitsByType: {
        alignment_pair: ['pair-1'],
        instructional_section: ['inst-1'],
        activity: [],
        section: ['sec-1'],
      },
      unitResults: [
        { unit: 'pair-1', met: ['A1', 'A2', 'A3'], findings: [{ check: 'A4', status: 'not_applicable', reason: 'No tool conditions.' }] },
        { unit: 'inst-1', met: ['I1'], findings: [
          { check: 'I2', status: 'not_applicable', reason: 'Reference glossary.' },
          { check: 'I3', status: 'not_applicable', reason: 'Reference glossary.' },
          { check: 'I4', status: 'not_applicable', reason: 'Reference glossary.' },
        ] },
        { unit: 'sec-1', met: ['C1', 'C2', 'C3', 'M1', 'M2'], findings: [{ check: 'C5', status: 'not_applicable', reason: 'Self-contained.' }] },
      ],
    });

    assert.equal(referenceGlossary.dimensionSubtotals.practice_feedback.available, 0);
    assert.ok(Math.abs(referenceGlossary.visiblePointsAvailable - 94) < 1e-9);
    assert.ok(Math.abs(referenceGlossary.visiblePointsEarned - 94) < 1e-9);
    assert.equal(referenceGlossary.displayScore, 94);
    assert.equal(referenceGlossary.ready, true);
  });

  it('Course 1 (Drive 05-840 Module 7 Page 7.3): rewards subgoal-labeled worked JSON examples + F1-F8 interleaved formative practice', () => {
    const actIds = ['F1', 'F2', 'F3', 'F4', 'F5', 'F6', 'F7', 'F8'];
    const mod7Score = computeTrackScore({
      rubric,
      track: 'lesson_activity',
      loContextSatisfied: true,
      expectedUnitsByType: {
        alignment_pair: ['lo3-pair'],
        instructional_section: ['sec-7.3.1', 'sec-7.3.2', 'sec-7.3.3'],
        activity: actIds,
        section: ['page-7.3'],
      },
      unitResults: [
        {
          unit: 'lo3-pair',
          met: ['A1', 'A2', 'A3'],
          findings: [{ check: 'A4', status: 'not_applicable', reason: 'No special aid constraint.' }],
        },
        ...['sec-7.3.1', 'sec-7.3.2', 'sec-7.3.3'].map((id) => ({
          unit: id,
          met: ['I1', 'I2', 'I3', 'I4'],
        })),
        ...actIds.map((id) => ({
          unit: id,
          met: ['P1', 'P2', 'P3', 'P4', 'P5'],
        })),
        {
          unit: 'page-7.3',
          met: ['C1', 'C2', 'C3', 'C5', 'M1', 'M2'],
        },
      ],
    });

    assert.equal(mod7Score.displayScore, 94); // 94/94 visible before PK-1 (+6)
    assert.equal(mod7Score.ready, true);
  });

  it('Course 2 (Drive PLUS Determining What Students Know): rewards Predict-Explain-Observe practice-first design while catching missing diagram asset (C5 & M2)', () => {
    const plusScore = computeTrackScore({
      rubric,
      track: 'lesson_activity',
      loContextSatisfied: true,
      expectedUnitsByType: {
        alignment_pair: ['lo-1', 'lo-2', 'lo-3'],
        instructional_section: ['scenario-1-consolidation', 'scenario-2-consolidation'],
        activity: ['predict-1', 'explain-1', 'apply-2'],
        section: ['plus-module'],
      },
      unitResults: [
        { unit: 'lo-1', met: ['A1', 'A2', 'A3'], findings: [{ check: 'A4', status: 'not_applicable', reason: 'No tool rule.' }] },
        { unit: 'lo-2', met: ['A1', 'A2', 'A3'], findings: [{ check: 'A4', status: 'not_applicable', reason: 'No tool rule.' }] },
        { unit: 'lo-3', met: ['A1', 'A2', 'A3'], findings: [{ check: 'A4', status: 'not_applicable', reason: 'No tool rule.' }] },
        // Practice-first + post-attempt research consolidation earns full I1-I4 credit (never penalized for no upfront lecture!)
        { unit: 'scenario-1-consolidation', met: ['I1', 'I2', 'I3', 'I4'] },
        { unit: 'scenario-2-consolidation', met: ['I1', 'I2', 'I3', 'I4'] },
        // Open Predict/Explain prompts lack explicit self-check criteria anchors on 1 of 3 activities
        {
          unit: 'predict-1',
          met: ['P1', 'P2', 'P5'],
          findings: [
            { check: 'P3', status: 'not_applicable', reason: 'Intentional unhinted initial prediction.' },
            { check: 'P4', status: 'revise', reason: 'Open response prompt lacks a brief self-check anchor before advancing.' },
          ],
        },
        {
          unit: 'explain-1',
          met: ['P1', 'P2', 'P4', 'P5'],
          findings: [{ check: 'P3', status: 'not_applicable', reason: 'Intentional explanation step.' }],
        },
        {
          unit: 'apply-2',
          met: ['P1', 'P2', 'P3', 'P4', 'P5'],
        },
        {
          unit: 'plus-module',
          met: ['C1', 'C2', 'C3', 'M1'],
          findings: [
            { check: 'C5', status: 'revise', quote: 'Image source link:', reason: 'Scenario 1 references a triangle diagram for angle x, but the image source link is blank.' },
            { check: 'M2', status: 'revise', quote: 'Image source link:', reason: 'Missing triangle stimulus and geometric alt text describing sides/angles for screen-reader users.' },
          ],
        },
      ],
    });

    // Loses 2.5 pts on P4 (1/3 of ~7.5 pts when P3 is N/A on 2 units -> 1/3 of 6 = 2 pts) and 6 pts on C5+M2 (3+3 out of 18) -> 86/94 visible
    assert.equal(plusScore.dimensionSubtotals.instructional_content.earned, 24);
    assert.equal(plusScore.dimensionSubtotals.clarity.earned, 12);
    assert.equal(plusScore.displayScore, 86);
    assert.equal(plusScore.ready, true);
  });

  it('Active-Learning Conversion Calibration: catches pre-attempt diagnosis spoilers (P2) and passive card-sorting substitutes (A2/P1)', () => {
    const flawedDraft = computeTrackScore({
      rubric,
      track: 'lesson_activity',
      loContextSatisfied: true,
      expectedUnitsByType: {
        alignment_pair: ['pair-model'],
        instructional_section: ['inst-1'],
        activity: ['act-diagnosis', 'act-model-gen'],
        section: ['sec-1'],
      },
      unitResults: [
        {
          unit: 'pair-model',
          met: ['A1', 'A3'],
          findings: [
            { check: 'A2', status: 'revise', reason: 'LO claims learners construct task states, but act-model-gen only asks learners to reorder pre-written cards.' },
            { check: 'A4', status: 'not_applicable', reason: 'None.' },
          ],
        },
        { unit: 'inst-1', met: ['I1', 'I2', 'I3', 'I4'] },
        {
          unit: 'act-diagnosis',
          met: ['P1', 'P3', 'P4', 'P5'],
          findings: [
            { check: 'P2', status: 'revise', reason: 'Setup paragraph names the missing subgoal diagnosis before the learner attempts the diagnosis prompt.' },
          ],
        },
        {
          unit: 'act-model-gen',
          met: ['P2', 'P3', 'P4', 'P5'],
          findings: [
            { check: 'P1', status: 'revise', reason: 'Reordering pre-authored state cards substitutes recognition for independent state generation.' },
          ],
        },
        { unit: 'sec-1', met: ['C1', 'C2', 'C3', 'M1', 'M2'], findings: [{ check: 'C5', status: 'not_applicable', reason: 'Self-contained.' }] },
      ],
    });

    // Loses ~8.24 pts on A2 (7/17 * 20), 4 pts on P1 (half of 8), 3 pts on P2 (half of 6) -> 94 - 15.24 = 78.76 -> 79 (< 80, Not Ready!)
    assert.equal(flawedDraft.displayScore, 79);
    assert.equal(flawedDraft.ready, false);
  });

  it('Studio Sample 3 end-to-end: anchors all 8 planted Track 3 flaws, applies auto-fixes cleanly, and reaches 94 -> 100 Ready', async () => {
    const { SAMPLE_DOCUMENTS } = await import('../../../web/samples.js');
    const { runDeterministicAudit, generateDeterministicPriorKnowledge } = await import(
      '../../../web/heuristic-analyzer.js'
    );

    const sample3 = SAMPLE_DOCUMENTS.find((s: { id: string }) => s.id === 'sample-lesson-active-page');
    assert.ok(sample3, 'sample-lesson-active-page must exist in web/samples.js');

    const v1Audit = runDeterministicAudit({
      track: 'lesson_activity',
      docMarkdown: sample3.markdown,
    });
    const v1Score = computeTrackScore({
      rubric,
      track: 'lesson_activity',
      loContextSatisfied: true,
      expectedUnitsByType: v1Audit.expectedUnitsByType,
      unitResults: v1Audit.results,
      referenceOnlyResource: v1Audit.referenceOnlyResource,
    });

    const reviseFindings = v1Audit.results.flatMap(
      (u: { findings?: Array<{ check: string; status: string; quote: string; replacement: string }> }) =>
        (u.findings || []).filter((f) => f.status === 'revise'),
    );
    assert.equal(reviseFindings.length, 8);
    assert.equal(v1Score.displayScore, 65);
    assert.equal(v1Score.ready, false);

    // Apply all 8 non-overlapping replacements
    let v2Markdown = sample3.markdown;
    for (const f of reviseFindings) {
      assert.ok(v2Markdown.includes(f.quote), `Quote must match verbatim for ${f.check}`);
      v2Markdown = v2Markdown.replace(f.quote, f.replacement);
    }

    const v2Audit = runDeterministicAudit({
      track: 'lesson_activity',
      docMarkdown: v2Markdown,
    });
    const v2Score = computeTrackScore({
      rubric,
      track: 'lesson_activity',
      loContextSatisfied: true,
      expectedUnitsByType: v2Audit.expectedUnitsByType,
      unitResults: v2Audit.results,
      referenceOnlyResource: v2Audit.referenceOnlyResource,
    });
    assert.equal(v2Score.displayScore, 94);
    assert.equal(v2Score.ready, true);

    const pkItems = generateDeterministicPriorKnowledge({
      track: 'lesson_activity',
      docMarkdown: v2Markdown,
    });
    const triage = Object.fromEntries(
      pkItems.map((i: { pkId: string }) => [i.pkId, { decision: 'have' as const }]),
    );
    const v2WithPk = computeTrackScore({
      rubric,
      track: 'lesson_activity',
      loContextSatisfied: true,
      expectedUnitsByType: v2Audit.expectedUnitsByType,
      unitResults: v2Audit.results,
      referenceOnlyResource: v2Audit.referenceOnlyResource,
      priorKnowledgeAudit: { auditHasRun: true, items: pkItems, triage },
    });
    assert.equal(v2WithPk.displayScore, 100);
    assert.equal(v2WithPk.ready, true);
  });
});

describe('Track 4 (full_module): v0.5.0 14/16/14/16/24/10/6 rubric, non-mandatory checkpoint renormalization, dual I1+S3 gates & Drive calibration', () => {
  const allMcqItemChecks = rubric.question_formats!.mcq.item_check_ids.filter((c) => c !== 'IWF-16');

  it('Course 1 (Drive 05-840 Module 7 Full Package): scores LOs (14) + Triadic Alignment (16) + 7.3 Instruction (14) + F1-F8/S1-S8 Practice (16) + Q1-Q5 Quiz (24) + IA/Media/A11y (10) + PK-1 (6) = 100', () => {
    const loUnits = ['lo-1', 'lo-2', 'lo-3'];
    const pairUnits = ['pair-1', 'pair-2', 'pair-3'];
    const instUnits = ['sec-7.3.1', 'sec-7.3.2', 'sec-7.3.3', 'sec-7.3.4'];
    const actUnits = [
      'F1', 'F2', 'F3', 'F4', 'F5', 'F6', 'F7', 'F8',
      'S1', 'S2', 'S3', 'S4', 'S5', 'S6', 'S7', 'S8',
    ];
    const quizIds = ['Q1', 'Q2', 'Q3', 'Q4', 'Q5'];

    const mod7Full = computeTrackScore({
      rubric,
      track: 'full_module',
      loContextSatisfied: true,
      expectedUnitsByType: {
        objective: loUnits,
        objective_set: ['obj-set-1'],
        alignment_pair: pairUnits,
        instructional_section: instUnits,
        activity: actUnits,
        assessment_set: ['quiz-set-1'],
        section: ['module-7'],
      },
      unitResults: [
        ...loUnits.map((u) => ({ unit: u, met: ['O1', 'O2', 'O3', 'O4', 'O5', 'O6'] })),
        { unit: 'obj-set-1', met: ['O7'] },
        ...pairUnits.map((u) => ({
          unit: u,
          met: ['A1', 'A2', 'A3', 'A5'],
          findings: [{ check: 'A4', status: 'not_applicable' as const, reason: 'Standard aid policy.' }],
        })),
        ...instUnits.map((u) => ({ unit: u, met: ['I1', 'I2', 'I3', 'I4'] })),
        ...actUnits.map((u) => ({ unit: u, met: ['P1', 'P2', 'P3', 'P4', 'P5'] })),
        {
          unit: 'quiz-set-1',
          met: ['S1', 'S2', 'FB-S1', 'FB-S2'],
          findings: [{ check: 'S5', status: 'not_applicable', reason: 'Module checkpoint.' }],
        },
        { unit: 'module-7', met: ['C1', 'C2', 'C3', 'C4', 'C5', 'M1', 'M2'] },
      ],
      questions: quizIds.map((id) => ({
        id,
        rawFormat: 'mcq',
        role: 'summative' as const,
        met: ['S3', 'S4', ...allMcqItemChecks, 'FB-M1', 'FB-M2', 'FB-M3'],
        findings: [
          { check: 'IWF-16', status: 'not_applicable' as const, reason: 'Non-numeric.' },
          { check: 'FB-M4', status: 'not_applicable' as const, reason: 'Summative checkpoint.' },
        ],
      })),
    });

    assert.ok(Math.abs(mod7Full.dimensionSubtotals.objectives.earned - 14) < 1e-9);
    assert.ok(Math.abs(mod7Full.dimensionSubtotals.alignment.earned - 16) < 1e-9);
    assert.ok(Math.abs(mod7Full.dimensionSubtotals.instructional_content.earned - 14) < 1e-9);
    assert.ok(Math.abs(mod7Full.dimensionSubtotals.practice_feedback.earned - 16) < 1e-9);
    assert.ok(Math.abs(mod7Full.dimensionSubtotals.assessment_shared.earned - 6) < 1e-9);
    assert.ok(Math.abs(mod7Full.dimensionSubtotals.assessment_format.earned - 12) < 1e-9);
    assert.ok(Math.abs(mod7Full.dimensionSubtotals.assessment_feedback.earned - 6) < 1e-9);
    assert.ok(Math.abs(mod7Full.dimensionSubtotals.clarity.earned - 10) < 1e-9);
    assert.equal(mod7Full.displayScore, 94);
    assert.equal(mod7Full.ready, true);

    // Verify exact 12/5 = 2.40 item pts and 4/5 = 0.80 feedback pts per checkpoint question
    for (const qb of mod7Full.questionBreakdowns) {
      assert.ok(Math.abs(qb.itemPointsAvailable - 12 / 5) < 1e-9);
      assert.ok(Math.abs(qb.feedbackPointsAvailable - 4 / 5) < 1e-9);
    }
  });

  it('Course 2 (Non-Mandatory Checkpoint Quiz — ADR-0011): renormalizes 70 -> 94 visible pts cleanly when a module omits a separate summative quiz, while catching omittedClaimedAssessment', () => {
    // Mirrors Course Authoring Modules 1-4 / formative mastery modules where summative evaluation lives in a cross-module project
    const quizlessModule = computeTrackScore({
      rubric,
      track: 'full_module',
      loContextSatisfied: true,
      expectedUnitsByType: {
        objective: ['lo-1', 'lo-2'],
        objective_set: ['obj-set-1'],
        alignment_pair: ['pair-1', 'pair-2'],
        instructional_section: ['inst-1', 'inst-2'],
        activity: ['lbd-1', 'lbd-2'],
        section: ['sec-1'],
      },
      unitResults: [
        { unit: 'lo-1', met: ['O1', 'O2', 'O3', 'O4', 'O5', 'O6'] },
        { unit: 'lo-2', met: ['O1', 'O2', 'O3', 'O4', 'O5', 'O6'] },
        { unit: 'obj-set-1', met: ['O7'] },
        // Note: A5 is omitted here and must auto-resolve to not_applicable when no separate module quiz exists!
        {
          unit: 'pair-1',
          met: ['A1', 'A2', 'A3'],
          findings: [{ check: 'A4', status: 'not_applicable', reason: 'Standard.' }],
        },
        {
          unit: 'pair-2',
          met: ['A1', 'A2', 'A3'],
          findings: [{ check: 'A4', status: 'not_applicable', reason: 'Standard.' }],
        },
        { unit: 'inst-1', met: ['I1', 'I2', 'I3', 'I4'] },
        { unit: 'inst-2', met: ['I1', 'I2', 'I3', 'I4'] },
        { unit: 'lbd-1', met: ['P1', 'P2', 'P3', 'P4', 'P5'] },
        { unit: 'lbd-2', met: ['P1', 'P2', 'P3', 'P4', 'P5'] },
        { unit: 'sec-1', met: ['C1', 'C2', 'C3', 'C4', 'C5', 'M1', 'M2'] },
      ],
      questions: [],
    });

    assert.deepEqual(quizlessModule.missingExpectedBlocks, []);
    assert.equal(quizlessModule.dimensionSubtotals.assessment_shared.available, 0);
    assert.equal(quizlessModule.dimensionSubtotals.assessment_format.available, 0);
    assert.equal(quizlessModule.dimensionSubtotals.assessment_feedback.available, 0);
    assert.ok(Math.abs(quizlessModule.dimensionSubtotals.objectives.available - (14 * 94) / 70) < 1e-9);
    assert.ok(Math.abs(quizlessModule.visiblePointsAvailable - 94) < 1e-9);
    assert.ok(Math.abs(quizlessModule.visiblePointsEarned - 94) < 1e-9);
    assert.equal(quizlessModule.displayScore, 94);
    assert.equal(quizlessModule.ready, true);

    // Conversely, if the module explicitly promised an attached inline quiz that is missing (CORE-04 Material Omission):
    const promisedButMissingQuiz = computeTrackScore({
      rubric,
      track: 'full_module',
      loContextSatisfied: true,
      omittedClaimedAssessment: true,
      expectedUnitsByType: {
        objective: ['lo-1', 'lo-2'],
        objective_set: ['obj-set-1'],
        alignment_pair: ['pair-1', 'pair-2'],
        instructional_section: ['inst-1'],
        activity: ['lbd-1'],
        section: ['sec-1'],
      },
      unitResults: [
        { unit: 'lo-1', met: ['O1', 'O2', 'O3', 'O4', 'O5', 'O6'] },
        { unit: 'lo-2', met: ['O1', 'O2', 'O3', 'O4', 'O5', 'O6'] },
        { unit: 'obj-set-1', met: ['O7'] },
        { unit: 'pair-1', met: ['A1', 'A2', 'A3', 'A5'], findings: [{ check: 'A4', status: 'not_applicable', reason: 'None.' }] },
        { unit: 'pair-2', met: ['A1', 'A2', 'A3', 'A5'], findings: [{ check: 'A4', status: 'not_applicable', reason: 'None.' }] },
        { unit: 'inst-1', met: ['I1', 'I2', 'I3', 'I4'] },
        { unit: 'lbd-1', met: ['P1', 'P2', 'P3', 'P4', 'P5'] },
        { unit: 'sec-1', met: ['C1', 'C2', 'C3', 'C4', 'C5', 'M1', 'M2'] },
      ],
      questions: [],
    });

    assert.deepEqual(promisedButMissingQuiz.missingExpectedBlocks, [
      'assessment_shared',
      'assessment_format',
      'assessment_feedback',
    ]);
    assert.equal(promisedButMissingQuiz.displayScore, 70);
    assert.equal(promisedButMissingQuiz.ready, false);
  });

  it('enforces dual I1 and S3 Ready-Blocker gates independently on high-scoring Full Modules', () => {
    const buildModuleWithGateState = (i1Pass: boolean, s3Pass: boolean) =>
      computeTrackScore({
        rubric,
        track: 'full_module',
        loContextSatisfied: true,
        expectedUnitsByType: {
          objective: ['lo-1', 'lo-2'],
          objective_set: ['obj-set-1'],
          alignment_pair: ['pair-1'],
          instructional_section: ['inst-1', 'inst-2'],
          activity: ['act-1'],
          assessment_set: ['quiz-set-1'],
          section: ['sec-1'],
        },
        unitResults: [
          { unit: 'lo-1', met: ['O1', 'O2', 'O3', 'O4', 'O5', 'O6'] },
          { unit: 'lo-2', met: ['O1', 'O2', 'O3', 'O4', 'O5', 'O6'] },
          { unit: 'obj-set-1', met: ['O7'] },
          { unit: 'pair-1', met: ['A1', 'A2', 'A3', 'A5'], findings: [{ check: 'A4', status: 'not_applicable', reason: 'None.' }] },
          { unit: 'inst-1', met: ['I1', 'I2', 'I3', 'I4'] },
          {
            unit: 'inst-2',
            met: [...(i1Pass ? ['I1'] : []), 'I2', 'I3', 'I4'],
            findings: i1Pass ? [] : [{ check: 'I1', status: 'revise', reason: 'Worked step error.' }],
          },
          { unit: 'act-1', met: ['P1', 'P2', 'P3', 'P4', 'P5'] },
          { unit: 'quiz-set-1', met: ['S1', 'S2', 'FB-S1', 'FB-S2'], findings: [{ check: 'S5', status: 'not_applicable', reason: 'Checkpoint.' }] },
          { unit: 'sec-1', met: ['C1', 'C2', 'C3', 'C4', 'C5', 'M1', 'M2'] },
        ],
        questions: [
          {
            id: 'q1',
            rawFormat: 'mcq',
            role: 'summative',
            met: [...(s3Pass ? ['S3'] : []), 'S4', ...allMcqItemChecks, 'FB-M1', 'FB-M2', 'FB-M3'],
            findings: [
              ...(!s3Pass ? [{ check: 'S3', status: 'revise' as const, reason: 'Wrong checkpoint key.' }] : []),
              { check: 'IWF-16', status: 'not_applicable' as const, reason: 'Non-numeric.' },
              { check: 'FB-M4', status: 'not_applicable' as const, reason: 'No hints.' },
            ],
          },
        ],
      });

    const i1OnlyFail = buildModuleWithGateState(false, true);
    assert.ok(i1OnlyFail.displayScore >= 90);
    assert.equal(i1OnlyFail.ready, false, 'I1 worked-step error must block Ready on full_module');

    const s3OnlyFail = buildModuleWithGateState(true, false);
    assert.ok(s3OnlyFail.displayScore >= 90);
    assert.equal(s3OnlyFail.ready, false, 'S3 checkpoint key error must block Ready on full_module');

    const bothPass = buildModuleWithGateState(true, true);
    assert.equal(bothPass.displayScore, 94);
    assert.equal(bothPass.ready, true);
  });

  it('Studio Sample 4 end-to-end: anchors all 12 single-line Track 4 flaws across all pillars, imports author KC 2.1, applies auto-fixes cleanly, and reaches 94 -> 100 Ready', async () => {
    const { SAMPLE_DOCUMENTS } = await import('../../../web/samples.js');
    const { runDeterministicAudit, generateDeterministicPriorKnowledge } = await import(
      '../../../web/heuristic-analyzer.js'
    );

    const sample4 = SAMPLE_DOCUMENTS.find((s: { id: string }) => s.id === 'sample-full-module-telemetry');
    assert.ok(sample4, 'sample-full-module-telemetry must exist in web/samples.js');

    const v1Audit = runDeterministicAudit({
      track: 'full_module',
      docMarkdown: sample4.markdown,
    });

    // Verify author-written KC 2.1 was segmented out of leaf LOs and imported as author_authored
    assert.equal(v1Audit.expectedUnitsByType.objective.length, 2);
    assert.ok(
      v1Audit.kc_candidates.some(
        (k: { origin?: string; statement: string }) =>
          k.origin === 'author_authored' && /KC\s*2\.1/i.test(k.statement),
      ),
      'Author-written KC 2.1 must be imported into kc_candidates as author_authored',
    );

    const v1Score = computeTrackScore({
      rubric,
      track: 'full_module',
      loContextSatisfied: true,
      expectedUnitsByType: v1Audit.expectedUnitsByType,
      unitResults: v1Audit.results,
      questions: v1Audit.questions,
      feedbackWithheldForSecureExam: v1Audit.feedbackWithheldForSecureExam,
      referenceOnlyResource: v1Audit.referenceOnlyResource,
      omittedClaimedAssessment: v1Audit.omittedClaimedAssessment,
    });

    const allReviseFindings = [
      ...v1Audit.results.flatMap((u: { findings?: Array<{ check: string; status: string; quote: string; replacement: string }> }) =>
        (u.findings || []).filter((f) => f.status === 'revise'),
      ),
      ...v1Audit.questions.flatMap((q: { findings?: Array<{ check: string; status: string; quote: string; replacement: string }> }) =>
        (q.findings || []).filter((f) => f.status === 'revise'),
      ),
    ];

    assert.equal(allReviseFindings.length, 12);
    assert.equal(v1Score.ready, false);

    // Every single finding quote must be single-line, verbatim in sample4.markdown, and non-overlapping!
    let v2Markdown = sample4.markdown;
    for (const f of allReviseFindings) {
      assert.ok(f.quote && !f.quote.includes('\n'), `Quote for ${f.check} must be single-line`);
      assert.ok(v2Markdown.includes(f.quote), `Quote for ${f.check} must match verbatim`);
      assert.equal(typeof f.replacement, 'string', `Finding ${f.check} must have an auto-fix replacement`);
      v2Markdown = v2Markdown.replace(f.quote, f.replacement);
    }

    const v2Audit = runDeterministicAudit({
      track: 'full_module',
      docMarkdown: v2Markdown,
    });
    const v2Score = computeTrackScore({
      rubric,
      track: 'full_module',
      loContextSatisfied: true,
      expectedUnitsByType: v2Audit.expectedUnitsByType,
      unitResults: v2Audit.results,
      questions: v2Audit.questions,
      feedbackWithheldForSecureExam: v2Audit.feedbackWithheldForSecureExam,
      referenceOnlyResource: v2Audit.referenceOnlyResource,
      omittedClaimedAssessment: v2Audit.omittedClaimedAssessment,
    });

    assert.equal(v2Score.displayScore, 94);
    assert.equal(v2Score.ready, true);

    // Also verify quiz-less Full Module in runDeterministicAudit renormalizes 70 -> 94 cleanly!
    const quizlessMd = v2Markdown.split('## Module 4 Checkpoint Quiz')[0].trim();
    const quizlessAudit = runDeterministicAudit({
      track: 'full_module',
      docMarkdown: quizlessMd,
    });
    const quizlessScore = computeTrackScore({
      rubric,
      track: 'full_module',
      loContextSatisfied: true,
      expectedUnitsByType: quizlessAudit.expectedUnitsByType,
      unitResults: quizlessAudit.results,
      questions: quizlessAudit.questions,
      omittedClaimedAssessment: quizlessAudit.omittedClaimedAssessment,
    });
    assert.equal(quizlessAudit.questions.length, 0);
    assert.equal(quizlessScore.displayScore, 94);
    assert.equal(quizlessScore.ready, true);

    // Unlock PK-1 (+6 pts) -> 100/100 Ready!
    const pkItems = generateDeterministicPriorKnowledge({
      track: 'full_module',
      docMarkdown: v2Markdown,
    });
    const triage = Object.fromEntries(
      pkItems.map((i: { pkId: string }) => [i.pkId, { decision: 'have' as const }]),
    );
    const v2WithPk = computeTrackScore({
      rubric,
      track: 'full_module',
      loContextSatisfied: true,
      expectedUnitsByType: v2Audit.expectedUnitsByType,
      unitResults: v2Audit.results,
      questions: v2Audit.questions,
      priorKnowledgeAudit: { auditHasRun: true, items: pkItems, triage },
    });
    assert.equal(v2WithPk.displayScore, 100);
    assert.equal(v2WithPk.ready, true);
  });
});

describe('ADR-0012 cross-team reconciliation (DG-01..04, Yue D6 exclude_from_denominator & Fix Brief)', () => {
  it('evaluates unscored upstream Design Goals (DG-01..04) with 0 /100 distortion and tracks DG-04 completeness', () => {
    const score = computeTrackScore({
      rubric,
      track: 'objectives_only',
      loContextSatisfied: true,
      expectedUnitsByType: {
        design_goal: ['dg-1', 'dg-2'],
        objective: ['lo-1', 'lo-2'],
        objective_set: ['set-1'],
        section: ['sec-1'],
      },
      unitResults: [
        {
          unit: 'dg-1',
          met: ['DG-01', 'DG-02', 'DG-03', 'DG-04'],
          findings: [],
        },
        {
          unit: 'dg-2',
          met: ['DG-01', 'DG-02'],
          findings: [
            { check: 'DG-03', status: 'revise', reason: 'No indicator for goal attainment.' },
            { check: 'DG-04', status: 'revise', reason: 'No LO currently serves DG 2.' },
          ],
        },
        { unit: 'lo-1', met: ['O1', 'O2', 'O3', 'O4', 'O5', 'O6'], findings: [] },
        { unit: 'lo-2', met: ['O1', 'O2', 'O3', 'O4', 'O5', 'O6'], findings: [] },
        { unit: 'set-1', met: ['O7'], findings: [] },
        {
          unit: 'sec-1',
          met: ['C1', 'C2', 'C3', 'C4'],
          findings: [{ check: 'C5', status: 'not_applicable', reason: 'LO list only.' }],
        },
      ],
    });

    assert.equal(score.displayScore, 94);
    assert.equal(score.ready, true);
    assert.equal(score.designGoalBreakdowns.length, 4);
    assert.deepEqual(score.completeness.designGoalsUnlinked, ['dg-2']);
    for (const dgb of score.designGoalBreakdowns) {
      assert.equal(dgb.pointsAvailable, 0);
      assert.equal(dgb.pointsEarned, 0);
    }
  });

  it('supports Yue D6 exclude_from_denominator mode while still blocking Ready when S3 is unverified', () => {
    const commonInput = {
      rubric,
      track: 'assessment_quiz' as const,
      loContextSatisfied: true,
      expectedUnitsByType: {
        alignment_pair: ['pair-1'],
        assessment_set: ['set-1'],
        section: ['sec-1'],
      },
      unitResults: [
        { unit: 'pair-1', met: ['A1', 'A2', 'A4'], findings: [{ check: 'A5', status: 'unverified' as const, reason: 'OE rubric not attached yet.' }] },
        { unit: 'set-1', met: ['S1', 'S2', 'FB-S1', 'FB-S2'], findings: [{ check: 'S5', status: 'not_applicable' as const, reason: 'Formative.' }] },
        { unit: 'sec-1', met: ['C1', 'C2', 'C3', 'C4', 'C5'], findings: [] },
      ],
      questions: [
        {
          id: 'q1',
          rawFormat: 'mcq',
          role: 'formative' as const,
          met: [
            'S3', 'S4',
            'IWF-01', 'IWF-02', 'IWF-03', 'IWF-04', 'IWF-05', 'IWF-06', 'IWF-07',
            'IWF-08', 'IWF-09', 'IWF-10', 'IWF-11', 'IWF-12', 'IWF-13', 'IWF-14',
            'IWF-15', 'IWF-16', 'IWF-17', 'IWF-18', 'IWF-19',
            'FB-M1', 'FB-M2', 'FB-M3', 'FB-M4',
          ],
          findings: [],
        },
        {
          id: 'oe1',
          rawFormat: 'open_ended',
          role: 'formative' as const,
          met: ['S4', 'OE-01', 'OE-02', 'OE-03', 'OE-04', 'OE-05', 'OE-11', 'FB-O1', 'FB-O3'],
          findings: [
            { check: 'S3', status: 'unverified' as const, reason: 'Scoring rubric not yet attached.' },
            { check: 'OE-06', status: 'unverified' as const, reason: 'Missing rubric.' },
            { check: 'OE-07', status: 'unverified' as const, reason: 'Missing rubric.' },
            { check: 'OE-08', status: 'unverified' as const, reason: 'Missing rubric.' },
            { check: 'OE-09', status: 'unverified' as const, reason: 'Missing rubric.' },
            { check: 'OE-10', status: 'unverified' as const, reason: 'Missing rubric.' },
            { check: 'FB-O2', status: 'unverified' as const, reason: 'Missing rubric.' },
            { check: 'FB-O4', status: 'not_applicable' as const, reason: 'Single path.' },
          ],
        },
      ],
    };

    const strictScore = computeTrackScore({ ...commonInput, unverifiedScoringMode: 'zero_in_denominator' });
    const d6Score = computeTrackScore({ ...commonInput, unverifiedScoringMode: 'exclude_from_denominator' });

    // Under D6 ('Not yet, never wrong'), verified checks are 100% met -> quality score is 94/94, while strict mode deducts for unverified
    assert.ok(strictScore.displayScore < 94);
    assert.equal(d6Score.displayScore, 94);
    assert.ok(d6Score.completeness.checksUnverified >= 8);
    // CRITICAL D6 INVARIANT: Unverified S3 on oe1 STILL blocks Ready in BOTH modes!
    assert.equal(strictScore.ready, false);
    assert.equal(d6Score.ready, false);
  });

  it('blocks Ready in exclude_from_denominator mode when I1 is unverified on Track 3', () => {
    const score = computeTrackScore({
      rubric,
      track: 'lesson_activity',
      loContextSatisfied: true,
      unverifiedScoringMode: 'exclude_from_denominator',
      expectedUnitsByType: {
        alignment_pair: ['pair-1'],
        instructional_section: ['inst-1'],
        activity: ['act-1'],
        section: ['sec-1'],
      },
      unitResults: [
        { unit: 'pair-1', met: ['A1', 'A2', 'A3', 'A4'], findings: [] },
        {
          unit: 'inst-1',
          met: ['I2', 'I3', 'I4'],
          findings: [{ check: 'I1', status: 'unverified', reason: 'External dataset needed to verify Step 2.' }],
        },
        { unit: 'act-1', met: ['P1', 'P2', 'P3', 'P4', 'P5'], findings: [] },
        { unit: 'sec-1', met: ['C1', 'C2', 'C3', 'C5', 'M1', 'M2'], findings: [] },
      ],
    });

    assert.equal(score.displayScore, 94);
    assert.equal(score.ready, false);
    assert.equal(score.completeness.checksUnverified, 1);
  });

  it('formats a clean Export Fix Brief Markdown document with blockers, quotes, and completeness', () => {
    const score = computeTrackScore({
      rubric,
      track: 'objectives_only',
      loContextSatisfied: true,
      expectedUnitsByType: {
        objective: ['lo-1'],
        objective_set: ['set-1'],
        section: ['sec-1'],
      },
      unitResults: [
        {
          unit: 'lo-1',
          met: ['O1', 'O3', 'O4', 'O5', 'O6'],
          findings: [{ check: 'O2', status: 'revise', reason: 'Replace "understand" with an observable verb.' }],
        },
        { unit: 'set-1', met: [], findings: [{ check: 'O7', status: 'not_applicable', reason: 'Single LO.' }] },
        { unit: 'sec-1', met: ['C1', 'C2', 'C3'], findings: [{ check: 'C4', status: 'not_applicable', reason: 'Single LO.' }, { check: 'C5', status: 'not_applicable', reason: 'LO list.' }] },
      ],
    });

    const brief = formatFixBriefMarkdown({
      docTitle: 'Intro Stats Goals',
      versionId: 'v1',
      trackLabel: 'Objectives only',
      score,
      findings: [
        {
          check: 'O2',
          title: 'O2 · Observable action verb',
          status: 'revise',
          unitLabel: 'LO 1',
          quote: 'Students will understand sampling distributions.',
          reason: 'Replace "understand" with an observable verb matched to cognitive demand.',
          patternUnitIds: ['lo-1', 'lo-3'],
        },
      ],
    });

    assert.ok(brief.includes('# Learning Engineer Agent — Exported Fix Brief'));
    assert.ok(brief.includes('Completeness:'));
    assert.ok(brief.includes('(Pattern across: lo-1, lo-3)'));
    assert.ok(brief.includes('`Students will understand sampling distributions.`'));
  });
});

describe('v0.6.0 UX, zero-credit Evidence/Done-when guidance, 20-fix quota & dual-source PK Delete', () => {
  it('provides deterministic Impact, actionable Headline, peer-reviewed Evidence & Done-when sentences across all 114 checks', () => {
    const validImpacts = new Set(['high', 'medium', 'low']);
    for (const chk of rubric.checks) {
      const g = getCheckGuidance(chk.id, chk);
      assert.ok(validImpacts.has(g.impact), `${chk.id} must have high/medium/low impact`);
      assert.ok(g.headline.length >= 12, `${chk.id} must have an actionable headline`);
      assert.ok(g.evidence.length >= 30, `${chk.id} must cite peer-reviewed evidence`);
      assert.ok(g.doneWhen.length >= 20, `${chk.id} must provide a concrete Done-when completion check`);
    }
  });

  it('strips duplicate FB-S1 bare "Correct / Incorrect" cards when question-level FB-M1 already flags bare feedback', () => {
    const normalized = normalizeModelReviewPayload(
      {
        summary: 'Quiz review.',
        results: [
          {
            unit: 'set-1',
            label: 'Assessment Set',
            met: ['S1', 'S2', 'FB-S2'],
            findings: [
              {
                check: 'FB-S1',
                status: 'revise',
                quote: 'Feedback: Correct / Incorrect.',
                reason: "Q1 feedback is bare 'Correct / Incorrect' without any formative explanation.",
              },
            ],
          },
          { unit: 'sec-1', label: 'Clarity', met: ['C1', 'C2', 'C3', 'C4', 'C5'], findings: [] },
          { unit: 'p-q1', label: 'Q1 Alignment', met: ['A1', 'A2', 'A5'], findings: [{ check: 'A4', status: 'not_applicable' }] },
        ],
        questions: [
          {
            id: 'q1',
            label: 'Question 1',
            rawFormat: 'mcq',
            role: 'formative',
            met: ['S3', 'S4'],
            findings: [
              {
                check: 'FB-M1',
                status: 'revise',
                quote: 'Feedback: Correct / Incorrect.',
                reason: 'Feedback is uninformative and merely states Correct / Incorrect.',
                replacement: 'Feedback: **B (Correct):** Explains the mechanism. **A (Incorrect):** Repairs the foil.',
              },
            ],
          },
        ],
      },
      'assessment_quiz',
      rubric,
      'edge_proxy',
    );

    const setUnit = normalized.results.find((r: { unit: string }) => r.unit === 'set-1')!;
    assert.equal(
      setUnit.findings.some((f: { check: string }) => f.check === 'FB-S1'),
      false,
      'Duplicate FB-S1 bare feedback card must be stripped',
    );
    assert.ok(setUnit.met.includes('FB-S1'), 'FB-S1 should mark met when timing is clean');
    assert.equal(normalized.questions[0].findings[0].check, 'FB-M1');
  });

  it('enforces the 20-fix shared pilot cap on edge_proxy and unlocks unlimited fixes immediately when a RAM API key is linked', () => {
    clearEphemeralCredentials();
    const initial = getPilotFixQuotaState();
    assert.equal(initial.mode, 'edge_proxy');
    assert.equal(initial.limit, 20);
    assert.equal(initial.unlimited, false);
    assert.equal(initial.remaining, 20);

    recordSharedPilotFixUsage(20);
    const capped = getPilotFixQuotaState();
    assert.equal(capped.used, 20);
    assert.equal(capped.remaining, 0);

    // Linking a personal RAM API key immediately bypasses shared proxy and unlocks unlimited fixes
    const status = configureConnection({ sessionRamKey: 'AIzaTestPersonalSessionKeyOnly' });
    assert.equal(status.mode, 'ephemeral_ram_key');
    assert.equal(status.unlimitedFixes, true);
    const unlocked = getPilotFixQuotaState();
    assert.equal(unlocked.unlimited, true);
    assert.equal(unlocked.remaining, Infinity);

    // Cleanup back to clean 0 state
    clearEphemeralCredentials();
    recordSharedPilotFixUsage(-20);
    assert.equal(getConnectionStatus().mode, 'edge_proxy');
  });

  it('extracts Prior Knowledge from BOTH Learning Objectives and Assessment Bank items and supports Delete exclusion', () => {
    const pkItems = generateDeterministicPriorKnowledge({
      track: 'assessment_quiz',
      linkedLoMarkdown: '- **LO1:** Interpret ordinary least squares regression diagnostics.',
      docMarkdown:
        '### Q1\nGiven Type I error alpha = 0.05 and power analysis target 0.80, compute the required sample size in Python script output.',
      seededPrerequisites: [],
    });

    assert.ok(pkItems.length >= 2);
    const sources = new Set(pkItems.map((i: { sourceType?: string }) => i.sourceType));
    assert.ok(sources.has('objective'), 'Must surface prerequisites anchored in Target Learning Objectives');
    assert.ok(
      sources.has('assessment_bank'),
      'Must surface prerequisites anchored directly inside Assessment Bank items',
    );

    // Deleting unneeded items excludes them from pkAudit.items; once remaining items are cleared (or all deleted), PK-1 earns 6/6
    const remainingAfterDelete = pkItems.slice(0, 1);
    const evalPending = evaluatePriorKnowledgeAudit({
      auditHasRun: true,
      items: remainingAfterDelete,
      triage: {},
    });
    assert.equal(evalPending.pkCheckEarned, false);

    const evalAllDeleted = evaluatePriorKnowledgeAudit({
      auditHasRun: true,
      items: [],
      triage: {},
    });
    assert.equal(evalAllDeleted.pkCheckEarned, true);
    assert.equal(evalAllDeleted.totalItems, 0);
    assert.equal(evalAllDeleted.openGapIds.length, 0);
  });

  it('resolves ✨ Write Fix API payloads across direct generate_fix, v0.5.0 live-Worker recheck fallback, and MCQ/OE context synthesis', () => {
    const excerpt = [
      '### Question 1',
      'Which interval property holds across repeated random samples?',
      '- A. Fixed mu has a 95% probability of moving.',
      '- B. Approximately 95% of constructed intervals cover fixed mu. *',
      'Feedback: Correct / Incorrect.',
    ].join('\n');

    // 1. Direct generate_fix JSON
    const direct = normalizeSingleFixPayload(
      {
        quote: 'Feedback: Correct / Incorrect.',
        replacement:
          'Feedback: **B (Correct):** Repeated 95% intervals cover fixed mu ~95% of the time. **A (Incorrect):** Mu is fixed, not random.',
      },
      excerpt,
      '',
      { checkId: 'FB-M1', targetQuote: 'Feedback: Correct / Incorrect.' },
    );
    assert.equal(direct.quote, 'Feedback: Correct / Incorrect.');
    assert.ok(direct.replacement.includes('**B (Correct):**'));

    // 2. Transparent v0.5.0 live-Worker recheck fallback extraction
    const fromRecheck = extractSingleFixFromReviewPayload(
      {
        questions: [
          {
            id: 'q1',
            findings: [
              {
                check: 'FB-M1',
                status: 'revise',
                quote: 'Feedback: Correct / Incorrect.',
                replacement:
                  'Feedback: **B (Correct):** Explains long-run coverage. **A (Incorrect):** Repairs inverse-probability error.',
              },
            ],
          },
        ],
      },
      excerpt,
      '',
      { checkId: 'FB-M1', targetQuote: 'Feedback: Correct / Incorrect.' },
    );
    assert.equal(fromRecheck.quote, 'Feedback: Correct / Incorrect.');
    assert.ok(fromRecheck.replacement.includes('long-run coverage'));

    // 3. Context-aware MCQ & Open-Ended fallback synthesis if upstream omits replacement
    const synthMcq = synthesizeContextAwareFallbackFix(excerpt, '', {
      checkId: 'FB-M1',
      targetQuote: 'Feedback: Correct / Incorrect.',
    });
    assert.ok(synthMcq.replacement.includes('**B (Correct):**'));
    assert.ok(synthMcq.replacement.includes('**A (Incorrect):**'));

    const synthOe = synthesizeContextAwareFallbackFix(
      '### Question 2 (Open-Ended)\nJustify your experimental design.\nScoring: Graded by TA.',
      '',
      { checkId: 'OE-01', targetQuote: 'Scoring: Graded by TA.' },
    );
    assert.ok(synthOe.replacement.includes('**Analytic Scoring Rubric:**'));
  });
});

describe('Extreme & degenerate input sufficiency gate ("lo", "module", gibberish, casual prose & track mismatch)', () => {
  it('blocks 1-word stubs ("lo", "module", "- module") and header-only placeholders at 0 API credits instead of awarding false scores', () => {
    for (const stub of ['', 'lo', 'module', '- module', '1. quiz', '# Module 2: Learning Objectives\nTBD']) {
      for (const track of ['objectives_only', 'assessment_quiz', 'lesson_activity', 'full_module'] as const) {
        const res = checkInputSufficiencyGate({ track, docMarkdown: stub });
        assert.equal(res.sufficient, false, `Stub "${stub}" on ${track} must not be scored`);
        assert.equal(res.reasonCode, 'too_short');
        assert.equal(res.llmCallsMade, 0);
      }
    }
  });

  it('blocks Lorem Ipsum, repeated word spam ("module module module..."), and keyboard-mash gibberish at 0 API credits', () => {
    const lorem = checkInputSufficiencyGate({
      track: 'objectives_only',
      docMarkdown: '- Lorem ipsum dolor sit amet, consectetur adipiscing elit sed do eiusmod.',
    });
    assert.equal(lorem.sufficient, false);
    assert.equal(lorem.reasonCode, 'gibberish_or_placeholder');

    const repeatedBoilerplate = checkInputSufficiencyGate({
      track: 'objectives_only',
      docMarkdown: 'module module module module module module module module module module',
    });
    assert.equal(repeatedBoilerplate.sufficient, false);

    const repeatedDomain = checkInputSufficiencyGate({
      track: 'objectives_only',
      docMarkdown: 'regression regression regression regression regression regression regression regression',
    });
    assert.equal(repeatedDomain.sufficient, false);
    assert.equal(repeatedDomain.reasonCode, 'gibberish_or_placeholder');

    const mash = checkInputSufficiencyGate({
      track: 'objectives_only',
      docMarkdown: 'asdfghjkl qwertyuiop zxcvbnm dfghjkl cvbnmklp rtyghbnm',
    });
    assert.equal(mash.sufficient, false);
    assert.equal(mash.reasonCode, 'gibberish_or_placeholder');
  });

  it('catches casual non-instructional chat, question-less quiz headers, and LO-only drafts pasted onto Track 4 (suggesting Track 1)', () => {
    const casual = checkInputSufficiencyGate({
      track: 'objectives_only',
      docMarkdown: 'Hey team let us grab coffee tomorrow afternoon at Starbucks together.',
    });
    assert.equal(casual.sufficient, false);
    assert.equal(casual.reasonCode, 'missing_track_structure');

    const quizNoQuestions = checkInputSufficiencyGate({
      track: 'assessment_quiz',
      docMarkdown:
        'Quiz Instructions: Please bring two sharpened pencils on Friday morning and keep your phones inside your backpacks.',
    });
    assert.equal(quizNoQuestions.sufficient, false);
    assert.equal(quizNoQuestions.reasonCode, 'missing_track_structure');

    const loOnlyOnModule = checkInputSufficiencyGate({
      track: 'full_module',
      docMarkdown:
        '## Module Learning Objectives\n- **LO1:** Classify experimental vs. observational designs.\n- **LO2:** Diagnose heteroscedasticity in residual plots.',
    });
    assert.equal(loOnlyOnModule.sufficient, false);
    assert.equal(loOnlyOnModule.reasonCode, 'track_mismatch');
    assert.equal(loOnlyOnModule.suggestedTrack, 'objectives_only');
  });

  it('passes all 5 Studio calibration samples and concise valid single-LO drafts, and never awards Ready on empty LLM payloads', () => {
    for (const sample of SAMPLE_DOCUMENTS) {
      const gate = checkInputSufficiencyGate({
        track: sample.track,
        docMarkdown: sample.markdown,
      });
      assert.equal(gate.sufficient, true, `Sample ${sample.id} must pass sufficiency gate`);
    }

    const conciseBadLo = checkInputSufficiencyGate({
      track: 'objectives_only',
      docMarkdown: 'Students will understand linear regression residuals.',
    });
    assert.equal(conciseBadLo.sufficient, true, 'Concise flawed LO must pass gate so O2 flags "understand"');

    // Defense-in-depth: even if an upstream model ever returned empty results[], normalizeModelReviewPayload must NEVER grant Ready or 94/100!
    for (const track of ['objectives_only', 'lesson_activity', 'full_module'] as const) {
      const emptyNorm = normalizeModelReviewPayload({ results: [], questions: [] }, track, rubric, 'test');
      const score = computeTrackScore({
        rubric,
        track,
        loContextSatisfied: true,
        expectedUnitsByType: emptyNorm.expectedUnitsByType,
        unitResults: emptyNorm.results,
        questions: emptyNorm.questions,
      });
      assert.equal(score.ready, false, `Empty payload on ${track} must never be marked Ready`);
      assert.ok(score.displayScore < 50, `Empty payload on ${track} must never receive a high score (${score.displayScore})`);
    }
  });
});

describe('v0.7.0 LE Group Ecosystem Alignment: OLI Tokamak tables, Torus 3F+3S, DataShop KC-LO CSV & Yue T5.2 verificationState', () => {
  const sampleTokamakAssessment = `## Module Learning Objectives
- **LO1:** Diagnose heteroscedasticity in linear regression residual plots and select valid inference remedies.

| CustomElement | YouTube |
| --- | --- |
| URL | https://youtube.com/watch?v=example |

| CustomElement | MCQ |
| --- | --- |
| Purpose | Formative |
| LO | LO1 |
| Stem | A residual-vs-fitted plot fans outward as fitted values increase. Which ordinary least squares (OLS) assumption is violated? |
| Choice1 | Constant error variance (homoscedasticity) |
| Feedback1 | Correct! Increasing vertical spread across fitted values directly violates constant error variance, biasing standard errors. |
| Choice2 | Zero conditional mean of predictors |
| Feedback2 | Not quite — fan-shaped spread reflects changing variance rather than predictor shift; inspect the vertical spread of residuals. |
| Choice3 | Exact collinearity among predictors |
| Feedback3 | Collinearity inflates predictor variance without causing a funnel pattern in residuals vs. fitted values. |
| Correct | Choice1 |
| Hint1 | Compare the vertical dispersion of residuals on the left versus the right side of the fitted-values axis. |

| CustomElement | Dropdown |
| --- | --- |
| Purpose | Summative |
| LO | LO1 |
| Stem | When heteroscedasticity is present in large samples, [dropdown1] standard errors preserve valid confidence intervals. |
| dropdown1-Choice1 | Huber-White robust |
| dropdown1-Feedback1 | Correct — heteroscedasticity-consistent (HC) robust standard errors remain asymptotically valid under non-constant variance. |
| dropdown1-Choice2 | Unadjusted homoscedastic OLS |
| dropdown1-Feedback2 | Unadjusted OLS standard errors assume constant variance and misstate coverage under fan-shaped residuals. |
| dropdown1-Correct | dropdown1-Choice1 |

| CustomElement | Notebook |
| --- | --- |
| Purpose | Formative |
| LO | LO1 |
| Stem | Given the housing-price regression output (Breusch-Pagan chi2 = 18.4, p = 0.0001; OLS SE = 0.12; HC3 SE = 0.31), justify whether the policy slope remains statistically distinguishable from zero at alpha = 0.05. |
| Correct_Feedback | Model Exemplar & Rubric (4 pts): (1) Cite Breusch-Pagan p = 0.0001 rejecting homoscedasticity (2 pts); (2) Use HC3 SE = 0.31 rather than OLS SE = 0.12 to compute t and state conclusion (2 pts). |
`;

  it('parses CMU OLI Tokamak CustomElement tables (MCQ, Dropdown, CATA, Matching, Notebook), skips YouTube embeds, and runs end-to-end deterministic audit', () => {
    assert.equal(normalizeQuestionFormat('notebook'), 'open_ended');
    assert.equal(normalizeQuestionFormat('matching'), 'multi_input');
    assert.equal(normalizeQuestionFormat('oli_dropdown'), 'multi_input');

    const gate = checkInputSufficiencyGate({
      track: 'assessment_quiz',
      docMarkdown: sampleTokamakAssessment,
    });
    assert.equal(gate.sufficient, true, 'OLI Tokamak CustomElement doc must pass sufficiency gate');

    const parsed = parseOliTokamakQuestions(sampleTokamakAssessment);
    assert.equal(parsed.length, 3, 'Must parse 3 assessment items and skip YouTube CustomElement');
    assert.equal(parsed[0].normalizedFormat, 'mcq');
    assert.equal(parsed[0].purpose, 'formative');
    assert.equal(parsed[0].countsTowardTorus3F3S, true);
    assert.equal(parsed[0].choices.length, 3);
    assert.equal(parsed[1].normalizedFormat, 'multi_input');
    assert.equal(parsed[1].purpose, 'summative');
    assert.equal(parsed[1].countsTowardTorus3F3S, true);
    assert.equal(parsed[2].normalizedFormat, 'open_ended');
    assert.equal(parsed[2].countsTowardTorus3F3S, false, 'Notebook must not count toward auto-graded Torus 3F+3S');

    const audit = runDeterministicAudit({
      track: 'assessment_quiz',
      docMarkdown: sampleTokamakAssessment,
    });
    assert.equal(audit.questions.length, 3);
    const score = computeTrackScore({
      rubric,
      track: 'assessment_quiz',
      loContextSatisfied: true,
      expectedUnitsByType: audit.expectedUnitsByType,
      unitResults: audit.results,
      questions: audit.questions,
    });
    assert.ok(score.displayScore >= 75, `Well-formed OLI Tokamak quiz should score strongly (${score.displayScore})`);
  });

  it('summarizes CMU OLI Torus 3 Formative + 3 Summative auto-graded coverage per LO while excluding Notebook synthesis items', () => {
    const covPartial = summarizeTorusLoCoverage([
      { rawFormat: 'mcq', role: 'formative', loTag: 'LO1' },
      { rawFormat: 'oli_dropdown', role: 'formative', loTag: 'LO1' },
      { rawFormat: 'notebook', role: 'formative', loTag: 'LO1' },
      { rawFormat: 'mcq', role: 'summative', loTag: 'LO1' },
    ]);
    assert.equal(covPartial.totalAutoGradedFormative, 2);
    assert.equal(covPartial.totalAutoGradedSummative, 1);
    assert.equal(covPartial.ungradedSynthesisCount, 1);
    assert.equal(covPartial.byLo[0].meets3F3S, false);

    const covComplete = summarizeTorusLoCoverage([
      { rawFormat: 'mcq', role: 'formative', loTag: 'LO1' },
      { rawFormat: 'mcq', role: 'formative', loTag: 'LO1' },
      { rawFormat: 'matching', role: 'formative', loTag: 'LO1' },
      { rawFormat: 'mcq', role: 'summative', loTag: 'LO1' },
      { rawFormat: 'numeric_math', role: 'summative', loTag: 'LO1' },
      { rawFormat: 'short_text', role: 'summative', loTag: 'LO1' },
      { rawFormat: 'notebook', role: 'summative', loTag: 'LO1' },
    ]);
    assert.equal(covComplete.totalAutoGradedFormative, 3);
    assert.equal(covComplete.totalAutoGradedSummative, 3);
    assert.equal(covComplete.ungradedSynthesisCount, 1);
    assert.equal(covComplete.byLo[0].meets3F3S, true);
  });

  it('exports PSLC DataShop / Torus KC–LO Q-Matrix CSV with proper escaping and 3F+3S status columns', () => {
    const cov = summarizeTorusLoCoverage([
      { rawFormat: 'mcq', role: 'formative', loTag: 'lo-1' },
      { rawFormat: 'mcq', role: 'formative', loTag: 'lo-1' },
      { rawFormat: 'mcq', role: 'summative', loTag: 'lo-1' },
    ]);
    const csv = formatKcLoInstrumentationCsv({
      kcs: [
        {
          kcId: 'kc-1',
          loUnit: 'lo-1',
          kliType: 'principle',
          origin: 'author_authored',
          statement: 'Diagnose heteroscedasticity, fan spread, and "robust" SE selection',
        },
      ],
      kcDecisions: { 'kc-1': 'in_scope' },
      torusCoverage: cov,
    });
    const lines = csv.trim().split('\n');
    assert.equal(lines.length, 2);
    assert.ok(lines[0].startsWith('kc_id,parent_lo_unit,kli_type,scope_decision,origin,kc_statement'));
    assert.ok(lines[1].includes('"Diagnose heteroscedasticity, fan spread, and ""robust"" SE selection"'));
    assert.ok(lines[1].endsWith(',2,1,needs_1F_2S'));
  });

  it('preserves Yue T5.2 / NOVEL-02 distinction between user_marked_resolved_unverified, staged_unverified, and verified_resolved in Fix Brief', () => {
    const dummyScore = computeTrackScore({
      rubric,
      track: 'objectives_only',
      loContextSatisfied: true,
      expectedUnitsByType: { objective: ['lo-1'], objective_set: ['set-1'], section: ['sec-1'] },
      unitResults: [
        {
          unit: 'lo-1',
          label: 'LO 1',
          met: ['O1', 'O3', 'O4', 'O5', 'O6'],
          findings: [{ check: 'O2', status: 'revise', reason: 'Replace understand with classify.' }],
        },
        { unit: 'set-1', label: 'Set', met: [], findings: [{ check: 'O7', status: 'not_applicable', reason: '1 LO' }] },
        { unit: 'sec-1', label: 'Clarity', met: ['C1', 'C2', 'C3', 'C4'], findings: [{ check: 'C5', status: 'not_applicable', reason: 'N/A' }] },
      ],
      questions: [],
    });

    const brief = formatFixBriefMarkdown({
      docTitle: 'Draft LOs',
      versionId: 'v1',
      trackLabel: 'Track 1: Learning Objectives',
      score: dummyScore,
      findings: [
        {
          check: 'O2',
          title: 'Use an observable action verb',
          status: 'revise',
          unitLabel: 'LO 1',
          quote: 'Students will understand regression.',
          reason: 'Done when: Starts with observable Bloom verb.',
          verificationState: 'user_marked_resolved_unverified',
        },
        {
          check: 'C1',
          title: 'Add explicit LO identifier',
          status: 'revise',
          unitLabel: 'Document Clarity',
          reason: 'Done when: Tagged with LO1.',
          replacement: '- **LO1:** Classify regression assumptions.',
          verificationState: 'staged_unverified',
        },
      ],
    });

    assert.ok(brief.includes('[USER MARKED RESOLVED — UNVERIFIED UNTIL RECHECK]'));
    assert.ok(brief.includes('[STAGED — UNVERIFIED UNTIL SAVE & RECHECK]'));
  });

  it('preserves Word <w:tbl> tables in .docx uploads (docxXmlToCleanMarkdown) so CMU OLI Tokamak Google Docs .docx exports stay intact', () => {
    const sampleDocxXml = `<?xml version="1.0" encoding="UTF-8"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:body>
    <w:p><w:pPr><w:pStyle w:val="Heading2"/></w:pPr><w:r><w:t>Module 3 Quiz</w:t></w:r></w:p>
    <w:tbl>
      <w:tr><w:tc><w:p><w:r><w:t>CustomElement</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>MCQ</w:t></w:r></w:p></w:tc></w:tr>
      <w:tr><w:tc><w:p><w:r><w:t>Purpose</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>Formative</w:t></w:r></w:p></w:tc></w:tr>
      <w:tr><w:tc><w:p><w:r><w:t>LO</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>LO1</w:t></w:r></w:p></w:tc></w:tr>
      <w:tr><w:tc><w:p><w:r><w:t>Stem</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>Which assumption fails when residual variance fans outward?</w:t></w:r></w:p></w:tc></w:tr>
    </w:tbl>
  </w:body>
</w:document>`;

    const md = docxXmlToCleanMarkdown(sampleDocxXml, 'oli-export.docx');
    assert.ok(md.includes('## Module 3 Quiz'));
    assert.ok(md.includes('| CustomElement | MCQ |'));
    assert.ok(md.includes('| LO | LO1 |'));
    const parsed = parseOliTokamakQuestions(md);
    assert.equal(parsed.length, 1);
    assert.equal(parsed[0].normalizedFormat, 'mcq');
    assert.equal(parsed[0].loText, 'LO1');
  });

  it('audits Studio Sample 6 (CMU OLI Tokamak Table) end-to-end: catches blank C1 LO row, CATA-01, Yue I-03 ungrounded Notebook stem, and extracts KCs across Tracks 2 & 3', () => {
    const sample6 = SAMPLE_DOCUMENTS.find((s) => s.id === 'sample-oli-tokamak-torus');
    assert.ok(sample6, 'Sample 6 must exist in SAMPLE_DOCUMENTS');

    const audit = runDeterministicAudit({
      track: 'assessment_quiz',
      docMarkdown: sample6.markdown,
      linkedLoMarkdown: sample6.linkedLoMarkdown,
    });
    assert.equal(audit.questions.length, 4, 'Must parse MCQ, CATA, Dropdown, Notebook and skip YouTube');
    assert.ok(audit.kc_candidates.length >= 2, 'Track 2 must populate kc_candidates for DataShop CSV export');

    const secUnit = audit.results.find((r: { unit: string }) => r.unit === 'sec-1');
    const c1Finding = secUnit?.findings.find((f: { check: string }) => f.check === 'C1');
    assert.ok(c1Finding, 'Must flag C1 for blank | LO | | cell in Q1');
    assert.ok(sample6.markdown.includes(c1Finding.quote), 'C1 quote must exist verbatim in sample6.markdown');

    const cataQ = audit.questions[1];
    assert.ok(cataQ.findings.some((f: { check: string }) => f.check === 'CATA-01'), 'Must flag CATA-01 on formative CATA');

    const notebookQ = audit.questions[3];
    const oe03 = notebookQ.findings.find((f: { check: string; status: string }) => f.check === 'OE-03' && f.status === 'revise');
    assert.ok(oe03, 'Must flag OE-03 (Yue Test Log I-03) on ungrounded "What evidence would you look for" Notebook stem');
    assert.ok(sample6.markdown.includes(oe03.quote), 'OE-03 quote must exist verbatim in sample6.markdown');

    // Also verify Track 3 populates kc_candidates
    const sample3 = SAMPLE_DOCUMENTS.find((s) => s.id === 'sample-lesson-active-page');
    assert.ok(sample3);
    const lessonAudit = runDeterministicAudit({
      track: 'lesson_activity',
      docMarkdown: sample3.markdown,
      linkedLoMarkdown: sample3.linkedLoMarkdown,
    });
    assert.ok(lessonAudit.kc_candidates.length >= 2, 'Track 3 must also populate kc_candidates');
  });

  it('enforces KLI Fixed-Time KC Ceiling Law (15m -> max 2, 20m constructive -> max 2 / selected-response -> max 3, 30m -> max 4)', () => {
    assert.equal(
      detectPracticeMinutesInMarkdown('# OLI Torus Module 3 (20-Minute Active Session)'),
      20,
    );
    assert.equal(
      checkFixedTimeKcCeiling({ inScopeKcCount: 3, activeMinutes: 15 }).withinCeiling,
      false,
    );
    assert.equal(
      checkFixedTimeKcCeiling({ inScopeKcCount: 3, activeMinutes: 20, taskMode: 'constructive' }).withinCeiling,
      false,
    );
    assert.equal(
      checkFixedTimeKcCeiling({ inScopeKcCount: 3, activeMinutes: 20, taskMode: 'selected_response' }).withinCeiling,
      true,
    );
    assert.equal(
      checkFixedTimeKcCeiling({ inScopeKcCount: 4, activeMinutes: 30 }).withinCeiling,
      true,
    );
  });
});

describe('Suite 12 · v0.8.0 Multi-Domain 5-Persona Regressions, Pedagogical Goals/Steers & WCAG 2.2 AA', () => {
  it('Persona 1 (5th-Grade Water Cycle Lesson): preserves user image URL in M2 and inline options in P4 without Bayes/frequency-tree cross-sample bleed', () => {
    const k5Lesson = `## Target Learning Objectives
- **LO1:** Explain how solar heating drives evaporation and cooling aloft produces cloud condensation in the 5th-grade water cycle.

## Section 1: Evaporation & Cloud Formation
When sunlight warms liquid pond water, molecules gain kinetic energy and rise as invisible water vapor.
![img_01.png](diagrams/water-cycle-pond.png) To view vocabulary cards, [click here](https://school.org/water-vocab).

## Learn by Doing 1 (LO1)
What happens when warm, moist air rises high into cooler air?
- A. Liquid droplets evaporate into invisible gas
- B. Water vapor cools and condenses into tiny liquid cloud droplets *
- C. Ice crystals melt directly into groundwater

Feedback: Correct / Incorrect.`;

    const audit = runDeterministicAudit({
      track: 'lesson_activity',
      docMarkdown: k5Lesson,
      linkedLoMarkdown: '',
    });

    const allReplacements = audit.results
      .flatMap((r: { findings: Array<{ replacement?: string }> }) => r.findings)
      .map((f: { replacement?: string }) => f.replacement || '')
      .join('\n');

    assert.ok(
      !allReplacements.includes('frequency-tree.png') &&
        !allReplacements.includes('1,000 screened adults') &&
        !allReplacements.includes('16.9%'),
      'Must NEVER leak Sample 3 Bayes screening or frequency-tree replacements onto K-5 science lessons',
    );
    assert.ok(
      allReplacements.includes('diagrams/water-cycle-pond.png'),
      'M2 replacement must preserve the educator’s actual diagram URL',
    );
    assert.ok(
      allReplacements.includes('condenses into tiny liquid cloud droplets'),
      'P4 replacement must reference the educator’s actual inline options',
    );
  });

  it('Persona 2 (6th-Grade Reducing Fractions Quiz): extracts clean KCs without MCQ choice pollution and drafts domain-specific LOs offline', async () => {
    const fractionsQuiz = `### Question 1 (Formative MCQ)
Simplify the fraction 18/24 to lowest terms.
- A. 9/12
- B. 3/4 *
- C. 6/8
- D. All of the above

Feedback: Correct / Incorrect.`;

    const audit = runDeterministicAudit({
      track: 'assessment_quiz',
      docMarkdown: fractionsQuiz,
      linkedLoMarkdown: '- **LO1:** Simplify fractions to lowest terms using the greatest common factor (GCF).',
    });

    for (const kc of audit.kc_candidates) {
      assert.ok(
        !/^[-*]?\s*[A-D][.:)]/.test(kc.statement),
        `MCQ choice leaked into kc_candidates: ${kc.statement}`,
      );
    }

    const allQReplacements = audit.questions
      .flatMap((q: { findings: Array<{ replacement?: string }> }) => q.findings)
      .map((f: { replacement?: string }) => f.replacement || '')
      .join('\n');
    assert.ok(
      !allQReplacements.includes('Asynchronous database clock drift') &&
        !allQReplacements.includes('rubric alignment'),
      'Must NEVER leak database clock drift or Sample 2 rubric replacements onto 6th-grade math items',
    );

    // Offline draft_los must derive LOs from the fractions stem rather than Sample 5 cluster-RCT text
    clearEphemeralCredentials();
    configureConnection({ proxyUrl: '' });
    const drafted = await executeAuditAction({
      action: 'draft_los',
      track: 'assessment_quiz',
      docMarkdown: fractionsQuiz,
      rubric,
    });
    assert.ok(
      drafted.candidateLosMarkdown.includes('18/24') &&
        !drafted.candidateLosMarkdown.includes('cluster-randomized'),
      'Offline draft_los must ground LOs in the uploaded fractions quiz rather than canned cluster-RCT text',
    );
    configureConnection({
      proxyUrl: 'https://le-agent-llm-proxy.orchhapalace-hotel.workers.dev',
    });
  });

  it('Persona 3 (BSN Clinical Sepsis Quiz): "blood culture sensitivity" never triggers Bayes cohort PK, and numeric 14.0 mL/hr never overwrites with 1.35', () => {
    const sepsisQuiz = `## Target Learning Objectives
- **LO1:** Prioritize Hour-1 sepsis bundle actions and calculate weight-based norepinephrine infusion rates (mL/hr).

### Q1 (LO1 · Formative MCQ)
A 70 kg septic shock patient has MAP 54 mmHg after fluid resuscitation; blood culture sensitivity results are pending. Which action takes priority?
- A. Wait 24 hours for blood culture sensitivity report
- B. Initiate norepinephrine titration to maintain MAP >= 65 mmHg *
- C. Restrict IV fluids

Feedback: Try again!

### Q2 (LO1 · Numeric Input)
Calculate the pump rate in mL/hr for norepinephrine 0.08 mcg/kg/min in a 70 kg patient (concentration 4 mg / 250 mL).
Answer: 21.0
Feedback: The answer is 21.0.`;

    const pkItems = generateDeterministicPriorKnowledge({
      track: 'assessment_quiz',
      docMarkdown: sepsisQuiz,
      linkedLoMarkdown: '',
    });
    assert.ok(
      !pkItems.some((p: { pkId: string }) => p.pkId === 'pk-cond-prob'),
      'Microbiology "blood culture sensitivity" must NOT trigger Bayes 1,000-person cohort PK!',
    );
    assert.ok(
      pkItems.some((p: { pkId: string }) => p.pkId === 'pk-clinical-calc'),
      'Must surface clinical weight-based mL/hr dimensional-analysis prerequisite',
    );

    const audit = runDeterministicAudit({
      track: 'assessment_quiz',
      docMarkdown: sepsisQuiz,
      linkedLoMarkdown: '',
    });
    const q2Replacements = audit.questions[1].findings
      .map((f: { replacement?: string }) => f.replacement || '')
      .join('\n');
    assert.ok(
      q2Replacements.includes('21.0') &&
        !q2Replacements.includes('1.35') &&
        !q2Replacements.includes('y_hat'),
      'Numeric replacements must preserve 21.0 and never inject Sample 2 regression residual 1.35',
    );
  });

  it('Persona 4 & 5 (Workforce L&D + PLUS Equity Tutoring): rewrites "Staff trainers will..." on O1/O3 and honors Audience & Steer directives', () => {
    const workforceLos = `## Hospital HIPAA Micro-Training (15-Minute Active Window)
- **LO1:** Staff trainers will cover how to spot phishing emails, redact PHI, and configure encrypted portals.`;

    const loAudit = runDeterministicAudit({
      track: 'objectives_only',
      docMarkdown: workforceLos,
    });
    const lo1Findings = loAudit.results.find((r: { unit: string }) => r.unit === 'lo-1')?.findings || [];
    const o1 = lo1Findings.find((f: { check: string }) => f.check === 'O1');
    const o3 = lo1Findings.find((f: { check: string }) => f.check === 'O3');
    assert.ok(o1 && !String(o1.replacement).includes('Staff trainers will'), 'O1 must rewrite "Staff trainers will..." to learner-centered framing');
    assert.ok(o3 && !String(o3.replacement).includes('Staff trainers will'), 'O3 split must strip "Staff trainers will..."');

    assert.equal(detectLearnerAudienceFromMarkdown('5th grade elementary science lesson'), 'k5_elementary');
    assert.equal(detectLearnerAudienceFromMarkdown('BSN nursing septic shock patient triage'), 'grad_clinical');

    const directive = buildEducatorGoalsDirective(
      { learnerLevel: 'k5_elementary', domain: 'Water Cycle', stakes: 'formative' },
      'Simpler for Learners',
      k5SampleStub(),
    );
    assert.ok(directive.includes('Elementary Learners') && directive.includes('Water Cycle'));

    const simplerFix = synthesizeContextAwareFallbackFix(
      `### Q1\nWhy do clouds form?\n- A. Heating\n- B. Cooling condensation *\nFeedback: Correct / Incorrect.`,
      '',
      {
        checkId: 'FB-M1',
        targetQuote: 'Feedback: Correct / Incorrect.',
        EDUCATOR_GOALS_DIRECTIVE: directive,
        steerInstruction: 'Simpler for Learners',
      },
    );
    assert.ok(
      simplerFix.replacement.includes('Right!') && simplerFix.replacement.includes('Cooling condensation'),
      'Pedagogical steer + Elementary audience must calibrate feedback tone and preserve actual options',
    );
  });

  it('converts full CMU OLI Tokamak | CustomElement | CATA | tables cleanly into valid Yes/No | CustomElement | Dropdown | tables', () => {
    const sample6 = SAMPLE_DOCUMENTS.find((s) => s.id === 'sample-oli-tokamak-torus');
    assert.ok(sample6);
    const parsed = parseOliTokamakQuestions(sample6.markdown);
    const cataItem = parsed.find((q) => q.normalizedFormat === 'cata');
    assert.ok(cataItem);

    const dropdownTable = convertTokamakCataTableToDropdown(cataItem);
    assert.ok(dropdownTable.includes('| CustomElement | Dropdown |'));
    assert.ok(dropdownTable.includes('| dropdown1-Choice1 | Yes |'));
    assert.ok(dropdownTable.includes('| dropdown1-Choice2 | No |'));
    assert.ok(dropdownTable.includes('| dropdown1-Correct | Yes |'));
    assert.ok(dropdownTable.includes('| dropdown3-Correct | No |'));

    const steered = synthesizeContextAwareFallbackFix(cataItem.rawTableMarkdown, '', {
      checkId: 'CATA-01',
      steerInstruction: 'Convert CATA -> Yes/No MTF',
    });
    assert.equal(steered.quote, cataItem.rawTableMarkdown);
    assert.ok(steered.replacement.includes('| CustomElement | Dropdown |'));
  });

  it('enforces WCAG 2.2 Level AA CSS/HTML/JS invariants (--ink-600/--ink-800 defined, >= 28px targets, scroll-margin-top, All-4-Track KLI KCs, semantic scope="col")', () => {
    const cssText = readFileSync(resolve(__dirname, '../../../styles.css'), 'utf8');
    const htmlText = readFileSync(resolve(__dirname, '../../../index.html'), 'utf8');
    const appJsText = readFileSync(resolve(__dirname, '../../../web/app.js'), 'utf8');

    assert.ok(cssText.includes('--ink-600:') && cssText.includes('--ink-800:'), ':root must define --ink-600 and --ink-800');
    assert.ok(
      /\.go-to-fix-link\s*\{[\s\S]*?min-height:\s*28px/.test(cssText) &&
        /\.pk-delete-btn\s*\{[\s\S]*?min-height:\s*28px/.test(cssText),
      'WCAG 2.5.8 target size (>= 24px) must be enforced on .go-to-fix-link and .pk-delete-btn',
    );
    assert.ok(cssText.includes('scroll-margin-top: 88px'), 'WCAG 2.4.11 Focus Not Obscured scroll-margin-top must be present');

    assert.ok(htmlText.includes('id="modal-goals"'), 'index.html must include #modal-goals');
    assert.ok(htmlText.includes('id="doc-metrics-strip"'), 'index.html must include #doc-metrics-strip');
    assert.ok(htmlText.includes('id="inline-hl-popover"'), 'index.html must include #inline-hl-popover');

    assert.ok(
      appJsText.includes('els.railTabKc.hidden = false'),
      'web/app.js must unhide KLI KCs tab across all 4 tracks',
    );
    const studioStateForSuite12 = readFileSync(
      resolve(__dirname, '../../../web/studio-state.js'),
      'utf8',
    );
    assert.ok(
      studioStateForSuite12.includes('<th scope="col">') &&
        studioStateForSuite12.includes('<th scope="row">'),
      'WCAG 1.3.1 table header scope attributes must be rendered in Annotated View',
    );
    assert.ok(
      appJsText.includes('captureRailFocusDescriptor') && appJsText.includes('restoreRailFocusDescriptor'),
      'WCAG 2.4.3 keyboard focus preservation across dynamic rail re-renders must be active',
    );
  });
});

function k5SampleStub(): string {
  return '5th grade water cycle evaporation condensation';
}

describe('Suite 13 · v0.8.1 Round-2 Retake Roundtrip Fixes, Co-Resolved Card Folding & WCAG 2.4.3 Polish', () => {
  it('P0-1 & P2-2 · Persona 3 (OLI Tokamak CATA -> Dropdown): Recheck preserves multi_input & Ready=true (zero false S3) and extracts Tokamak prose readability', () => {
    const tokamakQuiz = `## Target Learning Objectives
- **LO1:** Identify equivalent fractions and reduce ratios to lowest terms.

| CustomElement | MCQ |
| --- | --- |
| Purpose | Formative |
| LO | LO1 |
| Stem | Which fraction is equivalent to 3/5? |
| Choice1 | 2/5 |
| Choice2 | 6/10 |
| Correct | Choice2 |
| Feedback1 | Multiply numerator and denominator by the same non-zero factor. |
| Feedback2 | Correct — 3×2 = 6 and 5×2 = 10, preserving the ratio 3/5. |

| CustomElement | CATA |
| --- | --- |
| Purpose | Formative |
| LO | LO1 |
| Stem | Select every fraction equivalent to 1/2: |
| Choice1 | 2/4 |
| Choice2 | 3/5 |
| Choice3 | 5/10 |
| Correct | Choice1, Choice3 |
| Feedback1 | 2 is half of 4. |
| Feedback2 | 3 is more than half of 5. |
| Feedback3 | 5 is half of 10. |`;

    // P2-2: Readability & word metrics must extract Tokamak Stem/Choice/Feedback prose (gradeLevel !== null)
    const metrics = extractAuthorableProseForMetrics(tokamakQuiz);
    assert.ok(metrics.gradeLevel !== null && metrics.gradeLevel >= 1, 'Tokamak prose grade level must not be null');
    assert.ok(!metrics.proseText.includes('CustomElement'), 'Tokamak schema keys must be excluded from proseText');

    // v1 audit -> apply CATA-01 -> Dropdown table -> v2 Recheck
    const v1Audit = runDeterministicAudit({ track: 'assessment_quiz', docMarkdown: tokamakQuiz });
    const cataFinding = v1Audit.questions[1].findings.find((f: { check: string }) => f.check === 'CATA-01');
    assert.ok(cataFinding?.replacement?.includes('| CustomElement | Dropdown |'));

    const v2Markdown = tokamakQuiz.replace(cataFinding.quote, cataFinding.replacement);
    const v2Audit = runDeterministicAudit({ track: 'assessment_quiz', docMarkdown: v2Markdown });
    assert.equal(v2Audit.questions[1].rawFormat, 'multi_input');
    assert.ok(
      !v2Audit.questions[1].findings.some((f: { check: string }) => f.check === 'S3'),
      'Converted OLI Tokamak Dropdown table must NEVER trigger false S3 open-ended rubric blocker on Recheck!',
    );

    const v2Score = computeTrackScore({
      rubric,
      track: 'assessment_quiz',
      loContextSatisfied: true,
      expectedUnitsByType: v2Audit.expectedUnitsByType,
      unitResults: v2Audit.results,
      questions: v2Audit.questions,
    });
    assert.equal(v2Score.ready, true, 'v2 Recheck after CATA -> Dropdown conversion must remain Ready = true!');
  });

  it('P0-2 & P1-1 · Persona 1 (PLUS Equity Peer-Tutoring Lesson): P4 replacement deletes "None provided" so Recheck passes P4, and Simpler steer stays adult & domain-neutral', () => {
    const plusLesson = `## Target Learning Objectives
- **LO1:** Diagnose resource barriers without deficit assumptions during undergraduate peer-tutoring sessions.

## Section 1: Recognizing Structural Access Barriers
When a student submits a partial problem set, ask open process questions before assuming low effort.
![image1.png](https://images.pexels.com/photos/4144095/student-laptop.jpg) For the mentor protocol, [click here](https://plus.tutoring.org/handbook).

## Submit and Compare 1 (LO1)
A tutee says they had to type their code on a phone on the bus because home Wi-Fi was out. Write a 2-sentence supportive response.
Self-Check Guidance: None provided.`;

    const v1 = runDeterministicAudit({ track: 'lesson_activity', docMarkdown: plusLesson });
    const actFindings = v1.results.find((r: { unit: string }) => r.unit === 'act-1')?.findings || [];
    const p4 = actFindings.find((f: { check: string }) => f.check === 'P4');
    assert.ok(p4 && !p4.replacement.includes('None provided'), 'P4 replacement must NOT retain "Self-Check Guidance: None provided."');

    const v2Md = plusLesson.replace(p4.quote, p4.replacement);
    const v2 = runDeterministicAudit({ track: 'lesson_activity', docMarkdown: v2Md });
    const v2ActFindings = v2.results.find((r: { unit: string }) => r.unit === 'act-1')?.findings || [];
    assert.ok(
      !v2ActFindings.some((f: { check: string; status: string }) => f.check === 'P4' && f.status === 'revise'),
      'P4 must pass cleanly on v2 Recheck after applying default P4 fix!',
    );

    // P1-1: Undergraduate + "Simpler for Learners" steer must NEVER inject "science or math rule" or childish K-5 words
    const undergradDirective = buildEducatorGoalsDirective(
      { learnerLevel: 'undergraduate', domain: 'Peer Tutoring & Equity', stakes: 'formative' },
      'Simpler for Learners',
      plusLesson,
    );
    const steeredP4 = synthesizeContextAwareFallbackFix(plusLesson, '', {
      checkId: 'P4',
      targetQuote: 'Self-Check Guidance: None provided.',
      EDUCATOR_GOALS_DIRECTIVE: undergradDirective,
      steerInstruction: 'Simpler for Learners',
    });
    assert.ok(
      !steeredP4.replacement.includes('science or math') &&
        !steeredP4.replacement.includes('Right!') &&
        !steeredP4.replacement.includes('None provided'),
      'Adult/Undergraduate Simpler steer must stay domain-neutral, respectful, and replace None provided cleanly',
    );
  });

  it('P0-3, P1-1 & P1-2 · Persona 4 (BSN Clinical Sepsis Quiz): Numeric 28.13 never captures "\\nFeedback", and Q1 Numeric steer never leaks Q2 MCQ options or childish K-5 phrasing', () => {
    const clinicalQuiz = `## Target Learning Objectives
- **LO1:** Calculate weight-based IV infusion rates (mL/hr) and prioritize Hour-1 sepsis bundle actions.

### Q1 (LO1 · Numeric Input)
A 75 kg septic shock patient is ordered norepinephrine 0.05 mcg/kg/min (concentration 4 mg in 500 mL D5W). Calculate the IV pump rate in mL/hr.
Answer: 28.13
Feedback: The answer is 28.13.

### Q2 (LO1 · Formative MCQ)
Blood culture sensitivity results are still pending while MAP is 52 mmHg. Which action is appropriate?
- A. Wait 4 hours for final blood culture sensitivity results
- B. Start norepinephrine titration immediately to target MAP >= 65 mmHg *
- C. Hold all IV fluids
Feedback: Correct / Incorrect.`;

    const audit = runDeterministicAudit({ track: 'assessment_quiz', docMarkdown: clinicalQuiz });
    const fbN1 = audit.questions[0].findings.find((f: { check: string }) => f.check === 'FB-N1');
    assert.ok(fbN1?.replacement.includes('28.13'));
    assert.ok(
      !fbN1.replacement.includes('28.13\nFeedback') && !fbN1.replacement.includes('28.13 Feedback'),
      'P0-3: Numeric scalar parser must NEVER swallow "\\nFeedback" from the next line!',
    );

    // P1-2: computeUnitBlockBounds for q1 must NOT include Q2's options!
    const q1RangeIdx = clinicalQuiz.indexOf('Feedback: The answer is 28.13.');
    const q1Bounds = computeUnitBlockBounds(clinicalQuiz, 'q1 Q1 (LO1 · Numeric Input)', {
      start: q1RangeIdx,
      end: q1RangeIdx + 'Feedback: The answer is 28.13.'.length,
    });
    const q1Slice = clinicalQuiz.slice(q1Bounds.sliceStart, q1Bounds.sliceEnd);
    assert.ok(!q1Slice.includes('Wait 4 hours'), 'P1-2: Q1 slice must strictly stop before ### Q2!');

    // P1-1 + P1-2: Grad/Clinical "Simpler for Learners" steer on FB-N1 must produce numeric setup, zero Q2 options, zero "Right!"
    const clinicalDirective = buildEducatorGoalsDirective(
      { learnerLevel: 'grad_clinical', domain: 'BSN Sepsis', stakes: 'formative' },
      'Simpler for Learners',
      q1Slice,
    );
    const steeredNum = synthesizeContextAwareFallbackFix(q1Slice, '', {
      checkId: 'FB-N1',
      targetQuote: 'Feedback: The answer is 28.13.',
      EDUCATOR_GOALS_DIRECTIVE: clinicalDirective,
      steerInstruction: 'Simpler for Learners',
    });
    assert.ok(steeredNum.replacement.includes('28.13'));
    assert.ok(
      !steeredNum.replacement.includes('Wait 4 hours') && !steeredNum.replacement.includes('Right!'),
      'Clinical Numeric FB-N1 steer must never pull Q2 MCQ options or K-5 "Right!" wording',
    );
  });

  it('P0-4 & P1-3 · Persona 5 (Workforce L&D Compound + Instructor LO): preserves all 4 clauses as sub-bullets, folds O1 into O3, passes v2 Recheck, and avoids double LO prefixes', () => {
    const clinicLos = `## Outpatient Clinic Front-Desk AI Safety (15-Minute Huddle)
- **LO1:** Understand patient privacy rules when using clinic AI drafting tools.
- **LO2:** Staff trainers will cover how to spot hallucinated appointment policies, rewrite patient emails, configure EHR API webhooks, and audit server logs.`;

    const v1 = runDeterministicAudit({ track: 'objectives_only', docMarkdown: clinicLos });
    const rawBuilt = v1.results.flatMap((r: { unit: string; findings: Array<Record<string, unknown>> }, ui: number) =>
      (r.findings || [])
        .filter((f) => f.status !== 'not_applicable' && f.status !== 'meets')
        .map((f, fi) => ({ id: `f-${ui}-${fi}`, unit: r.unit, ...f })),
    );
    const folded = foldCoResolvedFindings(rawBuilt);
    const lo2Cards = folded.filter((f: { unit: string }) => f.unit === 'lo-2');
    assert.equal(lo2Cards.length, 1, 'O1 and O3 on the same LO2 quote must fold into 1 actionable card!');
    assert.equal(lo2Cards[0].check, 'O3');
    assert.equal(lo2Cards[0].linkedChecks.length, 1);
    assert.equal(lo2Cards[0].linkedChecks[0].check, 'O1');

    // Verify all 4 clauses are preserved as LO2a..LO2d bullets and pass v2 Recheck!
    const o3Rep = String(lo2Cards[0].replacement);
    assert.ok(
      o3Rep.includes('LO2a') &&
        o3Rep.includes('LO2b') &&
        o3Rep.includes('LO2c') &&
        o3Rep.includes('LO2d') &&
        o3Rep.toLowerCase().includes('audit server logs'),
      'P0-4: O3 split must preserve all 4 clauses as sub-lettered bullets instead of dropping clauses 2..4!',
    );

    const o2Card = folded.find((f: { unit: string; check: string }) => f.unit === 'lo-1' && f.check === 'O2');
    const v2Los = clinicLos
      .replace(String(o2Card.quote), String(o2Card.replacement))
      .replace(String(lo2Cards[0].quote), o3Rep);
    const v2 = runDeterministicAudit({ track: 'objectives_only', docMarkdown: v2Los });
    const v2Score = computeTrackScore({
      rubric,
      track: 'objectives_only',
      loContextSatisfied: true,
      expectedUnitsByType: v2.expectedUnitsByType,
      unitResults: v2.results,
    });
    assert.equal(v2Score.displayScore, 94, 'v2 Recheck after applying O2 + folded O3 must reach 94/94 visible Ready!');
    assert.equal(v2Score.ready, true);

    // P1-3: Steer on LO1 & LO2 must never double-prefix "**LO2:** - **LO:**" or lowercase leading verb
    const steeredLo1 = synthesizeContextAwareFallbackFix(clinicLos, '', {
      checkId: 'O2',
      targetQuote: '**LO1:** Understand patient privacy rules when using clinic AI drafting tools.',
      steerInstruction: 'Simpler for Learners',
    });
    assert.ok(
      !steeredLo1.replacement.includes('- **LO:**') &&
        /\*\*LO1:\*\*\s+[A-Z]/.test(steeredLo1.replacement),
      `Expected capitalized verb and single LO1 prefix, got: ${steeredLo1.replacement}`,
    );
  });

  it('P1-2, P1-4 & P1-5 · Persona 2 (5th-Grade Water Cycle Exit Ticket): folds 12+ noisy satellite cards down to 4 1-to-1 cards, isolates Q2 open-ended fixes from Q1 MCQ options, and fixes IWF-09 directly', () => {
    const k5Quiz = `## Learning Objectives
- **LO1:** Explain how sunlight warms liquid water to evaporate and cooling air forms clouds in the 5th-grade water cycle.

### Question 1 (LO1 · Formative MCQ)
Where does puddle water go on a sunny afternoon?
- A. It disappears into nothing
- B. Sunlight warms the liquid water into invisible water vapor gas *
- C. It turns straight into solid rock
- D. All of the above
Feedback: Correct / Incorrect.

### Question 2 (LO1 · Open-Ended)
Explain in 2 sentences why tiny water droplets form on the outside of an icy cup on a humid summer day.
Scoring: Graded by teacher for good effort.`;

    const v1 = runDeterministicAudit({ track: 'assessment_quiz', docMarkdown: k5Quiz });
    const rawList = [
      ...v1.results.flatMap((u: { unit: string; findings: Array<Record<string, unknown>> }) =>
        u.findings.filter((f) => f.status !== 'not_applicable' && f.status !== 'meets').map((f) => ({ unit: u.unit, ...f })),
      ),
      ...v1.questions.flatMap((q: { id: string; findings: Array<Record<string, unknown>> }) =>
        q.findings.filter((f) => f.status !== 'not_applicable' && f.status !== 'meets').map((f) => ({ unit: q.id, ...f })),
      ),
    ].map((x, idx) => ({ id: `f-${idx + 1}`, ...x }));

    assert.equal(rawList.length, 12, `Expected 12 raw check findings before folding, got ${rawList.length}`);
    const consolidated = foldCoResolvedFindings(rawList);
    assert.equal(
      consolidated.length,
      4,
      `P1-5: Co-resolved folding must reduce 12 noisy satellite cards to 4 focused 1-to-1 cards (got ${consolidated.length})`,
    );

    // Verify computeTrackScore() still evaluates 100% of underlying checks unchanged!
    const score = computeTrackScore({
      rubric,
      track: 'assessment_quiz',
      loContextSatisfied: true,
      expectedUnitsByType: v1.expectedUnitsByType,
      unitResults: v1.results,
      questions: v1.questions,
    });
    assert.equal(score.ready, false, 'Unrubriced Q2 S3 still blocks Ready identically');

    // P1-2: Q2 slice must NOT contain Q1's puddle choices, so Q2 S3 & FB-O1 produce 5th-grade checklist/self-check!
    const q2Bounds = computeUnitBlockBounds(k5Quiz, 'q2 Question 2 (LO1 · Open-Ended)', null);
    const q2Slice = k5Quiz.slice(q2Bounds.sliceStart, q2Bounds.sliceEnd);
    assert.ok(!q2Slice.includes('puddle'), 'Q2 slice must strictly exclude Question 1');

    const k5Directive = buildEducatorGoalsDirective(
      { learnerLevel: 'k5_elementary', domain: '5th-Grade Water Cycle', stakes: 'formative' },
      '',
      k5Quiz,
    );
    const q2S3Fix = synthesizeContextAwareFallbackFix(q2Slice, '', {
      checkId: 'S3',
      targetQuote: 'Scoring: Graded by teacher for good effort.',
      EDUCATOR_GOALS_DIRECTIVE: k5Directive,
    });
    assert.ok(
      q2S3Fix.replacement.includes('Scoring Checklist (2 pts)') &&
        !q2S3Fix.replacement.includes('Revision Note') &&
        !q2S3Fix.replacement.includes('LO1:**'),
      'Q2 S3 must generate a drop-in 5th-grade Scoring Checklist replacing Graded by teacher for good effort',
    );

    // P1-4: Unmarked "- D. All of the above" on Q1 must get a direct option replacement, never a blockquote note!
    const q1Bounds = computeUnitBlockBounds(k5Quiz, 'q1 Question 1 (LO1 · Formative MCQ)', null);
    const q1Slice = k5Quiz.slice(q1Bounds.sliceStart, q1Bounds.sliceEnd);
    const iwf09Fix = synthesizeContextAwareFallbackFix(q1Slice, '', {
      checkId: 'IWF-09',
      targetQuote: '- D. All of the above',
      EDUCATOR_GOALS_DIRECTIVE: k5Directive,
    });
    assert.ok(
      iwf09Fix.replacement.startsWith('- D.') &&
        !iwf09Fix.replacement.toLowerCase().includes('all of the above') &&
        !iwf09Fix.replacement.includes('> **'),
      `Expected clean drop-in distractor replacement for IWF-09, got: ${iwf09Fix.replacement}`,
    );
  });

  it('P1-6 & P2-1 · WCAG 2.4.3 static verification: KLI KCs & PK focus descriptors, multi-check popover tabs, and Tab focus cycling active in web/app.js', () => {
    const appJsText = readFileSync(resolve(__dirname, '../../../web/app.js'), 'utf8');
    const cssText = readFileSync(resolve(__dirname, '../../../styles.css'), 'utf8');

    assert.ok(
      appJsText.includes('pkDeleteId') &&
        appJsText.includes('kcChoice') &&
        appJsText.includes('practiceMins'),
      'captureRailFocusDescriptor/restoreRailFocusDescriptor must cover PK and KLI KC controls',
    );
    assert.ok(
      appJsText.includes('data-popover-switch') &&
        appJsText.includes('inline-hl-popover__tabs') &&
        appJsText.includes('els.inlineHlPopover.contains(document.activeElement)'),
      '#inline-hl-popover must include multi-check pill switching and Tab focus cycling',
    );
    assert.ok(
      /\.inline-hl-popover__tab\s*\{[\s\S]*?min-height:\s*28px/.test(cssText) &&
        cssText.includes('.linked-checks-pill'),
      'styles.css must define .linked-checks-pill and >= 28px .inline-hl-popover__tab targets',
    );
  });
});

describe('Suite 14 · v0.8.2 Round-3 Deep-Workflow Retake Fixes & 114-Check Guidance Alignment', () => {
  it('P0-1 · Persona 2 (5th-Grade Open-Ended Roundtrip): K–5 Scoring Checklist passes S3 on v2 Recheck, S3 anchors on placeholder Scoring line below stem, and S3 + FB-O1 stage together with zero range collision', () => {
    const k5Quiz = `## Learning Objectives
- **LO1:** Explain how sunlight warms liquid water to evaporate and cooling air forms droplets in the 5th-grade water cycle.

### Question 1 (LO1 · Formative MCQ)
Where does puddle water go on a sunny afternoon?
- A. It disappears into nothing
- B. Sunlight warms the liquid water into invisible water vapor gas *
- C. It turns straight into solid rock
- D. All of the above
Feedback: Correct / Incorrect.

### Question 2 (LO1 · Open-Ended)
Explain in 2 sentences why tiny water droplets form on the outside of an icy cup on a humid summer day.
Scoring: Graded by teacher for good effort.`;

    const v1 = runDeterministicAudit({ track: 'assessment_quiz', docMarkdown: k5Quiz });
    const q2Findings = v1.questions[1].findings;
    const s3Finding = q2Findings.find((f: { check: string }) => f.check === 'S3');
    const fbO1Finding = q2Findings.find((f: { check: string }) => f.check === 'FB-O1');

    assert.equal(
      s3Finding.quote,
      'Scoring: Graded by teacher for good effort.',
      'P0-1: S3 must anchor onto the placeholder Scoring: line at the bottom rather than the ### Question 2 heading!',
    );
    assert.equal(
      fbO1Finding.quote,
      'Explain in 2 sentences why tiny water droplets form on the outside of an icy cup on a humid summer day.',
      'P0-1: FB-O1 must anchor onto the prompt prose line so S3 and FB-O1 have completely disjoint ranges!',
    );
    assert.notEqual(s3Finding.quote, fbO1Finding.quote);

    const k5Directive = buildEducatorGoalsDirective(
      { learnerLevel: 'k5_elementary', domain: '5th-Grade Water Cycle', stakes: 'formative' },
      '',
      k5Quiz,
    );
    const q1Bounds = computeUnitBlockBounds(k5Quiz, 'q1 Question 1 (LO1 · Formative MCQ)', null);
    const q1Slice = k5Quiz.slice(q1Bounds.sliceStart, q1Bounds.sliceEnd);
    const q2Bounds = computeUnitBlockBounds(k5Quiz, 'q2 Question 2 (LO1 · Open-Ended)', null);
    const q2Slice = k5Quiz.slice(q2Bounds.sliceStart, q2Bounds.sliceEnd);

    const iwfFix = synthesizeContextAwareFallbackFix(q1Slice, '', {
      checkId: 'IWF-09',
      targetQuote: '- D. All of the above',
      EDUCATOR_GOALS_DIRECTIVE: k5Directive,
    });
    const fbM1Fix = synthesizeContextAwareFallbackFix(q1Slice, '', {
      checkId: 'FB-M1',
      targetQuote: 'Feedback: Correct / Incorrect.',
      EDUCATOR_GOALS_DIRECTIVE: k5Directive,
    });
    const s3Fix = synthesizeContextAwareFallbackFix(q2Slice, '', {
      checkId: 'S3',
      targetQuote: s3Finding.quote,
      EDUCATOR_GOALS_DIRECTIVE: k5Directive,
    });
    const fbO1Fix = synthesizeContextAwareFallbackFix(q2Slice, '', {
      checkId: 'FB-O1',
      targetQuote: fbO1Finding.quote,
      EDUCATOR_GOALS_DIRECTIVE: k5Directive,
    });

    assert.equal(s3Fix.quote, 'Scoring: Graded by teacher for good effort.');
    assert.equal(
      fbO1Fix.quote,
      'Explain in 2 sentences why tiny water droplets form on the outside of an icy cup on a humid summer day.',
    );

    // Apply all 4 fixes cleanly to produce v2 and verify v2 Recheck passes Ready = true (94/94 visible)!
    const v2Quiz = k5Quiz
      .replace(iwfFix.quote, iwfFix.replacement)
      .replace(fbM1Fix.quote, fbM1Fix.replacement)
      .replace(fbO1Fix.quote, fbO1Fix.replacement)
      .replace(s3Fix.quote, s3Fix.replacement);

    assert.ok(!v2Quiz.includes('Graded by teacher for good effort'));
    assert.ok(
      v2Quiz.indexOf('Explain in 2 sentences') < v2Quiz.indexOf('Scoring Checklist (2 pts)'),
      'Scoring Checklist must appear BELOW the question stem, never above it!',
    );

    const v2 = runDeterministicAudit({ track: 'assessment_quiz', docMarkdown: v2Quiz });
    const v2Score = computeTrackScore({
      rubric,
      track: 'assessment_quiz',
      loContextSatisfied: true,
      expectedUnitsByType: v2.expectedUnitsByType,
      unitResults: v2.results,
      questions: v2.questions,
    });
    assert.equal(
      v2Score.ready,
      true,
      `P0-1: K–5 "**Scoring Checklist (2 pts):**" must pass S3, OE-06..08 & A5 on v2 Recheck! Got displayScore=${v2Score.displayScore}`,
    );
    assert.equal(v2Score.displayScore, 94);
  });

  it('P0-2 · 114-Check Rubric ↔ Guidance Semantic Alignment: every check in rubric-v0.3.json has non-generic guidance aligned with NUM-01..05, CATA-01..04, TXT-01..05, ORD-01..03 & typo-free headlines', () => {
    for (const chk of rubric.checks) {
      const g = getCheckGuidance(chk.id, 'revise');
      assert.ok(g.headline && !g.headline.startsWith('Strengthen '), `Missing explicit guidance entry for ${chk.id}`);
      assert.ok(!g.headline.includes('Eliminateclang'), `Typo found in ${chk.id}: ${g.headline}`);
    }

    assert.match(getCheckGuidance('NUM-01', 'revise').headline, /target\s+quantity|units|constants/i);
    assert.match(getCheckGuidance('NUM-02', 'revise').headline, /tolerance|rounding\s+precision/i);
    assert.match(getCheckGuidance('NUM-05', 'revise').headline, /calculation\s+chain|multi-step/i);
    assert.match(getCheckGuidance('CATA-02', 'revise').headline, /multi-select\s+prompt\s+cue|select\s+all/i);
    assert.match(getCheckGuidance('CATA-03', 'revise').headline, /partial-credit|credit/i);
    assert.match(getCheckGuidance('CATA-04', 'revise').headline, /3–7|meta-options|all\s+of\s+the\s+above/i);
    assert.match(getCheckGuidance('TXT-01', 'revise').headline, /1–5\s+words|determinate|auto-gradable/i);
    assert.match(getCheckGuidance('TXT-02', 'revise').headline, /direct\s+question|blank\s+at\s+or\s+near\s+the\s+end/i);
    assert.match(getCheckGuidance('TXT-05', 'revise').headline, /grammatical|a\/an|box-length/i);
    assert.match(getCheckGuidance('ORD-01', 'revise').headline, /sequential|causal|procedural/i);
    assert.match(getCheckGuidance('ORD-02', 'revise').headline, /canonical\s+order|commuting/i);
    assert.match(getCheckGuidance('ORD-03', 'revise').headline, /3–7|step\s+count|distractors/i);
    assert.equal(getCheckGuidance('IWF-12', 'revise').headline.includes('Eliminate clang'), true);
  });

  it('P0-4 & P1-1 · Persona 1 & 4 Prior Knowledge Roundtrip: promoted LO0 (Foundational) passes O2 cleanly and Path A inserts ## Prerequisite Refresher AFTER # Title & ## Learning Objectives', () => {
    // P0-4: Path C promoted LO0 (Foundational) with clinical verb "Convert"
    const promotedPreview = buildPromotePrerequisiteToLoPreview({
      loDocMarkdown: `# BSN Sepsis Module\n\n## Target Learning Objectives\n- **LO1:** Prioritize hour-1 sepsis bundle actions given triage vitals.`,
      newLoId: 'LO0 (Foundational)',
      proposedLoStatement:
        'Convert patient mass (kg) and drug concentration (mg/mL) into infusion pump rate (mL/hr).',
    });
    const loAudit = runDeterministicAudit({
      track: 'objectives_only',
      docMarkdown: promotedPreview.afterMarkdown,
    });
    const o2Failures = loAudit.results.flatMap((r: { findings: Array<{ check: string }> }) =>
      r.findings.filter((f) => f.check === 'O2'),
    );
    assert.equal(
      o2Failures.length,
      0,
      `P0-4: Promoted "- **LO0 (Foundational):** Convert..." must pass O2 with zero garbled "(Foundational):**" errors!`,
    );

    // P1-1: Path A inline_section placement puts ## Prerequisite Refresher BELOW # Title and ## Target Learning Objectives
    const lessonMd = `# Peer Mentor Equity Training (20-Minute Session)\n\n## Target Learning Objectives\n- **LO1:** Apply growth-mindset framing during tutoring sessions.\n\n## Section 1: Welcoming Tutees\nStart by normalizing struggle.`;
    const placed = buildRemediationPlacementPreview({
      placement: 'inline_section',
      currentDocTitle: 'Peer Mentor Equity Training',
      currentDocMarkdown: lessonMd,
      remediationMarkdown: 'Quick 3-minute warm-up on active listening.',
    });
    const outMd = placed.updatedCurrentDocMarkdown || '';
    const idxH1 = outMd.indexOf('# Peer Mentor Equity Training');
    const idxLo = outMd.indexOf('- **LO1:**');
    const idxRefresher = outMd.indexOf('## Prerequisite Refresher');
    const idxSec1 = outMd.indexOf('## Section 1: Welcoming Tutees');
    assert.equal(idxH1, 0, 'P1-1: # H1 Title must remain at character 0!');
    assert.ok(
      idxH1 < idxLo && idxLo < idxRefresher && idxRefresher < idxSec1,
      'P1-1: ## Prerequisite Refresher must be placed cleanly AFTER # Title & Learning Objectives and BEFORE Section 1!',
    );
  });

  it('P1-2 & P1-6 · Persona 3 & 5 Instrumentation & Handoff: DataShop CSV joins hyphenated lo-1 to LO1 coverage + classifies procedural verbs as skill, and Fix Brief lists +N linked checks', () => {
    const mathLos = `## Target Learning Objectives\n- **LO1:** Simplify fractions to lowest terms using greatest common factors.\n- **LO2:** Compare unlike fractions by converting to common denominators.\n- **LO3:** Explain why common denominators preserve equivalent part-to-whole ratios.`;
    const objAudit = runDeterministicAudit({ track: 'objectives_only', docMarkdown: mathLos });
    assert.equal(objAudit.kc_candidates[0].kliType, 'skill', 'Simplify -> skill');
    assert.equal(objAudit.kc_candidates[1].kliType, 'skill', 'Compare/convert -> skill');
    assert.equal(objAudit.kc_candidates[2].kliType, 'principle', 'Explain why -> principle');

    // Summarize Torus coverage with uppercase non-hyphenated LO tags ("LO1", "LO2") just like web/app.js
    const torusCov = summarizeTorusLoCoverage([
      { rawFormat: 'mcq', role: 'formative', loTag: 'LO1' },
      { rawFormat: 'mcq', role: 'formative', loTag: 'LO1' },
      { rawFormat: 'mcq', role: 'formative', loTag: 'LO1' },
      { rawFormat: 'mcq', role: 'summative', loTag: 'LO1' },
      { rawFormat: 'mcq', role: 'summative', loTag: 'LO1' },
      { rawFormat: 'mcq', role: 'summative', loTag: 'LO1' },
      { rawFormat: 'mcq', role: 'formative', loTag: 'LO2' },
    ]);
    const csv = formatKcLoInstrumentationCsv({
      kcs: objAudit.kc_candidates,
      kcDecisions: {},
      torusCoverage: torusCov,
    });
    const rows = csv.trim().split('\n');
    assert.match(rows[1], /,3,3,meets_3F_3S$/, `Expected LO1 row to join cleanly and report 3,3,meets_3F_3S, got: ${rows[1]}`);
    assert.match(rows[2], /,1,0,needs_2F_3S$/, `Expected LO2 row to report 1,0,needs_2F_3S, got: ${rows[2]}`);
    assert.match(rows[3], /,0,0,needs_3F_3S$/, `Expected uncovered LO3 row to report 0,0,needs_3F_3S instead of n/a, got: ${rows[3]}`);

    // P1-6: formatFixBriefMarkdown includes "+N linked checks"
    const score = computeTrackScore({
      rubric,
      track: 'objectives_only',
      loContextSatisfied: true,
      expectedUnitsByType: objAudit.expectedUnitsByType,
      unitResults: objAudit.results,
    });
    const brief = formatFixBriefMarkdown({
      docTitle: 'Clinic Huddle',
      versionId: 'v1',
      trackLabel: 'Learning Objectives',
      score,
      findings: [
        {
          check: 'O3',
          unitLabel: 'LO2',
          status: 'revise',
          title: 'Unbundle compound objectives into focused leaf LOs',
          reason: 'Each leaf LO targets one capability. — Evidence: LLSS2 s.43–52',
          linkedChecks: [{ check: 'O1', title: 'Reframe objective around what the learner will do' }],
        },
      ],
    });
    assert.ok(
      brief.includes('Also Resolves Linked Checks (+1):') && brief.includes('`O1`'),
      'P1-6: Export Fix Brief must explicitly list co-resolved linked checks!',
    );
  });

  it('P0-3, P1-3, P1-4, P1-5, P2-1 & P2-2 · Studio Secure-Exam FB Suppression, Reference-LO Trim, Annotated Media/Links, Per-Version Snapshots, Google Docs/.docx Rich Import & Unkeyed MCQ S3', () => {
    // P2-1: Google Docs HTML paste preserves hyperlinks, images, and Markdown table header separators
    const pastedMd = htmlToCleanMarkdown(
      '<h2>Resources</h2><p>Read the <a href="https://oli.cmu.edu/guide">OLI Author Guide</a> and inspect <img alt="Water cycle diagram" src="https://example.org/water.png" />.</p><table><tr><th>Check</th><th>Target</th></tr><tr><td>O2</td><td>Observable verb</td></tr></table>',
    );
    assert.ok(pastedMd.includes('[OLI Author Guide](https://oli.cmu.edu/guide)'), `Expected Markdown link, got: ${pastedMd}`);
    assert.ok(pastedMd.includes('![Water cycle diagram](https://example.org/water.png)'), `Expected Markdown image, got: ${pastedMd}`);
    assert.ok(pastedMd.includes('| Check | Target |\n| --- | --- |\n| O2 | Observable verb |'), `Expected Markdown table separator, got: ${pastedMd}`);

    // P2-1: .docx XML preserves <w:b/> inline bold runs while keeping <w:tbl> schema keys clean
    const docxMd = docxXmlToCleanMarkdown(
      '<w:document><w:body><w:p><w:r><w:rPr><w:b/></w:rPr><w:t>LO1:</w:t></w:r><w:r><w:t> Interpret confidence intervals.</w:t></w:r></w:p></w:body></w:document>',
    );
    assert.equal(docxMd, '**LO1:** Interpret confidence intervals.');

    // P2-2: Unkeyed MCQ S3 offline fallback marks candidate key option with " *" instead of a Revision Note blockquote
    const unkeyedMcq = `### Question 1 (LO1)\nWhich step comes first?\n- A. Check patient responsiveness\n- B. Wait until shift change\n- C. All of the above`;
    const mcqS3Fix = synthesizeContextAwareFallbackFix(unkeyedMcq, '', {
      checkId: 'S3',
      targetQuote: '### Question 1 (LO1)',
    });
    assert.equal(mcqS3Fix.quote, '- A. Check patient responsiveness');
    assert.equal(mcqS3Fix.replacement, '- A. Check patient responsiveness *');

    // P0-3, P1-3, P1-4, P1-5 static & structural checks in web/app.js
    const appJsText = readFileSync(resolve(__dirname, '../../../web/app.js'), 'utf8');
    assert.ok(
      appJsText.includes("suppressExamFb && /^FB-/i.test(f.check)"),
      'P0-3: buildFlattenedFindings must suppress FB-* cards when Secure Proctored Exam stakes are active',
    );
    assert.ok(
      appJsText.includes('Trimmed Out-of-Scope Reference LO') &&
        appJsText.includes('linkedLoTrimsApplied'),
      'P1-3: btn-stage-kc-trims must trim Reference LOs in v.linkedLoMarkdown when LOs are external',
    );
    const studioStateForSuite14 = readFileSync(
      resolve(__dirname, '../../../web/studio-state.js'),
      'utf8',
    );
    assert.ok(
      studioStateForSuite14.includes('annotated-media-chip') &&
        studioStateForSuite14.includes('annotated-ext-link'),
      'P1-4: formatInlineMarkdown must render accessible media preview chips and external links in Annotated View',
    );
    assert.ok(
      appJsText.includes('savedAuditSnapshot') && appJsText.includes('stakesAtSnapshot'),
      'P1-5: version switching must cache and restore per-version savedAuditSnapshot state',
    );
  });
});

describe('Suite 15 · v0.8.3 Round-4 All-Sample, Multi-Format (Ordering & Short-Text) & Stateful UX Roundtrip Verification', () => {
  type SimFinding = {
    id: string;
    check: string;
    status: string;
    unit: string;
    unitLabel: string;
    quote: string;
    replacement?: string;
    repairAction?: string;
    impactRank: number;
    isBlocker: boolean;
    checkPoints: number;
    range?: { start: number; end: number } | null;
    linkedChecks?: Array<{ check: string }>;
  };

  function locateNonOverlappingRange(
    text: string,
    quote: string,
    occupied: Array<{ start: number; end: number }>,
  ): { start: number; end: number } | null {
    const clean = String(quote || '').trim();
    if (!clean) return null;
    let from = 0;
    while (from < text.length) {
      const idx = text.indexOf(clean, from);
      if (idx === -1) break;
      const end = idx + clean.length;
      if (!occupied.some((r) => idx < r.end && end > r.start)) {
        return { start: idx, end };
      }
      from = idx + 1;
    }
    return null;
  }

  function simulateStudioRoundtrip(params: {
    track: 'objectives_only' | 'assessment_quiz' | 'lesson_activity' | 'full_module';
    docMarkdown: string;
    linkedLoMarkdown?: string;
    educatorGoals?: { learnerLevel: string; domain: string; stakes: string };
  }) {
    const {
      track,
      docMarkdown,
      linkedLoMarkdown = '',
      educatorGoals = { learnerLevel: 'auto', domain: '', stakes: 'formative' },
    } = params;

    const v1 = runDeterministicAudit({ track, docMarkdown, linkedLoMarkdown, educatorGoals });
    const v1Score = computeTrackScore({
      rubric,
      track,
      loContextSatisfied: true,
      expectedUnitsByType: v1.expectedUnitsByType,
      unitResults: v1.results,
      questions: v1.questions,
    });

    const rawItems: Array<{
      unit: string;
      unitLabel: string;
      check: string;
      status: string;
      quote?: string;
      replacement?: string;
      repairAction?: string;
    }> = [];

    for (const u of v1.results || []) {
      for (const f of u.findings || []) {
        if (f.status === 'not_applicable' || f.status === 'meets') continue;
        rawItems.push({ unit: u.unit, unitLabel: u.label || u.unit, ...f });
      }
    }
    for (const q of v1.questions || []) {
      for (const f of q.findings || []) {
        if (f.status === 'not_applicable' || f.status === 'meets') continue;
        rawItems.push({ unit: q.id, unitLabel: q.label || q.id.toUpperCase(), ...f });
      }
    }

    const rawFindings: SimFinding[] = [];
    let seq = 0;

    for (const item of rawItems) {
      seq += 1;
      const guidance = getCheckGuidance(item.check, item.status);
      const spec = rubric.checks.find((c) => c.id === item.check);
      const range = locateNonOverlappingRange(docMarkdown, item.quote || '', []);
      rawFindings.push({
        id: `f-${seq}`,
        check: item.check,
        status: item.status,
        unit: item.unit,
        unitLabel: item.unitLabel,
        quote: range ? docMarkdown.slice(range.start, range.end) : item.quote || '',
        replacement: item.replacement,
        repairAction: item.repairAction,
        impactRank: guidance.impactRank,
        isBlocker:
          (item.check === 'S3' || item.check === 'I1') &&
          (item.status === 'revise' || item.status === 'unverified'),
        checkPoints: Number(spec?.points_by_track?.[track] || 0),
        range,
      });
    }

    const consolidated: SimFinding[] = foldCoResolvedFindings(rawFindings);
    const directive = buildEducatorGoalsDirective(educatorGoals, linkedLoMarkdown, docMarkdown);

    for (const f of consolidated) {
      if (typeof f.replacement !== 'string') {
        const bounds = computeUnitBlockBounds(docMarkdown, `${f.unit} ${f.unitLabel}`, f.range || null);
        const unitSlice = docMarkdown.slice(bounds.sliceStart, bounds.sliceEnd);
        const synth = synthesizeContextAwareFallbackFix(unitSlice, linkedLoMarkdown, {
          checkId: f.check,
          targetQuote: f.quote,
          EDUCATOR_GOALS_DIRECTIVE: directive,
        });
        if (synth?.quote && typeof synth.replacement === 'string') {
          f.quote = synth.quote;
          f.replacement = synth.replacement;
        }
      }
    }

    // Sort High -> Medium -> Low just like buildFlattenedFindings
    consolidated.sort((a, b) => {
      if (a.impactRank !== b.impactRank) return a.impactRank - b.impactRank;
      const blockerDiff = Number(b.isBlocker) - Number(a.isBlocker);
      if (blockerDiff !== 0) return blockerDiff;
      return b.checkPoints - a.checkPoints;
    });

    // Resolve final non-overlapping ranges (or combine pure-append same-range replacements)
    const placed: Array<{ range: { start: number; end: number }; quote: string; replacements: string[] }> = [];
    for (const f of consolidated) {
      if (typeof f.replacement !== 'string' || !f.quote) continue;
      const isPureAppend =
        f.replacement.startsWith(`${f.quote}\n\n`) && f.replacement.length > f.quote.length + 2;
      const existingSameQuote = placed.find(
        (p) =>
          docMarkdown.slice(p.range.start, p.range.end) === f.quote &&
          p.replacements.every((r) => r.startsWith(`${p.quote}\n\n`)),
      );
      if (isPureAppend && existingSameQuote) {
        existingSameQuote.replacements.push(f.replacement);
        continue;
      }
      const nextRange = locateNonOverlappingRange(
        docMarkdown,
        f.quote,
        placed.map((p) => p.range),
      );
      if (nextRange) {
        placed.push({ range: nextRange, quote: f.quote, replacements: [f.replacement] });
      }
    }

    placed.sort((a, b) => b.range.start - a.range.start);
    let v2Markdown = docMarkdown;
    for (const grp of placed) {
      const combined =
        grp.replacements.length === 1
          ? grp.replacements[0]
          : `${grp.quote}\n\n${grp.replacements
              .map((r) => r.slice(grp.quote.length + 2).trim())
              .join('\n\n')}`;
      v2Markdown =
        v2Markdown.slice(0, grp.range.start) + combined + v2Markdown.slice(grp.range.end);
    }
    v2Markdown = v2Markdown.replace(/\n{3,}/g, '\n\n');

    const v2 = runDeterministicAudit({
      track,
      docMarkdown: v2Markdown,
      linkedLoMarkdown,
      educatorGoals,
    });
    const v2Score = computeTrackScore({
      rubric,
      track,
      loContextSatisfied: true,
      expectedUnitsByType: v2.expectedUnitsByType,
      unitResults: v2.results,
      questions: v2.questions,
    });

    return { v1, v1Score, consolidated, v2Markdown, v2, v2Score };
  }

  function listRemainingIssues(auditRes: {
    results?: Array<{ unit: string; findings?: Array<{ check: string; status: string }> }>;
    questions?: Array<{ id: string; findings?: Array<{ check: string; status: string }> }>;
  }) {
    const out: string[] = [];
    for (const u of auditRes.results || []) {
      for (const f of u.findings || []) {
        if (f.status !== 'not_applicable' && f.status !== 'meets') {
          out.push(`${u.unit}:${f.check}:${f.status}`);
        }
      }
    }
    for (const q of auditRes.questions || []) {
      for (const f of q.findings || []) {
        if (f.status !== 'not_applicable' && f.status !== 'meets') {
          out.push(`${q.id}:${f.check}:${f.status}`);
        }
      }
    }
    return out;
  }

  it('P0-1, P0-3, P0-4 & P1-2 · All 6 Built-In Calibration Samples pass end-to-end v1 -> Write Fix / Stage All -> v2 Recheck with Ready = true', async () => {
    configureConnection({ proxyUrl: '' });

    for (const sample of SAMPLE_DOCUMENTS) {
      let linkedLoMarkdown = sample.linkedLoMarkdown || '';
      if (sample.id === 'sample-quiz-missing-los') {
        const gate = checkMissingLoGate({
          track: sample.track,
          docMarkdown: sample.markdown,
          linkedLoMarkdown,
        });
        assert.equal(gate.readyToReview, false, 'Sample 5 must trigger Missing-LO gate before drafting LOs');
        const drafted = await executeAuditAction({
          action: 'draft_los',
          track: sample.track,
          docMarkdown: sample.markdown,
          linkedLoMarkdown: '',
          rubric,
        });
        linkedLoMarkdown = drafted.candidateLosMarkdown;
        assert.match(linkedLoMarkdown, /\*\*LO1:\*\*/);
        assert.match(linkedLoMarkdown, /\*\*LO2:\*\*/);
      }

      const rt = simulateStudioRoundtrip({
        track: sample.track as 'objectives_only' | 'assessment_quiz' | 'lesson_activity' | 'full_module',
        docMarkdown: sample.markdown,
        linkedLoMarkdown,
      });

      assert.equal(
        rt.v2Score.ready,
        true,
        `Sample ${sample.id} must reach Ready = true on v2 Recheck! Got displayScore=${rt.v2Score.displayScore}, ready=${rt.v2Score.ready}, remaining=${JSON.stringify(
          listRemainingIssues(rt.v2),
        )}`,
      );
      assert.ok(
        rt.v2Score.displayScore >= 85,
        `Sample ${sample.id} v2 displayScore must be >= 85, got ${rt.v2Score.displayScore} (remaining=${JSON.stringify(listRemainingIssues(rt.v2))})`,
      );

      if (sample.id === 'sample-lo-regression-ai') {
        // P0-3: LO5 single-verb "Given A, B, and C, evaluate..." must stay intact (not split into LO5a..c!)
        assert.ok(
          rt.v2Markdown.includes('Given a student data-analysis paragraph, an analytic rubric, and an AI-generated critique, evaluate whether'),
          'P0-3: Sample 1 LO5 Given-clause condition list must NOT be chopped into LO5a..LO5c fragments!',
        );
        assert.ok(!rt.v2Markdown.includes('LO5a'), 'P0-3: LO5 must not be split into LO5a');
        // And 2-word LO3b ("Diagnose heteroscedasticity.") must pass O2 on v2!
        assert.ok(rt.v2Markdown.includes('Diagnose heteroscedasticity'));
        const v2O2Failures = rt.v2.results.flatMap(
          (u: { findings?: Array<{ check: string }> }) => (u.findings || []).filter((f) => f.check === 'O2'),
        );
        assert.equal(v2O2Failures.length, 0, 'P0-3: 2-word observable LO3b must pass O2 on v2!');
      }

      if (sample.id === 'sample-quiz-mixed-formats') {
        // P0-4: Q3 moves key to "- C. Principle *" and Q6 replaces all circular rubric rows
        assert.ok(
          rt.v2Markdown.includes('- C. Principle *') && !rt.v2Markdown.includes('- B. Skill *'),
          'P0-4: Sample 2 Q3 must move the answer key star to "- C. Principle *"',
        );
        assert.ok(
          !rt.v2Markdown.includes('Demonstrates good insight'),
          'P0-4: Sample 2 Q6 must replace all circular adjective rubric rows including 3 - Good!',
        );
      }

      if (sample.id === 'sample-quiz-missing-los') {
        // P1-2: Both Question 1 and Question 2 receive (LO1)/(LO2) tags in 1 pass
        assert.match(rt.v2Markdown, /### Question 1\b[^\n]*LO1/);
        assert.match(rt.v2Markdown, /### Question 2\b[^\n]*LO2/);
      }

      if (sample.id === 'sample-oli-tokamak-torus') {
        // P0-1: q4 Notebook preserves its 4-pt rubric AND adds Model Response & Self-Check, passing S3 & FB-O1!
        assert.ok(
          rt.v2Markdown.includes('Rubric (4 pts):') &&
            rt.v2Markdown.includes('Model Response & Self-Check:'),
          'P0-1: Sample 6 q4 Notebook must preserve its 4-pt rubric when appending Model Response & Self-Check!',
        );
        const cata01Card = rt.consolidated.find((f) => f.check === 'CATA-01');
        assert.ok(
          cata01Card?.linkedChecks?.some((lc) => lc.check === 'FB-C1'),
          'P0-1: Sample 6 CATA-01 whole-table conversion must fold FB-C1 into linkedChecks!',
        );
      }
    }
  });

  it('P0-2 & P1-2 · Persona 2 Ordering + Fill-in-the-Blank Short-Text Quiz reaches 94/94 Ready = true on v2 Recheck (ORD-04, ORD-05, FB-R1/R2, TXT-03, FB-T2 & S1)', () => {
    const p2WaterCycleQuiz = `# 5th-Grade Water Cycle Quiz

## Learning Objectives
- **LO1:** Sequence the physical stages of the water cycle driven by solar heating and gravity.
- **LO2:** Identify the phase-change process when cooling water vapor forms liquid cloud droplets.

### Question 1 (LO1 · Ordering)
Drag and drop the stages of the water cycle into order from start to finish:
1. First, warm sunlight heats liquid surface water in oceans and lakes.
2. Liquid water evaporates into invisible water vapor that rises into cool air.
3. Cooling water vapor condenses around tiny dust particles to form clouds.
4. Finally, heavy water droplets fall back to Earth as precipitation.

Grading: All-or-nothing exact match. Drag with mouse.
Feedback: Correct order is 1, 2, 3, 4.

### Question 2 (LO2 · Fill in the Blank)
Fill in the blank with one science term: When rising water vapor cools high in the sky and turns into tiny liquid cloud droplets, this phase change is called ______.
Answer: condensation
Feedback: Correct / Incorrect.`;

    const rt = simulateStudioRoundtrip({
      track: 'assessment_quiz',
      docMarkdown: p2WaterCycleQuiz,
      educatorGoals: {
        learnerLevel: 'k5_elementary',
        domain: '5th-Grade Science Water Cycle',
        stakes: 'formative',
      },
    });

    // P1-2: S1 inserts clean Purpose line instead of "> **Revision Note (S1):**"
    assert.ok(
      /Purpose:\s+(?:Low-stakes\s+)?formative\s+practice\s+quiz/i.test(rt.v2Markdown) &&
        !rt.v2Markdown.includes('Revision Note (S1)'),
      'P1-2: Quiz S1 fix must insert a clean Purpose: header line rather than a Revision Note blockquote!',
    );

    // P0-2: ORD-05 capitalizes step 1 ("1. Warm...") AND strips "Finally," on step 4 ("4. Heavy...")
    assert.ok(
      rt.v2Markdown.includes('1. Warm sunlight heats') &&
        rt.v2Markdown.includes('4. Heavy water droplets'),
      `P0-2: ORD-05 must capitalize step 1 and strip "Finally," on step 4! Got:\n${rt.v2Markdown}`,
    );

    // P0-2: TXT-03 adds Accepted variants & case-insensitive normalization without Revision Note blockquote
    assert.ok(
      /Accepted variants:.*case-insensitive/i.test(rt.v2Markdown) &&
        !rt.v2Markdown.includes('Revision Note (TXT-03)'),
      'P0-2: TXT-03 must add Accepted variants & case-insensitive matching directly onto Answer:!',
    );

    // P0-2: Ordering FB-R1 & Short-Text TXT-03/FB-T2 must PASS v2 Recheck (94/94 visible Ready = true!)
    assert.equal(
      rt.v2Score.displayScore,
      94,
      `P0-2: Ordering + Short-Text quiz must hit 94/94 visible score on v2 Recheck! Got ${rt.v2Score.displayScore}, remaining=${JSON.stringify(
        listRemainingIssues(rt.v2),
      )}`,
    );
    assert.equal(rt.v2Score.ready, true);
  });

  it('P1-1 & scorer.ts Multi-Finding Unit Support · Track 4 Full Module surfaces BOTH image/click-here AND uncaptioned audio M2 findings on v1 without throwing, and M2 steer fixes [click here]', () => {
    const mariaModule = `# PLUS Peer-Tutoring Equity Module

## Target Learning Objectives
- **LO1:** Diagnose inequitable turn-taking patterns in small-group peer tutoring sessions and select evidence-based facilitation moves.

## 1.1 Diagnosing Turn-Taking Equity & Worked Facilitation Walkthrough
In a 4-student algebra group, one student answers 5 prompts in a row while two peers have not spoken:
- **Step 1 (Subgoal — Pause & Observe):** Count turn distribution across the first 3 minutes before intervening because premature hints mask participation gaps.
- **Step 2 (Subgoal — Structured Round-Robin):** Invite each silent peer to explain one step on the shared whiteboard so every learner constructs reasoning.

![image_01.png](diagrams/equity-turns.png) Read our facilitation guide [click here](https://plus.tutoring.org/handbook).
[Audio Walkthrough: Facilitator reflection clip — 3m 20s, no captions or transcript]

## Learn by Doing 1 (LO1 · Inline Practice)
Diagnose the turn-taking imbalance in Transcript B and draft one round-robin facilitation prompt that invites quieter peers without putting them on the spot.
Self-Check Criteria: Verify that your facilitation prompt names a concrete turn-sharing routine and explains why wait time supports equitable participation.

## Module Checkpoint Quiz
Purpose: Formative checkpoint quiz (1 question).

### Q1 (LO1 · MCQ)
During a 4-person peer tutoring session, Student A answers four consecutive questions while Students C and D remain silent. Which facilitator move best restores equitable participation?
- A. Introduce a structured round-robin board pass with 10 seconds of think time before anyone speaks *
- B. Praise Student A for carrying the group and move to the next worksheet
- C. Answer the remaining problems yourself to save time

Feedback:
- A: Correct! Structured turn-sharing plus wait time distributes cognitive work equitably across all peers.
- B: Incorrect. Reinforcing one-student dominance prevents quieter peers from practicing target skills.
- C: Incorrect. Instructor takeover removes active student sense-making.`;

    const v1 = runDeterministicAudit({ track: 'full_module', docMarkdown: mariaModule });
    const sec1 = v1.results.find((u: { unit: string }) => u.unit === 'sec-1');
    const sec1M2 = (sec1?.findings || []).filter((f: { check: string }) => f.check === 'M2');
    assert.equal(
      sec1M2.length,
      2,
      'P1-1: v1 must surface BOTH the raw-filename/click-here M2 finding AND the uncaptioned audio M2 finding upfront on sec-1!',
    );

    // scorer.ts registerUnitResult must cleanly score multiple non-conflicting M2 findings on sec-1 without throwing!
    const v1Score = computeTrackScore({
      rubric,
      track: 'full_module',
      loContextSatisfied: true,
      expectedUnitsByType: v1.expectedUnitsByType,
      unitResults: v1.results,
      questions: v1.questions,
    });
    assert.ok(v1Score.displayScore > 0);

    // P1-1: Steering M2 ("Simpler for Learners") must fix BOTH ![image_01.png] AND [click here](url)!
    const steeredM2 = synthesizeContextAwareFallbackFix(mariaModule, '', {
      checkId: 'M2',
      targetQuote:
        '![image_01.png](diagrams/equity-turns.png) Read our facilitation guide [click here](https://plus.tutoring.org/handbook).',
      STEER_DIRECTIVE: 'Simplify vocabulary and sentence structure for learners.',
    });
    assert.ok(
      !steeredM2.replacement.includes('[click here]') &&
        !steeredM2.replacement.includes('image_01.png'),
      `P1-1: M2 steer must fix BOTH raw filename alt text AND [click here]! Got: ${steeredM2.replacement}`,
    );

    // Full v1 -> v2 roundtrip resolves BOTH M2 findings cleanly in 1 pass (94/94 Ready = true)!
    const rt = simulateStudioRoundtrip({ track: 'full_module', docMarkdown: mariaModule });
    assert.equal(rt.v2Score.displayScore, 94);
    assert.equal(rt.v2Score.ready, true);
  });

  it('P1-3..P1-6 & P2-1..P2-2 · HIPAA/SOP Prior Knowledge Domain Rules, Dynamic Rubric v0.8.3 Summary & Stateful Studio UX Guards', () => {
    // P2-2: Custom HIPAA/SOP Lesson Page generates privacy/compliance PK prerequisite + Lesson/Activity sourceType
    const hipaaLesson = `# Clinic HIPAA AI Triage SOP
## Target Learning Objectives
- **LO1:** Redact Protected Health Information (PHI) before submitting clinic triage notes to approved hospital AI tools under HIPAA SOPs.`;
    const pkItems = generateDeterministicPriorKnowledge({
      track: 'lesson_activity',
      docMarkdown: hipaaLesson,
      linkedLoMarkdown: '',
      seedKcs: [],
    });
    assert.ok(
      pkItems.some(
        (item: { pkId: string; statement: string }) =>
          item.pkId === 'pk-privacy-compliance' && /protected\s+direct\s+identifiers/i.test(item.statement),
      ),
      `P2-2: HIPAA/PHI SOP lesson must extract privacy/PHI compliance prior knowledge! Got: ${JSON.stringify(pkItems)}`,
    );
    assert.ok(
      pkItems.every(
        (item: { sourceType: string; requiredBy?: Array<{ unit: string }> }) =>
          item.sourceType === 'lesson_activity' &&
          (item.requiredBy || []).every((r) => r.unit === 'Lesson/Activity'),
      ),
      'P2-2: Lesson PK items must label sourceType as lesson_activity and unit as Lesson/Activity',
    );

    // P2-1: normalizeModelReviewPayload uses dynamic LE_CONFIG.RUBRIC_VERSION (zero residual v0.7.0 strings)
    const normTrack3 = normalizeModelReviewPayload(
      { results: [] },
      'lesson_activity',
      rubric,
      'Live LLM',
    );
    assert.match(normTrack3.summary, /Rubric v1\.0\.0/);
    assert.ok(!normTrack3.summary.includes('v0.7.0'));

    // P1-3..P1-6 static verification in web/app.js & styles.css
    const appJsText = readFileSync(resolve(__dirname, '../../../web/app.js'), 'utf8');
    const stylesText = readFileSync(resolve(__dirname, '../../../styles.css'), 'utf8');

    assert.ok(
      appJsText.includes('els.docTitleInput?.addEventListener') &&
        appJsText.includes('isCurrentVersionModifiedSinceAudit') &&
        appJsText.includes('reanchorFindingsForMarkdown'),
      'P1-3: web/app.js must persist #doc-title-input edits and detect/re-anchor in-place markdown mutations',
    );
    assert.ok(
      appJsText.includes("f.decision = 'resolved_unverified'") &&
        appJsText.includes('state.awaitingRecheck = true;\n    showToast(`Marked ${f.check} resolved'),
      'P1-4: Mark Resolved must immediately reveal #recheck-bar by setting state.awaitingRecheck = true',
    );
    assert.ok(
      appJsText.includes('hadCustomGoals') &&
        appJsText.includes('Reset Pedagogical Goals to Auto-Detect'),
      'P1-5: loadSampleById must reset custom Secure Exam / learnerLevel goals back to Auto-Detect · Formative',
    );
    assert.ok(
      stylesText.includes('max-width: calc(100% - 24px)') &&
        appJsText.includes('Math.max(12, sheetRect.width - popWidth - 12)'),
      'P1-6: .inline-hl-popover must clamp width and left offset cleanly on 390px mobile screens',
    );
  });
});

describe('Suite 16 · v0.8.4 Round-5 Multi-Question Quote Isolation, Markdown CATA/Matching/Numeric Roundtrips, PK Path A Recheck & Code-Fence/Proxy Parity', () => {
  it('P0-1 & P1-2 · Persona 1 (Track 1 + Prior Know. Path A Refresher -> v2 Recheck): Prerequisite Refresher bridge never gets misparsed as broken LOs (stays 94 + 6 = 100 Ready = true!)', () => {
    const track1Los = `# Module 1 Learning Objectives
## Learning Objectives
By the end of this module, learners will be able to:
- **LO1:** Diagnose heteroscedasticity from residual-versus-fitted plots.`;

    const placed = buildRemediationPlacementPreview({
      placement: 'inline_section',
      currentDocTitle: 'Module 1 LOs',
      currentDocMarkdown: track1Los,
      remediationMarkdown:
        '### 1. Quick Bridge: Interpreting Scatterplots\n- **Core Idea:** Clarify the underlying representation and units before attempting Module tasks.\n- **Worked Micro-Example:** Walk through one concrete 2-step substitution verifying assumptions.\n- **Self-Check:** Explain in one sentence how changing the input parameter alters the expected output.',
    });

    const v2Audit = runDeterministicAudit({
      track: 'objectives_only',
      docMarkdown: placed.updatedCurrentDocMarkdown,
    });
    assert.deepEqual(
      v2Audit.expectedUnitsByType.objective,
      ['lo-1'],
      'P0-1: ## Prerequisite Refresher bullets must NEVER be parsed as leaf Learning Objectives LO-2..LO-4!',
    );

    const pkState = {
      auditHasRun: true,
      items: [
        {
          pkId: 'pk-1',
          statement: 'Interpret vertical vs. horizontal axes on scatterplots',
          kliType: 'skill' as const,
          sourceType: 'objective' as const,
          requiredBy: [{ unit: 'LO1' }],
          whyNeeded: 'Needed before inspecting residual plots.',
        },
      ],
      excludedItems: [],
      triage: {
        'pk-1': {
          decision: 'some_lack' as const,
          resolution: {
            path: 'ai_remediation' as const,
            placement: 'inline_section' as const,
            targetDocId: 'v1',
            appliedVersionId: 'v2',
            recheckStatus: 'meets' as const,
          },
        },
      },
    };
    const pkEval = evaluatePriorKnowledgeAudit(pkState);
    assert.equal(pkEval.pkCheckEarned, true);

    const v2Score = computeTrackScore({
      rubric,
      track: 'objectives_only',
      loContextSatisfied: true,
      expectedUnitsByType: v2Audit.expectedUnitsByType,
      unitResults: v2Audit.results,
      questions: [],
      priorKnowledgeAudit: pkState,
    });
    assert.equal(v2Score.visiblePointsEarned, 94);
    assert.equal(v2Score.priorKnowledgePointsEarned, 6);
    assert.equal(v2Score.displayScore, 100);
    assert.equal(v2Score.ready, true);
  });

  it('P0-2 · Persona 4 (BSN Septic Shock Markdown Checkbox CATA -> Yes/No MTF): replaces full CATA block, drops All of the above, folds CATA-02..04 + FB-C1, and passes v2 Recheck (94/94 Ready = true!)', () => {
    const nursingCata = `# BSN Clinical Checkpoint: Septic Shock Assessment
Purpose: Formative clinical practice quiz.

## Target Learning Objectives
- **LO1:** Differentiate early hemodynamic indicators of septic shock from compensated hypovolemia.

### Question 1 (LO1 · Select All That Apply)
A 68-year-old postoperative patient has T 38.9 C and suspected urosepsis. Which findings indicate progression to septic shock?
- [x] Serum lactate 4.4 mmol/L
- [ ] Sinus bradycardia at 48 bpm
- [x] Mean arterial pressure 56 mmHg despite 30 mL/kg crystalloid bolus
- [ ] Urine output 1.2 mL/kg/hr
- [ ] All of the above
Scoring: All-or-nothing.
Feedback: Incorrect.`;

    const v1 = runDeterministicAudit({ track: 'assessment_quiz', docMarkdown: nursingCata });
    const q1Raw = v1.questions[0].findings
      .filter((f: { status: string }) => f.status !== 'not_applicable' && f.status !== 'meets')
      .map((f: { check: string; status: string; quote?: string; replacement?: string }, i: number) => ({
        id: `f-${i + 1}`,
        unit: 'q1',
        unitLabel: 'Q1',
        ...f,
      }));
    const consolidated = foldCoResolvedFindings(q1Raw);
    assert.equal(
      consolidated.length,
      1,
      `P0-2: Formative Markdown CATA must fold CATA-03, CATA-04 & FB-C1 into the single CATA-01 card! Got: ${JSON.stringify(
        consolidated.map((c: { check: string }) => c.check),
      )}`,
    );
    assert.equal(consolidated[0].check, 'CATA-01');
    assert.equal(consolidated[0].linkedChecks.length, 3);

    // Also verify synthesizeContextAwareFallbackFix produces the exact same full-block conversion without All of the above
    const synth = synthesizeContextAwareFallbackFix(nursingCata, '', {
      checkId: 'CATA-01',
      targetQuote: '### Question 1 (LO1 · Select All That Apply)',
    });
    assert.ok(synth.replacement.includes('| Statement | Applies? (Yes / No) | Diagnostic Feedback |'));
    assert.ok(!synth.replacement.includes('All of the above'), 'P0-2: Must filter out All of the above meta-option!');

    const v2Md = nursingCata.replace(consolidated[0].quote, consolidated[0].replacement);
    assert.ok(!v2Md.includes('- [x]'), 'P0-2: Old checkboxes must be replaced cleanly');
    assert.ok(!v2Md.includes('Scoring: All-or-nothing.'), 'P0-2: Old all-or-nothing scoring must be replaced');

    const v2 = runDeterministicAudit({ track: 'assessment_quiz', docMarkdown: v2Md });
    assert.equal(v2.questions[0].rawFormat, 'multi_input');
    const v2Score = computeTrackScore({
      rubric,
      track: 'assessment_quiz',
      loContextSatisfied: true,
      expectedUnitsByType: v2.expectedUnitsByType,
      unitResults: v2.results,
      questions: v2.questions,
    });
    assert.equal(v2Score.displayScore, 94);
    assert.equal(v2Score.ready, true);
  });

  it('P0-3 · Persona 2 (Multi-Question Duplicate Quotes): resolveUnitScopedQuoteRange isolates Q1 vs Q2 identical "- D. All of the above" and "Feedback: Correct / Incorrect." lines so both questions stage and hit 94/94 Ready on v2', () => {
    const dupQuiz = `# 5th-Grade Ecosystems Quiz
Purpose: Formative practice quiz.

## Learning Objectives
- **LO1:** Trace energy flow from producers to consumers in a food web.
- **LO2:** Predict how removing decomposers alters nutrient cycling in soil.

### Question 1 (LO1 · MCQ)
Where do green plants get the energy needed to make food during photosynthesis?
- A. Sunlight captured by leaves *
- B. Soil minerals absorbed by roots
- C. Wind blowing across branches
- D. All of the above
Feedback: Correct / Incorrect.

### Question 2 (LO2 · MCQ)
What happens to dead leaves on a forest floor if all fungi and bacteria disappear?
- A. Dead matter piles up and nutrients stay locked out of the soil *
- B. Trees immediately grow twice as tall
- C. Rocks dissolve into oxygen gas
- D. All of the above
Feedback: Correct / Incorrect.`;

    const v1 = runDeterministicAudit({ track: 'assessment_quiz', docMarkdown: dupQuiz });
    const occupiedByUnitCheck = new Map<string, Array<{ start: number; end: number }>>();
    const stagedEdits: Array<{ unit: string; check: string; range: { start: number; end: number }; replacement: string }> = [];

    for (const q of v1.questions) {
      const consolidated = foldCoResolvedFindings(
        q.findings
          .filter((f: { status: string }) => f.status !== 'not_applicable' && f.status !== 'meets')
          .map((f: { check: string; status: string; quote?: string; replacement?: string }, i: number) => ({
            id: `${q.id}-f-${i + 1}`,
            unit: q.id,
            unitLabel: q.label,
            ...f,
          })),
      );
      for (const f of consolidated) {
        const key = `${q.id}::${f.check}`;
        const occ = occupiedByUnitCheck.get(key) || [];
        const range = resolveUnitScopedQuoteRange(dupQuiz, q.id, q.label, f.quote, occ);
        assert.ok(range, `Expected range for ${q.id} ${f.check}`);
        let rep = f.replacement;
        if (!rep) {
          const bounds = computeUnitBlockBounds(dupQuiz, `${q.id} ${q.label}`, range);
          const unitSlice = dupQuiz.slice(bounds.sliceStart, bounds.sliceEnd);
          rep = synthesizeContextAwareFallbackFix(unitSlice, '', {
            checkId: f.check,
            targetQuote: f.quote,
          }).replacement;
        }
        assert.ok(rep, `Expected synthesized replacement for ${q.id} ${f.check}`);
        occ.push(range);
        occupiedByUnitCheck.set(key, occ);
        stagedEdits.push({ unit: q.id, check: f.check, range, replacement: rep });
      }
    }

    const q1Iwf = stagedEdits.find((e) => e.unit === 'q1' && e.check === 'IWF-09')!;
    const q2Iwf = stagedEdits.find((e) => e.unit === 'q2' && e.check === 'IWF-09')!;
    const q1Fb = stagedEdits.find((e) => e.unit === 'q1' && e.check === 'FB-M1')!;
    const q2Fb = stagedEdits.find((e) => e.unit === 'q2' && e.check === 'FB-M1')!;

    assert.ok(q1Iwf.range.end < q2Iwf.range.start, 'P0-3: Q1 and Q2 IWF-09 ranges must be strictly disjoint!');
    assert.ok(q1Fb.range.end < q2Fb.range.start, 'P0-3: Q1 and Q2 FB-M1 ranges must be strictly disjoint!');

    stagedEdits.sort((a, b) => b.range.start - a.range.start);
    let v2Md = dupQuiz;
    for (const ed of stagedEdits) {
      v2Md = v2Md.slice(0, ed.range.start) + ed.replacement + v2Md.slice(ed.range.end);
    }

    assert.ok(!v2Md.includes('All of the above'), 'Both Q1 and Q2 All of the above foils must be replaced!');
    assert.ok(!v2Md.includes('Feedback: Correct / Incorrect.'), 'Both Q1 and Q2 bare feedback lines must be replaced!');

    const v2 = runDeterministicAudit({ track: 'assessment_quiz', docMarkdown: v2Md });
    const v2Score = computeTrackScore({
      rubric,
      track: 'assessment_quiz',
      loContextSatisfied: true,
      expectedUnitsByType: v2.expectedUnitsByType,
      unitResults: v2.results,
      questions: v2.questions,
    });
    assert.equal(v2Score.displayScore, 94);
    assert.equal(v2Score.ready, true);
  });

  it('P0-4 · Persona 5 & Persona 4 (Matching / Multi-Input MI-04 + FB-I1 & Custom Numeric FB-N1): classifies Matching as multi_input, catches bare Correct/Incorrect on Numeric & Matching, and reaches 94/94 Ready on v2', () => {
    const mixedMatchingAndNumericQuiz = `# Hospital Triage & IV Infusion Quiz
Purpose: Formative practice quiz.

## Target Learning Objectives
- **LO1:** Match HIPAA identifier categories to approved redaction actions.
- **LO2:** Calculate IV infusion pump rates in mL/hr from ordered mg/min doses.

### Question 1 (LO1 · Matching)
Match each triage note field to its required HIPAA action before AI summarization:
- Patient MRN -> Remove direct identifier
- Chief complaint duration ("3 days of cough") -> Retain clinical context
- Patient birth date (MM/DD/YYYY) -> Remove direct identifier
Grading: All-or-nothing across all 3 pairs.
Feedback: Correct / Incorrect.

### Question 2 (LO2 · Numeric Input)
An adult patient is ordered lidocaine at 2 mg/min using a premixed bag of 2,000 mg in 500 mL D5W. What infusion pump rate in mL/hr should the nurse program?
Answer: 30
Feedback: Correct / Incorrect.`;

    const v1 = runDeterministicAudit({
      track: 'assessment_quiz',
      docMarkdown: mixedMatchingAndNumericQuiz,
    });
    assert.equal(v1.questions[0].rawFormat, 'multi_input', 'P0-4: Matching must classify as multi_input, never open_ended!');
    assert.ok(v1.questions[0].findings.some((f: { check: string }) => f.check === 'MI-04'));
    assert.ok(v1.questions[0].findings.some((f: { check: string }) => f.check === 'FB-I1'));
    assert.ok(
      v1.questions[1].findings.some((f: { check: string }) => f.check === 'FB-N1'),
      'P0-4: Custom Numeric item must flag bare Feedback: Correct / Incorrect. under FB-N1!',
    );

    const edits: Array<{ range: { start: number; end: number }; replacement: string }> = [];
    for (const q of v1.questions) {
      for (const f of q.findings) {
        if (f.status === 'not_applicable' || f.status === 'meets' || !f.replacement) continue;
        const r = resolveUnitScopedQuoteRange(mixedMatchingAndNumericQuiz, q.id, q.label, f.quote, []);
        assert.ok(r, `Expected range for ${q.id} ${f.check}`);
        edits.push({ range: r, replacement: f.replacement });
      }
    }
    edits.sort((a, b) => b.range.start - a.range.start);
    let v2Md = mixedMatchingAndNumericQuiz;
    for (const ed of edits) {
      v2Md = v2Md.slice(0, ed.range.start) + ed.replacement + v2Md.slice(ed.range.end);
    }

    const v2 = runDeterministicAudit({ track: 'assessment_quiz', docMarkdown: v2Md });
    const v2Score = computeTrackScore({
      rubric,
      track: 'assessment_quiz',
      loContextSatisfied: true,
      expectedUnitsByType: v2.expectedUnitsByType,
      unitResults: v2.results,
      questions: v2.questions,
    });
    assert.equal(v2Score.displayScore, 94);
    assert.equal(v2Score.ready, true);
  });

  it('P1-1, P1-3..P1-6 & P2-1..P2-2 · Code-Fence Section Safety, Pre-Recheck Fix Brief Stale Warning, Cloudflare Worker v0.8.4 Parity & Studio UX Guards', () => {
    // P1-1: ## comments inside fenced Python code blocks must NOT split lesson sections!
    const pythonLesson = `# Python Regression Diagnostics Lesson
## Target Learning Objectives
- **LO1:** Diagnose heteroscedasticity in Python statsmodels residual plots.

## Worked Example: Residual Plot Inspection
\`\`\`python
## Helper step 1: Fit OLS model
model = sm.OLS(y, X).fit()
## Helper step 2: Plot residuals
plt.scatter(model.fittedvalues, model.resid)
\`\`\`
- **Step 1 (Subgoal — Fit Model):** Estimate fitted values from predictors because residuals measure vertical deviations from the fitted line.
- **Step 2 (Subgoal — Check Spread):** Compare vertical spread across low vs. high fitted values.

## Learn by Doing 1 (LO1)
In the residual plot above, vertical spread triples from fitted = 10 to fitted = 50. Which assumption fails?
- A. Homoscedasticity (constant error variance) *
- B. Linearity of parameters
Feedback:
- A: Correct! Fan-shaped vertical expansion indicates non-constant variance.
- B: Incorrect. Parameter linearity concerns model form rather than error variance spread.`;

    const pyAudit = runDeterministicAudit({ track: 'lesson_activity', docMarkdown: pythonLesson });
    assert.deepEqual(
      pyAudit.expectedUnitsByType.instructional_section,
      ['inst-1'],
      'P1-1: ## comments inside fenced code blocks must not split inst-1 into multiple broken sections!',
    );

    // P2-1: Pre-recheck Export Fix Brief includes explicit stale-score Verification Notice
    const sampleScore = computeTrackScore({
      rubric,
      track: 'lesson_activity',
      loContextSatisfied: true,
      expectedUnitsByType: pyAudit.expectedUnitsByType,
      unitResults: pyAudit.results,
      questions: [],
    });
    const staleBrief = formatFixBriefMarkdown({
      docTitle: 'Clinic HIPAA AI Triage SOP',
      versionId: 'v2',
      trackLabel: 'Lesson / Activity Page',
      score: sampleScore,
      findings: [],
      awaitingRecheck: true,
      scoredVersionId: 'v1',
    });
    assert.match(staleBrief, /Score \(Stale — from v1\)/);
    assert.match(staleBrief, /Verification Notice:.*Unverified draft/i);
    assert.match(staleBrief, /has not been rechecked yet/);

    // P1-6: Cloudflare Worker & ai-service.js v0.8.4 parity
    const workerText = readFileSync(resolve(__dirname, '../../../proxy/cloudflare-worker.js'), 'utf8');
    const promptSpecText = readFileSync(resolve(__dirname, '../../../web/prompt-spec.js'), 'utf8');
    const aiServiceText = readFileSync(resolve(__dirname, '../../../web/ai-service.js'), 'utf8');
    const appJsText = readFileSync(resolve(__dirname, '../../../web/app.js'), 'utf8');
    const studioStateText = readFileSync(
      resolve(__dirname, '../../../web/studio-state.js'),
      'utf8',
    );
    const stylesText = readFileSync(resolve(__dirname, '../../../styles.css'), 'utf8');

    assert.ok(
      workerText.includes("rubricVersion: '1.0.0'") &&
        !workerText.includes('0.7.1') &&
        promptSpecText.includes('OLI TOKAMAK TABLE SAFETY') &&
        workerText.includes('buildCanonicalSystemInstruction') &&
        aiServiceText.includes('buildCanonicalSystemInstruction'),
      'P1-6: Cloudflare Worker and ai-service.js must share v1.0.0 prompt-spec.js single-line Tokamak & multi-format repair rules',
    );

    // P1-1, P1-2, P1-3, P1-4, P1-5, P2-2 static checks in web/app.js, web/studio-state.js & styles.css
    assert.ok(
      studioStateText.includes('annotated-code-block') &&
        appJsText.includes('renderAnnotatedDocumentHtml') &&
        stylesText.includes('.annotated-code-block'),
      'P1-1: renderMarkdownBlocksToHtml & styles.css must render fenced code blocks cleanly',
    );
    assert.ok(
      appJsText.includes('snapshotOutgoingVersion') &&
        appJsText.includes('els.recheckBar.hidden = !isStaleVersion'),
      'P1-2: resolvePriorKnowledgeGap must snapshot outgoing version and sync #recheck-bar with isStaleVersion',
    );
    assert.ok(
      appJsText.includes('CustomElement\\s*\\|\\s*(?:MCQ|CATA|Dropdown|Matching|Notebook'),
      'P1-3: ingestUploadedFile must route OLI Tokamak, Ordering & Fill-in-the-Blank files to Assessment / Quiz',
    );
    assert.ok(
      studioStateText.includes("else if (f.decision === 'accepted') {\n      f.decision = 'pending';") &&
        appJsText.includes('reanchorFindingsList(state.findings, markdown)'),
      'P1-4: reanchorFindingsForMarkdown must clear zombie accepted state when quote is deleted',
    );
    assert.ok(
      appJsText.includes('loPanelUserExpanded'),
      'P1-5: Reference LO panel must respect explicit user expansion across renderAll()',
    );
    assert.ok(
      appJsText.includes('bindTablistArrowNavigation(popoverSwitchTabs'),
      'P2-2: #inline-hl-popover multi-check tabs must support WAI-ARIA arrow-key navigation',
    );
  });
});

describe('Suite 17 · v0.8.5 Round-6 Bulletless & Answer-Line MCQ Safety, Problem/Numbered Ordering Segmentation, Steer-Chip Roundtrips, Google Docs <ol> Import & Studio State Guards', () => {
  it('P0-1 · Persona 2 & Persona 4: classifies bulletless A./B./C./D. MCQs as mcq (not open_ended) and resolves Answer: C / Correct Answer: C without inverting Option A vs Option C feedback (94/94 Ready on v2!)', () => {
    const bulletlessMcq = `# 5th-Grade Water Cycle Quiz
Purpose: Formative exit ticket.

## Learning Objectives
- **LO1:** Explain how solar heating drives evaporation from oceans.

### Question 1 (LO1)
What causes liquid ocean water to turn into water vapor?
A. Sunlight warms the surface of the ocean
B. Clouds push cold air onto the water
C. Moon gravity pulls water into clouds
D. All of the above
Answer: A
Feedback: Correct / Incorrect.`;

    const bV1 = runDeterministicAudit({ track: 'assessment_quiz', docMarkdown: bulletlessMcq });
    assert.equal(
      bV1.questions[0].rawFormat,
      'mcq',
      'P0-1: Bulletless A./B./C./D. MCQ must classify as mcq, never open_ended!',
    );
    assert.ok(bV1.questions[0].met.includes('S3'), 'P0-1: Answer: A must satisfy S3');
    const bConsolidated = foldCoResolvedFindings(
      bV1.questions[0].findings
        .filter((f: { status: string }) => f.status !== 'not_applicable' && f.status !== 'meets')
        .map((f: { check: string; status: string; quote?: string; replacement?: string }, i: number) => ({
          id: `bf-${i + 1}`,
          unit: 'q1',
          unitLabel: 'Q1',
          ...f,
        })),
    );
    let bV2Md = bulletlessMcq;
    for (const f of bConsolidated) {
      assert.ok(f.quote && f.replacement);
      bV2Md = bV2Md.replace(f.quote, f.replacement);
    }
    assert.ok(!bV2Md.includes('All of the above'));
    const bV2 = runDeterministicAudit({ track: 'assessment_quiz', docMarkdown: bV2Md });
    const bV2Score = computeTrackScore({
      rubric,
      track: 'assessment_quiz',
      loContextSatisfied: true,
      expectedUnitsByType: bV2.expectedUnitsByType,
      unitResults: bV2.results,
      questions: bV2.questions,
    });
    assert.equal(bV2Score.displayScore, 94);
    assert.equal(bV2Score.ready, true);

    // Clinical Vasopressor MCQ with "Answer: C" and "Correct Answer: C": Norepinephrine (C) MUST be Correct, Dopamine (A) MUST be Incorrect!
    for (const keyLineSyntax of ['Answer: C', 'Correct Answer: C']) {
      const clinicalMcq = `# BSN Clinical Pharmacology Quiz
Purpose: Formative practice.

## Learning Objectives
- **LO1:** Select first-line vasopressor therapy in septic shock.

### Question 1 (LO1)
Which vasopressor is recommended first-line when MAP stays below 65 mmHg after fluid resuscitation?
- A. Dopamine
- B. Phenylephrine
- C. Norepinephrine
- D. Dobutamine
${keyLineSyntax}
Feedback: Correct / Incorrect.`;

      const cV1 = runDeterministicAudit({ track: 'assessment_quiz', docMarkdown: clinicalMcq });
      assert.ok(cV1.questions[0].met.includes('S3'), `P0-1: ${keyLineSyntax} must pass S3`);
      const fbFinding = cV1.questions[0].findings.find((f: { check: string }) => f.check === 'FB-M1');
      assert.ok(fbFinding?.replacement, 'Expected FB-M1 replacement');
      assert.match(
        fbFinding.replacement,
        /- C \(Correct\):\s*"Norepinephrine"/,
        `P0-1: ${keyLineSyntax} must mark Option C (Norepinephrine) as Correct! Got:\n${fbFinding.replacement}`,
      );
      assert.match(
        fbFinding.replacement,
        /- A \(Incorrect\):\s*"Dopamine"/,
        `P0-1: ${keyLineSyntax} must mark Option A (Dopamine) as Incorrect!`,
      );

      const synthFb = synthesizeContextAwareFallbackFix(clinicalMcq, '', {
        checkId: 'FB-M1',
        targetQuote: 'Feedback: Correct / Incorrect.',
      });
      assert.match(synthFb.replacement, /\*\*C \(Correct\):\*\*\s*\*Norepinephrine\*/);
      assert.match(synthFb.replacement, /\*\*A \(Incorrect\):\*\*\s*\*Dopamine\*/);
    }
  });

  it('P0-2 · Persona 2 & Persona 3: keeps "### Problem 1 (Ordering)" Answer: 1 -> 2 -> 3 intact as 1 ordering question (94/94 Ready on v2) and scores "1. (LO1)" numbered quiz + PK Path A at 100/100 Ready', () => {
    const problemOrderingQuiz = `# Fraction Exit Ticket
Purpose: Formative practice.

## Learning Objectives
- **LO1:** Order the steps for simplifying fractions using greatest common factor.

### Problem 1 (LO1 · Ordering)
Drag and drop the steps into the right order:
1. First, list the factors of both numerator and denominator.
2. Next, circle the greatest common factor (GCF).
3. Finally, divide both top and bottom by the GCF.
Answer: 1 -> 2 -> 3
Grading: All-or-nothing.
Feedback: Correct / Incorrect.`;

    const v1 = runDeterministicAudit({ track: 'assessment_quiz', docMarkdown: problemOrderingQuiz });
    assert.equal(v1.questions.length, 1, 'P0-2: ### Problem 1 (Ordering) must stay 1 question, never shredded into 3!');
    assert.equal(v1.questions[0].rawFormat, 'ordering');

    let v2Md = problemOrderingQuiz;
    const ordFindings = foldCoResolvedFindings(
      v1.questions[0].findings
        .filter((f: { status: string }) => f.status !== 'not_applicable' && f.status !== 'meets')
        .map((f: { check: string; status: string; quote?: string; replacement?: string }, i: number) => ({
          id: `ord-${i + 1}`,
          unit: 'q1',
          unitLabel: 'Problem 1',
          ...f,
        })),
    );
    for (const f of ordFindings) {
      assert.ok(f.quote && f.replacement, `Expected fix on ${f.check}`);
      v2Md = v2Md.replace(f.quote, f.replacement);
    }
    const v2 = runDeterministicAudit({ track: 'assessment_quiz', docMarkdown: v2Md });
    const v2Score = computeTrackScore({
      rubric,
      track: 'assessment_quiz',
      loContextSatisfied: true,
      expectedUnitsByType: v2.expectedUnitsByType,
      unitResults: v2.results,
      questions: v2.questions,
    });
    assert.equal(v2Score.displayScore, 94);
    assert.equal(v2Score.ready, true);

    // Numbered quiz starting with "1. (LO1) ..." + Prior Know. Path A refresher -> 100/100 Ready!
    const numberedQuiz = `# 6th-Grade Fractions Quiz
Purpose: Formative practice quiz.

## Learning Objectives
- **LO1:** Simplify fractions to lowest terms using greatest common factor.

1. (LO1) What is 12/18 simplified to lowest terms?
- A. 2/3 *
- B. 6/9
- C. 3/4
Feedback:
- A (Correct): Dividing numerator and denominator by GCF = 6 gives 2/3.
- B (Incorrect): 6/9 still shares a common factor of 3.
- C (Incorrect): Subtracts instead of dividing by a common factor.`;

    const nV1 = runDeterministicAudit({ track: 'assessment_quiz', docMarkdown: numberedQuiz });
    assert.equal(nV1.questions.length, 1, 'P0-2: 1. (LO1) numbered question must be detected cleanly');

    const placed = buildRemediationPlacementPreview({
      placement: 'inline_section',
      currentDocTitle: '6th-Grade Fractions Quiz',
      currentDocMarkdown: numberedQuiz,
      remediationMarkdown:
        '### 1. Quick Bridge: Factor Pairs\n1. List factor pairs of 12 and 18.\n2. Identify the largest shared factor before dividing.\n- **Self-Check:** What is the GCF of 8 and 12?',
    });
    const nV2 = runDeterministicAudit({
      track: 'assessment_quiz',
      docMarkdown: placed.updatedCurrentDocMarkdown,
    });
    assert.equal(
      nV2.questions.length,
      1,
      'P0-2: ## Prerequisite Refresher numbered steps must NEVER be parsed as fake quiz questions!',
    );
    const nV2Score = computeTrackScore({
      rubric,
      track: 'assessment_quiz',
      loContextSatisfied: true,
      expectedUnitsByType: nV2.expectedUnitsByType,
      unitResults: nV2.results,
      questions: nV2.questions,
      priorKnowledgeAudit: {
        auditHasRun: true,
        items: [
          {
            pkId: 'pk-1',
            statement: 'List factor pairs of whole numbers',
            kliType: 'skill',
            sourceType: 'assessment_bank',
            requiredBy: [{ unit: 'Q1' }],
            whyNeeded: 'Needed for GCF simplification.',
          },
        ],
        excludedItems: [],
        triage: {
          'pk-1': {
            decision: 'some_lack',
            resolution: {
              path: 'ai_remediation',
              placement: 'inline_section',
              targetDocId: 'v1',
              appliedVersionId: 'v2',
              recheckStatus: 'meets',
            },
          },
        },
      },
    });
    assert.equal(nV2Score.displayScore, 100);
    assert.equal(nV2Score.ready, true);
  });

  it('P0-3 · Persona 1 & Persona 2: Steer Chips ("Simpler for Learners" / "More Concise") & Write Fix never emit "> **Revision Note**" blockquotes on I2, ORD-04, ORD-05, P2, O2, or A2/A3, and passive lesson A2 Write Fix reaches 94/94 Ready on v2', () => {
    for (const [cid, quote, slice] of [
      ['I2', 'Memorize the formula P(A|B) = P(B|A)P(A)/P(B).', '## Bayes Rule\nMemorize the formula P(A|B) = P(B|A)P(A)/P(B).'],
      ['ORD-04', 'Grading: All-or-nothing.', '### Question 1 (Ordering)\n1. Step A\n2. Step B\nGrading: All-or-nothing.'],
      ['ORD-05', '1. First, warm sunlight heats the ocean.\n2. Finally, rain falls.', '### Question 1 (Ordering)\n1. First, warm sunlight heats the ocean.\n2. Finally, rain falls.'],
      ['P2', 'Instructor Key Preview: Option A is right.', '## Learn by Doing\nInstructor Key Preview: Option A is right.\nWhich is right?'],
      ['O2', '- **LO1:** Diagnose heteroscedasticity in residual plots.', '- **LO1:** Diagnose heteroscedasticity in residual plots.'],
    ] as const) {
      const res = synthesizeContextAwareFallbackFix(slice, '- **LO1:** Target LO.', {
        checkId: cid,
        targetQuote: quote,
        steerInstruction: 'Simpler for Learners (plain, accessible vocabulary)',
      });
      assert.ok(
        !res.replacement.includes('> **Revision Note'),
        `P0-3: Steer on ${cid} must NEVER emit a Revision Note blockquote! Got: ${res.replacement}`,
      );
      assert.notEqual(res.replacement, quote, `P0-3: Steer on ${cid} must transform the text`);
    }

    // Passive lesson (A2 + A3 failing because 0 inline activities) -> Write Fix inserts real ## Check Your Understanding -> 94/94 Ready on v2!
    const passiveLesson = `# Osmosis & Cell Membranes Lesson
## Learning Objectives
- **LO1:** Explain how solute concentration gradients drive water movement across semipermeable membranes.

## Core Mechanism
**IF** extracellular solution is hypertonic relative to intracellular fluid, **THEN** net water diffuses outward across the semipermeable membrane toward higher solute concentration.`;

    const pV1 = runDeterministicAudit({ track: 'lesson_activity', docMarkdown: passiveLesson });
    assert.equal(pV1.expectedUnitsByType.activity.length, 0);
    const a2Fix = synthesizeContextAwareFallbackFix(passiveLesson, '- **LO1:** Explain how solute concentration gradients drive water movement.', {
      checkId: 'A2',
      targetQuote: '# Osmosis & Cell Membranes Lesson',
    });
    assert.ok(
      !a2Fix.replacement.includes('> **Inspectable Scenario'),
      'P0-3: A2 lesson fix must insert an active practice block, not a blockquote!',
    );
    const pV2Md = passiveLesson.replace(a2Fix.quote, a2Fix.replacement);
    const pV2 = runDeterministicAudit({ track: 'lesson_activity', docMarkdown: pV2Md });
    assert.equal(pV2.expectedUnitsByType.activity.length, 1);
    const pV2Score = computeTrackScore({
      rubric,
      track: 'lesson_activity',
      loContextSatisfied: true,
      expectedUnitsByType: pV2.expectedUnitsByType,
      unitResults: pV2.results,
      questions: [],
    });
    assert.equal(pV2Score.displayScore, 94);
    assert.equal(pV2Score.ready, true);
  });

  it('P1-1, P1-2 & P1-6 · Persona 1: recognizes ## Quick Check / ## Exit Ticket inline activities, catches standalone [click here] & mid-line multi-image M2 defects upfront, guards P4/P5 All-of-the-above, and keeps Track 4 inst-* invariant under Path A', () => {
    const peerLesson = `# Peer Tutoring Facilitation Guide
## Learning Objectives
- **LO1:** Apply open-ended Socratic prompts when tutees get stuck on multi-step algebra problems.

## Core Facilitation Strategy
**IF** a tutee freezes on the first step, **THEN** ask what quantities are known before modeling any formula.
To read the campus tutoring handbook, [click here](https://example.edu/handbook).
Also see ![](fig1.png) and ![IMG_002.png](fig2.png).

## Quick Check (LO1)
A tutee says "I have no idea where to start." Which tutor response best supports productive struggle?
- A. Ask "What quantities does the problem give you, and what is it asking for?" *
- B. Write out Step 1 and Step 2 on the whiteboard for them
- C. All of the above
Feedback: Correct / Incorrect.`;

    const lV1 = runDeterministicAudit({ track: 'lesson_activity', docMarkdown: peerLesson });
    assert.deepEqual(
      lV1.expectedUnitsByType.activity,
      ['act-1'],
      'P1-1: ## Quick Check (LO1) must be recognized as an inline activity (act-1)',
    );
    const sec1Findings = lV1.results.find((r: { unit: string }) => r.unit === 'sec-1')!.findings;
    const m2Findings = sec1Findings.filter((f: { check: string }) => f.check === 'M2');
    assert.equal(
      m2Findings.length,
      2,
      `P1-2: Must surface BOTH standalone [click here] AND mid-line images on v1! Got: ${JSON.stringify(m2Findings)}`,
    );

    const act1Findings = lV1.results.find((r: { unit: string }) => r.unit === 'act-1')!.findings;
    const p4 = act1Findings.find((f: { check: string }) => f.check === 'P4')!;
    const p5 = act1Findings.find((f: { check: string }) => f.check === 'P5')!;
    assert.ok(p5.replacement, 'P1-1: Custom P5 must provide a drop-in distractor replacement');
    assert.ok(!p4.replacement.includes('All of the above'), 'P1-1: P4 must never echo "All of the above" into Feedback');

    let lV2Md = peerLesson;
    for (const f of [...m2Findings, p4, p5]) {
      lV2Md = lV2Md.replace(f.quote, f.replacement);
    }
    const lV2 = runDeterministicAudit({ track: 'lesson_activity', docMarkdown: lV2Md });
    const lV2Score = computeTrackScore({
      rubric,
      track: 'lesson_activity',
      loContextSatisfied: true,
      expectedUnitsByType: lV2.expectedUnitsByType,
      unitResults: lV2.results,
      questions: [],
    });
    assert.equal(lV2Score.displayScore, 94);
    assert.equal(lV2Score.ready, true);

    // P1-6: Track 4 Full Module keeps instructional_section count invariant when Prior Know. Path A refresher is inserted
    const cleanModule = `# Module 2: Hospital HIPAA Triage SOP
## Learning Objectives
- **LO1:** Redact direct patient identifiers before submitting clinical triage notes to an approved tool.

## Section 1: Safe Handoff Workflow
**IF** a triage note contains any of the 18 HIPAA direct identifiers, **THEN** replace each identifier with a bracketed role token.

## Exit Ticket (LO1)
Which version of the triage note is safe to summarize?
- A. "[Patient], age 45, reports 3 days of productive cough." *
- B. "John Rivera (DOB 04/12/1980, MRN 88412) reports 3 days of cough."
Feedback: **A (Correct):** Removes name, DOB, and MRN. **B (Incorrect):** Retains three direct HIPAA identifiers.`;

    const mPlaced = buildRemediationPlacementPreview({
      placement: 'inline_section',
      currentDocTitle: 'Module 2 HIPAA',
      currentDocMarkdown: cleanModule,
      remediationMarkdown:
        '### 1. Quick Bridge: Recognizing PHI\n- **Core Idea:** Distinguish direct personal identifiers from symptom timelines.\n- **Self-Check:** Explain why an MRN is treated as PHI.',
    });
    const mV2 = runDeterministicAudit({
      track: 'full_module',
      docMarkdown: mPlaced.updatedCurrentDocMarkdown,
    });
    assert.deepEqual(
      mV2.expectedUnitsByType.instructional_section,
      ['inst-1'],
      'P1-6: ## Prerequisite Refresher must not inflate Track 4 instructional_section units!',
    );
  });

  it('P0-4, P1-3..P1-5 & P2-1..P2-2 · Google Docs <ol> Numbering Preservation, Proxy-Clear Offline Switch, Goals Edit Preservation, KLI KC aria-pressed Consistency & Version Compare Diff', () => {
    // P1-3: Google Docs HTML <ol><li>1..3</li></ol> + <p>Answer: 1 -&gt; 2 -&gt; 3</p>
    const gdocHtml = `<h1>Water Cycle Exit Ticket</h1><p>Purpose: Formative practice.</p><h2>Learning Objectives</h2><ul><li><strong>LO1:</strong> Order the stages of the water cycle.</li></ul><h3>Question 1 (LO1 · Ordering)</h3><p>Drag and drop the steps in order:</p><ol><li>Warm sunlight heats liquid ocean water.</li><li>Water vapor rises and cools in the sky.</li><li>Heavy droplets fall back as rain.</li></ol><p>Answer: 1 -&gt; 2 -&gt; 3</p>`;
    const convertedMd = htmlToCleanMarkdown(gdocHtml);
    assert.match(convertedMd, /1\. Warm sunlight heats liquid ocean water\./);
    assert.match(convertedMd, /2\. Water vapor rises and cools in the sky\./);
    assert.match(convertedMd, /3\. Heavy droplets fall back as rain\.\n\nAnswer: 1 -> 2 -> 3/);

    // P1-4: Clearing proxyUrl to "" switches getConnectionStatus() to deterministic_engine
    configureConnection({ proxyUrl: 'https://le-agent-llm-proxy.example.workers.dev' });
    assert.equal(getConnectionStatus().mode, 'edge_proxy');
    configureConnection({ proxyUrl: '' });
    assert.equal(getConnectionStatus().mode, 'deterministic_engine');

    // Static verification of P0-4, P1-4, P1-5, P2-1, P2-2 in web/app.js & index.html
    const appJsText = readFileSync(resolve(__dirname, '../../../web/app.js'), 'utf8');
    const indexHtmlText = readFileSync(resolve(__dirname, '../../../index.html'), 'utf8');

    assert.ok(
      appJsText.includes('applyGoalsPreservingFindingEdits') &&
        appJsText.includes('savedGoalFindingCache'),
      'P0-4: Saving or resetting Goals must preserve generated fixes, user edits, and staged/dismissed decisions',
    );
    assert.ok(
      appJsText.includes("typeof proxyVal === 'string' ? { proxyUrl: proxyVal }") &&
        appJsText.includes('btnUseOfflineMode') &&
        indexHtmlText.includes('id="btn-use-offline-mode"'),
      'P1-4: Connection modal must allow clearing proxyUrl to "" and switching to Offline Rubric in 1 click',
    );
    assert.ok(
      appJsText.includes("const current = state.kcDecisions[kc.kcId] || 'in_scope';"),
      'P1-5: KLI KC pills must default aria-pressed to in_scope matching ceiling count',
    );
    assert.ok(
      appJsText.includes('openVersionComparisonModal') &&
        indexHtmlText.includes('id="btn-compare-version"'),
      'P2-1: Studio must provide a Compare Diff modal for saved versions (v1 -> v2)',
    );
    assert.ok(
      indexHtmlText.includes('id="staged-bar-message" aria-live="polite"') &&
        indexHtmlText.includes('id="recheck-bar-message" aria-live="polite"'),
      'P2-2: Staged and Recheck banners must announce status politely to screen readers',
    );
  });
});

describe('Suite 18 · v0.8.6 Round-7 Bottom-Anchored Feedback, Live-LLM Format Safety, True/False & Zero-Feedback P4, PK Path C, Word/GDocs Lists & LCS Diff', () => {
  it('P0-1 · Persona 2 & Persona 3: missing-Feedback items splice Feedback at the bottom (never above stem or colliding with C1), and built-in Sample 2 (sample-quiz-mixed-formats) stages S3 + FB-O1 on Q6 to reach 94/94 Ready in 1 pass', () => {
    const noFeedbackQuiz = `# 5th-Grade Weather Quiz
Purpose: Formative practice.

## Learning Objectives
- **LO1:** Explain how solar heating drives ocean evaporation.

### Question 1
What drives liquid ocean water to evaporate into invisible water vapor?
- A. Solar energy warming the surface water *
- B. Earth's magnetic field pulling water upward
- C. Wind freezing droplets at the surface`;

    const qV1 = runDeterministicAudit({ track: 'assessment_quiz', docMarkdown: noFeedbackQuiz });
    const c1 = qV1.results
      .find((r: { unit: string }) => r.unit === 'sec-1')!
      .findings.find((f: { check: string }) => f.check === 'C1')!;
    const fbM1 = qV1.questions[0].findings.find((f: { check: string }) => f.check === 'FB-M1')!;

    assert.equal(c1.quote, 'Question 1');
    assert.equal(
      fbM1.quote,
      '- C. Wind freezing droplets at the surface',
      'P0-1: Missing FB-M1 must anchor onto the LAST line of the question chunk, never Question 1!',
    );
    assert.notEqual(c1.quote, fbM1.quote);

    const qV2Md = noFeedbackQuiz
      .replace(fbM1.quote, fbM1.replacement)
      .replace(c1.quote, c1.replacement);
    assert.ok(
      qV2Md.indexOf('What drives liquid ocean water') < qV2Md.indexOf('Feedback:'),
      'P0-1: Appended Feedback block must appear BELOW the question stem and options!',
    );
    const qV2 = runDeterministicAudit({ track: 'assessment_quiz', docMarkdown: qV2Md });
    const qV2Score = computeTrackScore({
      rubric,
      track: 'assessment_quiz',
      loContextSatisfied: true,
      expectedUnitsByType: qV2.expectedUnitsByType,
      unitResults: qV2.results,
      questions: qV2.questions,
    });
    assert.equal(qV2Score.displayScore, 94);
    assert.equal(qV2Score.ready, true);

    // Built-in Sample 2 (sample-quiz-mixed-formats): full v1 -> v2 single-pass repair hits 94/94 Ready!
    const sample2 = SAMPLE_DOCUMENTS.find((s: { id: string }) => s.id === 'sample-quiz-mixed-formats')!;
    const s2V1 = runDeterministicAudit({
      track: 'assessment_quiz',
      docMarkdown: sample2.markdown,
      linkedLoMarkdown: sample2.linkedLoMarkdown,
    });
    const rawFindings = [
      ...s2V1.results.flatMap((r: { unit: string; label: string; findings: Array<Record<string, unknown>> }) =>
        r.findings
          .filter((f) => f.status !== 'not_applicable' && f.status !== 'meets')
          .map((f) => ({ ...f, unit: r.unit, unitLabel: r.label })),
      ),
      ...s2V1.questions.flatMap((q: { id: string; label: string; findings: Array<Record<string, unknown>> }) =>
        q.findings
          .filter((f) => f.status !== 'not_applicable' && f.status !== 'meets')
          .map((f) => ({ ...f, unit: q.id, unitLabel: q.label })),
      ),
    ].map((f, idx) => ({ ...f, id: `s2-${idx + 1}`, rank: idx }));
    const folded = foldCoResolvedFindings(rawFindings);

    const occupiedByCheckUnit = new Map<string, Array<{ start: number; end: number }>>();
    const positioned = folded.map((f: Record<string, unknown>) => {
      const key = `${f.unit}::${f.check}`;
      const occ = occupiedByCheckUnit.get(key) || [];
      const range = resolveUnitScopedQuoteRange(
        sample2.markdown,
        String(f.unit || ''),
        String(f.unitLabel || ''),
        String(f.quote || ''),
        occ,
      );
      if (range) {
        occ.push(range);
        occupiedByCheckUnit.set(key, occ);
      }
      let replacement = typeof f.replacement === 'string' ? f.replacement : '';
      let quote = String(f.quote || '');
      if (!replacement && range) {
        const bounds = computeUnitBlockBounds(
          sample2.markdown,
          `${f.unit} ${f.unitLabel}`,
          range,
        );
        const slice = sample2.markdown.slice(bounds.sliceStart, bounds.sliceEnd);
        const synth = synthesizeContextAwareFallbackFix(slice, sample2.linkedLoMarkdown, {
          checkId: String(f.check),
          targetQuote: quote,
        });
        quote = synth.quote;
        replacement = synth.replacement;
      }
      const finalRange = resolveUnitScopedQuoteRange(
        sample2.markdown,
        String(f.unit || ''),
        String(f.unitLabel || ''),
        quote,
        [],
      );
      return { ...f, quote, replacement, range: finalRange };
    });

    const q6S3 = positioned.find((f) => f.unit === 'q6' && f.check === 'S3')!;
    const q6FbO1 = positioned.find((f) => f.unit === 'q6' && f.check === 'FB-O1')!;
    assert.ok(q6S3.range && q6FbO1.range && q6FbO1.replacement);
    assert.ok(
      q6FbO1.range.end <= q6S3.range.start,
      `P0-1: Sample 2 Q6 FB-O1 (${JSON.stringify(q6FbO1.range)}) must not overlap inside S3's rubric table (${JSON.stringify(q6S3.range)})!`,
    );

    // Apply all Sample 2 fixes bottom-up in a single pass
    const isPostAppend = (x: { quote: string; replacement: string }) =>
      Boolean(x.quote && x.replacement.startsWith(`${x.quote}\n\n`));
    const sorted = positioned
      .filter((x) => x.range && x.replacement)
      .sort(
        (a, b) =>
          b.range!.end - a.range!.end || a.range!.start - b.range!.start || Number(a.rank) - Number(b.rank),
      );
    let s2V2Md = sample2.markdown;
    let i = 0;
    while (i < sorted.length) {
      const grp = [sorted[i]];
      let grpStart = sorted[i].range!.start;
      const grpEnd = sorted[i].range!.end;
      while (
        i + 1 < sorted.length &&
        sorted[i + 1].range!.end === grpEnd &&
        sorted[i + 1].range!.start >= grpStart &&
        isPostAppend(sorted[i + 1] as { quote: string; replacement: string })
      ) {
        i += 1;
        grp.push(sorted[i]);
        grpStart = Math.min(grpStart, sorted[i].range!.start);
      }
      const base = grp.find((x) => !isPostAppend(x as { quote: string; replacement: string }));
      const posts = grp.filter((x) => isPostAppend(x as { quote: string; replacement: string }));
      const combined =
        grp.length === 1
          ? grp[0].replacement
          : `${base ? base.replacement : grp[0].quote}\n\n${posts
              .map((p) => p.replacement.slice(p.quote.length + 2).trim())
              .join('\n\n')}`;
      s2V2Md = s2V2Md.slice(0, grpStart) + combined + s2V2Md.slice(grpEnd);
      i += 1;
    }

    const s2V2 = runDeterministicAudit({
      track: 'assessment_quiz',
      docMarkdown: s2V2Md,
      linkedLoMarkdown: sample2.linkedLoMarkdown,
    });
    const s2V2Score = computeTrackScore({
      rubric,
      track: 'assessment_quiz',
      loContextSatisfied: true,
      expectedUnitsByType: s2V2.expectedUnitsByType,
      unitResults: s2V2.results,
      questions: s2V2.questions,
    });
    assert.equal(s2V2Score.displayScore, 94, `Expected Sample 2 v2 displayScore=94, got ${s2V2Score.displayScore}`);
    assert.equal(s2V2Score.ready, true, 'Sample 2 must reach Ready=true in a single pass!');
  });

  it('P0-2 · Persona 2 & Persona 3: normalizeQuestionFormat + normalizeModelReviewPayload safely handle Live Gemini format strings without crashing, and True/False items score as mcq (94/94 Ready on v2)', () => {
    for (const [rawFmt, expected] of [
      ['Multiple Choice', 'mcq'],
      ['Multiple Choice (Single Select)', 'mcq'],
      ['True/False', 'mcq'],
      ['True or False', 'mcq'],
      ['T/F', 'mcq'],
      ['Short Answer', 'open_ended'],
      ['Free Response', 'open_ended'],
      ['Numeric Input', 'numeric_math'],
      ['Drag and Drop', 'ordering'],
      ['Cloze', 'short_text'],
      ['Fill-in-the-Blank', 'short_text'],
      ['Fill-in-Table', 'multi_input'],
      ['Multi-Select', 'cata'],
    ] as const) {
      assert.equal(normalizeQuestionFormat(rawFmt), expected, `Failed alias: ${rawFmt}`);
      assert.equal(safeNormalizeLlmQuestionFormat(rawFmt), expected);
    }
    assert.equal(
      safeNormalizeLlmQuestionFormat('Unrecognized Experimental Widget'),
      'mcq',
      'Unknown LLM format strings must fall back safely rather than throwing inside normalizeModelReviewPayload',
    );

    const liveNormalized = normalizeModelReviewPayload(
      {
        results: [
          { unit: 'set-1', met: ['S1', 'S2', 'FB-S1', 'FB-S2'], findings: [{ check: 'S5', status: 'not_applicable' }] },
          { unit: 'sec-1', met: ['C1', 'C2', 'C3', 'C4'], findings: [{ check: 'C5', status: 'not_applicable' }] },
          { unit: 'p-q1', met: ['A1', 'A2', 'A5'], findings: [{ check: 'A4', status: 'not_applicable' }] },
        ],
        questions: [
          {
            id: 'q1',
            label: 'Q1 (LO1)',
            rawFormat: 'Multiple Choice',
            role: 'formative',
            met: [
              'S3', 'S4',
              'IWF-01', 'IWF-02', 'IWF-03', 'IWF-04', 'IWF-05', 'IWF-06', 'IWF-07', 'IWF-08', 'IWF-09',
              'IWF-10', 'IWF-11', 'IWF-12', 'IWF-13', 'IWF-14', 'IWF-15', 'IWF-16', 'IWF-17', 'IWF-18', 'IWF-19',
              'FB-M1', 'FB-M2', 'FB-M3', 'FB-M4',
            ],
            findings: [],
          },
        ],
      },
      'assessment_quiz',
      rubric,
      'Live Gemini',
    );
    const liveScore = computeTrackScore({
      rubric,
      track: 'assessment_quiz',
      loContextSatisfied: true,
      expectedUnitsByType: { alignment_pair: ['p-q1'], assessment_set: ['set-1'], section: ['sec-1'] },
      unitResults: liveNormalized.results,
      questions: liveNormalized.questions,
    });
    assert.equal(liveScore.displayScore, 94);
    assert.equal(liveScore.ready, true);

    // Offline True / False item -> classifies as mcq (never open_ended essay!), repairs FB-M1 -> 94/94 Ready on v2!
    const tfQuiz = `# 5th-Grade Cloud Formation Quiz
Purpose: Formative exit ticket.

## Learning Objectives
- **LO1:** Explain how cooling water vapor condenses into liquid cloud droplets.

### Question 1 (LO1)
True or False: Clouds form when rising water vapor cools and condenses into tiny liquid droplets.
Answer: True`;

    const tfV1 = runDeterministicAudit({ track: 'assessment_quiz', docMarkdown: tfQuiz });
    assert.equal(tfV1.questions.length, 1);
    assert.equal(tfV1.questions[0].rawFormat, 'mcq', 'P0-2: True/False item must route to mcq, never open_ended');
    assert.ok(tfV1.questions[0].met.includes('S3'), 'P0-2: Answer: True must satisfy S3');
    const tfFb = tfV1.questions[0].findings.find((f: { check: string }) => f.check === 'FB-M1')!;
    assert.equal(tfFb.quote, 'Answer: True');
    assert.match(tfFb.replacement, /True \(Correct\)/);
    assert.match(tfFb.replacement, /False \(Incorrect\)/);

    const tfV2Md = tfQuiz.replace(tfFb.quote, tfFb.replacement);
    const tfV2 = runDeterministicAudit({ track: 'assessment_quiz', docMarkdown: tfV2Md });
    const tfV2Score = computeTrackScore({
      rubric,
      track: 'assessment_quiz',
      loContextSatisfied: true,
      expectedUnitsByType: tfV2.expectedUnitsByType,
      unitResults: tfV2.results,
      questions: tfV2.questions,
    });
    assert.equal(tfV2Score.displayScore, 94);
    assert.equal(tfV2Score.ready, true);
  });

  it('P0-3 & P1-5 · Persona 1 & Persona 4: Track 3 inline activity omitting Feedback fails P4 (never 94/100 Ready with zero feedback) and reaches 94/94 Ready on v2; IWF-03 "None of the above" preserves Answer: D key without inversion', () => {
    const zeroFbLesson = `# Peer Tutoring Socratic Prompts
## Learning Objectives
- **LO1:** Apply open-ended Socratic questions during peer tutoring sessions.

## Core Strategy
**IF** a tutee pauses on a multi-step problem, **THEN** ask what quantities are known before modeling any formula.

## Quick Check (LO1)
Which tutor prompt best supports tutee metacognition?
- A. "What information does the problem give us, and what step could we test first?" *
- B. "Watch me solve the whole problem on your paper."`;

    const zV1 = runDeterministicAudit({ track: 'lesson_activity', docMarkdown: zeroFbLesson });
    const act1 = zV1.results.find((r: { unit: string }) => r.unit === 'act-1')!;
    const p4 = act1.findings.find((f: { check: string }) => f.check === 'P4');
    assert.ok(p4 && p4.status === 'revise', 'P0-3: Inline activity with zero Feedback line MUST fail P4!');
    assert.equal(p4.quote, '- B. "Watch me solve the whole problem on your paper."');

    const zV1Score = computeTrackScore({
      rubric,
      track: 'lesson_activity',
      loContextSatisfied: true,
      expectedUnitsByType: zV1.expectedUnitsByType,
      unitResults: zV1.results,
      questions: [],
    });
    assert.ok(zV1Score.displayScore < 94, 'Zero-feedback inline check must deduct P4 points on v1');

    const zV2Md = zeroFbLesson.replace(p4.quote, p4.replacement);
    const zV2 = runDeterministicAudit({ track: 'lesson_activity', docMarkdown: zV2Md });
    const zV2Score = computeTrackScore({
      rubric,
      track: 'lesson_activity',
      loContextSatisfied: true,
      expectedUnitsByType: zV2.expectedUnitsByType,
      unitResults: zV2.results,
      questions: [],
    });
    assert.equal(zV2Score.displayScore, 94);
    assert.equal(zV2Score.ready, true);

    // P1-5: Keyed "D. None of the above" + "Answer: D" vs Distractor "D. None of the above" + "Answer: C"
    const notaKeyedQuiz = `# BSN Pharmacology Quiz
Purpose: Formative practice.
## Learning Objectives
- **LO1:** Select first-line anaphylaxis pharmacotherapy.
### Question 1 (LO1)
A patient develops stridor and hypotension (BP 78/44 mmHg) 4 minutes after IV antibiotic start. Which medication should be given first?
- A. Oral diphenhydramine 25 mg
- B. IV famotidine 20 mg
- C. Inhaled albuterol nebulizer only
- D. None of the above
Answer: D
Feedback: Correct / Incorrect.`;

    const nkV1 = runDeterministicAudit({ track: 'assessment_quiz', docMarkdown: notaKeyedQuiz });
    const iwf03Keyed = nkV1.questions[0].findings.find((f: { check: string }) => f.check === 'IWF-03')!;
    assert.ok(
      iwf03Keyed.replacement &&
        !/confuses|opposite\s+relationship|unrelated/i.test(iwf03Keyed.replacement),
      `P1-5: When Answer: D is the marked key, IWF-03 replacement MUST be a positive target-rule key, never a wrong distractor! Got: ${iwf03Keyed.replacement}`,
    );
    const aiSynthKeyed = synthesizeContextAwareFallbackFix(notaKeyedQuiz, '', {
      checkId: 'IWF-03',
      targetQuote: '- D. None of the above',
    });
    assert.ok(
      !/confuses|opposite\s+relationship|unrelated/i.test(aiSynthKeyed.replacement),
      `P1-5: ai-service IWF-03 with Answer: D must synthesize a positive target-rule option! Got: ${aiSynthKeyed.replacement}`,
    );

    const notaDistractorQuiz = notaKeyedQuiz.replace('Answer: D', 'Answer: A');
    const ndV1 = runDeterministicAudit({ track: 'assessment_quiz', docMarkdown: notaDistractorQuiz });
    const iwf03Dist = ndV1.questions[0].findings.find((f: { check: string }) => f.check === 'IWF-03')!;
    assert.ok(
      iwf03Dist.replacement && !/none\s+of\s+the\s+above/i.test(iwf03Dist.replacement),
      'P1-5: Non-key IWF-03 must provide a drop-in misconception distractor',
    );
  });

  it('P0-4, P1-2 & P1-3 · Persona 1, 2, 4 & 5: PK Path C inserts LO0 inside ## Module Learning Objectives without dropping LO1..LO2, O1 "Teachers will cover how..." passes O2 on v2, Track 4 surfaces checkpoint C1 & S2 fix, and Proctored Exam passes S1', () => {
    // P0-4: Track 4 with "## Module Learning Objectives" -> Path C keeps # Title at line 1 and retains LO0 + LO1 + LO2!
    const track4Mod = `# Peer Tutoring Module
## Module Learning Objectives
By the end of this module, learners will be able to:
- **LO1:** Diagnose tutee conceptual bottlenecks using open-ended Socratic questions.
- **LO2:** Scaffold multi-step problem decomposition without giving away answers.

## Section 1: Diagnostic Prompting
**IF** a tutee stalls, **THEN** ask which relationship connects the knowns to the target unknown.

## Quick Check (LO1)
Which prompt diagnoses the bottleneck without spoiling the step?
- A. "Which given value connects to what we need to find?" *
- B. "Multiply 4 by 12 first."
Feedback: **A (Correct):** Prompts relational retrieval. **B (Incorrect):** Gives away the procedure.`;

    const promoted = buildPromotePrerequisiteToLoPreview({
      loDocMarkdown: track4Mod,
      newLoId: 'LO0 (Foundational)',
      proposedLoStatement: 'Distinguish open-ended diagnostic questions from direct procedural hints',
    });
    assert.equal(
      promoted.afterMarkdown.indexOf('# Peer Tutoring Module'),
      0,
      'P0-4: # Title must remain at character 0 (no duplicate ## Learning Objectives prepended above # Title!)',
    );
    const mAudit = runDeterministicAudit({ track: 'full_module', docMarkdown: promoted.afterMarkdown });
    assert.equal(
      mAudit.expectedUnitsByType.objective.length,
      3,
      `P0-4: Track 4 must retain all 3 LOs (LO0, LO1, LO2)! Got: ${JSON.stringify(mAudit.expectedUnitsByType.objective)}`,
    );

    // P1-2: "2. Teachers will cover how clouds form rain." -> O1 fix passes O2 on v2 Recheck, and numbered O3 keeps numbered prefixes!
    const teacherLos = `# 5th-Grade Weather Unit
## Learning Objectives
1. Measure daily air temperature in degrees Celsius using an alcohol thermometer.
2. Teachers will cover how clouds form rain.
3. Identify cloud types, measure rainfall depth, graph weekly totals, and build a rain gauge.`;

    const tV1 = runDeterministicAudit({ track: 'objectives_only', docMarkdown: teacherLos });
    const lo2O1 = tV1.results
      .find((r: { unit: string }) => r.unit === 'lo-2')!
      .findings.find((f: { check: string }) => f.check === 'O1')!;
    const lo3O3 = tV1.results
      .find((r: { unit: string }) => r.unit === 'lo-3')!
      .findings.find((f: { check: string }) => f.check === 'O3')!;
    assert.ok(lo2O1.replacement && /^(?:Explain|Identify|Analyze)/i.test(lo2O1.replacement));

    const tV2Md = teacherLos
      .replace(lo3O3.quote, lo3O3.replacement)
      .replace(lo2O1.quote, lo2O1.replacement);
    const numberedObjectiveLines = tV2Md
      .split('\n')
      .filter((line: string) => !line.startsWith('#') && line.trim().length > 0);
    assert.ok(
      numberedObjectiveLines.length === 6 &&
        numberedObjectiveLines.every((line: string) => /^\d+\.\s+/.test(line.trim())),
      `P1-2: Numbered O1 + O3 fixes must preserve numbered list markers on all 6 lines! Got:\n${tV2Md}`,
    );
    const tV2 = runDeterministicAudit({ track: 'objectives_only', docMarkdown: tV2Md });
    const tV2Score = computeTrackScore({
      rubric,
      track: 'objectives_only',
      loContextSatisfied: true,
      expectedUnitsByType: tV2.expectedUnitsByType,
      unitResults: tV2.results,
      questions: [],
    });
    assert.equal(tV2Score.displayScore, 94, `Expected 94/94 on v2 Objectives Recheck, got ${tV2Score.displayScore}`);
    assert.equal(tV2Score.ready, true);

    // P1-3: Proctored Exam passes S1; Track 4 merges checkpoint quiz C1 untagged question findings + S2 Write Fix resolves orphan LO!
    const proctoredQuiz = `# State Board BSN Licensing Exam (Proctored)
## Learning Objectives
- **LO1:** Prioritize septic shock vasopressor titration.
### Question 1 (LO1)
Which vasopressor is first-line in septic shock?
- A. Norepinephrine *
- B. Dopamine
Feedback:
- A (Correct): Norepinephrine restores MAP via alpha-1 vasoconstriction.
- B (Incorrect): Dopamine carries higher tachyarrhythmia risk.`;
    const prAudit = runDeterministicAudit({ track: 'assessment_quiz', docMarkdown: proctoredQuiz });
    assert.ok(
      prAudit.results.find((r: { unit: string }) => r.unit === 'set-1')!.met.includes('S1'),
      'P1-3: Proctored Licensing Exam title must satisfy S1!',
    );

    const modWithUntaggedQuiz = `${track4Mod}

## Checkpoint Quiz
Scope Note: LO2 omitted from this checkpoint quiz.
### Question 1
Which tutor prompt checks known quantities first?
- A. "What values are given in the stem?" *
- B. "Write 24 on line 1."
Feedback:
- A (Correct): Prompts tutee identification of knowns.
- B (Incorrect): Supplies a direct procedural command.`;

    const mqV1 = runDeterministicAudit({ track: 'full_module', docMarkdown: modWithUntaggedQuiz });
    const modSec1 = mqV1.results.find((r: { unit: string }) => r.unit === 'sec-1')!;
    const modC1 = modSec1.findings.find((f: { check: string }) => f.check === 'C1');
    assert.ok(modC1 && modC1.quote === 'Question 1', 'P1-3: Track 4 sec-1 must surface untagged checkpoint quiz C1!');

    const quizSet1 = mqV1.results.find((r: { unit: string }) => r.unit === 'quiz-set-1')!;
    const modS2 = quizSet1.findings.find((f: { check: string }) => f.check === 'S2')!;
    const s2Fix = synthesizeContextAwareFallbackFix(modWithUntaggedQuiz, '', {
      checkId: 'S2',
      targetQuote: modS2.quote,
    });
    assert.match(s2Fix.replacement, /### Question 2 \(LO2\)/);
  });

  it('P1-1, P1-4, P1-6, P2-1 & P2-2 · Google Docs <ol type="A"> & Word .docx numbering.xml Lists, Sequential LCS Diff on Duplicate Lines, PK Snapshot Isolation & CSS Token Hygiene', () => {
    // P1-1a: Google Docs <ol type="A"> / upper-alpha paste -> preserves A. / B. / C. / D. MCQ options!
    const gdocAlphaHtml = `<h1>5th-Grade Science Quiz</h1><p>Purpose: Formative check.</p><h2>Learning Objectives</h2><ul><li><strong>LO1:</strong> Explain cloud condensation.</li></ul><h3>Question 1 (LO1)</h3><p>What forms clouds when warm water vapor rises and cools?</p><ol style="list-style-type: upper-alpha"><li>Condensation into tiny liquid water droplets *</li><li>Melting of solid rock</li><li>Boiling of nitrogen gas</li><li>Sublimation of dry sand</li></ol>`;
    const alphaMd = htmlToCleanMarkdown(gdocAlphaHtml);
    assert.match(alphaMd, /A\. Condensation into tiny liquid water droplets \*/);
    assert.match(alphaMd, /D\. Sublimation of dry sand/);
    const alphaAudit = runDeterministicAudit({ track: 'assessment_quiz', docMarkdown: alphaMd });
    assert.equal(alphaAudit.questions[0].rawFormat, 'mcq', 'P1-1: Google Docs upper-alpha <ol> must classify as mcq!');

    // P1-1b: Word .docx with word/numbering.xml (numId 1 = upperLetter, numId 2 = decimal) -> contiguous A..C & 1..3 lists!
    const numberingXml = `<w:numbering>
      <w:abstractNum w:abstractNumId="10"><w:lvl w:ilvl="0"><w:numFmt w:val="upperLetter"/></w:lvl></w:abstractNum>
      <w:abstractNum w:abstractNumId="20"><w:lvl w:ilvl="0"><w:numFmt w:val="decimal"/></w:lvl></w:abstractNum>
      <w:num w:numId="1"><w:abstractNumId w:val="10"/></w:num>
      <w:num w:numId="2"><w:abstractNumId w:val="20"/></w:num>
    </w:numbering>`;
    const documentXml = `<w:body>
      <w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t>SBAR Escalation Quiz</w:t></w:r></w:p>
      <w:p><w:pPr><w:pStyle w:val="Heading2"/></w:pPr><w:r><w:t>Learning Objectives</w:t></w:r></w:p>
      <w:p><w:r><w:t>- LO1: Sequence SBAR clinical escalation handoffs.</w:t></w:r></w:p>
      <w:p><w:pPr><w:pStyle w:val="Heading3"/></w:pPr><w:r><w:t>Question 1 (LO1)</w:t></w:r></w:p>
      <w:p><w:r><w:t>Which SBAR component comes first?</w:t></w:r></w:p>
      <w:p><w:pPr><w:numPr><w:ilvl w:val="0"/><w:numId w:val="1"/></w:numPr></w:pPr><w:r><w:t>Situation *</w:t></w:r></w:p>
      <w:p><w:pPr><w:numPr><w:ilvl w:val="0"/><w:numId w:val="1"/></w:numPr></w:pPr><w:r><w:t>Background</w:t></w:r></w:p>
      <w:p><w:pPr><w:numPr><w:ilvl w:val="0"/><w:numId w:val="1"/></w:numPr></w:pPr><w:r><w:t>Recommendation</w:t></w:r></w:p>
      <w:p><w:pPr><w:pStyle w:val="Heading3"/></w:pPr><w:r><w:t>Question 2 (LO1 · Ordering)</w:t></w:r></w:p>
      <w:p><w:r><w:t>Put the SBAR steps in order:</w:t></w:r></w:p>
      <w:p><w:pPr><w:numPr><w:ilvl w:val="0"/><w:numId w:val="2"/></w:numPr></w:pPr><w:r><w:t>First, state the patient Situation.</w:t></w:r></w:p>
      <w:p><w:pPr><w:numPr><w:ilvl w:val="0"/><w:numId w:val="2"/></w:numPr></w:pPr><w:r><w:t>Next, summarize relevant Background.</w:t></w:r></w:p>
      <w:p><w:pPr><w:numPr><w:ilvl w:val="0"/><w:numId w:val="2"/></w:numPr></w:pPr><w:r><w:t>Finally, state your Recommendation.</w:t></w:r></w:p>
      <w:p><w:r><w:t>Answer: 1 -&gt; 2 -&gt; 3</w:t></w:r></w:p>
    </w:body>`;
    const docxMd = docxXmlToCleanMarkdown(documentXml, 'SBAR Quiz', numberingXml);
    assert.match(docxMd, /A\. Situation \*\nB\. Background\nC\. Recommendation/);
    assert.match(docxMd, /1\. First, state the patient Situation\.\n2\. Next, summarize relevant Background\.\n3\. Finally, state your Recommendation\./);
    const docxAudit = runDeterministicAudit({ track: 'assessment_quiz', docMarkdown: docxMd });
    assert.equal(docxAudit.questions.length, 2);
    assert.equal(docxAudit.questions[0].rawFormat, 'mcq');
    assert.equal(docxAudit.questions[1].rawFormat, 'ordering');
    assert.ok(
      docxAudit.questions[1].findings.some((f: { check: string }) => f.check === 'ORD-05'),
      'P1-1: Contiguous .docx numbered Ordering steps must trigger ORD-05 temporal cue detection!',
    );

    // P1-6: Sequential LCS diff preserves deleted duplicate "Feedback: Correct / Incorrect." and aligns top insertions
    const v1Doc = `# Quiz\n\n### Q1\n\nFeedback: Correct / Incorrect.\n\n### Q2\n\nFeedback: Correct / Incorrect.`;
    const v2Doc = `## Prerequisite Refresher\nBridge text.\n\n# Quiz\n\n### Q1\n\nFeedback: **A (Correct):** Explains why.\n\n### Q2\n\nFeedback: Correct / Incorrect.`;
    const hunks = computeSequentialBlockDiffHunks(v1Doc, v2Doc, 'Document');
    assert.equal(hunks.length, 2);
    assert.equal(hunks[0].del, '');
    assert.match(hunks[0].add, /^## Prerequisite Refresher/);
    assert.equal(hunks[1].del, 'Feedback: Correct / Incorrect.');
    assert.match(hunks[1].add, /^Feedback: \*\*A \(Correct\):\*\*/);

    // Static verification of P1-4, P2-1, and P2-2 in web/app.js & styles.css
    const appJsText = readFileSync(resolve(__dirname, '../../../web/app.js'), 'utf8');
    const cssText = readFileSync(resolve(__dirname, '../../../styles.css'), 'utf8');

    assert.ok(
      appJsText.includes('pkAudit: structuredClone(state.pkAudit)') &&
        appJsText.includes('state.pkAudit = structuredClone(snap.pkAudit)'),
      'P1-4: savedAuditSnapshot must isolate and restore per-version pkAudit across #version-select',
    );
    assert.ok(
      /\.paper-sheet\s*\{[\s\S]*?overflow:\s*visible;/.test(cssText) &&
        appJsText.includes('aboveTopPx') &&
        appJsText.includes('belowTopPx + popHeight > sheetRect.height - 12'),
      'P2-1: .paper-sheet must allow overflow: visible and openInlineHighlightPopover must flip above bottom-edge marks',
    );
    const definedVars = new Set(
      Array.from(cssText.matchAll(/(--[a-zA-Z0-9-]+)\s*:/g)).map((m) => m[1]),
    );
    const referencedVars = Array.from(cssText.matchAll(/var\(\s*(--[a-zA-Z0-9-]+)/g)).map(
      (m) => m[1],
    );
    const undefinedVars = referencedVars.filter((v) => !definedVars.has(v));
    assert.deepEqual(
      undefinedVars,
      [],
      `P2-2: styles.css must have zero undefined CSS custom properties! Found: ${undefinedVars.join(', ')}`,
    );
  });
});

describe('Suite 19 · v0.8.7 Round-8 PK Path A Recheck Safety, Unheaded/Numbered Segmentation, OLI Tokamak Table Integrity, Short-Text & Unkeyed S3 Gates, Draft-LO/Export Roundtrip & KLI-PK Live Sync', () => {
  it('P0-1 · Persona 1 & Persona 4: PK Path A (Insert AI Refresher) + Recheck preserves 100% of Track 2 ### Question items and Track 3 ### Quick Check activities, reaching 100/100 Ready', async () => {
    configureConnection({ proxyUrl: '' });

    // 1. Track 2 Quiz with ### Question 1 (no --- before Question 1)
    const sepsisQuiz = `# BSN Sepsis Pharmacology Quiz
Purpose: Formative practice quiz.

## Target Learning Objectives
- **LO1:** Select first-line vasopressor therapy in fluid-refractory septic shock.

### Question 1 (LO1)
Which vasopressor is first-line for septic shock with MAP 54 mmHg after 30 mL/kg crystalloids?
- A. Dopamine
- B. Norepinephrine *
- C. Phenylephrine

Feedback:
- B (Correct): Norepinephrine restores vascular tone via alpha-1 agonism with lower arrhythmia risk.
- A (Incorrect): Dopamine increases tachyarrhythmia mortality.
- C (Incorrect): Pure alpha-1 vasoconstriction can reduce stroke volume.`;

    const remQuiz = await executeAuditAction({
      action: 'remediation_draft',
      track: 'assessment_quiz',
      docMarkdown: sepsisQuiz,
      rubric,
      extraContext: { openGapStatements: ['Convert mcg/kg/min to mL/hr'] },
    });
    const placedQuiz = buildRemediationPlacementPreview({
      placement: 'inline_section',
      currentDocTitle: 'BSN Sepsis Quiz',
      currentDocMarkdown: sepsisQuiz,
      remediationMarkdown: remQuiz.remediationMarkdown,
    });
    const qV2Audit = runDeterministicAudit({
      track: 'assessment_quiz',
      docMarkdown: placedQuiz.updatedCurrentDocMarkdown,
    });
    assert.equal(
      qV2Audit.questions.length,
      1,
      'P0-1: Track 2 ### Question 1 must NEVER be swallowed by ## Prerequisite Refresher on v2 Recheck!',
    );
    const resolvedPk = {
      auditHasRun: true,
      items: [
        {
          pkId: 'pk-1',
          statement: 'Convert mcg/kg/min to mL/hr',
          kliType: 'skill' as const,
          sourceType: 'assessment_bank' as const,
          requiredBy: [{ unit: 'Q1' }],
          whyNeeded: 'Assumed by dosing prompt.',
        },
      ],
      excludedItems: [],
      triage: {
        'pk-1': {
          decision: 'some_lack' as const,
          resolution: {
            path: 'ai_remediation' as const,
            placement: 'inline_section' as const,
            targetDocId: 'v1',
            appliedVersionId: 'v2',
            recheckStatus: 'meets' as const,
          },
        },
      },
    };
    const qV2Score = computeTrackScore({
      rubric,
      track: 'assessment_quiz',
      loContextSatisfied: true,
      expectedUnitsByType: qV2Audit.expectedUnitsByType,
      unitResults: qV2Audit.results,
      questions: qV2Audit.questions,
      priorKnowledgeAudit: resolvedPk,
    });
    assert.equal(qV2Score.displayScore, 100);
    assert.equal(qV2Score.ready, true);

    // 2. Track 3 Lesson structured with ### headings (### Worked Example + ### Quick Check)
    const socraticLesson = `# Peer Tutoring Socratic Prompts
## Target Learning Objectives
- **LO1:** Formulate open-ended Socratic prompts that diagnose student misconceptions.

### Worked Example: Probing Instead of Telling
**IF** a tutee gets stuck on an algebra sign error, **THEN** ask them to explain what happens to each term when multiplying by -1 rather than giving the answer.

### Quick Check (LO1)
Which tutor response best preserves productive struggle?
- A. "Multiply both terms by -1 to get -2x + 6."
- B. "Walk me through what happens to the second sign when we distribute -1." *

Feedback: **B (Correct):** Prompts the student to self-diagnose the distribution rule. **A (Incorrect):** Bottoms out immediately.`;

    const placedLesson = buildRemediationPlacementPreview({
      placement: 'inline_section',
      currentDocTitle: 'Peer Tutoring Lesson',
      currentDocMarkdown: socraticLesson,
      remediationMarkdown:
        '### 1. Quick Bridge: Distributive Sign Rules\n- **Core Idea:** Multiplying a sum by -1 flips each term sign.',
    });
    const lV2Audit = runDeterministicAudit({
      track: 'lesson_activity',
      docMarkdown: placedLesson.updatedCurrentDocMarkdown,
    });
    assert.deepEqual(
      lV2Audit.expectedUnitsByType.activity,
      ['act-1'],
      'P0-1: Track 3 ### Quick Check (LO1) must NEVER be swallowed by ## Prerequisite Refresher on v2 Recheck!',
    );
    const lV2Score = computeTrackScore({
      rubric,
      track: 'lesson_activity',
      loContextSatisfied: true,
      expectedUnitsByType: lV2Audit.expectedUnitsByType,
      unitResults: lV2Audit.results,
      questions: [],
      priorKnowledgeAudit: resolvedPk,
    });
    assert.equal(lV2Score.displayScore, 100);
    assert.equal(lV2Score.ready, true);
  });

  it('P0-2 · Persona 2 & Persona 5: segments unheaded 1-question Exit Tickets (MCQ, True/False, Fill-in-Blank) cleanly and never grades numbered Learning Objectives as unrubriced Open-Ended essays', () => {
    // 1. Unheaded 1-question Exit Ticket
    const unheadedExit = `# Exit Ticket: Water Cycle
## Learning Objectives
- **LO1:** Explain how solar energy drives evaporation.

What causes liquid ocean water to turn into water vapor? (LO1)
A. Heating from the Sun *
B. Gravity from the Moon
C. Ocean tides
D. Wind waves`;

    assert.equal(
      checkInputSufficiencyGate({ track: 'assessment_quiz', docMarkdown: unheadedExit }).sufficient,
      true,
    );
    const unhV1 = runDeterministicAudit({ track: 'assessment_quiz', docMarkdown: unheadedExit });
    assert.equal(unhV1.questions.length, 1, 'P0-2: Unheaded 1-question Exit Ticket must detect 1 question');
    assert.equal(unhV1.questions[0].rawFormat, 'mcq');
    const fbFix = unhV1.questions[0].findings.find((f: { check: string }) => f.check === 'FB-M1')!;
    const unhV2Md = unheadedExit.replace(fbFix.quote, fbFix.replacement);
    const unhV2 = runDeterministicAudit({ track: 'assessment_quiz', docMarkdown: unhV2Md });
    const unhV2Score = computeTrackScore({
      rubric,
      track: 'assessment_quiz',
      loContextSatisfied: true,
      expectedUnitsByType: unhV2.expectedUnitsByType,
      unitResults: unhV2.results,
      questions: unhV2.questions,
    });
    assert.equal(unhV2Score.displayScore, 94);
    assert.equal(unhV2Score.ready, true);

    // Unheaded "True or False" statement and Fill-in-the-Blank pass Track 2 sufficiency & segment cleanly
    const unheadedTf = `# Weather Quick Check\n## Learning Objectives\n- **LO1:** Distinguish condensation from evaporation.\n\nTrue or False: Clouds form when rising water vapor cools and condenses into liquid droplets. (LO1)\nAnswer: True`;
    assert.equal(
      checkInputSufficiencyGate({ track: 'assessment_quiz', docMarkdown: unheadedTf }).sufficient,
      true,
    );
    assert.equal(
      runDeterministicAudit({ track: 'assessment_quiz', docMarkdown: unheadedTf }).questions.length,
      1,
    );

    const unheadedBlank = `# SBAR Exit Ticket\n## Learning Objectives\n- **LO1:** Identify SBAR components.\n\nIn SBAR, vital signs belong in the ______ section. (LO1)\nAnswer: Assessment`;
    assert.equal(
      checkInputSufficiencyGate({ track: 'assessment_quiz', docMarkdown: unheadedBlank }).sufficient,
      true,
    );
    assert.equal(
      runDeterministicAudit({ track: 'assessment_quiz', docMarkdown: unheadedBlank }).questions.length,
      1,
    );

    // 2. Numbered Learning Objectives above a numbered quiz (both with and without ## Quiz Items subheading)
    const numberedLoQuiz = `# Fractions Formative Quiz
## Learning Objectives
1. Identify equivalent fractions using visual models.
2. Simplify fractions to lowest terms using greatest common factors.

## Quiz Items
1. (LO1) Which fraction is equivalent to 1/2?
A. 2/4 *
B. 1/4
C. 3/4
Feedback: **A (Correct):** Dividing numerator and denominator of 2/4 by 2 gives 1/2. **B/C (Incorrect):** Differ in proportion.`;

    const strippedBody = stripEmbeddedObjectivesBlockForQuiz(numberedLoQuiz);
    assert.ok(!strippedBody.includes('Identify equivalent fractions'), 'Numbered LO1 must be stripped');
    assert.ok(!strippedBody.includes('Simplify fractions to lowest terms'), 'Numbered LO2 must be stripped');

    const numAudit = runDeterministicAudit({ track: 'assessment_quiz', docMarkdown: numberedLoQuiz });
    assert.equal(
      numAudit.questions.length,
      1,
      'P0-2: Numbered Learning Objectives must NEVER be graded as fake open_ended quiz questions!',
    );
    assert.equal(numAudit.questions[0].rawFormat, 'mcq');
    const numScore = computeTrackScore({
      rubric,
      track: 'assessment_quiz',
      loContextSatisfied: true,
      expectedUnitsByType: numAudit.expectedUnitsByType,
      unitResults: numAudit.results,
      questions: numAudit.questions,
    });
    assert.equal(numScore.displayScore, 94);
    assert.equal(numScore.ready, true);
  });

  it('P0-3 & P1-2 · Persona 3: OLI Tokamak | CustomElement | missing-feedback Write Fix appends single-line pipe rows without severing the table (94/94 Ready), and untagged CATA folds C1 cleanly', () => {
    const tokamakNoFb = `# OLI Practice Check
Purpose: Formative practice.

## Target Learning Objectives
- **LO1:** Distinguish randomized experiments from observational studies.

| CustomElement | MCQ |
| --- | --- |
| Purpose | Formative |
| LO | LO1 |
| Stem | Which study design randomly assigns participants to conditions? |
| Choice1 | Randomized controlled trial |
| Choice2 | Observational cohort study |
| Correct | Choice1 |`;

    const tkV1 = runDeterministicAudit({ track: 'assessment_quiz', docMarkdown: tokamakNoFb });
    const fbM1 = tkV1.questions[0].findings.find((f: { check: string }) => f.check === 'FB-M1')!;
    assert.equal(
      fbM1.quote,
      '| Correct | Choice1 |',
      'P0-3: Missing-FB Tokamak finding must anchor onto lastTableRow, never row 1 | CustomElement | MCQ |!',
    );

    const writeFixRes = synthesizeContextAwareFallbackFix(tokamakNoFb, '', {
      checkId: 'FB-M1',
      targetQuote: fbM1.quote,
    });
    assert.ok(
      !writeFixRes.replacement.includes('\n\n'),
      'P0-3: Tokamak table feedback append must NEVER insert blank lines inside | CustomElement | table!',
    );
    assert.match(writeFixRes.replacement, /\|\s*Feedback1\s*\|/);
    assert.match(writeFixRes.replacement, /\|\s*Feedback2\s*\|/);

    const tkV2Md = tokamakNoFb.replace(writeFixRes.quote, writeFixRes.replacement);
    const reparsed = parseOliTokamakQuestions(tkV2Md);
    assert.equal(reparsed.length, 1);
    assert.equal(reparsed[0].choices.length, 2, 'All Tokamak Choice rows must stay intact!');
    assert.ok(reparsed[0].stem.includes('randomly assigns'));

    const tkV2 = runDeterministicAudit({ track: 'assessment_quiz', docMarkdown: tkV2Md });
    const tkV2Score = computeTrackScore({
      rubric,
      track: 'assessment_quiz',
      loContextSatisfied: true,
      expectedUnitsByType: tkV2.expectedUnitsByType,
      unitResults: tkV2.results,
      questions: tkV2.questions,
    });
    assert.equal(tkV2Score.displayScore, 94);
    assert.equal(tkV2Score.ready, true);

    // P1-2: Untagged formative CATA injects (LO1) into CATA-01 heading and folds co-resolved sec-1 C1
    const untaggedCata = `# HIPAA Compliance Practice
Purpose: Formative check.

## Target Learning Objectives
- **LO1:** Identify direct patient identifiers under HIPAA Safe Harbor.

### Question 1 (Check All That Apply)
Select all that apply: Which fields are direct HIPAA identifiers?
- [x] Medical record number (MRN)
- [x] Patient street address
- [ ] Hospital department name`;

    const ucV1 = runDeterministicAudit({ track: 'assessment_quiz', docMarkdown: untaggedCata });
    const rawBuilt = [
      ...ucV1.results.flatMap((r: { unit: string; findings: Array<Record<string, unknown>> }) =>
        r.findings
          .filter((f) => f.status !== 'not_applicable' && f.status !== 'meets')
          .map((f, idx) => ({ id: `${r.unit}-${idx}`, unit: r.unit, ...f })),
      ),
      ...ucV1.questions.flatMap((q: { id: string; findings: Array<Record<string, unknown>> }) =>
        q.findings
          .filter((f) => f.status !== 'not_applicable' && f.status !== 'meets')
          .map((f, idx) => ({ id: `${q.id}-${idx}`, unit: q.id, ...f })),
      ),
    ];
    const folded = foldCoResolvedFindings(rawBuilt);
    assert.equal(
      folded.length,
      1,
      `P1-2: Untagged formative CATA must fold CATA-02/FB-C1 AND sec-1 C1 into 1 single CATA-01 card! Got: ${folded.map((x: { check: string }) => x.check).join(', ')}`,
    );
    assert.equal(folded[0].check, 'CATA-01');
    assert.match(folded[0].replacement, /\bLO1\b/);

    const ucV2Md = untaggedCata.replace(folded[0].quote, folded[0].replacement);
    const ucV2 = runDeterministicAudit({ track: 'assessment_quiz', docMarkdown: ucV2Md });
    const ucV2Score = computeTrackScore({
      rubric,
      track: 'assessment_quiz',
      loContextSatisfied: true,
      expectedUnitsByType: ucV2.expectedUnitsByType,
      unitResults: ucV2.results,
      questions: ucV2.questions,
    });
    assert.equal(ucV2Score.displayScore, 94);
    assert.equal(ucV2Score.ready, true);
  });

  it('P0-4 & P1-5 · Persona 4 & Persona 5: classifies concise "Answer: Background" Short-Text without ___ as short_text (94/94 Ready), blocks Ready on unkeyed CATA/Numeric/Short-Text items, and writes worked numeric P4 inline feedback', () => {
    // 1. Keyed Short-Text item without underscores
    const sbarShortText = `# SBAR Handoff Formative Check
## Target Learning Objectives
- **LO1:** Apply the SBAR clinical handoff protocol.

### Question 1 (LO1)
In the SBAR clinical handoff framework, what single word does the letter "B" stand for?
Answer: Background`;

    const stV1 = runDeterministicAudit({ track: 'assessment_quiz', docMarkdown: sbarShortText });
    assert.equal(
      stV1.questions[0].rawFormat,
      'short_text',
      'P0-4: Concise "Answer: Background" item must classify as short_text, never open_ended!',
    );
    assert.ok(stV1.questions[0].met.includes('S3'), 'Keyed short_text item must earn S3');

    const txt03 = stV1.questions[0].findings.find((f: { check: string }) => f.check === 'TXT-03')!;
    const fbT2 = stV1.questions[0].findings.find((f: { check: string }) => f.check === 'FB-T2')!;
    // Merge end-aligned TXT-03 + FB-T2 on "Answer: Background"
    const mergedStV2Md = sbarShortText.replace(
      'Answer: Background',
      `${txt03.replacement}\n\n${fbT2.replacement.slice('Answer: Background\n\n'.length)}`,
    );
    const stV2 = runDeterministicAudit({ track: 'assessment_quiz', docMarkdown: mergedStV2Md });
    const stV2Score = computeTrackScore({
      rubric,
      track: 'assessment_quiz',
      loContextSatisfied: true,
      expectedUnitsByType: stV2.expectedUnitsByType,
      unitResults: stV2.results,
      questions: stV2.questions,
    });
    assert.equal(stV2Score.displayScore, 94);
    assert.equal(stV2Score.ready, true);

    // 2. Unkeyed CATA, Numeric, and Short-Text items MUST fail S3 and block Ready!
    const unkeyedBank = `# Summative Compliance Quiz
## Target Learning Objectives
- **LO1:** Diagnose regression plots and compute residuals.

### Question 1 (LO1 · Check All That Apply — Summative)
Select all that apply: Which features indicate OLS assumption violations?
- [ ] Funnel spread
- [ ] Curved U-shape
- [ ] Random horizontal cloud
Feedback: Statement-level key check.

### Question 2 (LO1 · Numeric Input — Summative)
Given y = 11.0 and y_hat = 9.65, compute the residual e = y - y_hat (round to 2 decimal places, ±0.02).
Feedback: Worked steps: e = 11.0 - 9.65 = 1.35; watch sign reversal (-1.35).

### Question 3 (LO1 · Summative)
Fill in the blank: Non-constant residual variance across fitted values is called ______.
Feedback: **Target concept:** Heteroscedasticity. **Near-miss contrast:** Distinguish from homoscedasticity.`;

    const unkAudit = runDeterministicAudit({ track: 'assessment_quiz', docMarkdown: unkeyedBank });
    for (const q of unkAudit.questions) {
      const s3Finding = q.findings.find((f: { check: string }) => f.check === 'S3');
      assert.ok(s3Finding, `P0-4: Unkeyed ${q.rawFormat} (${q.id}) must flag S3 Ready Blocker!`);
      assert.ok(s3Finding.replacement, `P0-4: Unkeyed ${q.rawFormat} S3 must include a candidate key replacement!`);
    }
    const unkScore = computeTrackScore({
      rubric,
      track: 'assessment_quiz',
      loContextSatisfied: true,
      expectedUnitsByType: unkAudit.expectedUnitsByType,
      unitResults: unkAudit.results,
      questions: unkAudit.questions,
    });
    assert.equal(unkScore.ready, false, 'Unkeyed closed-format items must NEVER earn Ready = true!');

    // 3. P1-5: Track 3 inline numeric check ("Answer: 300") gets worked-step Feedback: (not Self-Check Criteria)
    const dripLesson = `# IV Drip Rate Lesson
## Target Learning Objectives
- **LO1:** Calculate IV pump rates in mL/hr from ordered volume and time.

## Worked Example
**Step 1:** Divide 1,000 mL by 4 hr = 250 mL/hr.

## Quick Check (LO1)
A patient is ordered 600 mL normal saline over 2 hours. Enter the pump rate in mL/hr:
Answer: 300`;

    const dripV1 = runDeterministicAudit({ track: 'lesson_activity', docMarkdown: dripLesson });
    const p4 = dripV1.results
      .find((r: { unit: string }) => r.unit === 'act-1')!
      .findings.find((f: { check: string }) => f.check === 'P4')!;
    assert.match(p4.replacement, /Feedback: \*\*Worked Setup \(300\):\*\*/);
    assert.ok(!p4.replacement.includes('Self-Check Criteria'));

    const dripV2 = runDeterministicAudit({
      track: 'lesson_activity',
      docMarkdown: dripLesson.replace(p4.quote, p4.replacement),
    });
    const dripV2Score = computeTrackScore({
      rubric,
      track: 'lesson_activity',
      loContextSatisfied: true,
      expectedUnitsByType: dripV2.expectedUnitsByType,
      unitResults: dripV2.results,
      questions: [],
    });
    assert.equal(dripV2Score.displayScore, 94);
    assert.equal(dripV2Score.ready, true);
  });

  it('P1-1, P1-3, P1-4, P1-6, P2-1 & P2-2 · Draft Candidate LOs + Export .md Roundtrip, ai_proposed KC Scope Parity, DG-01..04 Guidance & Studio UI Guards', async () => {
    configureConnection({ proxyUrl: '' });

    // 1. P1-1: draft_los filters # Title and bulletless A. Choice *, producing 94/94 Ready Track 1 LOs + lossless Export .md roundtrip
    const rawWaterQuiz = `# 5th Grade Water Cycle Exit Ticket

### Question 1
What causes ocean water to evaporate?
A. Heating from the Sun *
B. Gravity from the Moon
C. Tides
D. Wind`;

    const drafted = await executeAuditAction({
      action: 'draft_los',
      track: 'assessment_quiz',
      docMarkdown: rawWaterQuiz,
      rubric,
    });
    assert.ok(!drafted.candidateLosMarkdown.includes('5th Grade Water Cycle Exit Ticket'));
    assert.ok(!drafted.candidateLosMarkdown.includes('Heating from the Sun *'));
    assert.match(drafted.candidateLosMarkdown, /- \*\*LO1:\*\* Explain what causes ocean water to evaporate\./);

    const loQualityAudit = runDeterministicAudit({
      track: 'objectives_only',
      docMarkdown: drafted.candidateLosMarkdown,
    });
    const loQualityScore = computeTrackScore({
      rubric,
      track: 'objectives_only',
      loContextSatisfied: true,
      expectedUnitsByType: loQualityAudit.expectedUnitsByType,
      unitResults: loQualityAudit.results,
      questions: [],
    });
    assert.equal(
      loQualityScore.displayScore,
      94,
      'P1-1: Drafted candidate LOs must score 94/94 Ready on Track 1 with zero compound-verb or framing defects!',
    );

    const exportedMd = buildExportableDocumentMarkdown(rawWaterQuiz, drafted.candidateLosMarkdown);
    assert.equal(
      checkMissingLoGate({ track: 'assessment_quiz', docMarkdown: exportedMd }).readyToReview,
      true,
      'P1-1: Exported .md must embed external Reference LOs so re-uploading passes the Missing-LO Gate!',
    );
    assert.equal(
      runDeterministicAudit({ track: 'assessment_quiz', docMarkdown: exportedMd }).questions.length,
      1,
    );

    // 2. P1-3: reconcileKliKcScope defaults undecided ai_proposed KCs to confirmedInScope (matching UI aria-pressed="true")
    const kcRec = reconcileKliKcScope(
      [
        {
          kcId: 'kc-1',
          loUnit: 'LO1',
          statement: 'Explain how solar heating drives evaporation',
          kliType: 'principle',
          origin: 'ai_proposed',
        },
      ],
      {},
    );
    assert.equal(kcRec.confirmedInScope.length, 1);
    assert.equal(kcRec.pendingProposed.length, 0);

    // 3. P1-6: DG-01..04 canonical guidance & fallback rewrites
    for (const dgId of ['DG-01', 'DG-02', 'DG-03', 'DG-04'] as const) {
      const g = getCheckGuidance(dgId, 'revise');
      assert.equal(g.impact, 'low');
      assert.ok(!g.headline.includes(`Resolve ${dgId}`), `${dgId} must have dedicated headline`);
      const dgFix = synthesizeContextAwareFallbackFix('# Module Overview', '', {
        checkId: dgId,
        targetQuote: '# Module Overview',
      });
      assert.ok(!dgFix.replacement.includes('> **Revision Note'), `${dgId} must not emit generic Revision Note`);
    }

    // 4. Static checks for P1-3, P1-4, P2-1, P2-2 in web/app.js, web/studio-state.js & styles.css
    const appJsText = readFileSync(resolve(__dirname, '../../../web/app.js'), 'utf8');
    const studioStateText = readFileSync(
      resolve(__dirname, '../../../web/studio-state.js'),
      'utf8',
    );
    const cssText = readFileSync(resolve(__dirname, '../../../styles.css'), 'utf8');

    assert.ok(
      studioStateText.includes('export function buildMergedAcceptedSpliceGroups') &&
        appJsText.includes('buildMergedAcceptedSpliceGroups(v.markdown, accepted)') &&
        studioStateText.includes('[Staged ${acceptedItems.length} Combined Fixes ✓]'),
      'P1-4: #modal-diff, Apply, and Annotated View must share merged splice groups',
    );
    assert.ok(
      appJsText.includes('preservedTriage') &&
        appJsText.includes('Marked as Assumed Prerequisite in KLI KC Scope Check.'),
      'P1-3: PK re-audit must preserve existing triage/exclusions and live-sync Assumed Prerequisite -> PK toggles',
    );
    assert.ok(
      studioStateText.includes('<hr class="annotated-hr" />') &&
        studioStateText.includes('<ol type="A" class="annotated-alpha-list">') &&
        /\.diff-add\s*\{[\s\S]*?white-space:\s*pre-wrap;/.test(cssText),
      'P2-1: Annotated View must render <hr>, <ol type="A">, and multi-line .diff-add wrapping',
    );
    assert.ok(
      !appJsText.includes('v0.8.5') && !appJsText.includes('v0.8.6'),
      'P2-2: web/app.js must contain zero stale hardcoded v0.8.5 / v0.8.6 version strings',
    );
  });
});

describe('Suite 20 · v0.8.8 Round-9 Parenthetical-Safe O3 & PK Path C Roundtrip, OLI Torus Embedded Formative & Summative Support, 7-Format S3 Parity, Verbatim-Anchor Append Safety & Upload/Quota Guards', () => {
  it('P0-1 & P1-2 · PK Path C Promoted Prerequisites Pass O3 on v2 Recheck (100/100 Ready), Parentheticals Stay Intact on Compound O3 Splits, and O4/O6 Write Fixes Roundtrip Cleanly', () => {
    // 1. P0-1: Promote pk-cond-prob, pk-2x2-confusion, and pk-privacy-compliance via Path C -> all 3 must pass O1..O6 on v2 Recheck!
    const baseLoDoc = `# Clinical & Compliance Screening Module
## Learning Objectives
- **LO1:** Compute positive predictive values from natural-frequency screening cohorts.`;

    const pkItems = generateDeterministicPriorKnowledge({
      track: 'objectives_only',
      docMarkdown: `${baseLoDoc}\nBayes posterior base-rate true positives HIPAA PHI`,
    });
    const targetIds = new Set(['pk-cond-prob', 'pk-2x2-confusion', 'pk-privacy-compliance']);
    const promotedSet = pkItems.filter((p: { pkId: string }) => targetIds.has(p.pkId));
    assert.equal(promotedSet.length, 3, 'Should generate all 3 target PK rules');

    let promotedDoc = baseLoDoc;
    promotedSet.forEach((item: { statement: string }, idx: number) => {
      const preview = buildPromotePrerequisiteToLoPreview({
        loDocMarkdown: promotedDoc,
        newLoId: `LO0${String.fromCharCode(97 + idx)}`,
        proposedLoStatement: item.statement,
      });
      promotedDoc = preview.afterMarkdown;
    });

    const v2Audit = runDeterministicAudit({ track: 'objectives_only', docMarkdown: promotedDoc });
    assert.equal(v2Audit.expectedUnitsByType.objective.length, 4);

    const triageMap: Record<
      string,
      {
        decision: 'most_lack';
        resolution: { path: 'promoted_to_lo'; appliedVersionId: string; promotedLoText: string };
      }
    > = {};
    for (const p of promotedSet) {
      triageMap[p.pkId] = {
        decision: 'most_lack',
        resolution: {
          path: 'promoted_to_lo',
          appliedVersionId: 'v2',
          promotedLoText: p.statement,
        },
      };
    }
    const pkInput = {
      auditHasRun: true,
      items: promotedSet,
      triage: triageMap,
    };
    const v2Score = computeTrackScore({
      rubric,
      track: 'objectives_only',
      loContextSatisfied: true,
      expectedUnitsByType: v2Audit.expectedUnitsByType,
      unitResults: v2Audit.results,
      questions: [],
      priorKnowledgeAudit: pkInput,
    });
    assert.equal(
      v2Score.displayScore,
      100,
      'P0-1: PK Path C promoted prerequisites with parentheticals/4-noun classifications must score 100/100 Ready on v2!',
    );
    assert.equal(v2Score.ready, true);

    // 2. P0-1: Real multi-verb compound LO containing parenthetical commas keeps (...) intact inside split clause
    const compoundWithParens = `## Learning Objectives\n- **LO1:** Diagnose residual patterns (e.g., funnel spread, curvature, leverage), compute HC3 standard errors, and rewrite inference summaries.`;
    const compAudit = runDeterministicAudit({
      track: 'objectives_only',
      docMarkdown: compoundWithParens,
    });
    const o3Finding = compAudit.results
      .find((r: { unit: string }) => r.unit === 'lo-1')!
      .findings.find((f: { check: string }) => f.check === 'O3')!;
    assert.ok(o3Finding.replacement.includes('(e.g., funnel spread, curvature, leverage)'));
    assert.ok(!o3Finding.replacement.includes('Curvature.'));

    // 3. P1-2: O4 ("Attend webinar...") and O6 ("Create a 5-slide deck in PowerPoint...") roundtrip cleanly to 94/94 Ready with zero meta-blockquotes
    const o4o6Doc = `# Staff Onboarding Objectives
- **LO1:** Attend the compliance webinar on HIPAA privacy incident escalation.
- **LO2:** Create a 5-slide deck in PowerPoint summarizing patient handoff risks.`;
    const o4o6V1 = runDeterministicAudit({ track: 'objectives_only', docMarkdown: o4o6Doc });
    const lo1O4 = o4o6V1.results
      .find((r: { unit: string }) => r.unit === 'lo-1')!
      .findings.find((f: { check: string }) => f.check === 'O4')!;
    const lo2O6 = o4o6V1.results
      .find((r: { unit: string }) => r.unit === 'lo-2')!
      .findings.find((f: { check: string }) => f.check === 'O6')!;
    assert.ok(lo1O4 && lo1O4.replacement && !lo1O4.replacement.includes('Revision Note'));
    assert.ok(lo2O6 && lo2O6.replacement && !lo2O6.replacement.includes('Revision Note'));

    const fallbackO4 = synthesizeContextAwareFallbackFix(o4o6Doc, '', {
      checkId: 'O4',
      targetQuote: lo1O4.quote,
    });
    const fallbackO6 = synthesizeContextAwareFallbackFix(o4o6Doc, '', {
      checkId: 'O6',
      targetQuote: lo2O6.quote,
    });
    assert.ok(!fallbackO4.replacement.includes('Revision Note'));
    assert.ok(!fallbackO6.replacement.includes('Revision Note'));
    assert.ok(!/PowerPoint/i.test(fallbackO6.replacement));

    const o4o6Patched = o4o6Doc
      .replace(lo1O4.quote, () => fallbackO4.replacement)
      .replace(lo2O6.quote, () => fallbackO6.replacement);
    const o4o6V2 = runDeterministicAudit({ track: 'objectives_only', docMarkdown: o4o6Patched });
    const o4o6Score = computeTrackScore({
      rubric,
      track: 'objectives_only',
      loContextSatisfied: true,
      expectedUnitsByType: o4o6V2.expectedUnitsByType,
      unitResults: o4o6V2.results,
      questions: [],
    });
    assert.equal(o4o6Score.displayScore, 94);
    assert.equal(o4o6Score.ready, true);
  });

  it('P0-2 · OLI Torus Lesson Page Extracts Formative | CustomElement | Activities with Single-Line Pipe Repairs, Excludes ## Module Learning Objectives from inst-*, and Track 4 Splits Diverse Summative Headings', () => {
    const torusLesson = `# Lesson 3.2: Interpreting Base-Rate Screening
## Module Learning Objectives
- **LO1:** Compute posterior screening risk using natural frequencies.

## Section 3.2.1: Natural-Frequency Cohorts
Out of 1,000 screened adults (10 with disease, 990 healthy), 9 test true positive and 90 test false positive, giving 99 total positive detections.

| CustomElement | MCQ |
| :--- | :--- |
| Purpose | Formative |
| LO | LO1 |
| Stem | What is the denominator when computing P(Disease \| Positive) in this 1,000-person cohort? |
| Choice1 | 99 total positive results (9 true + 90 false positives) |
| Choice2 | 90 false positives only |
| Feedback1 | Correct. |`;

    const lessonV1 = runDeterministicAudit({ track: 'lesson_activity', docMarkdown: torusLesson });
    assert.equal(
      lessonV1.expectedUnitsByType.instructional_section.length,
      1,
      '## Module Learning Objectives must NOT be counted as an instructional section!',
    );
    assert.equal(
      lessonV1.expectedUnitsByType.activity.length,
      1,
      'Embedded Formative | CustomElement | MCQ | table must be extracted as act-1!',
    );

    const actRes = lessonV1.results.find((r: { unit: string }) => r.unit === 'act-1')!;
    const p4 = actRes.findings.find((f: { check: string }) => f.check === 'P4')!;
    const p5 = actRes.findings.find((f: { check: string }) => f.check === 'P5')!;
    assert.ok(p4 && p4.replacement.startsWith('| Feedback1 |'), 'P4 must emit Tokamak pipe rows');
    assert.ok(!p4.replacement.includes('\n\n'), 'Tokamak pipe-row repair must never insert blank lines');
    assert.ok(p5 && p5.replacement.includes('| Correct | Choice1 |'), 'Unkeyed Tokamak formative item must flag P5 with | Correct | row');

    // Disjoint anchors allow simultaneous application of P5 + P4 -> 94/94 Ready on v2!
    const patchedLesson = torusLesson
      .replace(p5.quote, () => p5.replacement)
      .replace(p4.quote, () => p4.replacement);
    const lessonV2 = runDeterministicAudit({ track: 'lesson_activity', docMarkdown: patchedLesson });
    const lessonV2Score = computeTrackScore({
      rubric,
      track: 'lesson_activity',
      loContextSatisfied: true,
      expectedUnitsByType: lessonV2.expectedUnitsByType,
      unitResults: lessonV2.results,
      questions: [],
    });
    assert.equal(lessonV2Score.displayScore, 94);
    assert.equal(lessonV2Score.ready, true);

    // Track 4 Full Module with "## Module Assessment" heading detects checkpoint questions cleanly
    const modWithAssessmentHeading = `${patchedLesson}

## Module Assessment
### Question 1 (LO1 · Summative)
Which fraction gives P(Disease | Positive) in the 1,000-person cohort?
- A. 9 / 99 *
- B. 9 / 90
- C. 9 / 1,000
Feedback: **A (Correct):** Divides 9 true positives by all 99 positive detections. **B (Incorrect):** Omits the 9 true positives from the denominator. **C (Incorrect):** Uses total cohort size instead of positive detections.`;

    const fullModAudit = runDeterministicAudit({
      track: 'full_module',
      docMarkdown: modWithAssessmentHeading,
    });
    assert.equal(
      fullModAudit.questions.length,
      1,
      'Track 4 must split "## Module Assessment" into checkpoint questions[]!',
    );
    assert.equal(fullModAudit.expectedUnitsByType.activity.length, 1);
  });

  it('P0-3 & P1-3 · 7-Format S3 Ready-Gate Parity (Unkeyed Ordering, Multi-Input, Tokamak MCQ/Dropdown), Unicode Ballot-Box CATA, and Numbered CATA C1 Folding', () => {
    // 1. Unkeyed Ordering, Multi-Input, Tokamak MCQ, and Tokamak Dropdown MUST all fail S3 and block Ready!
    const unkeyedOrdAndMi = `# Process & Matching Quiz
## Learning Objectives
- **LO1:** Sequence triage steps and match vital thresholds accurately.

### Question 1 (LO1 · Ordering — Summative)
Arrange the following clinical escalation actions in chronological order:
- Verify airway patency and pulse oximetry
- Administer ordered supplemental oxygen
- Reassess oxygen saturation after 5 minutes
Feedback: **Precondition rationale:** Airway assessment precedes oxygen delivery, which precedes post-intervention reassessment.

### Question 2 (LO1 · Matching — Summative)
Match each clinical vital sign to its alert threshold:
- SpO2 below 90%
- Mean arterial pressure below 65 mmHg
Feedback (per part): **SpO2:** Hypoxemia alert. **MAP:** Perfusion alert.`;

    const ordMiV1 = runDeterministicAudit({ track: 'assessment_quiz', docMarkdown: unkeyedOrdAndMi });
    assert.equal(ordMiV1.questions.length, 2);
    for (const q of ordMiV1.questions) {
      const s3 = q.findings.find((f: { check: string }) => f.check === 'S3');
      assert.ok(s3 && s3.status === 'revise' && s3.replacement, `Unkeyed ${q.rawFormat} must flag S3 with replacement`);
    }
    const ordMiScoreV1 = computeTrackScore({
      rubric,
      track: 'assessment_quiz',
      loContextSatisfied: true,
      expectedUnitsByType: ordMiV1.expectedUnitsByType,
      unitResults: ordMiV1.results,
      questions: ordMiV1.questions,
    });
    assert.equal(ordMiScoreV1.ready, false);

    // Apply both S3 fixes -> S3 meets on v2!
    let ordMiPatched = unkeyedOrdAndMi;
    for (const q of ordMiV1.questions) {
      const s3 = q.findings.find((f: { check: string }) => f.check === 'S3')!;
      ordMiPatched = ordMiPatched.replace(s3.quote, () => s3.replacement);
    }
    const ordMiV2 = runDeterministicAudit({ track: 'assessment_quiz', docMarkdown: ordMiPatched });
    for (const q of ordMiV2.questions) {
      assert.ok(q.met.includes('S3'), `Patched ${q.rawFormat} must pass S3 on v2`);
    }

    // 2. Unkeyed Tokamak MCQ & Dropdown emit single-line | Correct | / | dropdown1-Correct | rows
    const unkeyedTokamakQuiz = `## Learning Objectives
- **LO1:** Identify valid regression diagnostics.

| CustomElement | Dropdown |
| :--- | :--- |
| Purpose | Summative |
| LO | LO1 |
| Stem | Under heteroscedasticity, report [dropdown1] standard errors. |
| dropdown1-Choice1 | HC3 robust |
| dropdown1-Choice2 | Unadjusted OLS |
| dropdown1-Feedback1 | HC3 remains consistent under non-constant variance. |
| dropdown1-Feedback2 | Unadjusted OLS understates variance in the tails. |`;

    const tkV1 = runDeterministicAudit({ track: 'assessment_quiz', docMarkdown: unkeyedTokamakQuiz });
    const tkS3 = tkV1.questions[0].findings.find((f: { check: string }) => f.check === 'S3')!;
    assert.ok(tkS3 && tkS3.replacement.includes('| dropdown1-Correct | dropdown1-Choice1 |'));
    const tkFallbackS3 = synthesizeContextAwareFallbackFix(unkeyedTokamakQuiz, '', {
      checkId: 'S3',
      targetQuote: tkS3.quote,
    });
    assert.ok(tkFallbackS3.replacement.includes('| dropdown1-Correct | dropdown1-Choice1 |'));

    const tkV2 = runDeterministicAudit({
      track: 'assessment_quiz',
      docMarkdown: unkeyedTokamakQuiz.replace(tkS3.quote, () => tkS3.replacement),
    });
    const tkV2Score = computeTrackScore({
      rubric,
      track: 'assessment_quiz',
      loContextSatisfied: true,
      expectedUnitsByType: tkV2.expectedUnitsByType,
      unitResults: tkV2.results,
      questions: tkV2.questions,
    });
    assert.equal(tkV2Score.displayScore, 94);
    assert.equal(tkV2Score.ready, true);

    // 3. Unicode ballot-box CATA (☑ / ☐) + P1-3 numbered untagged CATA -> injects LO1, folds sec-1:C1, and reaches 94/94 Ready on v2!
    const numberedUnicodeCata = `# Privacy Check
## Learning Objectives
- **LO1:** Identify direct HIPAA identifiers requiring redaction.

1. Select all that apply — Which fields are direct HIPAA identifiers?
☑ Patient Medical Record Number (MRN)
☑ Full street address
☐ Generalized clinical topic category`;

    const cataV1 = runDeterministicAudit({
      track: 'assessment_quiz',
      docMarkdown: numberedUnicodeCata,
    });
    assert.equal(cataV1.questions.length, 1);
    assert.equal(cataV1.questions[0].rawFormat, 'cata');
    assert.ok(cataV1.questions[0].met.includes('S3'), 'Unicode ☑/☐ CATA must pass S3!');

    const cata01 = cataV1.questions[0].findings.find((f: { check: string }) => f.check === 'CATA-01')!;
    const secC1 = cataV1.results
      .find((r: { unit: string }) => r.unit === 'sec-1')!
      .findings.find((f: { check: string }) => f.check === 'C1')!;
    assert.ok(cata01.replacement.includes('LO1'), 'Numbered untagged CATA conversion must inject LO1');

    const folded = foldCoResolvedFindings([
      { id: 'f-cata', unit: 'q1', check: 'CATA-01', status: 'revise', quote: cata01.quote, replacement: cata01.replacement },
      { id: 'f-c1', unit: 'sec-1', check: 'C1', status: 'revise', quote: secC1.quote, replacement: secC1.replacement },
    ]);
    assert.equal(folded.length, 1, 'P1-3: CATA-01 must fold sec-1:C1 on numbered CATA items too!');

    const cataV2 = runDeterministicAudit({
      track: 'assessment_quiz',
      docMarkdown: numberedUnicodeCata.replace(cata01.quote, () => cata01.replacement),
    });
    const cataV2Score = computeTrackScore({
      rubric,
      track: 'assessment_quiz',
      loContextSatisfied: true,
      expectedUnitsByType: cataV2.expectedUnitsByType,
      unitResults: cataV2.results,
      questions: cataV2.questions,
    });
    assert.equal(cataV2Score.displayScore, 94);
    assert.equal(cataV2Score.ready, true);
  });

  it('P0-4 · Verbatim-Anchor Append Safety (resolveGeneratedFixReplacement) & Dollar-String Replacement Safety ($100, $\', $&)', () => {
    // 1. Live LLM quotes verbatim stem/option (returnedQuote === anchorText) and returns a new Rubric / Feedback / Pipe row -> MUST preserve anchorText!
    const stemAnchor = 'Explain in 2–3 sentences why false positives outnumber true positives when prevalence is 0.5%.';
    const liveRubric =
      '**Analytic Scoring Rubric:**\n- **Full Credit (2 pts):** Compares ~5 true positives against ~50 false positives out of 1,000.\n- **Needs Revision (0 pts):** Ignores base rate.';
    const resolvedStem = resolveGeneratedFixReplacement('S3', stemAnchor, stemAnchor, liveRubric);
    assert.equal(
      resolvedStem,
      `${stemAnchor}\n\n${liveRubric}`,
      'Verbatim-quoted open-ended stem MUST be preserved when appending an Analytic Scoring Rubric!',
    );

    const optAnchor = '- D. 90 false positives out of 990 unaffected adults';
    const liveFb = 'Feedback: **A (Correct):** 9 / 99 = 9.09%. **D (Incorrect):** Counts false positives only.';
    assert.equal(
      resolveGeneratedFixReplacement('FB-M1', optAnchor, optAnchor, liveFb),
      `${optAnchor}\n\n${liveFb}`,
      'Verbatim-quoted last MCQ option MUST be preserved when appending missing Feedback!',
    );

    const pipeChoiceAnchor = '| Choice2 | 90 false positives only |';
    const pipeFbRows = '| Feedback1 | Correct — 9 / 99 = 9.09%. |\n| Feedback2 | Incorrect — omits 9 true positives. |';
    assert.equal(
      resolveGeneratedFixReplacement('P4', pipeChoiceAnchor, pipeChoiceAnchor, pipeFbRows),
      `${pipeChoiceAnchor}\n${pipeFbRows}`,
      'Verbatim-quoted Tokamak Choice row MUST be preserved with single-newline pipe append!',
    );

    // 2. Existing placeholder lines MUST still be replaced in-place (never duplicated!)
    assert.equal(
      resolveGeneratedFixReplacement('FB-M1', 'Feedback: Correct / Incorrect.', 'Feedback: Correct / Incorrect.', liveFb),
      liveFb,
    );
    assert.equal(
      resolveGeneratedFixReplacement(
        'S3',
        'Scoring: Graded by TA for completeness (10 pts).',
        'Scoring: Graded by TA for completeness (10 pts).',
        liveRubric,
      ),
      liveRubric,
    );
    assert.equal(
      resolveGeneratedFixReplacement('P4', '| Feedback1 | Correct. |', '| Feedback1 | Correct. |', pipeFbRows),
      pipeFbRows,
    );

    // 3. Dollar amounts ($100, $', $&) in objectives never corrupt replacement output
    const dollarLoDoc = `# Finance & Pricing Module\n- **LO1:** Understand how $100 rebates, $' marginal spreads, and $& fee tiers shift net yield.`;
    const dollarAudit = runDeterministicAudit({ track: 'objectives_only', docMarkdown: dollarLoDoc });
    const o2Dollar = dollarAudit.results[0].findings.find((f: { check: string }) => f.check === 'O2')!;
    assert.ok(o2Dollar.replacement.includes('$100'));
    assert.ok(o2Dollar.replacement.includes("$'"));
    assert.ok(o2Dollar.replacement.includes('$&'));
  });

  it('P1-1, P1-4, P1-5, P1-6, P2-1 & P2-2 · Worksheet Metadata Stripping, >64-Char loTag Preservation, .docx Heading4 + Unicode Checkbox + Relative Image Parity, and Studio UI Guards', () => {
    // 1. P1-6: Worksheet header metadata lines ("Name: ___", "Date: ___", "Directions: ...") are never scored as fake questions
    const worksheetQuiz = `# 5th Grade Fractions Exit Ticket
## Learning Objectives
- **LO1:** Simplify fractions to lowest terms using greatest common factors.

Name: ____________________   Date: ____________   Period: ____
Directions: Show your work clearly and circle your final answer.
Points: 10 pts

### Question 1 (LO1 · Numeric / Fraction — Formative)
Simplify 6/8 to lowest terms: ______
Answer: 3/4 (Accepted variants: 3/4, 0.75 — case-insensitive & equivalent simplified forms)
Feedback: **Target Concept (3/4):** Divide numerator and denominator by GCF = 2. **Near-miss contrast:** Distinguish from 6/4 (inverted fraction).`;

    assert.ok(!stripWorksheetMetadataLinesForQuiz(worksheetQuiz).includes('Name:'));
    const wsAudit = runDeterministicAudit({ track: 'assessment_quiz', docMarkdown: worksheetQuiz });
    assert.equal(wsAudit.questions.length, 1, 'Worksheet Name/Date/Directions must NOT become phantom questions!');

    // 2. P1-4: >64-char stem with trailing "(LO2)" preserves explicit loTag in both deterministic & Live-LLM normalized payloads
    const longHeaderQuiz = `## Learning Objectives
- **LO1:** Identify baseline prevalences.
- **LO2:** Compute positive predictive values across multi-stage clinical screening cohorts.

### Question 1 — Multi-Stage Emergency Triage Diagnostic Cohort Calculation (LO2)
Out of 1,000 patients, 10 have sepsis (9 test positive) and 990 do not (90 test positive). What is P(Sepsis | Positive)?
- A. 9 / 99 (9.09%) *
- B. 9 / 90 (10.0%)
Feedback: **A (Correct):** 9 / (9 + 90) = 9.09%. **B (Incorrect):** Omits true positives from denominator.`;

    const longAudit = runDeterministicAudit({ track: 'assessment_quiz', docMarkdown: longHeaderQuiz });
    assert.equal(longAudit.questions[0].loTag, 'LO2');
    assert.match(longAudit.questions[0].label, /LO2/);

    const normLive = normalizeModelReviewPayload(
      {
        summary: 'Live check',
        results: longAudit.results,
        questions: [
          {
            id: 'q1',
            label: 'Question 1 — Multi-Stage Emergency Triage Diagnostic Cohort Calculation (LO2)',
            rawFormat: 'mcq',
            role: 'formative',
            met: longAudit.questions[0].met,
            findings: [],
          },
        ],
      },
      'assessment_quiz',
      rubric,
      'Live LLM',
    );
    assert.equal(normLive.questions[0].loTag, 'LO2');

    // 3. P2-2: .docx XML & HTML converters preserve Heading4 (####), Unicode checkboxes (☑/☐ -> - [x]/- [ ]), and relative <img> src
    const wordXml = `<w:document><w:body>
      <w:p><w:pPr><w:pStyle w:val="Heading4"/></w:pPr><w:r><w:t>Question 1 (LO1)</w:t></w:r></w:p>
      <w:p><w:r><w:t>☑ Correct HIPAA redaction</w:t></w:r></w:p>
      <w:p><w:r><w:t>☐ Unredacted MRN</w:t></w:r></w:p>
    </w:body></w:document>`;
    const convertedXml = docxXmlToCleanMarkdown(wordXml);
    assert.match(convertedXml, /^#### Question 1 \(LO1\)/m);
    assert.match(convertedXml, /^- \[x\] Correct HIPAA redaction/m);
    assert.match(convertedXml, /^- \[ \] Unredacted MRN/m);

    const convertedHtml = htmlToCleanMarkdown(
      '<h4>Question 2 (LO1)</h4><p><img src="diagrams/frequency-tree.png" alt="img_01" /></p><p>☑ Option A</p><p>☐ Option B</p>',
    );
    assert.match(convertedHtml, /^#### Question 2 \(LO1\)/m);
    assert.match(convertedHtml, /!\[img_01\]\(diagrams\/frequency-tree\.png\)/);
    assert.match(convertedHtml, /^- \[x\] Option A/m);
    assert.match(convertedHtml, /^- \[ \] Option B/m);

    // 4. Static guards for P1-1, P1-5, P2-1 & version consistency in web/app.js + web/studio-state.js
    const appJs = readFileSync(resolve(__dirname, '../../../web/app.js'), 'utf8');
    const studioStateJs = readFileSync(resolve(__dirname, '../../../web/studio-state.js'), 'utf8');
    assert.ok(
      appJs.includes('stageAllAvailableFixes(state.findings') &&
        studioStateJs.includes('!x.userEdited && !x.quotaPreCharged') &&
        studioStateJs.includes('if (!f.userEdited && !f.quotaPreCharged) stagedAiFixes += 1;'),
      'P1-5: stageAllAvailableFixes must exclude quotaPreCharged Write Fix cards from stagedAiFixes count!',
    );
    assert.ok(
      appJs.includes('hasExplicitLessonMarkers') && appJs.includes('hasInlineActivitySubheading'),
      'P1-1: ingestUploadedFile must distinguish standalone Knowledge Check / Practice Activity quizzes from Lesson Pages!',
    );
    assert.ok(
      studioStateJs.includes('html = html.replace(placeholder, () => replacementHtml);') &&
        appJs.includes('resolveGeneratedFixReplacement('),
      'P0-4 & P2-1: studio-state.js & web/app.js must use callback replacement and resolveGeneratedFixReplacement!',
    );
    assert.ok(
      !appJs.includes('v0.8.7'),
      'web/app.js must contain zero stale v0.8.7 strings!',
    );
  });
});

describe('Suite 21 · v0.9.0 Round-10 Architectural Consolidation: Executable v1->v2->v3 State Machine, 7-Format Stage-All Ready Matrix, OLI Torus Input & Multi-Dropdown Parity, Google Docs Span Paste, Unified draft_los Stripping & Structural O7/S2/P5 Auditors', () => {
  function flattenAuditToStudioFindings(docMarkdown: string, payload: any) {
    const raw: any[] = [];
    const occupiedByUnitCheck = new Map<string, Array<{ start: number; end: number }>>();
    const allUnits = [
      ...(payload.results || payload.documentResults || []),
      ...(payload.questions || []).map((q: any) => ({
        unit: q.id,
        label: q.label || q.id,
        findings: q.findings || [],
      })),
    ];
    let idx = 0;
    for (const u of allUnits) {
      for (const f of u.findings || []) {
        if (f.status === 'not_applicable') continue;
        const quote = (f.quote || '').trim();
        const key = `${u.unit}::${f.check}`;
        const occupied = occupiedByUnitCheck.get(key) || [];
        const range = resolveUnitScopedQuoteRange(
          docMarkdown,
          u.unit,
          u.label || u.unit,
          quote,
          occupied,
        );
        if (range) {
          occupied.push(range);
          occupiedByUnitCheck.set(key, occupied);
        }
        idx += 1;
        raw.push({
          id: `f-${idx}`,
          rank: idx,
          unit: u.unit,
          unitLabel: u.label || u.unit,
          check: f.check,
          status: f.status,
          quote,
          replacement: f.replacement,
          range,
          decision: 'pending',
          userEdited: false,
          quotaPreCharged: false,
          isBlocker: f.check === 'S3' || f.check === 'I1',
        });
      }
    }
    return foldCoResolvedFindings(raw);
  }

  it('P0-1 · executes multi-step partial-accept transitions (v1 -> v2 -> v3) without text corruption, keeps applied fixes out of Dismissed, and re-anchors open findings after PK warm-up insertion', () => {
    const v1Md = [
      '# Module 4 Learning Objectives',
      '',
      '- **LO1:** Understand linear regression assumptions in observational studies.',
      '- **LO2:** Design, implement, and evaluate a residual diagnostic pipeline for clinical cohorts.',
      '- **LO3:** This course covers multicollinearity diagnostics using variance inflation factors.',
    ].join('\n');

    const auditV1 = runDeterministicAudit({
      track: 'objectives_only',
      docMarkdown: v1Md,
      rubric,
    });
    const findings = flattenAuditToStudioFindings(v1Md, auditV1);
    assert.ok(findings.length >= 3, 'Expected findings on LO1, LO2, and LO3');

    const versions: any[] = [
      { id: 'v1', label: 'v1 · Original', title: 'Module 4 LOs', markdown: v1Md, linkedLoMarkdown: '' },
    ];
    const pkAudit = { status: 'not_started', items: [], triage: {} };

    // Step 1: Stage ONLY LO1 finding -> Apply to create v2
    const lo1Finding = findings.find((f) => f.unit === 'lo-1' && typeof f.replacement === 'string');
    const lo2Finding = findings.find((f) => f.unit === 'lo-2' && typeof f.replacement === 'string');
    const lo3Finding = findings.find((f) => f.unit === 'lo-3' && typeof f.replacement === 'string');
    assert.ok(lo1Finding && lo2Finding && lo3Finding);

    lo1Finding.decision = 'accepted';
    const step1 = applyAcceptedFixesTransition({
      versions,
      currentVersionIdx: 0,
      findings,
      scoredVersionId: 'v1',
      auditPayload: auditV1,
      pkAudit,
    });

    assert.equal(step1.acceptedCount, 1);
    assert.equal(step1.newVer.id, 'v2');
    // Applied fix is marked 'applied' — NEVER 'dismissed' and NEVER active!
    assert.equal(lo1Finding.decision, 'applied');
    assert.equal(isActiveFinding(lo1Finding), false);
    assert.equal(
      findings.filter((f) => f.decision === 'dismissed').length,
      0,
      'Applied fixes must NEVER pollute the Dismissed tab!',
    );

    // Remaining open findings on LO2 & LO3 were immediately re-anchored onto v2.markdown!
    assert.equal(
      step1.newVer.markdown.slice(lo2Finding.range.start, lo2Finding.range.end),
      lo2Finding.quote,
    );
    assert.equal(
      step1.newVer.markdown.slice(lo3Finding.range.start, lo3Finding.range.end),
      lo3Finding.quote,
    );

    // Step 2: Stage LO2 on v2 WITHOUT running an intermediate Recheck -> Apply to create v3!
    lo2Finding.decision = 'accepted';
    const step2 = applyAcceptedFixesTransition({
      versions,
      currentVersionIdx: step1.newVersionIdx,
      findings,
      scoredVersionId: 'v1',
      auditPayload: auditV1,
      pkAudit,
    });

    assert.equal(step2.newVer.id, 'v3');
    assert.equal(lo2Finding.decision, 'applied');
    assert.doesNotMatch(step2.newVer.markdown, /Understand linear regression/i);
    assert.doesNotMatch(step2.newVer.markdown, /Design, implement, and evaluate/i);
    assert.match(
      step2.newVer.markdown,
      /This course covers multicollinearity diagnostics/,
      'Unstaged LO3 must remain 100% intact with zero mid-word splice corruption!',
    );
    assert.equal(
      step2.newVer.markdown.slice(lo3Finding.range.start, lo3Finding.range.end),
      lo3Finding.quote,
      'Remaining LO3 finding must still slice cleanly on v3!',
    );

    // Step 3: Insert a PK Path A Prerequisite Refresher bridge at the top of v3 (+280 chars) and re-anchor!
    const pkPlacement = buildRemediationPlacementPreview({
      placement: 'inline_section',
      currentDocTitle: 'Module 4 LOs',
      currentDocMarkdown: step2.newVer.markdown,
      remediationMarkdown:
        '### Quick Refresher: Least-Squares Residuals\n\nRecall that residual $e_i = y_i - \\hat{y}_i$ measures vertical prediction error.\n\n**Self-Check:** If $y_i = 10$ and $\\hat{y}_i = 8$, then $e_i = +2$.',
    });
    reanchorFindingsList(findings, pkPlacement.updatedCurrentDocMarkdown);
    assert.equal(
      pkPlacement.updatedCurrentDocMarkdown.slice(lo3Finding.range.start, lo3Finding.range.end),
      lo3Finding.quote,
      'Open findings must re-anchor cleanly after PK warm-up bridge shifts top-of-doc character offsets!',
    );
  });

  it('P0-2 · passes the Combinatorial 7-Format Stage-All -> v2 Ready (>= 80) Invariant Matrix with zero deleted items', () => {
    const loRef = [
      '## Target Learning Objectives',
      '- **LO1:** Diagnose statistical, clinical, and algorithmic reasoning errors across authentic scenarios.',
    ].join('\n');

    const matrixCases = [
      {
        name: '1. Unkeyed + No-Feedback MCQ (mcq)',
        md: [
          '### Question 1 (LO1)',
          'A 95% confidence interval for mean systolic blood pressure reduction is [4.2, 11.8] mmHg. Which interpretation is valid?',
          '- A. Our interval procedure captures the true population mean reduction in 95% of repeated random samples of this size.',
          '- B. Exactly 95% of individual patients in the hospital experienced a reduction between 4.2 and 11.8 mmHg.',
          '- C. There is a 95% probability that the sample mean will change if we recalculate it on the same dataset.',
          '- D. The null hypothesis of zero reduction has a 95% chance of being true in this clinical cohort.',
        ].join('\n'),
      },
      {
        name: '2a. Unkeyed + Feedback-Cued Lettered True/False (mcq TF)',
        md: [
          '### Question 1 (LO1)',
          'True or False: Observing a strong positive correlation (r = 0.84) between ice-cream sales and drowning incidents proves that eating ice cream causes drowning.',
          '- A. True',
          '- B. False',
          '',
          'Feedback: False — observational correlation cannot rule out confounding variables like summer heat; only controlled design or causal identification isolates treatment effects.',
        ].join('\n'),
      },
      {
        name: '2b. Unkeyed + Feedback-Cued Choice-less True/False (mcq TF)',
        md: [
          '### Question 1 (LO1)',
          'True or False: Observing a strong positive correlation (r = 0.84) between ice-cream sales and drowning incidents proves that eating ice cream causes drowning.',
          '',
          'Feedback: False — observational correlation cannot rule out confounding variables like summer heat; only controlled design or causal identification isolates treatment effects.',
        ].join('\n'),
      },
      {
        name: '3. Unkeyed + Unexplained Formative CATA -> MTF (cata -> multi_input)',
        md: [
          '### Question 1 (LO1)',
          'Select all that apply — Which actions are required before deploying a clinical sepsis alert model on telemetry streams?',
          '- [ ] Validate calibration across demographic subgroups on held-out hospital encounters.',
          '- [ ] Document false-alarm fatigue thresholds and escalation workflows for charge nurses.',
          '- [ ] Train and evaluate the model on the exact same test encounters to maximize AUC.',
        ].join('\n'),
      },
      {
        name: '4. Unkeyed + No-Feedback Numeric (numeric_math)',
        md: [
          '### Question 1 (LO1 · Numeric)',
          'A cohort of 200 patients has 40 positive rapid tests, of which 30 are true infections. Calculate the positive predictive value (PPV) as a decimal rounded to two decimal places.',
        ].join('\n'),
      },
      {
        name: '5. Unkeyed + No-Feedback Short-Text (short_text)',
        md: [
          '### Question 1 (LO1 · Short-Text)',
          'Fill in the blank: Selecting only surviving hospital patients into a retrospective cohort introduces ________ bias.',
        ].join('\n'),
      },
      {
        name: '6. Unkeyed + No-Feedback Ordering (ordering)',
        md: [
          '### Question 1 (LO1 · Ordering)',
          'Arrange the cross-validation workflow steps in chronological order from first to last:',
          '- Split dataset into training folds and untouched held-out test set',
          '- Fit preprocessing scaler strictly on each training fold',
          '- Transform validation fold using fitted training parameters',
          '- Report final generalization metric once on the held-out test set',
        ].join('\n'),
      },
      {
        name: '7. Unkeyed + No-Feedback Multi-Input (multi_input)',
        md: [
          '### Question 1 (LO1 · Matching)',
          'Match each error type to its clinical consequence:',
          '| Error Type | Consequence |',
          '| --- | --- |',
          '| Type I Error (False Positive) | [blank 1] |',
          '| Type II Error (False Negative) | [blank 2] |',
        ].join('\n'),
      },
      {
        name: '8. Unrubriced + No-Feedback Open-Ended (open_ended)',
        md: [
          '### Question 1 (LO1 · Open-Ended)',
          'Scenario: Clinic A reports 92% overall accuracy on an imbalanced rare-disease screen (prevalence = 2%), while Sensitivity is 15%. In 3–4 sentences, evaluate whether Clinic A should deploy this screen and justify your recommendation using the supplied metrics.',
        ].join('\n'),
      },
    ];

    for (const tc of matrixCases) {
      const v1Audit = runDeterministicAudit({
        track: 'assessment_quiz',
        docMarkdown: tc.md,
        linkedLoMarkdown: loRef,
        rubric,
      });
      const v1Score = computeTrackScore({
        rubric,
        track: 'assessment_quiz',
        loContextSatisfied: true,
        expectedUnitsByType: v1Audit.expectedUnitsByType,
        unitResults: v1Audit.results,
        questions: v1Audit.questions,
      });
      assert.equal(v1Score.ready, false, `${tc.name} must NOT start Ready on v1`);

      const findings = flattenAuditToStudioFindings(tc.md, v1Audit);
      const stagedCount = stageAllAvailableFixes(findings);
      assert.ok(stagedCount >= 1, `${tc.name} must stage at least 1 auto-fix`);

      const versions: any[] = [
        { id: 'v1', label: 'v1', title: tc.name, markdown: tc.md, linkedLoMarkdown: loRef },
      ];
      const { newVer } = applyAcceptedFixesTransition({
        versions,
        currentVersionIdx: 0,
        findings,
        scoredVersionId: 'v1',
        auditPayload: v1Audit,
        pkAudit: { status: 'complete', items: [], triage: {} },
      });

      if (tc.name.includes('True/False')) {
        assert.match(
          newVer.markdown,
          /Answer:\s*False|-\s*B\.\s*False\s*\*/,
          'True/False S3 repair must honor existing False feedback rationale instead of blindly defaulting to True!',
        );
      }
      if (tc.name.includes('CATA')) {
        assert.doesNotMatch(
          newVer.markdown,
          /Select all that apply/i,
          'CATA -> MTF conversion must strip stale "Select all that apply" prose from stem!',
        );
        assert.match(
          newVer.markdown,
          /\|\s*\*{0,2}Yes\*{0,2}\s*\|/,
          'Unkeyed CATA -> MTF conversion must mark Statement 1 Yes so matrix is never 100% No!',
        );
      }

      const v2Audit = runDeterministicAudit({
        track: 'assessment_quiz',
        docMarkdown: newVer.markdown,
        linkedLoMarkdown: loRef,
        rubric,
      });
      const v2Score = computeTrackScore({
        rubric,
        track: 'assessment_quiz',
        loContextSatisfied: true,
        expectedUnitsByType: v2Audit.expectedUnitsByType,
        unitResults: v2Audit.results,
        questions: v2Audit.questions,
      });

      assert.ok(
        v2Audit.questions.length >= v1Audit.questions.length,
        `${tc.name}: question count must never shrink after Stage All -> Apply`,
      );
      assert.equal(
        v2Score.ready,
        true,
        `${tc.name} must reach Ready (>= 80, zero S3 blockers) on v2, got score=${v2Score.displayScore}, blockers=${JSON.stringify(v2Score.gateBlockers)}`,
      );
      assert.ok(v2Score.displayScore >= 80, `${tc.name} v2 displayScore must be >= 80`);
    }

    // Also verify locateMarkdownCataBlock + synthesizeContextAwareFallbackFix on bold-numbered **Q1.** CATA!
    const boldNumberedCata = [
      '**Q1.** (LO1) Select all that apply: Which steps prevent data leakage?',
      '☐ Fit imputer on training split only',
      '☐ Evaluate hyperparameters on held-out test split repeatedly',
      '☐ Lock test set until final evaluation',
    ].join('\n');
    const cataLoc = locateMarkdownCataBlock(boldNumberedCata, loRef);
    assert.ok(cataLoc && cataLoc.targetBlock.startsWith('**Q1.**'));
    const cataFallback = synthesizeContextAwareFallbackFix(boldNumberedCata, loRef, {
      checkId: 'CATA-01',
    });
    assert.ok(cataFallback);
    assert.equal(cataFallback.quote, boldNumberedCata);
    assert.match(cataFallback.replacement, /Multiple True–False/);
  });

  it('P0-3 & P1-3 · supports OLI Torus | CustomElement | Input | (quantitative + short-text), multi-dropdown missing dropdown2-Correct S3, contiguous pipe-row combining, and 4-track Torus 3F+3S coverage', () => {
    const loRef = '## Learning Objectives\n- **LO1:** Compute standardized z-scores and classify sampling biases.';
    const tokamakQuiz = [
      '| CustomElement | Video |',
      '| --- | --- |',
      '| src | https://cdn.example.org/intro.mp4 |',
      '',
      '| CustomElement | Input |',
      '| --- | --- |',
      '| LO | LO1 |',
      '| Purpose | Formative |',
      '| Stem | Given sample mean 56, null mean 50, and standard error 3, calculate the z-statistic rounded to one decimal place. |',
      '',
      '| CustomElement | Input |',
      '| --- | --- |',
      '| LO | LO1 |',
      '| Purpose | Formative |',
      '| Stem | Name the sampling bias introduced when only voluntary online survey respondents are analyzed. |',
      '',
      '| CustomElement | Dropdown |',
      '| --- | --- |',
      '| LO | LO1 |',
      '| Purpose | Summative |',
      '| Stem | A z-score of +2.0 lies [dropdown1] standard deviations [dropdown2] the mean. |',
      '| dropdown1-Choice1 | two |',
      '| dropdown1-Choice2 | four |',
      '| dropdown1-Correct | Choice1 |',
      '| dropdown2-Choice1 | above |',
      '| dropdown2-Choice2 | below |',
    ].join('\n');

    const parsed = parseOliTokamakQuestions(tokamakQuiz);
    assert.equal(parsed.length, 3, 'Video CustomElement must be skipped; 2 Input + 1 Dropdown = 3 questions');
    assert.equal(parsed[0].normalizedFormat, 'numeric_math');
    assert.equal(parsed[0].correctRaw, '');
    assert.equal(parsed[1].normalizedFormat, 'short_text');
    assert.equal(parsed[1].correctRaw, '');
    assert.equal(parsed[2].normalizedFormat, 'multi_input');
    assert.equal(
      parsed[2].correctRaw,
      '',
      'Dropdown missing dropdown2-Correct must clear correctRaw so S3 blocks Ready!',
    );
    assert.equal(parsed[2].missingPartKeys?.length, 1);
    assert.equal(parsed[2].missingPartKeys?.[0].correctKeyName, 'dropdown2-Correct');

    const v1Audit = runDeterministicAudit({
      track: 'assessment_quiz',
      docMarkdown: tokamakQuiz,
      linkedLoMarkdown: loRef,
      rubric,
    });
    const v1Score = computeTrackScore({
      rubric,
      track: 'assessment_quiz',
      loContextSatisfied: true,
      expectedUnitsByType: v1Audit.expectedUnitsByType,
      unitResults: v1Audit.results,
      questions: v1Audit.questions,
    });
    assert.equal(v1Score.ready, false, 'Unkeyed Input + half-keyed Dropdown must fail S3 on v1');

    const findings = flattenAuditToStudioFindings(tokamakQuiz, v1Audit);
    const staged = stageAllAvailableFixes(findings);
    assert.ok(staged >= 5, 'Should stage S3 + FB/tolerance fixes across all 3 Tokamak tables');

    const versions: any[] = [
      { id: 'v1', label: 'v1', title: 'Tokamak Input & Dropdown', markdown: tokamakQuiz, linkedLoMarkdown: loRef },
    ];
    const { newVer } = applyAcceptedFixesTransition({
      versions,
      currentVersionIdx: 0,
      findings,
      scoredVersionId: 'v1',
      auditPayload: v1Audit,
      pkAudit: { status: 'complete', items: [], triage: {} },
    });

    const parsedV2 = parseOliTokamakQuestions(newVer.markdown);
    assert.equal(
      parsedV2.length,
      3,
      'Appended Correct and Feedback pipe rows must stay contiguously attached to each CustomElement table (single \\n join)!',
    );
    assert.ok(
      parsedV2.every((q) => q.correctRaw.length > 0 && (q.missingPartKeys?.length ?? 0) === 0),
    );

    const v2Audit = runDeterministicAudit({
      track: 'assessment_quiz',
      docMarkdown: newVer.markdown,
      linkedLoMarkdown: loRef,
      rubric,
    });
    const v2Score = computeTrackScore({
      rubric,
      track: 'assessment_quiz',
      loContextSatisfied: true,
      expectedUnitsByType: v2Audit.expectedUnitsByType,
      unitResults: v2Audit.results,
      questions: v2Audit.questions,
    });
    assert.equal(
      v2Score.ready,
      true,
      `Tokamak v2 must reach Ready (>= 80), got score=${v2Score.displayScore}, blockers=${JSON.stringify(v2Score.gateBlockers)}`,
    );

    // P1-3: Track 4 (full_module) & Track 3 (lesson_activity) Torus 3F + 3S coverage
    const fullModuleDoc = [
      '# Module 1',
      '## Learning Objectives',
      '- **LO1:** Compute z-scores.',
      '### Learn by Doing 1 (LO1)',
      '| CustomElement | Input |\n| --- | --- |\n| LO | LO1 |\n| Purpose | Formative |\n| Stem | Compute z1. |\n| Correct | 1.0 |',
      '### Learn by Doing 2 (LO1)',
      '| CustomElement | Input |\n| --- | --- |\n| LO | LO1 |\n| Purpose | Formative |\n| Stem | Compute z2. |\n| Correct | 2.0 |',
      '### Learn by Doing 3 (LO1)',
      '| CustomElement | Input |\n| --- | --- |\n| LO | LO1 |\n| Purpose | Formative |\n| Stem | Compute z3. |\n| Correct | 3.0 |',
      '## Checkpoint Quiz',
      '### Q1 (LO1)',
      '- A. 1 *',
      '- B. 2',
      '### Q2 (LO1)',
      '- A. 1 *',
      '- B. 2',
      '### Q3 (LO1)',
      '- A. 1 *',
      '- B. 2',
    ].join('\n\n');
    const fullModuleCoverageItems = collectTorusCoverageItems(fullModuleDoc, 'full_module', [
      { id: 'q1', label: 'Q1 (LO1)', rawFormat: 'mcq', role: 'summative', loTag: 'LO1' },
      { id: 'q2', label: 'Q2 (LO1)', rawFormat: 'mcq', role: 'summative', loTag: 'LO1' },
      { id: 'q3', label: 'Q3 (LO1)', rawFormat: 'mcq', role: 'summative', loTag: 'LO1' },
    ]);
    const covT4 = summarizeTorusLoCoverage(fullModuleCoverageItems);
    const lo1T4 = covT4.byLo.find((r) => r.loKey === 'LO1');
    assert.ok(lo1T4);
    assert.equal(lo1T4.formativeCount, 3);
    assert.equal(lo1T4.summativeCount, 3);
    assert.equal(lo1T4.meets3F3S, true);

    const lessonOnlyDoc = [
      '# Lesson 1',
      '### Learn by Doing 1 (LO1)',
      '| CustomElement | Input |\n| --- | --- |\n| LO | LO1 |\n| Purpose | Formative |\n| Stem | Compute z1. |\n| Correct | 1.0 |',
      '### Learn by Doing 2 (LO1)',
      '| CustomElement | Input |\n| --- | --- |\n| LO | LO1 |\n| Purpose | Formative |\n| Stem | Compute z2. |\n| Correct | 2.0 |',
      '### Learn by Doing 3 (LO1)',
      '| CustomElement | Input |\n| --- | --- |\n| LO | LO1 |\n| Purpose | Formative |\n| Stem | Compute z3. |\n| Correct | 3.0 |',
    ].join('\n\n');
    const lessonCoverageItems = collectTorusCoverageItems(lessonOnlyDoc, 'lesson_activity', []);
    const covT3 = summarizeTorusLoCoverage(lessonCoverageItems);
    const lo1T3 = covT3.byLo.find((r) => r.loKey === 'LO1');
    assert.ok(lo1T3);
    assert.equal(lo1T3.formativeCount, 3);
    assert.equal(lo1T3.summativeCount, 0);
  });

  it('P0-4 & P1-1 · strips worksheet metadata & checkbox noise in draft_los and converts Google Docs <span style="font-weight:700"> & <b style="font-weight:normal"> clipboard HTML cleanly', async () => {
    clearEphemeralCredentials();
    configureConnection({ proxyUrl: '' });

    const noisyWorksheet = [
      '# Exit Ticket: Conditional Probability',
      'Name: ____________________   Date: ____________   Section: ____',
      'Directions: Read each clinical scenario carefully and select all that apply. Show your work (10 points).',
      '',
      '**Q1.** Select all that apply — Given P(Disease) = 0.05 and Sensitivity = 0.90, which quantities are needed to compute PPV?',
      '☑ False positive rate P(+ | No Disease)',
      '☐ Patient room number',
      '☑ Base rate prevalence P(Disease)',
      '',
      '**Q2.** Calculate P(Disease and +) using natural frequencies out of 1,000 patients.',
    ].join('\n');

    const drafted = await executeAuditAction({
      action: 'draft_los',
      track: 'assessment_quiz',
      docMarkdown: noisyWorksheet,
      rubric,
    });
    assert.doesNotMatch(drafted.candidateLosMarkdown, /\bName:\s*_|\bDate:\s*_|\bDirections:/i);
    assert.doesNotMatch(drafted.candidateLosMarkdown, /Select all that apply|\*\*Q1\.\*\*|[☐☑☒]/i);

    const loAudit = runDeterministicAudit({
      track: 'objectives_only',
      docMarkdown: drafted.candidateLosMarkdown,
      rubric,
    });
    const loScore = computeTrackScore({
      rubric,
      track: 'objectives_only',
      loContextSatisfied: true,
      expectedUnitsByType: loAudit.expectedUnitsByType,
      unitResults: loAudit.results,
    });
    assert.equal(loScore.ready, true);
    assert.ok(loScore.displayScore >= 90);

    // P1-1: Google Docs clipboard wrapper (<b style="font-weight:normal" id="docs-internal-guid-..."> + <span style="font-weight:700;font-size:18pt">)
    const googleDocsClipboardHtml =
      '<meta charset="utf-8"><b style="font-weight:normal;" id="docs-internal-guid-98765432-abcd"><p dir="ltr"><span style="font-size:18pt;font-weight:700;">Module 2 Diagnostic Quiz</span></p><p dir="ltr"><span style="font-weight:700;">LO1:</span> Classify confounding variables in cohort studies.</p></b>';
    const googleDocsPlain =
      'Module 2 Diagnostic Quiz\n\nLO1: Classify confounding variables in cohort studies.';

    assert.equal(
      shouldConvertPastedHtmlToMarkdown(googleDocsClipboardHtml, googleDocsPlain),
      true,
      'Paste detector must trigger on Google Docs font-weight:700 / font-size:18pt spans!',
    );
    const cleanMd = htmlToCleanMarkdown(googleDocsClipboardHtml);
    assert.match(cleanMd, /^## Module 2 Diagnostic Quiz/m);
    assert.match(cleanMd, /\*\*LO1:\*\* Classify confounding variables/);
    assert.ok(
      !cleanMd.startsWith('**##'),
      'Google Docs root <b style="font-weight:normal"> wrapper must NEVER wrap the whole document in **bold**!',
    );
  });

  it('P1-2, P1-4, P1-5, P2-1 & P2-2 · enforces structural O7 & Track 4 S2 auditors, inline TF/Blank P5 keys, shared item counting, and v0.9.0 version parity', () => {
    // 1. Structural O7 on Track 1: duplicate LO, numbering gap, >8 top-level LO bloat, plus valid LO0 & LO1a..d exemptions
    const dupLoAudit = runDeterministicAudit({
      track: 'objectives_only',
      docMarkdown: [
        '## Learning Objectives',
        '- **LO1:** Compute 95% confidence intervals for two independent sample means.',
        '- **LO2:** Compute 95% confidence intervals for two independent sample means.',
      ].join('\n'),
      rubric,
    });
    const setDup = dupLoAudit.results.find((r: any) => r.unit === 'set-1');
    assert.ok(setDup?.findings.some((f: any) => f.check === 'O7' && f.status === 'revise'));

    const gapLoAudit = runDeterministicAudit({
      track: 'objectives_only',
      docMarkdown: [
        '## Learning Objectives',
        '- **LO1:** Formulate null and alternative hypotheses for paired clinical data.',
        '- **LO4:** Interpret confidence interval bounds in domain units.',
      ].join('\n'),
      rubric,
    });
    const setGap = gapLoAudit.results.find((r: any) => r.unit === 'set-1');
    assert.ok(setGap?.findings.some((f: any) => f.check === 'O7' && f.status === 'revise'));

    const bloatedNineLoAudit = runDeterministicAudit({
      track: 'objectives_only',
      docMarkdown: [
        '## Learning Objectives',
        ...Array.from(
          { length: 9 },
          (_, i) => `- **LO${i + 1}:** Classify diagnostic metric category ${i + 1} in clinical cohorts.`,
        ),
      ].join('\n'),
      rubric,
    });
    assert.ok(
      bloatedNineLoAudit.results
        .find((r: any) => r.unit === 'set-1')
        ?.findings.some((f: any) => f.check === 'O7' && f.status === 'revise'),
      '9 distinct top-level LOs must flag O7 scope bloat!',
    );

    const validLo0Audit = runDeterministicAudit({
      track: 'objectives_only',
      docMarkdown: [
        '## Learning Objectives',
        '- **LO0 (Foundational):** Compute sample means and standard deviations from raw observations.',
        '- **LO1:** Construct 95% t-intervals for single-sample means.',
        '- **LO2:** Compare paired vs. two-sample study designs.',
      ].join('\n'),
      rubric,
    });
    const setLo0 = validLo0Audit.results.find((r: any) => r.unit === 'set-1');
    assert.ok(
      setLo0?.met.includes('O7'),
      'PK Path C promoted LO0 + LO1 + LO2 must pass O7 without false numbering-gap alerts!',
    );

    const validSubletterAudit = runDeterministicAudit({
      track: 'objectives_only',
      docMarkdown: [
        '## Learning Objectives',
        '- **LO1a:** Identify treatment and control arms in randomized trials.',
        '- **LO1b:** Evaluate attrition bias across trial arms.',
      ].join('\n'),
      rubric,
    });
    assert.ok(
      validSubletterAudit.results.find((r: any) => r.unit === 'set-1')?.met.includes('O7'),
      'Hierarchical LO1a/LO1b numbering must pass O7 cleanly!',
    );

    // 2. Track 4 S2 checkpoint coverage gap when LO2 has 0 checkpoint questions
    const moduleMissingLo2Quiz = [
      '# Module 5: Regression & Residual Diagnostics',
      '## Learning Objectives',
      '- **LO1:** Interpret slope coefficients in multivariable linear regression.',
      '- **LO2:** Diagnose heteroscedasticity using residual-versus-fitted plots.',
      '',
      '## Section 1: Worked Example (LO1 & LO2)',
      'Suppose predicted systolic BP is $\\hat{y} = 110 + 1.5x$. Each 1-unit increase in $x$ adds 1.5 mmHg holding covariates constant, and fan-shaped residuals signal heteroscedasticity.',
      '',
      '### Learn by Doing 1 (LO1)',
      'In $\\hat{y} = 110 + 1.5x$, what does 1.5 represent?',
      '- A. Expected change in $y$ per 1-unit increase in $x$ *',
      '- B. Baseline value when $x = 100$',
      'Feedback: Option A correctly interprets the slope; Option B confuses slope with intercept.',
      '',
      '### Learn by Doing 2 (LO2)',
      'Which residual plot pattern indicates heteroscedasticity?',
      '- A. Fan-shaped spread widening with fitted values *',
      '- B. Uniform horizontal band around zero',
      'Feedback: Option A shows non-constant error variance; Option B satisfies homoscedasticity.',
      '',
      '## Checkpoint Quiz',
      '### Question 1 (LO1)',
      'Given $\\hat{y} = 20 + 4x$, how much does $\\hat{y}$ change when $x$ increases by 1?',
      '- A. Increases by 4 units *',
      '- B. Increases by 20 units',
      'Feedback: Option A is the slope; Option B is the y-intercept.',
    ].join('\n');

    const modAudit = runDeterministicAudit({
      track: 'full_module',
      docMarkdown: moduleMissingLo2Quiz,
      rubric,
    });
    const quizSet = modAudit.results.find((r: any) => r.unit === 'quiz-set-1');
    assert.ok(
      quizSet?.findings.some((f: any) => f.check === 'S2' && f.status === 'revise'),
      'Track 4 S2 must flag uncovered LO2 when Checkpoint Quiz only assesses LO1!',
    );

    // 3. Track 3 P5 inline True/False & Fill-in-the-blank answer-key repair
    const lessonUnkeyedInline = [
      '# Lesson: Sampling Variability',
      '## Learning Objectives',
      '- **LO1:** Distinguish standard error from sample standard deviation.',
      '',
      '## Section 1: Concept & Worked Example',
      'With $s = 12$ and $n = 16$, the standard error of the mean is $SE = 12 / \\sqrt{16} = 3$.',
      '',
      '### Learn by Doing 1 (LO1)',
      'True or False: Increasing sample size $n$ causes the standard error of the mean to decrease.',
      '- A. True',
      '- B. False',
      'Feedback: True — dividing by $\\sqrt{n}$ shrinks sampling variability as $n$ grows.',
      '',
      '### Learn by Doing 2 (LO1)',
      'Fill in the blank: With $s = 20$ and $n = 25$, the standard error equals ________.',
      'Feedback: Divide $s = 20$ by $\\sqrt{25} = 5$ to obtain $SE = 4$.',
    ].join('\n');

    const lessonAuditV1 = runDeterministicAudit({
      track: 'lesson_activity',
      docMarkdown: lessonUnkeyedInline,
      rubric,
    });
    const act1 = lessonAuditV1.results.find((r: any) => r.unit === 'act-1');
    const act2 = lessonAuditV1.results.find((r: any) => r.unit === 'act-2');
    assert.ok(act1?.findings.some((f: any) => f.check === 'P5' && typeof f.replacement === 'string'));
    assert.ok(act2?.findings.some((f: any) => f.check === 'P5' && typeof f.replacement === 'string'));

    const lessonFindings = flattenAuditToStudioFindings(lessonUnkeyedInline, lessonAuditV1);
    stageAllAvailableFixes(lessonFindings);
    const lessonStep = applyAcceptedFixesTransition({
      versions: [{ id: 'v1', label: 'v1', title: 'Lesson', markdown: lessonUnkeyedInline, linkedLoMarkdown: '' }],
      currentVersionIdx: 0,
      findings: lessonFindings,
      scoredVersionId: 'v1',
      auditPayload: lessonAuditV1,
      pkAudit: { status: 'complete', items: [], triage: {} },
    });
    const lessonAuditV2 = runDeterministicAudit({
      track: 'lesson_activity',
      docMarkdown: lessonStep.newVer.markdown,
      rubric,
    });
    assert.ok(
      lessonAuditV2.results.find((r: any) => r.unit === 'act-1')?.met.includes('P5') &&
        lessonAuditV2.results.find((r: any) => r.unit === 'act-2')?.met.includes('P5'),
      'Track 3 inline True/False & Fill-in-the-blank P5 repairs must pass P5 on v2!',
    );

    // 4. P1-5: Shared countInspectableAssessmentItems across **Q1.**, CustomElement Input/YouTube, and Track 4
    assert.equal(
      countInspectableAssessmentItems(
        '**Q1.** First question?\n- A. Yes *\n- B. No\n\n**Q2.** Second question?\n- A. Yes *\n- B. No',
        'assessment_quiz',
      ),
      2,
    );
    assert.equal(countInspectableAssessmentItems(moduleMissingLo2Quiz, 'full_module'), 3);
    assert.equal(
      countInspectableAssessmentItems(
        '| CustomElement | YouTube |\n| --- | --- |\n| src | https://youtu.be/abc |\n\n| CustomElement | Input |\n| --- | --- |\n| Stem | Compute x. |',
        'assessment_quiz',
      ),
      1,
    );

    // 5. P2-1 & P2-2: Offline scope note + zero stale 0.8.8 strings across Studio files
    const appJs = readFileSync(resolve(__dirname, '../../../web/app.js'), 'utf8');
    const configJs = readFileSync(resolve(__dirname, '../../../web/config.js'), 'utf8');
    const indexHtml = readFileSync(resolve(__dirname, '../../../index.html'), 'utf8');
    const pkgJson = readFileSync(resolve(__dirname, '../../../package.json'), 'utf8');
    assert.ok(
      appJs.includes('Offline Baseline Mode: verifies structural rubric checks'),
      'P2-1: Score card must disclose Offline Deterministic vs. Live AI scope',
    );
    assert.ok(
      !appJs.includes('0.8.8') &&
        !configJs.includes('0.8.8') &&
        !indexHtml.includes('0.8.8') &&
        !pkgJson.includes('0.8.8'),
      'P2-2: Zero stale 0.8.8 version strings allowed in app.js, config.js, index.html, or package.json',
    );
  });
});

describe('Suite 22 · v1.0.0 Convergence Gate: 114/114 Zero-Revision-Note Sweep, Shared prompt-spec.js & Self-Healing Proxy, Binary ZIP .docx _rels Images/Links/Checkboxes, K–5 Goals×Metrics×PK Isolation & Pure Annotated View HTML', () => {
  it('Gate 1 (P0-2) · Exhaustive 114/114 rubric-check sweep emits ZERO Revision Note blockquotes and actively applies Steer Chip transformations on existing replacements', () => {
    assert.equal(rubric.checks.length, 114);
    const sampleDoc = '### Sample Section\nSample instructional or assessment line.';
    const sampleLo = '- **LO1:** Analyze governing conditions across authentic scenarios.';

    for (const chk of rubric.checks) {
      const fix = synthesizeContextAwareFallbackFix(sampleDoc, sampleLo, {
        checkId: chk.id,
        targetQuote: 'Sample instructional or assessment line.',
        doneWhen: chk.done_when || '',
      });
      assert.ok(
        fix && typeof fix.replacement === 'string' && fix.replacement.trim().length > 8,
        `Check ${chk.id} must synthesize a non-empty Markdown replacement`,
      );
      assert.ok(
        !/Revision\s+Note/i.test(fix.replacement),
        `Check ${chk.id} must NEVER emit a '> **Revision Note (...):**' meta-blockquote (got: ${fix.replacement})`,
      );
      assert.ok(
        !/\[insert\s+here\]|\bTBD\b/i.test(fix.replacement),
        `Check ${chk.id} must NEVER emit placeholder tokens`,
      );
      assert.notEqual(
        fix.replacement.trim(),
        'Sample instructional or assessment line.',
        `Check ${chk.id} must produce a genuine edit rather than an unchanged no-op`,
      );
    }

    // Active Steer transformations on pre-existing currentReplacement (Simpler for Learners & More Concise)
    const denseCandidate =
      'Determine whether heteroscedasticity violates governing preconditions in order to justify linear model fit.';
    const plainSteered = synthesizeContextAwareFallbackFix('Line 1.', sampleLo, {
      checkId: 'O7',
      targetQuote: 'Line 1.',
      currentReplacement: denseCandidate,
      steerInstruction: 'Simpler for Learners: Rewrite using simpler, plain-language vocabulary.',
    });
    assert.notEqual(plainSteered.replacement, denseCandidate);
    assert.match(plainSteered.replacement, /uneven error spread|key starting clues/i);

    const conciseSteered = synthesizeContextAwareFallbackFix('Line 1.', sampleLo, {
      checkId: 'O7',
      targetQuote: 'Line 1.',
      currentReplacement: denseCandidate,
      steerInstruction: 'More Concise: Tighten into a shorter, punchier rewrite.',
    });
    assert.notEqual(conciseSteered.replacement, denseCandidate);
    assert.ok(conciseSteered.replacement.length < denseCandidate.length);
  });

  it('Gate 2 (P0-1) · Shared web/prompt-spec.js single source of truth + Self-Healing Proxy Client injects CLIENT_RUBRIC_SPEC_OVERRIDE when live Worker lags at v0.7.1', async () => {
    assert.equal(CANONICAL_RUBRIC_VERSION, '1.0.0');
    for (const track of [
      'objectives_only',
      'assessment_quiz',
      'lesson_activity',
      'full_module',
    ] as const) {
      const revPrompt = buildCanonicalSystemInstruction('review', track, '1.0.0');
      assert.match(revPrompt, /Rubric v1\.0\.0/);
    }
    const fixPrompt = buildCanonicalSystemInstruction('generate_fix', 'assessment_quiz', '1.0.0');
    assert.match(fixPrompt, /OLI TOKAMAK TABLE SAFETY/);
    assert.match(fixPrompt, /Scoring Checklist \(2 pts\)/);
    assert.match(fixPrompt, /matchK-Feedback1/);

    const aiServiceText = readFileSync(resolve(__dirname, '../../../web/ai-service.js'), 'utf8');
    assert.ok(
      !aiServiceText.includes('function buildDirectSystemPrompt'),
      'ai-service.js must not maintain a duplicate buildDirectSystemPrompt function',
    );

    const testProxyUrl = 'https://mock-lagging-worker.example.workers.dev';
    const origFetch = globalThis.fetch;
    const capturedPosts: any[] = [];

    try {
      setCachedProxyVersionForTest(testProxyUrl, null);
      configureConnection({ proxyUrl: testProxyUrl });
      clearEphemeralCredentials();
      configureConnection({ proxyUrl: testProxyUrl });

      globalThis.fetch = (async (input: any, init?: any) => {
        const method = String(init?.method || 'GET').toUpperCase();
        if (method === 'GET') {
          return new Response(JSON.stringify({ ok: true, rubricVersion: '0.7.1' }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        const parsedBody = JSON.parse(String(init?.body || '{}'));
        capturedPosts.push(parsedBody);
        return new Response(
          JSON.stringify({
            ok: true,
            provider: 'gemini',
            model: 'gemini-2.5-flash',
            data: {
              quote: 'Explain why puddles dry up.',
              replacement:
                'Explain why puddles dry up.\n\n**Scoring Checklist (2 pts):**\n- **2 pts (Got It!):** Connects sun warmth to liquid water turning into water vapor.',
            },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }) as typeof fetch;

      const health = await probeProxyHealthVersion(testProxyUrl);
      assert.equal(health.rubricVersion, '0.7.1');
      assert.equal(health.isLagging, true);
      assert.equal(getProxyHealthStatus(testProxyUrl).selfHealingActive, true);

      const fixResult = await executeAuditAction({
        action: 'generate_fix',
        track: 'assessment_quiz',
        docMarkdown: '### Question 1 (LO1)\nExplain why puddles dry up.',
        linkedLoMarkdown: '- **LO1:** Explain evaporation in everyday outdoor examples.',
        rubric,
        educatorGoals: { learnerLevel: 'k5_elementary', domain: 'Science', stakes: 'formative' },
        extraContext: { checkId: 'OE-01', targetQuote: 'Explain why puddles dry up.' },
      });

      assert.equal(capturedPosts.length, 1);
      assert.match(
        String(capturedPosts[0].extraContext?.CLIENT_RUBRIC_SPEC_OVERRIDE || ''),
        /Precision Fix Writer \(v1\.0\.0\)/,
        'Lagging v0.7.1 Worker must automatically receive v1.0.0 CLIENT_RUBRIC_SPEC_OVERRIDE!',
      );
      assert.match(fixResult.replacement, /Scoring Checklist \(2 pts\)/);

      // Once Worker is redeployed to 1.0.0, zero override payload overhead is sent!
      setCachedProxyVersionForTest(testProxyUrl, '1.0.0');
      assert.equal(getProxyHealthStatus(testProxyUrl).isLagging, false);
      await executeAuditAction({
        action: 'generate_fix',
        track: 'assessment_quiz',
        docMarkdown: '### Question 1 (LO1)\nExplain why puddles dry up.',
        linkedLoMarkdown: '- **LO1:** Explain evaporation.',
        rubric,
        extraContext: { checkId: 'OE-01', targetQuote: 'Explain why puddles dry up.' },
      });
      assert.equal(capturedPosts[1].extraContext?.CLIENT_RUBRIC_SPEC_OVERRIDE, undefined);
    } finally {
      globalThis.fetch = origFetch;
      setCachedProxyVersionForTest(testProxyUrl, null);
      configureConnection({ proxyUrl: '' });
    }
  });

  it('Gate 3 (P0-4) · Real binary ZIP .docx archive (document.xml + numbering.xml + document.xml.rels with deflate-raw) preserves images, hyperlinks & Word <w14:checkbox> controls so M2 catches accessibility flaws', async () => {
    const buildZipBuffer = (
      entries: Array<{ name: string; content: string; deflate?: boolean }>,
    ): ArrayBuffer => {
      const enc = new TextEncoder();
      const localParts: Uint8Array[] = [];
      const cdParts: Uint8Array[] = [];
      let offset = 0;

      for (const entry of entries) {
        const nameBytes = enc.encode(entry.name);
        const rawBytes = enc.encode(entry.content);
        const method = entry.deflate !== false ? 8 : 0;
        const dataBytes = method === 8 ? new Uint8Array(deflateRawSync(rawBytes)) : rawBytes;

        const localHdr = new Uint8Array(30 + nameBytes.length + dataBytes.length);
        const lv = new DataView(localHdr.buffer);
        lv.setUint32(0, 0x04034b50, true);
        lv.setUint16(4, 20, true);
        lv.setUint16(8, method, true);
        lv.setUint32(18, dataBytes.length, true);
        lv.setUint32(22, rawBytes.length, true);
        lv.setUint16(26, nameBytes.length, true);
        lv.setUint16(28, 0, true);
        localHdr.set(nameBytes, 30);
        localHdr.set(dataBytes, 30 + nameBytes.length);
        localParts.push(localHdr);

        const cdHdr = new Uint8Array(46 + nameBytes.length);
        const cv = new DataView(cdHdr.buffer);
        cv.setUint32(0, 0x02014b50, true);
        cv.setUint16(4, 20, true);
        cv.setUint16(6, 20, true);
        cv.setUint16(10, method, true);
        cv.setUint32(20, dataBytes.length, true);
        cv.setUint32(24, rawBytes.length, true);
        cv.setUint16(28, nameBytes.length, true);
        cv.setUint32(42, offset, true);
        cdHdr.set(nameBytes, 46);
        cdParts.push(cdHdr);

        offset += localHdr.length;
      }

      const cdSize = cdParts.reduce((s, p) => s + p.length, 0);
      const eocd = new Uint8Array(22);
      const ev = new DataView(eocd.buffer);
      ev.setUint32(0, 0x06054b50, true);
      ev.setUint16(8, entries.length, true);
      ev.setUint16(10, entries.length, true);
      ev.setUint32(12, cdSize, true);
      ev.setUint32(16, offset, true);

      const totalLen = offset + cdSize + 22;
      const out = new Uint8Array(totalLen);
      let cursor = 0;
      for (const p of [...localParts, ...cdParts, eocd]) {
        out.set(p, cursor);
        cursor += p.length;
      }
      return out.buffer;
    };

    const docXml = `<w:document><w:body>
      <w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t>Causal Diagrams Lesson</w:t></w:r></w:p>
      <w:p><w:pPr><w:pStyle w:val="Heading2"/></w:pPr><w:r><w:t>Learning Objectives</w:t></w:r></w:p>
      <w:p><w:r><w:t>- LO1: Identify confounding backdoor paths in causal DAGs.</w:t></w:r></w:p>
      <w:p><w:pPr><w:pStyle w:val="Heading2"/></w:pPr><w:r><w:t>Section 1: Confounding</w:t></w:r></w:p>
      <w:p>
        <w:r><w:drawing><wp:inline><wp:docPr id="1" name="Picture 1" descr=""/><a:graphic><a:graphicData><pic:pic><pic:nvPicPr><pic:cNvPr id="0" name="IMG_4092.PNG"/></pic:nvPicPr><pic:blipFill><a:blip r:embed="rId7"/></pic:blipFill></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r>
      </w:p>
      <w:p>
        <w:r><w:t xml:space="preserve">To read the study appendix, </w:t></w:r>
        <w:hyperlink r:id="rId4"><w:r><w:t>click here</w:t></w:r></w:hyperlink>
        <w:r><w:t>.</w:t></w:r>
      </w:p>
      <w:p><w:pPr><w:pStyle w:val="Heading3"/></w:pPr><w:r><w:t>Learn by Doing 1 (LO1)</w:t></w:r></w:p>
      <w:p><w:r><w:t>Select all backdoor confounders:</w:t></w:r></w:p>
      <w:p><w:sdt><w:sdtPr><w14:checkbox><w14:checked w14:val="1"/></w14:checkbox></w:sdtPr><w:sdtContent><w:r><w:t>☐</w:t></w:r></w:sdtContent></w:sdt><w:r><w:t>Baseline severity influencing treatment and outcome</w:t></w:r></w:p>
      <w:p><w:sdt><w:sdtPr><w14:checkbox><w14:checked w14:val="0"/></w14:checkbox></w:sdtPr><w:sdtContent><w:r><w:t>☐</w:t></w:r></w:sdtContent></w:sdt><w:r><w:t>Post-treatment mediator on the causal pathway</w:t></w:r></w:p>
    </w:body></w:document>`;

    const relsXml = `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
      <Relationship Id="rId4" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/hyperlink" Target="https://cmu.edu/oli-confounding-guide" TargetMode="External"/>
      <Relationship Id="rId7" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/dag_plot.png"/>
    </Relationships>`;

    const zipBuf = buildZipBuffer([
      { name: 'word/document.xml', content: docXml, deflate: true },
      { name: 'word/_rels/document.xml.rels', content: relsXml, deflate: true },
    ]);

    const extractedMd = await extractDocxToMarkdown(zipBuf, 'Causal_Module.docx');
    assert.match(extractedMd, /!\[IMG_4092\.PNG\]\(media\/dag_plot\.png\)/);
    assert.match(extractedMd, /\[click here\]\(https:\/\/cmu\.edu\/oli-confounding-guide\)/);
    assert.match(extractedMd, /- \[x\] Baseline severity influencing treatment and outcome/);
    assert.match(extractedMd, /- \[ \] Post-treatment mediator on the causal pathway/);

    // Verify M2 immediately flags BOTH the raw filename alt-text image AND the 'click here' hyperlink!
    const lessonAudit = runDeterministicAudit({
      track: 'lesson_activity',
      docMarkdown: extractedMd,
      rubric,
    });
    const sec1 = lessonAudit.results.find((r: any) => r.unit === 'sec-1')!;
    const m2Findings = sec1.findings.filter((f: any) => f.check === 'M2' && f.status === 'revise');
    assert.ok(
      m2Findings.length >= 2,
      `Expected M2 to catch both .docx image filename alt text and 'click here' link (got ${m2Findings.length})`,
    );
  });

  it('Gate 4 (P0-3) · Full K–5 Goals -> Audit -> Stage All -> Apply -> Readability Metrics -> PK-1 pipeline preserves <= 6.5 prose grade and zero false pk-rubric-lit prerequisite', async () => {
    configureConnection({ proxyUrl: '' });
    clearEphemeralCredentials();

    const k5WaterExitTicket = [
      '# 5th-Grade Science Exit Ticket: Puddles in the Sun',
      'Purpose: Quick formative check after our outdoor water lab.',
      '',
      '## Learning Objectives',
      '- **LO1:** Explain how warm sunlight turns liquid puddle water into water vapor.',
      '',
      '### Question 1 (LO1 · Short Answer)',
      'After morning rain, a puddle on the warm playground disappears by lunch. Explain in 1–2 sentences where the water went and what caused the change.',
    ].join('\n');

    const v1Metrics = extractAuthorableProseForMetrics(k5WaterExitTicket);
    assert.ok(
      v1Metrics.gradeLevel !== null && v1Metrics.gradeLevel <= 6.5,
      `Expected K–5 v1 prose grade <= 6.5, got ${v1Metrics.gradeLevel}`,
    );

    const k5Goals = {
      learnerLevel: 'k5_elementary',
      domain: '5th-Grade Science',
      stakes: 'formative',
    };
    const v1Audit = await executeAuditAction({
      action: 'review',
      track: 'assessment_quiz',
      docMarkdown: k5WaterExitTicket,
      rubric,
      educatorGoals: k5Goals,
    });

    // Flatten findings, reanchor, Stage All -> Apply to v2
    const findings: any[] = [];
    let rank = 1;
    for (const r of v1Audit.results || []) {
      for (const f of r.findings || []) {
        if (f.status === 'revise' || f.status === 'unverified') {
          findings.push({
            ...f,
            id: `${r.unit}:${f.check}:${rank++}`,
            unit: r.unit,
            unitLabel: r.label || r.unit,
            decision: 'pending',
          });
        }
      }
    }
    for (const q of v1Audit.questions || []) {
      for (const f of q.findings || []) {
        if (f.status === 'revise' || f.status === 'unverified') {
          findings.push({
            ...f,
            id: `${q.id}:${f.check}:${rank++}`,
            unit: q.id,
            unitLabel: q.label || q.id,
            decision: 'pending',
          });
        }
      }
    }
    const folded = foldCoResolvedFindings(findings);
    reanchorFindingsList(folded, k5WaterExitTicket);
    const stagedCount = stageAllAvailableFixes(folded);
    assert.ok(stagedCount >= 1);

    const versions: any[] = [
      { id: 'v1', label: 'v1', title: 'Puddles', markdown: k5WaterExitTicket, linkedLoMarkdown: '' },
    ];
    const transition = applyAcceptedFixesTransition({
      versions,
      currentVersionIdx: 0,
      findings: folded,
      scoredVersionId: 'v1',
      auditPayload: v1Audit,
      pkAudit: null,
    });
    const v2Md = transition.newVer.markdown;

    assert.match(
      v2Md,
      /\*\*Scoring Checklist \(2 pts\):\*\*/,
      'K–5 Educator Goals must emit child-friendly Scoring Checklist (2 pts) instead of Analytic Scoring Rubric!',
    );
    assert.ok(!/Analytic Scoring Rubric/i.test(v2Md));

    const v2Metrics = extractAuthorableProseForMetrics(v2Md);
    assert.ok(
      v2Metrics.gradeLevel !== null && v2Metrics.gradeLevel <= 6.5,
      `Expected K–5 v2 student prose grade to remain <= 6.5 after applying rubric & feedback (got ${v2Metrics.gradeLevel})`,
    );

    const pkItems = generateDeterministicPriorKnowledge({
      track: 'assessment_quiz',
      docMarkdown: v2Md,
      linkedLoMarkdown: '',
    });
    assert.ok(
      !pkItems.some((p: any) => /analytic rubric criteria|rubric/i.test(p.statement)),
      'PK-1 must NEVER flag instructor rubric metadata as a student prerequisite for Water Cycle!',
    );
  });

  it('Gate 5 (P1-1, P1-2, P1-3, P1-4) · Pure renderAnnotatedDocumentHtml invariants, OLI Tokamak Matching v2 Ready, co-staged IWF-09+FB-M1, sequential Track 4 S2, and KC–LO CSV Unassigned_LO parity', () => {
    // 1. P1-3a: Staged multi-line CATA-01 in Annotated View consumes old checkbox lines (zero ghost [ ] items)
    const cataMd = [
      'Purpose: Formative check.',
      '## Learning Objectives',
      '- **LO1:** Identify valid regression assumptions.',
      '',
      '### Question 1 (LO1 · CATA)',
      'Select all valid OLS assumptions:',
      '- [x] Linearity in parameters',
      '- [ ] Zero variance of predictors',
      '- [x] Independent errors',
    ].join('\n');
    const cataAudit = runDeterministicAudit({ track: 'assessment_quiz', docMarkdown: cataMd, rubric });
    const cataFinding = {
      ...cataAudit.questions[0].findings.find((f: any) => f.check === 'CATA-01'),
      id: 'q1:CATA-01',
      unit: 'q1',
      unitLabel: cataAudit.questions[0].label,
      title: 'Convert CATA to Yes/No MTF',
      decision: 'accepted',
    };
    reanchorFindingsList([cataFinding], cataMd);
    const renderedCataHtml = renderAnnotatedDocumentHtml(cataMd, [cataFinding], 'q1:CATA-01');
    assert.match(renderedCataHtml, /\[Staged Block Rewrite ✓\]/);
    assert.ok(
      !renderedCataHtml.includes('Zero variance of predictors'),
      'Staged multi-line CATA-01 must consume replaced checkbox lines so zero ghost lines remain underneath!',
    );

    // 2. P1-3b: Staged single-row Tokamak '| LO | |' -> '| LO | LO1 |' renders zero raw pipe delimiters inside <th>
    const tokamakBlankLoMd = [
      '## Learning Objectives',
      '- **LO1:** Compute sample mean.',
      '',
      '| CustomElement | MCQ |',
      '| --- | --- |',
      '| Purpose | Formative |',
      '| LO | |',
      '| Stem | Mean of 2, 4, 6? |',
      '| Choice1 | 4 |',
      '| Choice2 | 6 |',
      '| Correct | Choice1 |',
      '| Feedback1 | Correct: (2+4+6)/3 = 4. |',
      '| Feedback2 | Incorrect: 6 is the maximum. |',
    ].join('\n');
    const tkLoAudit = runDeterministicAudit({
      track: 'assessment_quiz',
      docMarkdown: tokamakBlankLoMd,
      rubric,
    });
    const tkC1 = {
      ...tkLoAudit.results.find((r: any) => r.unit === 'sec-1')!.findings.find((f: any) => f.check === 'C1'),
      id: 'sec-1:C1',
      unit: 'sec-1',
      unitLabel: 'Clarity',
      title: 'Tag LO',
      decision: 'accepted',
    };
    reanchorFindingsList([tkC1], tokamakBlankLoMd);
    const renderedTkHtml = renderAnnotatedDocumentHtml(tokamakBlankLoMd, [tkC1], 'sec-1:C1');
    assert.match(renderedTkHtml, /<table>/);
    assert.match(renderedTkHtml, /<strong>LO: LO1<\/strong>/);
    assert.ok(
      !renderedTkHtml.includes('| LO |'),
      'Staged Tokamak row inside <th> must strip raw Markdown pipe delimiters!',
    );

    // 3. P1-1: OLI Tokamak '| CustomElement | Matching |' synthesizes distinct match2-Choice2 key + match1/2-Feedback1 -> Ready on v2!
    const tokamakMatchingV1 = [
      '## Learning Objectives',
      '- **LO1:** Match descriptive statistics to their roles.',
      '',
      '| CustomElement | Matching |',
      '| --- | --- |',
      '| Purpose | Formative |',
      '| LO | LO1 |',
      '| Stem | Match each statistic to its property: |',
      '| match1-Stem | Sample Mean |',
      '| match1-Choice1 | Balance point sensitive to extreme outliers |',
      '| match1-Choice2 | Spread around the mean |',
      '| match1-correct | match1-Choice1 |',
      '| match2-Stem | Standard Deviation |',
      '| match2-Choice1 | Balance point sensitive to extreme outliers |',
      '| match2-Choice2 | Typical distance from the mean |',
    ].join('\n');
    const matchAuditV1 = runDeterministicAudit({
      track: 'assessment_quiz',
      docMarkdown: tokamakMatchingV1,
      rubric,
    });
    const matchFindings = foldCoResolvedFindings(
      matchAuditV1.questions[0].findings
        .filter((f: any) => f.status === 'revise')
        .map((f: any, idx: number) => ({
          ...f,
          id: `q1:${f.check}:${idx}`,
          unit: 'q1',
          unitLabel: matchAuditV1.questions[0].label,
          decision: 'pending',
          rank: idx + 1,
        })),
    );
    reanchorFindingsList(matchFindings, tokamakMatchingV1);
    stageAllAvailableFixes(matchFindings);
    const matchVersions: any[] = [
      { id: 'v1', label: 'v1', title: 'Match', markdown: tokamakMatchingV1, linkedLoMarkdown: '' },
    ];
    const matchStep = applyAcceptedFixesTransition({
      versions: matchVersions,
      currentVersionIdx: 0,
      findings: matchFindings,
      scoredVersionId: 'v1',
      auditPayload: matchAuditV1,
      pkAudit: null,
    });
    const matchingV2 = matchStep.newVer.markdown;
    assert.match(matchingV2, /\|\s*match2-correct\s*\|\s*match2-Choice2\s*\|/);
    assert.match(matchingV2, /\|\s*match1-Feedback1\s*\|/);
    assert.match(matchingV2, /\|\s*match2-Feedback1\s*\|/);
    assert.ok(!matchingV2.includes('dropdown1-Feedback1'));

    const matchAuditV2 = runDeterministicAudit({
      track: 'assessment_quiz',
      docMarkdown: matchingV2,
      rubric,
    });
    const matchScoreV2 = computeTrackScore({
      track: 'assessment_quiz',
      rubric,
      loContextSatisfied: true,
      expectedUnitsByType: matchAuditV2.expectedUnitsByType,
      unitResults: matchAuditV2.results,
      questions: matchAuditV2.questions,
    });
    assert.equal(matchScoreV2.ready, true);
    assert.equal(matchScoreV2.displayScore, 94);

    // 4. P1-2a: Co-staged IWF-09 + FB-M1 never quotes deleted 'All of the above' on v2
    const aotaQuizV1 = [
      'Purpose: Formative clinical check.',
      '## Learning Objectives',
      '- **LO1:** Select initial vasopressor therapy in septic shock.',
      '',
      '### Question 1 (LO1)',
      'Which vasopressor is recommended first-line to restore MAP >= 65 mmHg in septic shock?',
      '- A. Norepinephrine *',
      '- B. Phenylephrine',
      '- C. Low-dose dopamine',
      '- D. All of the above',
    ].join('\n');
    const aotaAudit = runDeterministicAudit({ track: 'assessment_quiz', docMarkdown: aotaQuizV1, rubric });
    const aotaFindings = foldCoResolvedFindings(
      aotaAudit.questions[0].findings
        .filter((f: any) => f.status === 'revise')
        .map((f: any, idx: number) => ({
          ...f,
          id: `q1:${f.check}:${idx}`,
          unit: 'q1',
          unitLabel: aotaAudit.questions[0].label,
          decision: 'pending',
          rank: idx + 1,
        })),
    );
    reanchorFindingsList(aotaFindings, aotaQuizV1);
    stageAllAvailableFixes(aotaFindings);
    const aotaVers: any[] = [
      { id: 'v1', label: 'v1', title: 'Sepsis', markdown: aotaQuizV1, linkedLoMarkdown: '' },
    ];
    const aotaV2 = applyAcceptedFixesTransition({
      versions: aotaVers,
      currentVersionIdx: 0,
      findings: aotaFindings,
      scoredVersionId: 'v1',
      auditPayload: aotaAudit,
      pkAudit: null,
    }).newVer.markdown;
    assert.ok(
      !/All of the above/i.test(aotaV2),
      'Co-staged IWF-09 + FB-M1 must remove All of the above from both options AND appended Feedback!',
    );

    // 5. P1-2b: Track 4 quiz-set-1:S2 stages and appends Question 2 (LO2) AFTER Question 1 (LO1)
    const modMissingLo2 = [
      '# Module: Regression Diagnostics',
      '## Learning Objectives',
      '- **LO1:** Interpret slope coefficients in linear regression.',
      '- **LO2:** Diagnose heteroscedasticity from residual plots.',
      '',
      '## Section 1: Concepts & Worked Example',
      'With $\\hat{y} = 10 + 3x$, each 1-unit increase in $x$ adds 3 units to $\\hat{y}$, while fan-shaped residuals signal heteroscedasticity.',
      '',
      '### Learn by Doing 1 (LO1)',
      'In $\\hat{y} = 5 + 2x$, what is the slope?',
      '- A. 2 *',
      '- B. 5',
      'Feedback: Option A is the slope; Option B is the intercept.',
      '',
      '## Checkpoint Quiz',
      '### Question 1 (LO1)',
      'In $\\hat{y} = 20 + 4x$, how much does $\\hat{y}$ change per +1 unit of $x$?',
      '- A. Increases by 4 units *',
      '- B. Increases by 20 units',
      'Feedback: Option A is the slope; Option B is the y-intercept.',
    ].join('\n');
    const modV1 = runDeterministicAudit({ track: 'full_module', docMarkdown: modMissingLo2, rubric });
    const s2Card = {
      ...modV1.results.find((r: any) => r.unit === 'quiz-set-1')!.findings.find((f: any) => f.check === 'S2'),
      id: 'quiz-set-1:S2',
      unit: 'quiz-set-1',
      unitLabel: 'Checkpoint Quiz Set',
      decision: 'pending',
      rank: 1,
    };
    assert.ok(typeof s2Card.replacement === 'string' && s2Card.replacement.includes('### Question 2 (LO2)'));
    reanchorFindingsList([s2Card], modMissingLo2);
    assert.equal(stageAllAvailableFixes([s2Card]), 1);
    const modVers: any[] = [
      { id: 'v1', label: 'v1', title: 'Mod', markdown: modMissingLo2, linkedLoMarkdown: '' },
    ];
    const modV2Md = applyAcceptedFixesTransition({
      versions: modVers,
      currentVersionIdx: 0,
      findings: [s2Card],
      scoredVersionId: 'v1',
      auditPayload: modV1,
      pkAudit: null,
    }).newVer.markdown;
    const idxQ1 = modV2Md.indexOf('### Question 1 (LO1)');
    const idxQ2 = modV2Md.indexOf('### Question 2 (LO2)');
    assert.ok(idxQ1 > 0 && idxQ2 > idxQ1, 'Question 2 (LO2) must appear sequentially AFTER Question 1 (LO1)!');
    const modV2Audit = runDeterministicAudit({ track: 'full_module', docMarkdown: modV2Md, rubric });
    assert.ok(modV2Audit.results.find((r: any) => r.unit === 'quiz-set-1')!.met.includes('S2'));

    // 6. P1-4 & v1.0.0 Parity: Unassigned_LO honesty in KC-LO CSV + !isActiveFinding in hydrateFindingPointGains + zero stale 0.9.0 strings
    const torusUnassigned = collectTorusCoverageItems(tokamakBlankLoMd, 'assessment_quiz', tkLoAudit.questions);
    const torusSummary = summarizeTorusLoCoverage(torusUnassigned);
    const csvOut = formatKcLoInstrumentationCsv({
      kcs: [{ kcId: 'kc-1', loUnit: 'LO1', statement: 'Compute mean', kliType: 'skill', origin: 'ai_proposed' }],
      kcDecisions: {},
      torusCoverage: torusSummary,
    });
    assert.match(csvOut, /Unassigned_LO/);

    const appJsText = readFileSync(resolve(__dirname, '../../../web/app.js'), 'utf8');
    const configJsText = readFileSync(resolve(__dirname, '../../../web/config.js'), 'utf8');
    const indexHtmlText = readFileSync(resolve(__dirname, '../../../index.html'), 'utf8');
    const pkgJsonText = readFileSync(resolve(__dirname, '../../../package.json'), 'utf8');
    assert.ok(
      appJsText.includes('if (!isActiveFinding(f)) continue;') &&
        !appJsText.includes("it.loTag === 'Unassigned_LO' ? 'LO1'"),
      'app.js must exclude applied cards from shareDivisor and preserve Unassigned_LO in KC-LO CSV',
    );
    assert.ok(
      !appJsText.includes('0.9.0') &&
        !configJsText.includes('0.9.0') &&
        !indexHtmlText.includes('0.9.0') &&
        !pkgJsonText.includes('0.9.0'),
      'Zero stale 0.9.0 version strings allowed across Studio files',
    );
  });
});




