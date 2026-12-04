/**
 * Learning Engineer (LE) Agent — Grammarly-Style Annotation Studio Controller (`web/app.js`)
 * Rubric v0.8.8 · Full WCAG 2.2 AA Keyboard/ARIA/Modal Accessibility & 5-Persona UX Optimizations
 *
 * Shares 100% of deterministic scoring, segmentation, KLI KC reconciliation, and Prior Knowledge
 * state transitions with `src/lib/le-scoring/scorer.ts` (`web/scorer.js`).
 */

import {
  checkMissingLoGate,
  checkInputSufficiencyGate,
  computeTrackScore,
  reconcileKliKcScope,
  preparePriorKnowledgeSeedFromKcs,
  evaluatePriorKnowledgeAudit,
  markRemainingPrerequisitesHave,
  buildRemediationPlacementPreview,
  buildPromotePrerequisiteToLoPreview,
  formatFixBriefMarkdown,
  summarizeTorusLoCoverage,
  formatKcLoInstrumentationCsv,
  detectPracticeMinutesInMarkdown,
  checkFixedTimeKcCeiling,
} from './scorer.js';
import { SAMPLE_DOCUMENTS } from './samples.js';
import { extractMarkdownFromFile, htmlToCleanMarkdown } from './docx-loader.js';
import {
  getConnectionStatus,
  getPilotFixQuotaState,
  recordSharedPilotFixUsage,
  configureConnection,
  clearEphemeralCredentials,
  executeAuditAction,
  detectLearnerAudienceFromMarkdown,
} from './ai-service.js';
import { getCheckGuidance } from './check-guidance.js';
import {
  foldCoResolvedFindings,
  extractAuthorableProseForMetrics,
  computeUnitBlockBounds,
  resolveUnitScopedQuoteRange,
  computeSequentialBlockDiffHunks,
  stripEmbeddedObjectivesBlockForQuiz,
  stripWorksheetMetadataLinesForQuiz,
  buildExportableDocumentMarkdown,
  resolveGeneratedFixReplacement,
} from './heuristic-analyzer.js';
import {
  isGateEnabled,
  isStudioUnlocked,
  verifyPilotPasscode,
  lockStudioSession,
} from './auth-gate.js';
import { LE_CONFIG } from './config.js';

const CIRCUMFERENCE = 2 * Math.PI * 35; // 219.91

const state = {
  rubric: null,
  eventsBound: false,
  track: 'objectives_only',
  viewMode: 'edit', // 'edit' | 'annotated'
  railTab: 'issues', // 'issues' | 'rubric' | 'kcs' | 'pk'
  findingFilter: 'all', // 'all' | 'high' | 'medium' | 'low' | 'autofix' | ...
  expandedImpactTiers: new Set(), // 'high' | 'medium' | 'low' drawers expanded beyond Top 3
  editingFindingId: null, // finding id currently open in inline Edit Fix drawer
  generatingFindingIds: new Set(), // finding ids currently calling AI Write Fix API
  educatorGoals: {
    learnerLevel: 'auto',
    domain: '',
    stakes: 'formative',
  },
  inlinePopoverFindingId: null,
  versions: [], // [{ id, label, title, markdown, linkedLoMarkdown, sampleOriginId? }]
  currentVersionIdx: 0,
  auditPayload: null,
  scoreOutput: null,
  inputSufficiencyGate: null, // Non-null when input is a 1-word stub / gibberish / missing structure
  scoredVersionId: null,
  findings: [],
  activeFindingId: null,
  kcDecisions: {},
  practiceMinutesOverride: null, // Optional fixed-time practice window (15 | 20 | 30 | 0)
  pkAudit: {
    auditHasRun: false,
    items: [],
    excludedItems: [],
    triage: {},
  },
  awaitingRecheck: false,
  loPanelUserExpanded: false,
  isBusy: false,
};

let activeModalEl = null;
let lastModalTriggerEl = null;
let lastInlinePopoverTriggerEl = null;
let lastInlinePopoverFindingId = null;

// --- DOM Elements ---
const els = {
  skipLink: document.getElementById('skip-to-workspace'),
  pilotLockScreen: document.getElementById('pilot-lock-screen'),
  pilotUnlockForm: document.getElementById('pilot-unlock-form'),
  pilotPasscodeInput: document.getElementById('pilot-passcode-input'),
  btnTogglePasscodeVis: document.getElementById('btn-toggle-passcode-vis'),
  pilotLockError: document.getElementById('pilot-lock-error'),
  btnUnlockStudio: document.getElementById('btn-unlock-studio'),
  btnUnlockLabel: document.getElementById('btn-unlock-label'),

  headerEl: document.getElementById('studio-topbar'),
  mainWorkspace: document.getElementById('main-workspace'),
  trackBtns: Array.from(document.querySelectorAll('.track-btn[data-track]')),
  btnConnectAi: document.getElementById('btn-connect-ai'),
  connStatusLabel: document.getElementById('conn-status-label'),
  fileUploadInput: document.getElementById('file-upload-input'),
  btnUploadDoc: document.getElementById('btn-upload-doc'),
  btnRunAudit: document.getElementById('btn-run-audit'),
  btnRunAuditLabel: document.getElementById('btn-run-audit-label'),
  btnLockSession: document.getElementById('btn-lock-session'),

  missingLoBanner: document.getElementById('missing-lo-banner'),
  missingLoMessage: document.getElementById('missing-lo-message'),
  btnCloseGate: document.getElementById('btn-close-gate'),
  btnGateOpenLoBox: document.getElementById('btn-gate-open-lo-box'),
  loFileUploadInput: document.getElementById('lo-file-upload-input'),
  btnGateUploadLo: document.getElementById('btn-gate-upload-lo'),
  btnGateDraftLos: document.getElementById('btn-gate-draft-los'),

  stagedBar: document.getElementById('staged-changes-bar'),
  stagedBarMessage: document.getElementById('staged-bar-message'),
  btnClearStaged: document.getElementById('btn-clear-staged'),
  btnPreviewApply: document.getElementById('btn-preview-apply'),

  recheckBar: document.getElementById('recheck-bar'),
  recheckBarMessage: document.getElementById('recheck-bar-message'),
  btnRecheckVersion: document.getElementById('btn-recheck-version'),

  loAnchorPanel: document.getElementById('lo-anchor-panel'),
  btnRunAuditFromLo: document.getElementById('btn-run-audit-from-lo'),
  btnToggleLoTextarea: document.getElementById('btn-toggle-lo-textarea'),
  linkedLoTextarea: document.getElementById('linked-lo-textarea'),

  paperDropzone: document.getElementById('paper-dropzone'),
  dropzoneStrip: document.getElementById('dropzone-strip'),
  docMetricsStrip: document.getElementById('doc-metrics-strip'),
  docTitleInput: document.getElementById('doc-title-input'),
  tabViewAnnotated: document.getElementById('tab-view-annotated'),
  tabViewEdit: document.getElementById('tab-view-edit'),
  btnOpenGoals: document.getElementById('btn-open-goals'),
  goalsPillLabel: document.getElementById('goals-pill-label'),
  editorPanelWrap: document.getElementById('editor-panel-wrap'),
  versionSelect: document.getElementById('version-select'),
  btnCompareVersion: document.getElementById('btn-compare-version'),
  btnExportBrief: document.getElementById('btn-export-brief'),
  btnExportMd: document.getElementById('btn-export-md'),
  samplePicker: document.getElementById('sample-picker'),
  markdownEditor: document.getElementById('markdown-editor'),
  annotatedCanvas: document.getElementById('annotated-canvas'),
  inlineHlPopover: document.getElementById('inline-hl-popover'),

  auditProgressCard: document.getElementById('audit-progress-card'),
  auditProgressTitle: document.getElementById('audit-progress-title'),
  auditProgressElapsed: document.getElementById('audit-progress-elapsed'),
  auditProgressStep: document.getElementById('audit-progress-step'),

  srScoreLive: document.getElementById('sr-score-live'),
  staleVersionBanner: document.getElementById('stale-version-banner'),
  btnRecheckInline: document.getElementById('btn-recheck-inline'),
  scoreRingFill: document.getElementById('score-ring-fill'),
  scoreRingNum: document.getElementById('score-ring-num'),
  readinessBadge: document.getElementById('readiness-badge'),
  scoreSplitLine: document.getElementById('score-split-line'),
  btnAuditPk: document.getElementById('btn-audit-pk'),
  scoreSummaryText: document.getElementById('score-summary-text'),
  scorePathReady: document.getElementById('score-path-ready'),
  dimensionBars: document.getElementById('dimension-bars'),

  railTabs: Array.from(document.querySelectorAll('.rail-tab')),
  railTabKc: document.getElementById('rail-tab-kc'),
  railTabpanel: document.getElementById('rail-tabpanel'),
  countIssues: document.getElementById('count-issues'),
  findingsToolbar: document.getElementById('findings-toolbar'),
  findingsFilterGroup: document.getElementById('findings-filter-group'),
  findingsBulkRow: document.getElementById('findings-bulk-row'),
  findingsShowingCount: document.getElementById('findings-showing-count'),
  btnStageAllFixes: document.getElementById('btn-stage-all-fixes'),
  railContent: document.getElementById('rail-content'),

  modalDiff: document.getElementById('modal-diff'),
  modalDiffTitle: document.getElementById('modal-diff-title'),
  modalDiffLead: document.getElementById('modal-diff-lead'),
  btnCloseDiffModal: document.getElementById('btn-close-diff-modal'),
  btnCancelApply: document.getElementById('btn-cancel-apply'),
  btnConfirmApply: document.getElementById('btn-confirm-apply'),
  diffPreviewList: document.getElementById('diff-preview-list'),

  modalConn: document.getElementById('modal-connection'),
  btnCloseConnModal: document.getElementById('btn-close-conn-modal'),
  inputProxyUrl: document.getElementById('input-proxy-url'),
  selectRamProvider: document.getElementById('select-ram-provider'),
  inputRamModel: document.getElementById('input-ram-model'),
  groupRamBaseUrl: document.getElementById('group-ram-baseurl'),
  inputRamBaseUrl: document.getElementById('input-ram-baseurl'),
  inputRamKey: document.getElementById('input-ram-key'),
  btnClearCreds: document.getElementById('btn-clear-creds'),
  btnUseOfflineMode: document.getElementById('btn-use-offline-mode'),
  btnSaveConn: document.getElementById('btn-save-conn'),

  modalGoals: document.getElementById('modal-goals'),
  btnCloseGoalsModal: document.getElementById('btn-close-goals-modal'),
  selectGoalsAudience: document.getElementById('select-goals-audience'),
  inputGoalsDomain: document.getElementById('input-goals-domain'),
  selectGoalsStakes: document.getElementById('select-goals-stakes'),
  btnResetGoals: document.getElementById('btn-reset-goals'),
  btnSaveGoals: document.getElementById('btn-save-goals'),

  toastRegion: document.getElementById('toast-region'),
};

// --- Initialization & Pilot Access Gate ---
async function init() {
  bindLockScreenEvents();

  if (!isGateEnabled() || isStudioUnlocked()) {
    await unlockAndMountStudio();
  } else {
    els.pilotLockScreen.hidden = false;
    els.headerEl.hidden = true;
    els.headerEl.inert = true;
    els.mainWorkspace.hidden = true;
    els.mainWorkspace.inert = true;
    els.skipLink.hidden = true;
    els.pilotPasscodeInput?.focus();
  }
}

function bindLockScreenEvents() {
  els.btnTogglePasscodeVis?.addEventListener('click', () => {
    const showing = els.pilotPasscodeInput.type === 'text';
    els.pilotPasscodeInput.type = showing ? 'password' : 'text';
    els.btnTogglePasscodeVis.setAttribute('aria-pressed', String(!showing));
    els.btnTogglePasscodeVis.setAttribute(
      'aria-label',
      showing ? 'Show passcode characters' : 'Hide passcode characters',
    );
    els.btnTogglePasscodeVis.textContent = showing ? 'Show' : 'Hide';
    els.pilotPasscodeInput.focus();
  });

  els.pilotUnlockForm?.addEventListener('submit', async (e) => {
    e.preventDefault();
    els.pilotLockError.hidden = true;
    els.btnUnlockStudio.disabled = true;
    els.btnUnlockLabel.textContent = 'Verifying Passcode...';

    try {
      const check = await verifyPilotPasscode(els.pilotPasscodeInput.value);
      if (!check.ok) {
        els.pilotLockError.textContent = check.error;
        els.pilotLockError.hidden = false;
        els.pilotPasscodeInput.select();
        return;
      }
      els.pilotPasscodeInput.value = '';
      els.pilotPasscodeInput.type = 'password';
      els.btnTogglePasscodeVis.setAttribute('aria-pressed', 'false');
      els.btnTogglePasscodeVis.setAttribute('aria-label', 'Show passcode characters');
      els.btnTogglePasscodeVis.textContent = 'Show';
      await unlockAndMountStudio();
      showToast('Pilot Studio unlocked. Passcode active in tab memory.', 'success');
    } finally {
      els.btnUnlockStudio.disabled = false;
      els.btnUnlockLabel.textContent = 'Unlock Annotation Studio';
    }
  });
}

async function unlockAndMountStudio() {
  if (!state.rubric) {
    const res = await fetch('./web/rubric-v0.3.json');
    state.rubric = await res.json();
  }

  els.pilotLockScreen.hidden = true;
  els.headerEl.hidden = false;
  els.headerEl.inert = false;
  els.mainWorkspace.hidden = false;
  els.mainWorkspace.inert = false;
  els.skipLink.hidden = false;

  loadSampleById(SAMPLE_DOCUMENTS[0].id);
  refreshConnectionBadge();
  if (!state.eventsBound) {
    bindEvents();
    state.eventsBound = true;
  }
}

function handleLockStudio() {
  lockStudioSession();
  clearEphemeralCredentials();
  state.versions = [];
  state.auditPayload = null;
  state.scoreOutput = null;
  state.findings = [];
  els.markdownEditor.value = '';
  els.annotatedCanvas.innerHTML = '';
  els.railContent.innerHTML = '';

  els.headerEl.hidden = true;
  els.headerEl.inert = true;
  els.mainWorkspace.hidden = true;
  els.mainWorkspace.inert = true;
  els.skipLink.hidden = true;
  els.pilotLockError.hidden = true;
  els.pilotLockScreen.hidden = false;
  refreshConnectionBadge();
  els.pilotPasscodeInput?.focus();
}

function currentVersion() {
  return state.versions[state.currentVersionIdx];
}

function syncEditorToCurrentVersion() {
  const v = currentVersion();
  if (!v) return;
  v.title = els.docTitleInput.value.trim() || 'Untitled Document';
  v.markdown = els.markdownEditor.value;
  v.linkedLoMarkdown = els.linkedLoTextarea.value;
}

function isCurrentVersionModifiedSinceAudit(v = currentVersion()) {
  if (!v || !state.scoreOutput || state.scoredVersionId !== v.id) return false;
  const snap = v.savedAuditSnapshot;
  if (!snap) return false;
  return (
    snap.scoredMarkdown !== v.markdown ||
    snap.scoredLinkedLoMarkdown !== v.linkedLoMarkdown
  );
}

function reanchorFindingsForMarkdown(markdown) {
  const occupiedByUnitCheck = new Map();
  for (const f of state.findings) {
    if (!f.quote) {
      f.range = null;
      if (f.decision === 'accepted') f.decision = 'pending';
      continue;
    }
    const key = `${f.unit}::${f.check}`;
    const occupied = occupiedByUnitCheck.get(key) || [];
    if (
      f.range &&
      markdown.slice(f.range.start, f.range.end) === f.quote &&
      !occupied.some((r) => f.range.start < r.end && f.range.end > r.start)
    ) {
      occupied.push(f.range);
      occupiedByUnitCheck.set(key, occupied);
      continue;
    }
    f.range = resolveUnitScopedQuoteRange(markdown, f.unit, f.unitLabel, f.quote, occupied);
    if (f.range) {
      occupied.push(f.range);
      occupiedByUnitCheck.set(key, occupied);
    } else if (f.decision === 'accepted') {
      f.decision = 'pending';
    }
  }
}

function isUnmodifiedBuiltInSample() {
  if (state.versions.length !== 1) return false;
  const v = state.versions[0];
  if (!v?.sampleOriginId) return false;
  const orig = SAMPLE_DOCUMENTS.find((s) => s.id === v.sampleOriginId);
  return Boolean(orig && v.markdown.trim() === orig.markdown.trim());
}

function loadSampleById(sampleId) {
  const sample = SAMPLE_DOCUMENTS.find((s) => s.id === sampleId) || SAMPLE_DOCUMENTS[0];
  const hadCustomGoals = Boolean(
    state.educatorGoals &&
      (state.educatorGoals.learnerLevel !== 'auto' ||
        state.educatorGoals.domain?.trim() ||
        state.educatorGoals.stakes !== 'formative'),
  );
  if (hadCustomGoals) {
    state.educatorGoals = { learnerLevel: 'auto', domain: '', stakes: 'formative' };
  }
  state.track = sample.track;
  els.samplePicker.value = sample.id;
  state.versions = [
    {
      id: 'v1',
      label: 'v1 · Initial Draft',
      title: sample.title,
      markdown: sample.markdown,
      linkedLoMarkdown: sample.linkedLoMarkdown || '',
      sampleOriginId: sample.id,
    },
  ];
  state.currentVersionIdx = 0;
  resetAuditStateForNewDoc();
  renderAll();
  if (hadCustomGoals) {
    showToast('Reset Pedagogical Goals to Auto-Detect · Formative for built-in sample.', 'info');
  }
}

function resetAuditStateForNewDoc() {
  state.auditPayload = null;
  state.scoreOutput = null;
  state.inputSufficiencyGate = null;
  state.scoredVersionId = null;
  state.findings = [];
  state.findingFilter = 'all';
  state.expandedImpactTiers = new Set();
  state.editingFindingId = null;
  state.activeFindingId = null;
  state.kcDecisions = {};
  state.practiceMinutesOverride = null;
  state.pkAudit = { auditHasRun: false, items: [], excludedItems: [], triage: {} };
  state.awaitingRecheck = false;
  state.loPanelUserExpanded = false;
  state.viewMode = 'edit';
  els.missingLoBanner.hidden = true;
}

// --- Accessible Toast Notifications (Replaces Blocking window.alert) ---
function showToast(message, variant = 'info') {
  if (!els.toastRegion) return;
  const toast = document.createElement('div');
  toast.className = `toast ${variant === 'error' ? 'toast--error' : variant === 'success' ? 'toast--success' : ''}`;
  if (variant === 'error') toast.setAttribute('role', 'alert');

  const span = document.createElement('span');
  span.textContent = message;
  toast.appendChild(span);

  els.toastRegion.appendChild(toast);
  setTimeout(() => {
    toast.remove();
  }, 4600);
}

// --- Accessible Modal Focus Trap & Escape Manager (WCAG 2.1.2 & 2.4.3) ---
function openModal(backdropEl, triggerEl = document.activeElement) {
  activeModalEl = backdropEl;
  lastModalTriggerEl = triggerEl;
  backdropEl.hidden = false;

  if (els.headerEl) els.headerEl.inert = true;
  if (els.mainWorkspace) els.mainWorkspace.inert = true;

  const focusable = getModalFocusableElements(backdropEl);
  if (focusable.length > 0) {
    focusable[0].focus();
  } else {
    backdropEl.querySelector('.modal-dialog')?.focus();
  }
}

function closeModal(backdropEl = activeModalEl) {
  if (!backdropEl) return;
  backdropEl.hidden = true;
  if (els.headerEl) els.headerEl.inert = false;
  if (els.mainWorkspace) els.mainWorkspace.inert = false;

  const toFocus = lastModalTriggerEl;
  activeModalEl = null;
  lastModalTriggerEl = null;
  if (toFocus && typeof toFocus.focus === 'function') {
    toFocus.focus();
  }
}

function getModalFocusableElements(container) {
  return Array.from(
    container.querySelectorAll(
      'a[href], button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex]:not([tabindex="-1"])',
    ),
  ).filter((el) => !el.hidden && el.offsetParent !== null);
}

function buildTrackStarterTemplate(track) {
  if (track === 'objectives_only') {
    return `## Module Learning Objectives\n\nBy the end of this module, learners will be able to:\n- **LO1:** Classify research studies as randomized experiments or observational cohorts given a study protocol.\n- **LO2:** Diagnose violations of constant variance from residual-versus-fitted diagnostic plots.\n`;
  }
  if (track === 'assessment_quiz') {
    return `## Target Learning Objectives\n- **LO1:** Interpret 95% frequentist confidence intervals in applied research contexts.\n\n### Question 1 (LO1 · Formative MCQ)\nA researcher reports a 95% confidence interval of [1.8, 4.2] mmHg for mean blood-pressure reduction. Which interpretation is valid?\n- A. There is a 95% probability that the true population mean moves between 1.8 and 4.2.\n- B. Across repeated random samples of this size, approximately 95% of constructed intervals cover the fixed population mean. *\n- C. Exactly 95% of individual patients experienced reductions between 1.8 and 4.2 mmHg.\n\nFeedback: **B (Correct):** Explains long-run coverage of a fixed parameter. **A (Incorrect):** Treats fixed mu as random. **C (Incorrect):** Confuses population mean interval with individual data spread.\n`;
  }
  if (track === 'lesson_activity') {
    return `## Target Learning Objectives\n- **LO1:** Compute posterior probability using a natural-frequency cohort tree.\n\n## Worked Example: Converting Base Rates to Natural Frequencies\n**Step 1 (Cohort Base Rate):** Out of 1,000 screened patients at 1% prevalence, 10 have the condition and 990 do not.\n**Step 2 (True vs. False Positives):** With 90% sensitivity, 9 of 10 affected patients test positive; with 9% false-positive rate, 89 of 990 unaffected patients also test positive.\n\n## Learn by Doing 1 (LO1)\nUsing the counts above, what proportion of all positive tests (9 + 89 = 98) are true positives?\n- A. 90% (9 / 10)\n- B. 9.2% (9 / 98) *\n\nFeedback: **B (Correct):** Divides true positives (9) by total positive tests (98). **A (Incorrect):** Confuses sensitivity P(+|D) with posterior P(D|+).\n`;
  }
  return `## Module Learning Objectives\n- **LO1:** Diagnose confounding variables in observational study designs.\n\n## Section 1: Confounding & Backdoor Paths\nA confounder must influence both treatment assignment and the outcome rather than lying on the causal pathway between them.\n\n**Worked Example:** When comparing hospital mortality across clinics, baseline patient severity affects both clinic referral and survival.\n\n## Learn by Doing 1 (LO1 · Inline Practice)\nIn an observational study of tutoring hours and exam scores, prior GPA predicts both tutoring signup and exam score. What role does prior GPA play?\n- A. Mediator on the causal path\n- B. Confounder requiring adjustment *\n\nFeedback: **B (Correct):** Prior GPA causes both treatment selection and outcome. **A (Incorrect):** Tutoring did not cause prior GPA.\n`;
}

