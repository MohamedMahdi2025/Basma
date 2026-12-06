# BASMA gap review: every research recommendation against the code (2026-12-06)

**Owner's request:** "use the most advanced REA function, review and check all missing functions and add directly."

**Method.** Every recommendation was listed from the 29 studies in this folder. That covers the 2026-11-17 redesign REA
and its three evidence files, the gap studies of 09-30, 10-04, 10-14, 10-20 and 10-25, the KSA documentation studies, and
the payroll wizard, pay-item and variance studies. Each recommendation was then checked in `index.html`, `js/*.js` and
`backend/*.gs`. Four passes ran in parallel, each required to point at a function or line for every verdict.

**Headline.** Breadth is no longer the gap. All 14 rows of the 10-25 world-class check are built, as are redesign
phases 0–4 and the nine-step payroll wizard. What is left falls into three groups:
- trust and polish items that can be built now;
- items that need a **new database table or column**;
- items that wait on the owner's keys or partner agreements.

**Stop rule (from the brief).** Since the move to Railway + Supabase, every tab and column is a Postgres table or column:
`railway-deploy/platform/migrations/*_tabs_*.sql` is generated from `Code.gs` SHEETS/HEADERS. A new tab or column is
therefore a database change, and those items stop here for the parent session. Settings keys are rows, not columns, so
they are fine.

## A. Built in this pass, ranked by value to a Saudi HR/payroll customer

| # | Item | Source | Why it matters in KSA | Status |
|---|---|---|---|---|
| 1 | **Payroll integrity checks in wizard step 8.** Checks for: an IBAN shared by two people (ghost employee); a payslip in another live run of the month; days paid after the last working day; more than 30 paid days; the same adjustment typed twice; a missing or invalid IBAN (WPS will refuse it); a missing national ID; more than 60 overtime hours (Art. 106: 720 a year); basic + housing changed, so the GOSI wage must be updated before the Mudad file. With any flag, step 8 needs a written note. | Variance REA P2 fraud flags; prep-wizard REA (GOSI flag, IBAN/ID in step 8) | These are the standard payroll fraud checks and the usual Mudad mismatch. Auditors ask for them. | done |
| 2 | **Exception request carries the punch reading.** "Request a correction" from a refused punch pre-fills the date, the type, the distance past the zone edge and the accuracy. | Redesign §5.4.2; KSA review theme 1 | False "out of range" is the top complaint in Saudi app reviews. | done |
| 3 | **Qiwa/GOSI reconciliation shown inside payroll step 8.** Open mismatches for the month are listed with a link, before approval fails on `recon_open`. | Redesign §5.4.6; KSA 12 | Compliance is the first thing owners buy on. | done |
| 4 | **Leave balance explains itself.** A "How is this worked out?" breakdown shows: opening + accrued since date (rate per year) − taken = balance, then − pending = available. It cites Art. 109 and the 21/30-day rule. | Redesign §5.4.4; KSA theme 4 | Leave-balance disputes are a top complaint. | done |
| 5 | **Undo on request cancel.** After the second tap, a 10-second "Undo" toast appears before the cancel is sent. | Redesign §5.4.5; KSA theme 5 (leave lost twice to one tap) | Protection from mistakes. | done |
| 6 | **Payroll run has a URL** (`#pay/runs/<id>`), so a reload keeps it and the second approver can be sent a link. | Redesign Phase 0 (left out of 267e0de) | Two-person approval needs a link to share. | done |
| 7 | **The screen Excel says what it is.** It is labelled "Copy of this screen (not an official report)", distinct from the fingerprinted report export. | Basma audit #13 | Stops a screen copy passing for an audited record. | done |
| 8 | **English-remnant check.** A test fails when an Arabic UI string contains a Latin word that is not on the allowed list (brand names, codes, units). | Redesign §5.5 | Rivals ship English leftovers under the Arabic locale. | done |
| 9 | **Home task card error state.** `tasksInto` shows retry on failure instead of a skeleton. | Basma audit (last of the 13 callbacks) | Stability. | done |
| 10 | **Skip link** to the main content for keyboard and screen-reader users. | 10-23 accessibility REA (regression) | Government accessibility audits check it. | done |

