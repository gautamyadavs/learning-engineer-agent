/**
 * Zero-Credit Canonical Evidence, Impact Tier & "Done When" Guidance Library (`web/check-guidance.js`)
 *
 * Replaces verbose, repetitive LLM-generated filler prose with standardized, peer-reviewed
 * learning-engineering evidence, Impact classification (High / Medium / Low), and concrete
 * "Done when:" completion criteria across all 114 canonical checks — spending 0 LLM tokens!
 */

const CHECK_GUIDANCE_MAP = {
  // --- Upstream Design Goals (DG-01..04 · Unscored) ---
  'DG-01': {
    impact: 'medium',
    headline: 'Specify target learner audience, context, and constraints',
    evidence: 'CORE-01 & Dick, Carey, & Carey (2015): Unbounded audience assumptions cause downstream mismatch in pacing, examples, and prerequisite load.',
    doneWhen: 'The design goal names who the learners are, their instructional setting, and key contextual constraints.',
  },
  'DG-02': {
    impact: 'medium',
    headline: 'State the intended real-world capability change',
    evidence: 'CORE-02 & Wiggins & McTighe (2005): Effective backward design starts from what learners should do differently after instruction rather than topic coverage.',
    doneWhen: 'The design goal states what observable capability or decision will change and for whom.',
  },
  'DG-03': {
    impact: 'medium',
    headline: 'Identify a credible indicator of goal attainment',
    evidence: 'CORE-03 & Mislevy et al. (2003) Evidence-Centered Design: Goals without observable success signals cannot anchor valid assessments.',
    doneWhen: 'A plausible behavioral or performance indicator shows how reaching the design goal would be recognized.',
  },
  'DG-04': {
    impact: 'medium',
    headline: 'Link at least one Learning Objective to serve this design goal',
    evidence: 'LO4 & Biggs & Tang (2011): Unserved design goals create orphan course promises that never reach instruction or assessment.',
    doneWhen: 'At least one specific downstream Learning Objective explicitly operationalizes this design goal.',
  },

  // --- Learning Objectives (O1..O7) ---
  O1: {
    impact: 'high',
    headline: 'Reframe instructor or activity statement around learner capability',
    evidence: 'Biggs & Tang (2011) Constructive Alignment & Mager (1997): Instructor-coverage ("This lecture covers...") or task-completion ("Complete Lab 2") statements fail to specify what capability the learner acquires.',
    doneWhen: 'The objective states what the learner will be able to do after instruction rather than what the instructor teaches or what assignment students submit.',
  },
  O2: {
    impact: 'high',
    headline: 'Replace unobservable mental-state verb with an assessable action verb',
    evidence: 'Anderson & Krathwohl (2001) & Koedinger et al. (2012) KLI: Verbs like "understand", "know", or "appreciate" cannot be directly observed or aligned to a specific assessment task.',
    doneWhen: 'The objective begins with an observable Bloom action verb (e.g., classify, diagnose, derive, justify) matched to the intended cognitive demand.',
  },
  O3: {
    impact: 'high',
    headline: 'Unbundle compound objectives to one assessable target grain size',
    evidence: 'Mager (1997) & Koedinger et al. (2012): Bundling separable skills ("A and B") or broad topic lists obscures which component failed when learners struggle.',
    doneWhen: 'Each leaf objective targets one coherent, assessable capability at a clear grain size without separable "and" bundles or 10-concept laundry lists.',
  },
  O4: {
    impact: 'medium',
    headline: 'Clarify meaningful demonstration of mastery and transfer purpose',
    evidence: 'Wiggins & McTighe (2005) Backward Design: Naming the authentic judgment or problem context clarifies transfer without requiring arbitrary "80% accuracy" cutoffs.',
    doneWhen: 'A learner or co-instructor can tell what counts as a meaningful demonstration of mastery and why the capability matters.',
  },
  O5: {
    impact: 'medium',
    headline: 'Specify permitted tools, AI/aids, or representation conditions',
    evidence: 'Mager (1997) Conditions & Bastani et al. (2025): Performing a skill unaided vs. with calculators, code notebooks, or generative AI defines fundamentally different cognitive skills.',
    doneWhen: 'Any tool, dataset, formula sheet, or AI-assistance boundary that alters the target skill is stated explicitly in the objective.',
  },
  O6: {
    impact: 'medium',
    headline: 'Separate target capability (ends) from incidental delivery format (means)',
    evidence: 'CAST UDL 3.0 & Meyer, Rose, & Gordon (2014): Locking an objective to a single UI or medium ("in a 5-minute video") creates construct-irrelevant barriers unless that medium is the skill.',
    doneWhen: 'Incidental submission formats or UI mechanics are removed unless speaking, writing, or coding in that medium is the intended capability.',
  },
  O7: {
    impact: 'medium',
    headline: 'Resolve duplicate, inverted, or disconnected objective hierarchy',
    evidence: 'Gagné (1985) Learning Hierarchies & Ambrose et al. (2010): Coherent prerequisite-to-synthesis ordering prevents redundant items and instructional gaps.',
    doneWhen: 'Parent goals, leaf objectives, and Knowledge Components progress without duplicates, circularity, or prerequisite inversions.',
  },

  // --- Alignment (A1..A5) ---
  A1: {
    impact: 'high',
    headline: 'Align task content directly to an in-scope Learning Objective',
    evidence: 'Biggs & Tang (2011) & Messick (1995) Construct Validity: Off-objective trivia introduces construct-irrelevant variance; unobservable LOs leave content alignment unverifiable.',
    doneWhen: 'Every section, activity, and question maps to in-scope content of an observable target Learning Objective.',
  },
  A2: {
    impact: 'high',
    headline: 'Match task cognitive operation & KLI demand to the Learning Objective',
    evidence: 'Koedinger, Corbett, & Perfetti (2012) KLI Framework & Chi & Wylie (2014) ICAP: Recognition/recall items cannot verify a Learning Objective that claims diagnosis, derivation, or synthesis.',
    doneWhen: 'The task requires learners to execute the same cognitive operation and KLI knowledge type (Fact, Skill, or Principle) claimed by the target LO.',
  },
  A3: {
    impact: 'high',
    headline: 'Bridge instructional modeling and practice up to assessed task complexity',
    evidence: 'Koedinger et al. (2015) Doer Effect & Wiggins & McTighe (2005): Teaching only definitions or rote recall before testing multi-step debugging/transfer creates an instructional "bait-and-switch".',
    doneWhen: 'Worked examples and inline practice scaffold the exact multi-step reasoning or transfer decisions demanded by the LO and checkpoint tasks.',
  },
  A4: {
    impact: 'medium',
    headline: 'Reconcile permitted tools, notes, or AI rules with the Learning Objective',
    evidence: 'Bastani et al. (2025) & Mislevy et al. (2003): Permitting unrestricted AI or calculators when an LO claims unaided reasoning invalidates the evidence collected.',
    doneWhen: 'Permitted tools, calculators, notes, and AI-use rules in the task match the conditions stated in the target Learning Objective.',
  },
  A5: {
    impact: 'high',
    headline: 'Focus grading criteria on target capability rather than surface polish',
    evidence: 'Brookhart (2018) & Messick (1995): Deducting major credit for formatting, word count, or grammar when mechanics are not in the LO distorts mastery measurement.',
    doneWhen: 'The answer key or rubric awards credit strictly for the capability named in the LO rather than surface formatting or trick wording.',
  },

  // --- Instruction & Accuracy (I1..I4) ---
  I1: {
    impact: 'high',
    headline: 'Correct domain, mathematical, worked-step, or inline-key error [Ready Gate]',
    evidence: 'CP-02, Renkl (2014), & Ambrose et al. (2010): Errors in worked derivations or inline answer keys actively encode buggy mental models and block Ready status.',
    doneWhen: 'Every conceptual claim, worked mathematical/code step, and inline activity key survives independent verification and separates simplifying models from settled fact.',
  },
  I2: {
    impact: 'medium',
    headline: 'Make IF–THEN conditions of applicability (when, how, and why) explicit',
    evidence: 'Koedinger et al. (2012) KLI & Simon (1980): Stating a formula or procedure without specifying the conditions that trigger it causes brittle, cue-dependent transfer failure.',
    doneWhen: 'The explanation states when a concept/method applies, why it works, and where its boundary conditions break down.',
  },
  I3: {
    impact: 'medium',
    headline: 'Add subgoal-labeled worked steps or boundary-testing contrasting cases',
    evidence: 'Catrambone (1998), Margulieux & Catrambone (2016), & Renkl (2014): Subgoal labels group low-level steps into transferable structure (g ≈ 0.45–0.58) and contrasting cases sharpen feature discrimination.',
    doneWhen: 'Multi-step procedures or principles display explicit subgoal labels on intermediate steps (either upfront or in post-attempt consolidation) and contrast near-boundary non-examples.',
  },
  I4: {
    impact: 'medium',
    headline: 'Decompose expert-blindspot leaps into a coherent scaffolding sequence',
    evidence: 'Nathan, Koedinger, & Alibali (2001) Expert Blind Spot & Asher & Carvalho (2025): Skipping hidden intermediate steps overwhelms working memory; both Worked-Example→Faded Practice and Practice-First→Consolidation succeed when leaps are unpacked.',
    doneWhen: 'Intermediate reasoning steps are unpacked without abrupt complexity jumps across examples, practice, and consolidation.',
  },

  // --- Active Practice & Feedback (P1..P5) ---
  P1: {
    impact: 'high',
    headline: 'Embed active learner generation across target Knowledge Components',
    evidence: 'Koedinger et al. (2015, 2016) & Van Campenhout et al. (2023): Active "doing" produces ~6× the learning effect of passive reading or video watching (the causal Doer Effect).',
    doneWhen: 'Learners actively generate predictions, classifications, calculations, or explanations for target KCs rather than passively reading prose.',
  },
  P2: {
    impact: 'high',
    headline: 'Protect learner commitment before revealing answers or worked diagnoses',
    evidence: 'Bjork & Bjork (2011) Desirable Difficulties & Asher & Carvalho (2025): Exposing an answer key or solution before the learner commits to an attempt collapses retrieval practice into passive reading.',
    doneWhen: 'Practice sits on the default page path and requires a learner prediction or attempt before any key, hint bottom-out, or sibling item reveals the answer.',
  },
  P3: {
    impact: 'medium',
    headline: 'Structure hints from conceptual cue to subgoal step before bottom-out',
    evidence: 'Koedinger & Aleven (2007) Assistance Dilemma & Aleven et al. (2016): Immediate bottom-out answers invite hint abuse, whereas graduated conceptual-then-step hints sustain productive struggle.',
    doneWhen: 'Included hints cue the governing feature or next subgoal before revealing any final answer (or are intentionally omitted for unaided retrieval checks).',
  },
  P4: {
    impact: 'high',
    headline: 'Replace bare right/wrong inline feedback with misconception-specific repair',
    evidence: 'Mertens et al. (2022) Meta-Analysis & Hattie & Timperley (2007): Elaborated feedback explaining why a chosen foil fails and why the key holds substantially outperforms bare verification (g = 0.49).',
    doneWhen: 'Auto-graded activities explain why the correct option holds and repair each distractor misconception, and open Submit-and-Compare prompts provide concrete self-check criteria.',
  },
  P5: {
    impact: 'medium',
    headline: 'Tighten inline formative prompt stem and replace throwaway foils',
    evidence: 'Haladyna, Downing, & Rodriguez (2002) & Brassil & Couch (2019): Focused single-decision stems with plausible misconception distractors (or Yes/No MTF matrices) yield cleaner diagnostic signal than "All of the above" or novice CATA.',
    doneWhen: 'The inline prompt poses one clear decision with parallel, plausible distractors and zero "All/None of the above" shortcuts.',
  },

  // --- Shared Assessment Quality (S1..S5) ---
  S1: {
    impact: 'medium',
    headline: 'Declare assessment role (diagnostic, formative, or summative) explicitly',
    evidence: 'Mislevy et al. (2003) & Black & Wiliam (1998): Retry policy, feedback timing, and stakes depend on whether an assessment diagnoses readiness, supports practice, or certifies mastery.',
    doneWhen: 'The quiz header or item metadata states whether items serve a diagnostic, formative, or summative role.',
  },
  S2: {
    impact: 'medium',
    headline: 'Sample across all stated target Learning Objectives (eliminate orphan LOs)',
    evidence: 'Messick (1995) Construct Underrepresentation & Mislevy et al. (2003): Omitting stated module LOs from an assessment leaves critical claims unmeasured.',
    doneWhen: 'Every target Learning Objective in scope is sampled by at least one aligned assessment item (without imposing an arbitrary item-count quota).',
  },
  S3: {
    impact: 'high',
    headline: 'Repair wrong answer key or attach missing scoring rubric [Ready Gate]',
    evidence: 'Haladyna et al. (2002) & Brookhart (2018): An incorrect answer key or missing open-ended rubric directly misclassifies learner mastery and blocks Ready status.',
    doneWhen: 'Every closed-response key survives independent solving as uniquely defensible, and every open-ended task includes an inspectable scoring guide.',
  },
  S4: {
    impact: 'medium',
    headline: 'Supply referenced stimulus/table inline and remove construct-irrelevant barriers',
    evidence: 'AERA/APA/NCME Standards (2014) & CAST UDL 3.0: Missing tables, broken figures, or unnecessary reading/UI barriers depress scores for reasons unrelated to the target skill.',
    doneWhen: 'All datasets, scenarios, code snippets, or figures needed to answer the item are supplied cleanly alongside the prompt.',
  },
  S5: {
    impact: 'low',
    headline: 'Bound high-stakes mastery claims to match unpiloted or single-item evidence',
    evidence: 'AERA/APA/NCME Standards (2014) & Kane (2013): Certifying high-stakes readiness from a single unpiloted item or single rater overstates measurement precision.',
    doneWhen: 'Score interpretation notes match the number of items and raters available (or mark N/A on low-stakes formative checks).',
  },

  // --- Dedicated Assessment Feedback (FB-*) ---
  'FB-S1': {
    impact: 'medium',
    headline: 'Align feedback release timing with item role and prevent cross-item key leaks',
    evidence: 'Shute (2008) & Pashler et al. (2005): Formative items benefit from immediate post-attempt feedback, whereas multi-try/graded items must withhold keys on Attempt 1 and prevent sibling items from leaking answers.',
    doneWhen: 'Feedback timing matches formative vs. summative role, Attempt 1 withholds direct answer keys on multi-try items, and no item reveals another item’s key.',
  },
  'FB-S2': {
    impact: 'medium',
    headline: 'Keep feedback focused on task/process rather than learner self-praise',
    evidence: 'Hattie & Timperley (2007) & Kluger & DeNisi (1996): Self-level praise ("You’re a natural!") dilutes task information (~1/3 of feedback interventions backfire when shifting attention to the self).',
    doneWhen: 'Feedback addresses task reasoning and error repair without person-level praise or overclaimed psychological diagnosis from a single error.',
  },
  'FB-M1': {
    impact: 'high',
    headline: 'Replace bare "Correct / Incorrect" with principle-based explanation',
    evidence: 'Mertens et al. (2022) Meta-Analysis (g = 0.49) & Van der Kleij et al. (2015): Elaborated explanation substantially outperforms bare knowledge-of-results verification on transfer tasks.',
    doneWhen: 'Feedback goes beyond right/wrong labels to explain why the target reasoning works and how to repair errors.',
  },
  'FB-M2': {
    impact: 'high',
    headline: 'Ensure correct-option feedback accurately states the governing principle',
    evidence: 'Butler, Karpicke, & Roediger (2008): Explanatory reinforcement on correct responses consolidates fragile lucky guesses into durable conceptual understanding.',
    doneWhen: 'Correct-choice feedback accurately names the domain rule, condition, or derivation that makes the keyed option valid.',
  },
  'FB-M3': {
    impact: 'high',
    headline: 'Add option-specific misconception repair for each distractor',
    evidence: 'Sadler (1989) & Mertens et al. (2022): Copying the same generic key rationale onto every wrong option fails to diagnose the specific buggy rule that drew the learner to that foil.',
    doneWhen: 'Each distractor has tailored feedback naming the specific misconception or calculation slip behind that choice and pointing toward the valid check.',
  },
  'FB-M4': {
    impact: 'medium',
    headline: 'Keep optional MCQ hint conceptual without giving away the keyed letter',
    evidence: 'Koedinger & Aleven (2007): Effective hints cue the relevant feature or principle while leaving the discrimination step to the learner.',
    doneWhen: 'Any included hint cues what feature to inspect without naming or eliminating options directly.',
  },
  'FB-O1': {
    impact: 'high',
    headline: 'Provide a concise exemplar or anchor response for open-ended comparison',
    evidence: 'Sadler (1989) & Nicol & Macfarlane-Dick (2006): Concrete anchor exemplars calibrate learners’ internal standard of quality far better than abstract adjectives.',
    doneWhen: 'Open-ended feedback includes a concise model response or annotated anchor illustrating key elements of a strong submission.',
  },
  'FB-O2': {
    impact: 'high',
    headline: 'Link open-ended feedback directly to observable rubric criteria',
    evidence: 'Brookhart (2018) & Wollenschläger et al. (2016): Criterion-referenced gap diagnosis outperforms holistic comments by pinpointing which specific evidence is missing.',
    doneWhen: 'Feedback maps strengths and missing elements directly to the observable criteria in the item’s scoring guide.',
  },
  'FB-O3': {
    impact: 'medium',
    headline: 'Include one actionable "Where to Next" revision step without rewriting for the student',
    evidence: 'Hattie & Timperley (2007) Feed-Forward: Actionable next steps preserve learner agency when they guide revision rather than handing over a finished rewrite.',
    doneWhen: 'Feedback gives a concrete next revision action the learner can execute themselves.',
  },
  'FB-O4': {
    impact: 'medium',
    headline: 'Note valid alternative reasoning paths or partial-credit boundaries',
    evidence: 'Brookhart (2018): Open-ended transfer tasks often admit multiple valid analytical setups that graders and self-checking learners must recognize.',
    doneWhen: 'Scoring/feedback notes acknowledge legitimate alternative solution paths when more than one approach satisfies the LO.',
  },
  'FB-C1': {
    impact: 'high',
    headline: 'Provide per-option proposition explanations on Check-All-That-Apply items',
    evidence: 'Brassil & Couch (2019): Multi-select items test independent propositions; aggregate "Incorrect" feedback hides which specific statement failed.',
    doneWhen: 'Feedback explains why each individual option is included in or excluded from the correct set.',
  },
  'FB-C2': {
    impact: 'medium',
    headline: 'Ensure optional CATA hint cues evaluation criteria rather than count of keys',
    evidence: 'Haladyna et al. (2002): Cueing the conceptual test preserves independent evaluation of each proposition.',
    doneWhen: 'Any hint points to the governing criterion rather than revealing which boxes to check.',
  },
  'FB-N1': {
    impact: 'high',
    headline: 'Show formula setup, unit substitution, and rounding in numeric feedback',
    evidence: 'Sangwin (2013) STACK & Renkl (2014): Showing intermediate algebraic/unit setup lets learners isolate setup errors from arithmetic slips.',
    doneWhen: 'Numeric feedback displays the symbolic equation, substituted values with units, and final rounded result.',
  },
  'FB-N2': {
    impact: 'medium',
    headline: 'Add targeted error-branch feedback for common unit, sign, or factor slips',
    evidence: 'Sangwin (2013) Potential Response Trees: Catching predictable buggy values (e.g., forgetting ÷60 or 1−p) repairs procedural bugs immediately.',
    doneWhen: 'Feedback diagnoses the most common predictable numeric/unit slips (such as missing unit conversion or sign inversion).',
  },
  'FB-N3': {
    impact: 'medium',
    headline: 'Clarify unit or algebraic-form expectations in hints without giving numbers',
    evidence: 'Koedinger & Aleven (2007): Format/unit reminders prevent syntax frustration while preserving problem solving.',
    doneWhen: 'Hints clarify expected units or symbolic form without supplying computed intermediate numbers.',
  },
  'FB-T1': {
    impact: 'high',
    headline: 'Explain the conceptual distinction behind the target short-text term',
    evidence: 'Roediger & Karpicke (2006) & Metcalfe (2017): Explaining why the target term fits consolidates cued-recall boundaries.',
    doneWhen: 'Short-text feedback explains why the accepted concept fits the stem context rather than merely displaying the answer string.',
  },
  'FB-T2': {
    impact: 'medium',
    headline: 'Contrast predictable near-miss confusable terms in short-text feedback',
    evidence: 'Metcalfe (2017) Errorful Learning: Explicitly contrasting near-synonym foils (e.g., precision vs. recall) prevents recurring lexical confusion.',
    doneWhen: 'Feedback distinguishes the target term from the most common confusable neighbor concept.',
  },
  'FB-T3': {
    impact: 'medium',
    headline: 'Cue conceptual category in short-text hints without first-letter giveaways',
    evidence: 'Bjork & Bjork (2011): Orthographic letter clues bypass semantic retrieval.',
    doneWhen: 'Any hint cues the semantic role rather than spelling or first-letter clues.',
  },
  'FB-R1': {
    impact: 'high',
    headline: 'Explain causal/prerequisite dependencies between ordered steps',
    evidence: 'Ericson et al. (2017) Parsons Problems: Learners need to see why Step A must precede Step B (data flow or causal dependency), not just the final permutation.',
    doneWhen: 'Ordering feedback explains the governing dependency rules linking consecutive steps.',
  },
  'FB-R2': {
    impact: 'medium',
    headline: 'Pinpoint the specific out-of-order dependency pair in sequencing feedback',
    evidence: 'Ericson et al. (2017): Highlighting which dependency constraint broke (e.g., using a variable before initialization) speeds debugging.',
    doneWhen: 'Feedback identifies the violated pairwise ordering constraint rather than marking the entire sequence wrong.',
  },
  'FB-R3': {
    impact: 'medium',
    headline: 'Cue invariant entry/exit conditions in ordering hints without fixing slots',
    evidence: 'Koedinger & Aleven (2007): Prompting learners to check input/output invariants scaffolds sequencing without spoiling positions.',
    doneWhen: 'Any ordering hint cues precondition/postcondition logic without revealing exact step indices.',
  },
  'FB-I1': {
    impact: 'high',
    headline: 'Provide part-by-part verification and rationale on multi-input items',
    evidence: 'Brassil & Couch (2019) & Sangwin (2013): Multi-part matrices and cloze items require slot-level feedback so learners know which part succeeded and which failed.',
    doneWhen: 'Feedback verifies and explains each sub-input or True/False row individually.',
  },
  'FB-I2': {
    impact: 'medium',
    headline: 'Synthesize how multi-input parts connect as a unified model',
    evidence: 'Treagust (1988) Two-Tier Diagnostics: Connecting claim and warrant parts prevents fragmented memorized responses.',
    doneWhen: 'Feedback ties the individual sub-parts back to the overarching principle or system behavior.',
  },

  // --- Multiple-Choice Item-Writing Checks (IWF-01..19) ---
  'IWF-01': {
    impact: 'medium',
    headline: 'Eliminate ambiguous phrasing in stem or answer choices',
    evidence: 'Haladyna, Downing, & Rodriguez (2002): Ambiguous syntax creates dual interpretations that penalize knowledgeable learners.',
    doneWhen: 'Stem and options admit one clear linguistic reading with zero unintended double meanings.',
  },
  'IWF-02': {
    impact: 'medium',
    headline: 'Replace implausible throwaway distractors with authentic misconceptions',
    evidence: 'Haladyna et al. (2002) & Gierl et al. (2017): Non-functional foils inflate guessing rates (from 25% to 50%+) and yield zero diagnostic insight.',
    doneWhen: 'Every distractor represents a realistic conceptual or procedural error a partial-mastery learner would plausibly endorse.',
  },
  'IWF-03': {
    impact: 'medium',
    headline: 'Replace "None of the above" with a concrete content-bearing option',
    evidence: 'Haladyna et al. (2002) & Rodriguez (2005) Meta-Analysis: "None of the above" lowers item discrimination and rewards partial elimination without testing the target concept.',
    doneWhen: 'All options state substantive domain claims with zero "None of the above" placeholders.',
  },
  'IWF-04': {
    impact: 'low',
    headline: 'Balance option length and qualifier detail so the key does not stand out',
    evidence: 'Haladyna et al. (2002) Testwiseness Cues: Making the keyed option noticeably longer or more heavily qualified lets test-wise students guess without domain mastery.',
    doneWhen: 'Correct and distractor options have comparable length, specificity, and hedging detail.',
  },
  'IWF-05': {
    impact: 'low',
    headline: 'Trim irrelevant narrative clutter from the question stem',
    evidence: 'Sweller (2011) Extraneous Cognitive Load & Haladyna et al. (2002): Unneeded backstory slows reading without contributing to the target decision (unless filtering noise is in the LO).',
    doneWhen: 'The stem retains only context needed to frame the target judgment.',
  },
  'IWF-06': {
    impact: 'medium',
    headline: 'Make all options address the same conceptual dimension',
    evidence: 'Haladyna et al. (2002): Mixing heterogeneous categories across choices makes foils easy to rule out on type alone.',
    doneWhen: 'All options sit on the same conceptual level and answer the exact same question.',
  },
  'IWF-07': {
    impact: 'medium',
    headline: 'Remove overlapping convergence cues across options',
    evidence: 'Millman, Bishop, & Ebel (1965) Testwiseness: Repeating two shared surface elements mainly in the key lets students deduce the answer via set intersection.',
    doneWhen: 'Shared terms are distributed evenly or moved into the stem so option overlap cannot cue the key.',
  },
  'IWF-08': {
    impact: 'medium',
    headline: 'Remove logical opposites or cross-item clues that narrow choices',
    evidence: 'Haladyna et al. (2002): Mutually exclusive option pairs or clues in adjacent questions signal that the answer lies inside the opposing pair.',
    doneWhen: 'Options are logically independent and no sibling question on the page gives away this item’s key.',
  },
  'IWF-09': {
    impact: 'medium',
    headline: 'Replace "All of the above" with one best self-contained option',
    evidence: 'Haladyna et al. (2002) & Harasym et al. (1998): "All of the above" awards full credit when a learner recognizes just two options, inflating scores and muddying item statistics.',
    doneWhen: '"All of the above" is replaced by a single direct option (or converted into an explicit Yes/No MTF matrix).',
  },
  'IWF-10': {
    impact: 'medium',
    headline: 'Pose a complete, self-contained question in the stem (cover-the-options test)',
    evidence: 'Haladyna et al. (2002): Unfocused stems ("Mitochondria:") force learners to hold four unrelated true/false statements in working memory simultaneously.',
    doneWhen: 'A knowledgeable learner could formulate the intended answer from the stem alone before reading the options.',
  },
  'IWF-11': {
    impact: 'medium',
    headline: 'Remove absolute determiners ("always", "never") from distractors',
    evidence: 'Millman et al. (1965) & Haladyna et al. (2002): Test-wise learners routinely eliminate options containing "always", "never", or "completely" without domain reasoning.',
    doneWhen: 'Distractors fail on substantive domain grounds rather than obvious absolute-word giveaways.',
  },
  'IWF-12': {
    impact: 'medium',
    headline: 'Eliminate clang / stem-to-key word echoes',
    evidence: 'Haladyna et al. (2002): Repeating distinctive stem phrasing verbatim only in the keyed option cues superficial lexical matching.',
    doneWhen: 'Keyed option paraphrases the concept or shares key vocabulary equally across distractors.',
  },
  'IWF-13': {
    impact: 'medium',
    headline: 'Focus the stem on one central problem rather than bundled sub-questions',
    evidence: 'Haladyna et al. (2002): Compound stems obscure whether an incorrect choice reflects Part 1 or Part 2.',
    doneWhen: 'The stem asks one coherent analytical question.',
  },
  'IWF-14': {
    impact: 'medium',
    headline: 'Replace complex "A and C only" meta-options with direct alternatives',
    evidence: 'Haladyna et al. (2002) Type-K Item Meta-Analysis: Combination options ("I and III only") add working-memory overhead and lower reliability.',
    doneWhen: 'Every option states a direct substantive choice with zero "A and B only" combinations.',
  },
  'IWF-15': {
    impact: 'low',
    headline: 'Fix grammatical cues and make option syntax parallel',
    evidence: 'Haladyna et al. (2002): "a/an" mismatches or non-parallel verb forms let learners eliminate foils grammatically.',
    doneWhen: 'All options follow parallel grammatical structure and fit the stem seamlessly.',
  },
  'IWF-16': {
    impact: 'low',
    headline: 'Order numeric or interval options monotonically (ascending or descending)',
    evidence: 'Haladyna et al. (2002): Scrambled numeric choices cause visual search errors unrelated to quantitative mastery.',
    doneWhen: 'Numeric values or ranges are listed in strictly ascending or descending order.',
  },
  'IWF-17': {
    impact: 'medium',
    headline: 'Replace vague frequency qualifiers ("sometimes", "often") with precise bounds',
    evidence: 'Haladyna et al. (2002): Subjective adverbs mean different numeric probabilities to different readers.',
    doneWhen: 'Options state concrete conditions, mechanisms, or numeric bounds instead of vague frequency words.',
  },
  'IWF-18': {
    impact: 'high',
    headline: 'Ensure exactly one option is defensibly correct without edge-case ambiguity',
    evidence: 'Haladyna et al. (2002): Multiple defensible keys penalize top-performing students who spot unstated edge cases.',
    doneWhen: 'Exactly one option holds under stated assumptions and all foils are demonstrably false.',
  },
  'IWF-19': {
    impact: 'medium',
    headline: 'Use positive stem phrasing (or bold/capitalize justified NOT/EXCEPT)',
    evidence: 'Haladyna et al. (2002) & Chiavaroli (2017): Unhighlighted negative stems cause reversal reading errors under exam time pressure.',
    doneWhen: 'The stem is phrased positively, or a pedagogically necessary exception word (NOT / EXCEPT) is capitalized and bolded.',
  },

  // --- CATA Checks (CATA-01..04) ---
  'CATA-01': {
    impact: 'high',
    headline: 'Convert introductory CATA item to single-select MCQ or Yes/No MTF matrix',
    evidence: 'Brassil & Couch (2019) & Couch et al. (2018): Multiple-True-False (Yes/No per statement) captures the exact same multi-proposition richness with higher clarity and lower novice frustration than all-or-nothing CATA.',
    doneWhen: 'CATA is reserved for authentic multi-factor evaluation or converted into a clearer Yes/No MTF matrix / focused MCQ.',
  },
  'CATA-02': {
    impact: 'medium',
    headline: 'Include explicit "Select all that apply" multi-select instruction in stem',
    evidence: 'Haladyna et al. (2002) & LLSS3 s.29: Without an explicit multi-select cue, learners default to single-select assumptions and under-select valid statements.',
    doneWhen: 'The prompt explicitly instructs learners to "Select all that apply" (without leaking the exact count of keys).',
  },
  'CATA-03': {
    impact: 'high',
    headline: 'Specify non-punitive partial-credit rule instead of all-or-nothing CATA scoring',
    evidence: 'Ripkey et al. (1996), Brassil & Couch (2019), & NCSBN (2023): All-or-nothing (0/1) CATA scoring erases partial mastery (4/5 right = 0 pts) and induces defensive under-selection.',
    doneWhen: 'The item awards option-level partial credit (+1/k per statement, floored at 0) rather than binary all-or-nothing grading.',
  },
  'CATA-04': {
    impact: 'medium',
    headline: 'Bound CATA option count (3–7 choices) and ban "All/None of the above" meta-options',
    evidence: 'Haladyna et al. (2002) & LLSS3 s.29: Long checkbox lists overload working memory, and "All/None of the above" creates mathematical contradictions with individual checkboxes.',
    doneWhen: 'The item presents 3–7 independent propositions with zero "All of the above" or "None of the above" checkboxes.',
  },

  // --- Open-Ended Checks (OE-01..11) ---
  'OE-01': {
    impact: 'medium',
    headline: 'Name the exact deliverable format and expected artifact',
    evidence: 'Brookhart (2018): Learners lose credit when they cannot tell whether to submit a bullet list, mathematical proof, code snippet, or memo.',
    doneWhen: 'The prompt explicitly states what response product or artifact the learner must submit.',
  },
  'OE-02': {
    impact: 'medium',
    headline: 'Bound open-ended prompt scope with specific context and decision criteria',
    evidence: 'Wiggins & McTighe (2005) & Brookhart (2018): Unbounded prompts ("Discuss AI ethics") elicit unfocused essays that cannot be scored reliably.',
    doneWhen: 'The prompt bounds the scenario, decision, and scope so two learners address the same analytical problem.',
  },
  'OE-03': {
    impact: 'medium',
    headline: 'Include or attach the case scenario, dataset, or stimulus text',
    evidence: 'Mislevy et al. (2003): Context-dependent transfer items require shared stimulus evidence.',
    doneWhen: 'All required case descriptions, figures, or data excerpts are supplied inline or cleanly attached.',
  },
  'OE-04': {
    impact: 'high',
    headline: 'Prompt learners explicitly to justify their claim with evidence/warrants',
    evidence: 'Toulmin (2003) & Chi & Wylie (2014) ICAP: Asking only for a conclusion hides whether the learner applied valid reasoning or guessed.',
    doneWhen: 'The prompt explicitly asks learners to explain the evidence, mechanism, or reasoning supporting their conclusion.',
  },
  'OE-05': {
    impact: 'low',
    headline: 'Match word, length, or time bounds to the complexity of the task',
    evidence: 'Brookhart (2018): Overly tight 1-sentence caps prevent full justification on multi-factor tasks.',
    doneWhen: 'Response length or time guidance gives learners realistic room to demonstrate the target skill.',
  },
  'OE-06': {
    impact: 'high',
    headline: 'Replace circular rubric adjectives ("excellent insight") with observable criteria',
    evidence: 'Jonsson & Svingby (2007) Meta-Analysis & Brookhart (2018): Analytic rubrics naming concrete observable features dramatically improve inter-rater reliability and learner self-regulation.',
    doneWhen: 'Rubric levels describe specific, inspectable evidence in the response rather than circular labels like "clear", "strong", or "thorough".',
  },
  'OE-07': {
    impact: 'medium',
    headline: 'Define what constitutes a complete full-credit response in the scoring guide',
    evidence: 'Brookhart (2018): Graders and AI-assisted evaluators need explicit sufficiency anchors.',
    doneWhen: 'The rubric states every required element of a proficient/full-credit submission.',
  },
  'OE-08': {
    impact: 'medium',
    headline: 'Define partial-credit tiers for incomplete or partially flawed reasoning',
    evidence: 'Jonsson & Svingby (2007): Clear intermediate performance descriptors prevent arbitrary partial-point deductions.',
    doneWhen: 'Partial-credit tiers distinguish setup mastery with minor slips from fundamental conceptual errors.',
  },
  'OE-09': {
    impact: 'medium',
    headline: 'Explicitly permit valid alternative methods or interpretations in the rubric',
    evidence: 'Brookhart (2018): Rigid single-answer keys on open-ended problems penalize valid creative or alternative analytical routes.',
    doneWhen: 'The scoring guide notes that equivalent valid approaches earn full credit.',
  },
  'OE-10': {
    impact: 'medium',
    headline: 'Add decision rules for predictable borderline submissions',
    evidence: 'Jonsson & Svingby (2007): Borderline tie-breakers (e.g., correct diagnosis without cited number) prevent rater drift.',
    doneWhen: 'The rubric clarifies how common borderline cases are scored.',
  },
  'OE-11': {
    impact: 'low',
    headline: 'Remove writing-mechanics penalties unless communication polish is in the LO',
    evidence: 'Messick (1995) & Brookhart (2018): Grading spelling/prose style when assessing statistics or engineering penalizes multilingual learners on a non-target construct.',
    doneWhen: 'Grammar, prose style, or formatting is scored only if explicitly named in the target Learning Objective.',
  },

  // --- Numeric / Math Checks (NUM-01..05) ---
  'NUM-01': {
    impact: 'high',
    headline: 'Specify exact target quantity, required measurement units, and constants',
    evidence: 'Sangwin (2013) & LLSS3 s.32: Unspecified units (e.g., mL/hr vs. mcg/min) or unstated constants force knowledgeable learners to guess which unit scale the auto-grader expects.',
    doneWhen: 'The prompt names the exact target quantity, expected measurement units, and any required physical/clinical constants.',
  },
  'NUM-02': {
    impact: 'high',
    headline: 'State rounding precision in prompt and define an explicit ±tolerance band',
    evidence: 'Sangwin (2013) Computer-Aided Assessment of Mathematics & LLSS3 s.32: Omitting rounding instructions and grading tolerance windows causes auto-graders to reject mathematically sound work due to intermediate rounding.',
    doneWhen: 'The prompt states decimal or significant-figure rounding rules, and the key defines an explicit ±tolerance band (e.g., ±0.02 or ±2%).',
  },
  'NUM-03': {
    impact: 'medium',
    headline: 'Accept algebraically equivalent symbolic forms (unless canonical form is the LO)',
    evidence: 'Sangwin (2013) STACK: Rejecting 2(x+1) when the key expects 2x+2 conflates formatting preference with mathematical equivalence.',
    doneWhen: 'Symbolic grading accepts algebraically equivalent expressions unless a specific factored/expanded form is targeted by the LO.',
  },
  'NUM-04': {
    impact: 'medium',
    headline: 'Show formula entry syntax example (e.g., sqrt(x), x^2) near input box',
    evidence: 'Sangwin (2013): Explicit syntax examples eliminate parser errors unrelated to math mastery.',
    doneWhen: 'Learners see a brief notation example showing how exponents, fractions, or Greek symbols should be typed.',
  },
  'NUM-05': {
    impact: 'medium',
    headline: 'Bound multi-step calculation chain to avoid hidden single-slip cliffs',
    evidence: 'Sweller (2011) & Sangwin (2013): Unscaffolded 6-step arithmetic chains zero out learners for one early slip; break long chains into sub-steps or carry-forward checkpoints.',
    doneWhen: 'The calculation chain is bounded to a manageable number of steps (or split into independently credited sub-parts).',
  },

  // --- Short-Text / FITB Checks (TXT-01..05) ---
  'TXT-01': {
    impact: 'medium',
    headline: 'Constrain fill-in-the-blank prompt to a determinate 1–5 word target concept',
    evidence: 'Haladyna et al. (2002): Open-ended blanks ("Regression is ______") admit dozens of valid phrasings that break string-match grading.',
    doneWhen: 'The prompt uniquely determines a specific canonical term, identifier, or short phrase (~1–5 words).',
  },
  'TXT-02': {
    impact: 'low',
    headline: 'Use a direct question or place the blank near the end of the sentence',
    evidence: 'Haladyna et al. (2002): Leading blanks delay context comprehension and increase working-memory re-reading.',
    doneWhen: 'The prompt asks a direct question or places the completion blank at the end of the clause.',
  },
  'TXT-03': {
    impact: 'medium',
    headline: 'Enumerate accepted synonyms, abbreviations, and hyphenation variants',
    evidence: 'Burrows, Gurevych, & Stein (2015) Short-Answer Grading: Omitting valid aliases (e.g., "OLS", "ordinary least squares") creates false negatives.',
    doneWhen: 'The answer key lists accepted synonyms, acronyms, and singular/plural variants.',
  },
  'TXT-04': {
    impact: 'low',
    headline: 'Normalize case, whitespace, and minor spelling tolerances',
    evidence: 'Burrows et al. (2015): Case-sensitive exact matching penalizes capitalization differences unrelated to domain knowledge.',
    doneWhen: 'Auto-grading trims whitespace and ignores capitalization (unless exact code identifier case is the target skill).',
  },
  'TXT-05': {
    impact: 'low',
    headline: 'Eliminate grammatical ("a/an") and input-box length giveaways around blanks',
    evidence: 'Haladyna et al. (2002) & LLSS3 s.32: Preceding "an ____" or matching underscore count to answer length lets learners guess by surface grammar or word length.',
    doneWhen: 'Surrounding articles ("a(n)") and uniform input widths reveal zero grammatical or character-length clues.',
  },

  // --- Ordering / Sequencing Checks (ORD-01..05) ---
  'ORD-01': {
    impact: 'medium',
    headline: 'Use ordering only for genuinely sequential, causal, or procedural constructs',
    evidence: 'Mislevy et al. (2003) & Ericson et al. (2017): Forcing unordered categories into a rank-order widget imposes artificial sequence penalties unrelated to the LO.',
    doneWhen: 'The target construct genuinely involves temporal, causal, mathematical, or procedural ordering.',
  },
  'ORD-02': {
    impact: 'high',
    headline: 'Ensure a unique canonical sequence (or accept valid commuting steps)',
    evidence: 'Ericson et al. (2017) Parsons Problems: Penalizing two independent steps that validly commute creates unfair false negatives.',
    doneWhen: 'Every step pair has one defensible order, or valid commuting permutations receive full credit.',
  },
  'ORD-03': {
    impact: 'medium',
    headline: 'Bound ordering list to 3–7 meaningful steps and discipline distractors',
    evidence: 'Sweller (2011), Harms et al. (2016), & Ericson et al. (2017): Ordering > 7 fragments or unpaired Parsons distractors overwhelms working memory.',
    doneWhen: 'The sequence contains 3–7 distinct steps and caps optional Parsons distractors at 1–2 paired misconceptions.',
  },
  'ORD-04': {
    impact: 'medium',
    headline: 'Use pairwise/subsequence partial credit instead of binary permutation scoring',
    evidence: 'Ericson et al. (2017): A single misplaced step in a 6-step pipeline should not score 0%.',
    doneWhen: 'Scoring awards partial credit for preserved relative ordering (e.g., Kendall tau or adjacent pairs).',
  },
  'ORD-05': {
    impact: 'medium',
    headline: 'Remove transition-word giveaways ("First,", "Finally,") & ensure keyboard access',
    evidence: 'WCAG 2.2 SC 2.5.7 Dragging Movements & Haladyna et al. (2002): Discourse markers give away sequence order, and drag-only UIs exclude keyboard/motor-impaired users.',
    doneWhen: 'Step text omits ordinal giveaways and supports keyboard/select ordering alongside drag-and-drop.',
  },

  // --- Multi-Input / MTF Matrix Checks (MI-01..04) ---
  'MI-01': {
    impact: 'medium',
    headline: 'Bound multi-input item to 2–6 cohesive sub-parts',
    evidence: 'Sweller (2011) & Brassil & Couch (2019): Over-blanked "Swiss-cheese" paragraphs fracture reading comprehension.',
    doneWhen: 'The item groups 2–6 clearly related inputs into one coherent table, two-tier dyad, or Yes/No MTF matrix.',
  },
  'MI-02': {
    impact: 'high',
    headline: 'Award part-level credit and prevent Part (a) slips from zeroing Part (b)',
    evidence: 'Yen (1993) Local Item Dependence & Sangwin (2013): Cascading "hinged" penalties violate conditional independence and double-penalize one arithmetic slip.',
    doneWhen: 'Each sub-input earns independent partial credit and downstream parts grade with carry-forward consistency (or stand independently).',
  },
  'MI-03': {
    impact: 'medium',
    headline: 'Make dropdown option lists independent to prevent leftover elimination',
    evidence: 'Haladyna et al. (2002): Shared 1-to-1 word banks let students fill the final blank automatically by elimination.',
    doneWhen: 'Each dropdown or matrix row presents parallel, plausible choices without trivial word-bank elimination.',
  },
  'MI-04': {
    impact: 'medium',
    headline: 'Add explicit labels for every blank, dropdown, or matrix row',
    evidence: 'WCAG 2.2 SC 1.3.1 / 3.3.2: Unlabeled inline blanks confuse screen-reader navigation and feedback mapping.',
    doneWhen: 'Every sub-input has a clear visible and programmatic label (e.g., Statement A, Blank 1).',
  },

  // --- Clarity, Sequence, Media & Accessibility (C1..C5, M1..M2) ---
  C1: {
    impact: 'low',
    headline: 'Add clear item/LO IDs and separate orientation logistics from scored blocks',
    evidence: 'CP-05 Signaling & QM Standard 1/2: Clear numbering, explicit LO tags on items, and separated logistics notes reduce extraneous search load.',
    doneWhen: 'Every LO, activity, and quiz item carries a clear ID/LO tag, and non-LO orientation notes sit in a separate overview callout.',
  },
  C2: {
    impact: 'low',
    headline: 'Standardize terminology and resolve ambiguous pronoun/section references',
    evidence: 'Mayer & Moreno (2003) & Haladyna et al. (2002): Switching synonyms for the same variable/concept mid-module confuses novices into inventing phantom distinctions.',
    doneWhen: 'Key technical terms remain consistent throughout the document and cross-references name exact sections/figures.',
  },
  C3: {
    impact: 'low',
    headline: 'Simplify dense sentence syntax and define non-target jargon inline',
    evidence: 'Abedi (2006) Linguistic Modification: Unnecessary syntactic complexity depresses performance without testing the target construct.',
    doneWhen: 'Sentences are direct and concise, and non-target vocabulary is briefly glossed while preserving authentic disciplinary terms.',
  },
  C4: {
    impact: 'medium',
    headline: 'Fix prerequisite ordering and eliminate forward-reference dependencies',
    evidence: 'van Merriënboer & Kirschner (2018) 4C/ID & Torus IA: Asking learners to apply a concept or formula introduced only in a later section breaks self-paced progression.',
    doneWhen: 'Sections and items progress from foundational concepts to synthesis without requiring unintroduced later material.',
  },
  C5: {
    impact: 'medium',
    headline: 'Supply referenced diagrams, datasets, time limits, or submission rules inline',
    evidence: 'CP-05 Spatial Contiguity & QM Standard 5: Placeholder links ("Image source link: [blank]") or hidden attempt rules block task completion.',
    doneWhen: 'All referenced visuals, datasets, attempt policies, and constraints appear directly beside the task.',
  },
  M1: {
    impact: 'medium',
    headline: 'Place explanatory visuals adjacent to text and remove split-attention clutter',
    evidence: 'Mayer (2021) Spatial Contiguity & Coherence Principles (d ≈ 0.72–0.86) + Noetel et al. (2022): Placing figures next to referencing steps cuts split attention (while synchronized captions/transcripts are always preserved).',
    doneWhen: 'Explanatory figures/tables sit directly adjacent to the prose referencing them without decorative clutter or appendix-only detours.',
  },
  M2: {
    impact: 'medium',
    headline: 'Replace filename/blank alt text and add captions, headings, & accessible links',
    evidence: 'WCAG 2.2 AA & CAST UDL 3.0 (CP-07): Filename alt text ("image_final_v2.png"), uncaptioned media, headerless tables, or bare "click here" links block screen-reader and multimodal access.',
    doneWhen: 'Images carry pedagogical alt text conveying the key relationship, media includes captions/transcripts, tables have header rows, and links use descriptive text.',
  },

  // --- Prior Knowledge (PK-1) ---
  'PK-1': {
    impact: 'medium',
    headline: 'Triage hidden prerequisites and bridge cohort prior-knowledge gaps',
    evidence: 'Ausubel (1968), Nathan et al. (2001) Expert Blind Spot, & Ambrose et al. (2010): ~70% of implicit notation, tool, and conceptual prerequisites go unstated by domain experts.',
    doneWhen: 'Surfaced prerequisites are triaged (or unneeded ones deleted) and any cohort gaps are bridged via an inline refresher or foundational LO.',
  },

  // --- Upstream Design Goals (DG-01..04 · Unscored 0-pt Advisory Checks per D9) ---
  'DG-01': {
    impact: 'low',
    headline: 'Clarify target learner audience, instructional setting, and design constraints',
    evidence: 'Wiggins & McTighe (2005) Backward Design & Dick, Carey, & Carey (2015): Grounding audience readiness, role context, and time/tool constraints prevents downstream scope mismatch.',
    doneWhen: 'Target learner cohort, setting, and operational constraints are stated explicitly enough to anchor instructional decisions.',
  },
  'DG-02': {
    impact: 'low',
    headline: 'State the intended real-world capability or performance change and for whom',
    evidence: 'Mager (1997) & Moore (2017) Action Mapping: Specifying what learners should do differently in authentic tasks separates purposeful instruction from topic coverage.',
    doneWhen: 'States the concrete capability, decision, or performance shift the module intends to produce for learners.',
  },
  'DG-03': {
    impact: 'low',
    headline: 'Specify an observable indicator showing whether the design goal was achieved',
    evidence: 'Mislevy et al. (2003) Evidence-Centered Design & UbD Stage 2: Design goals require a plausible transfer or performance signal to verify impact.',
    doneWhen: 'Identifies an observable behavior, task outcome, or transfer indicator demonstrating goal attainment.',
  },
  'DG-04': {
    impact: 'low',
    headline: 'Link every upstream design goal to at least one actionable Learning Objective',
    evidence: 'Biggs & Tang (2011) Constructive Alignment & CMU OLI Torus Architecture: Unlinked design goals become orphan aspirations never practiced or assessed.',
    doneWhen: 'At least one measurable Learning Objective directly operationalizes this upstream design goal.',
  },
};

export function getCheckGuidance(checkId, status = 'revise') {
  const cleanId = String(checkId || '').trim().toUpperCase();
  const base = CHECK_GUIDANCE_MAP[cleanId] || {
    impact: 'medium',
    headline: `Resolve ${cleanId} learning-engineering check`,
    evidence: 'Grounded in Evidence-Centered Design (Mislevy et al., 2003) and KLI alignment principles (Koedinger et al., 2012).',
    doneWhen: 'The unit satisfies the observable criterion for this check upon Recheck.',
  };

  const effectiveImpact = status === 'minor_risk' ? 'low' : base.impact;
  const impactRank = effectiveImpact === 'high' ? 1 : effectiveImpact === 'medium' ? 2 : 3;

  return {
    impact: effectiveImpact, // 'high' | 'medium' | 'low'
    impactRank,
    headline: base.headline,
    evidence: base.evidence,
    doneWhen: base.doneWhen,
  };
}
