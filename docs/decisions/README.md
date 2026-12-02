# Architecture & Rubric Decision Records (ADRs)

One file per decision (`NNNN-short-title.md`).

| # | Decision | Status |
| --- | --- | --- |
| 0001 | Document import/export only (`.docx`, `.md`, `.txt` & rich paste) | Accepted |
| 0002 | Password-protected pilot access (`PBKDF2`) & provider-agnostic server-side LLM gate | Accepted |
| 0003 | Review, Apply, and Recheck are separate user clicks; Apply previews diff & saves a new version | Accepted |
| 0004 | Deterministic `/100` scoring & proposed vs. human-confirmed state | Accepted |
| 0008 | Two-level learner audit, Missing-LO gate, Track 1 (`objectives_only`) rubric & Prior Knowledge (`PK-1`) workflows | Accepted |
| 0009 | Track 2 (`assessment_quiz`) rubric, dedicated 14-pt Learner Feedback dimension, 7 item formats & `S3` Ready gate | Accepted |
| 0010 | Track 3 (`lesson_activity`) rubric (`20/24/32/18/6`), `I1` Accuracy Ready gate, Doer-Effect practice (`P1–P5`) & Multimedia/A11y (`M1–M2`) | Accepted |
| 0011 | Track 4 (`full_module`) rubric (`14/16/14/16/24/10/6`), non-mandatory checkpoint renormalization (`70→94`), triadic alignment (`A1–A5`) & dual `I1`+`S3` Ready gates | Accepted |
| 0012 | Cross-team reconciliation with Yue's Dev Decisions (`D1–D13`), unscored Design Goals (`DG-01..04`), `D6` unverified/completeness modes & Export Fix Brief | Accepted |
