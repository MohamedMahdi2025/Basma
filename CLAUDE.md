# Best Gas Attendance (نظام الحضور) — working notes

Geofenced check-in / check-out for الناقل الأفضل للغاز head office. Same
architecture as `bestgas-cash-collection/app`: one static `index.html` (PWA)
on GitHub Pages, a Google Apps Script web app, a Google Sheet as the database.
Independent deployment; shares nothing with the other systems.

- Live: <https://besgasksa.github.io/BG-attendance/> (repo `BesGasKSA/BG-attendance`, public)
- Script `1e2oWAEY-G12L1MdtVHGDizyspELxu7qxVmvrd0orRQ3Z5mwbCVlReCH_`, sheet
  `1bwklmSqzZzkfd4Pb5YGBQ-WnPhDbAbXk4j80HTDF6mQ`, owner aboumahdi04@gmail.com
- Web app deployment `AKfycbz1XJ-WF6qnXiGtieQev6g53pAMThwCWhpp7r-pwbWtQi-ShJrpQIJUFHr17E3AryKG`
  (baked into `index.html`; update this one, never create a new one, or the URL changes)

## Layout

```
app/                     the public git repo
  index.html             the whole client, ar/en, RTL/LTR
  sw.js, manifest.webmanifest, icons/
  backend/*.gs           source of truth for the Apps Script code (no secrets)
  tests/harness.js       runs backend/*.gs in Node's vm + a software passkey
  tests/run.js           48 end-to-end checks — node tests/run.js
  tests/preview-server.js + preview-shims.js   local preview with the real backend
../apps-script/          clasp folder (PRIVATE, not in git)
  Secrets.js             SETUP_KEY_HASH;  SETUP-KEY.txt holds the key itself
```

## Deploying