// --- Core Audit Execution (Explicit Click Only — ADR-0003) ---
async function triggerAudit(actionType = 'review') {
  if (state.isBusy) return;
  syncEditorToCurrentVersion();
  const v = currentVersion();

  // Step 0: Zero-Credit Input Sufficiency & Artifact Validity Gate ("lo", "module", gibberish, stub, track mismatch)
  const sufficiency = checkInputSufficiencyGate({
    track: state.track,
    docMarkdown: v.markdown,
  });
  if (!sufficiency.sufficient) {
    state.inputSufficiencyGate = sufficiency;
    state.auditPayload = null;
    state.scoreOutput = null;
    state.findings = [];
    state.awaitingRecheck = false;
    els.missingLoBanner.hidden = true;
    state.railTab = 'issues';
    renderAll();
    showToast(`${sufficiency.headline} (0 API credits used).`, 'info');
    return;
  }
  state.inputSufficiencyGate = null;

  // Step 1: Zero-Credit Pre-Review Missing-LO Gate (ADR-0008)
  const gate = checkMissingLoGate({
    track: state.track,
    docMarkdown: v.markdown,
    linkedWorkspaceLoDocId: v.linkedLoMarkdown.trim() ? 'inline-reference-anchor' : undefined,
    linkedWorkspaceLoMarkdown: v.linkedLoMarkdown,
  });

  if (!gate.readyToReview) {
    els.missingLoMessage.textContent = gate.message;
    els.missingLoBanner.hidden = false;
    els.loAnchorPanel.hidden = false;
    els.linkedLoTextarea.hidden = false;
    els.btnToggleLoTextarea.setAttribute('aria-expanded', 'true');
    els.btnToggleLoTextarea.textContent = 'Collapse Reference LOs';
    els.missingLoBanner.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    showToast('Target Learning Objectives are required before scoring (0 credits spent).', 'info');
    return;
  }
  els.missingLoBanner.hidden = true;

  setBusy(true, actionType === 'recheck' ? 'Rechecking...' : 'Auditing...');
  try {
    const payload = await executeAuditAction({
      action: actionType,
      track: state.track,
      docMarkdown: v.markdown,
      linkedLoMarkdown: v.linkedLoMarkdown,
      rubric: state.rubric,
      educatorGoals: state.educatorGoals,
    });

    state.auditPayload = payload;
    state.inputSufficiencyGate = null;
    state.awaitingRecheck = false;
    state.scoredVersionId = v.id;
    state.findingFilter = 'all';
    state.editingFindingId = null;
    buildFlattenedFindings(v.markdown, payload);
    recomputeDeterministicScore();
    v.savedAuditSnapshot = {
      auditPayload: structuredClone(state.auditPayload),
      findings: structuredClone(state.findings),
      pkAudit: structuredClone(state.pkAudit),
      scoredMarkdown: v.markdown,
      scoredLinkedLoMarkdown: v.linkedLoMarkdown,
      stakesAtSnapshot: state.educatorGoals?.stakes || 'formative',
    };
    state.viewMode = 'annotated';
    state.railTab = 'issues';
    renderAll();

    showToast(
      `${actionType === 'recheck' ? 'Rechecked' : 'Audited'} ${v.id}: ${state.scoreOutput.displayScore}/100 (${
        state.findings.length
      } finding${state.findings.length === 1 ? '' : 's'}).`,
      state.scoreOutput.ready ? 'success' : 'info',
    );
  } catch (err) {
    showToast(`Audit Error: ${err.message || err}`, 'error');
  } finally {
    setBusy(false);
  }
}

function classifyFindingCategory(checkId) {
  if (/^DG-0[1-4]$/i.test(checkId)) return 'objectives';
  if (/^O[1-7]$/i.test(checkId) && state.track === 'full_module') return 'objectives';
  if (/^I[1-4]$/i.test(checkId)) return 'instruction';
  if (/^P[1-5]$/i.test(checkId)) return 'practice';
  if (
    /^(?:M[12]|C[1-5])$/i.test(checkId) &&
    (state.track === 'lesson_activity' || state.track === 'full_module')
  ) {
    return 'media_a11y';
  }
  if (/^FB-/i.test(checkId)) return 'feedback';
  if (/^(?:IWF|OE|CATA|NUM|TXT|ORD|MI)-/i.test(checkId)) return 'item';
  return 'alignment';
}

function upstreamPriorityRank(checkId) {
  if (/^DG-0[1-4]$/i.test(checkId)) return 1;
  if (/^O[1-7]$/i.test(checkId)) return 2;
  if (/^A[1-5]$/i.test(checkId)) return 3;
  if (/^I[1-4]$/i.test(checkId) || /^S[1-5]$/i.test(checkId)) return 4;
  if (/^(?:IWF|OE|CATA|NUM|TXT|ORD|MI)-/i.test(checkId)) return 5;
  if (/^P[1-5]$/i.test(checkId) || /^FB-/i.test(checkId)) return 6;
  return 7;
}

function buildFlattenedFindings(docMarkdown, payload) {
  const checkLookup = new Map(state.rubric.checks.map((c) => [c.id, c]));
  const suppressExamFb = Boolean(
    payload?.feedbackWithheldForSecureExam || state.educatorGoals?.stakes === 'high_stakes_exam',
  );
  const rawList = [];

  for (const u of payload.results || []) {
    for (const f of u.findings || []) {
      if (f.status === 'not_applicable' || f.status === 'meets') continue;
      if (suppressExamFb && /^FB-/i.test(f.check)) continue;
      rawList.push({
        unit: u.unit,
        unitLabel: u.label || u.unit,
        ...f,
      });
    }
  }

  for (const q of payload.questions || []) {
    for (const f of q.findings || []) {
      if (f.status === 'not_applicable' || f.status === 'meets') continue;
      if (suppressExamFb && /^FB-/i.test(f.check)) continue;
      rawList.push({
        unit: q.id,
        unitLabel: q.label || q.id.toUpperCase(),
        ...f,
      });
    }
  }

  // Anchor every quote inside its own unit bounds first (with per-check occupied spans) & hydrate canonical Evidence + Done-When + Impact (0 LLM tokens!)
  const occupiedByUnitCheck = new Map();
  const built = rawList.map((item, idx) => {
    const spec = checkLookup.get(item.check);
    const guidance = getCheckGuidance(item.check, item.status);
    const occKey = `${item.unit}::${item.check}`;
    const occupied = occupiedByUnitCheck.get(occKey) || [];
    const range = item.quote
      ? resolveUnitScopedQuoteRange(docMarkdown, item.unit, item.unitLabel, item.quote, occupied)
      : null;
    if (range) {
      occupied.push(range);
      occupiedByUnitCheck.set(occKey, occupied);
    }
    const isBlocker =
      (item.check === 'S3' || item.check === 'I1') && item.status !== 'minor_risk';

    // Preserve concise math/key solver notes ONLY when genuinely informative (never generic "bare/uninformative" filler)
    const rawNote = String(item.note || '').trim();
    const solverNote =
      rawNote && !/review against rubric|bare|uninformative/i.test(rawNote)
        ? rawNote
        : (item.check === 'S3' || item.check === 'I1') &&
            item.reason &&
            !/review against rubric/i.test(item.reason)
          ? String(item.reason).trim()
          : '';

    return {
      id: `f-${idx + 1}`,
      check: item.check,
      category: classifyFindingCategory(item.check),
      impact: guidance.impact, // 'high' | 'medium' | 'low'
      impactRank: guidance.impactRank, // 1 | 2 | 3
      checkPoints: Number(spec?.points_by_track?.[state.track] || 0),
      isBlocker,
      status: item.status, // 'revise' | 'unverified' | 'minor_risk'
      unit: item.unit,
      unitLabel: item.unitLabel,
      patternUnitIds: Array.isArray(item.patternUnitIds) ? item.patternUnitIds : undefined,
      title: guidance.headline,
      checkLabel: spec?.label || item.check,
      evidence: guidance.evidence,
      doneWhen: guidance.doneWhen,
      solverNote,
      reason: `${guidance.doneWhen}${solverNote ? ` (${solverNote})` : ''} — Evidence: ${guidance.evidence}`,
      quote: range ? docMarkdown.slice(range.start, range.end) : item.quote || '',
      replacement: item.replacement,
      repairAction: item.repairAction,
      userEdited: false,
      range, // { start, end } or null
      decision: 'pending', // 'pending' | 'accepted' | 'dismissed'
    };
  });

  // Fold co-resolved sibling checks (e.g., FB-M2/M3 into FB-M1, OE-06..08/A5 into S3, O1 into O3) so one rewrite = one card
  const consolidated = foldCoResolvedFindings(built);

  // Strict Impact-First Sort: High (1, with Ready-Blockers S3/I1 first) -> Medium (2) -> Low (3) -> Track Point Weight -> Upstream
  consolidated.sort((a, b) => {
    if (a.impactRank !== b.impactRank) return a.impactRank - b.impactRank;
    const blockerDiff = Number(b.isBlocker) - Number(a.isBlocker);
    if (blockerDiff !== 0) return blockerDiff;
    if (b.checkPoints !== a.checkPoints) return b.checkPoints - a.checkPoints;
    return upstreamPriorityRank(a.check) - upstreamPriorityRank(b.check);
  });

  // Assign 1-based rank index & mark shared-pilot 20-fix index on AI auto-fixes
  let autoFixOrdinal = 0;
  consolidated.forEach((f, i) => {
    f.rank = i + 1;
    if (typeof f.replacement === 'string' && f.range) {
      autoFixOrdinal += 1;
      f.autoFixOrdinal = autoFixOrdinal;
    } else {
      f.autoFixOrdinal = 0;
    }
  });

  state.expandedImpactTiers = new Set();
  state.findings = consolidated;
}

function locateBestQuoteRange(text, quote, blockedRanges = []) {
  const cleanQuote = String(quote || '').trim();
  if (!cleanQuote) return null;

  const isFree = (start, end) => !blockedRanges.some((r) => start < r.end && end > r.start);

  // 1. Exact substring match
  let searchFrom = 0;
  while (searchFrom < text.length) {
    const idx = text.indexOf(cleanQuote, searchFrom);
    if (idx === -1) break;
    const end = idx + cleanQuote.length;
    if (isFree(idx, end)) return { start: idx, end };
    searchFrom = idx + 1;
  }

  // 2. Strip leading list marker ('- ', '* ', '1. ') if model quoted with/without bullet
  const stripped = cleanQuote.replace(/^(?:[-*•]|\d+[.)])\s+/, '');
  if (stripped !== cleanQuote && stripped.length > 6) {
    const idx = text.indexOf(stripped);
    if (idx !== -1 && isFree(idx, idx + stripped.length)) {
      return { start: idx, end: idx + stripped.length };
    }
  }

  // 3. Whitespace-normalized & markdown-emphasis-tolerant regex match
  if (stripped.length >= 10) {
    const escaped = stripped
      .replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
      .replace(/\\\*\\\*/g, '(?:\\*\\*)?')
      .replace(/\s+/g, '\\s+');
    try {
      const re = new RegExp(escaped, 'i');
      const m = re.exec(text);
      if (m && isFree(m.index, m.index + m[0].length)) {
        return { start: m.index, end: m.index + m[0].length };
      }
    } catch {}
  }

  return null;
}

function findAvailableQuoteRange(text, quote, occupiedRanges = []) {
  return locateBestQuoteRange(text, quote, occupiedRanges);
}

function recomputeDeterministicScore() {
  if (!state.auditPayload || !state.rubric) return;

  state.scoreOutput = computeTrackScore({
    rubric: state.rubric,
    track: state.track,
    loContextSatisfied: true,
    expectedUnitsByType: state.auditPayload.expectedUnitsByType || {},
    unitResults: state.auditPayload.results || [],
    questions: state.auditPayload.questions || [],
    feedbackWithheldForSecureExam: Boolean(
      state.auditPayload.feedbackWithheldForSecureExam ||
        state.educatorGoals?.stakes === 'high_stakes_exam',
    ),
    referenceOnlyResource: Boolean(state.auditPayload.referenceOnlyResource),
    omittedClaimedAssessment: Boolean(state.auditPayload.omittedClaimedAssessment),
    priorKnowledgeAudit: state.pkAudit,
  });

  hydrateFindingPointGains();
}

function hydrateFindingPointGains() {
  if (!state.scoreOutput) return;
  const checkMap = new Map(
    (state.scoreOutput.checkBreakdowns || []).map((c) => [c.checkId, c]),
  );
  const qMap = new Map(
    (state.scoreOutput.questionBreakdowns || []).map((q) => [q.questionId, q]),
  );

  const singleGain = (checkId, unit, status, checkPoints) => {
    if (status === 'minor_risk') return 0;
    const cb = checkMap.get(checkId);
    if (cb && cb.unitsApplicable > 0) {
      return Math.max(0, cb.pointsAvailable / cb.unitsApplicable);
    }
    const qb = qMap.get(unit);
    if (qb) {
      if (/^FB-/i.test(checkId) && qb.feedbackChecksApplicable > 0) {
        return Math.max(0, qb.feedbackPointsAvailable / qb.feedbackChecksApplicable);
      }
      if (qb.itemChecksApplicable > 0) {
        return Math.max(0, qb.itemPointsAvailable / qb.itemChecksApplicable);
      }
      return 0;
    }
    return checkPoints > 0 ? checkPoints : 0;
  };

  const unitCheckCounts = new Map();
  for (const f of state.findings) {
    if (f.decision === 'dismissed') continue;
    const key = `${f.unit}::${f.check}`;
    unitCheckCounts.set(key, (unitCheckCounts.get(key) || 0) + 1);
  }

  for (const f of state.findings) {
    const shareDivisor = Math.max(1, unitCheckCounts.get(`${f.unit}::${f.check}`) || 1);
    let total = singleGain(f.check, f.unit, f.status, f.checkPoints) / shareDivisor;
    for (const lc of f.linkedChecks || []) {
      total += singleGain(lc.check, lc.unit, lc.status, lc.checkPoints || 0);
    }
    f.estimatedPointGain = Number(total.toFixed(1));
  }
}

function estimateReadingGradeLevel(markdown) {
  return extractAuthorableProseForMetrics(markdown).gradeLevel;
}

function renderGoalsPillAndDocMetrics(markdown) {
  const goals = state.educatorGoals || { learnerLevel: 'auto', domain: '', stakes: 'formative' };
  const detectedAudience = detectLearnerAudienceFromMarkdown(
    `${currentVersion()?.linkedLoMarkdown || ''}\n${markdown || ''}`,
  );
  const effectiveLevel =
    goals.learnerLevel && goals.learnerLevel !== 'auto' ? goals.learnerLevel : detectedAudience;

  const shortLevelMap = {
    k5_elementary: 'Elem K–5',
    k12_secondary: 'Grades 6–12',
    undergraduate: 'Undergrad',
    grad_clinical: 'Grad / Clinical',
    adult_workforce: 'Workforce L&D',
  };
  const stakesShortMap = {
    formative: 'Formative',
    checkpoint_quiz: 'Checkpoint',
    high_stakes_exam: 'Secure Exam',
  };

  const isCustomized =
    goals.learnerLevel !== 'auto' || Boolean(goals.domain?.trim()) || goals.stakes !== 'formative';

  if (els.btnOpenGoals && els.goalsPillLabel) {
    els.btnOpenGoals.dataset.customized = String(isCustomized);
    const levelLabel =
      goals.learnerLevel === 'auto'
        ? `Auto (${shortLevelMap[effectiveLevel] || 'Higher Ed'})`
        : shortLevelMap[goals.learnerLevel] || 'Custom';
    const domainPart = goals.domain?.trim() ? ` · ${goals.domain.trim().slice(0, 18)}` : '';
    const stakesPart =
      goals.stakes !== 'formative' ? ` · ${stakesShortMap[goals.stakes]}` : '';
    els.goalsPillLabel.textContent = `Goals: ${levelLabel}${domainPart}${stakesPart}`;
  }

  if (!els.docMetricsStrip) return;
  const metrics = extractAuthorableProseForMetrics(markdown);
  const wordCount = metrics.wordCount;
  const grade = metrics.gradeLevel;
  const explicitMins = detectPracticeMinutesInMarkdown(markdown);
  const mdWithoutLos = stripWorksheetMetadataLinesForQuiz(
    stripEmbeddedObjectivesBlockForQuiz(markdown),
  )
    .replace(/^\s*#\s+[^\n]+(?:\n|$)/, '')
    .trim();
  const headedOrTokamakCount = (
    String(markdown || '').match(
      /(?:^|\n)(?:#{2,4}\s*(?:Q(?:uestion)?|OE|Item|Problem|Prompt|Exercise)\s*\d+|\|\s*CustomElement\s*\|\s*(?!YouTube|Video|Audio|Image|Webpage|Iframe))/gi,
    ) || []
  ).length;
  const numberedQuizCount =
    headedOrTokamakCount === 0 && state.track === 'assessment_quiz'
      ? (mdWithoutLos.match(/(?:^|\n)\d+[.)]\s+(?:[A-Z("'\[\*])/g) || []).length
      : 0;
  const unheadedSingleCount =
    headedOrTokamakCount === 0 &&
    numberedQuizCount === 0 &&
    state.track === 'assessment_quiz' &&
    (/\?|_{3,}|[☐☑☒]|\bTrue\s*(?:\/|\s+or\s+)\s*False\b/i.test(mdWithoutLos) ||
      /^(?:[-*•]\s*)?(?:\[[xX ]\]\s*|[☐☑☒]\s*)?(?:\([A-Ea-e]\)|[A-Ea-e][.:)])\s+\S/m.test(
        mdWithoutLos,
      ) ||
      /^(?:[-*•]\s*)?(?:\[[xX ]\]|[☐☑☒])\s+\S/m.test(mdWithoutLos) ||
      /^\s*\*{0,2}(?:Correct\s+Answer|Answer\s+Key|Answer)\*{0,2}\s*:/im.test(mdWithoutLos))
      ? 1
      : 0;
  const qCount =
    state.auditPayload?.questions?.length ||
    headedOrTokamakCount ||
    numberedQuizCount ||
    unheadedSingleCount;
  const estActiveMins =
    explicitMins ||
    Math.max(1, Math.round(wordCount / 180 + qCount * 1.5));

  const maxRecommendedGrade =
    effectiveLevel === 'k5_elementary' ? 6.5 : effectiveLevel === 'k12_secondary' ? 11.2 : null;
  const hasReadingMismatch =
    grade !== null && maxRecommendedGrade !== null && grade > maxRecommendedGrade;

  els.docMetricsStrip.innerHTML = `<div class="doc-metrics-strip__group">
      <span class="doc-metric-item">Words: <strong>${wordCount}</strong></span>
      ${
        qCount > 0
          ? `<span class="doc-metric-item">Items: <strong>${qCount}</strong></span>`
          : ''
      }
      <span class="doc-metric-item">Est. Learner Time: <strong>~${estActiveMins} min${
        explicitMins ? ' (fixed window)' : ''
      }</strong></span>
      ${
        grade !== null
          ? `<span class="doc-metric-item">Prose Grade: <strong>~${grade}</strong></span>`
          : ''
      }
    </div>
    <div class="doc-metrics-strip__group">
      ${
        hasReadingMismatch
          ? `<span class="doc-metric-warn">⚠ Est. Grade ${grade} prose exceeds ${
              shortLevelMap[effectiveLevel]
            } target — use "Simpler for Learners" steer on rewrites</span>`
          : `<span class="doc-metric-ok">Audience Register: ${escapeHtml(
              shortLevelMap[effectiveLevel] || 'Higher Ed',
            )}</span>`
      }
    </div>`;
}

// --- Rendering ---
function renderAll() {
  const v = currentVersion();
  if (!v) return;

  // Track buttons
  els.trackBtns.forEach((btn) => {
    btn.setAttribute('aria-pressed', String(btn.dataset.track === state.track));
  });

  // Track 2/3 Reference LO box (and Track 4 external LO anchor when attached)
  const usesReferenceLoPanel =
    state.track === 'assessment_quiz' ||
    state.track === 'lesson_activity' ||
    (state.track === 'full_module' &&
      (Boolean(v.linkedLoMarkdown.trim()) || !els.missingLoBanner.hidden));
  els.loAnchorPanel.hidden = !usesReferenceLoPanel;
  if (
    usesReferenceLoPanel &&
    (state.track === 'lesson_activity' || state.track === 'full_module') &&
    !v.linkedLoMarkdown.trim() &&
    els.missingLoBanner.hidden &&
    !state.loPanelUserExpanded
  ) {
    els.linkedLoTextarea.hidden = true;
    els.btnToggleLoTextarea.setAttribute('aria-expanded', 'false');
    els.btnToggleLoTextarea.textContent = 'Add / Edit Reference LOs';
  } else if (
    usesReferenceLoPanel &&
    (v.linkedLoMarkdown.trim() || state.loPanelUserExpanded)
  ) {
    els.linkedLoTextarea.hidden = false;
    els.btnToggleLoTextarea.setAttribute('aria-expanded', 'true');
    els.btnToggleLoTextarea.textContent = 'Collapse Reference LOs';
  }
  const showQuickRunWithLo =
    usesReferenceLoPanel && !state.scoreOutput && Boolean(v.linkedLoMarkdown.trim());
  els.btnRunAuditFromLo.hidden = !showQuickRunWithLo;

  // Unhide KLI KCs across ALL 4 tracks so Track 2/3 authors can inspect KLI Fixed-Time Scope & export DataShop KC-LO CSV!
  els.railTabKc.hidden = false;
  const kcCount = state.auditPayload?.kc_candidates?.length || 0;
  els.railTabKc.textContent = kcCount > 0 ? `KLI KCs (${kcCount})` : 'KLI KCs';

  // Editor & Version selector
  els.docTitleInput.value = v.title;
  els.markdownEditor.value = v.markdown;
  els.linkedLoTextarea.value = v.linkedLoMarkdown;

  renderGoalsPillAndDocMetrics(v.markdown);

  els.versionSelect.innerHTML = state.versions
    .map(
      (ver, idx) =>
        `<option value="${idx}" ${idx === state.currentVersionIdx ? 'selected' : ''}>${escapeHtml(
          ver.label,
        )}</option>`,
    )
    .join('');
  if (els.btnCompareVersion) {
    els.btnCompareVersion.hidden = state.versions.length < 2;
  }

  // View toggle (WAI-ARIA APG Roving Tabindex + Tabpanels)
  const isAnnotated = state.viewMode === 'annotated';
  els.tabViewAnnotated.setAttribute('aria-selected', String(isAnnotated));
  els.tabViewAnnotated.tabIndex = isAnnotated ? 0 : -1;
  els.tabViewEdit.setAttribute('aria-selected', String(!isAnnotated));
  els.tabViewEdit.tabIndex = !isAnnotated ? 0 : -1;

  els.editorPanelWrap.hidden = isAnnotated;
  els.annotatedCanvas.hidden = !isAnnotated;

  if (isAnnotated) {
    renderAnnotatedDocument(v.markdown);
  } else {
    closeInlinePopover(false);
  }

  // Staged changes bar & Recheck bar
  const acceptedList = state.findings.filter(
    (f) => f.decision === 'accepted' && typeof f.replacement === 'string' && f.range,
  );
  els.stagedBar.hidden = acceptedList.length === 0;
  if (acceptedList.length > 0) {
    els.stagedBarMessage.textContent = `${acceptedList.length} accepted revision${
      acceptedList.length === 1 ? '' : 's'
    } staged — preview diff to create version v${state.versions.length + 1}.`;
  }

  const isStaleVersion =
    state.awaitingRecheck ||
    Boolean(state.scoreOutput && state.scoredVersionId && state.scoredVersionId !== v.id);
  els.recheckBar.hidden = !isStaleVersion;
  els.staleVersionBanner.hidden = !isStaleVersion;

  renderScoreCard(isStaleVersion);
  renderRailTabs();
  renderFindingsToolbar();
  renderRailContent();
}

function closeInlinePopover(restoreFocus = false) {
  const targetFid = lastInlinePopoverFindingId;
  state.inlinePopoverFindingId = null;
  if (els.inlineHlPopover) {
    els.inlineHlPopover.hidden = true;
    els.inlineHlPopover.innerHTML = '';
  }
  if (restoreFocus) {
    const liveMark =
      (targetFid &&
        els.annotatedCanvas?.querySelector(
          `mark[data-finding-id="${CSS.escape(targetFid)}"], mark[data-finding-ids~="${CSS.escape(targetFid)}"]`,
        )) ||
      (lastInlinePopoverTriggerEl && document.contains(lastInlinePopoverTriggerEl)
        ? lastInlinePopoverTriggerEl
        : null);
    liveMark?.focus({ preventScroll: true });
  }
  lastInlinePopoverTriggerEl = null;
  lastInlinePopoverFindingId = null;
}

function openInlineHighlightPopover(markEl, findingId, { focusInside = true } = {}) {
  if (!els.inlineHlPopover || !els.paperDropzone) return;
  const f = state.findings.find((x) => x.id === findingId);
  if (!f || f.decision === 'dismissed') {
    closeInlinePopover(false);
    return;
  }

  state.inlinePopoverFindingId = f.id;
  lastInlinePopoverTriggerEl = markEl;
  lastInlinePopoverFindingId = f.id;

  const groupIds = String(markEl.dataset.findingIds || f.id)
    .split(/\s+/)
    .filter(Boolean);
  const groupFindings = groupIds
    .map((gid) => state.findings.find((x) => x.id === gid))
    .filter((x) => x && x.decision !== 'dismissed');

  const multiTabsHtml =
    groupFindings.length > 1
      ? `<div class="inline-hl-popover__tabs" role="tablist" aria-label="Checks on this highlighted text">
          ${groupFindings
            .map(
              (gf) =>
                `<button type="button" role="tab" class="inline-hl-popover__tab ${
                  gf.id === f.id ? 'is-active' : ''
                }" aria-selected="${String(gf.id === f.id)}" tabindex="${
                  gf.id === f.id ? '0' : '-1'
                }" data-popover-switch="${gf.id}">${escapeHtml(
                  gf.check,
                )}${gf.decision === 'accepted' ? ' ✓' : ''}</button>`,
            )
            .join('')}
        </div>`
      : '';

  const linkedBadgeHtml =
    Array.isArray(f.linkedChecks) && f.linkedChecks.length > 0
      ? `<span class="linked-checks-pill" title="One rewrite here also resolves: ${escapeHtml(
          f.linkedChecks.map((lc) => lc.check).join(', '),
        )}">+${f.linkedChecks.length} linked: ${escapeHtml(
          f.linkedChecks.map((lc) => lc.check).join(', '),
        )}</span>`
      : '';

  const quotaState = getPilotFixQuotaState();
  const stagedAiFixes = countUnchargedStagedAiFixes();
  const hasFix = typeof f.replacement === 'string' && Boolean(f.range);
  const quotaLocked = hasFix
    ? isFindingFixQuotaLocked(f, quotaState, stagedAiFixes)
    : isQuotaExhaustedForNewAiFix(quotaState, stagedAiFixes);
  const isGenerating = state.generatingFindingIds.has(f.id);

  els.inlineHlPopover.innerHTML = `${multiTabsHtml}<div class="inline-hl-popover__head">
      <div>
        <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;margin-bottom:3px">
          <span class="check-pill">${escapeHtml(f.check)}</span>
          ${linkedBadgeHtml}
          <span class="impact-pill impact-pill--${f.impact}">Impact: ${escapeHtml(
            f.impact.charAt(0).toUpperCase() + f.impact.slice(1),
          )}</span>
          ${
            f.estimatedPointGain > 0
              ? `<span class="pts-gain-pill">+${f.estimatedPointGain.toFixed(1)} pts</span>`
              : ''
          }
        </div>
        <h4 class="inline-hl-popover__title">${escapeHtml(f.title)}</h4>
      </div>
      <button type="button" class="btn btn-xs" data-popover-close="true" aria-label="Close inline suggestion popup">✕</button>
    </div>
    <p class="inline-hl-popover__done"><strong>Done when:</strong> ${escapeHtml(f.doneWhen)}</p>
    ${
      hasFix && !quotaLocked
        ? `<div class="diff-snippet" style="margin:0 0 9px;font-size:12px">
            <span class="diff-del">${escapeHtml(f.quote)}</span>
            <span class="diff-add">${escapeHtml(f.replacement || '[Remove line]')}</span>
          </div>`
        : ''
    }
    <div class="inline-hl-popover__actions">
      ${
        hasFix && !quotaLocked
          ? f.decision === 'accepted'
            ? `<button type="button" class="btn btn-xs" data-popover-act="unaccept">Undo Stage</button>`
            : `<button type="button" class="btn btn-emerald btn-xs" data-popover-act="accept">Accept Fix</button>`
          : !quotaLocked
            ? `<button type="button" class="btn btn-ai-fix btn-xs" data-popover-act="generate-ai-fix" ${
                isGenerating ? 'disabled' : ''
              }>${isGenerating ? '⏳ Writing…' : '✨ Write Fix'}</button>`
            : `<button type="button" class="btn btn-xs btn-unlock-zero" data-popover-act="unlock-key">Unlock $0 Key</button>`
      }
      <button type="button" class="btn btn-xs" data-popover-act="inspect-rail">Inspect in Rail →</button>
      <button type="button" class="btn btn-xs" data-popover-act="dismiss">Dismiss</button>
    </div>`;

  els.inlineHlPopover.hidden = false;

  // Position cleanly below (or flip above near bottom edge) inside .paper-sheet (clamped on 390px mobile screens!)
  const sheetRect = els.paperDropzone.getBoundingClientRect();
  const markRect = markEl.getBoundingClientRect();
  const popWidth =
    els.inlineHlPopover.offsetWidth || Math.min(390, Math.max(220, sheetRect.width - 24));
  const popHeight = els.inlineHlPopover.offsetHeight || 195;
  const belowTopPx = markRect.bottom - sheetRect.top + 8;
  const aboveTopPx = markRect.top - sheetRect.top - popHeight - 8;
  const topPx =
    belowTopPx + popHeight > sheetRect.height - 12 && aboveTopPx >= 48
      ? aboveTopPx
      : Math.max(54, belowTopPx);
  const maxLeft = Math.max(12, sheetRect.width - popWidth - 12);
  const leftPx = Math.max(12, Math.min(maxLeft, markRect.left - sheetRect.left));
  els.inlineHlPopover.style.top = `${topPx}px`;
  els.inlineHlPopover.style.left = `${leftPx}px`;

  const popoverSwitchTabs = Array.from(
    els.inlineHlPopover.querySelectorAll('button[data-popover-switch]'),
  );
  const activatePopoverTab = (tabBtn, { focusTab = false } = {}) => {
    const nextId = tabBtn.dataset.popoverSwitch;
    focusFindingInRail(nextId, { preserveCanvasFocus: true });
    const refreshedMark =
      els.annotatedCanvas.querySelector(`mark[data-finding-ids~="${CSS.escape(nextId)}"]`) ||
      els.annotatedCanvas.querySelector(`mark[data-finding-id="${CSS.escape(nextId)}"]`) ||
      markEl;
    openInlineHighlightPopover(refreshedMark, nextId, { focusInside: !focusTab });
    if (focusTab) {
      els.inlineHlPopover
        .querySelector(`button[data-popover-switch="${CSS.escape(nextId)}"]`)
        ?.focus({ preventScroll: true });
    }
  };
  popoverSwitchTabs.forEach((tabBtn) => {
    tabBtn.addEventListener('click', (ev) => {
      ev.stopPropagation();
      activatePopoverTab(tabBtn, { focusTab: false });
    });
  });
  if (popoverSwitchTabs.length > 1) {
    bindTablistArrowNavigation(popoverSwitchTabs, (targetTab) =>
      activatePopoverTab(targetTab, { focusTab: true }),
    );
  }

  els.inlineHlPopover.querySelector('[data-popover-close]')?.addEventListener('click', () => {
    closeInlinePopover(true);
  });
  els.inlineHlPopover.querySelectorAll('button[data-popover-act]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const act = btn.dataset.popoverAct;
      if (act === 'inspect-rail') {
        closeInlinePopover(false);
        focusFindingInRail(f.id);
        document.getElementById(`card-${f.id}`)?.querySelector('button')?.focus();
        return;
      }
      const restoreFid = f.id;
      closeInlinePopover(false);
      handleFindingAction(act, restoreFid, btn);
      if (act === 'accept' || act === 'unaccept' || act === 'dismiss') {
        const nextMark =
          els.annotatedCanvas?.querySelector(
            `mark[data-finding-id="${CSS.escape(restoreFid)}"], mark[data-finding-ids~="${CSS.escape(restoreFid)}"]`,
          ) || els.annotatedCanvas?.querySelector('mark.le-hl');
        nextMark?.focus({ preventScroll: true });
      }
    });
  });

  if (focusInside) {
    const primaryBtn =
      els.inlineHlPopover.querySelector('button[data-popover-act]:not(:disabled)') ||
      els.inlineHlPopover.querySelector('button[data-popover-close]');
    primaryBtn?.focus({ preventScroll: true });
  }
}

