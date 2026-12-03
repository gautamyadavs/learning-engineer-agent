/**
 * Permission-clean sample documents for testing Track 1 (Objectives Only),
 * Track 2 (Assessment / Quiz across multiple item formats), and the Missing-LO Pre-Review Gate.
 */
export const SAMPLE_DOCUMENTS = [
  {
    id: 'sample-lo-regression-ai',
    track: 'objectives_only',
    title: 'Module 2 Learning Objectives — Regression Diagnostics & AI Feedback',
    badge: 'Track 1 · Objectives Only',
    description:
      'Contains planted flaws: unobservable verbs ("Understand", "Appreciate"), instructor-centered framing, a 4-verb compound objective, an ambiguous dual-track condition, and an inline orientation note.',
    linkedLoMarkdown: '',
    markdown: `# Module 2: Regression Diagnostics & AI-Assisted Feedback

## Learning Objectives

Mechanism preview for Module 3: shrinkage estimators and cross-validation trade bias for lower variance on small samples.

By the end of this module, learners will be able to:

- **LO1.** Understand the core assumptions of ordinary least squares linear regression.
- **LO2.** Instructors will cover how to read residual-versus-fitted plots and Q-Q plots in R or Python.
- **LO3.** Build a multiple regression model, diagnose heteroscedasticity, write an APA technical memo, and design an automated peer-review rubric.
- **LO4.** Implement or trace a residual-diagnostic script on an observational housing dataset.
- **LO5.** Given a student data-analysis paragraph, an analytic rubric, and an AI-generated critique, evaluate whether the AI comment accurately cites evidence from the student's work without using another AI tool.
- **LO6.** Appreciate the importance of algorithmic fairness when interpreting predictive model errors across demographic subgroups.
`,
  },
  {
    id: 'sample-quiz-mixed-formats',
    track: 'assessment_quiz',
    title: 'Module 2 Formative & Checkpoint Quiz — Mixed Item Formats (6 Questions)',
    badge: 'Track 2 · Mixed Quiz (MCQ, CATA, Numeric, OE)',
    description:
      'Tests all Track 2 dimensions: swapped KLI answer key (S3 Ready gate blocker), aid contradiction (A4), All-of-the-above & key-length cues, early-formative CATA, Numeric tolerance/units gap, circular rubric, and missing distractor feedback.',
    linkedLoMarkdown: `## Target Learning Objectives
- **LO1:** Diagnose violations of linear regression assumptions from residual-versus-fitted plots.
- **LO2:** Given a student draft, rubric, and AI comment, evaluate whether the comment addresses the cited rubric criterion without using another AI tool.
- **LO3:** Distinguish Facts, Skills, and Principles in the KLI framework when designing practice activities.
- **LO4:** Compute ordinary least squares residuals from fitted linear equations.`,
    markdown: `# Module 2 Quiz: Diagnostics, KLI & AI Feedback Review

Purpose: Formative practice quiz for Module 2 learners.

### Q1 (LO2 · MCQ)
Which of the following checks should an instructor perform before releasing an AI-generated comment to a student?
- A. Verify that the comment cites the intended rubric criterion
- B. Verify that the comment is factually accurate about the student's draft
- C. Verify that the tone focuses on the task rather than personal traits
- D. All of the above *

Feedback: Correct / Incorrect.

### Q2 (LO2 · MCQ)
You may paste the AI comments into ChatGPT to check them. A student's paragraph opens with a clear thesis sentence, yet the AI tool writes: "Your paragraph is missing a thesis." Which option best describes this failure?
- A. A tone error
- B. A formatting error
- C. A factual misreading of the student's text, because the comment contradicts the explicit opening thesis sentence and would mislead revision if shared unedited *
- D. A citation error

Feedback:
- A: Incorrect.
- B: Incorrect.
- C: Correct.
- D: Incorrect.

### Q3 (LO3 · LBD_MCQ)
Using the KLI framework (Koedinger, Corbett, & Perfetti, 2012), what type of knowledge Component is targeted when students explain the causal interrelationships among variables in photosynthesis in their own words?
- A. Fact
- B. Skill *
- C. Principle

Feedback:
- A: Incorrect. Facts involve verbatim recall.
- B: Correct. Skills involve understanding the conceptual interrelationships among elements within a larger causal structure.
- C: Incorrect. Principles involve executing step-by-step procedural tasks.

### Q4 (LO1 · Check All That Apply — Formative)
Which visual patterns in a residualplot indicate violation of linear regression assumptions?
- [x] Funnel-shaped spread increasing with fitted values
- [x] Systematic curved U-shape across fitted values
- [ ] Random horizontal cloud centered around zero
- [x] Extreme high-leverage outlier distorting the slope
- [ ] All of the above

Scoring: All-or-nothing (1 pt only if exact combination is checked, 0 pts otherwise).
Feedback: Incorrect — try again!

### Q5 (LO4 · Numeric Input)
Given the fitted regression line y_hat = 2.5x + 1.4, compute the residual e_i = y_i - y_hat_i for an observation at x = 3.3 with observed outcome y = 11.0.
Answer: 1.35

Feedback: The answer is 1.35.

### Q6 (LO1 · Open-Ended)
Examine the residual plot from the regional housing dataset and write 150 words diagnosing any assumption violations and recommending a remedy.

Scoring Rubric:
| Level | Criteria |
| --- | --- |
| 4 - Excellent | Demonstrates excellent statistical insight into the residual plot. |
| 3 - Good | Demonstrates good insight with minor gaps. |
| 2 - Fair | Shows partial understanding. |
| 1 - Poor | Little to no understanding shown. |
`,
  },
  {
    id: 'sample-lesson-active-page',
    track: 'lesson_activity',
    title: "Module 3 Lesson Page — Bayes' Rule, Worked Screening Example & Inline Practice",
    badge: 'Track 3 · Lesson / Activity Page',
    description:
      'Tests all Track 3 dimensions: worked-step denominator slip (I1 Ready-Blocker), unmotivated formula (I2), pre-attempt key spoiler (P2), bare KR & missing Submit-and-Compare anchor (P4), All-of-the-above foil (P5), spatial-contiguity split (M1), and filename alt text + uncaptioned video + "click here" link (M2).',
    linkedLoMarkdown: '',
    markdown: `# Module 3.2: Updating Clinical Screening Beliefs with Natural Frequencies

## Learning Objectives
- **LO1:** Compute posterior probabilities for clinical diagnostic tests using natural-frequency trees and Bayes' rule.
- **LO2:** Explain why low disease prevalence produces a high false-positive share even when test sensitivity and specificity exceed 90%.

## 3.2.1 Why Positive Screening Results Mislead Intuition

Memorize the formula P(D|+) = P(+|D) * P(D) / P(+) and apply it whenever you see probability numbers.

### Worked Example: Routine Clinic Screening (1% Prevalence)
Suppose a condition affects **1% of screened adults** (10 out of 1,000), a rapid test has **90% sensitivity** (detects 9 of the 10 true cases), and **90.9% specificity** (produces 90 false positives among the 990 healthy adults):
- **Step 1 (Subgoal — Split Cohort by Base Rate):** Out of 1,000 adults, 10 have the condition and 990 do not.
- **Step 2 (Subgoal — Count Positive Detections in Each Branch):** 9 of the 10 affected adults test positive, and 90 of the 990 healthy adults also test positive (false positives).
- **Step 3:** Divide 9 true positives by the 90 false positives: Posterior P(Disease | Positive) = 9 / 90 = 10.0%.

## 3.2.2 Visual Frequency Tree & Walkthrough Media

![image_final_v2.png](diagrams/frequency-tree.png) For the full hospital screening table, [click here](https://example.org/screening-rates).

[Video Walkthrough: Base-Rate Neglect (4:15, audio narration only — no captions or transcript)](https://example.org/video/base-rate) Compare this narration with Figure 3.1 at the bottom of the appendix.

## Learn by Doing 1 (LO1 · Inline MCQ)

Instructor Key Preview (shown above prompt): Correct Answer is B (20 out of 118 = 16.9%).

Out of 1,000 screened patients, 20 have Condition X (100% test positive -> 20 true positives) and 980 do not (10% false-positive rate -> 98 false positives). If a patient tests positive, what is the posterior probability they have Condition X?
- A. 90.0%, subtracting the 10% false-positive rate from 100%
- B. 16.9% (20 true positives divided by 118 total positive tests) *
- C. 2.0%, using the prior base rate without updating on the positive test
- D. All of the above

Feedback: Correct / Incorrect.

## Submit and Compare 2 (LO2 · Open Explanation)

In 2–3 sentences, explain to a worried patient why a 95%-accurate screening test can still yield mostly false positives when screening a rare condition (0.5% prevalence).

Self-Check Guidance: None provided — move on to the next page.
`,
  },
  {
    id: 'sample-full-module-telemetry',
    track: 'full_module',
    title: 'Module 4 Full Package — Tutor Telemetry, Inline Practice & Checkpoint Quiz',
    badge: 'Track 4 · Full Module (LOs + Lesson + Practice + Quiz)',
    description:
      'Tests all Track 4 dimensions: unobservable LO verb (O2), recall-only practice before trace-debugging quiz ("bait-and-switch" A3), worked-step metric error (I1 Ready-Blocker), pre-attempt spoiler & bare KR (P2, P4), wrong checkpoint key (S3 Ready-Blocker), All-of-the-above foil (IWF-09), forward-dependency sequence gap (C4), and filename alt text + "click here" link (M2).',
    linkedLoMarkdown: '',
    markdown: `# Module 4: Designing Step-Level Telemetry & Hint Diagnostics
 
## Learning Objectives
By the end of this module, learners will be able to:
- **LO1:** Understand how context_message, tool_message, and tutor_message pair via transaction_id to record learner attempts in interactive tutors.
- **LO2:** Diagnose rapid bottom-out hint abuse from step_duration_ms and hint_level interaction traces without external AI assistance.
- **KC 2.1:** Distinguish deliberate hypothesis-commit actions from uncommitted UI drag/hover events.

## 4.1 Aggregating Multi-Peer Logs Before Defining SAI Schemas
 Prerequisite Sequence Note: Apply the composite SAI schema from Section 4.2 (introduced on the next page) before reading this aggregation walkthrough.

![img_telemetry_01.png](diagrams/telemetry-pipeline.png) For the raw tutor CSV specification, [click here](https://example.org/datashop-schema).

## 4.2 Worked Example: Commit Boundaries & First-Attempt Accuracy
In a fraction-number-line tutor, a learner drags a slider 8 times to preview positions and then clicks **Check Answer** once at the exact target location (\`3/4\`):
- **Step 1 (Subgoal — Initialize Problem Context):** Emit \`context_message\` with \`problem_id: "frac_3_4"\` when the problem loads.
- **Step 2 (Subgoal — Capture Committed Attempt):** Emit \`tool_message\` (\`selection: "number_line", action: "check_answer", input: "3/4"\`) paired via \`transaction_id\` with \`tutor_message\` (\`outcome: "CORRECT", attempt_num: 1\`).
- **Step 3:** Compute First-Attempt Accuracy = 1 / 9 = 11.1% because the 8 slider adjustments before clicking Check Answer count as failed attempts.

## Learn by Doing 1 (LO1 · Inline Formative MCQ)
Answer Key Preview (shown above prompt): Choice A is correct.

When a learner clicks **Run Circuit Test** in an electronics lab and wires an ammeter in parallel instead of series, how should the tutor log this evaluated step?
- A. Pair a \`tool_message\` recording the committed \`SAI\` with a \`tutor_message\` recording \`outcome: "INCORRECT"\`, \`attempt_num: 1\`, \`kc_id\`, and \`bug_tag\` *
- B. Overwrite \`tool_message.input\` with \`"INCORRECT"\` and omit \`tutor_message\`
- C. Log 60 \`INCORRECT\` transactions per second while the cursor moves across the canvas

Feedback: Correct / Incorrect.

## Learn by Doing 2 (LO2 · Inline Practice)
Practice Prompt (Recall Only): Define the word "timestamp" in one sentence.

Self-Check Criteria: Verify that your response cites how timing fields (such as step_duration_ms across hint tiers) support trace interpretation.

## Module 4 Checkpoint Quiz (Summative — Graded)
Purpose: End-of-module graded checkpoint quiz (2 questions).

### Q1 (LO1 · MCQ)
A Parsons code-ordering tutor logs \`First-Attempt Accuracy: 0%\` for a student who rearranged blocks 6 times before clicking **Run Check** once with the completely valid solution. Which logging bug caused this metric?
- A. Including \`context_message\` at problem start automatically resets accuracy to zero *
- B. Logging intermediate block drags prior to **Run Check** as graded attempts violated the Commit Boundary Principle
- C. Serializing block order into \`tool_message.input\` corrupts PostgreSQL text columns

Feedback:
- A: Correct! Context messages reset first-attempt accuracy.
- B: Incorrect. Every drag gesture must increment graded attempt_num.
- C: Incorrect. Text columns store ordered strings cleanly.

### Q2 (LO2 · MCQ)
Inspecting a learner's trace on \`step_id: " fraction_common_denom "\`, you observe three consecutive \`HINT\` rows (\`hint_level: 1, 2, 3\`) with \`step_duration_ms\` of \`390 ms\`, \`410 ms\`, and \`450 ms\`, followed \`800 ms\` later by \`outcome: "CORRECT"\`. What behavior does this trace indicate?
- A. Rapid bottom-out hint abuse ("gaming the system") to copy the final hint answer without reading Tiers 1–2 *
- B. Careful metacognitive self-explanation across all three graduated hint tiers
- C. Careful independent derivation before consulting hints
- D. All of the above

Feedback:
- A: Correct! Sub-second intervals across all three hint tiers expose bottom-out hint gaming that aggregate accuracy hides.
- B: Incorrect. Reading and self-explaining conceptual hints requires multiple seconds per tier, not ~0.4 seconds.
- C: Incorrect. Three hint requests preceded the first attempt.
- D: Incorrect. Only one behavioral interpretation fits sub-second hint escalation.
`,
  },
  {
    id: 'sample-quiz-missing-los',
    track: 'assessment_quiz',
    title: 'Standalone Checkpoint Quiz (Missing Target LOs — Gate Demo)',
    badge: 'Pre-Review LO Gate Demo',
    description:
      'Demonstrates the 0-credit Missing-LO Pre-Review Gate: clicking Run AI Audit pauses cleanly before spending tokens and lets you paste LOs or draft candidate LOs.',
    linkedLoMarkdown: '',
    markdown: `# Quick Checkpoint: Experimental Design & Sampling

### Question 1 (MCQ)
A medical researcher assigns clinics at random to either an AI triage alert or standard care and measures patient wait time. What type of design is this?
- A. Cluster randomized controlled trial *
- B. Observational cohort study
- C. Case-control study
- D. Cross-sectional survey

Feedback:
- A: Correct! Randomizing intact clinics rather than individual patients defines a cluster RCT, preventing contamination within clinics.
- B: Incorrect. Clinics were actively randomized by the researcher rather than passively observed.
- C: Incorrect. Participants were not sampled retrospectively by outcome status.
- D: Incorrect. An intervention was randomly assigned rather than measured at a single snapshot.

### Question 2 (Ordering)
Drag and drop the steps of conducting a power analysis into order from top to bottom:
1. First, specify the minimum practically meaningful effect size (delta) based on domain context.
2. Set the target Type I error rate (alpha) and desired statistical power (1 - beta).
3. Estimate outcome variance and intraclass correlation from pilot or prior literature.
4. Finally, compute the required sample size per arm and adjust for anticipated attrition.

Grading: Exact position match only (all-or-nothing). Drag cards with mouse to reorder.
Feedback: Correct order is 1, 2, 3, 4.
`,
  },
  {
    id: 'sample-oli-tokamak-torus',
    track: 'assessment_quiz',
    title: 'CMU OLI Tokamak Authoring Table — Torus 3F+3S & DataShop Q-Matrix Demo',
    badge: 'Track 2 · OLI Tokamak (Torus + DataShop)',
    description:
      'Authentic CMU OLI Tokamak Google Docs | CustomElement | table demonstrating DataShop C1 blank-LO detection, CATA-01 formative CATA repair, Yue I-03 ungrounded Notebook stimulus detection, Torus 3F+3S coverage banner, and 1-click KC–LO CSV export.',
    linkedLoMarkdown: `## Target Learning Objectives
- **LO1:** Diagnose heteroscedasticity in linear regression residual plots and select valid inference remedies.
- **LO2:** Interpret Huber-White heteroscedasticity-consistent standard errors when testing regression slopes.`,
    markdown: `# OLI Torus Module 3 Practice & Checkpoint Pool (20-Minute Active Session)

| CustomElement | YouTube |
| --- | --- |
| URL | https://youtube.com/watch?v=oli-residual-demo |

| CustomElement | MCQ |
| --- | --- |
| Purpose | Formative |
| LO | |
| Stem | A residual-vs-fitted plot fans outward as fitted values increase. Which ordinary least squares (OLS) assumption is violated? |
| Choice1 | Constant error variance (homoscedasticity) |
| Feedback1 | Correct. |
| Choice2 | Zero conditional mean of predictors |
| Feedback2 | Incorrect. |
| Choice3 | Exact collinearity among predictors |
| Feedback3 | Incorrect. |
| Correct | Choice1 |

| CustomElement | CATA |
| --- | --- |
| Purpose | Formative |
| LO | LO1 |
| Stem | Which patterns in a residual plot indicate model misspecification? |
| Choice1 | Funnel-shaped vertical spread across fitted values |
| Choice2 | Systematic U-shaped curvature across fitted values |
| Choice3 | Symmetric random cloud centered around zero |
| Correct | Choice1, Choice2 |
| Incorrect_Feedback | Incorrect — try again! |

| CustomElement | Dropdown |
| --- | --- |
| Purpose | Summative |
| LO | LO2 |
| Stem | Under heteroscedasticity in large samples, [dropdown1] standard errors preserve valid confidence-interval coverage. |
| dropdown1-Choice1 | Huber-White robust (HC3) |
| dropdown1-Feedback1 | Correct — heteroscedasticity-consistent standard errors remain asymptotically valid under non-constant error variance. |
| dropdown1-Choice2 | Unadjusted homoscedastic OLS |
| dropdown1-Feedback2 | Unadjusted OLS standard errors assume constant variance and misstate Type I error rates under fan-shaped residuals. |
| dropdown1-Correct | dropdown1-Choice1 |

| CustomElement | Notebook |
| --- | --- |
| Purpose | Formative |
| LO | LO2 |
| Stem | What evidence would you look for in a regression output to decide whether heteroscedasticity overturns a statistically significant slope? |
| Correct_Feedback | Rubric (4 pts): (1) Compare OLS SE vs. HC3 robust SE (2 pts); (2) Recompute t-statistic and p-value against alpha = 0.05 (2 pts). |
`,
  },
];



