// AUTO-GENERATED FROM src/lib/le-scoring/scorer.ts via scripts/sync-browser-scorer.mjs
// Do not edit by hand — run `npm run sync:web` after modifying scorer.ts.

/**
 * Deterministic scoring, 4-way LO unit segmentation, Missing-LO pre-gate,
 * Track 2 7-format 1/N assessment & learner-feedback engine, Track 3
 * (lesson_activity) instructional accuracy / Doer-Effect practice / multimedia
 * & accessibility engine, Track 4 (full_module) triadic Backward-Design +
 * non-mandatory checkpoint renormalization engine, unscored Design Goals
 * (DG-01..04 per Yue Dev Decisions D9), dual unverified denominator modes +
 * completeness telemetry (D6/D7), Export Fix Brief formatter, KLI Knowledge
 * Component scope check, OLI Tokamak / Torus 3F+3S / DataShop KC–LO Q-Matrix
 * helpers, and Prior Knowledge Audit + 3-path Gap Resolution engine for the
 * Learning Engineer (LE) Agent (v0.8.0).
 *
 * Implements ADR-0008, ADR-0009, ADR-0010, ADR-0011, ADR-0012, ADR-0013, and
 * docs/rubric/rubric-v0.3.json while preserving ADR-0001..0004.
 */

                     
                     
                     
                     
                  

                                                                                       

                              
         
                
          
                  
                
              
                  

                           
            
                
                    
           
                 

                                                              

export const MAX_PRIOR_KNOWLEDGE_ITEMS = 10;

                                     
                
                     
                           
                               
 

                                  
             
                       
                    
                      
                   
                    
                
                    
                    
                    
                          
                                
 

                            
                
                        
                                                                   
                                     
                                        
                    
                            
                                 
                  
    
                                            
 

                             
                         
                 
                                                                   
                                                                     
                     
                                   
                                       
    
                    
                      
                                
                                                  
                                         
                                          
    
                                                                  
                                     
                            
 

                               
                
                        
                 
                 
                       
                
                    
                           
                           
                             
                    
 

                                   
               
                
                            
 

                                          
             
                                       
                                   
     
                                                                         
                                                          
     
                                      
                
                            
 

// --- 1. Question Format Normalization (inc. OLI LBD_TAF / MTF Routing) ---

const FORMAT_ALIAS_MAP                                   = {
  mcq: 'mcq',
  multiple_choice: 'mcq',
  multiple_choice_question: 'mcq',
  multiple_choice_single_select: 'mcq',
  single_select: 'mcq',
  single_choice: 'mcq',
  lbd_mcq: 'mcq',
  digt_mcq: 'mcq',
  true_false: 'mcq',
  true_or_false: 'mcq',
  t_f: 'mcq',
  tf: 'mcq',
  open_ended: 'open_ended',
  open_response: 'open_ended',
  short_answer: 'open_ended',
  free_response: 'open_ended',
  written_response: 'open_ended',
  long_answer: 'open_ended',
  essay: 'open_ended',
  paragraph: 'open_ended',
  constructed_response: 'open_ended',
  case_analysis: 'open_ended',
  notebook: 'open_ended',
  oli_notebook: 'open_ended',
  cata: 'cata',
  sata: 'cata',
  multiple_select: 'cata',
  multi_select: 'cata',
  select_all: 'cata',
  select_all_that_apply: 'cata',
  check_all_that_apply: 'cata',
  numeric_math: 'numeric_math',
  numeric: 'numeric_math',
  numeric_input: 'numeric_math',
  numeric_response: 'numeric_math',
  calculation: 'numeric_math',
  quantitative: 'numeric_math',
  number: 'numeric_math',
  numbers: 'numeric_math',
  math: 'numeric_math',
  symbolic_math: 'numeric_math',
  formula: 'numeric_math',
  short_text: 'short_text',
  input: 'short_text',
  oli_input: 'short_text',
  short_input: 'short_text',
  text_input: 'short_text',
  fill_in_the_blank: 'short_text',
  fill_in_the_blanks: 'short_text',
  fill_in_blank: 'short_text',
  fill_in_blanks: 'short_text',
  fitb: 'short_text',
  cloze: 'short_text',
  completion: 'short_text',
  cloze_text: 'short_text',
  text_entry: 'short_text',
  ordering: 'ordering',
  sequencing: 'ordering',
  sequence: 'ordering',
  ranking: 'ordering',
  rank_order: 'ordering',
  drag_and_drop: 'ordering',
  put_in_order: 'ordering',
  parsons: 'ordering',
  multi_input: 'multi_input',
  multi_part: 'multi_input',
  dropdown: 'multi_input',
  oli_dropdown: 'multi_input',
  dropdown_cloze: 'multi_input',
  matching: 'multi_input',
  matching_pairs: 'multi_input',
  oli_matching: 'multi_input',
  fill_in_table: 'multi_input',
  mtf: 'multi_input',
  multiple_true_false: 'multi_input',
  true_false_matrix: 'multi_input',
  lbd_taf: 'multi_input',
  digt_taf: 'multi_input',
  yes_no_matrix: 'multi_input',
  two_tier: 'multi_input',
  matrix: 'multi_input',
};

export function normalizeQuestionFormat(rawFormat        )                   {
  const normalizedKey = String(rawFormat || '')
    .trim()
    .toLowerCase()
    .replace(/[\s\-/()–—·]+/g, '_')
    .replace(/^_+|_+$/g, '');
  const mapped = FORMAT_ALIAS_MAP[normalizedKey];
  if (!mapped) {
    throw new Error(`Unsupported question format: "${rawFormat}"`);
  }
  return mapped;
}

// --- 2. Missing-LO Pre-Review Gate (0 LLM Credits) ---

                                     
                 
                      
                                  
                                     
                                
 

                                      
                         
                                                                       
                  
                                                                                               
                   
 

const LO_HEADING_OR_LABEL_REGEX =
  /(?:^|\n)\s*(?:#{1,6}\s*\*{0,2}[^\n]*\b(?:learning\s+objectives?|objectives?|learning\s+goals?|intended\s+capabilit(?:y|ies)|target\s+skills?)\b|\*{0,2}(?:learning\s+objectives?|learning\s+goals?|module\s+objectives?|lesson\s+objectives?|target\s+objectives?)\*{0,2}\s*[:\n]|(?:\|\s*\*{0,2}(?:Learning\s+Objectives?|LO)\*{0,2}\s*\|)|(?:[-*•]|\d+[.)])?\s*\*{0,2}(?:LO[-_\s]?\d+|Objective\s+\d+)\*{0,2}\s*(?:\([^)]*\))?\s*[:.\-])/i;

const ACTIONABLE_LINE_REGEX = /(?:^|\n)\s*(?:[-*•]|\d+[.)])\s+\S+/;

export function checkMissingLoGate(input                    )                      {
  const trimmed = input.docMarkdown.trim();

  if (input.track === 'objectives_only') {
    const hasObjectiveContent =
      trimmed.length > 0 &&
      (LO_HEADING_OR_LABEL_REGEX.test(trimmed) || ACTIONABLE_LINE_REGEX.test(trimmed));

    if (hasObjectiveContent) {
      return {
        readyToReview: true,
        loSource: 'inline',
        llmCallsMade: 0,
        promptActions: [],
      };
    }

    return {
      readyToReview: false,
      loSource: null,
      llmCallsMade: 0,
      promptActions: ['paste_inline_los', 'facilitator_draft_los'],
      message:
        'Add or draft at least one learning objective before running an Objectives review.',
    };
  }

  if (input.pinnedLoStatements && input.pinnedLoStatements.some((s) => s.trim().length > 0)) {
    return {
      readyToReview: true,
      loSource: 'pinned_header',
      llmCallsMade: 0,
      promptActions: [],
    };
  }

  if (
    input.linkedWorkspaceLoDocId &&
    input.linkedWorkspaceLoMarkdown &&
    input.linkedWorkspaceLoMarkdown.trim().length > 0
  ) {
    return {
      readyToReview: true,
      loSource: 'linked_workspace_doc',
      llmCallsMade: 0,
      promptActions: [],
    };
  }

  if (LO_HEADING_OR_LABEL_REGEX.test(trimmed)) {
    return {
      readyToReview: true,
      loSource: 'inline',
      llmCallsMade: 0,
      promptActions: [],
    };
  }

  return {
    readyToReview: false,
    loSource: null,
    llmCallsMade: 0,
    promptActions: ['pick_workspace_lo_doc', 'paste_inline_los', 'facilitator_draft_los'],
    message:
      'Add target learning objectives (link from Workspace, paste inline, or draft with Facilitator) before scoring.',
  };
}

// --- 2b. Pre-Audit Input Sufficiency & Artifact Validity Gate (0 LLM Credits) ---

                                        
        
               
                              
                             
                     

                                        
                 
                      
 

                                         
                      
                                         
                    
                               
                  
                           
                    
                   
                       
 

const HEADER_BOILERPLATE_STOPWORDS = new Set([
  'learning',
  'objective',
  'objectives',
  'goal',
  'goals',
  'module',
  'lesson',
  'unit',
  'course',
  'quiz',
  'assessment',
  'activity',
  'page',
  'section',
  'untitled',
  'doc',
  'document',
  'draft',
  'tbd',
  'todo',
  'placeholder',
  'title',
  'week',
]);

const TRACK1_CAPABILITY_SIGNAL_REGEX =
  /\b(?:LO[-_\s]*\d|objective|goal|competenc|outcome|skill|learners?|students?|participants?|able\s+to|upon\s+completion|by\s+the\s+end|understand|know|learn|appreciate|explain|analyze|analyse|identify|classify|compute|calculate|design|evaluate|compare|contrast|apply|describe|write|solve|interpret|diagnose|justify|construct|build|derive|implement|distinguish|formulate|assess|predict|demonstrate|define|summarize|critique|synthesize|model|select|verify|trace|debug|cover|teach|introduce)\b/i;