function renderAnnotatedDocument(markdown) {
  const canAnchorCurrentVersion =
    !state.scoredVersionId || state.scoredVersionId === currentVersion()?.id;

  if (canAnchorCurrentVersion && isCurrentVersionModifiedSinceAudit()) {
    reanchorFindingsForMarkdown(markdown);
  }

  const anchored = canAnchorCurrentVersion
    ? state.findings
        .filter((f) => f.range && f.decision !== 'dismissed')
        .sort((a, b) => a.range.start - b.range.start || b.range.end - a.range.end)
    : [];

  // Group overlapping spans within the same line so multi-check sentences show combined badges [O2 · O4]
  const groups = [];
  for (const f of anchored) {
    const prev = groups[groups.length - 1];
    let gStart = f.range.start;
    let gEnd = f.range.end;
    const rawSlice = markdown.slice(gStart, gEnd);
    if (rawSlice.includes('\n')) {
      // For multi-line block quotes (such as full Tokamak CATA tables), highlight the header line cleanly!
      const firstNl = rawSlice.indexOf('\n');
      if (firstNl > 0) {
        gEnd = gStart + firstNl;
      } else {
        continue;
      }
    }

    const lineSlice = markdown.slice(gStart, gEnd);
    // If a quote spans a full Markdown table row (e.g., '| LO | |' or '| Stem | ... |'), narrow to inner cell text so <table> stays intact!
    if (/^\s*\|.*\|\s*$/.test(lineSlice)) {
      const innerMatch = /^\s*\|\s*([^|]+?)\s*\|\s*(.*?)\s*\|\s*$/.exec(lineSlice);
      if (innerMatch) {
        const targetText = innerMatch[2].trim() ? innerMatch[2] : innerMatch[1].trim();
        const relIdx = lineSlice.lastIndexOf(targetText);
        if (relIdx > 0) {
          gStart += relIdx;
          gEnd = gStart + targetText.length;
        }
      }
    } else if (gStart === 0 || markdown[gStart - 1] === '\n') {
      // Preserve heading ('### '), blockquote ('> '), and list markers ('- ', '1. ', 'A. ', '(A) ') outside <mark> so <h1>-<h4>, <blockquote>, and <ul>/<ol> stay unbroken!
      const blockPrefixMatch =
        /^(\s*(?:#{1,6}\s+|>\s*|[-*•]\s+|\d+[.)]\s+|(?:\([A-Ea-e]\)|[A-Ea-e][.)])\s+))/.exec(
          lineSlice,
        );
      if (blockPrefixMatch && blockPrefixMatch[1].length < lineSlice.length) {
        gStart += blockPrefixMatch[1].length;
      }
    }

    if (prev && gStart < prev.end) {
      prev.items.push(f);
    } else {
      groups.push({ start: gStart, end: gEnd, items: [f] });
    }
  }

  let cursor = 0;
  const tokens = [];
  const tokenMap = new Map();

  groups.forEach((grp, idx) => {
    if (grp.start < cursor) return;
    tokens.push(markdown.slice(cursor, grp.start));
    const placeholder = `@@LE_HL_${idx}@@`;
    tokenMap.set(placeholder, grp);
    tokens.push(placeholder);
    cursor = grp.end;
  });
  tokens.push(markdown.slice(cursor));

  const markedMd = tokens.join('');
  let html = renderMarkdownBlocksToHtml(markedMd);

  for (const [placeholder, grp] of tokenMap.entries()) {
    const acceptedItems = grp.items.filter(
      (x) => x.decision === 'accepted' && x.replacement !== undefined,
    );
    const acceptedItem = acceptedItems[0];
    const primary =
      acceptedItem ||
      grp.items.find((x) => x.id === state.activeFindingId) ||
      grp.items.find((x) => x.isBlocker) ||
      grp.items[0];

    const modClass = acceptedItem
      ? 'le-hl--accepted'
      : primary.decision === 'resolved_unverified'
        ? 'le-hl--resolved_unverified'
        : primary.isBlocker
          ? 'le-hl--blocker'
          : primary.status === 'unverified'
            ? 'le-hl--unverified'
            : primary.status === 'minor_risk' || primary.impact === 'low'
              ? 'le-hl--craft'
              : '';
    const activeClass = grp.items.some((x) => x.id === state.activeFindingId) ? 'is-active' : '';
    const spanText = markdown.slice(grp.start, grp.end);

    const isMultiLineReplacement = Boolean(
      acceptedItem && (acceptedItem.quote.includes('\n') || String(acceptedItem.replacement).includes('\n')),
    );
    const stripLeadingMarker = (s) =>
      String(s || '').replace(
        /^\s*(?:#{1,6}\s+|>\s*|[-*•]\s+|\d+[.)]\s+|(?:\([A-Ea-e]\)|[A-Ea-e][.)])\s+)/,
        '',
      );
    const displaySpan =
      acceptedItems.length > 1
        ? `${formatInlineMarkdown(escapeHtml(spanText), { allowInteractiveLinks: false })} <strong>[Staged ${acceptedItems.length} Combined Fixes ✓]</strong>`
        : acceptedItem
          ? isMultiLineReplacement
            ? `${formatInlineMarkdown(escapeHtml(spanText), { allowInteractiveLinks: false })} <strong>[Staged Block Rewrite ✓]</strong>`
            : `<del style="opacity:0.7">${formatInlineMarkdown(escapeHtml(stripLeadingMarker(acceptedItem.quote)), { allowInteractiveLinks: false })}</del> → <strong>${formatInlineMarkdown(
                escapeHtml(stripLeadingMarker(acceptedItem.replacement) || '[Removed]'),
                { allowInteractiveLinks: false },
              )}</strong>`
          : formatInlineMarkdown(escapeHtml(spanText), { allowInteractiveLinks: false });

    const badgeLabel = grp.items
      .map((x) => (x.decision === 'accepted' ? `${x.check} ✓` : x.check))
      .join(' · ');
    const allIds = grp.items.map((x) => x.id).join(' ');

    const replacementHtml = `<mark class="le-hl ${modClass} ${activeClass}" data-finding-id="${
      primary.id
    }" data-finding-ids="${allIds}" tabindex="0" role="button" aria-label="Inspect finding ${escapeHtml(
      badgeLabel,
    )}: ${escapeHtml(primary.title)}">${displaySpan}<span class="le-hl__badge">${escapeHtml(badgeLabel)}</span></mark>`;

    html = html.replace(placeholder, () => replacementHtml);
  }

  els.annotatedCanvas.innerHTML = html;

  els.annotatedCanvas.querySelectorAll('mark.le-hl').forEach((markEl) => {
    const activate = (e) => {
      e?.stopPropagation();
      const fid = markEl.dataset.findingId;
      focusFindingInRail(fid, { preserveCanvasFocus: true });
      const refreshedMark =
        els.annotatedCanvas.querySelector(`mark[data-finding-id="${fid}"]`) ||
        els.annotatedCanvas.querySelector(`mark[data-finding-ids~="${fid}"]`);
      if (refreshedMark) {
        openInlineHighlightPopover(refreshedMark, fid, { focusInside: true });
      }
    };
    markEl.addEventListener('click', activate);
    markEl.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        activate(e);
      }
    });
  });
}