## B. Buildable without a database change, not done in this pass (next candidates)

| Item | Source | Value | Note |
|---|---|---|---|
| Arabic-Indic digits in printed documents (doc.js hard-codes `nu-latn`) | §5.5 | Med | Print windows sit outside `digitWatch`, so pass the digit choice in. |
| `<bdi>` coverage in doc.js, engage, performance, careers | §5.5 | Med | Mechanical, but it touches many templates. |
| Punch receipt kept in Me → time history | §5.4.1 | Med | `myHistory` must return acc and ref; check that first. |
| Variance thresholds per company (`varPct`/`varMin` settings) | Variance P2 | Med | Settings keys only. |
| Insurer add/delete moves as CSV | 10-04 P1-2 | Med | From `insMoves`. Insurer-specific templates need the insurer's file spec. |
| Hijri offset setting (Umm al-Qura drift) | KSA §3 | Low-med | Settings key. |
| Expired mandatory certificate warning on roster assignment | 09-30 | Med | The data exists in Training.gs. |
| Release notes on the update bar | KSA 7, DOC | Low-med | Needs a notes file per build. |
| Help drawer per screen ("؟") | DOC | Med | Mostly content writing. |
| Unified inbox with decide-in-place for every kind | §5.2 | Med-high | Four tabs today. Large client job. |
| **Phase 5: one design layer** | §5.7 | Low direct, high for future work | 24 style blocks, about 1,160 `!important`. The plan needs a full-page screenshot diff for every role at 1440 and 390 px in light and dark: 3–4 days of its own, best as a dedicated session. |

## C. Needs a database change (new table or column): stop for the parent session

| Item | Source | Value | Change needed |
|---|---|---|---|
| Qiwa contract documentation status (documented / pending / rejected + reference) | 10-04 P1-20 | **High**: since April 2026 a Saudi counts in Nitaqat only with a Qiwa-documented contract | 2 columns on employees |
| Shift rotation patterns (4-on/4-off, 2-2-3) | 10-04 P1-7 | Med-high for 24-hour stations | New `shiftPatterns` tab |
| KPI threshold alerts and saved dashboards per role | 10-04 P1-14 | Med | New `alertRules` tab; e-mail delivery also needs the M365 key |
| Ordered learning paths per position | 10-25 #8 | Med | New `learningPaths` tab |
| Custom request types with their own fields | KSA | Med | New tab |
| GOSI in-kind housing flag and GCC home rates | KSA | Med | Package column + rate table |
| Before/after recalculation diff | Variance P2 | Med | Snapshot table |
| PDPL data inventory and purge of ex-employees | 09-30 | High | Inventory tab, plus retention periods from the owner |

## D. Needs the owner's decision or an outside service

| Item | Waiting on |
|---|---|
| Colleague search for every employee (the UI already promises it) | Owner: which fields employees may see; then a limited directory endpoint (no schema change) |
| Offline punch queue | Owner: accepting late-sent punches stamped with device time is an anti-fraud policy call |
| Smart punch reminders (shift end; arrival needs the native app) | Owner OK on push frequency; a scheduled backend job |
| Art. 138 work-injury pay tiers | Legal: GOSI pays the daily allowance. Injury days are already paid leave, never absence (`offIndex_`). |
| Maternity pay by service (old Art. 151) | Legal check: the 2025 amendment gives 12 weeks fully paid, so the old half/full split may be obsolete |
| Leave carry-over cap and encashment | Owner policy (Art. 109/111 limits) |
| Mudad, GOSI, Qiwa, Muqeem live APIs; Tameeni; Nafath | Partner agreements |
| E-mail, WhatsApp, AI assistant, SSO, Drive attachments | Owner keys and the `authorize` click (docs/OWNER-STEPS.md) |
| Company deletion certificate (PDPL exit) | Owner: retention policy |
| Trust page, DPA, SLA, published pricing | Owner (legal and commercial) |
| CV screening with AI | API key + PDPL position on automated candidate decisions |

## E. Not built on purpose

- **Year-end leave forfeiture:** Art. 109 forbids forfeiting or cashing out leave during service.
- **Offline punches without a policy:** they would defeat the anti-fraud checks. The kiosk QR already works with a weak
  signal.