const TRACK2_QUESTION_SIGNAL_REGEX =
  /(?:\?|_{3,}|[☐☑☒]|\|\s*CustomElement\s*\|\s*(?:MCQ|Dropdown|CATA|Matching|Notebook)\b|(?:^|\n)\s*(?:#{1,6}\s*|\*{0,2})(?:Question|Item|Problem|Prompt|Scenario|Task|Exercise|Q)\s*\d+\b|(?:^|\n)\s*(?:[-*•]\s*)?(?:\[[xX ]\]\s*)?[A-Ea-e][.)]\s+\S|\b(?:select\s+one|choose\s+the|calculate|compute|justify|explain\s+why|classify|identify|construct|derive|write\s+a|evaluate|diagnose|true\s*(?:\/|\s+or\s+)\s*false|rubric|points?\b|answer\s*:)\b)/i;

export function checkInputSufficiencyGate(
  input                       ,
)                         {
  const raw = String(input.docMarkdown || '');
  const trimmed = raw.trim();

  // Strip Markdown formatting syntax to count real alphabetic words
  const plainText = trimmed
    .replace(/```[\s\S]*?```/g, (m) => m.replace(/```/g, ' '))
    .replace(/[#*>|`_~[\]()]/g, ' ');
  const alphaWords = plainText.match(/[A-Za-z]{2,}/g) || [];
  const wordCount = alphaWords.length;
  const substantiveWords = alphaWords.filter(
    (w) => !HEADER_BOILERPLATE_STOPWORDS.has(w.toLowerCase()),
  );
  const substantiveWordCount = substantiveWords.length;

  const minWordsByTrack                                                          = {
    objectives_only: { total: 5, substantive: 3 },
    assessment_quiz: { total: 10, substantive: 6 },
    lesson_activity: { total: 16, substantive: 10 },
    full_module: { total: 24, substantive: 15 },
  };

  // Detect if user pasted ONLY Learning Objectives onto Track 2, 3, or 4 before rejecting purely for length
  const lines = trimmed.split('\n');
  const nonLoLines = lines.filter((line) => {
    const t = line.trim();
    if (!t) return false;
    if (/^#{1,6}\s*\*{0,2}[^\n]*\b(?:learning\s+objectives?|objectives?|learning\s+goals?)\b/i.test(t)) {
      return false;
    }
    if (/^\*{0,2}(?:learning\s+objectives?|learning\s+goals?)\*{0,2}\s*:?\s*$/i.test(t)) {
      return false;
    }
    if (/^(?:by\s+the\s+end\s+of|upon\s+completion\s+of)\b/i.test(t)) {
      return false;
    }
    if (/^(?:[-*•]|\d+[.)])?\s*\*{0,2}(?:LO[-_\s]?\d+|Objective\s+\d+|KC[-_\s]?\d+)/i.test(t)) {
      return false;
    }
    return true;
  });
  const nonLoAlphaWords = nonLoLines.join(' ').match(/[A-Za-z]{2,}/g) || [];

  if (
    input.track !== 'objectives_only' &&
    wordCount >= 6 &&
    LO_HEADING_OR_LABEL_REGEX.test(trimmed) &&
    nonLoAlphaWords.length < 10
  ) {
    return {
      sufficient: false,
      reasonCode: 'track_mismatch',
      wordCount,
      substantiveWordCount,
      llmCallsMade: 0,
      suggestedTrack: 'objectives_only',
      headline: 'Only Learning Objectives detected — no downstream content yet',
      message: `This draft contains Learning Objectives (${wordCount} words) without ${
        input.track === 'assessment_quiz'
          ? 'quiz questions'
          : input.track === 'lesson_activity'
            ? 'lesson explanations or activities'
            : 'module instruction or practice sections'
      } yet. Switch to Track 1 · Objectives to score these LOs now, or paste the rest of your material below.`,
      checklist: [
        'Switch to 1 · Objectives to audit your Learning Objectives immediately, OR',
        input.track === 'assessment_quiz'
          ? 'Add at least 1 assessment question with answer key/options or scoring rubric.'
          : 'Add your instructional explanation, worked example, and active-learning practice blocks.',
      ],
    };
  }

  // 1. Micro-stub / 1-word check ("lo", "module", "- module", "# Objectives\nTBD")
  const thresholds = minWordsByTrack[input.track];
  if (wordCount < thresholds.total || substantiveWordCount < thresholds.substantive) {
    const trackNeedMap                            = {
      objectives_only: [
        'At least 1 complete Learning Objective sentence stating what learners will be able to do (e.g., "- **LO1:** Classify experimental vs. observational designs...").',
        'Avoid 1-word placeholders ("lo", "module", "TBD") — single words have no inspectable verb, content target, or context.',
      ],
      assessment_quiz: [
        'At least 1 complete question stem or performance task prompt.',
        'Answer choices with a marked key (e.g., "*") or an open-ended scoring rubric.',
      ],
      lesson_activity: [
        'At least 1 instructional explanation or worked-example section.',
        'At least 1 embedded active-learning check (e.g., Learn by Doing / Predict-Explain prompt).',
      ],
      full_module: [
        'Module Learning Objectives (LO1, LO2...).',
        'Instructional explanation + worked example AND inline practice (plus optional checkpoint quiz).',
      ],
    };
    return {
      sufficient: false,
      reasonCode: 'too_short',
      wordCount,
      substantiveWordCount,
      llmCallsMade: 0,
      headline: 'Not enough learning-design content to score yet',
      message:
        wordCount === 0
          ? 'The editor is empty. Paste or upload your course draft (or insert a starter template) before running an audit — 0 API credits used.'
          : `Detected only ${wordCount} word${wordCount === 1 ? '' : 's'} ("${trimmed.slice(
              0,
              42,
            )}${trimmed.length > 42 ? '…' : ''}"). Unlike a spellchecker, a Learning Engineer audit cannot award a valid /100 design score to a single word or title stub — 0 API credits used.`,
      checklist: trackNeedMap[input.track],
    };
  }

  // 2. Gibberish, keyboard-mash, placeholder ("lorem ipsum"), or repetitive word spam ("module module module...")
  if (/\blorem\s+ipsum\b/i.test(plainText)) {
    return {
      sufficient: false,
      reasonCode: 'gibberish_or_placeholder',
      wordCount,
      substantiveWordCount,
      llmCallsMade: 0,
      headline: 'Placeholder ("Lorem ipsum") text cannot be scored',
      message:
        'Detected placeholder filler text rather than real instructional design material. Replace with your actual objectives, questions, or lesson draft — 0 API credits used.',
      checklist: [
        'Paste real course Learning Objectives, assessment items, or lesson sections.',
        'Or click "Insert Starter Template" below to start from a clean structured scaffold.',
      ],
    };
  }

  if (wordCount >= 8) {
    const uniqueLower = new Set(alphaWords.map((w) => w.toLowerCase()));
    if (uniqueLower.size / wordCount < 0.28) {
      return {
        sufficient: false,
        reasonCode: 'gibberish_or_placeholder',
        wordCount,
        substantiveWordCount,
        llmCallsMade: 0,
        headline: 'Repetitive filler text cannot be evaluated as learning design',
        message:
          'Detected repeated placeholder words rather than inspectable learning-engineering content — 0 API credits used.',
        checklist: [
          'Provide distinct Learning Objectives, assessment stems/options, or instructional explanations.',
        ],
      };
    }
  }

  const longMixedCaseWords = alphaWords.filter((w) => w.length >= 5 && w !== w.toUpperCase());
  if (longMixedCaseWords.length >= 3) {
    const vowelLessCount = longMixedCaseWords.filter((w) => !/[aeiouy]/i.test(w)).length;
    if (vowelLessCount / longMixedCaseWords.length >= 0.45) {
      return {
        sufficient: false,
        reasonCode: 'gibberish_or_placeholder',
        wordCount,
        substantiveWordCount,
        llmCallsMade: 0,
        headline: 'Unrecognizable keyboard/character sequence detected',
        message:
          'This text does not contain recognizable instructional prose, objectives, or assessment items — 0 API credits used.',
        checklist: [
          'Paste readable course objectives, assessment items, or lesson text in Markdown, .docx, or plain text.',
        ],
      };
    }
  }

  // 3. Track-specific structural sanity checks
  if (input.track === 'objectives_only') {
    const hasBulletOrNumberedLine = /(?:^|\n)\s*(?:[-*•]|\d+[.)])\s+[A-Za-z]/.test(trimmed);
    const hasCapabilitySignal = TRACK1_CAPABILITY_SIGNAL_REGEX.test(trimmed);
    if (!hasBulletOrNumberedLine && !hasCapabilitySignal) {
      return {
        sufficient: false,
        reasonCode: 'missing_track_structure',
        wordCount,
        substantiveWordCount,
        llmCallsMade: 0,
        headline: 'No recognizable Learning Objective statements found',
        message:
          'This text reads like casual or off-domain prose without any learner capability verbs, objective bullets, or goal statements — 0 API credits used.',
        checklist: [
          'Format objectives as bulleted capability statements (e.g., "- **LO1:** Diagnose heteroscedasticity in residual plots...").',
          'State what learners will be able to do rather than casual notes.',
        ],
      };
    }
  } else if (input.track === 'assessment_quiz') {
    const nonLoText = nonLoLines.join('\n');
    if (!TRACK2_QUESTION_SIGNAL_REGEX.test(nonLoText)) {
      return {
        sufficient: false,
        reasonCode: 'missing_track_structure',
        wordCount,
        substantiveWordCount,
        llmCallsMade: 0,
        headline: 'No assessment questions or task prompts detected',
        message:
          'An Assessment / Quiz audit requires at least one inspectable question stem, option set, or performance prompt (beyond instructions or cover text) — 0 API credits used.',
        checklist: [
          'Include at least 1 question stem (e.g., "### Question 1 ...") with options/key ("*") or an open-ended prompt + rubric.',
        ],
      };
    }
  } else {
    // Track 3 (lesson_activity) & Track 4 (full_module): ensure substantive non-LO body with structural/pedagogical cues
    const minNonLo = input.track === 'full_module' ? 18 : 12;
    const hasStructuralOrPedagogicalCue =
      /(?:^|\n)\s*(?:#{1,6}\s+\S|[-*•]\s+\S|\d+[.)]\s+\S)|\*\*[^*]+\*\*|\?|\b(?:example|step|practice|activity|explain|formula|table|figure|case|scenario|feedback|definition|principle|method|model|data)\b/i.test(
        nonLoLines.join('\n'),
      );
    if (nonLoAlphaWords.length < minNonLo || !hasStructuralOrPedagogicalCue) {
      return {
        sufficient: false,
        reasonCode: 'missing_track_structure',
        wordCount,
        substantiveWordCount,
        llmCallsMade: 0,
        headline:
          input.track === 'full_module'
            ? 'Incomplete Full Module — missing instructional & practice body'
            : 'Incomplete Lesson / Activity Page — missing teaching or activity content',
        message: `This draft does not yet contain enough structured instructional explanation or learner activity text (${nonLoAlphaWords.length} body words) to compute a meaningful /100 ${
          input.track === 'full_module' ? 'Full Module' : 'Lesson / Activity'
        } score — 0 API credits used.`,
        checklist:
          input.track === 'full_module'
            ? [
                'Include Module Learning Objectives, at least 1 instructional/worked-example section, and inline learner practice.',
                'Or switch to 1 · Objectives if you are still drafting your module goals.',
              ]
            : [
                'Include an instructional explanation or worked example plus at least 1 active-learning prompt.',
              ],
      };
    }
  }

  return {
    sufficient: true,
    reasonCode: 'ok',
    wordCount,
    substantiveWordCount,
    llmCallsMade: 0,
  };
}

// --- 3. Four-Way Objective Block Segmentation ---

                                
             
                     
               
                       

                                    
             
               
                    
                               
 

                                           
                            
                              
                                      
                                             
 