function renderMarkdownBlocksToHtml(md) {
  const lines = md.split('\n');
  const out = [];
  let listTag = null; // 'ul' | 'ol' | 'ol-alpha' | null
  let tableRows = [];
  let inCodeFence = false;
  let codeFenceLang = '';
  let codeLines = [];

  const flushCodeFence = () => {
    if (!inCodeFence && codeLines.length === 0) return;
    const langAttr = codeFenceLang ? ` data-lang="${escapeHtml(codeFenceLang)}"` : '';
    out.push(
      `<pre class="annotated-code-block"><code${langAttr}>${codeLines.join('\n')}</code></pre>`,
    );
    inCodeFence = false;
    codeFenceLang = '';
    codeLines = [];
  };

  const flushList = () => {
    if (listTag) {
      out.push(listTag === 'ol-alpha' ? '</ol>' : `</${listTag}>`);
      listTag = null;
    }
  };

  const flushTable = () => {
    if (tableRows.length === 0) return;
    const parsed = tableRows
      .filter((r) => !/^\|\s*[-:]+/.test(r))
      .map((r) =>
        r
          .replace(/^\||\|$/g, '')
          .split('|')
          .map((c) => formatInlineMarkdown(escapeHtml(c.trim()))),
      );
    if (parsed.length > 0) {
      const isKeyValueCustomElement =
        parsed[0].length === 2 && /CustomElement/i.test(parsed[0][0]);
      const head = `<thead><tr>${parsed[0]
        .map((c) => `<th scope="col">${c}</th>`)
        .join('')}</tr></thead>`;
      const body =
        parsed.length > 1
          ? `<tbody>${parsed
              .slice(1)
              .map((row) =>
                isKeyValueCustomElement && row.length === 2
                  ? `<tr><th scope="row">${row[0]}</th><td>${row[1]}</td></tr>`
                  : `<tr>${row.map((c) => `<td>${c}</td>`).join('')}</tr>`,
              )
              .join('')}</tbody>`
          : '';
      out.push(`<table>${head}${body}</table>`);
    }
    tableRows = [];
  };

  for (const rawLine of lines) {
    const fenceMatch = /^\s*(?:`{3,}|~{3,})([A-Za-z0-9_+-]*)\s*$/.exec(rawLine);
    if (fenceMatch) {
      if (!inCodeFence) {
        flushList();
        flushTable();
        inCodeFence = true;
        codeFenceLang = fenceMatch[1] || '';
        codeLines = [];
      } else {
        flushCodeFence();
      }
      continue;
    }

    if (inCodeFence) {
      codeLines.push(escapeHtml(rawLine));
      continue;
    }

    const trimmed = rawLine.trim();
    if (/^\|.+\|$/.test(trimmed)) {
      flushList();
      tableRows.push(trimmed);
      continue;
    } else {
      flushTable();
    }

    if (!trimmed) {
      flushList();
      continue;
    }

    if (/^(?:---+|\*\*\*+|___+)$/.test(trimmed)) {
      flushList();
      out.push('<hr class="annotated-hr" />');
    } else if (/^####\s+/.test(trimmed)) {
      flushList();
      out.push(`<h4>${formatInlineMarkdown(escapeHtml(trimmed.replace(/^####\s+/, '')))}</h4>`);
    } else if (/^###\s+/.test(trimmed)) {
      flushList();
      out.push(`<h3>${formatInlineMarkdown(escapeHtml(trimmed.replace(/^###\s+/, '')))}</h3>`);
    } else if (/^##\s+/.test(trimmed)) {
      flushList();
      out.push(`<h2>${formatInlineMarkdown(escapeHtml(trimmed.replace(/^##\s+/, '')))}</h2>`);
    } else if (/^#\s+/.test(trimmed)) {
      flushList();
      out.push(`<h1>${formatInlineMarkdown(escapeHtml(trimmed.replace(/^#\s+/, '')))}</h1>`);
    } else if (/^>\s?/.test(trimmed)) {
      flushList();
      out.push(
        `<blockquote>${formatInlineMarkdown(escapeHtml(trimmed.replace(/^>\s?/, '')))}</blockquote>`,
      );
    } else if (/^[-*•]\s+/.test(trimmed)) {
      if (listTag !== 'ul') {
        flushList();
        out.push('<ul>');
        listTag = 'ul';
      }
      out.push(`<li>${formatInlineMarkdown(escapeHtml(trimmed.replace(/^[-*•]\s+/, '')))}</li>`);
    } else if (/^\d+[.)]\s+/.test(trimmed)) {
      if (listTag !== 'ol') {
        flushList();
        out.push('<ol>');
        listTag = 'ol';
      }
      out.push(`<li>${formatInlineMarkdown(escapeHtml(trimmed.replace(/^\d+[.)]\s+/, '')))}</li>`);
    } else if (
      /^(?:\([A-Ea-e]\)|[A-Ea-e][.)])\s+/.test(trimmed) &&
      !/^[A-Ea-e]:\s*(?:Correct|Incorrect)\b/i.test(trimmed)
    ) {
      if (listTag !== 'ol-alpha') {
        flushList();
        out.push('<ol type="A" class="annotated-alpha-list">');
        listTag = 'ol-alpha';
      }
      out.push(
        `<li>${formatInlineMarkdown(
          escapeHtml(trimmed.replace(/^(?:\([A-Ea-e]\)|[A-Ea-e][.)])\s+/, '')),
        )}</li>`,
      );
    } else {
      flushList();
      out.push(`<p>${formatInlineMarkdown(escapeHtml(trimmed))}</p>`);
    }
  }

  flushCodeFence();
  flushList();
  flushTable();
  return out.join('\n');
}

function formatInlineMarkdown(escaped, { allowInteractiveLinks = true } = {}) {
  const codeTokens = [];
  const mediaAndLinkTokens = [];
  let text = String(escaped ?? '').replace(/`([^`]+)`/g, (_m, codeBody) => {
    const idx = codeTokens.push(`<code>${codeBody}</code>`) - 1;
    return `\x00CODE_${idx}\x00`;
  });

  // 1. Markdown images: ![alt](src) -> accessible media preview chip
  text = text.replace(
    /!\[\s*([^\]]*)\]\(([^)\s]+)(?:\s+&quot;[^&]*&quot;)?\)/g,
    (_m, rawAlt) => {
      const cleanAlt = String(rawAlt || '').trim();
      const chipHtml = cleanAlt
        ? `<span class="annotated-media-chip" role="img" aria-label="Image: ${cleanAlt}">🖼 <strong>Image:</strong> ${cleanAlt}</span>`
        : `<span class="annotated-media-chip annotated-media-chip--warn" role="img" aria-label="Image missing alt text">🖼 <strong>Image</strong> (missing alt text)</span>`;
      const idx = mediaAndLinkTokens.push(chipHtml) - 1;
      return `\x00MEDIA_${idx}\x00`;
    },
  );

  // 2. Safe Markdown links: [label](https://... | mailto:... | /... | #...)
  text = text.replace(
    /\[([^\]]+)\]\(((?:https?:\/\/|mailto:|\/|#)[^)\s]+)\)/g,
    (_m, rawLabel, rawHref) => {
      const styledLabel = String(rawLabel || '')
        .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
        .replace(/\*(.+?)\*/g, '<em>$1</em>');
      const linkHtml = allowInteractiveLinks
        ? `<a href="${rawHref}" class="annotated-ext-link" target="_blank" rel="noopener noreferrer">${styledLabel} ↗</a>`
        : `<span class="annotated-ext-link">${styledLabel} ↗</span>`;
      const idx = mediaAndLinkTokens.push(linkHtml) - 1;
      return `\x00MEDIA_${idx}\x00`;
    },
  );

  // 3. Emphasis outside URLs/code
  text = text
    .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
    .replace(/\*(.+?)\*/g, '<em>$1</em>');

  // 4. Restore media/link and code tokens
  text = text.replace(/\x00MEDIA_(\d+)\x00/g, (_m, idx) => mediaAndLinkTokens[Number(idx)] || '');
  text = text.replace(/\x00CODE_(\d+)\x00/g, (_m, idx) => codeTokens[Number(idx)] || '');
  return text;
}

function renderScoreCard(isStaleVersion = false) {
  if (state.inputSufficiencyGate && !state.inputSufficiencyGate.sufficient) {
    const g = state.inputSufficiencyGate;
    els.scoreRingNum.textContent = '—';
    els.scoreRingFill.style.strokeDashoffset = String(CIRCUMFERENCE);
    els.scoreRingFill.style.stroke = 'var(--unverified-line)';
    els.readinessBadge.className = 'status-chip status-chip--blocked';
    els.readinessBadge.textContent = '⚠ Not Scorable · Needs Content';
    els.scoreSplitLine.textContent = `${g.wordCount} word${
      g.wordCount === 1 ? '' : 's'
    } detected · 0 AI credits used`;
    els.scoreSummaryText.textContent = g.message || 'Add learning-design content before scoring.';
    if (els.scorePathReady) els.scorePathReady.hidden = true;
    els.dimensionBars.innerHTML = '';
    els.srScoreLive.textContent = `Not scorable yet: ${g.headline}. Zero AI credits used.`;
    return;
  }

  if (!state.scoreOutput) {
    els.scoreRingNum.textContent = '—';
    els.scoreRingFill.style.strokeDashoffset = String(CIRCUMFERENCE);
    els.readinessBadge.className = 'status-chip status-chip--idle';
    els.readinessBadge.textContent = 'Click "Run AI Audit" to Score';
    els.scoreSplitLine.textContent = '94 Visible pts + 6 Prior Knowledge (PK-1) pts';
    els.scoreSummaryText.textContent =
      'Nothing runs automatically—upload or edit your draft on the left, then click Run AI Audit to compute a deterministic /100 score and inline annotations.';
    if (els.scorePathReady) els.scorePathReady.hidden = true;
    els.dimensionBars.innerHTML = '';
    els.srScoreLive.textContent = 'Document not yet scored. Click Run AI Audit to compute score.';
    return;
  }

  const s = state.scoreOutput;
  const pct = Math.max(0, Math.min(100, s.displayScore));
  const offset = CIRCUMFERENCE * (1 - pct / 100);
  els.scoreRingNum.textContent = String(s.displayScore);
  els.scoreRingFill.style.strokeDashoffset = String(offset);

  const s3Check = s.checkBreakdowns.find((c) => c.checkId === 'S3');
  const s3Blocked =
    s.displayScore >= 80 &&
    !s.ready &&
    s3Check &&
    s3Check.status !== 'earned' &&
    s3Check.status !== 'not_applicable';

  const i1Check = s.checkBreakdowns.find((c) => c.checkId === 'I1');
  const i1Blocked =
    s.displayScore >= 80 &&
    !s.ready &&
    i1Check &&
    i1Check.status !== 'earned' &&
    i1Check.status !== 'not_applicable';

  let statusLabel = '';
  if (s.ready) {
    els.scoreRingFill.style.stroke = 'var(--ready-line)';
    els.readinessBadge.className = 'status-chip status-chip--ready';
    statusLabel =
      state.track === 'lesson_activity'
        ? '✓ Ready (≥ 80 & Verified Content)'
        : state.track === 'full_module'
          ? '✓ Ready (≥ 80 & Verified Module)'
          : '✓ Ready (≥ 80 & Defensible Keys)';
  } else if (s3Blocked && i1Blocked) {
    els.scoreRingFill.style.stroke = 'var(--unverified-line)';
    els.readinessBadge.className = 'status-chip status-chip--blocked';
    statusLabel = '! Ready Blocked · Fix I1 & S3 Errors';
  } else if (s3Blocked) {
    els.scoreRingFill.style.stroke = 'var(--unverified-line)';
    els.readinessBadge.className = 'status-chip status-chip--blocked';
    statusLabel = '! Ready Blocked · Fix S3 Answer Key';
  } else if (i1Blocked) {
    els.scoreRingFill.style.stroke = 'var(--unverified-line)';
    els.readinessBadge.className = 'status-chip status-chip--blocked';
    statusLabel = '! Ready Blocked · Fix I1 Content/Key Error';
  } else {
    els.scoreRingFill.style.stroke = 'var(--brand-600)';
    els.readinessBadge.className = 'status-chip status-chip--revise';
    statusLabel = '◆ Revision Needed (< 80)';
  }
  els.readinessBadge.textContent = statusLabel;

  const compText = s.completeness
    ? ` · ${s.completeness.checksCounted} verified${
        s.completeness.checksUnverified > 0 ? `, ${s.completeness.checksUnverified} unverified` : ''
      }`
    : '';
  els.scoreSplitLine.textContent = `Visible: ${s.visiblePointsEarned.toFixed(1)}/${s.visiblePointsAvailable.toFixed(
    0,
  )} pts · PK-1: ${s.priorKnowledgePointsEarned.toFixed(0)}/${s.priorKnowledgePointsAvailable.toFixed(0)} pts${compText}`;

  els.scoreSummaryText.textContent =
    state.auditPayload?.summary ||
    `Deterministic score computed from Rubric v${s.rubricVersion || LE_CONFIG.RUBRIC_VERSION}.`;

  if (els.scorePathReady) {
    els.scorePathReady.hidden = false;
    if (s.ready) {
      els.scorePathReady.className = 'score-path-ready score-path-ready--ready';
      els.scorePathReady.textContent =
        s.priorKnowledgePointsEarned < 6
          ? '✓ Ready achieved (≥ 80)! Optional: click "Audit Prior Knowledge (+6 pts)" to reach 100/100.'
          : '✓ Ready achieved with full Prior Knowledge verification!';
    } else if (s3Blocked || i1Blocked) {
      els.scorePathReady.className = 'score-path-ready';
      const blockers = [i1Blocked ? 'I1 (Domain/Key Accuracy)' : '', s3Blocked ? 'S3 (Answer Key/Rubric)' : '']
        .filter(Boolean)
        .join(' & ');
      els.scorePathReady.textContent = `Path to Ready: Score is ≥ 80, but Ready is held by ${blockers}. Stage fix(es) and click Recheck.`;
    } else {
      els.scorePathReady.className = 'score-path-ready';
      const ptsNeeded = Math.max(0.5, 80 - s.totalScore);
      const pkHint =
        s.priorKnowledgePointsEarned === 0
          ? ' (including +6 pts available via Audit Prior Knowledge)'
          : '';
      els.scorePathReady.textContent = `Path to Ready (80/100): +${ptsNeeded.toFixed(
        1,
      )} pts needed${pkHint} — start with the Top 3 High-Impact cards below.`;
    }
  }

  els.srScoreLive.textContent = `Score ${s.displayScore} out of 100 (${
    isStaleVersion ? `from ${state.scoredVersionId}, awaiting Recheck` : statusLabel
  }).`;

  const dimLabels = {
    objectives: 'Objectives (O1–O7)',
    alignment:
      state.track === 'lesson_activity'
        ? 'LO Alignment (A1–A4)'
        : state.track === 'full_module'
          ? 'Triadic Alignment (A1–A5)'
          : 'LO Alignment (A1–A5)',
    instructional_content: 'Instruction & Accuracy (I1–I4)',
    practice_feedback: 'Active Practice & FB (P1–P5)',
    assessment_shared: 'Shared Quality (S1–S5)',
    assessment_format:
      state.track === 'full_module' ? 'Checkpoint Items (12/N)' : 'Item & Scoring (34/N)',
    assessment_feedback: 'Learner Feedback (FB)',
    clarity:
      state.track === 'lesson_activity' || state.track === 'full_module'
        ? 'IA, Media & A11y'
        : 'Clarity (C1–C5)',
    prior_knowledge: 'Prior Knowledge (PK-1)',
  };

  els.dimensionBars.innerHTML = Object.entries(s.dimensionSubtotals)
    .filter(([, sub]) => sub.available > 0)
    .map(([key, sub]) => {
      const ratio = sub.available > 0 ? Math.min(100, (sub.earned / sub.available) * 100) : 0;
      const label = dimLabels[key] || key;
      return `<div class="dim-row">
        <span class="dim-row__name" title="${escapeHtml(label)}">${escapeHtml(label)}</span>
        <div
          class="dim-row__bar"
          role="progressbar"
          aria-label="${escapeHtml(label)}"
          aria-valuenow="${Number(sub.earned.toFixed(1))}"
          aria-valuemin="0"
          aria-valuemax="${Number(sub.available.toFixed(0))}"
        >
          <div class="dim-row__fill" style="width:${ratio.toFixed(1)}%"></div>
        </div>
        <span class="dim-row__pts">${sub.earned.toFixed(1)}/${sub.available.toFixed(0)}</span>
      </div>`;
    })
    .join('');
}

function renderRailTabs() {
  const activeCount = state.findings.filter((f) => f.decision !== 'dismissed').length;
  els.countIssues.textContent = String(activeCount);

  let activeTabId = 'rail-tab-issues';
  els.railTabs.forEach((btn) => {
    const selected = btn.dataset.railTab === state.railTab;
    btn.setAttribute('aria-selected', String(selected));
    btn.tabIndex = selected ? 0 : -1;
    if (selected && btn.id) activeTabId = btn.id;
  });
  els.railTabpanel.setAttribute('aria-labelledby', activeTabId);
}

function countUnchargedStagedAiFixes() {
  return state.findings.filter(
    (x) => x.decision === 'accepted' && !x.userEdited && !x.quotaPreCharged,
  ).length;
}

function isQuotaExhaustedForNewAiFix(quotaState, unchargedStagedAiFixes) {
  if (quotaState.unlimited) return false;
  return quotaState.remaining - unchargedStagedAiFixes <= 0;
}

function isFindingFixQuotaLocked(f, quotaState, unchargedStagedAiFixes) {
  if (quotaState.unlimited || f.userEdited || f.quotaPreCharged) return false;
  if (f.decision === 'accepted') return false;
  if (typeof f.replacement === 'string' && f.range) {
    if (f.autoFixOrdinal > quotaState.limit) return true;
  }
  return quotaState.remaining - unchargedStagedAiFixes <= 0;
}

function getFilteredFindings() {
  if (state.findingFilter === 'dismissed') {
    return state.findings.filter((f) => f.decision === 'dismissed');
  }
  const active = state.findings.filter((f) => f.decision !== 'dismissed');
  if (
    state.findingFilter === 'high' ||
    state.findingFilter === 'medium' ||
    state.findingFilter === 'low'
  ) {
    return active.filter((f) => f.impact === state.findingFilter);
  }
  if (state.findingFilter === 'autofix') {
    return active.filter((f) => typeof f.replacement === 'string' && Boolean(f.range));
  }
  if (
    state.findingFilter === 'objectives' ||
    state.findingFilter === 'alignment' ||
    state.findingFilter === 'instruction' ||
    state.findingFilter === 'practice' ||
    state.findingFilter === 'media_a11y' ||
    state.findingFilter === 'item' ||
    state.findingFilter === 'feedback'
  ) {
    return active.filter((f) => f.category === state.findingFilter);
  }
  return active;
}

function renderFindingsToolbar() {
  if (state.railTab !== 'issues' || !state.auditPayload || state.findings.length === 0) {
    els.findingsToolbar.hidden = true;
    return;
  }

  els.findingsToolbar.hidden = false;
  const quotaState = getPilotFixQuotaState();
  const active = state.findings.filter((f) => f.decision !== 'dismissed');
  const dismissedCount = state.findings.filter((f) => f.decision === 'dismissed').length;
  const stagedAiFixes = countUnchargedStagedAiFixes();

  const highCount = active.filter((f) => f.impact === 'high').length;
  const medCount = active.filter((f) => f.impact === 'medium').length;
  const lowCount = active.filter((f) => f.impact === 'low').length;

  const unacceptedUnlockedAutoFixCount = active.filter(
    (f) =>
      f.decision === 'pending' &&
      f.status !== 'minor_risk' &&
      typeof f.replacement === 'string' &&
      Boolean(f.range) &&
      !isFindingFixQuotaLocked(f, quotaState, stagedAiFixes),
  ).length;

  const chips = [
    { id: 'all', label: `All (${active.length})`, show: true },
    { id: 'high', label: `Impact: High (${highCount})`, show: highCount > 0 },
    { id: 'medium', label: `Impact: Medium (${medCount})`, show: medCount > 0 },
    { id: 'low', label: `Impact: Low (${lowCount})`, show: lowCount > 0 },
    { id: 'dismissed', label: `Dismissed (${dismissedCount})`, show: dismissedCount > 0 },
  ].filter((c) => c.show);

  if (!chips.some((c) => c.id === state.findingFilter)) {
    state.findingFilter = 'all';
  }

  els.findingsFilterGroup.innerHTML = chips
    .map(
      (c) =>
        `<button type="button" class="filter-chip" data-filter="${c.id}" aria-pressed="${String(
          state.findingFilter === c.id,
        )}">${escapeHtml(c.label)}</button>`,
    )
    .join('');

  els.findingsFilterGroup.querySelectorAll('button[data-filter]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.findingFilter = btn.dataset.filter;
      renderFindingsToolbar();
      renderRailContent();
    });
  });

  const shown = getFilteredFindings();
  const remainingLeft = quotaState.unlimited
    ? '★ Unlimited AI fixes active'
    : `★ ${Math.max(0, quotaState.remaining - stagedAiFixes)}/${quotaState.limit} free pilot fixes left`;
  els.findingsBulkRow.hidden = false;
  els.findingsShowingCount.textContent = `Ranked by potential impact (${shown.length}) · ${remainingLeft}`;
  els.btnStageAllFixes.hidden = unacceptedUnlockedAutoFixCount === 0;
  els.btnStageAllFixes.textContent = `Stage Available Fixes (${unacceptedUnlockedAutoFixCount})`;
}

function captureRailFocusDescriptor() {
  const active = document.activeElement;
  if (!active || !els.railContent || !els.railContent.contains(active)) return null;
  const pkRow = active.closest('.pk-item');
  const pkRows = pkRow ? Array.from(els.railContent.querySelectorAll('.pk-item')) : [];
  return {
    buttonId: active.id || null,
    findingId:
      active.dataset?.id || active.closest('[data-finding-id]')?.dataset?.findingId || null,
    action: active.dataset?.action || null,
    tierToggle: active.dataset?.tierToggle || null,
    steer: active.dataset?.steer || null,
    practiceMins: active.dataset?.practiceMins ?? null,
    kcId: active.dataset?.kcId || null,
    kcChoice: active.dataset?.kcChoice || null,
    pkId: active.dataset?.pkId || null,
    pkDec: active.dataset?.pkDec || null,
    pkResolve: active.dataset?.pkResolve || null,
    pkDeleteId: active.dataset?.pkDelete || null,
    pkItemIndex: pkRow ? Math.max(0, pkRows.indexOf(pkRow)) : -1,
  };
}

function restoreRailFocusDescriptor(desc) {
  if (!desc || !els.railContent) return;
  if (desc.buttonId) {
    const byId = document.getElementById(desc.buttonId);
    if (byId && els.railContent.contains(byId)) {
      byId.focus({ preventScroll: true });
      return;
    }
  }
  if (desc.practiceMins !== null && desc.practiceMins !== undefined) {
    const pmBtn = els.railContent.querySelector(
      `button[data-practice-mins="${CSS.escape(String(desc.practiceMins))}"]`,
    );
    if (pmBtn) {
      pmBtn.focus({ preventScroll: true });
      return;
    }
  }
  if (desc.kcId && desc.kcChoice) {
    const kcBtn = els.railContent.querySelector(
      `button[data-kc-id="${CSS.escape(desc.kcId)}"][data-kc-choice="${CSS.escape(desc.kcChoice)}"]`,
    );
    if (kcBtn) {
      kcBtn.focus({ preventScroll: true });
      return;
    }
  }
  if (desc.pkDeleteId) {
    const remainingDeletes = Array.from(
      els.railContent.querySelectorAll('button[data-pk-delete]'),
    );
    const nextDelete =
      remainingDeletes[Math.min(Math.max(0, desc.pkItemIndex), remainingDeletes.length - 1)] ||
      document.getElementById('btn-pk-restore-excluded') ||
      document.getElementById('btn-pk-mark-rest-have');
    if (nextDelete) {
      nextDelete.focus({ preventScroll: true });
      return;
    }
  }
  if (desc.pkId && desc.pkDec) {
    const pkBtn = els.railContent.querySelector(
      `button[data-pk-id="${CSS.escape(desc.pkId)}"][data-pk-dec="${CSS.escape(desc.pkDec)}"]`,
    );
    if (pkBtn) {
      pkBtn.focus({ preventScroll: true });
      return;
    }
  }
  if (desc.pkId && desc.pkResolve) {
    const resBtn =
      els.railContent.querySelector(
        `button[data-pk-id="${CSS.escape(desc.pkId)}"][data-pk-resolve="${CSS.escape(desc.pkResolve)}"]`,
      ) || els.railContent.querySelector(`button[data-pk-id="${CSS.escape(desc.pkId)}"]`);
    if (resBtn) {
      resBtn.focus({ preventScroll: true });
      return;
    }
  }
  if (desc.tierToggle) {
    const tBtn = els.railContent.querySelector(
      `button[data-tier-toggle="${CSS.escape(desc.tierToggle)}"]`,
    );
    if (tBtn) {
      tBtn.focus({ preventScroll: true });
      return;
    }
  }
  if (desc.findingId) {
    const card = document.getElementById(`card-${desc.findingId}`);
    if (card) {
      const targetBtn =
        (desc.steer && card.querySelector(`button[data-steer="${CSS.escape(desc.steer)}"]`)) ||
        (desc.action && card.querySelector(`button[data-action="${CSS.escape(desc.action)}"]`)) ||
        card.querySelector('button[data-action="accept"]') ||
        card.querySelector('button');
      if (targetBtn) {
        targetBtn.focus({ preventScroll: true });
        return;
      }
    }
    const fallbackFirstCardBtn = els.railContent.querySelector('.finding-card button');
    if (fallbackFirstCardBtn) {
      fallbackFirstCardBtn.focus({ preventScroll: true });
    }
  }
}

function getSteerChipsForFinding(f) {
  const chips = [
    { label: 'Simpler for Learners', steer: 'Simpler for Learners (plain, accessible vocabulary)' },
    { label: 'More Concise', steer: 'More Concise (tighten to 1-2 crisp sentences)' },
  ];
  if (/^CATA-/i.test(f.check)) {
    chips.unshift({
      label: 'Convert CATA → Yes/No MTF',
      steer: 'Convert CATA -> Yes/No MTF (independent per-statement evaluation)',
    });
  } else if (/^(?:OE-03|C5|A2|P4|FB-)/i.test(f.check)) {
    chips.push({
      label: 'Add Concrete Scenario/Data',
      steer: 'Embed Concrete Scenario/Data excerpt directly in the prompt or feedback',
    });
  }
  return chips;
}