`bash tools/deploy.sh "what changed"`. It runs every `tests/*.js` and stops on the first one whose
last line lacks " 0 failed". Then it builds (`tools/build.js` XOR-encodes index.html and js/*.js into
../app), copies the backend files to ../apps-script, and runs `clasp push`. Next it runs
`clasp deploy -i <fixed id>`, checks that the backend answers JSON, pushes ../app (GitHub Pages) and
commits src.
- The backend file list lives in three places: deploy.sh, tests/harness.js and
  ../apps-script/.clasp.json filePushOrder. Keep them in step when a .gs file is added.
- Rollback: `clasp deploy -i <id> -V <previous version>` (see `clasp deployments`), then revert the
  ../app commit.
- Deploy outside the check-in peaks (07:30-08:30 and 16:30-17:30 Riyadh).

`filePushOrder` pins Code.js first. Only scope is `spreadsheets.currentonly`;
adding any service that needs a new scope (UrlFetchApp, MailApp, openById)
makes every request return Google's HTML "authorisation needed" page until the
owner runs `authorize` in the editor again — deploy that only when the user can click.

## Security model (what is actually enforced, server side)

- **Enrollment:** HR issues a one-time activation code (8 chars, 72 h, 5 tries,
  stored hashed). The code + a new platform passkey binds one device; enrolling
  again retires every earlier passkey. Admin "unlink device" revokes and kills sessions.
- **Every punch** needs a fresh WebAuthn assertion with user verification
  (Face ID / fingerprint), over a single-use 3-minute challenge issued for
  that punch type. P-256 ECDSA is implemented in `WebAuthn.gs` (BigInt,
  Jacobian, Shamir) and tested against Node crypto. Origin and RP ID hash are
  checked, sign counter must rise when non-zero (clone detection).
- **Geofence:** best of the recent GPS samples must be inside an assigned zone
  and accuracy ≤ `maxAccuracy`. Otherwise the attempt is stored as `rejected`.
- **Risk flags** (frozen samples, zero accuracy, stale fix, clock drift,
  impossible travel, new device, few samples, off hours, edge): ≥ threshold →
  counts but status `review` for HR. A browser cannot detect mock-location apps
  directly; these are the signals it can see.
- **Sessions:** HMAC-signed tokens (secret auto-created in script properties),
  12 h employee / 8 h HR+admin, revoked by bumping `tokenVer`.
- **Roles:** employee < hr < admin. HR: board, employees (only role employee),
  review, reports, manual corrections (never their own). Admin: zones,
  settings, device resets, roles.

RP ID is `besgasksa.github.io`, shared with every other BesGasKSA Pages site
(the cash-collection app is the same origin). Moving to a custom domain later
(e.g. attendance.bestgas.sa) means every employee re-enrolls, because passkeys
are bound to the RP ID. Set script properties `RP_ID` / `ORIGINS` then.

## Traps

- Safari only opens Face ID from a live user gesture, so the punch and sign-in
  challenges are **prefetched** (`schedulePunchPrefetch`) and `credentials.get`
  runs straight from `pointerup`. Adding an `await` before it breaks iPhones.
- History/report days before `createdAt` are skipped — otherwise a new hire is
  "absent" for the whole month.

## Speed and live data (2026-09-30)

Measured live with `diag` (POST `{action:'diag', setupKey, empNo}`; owner only): every
SpreadsheetApp read costs 250-900 ms whatever the tab size, a CacheService call ~50 ms,
the lock ~150 ms, and Google's own round trip ~2 s. So speed = fewer Sheet calls.

- PIN rounds use `sha256Js_` (plain JS). The old `Utilities.computeDigest` loop cost
  0.9-1.8 s per sign-in. A test pins it byte-equal to the service SHA-256; never change
  `pinHash_` output or every stored PIN stops working.
- `readAll_` is one `getDataRange().getValues()` call; `update_` keeps the request memo.
- Sign-in (`authBegin`, `authFinish`) sets `USE_TAB_CACHE_` and reads **employees and
  zones only** from a versioned CacheService copy (60 s). Every app write (`append_`,
  `update_`, `appendMany_`) and every hand edit (`onEdit` simple trigger) sets a new
  version, so changes show on the very next request. `update_` refuses rows from the copy.
  Credentials, punches and anything written under the lock are always read fresh.
  Row deletes/sorts by hand fire no onEdit: the 60 s expiry covers them. Never turn the
  copy on for an action that writes employees or zones.
- Since 2026-09-30 (later): every action in `READ_ONLY_ACTIONS` (Code.gs) reads all small tabs
  (`CACHED_TABS_`: everything except punches, audit, settings) from the versioned copy, token check included;
  one CacheService getAll fetches all copies (`prefetchTabs_`), big tabs are split in 90 KB parts. Sign-in
  uses the copy for employees and zones only (it writes credentials). Adding an action that writes to
  READ_ONLY_ACTIONS makes update_ throw "cached copy" - that is the guard working, remove it from the list.
  Copy expiry 300 s bounds only hand row deletes/sorts; edits and app writes show on the next request.
- Client: `apiFresh(action, payload, onData)` shows the last answer from memory at once and redraws only
  when the fresh one differs; any successful non-read action clears the memory; lock clears it too.
  After sign-in the app pre-loads myFile (and hrBootstrap for HR). HR lists come in one call, `hrBootstrap`.
- **Sheets converts text on write** ("2026-09-30" to a date, "08:00" to a time, "0501..." to a number, "=..." to
  a formula). `toRow_` writes every string with a leading apostrophe (stored as text); `cellDate_` reads back
  cells converted before that fix. The test harness sheet now mimics the conversion (`sheetValue`), so a raw
  write would fail the tests. This bug had stopped check-out on the live system until 2026-09-30 @16.
- Settings cache is 120 s (cleared on save and on hand edits of the settings tab).
- The site: each build stamps `BUILD`, `version.json` and the SW cache name; the page
  checks `version.json` on open, on resume and every minute (since 2026-10-08: the user wants phones
  updated instantly). Signed out it reloads at once; signed in it reloads by itself as soon as
  `updateSafeNow()` holds (no punch in flight `S.busy`, no drawer, no focused field, nothing typed for
  60 s), and shows the update bar meanwhile. Navigation is fetched `no-store`.

## HR (Phase 1, live 2026-09-30)

Files: `backend/Hr.gs` (all HR actions), `js/my-file.js` ("ملفي" tab), `js/hr-console.js`
(tab "hr", opened by `#hr`), tests `tests/hr.js` (`node tests/hr.js`). The two js files load
on demand (`loadScript`, `lazyScreen` in index.html) so the check-in screen never waits;
`build.js` XOR-encodes each into `app/js/`. hr-console needs my-file loaded first (shared
strings and `.mf-kv` / `.mf-hist` styles).

Tabs: employees, departments, positions, empPrivate, compensation, jobHistory, documents.
`compensation` and `jobHistory` are append-only and effective-dated.

Who sees what (enforced in `buildFile_` and each action, never in the page):
- employee: own file, own package, own private data and documents
- manager / department head (`manages_`: manager chain or head of the dept or a parent):
  job, JD, history of their people; never `comp`, `priv`, `documents` (keys absent, not empty)
- hr: everything; admin: everything except salaries unless also `payroll` (`hrRolesSave`)
- payroll (extra role, admin grants): salaries and private data, approves packages
Rules: a salary change needs a second person (`second_approver_required`), nobody proposes,
approves, imports or changes the bank account of themselves (`cannot_change_own_salary`,
`cannot_import_self`, `cannot_change_own_bank`), HR cannot edit an admin record.
KSA checks: `expat_contract_fixed` (Art. 37), `probation_too_long` (> 180 days, Art. 53),
`leave_below_minimum` (< 21, Art. 109); Saudization in `hrDirectory` (Nitaqat weights).

Import: client parses Excel with SheetJS (cdnjs xlsx 0.18.5), maps Arabic or English headers
(`COLS` in hr-console.js), skips blank rows and maps server row numbers back to Excel rows.
Server re-validates everything and commits all or nothing; salaries arrive `pending`.
Arabic counts go through `plural(n, 'people'|'days'|'rows')`; never "3 موظف".

## HR (Phase 2, live 2026-09-30): leave and requests

`backend/Leave.gs`, `js/requests.js` (form with live `requestQuote`, list, printable letters; loaded
before hr-console), tests `tests/leave.js`. Tabs `requests`, `holidays`; employees gained
`leaveOpeningDays/Date`, `resignedOn`, `lastWorkingDay`. Plan: docs/superpowers/plans/2026-09-30-hr-phase2-leave-requests.md.
- Chains: leave, correction, resignation = manager then hr; letter, data change = hr; advance = hr then
  payroll (never the line manager). Manager step skipped with no active manager. Nobody acts on their
  own request or on two steps of one request. Rejecting needs a note. Final approval re-runs `quote_`.
- Annual balance: opening (carried over) + accrual (21/yr, 30 after 5 years, contract days if higher,
  paused on approved unpaid) - approved; pending reserved. **Without an opening balance accrual starts at
  the go-live (createdAt), not the hire date** (`openingMissing` tells the employee), so HR must load the
  old system's balances (import columns leaveOpeningDays / leaveOpeningDate, or the Leave section).
- Attendance: `offIndex_` (one read of requests + holidays) feeds `summarizeDay_(..., off)` in board,
  report and history: approved leave = 'leave', holiday = 'holiday' (work on it is overtime). The home
  screen passes no `off`, so sign-in reads nothing new.
- Numbers: LV/LT/AD/AC/DC/RS-YYYY-00001 via `nextRef_(kind, refsOf_(tab))` (never reuses a number already in
  the sheet). Prefixes renameable with the `refPrefixes` setting (JSON).

## HR (Phase 3, live 2026-09-30): payroll

`backend/Payroll.gs`, `js/payroll.js` (HR section "الرواتب" and the payslip in "ملفي"), tests `tests/payroll.js`.
Tabs `payrollRuns`, `payslips`, `adjustments`. Plan: docs/superpowers/plans/2026-09-30-hr-phase3-payroll.md.
- `calcSlip_` itemises every line: package on the month's last day (monthly/30, partial months by days),
  unpaid and sick-tier leave, absence (setting deductAbsence), late minutes (deductLateMinutes, off),
  Art. 107 overtime from `overtime_hours` adjustments (or attendance with payOvertimeFromAttendance),
  GOSI by cohort and month (legacy 9.75/11.75; new law steps each July to 11.75/13.75; non-Saudi 0/2),
  advance instalments until repaid (repaid = locked payslip lines), fines capped at 5 days (Art. 70),
  deductions capped at 50% of wage due (advances deferred first).
- Draft by hr or payroll; approved and locked by a payroll holder who did not prepare or last recalculate.
  Locked is final: no recalc, no adjustments for that month. Payslips show to employees only when locked.
- Email: `payrollEmail` uses Microsoft Graph with script properties M365_TENANT, M365_CLIENT_ID,
  M365_CLIENT_SECRET, M365_SENDER. **Also needs `https://www.googleapis.com/auth/script.external_request`
  in appsscript.json oauthScopes and the owner re-running `authorize`** (deploy that only when the user can
  click, or every request breaks). Until then it answers email_not_configured; it never uses Gmail.

## HR (Phase 4, live 2026-09-30): performance

`backend/Performance.gs`, `js/performance.js` (card in "ملفي", section "الأداء": team view for managers,
cycle console for HR), tests `tests/performance.js`. Tabs perfCycles, kpis, reviews, feedback360.
Plan: docs/superpowers/plans/2026-09-30-hr-phase4-performance.md.
- Stages setup > goals > midyear > review > calibration > closed, moved by HR. KPIs 3-7, weights 5-50,
  total 100, set by the manager or HR (never by the employee). Overall = kpiWeight x weighted KPI score +
  compWeight x competency average (70/30 default). Calibration to another rating needs a note (shown to
  the employee only as "adjusted"; the note stays with HR). Closing fills finals from the rounded overall.
- The employee sees manager scores and the final rating only when closed. 360: groups of peers or reports
  appear only with 3+ answers, comments never carry names, raw answers are never returned by the API.
- Action names must be letters only (handle_ regex), so 360 actions are feedbackLaunch / Submit / Results.

## Management dashboard (live 2026-09-30)

`backend/Dashboard.gs` (`api_dashboard`: one call, parts wrapped in `dashSafe_` so one failing block
does not blank the page), `js/dashboard.js` (section "لوحة الإدارة", first in the HR console), tests
`tests/dashboard.js`. Access: HR, admin, payroll, and the new extra role `executive` (admin grants it
with hrRolesSave). Money blocks (payroll cost, leave and end-of-service liabilities, advances) only for
hr, payroll, executive; admin alone sees none; no individual salary or IBAN leaves the server.
Periods up to 92 days, compared with the previous period of the same length.
Chart colours validated with the dataviz validator on the white card: #2E7D4F / #C98500 / #2a78d6
(the brand #4D6D51 fails the chroma floor as a series colour). Charts are plain SVG/CSS, LTR inside,
with hover tooltips and a table view per card. `saudizationTarget` setting draws the Nitaqat target.
Trap: never name a dashboard class `.hero` (index.html uses it for the check-in radar).

## Reports centre (live 2026-09-30)

`backend/Reports.gs` (catalogue `REPORTS`, one function per report in `REPORT_FNS`), `js/reports.js` (section "التقارير" in the
HR console), tests `tests/reports.js`. 18 reports in six groups. Access: 'people' (HR, admin, executive, payroll, managers for
their team only: row-level security in `reportScope_`), 'money' (HR and payroll, per person), 'cost' (HR, payroll, executive,
totals only), 'audit' (HR, admin). Managers never see advances or the leave liability column. Money reports write salary_view.
- Every report returns columns [{key, type, sum, group}], rows, checks (error / warn / info with counts) and a chart hint.
- Export = `reportExport`: the server runs the report again, keeps the columns the viewer chose (`keepColumns_`), numbers it
  RPT-YYYY-00001 and stores a SHA-256 of id + params + column keys + rows in tab `reportLog`. `reportReview` is a second person
  (never the maker); `reportVerify` says whether a fingerprint matches and whether a re-run today would give the same rows.
- Client files: Excel (SheetJS, Info sheet, SUM formulas with cached values, number formats with "-" zeros and bracketed
  negatives, RTL), CSV with BOM, PDF/print (A4, watermark with viewer name/no./time/ref, Gregorian + Hijri, QR of "ref|hash"
  via cdnjs qrcodejs, page x / y in the @page footer, signature lines).
- Shared chart kit: dashboard.js exports `window.Viz` (tile, card, hbars, cols, lineChart, wireTips...). Load dashboard.js first.
- Every drawer (index.html `drawer()`) has a close (x) button, Escape and tap-outside; do not build panels without it.

## People programmes (live 2026-09-30, from the installed HR skills)

`backend/Engage.gs`, `js/engage.js` (cards in "ملفي", HR console sections onboarding / plans / engagement / policies),
tests `tests/engage.js`. Tabs onboarding, surveys, surveyAnswers, policies, policyAcks, devPlans. Refs ONB, SRV, POL, IDP, PIP.
- Onboarding: HR starts an 18-task 30-60-90 plan (`ONB_TEMPLATE`, due dates from the hire date, probation review day 80,
  outcome day 89, Art. 53). Owners hr / manager / employee / it; each ticks only their own (HR ticks IT's, only HR skips).
- Pulse survey: eNPS + 5 statements + comment. **Anonymous by design**: surveyAnswers has no employee id; the voter list is
  a sorted set of HMAC hashes on the survey row (so row order cannot tie a vote to an answer); results, departments and
  tenure bands with fewer than `MIN_GROUP` (5) answers are hidden; comments shuffled and only when the survey reaches 5.
  (The sheet owner's Google version history could still correlate edit times; say so if asked.)
- Policies: versioned; any change to the text bumps the version and asks everyone again; HR sees coverage and who is missing.
  Starter texts in engage.js (attendance, conduct, anti-harassment, confidentiality/PDPL, leave) for HR to edit.
- Plans: IDP (up to 2 years) or PIP (30-90 days incl. extensions, a measure per goal, reason and support required), written by
  the manager or HR, never by the person; check-ins by manager/HR; employee acknowledges; outcome only by HR.
- Report `pay_equity` (Reports.gs): average package per position by gender and Saudi/non-Saudi, gap %, warn at 10%.
- Trap (again): String.replace turns `$$` into `$` in inserted code; tests/run.js now fails on `$(...).forEach`.

## Compliance and daily work (live 2026-09-30, from docs/research/2026-09-30-hr-gap-study.md)

`backend/Compliance.gs`, `js/compliance.js` (HR console section "الامتثال" for hr/payroll; delegation drawer from the inbox),
the bell "مهامي" in index.html (`loadTasks`/`openTasks`, action `myTasks`), tests `tests/compliance.js`.
Tabs delegations (DLG), wpsLog (WPS), salaryRecon (REC). Setting `wpsDueDay` (10).
- Delegation: a manager (or HR for anyone) hands manager-step approvals to someone for up to 60 days, no overlaps;
  `canAct_` accepts `delegatedFor_`; the history records role 'delegate' + onBehalfOf. Nobody approves their own request.
- WPS: `wpsFile` for a locked run checks IBAN (mod 97), ID (1… Saudi, 2… iqama), net > 0, basic > 0; zero payslips are
  skipped and listed. Tracker generated -> uploaded (bank/Mudad ref) -> confirmed by someone else. Excel columns follow
  common WPS files; **confirm the exact template with the bank / Mudad before the first upload**.
- Reconciliation: GOSI wage = basic + housing, Qiwa = basic; > 1 SAR difference is a mismatch; `payrollApprove` fails
  `recon_open` while a mismatch for that month is open; closing needs a note and a second person.
- Calendar: GOSI registration 15 days, Qiwa contract documentation, expiries (90 days), payroll/WPS by month, open recon,
  Saudization vs target. Rule details from vendor summaries: verify with HRSD / Qiwa / GOSI.

## The v2 shell (design system v2, built 2026-10-01; docs/research/2026-09-30-hr-ui-design-study.md)

index.html `renderShell` draws a cream sidebar with the areas in `AREAS` (seven at first; 14 since the 2026-10-20
lifecycle menu: 12 in the sidebar, profile and account in its foot) plus a top bar. The top bar holds the Ctrl K search,
an attendance chip, the bell, the language switch and an avatar menu. On phones the sidebar becomes a drawer and a
bottom bar appears, with check-in in the centre. `AREAS` lists each area's sub-pages, and each sub-page has an `ok()`
role predicate: `R()` gives the file roles, plus `isHr`, `isAdmin` and `salaryOk`. An admin alone sees no pay pages,
which matches the server. A sub-page is one of four kinds:
- `sec`: an HR console section, via `HrConsole.section(id, body)`;
- `adm`: an old admin screen in `#admBody`;
- `files` + `run`: a lazily loaded module;
- a plain `run`.

`goArea(area, sub)` routes everything, and the URL hash is `#area/sub`; the old `#hr` and `#file` still work. The
check-in radar is `time:punch` (renderHome renders into `view()`); `onPunch()` replaces the old `S.tab === 'home'`
checks.
- `taskDest(task)` maps a bell task to a page: an HR `sec` goes through `SEC_DEST`, and personal tasks go to
  growth:me or profile. Nav counts come from the same myTasks answer.
- `themeLast()` keeps `<style id="dsv2">` last in head, after each module's own style.
- The employee panel (hr-console `openEmp`) has a lifecycle strip from hire to clearance; each stage links to its
  screen.
- New module files: js/home.js (role-aware home with the gauge) and js/ops.js (shifts, relations, custody,
  offboarding, `Ops.myCards` in the profile).
- Settings: admin `settingsSave` also takes the HR keys, writes them as text, and answers `bad_setting` with the
  `key`. The form is in admSettings.
- Tests: 13 suites plus `tests/sim50.js`, a 50-employee company that runs every cycle and the access matrix.

## Workforce analytics (dashboard, 2026-10-01)

`api_dashboard` computes it only when called with `analytics: 1` (home does not send it). It covers:
- 12-month turnover, split voluntary and other, plus first-year attrition;
- tenure;
- span of control;
- cohort retention at 3, 6 and 12 months;
- retention indicators (0-5 signals, each with its reason).

Rules:
- The indicators never read gender, nationality, Saudi status, age or the private file; a test flips those and
  expects identical output.
- Names are visible to the hr role only.
- Groups under 5 people show counts only, for anyone who is not HR.
- Voluntary leaver = `resignedOn`, an approved resignation, or a clearance with reason `resignation`.

## SaaS direction

The plan for licensing the system to many companies is in docs/research/2026-10-01-saas-multitenant-design.md.
The recommendation is one Node + PostgreSQL platform in a KSA region that reuses backend/*.gs through a storage
adapter (all data access is in a few Code.gs helpers). Best Gas would be company one. The owner has not decided yet.

## White-label company profile (2026-10-03, SaaS groundwork)

Settings `companyNameAr/En`, `companyShortAr/En`, `companyCr` (10 digits), `companyVat` (15, 3...3) and
`companyAddressAr/En` are validated in Admin.gs `companySettings_`, with the card "ملف الشركة" in admin settings.
- They reach the client as `company` in the home payload (`companyOf_`).
- The client names the employer only through `coName(lang)`, `coShort(lang)` and `coMeta(lang)` (CR · VAT ·
  address for letterheads). The profile is remembered on the device (`store('co')`), so the sign-in wordmark
  shows it too.
- No module may contain a literal company name. `grep -rn "Best Gas\|الناقل الأفضل" js/` must stay empty.
- The logo file is cream on transparent (made for pine screens), so it was nearly invisible on white printed
  pages. `logoInk()` returns a copy inked #4D6D51 on a canvas at start-up; every printed document uses it.
- The logo image itself still says Best Gas: per-company logo upload is a platform (Phase 2) item.

## Phone app wrapper and iPhone location (2026-10-19)

`../native/` is a Capacitor 8 wrapper that loads the live site. Plugins: native geolocation and `capacitor-native-settings`.
`index.html` defines `BGNative.openSettings()` and swaps `navigator.geolocation` for the native plugin only inside the
wrapper; `tests/native-bridge.js` covers it. The iPhone App Store build needs the owner's Apple Developer account, so read
`../native/README.md` before touching it. A web page cannot open iPhone Settings (Apple blocks `App-Prefs:`), so on the web
the check-in card shows a 3-step guide (`locIos*`) and re-checks on return. `locDiag()` prints a one-line diagnostic under the
check-in title. iPhone `err:1` with `perm:prompt` means Location Services or Safari Websites is off at the iPhone level.
Phone layout: `<style id="dsfb">` (≤900px), page picker sheet `openPagePicker`, REA evidence in
docs/research/2026-10-19-mobile-design-rea.md.

## Wave 4 modules (2026-10-19 / 20)

Screens live in `js/wave4.js`, built on the Wave 2 kit (`window.W2K` from wave2.js; load list `W4_FILES`). The knowledge base
is in wave2.js because the ticket form is there. Backends were added to the existing files, so the .gs file list is
unchanged:
- **Shifts.gs:** open shifts and swaps (`shiftOffers`, OSH).
- **Recruitment.gs:**
  - careers page (`careerPosts`); public actions `careersList` and `careersApply`;
  - workforce plan (`workforcePlans`);
  - internal mobility (`careerPaths`).
- **Performance.gs:**
  - 1:1s and goals (`oneOnOnes`, `goals`);
  - 9-box and succession (`potentialRatings`, `successionPlans`).
- **Engage.gs:**
  - survey builder (questionsJson as `{ items, audience }`);
  - pre-boarding `welcome`;
  - `perks`.
- **HelpDesk.gs:** knowledge base (`kbArticles`, KB).
- **Payroll.gs:** Art. 77 in `api_eosQuote`.
- **Admin.gs:** `rolesOverview` and `dataExport`.
- **Reports.gs:** group `talent`.

The public careers page is `#careers` (`js/careers.js`, loaded from `boot()` before sign-in). Scratch helper for
registering a module: `reg.js` in the session scratchpad. It inserts tabs, refs, actions, `SEC_DEST`, `MINE_DEST`, icons and
`SUB_ICON` right after each object's opening brace.

## Kiosk QR and scheduled reports (2026-10-20 / 21)

- **Kiosk QR** (Attendance.gs, `js/kiosk.js`, admin screen in wave4.js): a tablet at `#kiosk/<setup>` shows an HMAC code
  that rotates every 20 s. The phone scans it and the code goes with the normal Face ID / PIN punch, standing in for the
  GPS fix. A usable fix far from the zone gives `qr_far`. Design: docs/research/2026-10-20-kiosk-qr-design.md.
- **Scheduled reports** (Reports.gs `reportSubs`, screens in reports.js, page `insights:schedules`):
  - the report runs as each recipient at send time;
  - pay reports cannot be scheduled and money columns are dropped from every send;
  - each send is logged in the export log with format `email`;
  - sending is lazy, after write requests, like the digest, through `graphSend_` (which now takes attachments).

  Design: docs/research/2026-10-21-scheduled-reports-design.md.
- **Monthly history** (Reports.gs `snapshots`, screen in wave4.js `SnapHistory`, page `insights:history`):
  - a frozen month-end record per person plus month totals;
  - stored in 40 KB parts with a SHA-256 check;
  - kinds final / rebuilt / provisional, taken lazily after write requests.

  It lives in Reports.gs on purpose: the end of Dashboard.gs is scanned by a test that forbids gender and nationality
  in the retention-score code. Design: docs/research/2026-10-21-history-snapshots-design.md.

## SaaS tenancy: Org ID and separate books (2026-10-22, owner's top priority)

Every company is an organisation with a numeric Org ID, and each has **its own spreadsheet**.
- Home org **1001** = this bound sheet. Its keys are unprefixed and nothing moved.
- Other orgs are reached through the Sheets REST API (`restBook_` in Code.gs) under the existing drive.file scope, so no
  re-authorisation was needed.
- `handle_` calls `setOrg_(resolveOrg_())` first.
- Use `cache_()` instead of `CacheService.getScriptCache()`, and `orgKey_()` for any per-org script property.
- Tokens carry `o`.
- Sign-in actions need `orgId` (`ORG_REQUIRED_`).
- Platform actions: `orgCreate`, `orgList`, `orgSetStatus` (setup key); screen admin:platform.
- Tests use `B.raw()` for requests without an Org ID. `B.call()` adds 1001 like the app. Design:
  docs/research/2026-10-22-saas-tenancy-design.md.
- **Pay groups** (Payroll.gs end, `payGroups` tab, employee column `payGroupId`, run column `payGroupId`; page
  pay:paygroups):
  - one run per group per month;
  - closed groups by managers list, guarded by `runAccess_` on every run action;
  - attendance cut-off via `pgWindow_`, with `attFrom`/`attTo` on each slip;
  - month views add up all runs of the month.

  Design: docs/research/2026-10-21-pay-groups-design.md.
- **Public API and webhooks** (Admin.gs end; tabs `apiKeys`, `webhooks`, `webhookOutbox`; page admin:integrations):
  - read-only scoped keys stored as SHA-256;
  - `apiQuery` by POST, or GET through `doGet` for Power BI and CSV;
  - events from `whTap_` in `append_`/`update_`/`updateMany_`, delivered by `whSweep_` with HMAC signatures and
    backoff.

  Design: docs/research/2026-10-22-api-webhooks-design.md. `tests/syntax.js` parses every client script, because a
  lost backslash once blanked the app in the preview.
- **Design tokens** (REA study docs/research/2026-10-22-design-system-rea.md):
  - type scale 11 12 13 14 16 18 20 24 28 32 40 48 56;
  - radii 2 4 6 8 12 16 24 and pill;
  - gaps on a 4 px grid;
  - drop shadows only through `var(--e1…--e4)`, defined in the first `:root`.

  Never add new literal sizes; the codemod and measure scripts are in the session scratchpad `tokens/`.
- **Company logo and colours** (docs/research/2026-10-22-company-branding.md):
  - each organisation has its own logo (tab `branding`, `logoSave`/`orgLogo`) and brand colour (`brandSave`);
  - the client builds the whole palette in `brandPalette`/`applyBrand` as one `#brandTheme` sheet covering the base,
    v2 and dark scopes;
  - every green shade is `var(--g-RRGGBB,#RRGGBB)` (`GREEN_LITERALS`); status greens stay green;
  - never add a raw brand green; `tests/brand.js` fails on one.

## Live office map (2026-10-23, after Roam; docs/research/2026-10-23-roam-office-map.md)

Page `time:office` (`js/presence.js`, `api_officeMap` + `api_presenceSet` at the end of Attendance.gs, tab `presenceNotes`):
one room per zone with who is checked in there, then remote / work trip / left / away. Colleagues get presence only ("away"
hides leave and absence); `day` (status, late, leave type) only for HR/admin/executive, a manager's own people and yourself.
"My status" is ≤ 60 chars with an optional end time. Remote work requests (`remote`, RW) and the total rewards statement
(`myTotalRewards`, button in the payslip card) landed the same day. Tests: tests/presence.js.

## Visual workflow designer (2026-10-23)

Admin > approval flows > "Edit flow" opens a designer (js/flows.js `editFlow`). It has a palette of approver kinds (drag or
tap), a canvas (drag to reorder, Alt+arrows, Delete), an inspector (kind, person, conditions, SLA) and "try it". Try it calls
`flowPreview`, which runs the draft through `flowClean_` (the same checks as `flowSave`) and `flowResolve_` (the same
resolution `flowPlan_` uses for real requests), so the preview cannot drift from reality. Tests: tests/flowdesign.js.
Trap: W2K/flows `fld()` injects its own id into the control, so never look a field up by an id you wrote inside `fld()`;
use a data attribute.

## Owner-key connectors (2026-10-23 / 24; owner steps in docs/OWNER-STEPS.md §3, 3a, 3b, 7)

All four are complete code, off until a Script property (and, for the first two, an admin switch) is set. Tests: tests/connectors.js
(outbound calls answered by a fake). The preview server sets placeholder IDs and answers the Claude API with a canned reply.
- **AI HR assistant** (HelpDesk.gs end, `aiAsk`/`aiStatus`, page `requests:ask` = js/assistant.js, shown when home `ai` is true):
  Claude API over UrlFetchApp (Apps Script has no SDK), model claude-opus-5-5, effort low, `fallbacks: 'default'`, policies and
  KB in a cached system block, the asker's own record in a second block. 20 a day per person; nothing stored but counts.
  Property ANTHROPIC_API_KEY + setting aiAssistant.
- **WhatsApp digest** (Payroll.gs `waConfig_`/`waPhone_`/`waSend_`, admin `waTest`): the daily digest's second channel, an
  approved template with only the count. Each channel has its own switch (notifyDigest, whatsappDigest).
- **SSO** (Admin.gs `api_ssoLogin`, client `ssoStart`/`ssoButtons`/`ssoReturn` in index.html): implicit-flow popup back to
  the app's own URL, no provider library. Google: tokeninfo + aud (+ optional hd). Microsoft: Graph /me must accept the token
  and its appid/tid must be ours. One active employee with that e-mail, else `sso_no_account`. Session kind = 'pw'.
- **Device punches** (Admin.gs `api_devicePunch`, API key scope `device`): status ok, source device, idempotent per minute.
Trap: never use the class `.me` (or `.bot`) inside a module: index.html styles `.me` as position:absolute.

## GPS, speed and SaaS sign-in (2026-10-26)

- **Geofence** (Attendance.gs `evaluateGeo_`, tests/geo.js): every recent sample is judged; the most accurate sample inside a
  zone within `maxAccuracy` is the fix. A good reading whose accuracy circle reaches up to 50 m (never more than half the
  radius) into the zone counts, flagged `edge_outside` (40, so HR reviews it). Duplicate readings (same lat/lng/acc/t) count
  once. `static_precise` (+10): frozen readings claiming under 20 m, the fake-location pattern; Wi-Fi repeats stay below review.
- **Phone location** (index.html `startWatch`): a GPS watch with no timeout plus a network watch side by side (GPS used to be
  switched off for a minute after a 15 s timeout indoors). `punchSamples()` waits up to 5 s for a fresh reading after Face ID,
  then sends the newest reading of the last 2 minutes rather than nothing.
- **Speed** (Code.gs): `settings_()` is memoised per request (`SETTINGS_MEMO_`, cleared by any settings write and by
  `settingsForget_()`); `append_` adds the new row to the request memo (`READ_LEN_`) instead of forcing a re-read;
  `readQuick_(tab)` reads a small tab from the versioned cache copy without memoising it (remote-day check on sign-in and home).
  Profile script: scratchpad `profile.js` (counts sheet reads, cache, lock, properties per action).
- **SaaS sign-in**: with no Org ID on the device the app shows the platform identity (`CO_PLATFORM`, `platformMark()`, the
  default blue). Typing an Org ID previews that company's name, logo and colour; "change organisation" calls `platformReset()`.
  Title and manifest are neutral.
- **Home smart insights** (home.js `insights`/`insightsHtml`, card `#hmIns`): up to five explained nudges from the person's own
  data, each with one action; plus a ring of today's hours on the shift card. Trap: dsv3's `body.v2-on :is(.hm-card…)` paints
  cards white; the shift card keeps its pine with `.hm-card.hm-clock.hm-clock`.
- **Tappable numbers (2026-10-27)**: every home number opens its breakdown. KPI tiles (`kTile` go), the headline figures
  (`factBox`), today's gauge, insight rows (`rowTap`) and the day squares (`dayDrawer`: times, late, hours, leave/holiday,
  correction request). Bell tasks acted on from a profile card scroll to it (`TASK_SPOT` + `jumpToSpot`). Audit of every
  task's destination: scratchpad `taskaudit.js`. Manager and HR insight cards: `teamInsights` (office map + team leave, own
  people only) and `companyInsights` (dashboard today + 14 days + compliance calendar).
- **Tiles on every screen** (index.html `tileJumps`, run from the label observer): a `.db-tile` with no `data-go` opens the nearest list, table or card after its row (`tileTarget`), scrolled to and flashed; a tile with nothing below stays plain.
- **Sign-in is always the platform's** (2026-10-27): `gateOn()` (called by `gateBrand()` and `splash()`) applies the platform colour, mark, name and title on every pre-sign-in screen, even when the device remembers an organisation; `gateOff()` in `enterApp` applies the company look. `S.gate = !S.token` at start-up stops a flash of company colours; `setCompany` and `applyLang` respect `S.gate`. Typing an Org ID names the company in text only.
- **6-digit PIN by default** (2026-10-27): `enterApp` sends anyone without a device PIN (`!usesPin()`, older Face-ID-only phones, keys without a PIN, password sessions) to `renderPinSetup` first: a required full-screen PIN choice (no "later"), the same `pinEnrollBegin`/`pinEnrollFinish` as the old optional `offerPin`. Skipped only when the company has device keys off for that kind of device (`pinNA:<org>:<kind>`). After it, the lock screen is the PIN pad.
- **Security headers (REA audit 2026-11-01)**: every third-party file has Subresource Integrity (`SRI` map + `sri(el, url)` in index.html, static `<link>`s carry `integrity`); a new CDN file needs its sha384 added or it will not load. Head meta CSP `object-src none; base-uri self; form-action self; upgrade-insecure-requests` and a referrer policy; build.js copies head `<meta>`s into the loader. Loader, theme-color and manifest colours are the neutral #142236.
- **Platform icons**: icon-512/192, apple-touch-icon and favicon-48 are the neutral fingerprint (Phosphor glyph U+E23E), rendered
  from scratchpad `icon.html` in headless Chrome; `platformMark()` draws the same glyph once the Phosphor font is loaded.

## BASMA, logo themes, Org creation, employee numbers (2026-11-03)

- **Name and mark:** the platform is **BASMA (بصمة)**. `CO_PLATFORM`, the title, the manifest and every icon use it. The mark
  (`BASMA_MARK` in index.html, a fingerprint inside a location pin) is generated by scratchpad `basma/make.js`. The same mark
  is in the Android launcher icons and splash screens.
- **Platform console (`#platform`):** a navy sign-in screen (`.plx-*` CSS, `platformSection` in wave4.js), organisation cards,
  and a lock button that drops the key from memory.
- **Theme from the logo:** uploading a logo runs `logoPalette()` (the main colour plus a second one at least 40° of hue away)
  and saves both with `brandSave` `{color, accent, from:'logo'}`. The accent drives `--signal`. A company with a logo but no
  saved colour is themed from the logo on the device (`logoAutoTheme`). The manual picker is still an override.
- **New organisation:**
  - It needs the unified national number (`unn`: 10 digits, starts with 7). The CR is optional. One organisation per UNN.
  - A creation that fails is marked `failed`, which does not block a retry.
  - Once the setup key matches (`PLATFORM_OK_`), the platform owner sees the real error (`detail`), including Google's message.
  - The org spreadsheet is created through UrlFetchApp, so **the owner must run `authorize` once in the Apps Script editor**
    to grant `script.external_request`. Until then the error is `needs_owner_authorization`.
- **Employee numbers:**
  - Settings `empNoPrefix` (A-Z, 0-9, -), `empNoDigits` and `empNoStart` control the format.
  - A blank number (new employee, hire, import row, first administrator) gets `nextEmpNos_()`: one above the highest number in
    use with that prefix, read under the lock.
  - Sign-in accepts the number without its prefix (`empByNo_`), so phones keep the number pad. Tests: tests/empno.js.
- **Phone integrity:** Android 1.2.0 sends `integ` with punches (rooted, emulator, hook tools, re-signed app, Android's
  fake-location mark). `integrityFlags_` scores it in Attendance.gs; a fake-location reading, hook tools, a re-signed app or an
  emulator each send the punch to HR review.

## BASMA's home moved (2026-11-04)

- **Live:** <https://mohamedmahdi2025.github.io/> (repo `MohamedMahdi2025/mohamedmahdi2025.github.io`, public, GitHub
  Pages from `main`). The platform console is `#platform` there.
- **Code:** `MohamedMahdi2025/Basma`, private.
  - `main`: this src repo; deploy.sh pushes it every time.
  - `native`: the phone app.
  - `site`: a copy of the published site.
- **Old link:** `besgasksa.github.io/BG-attendance` is still pushed (deploy.sh: `home` then `origin`) while people move.
- **Two domains:** passkeys and PINs belong to a domain. CONFIG.ORIGINS lists both. The client sends `host` with every
  request; `cfg_().rpId` is that host when it is one of ours. `checkAuthData_` accepts the rpIdHash of either domain.
- **One-tap move:** on the old domain, a signed-in person sees `moveOffer`, but only once the new home answers its
  `version.json`. `moveCode` issues their own activation code, and the new link opens at `#move/<org>/<empNo>/<code>` with
  activation filled in. That enrolment retires the old device. Tests: tests/move.js.
- **When everyone has moved:** replace the old repo with the redirect page prepared in `../app-redirect`.
- **Android 1.3.0:** loads the new home; allowNavigation covers both domains.

## Owner clean start and redesign study (2026-11-17)

- **Demo purge done on org 1001:** 7,631 ledgered rows removed.
- **Clean start** (Demo.gs, owner setup key, home organisation only):
  - `node tools/demo-load.js people` lists the employees.
  - `node tools/demo-load.js reset <empNo>` keeps that employee, deletes every other one and every row that names
    them in a person column (`RESET_PERSON_COLS_`), and blanks manager and department-head links. It also empties
    the payroll books (`RESET_PAY_TABS_`). Audit and settings stay.
  - Run on 2026-11-17, keeping 1000.
- **Next salary load:** with one employee left, the two-person payroll rules (second approver, never your own salary)
  need a second HR or payroll person before the history can be loaded and approved.
- **clasp on this PC:** installed, but not logged in. v174 went live through the Apps Script editor, so `deploy.sh`
  stops at `clasp push` until `clasp login` succeeds.
- **Redesign study:** docs/research/2026-11-17-system-redesign-rea.md, with evidence files beside it. It proposes
  6 spaces plus one Inbox and Search, keeping the lifecycle order inside People. Phase 0 fixes are listed there.

## Wave 7, tenancy audit, platform address (2026-11-08)

- **Wave 7** (`backend/Wave7.gs`, `js/wave7.js`, `tests/wave7.js`): payroll budget vs actual with a year-end forecast
  (`payBudgets`, page pay:budget), Nitaqat simulator (insights:nitaqat; names and wages only for hr/payroll), e-signature
  (`signRequests`, requests:signatures; SHA-256 of the text + HMAC seal, typed full name, nobody signs what they requested),
  automation rules (`autoRules`/`autoTasks`, requests:autotasks; `autoSweep_` after writes, hourly; a 'before' rule stays due
  until the event, an 'after' rule only within 14 days). Trap again: never look up a field by an id written inside `fld()`.
- **Separation rules:** `setOrg_` clears the memo, prefetched copies and the learned tab list when the organisation changes.
  Outbound mail (`mailConfig_`) and WhatsApp (`waConfig_`) read only `o<id>:` keys for other organisations; the unprefixed
  keys are the home organisation's. tests/tenancy.js covers both.
- **Speed:** REST appends use `values:append` (no read of audit/punches to write a line); header width is remembered
  (`hdr:v1:` cache key); a read-only action with no learned tab list preloads every small tab in ≤ 2 batchGets; tab copies
  are queued and saved in one putAll in `handle_`'s finally (`flushStore_`). Punches: sign-in, check-in and the today views
  read only the newest rows (`readTail_`, `punchesSince_` in Attendance.gs): the answer is trusted only when the oldest row read
  was written (createdAt) more than a day before the window starts, the window grows 400 / 2000 / 8000 rows, and anything
  unproven falls back to the full read. The batch preload never fetches `GROWING_TABS_` (punches, audit). Tests: tests/punchtail.js.
  **Trap:** `TZ=Asia/Riyadh date` in Git Bash prints UTC. Use `node -e "new Date().toLocaleString('en-GB',{timeZone:'Asia/Riyadh'})"`.
  The basma-deploy-guard hook refuses any Bash command containing "deploy" inside 07:30-08:30 and 16:30-17:30 Riyadh, even a grep.
- **Red team (tests/redteam.js, runs on every deploy in under 2 s):** plants canary values (another person's IBAN, national ID,
  salary, payslip, signed-document text, a second organisation's data), then calls EVERY action as an employee, a manager and an
  executive with every known id and searches every answer for a canary; replays all writes in a fork and fails if a row was
  created for the victim or already approved, or any role / manager / contact / device field changed (mass assignment); presents
  each organisation's session to the other for every action; calls everything with no token; forges and tampers tokens; throws
  27 hostile webhook URLs at `whUrlOk_`. Rules it enforces: executives cannot model one named person in `nitaqatSim`; groups under 5
  people hide their pay in `budgetView` from non-HR; e-signature digest v2 covers kind + title + body (`signDigest_`, column `v`;
  older rows keep the body-only digest); id_expiry / doc_expiry automation rules go to HR only (`AUTO_PRIVATE_`); unknown employee
  numbers are throttled org-wide (`scanGuard_`, 60 per 10 min). `whUrlOk_` accepts only a public DNS name on 443/8443 (no userinfo,
  no IP form, no wildcard-DNS service). **PIN sign-in (`pinLogin`, decided 2026-11-08):** wrong guesses are counted per device. A request carrying the device id of one of the person's own enrolled devices has its own budget (cache, `pinx:`); every other request shares the long-lived stranger budget on the newest credential row (doubling up to 24 h), so a stranger cannot lock the real phone. A device enrolled before device ids existed, one whose site data was cleared (including Safari purging web storage) and a borrowed phone still use the stranger budget and can still be locked by a stranger. The audit line records `device: own|other`, so the owner can count how many attempts come from enrolled devices.
- **Small groups for cost views (2026-11-08):** anyone without payroll access (an executive) never sees a group of fewer than 5 people's pay. `reportNarrowCheck_` refuses a filter that leaves fewer than 5 people (`group_too_small`), `reportFoldSmall_` / `foldSmallRows_` fold department rows under 5 into one row (additive columns summed, ratios blanked) inside `runReport_` (so exports and scheduled sends too), `dashCost_` does the same for the dashboard, `budgetView` and `nitaqatSim` have their own masks. The hr role and payroll see everything. The red team measures it with a distinctive value on a one-person department (70123.45) and an executive who runs every report with every filter.
- **Compression before encoding (2026-11-09):** build.js deflates the page and every js/*.js module BEFORE the XOR layer (the XOR made
  the bytes look random, so the host's gzip/Brotli could not shrink them). The loader and each module carry a minified tiny-inflate
  (tools/vendor/tiny-inflate.js, MIT) as `window.__bgz`, defined once per window, so a tab on an older page can still run a newer
  module. `squeeze()` proves at build time that the browser decoder reproduces every page and module byte for byte, or the build
  refuses. Page 544 KB -> 169 KB before encoding; index.html 804 KB -> 254 KB; all modules about 2.2 MB -> 761 KB.
- **Platform page policy:** `platform.html` has a hash-based script policy (`PLAT_CSP` in build.js: only the loader's and the page's
  inline scripts by SHA-256, same-origin files, cdnjs; `'unsafe-eval'` stays because modules run through eval; no `'unsafe-inline'`),
  so injected `<script>`, `onerror=` and `javascript:` do nothing there. The company app keeps the weaker policy on purpose: its print
  windows (doc.js, reports.js QR, payroll/ops/requests print-on-load) use inline scripts and the Android/iOS wrappers cannot be tested
  from here. Never add an inline `on*=` handler: use `data-act` (one listener in index.html). **Trap:** tests/preview-server.js now
  rewrites the API address for `/platform.html` too; before that fix the page called the LIVE Apps Script, so never type a setup key
  into a preview page without first checking `API_URL` is `/api`.
- **Platform address:** build.js writes `platform.html` (same app, hub icon/manifest/colour/title in the head before and after
  decoding); index.html's loader sends `#platform` there. Hub assets are `?v=3`.

## Design system v6 "Quiet luxury" (2026-11-14)

`<style id="dsv6">` in index.html (after dsv5; `themeLast` loads it last, before `brandTheme`) is now the look of the whole product:
one warm paper (`--paper`), ink type, the company colour only on the current page mark, tab underline, focus ring and the deep-brand
primary button; everything else derives from `--ink`/`--paper` through `color-mix` (`--q-hair`, `--q-tray`, `--q-sh…`), so every
organisation's palette and the dark appearance fall out of the same rules. Rules worth knowing:
- Tiles sit in a **tray** (`.db-tiles/.kpis/.stats/.hm-kpis` get padding and a hairline; the tiles inside a smaller radius) and the first
  tile of each group is ink with paper text. Icon coins inside tiles are mono (tray + ink); no rainbow tints, no gradients, no glows.
- Controls are pills; the primary is `--q-brand-ink` (brand mixed 78% with ink); a trailing icon in a primary button sits in its own coin.
- Tabs (`.v2-views`) are underline tabs. Fields are wells (ink 2.5% over the card) with a brand ring on focus. Drawers float off the
  edge on desktop (12px margin, 24px radius) under a blurred ink scrim.
- A fixed `body.v2-on::after` grain (SVG noise, 4.5%) gives the paper feel; it is pointer-events none and off in print.
- **Sign-in** (`.gate`) is warm charcoal with brass instruments (the watch and the x-ray mark recoloured through `.bw`/`.xr-*`
  overrides) and the form on a paper sheet; the welcome `.wl` and the platform console `.plx` share the charcoal (#14120F) and gold.
  The loader and `theme-color` are #14120F too (build.js).
- **Artwork** in `img/` (published by build.js, WebP, transparent): `empty-desk.webp` behind every `.empty`/`.db-empty`/`.cr-empty`
  (the icon is hidden), `welcome-door.webp` on the pre-boarding `.wl-card` and the public careers landing. Generated 2026-11-13; the
  Gamma account was used because Higgsfield had no credits. Keep new artwork in the same cream/pine/amber flat style.
- Phones (≤900px) reuse the same material: `--m-sep/--m-tint` map to the hairline and tray; the bottom bar's centre button is ink.
- Trap: the older layers (dsv3 tints, dsv4 gradients, dsv5 pills) are still in the file and win on specificity wherever dsv6 is
  silent, so a new component should be styled in dsv6 with the `html body.v2-on` prefix (and `!important` where dsv5 used it).
- **Location with a deadline (2026-11-15):** `geoOnce()` (index.html, location section) is the one way to ask for a single position outside
  the check-in watch: GPS for 12 s, then a network/Wi-Fi answer for 8 s, a refusal stops at once. "Use my location" on the zones map uses it,
  shows "Finding your location…" meanwhile, falls back to the check-in screen's reading when one is under two minutes old, and names the
  reason on failure (blocked / timed out / unavailable). Before this it asked for GPS with no timeout and could wait forever in silence.
  Map tiles (`img.leaflet-tile`) are excluded from the lazy-image observer. Tests: tests/geo-once.js.

## Payroll preparation wizard (2026-11-24; docs/research/2026-11-24-payroll-prep-wizard-rea.md)

A company run (not demo, not imported) is prepared in nine steps before it can be approved: working days in the attendance
window (`pgWindow_`), employee status (suspended, leave, unpaid, sick), new hires, leavers (last day, final settlement),
package changes, additions (each needing a document), deductions, review against last month, then approval.
- Backend (Payroll.gs end): `prepBuild_` works out each step from the run's payslips; `payrollPrep` (read-only) returns the
  steps, `payrollPrepConfirm` confirms one. Run column `prepJson` keeps `{steps:{key:{by,at,sig,count,note}}, support}`.
- A step opens only when every earlier one is done. Each confirmation stores a fingerprint (`prepSig_`) of what was shown; when
  the data changes later (recalculation, new adjustment, package) that step turns stale, opens again and every later step locks.
  The page sends the fingerprint it showed (`prep_changed` otherwise). Adjustments typed after the last calculation block steps
  6-8 with `recalc_needed`. Step 8 blocks only on a negative net; people with no approved package are listed, not blocked.
- `payrollApprove` needs every step done (`prep_incomplete`), and nobody who confirmed a step may approve
  (`second_approver_required`). Documents typed in step 6 count as approval support.
- Page: js/payroll.js `prepWizard` (opens after "create run" and from the run page banner `prepBanner`); step 9 hands over to
  `approveWizard`. The run page hides "approve" until the eight steps are done.
- Tests: tests/payroll.js "Preparation wizard". tests/harness.js marks the steps confirmed by the preparer for older tests
  that approve directly (`noAutoPrep: true` turns that off).

## Redesign phases 2-4 and readability (2026-11-30; study docs/research/2026-11-17-system-redesign-rea.md)

Phases 0 and 1 shipped earlier (267e0de, eda5956; `newNav` is on by default since the owner's 2026-11-18 call). This pass is
client-only (no backend change, so nothing to send to Railway). Tests: tests/redesign.js.
- **Today (§5.3):** company roles see their own day first and the company block below it (`#hmCoBody`); the Company / Me toggle is
  gone. The wisdom and "on this day" card is off until the person turns it on (`store('hmDaily')`, link at the foot of Today).
  Pinned shortcuts: "Pin shortcuts" on Today picks up to 6 from `SHORTCUTS` (only pages the person may open), stored per
  organisation and person (`scKey()`), on this device only.
- **Trust (§5.4):** cancelling a request from the list needs a second tap; each payslip deduction (absence, late, unpaid, sick,
  fine, GOSI) has a "Why?" with the rule, a link to the attendance days and an objection path (`whyHtml` in payroll.js; hidden in
  print). Receipt, explained refusal, connection status and bulk-approve confirmation already existed.
- **Arabic-first (§5.5):** avatar menu > digits switches Arabic-Indic / Latin for this person (`store('digits')`, `arabDigits()`,
  `LOCALE()`, and a text observer `digitWatch()` that skips inputs, code and anything `dir="ltr"`, so IDs and IBANs stay Latin).
  A per-organisation default needs a settings key in the backend (Railway) and is not done. Arabic line height 1.65 / 1.7,
  no letter-spacing on Arabic, `.num` and `bdi` isolated. Hijri was already on every printed document (doc.js `dates`).
- **Readability (owner: "black fonts can't display"):** dark appearance puts dark ink on the light dark-mode brand (primary
  buttons), darkens the fixed light tints of older modules (`.mcal`, `.tbl th`, `.lvg-day`, `.pf-stages`), and keeps table heads
  and footers in ink. Under it, `contrastGuard()` (index.html, after each render, 350 ms debounce) switches any text below 3:1
  against its real background to ink or white. It is a safety net for logo palettes and inline styles; fix the CSS when it fires.
  Preview check: `/pvtoken/E2001` (any seeded id) gives a session for that person; the sweep script audited every page of
  employee, manager, HR+payroll and admin at 1440 and 375 px in light and dark.
- **Phase 5 (one design layer) is not started:** 17 design layers, about 230k characters of CSS, 944 `!important`.