const AUTHOR_KC_PREFIX_REGEX = /^\s*(?:\*|_|\*\*)*\s*KC\s*\d+(?:[.\-]\d+)*\s*[:.)]/i;
const ORIENTATION_NOTE_REGEX =
  /^\s*(?:note|preview|mechanism\s+preview|background|context|overview)\b[^:]*:/i;
const REFRESHER_SCAFFOLD_LINE_REGEX =
  /^\s*(?:\*|_|\*\*)*\s*(?:Core\s+Idea|Worked\s+Micro-Example|Worked\s+Example|Self-Check|Quick\s+Bridge)\b[^:]*[:*]/i;

export function segmentObjectiveBlocks(blocks                     )                           {
  const parentIdsWithChildren = new Set        ();
  for (const b of blocks) {
    if (b.parentId) {
      parentIdsWithChildren.add(b.parentId);
    }
  }

  const scoredLeafLoIds           = [];
  const umbrellaHeaderIds           = [];
  const authorKcBlocks                      = [];
  const orientationNoteBlocks                      = [];

  for (const b of blocks) {
    if (REFRESHER_SCAFFOLD_LINE_REGEX.test(b.text)) {
      continue;
    }

    if (AUTHOR_KC_PREFIX_REGEX.test(b.text)) {
      authorKcBlocks.push(b);
      continue;
    }

    if (ORIENTATION_NOTE_REGEX.test(b.text)) {
      orientationNoteBlocks.push(b);
      continue;
    }

    if (b.hasChildObjectives || parentIdsWithChildren.has(b.id)) {
      umbrellaHeaderIds.push(b.id);
      continue;
    }

    scoredLeafLoIds.push(b.id);
  }

  return {
    scoredLeafLoIds,
    umbrellaHeaderIds,
    authorKcBlocks,
    orientationNoteBlocks,
  };
}

// --- 4. Unscored KLI Knowledge Component (KC) Scope Enhancement + PK Piping ---

                                 
               
                 
                    
                            
                                             
                            
                                          
 

                                                                                 

                                         
                 
                                     
                                           
                                      
                                    
                                 
                 
                   
                  
                        
                   
     
 

export function reconcileKliKcScope(
  candidates                  ,
  decisions                                                   ,
)                         {
  const confirmedInScope                   = [];
  const confirmedPrerequisites                   = [];
  const removedOutOfScope                   = [];
  const pendingProposed                   = [];
  const loScopeTrimSuggestions                                                   = [];

  for (const kc of candidates) {
    const choice                        = decisions[kc.kcId] ?? 'in_scope';

    if (choice === 'in_scope') {
      confirmedInScope.push(kc);
    } else if (choice === 'prerequisite') {
      confirmedPrerequisites.push(kc);
    } else if (choice === 'out_of_scope') {
      removedOutOfScope.push(kc);
      if (kc.impliedByLoQuote && kc.suggestedTrimmedLoIfOutOfScope) {
        loScopeTrimSuggestions.push({
          kcId: kc.kcId,
          loUnit: kc.loUnit,
          quote: kc.impliedByLoQuote,
          replacement: kc.suggestedTrimmedLoIfOutOfScope,
          reason: `You marked "${kc.statement}" as out of scope; trimming this phrasing prevents assessments and instruction from being judged against it.`,
        });
      }
    }
  }

  return {
    scoreImpact: 0,
    confirmedInScope,
    confirmedPrerequisites,
    removedOutOfScope,
    pendingProposed,
    loScopeTrimSuggestions,
  };
}

                                            
                                                
                                           
 

export function preparePriorKnowledgeSeedFromKcs(
  kcSummary                        ,
)                            {
  const seededPrerequisiteItems                       = kcSummary.confirmedPrerequisites.map(
    (kc) => ({
      pkId: `pk-from-${kc.kcId}`,
      statement: kc.statement,
      kliType: kc.kliType,
      requiredBy: [{ unit: kc.loUnit, quote: kc.impliedByLoQuote }],
      whyNeeded: 'Marked as an assumed prerequisite during KLI Knowledge Component review.',
    }),
  );

  const suppressedOutOfScopeStatements = kcSummary.removedOutOfScope.map((kc) => kc.statement);

  return {
    seededPrerequisiteItems,
    suppressedOutOfScopeStatements,
  };
}

// --- 5. Prior Knowledge Audit & 3-Path Gap Resolution (PK-1, Mixed-Cohort Aware) ---

                                     
               
                    
                            
                                                      
                    
 

                                                                                

                                    
                
          
                
               
               
              

                                      
     
                             
                                      
                          
                                      
                                                        
                               
     
     
                                 
                                      
                          
                                  
                                                        
                               
     
     
                             
                           
                             
                            
                                      
      

                                            
                                   
                                        
 

                                           
                       
                              
                                                                
 

export function markRemainingPrerequisitesHave(
  audit                          ,
)                                            {
  const updated                                            = {};
  for (const item of audit.items.slice(0, MAX_PRIOR_KNOWLEDGE_ITEMS)) {
    const existing = audit.triage[item.pkId];
    if (!existing || existing.decision === 'unreviewed') {
      updated[item.pkId] = { decision: 'have' };
    } else {
      updated[item.pkId] = existing;
    }
  }
  return updated;
}

                                                
                         
                                                     
                     
                                   
                       
                    
                         
                        
                        
                       
                           
                       
                          
                                 
                               
           
                                                                 
    
                                      
 

export function evaluatePriorKnowledgeAudit(
  audit                           ,
)                                {
  if (!audit || !audit.auditHasRun) {
    return {
      pkCheckEarned: false,
      status: 'not_audited',
      totalItems: 0,
      truncatedExcessItemCount: 0,
      clearedItems: 0,
      haveCount: 0,
      notNeededCount: 0,
      someLackCount: 0,
      mostLackCount: 0,
      missingCount: 0,
      resolvedGapCount: 0,
      openGapIds: [],
      unreviewedIds: [],
      triggersNewLoBaseline: false,
      recommendedPathByGap: {},
      gapFeedback: {},
    };
  }

  const cappedItems = audit.items.slice(0, MAX_PRIOR_KNOWLEDGE_ITEMS);
  const truncatedExcessItemCount = Math.max(0, audit.items.length - cappedItems.length);

  let haveCount = 0;
  let notNeededCount = 0;
  let someLackCount = 0;
  let mostLackCount = 0;
  let resolvedGapCount = 0;
  const openGapIds           = [];
  const unreviewedIds           = [];
  let triggersNewLoBaseline = false;
  const recommendedPathByGap                                                        = {};
  const gapFeedback                         = {};

  for (const item of cappedItems) {
    const entry = audit.triage[item.pkId];
    if (!entry || entry.decision === 'unreviewed') {
      unreviewedIds.push(item.pkId);
      continue;
    }

    if (entry.decision === 'have') {
      haveCount += 1;
      continue;
    }

    if (entry.decision === 'not_needed') {
      notNeededCount += 1;
      continue;
    }

    if (entry.decision === 'most_lack') {
      mostLackCount += 1;
      recommendedPathByGap[item.pkId] = 'promote_to_lo_or_inline_bridge';
    } else {
      someLackCount += 1;
      recommendedPathByGap[item.pkId] = 'ai_or_author_remediation';
    }

    const res = entry.resolution;
    if (!res) {
      openGapIds.push(item.pkId);
      gapFeedback[item.pkId] =
        entry.decision === 'most_lack'
          ? 'Most learners lack this: consider promoting to a Module LO (Path C) or adding a required inline refresher (Path A/B).'
          : 'Mixed cohort gap: consider generating a companion Prerequisite Refresher doc (Path A) or adding your own refresher + Recheck (Path B).';
      continue;
    }

    if (res.path === 'ai_remediation') {
      if (res.appliedVersionId && res.recheckStatus === 'meets') {
        resolvedGapCount += 1;
      } else {
        openGapIds.push(item.pkId);
        gapFeedback[item.pkId] = !res.appliedVersionId
          ? 'Preview and Apply the remediation draft first (either inline or as a companion Workspace doc).'
          : res.recheckFeedback || 'Run Recheck to verify the applied remediation covers this gap.';
      }
    } else if (res.path === 'author_remediation') {
      if (res.authorContentOrPlan.trim().length > 0 && res.recheckStatus === 'meets') {
        resolvedGapCount += 1;
      } else {
        openGapIds.push(item.pkId);
        gapFeedback[item.pkId] =
          res.recheckFeedback ||
          'Run Recheck so the LE Agent can verify your remediation content/plan addresses this gap.';
      }
    } else if (res.path === 'promoted_to_lo') {
      if (res.appliedVersionId && res.promotedLoText.trim().length > 0) {
        resolvedGapCount += 1;
        triggersNewLoBaseline = true;
      } else {
        openGapIds.push(item.pkId);
        gapFeedback[item.pkId] =
          'Confirm the diff preview and Apply to add this prerequisite as a Module LO.';
      }
    }
  }

  const missingCount = someLackCount + mostLackCount;
  const clearedItems = haveCount + notNeededCount + resolvedGapCount;
  const allCleared =
    unreviewedIds.length === 0 && openGapIds.length === 0 && clearedItems === cappedItems.length;

  return {
    pkCheckEarned: allCleared,
    status: allCleared ? 'verified' : 'in_progress',
    totalItems: cappedItems.length,
    truncatedExcessItemCount,
    clearedItems,
    haveCount,
    notNeededCount,
    someLackCount,
    mostLackCount,
    missingCount,
    resolvedGapCount,
    openGapIds,
    unreviewedIds,
    triggersNewLoBaseline,
    recommendedPathByGap,
    gapFeedback,
  };
}

// --- 6. Diff / Placement Helpers for Remediation & Promote-to-LO (ADR-0003) ---

                                           
                                  
                                  
                                     
                           
                           
                             
                            
    
 