function renderRailContent() {
  const focusDesc = captureRailFocusDescriptor();

  if (state.railTab === 'pk') {
    renderPriorKnowledgePanel();
    if (focusDesc) restoreRailFocusDescriptor(focusDesc);
    return;
  }
  if (state.railTab === 'kcs') {
    renderKliKcPanel();
    if (focusDesc) restoreRailFocusDescriptor(focusDesc);
    return;
  }
  if (state.railTab === 'rubric') {
    renderRubricBreakdownPanel();
    if (focusDesc) restoreRailFocusDescriptor(focusDesc);
    return;
  }

  if (state.inputSufficiencyGate && !state.inputSufficiencyGate.sufficient) {
    const g = state.inputSufficiencyGate;
    const checklistHtml =
      Array.isArray(g.checklist) && g.checklist.length > 0
        ? `<ul class="sufficiency-gate-card__list">${g.checklist
            .map((item) => `<li>${escapeHtml(item)}</li>`)
            .join('')}</ul>`
        : '';
    els.railContent.innerHTML = `<section class="sufficiency-gate-card" role="region" aria-label="Input sufficiency guidance">
      <div class="sufficiency-gate-card__head">
        <h3 class="sufficiency-gate-card__title">⚠ ${escapeHtml(
          g.headline || 'Not enough learning-design content to score yet',
        )}</h3>
        <span class="unit-tag">0 AI credits used</span>
      </div>
      <p class="sufficiency-gate-card__msg">${escapeHtml(g.message || '')}</p>
      ${checklistHtml}
      <div class="sufficiency-gate-card__actions">
        ${
          g.suggestedTrack === 'objectives_only'
            ? `<button type="button" class="btn btn-primary btn-xs" data-gate-action="switch-to-lo">Switch to 1 · Objectives &amp; Score Now</button>`
            : ''
        }
        <button type="button" class="btn btn-emerald btn-xs" data-gate-action="insert-template">Insert Starter Template</button>
        <button type="button" class="btn btn-xs" data-gate-action="load-sample">Load Calibrated Sample</button>
      </div>
    </section>`;

    els.railContent.querySelectorAll('button[data-gate-action]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const act = btn.dataset.gateAction;
        if (act === 'switch-to-lo') {
          state.track = 'objectives_only';
          state.inputSufficiencyGate = null;
          renderAll();
          triggerAudit('review');
        } else if (act === 'insert-template') {
          const v = currentVersion();
          if (v) {
            v.markdown = buildTrackStarterTemplate(state.track);
            els.markdownEditor.value = v.markdown;
            state.inputSufficiencyGate = null;
            state.viewMode = 'edit';
            renderAll();
            els.markdownEditor.focus();
            showToast('Inserted starter template — customize it and click Run AI Audit!', 'success');
          }
        } else if (act === 'load-sample') {
          const matchSample =
            SAMPLE_DOCUMENTS.find((s) => s.track === state.track) || SAMPLE_DOCUMENTS[0];
          loadSampleById(matchSample.id);
        }
      });
    });
    return;
  }

  if (!state.auditPayload) {
    els.railContent.innerHTML = `<div class="empty-rail-state">
      Upload a <strong>.docx</strong>, <strong>.md</strong>, or <strong>.txt</strong> document (or choose one of the 6 calibrated samples), then click <strong>Run AI Audit</strong> to generate inline annotations and a deterministic /100 score.
    </div>`;
    return;
  }

  const visibleFindings = getFilteredFindings();
  if (visibleFindings.length === 0) {
    const verifiedCount = state.scoreOutput?.completeness?.checksCounted ?? 0;
    els.railContent.innerHTML = `<div class="empty-rail-state">
      ${
        state.findingFilter === 'dismissed'
          ? 'No dismissed findings.'
          : verifiedCount > 0
            ? 'Zero active issues remaining in this view! Preview & save any staged fixes, or click <strong>Audit Prior Knowledge (+6 pts)</strong> to unlock full 100/100 readiness.'
            : 'No verified rubric checks in this view yet — add complete instructional or assessment content and click <strong>Recheck</strong>.'
      }
    </div>`;
    return;
  }

  const quotaState = getPilotFixQuotaState();
  const stagedAiFixes = countUnchargedStagedAiFixes();
  const newAiQuotaExhausted = isQuotaExhaustedForNewAiFix(quotaState, stagedAiFixes);

  const renderSingleCard = (f) => {
    const impactLabel =
      f.impact === 'high'
        ? 'Impact: High'
        : f.impact === 'medium'
          ? 'Impact: Medium'
          : 'Impact: Low';
    const impactClass = `impact-pill impact-pill--${f.impact}`;

    const pillMod =
      f.decision === 'accepted'
        ? 'check-pill--accepted'
        : f.decision === 'resolved_unverified'
          ? 'check-pill--resolved_unverified'
          : f.status === 'unverified'
            ? 'check-pill--unverified'
            : f.status === 'minor_risk'
              ? 'check-pill--minor_risk'
              : '';
    const statusText =
      f.decision === 'accepted'
        ? `${f.check} · Staged (Unverified)`
        : f.decision === 'resolved_unverified'
          ? `${f.check} · User Marked (Unverified)`
          : f.decision === 'dismissed'
            ? `${f.check} · Dismissed`
            : f.status === 'minor_risk'
              ? `${f.check} · Advisory`
              : f.status === 'unverified'
                ? `${f.check} · Unverified`
                : f.check;

    const hasFix = typeof f.replacement === 'string' && Boolean(f.range);
    const quotaLocked = hasFix
      ? isFindingFixQuotaLocked(f, quotaState, stagedAiFixes)
      : newAiQuotaExhausted;
    const isEditingThis = state.editingFindingId === f.id;
    const isGeneratingThis = state.generatingFindingIds.has(f.id);
    const freeFixesLeft = Math.max(0, quotaState.remaining - stagedAiFixes);
    const ctxAria = `${escapeHtml(f.check)} on ${escapeHtml(f.unitLabel)}`;

    let fixAreaHtml = '';
    if (isEditingThis) {
      fixAreaHtml = `<div class="inline-fix-editor">
        ${
          !quotaLocked
            ? `<div class="steer-custom-row">
                <input
                  type="text"
                  id="steer-input-${f.id}"
                  class="steer-custom-input"
                  aria-label="Custom AI steer instruction for ${ctxAria}"
                  placeholder="Optional: steer AI (e.g., 'Use 5th-grade fractions' or 'Convert to table')"
                />
                <button
                  type="button"
                  class="btn btn-ai-fix btn-xs"
                  data-action="custom-steer-ai"
                  data-id="${f.id}"
                  ${isGeneratingThis ? 'disabled' : ''}
                >
                  ${isGeneratingThis ? '⏳…' : '✨ Steer AI'}
                </button>
              </div>`
            : ''
        }
        <label for="edit-fix-box-${f.id}">Write or customize replacement text (0 shared credits):</label>
        <textarea id="edit-fix-box-${f.id}" class="inline-fix-textarea">${escapeHtml(
          !quotaLocked && typeof f.replacement === 'string' ? f.replacement : f.quote,
        )}</textarea>
        <div class="inline-fix-editor__btns">
          <button type="button" class="btn btn-xs" data-action="cancel-edit" data-id="${f.id}">Cancel</button>
          <button type="button" class="btn btn-emerald btn-xs" data-action="save-edit" data-id="${f.id}">Save &amp; Stage Fix</button>
        </div>
      </div>`;
    } else if (quotaLocked) {
      fixAreaHtml = `<div class="pro-fix-box">
        <div class="pro-fix-header">
          <span><span class="pro-fix-star">★</span> Unlock unlimited AI fixes</span>
          <span>Shared pilot cap (${quotaState.limit}/${quotaState.limit})</span>
        </div>
        <div class="pro-fix-body">
          <div class="pro-fix-blur" aria-hidden="true">
            Updated candidate rewrite aligned to ${escapeHtml(f.check)} rubric criterion and target Learning Objective...
          </div>
          <div style="display:flex;gap:7px;flex-wrap:wrap;align-items:center">
            <button type="button" class="btn btn-xs btn-unlock-zero" data-action="unlock-key" data-id="${f.id}">
              Unlock for $0 · Link Your API Key
            </button>
            <button type="button" class="btn btn-xs" data-action="edit-fix" data-id="${f.id}" aria-label="Edit manually for ${ctxAria}">
              Edit Manually
            </button>
          </div>
        </div>
      </div>`;
    } else if (hasFix) {
      const sampleBanner = !quotaState.unlimited
        ? `<div class="pro-fix-header" style="border-radius:6px 6px 0 0;margin-bottom:-1px">
            <span><span class="pro-fix-star">★</span> Pilot AI suggestion · Free sample</span>
            <span>${freeFixesLeft} of ${quotaState.limit} left</span>
          </div>`
        : '';
      fixAreaHtml = `<div style="margin:8px 0 11px">
        ${sampleBanner}
        <div class="diff-snippet" style="margin:0;${sampleBanner ? 'border-radius:0 0 6px 6px' : ''}">
          <span class="diff-del">${escapeHtml(f.quote)}</span>
          <span class="diff-add">${escapeHtml(f.replacement || '[Remove line]')}</span>
        </div>
      </div>`;
    } else if (f.quote) {
      fixAreaHtml = `<div class="diff-snippet"><em>"${escapeHtml(f.quote)}"</em></div>`;
    }

    const steerChipsHtml =
      f.decision !== 'dismissed' && !quotaLocked && !isEditingThis
        ? `<div class="steer-chips-row" role="group" aria-label="Pedagogical AI rewrite steers for ${ctxAria}">
            <span class="steer-chips-label">✨ Steer:</span>
            ${getSteerChipsForFinding(f)
              .map(
                (sc) =>
                  `<button type="button" class="steer-chip" data-steer="${escapeHtml(
                    sc.steer,
                  )}" data-id="${f.id}" ${
                    isGeneratingThis ? 'disabled' : ''
                  } aria-label="${escapeHtml(sc.label)} for ${ctxAria}">${escapeHtml(
                    sc.label,
                  )}</button>`,
              )
              .join('')}
          </div>`
        : '';

    const blockerTitle =
      f.check === 'I1'
        ? 'Blocks Ready (>= 80) badge until I1 domain, worked-step, or inline-key error is resolved'
        : 'Blocks Ready (>= 80) badge until S3 answer key/rubric is defensible';

    return `<article class="finding-card ${f.isBlocker ? 'finding-card--blocker' : ''} ${
      state.activeFindingId === f.id ? 'is-active' : ''
    }" id="card-${f.id}" data-finding-id="${f.id}">
      <div class="finding-card__head-row">
        <div class="finding-card__rank-title">
          <span class="finding-rank-num" aria-label="Priority ${f.rank}">${f.rank}</span>
          <h3 class="finding-card__title" style="margin:0">${escapeHtml(f.title)}</h3>
        </div>
        <span class="${impactClass}">${escapeHtml(impactLabel)}</span>
      </div>
      <div class="finding-card__top" style="margin-bottom:8px">
        <div class="finding-card__badges">
          <span class="check-pill ${pillMod}">${escapeHtml(statusText)}</span>
          ${
            Array.isArray(f.linkedChecks) && f.linkedChecks.length > 0 && f.decision !== 'dismissed'
              ? `<span class="linked-checks-pill" title="One rewrite here also resolves: ${escapeHtml(
                  f.linkedChecks.map((lc) => `${lc.check} (${lc.title})`).join('; '),
                )}">+${f.linkedChecks.length} linked: ${escapeHtml(
                  f.linkedChecks.map((lc) => lc.check).join(', '),
                )}</span>`
              : ''
          }
          ${
            f.estimatedPointGain > 0 && f.decision !== 'dismissed'
              ? `<span class="pts-gain-pill" title="Estimated rubric score gain when resolved and verified">+${f.estimatedPointGain.toFixed(
                  1,
                )} pts</span>`
              : ''
          }
          ${f.isBlocker ? `<span class="blocker-tag" title="${escapeHtml(blockerTitle)}">Ready Blocker</span>` : ''}
        </div>
        <span class="unit-tag">${escapeHtml(f.unitLabel)}</span>
      </div>
      <div class="finding-meta-block">
        <p class="finding-done-when">
          <strong>Done when:</strong> ${escapeHtml(f.doneWhen)}${
            f.solverNote ? ` <em>(${escapeHtml(f.solverNote)})</em>` : ''
          }
        </p>
        <p class="finding-evidence">
          <strong>Evidence:</strong> ${escapeHtml(f.evidence)}
        </p>
      </div>
      ${fixAreaHtml}
      ${steerChipsHtml}
      <div class="finding-card__actions">
        ${
          f.decision === 'dismissed'
            ? `<button type="button" class="btn btn-primary btn-xs" data-action="restore" data-id="${f.id}" aria-label="Restore finding ${ctxAria}">Restore Finding</button>`
            : `
              ${
                hasFix && !quotaLocked
                  ? f.decision === 'accepted'
                    ? `<button type="button" class="btn btn-xs" data-action="unaccept" data-id="${f.id}" aria-label="Undo staged fix for ${ctxAria}">Undo Stage</button>`
                    : `<button type="button" class="btn btn-emerald btn-xs" data-action="accept" data-id="${f.id}" aria-label="Accept fix for ${ctxAria}">Accept Fix</button>`
                  : ''
              }
              ${
                !hasFix && !quotaLocked && !isEditingThis
                  ? `<button type="button" class="btn btn-ai-fix btn-xs" data-action="generate-ai-fix" data-id="${
                      f.id
                    }" aria-label="Write AI fix for ${ctxAria}" ${
                      isGeneratingThis ? 'disabled' : ''
                    }>${isGeneratingThis ? '⏳ Writing Fix…' : '✨ Write Fix'}</button>`
                  : ''
              }
              ${
                !isEditingThis && !quotaLocked
                  ? `<button type="button" class="btn btn-xs" data-action="edit-fix" data-id="${f.id}" aria-label="${
                      hasFix ? 'Edit fix' : 'Edit manually'
                    } for ${ctxAria}">${hasFix ? 'Edit Fix' : 'Edit Manually'}</button>`
                  : ''
              }
              ${
                f.range
                  ? `<button type="button" class="go-to-fix-link" data-action="jump" data-id="${f.id}" aria-label="Go to highlighted quote for ${ctxAria}">Go to quote →</button>`
                  : `<button type="button" class="go-to-fix-link" data-action="locate-section" data-id="${f.id}" aria-label="Locate section in editor for ${ctxAria}">Locate section →</button>`
              }
              ${
                f.decision === 'resolved_unverified'
                  ? `<button type="button" class="btn btn-xs" data-action="unaccept" data-id="${f.id}" aria-label="Reopen ${ctxAria}">Reopen</button>`
                  : `<button type="button" class="btn btn-xs" title="Mark resolved in draft (remains unverified until you click Recheck)" data-action="mark-resolved-unverified" data-id="${f.id}" aria-label="Mark ${ctxAria} resolved in draft">Mark Resolved</button>`
              }
              <button type="button" class="btn btn-xs" data-action="dismiss" data-id="${f.id}" aria-label="Dismiss ${ctxAria}">Dismiss</button>
            `
        }
      </div>
    </article>`;
  };

  // Dismissed tab renders flat list; active views show Top 3 Highest-Impact first + expandable High/Medium/Low + Supported Strengths drawers
  if (state.findingFilter === 'dismissed') {
    els.railContent.innerHTML = `<div class="findings-list">${visibleFindings
      .map(renderSingleCard)
      .join('')}</div>`;
  } else {
    const TOP_FOCUS_COUNT = 3;
    const topThree = visibleFindings.slice(0, TOP_FOCUS_COUNT);
    const remaining = visibleFindings.slice(TOP_FOCUS_COUNT);

    const tierBuckets = [
      {
        key: 'high',
        badge: 'Impact: High',
        title: topThree.some((x) => x.impact === 'high')
          ? 'More High-Impact Fixes'
          : 'High-Impact Fixes',
        items: remaining.filter((x) => x.impact === 'high'),
      },
      {
        key: 'medium',
        badge: 'Impact: Medium',
        title: topThree.some((x) => x.impact === 'medium')
          ? 'More Medium-Impact Fixes'
          : 'Medium-Impact Fixes',
        items: remaining.filter((x) => x.impact === 'medium'),
      },
      {
        key: 'low',
        badge: 'Impact: Low',
        title: topThree.some((x) => x.impact === 'low')
          ? 'More Low-Impact Fixes'
          : 'Low-Impact Fixes',
        items: remaining.filter((x) => x.impact === 'low'),
      },
    ].filter((b) => b.items.length > 0);

    const allRemainingOpen =
      tierBuckets.length > 0 && tierBuckets.every((b) => state.expandedImpactTiers.has(b.key));
    const expandedVisibleCount =
      topThree.length +
      tierBuckets.reduce(
        (acc, b) => acc + (state.expandedImpactTiers.has(b.key) ? b.items.length : 0),
        0,
      );

    const focusBannerHtml = `<div class="top3-focus-banner">
      <div class="top3-focus-banner__text">
        <strong>Top ${topThree.length} Highest-Impact ${
          topThree.length === 1 ? 'Suggestion' : 'Suggestions'
        }</strong>
        <span>Showing ${expandedVisibleCount} of ${visibleFindings.length} ranked High → Medium → Low</span>
      </div>
      ${
        remaining.length > 0
          ? `<button type="button" class="btn btn-xs" data-tier-toggle="all" aria-expanded="${String(
              allRemainingOpen,
            )}">${
              allRemainingOpen ? '▴ Collapse to Top 3' : `▾ Expand All (+${remaining.length})`
            }</button>`
          : ''
      }
    </div>`;

    const drawersHtml = tierBuckets
      .map((b) => {
        const isOpen = state.expandedImpactTiers.has(b.key);
        return `<section class="impact-tier-drawer ${isOpen ? 'is-open' : ''}">
          <button
            type="button"
            class="impact-tier-toggle"
            data-tier-toggle="${b.key}"
            aria-expanded="${String(isOpen)}"
          >
            <span class="impact-tier-toggle__left">
              <span class="impact-tier-chevron" aria-hidden="true">${isOpen ? '▾' : '▸'}</span>
              <span class="impact-pill impact-pill--${b.key}">${escapeHtml(b.badge)}</span>
              <span class="impact-tier-toggle__title">${escapeHtml(b.title)} (${b.items.length})</span>
            </span>
            <span class="impact-tier-count">${
              isOpen ? 'Hide' : `Expand +${b.items.length}`
            }</span>
          </button>
          ${
            isOpen
              ? `<div class="impact-tier-body">${b.items.map(renderSingleCard).join('')}</div>`
              : ''
          }
        </section>`;
      })
      .join('');

    // Yue Architecture T2.1 5th Non-Ordinal Finding Kind: Supported Strengths (0 extra LLM tokens!)
    const earnedChecks = (state.scoreOutput?.checkBreakdowns || []).filter(
      (c) => c.status === 'earned' && c.dimension !== 'prior_knowledge',
    );
    const strengthsOpen = state.expandedImpactTiers.has('strengths');
    const strengthsDrawerHtml =
      earnedChecks.length > 0
        ? `<section class="impact-tier-drawer ${strengthsOpen ? 'is-open' : ''}">
            <button
              type="button"
              class="impact-tier-toggle"
              data-tier-toggle="strengths"
              aria-expanded="${String(strengthsOpen)}"
            >
              <span class="impact-tier-toggle__left">
                <span class="impact-tier-chevron" aria-hidden="true">${strengthsOpen ? '▾' : '▸'}</span>
                <span class="check-pill check-pill--accepted">✓ Strengths</span>
                <span class="impact-tier-toggle__title">Supported Strengths (${earnedChecks.length} checks met)</span>
              </span>
              <span class="impact-tier-count">${strengthsOpen ? 'Hide' : 'View'}</span>
            </button>
            ${
              strengthsOpen
                ? `<div class="impact-tier-body">${earnedChecks
                    .map(
                      (c) => `<div class="kc-item">
                        <div class="kc-item__head">
                          <span class="check-pill check-pill--accepted">${escapeHtml(c.checkId)}</span>
                          <span class="unit-tag">+${c.pointsEarned.toFixed(1)} pts (${c.unitsMeeting}/${c.unitsApplicable} units)</span>
                        </div>
                        <div style="font-size:12.5px;font-weight:600">${escapeHtml(c.label)}</div>
                      </div>`,
                    )
                    .join('')}</div>`
                : ''
            }
          </section>`
        : '';

    els.railContent.innerHTML = `${focusBannerHtml}<div class="findings-list">${topThree
      .map(renderSingleCard)
      .join('')}</div>${drawersHtml}${strengthsDrawerHtml}`;
  }

  els.railContent.querySelectorAll('button[data-tier-toggle]').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const key = btn.dataset.tierToggle;
      if (key === 'all') {
        const activeRem = visibleFindings.slice(3);
        const nonEmptyKeys = ['high', 'medium', 'low'].filter((k) =>
          activeRem.some((x) => x.impact === k),
        );
        const everyOpen = nonEmptyKeys.every((k) => state.expandedImpactTiers.has(k));
        if (everyOpen) {
          state.expandedImpactTiers.delete('high');
          state.expandedImpactTiers.delete('medium');
          state.expandedImpactTiers.delete('low');
        } else {
          nonEmptyKeys.forEach((k) => state.expandedImpactTiers.add(k));
        }
      } else if (state.expandedImpactTiers.has(key)) {
        state.expandedImpactTiers.delete(key);
      } else {
        state.expandedImpactTiers.add(key);
      }
      renderRailContent();
    });
  });

  els.railContent.querySelectorAll('button[data-steer]').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      generateAiFixForFinding(btn.dataset.id, btn, btn.dataset.steer);
    });
  });

  els.railContent.querySelectorAll('button[data-action]').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      handleFindingAction(btn.dataset.action, btn.dataset.id, btn);
    });
  });

  if (state.editingFindingId) {
    const ta = document.getElementById(`edit-fix-box-${state.editingFindingId}`);
    ta?.focus();
  } else if (focusDesc) {
    restoreRailFocusDescriptor(focusDesc);
  }
}

function renderRubricBreakdownPanel() {
  if (!state.scoreOutput) {
    els.railContent.innerHTML = `<div class="empty-rail-state">Run AI Audit first to inspect per-check and unit-level math.</div>`;
    return;
  }

  const rawQuestions = state.auditPayload?.questions || [];
  const torusSummary =
    rawQuestions.length > 0
      ? summarizeTorusLoCoverage(
          rawQuestions.map((q) => {
            const loMatch = /\b(LO[-_\s]?\d+[a-z]?)\b/i.exec(
              `${q.loTag || ''} ${q.label || ''} ${q.id || ''}`,
            );
            return {
              rawFormat: q.rawFormat || 'mcq',
              role: q.role,
              loTag: loMatch
                ? loMatch[1].toUpperCase().replace(/[\s_-]+/g, '')
                : 'Unassigned_LO',
            };
          }),
        )
      : null;

  const torusBannerHtml = torusSummary
    ? `<div class="kc-item" style="background:rgba(67,56,202,0.05);border-color:rgba(67,56,202,0.2)">
        <div class="kc-item__head">
          <strong>CMU OLI Torus Analytics Check (Advisory · 0 Score Penalty)</strong>
          <span class="unit-tag">${torusSummary.totalAutoGradedFormative}F · ${torusSummary.totalAutoGradedSummative}S auto-graded</span>
        </div>
        <div style="font-size:12px;color:var(--ink-700)">
          OLI Torus mastery analytics expect <strong>3 Formative + 3 Summative</strong> auto-graded items per LO${
            torusSummary.ungradedSynthesisCount > 0
              ? ` (${torusSummary.ungradedSynthesisCount} open-ended/Notebook synthesis item(s) tracked separately)`
              : ''
          }.
        </div>
      </div>`
    : '';

  const qRows = state.scoreOutput.questionBreakdowns
    .map(
      (qb) => `<div class="kc-item">
        <div class="kc-item__head">
          <strong>${escapeHtml(qb.questionId.toUpperCase())} · ${escapeHtml(qb.format)}</strong>
          <span class="unit-tag">Item ${qb.itemPointsEarned.toFixed(2)}/${qb.itemPointsAvailable.toFixed(
            2,
          )} · FB ${qb.feedbackPointsEarned.toFixed(2)}/${qb.feedbackPointsAvailable.toFixed(2)}</span>
        </div>
        <div style="font-size:12px;color:var(--ink-500)">
          Item checks met: ${qb.itemChecksMeeting}/${qb.itemChecksApplicable} · Feedback checks met: ${qb.feedbackChecksMeeting}/${qb.feedbackChecksApplicable}
        </div>
      </div>`,
    )
    .join('');

  const cRows = state.scoreOutput.checkBreakdowns
    .filter((c) => c.status !== 'not_applicable')
    .map(
      (c) => `<div class="kc-item">
        <div class="kc-item__head">
          <span class="check-pill ${
            c.status === 'earned'
              ? 'check-pill--accepted'
              : c.status === 'unverified'
                ? 'check-pill--unverified'
                : ''
          }">${escapeHtml(c.checkId)}</span>
          <span class="unit-tag">${c.pointsEarned.toFixed(2)} / ${c.pointsAvailable.toFixed(2)} pts (${
            c.unitsMeeting
          }/${c.unitsApplicable} units)</span>
        </div>
        <div style="font-size:12.5px;font-weight:600">${escapeHtml(c.label)}</div>
      </div>`,
    )
    .join('');

  els.railContent.innerHTML = `<div class="panel-box">
    <h3>Deterministic Rubric Breakdown</h3>
    <p>100% proportional unit credit across active checks${
      qRows ? ' + equal 1/N per-question distribution' : ''
    }.</p>
    ${torusBannerHtml}
    ${qRows ? `<h4 style="margin:8px 0 4px;font-size:12.5px">Per-Question 1/N Share</h4>${qRows}` : ''}
    <h4 style="margin:12px 0 4px;font-size:12.5px">Active Rubric Checks</h4>
    ${cRows}
  </div>`;
}

function renderKliKcPanel() {
  const candidates = state.auditPayload?.kc_candidates || [];
  if (candidates.length === 0) {
    els.railContent.innerHTML = `<div class="empty-rail-state">Run AI Audit on any document (Objectives, Assessment/Quiz, Lesson Page, or Full Module) to extract KLI Knowledge Components and export a DataShop KC–LO Q-Matrix CSV.</div>`;
    return;
  }

  const v = currentVersion();
  const summary = reconcileKliKcScope(candidates, state.kcDecisions);
  const inScopeCount = candidates.filter((kc) => {
    const dec = state.kcDecisions[kc.kcId] || (kc.origin === 'author_authored' ? 'in_scope' : 'in_scope');
    return dec === 'in_scope';
  }).length;

  const autoMins = detectPracticeMinutesInMarkdown(v?.markdown || '');
  const effectiveMinutes =
    state.practiceMinutesOverride !== null ? state.practiceMinutesOverride : autoMins;
  const hasConstructive =
    (state.auditPayload?.questions || []).some((q) => q.rawFormat === 'open_ended') ||
    state.track === 'lesson_activity';
  const fixedTimeCheck = checkFixedTimeKcCeiling({
    inScopeKcCount: inScopeCount,
    activeMinutes: effectiveMinutes || null,
    taskMode: hasConstructive ? 'constructive' : 'selected_response',
  });

  const fixedTimeBannerStyle = !fixedTimeCheck.activeMinutes
    ? 'background:var(--bg-canvas);border-color:var(--border-subtle)'
    : fixedTimeCheck.withinCeiling
      ? 'background:rgba(20,112,67,0.06);border-color:rgba(20,112,67,0.25)'
      : 'background:rgba(217,119,6,0.08);border-color:rgba(217,119,6,0.4)';

  els.railContent.innerHTML = `<div class="panel-box">
    <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;margin-bottom:4px">
      <h3 style="margin:0">KLI Knowledge Component Scope Check (0 Score Impact)</h3>
      <button type="button" id="btn-export-kc-csv" class="btn btn-xs" title="Export KC–LO Q-Matrix CSV for CMU OLI Torus / PSLC DataShop instrumentation">Export KC–LO CSV</button>
    </div>
    <p>Confirm whether each inferred Knowledge Component is taught in scope, an assumed prerequisite (piped automatically into <em>Audit Prior Knowledge</em>), or out of scope.</p>
    <div class="kc-item" style="${fixedTimeBannerStyle}">
      <div class="kc-item__head">
        <strong>KLI Fixed-Time Scope Guard (Zero-Breadth-Confound)</strong>
        <div class="choice-group" role="group" aria-label="Active practice duration">
          ${[
            [0, 'Untimed'],
            [15, '15 min'],
            [20, '20 min'],
            [30, '30 min'],
          ]
            .map(([mins, lbl]) => {
              const selected = (effectiveMinutes || 0) === mins;
              return `<button type="button" class="choice-pill ${
                selected ? 'is-selected' : ''
              }" data-practice-mins="${mins}" aria-pressed="${String(selected)}">${lbl}</button>`;
            })
            .join('')}
        </div>
      </div>
      <div style="font-size:12px;color:var(--ink-700)">${escapeHtml(fixedTimeCheck.advisoryMessage)}</div>
    </div>
    ${candidates
      .map((kc) => {
        const current = state.kcDecisions[kc.kcId] || 'in_scope';
        return `<div class="kc-item">
          <div class="kc-item__head">
            <span class="kli-badge">${escapeHtml(kc.kliType)}</span>
            <span class="unit-tag">${escapeHtml(kc.loUnit.toUpperCase())}</span>
          </div>
          <div style="font-size:13px;font-weight:600">${escapeHtml(kc.statement)}</div>
          <div class="choice-group" role="group" aria-label="Scope decision for ${escapeHtml(kc.statement)}">
            ${[
              ['in_scope', 'In Scope'],
              ['prerequisite', 'Assumed Prerequisite → PK'],
              ['out_of_scope', 'Out of Scope'],
            ]
              .map(
                ([val, lbl]) =>
                  `<button type="button" class="choice-pill ${
                    current === val ? 'is-selected' : ''
                  }" aria-pressed="${String(current === val)}" data-kc-id="${kc.kcId}" data-kc-choice="${val}">${lbl}</button>`,
              )
              .join('')}
          </div>
        </div>`;
      })
      .join('')}
    ${
      summary.loScopeTrimSuggestions.length > 0
        ? `<div style="margin-top:12px;padding-top:10px;border-top:1px solid var(--border-subtle)">
            <strong style="font-size:12.5px;color:var(--brand-700)">Scope-Trim Available:</strong>
            <p style="margin:4px 0 8px">You marked ${summary.loScopeTrimSuggestions.length} KC(s) Out of Scope. Stage a wording trim so downstream quizzes aren't judged against them:</p>
            <button type="button" id="btn-stage-kc-trims" class="btn btn-emerald btn-xs">Stage Scope-Trim Suggestion</button>
          </div>`
        : ''
    }
  </div>`;

  els.railContent.querySelectorAll('button[data-practice-mins]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.practiceMinutesOverride = Number(btn.dataset.practiceMins);
      renderRailContent();
    });
  });

  els.railContent.querySelectorAll('button[data-kc-choice]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const kcId = btn.dataset.kcId;
      const nextChoice = btn.dataset.kcChoice;
      state.kcDecisions[kcId] = nextChoice;

      // Live-sync with Prior Knowledge panel when PK audit has already run (P1-3)
      if (state.pkAudit.auditHasRun) {
        const targetKc = candidates.find((k) => k.kcId === kcId);
        const seededPkId = `pk-from-${kcId}`;
        const normStmt = String(targetKc?.statement || '').trim().toLowerCase();
        if (nextChoice === 'prerequisite' && targetKc) {
          const alreadyPresent = state.pkAudit.items.some(
            (it) =>
              it.pkId === seededPkId ||
              String(it.statement || '').trim().toLowerCase() === normStmt,
          );
          if (!alreadyPresent) {
            state.pkAudit.items.unshift({
              pkId: seededPkId,
              statement: targetKc.statement,
              kliType: targetKc.kliType || 'skill',
              sourceType: 'objective',
              requiredBy: [{ unit: (targetKc.loUnit || 'LO1').toUpperCase() }],
              whyNeeded: 'Marked as Assumed Prerequisite in KLI KC Scope Check.',
            });
          }
        } else {
          state.pkAudit.items = state.pkAudit.items.filter((it) => {
            if (it.pkId === seededPkId) return false;
            if (
              nextChoice === 'out_of_scope' &&
              normStmt &&
              String(it.statement || '').trim().toLowerCase() === normStmt
            ) {
              return false;
            }
            return true;
          });
          delete state.pkAudit.triage[seededPkId];
        }
        recomputeDeterministicScore();
        renderAll();
        return;
      }

      renderRailContent();
    });
  });

  document.getElementById('btn-export-kc-csv')?.addEventListener('click', () => {
    const v = currentVersion();
    const rawQuestions = state.auditPayload?.questions || [];
    const torusCoverage =
      rawQuestions.length > 0
        ? summarizeTorusLoCoverage(
            rawQuestions.map((q) => {
              const loMatch = /\b(LO[-_\s]?\d+[a-z]?)\b/i.exec(
                `${q.loTag || ''} ${q.label || ''} ${q.id || ''}`,
              );
              return {
                rawFormat: q.rawFormat || 'mcq',
                role: q.role,
                loTag: loMatch ? loMatch[1].toUpperCase().replace(/[\s_-]+/g, '') : 'LO1',
              };
            }),
          )
        : undefined;
    const csv = formatKcLoInstrumentationCsv({
      kcs: candidates,
      kcDecisions: state.kcDecisions,
      torusCoverage,
    });
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    const filename = `${(v?.title || 'module').toLowerCase().replace(/[^a-z0-9]+/g, '-')}-kc-lo-qmatrix.csv`;
    a.download = filename;
    a.click();
    URL.revokeObjectURL(url);
    showToast(`Exported DataShop/Torus KC–LO Q-Matrix (${filename})`, 'success');
  });

  document.getElementById('btn-stage-kc-trims')?.addEventListener('click', () => {
    syncEditorToCurrentVersion();
    const v = currentVersion();
    if (!v) return;
    const o3Guidance = getCheckGuidance('O3', 'revise');
    const claimedDocRanges = state.findings
      .filter((f) => f.decision === 'accepted' && f.range)
      .map((f) => f.range);
    let docTrimsStaged = 0;
    let updatedLinkedLo = v.linkedLoMarkdown || '';
    let linkedLoTrimsApplied = 0;

    for (const trim of summary.loScopeTrimSuggestions) {
      const range = findAvailableQuoteRange(v.markdown, trim.quote, claimedDocRanges);
      if (range) {
        claimedDocRanges.push(range);
        docTrimsStaged += 1;
        state.findings.push({
          id: `kc-trim-${Date.now()}-${docTrimsStaged}`,
          rank: state.findings.length + 1,
          check: 'O3',
          category: 'alignment',
          impact: 'high',
          impactRank: 1,
          isBlocker: false,
          status: 'revise',
          unit: trim.loUnit,
          unitLabel: trim.loUnit.toUpperCase(),
          title: 'KLI Scope Trim · Clarify Out-of-Scope Boundary',
          doneWhen: trim.reason,
          evidence: o3Guidance.evidence,
          reason: trim.reason,
          quote: v.markdown.slice(range.start, range.end),
          replacement: trim.replacement,
          userEdited: true,
          range,
          decision: 'accepted',
        });
      } else if (updatedLinkedLo.trim()) {
        const loRange = locateBestQuoteRange(updatedLinkedLo, trim.quote);
        if (loRange) {
          updatedLinkedLo =
            updatedLinkedLo.slice(0, loRange.start) +
            trim.replacement +
            updatedLinkedLo.slice(loRange.end);
          linkedLoTrimsApplied += 1;
        }
      }
    }

    if (linkedLoTrimsApplied > 0) {
      v.savedPkAudit = structuredClone(state.pkAudit);
      if (state.auditPayload && state.scoredVersionId === v.id && !state.awaitingRecheck) {
        v.savedAuditSnapshot = {
          auditPayload: structuredClone(state.auditPayload),
          findings: structuredClone(state.findings),
          pkAudit: structuredClone(state.pkAudit),
          scoredMarkdown: v.markdown,
          scoredLinkedLoMarkdown: v.linkedLoMarkdown,
          stakesAtSnapshot: state.educatorGoals?.stakes || 'formative',
        };
      }
      const nextNum = state.versions.length + 1;
      const newVerId = `v${nextNum}`;
      state.versions.push({
        id: newVerId,
        label: `${newVerId} · Trimmed Out-of-Scope Reference LO`,
        title: v.title,
        markdown: v.markdown,
        linkedLoMarkdown: updatedLinkedLo,
        savedPkAudit: structuredClone(state.pkAudit),
      });
      state.currentVersionIdx = state.versions.length - 1;
      state.awaitingRecheck = true;
      els.loAnchorPanel.hidden = false;
      els.linkedLoTextarea.hidden = false;
      els.btnToggleLoTextarea.setAttribute('aria-expanded', 'true');
      els.btnToggleLoTextarea.textContent = 'Collapse Reference LOs';
    }

    if (docTrimsStaged > 0) {
      state.railTab = 'issues';
      renderAll();
      showToast(
        `Staged ${docTrimsStaged} KLI scope-trim suggestion${docTrimsStaged === 1 ? '' : 's'} — click Preview Diff & Save New Version.`,
        'success',
      );
    } else if (linkedLoTrimsApplied > 0) {
      renderAll();
      showToast(
        `Trimmed ${linkedLoTrimsApplied} Out-of-Scope Reference LO${linkedLoTrimsApplied === 1 ? '' : 's'} in v${state.versions.length}. Click "Recheck Current Version" to refresh alignment.`,
        'success',
      );
    } else {
      renderAll();
      showToast(
        'Could not locate exact LO text to auto-trim — edit your Learning Objectives directly.',
        'info',
      );
    }
  });
}