export function buildRemediationPlacementPreview(params   
                                  
                          
                             
                              
 )                           {
  const cleanSection = `## Prerequisite Refresher\n\n${params.remediationMarkdown.trim()}`;
  const joinSectionBeforeAfter = (afterText        ) =>
    /^---+(?:\s*$|\n)/.test(afterText)
      ? `${cleanSection}\n\n${afterText}`
      : `${cleanSection}\n\n---\n\n${afterText}`;
  if (params.placement === 'inline_section') {
    const doc = String(params.currentDocMarkdown || '');
    const loSectionRe =
      /(?:^|\n)#{1,4}\s*[^\n]*\b(?:Learning\s+Objectives?|Objectives?|Target\s+LOs?)\b[^\n]*\n[\s\S]*?(?=\n#{1,3}\s+|\n\s*\|\s*CustomElement\s*\||\n---+\s*\n|$)/i;
    const loMatch = loSectionRe.exec(doc);
    let updatedCurrentDocMarkdown        ;
    if (loMatch && loMatch.index !== undefined) {
      const insertPos = loMatch.index + loMatch[0].length;
      const before = doc.slice(0, insertPos).trimEnd();
      const after = doc.slice(insertPos).trimStart();
      updatedCurrentDocMarkdown = after
        ? `${before}\n\n${joinSectionBeforeAfter(after)}`
        : `${before}\n\n${cleanSection}\n`;
    } else {
      const h1Match = /^\s*#\s+[^\n]+\n*/.exec(doc);
      if (h1Match) {
        const before = h1Match[0].trimEnd();
        const after = doc.slice(h1Match[0].length).trimStart();
        updatedCurrentDocMarkdown = after
          ? `${before}\n\n${joinSectionBeforeAfter(after)}`
          : `${before}\n\n${cleanSection}\n`;
      } else {
        const trimmedDoc = doc.trimStart();
        updatedCurrentDocMarkdown = trimmedDoc
          ? joinSectionBeforeAfter(trimmedDoc)
          : `${cleanSection}\n`;
      }
    }
    return {
      placement: 'inline_section',
      requiresApplyConfirmation: true,
      updatedCurrentDocMarkdown,
    };
  }
  return {
    placement: 'companion_workspace_doc',
    requiresApplyConfirmation: true,
    companionWorkspaceDoc: {
      suggestedTitle: `${params.currentDocTitle} — Prerequisite Refresher`,
      track: 'lesson_activity',
      markdownContent: `# ${params.currentDocTitle} — Prerequisite Refresher\n\n${params.remediationMarkdown.trim()}\n`,
    },
  };
}

                                           
                                  
                         
                        
                         
                                                      
 