function formatPkSourceLabel(sourceType, unitFallback) {
  if (sourceType === 'lo_and_bank') return `LO + Quiz/Lesson (${unitFallback})`;
  if (sourceType === 'assessment_bank') return `Assessment Bank (${unitFallback})`;
  if (sourceType === 'lesson_activity') return `Lesson/Activity (${unitFallback})`;
  if (sourceType === 'objective') return `Learning Objective (${unitFallback})`;
  return unitFallback;
}

function renderPriorKnowledgePanel() {
  if (!state.pkAudit.auditHasRun) {
    const sourceExplanation =
      state.track === 'objectives_only'
        ? 'Generated from your uploaded Learning Objectives (plus any KLI KCs marked Assumed Prerequisite).'
        : 'Generated jointly from BOTH your Target Learning Objectives AND your Assessment Bank / Lesson items (catching hidden notation, tool, and domain prerequisites in questions).';
    els.railContent.innerHTML = `<div class="panel-box">
      <h3>Level 2: Audit Prior Knowledge (PK-1 · +6 Points)</h3>
      <p>${escapeHtml(sourceExplanation)}</p>
      <button type="button" id="btn-run-pk-inline" class="btn btn-primary btn-xs">
        Run Prior Knowledge Audit
      </button>
    </div>`;
    document.getElementById('btn-run-pk-inline')?.addEventListener('click', runPriorKnowledgeAuditFlow);
    return;
  }

  const pkEval = evaluatePriorKnowledgeAudit(state.pkAudit);
  const excludedCount = (state.pkAudit.excludedItems || []).length;

  els.railContent.innerHTML = `<div class="panel-box">
    <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;margin-bottom:6px">
      <h3 style="margin:0">Prior Knowledge Triage (${pkEval.clearedItems}/${pkEval.totalItems} Cleared)</h3>
      ${
        state.pkAudit.items.length > 0
          ? `<button type="button" id="btn-pk-mark-rest-have" class="btn btn-xs">Mark Remaining "Have"</button>`
          : ''
      }
    </div>
    <p style="font-size:12px;color:var(--ink-500);margin:0 0 8px">
      Extracted across <strong>Target Learning Objectives + Assessment/Lesson Bank</strong>. Click <strong>Delete</strong> to exclude any prerequisite that isn't needed.
    </p>
    <p>
      ${
        pkEval.pkCheckEarned
          ? '<strong style="color:var(--ready-ink)">✓ +6 / 6 PK-1 Points Unlocked!</strong> All active prerequisites are verified or resolved.'
          : 'Confirm cohort readiness below. Zero open gaps unlocks +6 pts immediately; open gaps unlock +6 pts once bridged via Path A (AI Refresher) or Path C (Promote to LO).'
      }
    </p>
    ${state.pkAudit.items
      .slice(0, 10)
      .map((item) => {
        const entry = state.pkAudit.triage[item.pkId];
        const dec = entry?.decision || 'unreviewed';
        const isGap = dec === 'some_lack' || dec === 'most_lack';
        const isResolved =
          isGap &&
          ((entry?.resolution?.path === 'ai_remediation' && entry.resolution.recheckStatus === 'meets') ||
            (entry?.resolution?.path === 'promoted_to_lo' && entry.resolution.appliedVersionId));
        const unitLabel = item.requiredBy?.[0]?.unit || 'Doc';
        const srcTag = formatPkSourceLabel(item.sourceType, unitLabel);

        return `<div class="pk-item">
          <div class="pk-item__head">
            <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap">
              <span class="kli-badge">${escapeHtml(item.kliType)}</span>
              <span class="unit-tag">${escapeHtml(srcTag)}</span>
            </div>
            <button
              type="button"
              class="pk-delete-btn"
              data-pk-delete="${item.pkId}"
              aria-label="Delete and exclude prerequisite: ${escapeHtml(item.statement)}"
              title="Exclude this prerequisite from Prior Knowledge audit"
            >
              ✕ Delete
            </button>
          </div>
          <div style="font-size:13px;font-weight:600">${escapeHtml(item.statement)}</div>
          <div style="font-size:12px;color:var(--ink-500);margin-top:3px">${escapeHtml(item.whyNeeded)}</div>
          <div class="choice-group" role="group" aria-label="Prior knowledge status for ${escapeHtml(item.statement)}">
            ${[
              ['have', 'Learners Have'],
              ['some_lack', 'Mixed Cohort (Some Lack)'],
              ['most_lack', 'Most Lack'],
            ]
              .map(
                ([val, lbl]) =>
                  `<button type="button" class="choice-pill ${
                    dec === val ? 'is-selected' : ''
                  }" aria-pressed="${String(dec === val)}" data-pk-id="${item.pkId}" data-pk-dec="${val}">${lbl}</button>`,
              )
              .join('')}
          </div>
          ${
            isGap
              ? `<div style="margin-top:8px;display:flex;gap:6px;flex-wrap:wrap;align-items:center">
                  ${
                    isResolved
                      ? `<span class="check-pill check-pill--accepted">Gap Resolved ✓</span>`
                      : `<button type="button" class="btn btn-emerald btn-xs" data-pk-resolve="remediate" data-pk-id="${item.pkId}">Path A · Insert AI Refresher</button>
                         <button type="button" class="btn btn-xs" data-pk-resolve="promote" data-pk-id="${item.pkId}">Path C · Promote to Module LO</button>`
                  }
                </div>`
              : ''
          }
        </div>`;
      })
      .join('')}
    ${
      excludedCount > 0
        ? `<div style="margin-top:10px;display:flex;justify-content:space-between;align-items:center;font-size:12px;color:var(--ink-500)">
            <span>${excludedCount} excluded prerequisite${excludedCount === 1 ? '' : 's'} removed.</span>
            <button type="button" id="btn-pk-restore-excluded" class="btn btn-xs">Undo Exclude</button>
          </div>`
        : ''
    }
  </div>`;

  document.getElementById('btn-pk-mark-rest-have')?.addEventListener('click', () => {
    state.pkAudit.triage = markRemainingPrerequisitesHave(state.pkAudit);
    recomputeDeterministicScore();
    renderAll();
    showToast('Marked remaining prerequisites as "Learners Have".', 'success');
  });

  document.getElementById('btn-pk-restore-excluded')?.addEventListener('click', () => {
    const restored = state.pkAudit.excludedItems.pop();
    if (restored) {
      state.pkAudit.items.push(restored);
      recomputeDeterministicScore();
      renderAll();
      showToast('Restored excluded prerequisite item.', 'info');
    }
  });

  els.railContent.querySelectorAll('button[data-pk-delete]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const targetId = btn.dataset.pkDelete;
      const idx = state.pkAudit.items.findIndex((x) => x.pkId === targetId);
      if (idx !== -1) {
        const [removed] = state.pkAudit.items.splice(idx, 1);
        state.pkAudit.excludedItems = state.pkAudit.excludedItems || [];
        state.pkAudit.excludedItems.push(removed);
        delete state.pkAudit.triage[targetId];
        recomputeDeterministicScore();
        renderAll();
        showToast('Deleted prerequisite from Prior Knowledge list.', 'info');
      }
    });
  });

  els.railContent.querySelectorAll('button[data-pk-dec]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.pkAudit.triage[btn.dataset.pkId] = { decision: btn.dataset.pkDec };
      recomputeDeterministicScore();
      renderAll();
    });
  });

  els.railContent.querySelectorAll('button[data-pk-resolve]').forEach((btn) => {
    btn.addEventListener('click', () => {
      resolvePriorKnowledgeGap(btn.dataset.pkId, btn.dataset.pkResolve);
    });
  });
}

function isPurePostAnchorAppend(f) {
  return Boolean(
    f &&
      f.range &&
      f.quote &&
      typeof f.replacement === 'string' &&
      f.replacement.startsWith(`${f.quote}\n\n`) &&
      f.replacement.slice(f.quote.length + 2).trim().length > 0,
  );
}

function areFindingsMutuallyCombinableOnSameRange(a, b) {
  if (!a?.range || !b?.range || a.check === b.check) return false;
  const aPost = isPurePostAnchorAppend(a);
  const bPost = isPurePostAnchorAppend(b);
  if (aPost && bPost) {
    return a.range.start === b.range.start && a.range.end === b.range.end;
  }
  if (aPost !== bPost) {
    const post = aPost ? a : b;
    const base = aPost ? b : a;
    return base.range.end === post.range.end && base.range.start <= post.range.start;
  }
  return false;
}

function unstageOverlappingFindings(targetFinding) {
  if (!targetFinding.range) return 0;
  let unstaged = 0;
  for (const other of state.findings) {
    if (
      other.id !== targetFinding.id &&
      other.decision === 'accepted' &&
      other.range &&
      targetFinding.range.start < other.range.end &&
      targetFinding.range.end > other.range.start &&
      !areFindingsMutuallyCombinableOnSameRange(targetFinding, other)
    ) {
      other.decision = 'pending';
      unstaged += 1;
    }
  }
  return unstaged;
}

function formatReplacementPreservingListStructure(docText, range, replacement) {
  if (!replacement || !replacement.includes('\n') || /\n\s*\n/.test(replacement)) {
    return replacement;
  }
  const lineStart = docText.lastIndexOf('\n', Math.max(0, range.start - 1)) + 1;
  const prefixBeforeRange = docText.slice(lineStart, range.start);
  const listMatch = prefixBeforeRange.match(/^(\s*)(?:([-*•])|(\d+)([.)]))\s+/);
  if (!listMatch) return replacement;

  const indent = listMatch[1] || '';
  const bulletChar = listMatch[2] || '';
  const baseNum = listMatch[3] ? Number(listMatch[3]) : null;
  const numPunc = listMatch[4] || '.';
  const lines = replacement.split('\n').filter((l, i) => i === 0 || l.trim().length > 0);
  if (lines.length <= 1) return replacement;

  return lines
    .map((line, idx) => {
      if (idx === 0) return line;
      const trimmed = line.trim();
      if (/^(?:[-*•]|\d+[.)])\s+/.test(trimmed)) {
        return `${indent}${trimmed}`;
      }
      if (baseNum !== null) {
        return `${indent}${baseNum + idx}${numPunc} ${trimmed}`;
      }
      return `${indent}${bulletChar} ${trimmed}`;
    })
    .join('\n');
}

// --- Interactive Handlers ---
function locateUnitBlockSlice(docMarkdown, f) {
  return computeUnitBlockBounds(
    docMarkdown,
    `${f.unit || ''} ${f.unitLabel || ''}`,
    f.range || null,
  );
}

async function generateAiFixForFinding(findingId, triggerBtn = null, steerInstruction = '') {
  const f = state.findings.find((x) => x.id === findingId);
  if (!f || state.generatingFindingIds.has(findingId)) return;

  syncEditorToCurrentVersion();
  const v = currentVersion();
  if (!v) return;

  const quotaState = getPilotFixQuotaState();
  const unchargedStaged = countUnchargedStagedAiFixes();
  if (!f.quotaPreCharged && isQuotaExhaustedForNewAiFix(quotaState, unchargedStaged)) {
    openModal(els.modalConn, triggerBtn || els.btnConnectAi);
    setTimeout(() => els.inputRamKey?.focus(), 40);
    showToast(
      `Shared 20-fix pilot cap reached (${quotaState.limit}/${quotaState.limit}). Link your own free Gemini/OpenAI API key ($0) to unlock unlimited AI fixes!`,
      'info',
    );
    return;
  }

  state.generatingFindingIds.add(findingId);
  renderRailContent();

  try {
    const { sliceStart, sliceEnd, fallbackRange, fallbackQuote } = locateUnitBlockSlice(
      v.markdown,
      f,
    );
    const excerptMarkdown = v.markdown.slice(sliceStart, sliceEnd) || v.markdown.slice(0, 2500);

    const generated = await executeAuditAction({
      action: 'generate_fix',
      track: state.track,
      docMarkdown: excerptMarkdown,
      linkedLoMarkdown: v.linkedLoMarkdown,
      rubric: state.rubric,
      educatorGoals: state.educatorGoals,
      extraContext: {
        checkId: f.check,
        headline: f.title,
        doneWhen: f.doneWhen,
        targetQuote: f.quote || fallbackQuote,
        unitLabel: f.unitLabel,
        ...(typeof f.replacement === 'string' && f.replacement
          ? { currentReplacement: f.replacement }
          : {}),
        ...(steerInstruction ? { steerInstruction } : {}),
      },
    });

    const returnedQuote = String(generated?.quote || '').trim();
    const returnedReplacement = String(generated?.replacement || '').trim();
    if (!returnedReplacement) {
      throw new Error('Model returned an empty replacement. Please try again or click Edit Manually.');
    }

    // Anchor preferentially inside [sliceStart, sliceEnd] so identical lines across Q1/Q2/Q3 never collide!
    let resolvedRange = null;
    if (returnedQuote) {
      const localMatch = locateBestQuoteRange(v.markdown.slice(sliceStart, sliceEnd), returnedQuote);
      if (localMatch) {
        resolvedRange = {
          start: sliceStart + localMatch.start,
          end: sliceStart + localMatch.end,
        };
      } else {
        resolvedRange = locateBestQuoteRange(v.markdown, returnedQuote);
      }
    }
    if (!resolvedRange) {
      resolvedRange = f.range || fallbackRange;
    }

    if (resolvedRange) {
      const anchorText = v.markdown.slice(resolvedRange.start, resolvedRange.end);
      f.range = resolvedRange;
      f.quote = anchorText;
      f.replacement = resolveGeneratedFixReplacement(
        f.check,
        anchorText,
        returnedQuote,
        returnedReplacement,
      );
    } else {
      f.replacement = returnedReplacement;
    }

    f.userEdited = false;
    if (!quotaState.unlimited && !f.quotaPreCharged) {
      recordSharedPilotFixUsage(1);
      f.quotaPreCharged = true;
    }

    state.activeFindingId = f.id;
    state.editingFindingId = null;
    showToast(
      `✨ ${steerInstruction ? 'Steered AI rewrite' : 'AI fix'} generated for ${f.check} (${
        f.unitLabel
      }) — review diff below and click Accept Fix!`,
      'success',
    );
  } catch (err) {
    showToast(`Write Fix Error: ${err.message || err}`, 'error');
  } finally {
    state.generatingFindingIds.delete(findingId);
    renderAll();
  }
}

function handleFindingAction(action, findingId, triggerBtn = null) {
  const f = state.findings.find((x) => x.id === findingId);
  if (!f) return;

  if (action === 'generate-ai-fix') {
    generateAiFixForFinding(findingId, triggerBtn);
    return;
  }

  if (action === 'custom-steer-ai') {
    const inputEl = document.getElementById(`steer-input-${f.id}`);
    const customSteer = inputEl?.value?.trim() || 'Improve pedagogical clarity and alignment';
    generateAiFixForFinding(findingId, triggerBtn, customSteer);
    return;
  }

  if (action === 'unlock-key') {
    const st = getConnectionStatus();
    if (els.inputProxyUrl) {
      els.inputProxyUrl.value = st.proxyUrl || '';
    }
    if (els.selectRamProvider) {
      els.selectRamProvider.value = st.provider || 'gemini';
      els.groupRamBaseUrl.hidden = els.selectRamProvider.value !== 'openai_compatible';
    }
    openModal(els.modalConn, triggerBtn || els.btnConnectAi);
    setTimeout(() => els.inputRamKey?.focus(), 40);
    return;
  }

  if (action === 'accept') {
    const quotaState = getPilotFixQuotaState();
    const stagedAiFixes = countUnchargedStagedAiFixes();
    if (isFindingFixQuotaLocked(f, quotaState, stagedAiFixes)) {
      openModal(els.modalConn, triggerBtn || els.btnConnectAi);
      setTimeout(() => els.inputRamKey?.focus(), 40);
      showToast('Link your own free Gemini/OpenAI API key ($0) to unlock unlimited AI fixes.', 'info');
      return;
    }
    const replacedOverlap = unstageOverlappingFindings(f);
    f.decision = 'accepted';
    state.editingFindingId = null;
    state.activeFindingId = f.id;
    if (replacedOverlap > 0) {
      showToast(`Updated staged fix on this line to ${f.check}.`, 'info');
    }
  } else if (action === 'unaccept') {
    f.decision = 'pending';
  } else if (action === 'mark-resolved-unverified') {
    f.decision = 'resolved_unverified';
    state.editingFindingId = null;
    state.awaitingRecheck = true;
    showToast(`Marked ${f.check} resolved in draft — click "Recheck Current Version" to verify.`, 'info');
  } else if (action === 'dismiss') {
    f.decision = 'dismissed';
    state.editingFindingId = null;
    showToast(`Dismissed ${f.check} (switch filter to "Dismissed" anytime to restore).`, 'info');
  } else if (action === 'restore') {
    f.decision = 'pending';
    state.findingFilter = 'all';
    showToast(`Restored finding ${f.check}.`, 'success');
  } else if (action === 'edit-fix') {
    if (!f.range) {
      syncEditorToCurrentVersion();
      const v = currentVersion();
      const { fallbackRange, fallbackQuote } = locateUnitBlockSlice(v?.markdown || '', f);
      if (fallbackRange) {
        f.range = fallbackRange;
        f.quote = fallbackQuote;
      }
    }
    state.editingFindingId = f.id;
  } else if (action === 'cancel-edit') {
    state.editingFindingId = null;
  } else if (action === 'save-edit') {
    const ta = document.getElementById(`edit-fix-box-${f.id}`);
    if (ta) {
      f.replacement = ta.value;
      f.userEdited = true;
      unstageOverlappingFindings(f);
      f.decision = 'accepted';
      state.editingFindingId = null;
      showToast(`Custom replacement staged for ${f.check}.`, 'success');
    }
  } else if (action === 'jump') {
    state.viewMode = 'annotated';
    renderAll();
    focusHighlightInDoc(findingId);
    return;
  } else if (action === 'locate-section') {
    syncEditorToCurrentVersion();
    const v = currentVersion();
    const { sliceStart, fallbackRange } = locateUnitBlockSlice(v?.markdown || '', f);
    state.activeFindingId = f.id;
    state.viewMode = 'edit';
    renderAll();
    if (els.markdownEditor) {
      const selStart = fallbackRange ? fallbackRange.start : sliceStart;
      const selEnd = fallbackRange ? fallbackRange.end : Math.min((v?.markdown || '').length, sliceStart + 80);
      els.markdownEditor.focus();
      els.markdownEditor.setSelectionRange(selStart, selEnd);
      const linesBefore = (v?.markdown || '').slice(0, selStart).split('\n').length;
      els.markdownEditor.scrollTop = Math.max(0, (linesBefore - 4) * 22);
    }
    showToast(`Located ${f.unitLabel} in Markdown editor.`, 'info');
    return;
  }
  renderAll();
}