export function buildPromotePrerequisiteToLoPreview(params   
                        
                  
                              
 )                           {
  const cleanStmt = params.proposedLoStatement.trim();
  const normalizedStmt = /[.!?]$/.test(cleanStmt) ? cleanStmt : `${cleanStmt}.`;
  const promotedLoLine = `- **${params.newLoId}:** ${normalizedStmt}`;
  const doc = String(params.loDocMarkdown || '');
  const headingMatch = doc.match(
    /(^|\n)(#{1,4}\s*[^\n]*\b(?:Learning\s+Objectives?|Objectives?|Target\s+LOs?|Learning\s+Goals?)\b[^\n]*\n+(?:(?:By\s+the\s+end\s+of|Upon\s+completion\s+of)[^\n]*\n+)?)/i,
  );

  let afterMarkdown        ;
  if (headingMatch && headingMatch.index !== undefined) {
    const insertAt = headingMatch.index + headingMatch[0].length;
    afterMarkdown =
      doc.slice(0, insertAt) +
      `${promotedLoLine}\n` +
      doc.slice(insertAt);
  } else {
    const h1Match = /^\s*#\s+[^\n]+\n*/.exec(doc);
    if (h1Match) {
      const before = h1Match[0].trimEnd();
      const after = doc.slice(h1Match[0].length).trimStart();
      afterMarkdown = after
        ? `${before}\n\n## Learning Objectives\n\n${promotedLoLine}\n\n${after}`
        : `${before}\n\n## Learning Objectives\n\n${promotedLoLine}\n`;
    } else {
      afterMarkdown = `## Learning Objectives\n\n${promotedLoLine}\n\n${doc}`;
    }
  }

  return {
    requiresApplyConfirmation: true,
    beforeMarkdown: params.loDocMarkdown,
    afterMarkdown,
    promotedLoLine,
    newBaselineReason: 'promoted_prior_knowledge_to_lo',
  };
}

// --- 7. Deterministic Track /100 Score Computation (v0.3.0: 1/N Equal Question Distribution) ---

                                      
                  
                    
                
                                                                        
                          
                       
                          
                       
                               
                          
                             
                           
 

                                         
                     
                           
                                   
                              
                           
                               
                            
                                  
                               
                                   
                                
 

                               
               
                  
                 
                 
 

                                      
                        
                           
                                
 

                                   
                 
                        
                                               
                     
                       
                              
                                 
                                     
                                        
                 
                                                                            
                                         
                                              
                                               
                                
                                    
                                                          
                                  
 

const DEFAULT_QUESTION_FORMATS                                               = {
  mcq: {
    label: 'Multiple-Choice (Single-Select)',
    item_check_ids: [
      'IWF-01', 'IWF-02', 'IWF-03', 'IWF-04', 'IWF-05', 'IWF-06', 'IWF-07',
      'IWF-08', 'IWF-09', 'IWF-10', 'IWF-11', 'IWF-12', 'IWF-13', 'IWF-14',
      'IWF-15', 'IWF-16', 'IWF-17', 'IWF-18', 'IWF-19',
    ],
    feedback_check_ids: ['FB-M1', 'FB-M2', 'FB-M3', 'FB-M4'],
  },
  open_ended: {
    label: 'Open-Ended',
    item_check_ids: [
      'OE-01', 'OE-02', 'OE-03', 'OE-04', 'OE-05', 'OE-06',
      'OE-07', 'OE-08', 'OE-09', 'OE-10', 'OE-11',
    ],
    feedback_check_ids: ['FB-O1', 'FB-O2', 'FB-O3', 'FB-O4'],
  },
  cata: {
    label: 'Check All That Apply',
    item_check_ids: [
      'CATA-01', 'CATA-02', 'CATA-03', 'CATA-04',
      'IWF-01', 'IWF-02', 'IWF-04', 'IWF-05', 'IWF-06', 'IWF-10',
      'IWF-11', 'IWF-12', 'IWF-13', 'IWF-15', 'IWF-17', 'IWF-19',
    ],
    feedback_check_ids: ['FB-C1', 'FB-C2'],
  },
  numeric_math: {
    label: 'Numeric & Symbolic Math',
    item_check_ids: ['NUM-01', 'NUM-02', 'NUM-03', 'NUM-04', 'NUM-05'],
    feedback_check_ids: ['FB-N1', 'FB-N2', 'FB-N3'],
  },
  short_text: {
    label: 'Auto-Graded Short-Text / FITB',
    item_check_ids: ['TXT-01', 'TXT-02', 'TXT-03', 'TXT-04', 'TXT-05'],
    feedback_check_ids: ['FB-T1', 'FB-T2', 'FB-T3'],
  },
  ordering: {
    label: 'Ordering / Sequencing & Parsons',
    item_check_ids: ['ORD-01', 'ORD-02', 'ORD-03', 'ORD-04', 'ORD-05'],
    feedback_check_ids: ['FB-R1', 'FB-R2', 'FB-R3'],
  },
  multi_input: {
    label: 'Multi-Input / Dropdown Cloze / MTF Matrix',
    item_check_ids: ['MI-01', 'MI-02', 'MI-03', 'MI-04'],
    feedback_check_ids: ['FB-I1', 'FB-I2'],
  },
};

export function computeTrackScore(params   
                     
                 
                              
                                                            
                                  
     
                                                                                           
                                                                                  
     
                                        
     
                                                                          
                                                                           
                                                                            
                                                                           
     
                                                
     
                                                                                    
                                                                
     
                                          
     
                                                                                 
                                                                                   
                                                                     
     
                                  
     
                                                                             
                                                                            
                                                                                 
                                                                              
                                                                    
     
                                     
                                                 
 )                   {
  const trackSpec = params.rubric.tracks[params.track];
  if (!trackSpec) {
    throw new Error(`Unknown track: ${params.track}`);
  }

  const unverifiedScoringMode                        =
    params.unverifiedScoringMode ?? 'zero_in_denominator';
  const excludeUnverified = unverifiedScoringMode === 'exclude_from_denominator';

  const useProportionalCredit =
    (params.rubric.credit_rule?.document_checks ?? 'proportional_unit_credit') ===
    'proportional_unit_credit';

  const formatSpecs = params.rubric.question_formats ?? DEFAULT_QUESTION_FORMATS;

  const checkById = new Map                         ();
  for (const chk of params.rubric.checks) {
    checkById.set(chk.id, chk);
    for (const alias of chk.alias_ids ?? []) {
      checkById.set(alias, chk);
    }
  }

  const advisoryNotes                 = [];
  const unitJudgments = new Map                                    ();

  const registerUnitResult = (unitId        , metList          , findingsList                 ) => {
    if (!unitJudgments.has(unitId)) {
      unitJudgments.set(unitId, new Map());
    }
    const perCheck = unitJudgments.get(unitId) ;
    const explicitMetIds = new Set        ();

    for (const metId of metList ?? []) {
      const canonical = checkById.get(metId);
      if (!canonical) {
        throw new Error(`Unknown check ID "${metId}" on unit "${unitId}"`);
      }
      if (perCheck.has(canonical.id)) {
        throw new Error(`Duplicate judgment for check "${canonical.id}" on unit "${unitId}"`);
      }
      explicitMetIds.add(canonical.id);
      perCheck.set(canonical.id, 'meets');
    }

    const rankSeverity = (st               )         =>
      st === 'unverified' ? 3 : st === 'revise' ? 2 : st === 'not_applicable' ? 1 : 0;

    for (const f of findingsList ?? []) {
      const canonical = checkById.get(f.check);
      if (!canonical) {
        throw new Error(`Unknown check ID "${f.check}" in findings on unit "${unitId}"`);
      }
      if (explicitMetIds.has(canonical.id)) {
        throw new Error(
          `Conflicting/duplicate judgment for check "${canonical.id}" on unit "${unitId}"`,
        );
      }
      if (f.status === 'minor_risk') {
        advisoryNotes.push({
          unit: unitId,
          checkId: canonical.id,
          reason: f.reason,
          quote: f.quote,
        });
        if (!perCheck.has(canonical.id)) {
          perCheck.set(canonical.id, 'meets');
        }
      } else {
        const existing = perCheck.get(canonical.id);
        if (!existing || rankSeverity(f.status) > rankSeverity(existing)) {
          perCheck.set(canonical.id, f.status);
        }
      }
    }
  };

  for (const ur of params.unitResults) {
    registerUnitResult(ur.unit, ur.met, ur.findings);
  }

  // Build normalized question list (either explicit params.questions or synthesized from expectedUnitsByType)
  const normalizedQuestions         
               
                             
                                     
                                       
     = [];

  if (params.questions && params.questions.length > 0) {
    for (const q of params.questions) {
      const fmt = normalizeQuestionFormat(q.rawFormat);
      registerUnitResult(q.id, q.met, q.findings);
      normalizedQuestions.push({
        id: q.id,
        format: fmt,
        role: q.role,
        inheritedSubPartCheckIds: q.inheritedSubPartCheckIds ?? [],
      });
    }
  } else {
    const formatKeys                     = [
      'mcq',
      'open_ended',
      'cata',
      'numeric_math',
      'short_text',
      'ordering',
      'multi_input',
    ];
    for (const fk of formatKeys) {
      for (const qId of params.expectedUnitsByType[fk] ?? []) {
        normalizedQuestions.push({
          id: qId,
          format: fk,
          inheritedSubPartCheckIds: [],
        });
      }
    }
  }

  // Ensure expectedUnitsByType['question'] automatically includes normalizedQuestions if omitted
  const effectiveUnitsByType                                       = {
    ...params.expectedUnitsByType,
  };
  if (
    (!effectiveUnitsByType['question'] || effectiveUnitsByType['question'].length === 0) &&
    normalizedQuestions.length > 0
  ) {
    effectiveUnitsByType['question'] = normalizedQuestions.map((q) => q.id);
  }

  const pkEval = evaluatePriorKnowledgeAudit(params.priorKnowledgeAudit);
  const dimensionSubtotals                                                        = {};
  const checkBreakdowns                        = [];
  const questionBreakdownsMap = new Map                                ();
  for (const q of normalizedQuestions) {
    questionBreakdownsMap.set(q.id, {
      questionId: q.id,
      format: q.format,
      role: q.role,
      itemPointsAvailable: 0,
      itemPointsEarned: 0,
      itemChecksApplicable: 0,
      itemChecksMeeting: 0,
      feedbackPointsAvailable: 0,
      feedbackPointsEarned: 0,
      feedbackChecksApplicable: 0,
      feedbackChecksMeeting: 0,
    });
  }

  const missingExpectedBlocks           = [];
  const noSeparateModuleAssessment =
    params.track === 'full_module' &&
    normalizedQuestions.length === 0 &&
    (effectiveUnitsByType['assessment_set'] ?? []).length === 0 &&
    !params.omittedClaimedAssessment;

  const scoreStandardCheckGroup = (
    groupDimensionKey        ,
    budget        ,
    checks                   ,
  )                                        => {
    const rawEval = checks.map((chk) => {
      if (chk.unit_type === 'prior_knowledge_audit') {
        const total = pkEval.totalItems;
        return {
          chk,
          isPriorKnowledgeGate: true,
          applicable: 1,
          meeting: pkEval.pkCheckEarned ? 1 : 0,
          revising: pkEval.openGapIds.length > 0 ? 1 : 0,
          unverified: !pkEval.pkCheckEarned && pkEval.openGapIds.length === 0 ? 1 : 0,
          na: 0,
          remainingUnits:
            pkEval.openGapIds.length > 0
              ? pkEval.openGapIds
              : !pkEval.pkCheckEarned
                ? total > 0
                  ? pkEval.unreviewedIds
                  : ['prior_knowledge_audit']
                : [],
          allNa: false,
          noUnitsProvided: false,
        };
      }

      const units = effectiveUnitsByType[chk.unit_type] ?? [];
      if (units.length === 0) {
        return {
          chk,
          isPriorKnowledgeGate: false,
          applicable: 0,
          meeting: 0,
          revising: 0,
          unverified: 1,
          na: 0,
          remainingUnits: [`missing_${chk.unit_type}`],
          allNa: false,
          noUnitsProvided: true,
        };
      }

      let meeting = 0;
      let revising = 0;
      let unverified = 0;
      let na = 0;
      const remainingUnits           = [];

      const defaultTrackStatus                =
        chk.default_na_tracks?.includes(params.track) ||
        (chk.id === 'A5' && noSeparateModuleAssessment)
          ? 'not_applicable'
          : 'unverified';

      for (const u of units) {
        const st = unitJudgments.get(u)?.get(chk.id) ?? defaultTrackStatus;
        if (st === 'meets') {
          meeting += 1;
        } else if (st === 'not_applicable') {
          na += 1;
        } else if (st === 'revise') {
          revising += 1;
          remainingUnits.push(u);
        } else {
          unverified += 1;
          remainingUnits.push(u);
        }
      }

      const allNa = units.length > 0 && na === units.length;
      const applicable = excludeUnverified ? meeting + revising : units.length - na;
      const allUnverified = !allNa && units.length > 0 && applicable === 0 && unverified > 0;
      return {
        chk,
        isPriorKnowledgeGate: false,
        applicable,
        meeting,
        revising,
        unverified,
        na,
        remainingUnits,
        allNa,
        allUnverified,
        noUnitsProvided: false,
      };
    });

    const allUnitsMissing =
      rawEval.length > 0 && rawEval.every((r) => r.noUnitsProvided === true);
    if (allUnitsMissing) {
      missingExpectedBlocks.push(groupDimensionKey);
    }

    const applicableBaseSum = rawEval
      .filter((r) => !r.allNa && !(excludeUnverified && r.allUnverified))
      .reduce((acc, r) => acc + r.chk.base_points, 0);

    let groupEarned = 0;

    for (const r of rawEval) {
      if (r.allNa) {
        checkBreakdowns.push({
          checkId: r.chk.id,
          dimension: groupDimensionKey,
          label: r.chk.label,
          status: 'not_applicable',
          pointsAvailable: 0,
          pointsEarned: 0,
          unitsApplicable: 0,
          unitsMeeting: 0,
          unitsNeedingRevision: 0,
          unitsUnverified: 0,
          unitsNotApplicable: r.na,
          remainingUnits: [],
        });
        continue;
      }

      if ((excludeUnverified && r.allUnverified) || applicableBaseSum === 0) {
        checkBreakdowns.push({
          checkId: r.chk.id,
          dimension: groupDimensionKey,
          label: r.chk.label,
          status: r.revising > 0 ? 'needs_revision' : 'unverified',
          pointsAvailable: 0,
          pointsEarned: 0,
          unitsApplicable: r.applicable,
          unitsMeeting: r.meeting,
          unitsNeedingRevision: r.revising,
          unitsUnverified: r.unverified,
          unitsNotApplicable: r.na,
          remainingUnits: r.remainingUnits,
        });
        continue;
      }

      const pointsAvailable = (budget * r.chk.base_points) / applicableBaseSum;
      const isFullyEarned = r.applicable > 0 && r.meeting === r.applicable;

      let pointsEarned        ;
      if (r.isPriorKnowledgeGate || !useProportionalCredit) {
        pointsEarned = isFullyEarned ? pointsAvailable : 0;
      } else {
        pointsEarned = r.applicable > 0 ? pointsAvailable * (r.meeting / r.applicable) : 0;
      }

      groupEarned += pointsEarned;

      const status                                =
        isFullyEarned && r.unverified === 0
          ? 'earned'
          : r.revising > 0
            ? 'needs_revision'
            : r.unverified > 0 && !isFullyEarned
              ? 'unverified'
              : isFullyEarned
                ? 'earned'
                : 'unverified';

      checkBreakdowns.push({
        checkId: r.chk.id,
        dimension: groupDimensionKey,
        label: r.chk.label,
        status,
        pointsAvailable,
        pointsEarned,
        unitsApplicable: r.applicable,
        unitsMeeting: r.meeting,
        unitsNeedingRevision: r.revising,
        unitsUnverified: r.unverified,
        unitsNotApplicable: r.na,
        remainingUnits: r.remainingUnits,
      });
    }

    return {
      earned: groupEarned,
      available: allUnitsMissing ? budget : applicableBaseSum > 0 ? budget : 0,
    };
  };

  /**
   * Scores per-question checks with exact 1/N equal per-question distribution.
   */
  const scorePerQuestionPool = (
    poolDimensionKey        ,
    poolBudget        ,
    mode                     ,
  )                                        => {
    const N = normalizedQuestions.length;
    if (N === 0) {
      missingExpectedBlocks.push(poolDimensionKey);
      return { earned: 0, available: poolBudget };
    }

    // Track per-check rollup across all questions where that check was inspected
    const accumByCheck = new Map 
             
       
                             
                                
                             
                           
                        
                         
                           
                   
                                 
       
     ();

    const ensureCheckAccum = (chkId        ) => {
      const spec = checkById.get(chkId);
      if (!spec) {
        throw new Error(`Missing check specification for "${chkId}"`);
      }
      if (!accumByCheck.has(spec.id)) {
        accumByCheck.set(spec.id, {
          chk: spec,
          pointsAvailable: 0,
          pointsEarned: 0,
          applicable: 0,
          meeting: 0,
          revising: 0,
          unverified: 0,
          na: 0,
          remainingUnits: [],
        });
      }
      return accumByCheck.get(spec.id) ;
    };

    // First determine which questions have >= 1 applicable check in this pool
    const perQuestionActiveChecks         
                                              
                         
                              
       = [];

    for (const q of normalizedQuestions) {
      const fmtSpec = formatSpecs[q.format];
      const baseIds =
        mode === 'item'
          ? [...fmtSpec.item_check_ids, ...q.inheritedSubPartCheckIds]
          : [...fmtSpec.feedback_check_ids];
      const dedupedIds = Array.from(new Set(baseIds));

      const applicableIds           = [];
      for (const cid of dedupedIds) {
        const acc = ensureCheckAccum(cid);
        const st = unitJudgments.get(q.id)?.get(acc.chk.id) ?? 'unverified';
        if (st === 'not_applicable') {
          acc.na += 1;
        } else if (excludeUnverified && st === 'unverified') {
          acc.unverified += 1;
          acc.remainingUnits.push(q.id);
        } else {
          applicableIds.push(acc.chk.id);
        }
      }

      perQuestionActiveChecks.push({ q, checkIds: dedupedIds, applicableIds });
    }

    const activeQuestionCount = perQuestionActiveChecks.filter(
      (x) => x.applicableIds.length > 0,
    ).length;

    if (activeQuestionCount === 0) {
      for (const acc of accumByCheck.values()) {
        checkBreakdowns.push({
          checkId: acc.chk.id,
          dimension: poolDimensionKey,
          label: acc.chk.label,
          status: acc.unverified > 0 ? 'unverified' : 'not_applicable',
          pointsAvailable: 0,
          pointsEarned: 0,
          unitsApplicable: 0,
          unitsMeeting: 0,
          unitsNeedingRevision: 0,
          unitsUnverified: acc.unverified,
          unitsNotApplicable: acc.na,
          remainingUnits: acc.remainingUnits,
        });
      }
      return { earned: 0, available: 0 };
    }

    const perQuestionShare = poolBudget / activeQuestionCount;
    let totalPoolEarned = 0;

    for (const { q, applicableIds } of perQuestionActiveChecks) {
      const qBreakdown = questionBreakdownsMap.get(q.id) ;
      if (applicableIds.length === 0) {
        continue;
      }

      const sliceWeight = perQuestionShare / applicableIds.length;
      let qEarned = 0;
      let qMeeting = 0;

      for (const cid of applicableIds) {
        const acc = ensureCheckAccum(cid);
        const st = unitJudgments.get(q.id)?.get(cid) ?? 'unverified';
        acc.applicable += 1;
        acc.pointsAvailable += sliceWeight;

        if (st === 'meets') {
          acc.meeting += 1;
          qMeeting += 1;
          if (useProportionalCredit) {
            acc.pointsEarned += sliceWeight;
            qEarned += sliceWeight;
          }
        } else if (st === 'revise') {
          acc.revising += 1;
          acc.remainingUnits.push(q.id);
        } else {
          acc.unverified += 1;
          acc.remainingUnits.push(q.id);
        }
      }

      if (!useProportionalCredit && qMeeting === applicableIds.length) {
        qEarned = perQuestionShare;
      }

      totalPoolEarned += qEarned;

      if (mode === 'item') {
        qBreakdown.itemPointsAvailable = perQuestionShare;
        qBreakdown.itemPointsEarned = qEarned;
        qBreakdown.itemChecksApplicable = applicableIds.length;
        qBreakdown.itemChecksMeeting = qMeeting;
      } else {
        qBreakdown.feedbackPointsAvailable = perQuestionShare;
        qBreakdown.feedbackPointsEarned = qEarned;
        qBreakdown.feedbackChecksApplicable = applicableIds.length;
        qBreakdown.feedbackChecksMeeting = qMeeting;
      }
    }

    for (const acc of accumByCheck.values()) {
      if (acc.applicable === 0) {
        checkBreakdowns.push({
          checkId: acc.chk.id,
          dimension: poolDimensionKey,
          label: acc.chk.label,
          status: acc.unverified > 0 ? 'unverified' : 'not_applicable',
          pointsAvailable: 0,
          pointsEarned: 0,
          unitsApplicable: 0,
          unitsMeeting: 0,
          unitsNeedingRevision: 0,
          unitsUnverified: acc.unverified,
          unitsNotApplicable: acc.na,
          remainingUnits: acc.remainingUnits,
        });
        continue;
      }

      const isFullyEarned = acc.meeting === acc.applicable;
      const earnedPts = useProportionalCredit
        ? acc.pointsEarned
        : isFullyEarned
          ? acc.pointsAvailable
          : 0;

      const status                                = isFullyEarned
        ? 'earned'
        : acc.revising > 0
          ? 'needs_revision'
          : 'unverified';

      checkBreakdowns.push({
        checkId: acc.chk.id,
        dimension: poolDimensionKey,
        label: acc.chk.label,
        status,
        pointsAvailable: acc.pointsAvailable,
        pointsEarned: earnedPts,
        unitsApplicable: acc.applicable,
        unitsMeeting: acc.meeting,
        unitsNeedingRevision: acc.revising,
        unitsUnverified: acc.unverified,
        unitsNotApplicable: acc.na,
        remainingUnits: acc.remainingUnits,
      });
    }

    return { earned: totalPoolEarned, available: poolBudget };
  };

  // First pass: score each configured dimension
  for (const [dimKey, budget] of Object.entries(trackSpec.dimension_budgets)) {
    if (
      noSeparateModuleAssessment &&
      (dimKey === 'assessment_shared' ||
        dimKey === 'assessment_format' ||
        dimKey === 'assessment_feedback')
    ) {
      if (dimKey === 'assessment_shared') {
        const sharedChecks = params.rubric.checks.filter((c) => c.dimension === 'assessment_shared');
        for (const sc of sharedChecks) {
          checkBreakdowns.push({
            checkId: sc.id,
            dimension: 'assessment_shared',
            label: sc.label,
            status: 'not_applicable',
            pointsAvailable: 0,
            pointsEarned: 0,
            unitsApplicable: 0,
            unitsMeeting: 0,
            unitsNeedingRevision: 0,
            unitsUnverified: 0,
            unitsNotApplicable: 1,
            remainingUnits: [],
          });
        }
      } else if (dimKey === 'assessment_feedback') {
        const setFbChecks = params.rubric.checks.filter(
          (c) => c.dimension === 'assessment_feedback_set',
        );
        for (const sc of setFbChecks) {
          checkBreakdowns.push({
            checkId: sc.id,
            dimension: 'assessment_feedback',
            label: sc.label,
            status: 'not_applicable',
            pointsAvailable: 0,
            pointsEarned: 0,
            unitsApplicable: 0,
            unitsMeeting: 0,
            unitsNeedingRevision: 0,
            unitsUnverified: 0,
            unitsNotApplicable: 1,
            remainingUnits: [],
          });
        }
      }
      dimensionSubtotals[dimKey] = { earned: 0, available: 0 };
      continue;
    }

    if (dimKey === 'assessment_format') {
      const res = scorePerQuestionPool('assessment_format', budget, 'item');
      dimensionSubtotals['assessment_format'] = res;
      continue;
    }

    if (dimKey === 'assessment_feedback') {
      if (params.feedbackWithheldForSecureExam) {
        const setFbChecks = params.rubric.checks.filter(
          (c) => c.dimension === 'assessment_feedback_set',
        );
        for (const sc of setFbChecks) {
          checkBreakdowns.push({
            checkId: sc.id,
            dimension: 'assessment_feedback',
            label: sc.label,
            status: 'not_applicable',
            pointsAvailable: 0,
            pointsEarned: 0,
            unitsApplicable: 0,
            unitsMeeting: 0,
            unitsNeedingRevision: 0,
            unitsUnverified: 0,
            unitsNotApplicable: 1,
            remainingUnits: [],
          });
        }
        dimensionSubtotals['assessment_feedback'] = { earned: 0, available: 0 };
        continue;
      }

      const split = trackSpec.feedback_split ?? {
        set_level_share: 4 / 14,
        question_level_share: 10 / 14,
      };
      const setBudget = budget * split.set_level_share;
      const questionBudget = budget * split.question_level_share;

      const setFbChecks = params.rubric.checks.filter(
        (c) => c.dimension === 'assessment_feedback_set',
      );
      const setRes = scoreStandardCheckGroup('assessment_feedback', setBudget, setFbChecks);
      const qRes = scorePerQuestionPool('assessment_feedback', questionBudget, 'feedback');

      dimensionSubtotals['assessment_feedback'] = {
        earned: setRes.earned + qRes.earned,
        available: setRes.available + qRes.available,
      };
      continue;
    }

    if (dimKey === 'practice_feedback' && params.referenceOnlyResource) {
      const pfChecks = params.rubric.checks.filter((c) => c.dimension === 'practice_feedback');
      for (const pc of pfChecks) {
        checkBreakdowns.push({
          checkId: pc.id,
          dimension: 'practice_feedback',
          label: pc.label,
          status: 'not_applicable',
          pointsAvailable: 0,
          pointsEarned: 0,
          unitsApplicable: 0,
          unitsMeeting: 0,
          unitsNeedingRevision: 0,
          unitsUnverified: 0,
          unitsNotApplicable: 1,
          remainingUnits: [],
        });
      }
      dimensionSubtotals['practice_feedback'] = { earned: 0, available: 0 };
      continue;
    }

    const checksForDim = params.rubric.checks.filter((c) => c.dimension === dimKey);
    dimensionSubtotals[dimKey] = scoreStandardCheckGroup(dimKey, budget, checksForDim);
  }

  // Cross-dimension proportional renormalization if a conditional visible dimension (e.g., secure exam feedback or reference-only practice) is N/A
  const configuredVisibleTarget = Object.entries(trackSpec.dimension_budgets)
    .filter(([k]) => k !== 'prior_knowledge')
    .reduce((acc, [, v]) => acc + v, 0);

  const rawVisibleAvailable = Object.entries(dimensionSubtotals)
    .filter(([k]) => k !== 'prior_knowledge')
    .reduce((acc, [, sub]) => acc + sub.available, 0);

  if (
    rawVisibleAvailable > 0 &&
    Math.abs(rawVisibleAvailable - configuredVisibleTarget) > 1e-9 &&
    missingExpectedBlocks.length === 0
  ) {
    const scale = configuredVisibleTarget / rawVisibleAvailable;
    for (const [dimKey, sub] of Object.entries(dimensionSubtotals)) {
      if (dimKey !== 'prior_knowledge' && sub.available > 0) {
        sub.earned *= scale;
        sub.available *= scale;
      }
    }
    for (const cb of checkBreakdowns) {
      if (cb.dimension !== 'prior_knowledge' && cb.pointsAvailable > 0) {
        cb.pointsAvailable *= scale;
        cb.pointsEarned *= scale;
      }
    }
    for (const qb of questionBreakdownsMap.values()) {
      qb.itemPointsAvailable *= scale;
      qb.itemPointsEarned *= scale;
      qb.feedbackPointsAvailable *= scale;
      qb.feedbackPointsEarned *= scale;
    }
  }

  let exactScore = 0;
  let visiblePointsEarned = 0;
  let visiblePointsAvailable = 0;
  let priorKnowledgePointsEarned = 0;
  let priorKnowledgePointsAvailable = 0;

  for (const dimKey of Object.keys(trackSpec.dimension_budgets)) {
    const sub = dimensionSubtotals[dimKey] ?? { earned: 0, available: 0 };
    exactScore += sub.earned;
    if (dimKey === 'prior_knowledge') {
      priorKnowledgePointsEarned += sub.earned;
      priorKnowledgePointsAvailable += sub.available;
    } else {
      visiblePointsEarned += sub.earned;
      visiblePointsAvailable += sub.available;
    }
  }

  // Evaluate unscored upstream Design Goals (DG-01..04 per Yue Dev Decisions D9) with 0 /100 impact
  const designGoalChecks = params.rubric.checks.filter(
    (c) => c.dimension === 'design_goals' || c.unit_type === 'design_goal',
  );
  const inferredDgUnits = Array.from(unitJudgments.entries())
    .filter(([, m]) => Array.from(m.keys()).some((k) => /^DG-0[1-4]$/i.test(k)))
    .map(([uid]) => uid);
  const dgUnits = Array.from(
    new Set([...(effectiveUnitsByType['design_goal'] ?? []), ...inferredDgUnits]),
  );

  const designGoalBreakdowns                        = [];
  if (dgUnits.length > 0 && designGoalChecks.length > 0) {
    for (const dgChk of designGoalChecks) {
      let meeting = 0;
      let revising = 0;
      let unverified = 0;
      let na = 0;
      const remainingUnits           = [];
      for (const u of dgUnits) {
        const st = unitJudgments.get(u)?.get(dgChk.id) ?? 'unverified';
        if (st === 'meets') meeting += 1;
        else if (st === 'not_applicable') na += 1;
        else if (st === 'revise') {
          revising += 1;
          remainingUnits.push(u);
        } else {
          unverified += 1;
          remainingUnits.push(u);
        }
      }
      const applicable = dgUnits.length - na;
      designGoalBreakdowns.push({
        checkId: dgChk.id,
        dimension: 'design_goals',
        label: dgChk.label,
        status:
          applicable === 0
            ? 'not_applicable'
            : meeting === applicable
              ? 'earned'
              : revising > 0
                ? 'needs_revision'
                : 'unverified',
        pointsAvailable: 0,
        pointsEarned: 0,
        unitsApplicable: applicable,
        unitsMeeting: meeting,
        unitsNeedingRevision: revising,
        unitsUnverified: unverified,
        unitsNotApplicable: na,
        remainingUnits,
      });
    }
  }

  let checksCounted = 0;
  let checksUnverified = 0;
  for (const cb of checkBreakdowns) {
    if (cb.dimension === 'prior_knowledge') continue;
    checksCounted += cb.unitsMeeting + cb.unitsNeedingRevision;
    checksUnverified += cb.unitsUnverified;
  }
  const dg04Breakdown = designGoalBreakdowns.find((d) => d.checkId === 'DG-04');
  const completeness                      = {
    checksCounted,
    checksUnverified,
    designGoalsUnlinked: dg04Breakdown ? dg04Breakdown.remainingUnits : [],
  };

  const s3Breakdown = checkBreakdowns.find((c) => c.checkId === 'S3');
  const s3GateSatisfied =
    !params.rubric.ready_threshold.require_defensible_s3_keys ||
    !s3Breakdown ||
    ((s3Breakdown.status === 'earned' || s3Breakdown.status === 'not_applicable') &&
      s3Breakdown.unitsNeedingRevision === 0 &&
      s3Breakdown.unitsUnverified === 0);

  const i1Breakdown = checkBreakdowns.find((c) => c.checkId === 'I1');
  const i1GateSatisfied =
    !params.rubric.ready_threshold.require_accurate_i1_content ||
    !i1Breakdown ||
    ((i1Breakdown.status === 'earned' || i1Breakdown.status === 'not_applicable') &&
      i1Breakdown.unitsNeedingRevision === 0 &&
      i1Breakdown.unitsUnverified === 0);

  const displayScore = Math.round(exactScore);
  const ready =
    displayScore >= params.rubric.ready_threshold.score_min &&
    (!params.rubric.ready_threshold.require_lo_context || params.loContextSatisfied) &&
    (!params.rubric.ready_threshold.require_zero_missing_expected_blocks ||
      missingExpectedBlocks.length === 0) &&
    s3GateSatisfied &&
    i1GateSatisfied;

  return {
    track: params.track,
    rubricVersion: params.rubric.rubric_version,
    unverifiedScoringMode,
    exactScore,
    displayScore,
    visiblePointsEarned,
    visiblePointsAvailable,
    priorKnowledgePointsEarned,
    priorKnowledgePointsAvailable,
    ready,
    dimensionSubtotals,
    checkBreakdowns,
    designGoalBreakdowns,
    questionBreakdowns: Array.from(questionBreakdownsMap.values()),
    advisoryNotes,
    completeness,
    priorKnowledgeEvaluation: pkEval,
    missingExpectedBlocks: Array.from(new Set(missingExpectedBlocks)),
  };
}

// --- 8. Exportable Fix Brief Formatter (Yue Dev Decisions User Actions & ADR-0012) ---

                                       
                
                 
                        
                      
                                                                                       
                    
                 
                 
                       
                            
                                                          
 

export function formatFixBriefMarkdown(params   
                   
                    
                     
                          
                                   
                            
                           
 )         {
  const {
    docTitle,
    versionId,
    trackLabel,
    score,
    findings,
    awaitingRecheck = false,
    scoredVersionId,
  } = params;
  const staleOrigin =
    scoredVersionId && scoredVersionId !== versionId ? scoredVersionId : 'prior audit snapshot';
  const lines           = [
    `# Learning Engineer Agent — Exported Fix Brief`,
    ``,
    `- **Document:** ${docTitle} (${versionId})`,
    `- **Track:** ${trackLabel} · Rubric v${score.rubricVersion}`,
    `- **Score${awaitingRecheck ? ` (Stale — from ${staleOrigin})` : ''}:** ${score.displayScore}/100 (${
      awaitingRecheck
        ? `Awaiting Recheck on ${versionId}`
        : score.ready
          ? 'Ready'
          : 'Revision / Verification Needed'
    }) · Visible ${score.visiblePointsEarned.toFixed(1)}/${score.visiblePointsAvailable.toFixed(0)} · PK-1 ${score.priorKnowledgePointsEarned.toFixed(0)}/${score.priorKnowledgePointsAvailable.toFixed(0)}`,
    `- **Completeness:** ${score.completeness.checksCounted} verified unit-checks · ${score.completeness.checksUnverified} unverified`,
    ...(awaitingRecheck
      ? [
          `- **Verification Notice:** Unverified draft — score above reflects **${staleOrigin}**. Click **"Recheck Current Version"** on **${versionId}** to verify your updated score and remaining findings.`,
        ]
      : []),
    ``,
  ];

  const earnedChecks = score.checkBreakdowns
    .filter((c) => c.status === 'earned' && c.dimension !== 'prior_knowledge')
    .map((c) => c.checkId);
  if (earnedChecks.length > 0) {
    lines.push(`## Verified Strengths (${earnedChecks.length} Checks Met)`);
    lines.push(`${earnedChecks.join(', ')}`, ``);
  }

  lines.push(`## Actionable Findings (${findings.length})`);
  lines.push(``);

  if (findings.length === 0) {
    lines.push(
      awaitingRecheck
        ? `No open findings are currently listed because **${versionId}** has not been rechecked yet. Click **"Recheck Current Version"** in the Studio to verify **${versionId}**.`
        : `No open revision or verification findings remain on this version.`,
    );
    return lines.join('\n') + '\n';
  }

  findings.forEach((f, idx) => {
    const baseBadge = f.isBlocker
      ? '[READY BLOCKER]'
      : f.status === 'unverified'
        ? '[UNVERIFIED — NOT YET]'
        : f.status === 'minor_risk'
          ? '[OPTIONAL / MINOR RISK]'
          : '[REVISION NEEDED]';
    const verifSuffix =
      f.verificationState === 'user_marked_resolved_unverified'
        ? ' · [USER MARKED RESOLVED — UNVERIFIED UNTIL RECHECK]'
        : f.verificationState === 'staged_unverified'
          ? ' · [STAGED — UNVERIFIED UNTIL SAVE & RECHECK]'
          : '';
    const patternSuffix =
      f.patternUnitIds && f.patternUnitIds.length > 1
        ? ` (Pattern across: ${f.patternUnitIds.join(', ')})`
        : '';
    lines.push(`### ${idx + 1}. ${f.title || f.check} ${baseBadge}${verifSuffix}`);
    lines.push(`- **Target Unit:** ${f.unitLabel}${patternSuffix}`);
    if (Array.isArray(f.linkedChecks) && f.linkedChecks.length > 0) {
      lines.push(
        `- **Also Resolves Linked Checks (+${f.linkedChecks.length}):** ${f.linkedChecks
          .map((lc) => `\`${lc.check}\`${lc.title ? ` (${lc.title})` : ''}`)
          .join(', ')}`,
      );
    }
    if (f.quote) {
      lines.push(`- **Anchored Quote:** \`${f.quote.replace(/\s+/g, ' ').trim()}\``);
    }
    lines.push(`- **Why It Matters & Revision Direction:** ${f.reason}`);
    if (f.replacement) {
      lines.push(`- **Optional Candidate Rewrite (Requires Author Approval):**`);
      lines.push('```markdown');
      lines.push(f.replacement.trim());
      lines.push('```');
    }
    lines.push(``);
  });

  return lines.join('\n');
}