function focusFindingInRail(findingId, { preserveCanvasFocus = false } = {}) {
  state.activeFindingId = findingId;
  state.railTab = 'issues';
  const target = state.findings.find((x) => x.id === findingId);
  if (target && target.decision !== 'dismissed') {
    if (state.findingFilter !== 'all') {
      const visible = getFilteredFindings();
      if (!visible.some((x) => x.id === findingId)) {
        state.findingFilter = 'all';
      }
    }
    const finalVisible = getFilteredFindings();
    const pos = finalVisible.findIndex((x) => x.id === findingId);
    if (pos >= 3) {
      state.expandedImpactTiers.add(target.impact);
    }
  }
  renderAll();
  const card = document.getElementById(`card-${findingId}`);
  card?.scrollIntoView({ behavior: preserveCanvasFocus ? 'auto' : 'smooth', block: 'nearest' });
}

function focusHighlightInDoc(findingId) {
  state.activeFindingId = findingId;
  if (state.viewMode !== 'annotated') {
    state.viewMode = 'annotated';
  }
  renderAll();
  const mark =
    els.annotatedCanvas.querySelector(`mark[data-finding-ids~="${findingId}"]`) ||
    els.annotatedCanvas.querySelector(`mark[data-finding-id="${findingId}"]`);
  if (mark) {
    mark.scrollIntoView({ behavior: 'smooth', block: 'center' });
    mark.classList.add('pulse');
    mark.focus({ preventScroll: true });
    setTimeout(() => mark.classList.remove('pulse'), 950);
  }
}

function buildMergedAcceptedSpliceGroups(docMarkdown, acceptedFindings) {
  const sortedBottomUp = [...acceptedFindings].sort(
    (a, b) => b.range.end - a.range.end || a.range.start - b.range.start || a.rank - b.rank,
  );
  const groups = [];
  for (const f of sortedBottomUp) {
    const prev = groups[groups.length - 1];
    if (
      prev &&
      prev.items.every((existing) => areFindingsMutuallyCombinableOnSameRange(existing, f))
    ) {
      prev.items.push(f);
      prev.range = {
        start: Math.min(prev.range.start, f.range.start),
        end: Math.max(prev.range.end, f.range.end),
      };
    } else {
      groups.push({ range: { start: f.range.start, end: f.range.end }, items: [f] });
    }
  }

  return groups.map((grp) => {
    let rawCombinedReplacement = '';
    if (grp.items.length === 1) {
      rawCombinedReplacement = grp.items[0].replacement;
    } else {
      const baseItem = grp.items.find((x) => !isPurePostAnchorAppend(x));
      const postItems = grp.items
        .filter((x) => isPurePostAnchorAppend(x))
        .sort((a, b) => a.rank - b.rank);
      const appendedParts = postItems.map((item) =>
        item.replacement.slice(item.quote.length + 2).trim(),
      );
      const leadText = baseItem ? baseItem.replacement : grp.items[0].quote;
      rawCombinedReplacement = `${leadText}\n\n${appendedParts.join('\n\n')}`;
    }
    const orderedItems = [...grp.items].sort((a, b) => a.rank - b.rank);
    const safeReplacement = formatReplacementPreservingListStructure(
      docMarkdown,
      grp.range,
      rawCombinedReplacement,
    );
    return {
      range: grp.range,
      items: orderedItems,
      checkLabel: orderedItems.map((x) => x.check).join(' + '),
      unitLabel: orderedItems[0].unitLabel,
      quote: docMarkdown.slice(grp.range.start, grp.range.end),
      safeReplacement,
    };
  });
}

function openDiffPreviewModal(triggerEl = els.btnPreviewApply) {
  const v = currentVersion();
  const accepted = state.findings.filter(
    (f) => f.decision === 'accepted' && typeof f.replacement === 'string' && f.range,
  );

  if (accepted.length === 0) return;

  if (els.modalDiffTitle) {
    els.modalDiffTitle.textContent = 'Preview Changes Before Creating New Version';
  }
  if (els.modalDiffLead) {
    els.modalDiffLead.innerHTML =
      'Applying accepted suggestions creates a new immutable document version (<strong>ADR-0003</strong>) without overwriting your earlier draft. You can switch back to any prior version at any time.';
  }
  if (els.btnConfirmApply) els.btnConfirmApply.hidden = false;
  if (els.btnCancelApply) els.btnCancelApply.textContent = 'Keep Editing';

  const topDownGroups = buildMergedAcceptedSpliceGroups(v.markdown, accepted).reverse();
  els.diffPreviewList.innerHTML = topDownGroups
    .map(
      (grp) => `<div class="diff-snippet">
        <div style="font-family:var(--font-mono);font-size:11px;font-weight:700;margin-bottom:4px">${escapeHtml(
          grp.checkLabel,
        )} · ${escapeHtml(grp.unitLabel)}</div>
        <span class="diff-del">${escapeHtml(grp.quote)}</span>
        <span class="diff-add" style="white-space:pre-wrap">${escapeHtml(
          grp.safeReplacement || '[Line removed]',
        )}</span>
      </div>`,
    )
    .join('');

  openModal(els.modalDiff, triggerEl);
}

function computeBlockDiffHunks(beforeText = '', afterText = '', sectionPrefix = 'Document Block') {
  return computeSequentialBlockDiffHunks(beforeText, afterText, sectionPrefix);
}

function openVersionComparisonModal(triggerEl = els.btnCompareVersion) {
  if (state.versions.length < 2) return;
  syncEditorToCurrentVersion();

  const compareToIdx =
    state.currentVersionIdx > 0 ? state.currentVersionIdx : state.versions.length - 1;
  const baseIdx = Math.max(0, compareToIdx - 1);
  const baseVer = state.versions[baseIdx];
  const targetVer = state.versions[compareToIdx];
  if (!baseVer || !targetVer) return;

  if (els.modalDiffTitle) {
    els.modalDiffTitle.textContent = `Version Diff · ${baseVer.id} → ${targetVer.id}`;
  }
  if (els.modalDiffLead) {
    els.modalDiffLead.textContent = `Comparing "${baseVer.label}" against "${targetVer.label}" (read-only inspection).`;
  }
  if (els.btnConfirmApply) els.btnConfirmApply.hidden = true;
  if (els.btnCancelApply) els.btnCancelApply.textContent = 'Close Diff';

  const docHunks = computeBlockDiffHunks(baseVer.markdown, targetVer.markdown, 'Document');
  const loHunks =
    (baseVer.linkedLoMarkdown || '').trim() !== (targetVer.linkedLoMarkdown || '').trim()
      ? computeBlockDiffHunks(
          baseVer.linkedLoMarkdown,
          targetVer.linkedLoMarkdown,
          'Reference LOs',
        )
      : [];
  const allHunks = [...loHunks, ...docHunks];

  els.diffPreviewList.innerHTML =
    allHunks.length === 0
      ? `<div class="empty-rail-state">No Markdown differences detected between ${escapeHtml(
          baseVer.id,
        )} and ${escapeHtml(targetVer.id)}.</div>`
      : allHunks
          .map(
            (h) => `<div class="diff-snippet">
              <div style="font-family:var(--font-mono);font-size:11px;font-weight:700;margin-bottom:4px">${escapeHtml(
                h.heading,
              )}</div>
              ${h.del ? `<span class="diff-del" style="white-space:pre-wrap">${escapeHtml(h.del)}</span>` : ''}
              ${h.add ? `<span class="diff-add" style="white-space:pre-wrap">${escapeHtml(h.add)}</span>` : ''}
            </div>`,
          )
          .join('');

  openModal(els.modalDiff, triggerEl);
}

function applyAcceptedChangesAsNewVersion() {
  const v = currentVersion();
  // Snapshot source version's open findings + PK state (including any generated ✨ Write Fix rewrites) before dismissing
  if (v && state.auditPayload && state.scoredVersionId === v.id) {
    v.savedAuditSnapshot = {
      auditPayload: structuredClone(state.auditPayload),
      findings: structuredClone(
        state.findings.map((item) =>
          item.decision === 'accepted' ? { ...item, decision: 'pending' } : item,
        ),
      ),
      pkAudit: structuredClone(state.pkAudit),
      scoredMarkdown: v.markdown,
      scoredLinkedLoMarkdown: v.linkedLoMarkdown,
      stakesAtSnapshot: state.educatorGoals?.stakes || 'formative',
    };
  }

  const accepted = state.findings.filter(
    (f) => f.decision === 'accepted' && typeof f.replacement === 'string' && f.range,
  );
  const sharedAiFixesApplied = accepted.filter(
    (f) => !f.userEdited && !f.quotaPreCharged,
  ).length;

  let updatedMd = v.markdown;
  const spliceGroups = buildMergedAcceptedSpliceGroups(v.markdown, accepted);
  for (const grp of spliceGroups) {
    updatedMd =
      updatedMd.slice(0, grp.range.start) + grp.safeReplacement + updatedMd.slice(grp.range.end);
  }

  if (sharedAiFixesApplied > 0) {
    recordSharedPilotFixUsage(sharedAiFixesApplied);
  }

  const nextNum = state.versions.length + 1;
  const newVerId = `v${nextNum}`;
  state.versions.push({
    id: newVerId,
    label: `${newVerId} · Applied ${accepted.length} fix${accepted.length === 1 ? '' : 'es'}`,
    title: v.title,
    markdown: updatedMd.replace(/\n{3,}/g, '\n\n'),
    linkedLoMarkdown: v.linkedLoMarkdown,
    savedPkAudit: structuredClone(state.pkAudit),
  });
  state.currentVersionIdx = state.versions.length - 1;

  for (const f of accepted) {
    f.decision = 'dismissed';
  }
  state.awaitingRecheck = true;
  closeModal(els.modalDiff);
  state.viewMode = 'annotated';
  renderAll();
  showToast(
    `Created ${newVerId} with ${accepted.length} applied fix${
      accepted.length === 1 ? '' : 'es'
    }. Click "Recheck Current Version" to update your /100 score.`,
    'success',
  );
}

async function runPriorKnowledgeAuditFlow() {
  if (state.isBusy) return;
  syncEditorToCurrentVersion();
  const v = currentVersion();

  const sufficiency = checkInputSufficiencyGate({
    track: state.track,
    docMarkdown: v.markdown,
  });
  if (!sufficiency.sufficient) {
    state.inputSufficiencyGate = sufficiency;
    state.railTab = 'issues';
    renderAll();
    showToast(`${sufficiency.headline} (0 API credits used).`, 'info');
    return;
  }
  state.inputSufficiencyGate = null;

  setBusy(true, 'Auditing PK...');
  try {
    const prevTriage = state.pkAudit?.auditHasRun ? structuredClone(state.pkAudit.triage || {}) : {};
    const prevItems = state.pkAudit?.auditHasRun ? state.pkAudit.items || [] : [];
    const prevExcluded = state.pkAudit?.auditHasRun
      ? structuredClone(state.pkAudit.excludedItems || [])
      : [];
    const triageByNormStmt = new Map();
    for (const oldItem of prevItems) {
      const oldEntry = prevTriage[oldItem.pkId];
      const normOld = String(oldItem.statement || '').trim().toLowerCase();
      if (oldEntry && normOld) {
        triageByNormStmt.set(normOld, oldEntry);
      }
    }
    const excludedIds = new Set(prevExcluded.map((ex) => ex.pkId));
    const excludedStmts = new Set(
      prevExcluded.map((ex) => String(ex.statement || '').trim().toLowerCase()).filter(Boolean),
    );

    const kcSummary = reconcileKliKcScope(
      state.auditPayload?.kc_candidates || [],
      state.kcDecisions,
    );
    const seed = preparePriorKnowledgeSeedFromKcs(kcSummary);

    const data = await executeAuditAction({
      action: 'prior_knowledge_audit',
      track: state.track,
      docMarkdown: v.markdown,
      linkedLoMarkdown: v.linkedLoMarkdown,
      rubric: state.rubric,
      educatorGoals: state.educatorGoals,
      extraContext: {
        seededPrerequisites: seed.seededPrerequisiteItems,
        suppressedOutOfScope: seed.suppressedOutOfScopeStatements,
      },
    });

    const seenStmts = new Set();
    const dedupedItems = [];
    const preservedTriage = {};
    for (const rawItem of data.prior_knowledge_items || []) {
      const normStmt = String(rawItem.statement || '').trim().toLowerCase();
      if (excludedIds.has(rawItem.pkId) || (normStmt && excludedStmts.has(normStmt))) {
        continue;
      }
      if (normStmt && seenStmts.has(normStmt)) {
        continue;
      }
      if (normStmt) seenStmts.add(normStmt);
      dedupedItems.push(rawItem);
      const savedEntry = prevTriage[rawItem.pkId] || (normStmt ? triageByNormStmt.get(normStmt) : null);
      if (savedEntry) {
        preservedTriage[rawItem.pkId] = savedEntry;
      }
    }

    state.pkAudit = {
      auditHasRun: true,
      items: dedupedItems,
      excludedItems: prevExcluded,
      triage: preservedTriage,
    };
    state.railTab = 'pk';
    if (!state.auditPayload) {
      await triggerAudit('review');
      state.railTab = 'pk';
    } else {
      recomputeDeterministicScore();
      if (v?.savedAuditSnapshot) {
        v.savedAuditSnapshot.pkAudit = structuredClone(state.pkAudit);
      }
    }
    renderAll();
    showToast(
      `Surfaced ${state.pkAudit.items.length} prerequisite items for Prior Knowledge triage.`,
      'info',
    );
  } catch (err) {
    showToast(`Prior Knowledge Audit Error: ${err.message || err}`, 'error');
  } finally {
    setBusy(false);
  }
}

async function resolvePriorKnowledgeGap(pkId, mode) {
  const item = state.pkAudit.items.find((x) => x.pkId === pkId);
  if (!item) return;
  syncEditorToCurrentVersion();
  const v = currentVersion();

  const snapshotOutgoingVersion = () => {
    if (v) v.savedPkAudit = structuredClone(state.pkAudit);
    if (v && state.auditPayload && state.scoredVersionId === v.id && !state.awaitingRecheck) {
      v.savedAuditSnapshot = {
        auditPayload: structuredClone(state.auditPayload),
        findings: structuredClone(state.findings),
        pkAudit: structuredClone(state.pkAudit),
        scoredMarkdown: v.markdown,
        scoredLinkedLoMarkdown: v.linkedLoMarkdown,
        stakesAtSnapshot: state.educatorGoals?.stakes || 'formative',
      };
    }
  };

  if (mode === 'promote') {
    snapshotOutgoingVersion();
    const usesExternalLoDoc =
      state.track !== 'objectives_only' && Boolean(v.linkedLoMarkdown.trim());
    const preview = buildPromotePrerequisiteToLoPreview({
      loDocMarkdown: usesExternalLoDoc ? v.linkedLoMarkdown : v.markdown,
      newLoId: 'LO0 (Foundational)',
      proposedLoStatement: item.statement,
    });

    const nextNum = state.versions.length + 1;
    const newVer = {
      id: `v${nextNum}`,
      label: `v${nextNum} · Promoted PK to LO`,
      title: v.title,
      markdown: usesExternalLoDoc ? v.markdown : preview.afterMarkdown,
      linkedLoMarkdown: usesExternalLoDoc ? preview.afterMarkdown : v.linkedLoMarkdown,
    };
    state.versions.push(newVer);
    state.currentVersionIdx = state.versions.length - 1;
    state.awaitingRecheck = true;

    state.pkAudit.triage[pkId] = {
      decision: state.pkAudit.triage[pkId]?.decision || 'most_lack',
      resolution: {
        path: 'promoted_to_lo',
        promotedLoId: 'LO0',
        promotedLoText: preview.promotedLoLine,
        targetLoDocId: v.id,
        appliedVersionId: `v${nextNum}`,
      },
    };
    newVer.savedPkAudit = structuredClone(state.pkAudit);
    recomputeDeterministicScore();
    renderAll();
    showToast(
      `Promoted prerequisite to foundational LO in v${nextNum}. Click "Recheck Current Version" to verify.`,
      'success',
    );
    return;
  }

  setBusy(true, 'Drafting Bridge...');
  try {
    snapshotOutgoingVersion();
    const draft = await executeAuditAction({
      action: 'remediation_draft',
      track: state.track,
      docMarkdown: v.markdown,
      rubric: state.rubric,
      educatorGoals: state.educatorGoals,
      extraContext: { openGapStatements: [item.statement] },
    });

    const placement = buildRemediationPlacementPreview({
      placement: 'inline_section',
      currentDocTitle: v.title,
      currentDocMarkdown: v.markdown,
      remediationMarkdown: draft.remediationMarkdown,
    });

    const nextNum = state.versions.length + 1;
    const newVer = {
      id: `v${nextNum}`,
      label: `v${nextNum} · Added PK Refresher`,
      title: v.title,
      markdown: placement.updatedCurrentDocMarkdown,
      linkedLoMarkdown: v.linkedLoMarkdown,
    };
    state.versions.push(newVer);
    state.currentVersionIdx = state.versions.length - 1;
    state.awaitingRecheck = true;

    state.pkAudit.triage[pkId] = {
      decision: state.pkAudit.triage[pkId]?.decision || 'some_lack',
      resolution: {
        path: 'ai_remediation',
        placement: 'inline_section',
        targetDocId: v.id,
        appliedVersionId: `v${nextNum}`,
        recheckStatus: 'meets',
      },
    };
    newVer.savedPkAudit = structuredClone(state.pkAudit);
    recomputeDeterministicScore();
    renderAll();
    showToast(
      `Inserted warm-up refresher bridge in v${nextNum}. Click "Recheck Current Version" to verify.`,
      'success',
    );
  } catch (err) {
    showToast(`Remediation Draft Error: ${err.message || err}`, 'error');
  } finally {
    setBusy(false);
  }
}

// --- WAI-ARIA APG Tablist Roving Arrow Key Helper ---
function bindTablistArrowNavigation(tabs, onActivateTab) {
  tabs.forEach((tab) => {
    tab.addEventListener('keydown', (e) => {
      const enabledTabs = tabs.filter((t) => !t.hidden && !t.disabled);
      const idx = enabledTabs.indexOf(tab);
      if (idx === -1) return;

      let nextIdx = -1;
      if (e.key === 'ArrowRight') nextIdx = (idx + 1) % enabledTabs.length;
      else if (e.key === 'ArrowLeft') nextIdx = (idx - 1 + enabledTabs.length) % enabledTabs.length;
      else if (e.key === 'Home') nextIdx = 0;
      else if (e.key === 'End') nextIdx = enabledTabs.length - 1;

      if (nextIdx !== -1) {
        e.preventDefault();
        const targetTab = enabledTabs[nextIdx];
        onActivateTab(targetTab);
        targetTab.focus();
      }
    });
  });
}

function getTrackDisplayName(trackId) {
  if (trackId === 'full_module') return 'Track 4 (Full Module)';
  if (trackId === 'lesson_activity') return 'Track 3 (Lesson / Activity Page)';
  if (trackId === 'assessment_quiz') return 'Track 2 (Assessment / Quiz)';
  return 'Track 1 (Learning Objectives)';
}