// --- 9. CMU OLI Tokamak Table Parser, Torus 3F+3S Coverage & DataShop KC–LO Q-Matrix Exporter (ADR-0013) ---

                                        
             
                            
                                     
                                     
                 
               
                                                                   
                     
                          
                           
                       
                           
                             
     
                           
                             
                
                           
                                 
 

export function parseOliTokamakQuestions(docMarkdown        )                          {
  const lines = String(docMarkdown || '').split('\n');
  const out                          = [];
  let idx = 0;

  while (idx < lines.length) {
    const headerMatch = /^\s*\|\s*CustomElement\s*\|\s*([A-Za-z_]+)\s*\|\s*$/i.exec(lines[idx]);
    if (!headerMatch) {
      idx += 1;
      continue;
    }

    const elemType = headerMatch[1].trim();
    const tableLines           = [lines[idx]];
    idx += 1;
    while (idx < lines.length && /^\s*\|.*\|\s*$/.test(lines[idx])) {
      tableLines.push(lines[idx]);
      idx += 1;
    }

    if (/^(?:youtube|video|audio|image|webpage|iframe)$/i.test(elemType)) {
      continue;
    }

    const kv                         = {};
    const orderedPairs                          = [];
    for (let r = 1; r < tableLines.length; r++) {
      const row = tableLines[r].trim();
      if (/^\|\s*:?-+/.test(row)) continue;
      const cells = row
        .replace(/^\|/, '')
        .replace(/\|$/, '')
        .split('|')
        .map((c) => c.trim());
      if (cells.length >= 2) {
        const k = cells[0].replace(/\\_/g, '_');
        const v = cells.slice(1).join(' | ').trim();
        kv[k.toLowerCase()] = v;
        orderedPairs.push([k, v]);
      }
    }

    let mappedFormat                   = 'mcq';
    try {
      mappedFormat = normalizeQuestionFormat(elemType);
    } catch {
      mappedFormat = 'mcq';
    }
    if (/^(?:oli_)?input$/i.test(elemType)) {
      const rawCorrForType = (kv['correct'] || '').trim();
      const stemForType = kv['stem'] || '';
      const isQuantitativeInput =
        /^[-+]?\d+(?:\.\d+)?(?:\s*[A-Za-z%/°±+\-]+)?$/.test(rawCorrForType) ||
        /\b(?:calculate|compute|how\s+many|round(?:\s+to)?|decimal\s+places?|significant\s+figures?|percentage|probability|mean|median|variance|residual|slope|value\s+of|dosage|mg|ml|kg|mmhg)\b|[=+\-*/^]\s*\d/i.test(
          stemForType,
        );
      mappedFormat = isQuantitativeInput ? 'numeric_math' : 'short_text';
    }

    const choices                                                          = [];
    for (const [k, v] of orderedPairs) {
      const choiceMatch = /^(?:(?:dropdown|match)\d+-)?choice(\d+)$/i.exec(k);
      if (choiceMatch && v) {
        const lowerK = k.toLowerCase();
        const prefix =
          lowerK.startsWith('dropdown') || lowerK.startsWith('match')
            ? k.slice(0, lowerK.indexOf('choice'))
            : '';
        const fbKey = `${prefix}feedback${choiceMatch[1]}`.toLowerCase();
        choices.push({
          key: k,
          text: v,
          feedback: kv[fbKey] || undefined,
        });
      }
    }

    const partPrefixSet = new Set        ();
    const stemVal = kv['stem'] || '';
    for (const sm of stemVal.matchAll(/\[((?:dropdown|match)\d+)\]/gi)) {
      partPrefixSet.add(sm[1].toLowerCase());
    }
    for (const [k] of orderedPairs) {
      const pm = /^((?:dropdown|match)\d+)-/i.exec(k);
      if (pm) partPrefixSet.add(pm[1].toLowerCase());
    }
    if (partPrefixSet.size === 0 && /^(?:dropdown|matching)$/i.test(elemType)) {
      partPrefixSet.add(/^dropdown$/i.test(elemType) ? 'dropdown1' : 'match1');
    }

    const sortedPartPrefixes = Array.from(partPrefixSet).sort((a, b) => {
      const na = Number(/\d+/.exec(a)?.[0] || '1');
      const nb = Number(/\d+/.exec(b)?.[0] || '1');
      return na - nb || a.localeCompare(b);
    });

    const missingPartKeys         
                         
                             
                               
       = [];
    let resolvedCorrectRaw = '';

    if (sortedPartPrefixes.length > 0) {
      const presentParts           = [];
      const usedMatchChoiceSuffixes = new Set        ();
      for (const p of sortedPartPrefixes) {
        const existingCorr = (
          kv[`${p}-correct`] ||
          (sortedPartPrefixes.length === 1 ? kv['correct'] : '') ||
          ''
        ).trim();
        if (existingCorr && p.startsWith('match')) {
          const sfx = /(choice\d+)$/i.exec(existingCorr)?.[1]?.toLowerCase();
          if (sfx) usedMatchChoiceSuffixes.add(sfx);
        }
      }

      for (const p of sortedPartPrefixes) {
        const partCorr = (
          kv[`${p}-correct`] ||
          (sortedPartPrefixes.length === 1 ? kv['correct'] : '') ||
          ''
        ).trim();
        if (!partCorr) {
          const partChoices = choices.filter((c) => c.key.toLowerCase().startsWith(`${p}-choice`));
          let chosenKey = '';
          if (p.startsWith('match') && partChoices.length > 1) {
            const unused = partChoices.find((c) => {
              const sfx = /(choice\d+)$/i.exec(c.key)?.[1]?.toLowerCase() || '';
              return sfx && !usedMatchChoiceSuffixes.has(sfx);
            });
            if (unused) {
              chosenKey = unused.key;
              const sfx = /(choice\d+)$/i.exec(unused.key)?.[1]?.toLowerCase();
              if (sfx) usedMatchChoiceSuffixes.add(sfx);
            }
          }
          if (!chosenKey) {
            chosenKey = partChoices[0]?.key || `${p}-Choice1`;
          }
          missingPartKeys.push({
            partPrefix: p,
            correctKeyName: p.startsWith('dropdown') ? `${p}-Correct` : `${p}-correct`,
            defaultChoiceKey: chosenKey,
          });
        } else {
          presentParts.push(sortedPartPrefixes.length === 1 ? partCorr : `${p}=${partCorr}`);
        }
      }
      resolvedCorrectRaw = missingPartKeys.length > 0 ? '' : presentParts.join('; ');
    } else {
      resolvedCorrectRaw = (
        kv['correct'] ||
        kv['dropdown1-correct'] ||
        kv['match1-correct'] ||
        ''
      ).trim();
    }

    const rawPurpose = (kv['purpose'] || 'formative').toLowerCase();
    const purpose                            = rawPurpose.includes('summative')
      ? 'summative'
      : 'formative';
    const isNotebook = /^notebook$/i.test(elemType) || mappedFormat === 'open_ended';

    out.push({
      id: `q${out.length + 1}`,
      customElementType: elemType,
      normalizedFormat: mappedFormat,
      purpose,
      loText: kv['lo'] || '',
      stem: stemVal,
      choices,
      correctRaw: resolvedCorrectRaw,
      ...(sortedPartPrefixes.length > 0 ? { partPrefixes: sortedPartPrefixes } : {}),
      ...(missingPartKeys.length > 0 ? { missingPartKeys } : {}),
      correctFeedback: kv['correct_feedback'] || undefined,
      incorrectFeedback: kv['incorrect_feedback'] || undefined,
      hint: kv['hint1'] || kv['dropdown1-hint1'] || kv['match1-hint1'] || undefined,
      rawTableMarkdown: tableLines.join('\n'),
      // Per OLI Tokamak Question Types spec: Notebook (open_ended) does not auto-grade and does not count toward 3F + 3S
      countsTowardTorus3F3S: !isNotebook,
    });
  }

  return out;
}

                                         
                                   
                                   
                                 
               
                  
                           
                           
                       
     
 

export function summarizeTorusLoCoverage(
  items         
                      
                                     
                   
    ,
)                         {
  let totalAutoGradedFormative = 0;
  let totalAutoGradedSummative = 0;
  let ungradedSynthesisCount = 0;
  const loMap = new Map                                                            ();

  for (const item of items) {
    let fmt                   = 'mcq';
    try {
      fmt = normalizeQuestionFormat(item.rawFormat);
    } catch {
      fmt = 'mcq';
    }
    const isNotebookOrOpen = fmt === 'open_ended' || /^notebook$/i.test(item.rawFormat);
    if (isNotebookOrOpen) {
      ungradedSynthesisCount += 1;
      continue;
    }

    const role = item.role === 'summative' ? 'summative' : 'formative';
    if (role === 'summative') totalAutoGradedSummative += 1;
    else totalAutoGradedFormative += 1;

    const loKey = (item.loTag || 'Unassigned_LO').trim() || 'Unassigned_LO';
    const entry = loMap.get(loKey) || { formativeCount: 0, summativeCount: 0 };
    if (role === 'summative') entry.summativeCount += 1;
    else entry.formativeCount += 1;
    loMap.set(loKey, entry);
  }

  const byLo = Array.from(loMap.entries()).map(([loKey, counts]) => ({
    loKey,
    formativeCount: counts.formativeCount,
    summativeCount: counts.summativeCount,
    meets3F3S: counts.formativeCount >= 3 && counts.summativeCount >= 3,
  }));

  return {
    totalAutoGradedFormative,
    totalAutoGradedSummative,
    ungradedSynthesisCount,
    byLo,
  };
}