// --- Event Wiring ---
function bindEvents() {
  // Smart Track Selector: auto-switches built-in sample if user hasn't customized document
  els.trackBtns.forEach((btn) => {
    btn.addEventListener('click', () => {
      const nextTrack = btn.dataset.track;
      if (!nextTrack || nextTrack === state.track) return;
      syncEditorToCurrentVersion();

      if (isUnmodifiedBuiltInSample()) {
        const defaultSampleId =
          nextTrack === 'full_module'
            ? 'sample-full-module-telemetry'
            : nextTrack === 'lesson_activity'
              ? 'sample-lesson-active-page'
              : nextTrack === 'assessment_quiz'
                ? 'sample-quiz-mixed-formats'
                : 'sample-lo-regression-ai';
        loadSampleById(defaultSampleId);
        showToast(
          `Loaded ${getTrackDisplayName(nextTrack)} sample — click Run AI Audit when ready.`,
          'info',
        );
        return;
      }

      state.track = nextTrack;
      resetAuditStateForNewDoc();
      renderAll();
      showToast(`Switched evaluation track to ${getTrackDisplayName(nextTrack)}.`, 'info');
    });
  });

  els.btnRunAudit.addEventListener('click', () => triggerAudit('review'));
  els.btnRunAuditFromLo.addEventListener('click', () => triggerAudit('review'));
  els.btnRecheckVersion.addEventListener('click', () => triggerAudit('recheck'));
  els.btnRecheckInline.addEventListener('click', () => triggerAudit('recheck'));
  els.btnAuditPk.addEventListener('click', runPriorKnowledgeAuditFlow);

  // Global Keyboard Shortcuts & Modal Focus Trap / Escape
  document.addEventListener('keydown', (e) => {
    if (activeModalEl) {
      if (e.key === 'Escape') {
        e.preventDefault();
        closeModal(activeModalEl);
        return;
      }
      if (e.key === 'Tab') {
        const focusable = getModalFocusableElements(activeModalEl);
        if (focusable.length === 0) return;
        const first = focusable[0];
        const last = focusable[focusable.length - 1];
        if (e.shiftKey && document.activeElement === first) {
          e.preventDefault();
          last.focus();
        } else if (!e.shiftKey && document.activeElement === last) {
          e.preventDefault();
          first.focus();
        }
      }
      return;
    }

    if (els.inlineHlPopover && !els.inlineHlPopover.hidden) {
      if (e.key === 'Escape') {
        e.preventDefault();
        closeInlinePopover(true);
        return;
      }
      if (e.key === 'Tab' && els.inlineHlPopover.contains(document.activeElement)) {
        const popButtons = Array.from(
          els.inlineHlPopover.querySelectorAll('button:not(:disabled)'),
        );
        if (popButtons.length > 0) {
          const firstBtn = popButtons[0];
          const lastBtn = popButtons[popButtons.length - 1];
          if (e.shiftKey && document.activeElement === firstBtn) {
            e.preventDefault();
            lastBtn.focus();
            return;
          }
          if (!e.shiftKey && document.activeElement === lastBtn) {
            e.preventDefault();
            firstBtn.focus();
            return;
          }
        }
      }
    }

    if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
      e.preventDefault();
      triggerAudit(state.awaitingRecheck ? 'recheck' : 'review');
    }
  });

  // Dismiss inline highlight popover when clicking outside it and outside <mark.le-hl>
  document.addEventListener('click', (e) => {
    if (!els.inlineHlPopover || els.inlineHlPopover.hidden) return;
    if (
      els.inlineHlPopover.contains(e.target) ||
      (e.target.closest && e.target.closest('mark.le-hl'))
    ) {
      return;
    }
    closeInlinePopover(false);
  });

  els.samplePicker.addEventListener('change', (e) => {
    loadSampleById(e.target.value);
  });

  const viewTabs = [els.tabViewAnnotated, els.tabViewEdit];
  const activateViewTab = (tab) => {
    syncEditorToCurrentVersion();
    state.viewMode = tab === els.tabViewAnnotated ? 'annotated' : 'edit';
    renderAll();
  };
  els.tabViewAnnotated.addEventListener('click', () => activateViewTab(els.tabViewAnnotated));
  els.tabViewEdit.addEventListener('click', () => activateViewTab(els.tabViewEdit));
  bindTablistArrowNavigation(viewTabs, activateViewTab);

  els.versionSelect.addEventListener('change', (e) => {
    syncEditorToCurrentVersion();
    const outgoingVer = currentVersion();
    if (outgoingVer) {
      outgoingVer.savedPkAudit = structuredClone(state.pkAudit);
    }
    if (
      outgoingVer &&
      state.auditPayload &&
      state.scoredVersionId === outgoingVer.id &&
      !state.awaitingRecheck
    ) {
      outgoingVer.savedAuditSnapshot = {
        auditPayload: structuredClone(state.auditPayload),
        findings: structuredClone(state.findings),
        pkAudit: structuredClone(state.pkAudit),
        scoredMarkdown: outgoingVer.markdown,
        scoredLinkedLoMarkdown: outgoingVer.linkedLoMarkdown,
        stakesAtSnapshot: state.educatorGoals?.stakes || 'formative',
      };
    }

    state.currentVersionIdx = Number(e.target.value);
    const selectedVer = currentVersion();
    const snap = selectedVer?.savedAuditSnapshot;
    if (
      snap &&
      snap.scoredMarkdown === selectedVer.markdown &&
      snap.scoredLinkedLoMarkdown === selectedVer.linkedLoMarkdown
    ) {
      state.auditPayload = structuredClone(snap.auditPayload);
      if (snap.pkAudit) {
        state.pkAudit = structuredClone(snap.pkAudit);
      } else if (selectedVer?.savedPkAudit) {
        state.pkAudit = structuredClone(selectedVer.savedPkAudit);
      }
      state.scoredVersionId = selectedVer.id;
      state.awaitingRecheck = false;
      state.activeFindingId = null;
      state.editingFindingId = null;
      const currentStakes = state.educatorGoals?.stakes || 'formative';
      if (snap.stakesAtSnapshot === currentStakes) {
        state.findings = structuredClone(snap.findings);
      } else {
        buildFlattenedFindings(selectedVer.markdown, state.auditPayload);
      }
      recomputeDeterministicScore();
    } else {
      if (selectedVer?.savedPkAudit) {
        state.pkAudit = structuredClone(selectedVer.savedPkAudit);
      }
      if (state.scoreOutput) {
        state.awaitingRecheck = state.scoredVersionId !== selectedVer?.id;
        recomputeDeterministicScore();
      }
    }
    renderAll();
  });

  if (els.btnExportBrief) {
    els.btnExportBrief.addEventListener('click', () => {
      if (!state.scoreOutput) {
        showToast('Run an audit first before exporting a Fix Brief.', 'info');
        return;
      }
      const v = currentVersion();
      const trackLabel = state.rubric?.tracks?.[state.track]?.label || state.track;
      const activeFindings = state.findings
        .filter((f) => f.decision !== 'dismissed')
        .map((f) => ({
          ...f,
          verificationState:
            f.decision === 'resolved_unverified'
              ? 'user_marked_resolved_unverified'
              : f.decision === 'accepted'
                ? 'staged_unverified'
                : 'open',
        }));
      const isStaleExport = Boolean(
        state.awaitingRecheck || (state.scoredVersionId && state.scoredVersionId !== v.id),
      );
      const briefMd = formatFixBriefMarkdown({
        docTitle: v.title,
        versionId: v.id,
        trackLabel,
        score: state.scoreOutput,
        findings: activeFindings,
        awaitingRecheck: isStaleExport,
        scoredVersionId: state.scoredVersionId || undefined,
      });
      const blob = new Blob([briefMd], { type: 'text/markdown;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      const filename = `${v.title.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-fix-brief-${v.id}.md`;
      a.download = filename;
      a.click();
      URL.revokeObjectURL(url);
      showToast(`Exported ${filename}`, 'success');
    });
  }

  els.btnExportMd.addEventListener('click', () => {
    syncEditorToCurrentVersion();
    const v = currentVersion();
    const exportMd = buildExportableDocumentMarkdown(v.markdown, v.linkedLoMarkdown);
    const blob = new Blob([exportMd], { type: 'text/markdown;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    const filename = `${v.title.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-${v.id}.md`;
    a.download = filename;
    a.click();
    URL.revokeObjectURL(url);
    showToast(`Exported ${filename}`, 'success');
  });

  // Upload Document (.md, .txt, .docx, .html)
  els.btnUploadDoc.addEventListener('click', () => els.fileUploadInput.click());
  els.fileUploadInput.addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    await ingestUploadedFile(file);
    e.target.value = '';
  });

  // Drag & Drop onto Sheet
  els.paperDropzone.addEventListener('dragover', (e) => {
    e.preventDefault();
    els.dropzoneStrip.classList.add('drag-over');
  });
  els.paperDropzone.addEventListener('dragleave', () => {
    els.dropzoneStrip.classList.remove('drag-over');
  });
  els.paperDropzone.addEventListener('drop', async (e) => {
    e.preventDefault();
    els.dropzoneStrip.classList.remove('drag-over');
    const file = e.dataTransfer?.files?.[0];
    if (file) await ingestUploadedFile(file);
  });

  // Persist document title edits immediately even while in Annotated View (P1-3)
  els.docTitleInput?.addEventListener('input', () => {
    syncEditorToCurrentVersion();
  });

  const refreshInPlaceStaleState = () => {
    if (!state.scoreOutput) return;
    const modified = isCurrentVersionModifiedSinceAudit();
    if (modified !== state.awaitingRecheck) {
      state.awaitingRecheck = modified;
      els.recheckBar.hidden = !state.awaitingRecheck;
      els.staleVersionBanner.hidden = !state.awaitingRecheck;
      renderScoreCard(state.awaitingRecheck);
    }
  };

  // Live readability, scope metrics & in-place stale detection while editing
  els.markdownEditor.addEventListener('input', () => {
    syncEditorToCurrentVersion();
    refreshInPlaceStaleState();
    renderGoalsPillAndDocMetrics(els.markdownEditor.value);
  });

  // Smart HTML-to-Markdown paste from Google Docs / Word
  els.markdownEditor.addEventListener('paste', (e) => {
    const html = e.clipboardData?.getData('text/html');
    const plain = e.clipboardData?.getData('text/plain') || '';
    if (html && /<(?:h1|h2|h3|table|li|strong|b)\b/i.test(html) && !/^#|\n-\s|\|/.test(plain)) {
      e.preventDefault();
      const converted = htmlToCleanMarkdown(html);
      const start = els.markdownEditor.selectionStart;
      const end = els.markdownEditor.selectionEnd;
      const val = els.markdownEditor.value;
      els.markdownEditor.value = val.slice(0, start) + converted + val.slice(end);
      syncEditorToCurrentVersion();
      refreshInPlaceStaleState();
      renderGoalsPillAndDocMetrics(els.markdownEditor.value);
      showToast('Converted rich Google Docs / Word formatting cleanly to Markdown.', 'success');
    }
  });

  // Missing-LO Gate & Reference LO actions
  els.btnCloseGate.addEventListener('click', () => {
    els.missingLoBanner.hidden = true;
  });
  els.btnGateOpenLoBox.addEventListener('click', () => {
    state.loPanelUserExpanded = true;
    els.loAnchorPanel.hidden = false;
    els.linkedLoTextarea.hidden = false;
    els.btnToggleLoTextarea.setAttribute('aria-expanded', 'true');
    els.btnToggleLoTextarea.textContent = 'Collapse Reference LOs';
    els.linkedLoTextarea.focus();
  });
  els.linkedLoTextarea.addEventListener('input', () => {
    syncEditorToCurrentVersion();
    refreshInPlaceStaleState();
    els.btnRunAuditFromLo.hidden = !(!state.scoreOutput && els.linkedLoTextarea.value.trim());
    renderGoalsPillAndDocMetrics(els.markdownEditor.value);
  });
  els.btnGateUploadLo.addEventListener('click', () => els.loFileUploadInput.click());
  els.loFileUploadInput.addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const md = await extractMarkdownFromFile(file);
    els.linkedLoTextarea.value = md;
    state.loPanelUserExpanded = true;
    syncEditorToCurrentVersion();
    els.missingLoBanner.hidden = true;
    renderAll();
    showToast(`Attached companion LO file "${file.name}" — ready to Run AI Audit.`, 'success');
    e.target.value = '';
  });
  els.btnGateDraftLos.addEventListener('click', async () => {
    syncEditorToCurrentVersion();
    setBusy(true, 'Drafting LOs...');
    try {
      const res = await executeAuditAction({
        action: 'draft_los',
        track: state.track,
        docMarkdown: currentVersion().markdown,
        rubric: state.rubric,
        educatorGoals: state.educatorGoals,
      });
      els.linkedLoTextarea.value = res.candidateLosMarkdown || '';
      state.loPanelUserExpanded = true;
      syncEditorToCurrentVersion();
      els.loAnchorPanel.hidden = false;
      els.linkedLoTextarea.hidden = false;
      els.btnToggleLoTextarea.setAttribute('aria-expanded', 'true');
      els.btnToggleLoTextarea.textContent = 'Collapse Reference LOs';
      els.missingLoBanner.hidden = true;
      renderAll();
      els.linkedLoTextarea.focus();
      showToast(
        'Drafted candidate Learning Objectives! Review/edit them above, then click "Run AI Audit with These LOs".',
        'success',
      );
    } catch (err) {
      showToast(`Draft LO Error: ${err.message || err}`, 'error');
    } finally {
      setBusy(false);
    }
  });

  els.btnToggleLoTextarea.addEventListener('click', () => {
    const nextHidden = !els.linkedLoTextarea.hidden;
    state.loPanelUserExpanded = !nextHidden;
    els.linkedLoTextarea.hidden = nextHidden;
    els.btnToggleLoTextarea.setAttribute('aria-expanded', String(!nextHidden));
    els.btnToggleLoTextarea.textContent = nextHidden ? 'Add / Edit Reference LOs' : 'Collapse Reference LOs';
  });

  // Rail sub-tabs + Arrow navigation
  const activateRailTab = (btn) => {
    state.railTab = btn.dataset.railTab;
    renderRailTabs();
    renderFindingsToolbar();
    renderRailContent();
  };
  els.railTabs.forEach((btn) => {
    btn.addEventListener('click', () => activateRailTab(btn));
  });
  bindTablistArrowNavigation(els.railTabs, activateRailTab);

  // Stage All Non-Overlapping Score-Impacting Auto-Fixes (respecting 20-fix shared-pilot cap!)
  els.btnStageAllFixes.addEventListener('click', () => {
    const quotaState = getPilotFixQuotaState();
    let stagedCount = 0;
    let stagedAiFixes = countUnchargedStagedAiFixes();
    const acceptedFindings = state.findings.filter((f) => f.decision === 'accepted' && f.range);

    state.findings.forEach((f) => {
      if (
        f.decision === 'pending' &&
        f.status !== 'minor_risk' &&
        typeof f.replacement === 'string' &&
        f.range &&
        !isFindingFixQuotaLocked(f, quotaState, stagedAiFixes)
      ) {
        const overlaps = acceptedFindings.some(
          (other) =>
            f.range.start < other.range.end &&
            f.range.end > other.range.start &&
            !areFindingsMutuallyCombinableOnSameRange(f, other),
        );
        if (!overlaps) {
          f.decision = 'accepted';
          acceptedFindings.push(f);
          stagedCount += 1;
          if (!f.userEdited && !f.quotaPreCharged) stagedAiFixes += 1;
        }
      }
    });
    renderAll();
    if (stagedCount > 0) {
      showToast(
        `Staged ${stagedCount} available auto-fix${stagedCount === 1 ? '' : 'es'} — click "Preview Diff & Save New Version" to inspect.`,
        'success',
      );
    }
  });

  // Staged Diff Modal + Backdrop Close
  els.btnClearStaged.addEventListener('click', () => {
    state.findings.forEach((f) => {
      if (f.decision === 'accepted') f.decision = 'pending';
    });
    renderAll();
    showToast('Cleared staged fixes.', 'info');
  });
  els.btnCompareVersion?.addEventListener('click', (e) =>
    openVersionComparisonModal(e.currentTarget),
  );
  els.btnPreviewApply.addEventListener('click', (e) => openDiffPreviewModal(e.currentTarget));
  els.btnCloseDiffModal.addEventListener('click', () => closeModal(els.modalDiff));
  els.btnCancelApply.addEventListener('click', () => closeModal(els.modalDiff));
  els.btnConfirmApply.addEventListener('click', applyAcceptedChangesAsNewVersion);
  els.modalDiff.addEventListener('click', (e) => {
    if (e.target === els.modalDiff) closeModal(els.modalDiff);
  });

  // Lock Session Button
  els.btnLockSession?.addEventListener('click', handleLockStudio);

  // Preserve generated Write Fix rewrites, custom user edits, and staged/dismissed decisions when Goals change mid-session (P0-4)
  const applyGoalsPreservingFindingEdits = (prevStakes, nextStakes) => {
    if (!state.auditPayload) return;
    if (prevStakes === nextStakes) {
      // Only audience/domain changed: keep 100% of existing findings, generated fixes, and staged/dismissed decisions intact!
      return;
    }
    state.savedGoalFindingCache = state.savedGoalFindingCache || new Map();
    for (const f of state.findings) {
      const cacheKey = `${f.unit}::${f.check}::${f.quote || ''}`;
      state.savedGoalFindingCache.set(cacheKey, {
        decision: f.decision,
        replacement: f.replacement,
        userEdited: f.userEdited,
        quotaPreCharged: f.quotaPreCharged,
        range: f.range ? { ...f.range } : null,
        quote: f.quote,
      });
    }
    buildFlattenedFindings(currentVersion()?.markdown || '', state.auditPayload);
    for (const f of state.findings) {
      const cacheKey = `${f.unit}::${f.check}::${f.quote || ''}`;
      const saved = state.savedGoalFindingCache.get(cacheKey);
      if (saved) {
        f.decision = saved.decision;
        if (saved.replacement !== undefined) f.replacement = saved.replacement;
        f.userEdited = Boolean(saved.userEdited);
        f.quotaPreCharged = Boolean(saved.quotaPreCharged);
        if (saved.range) f.range = { ...saved.range };
        if (saved.quote) f.quote = saved.quote;
      }
    }
  };

  // Grammarly-Inspired Pedagogical Goals & Audience Modal
  els.btnOpenGoals?.addEventListener('click', (e) => {
    if (els.selectGoalsAudience) {
      els.selectGoalsAudience.value = state.educatorGoals.learnerLevel || 'auto';
    }
    if (els.inputGoalsDomain) {
      els.inputGoalsDomain.value = state.educatorGoals.domain || '';
    }
    if (els.selectGoalsStakes) {
      els.selectGoalsStakes.value = state.educatorGoals.stakes || 'formative';
    }
    openModal(els.modalGoals, e.currentTarget);
  });
  els.btnCloseGoalsModal?.addEventListener('click', () => closeModal(els.modalGoals));
  els.modalGoals?.addEventListener('click', (e) => {
    if (e.target === els.modalGoals) closeModal(els.modalGoals);
  });
  els.btnResetGoals?.addEventListener('click', () => {
    const prevStakes = state.educatorGoals?.stakes || 'formative';
    state.educatorGoals = { learnerLevel: 'auto', domain: '', stakes: 'formative' };
    if (els.selectGoalsAudience) els.selectGoalsAudience.value = 'auto';
    if (els.inputGoalsDomain) els.inputGoalsDomain.value = '';
    if (els.selectGoalsStakes) els.selectGoalsStakes.value = 'formative';
    closeModal(els.modalGoals);
    applyGoalsPreservingFindingEdits(prevStakes, 'formative');
    recomputeDeterministicScore();
    renderAll();
    showToast('Reset Pedagogical Goals to Auto-Detect.', 'info');
  });
  els.btnSaveGoals?.addEventListener('click', () => {
    const prevStakes = state.educatorGoals?.stakes || 'formative';
    const nextStakes = els.selectGoalsStakes?.value || 'formative';
    state.educatorGoals = {
      learnerLevel: els.selectGoalsAudience?.value || 'auto',
      domain: els.inputGoalsDomain?.value?.trim() || '',
      stakes: nextStakes,
    };
    closeModal(els.modalGoals);
    applyGoalsPreservingFindingEdits(prevStakes, nextStakes);
    recomputeDeterministicScore();
    renderAll();
    showToast('Applied Pedagogical Goals — AI rewrites and readability checks calibrated.', 'success');
  });

  // Provider-Agnostic Pilot LLM Connection Modal + Backdrop Close
  els.selectRamProvider?.addEventListener('change', () => {
    const isOpenAi = els.selectRamProvider.value === 'openai_compatible';
    els.groupRamBaseUrl.hidden = !isOpenAi;
    els.inputRamModel.value = isOpenAi ? 'gpt-4.1-mini' : 'gemini-2.5-flash';
    els.inputRamKey.placeholder = isOpenAi
      ? 'Paste sk-... or provider key (held in JS tab RAM only)'
      : 'Paste Gemini AIza... key (held in JS tab RAM only — never saved to disk)';
  });

  els.btnConnectAi.addEventListener('click', (e) => {
    const st = getConnectionStatus();
    if (els.inputProxyUrl) {
      els.inputProxyUrl.value = st.proxyUrl || '';
    }
    if (els.selectRamProvider) {
      els.selectRamProvider.value = st.provider || 'gemini';
      els.groupRamBaseUrl.hidden = els.selectRamProvider.value !== 'openai_compatible';
    }
    openModal(els.modalConn, e.currentTarget);
  });
  els.btnCloseConnModal.addEventListener('click', () => closeModal(els.modalConn));
  els.modalConn.addEventListener('click', (e) => {
    if (e.target === els.modalConn) closeModal(els.modalConn);
  });
  els.btnSaveConn.addEventListener('click', () => {
    const proxyVal = els.inputProxyUrl ? els.inputProxyUrl.value.trim() : undefined;
    configureConnection({
      ...(typeof proxyVal === 'string' ? { proxyUrl: proxyVal } : {}),
      provider: els.selectRamProvider?.value || 'gemini',
      model: els.inputRamModel?.value || 'gemini-2.5-flash',
      baseUrl: els.inputRamBaseUrl?.value || '',
      sessionRamKey: els.inputRamKey.value,
    });
    els.inputRamKey.value = '';
    closeModal(els.modalConn);
    refreshConnectionBadge();
    renderAll();
    const st = getConnectionStatus();
    showToast(`Connection active: ${st.label}`, 'success');
  });
  els.btnClearCreds.addEventListener('click', () => {
    clearEphemeralCredentials();
    els.inputRamKey.value = '';
    refreshConnectionBadge();
    renderAll();
    showToast('Cleared personal API key from browser tab RAM.', 'info');
  });
  els.btnUseOfflineMode?.addEventListener('click', () => {
    clearEphemeralCredentials();
    configureConnection({ proxyUrl: '' });
    if (els.inputRamKey) els.inputRamKey.value = '';
    if (els.inputProxyUrl) els.inputProxyUrl.value = '';
    closeModal(els.modalConn);
    refreshConnectionBadge();
    renderAll();
    showToast('Switched to Offline Deterministic Rubric mode (0 network requests).', 'info');
  });
}

async function ingestUploadedFile(file) {
  try {
    const md = await extractMarkdownFromFile(file);
    const cleanTitle = file.name.replace(/\.[^.]+$/, '');
    const hasExplicitLessonMarkers =
      /\b(?:Learn\s+by\s+Doing|Did\s+I\s+Get\s+This|Submit\s+and\s+Compare|Worked\s+Example|Lesson\s+Page|Predict\s*\/\s*Decide|Video\s+Walkthrough)\b/i.test(
        md,
      ) ||
      /(?:^|\n)#{2,3}\s+(?:Section\s+\d|Part\s+\d+:\s+(?!Question)|Introduction\b|Overview\b|Concept\b|Background\b|Example\b|Walkthrough\b)/i.test(
        md,
      ) ||
      /\|\s*CustomElement\s*\|\s*YouTube\b/i.test(md);
    const hasInlineActivitySubheading =
      /(?:^|\n)#{2,4}\s*[^\n]*\b(?:Check\s+Your\s+Understanding|Quick\s+Check|Knowledge\s+Check|Practice\s+Activity|Self[- ]Check)\b/i.test(
        md,
      ) && !/(?:^|\n)#{2,4}\s*Q(?:uestion)?\s*1\b/i.test(md);
    const hasLessonPractice = hasExplicitLessonMarkers || hasInlineActivitySubheading;
    const hasModuleCheckpointQuiz =
      /\n#{1,4}\s*[^\n]*\b(?:Checkpoint\s+(?:Quiz|Assessment|Questions)|Module\s+\d*\s*(?:Checkpoint|Quiz|Assessment|Exam|Post-Test)|End-of-Module\s+(?:Graded\s+)?(?:Quiz|Assessment|Exam)|Summative\s+(?:Quiz|Assessment|Exam|Check)|Graded\s+(?:Quiz|Assessment|Checkpoint|Exam)|(?:Final|Proctored|Licensing|Credentialing|Mastery)\s+(?:Exam|Quiz|Assessment|Check)|Post-(?:Assessment|Test|Quiz)|Quiz\s+Questions)\b/i.test(
        md,
      );
    const bulletlessChoiceLines = (
      md.match(/^\s*(?:\([A-Ea-e]\)|[A-Ea-e][.:)])\s+\S+/gm) || []
    ).length;
    const titleAndFirstLine = `${cleanTitle}\n${md.trim().split('\n')[0] || ''}`;
    const hasQuizTitleWithNumberedItems =
      /\b(?:Quiz|Knowledge\s+Check|Practice|Worksheet|Assessment|Exam|Test|Exit\s+Ticket)\b/i.test(
        titleAndFirstLine,
      ) &&
      !/\b(?:Learning\s+Objectives?|Course\s+Objectives?|Module\s+Objectives?|Learning\s+Goals?)\b/i.test(
        titleAndFirstLine,
      ) &&
      /(?:^|\n)\d+[.)]\s+\S/.test(md);
    const looksLikeFullModule =
      (hasLessonPractice && hasModuleCheckpointQuiz) || /\bFull\s+Module\b/i.test(md);
    const looksLikeLesson = !looksLikeFullModule && hasLessonPractice;
    const looksLikeQuiz =
      !looksLikeFullModule &&
      !looksLikeLesson &&
      (/\b(?:Q(?:uestion)?\s*1|Quiz|Knowledge\s+Check|Exit\s+Ticket|Select\s+all\s+that\s+apply|Check\s+All\s+That\s+Apply|Scoring\s+Rubric|Drag\s+and\s+drop|True\s*(?:\/|\s+or\s+)\s*False)\b/i.test(
        md,
      ) ||
        hasQuizTitleWithNumberedItems ||
        /\|\s*CustomElement\s*\|\s*(?:MCQ|CATA|Dropdown|Matching|Notebook|Ordering|Input)\b/i.test(
          md,
        ) ||
        /(?:^|\n)#{2,4}\s*(?:Item|Problem|Prompt|Exercise)\s*\d+\b/i.test(md) ||
        /^\s*(?:Correct\s+)?Answer(?:\s+Key)?\s*:\s*\S+/im.test(md) ||
        /_{3,}|[☐☑☒]/.test(md) ||
        bulletlessChoiceLines >= 2 ||
        /^\s*[-*•]?\s*(?:\[[xX ]\]\s+|[☐☑☒]\s+|[A-Ea-e][.:)])/m.test(md));

    state.track = looksLikeFullModule
      ? 'full_module'
      : looksLikeLesson
        ? 'lesson_activity'
        : looksLikeQuiz
          ? 'assessment_quiz'
          : 'objectives_only';
    state.versions = [
      {
        id: 'v1',
        label: 'v1 · Uploaded File',
        title: cleanTitle,
        markdown: md,
        linkedLoMarkdown: '',
      },
    ];
    state.currentVersionIdx = 0;
    resetAuditStateForNewDoc();
    renderAll();
    showToast(
      `Imported "${file.name}" into ${getTrackDisplayName(state.track)}. Click Run AI Audit when ready.`,
      'success',
    );
  } catch (err) {
    showToast(`Upload Error: ${err.message || err}`, 'error');
  }
}

function refreshConnectionBadge() {
  const st = getConnectionStatus();
  els.btnConnectAi.dataset.mode = st.mode;
  els.connStatusLabel.textContent = st.label;
}

let busyInterval = null;

function setBusy(busy, label = 'Run AI Audit') {
  state.isBusy = busy;
  els.btnRunAudit.disabled = busy;
  els.btnRunAudit.setAttribute('aria-busy', String(busy));
  if (els.btnRunAuditLabel) {
    els.btnRunAuditLabel.textContent = busy ? label : 'Run AI Audit';
  }

  if (busyInterval) {
    clearInterval(busyInterval);
    busyInterval = null;
  }

  if (els.auditProgressCard) {
    els.auditProgressCard.hidden = !busy;
    if (busy) {
      const startedAt = Date.now();
      els.auditProgressTitle.textContent = label;
      els.auditProgressElapsed.textContent = '0.0s';
      els.auditProgressStep.textContent =
        'Step 1/2 · Checking target LOs, solving items & evaluating rubric criteria...';

      busyInterval = setInterval(() => {
        const sec = ((Date.now() - startedAt) / 1000).toFixed(1);
        els.auditProgressElapsed.textContent = `${sec}s`;
        if (Number(sec) >= 5.5) {
          els.auditProgressStep.textContent =
            'Step 2/2 · Anchoring verbatim document quotes & preparing repair suggestions...';
        }
      }, 100);
    }
  }
}

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

init();