export function formatKcLoInstrumentationCsv(params   
              
                 
                      
                    
                   
                    
     
                                       
                                         
 )         {
  const esc = (v                           ) => {
    const s = String(v ?? '');
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };

  const headers = [
    'kc_id',
    'parent_lo_unit',
    'kli_type',
    'scope_decision',
    'origin',
    'kc_statement',
    'auto_graded_formative_items',
    'auto_graded_summative_items',
    'torus_3f_3s_status',
  ];
  const rows           = [headers.join(',')];

  const normLoKey = (s        ) => String(s || '').toLowerCase().replace(/[\s_-]+/g, '');
  const covByLo = new Map(
    (params.torusCoverage?.byLo || []).map((x) => [normLoKey(x.loKey), x]),
  );

  for (const kc of params.kcs) {
    const decision =
      params.kcDecisions?.[kc.kcId] ||
      (kc.origin === 'author_authored' ? 'in_scope' : 'in_scope');
    const loMatch = covByLo.get(normLoKey(kc.loUnit || ''));
    const hasTorusContext = Boolean(params.torusCoverage);
    const fCount = loMatch ? loMatch.formativeCount : hasTorusContext ? 0 : '';
    const sCount = loMatch ? loMatch.summativeCount : hasTorusContext ? 0 : '';
    const torusStatus = loMatch
      ? loMatch.meets3F3S
        ? 'meets_3F_3S'
        : `needs_${Math.max(0, 3 - loMatch.formativeCount)}F_${Math.max(0, 3 - loMatch.summativeCount)}S`
      : hasTorusContext
        ? 'needs_3F_3S'
        : 'n/a';

    rows.push(
      [
        esc(kc.kcId),
        esc(kc.loUnit || 'LO1'),
        esc(kc.kliType || 'skill'),
        esc(decision),
        esc(kc.origin || 'inferred'),
        esc(kc.statement),
        esc(fCount),
        esc(sCount),
        esc(torusStatus),
      ].join(','),
    );
  }

  const unassignedEntry = covByLo.get('unassignedlo');
  if (
    unassignedEntry &&
    (unassignedEntry.formativeCount > 0 || unassignedEntry.summativeCount > 0)
  ) {
    rows.push(
      [
        esc('unassigned_items'),
        esc('Unassigned_LO'),
        esc('untagged'),
        esc('needs_lo_tag'),
        esc('assessment_bank'),
        esc('Untagged assessment item(s) missing explicit LO/KC instrumentation tag'),
        esc(unassignedEntry.formativeCount),
        esc(unassignedEntry.summativeCount),
        esc('untagged_gap'),
      ].join(','),
    );
  }

  return rows.join('\n') + '\n';
}

                                           
                               
                         
                                   
                         
                          
 

export function detectPracticeMinutesInMarkdown(docMarkdown        )                {
  const m = /\b(\d{1,2})\s*(?:-|\s)?\s*(?:minute|min)\b(?:\s+(?:active\s+)?(?:practice|activity|module|lesson|quiz|session|window|exercise))?/i.exec(
    String(docMarkdown || ''),
  );
  if (!m) return null;
  const mins = Number(m[1]);
  return mins >= 5 && mins <= 90 ? mins : null;
}

/**
 * Enforces the KLI Fixed-Time KC Scope & Zero-Breadth-Confound Law:
 * - <= 15 min active practice: 1–2 focal KCs max
 * - 15–25 min active practice: 1–2 constructive/dialogue KCs max, or 2–3 fast selected-response KCs max
 * - 30–45 min active practice: 3–4 focal KCs max
 * - Cycle 1 must practice 100% of assessed KCs so faster finishers never gain unseen-KC breadth advantage.
 */
export function checkFixedTimeKcCeiling(params   
                         
                               
                                                  
 )                           {
  const { inScopeKcCount, activeMinutes, taskMode = 'selected_response' } = params;
  if (!activeMinutes || activeMinutes <= 0) {
    return {
      activeMinutes: null,
      inScopeKcCount,
      maxRecommendedKcs: null,
      withinCeiling: true,
      advisoryMessage:
        'Select a fixed practice duration (15m / 20m / 30m) if running a timed A/B study or lab session to check KLI zero-breadth-confound KC ceilings.',
    };
  }

  let maxKcs = 4;
  if (activeMinutes <= 15) {
    maxKcs = 2;
  } else if (activeMinutes <= 25) {
    maxKcs = taskMode === 'constructive' ? 2 : 3;
  } else if (activeMinutes <= 45) {
    maxKcs = 4;
  } else {
    maxKcs = 6;
  }

  const withinCeiling = inScopeKcCount <= maxKcs;
  const advisoryMessage = withinCeiling
    ? `Pass (${inScopeKcCount}/${maxKcs} focal KCs for ${activeMinutes} min): Keep 100% of assessed KCs inside Cycle 1 (first 25–35% of clock) and use later items purely as isomorphic transfer.`
    : `KLI Fixed-Time Scope Alert (${inScopeKcCount} in-scope KCs > max ${maxKcs} for ${activeMinutes} min): Mark ${
        inScopeKcCount - maxKcs
      } KC(s) Out of Scope or Prerequisite so slower, deeper learners never miss assessed KCs.`;

  return {
    activeMinutes,
    inScopeKcCount,
    maxRecommendedKcs: maxKcs,
    withinCeiling,
    advisoryMessage,
  };
}


