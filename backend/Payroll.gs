/**
 * Payroll (Phase 3): the monthly run from package + attendance + leave, two people to approve,
 * payslips in "ملفي", WPS / bank rows, end of service, and payslip email through Microsoft 365.
 * Plan: docs/superpowers/plans/2026-09-30-hr-phase3-payroll.md
 */

// GOSI employee / employer % by cohort and month (Social Insurance Law; new law for first-time contributors from Jul 2024)
var GOSI_NEW = [['2024-07', 9.75, 11.75], ['2025-07', 10.25, 12.25], ['2026-07', 10.75, 12.75], ['2027-07', 11.25, 13.25], ['2028-07', 11.75, 13.75]];
var GOSI_LEGACY = [9.75, 11.75], GOSI_NON_SAUDI_ER = 2, GOSI_MIN = 1500, GOSI_MAX = 45000;
// GCC states other than KSA (ISO 2 and 3 letter codes): covered by the GCC extension, see calcSlip_
var GOSI_GCC = { KW: 1, KWT: 1, BH: 1, BHR: 1, QA: 1, QAT: 1, AE: 1, ARE: 1, OM: 1, OMN: 1 };
var ADJ_CODES = { bonus: 'earning', commission: 'earning', other_earning: 'earning', overtime_hours: 'hours', fine: 'deduction', other_deduction: 'deduction',
  reimbursement: 'earning', per_diem: 'earning', arrears: 'earning' }; // arrears: Wave5.gs retro pay // per_diem: an approved business trip (Leave.gs 'travel'), non-wage like reimbursement; an approved expense claim (Expenses.gs): paid with the salary, not wage (no GOSI, outside the Art. 93 base)
var ADJ_NON_WAGE = { reimbursement: 1, per_diem: 1 };
// additions that need a supporting document (an approval memo, a timesheet, an OT sheet) before the run can be approved
// (owner 2026-11-20); claims, trips and retro pay arrive already approved through their own requests
var PAY_SUPPORT_CODES = { overtime: 1, bonus: 1, commission: 1, incentive: 1, other_earning: 1 };
var ADJ_SYSTEM_ONLY = { reimbursement: 1, per_diem: 1, arrears: 1 }; // arrears: withdrawn with retroCancel // only written by an approved claim, never typed in payroll

function gosiRates_(isSaudi, cohort, month) {
  if (!isSaudi) return { emp: 0, er: GOSI_NON_SAUDI_ER, cohort: 'non_saudi' };
  if (cohort === 'new') { var r = GOSI_NEW[0]; GOSI_NEW.forEach(function (x) { if (month >= x[0]) r = x; }); return { emp: r[1], er: r[2], cohort: 'new' }; }
  return { emp: GOSI_LEGACY[0], er: GOSI_LEGACY[1], cohort: 'legacy' };
}
function monthLast_(m) { return addDays_(addDays_(m + '-01', 32).slice(0, 8) + '01', -1); }
function canPayroll_(me) { return !!me && (me.role === 'hr' || hasRole_(me, 'payroll')); }
function canApprovePayroll_(me) { return hasRole_(me, 'payroll'); }
function r2_(n) { return Math.round((Number(n) || 0) * 100) / 100; }

/** The approved package in force on `date`, from rows already read. */
function compOn_(empId, date, compRows) {
  var best = null;
  compRows.forEach(function (c) {
    if (c.empId !== empId || c.status !== 'approved' || String(c.effectiveFrom) > date) return;
    if (better_(c, best)) best = c;
  });
  return best ? compView_(best) : null;
}

/** Everything a run needs, read once. */
function payrollCtx_(month, gid) {
  var first = month + '-01', last = monthLast_(month), s = settings_();
  var grp = gid ? payGroups_()[gid] || null : null, win = pgWindow_(month, grp), from0 = minDate_(win.from, first);
  var byEmpDay = {};
  readAll_(SHEETS.PUNCH).forEach(function (p) {
    if (!isCounted_(p) || String(p.date) < from0 || String(p.date) > last) return;
    var k = p.empId + '|' + p.date; (byEmpDay[k] = byEmpDay[k] || []).push(p);
  });
  var priv = {}; readAll_(SHEETS.PRIV).forEach(function (p) { priv[p.empId] = p; });
  var advDone = {}; // repaid so far per advance, from locked payslips
  readAll_(SHEETS.SLIP).forEach(function (sl) {
    if (sl.status !== 'locked') return;
    lines_(sl).forEach(function (l) { if (l.code === 'advance' && l.ref) advDone[l.ref] = (advDone[l.ref] || 0) + l.amount; });
  });
  return { month: month, first: first, last: last, s: s, now: new Date(), today: today_(), comps: readAll_(SHEETS.COMP), reqs: readAll_(SHEETS.REQ),
    adjs: readAll_(SHEETS.ADJ).filter(function (a) { return a.month === month && a.status !== 'deleted' && !a.clearanceRef; }), lcCov: lcCovered_(), off: offIndex_(from0, last), win: win, group: grp, lastAtt: lastAttTo_(),
    byEmpDay: byEmpDay, priv: priv, advDone: advDone };
}
function lines_(sl) { try { return JSON.parse(sl.linesJson || '[]') || []; } catch (e) { return []; } }

/** One employee's payslip for the month, or null when not employed in it. Every amount is a line with its reason. */
function calcSlip_(emp, x) {
  var hire = String(emp.hireDate || '').slice(0, 10) || joinedDate_(emp), lwd = String(emp.lastWorkingDay || '').slice(0, 10);
  var from = maxDate_(x.first, hire), to = lwd ? minDate_(x.last, lwd) : x.last;
  // a leave clearance paid every day from its month's start to the leave's end: this month starts after that (2026-11-25)
  var lcPaid = false; ((x.lcCov || {})[emp.id] || []).forEach(function (c) { if (c.from <= x.last && c.to >= from) { from = maxDate_(from, addDays_(c.to, 1)); lcPaid = true; } });
  if (from > to) return null;
  var out = { lines: [], warnings: [], info: {} }, add = function (l) { l.amount = r2_(l.amount); if (l.amount) out.lines.push(l); };
  var comp = compOn_(emp.id, to, x.comps);
  var p = x.priv[emp.id] || {};
  out.info = { from: from, to: to, iban: p.iban || '', bankName: p.bankName || '', nationalId: p.nationalId ? String(p.nationalId) : '' };
  if (!p.iban) out.warnings.push('no_iban');
  if (!comp) { out.warnings.push('no_package'); return finish_(out); }
  var full = from === x.first && to === x.last, paidDays = full ? 30 : Math.min(30, daysBetween_(from, to) + 1);
  var monthly = comp.total, daily = monthly / 30, hours = Number(emp.dailyHours) || 8;
  out.info.paidDays = paidDays; out.info.monthly = monthly; out.info.package = { basic: comp.basic, housing: comp.housing, transport: comp.transport, other: comp.other };
  var f = paidDays / 30;
  add({ kind: 'earning', code: 'basic', amount: comp.basic * f });
  add({ kind: 'earning', code: 'housing', amount: comp.housing * f });
  add({ kind: 'earning', code: 'transport', amount: comp.transport * f });
  Object.keys(comp.other || {}).forEach(function (k) { add({ kind: 'earning', code: 'allowance', label: k, amount: comp.other[k] * f }); });

  // leave that is not (fully) paid
  var unpaid = 0, sick75 = 0, sickNone = 0;
  x.reqs.forEach(function (r) {
    if (r.empId !== emp.id || r.type !== 'leave' || r.status !== 'approved') return;
    var a = maxDate_(String(r.fromDate).slice(0, 10), from), b = minDate_(String(r.toDate).slice(0, 10), to);
    if (a > b) return;
    if (r.subtype === 'unpaid') { unpaid += daysBetween_(a, b) + 1; return; }
    if (r.subtype !== 'sick') return;
    var fx = {}; try { fx = JSON.parse(r.effectJson || '{}') || {}; } catch (e) {}
    var t = fx.sick || { full: Number(r.days) || 0, p75: 0, unpaid: 0 };
    for (var d = String(r.fromDate).slice(0, 10), i = 0; d <= String(r.toDate).slice(0, 10) && i < 200; d = addDays_(d, 1), i++) {
      if (d < a || d > b) continue;
      if (i >= t.full && i < t.full + t.p75) sick75++;
      else if (i >= t.full + t.p75) sickNone++;
    }
  });
  if (unpaid) add({ kind: 'deduction', code: 'unpaid_leave', days: unpaid, amount: Math.min(unpaid, paidDays) * daily, cap: false });
  if (sick75) add({ kind: 'deduction', code: 'sick_75', days: sick75, amount: sick75 * daily * 0.25, cap: false });
  if (sickNone) add({ kind: 'deduction', code: 'sick_unpaid', days: sickNone, amount: sickNone * daily, cap: false });

  // attendance: absence, minutes late, overtime (only days this system has seen)
  // the attendance window: the calendar month, or (pay group with a cut-off) the day after last month's cut-off to this month's;
  // a leaver up to the last day; never a day already counted on an earlier locked payslip (a new cut-off, or a move between groups)
  var aw = x.win || { from: x.first, to: x.last }, attFrom = maxDate_(maxDate_(aw.from, hire), joinedDate_(emp)), attTo = lwd && lwd <= x.last ? lwd : minDate_(aw.to, to);
  if (x.lastAtt && x.lastAtt[emp.id] && x.lastAtt[emp.id] >= attFrom) attFrom = addDays_(x.lastAtt[emp.id], 1);
  if (lcPaid) attFrom = maxDate_(attFrom, from); // days the leave clearance paid are not counted again
  out.info.attFrom = attFrom; out.info.attTo = attTo;
  var absent = 0, lateMin = 0, otMin = 0;
  for (var day = attFrom, j = 0; day <= attTo && j < 40; day = addDays_(day, 1), j++) {
    if (day >= x.today) break;
    var ps = (x.byEmpDay[emp.id + '|' + day] || []).sort(function (m, n) { return m.ts < n.ts ? -1 : 1; });
    var sum = summarizeDay_(emp, day, ps, x.s, x.now, x.off(emp.id, day));
    if (sum.status === 'absent') absent++;
    lateMin += sum.lateMin || 0; otMin += sum.overtimeMin || 0;
  }
  out.info.absentDays = absent; out.info.lateMin = lateMin;
  if (absent && x.s.deductAbsence) add({ kind: 'deduction', code: 'absence', days: absent, amount: absent * daily, cap: false });
  if (lateMin && x.s.deductLateMinutes) add({ kind: 'deduction', code: 'late', minutes: lateMin, amount: lateMin * daily / (hours * 60), cap: false });
  var otHours = x.s.payOvertimeFromAttendance ? otMin / 60 : 0;
  x.adjs.forEach(function (a) { if (a.empId === emp.id && a.code === 'overtime_hours') otHours += Number(a.amount) || 0; });
  if (otHours > 0) {
    var hourly = monthly / 30 / hours, basicHourly = comp.basic / 30 / hours; // Art. 107: hourly wage plus 50% of the basic hourly wage
    add({ kind: 'earning', code: 'overtime', hours: r2_(otHours), amount: otHours * (hourly + basicHourly * 0.5) });
  }
  out.info.overtimeHours = r2_(otHours);

  // HR / payroll adjustments
  var fines = 0;
  x.adjs.forEach(function (a) {
    if (a.empId !== emp.id || a.code === 'overtime_hours') return;
    var k = ADJ_CODES[a.code];
    if (k === 'earning' && ADJ_NON_WAGE[a.code]) add({ kind: 'earning', code: a.code, ref: a.ref, label: a.reason, amount: Number(a.amount), nonWage: true });
    else if (k === 'earning') add({ kind: 'earning', code: a.code, ref: a.ref, label: a.reason, amount: Number(a.amount) });
    else if (a.code === 'fine') fines += Number(a.amount) || 0;
    else if (k === 'deduction') add({ kind: 'deduction', code: a.code, ref: a.ref, label: a.reason, amount: Number(a.amount), cap: true });
  });
  if (fines) { // Art. 70: fines at most five days' wage in a month
    var maxFine = daily * 5;
    if (fines > maxFine) { out.warnings.push('fine_capped'); fines = maxFine; }
    add({ kind: 'deduction', code: 'fine', amount: fines, cap: true });
  }

  // GOSI, employee share deducted; employer share shown
  var saudi = bool_(emp.isSaudi), rates = gosiRates_(saudi, p.gosiCohort, x.month);
  if (saudi && !p.gosiCohort) out.warnings.push('gosi_cohort_missing');
  // contributions follow the wage registered with GOSI; when HR recorded one that differs from basic + housing, say so
  var pkgWage = comp.basic + comp.housing, regWage = Number(p.gosiWage) || 0, gWage = regWage || pkgWage;
  if (regWage && Math.abs(regWage - pkgWage) > 1) out.warnings.push('gosi_wage_differs');
  var base = Math.min(GOSI_MAX, Math.max(saudi ? GOSI_MIN : 0, gWage)) * f;
  out.info.gosi = { base: r2_(base), empRate: rates.emp, erRate: rates.er, cohort: rates.cohort, registered: regWage || null, packageWage: r2_(pkgWage) };
  // Social Insurance Law: housing given in kind counts at two months' basic wage a year (basic x 2/12). The package has no
  // in-kind flag, so with no cash housing and no registered wage the slip shows that figure for HR to register with GOSI.
  if (!(Number(comp.housing) > 0) && !regWage) { out.warnings.push('gosi_housing_zero'); out.info.gosi.inKindWage = r2_(comp.basic * 14 / 12); }
  // GCC nationals: GOSI collects under the GCC extension of insurance protection at the home country's rates, not the
  // 2% expatriate hazards rate. Those rates differ by country, so HR records the registered rates; the slip warns.
  if (!saudi && GOSI_GCC[String(emp.nationality || '').trim().toUpperCase()]) out.warnings.push('gosi_gcc_national');
  if (rates.emp) add({ kind: 'deduction', code: 'gosi', rate: rates.emp, amount: base * rates.emp / 100, cap: true, statutory: true });
  out.gosiEmployer = r2_(base * rates.er / 100);

  // end of service the company sets aside this month (Art. 84): half a month's wage a year for the first five years,
  // a full month after; the wage follows the eosWageBasis setting. A provision, never paid on the slip.
  var eosWage = monthly; // Art. 2 + 84: the actual wage, whatever eosWageBasis says (the setting no longer lowers the provision)
  var years = hire ? Math.max(0, (Date.parse(to) - Date.parse(hire)) / (365.25 * 864e5)) : 0;
  out.eosAccrual = r2_((years >= 5 ? eosWage / 12 : eosWage / 24) * f);
  out.info.eos = { wage: r2_(eosWage), years: Math.round(years * 100) / 100, perYear: years >= 5 ? 1 : 0.5 };

  // salary advances: an instalment each month from the start month until repaid
  x.reqs.forEach(function (r) {
    if (r.empId !== emp.id || r.type !== 'advance' || r.status !== 'approved') return;
    var pl = parsePayload_(r), left = r2_(Number(r.amount) - (x.advDone[r.ref] || 0));
    if (!pl.startMonth || x.month < pl.startMonth || left <= 0) return;
    add({ kind: 'deduction', code: 'advance', ref: r.ref, amount: Math.min(Number(pl.installment) || left, left), cap: true, deferrable: true });
  });
  // employee loans (Loans.gs): an instalment each month from the start month until repaid, deferred like advances
  if (typeof loanSlipLines_ === 'function') loanSlipLines_(emp, x, add);

  // Art. 92-93: deductions at most half the wage due; advances wait first, then other deductions, then fines
  var due = sumOf_(out.lines, 'earning') - out.lines.filter(function (l) { return (l.kind === 'deduction' && l.cap === false) || (l.kind === 'earning' && l.nonWage); }).reduce(function (t, l) { return t + l.amount; }, 0);
  var capped = function () { return out.lines.filter(function (l) { return l.cap; }).reduce(function (t, l) { return t + l.amount; }, 0); };
  var limit = Math.max(0, due) * 0.5;
  ['advance', 'loan', 'other_deduction', 'fine'].forEach(function (code) {
    out.lines.filter(function (l) { return l.code === code; }).forEach(function (l) {
      var over = capped() - limit;
      if (over <= 0.004) return;
      var cut = Math.min(l.amount, over);
      l.amount = r2_(l.amount - cut); l.reduced = r2_(cut);
      out.warnings.push(code === 'advance' || code === 'loan' ? 'advance_deferred' : 'deductions_capped');
    });
  });
  out.lines = out.lines.filter(function (l) { return l.amount > 0; });
  out.info.leaveBalance = annualBalance_(emp, x.last, x.reqs.filter(function (r) { return r.empId === emp.id; }), null).available;
  return finish_(out);
}
function sumOf_(lines, kind) { return lines.filter(function (l) { return l.kind === kind; }).reduce(function (t, l) { return t + l.amount; }, 0); }
function finish_(out) {
  out.gross = r2_(sumOf_(out.lines, 'earning'));
  out.deductions = r2_(sumOf_(out.lines, 'deduction'));
  out.net = r2_(out.gross - out.deductions);
  if (out.net < 0) { out.warnings.push('net_negative'); }
  out.gosiEmployee = r2_(out.lines.filter(function (l) { return l.code === 'gosi'; }).reduce(function (t, l) { return t + l.amount; }, 0));
  out.gosiEmployer = out.gosiEmployer || 0;
  out.eosAccrual = out.eosAccrual || 0;
  // what the month costs the company: everything earned, plus employer GOSI, plus the end-of-service provision
  out.companyCost = r2_(out.gross + out.gosiEmployer + out.eosAccrual);
  return out;
}

/** Employees paid in a month: active, or leaving during it. scope 'demo': the demo people only; else never them (Demo.gs). */
function payrollEmps_(month, scope, gid, runId) {
  var first = month + '-01', demo = demoEmpIds_(), wantDemo = scope === 'demo';
  var groups = gid === undefined ? null : payGroups_(), other = gid === undefined ? {} : paidElsewhere_(month, scope || '', runId);
  return readAll_(SHEETS.EMP).filter(function (e) {
    if (!!demo[e.id] !== wantDemo) return false;
    var lwd = String(e.lastWorkingDay || '').slice(0, 10);
    if (fsPaidMonth_(e.id, month)) return false; // the month's days are paid in the final settlement (its own last day)
    if (groups && groupOf_(e, groups) !== gid) return false; // pay groups: this run's group only
    if (other[e.id]) return false; // one payslip per person per month
    return e.status === 'active' || (lwd && lwd >= first);
  });
}

function slipRow_(emp, run, calc, existing) {
  var now = new Date().toISOString(), row = existing || { id: newId_('S'), ref: '', runId: run.id, month: run.month, empId: emp.id, createdAt: now, emailedAt: '' };
  row.status = run.status === 'locked' ? 'locked' : 'draft';
  row.linesJson = JSON.stringify(calc.lines); row.gross = calc.gross; row.deductions = calc.deductions; row.net = calc.net;
  row.gosiEmployee = calc.gosiEmployee; row.gosiEmployer = calc.gosiEmployer; row.paidDays = calc.info.paidDays || 0;
  row.eosAccrual = calc.eosAccrual || 0; row.companyCost = calc.companyCost || 0;
  row.absentDays = calc.info.absentDays || 0; row.infoJson = JSON.stringify({ info: calc.info, warnings: calc.warnings }); row.updatedAt = now;
  return row;
}
function totals_(rows) {
  var t = { headcount: 0, gross: 0, deductions: 0, net: 0, gosiEmployee: 0, gosiEmployer: 0, eosAccrual: 0, companyCost: 0, warnings: 0 };
  rows.forEach(function (r) {
    if (r.status === 'void') return;
    t.headcount++; t.gross += Number(r.gross) || 0; t.deductions += Number(r.deductions) || 0; t.net += Number(r.net) || 0;
    t.gosiEmployee += Number(r.gosiEmployee) || 0; t.gosiEmployer += Number(r.gosiEmployer) || 0;
    t.eosAccrual += Number(r.eosAccrual) || 0; t.companyCost += Number(r.companyCost) || (Number(r.gross) || 0) + (Number(r.gosiEmployer) || 0);
    try { t.warnings += (JSON.parse(r.infoJson || '{}').warnings || []).length; } catch (e) {}
  });
  Object.keys(t).forEach(function (k) { t[k] = r2_(t[k]); });
  return t;
}

// ---------------- the run ----------------

function api_payrollCreate(req, me) {
  if (!canPayroll_(me)) fail_('forbidden');
  var month = String(req.month || '');
  if (!/^\d{4}-\d{2}$/.test(month)) fail_('bad_date');
  if (month > today_().slice(0, 7)) fail_('future_month');
  var gid = String(req.payGroupId || ''), groups = payGroups_();
  if (gid && !groups[gid]) fail_('not_found');
  if (!payGroupAccess_(me, gid, groups)) fail_('forbidden');
  return withLock_(function () {
    if (readAll_(SHEETS.RUN).some(function (r) { return r.month === month && r.status !== 'cancelled' && !isDemoRun_(r) && String(r.payGroupId || '') === gid; })) fail_('run_exists'); // a demo run never blocks
    // start from one of the last 3 months (owner 2026-11-25): fromMonth names it and needs a locked run of this pay group;
    // fromPrev alone keeps meaning the month before
    var from = '';
    if (req.fromMonth) {
      from = String(req.fromMonth);
      if (!/^\d{4}-\d{2}$/.test(from) || from >= month || from < addMonths_(month, -3)) fail_('bad_value');
      if (!readAll_(SHEETS.RUN).some(function (r) { return r.month === from && r.status === 'locked' && !isDemoRun_(r) && String(r.payGroupId || '') === gid; })) fail_('bad_value');
    } else if (req.fromPrev) from = addMonths_(month, -1);
    var copied = from ? copyPrevAdjs_(month, gid, me, from) : null;
    var now = new Date().toISOString(), x = payrollCtx_(month, gid);
    var run = { id: newId_('P'), ref: nextRef_('payroll', refsOf_(SHEETS.RUN)), month: month, status: 'draft', preparedBy: me.id, preparedAt: now,
      approvedBy: '', approvedAt: '', totalsJson: '', note: str_(req.note, 300), emailedAt: '', createdAt: now, updatedAt: now, scope: '', payGroupId: gid };
    var rows = [];
    payrollEmps_(month, '', gid, run.id).forEach(function (e) { var c = calcSlip_(e, x); if (c) rows.push(slipRow_(e, run, c, null)); });
    var refs = nextRefs_('payslip', rows.length, refsOf_(SHEETS.SLIP));
    rows.forEach(function (r, i) { r.ref = refs[i]; });
    run.totalsJson = JSON.stringify(totals_(rows));
    append_(SHEETS.RUN, run);
    appendMany_(SHEETS.SLIP, rows);
    audit_(me.id, 'payroll_create', run.id, { ref: run.ref, month: month, headcount: rows.length, payGroup: gid, fromPrev: copied ? copied.count : undefined });
    return { ok: true, run: publicRun_(run), copied: copied };
  });
}

/** Recalculate a draft after corrections (package, leave, attendance, adjustments). The recalculator becomes the preparer. */
function api_payrollRecalc(req, me) {
  if (!canPayroll_(me)) fail_('forbidden');
  return withLock_(function () {
    var run = findBy_(SHEETS.RUN, 'id', req.id); if (run && !runAccess_(me, run)) fail_('forbidden'); // a closed pay group: its own payroll staff only
    if (!run || run.status !== 'draft') fail_('not_found');
    if (run.scope === 'import') fail_('imported_run'); // the lines are the employer's own sheet: correct it there and import again
    var x = payrollCtx_(run.month, String(run.payGroupId || '')), existing = {}, now = new Date().toISOString();
    readAll_(SHEETS.SLIP).forEach(function (s) { if (s.runId === run.id) existing[s.empId] = s; });
    var upd = [], add = [], seen = {};
    payrollEmps_(run.month, runScope_(run), isDemoRun_(run) ? undefined : String(run.payGroupId || ''), run.id).forEach(function (e) {
      var c = calcSlip_(e, x); if (!c) return;
      seen[e.id] = 1;
      if (existing[e.id]) upd.push(slipRow_(e, run, c, existing[e.id])); else add.push(slipRow_(e, run, c, null));
    });
    Object.keys(existing).forEach(function (k) { if (!seen[k] && existing[k].status !== 'void') { existing[k].status = 'void'; existing[k].updatedAt = now; upd.push(existing[k]); } });
    var refs = nextRefs_('payslip', add.length, refsOf_(SHEETS.SLIP));
    add.forEach(function (r, i) { r.ref = refs[i]; });
    updateMany_(SHEETS.SLIP, upd);
    appendMany_(SHEETS.SLIP, add);
    run.preparedBy = me.id; run.preparedAt = now; run.updatedAt = now;
    run.totalsJson = JSON.stringify(totals_(upd.concat(add)));
    update_(SHEETS.RUN, run);
    audit_(me.id, 'payroll_recalc', run.id, { ref: run.ref });
    return { ok: true, run: publicRun_(run) };
  });
}

/** Second person: a payroll holder who did not prepare or last recalculate it. Locks the run and publishes payslips. */
function api_payrollApprove(req, me) {
  if (!canApprovePayroll_(me)) fail_('forbidden');
  return withLock_(function () {
    var run = findBy_(SHEETS.RUN, 'id', req.id); if (run && !runAccess_(me, run)) fail_('forbidden'); // a closed pay group: its own payroll staff only
    if (!run || run.status !== 'draft') fail_('not_found');
    if (run.preparedBy === me.id) fail_('second_approver_required');
    // the preparation wizard (2026-11-24): steps 1-8 confirmed and unchanged since, and nobody who confirmed one approves
    var prepSupport = {};
    if (prepRequired_(run)) {
      if (prepConfirmers_(run)[me.id]) fail_('second_approver_required');
      var pb = prepBuild_(run, me); if (!pb.complete) fail_('prep_incomplete');
      prepSupport = pb.support || {};
    }
    if (reconBlocks_(run.month)) fail_('recon_open'); // an open GOSI / Qiwa wage mismatch for this month
    var now = new Date().toISOString();
    var slips = readAll_(SHEETS.SLIP).filter(function (s) { return s.runId === run.id && s.status === 'draft'; });
    if (!isDemoRun_(run) && tsMissing_(run.month, slips.map(function (s) { return s.empId; }))) fail_('timesheets_open'); // setting timesheetRequired (Attendance.gs)
    // the step-by-step review (owner 2026-11-20): days, then each addition, then each deduction, all ticked; every addition
    // carries a supporting document (from its adjustment, or typed by the approver for computed lines such as overtime)
    var pub = slips.map(function (s) { return publicSlip_(s, null); }), keys = payrollReviewKeys_(pub), seen = {};
    (Array.isArray(req.review) ? req.review : []).forEach(function (k) { seen[String(k)] = 1; });
    if (keys.some(function (k) { return !seen[k]; })) fail_('review_incomplete');
    var adjRef = {}; readAll_(SHEETS.ADJ).forEach(function (a) { if (a.month === run.month && a.status !== 'deleted') adjRef[a.ref] = a; });
    var given = req.support && typeof req.support === 'object' ? req.support : {}, supp = {};
    slips.forEach(function (s) {
      lines_(s).forEach(function (l) {
        if (l.kind !== 'earning' || !PAY_SUPPORT_CODES[l.code] || !(Number(l.amount) > 0)) return;
        var a = l.ref && adjRef[l.ref], lk = s.id + ':' + l.code + (l.ref ? ':' + l.ref : ''), doc = (a && str_(a.docRef, 200)) || str_(given[lk], 200) || str_(given[s.id + ':' + l.code], 200) || str_(prepSupport[lk], 200);
        if (!doc) fail_('support_missing');
        (supp[s.id] = supp[s.id] || {})[l.code + (l.ref ? ':' + l.ref : '')] = { doc: doc, by: me.id, at: now };
      });
    });
    slips.forEach(function (s) { if (supp[s.id]) { var inf = {}; try { inf = JSON.parse(s.infoJson || '{}') || {}; } catch (e) {} inf.support = supp[s.id]; s.infoJson = JSON.stringify(inf); } });
    slips.forEach(function (s) { s.status = 'locked'; s.updatedAt = now; });
    updateMany_(SHEETS.SLIP, slips);
    run.status = 'locked'; run.approvedBy = me.id; run.approvedAt = now; run.updatedAt = now;
    update_(SHEETS.RUN, run);
    audit_(me.id, 'payroll_approve', run.id, { ref: run.ref, month: run.month, net: totals_(slips).net, reviewed: keys.length, supported: Object.keys(supp).reduce(function (t, k) { return t + Object.keys(supp[k]).length; }, 0) });
    return { ok: true, run: publicRun_(run) };
  });
}

function api_payrollDelete(req, me) {
  if (!canPayroll_(me)) fail_('forbidden');
  return withLock_(function () {
    var run = findBy_(SHEETS.RUN, 'id', req.id); if (run && !runAccess_(me, run)) fail_('forbidden'); // a closed pay group: its own payroll staff only
    if (!run || run.status !== 'draft') fail_('not_found');
    var slips = readAll_(SHEETS.SLIP).filter(function (s) { return s.runId === run.id && s.status !== 'void'; });
    slips.forEach(function (s) { s.status = 'void'; });
    updateMany_(SHEETS.SLIP, slips);
    run.status = 'cancelled'; run.updatedAt = new Date().toISOString();
    update_(SHEETS.RUN, run);
    audit_(me.id, 'payroll_delete', run.id, { ref: run.ref });
    return { ok: true };
  });
}

function publicRun_(r) {
  var t = {}; try { t = JSON.parse(r.totalsJson || '{}'); } catch (e) {}
  return { id: r.id, ref: r.ref, month: r.month, status: r.status, preparedBy: r.preparedBy, preparedAt: r.preparedAt, approvedBy: r.approvedBy,
    approvedAt: r.approvedAt, totals: t, note: r.note, emailedAt: r.emailedAt, scope: runScope_(r), payGroupId: String(r.payGroupId || '') };
}
/** The columns an approver must tick, from the run's own lines: days, then every addition, then every deduction. */
function payrollReviewKeys_(slips) {
  var e = {}, d = {};
  slips.forEach(function (s) { (s.lines || []).forEach(function (l) { if (!(Number(l.amount) > 0)) return; (l.kind === 'deduction' ? d : e)[l.code] = 1; }); });
  return ['days'].concat(Object.keys(e).sort().map(function (k) { return 'e:' + k; })).concat(Object.keys(d).sort().map(function (k) { return 'd:' + k; }));
}
/** Last month's figures for each person of this run (its pay group's locked runs), for the approver to compare. */
function prevMonthOf_(run, me) {
  var pm = addMonths_(run.month, -1), groups = payGroups_(), gid = String(run.payGroupId || ''), ids = {}, by = {};
  readAll_(SHEETS.RUN).forEach(function (r) { if (r.month === pm && r.status === 'locked' && String(r.payGroupId || '') === gid && runScope_(r) === runScope_(run) && runAccess_(me, r, groups)) ids[r.id] = 1; });
  readAll_(SHEETS.SLIP).forEach(function (s) {
    if (!ids[s.runId] || s.status === 'void') return;
    var o = by[s.empId] = by[s.empId] || { days: 0, net: 0, lines: {} }; o.days += Number(s.paidDays) || 0; o.net = r2_(o.net + (Number(s.net) || 0));
    lines_(s).forEach(function (l) { var k = (l.kind === 'deduction' ? 'd:' : 'e:') + l.code; o.lines[k] = r2_((o.lines[k] || 0) + (Number(l.amount) || 0)); });
  });
  return { month: pm, byEmp: by, has: Object.keys(ids).length > 0 };
}
/** Start a month from the last one: last month's additions and deductions (adjustments, or the lines of an imported run) become
 *  this month's adjustments, marked as copies; fixed pay, leave, attendance and GOSI are worked out fresh. A copied addition
 *  keeps no document: the approver attaches this month's before approval. Never anyone's own pay. */
function copyPrevAdjs_(month, gid, me, fromMonth) {
  var pm = fromMonth || addMonths_(month, -1), people = {}, out = [], now = new Date().toISOString(), seen = {}, skippedOwn = 0;
  payrollEmps_(month, '', gid).forEach(function (e) { people[e.id] = 1; });
  var have = {}; readAll_(SHEETS.ADJ).forEach(function (a) { if (a.month === month && a.status !== 'deleted') have[a.empId + '|' + a.code + '|' + Number(a.amount)] = 1; });
  var take = function (empId, code, amount, reason, from) {
    if (!people[empId] || !ADJ_CODES[code] || ADJ_SYSTEM_ONLY[code] || !(amount > 0)) return;
    if (empId === me.id) { skippedOwn++; return; }
    var k = empId + '|' + code + '|' + amount; if (seen[k] || have[k]) return; seen[k] = 1;
    out.push({ id: newId_('A'), ref: '', empId: empId, month: month, kind: ADJ_CODES[code], code: code, amount: r2_(amount), reason: str_('نسخة من ' + pm + ': ' + (reason || code), 200),
      enteredBy: me.id, status: 'active', createdAt: now, docRef: '', copiedFrom: from || '' });
  };
  readAll_(SHEETS.ADJ).forEach(function (a) { if (a.month === pm && a.status !== 'deleted') take(a.empId, a.code, Number(a.amount), a.reason, a.ref); });
  var imp = {}; readAll_(SHEETS.RUN).forEach(function (r) { if (r.month === pm && r.status === 'locked' && r.scope === 'import' && String(r.payGroupId || '') === gid) imp[r.id] = 1; });
  readAll_(SHEETS.SLIP).forEach(function (s) { if (!imp[s.runId] || s.status === 'void') return;
    lines_(s).forEach(function (l) { if (l.code === 'bonus' || l.code === 'commission' || l.code === 'other_earning' && !/صافي الراتب المعتمد|approved net/i.test(String(l.label || '')) || l.code === 'fine' || l.code === 'other_deduction') take(s.empId, l.code, Number(l.amount), l.label, s.ref); }); });
  var refs = nextRefs_('adjustment', out.length, refsOf_(SHEETS.ADJ)); out.forEach(function (r, i) { r.ref = refs[i]; });
  if (out.length) appendMany_(SHEETS.ADJ, out);
  return { from: pm, count: out.length, skippedOwn: skippedOwn, needDocs: out.filter(function (r) { return r.kind === 'earning'; }).length };
}
function publicSlip_(s, emps) {
  var info = {}; try { info = JSON.parse(s.infoJson || '{}'); } catch (e) {}
  var e = emps && emps[s.empId];
  return { id: s.id, ref: s.ref, runId: s.runId, month: s.month, empId: s.empId, status: s.status, lines: lines_(s), gross: Number(s.gross), deductions: Number(s.deductions),
    net: Number(s.net), gosiEmployee: Number(s.gosiEmployee), gosiEmployer: Number(s.gosiEmployer), paidDays: Number(s.paidDays), absentDays: Number(s.absentDays),
    eosAccrual: Number(s.eosAccrual) || 0, companyCost: Number(s.companyCost) || r2_(Number(s.gross) + Number(s.gosiEmployer)),
    info: info.info || {}, warnings: info.warnings || [], support: info.support || {}, emailedAt: s.emailedAt,
    emp: e ? { id: e.id, empNo: String(e.empNo), name: e.name, nameEn: e.nameEn, title: e.title, department: e.department, email: e.email, departmentId: e.departmentId } : null };
}

function api_payrollList(req, me) {
  if (!canPayroll_(me)) fail_('forbidden');
  var emps = {}; readAll_(SHEETS.EMP).forEach(function (e) { emps[e.id] = e.name; });
  var groups = payGroups_(), gname = {}; readAll_(SHEETS.PGRP).forEach(function (g) { gname[g.id] = g; });
  var rows = readAll_(SHEETS.RUN).filter(function (r) { return r.status !== 'cancelled' && runAccess_(me, r, groups); })
    .sort(function (a, b) { return a.month < b.month ? 1 : -1; })
    .map(function (r) { var o = publicRun_(r), g = gname[o.payGroupId]; o.payGroupName = g ? g.nameAr : ''; o.payGroupNameEn = g ? g.nameEn : ''; o.preparedByName = emps[r.preparedBy] || ''; o.approvedByName = emps[r.approvedBy] || ''; return o; });
  return { ok: true, rows: rows, canApprove: canApprovePayroll_(me), me: me.id, groups: [{ id: '', nameAr: 'المجموعة العامة', nameEn: 'General group' }].concat(Object.keys(groups).filter(function (k) { return payGroupAccess_(me, k, groups); }).map(function (k) { return { id: k, nameAr: groups[k].nameAr, nameEn: groups[k].nameEn, cutoffDay: Number(groups[k].cutoffDay) || 0, payDay: Number(groups[k].payDay) || 0 }; })) };
}

function api_payrollGet(req, me) {
  if (!canPayroll_(me)) fail_('forbidden');
  var run = findBy_(SHEETS.RUN, 'id', req.id); if (run && !runAccess_(me, run)) fail_('forbidden'); // a closed pay group: its own payroll staff only
  if (!run) fail_('not_found');
  var emps = {}; readAll_(SHEETS.EMP).forEach(function (e) { emps[e.id] = e; });
  var dnames = {}; readAll_(SHEETS.DEPT).forEach(function (d) { dnames[d.id] = d.nameAr || d.nameEn || d.code || ''; });
  var slips = readAll_(SHEETS.SLIP).filter(function (s) { return s.runId === run.id && s.status !== 'void'; }).map(function (s) { var o = publicSlip_(s, emps); if (o.emp) o.emp.deptName = dnames[o.emp.departmentId] || o.emp.department || ''; return o; })
    .sort(function (a, b) { return String(a.emp && a.emp.name).localeCompare(String(b.emp && b.emp.name)); });
  var adjs = readAll_(SHEETS.ADJ).filter(function (a) { return a.month === run.month && a.status !== 'deleted'; }).map(function (a) {
    return { id: a.id, ref: a.ref, empId: a.empId, empName: emps[a.empId] ? emps[a.empId].name : '', kind: a.kind, code: a.code, amount: Number(a.amount), reason: a.reason, enteredBy: emps[a.enteredBy] ? emps[a.enteredBy].name : '', docRef: a.docRef || '', copiedFrom: a.copiedFrom || '' };
  });
  audit_(me.id, 'salary_view', run.id, { payroll: run.ref });
  var o = publicRun_(run);
  o.preparedByName = emps[run.preparedBy] ? emps[run.preparedBy].name : ''; o.approvedByName = emps[run.approvedBy] ? emps[run.approvedBy].name : '';
  return { ok: true, run: o, slips: slips, adjustments: adjs, prev: prevMonthOf_(run, me), reviewKeys: payrollReviewKeys_(slips), canApprove: canApprovePayroll_(me) && run.preparedBy !== me.id && run.status === 'draft' && !prepConfirmers_(run)[me.id],
    prep: run.status === 'draft' && prepRequired_(run) ? (function () { var pb = prepBuild_(run, me); return { complete: pb.complete, open: pb.open, done: pb.steps.filter(function (x) { return x.state === 'done'; }).length, support: pb.support }; })() : null };
}

// ---------------- adjustments (one month, one line each) ----------------

/** A locked run of the person's own scope (demo people: a demo run; everyone else: a real run) closes the month for them. */
function monthLocked_(empId, month) {
  var runs = readAll_(SHEETS.RUN).filter(function (r) { return r.month === month && r.status === 'locked'; });
  if (!runs.length) return false;
  var sc = demoEmpIds_()[empId] ? 'demo' : '', gid = groupOf_(findBy_(SHEETS.EMP, 'id', empId)), mine = {};
  runs.forEach(function (r) { if (runScope_(r) === sc) mine[r.id] = String(r.payGroupId || ''); });
  if (Object.keys(mine).some(function (k) { return mine[k] === gid; })) return true;
  return readAll_(SHEETS.SLIP).some(function (sl) { return sl.empId === empId && sl.status === 'locked' && mine[sl.runId] !== undefined; });
}
function api_payrollAdjSave(req, me) {
  if (!canPayroll_(me)) fail_('forbidden');
  var d = req.adj || {}, month = String(d.month || ''), code = String(d.code || ''), amount = num_(d.amount);
  if (!/^\d{4}-\d{2}$/.test(month)) fail_('bad_date');
  if (!ADJ_CODES[code] || ADJ_SYSTEM_ONLY[code]) fail_('bad_value');
  if (!(amount > 0) || (code === 'overtime_hours' && amount > 200)) fail_('bad_amount');
  if (!str_(d.reason, 200)) fail_('note_required');
  if (d.empId === me.id) fail_('cannot_change_own_salary');
  if ((ADJ_CODES[code] === 'earning' || code === 'overtime_hours') && !str_(d.docRef, 200)) fail_('support_required');
  return withLock_(function () {
    var emp = findBy_(SHEETS.EMP, 'id', d.empId);
    if (!emp) fail_('not_found');
    if (!payGroupAccess_(me, groupOf_(emp))) fail_('forbidden');
    if (monthLocked_(emp.id, month)) fail_('month_locked');
    var row = { id: newId_('A'), ref: nextRef_('adjustment', refsOf_(SHEETS.ADJ)), empId: emp.id, month: month, kind: ADJ_CODES[code], code: code,
      amount: amount, reason: str_(d.reason, 200), enteredBy: me.id, status: 'active', createdAt: new Date().toISOString(), docRef: str_(d.docRef, 200), copiedFrom: '' };
    append_(SHEETS.ADJ, row);
    audit_(me.id, 'payroll_adjustment', emp.id, { ref: row.ref, code: code, amount: amount, month: month });
    return { ok: true, adj: { id: row.id, ref: row.ref } };
  });
}
function api_payrollAdjDelete(req, me) {
  if (!canPayroll_(me)) fail_('forbidden');
  return withLock_(function () {
    var a = findBy_(SHEETS.ADJ, 'id', req.id);
    if (!a || a.status === 'deleted') fail_('not_found');
    if (ADJ_SYSTEM_ONLY[a.code]) fail_('forbidden'); // withdrawn by cancelling its expense claim
    if (a.empId === me.id) fail_('cannot_change_own_salary');
    if (!payGroupAccess_(me, groupOf_(findBy_(SHEETS.EMP, 'id', a.empId)))) fail_('forbidden');
    if (monthLocked_(a.empId, a.month)) fail_('month_locked');
    a.status = 'deleted';
    update_(SHEETS.ADJ, a);
    audit_(me.id, 'payroll_adjustment_delete', a.empId, { ref: a.ref });
    return { ok: true };
  });
}

// ---------------- what the employee sees ----------------

function api_mySlips(req, me) {
  var emps = {}; emps[me.id] = me;
  var rows = readAll_(SHEETS.SLIP).filter(function (s) { return s.empId === me.id && s.status === 'locked'; })
    .sort(function (a, b) { return a.month < b.month ? 1 : -1; }).map(function (s) { return publicSlip_(s, emps); });
  return { ok: true, rows: rows };
}

// ---------------- WPS / bank file and accounting summary ----------------

function api_payrollExport(req, me) {
  if (!canPayroll_(me)) fail_('forbidden');
  var run = findBy_(SHEETS.RUN, 'id', req.id); if (run && !runAccess_(me, run)) fail_('forbidden'); // a closed pay group: its own payroll staff only
  if (!run || run.status === 'cancelled') fail_('not_found');
  var emps = {}, depts = {}, priv = {};
  readAll_(SHEETS.EMP).forEach(function (e) { emps[e.id] = e; });
  readAll_(SHEETS.DEPT).forEach(function (d) { depts[d.id] = d; });
  readAll_(SHEETS.PRIV).forEach(function (p) { priv[p.empId] = p; });
  var byDept = {}, rows = [];
  readAll_(SHEETS.SLIP).filter(function (s) { return s.runId === run.id && s.status !== 'void'; }).forEach(function (s) {
    var e = emps[s.empId] || {}, p = priv[s.empId] || {}, ls = lines_(s), sum = function (codes) { return r2_(ls.filter(function (l) { return codes.indexOf(l.code) >= 0; }).reduce(function (t, l) { return t + l.amount; }, 0)); };
    var basic = sum(['basic']), housing = sum(['housing']), other = r2_(Number(s.gross) - basic - housing);
    rows.push({ empNo: String(e.empNo || ''), nationalId: String(p.nationalId || ''), name: p.nameEnOfficial || e.nameEn || e.name || '', nameAr: e.name || '',
      bankName: p.bankName || '', iban: p.iban || '', basic: basic, housing: housing, other: other, deductions: Number(s.deductions), net: Number(s.net),
      gosiEmployee: Number(s.gosiEmployee), gosiEmployer: Number(s.gosiEmployer), eosAccrual: Number(s.eosAccrual) || 0, companyCost: Number(s.companyCost) || 0, ref: s.ref });
    var d = depts[e.departmentId], key = d ? d.id : '';
    var g = byDept[key] = byDept[key] || { department: d ? d.nameAr : '', costCenter: d ? d.costCenter : '', headcount: 0, gross: 0, gosiEmployer: 0, gosiEmployee: 0, net: 0, deductions: 0, eosAccrual: 0, companyCost: 0 };
    g.headcount++; g.gross = r2_(g.gross + Number(s.gross)); g.gosiEmployer = r2_(g.gosiEmployer + Number(s.gosiEmployer));
    g.gosiEmployee = r2_(g.gosiEmployee + Number(s.gosiEmployee)); g.net = r2_(g.net + Number(s.net)); g.deductions = r2_(g.deductions + Number(s.deductions));
    g.eosAccrual = r2_(g.eosAccrual + (Number(s.eosAccrual) || 0)); g.companyCost = r2_(g.companyCost + (Number(s.companyCost) || 0));
  });
  audit_(me.id, 'payroll_export', run.id, { ref: run.ref, rows: rows.length });
  return { ok: true, run: publicRun_(run), rows: rows, departments: Object.keys(byDept).map(function (k) { return byDept[k]; }) };
}

// ---------------- end of service (Art. 84, 85, 87) ----------------

/** Reasons and the share of the award they carry (Labour Law Art. 80, 81, 84, 85, 87). */
var EOS_REASONS = {
  resignation: 'scale',          // Art. 85: under 2 years none, 2-5 a third, 5-10 two thirds, 10+ full
  termination: 'full',           // ended by the employer (not Art. 80)
  contract_end: 'full',          // fixed term ended
  art81: 'full',                 // the employee leaves because of the employer's breach (Art. 81)
  art87_force_majeure: 'full',   // Art. 87: force majeure beyond the employee's control
  art87_marriage: 'full',        // Art. 87: a woman leaving within 6 months of marriage
  art87_childbirth: 'full',      // Art. 87: a woman leaving within 3 months of giving birth
  art87: 'full',                 // older key, same as above
  art80: 'none'                  // dismissal under Art. 80: no award
};

/** Service counted for the award: calendar days from hire to last day, less unpaid leave beyond 20 days (Art. 116). */
function eosService_(emp, hire, last, reqs) {
  var excluded = 0;
  reqs.forEach(function (r) {
    if (r.empId !== emp.id || r.type !== 'leave' || r.subtype !== 'unpaid' || r.status !== 'approved') return;
    var a = maxDate_(String(r.fromDate).slice(0, 10), hire), b = minDate_(String(r.toDate).slice(0, 10), last);
    if (a > b) return;
    excluded += Math.max(0, daysBetween_(a, b) + 1 - 20);
  });
  var days = daysBetween_(hire, last) + 1 - excluded;
  return { days: days, excluded: excluded, years: days / 365 };
}

/** The award alone, used by the calculator and by the liability report. */
function eosAward_(years, wage, reason) {
  var first5 = Math.min(years, 5) * wage / 2, after5 = Math.max(0, years - 5) * wage, full = first5 + after5;
  var kind = EOS_REASONS[reason] || 'scale';
  var factor = kind === 'none' ? 0 : kind === 'full' ? 1 : years < 2 ? 0 : years < 5 ? 1 / 3 : years < 10 ? 2 / 3 : 1;
  return { first5: first5, after5: after5, full: full, factor: factor, award: full * factor };
}

/**
 * The final settlement on a last working day: the end-of-service award, unused annual leave (Art. 111),
 * the unpaid days of the final month, less advances still owed. Due within a week when the employer ends
 * the contract, within two weeks on resignation (Art. 88).
 */
function api_eosQuote(req, me) {
  if (!canPayroll_(me)) fail_('forbidden');
  var emp = req.empId ? findBy_(SHEETS.EMP, 'id', req.empId) : empByNo_(req.empNo);
  if (!emp) fail_('not_found');
  var last = isoDate_(req.lastDay) || String(emp.lastWorkingDay || '').slice(0, 10) || today_();
  var hire = String(emp.hireDate || '').slice(0, 10);
  if (!hire) fail_('missing_hire_date');
  if (last < hire) fail_('bad_date');
  var reason = EOS_REASONS[req.reason] ? req.reason : 'resignation';
  var comp = compOn_(emp.id, last, readAll_(SHEETS.COMP));
  if (!comp) fail_('no_package');
  var s = settings_(), reqs = readAll_(SHEETS.REQ).filter(function (r) { return r.empId === emp.id; });
  // Art. 84 pays on the last wage, and Art. 2 reads "wage" as the actual wage (basic plus every regular allowance).
  // A basic + housing basis would pay less than the law, which Art. 8 voids, so the settlement always uses the
  // actual wage; the eosWageBasis setting only shapes provisions, and the quote warns when it is lower.
  var eosWarn = [], wage = comp.total;
  if (s.eosWageBasis === 'basic_housing' && comp.basic + comp.housing < comp.total) eosWarn.push('eos_basis_below_actual');
  var svc = eosService_(emp, hire, last, reqs), aw = eosAward_(svc.years, wage, reason);
  var bal = annualBalance_(emp, last, reqs, null);
  var leaveDays = Math.max(0, bal.balance), leavePay = leaveDays * comp.total / 30;
  // salary for the final month's days, unless that month is already in a locked payroll
  var m = last.slice(0, 7), locked = monthLocked_(emp.id, m);
  var lastDays = locked ? 0 : Math.min(30, daysBetween_(maxDate_(m + '-01', hire), last) + 1), lastPay = lastDays * comp.total / 30;
  // advances still owed
  var done = {};
  readAll_(SHEETS.SLIP).forEach(function (sl) { if (sl.status === 'locked') lines_(sl).forEach(function (l) { if (l.code === 'advance' && l.ref) done[l.ref] = (done[l.ref] || 0) + l.amount; }); });
  var advances = 0;
  reqs.forEach(function (r) { if (r.type === 'advance' && r.status === 'approved') advances += Math.max(0, Number(r.amount) - (done[r.ref] || 0)); });
  var loans = typeof loansOwed_ === 'function' ? loansOwed_(emp.id) : 0; // employee loans still owed (Loans.gs)
  // Art. 77 (as amended 2019): a contract ended for no valid reason entitles the other party to compensation, on top of the
  // award: a fixed-term contract the wage for its remaining period, an open-ended one 15 days' wage per year of service,
  // never less than two months' wage (the contract may set a higher amount; a court decides disputes).
  //  - 'employer': the company ended it without a valid reason; the compensation is added to what the employee receives.
  //  - 'employee': the employee left without notice or a valid reason; shown as a claim the company may pursue, never
  //    deducted here (Art. 92/93 limit deductions from wages).
  var a77 = null, party = req.art77 === 'employer' || req.art77 === 'employee' ? req.art77 : '';
  if (party) {
    if (party === 'employer' && (reason === 'art80' || reason === 'resignation')) fail_('art77_reason');
    var fixed = String(emp.contractType || '') === 'fixed' && emp.contractEnd, end = fixed ? String(emp.contractEnd).slice(0, 10) : '';
    var remain = fixed && end > last ? daysBetween_(last, end) : 0;
    var computed = fixed ? remain * wage / 30 : svc.years * 15 * wage / 30, minimum = 2 * wage;
    a77 = { party: party, basis: fixed ? 'fixed_remaining' : 'open_15_days', remainingDays: remain, contractEnd: end, computed: r2_(computed), minimum: r2_(minimum), amount: r2_(Math.max(computed, minimum)) };
    if (party === 'employee') eosWarn.push('art77_claim_not_deducted');
  }
  var gross = aw.award + leavePay + lastPay + (a77 && a77.party === 'employer' ? a77.amount : 0), net = gross - advances - loans;
  var dueDays = reason === 'resignation' ? 14 : 7;
  audit_(me.id, 'salary_view', emp.id, { eos: true, lastDay: last, reason: reason });
  return { ok: true, eos: { hireDate: hire, lastDay: last, reason: reason, basis: 'total', warnings: eosWarn,
    serviceDays: svc.days, unpaidExcluded: svc.excluded, years: r2_(svc.years), wage: r2_(wage),
    first5: r2_(aw.first5), after5: r2_(aw.after5), fullAward: r2_(aw.full), factor: r2_(aw.factor), award: r2_(aw.award),
    leaveDays: r2_(leaveDays), leavePay: r2_(leavePay), lastMonthDays: lastDays, lastMonthPay: r2_(lastPay), lastMonthLocked: locked,
    advances: r2_(advances), loans: r2_(loans), art77: a77, gross: r2_(gross), net: r2_(net), total: r2_(aw.award + leavePay), dueBy: addDays_(last, dueDays), dueDays: dueDays } };
}

// ---------------- payslip email (Microsoft 365, switched on later) ----------------

/**
 * Sends each payslip of a locked run to the employee's work email through Microsoft Graph
 * (client credentials: script properties M365_TENANT, M365_CLIENT_ID, M365_CLIENT_SECRET, M365_SENDER).
 * Needs the script.external_request scope and the tenant's Mail.Send consent; until both exist it
 * answers email_not_configured. It never falls back to Gmail.
 */
function api_payrollEmail(req, me) {
  if (!canPayroll_(me)) fail_('forbidden');
  var cfg = mailConfig_();
  if (!cfg) fail_('email_not_configured');
  return withLock_(function () {
    var run = findBy_(SHEETS.RUN, 'id', req.id); if (run && !runAccess_(me, run)) fail_('forbidden'); // a closed pay group: its own payroll staff only
    if (!run || run.status !== 'locked') fail_('not_found');
    var emps = {}; readAll_(SHEETS.EMP).forEach(function (e) { emps[e.id] = e; });
    var skipped = [], now = new Date().toISOString(), slipIds = [];
    var only = (req.empIds || []).length ? req.empIds : null;
    readAll_(SHEETS.SLIP).filter(function (s) { return s.runId === run.id && s.status === 'locked' && (!only || only.indexOf(s.empId) >= 0); }).forEach(function (s) {
      var e = emps[s.empId];
      if (!e || !e.email) { skipped.push(e ? String(e.empNo) : s.empId); return; }
      slipIds.push(s.id);
    });
    // The mails are sent by the job queue in batches of 10 (see jobSweep_): the request answers at once.
    var jobs = 0;
    for (var i = 0; i < slipIds.length; i += 10) { enqueue_('payslipEmail', { runId: run.id, slipIds: slipIds.slice(i, i + 10), at: now }, me.id); jobs++; }
    audit_(me.id, 'payroll_email', run.id, { ref: run.ref, queued: slipIds.length, skipped: skipped.length });
    return { ok: true, queued: slipIds.length, jobs: jobs, skipped: skipped };
  });
}
function mailConfig_() {
  var p = PropertiesService.getScriptProperties();
  // Each organisation sends from its own mailbox (o<id>:M365_*). Only the home organisation uses the unprefixed keys: another
  // company's payslips must never leave from the home company's sender.
  var g = function (k) { return p.getProperty(orgKey_(k)); };
  var c = { tenant: g('M365_TENANT'), id: g('M365_CLIENT_ID'), secret: g('M365_CLIENT_SECRET'), sender: g('M365_SENDER') };
  return c.tenant && c.id && c.secret && c.sender ? c : null;
}
function graphToken_(c) {
  var r = UrlFetchApp.fetch('https://login.microsoftonline.com/' + encodeURIComponent(c.tenant) + '/oauth2/v2.0/token', { method: 'post', muteHttpExceptions: true,
    payload: { client_id: c.id, client_secret: c.secret, scope: 'https://graph.microsoft.com/.default', grant_type: 'client_credentials' } });
  var j = JSON.parse(r.getContentText() || '{}');
  if (!j.access_token) fail_('email_auth_failed');
  return j.access_token;
}
/** files: optional [{ name, type, bytes }] sent as attachments (scheduled reports send a CSV). */
function graphSend_(c, token, to, subject, html, files) {
  var r = UrlFetchApp.fetch('https://graph.microsoft.com/v1.0/users/' + encodeURIComponent(c.sender) + '/sendMail', { method: 'post', contentType: 'application/json',
    headers: { Authorization: 'Bearer ' + token }, muteHttpExceptions: true,
    payload: JSON.stringify({ message: { subject: subject, body: { contentType: 'HTML', content: html }, toRecipients: [{ emailAddress: { address: to } }],
      attachments: (files || []).map(function (f) { return { '@odata.type': '#microsoft.graph.fileAttachment', name: f.name, contentType: f.type, contentBytes: Utilities.base64Encode(f.bytes) }; }) }, saveToSentItems: true }) });
  if (r.getResponseCode() >= 300) fail_('email_send_failed');
}
var PAY_LABELS_AR = { leave_pay: 'راتب الإجازة مقدما', arrears: 'فروقات بأثر رجعي', basic: 'الراتب الأساسي', housing: 'بدل السكن', transport: 'بدل النقل', allowance: 'بدل', overtime: 'عمل إضافي', bonus: 'مكافأة', commission: 'عمولة',
  other_earning: 'استحقاق آخر', reimbursement: 'تعويض مصروفات', unpaid_leave: 'إجازة بدون راتب', sick_75: 'إجازة مرضية بثلاثة أرباع الأجر', sick_unpaid: 'إجازة مرضية بدون أجر', absence: 'غياب',
  late: 'دقائق التأخير', gosi: 'التأمينات الاجتماعية (حصة الموظف)', advance: 'قسط سلفة', fine: 'جزاء', other_deduction: 'خصم آخر' };
function payslipEmailHtml_(sl) {
  var e = sl.emp || {}, m = function (n) { return Number(n || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }); };
  var row = function (l) { return '<tr><td style="padding:6px 8px;border-bottom:1px solid #eee">' + (l.code === 'allowance' ? (/^بدل/.test(String(l.label || '')) ? l.label : PAY_LABELS_AR.allowance + ' ' + (l.label || '')) : (PAY_LABELS_AR[l.code] || l.code)) + (l.ref ? ' (' + l.ref + ')' : '') + '</td><td style="padding:6px 8px;border-bottom:1px solid #eee;text-align:left">' + m(l.amount) + '</td></tr>'; };
  return '<div dir="rtl" style="font-family:Tahoma,Arial,sans-serif;color:#17221A;max-width:560px">' +
    '<h2 style="color:#1C2A1F;margin:0 0 4px">قسيمة الراتب لشهر ' + sl.month + '</h2><p style="margin:0 0 14px;color:#4A5A4D">' + (e.name || '') + '، الرقم الوظيفي ' + (e.empNo || '') + '، المرجع ' + sl.ref + '</p>' +
    '<table style="width:100%;border-collapse:collapse;font-size:14px"><tr><th colspan="2" style="text-align:right;padding:6px 8px;background:#F2EEE4">الاستحقاقات</th></tr>' +
    sl.lines.filter(function (l) { return l.kind === 'earning'; }).map(row).join('') +
    '<tr><th colspan="2" style="text-align:right;padding:6px 8px;background:#F2EEE4">الاستقطاعات</th></tr>' + sl.lines.filter(function (l) { return l.kind === 'deduction'; }).map(row).join('') +
    '<tr><td style="padding:10px 8px;font-weight:bold">صافي الراتب</td><td style="padding:10px 8px;font-weight:bold;text-align:left">' + m(sl.net) + ' ر.س</td></tr></table>' +
    '<p style="color:#4A5A4D;font-size:12px">تجد القسيمة كاملة في التطبيق، صفحة ملفي. ' + settings_().companyNameAr + '، إدارة الموارد البشرية.</p></div>';
}


// ======================================================================= final settlement (Wave 3, 2026-10-18)
// The figures come from api_eosQuote (Art. 84/85 award, leave pay, last month's days unless locked, advances and loans owed).
// Prepared by a payroll holder or the hr role, approved by a different payroll holder (the numbers freeze), then the payout
// is recorded with the transfer reference. Approval closes the person's loans (a verified system settlement) and keeps the
// regular run of the last month from paying that month's days a second time (payrollEmps_).
function fsPublic_(x, emps) {
  var q = parseJson_(x.quoteJson, {}), e = emps[x.empId];
  return { id: x.id, ref: x.ref, emp: empCard_(e), lastDay: String(x.lastDay).slice(0, 10), reason: x.reason, status: x.status, net: Number(x.net) || 0, quote: q,
    preparedBy: emps[x.preparedBy] ? emps[x.preparedBy].name : '', approvedBy: emps[x.approvedBy] ? emps[x.approvedBy].name : '', approvedAt: x.approvedAt,
    paidOn: String(x.paidOn || '').slice(0, 10), paidRef: x.paidRef, note: x.note, createdAt: x.createdAt, preparedById: x.preparedBy };
}
function fsEmps_() { var o = {}; readAll_(SHEETS.EMP).forEach(function (e) { o[e.id] = e; }); return o; }
/** Employees whose last month is paid by an approved settlement: the regular run of that month leaves them out. */
function fsPaidMonth_(empId, month) {
  return readAll_(SHEETS.FSET).some(function (x) { return x.empId === empId && (x.status === 'approved' || x.status === 'paid') && String(x.lastDay).slice(0, 7) === month && Number(parseJson_(x.quoteJson, {}).lastMonthPay) > 0; });
}
function api_finalSettlementCreate(req, me) {
  if (!canPayroll_(me)) fail_('forbidden');
  if (req.empId === me.id) fail_('cannot_change_own_salary');
  var q = api_eosQuote({ empId: req.empId, lastDay: req.lastDay, reason: req.reason, art77: req.art77 }, me).eos;
  return withLock_(function () {
    if (readAll_(SHEETS.FSET).some(function (x) { return x.empId === req.empId && x.status !== 'cancelled'; })) fail_('already_exists');
    var now = new Date().toISOString(), row = { id: newId_('Z'), ref: nextRef_('settlement', refsOf_(SHEETS.FSET)), empId: req.empId, lastDay: q.lastDay, reason: q.reason,
      quoteJson: JSON.stringify(q), net: q.net, status: 'draft', preparedBy: me.id, preparedAt: now, approvedBy: '', approvedAt: '', paidOn: '', paidRef: '', paidBy: '',
      note: str_(req.note, 300), createdAt: now, updatedAt: now };
    append_(SHEETS.FSET, row);
    audit_(me.id, 'settlement_create', row.empId, { ref: row.ref, net: row.net });
    return { ok: true, settlement: fsPublic_(row, fsEmps_()) };
  });
}
/** A different payroll holder approves (numbers freeze) or rejects (note). Approval closes the loans still owed. */
function api_finalSettlementDecide(req, me) {
  if (!canApprovePayroll_(me)) fail_('forbidden');
  var decision = req.decision === 'approve' ? 'approve' : req.decision === 'reject' ? 'reject' : '';
  if (!decision) fail_('bad_request');
  return withLock_(function () {
    var x = findBy_(SHEETS.FSET, 'id', req.id), now = new Date().toISOString();
    if (!x || x.status !== 'draft') fail_('not_found');
    if (x.empId === me.id) fail_('cannot_decide_own');
    if (x.preparedBy === me.id) fail_('second_approver_required');
    if (decision === 'reject') { if (!str_(req.note, 300)) fail_('note_required'); x.status = 'cancelled'; x.note = str_(req.note, 300); }
    else {
      x.status = 'approved'; x.approvedBy = me.id; x.approvedAt = now;
      if (typeof loanRepaidMap_ === 'function') {
        var done = loanRepaidMap_();
        readAll_(SHEETS.LOAN).forEach(function (l) {
          var left = l.empId === x.empId ? loanOutstanding_(l, done) : 0;
          if (left <= 0) return;
          var s = parseJson_(l.settlementsJson, []);
          s.push({ id: newId_('S'), amount: left, on: today_(), reference: x.ref, status: 'verified', by: me.id, at: now, verifiedBy: 'system', verifiedAt: now });
          l.settlementsJson = JSON.stringify(s); l.closedOn = today_(); l.updatedAt = now; update_(SHEETS.LOAN, l);
        });
      }
    }
    x.updatedAt = now; update_(SHEETS.FSET, x);
    audit_(me.id, 'settlement_' + (decision === 'approve' ? 'approved' : 'rejected'), x.empId, { ref: x.ref });
    return { ok: true, settlement: fsPublic_(x, fsEmps_()) };
  });
}
function api_finalSettlementPaid(req, me) {
  if (!canApprovePayroll_(me)) fail_('forbidden');
  var ref = str_(req.paidRef, 60), on = isoDate_(req.paidOn) || today_();
  if (!ref) fail_('missing_fields');
  if (on > today_()) fail_('bad_date');
  return withLock_(function () {
    var x = findBy_(SHEETS.FSET, 'id', req.id);
    if (!x || x.status !== 'approved') fail_('not_found');
    if (x.empId === me.id) fail_('cannot_decide_own');
    x.status = 'paid'; x.paidOn = on; x.paidRef = ref; x.paidBy = me.id; x.updatedAt = new Date().toISOString();
    update_(SHEETS.FSET, x);
    audit_(me.id, 'settlement_paid', x.empId, { ref: x.ref, paidRef: ref });
    return { ok: true, settlement: fsPublic_(x, fsEmps_()) };
  });
}
function api_finalSettlementList(req, me) {
  if (!canPayroll_(me)) fail_('forbidden');
  var emps = fsEmps_();
  audit_(me.id, 'salary_view', '', { settlements: true });
  var leavers = Object.keys(emps).map(function (k) { return emps[k]; }).filter(function (e) { return e.lastWorkingDay || e.resignedOn || e.status !== 'active'; })
    .map(function (e) { return { id: e.id, empNo: String(e.empNo), name: e.name, lastDay: String(e.lastWorkingDay || '').slice(0, 10) }; });
  return { ok: true, rows: readAll_(SHEETS.FSET).sort(function (a, b) { return a.createdAt < b.createdAt ? 1 : -1; }).map(function (x) { return fsPublic_(x, emps); }),
    leavers: leavers, canApprove: canApprovePayroll_(me), me: me.id };
}
function api_myFinalSettlement(req, me) {
  var x = readAll_(SHEETS.FSET).filter(function (r) { return r.empId === me.id && (r.status === 'approved' || r.status === 'paid'); })[0];
  return { ok: true, settlement: x ? fsPublic_(x, fsEmps_()) : null };
}
hrisHook_('tasks', function (me, ctx, add) {
  if (!hasRole_(me, 'payroll')) return;
  var all = readAll_(SHEETS.FSET);
  add('settlement_approve', all.filter(function (x) { return x.status === 'draft' && x.preparedBy !== me.id && x.empId !== me.id; }).length, { tab: 'hr', sec: 'settlements' });
  add('settlement_pay', all.filter(function (x) { return x.status === 'approved' && x.empId !== me.id; }).length, { tab: 'hr', sec: 'settlements' });
});


// ======================================================================= annual pay review (Wave 3, 2026-10-18)
function crSeesPay_(me) { return canProposeComp_(me); } // the hr role or payroll
function crRows_(cycleId) { return readAll_(SHEETS.CRP).filter(function (p) { return p.cycleId === cycleId; }); }
function crPublic_(c, me, ctx) {
  var rows = crRows_(c.id), money = crSeesPay_(me), comp = readAll_(SHEETS.COMP), base = 0, inc = 0, proposed = 0;
  var mine = rows.filter(function (p) { if (money) return true; var e = ctx.emps[p.empId]; return e && manages_(me, e, ctx); });
  var out = mine.map(function (p) {
    var e = ctx.emps[p.empId], v = { id: p.id, emp: empCard_(e), pct: p.pct === '' ? null : Number(p.pct), note: p.note, proposedBy: ctx.emps[p.proposedBy] ? ctx.emps[p.proposedBy].name : '', status: p.status };
    if (money) { var k = compOn_(p.empId, today_(), comp), b = k ? k.basic + (c.basis === 'basic' ? 0 : k.housing) : 0; v.base = r2_(b); v.increase = r2_(b * (Number(p.pct) || 0) / 100); base += b; inc += v.increase; }
    if (p.pct !== '') proposed++;
    return v;
  });
  var o = { id: c.id, ref: c.ref, name: c.name, effectiveFrom: String(c.effectiveFrom).slice(0, 10), basis: c.basis, status: c.status, rows: out, proposed: proposed, total: mine.length,
    canManage: crSeesPay_(me), note: c.note };
  if (money) { o.budgetPct = Number(c.budgetPct) || 0; o.base = r2_(base); o.increase = r2_(inc); o.usedPct = base ? Math.round(inc / base * 1000) / 10 : 0; }
  return o;
}
function api_compCycleSave(req, me) {
  if (!crSeesPay_(me)) fail_('forbidden');
  var d = req.cycle || {}, name = str_(d.name, 100), eff = isoDate_(d.effectiveFrom), bud = Number(d.budgetPct);
  if (!name || !eff) fail_('missing_fields');
  if (!(bud >= 0 && bud <= 50)) fail_('bad_value');
  return withLock_(function () {
    if (readAll_(SHEETS.CRC).some(function (c) { return c.status === 'open'; })) fail_('already_exists');
    var ctx = orgCtx_(), now = new Date().toISOString(), c = { id: newId_('C'), ref: nextRef_('comp_cycle', refsOf_(SHEETS.CRC)), name: name, effectiveFrom: eff, budgetPct: bud,
      basis: d.basis === 'basic' ? 'basic' : 'basic_housing', status: 'open', note: str_(d.note, 300), createdBy: me.id, createdAt: now, closedAt: '' };
    append_(SHEETS.CRC, c);
    var rows = Object.keys(ctx.emps).map(function (k) { return ctx.emps[k]; }).filter(function (e) { return e.status === 'active' && !demoEmpIds_()[e.id]; })
      .map(function (e) { return { id: newId_('Q'), cycleId: c.id, empId: e.id, pct: '', note: '', proposedBy: '', status: 'open', updatedAt: now }; });
    appendMany_(SHEETS.CRP, rows);
    audit_(me.id, 'comp_cycle_open', '', { ref: c.ref, people: rows.length });
    return { ok: true, cycle: crPublic_(c, me, ctx) };
  });
}
function api_compCycleList(req, me) {
  var ctx = orgCtx_();
  if (!crSeesPay_(me) && !managesAnyone_(me, ctx)) fail_('forbidden');
  var rows = readAll_(SHEETS.CRC).filter(function (c) { return crSeesPay_(me) || c.status === 'open'; }).sort(function (a, b) { return a.createdAt < b.createdAt ? 1 : -1; });
  if (crSeesPay_(me)) audit_(me.id, 'salary_view', '', { compCycles: rows.length });
  return { ok: true, rows: rows.map(function (c) { return crPublic_(c, me, ctx); }), canManage: crSeesPay_(me) };
}
/** A manager (for their people) or the hr role / payroll proposes an increase % while the cycle is open. */
function api_compPropose(req, me) {
  if (!crSeesPay_(me) && !managesAnyone_(me, orgCtx_())) fail_('forbidden'); // the role gate comes before any validation
  var pct = Number(req.pct);
  if (!(pct >= 0 && pct <= 50) || Math.round(pct * 10) !== pct * 10) fail_('bad_value');
  return withLock_(function () {
    var ctx = orgCtx_(), p = findBy_(SHEETS.CRP, 'id', req.id);
    if (!p) fail_('not_found');
    var c = findBy_(SHEETS.CRC, 'id', p.cycleId), e = ctx.emps[p.empId];
    if (!c || c.status !== 'open') fail_('not_found');
    if (p.empId === me.id) fail_('cannot_change_own_salary');
    if (!crSeesPay_(me) && !(e && manages_(me, e, ctx))) fail_('forbidden');
    p.pct = pct; p.note = str_(req.note, 300); p.proposedBy = me.id; p.updatedAt = new Date().toISOString();
    update_(SHEETS.CRP, p);
    audit_(me.id, 'comp_cycle_propose', p.empId, { cycle: c.ref, pct: pct });
    return { ok: true };
  });
}
/** HR / payroll close the cycle: each increase above 0 becomes a pending salary proposal from the effective date. */
function api_compCycleClose(req, me) {
  if (!crSeesPay_(me)) fail_('forbidden');
  var c = findBy_(SHEETS.CRC, 'id', req.id);
  if (!c || c.status !== 'open') fail_('not_found');
  var comp = readAll_(SHEETS.COMP), made = 0, skipped = 0;
  crRows_(c.id).forEach(function (p) {
    var pct = Number(p.pct) || 0;
    if (!(pct > 0) || p.empId === me.id) { skipped++; return; }
    var k = compOn_(p.empId, today_(), comp);
    if (!k) { skipped++; return; }
    var f = 1 + pct / 100;
    api_hrCompPropose({ empId: p.empId, effectiveFrom: String(c.effectiveFrom).slice(0, 10), basic: r2_(k.basic * f), housing: r2_(c.basis === 'basic' ? k.housing : k.housing * f),
      transport: k.transport, other: k.other || {}, reason: c.ref + ' ' + c.name + ' +' + pct + '%' }, me);
    READ_MEMO_ = {}; made++;
  });
  return withLock_(function () {
    var x = findBy_(SHEETS.CRC, 'id', c.id);
    x.status = 'closed'; x.closedAt = new Date().toISOString(); update_(SHEETS.CRC, x);
    audit_(me.id, 'comp_cycle_close', '', { ref: x.ref, proposals: made });
    return { ok: true, proposals: made, skipped: skipped };
  });
}
hrisHook_('tasks', function (me, ctx, add) {
  var open = readAll_(SHEETS.CRC).filter(function (c) { return c.status === 'open'; });
  if (!open.length || crSeesPay_(me)) return;
  add('comp_review', readAll_(SHEETS.CRP).filter(function (p) { var e = ctx.emps[p.empId]; return p.cycleId === open[0].id && p.pct === '' && e && manages_(me, e, ctx); }).length, { tab: 'hr', sec: 'payreview' });
});

// ---------------- daily e-mail digest (2026-10-20; switched on by the owner) ----------------
/**
 * Once a day after `notifyHour` (Riyadh), everyone with an e-mail and something waiting in their bell gets one short
 * e-mail through Microsoft 365 (the same Graph sender as payslips): how many items wait and a link to the app. Nothing
 * else (no names, amounts or details) leaves the system. Runs only when ALL of these hold:
 *   setting notifyDigest = true; script properties M365_TENANT/CLIENT_ID/CLIENT_SECRET/SENDER; the
 *   script.external_request scope in appsscript.json, authorised once by the owner in the editor.
 * There is no trigger scope either, so it runs lazily: the first writing request after the hour sends up to 10 e-mails,
 * the next requests continue, one row per person per day in tab notifyLog (never two e-mails a day).
 */
var NOTIFY_BATCH_ = 5;
function notifySweep_() {
  try {
    var s = settings_();
    var mailOn = s.notifyDigest === true || String(s.notifyDigest) === 'true', waOn = s.whatsappDigest === true || String(s.whatsappDigest) === 'true';
    if (!mailOn && !waOn) return; // each channel has its own switch
    var now = localParts_(new Date()), hour = Number(String(now.time || '00:00').slice(0, 2));
    if (hour < (Number(s.notifyHour) || 7)) return;
    var c = cache_(), doneKey = 'notify:done:' + now.date;
    if (c.get(doneKey)) return;
    var cfg = mailOn ? mailConfig_() : null, wa = waOn ? waConfig_() : null; if (!cfg && !wa) return;
    if (!rateLimit_('notify:run', 1, 20)) return; // one sweep at a time
    var sent = {}; readAll_(SHEETS.NLOG).forEach(function (x) { if (String(x.date).slice(0, 10) === now.date) sent[x.empId] = 1; });
    var ctx = orgCtx_(), todo = Object.keys(ctx.emps).map(function (k) { return ctx.emps[k]; }).filter(function (e) { return e.status === 'active' && ((cfg && e.email) || (wa && waPhone_(e.phone))) && !sent[e.id]; });
    if (!todo.length) { c.put(doneKey, '1', 21600); return; }
    var token = null, rows = [], url = s.appUrl || 'https://besgasksa.github.io/BG-attendance/';
    todo.slice(0, NOTIFY_BATCH_).forEach(function (e) {
      var n = 0;
      try { n = (api_myTasks({}, e).tasks || []).filter(function (x) { return x.kind !== 'delegated'; }).reduce(function (a, x) { return a + (x.count || 0); }, 0); } catch (err) { n = 0; }
      var row = { id: newId_('N'), empId: e.id, date: now.date, count: n, status: 'none', at: new Date().toISOString() };
      if (n) {
        if (cfg && e.email) { try { token = token || graphToken_(cfg); graphSend_(cfg, token, e.email, 'لديك ' + n + ' بانتظارك | ' + n + ' waiting for you', notifyHtml_(e, n, url)); row.status = 'sent'; } catch (err) { row.status = 'failed'; } }
        if (wa && waPhone_(e.phone)) { try { waSend_(wa, waPhone_(e.phone), [String(n)]); row.wa = 'sent'; if (row.status !== 'sent') row.status = 'sent'; } catch (err) { row.wa = 'failed'; if (row.status === 'none') row.status = 'failed'; } }
      }
      rows.push(row);
    });
    appendMany_(SHEETS.NLOG, rows);
  } catch (e) { console.error('notify: ' + (e && e.message)); }
}
function notifyHtml_(e, n, url) {
  var esc = function (x) { return String(x || '').replace(/[&<>"]/g, function (m) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[m]; }); };
  return '<div dir="rtl" style="font-family:Tahoma,Arial,sans-serif;font-size:15px;color:#17221A">' +
    '<p>مرحبا ' + esc(e.name) + '،</p><p>لديك <b>' + n + '</b> بانتظارك في نظام الحضور والموارد البشرية (طلبات أو موافقات أو مهام).</p>' +
    '<p><a href="' + esc(url) + '" style="background:#4D6D51;color:#fff;padding:10px 18px;border-radius:8px;text-decoration:none">فتح التطبيق</a></p></div>' +
    '<hr style="border:0;border-top:1px solid #ddd"><div dir="ltr" style="font-family:Arial,sans-serif;font-size:14px;color:#17221A"><p>Hello ' + esc(e.nameEn || e.name) + ',</p>' +
    '<p>You have <b>' + n + '</b> item(s) waiting for you in the attendance and HR system.</p><p><a href="' + esc(url) + '">Open the app</a></p></div>';
}
/** Administrator: what is in place for e-mail, and a test message to their own address. */
function api_notifyStatus(req, me) {
  if (me.role !== 'admin') fail_('forbidden');
  var s = settings_(), cfg = mailConfig_(), today = localParts_(new Date()).date, log = readAll_(SHEETS.NLOG).filter(function (x) { return String(x.date).slice(0, 10) === today; });
  return { ok: true, enabled: s.notifyDigest === true || String(s.notifyDigest) === 'true', hour: Number(s.notifyHour) || 7, m365: !!cfg,
    today: { sent: log.filter(function (x) { return x.status === 'sent'; }).length, failed: log.filter(function (x) { return x.status === 'failed'; }).length, nothing: log.filter(function (x) { return x.status === 'none'; }).length } };
}
function api_notifyTest(req, me) {
  if (me.role !== 'admin') fail_('forbidden');
  var cfg = mailConfig_(); if (!cfg) fail_('email_not_configured');
  var emp = findBy_(SHEETS.EMP, 'id', me.id); if (!emp || !emp.email) fail_('no_email');
  if (!rateLimit_('notifytest:' + me.id, 5, 3600)) fail_('too_many_attempts');
  graphSend_(cfg, graphToken_(cfg), emp.email, 'رسالة تجربة | Test message', notifyHtml_(emp, 1, settings_().appUrl || 'https://besgasksa.github.io/BG-attendance/'));
  audit_(me.id, 'notify_test', me.id, null);
  return { ok: true, to: emp.email };
}


// ======================================================================= pay groups (2026-10-21)
// docs/research/2026-10-21-pay-groups-design.md. A pay group is a set of people paid together: its own monthly run,
// pay day, attendance cut-off, cost centre and WPS establishment, and optionally a closed list of the payroll staff who
// may see and run it (for example executive pay). People with no group (or in a stopped group) are in the general
// group (id ''). One run per group per month; a person is never on two payslips of the same month.
function payGroups_() { var o = {}; readAll_(SHEETS.PGRP).forEach(function (g) { if (g.status === 'active') o[g.id] = g; }); return o; }
function groupOf_(emp, groups) { var g = String(emp && emp.payGroupId || ''); return g && (groups || payGroups_())[g] ? g : ''; }
function pgManagers_(g) { return g ? parseJson_(g.managersJson, []) : []; }
/** May me see and run this group's payroll? The general group and open groups: every payroll holder (and the hr role). */
function payGroupAccess_(me, gid, groups) {
  if (!canPayroll_(me)) return false;
  var g = gid ? (groups || payGroups_())[gid] : null, m = pgManagers_(g);
  return !m.length || m.indexOf(me.id) >= 0;
}
function runAccess_(me, run, groups) { return !!run && payGroupAccess_(me, String(run.payGroupId || ''), groups); }
/** The attendance window of a month for a group: the calendar month, or (cut-off day c) the day after c last month to c. */
function pgWindow_(month, g) {
  var c = g ? Number(g.cutoffDay) || 0 : 0, first = month + '-01', last = monthLast_(month);
  if (!c) return { from: first, to: last, cutoff: 0 };
  var prev = addDays_(first, -1).slice(0, 7);
  return { from: addDays_(prev + '-' + String(c).padStart(2, '0'), 1), to: month + '-' + String(c).padStart(2, '0'), cutoff: c };
}
function publicGroup_(g, n) {
  return { id: g.id, code: g.code, nameAr: g.nameAr, nameEn: g.nameEn, payDay: Number(g.payDay) || 0, cutoffDay: Number(g.cutoffDay) || 0, costCenter: g.costCenter || '',
    wpsEstablishment: g.wpsEstablishment || '', managers: pgManagers_(g), status: g.status, members: n || 0 };
}
function api_payGroupList(req, me) {
  if (!canPayroll_(me)) fail_('forbidden');
  var all = readAll_(SHEETS.PGRP).filter(function (g) { return g.status !== 'deleted'; }), act = payGroups_(), count = { '': 0 }, emps = [];
  var names = {};
  readAll_(SHEETS.EMP).forEach(function (e) {
    names[e.id] = e.name;
    if (e.status !== 'active') return;
    var gid = groupOf_(e, act); count[gid] = (count[gid] || 0) + 1;
    var open = payGroupAccess_(me, gid, act);
    emps.push({ id: e.id, empNo: String(e.empNo), name: open ? e.name : '', groupId: gid, locked: !open });
  });
  var s = settings_();
  var general = { id: '', code: '', nameAr: 'المجموعة العامة', nameEn: 'General group', payDay: Number(s.payDay) || 0, cutoffDay: 0, costCenter: '', wpsEstablishment: '', managers: [], status: 'active', members: count[''] || 0, access: true };
  return { ok: true, groups: [general].concat(all.map(function (g) {
    var o = publicGroup_(g, count[g.id]); o.access = payGroupAccess_(me, g.id, act); o.managerNames = o.managers.map(function (id) { return names[id] || ''; }); return o;
  })), emps: emps, canEdit: true,
    staff: readAll_(SHEETS.EMP).filter(function (e) { return e.status === 'active' && canPayroll_(e); }).map(function (e) { return { id: e.id, name: e.name, payroll: hasRole_(e, 'payroll') }; }) };
}
/** Create or change a group (any payroll holder or the hr role; a closed group only by its own managers). */
function api_payGroupSave(req, me) {
  if (!canPayroll_(me)) fail_('forbidden');
  return withLock_(function () {
    var now = new Date().toISOString(), g = req.id ? findBy_(SHEETS.PGRP, 'id', String(req.id)) : null, act = payGroups_();
    if (req.id && (!g || g.status === 'deleted')) fail_('not_found');
    if (g && pgManagers_(g).length && pgManagers_(g).indexOf(me.id) < 0) fail_('forbidden');
    if (g && req.stop) {
      if (readAll_(SHEETS.EMP).some(function (e) { return e.status === 'active' && String(e.payGroupId || '') === g.id; })) fail_('group_not_empty');
      if (readAll_(SHEETS.RUN).some(function (r) { return r.payGroupId === g.id && r.status === 'draft'; })) fail_('run_open');
      g.status = 'stopped'; g.updatedAt = now; update_(SHEETS.PGRP, g); audit_(me.id, 'pay_group_stop', '', { code: g.code }); return { ok: true };
    }
    var d = req.group || {};
    if (!str_(d.nameAr, 80)) fail_('missing_fields');
    var payDay = Math.round(Number(d.payDay) || 0), cut = Math.round(Number(d.cutoffDay) || 0);
    if (payDay < 0 || payDay > 28 || cut < 0 || cut > 27) fail_('bad_value');
    var ctx = orgCtx_(), mg = (Array.isArray(d.managers) ? d.managers : []).map(String).filter(function (v, i, a) { return a.indexOf(v) === i; });
    mg.forEach(function (id) { var e = ctx.emps[id]; if (!e || e.status !== 'active' || !canPayroll_(e)) fail_('manager_not_payroll'); });
    // a closed group still needs four eyes: two people at least, one able to approve (payroll role), and the editor stays in
    if (mg.length && (mg.length < 2 || !mg.some(function (id) { return hasRole_(ctx.emps[id], 'payroll'); }) || mg.indexOf(me.id) < 0)) fail_('needs_two_managers');
    if (g && Number(g.cutoffDay || 0) !== cut && readAll_(SHEETS.RUN).some(function (r) { return r.payGroupId === g.id && r.status === 'draft'; })) fail_('run_open');
    var row = g || { id: newId_('G'), code: nextRef_('payGroup', refsOf_(SHEETS.PGRP)), status: 'active', createdAt: now, createdBy: me.id };
    row.nameAr = str_(d.nameAr, 80); row.nameEn = str_(d.nameEn, 80); row.payDay = payDay; row.cutoffDay = cut; row.costCenter = str_(d.costCenter, 40);
    row.wpsEstablishment = str_(d.wpsEstablishment, 40); row.managersJson = JSON.stringify(mg); row.updatedAt = now;
    if (g) update_(SHEETS.PGRP, row); else append_(SHEETS.PGRP, row);
    audit_(me.id, g ? 'pay_group_change' : 'pay_group_create', '', { code: row.code, closed: mg.length > 0, cutoff: cut });
    return { ok: true, group: publicGroup_(row, 0) };
  });
}
/** Move people into a group ('' = the general group). Needs access to both the old and the new group of each person. */
function api_payGroupAssign(req, me) {
  if (!canPayroll_(me)) fail_('forbidden');
  return withLock_(function () {
    var act = payGroups_(), to = String(req.groupId || '');
    if (to && !act[to]) fail_('not_found');
    if (!payGroupAccess_(me, to, act)) fail_('forbidden');
    var ids = (req.empIds || []).map(String).slice(0, 500), rows = [];
    ids.forEach(function (id) {
      var e = findBy_(SHEETS.EMP, 'id', id); if (!e) fail_('not_found');
      if (!payGroupAccess_(me, groupOf_(e, act), act)) fail_('forbidden');
      if (String(e.payGroupId || '') !== to) { e.payGroupId = to; e.updatedAt = new Date().toISOString(); rows.push(e); }
    });
    if (rows.length) updateMany_(SHEETS.EMP, rows);
    audit_(me.id, 'pay_group_assign', '', { group: to, people: rows.length });
    return { ok: true, moved: rows.length };
  });
}
/** People already on a (non-cancelled) payslip of this month in another run of the same scope: never paid twice. */
function paidElsewhere_(month, scope, runId) {
  var runs = {}; readAll_(SHEETS.RUN).forEach(function (r) { if (r.month === month && r.status !== 'cancelled' && r.id !== runId && runScope_(r) === scope) runs[r.id] = 1; });
  var o = {}; readAll_(SHEETS.SLIP).forEach(function (sl) { if (runs[sl.runId] && sl.status !== 'void') o[sl.empId] = 1; });
  return o;
}
/** Where each person's attendance was last counted: the attTo of their latest locked payslip (calendar month end before cut-offs). */
function lastAttTo_() {
  var o = {};
  readAll_(SHEETS.SLIP).forEach(function (sl) {
    if (sl.status !== 'locked') return;
    var inf = parseJson_(sl.infoJson, {}).info || {}, to = inf.attTo || monthLast_(String(sl.month));
    if (!o[sl.empId] || to > o[sl.empId]) o[sl.empId] = to;
  });
  return o;
}


// ======================================================================= total rewards statement (2026-10-23)
// The year's value to the employee: cash pay (package x 12) plus what the company pays on their behalf (GOSI employer share,
// medical insurance premiums, the end-of-service provision, Art. 84). Paid annual leave is shown as part of pay, not added.
// Own statement for everyone; another person's only for payroll staff with access to their pay group (logged as a salary view).
function api_myTotalRewards(req, me) {
  var who = me;
  if (req.empId && req.empId !== me.id) {
    if (!canPayroll_(me)) fail_('forbidden');
    who = findBy_(SHEETS.EMP, 'id', String(req.empId)); if (!who) fail_('not_found');
    if (!payGroupAccess_(me, groupOf_(who))) fail_('forbidden');
    audit_(me.id, 'salary_view', who.id, { totalRewards: true });
  }
  var t = today_(), c = currentComp_(who.id, t);
  if (!c) return { ok: true, none: true };
  var priv = findBy_(SHEETS.PRIV, 'empId', who.id) || {}, saudi = bool_(who.isSaudi), rates = gosiRates_(saudi, priv.gosiCohort, t.slice(0, 7));
  var gWage = Number(priv.gosiWage) || (c.basic + c.housing), base = Math.min(GOSI_MAX, Math.max(saudi ? GOSI_MIN : 0, gWage));
  var hire = isoDate_(who.hireDate) || joinedDate_(who), years = hire ? Math.max(0, (Date.parse(t) - Date.parse(hire)) / (365.25 * 864e5)) : 0;
  var ins = 0, insPeople = 0;
  readAll_(SHEETS.INSM).forEach(function (m) { if (m.empId === who.id && m.status === 'active') { ins += Number(m.premium) || 0; insPeople++; } });
  var cash = [{ code: 'basic', annual: r2_(c.basic * 12) }, { code: 'housing', annual: r2_(c.housing * 12) }, { code: 'transport', annual: r2_(c.transport * 12) }];
  Object.keys(c.other || {}).forEach(function (k) { cash.push({ code: 'allowance', label: k, annual: r2_((Number(c.other[k]) || 0) * 12) }); });
  cash = cash.filter(function (l) { return l.annual; });
  var leaveDays = Number(who.annualLeaveDays) || (years >= 5 ? 30 : 21);
  var company = [{ code: 'gosi_employer', annual: r2_(base * rates.er / 100 * 12), rate: rates.er },
    { code: 'medical', annual: r2_(ins), people: insPeople },
    { code: 'eos', annual: r2_(c.total * (years >= 5 ? 1 : 0.5)), perYear: years >= 5 ? 1 : 0.5 }].filter(function (l) { return l.annual; });
  var sum = function (a) { return r2_(a.reduce(function (s, l) { return s + l.annual; }, 0)); }, cashTotal = sum(cash), companyTotal = sum(company);
  return { ok: true, asOf: t, emp: { name: who.name, empNo: String(who.empNo) }, monthly: c.total, cash: cash, company: company, cashTotal: cashTotal, companyTotal: companyTotal,
    total: r2_(cashTotal + companyTotal), leave: { days: leaveDays, value: r2_(leaveDays * c.total / 30) }, years: Math.round(years * 10) / 10 };
}


// ======================================================================= WhatsApp (2026-10-23)
// The daily digest can also go by WhatsApp (Meta WhatsApp Cloud API): an approved template with one body parameter, the
// number of items waiting. Nothing else leaves the system. Needs script properties WA_PHONE_ID, WA_TOKEN, WA_TEMPLATE
// (template name) and optionally WA_LANG (default 'ar'), plus the admin setting whatsappDigest. The token is never in code.
function waConfig_() {
  // Each organisation's own WhatsApp number (o<id>:WA_*); the unprefixed keys belong to the home organisation only.
  var p = PropertiesService.getScriptProperties(), c = { phoneId: p.getProperty(orgKey_('WA_PHONE_ID')), token: p.getProperty(orgKey_('WA_TOKEN')),
    template: p.getProperty(orgKey_('WA_TEMPLATE')), lang: p.getProperty(orgKey_('WA_LANG')) || 'ar' };
  return c.phoneId && c.token && c.template ? c : null;
}
/** A Saudi mobile in international form without +: 05XXXXXXXX, 5XXXXXXXX, 9665XXXXXXXX, +966 5X... all give 9665XXXXXXXX; anything else ''. */
function waPhone_(raw) {
  var d = String(raw || '').replace(/\D/g, '');
  if (/^05\d{8}$/.test(d)) d = '966' + d.slice(1); else if (/^5\d{8}$/.test(d)) d = '966' + d; else if (/^009665\d{8}$/.test(d)) d = d.slice(2);
  return /^9665\d{8}$/.test(d) ? d : '';
}
function waSend_(c, to, params) {
  var r = UrlFetchApp.fetch('https://graph.facebook.com/v21.0/' + encodeURIComponent(c.phoneId) + '/messages', { method: 'post', contentType: 'application/json', muteHttpExceptions: true,
    headers: { Authorization: 'Bearer ' + c.token },
    payload: JSON.stringify({ messaging_product: 'whatsapp', to: to, type: 'template', template: { name: c.template, language: { code: c.lang },
      components: [{ type: 'body', parameters: params.map(function (x) { return { type: 'text', text: String(x) }; }) }] } }) });
  if (r.getResponseCode() >= 300) { console.error('whatsapp ' + r.getResponseCode() + ': ' + String(r.getContentText()).slice(0, 300)); throw new Error('whatsapp_failed'); }
  return true;
}
function api_waTest(req, me) {
  if (me.role !== 'admin') fail_('forbidden');
  var c = waConfig_(); if (!c) fail_('whatsapp_not_configured');
  var emp = findBy_(SHEETS.EMP, 'id', me.id), to = emp && waPhone_(emp.phone); if (!to) fail_('no_phone');
  if (!rateLimit_('watest:' + me.id, 5, 3600)) fail_('too_many_attempts');
  try { waSend_(c, to, ['1']); } catch (e) { fail_('whatsapp_failed'); }
  audit_(me.id, 'whatsapp_test', me.id, null);
  return { ok: true, to: to.slice(0, 5) + '•••' + to.slice(-2) };
}


// ======================================================================= platform import of a salary sheet (2026-11-03)
/**
 * Platform owner (setup key): load one organisation from its own monthly salary sheet, rows already parsed by the console.
 * - Each branch / group becomes a department with its own cost centre (CC-01, CC-02, ... in sheet order; existing ones reused).
 * - Each person becomes an employee (the number in the sheet, or the organisation's next number), marked incomplete:
 *   national ID, nationality, hire date and job title are left for HR.
 * - The package (basic, housing, transport) is approved from the month's first day: the sheet is the employer's own record.
 * - The month's payroll is a draft run with scope 'import': every line exactly as the sheet (absence, advances, fines,
 *   other deductions, bonuses, overtime), no GOSI added; a recalculation is refused so it can never drift from the sheet.
 *   A row whose net the sheet left at 0 is kept with a "withheld" line, so the run's totals equal the sheet's.
 * Approval and locking stay with the organisation's payroll people (second person rule), as for any run.
 */
function api_orgImport(req) {
  platformKeyOk_(req);
  return orgImport_(String(req.id || ''), String(req.month || ''), Array.isArray(req.rows) ? req.rows : []);
}
/** The import itself, for the console (above) and for a one-off run by the owner from the Apps Script editor. */
function orgImport_(id, month, rows) {
  if (!PropertiesService.getScriptProperties().getProperty('ORG:' + id)) fail_('org_not_found');
  if (!/^\d{4}-\d{2}$/.test(month)) fail_('bad_date');
  if (!rows.length || rows.length > 2000) fail_('bad_request');
  setOrg_(orgRec_(id));
  var n = function (v) { var x = Number(v); return isFinite(x) ? Math.round(x * 100) / 100 : 0; };
  var clean = rows.map(function (r, i) {
    var o = { line: i + 1, branch: str_(r.branch, 80) || 'الإدارة العامة', empNo: str_(r.empNo, 30), name: str_(r.name, 80), days: Math.max(0, Math.min(31, Math.round(n(r.days)))),
      basic: n(r.basic), housing: n(r.housing), transport: n(r.transport), overtime: n(r.overtime), bonus: n(r.bonus),
      absence: n(r.absence), advance: n(r.advance), fine: n(r.fine), other: n(r.other), net: r.net === '' || r.net == null ? null : n(r.net), note: str_(r.note, 200) };
    if (!o.name) fail_('missing_fields');
    if ([o.basic, o.housing, o.transport, o.overtime, o.bonus, o.absence, o.advance, o.fine, o.other].some(function (v) { return v < 0; })) fail_('bad_amount');
    return o;
  });
  return withLock_(function () {
    var now = new Date().toISOString(), first = month + '-01';
    if (readAll_(SHEETS.RUN).some(function (r) { return r.month === month && r.status !== 'cancelled' && !isDemoRun_(r) && !String(r.payGroupId || ''); })) fail_('run_exists');
    // departments = cost centres
    var depts = readAll_(SHEETS.DEPT), byName = {}, newDepts = [], cc = 0;
    depts.forEach(function (d) { byName[normName_(d.nameAr)] = d; var m = String(d.costCenter || '').match(/^CC-(\d+)$/); if (m) cc = Math.max(cc, Number(m[1])); });
    var branches = []; clean.forEach(function (r) { if (branches.indexOf(r.branch) < 0) branches.push(r.branch); });
    var codes = nextRefs_('department', branches.filter(function (b) { return !byName[normName_(b)]; }).length, codesOf_(depts)), ci = 0;
    branches.forEach(function (b) {
      if (byName[normName_(b)]) return;
      cc++; var d = { id: newId_('D'), code: codes[ci++] || '', nameAr: b, nameEn: '', parentId: '', headEmpId: '', costCenter: 'CC-' + String(cc).padStart(2, '0'), status: 'active', createdAt: now, updatedAt: now };
      byName[normName_(b)] = d; newDepts.push(d);
    });
    // employees
    var emps = readAll_(SHEETS.EMP), byNo = {}; emps.forEach(function (e) { byNo[String(e.empNo).trim()] = e; });
    var autoNos = nextEmpNos_(clean.filter(function (r) { return !r.empNo; }).length, emps), ai = 0, newEmps = [], updEmps = [], seen = {};
    clean.forEach(function (r) {
      if (r.empNo && seen[r.empNo]) fail_('duplicate_emp_no'); if (r.empNo) seen[r.empNo] = 1;
      var d = byName[normName_(r.branch)], e = r.empNo ? byNo[r.empNo] : null;
      if (e) { e.departmentId = d.id; e.department = d.nameAr; e.updatedAt = now; updEmps.push(e); }
      else {
        e = { id: newId_('E'), empNo: r.empNo || autoNos[ai++], name: r.name, nameEn: '', email: '', phone: '', department: d.nameAr, title: '', role: 'employee', status: 'active',
          zoneIds: '', shiftStart: '', shiftEnd: '', workdays: '', tokenVer: 0, actHash: '', actExp: '', actTries: 0, createdAt: now, updatedAt: now, departmentId: d.id,
          employmentType: '', hireDate: '', nationality: '' };
        newEmps.push(e); byNo[e.empNo] = e;
      }
      r.emp = e;
    });
    // approved packages from the month's first day
    var comps = [];
    clean.forEach(function (r) {
      if (!(r.basic > 0)) return;
      var c = compRowFrom_({ empId: r.emp.id, effectiveFrom: first, basic: r.basic, housing: r.housing, transport: r.transport, reason: 'استيراد من كشف رواتب ' + month }, 'platform');
      c.status = 'approved'; c.approvedBy = 'platform'; c.approvedAt = now; comps.push(c);
    });
    var salRefs = nextRefs_('salary', comps.length, refsOf_(SHEETS.COMP)); comps.forEach(function (c, i) { c.ref = salRefs[i]; });
    // the month's run, line by line as the sheet
    var run = { id: newId_('P'), ref: nextRef_('payroll', refsOf_(SHEETS.RUN)), month: month, status: 'draft', preparedBy: 'import', preparedAt: now, approvedBy: '', approvedAt: '',
      totalsJson: '', note: 'استيراد من كشف الرواتب كما هو (بدون تأمينات محسوبة)', emailedAt: '', createdAt: now, updatedAt: now, scope: 'import', payGroupId: '' };
    var slips = [], mismatch = [];
    clean.forEach(function (r) {
      var lines = [], add = function (l) { l.amount = r2_(l.amount); if (l.amount) lines.push(l); };
      add({ kind: 'earning', code: 'basic', amount: r.basic }); add({ kind: 'earning', code: 'housing', amount: r.housing }); add({ kind: 'earning', code: 'transport', amount: r.transport });
      add({ kind: 'earning', code: 'overtime', amount: r.overtime }); add({ kind: 'earning', code: 'bonus', amount: r.bonus });
      add({ kind: 'deduction', code: 'absence', days: Math.max(0, 30 - r.days) || undefined, amount: r.absence }); add({ kind: 'deduction', code: 'advance', amount: r.advance });
      add({ kind: 'deduction', code: 'fine', amount: r.fine }); add({ kind: 'deduction', code: 'other_deduction', amount: r.other });
      var calc = finish_({ lines: lines, warnings: [], info: { paidDays: r.days, imported: true, note: r.note } });
      if (r.net !== null && Math.abs(calc.net - r.net) > 0.01) {
        var due = calc.net;
        if (r.net === 0 && calc.net > 0) { add({ kind: 'deduction', code: 'other_deduction', label: 'موقوف الصرف (صافي الكشف صفر)', amount: calc.net }); calc = finish_({ lines: lines, warnings: ['withheld'], info: { paidDays: r.days, imported: true, note: r.note } }); }
        mismatch.push({ line: r.line, name: r.name, sheet: r.net, net: due });
      }
      slips.push(slipRow_(r.emp, run, calc, null));
    });
    var refs = nextRefs_('payslip', slips.length, refsOf_(SHEETS.SLIP)); slips.forEach(function (x, i) { x.ref = refs[i]; });
    run.totalsJson = JSON.stringify(totals_(slips));
    appendMany_(SHEETS.DEPT, newDepts); updateMany_(SHEETS.EMP, updEmps); appendMany_(SHEETS.EMP, newEmps);
    appendMany_(SHEETS.COMP, comps); append_(SHEETS.RUN, run); appendMany_(SHEETS.SLIP, slips);
    audit_('platform', 'org_import', run.id, { month: month, departments: newDepts.length, employees: newEmps.length, updated: updEmps.length, packages: comps.length, slips: slips.length });
    return { ok: true, orgId: id, month: month, run: run.ref, departments: newDepts.map(function (d) { return { name: d.nameAr, costCenter: d.costCenter }; }),
      created: newEmps.length, updated: updEmps.length, numbered: ai, packages: comps.length, totals: totals_(slips), mismatch: mismatch };
  });
}


// ======================================================================= payroll variance analysis (2026-11-04)
/**
 * Every number of a run against the two months before it, the way a payroll reviewer checks a batch before approving:
 * - totals: headcount, gross, deductions, net, GOSI (employee, employer), company cost; change vs last month, vs two months
 *   ago and vs their average;
 * - by department (cost centre) and by pay line (basic, housing, overtime, bonus, absence, advance, GOSI...);
 * - every person: each line this month and the two before, the change and why it matters. Flags: joiner, leaver (paid
 *   before, not now), returner, net up/down beyond the threshold, a line that appears or disappears, package change (basic
 *   or allowances moved), deductions spike, net zero or negative, one-off earnings, absence or unpaid days;
 * - a score per person (bigger and stranger changes first) so the reviewer reads the riskiest payslips first.
 * Prior months use every non-demo run of that month that is not cancelled (locked first, else draft), all pay groups added.
 * Read only: salary_view is audited like the run itself.
 */
var VAR_PCT_ = 10, VAR_MIN_ = 100; // a change counts when it is both 10% and 100 SAR or more
function api_payrollVariance(req, me) {
  if (!canPayroll_(me)) fail_('forbidden');
  var run = findBy_(SHEETS.RUN, 'id', req.id); if (!run) fail_('not_found'); if (!runAccess_(me, run)) fail_('forbidden');
  var pct = Math.max(1, Math.min(100, Number(req.pct) || VAR_PCT_)), minAmt = Math.max(0, Number(req.min) || VAR_MIN_);
  var m0 = run.month, m1 = addMonths_(m0, -1), m2 = addMonths_(m0, -2);
  // the same pay group only, and only runs this viewer may open (2026-11-25: other groups showed as false leavers, and a
  // closed group's names reached payroll users outside it)
  var groupsV = payGroups_(), gidV = String(run.payGroupId || '');
  var runs = readAll_(SHEETS.RUN).filter(function (r) { return r.status !== 'cancelled' && !isDemoRun_(r) && String(r.payGroupId || '') === gidV && runAccess_(me, r, groupsV); });
  var pick = function (month) { var rs = runs.filter(function (r) { return r.month === month; }); var locked = rs.filter(function (r) { return r.status === 'locked'; }); return (locked.length ? locked : rs).map(function (r) { return r.id; }); };
  var ids = { m0: [run.id], m1: pick(m1), m2: pick(m2) };
  var slips = readAll_(SHEETS.SLIP).filter(function (x) { return x.status !== 'void'; });
  var emps = {}; readAll_(SHEETS.EMP).forEach(function (e) { emps[e.id] = e; });
  var depts = {}; readAll_(SHEETS.DEPT).forEach(function (d) { depts[d.id] = d; });
  var keys = ['m0', 'm1', 'm2'], per = {}, lineCodes = {};
  keys.forEach(function (k) {
    slips.filter(function (x) { return ids[k].indexOf(x.runId) >= 0; }).forEach(function (x) {
      var p = per[x.empId] = per[x.empId] || { m0: null, m1: null, m2: null };
      var cur = p[k] || { gross: 0, deductions: 0, net: 0, gosiEmployee: 0, gosiEmployer: 0, companyCost: 0, paidDays: 0, absentDays: 0, lines: {} };
      cur.gross += Number(x.gross) || 0; cur.deductions += Number(x.deductions) || 0; cur.net += Number(x.net) || 0;
      cur.gosiEmployee += Number(x.gosiEmployee) || 0; cur.gosiEmployer += Number(x.gosiEmployer) || 0;
      cur.companyCost += Number(x.companyCost) || ((Number(x.gross) || 0) + (Number(x.gosiEmployer) || 0));
      cur.paidDays += Number(x.paidDays) || 0; cur.absentDays += Number(x.absentDays) || 0;
      lines_(x).forEach(function (l) { var c = lineKey_(l); lineCodes[c] = 1; cur.lines[c] = r2_((cur.lines[c] || 0) + (Number(l.amount) || 0)); });
      p[k] = cur;
    });
  });
  var chg = function (a, b) { a = Number(a) || 0; b = Number(b) || 0; return { diff: r2_(a - b), pct: b ? r2_((a - b) / Math.abs(b) * 100) : (a ? null : 0) }; };
  var big = function (a, b) { var c = chg(a, b); return Math.abs(c.diff) >= minAmt && (c.pct === null || Math.abs(c.pct) >= pct); };
  var people = [], tot = { m0: {}, m1: {}, m2: {} }, byDept = {}, byLine = {};
  var F = ['gross', 'deductions', 'net', 'gosiEmployee', 'gosiEmployer', 'companyCost'];
  Object.keys(per).forEach(function (empId) {
    var p = per[empId], e = emps[empId] || {}, dname = (depts[e.departmentId] && depts[e.departmentId].nameAr) || e.department || '-';
    var cc = (depts[e.departmentId] && depts[e.departmentId].costCenter) || '';
    keys.forEach(function (k) {
      if (!p[k]) return;
      tot[k].headcount = (tot[k].headcount || 0) + 1;
      F.forEach(function (f) { tot[k][f] = r2_((tot[k][f] || 0) + p[k][f]); });
      var dk = dname; byDept[dk] = byDept[dk] || { name: dname, costCenter: cc, m0: { net: 0, gross: 0, head: 0 }, m1: { net: 0, gross: 0, head: 0 }, m2: { net: 0, gross: 0, head: 0 } };
      byDept[dk][k].net = r2_(byDept[dk][k].net + p[k].net); byDept[dk][k].gross = r2_(byDept[dk][k].gross + p[k].gross); byDept[dk][k].head++;
      Object.keys(p[k].lines).forEach(function (c) { byLine[c] = byLine[c] || { code: c, m0: 0, m1: 0, m2: 0, people: { m0: 0, m1: 0, m2: 0 } }; byLine[c][k] = r2_(byLine[c][k] + p[k].lines[c]); byLine[c].people[k]++; });
    });
    if (!p.m0 && !p.m1) return; // only two months ago: not part of this comparison
    var c0 = p.m0 || { gross: 0, deductions: 0, net: 0, lines: {} }, c1 = p.m1, c2 = p.m2, flags = [], score = 0;
    var base = c1 || c2;
    if (p.m0 && !c1 && !c2) { flags.push('joiner'); score += 30; }
    if (p.m0 && !c1 && c2) { flags.push('returner'); score += 25; }
    if (!p.m0 && c1) { flags.push('leaver'); score += 35; }
    if (p.m0 && base) {
      var nc = chg(c0.net, base.net);
      if (big(c0.net, base.net)) { flags.push(nc.diff > 0 ? 'net_up' : 'net_down'); score += Math.min(60, Math.abs(nc.pct || 100) * 0.6); }
      if (big(c0.deductions, base.deductions) && c0.deductions > base.deductions) { flags.push('deductions_spike'); score += 15; }
      var pk = ['e:basic', 'e:housing', 'e:transport'].some(function (k) { return Math.abs((c0.lines[k] || 0) - (base.lines[k] || 0)) >= 1 && (base.lines[k] || 0) > 0 && (c0.lines[k] || 0) > 0; });
      if (pk) { flags.push('package_change'); score += 20; }
      Object.keys(c0.lines).forEach(function (k) { if (!base.lines[k] && c0.lines[k] >= minAmt) { flags.push('new_line:' + k); score += 10; } });
      Object.keys(base.lines).forEach(function (k) { if (!c0.lines[k] && base.lines[k] >= minAmt) { flags.push('gone_line:' + k); score += 8; } });
    }
    if (p.m0 && c0.net <= 0) { flags.push('net_zero'); score += 40; }
    if (p.m0 && (c0.lines['e:bonus'] || c0.lines['e:overtime'] || c0.lines['e:other_earning'])) { flags.push('one_off'); score += 5; }
    if (p.m0 && (c0.lines['d:absence'] || c0.lines['d:unpaid_leave'])) { flags.push('absence'); score += 5; }
    var lines = {}; Object.keys(c0.lines || {}).concat(Object.keys((c1 || {}).lines || {}), Object.keys((c2 || {}).lines || {})).forEach(function (k) { lines[k] = [r2_((c0.lines || {})[k] || 0), r2_(c1 ? c1.lines[k] || 0 : 0), r2_(c2 ? c2.lines[k] || 0 : 0)]; });
    people.push({ empId: empId, empNo: String(e.empNo || ''), name: e.name || '', department: dname, costCenter: cc,
      m0: p.m0 ? { gross: r2_(c0.gross), deductions: r2_(c0.deductions), net: r2_(c0.net), days: c0.paidDays } : null,
      m1: c1 ? { gross: r2_(c1.gross), deductions: r2_(c1.deductions), net: r2_(c1.net), days: c1.paidDays } : null,
      m2: c2 ? { gross: r2_(c2.gross), deductions: r2_(c2.deductions), net: r2_(c2.net), days: c2.paidDays } : null,
      netVsM1: c1 ? chg(c0.net, c1.net) : null, netVsM2: c2 ? chg(c0.net, c2.net) : null, lines: lines, flags: flags, score: Math.round(score) });
  });
  people.sort(function (a, b) { return b.score - a.score || Math.abs((b.netVsM1 || {}).diff || 0) - Math.abs((a.netVsM1 || {}).diff || 0); });
  var totals = {}; ['headcount'].concat(F).forEach(function (f) { var a = tot.m0[f] || 0, b = tot.m1[f] || 0, c = tot.m2[f] || 0; totals[f] = { m0: a, m1: b, m2: c, vsM1: chg(a, b), vsM2: chg(a, c), vsAvg: chg(a, (b && c) ? (b + c) / 2 : (b || c)) }; });
  var dl = Object.keys(byDept).map(function (k) { var d = byDept[k]; d.vsM1 = chg(d.m0.net, d.m1.net); d.vsM2 = chg(d.m0.net, d.m2.net); return d; }).sort(function (a, b) { return Math.abs(b.vsM1.diff) - Math.abs(a.vsM1.diff); });
  var ll = Object.keys(byLine).map(function (k) { var l = byLine[k]; l.vsM1 = chg(l.m0, l.m1); l.vsM2 = chg(l.m0, l.m2); return l; }).sort(function (a, b) { return Math.abs(b.vsM1.diff) - Math.abs(a.vsM1.diff); });
  var count = {}; people.forEach(function (x) { x.flags.forEach(function (f) { var k = f.split(':')[0]; count[k] = (count[k] || 0) + 1; }); });
  // what explains the change in net: joiners and leavers, then people who stayed (by line)
  var bridge = { from: totals.net.m1, joiners: 0, leavers: 0, stayers: 0, to: totals.net.m0 };
  people.forEach(function (x) { var a = x.m0 ? x.m0.net : 0, b = x.m1 ? x.m1.net : 0; if (x.m0 && !x.m1) bridge.joiners = r2_(bridge.joiners + a); else if (!x.m0 && x.m1) bridge.leavers = r2_(bridge.leavers - b); else bridge.stayers = r2_(bridge.stayers + a - b); });
  // ---- deeper analysis (2026-11-07) ----
  // drivers: what moved the net of people paid in both months, by kind of line; the parts add up to bridge.stayers exactly
  var drivers = {}; VAR_DRIVERS_.forEach(function (k) { drivers[k] = 0; });
  people.forEach(function (x) {
    if (!x.m0 || !x.m1) return;
    var p = per[x.empId], L0 = p.m0.lines, L1 = p.m1.lines, keysL = {}; Object.keys(L0).concat(Object.keys(L1)).forEach(function (k) { keysL[k] = 1; });
    var reasons = [];
    Object.keys(keysL).forEach(function (k) {
      var d = r2_((L0[k] || 0) - (L1[k] || 0)); if (!d) return;
      var effect = k.indexOf('d:') === 0 ? -d : d; // a bigger deduction lowers net
      drivers[varDriver_(k)] = r2_(drivers[varDriver_(k)] + effect);
      reasons.push({ line: k, from: r2_(L1[k] || 0), to: r2_(L0[k] || 0), effect: effect });
    });
    reasons.sort(function (u, v) { return Math.abs(v.effect) - Math.abs(u.effect); });
    x.reasons = reasons.slice(0, 3);
  });
  var explained = VAR_DRIVERS_.reduce(function (t, k) { return r2_(t + drivers[k]); }, 0);
  drivers.other = r2_(drivers.other + r2_(bridge.stayers - explained)); // rounding and net-only adjustments: shown, never hidden
  // volume vs rate: headcount effect at last month's average net, rate effect at this month's headcount; they sum to the change
  var h0 = tot.m0.headcount || 0, h1 = tot.m1.headcount || 0, a0 = h0 ? (tot.m0.net || 0) / h0 : 0, a1 = h1 ? (tot.m1.net || 0) / h1 : 0;
  var volumeRate = { headcountEffect: r2_((h0 - h1) * a1), rateEffect: r2_((a0 - a1) * h0), avgNow: r2_(a0), avgBefore: r2_(a1) };
  // twelve months: one point per month with a run (locked preferred), all pay groups added
  var trend = [];
  for (var i = 11; i >= 0; i--) {
    var mm = addMonths_(m0, -i), rid = i === 0 ? [run.id] : pick(mm); if (!rid.length) { trend.push({ month: mm, none: true }); continue; }
    var pt = { month: mm, headcount: 0, gross: 0, net: 0, companyCost: 0 }, seen = {};
    slips.forEach(function (x) { if (rid.indexOf(x.runId) < 0) return; if (!seen[x.empId]) { seen[x.empId] = 1; pt.headcount++; } pt.gross = r2_(pt.gross + (Number(x.gross) || 0)); pt.net = r2_(pt.net + (Number(x.net) || 0)); pt.companyCost = r2_(pt.companyCost + (Number(x.companyCost) || ((Number(x.gross) || 0) + (Number(x.gosiEmployer) || 0)))); });
    trend.push(pt);
  }
  // expected (contract package for the month) vs actual gross, per person paid this month
  var comps = currentCompMap_(monthLast_(m0) > today_() ? today_() : monthLast_(m0)), expTotal = 0, actTotal = 0;
  people.forEach(function (x) {
    if (!x.m0) return; var c = comps[x.empId]; if (!c) return;
    var pkg = r2_((Number(c.basic) || 0) + (Number(c.housing) || 0) + (Number(c.transport) || 0) + Object.keys(c.other || {}).reduce(function (t, k) { return t + (Number(c.other[k]) || 0); }, 0));
    x.expected = pkg; x.vsPackage = chg(x.m0.gross, pkg); expTotal = r2_(expTotal + pkg); actTotal = r2_(actTotal + x.m0.gross);
  });
  audit_(me.id, 'salary_view', run.id, { variance: run.ref });
  return { ok: true, run: { id: run.id, ref: run.ref, month: m0, status: run.status }, months: { m0: m0, m1: m1, m2: m2, have1: ids.m1.length > 0, have2: ids.m2.length > 0 },
    threshold: { pct: pct, min: minAmt }, totals: totals, bridge: bridge, departments: dl, lines: ll, people: people, counts: count,
    drivers: drivers, volumeRate: volumeRate, trend: trend, expected: { package: expTotal, actual: actTotal, diff: chg(actTotal, expTotal) } };
}
/** The driver a pay line belongs to (variance waterfall). Deductions are signed by the caller. */
var VAR_DRIVERS_ = ['pay', 'overtime', 'oneoff', 'absence', 'gosi', 'advances', 'fines', 'otherDeductions', 'other'];
function varDriver_(k) {
  var code = String(k).split(':')[1] || '';
  if (k.indexOf('e:') === 0) return ['basic', 'housing', 'transport', 'allowance'].indexOf(code) >= 0 ? 'pay' : code === 'overtime' ? 'overtime' : ['bonus', 'other_earning', 'reimbursement', 'commission'].indexOf(code) >= 0 ? 'oneoff' : 'other';
  if (['absence', 'unpaid_leave', 'sick_75', 'sick_unpaid', 'late'].indexOf(code) >= 0) return 'absence';
  if (code === 'gosi') return 'gosi';
  if (code === 'advance' || code === 'loan') return 'advances';
  if (code === 'fine') return 'fines';
  return 'otherDeductions';
}
function addMonths_(ym, n) { var y = Number(ym.slice(0, 4)), m = Number(ym.slice(5, 7)) - 1 + n; y += Math.floor(m / 12); m = ((m % 12) + 12) % 12; return y + '-' + String(m + 1).padStart(2, '0'); }


// ======================================================================= payroll variance, whole month (2026-11-17)
/**
 * The deep variance engine: one month against a base (last month, two months ago, the average of the three before, the
 * same month last year, or any month), every establishment's run of each month added (pay groups), seen only through the
 * runs this viewer may open (runAccess_). Breakdowns by employee, department, location (work location / branch), city,
 * establishment (pay group), nationality, Saudi / non-Saudi, employment type and position, plus pay lines, a bridge from
 * base to current net (joiners, leavers, and the stayers split by driver), volume vs rate and a 12-month trend.
 * Filters (any dimension, flags, free text, "changed only") are applied to people first and every table is rebuilt from
 * the filtered people, so all numbers on the screen always agree with each other.
 * City: script property map location -> city (varianceCities), else rules on the location's name, else Riyadh marked
 * 'assumed' so the screen can say which cities are guesses.
 * Read only; audited as salary_view.
 */
/** One key per pay item for the variance and pivot tables: kind, code, and the line's own name when it has one that is not a
 * one-off adjustment's free-text reason (adjustments carry a ref). Same rule as regKey() in js/payroll.js. */
function lineKey_(l) {
  var lb = String(l.label || '').trim(), split = lb && !l.ref && l.code !== 'basic' && l.code !== 'gosi' && l.code !== 'overtime';
  return (l.kind === 'deduction' ? 'd:' : 'e:') + l.code + (split ? ':' + lb.replace(/:/g, ' ') : '');
}
var VARM_DIMS_ = ['department', 'location', 'city', 'payGroup', 'nationality', 'saudi', 'employmentType', 'title'];
var VARM_FIELDS_ = ['gross', 'deductions', 'net', 'gosiEmployee', 'gosiEmployer', 'companyCost'];
var CITY_RULES_ = [[/عرعر|arar|المساعدية|العزيزية|اشبيلية/i, 'عرعر'], [/جد[هة]|jedd?ah|jaddah/i, 'جدة'], [/حائل|hail/i, 'حائل'],
  [/qassim|القصيم|بريد[هة]|عنيز[هة]/i, 'القصيم'], [/أملج|املج|amluj|umluj/i, 'أملج'], [/حفر|hafr/i, 'حفر الباطن'], [/مك[هة]|makk?ah|mecca/i, 'مكة المكرمة'],
  [/المدين[هة]|madinah|medina/i, 'المدينة المنورة'], [/الدمام|dammam|الخبر|khobar|الظهران|dhahran/i, 'المنطقة الشرقية'], [/تبوك|tabuk/i, 'تبوك'], [/ابها|أبها|abha|خميس|khamis/i, 'عسير']];
function varCityMap_() { return parseJson_(PropertiesService.getScriptProperties().getProperty(orgKey_('varCities')), {}) || {}; }
function cityOf_(loc, map) {
  loc = String(loc || '').trim();
  if (!loc) return { city: '-', source: 'none' };
  if (map && map[loc]) return { city: String(map[loc]), source: 'set' };
  for (var i = 0; i < CITY_RULES_.length; i++) if (CITY_RULES_[i][0].test(loc)) return { city: CITY_RULES_[i][1], source: 'rule' };
  return { city: 'الرياض', source: 'assumed' };
}
/** Locations and their cities; mode 'save' stores { map: { location: city } } (hr or payroll). */
function api_varianceCities(req, me) {
  if (!canPayroll_(me)) fail_('forbidden');
  var map = varCityMap_();
  if (String(req.mode || '') === 'save') {
    var next = {}, src = req.map || {}, keys = Object.keys(src);
    if (keys.length > 500) fail_('bad_request');
    keys.forEach(function (k) { var l = str_(k, 80), c = str_(src[k], 40); if (l && c) next[l] = c; });
    PropertiesService.getScriptProperties().setProperty(orgKey_('varCities'), JSON.stringify(next));
    audit_(me.id, 'variance_cities', '', { count: Object.keys(next).length });
    map = next;
  }
  var count = {};
  readAll_(SHEETS.EMP).forEach(function (e) { var l = String(e.workLocation || '').trim(); if (l) count[l] = (count[l] || 0) + 1; });
  return { ok: true, locations: Object.keys(count).sort().map(function (l) { var c = cityOf_(l, map); return { location: l, city: c.city, source: c.source, people: count[l] }; }) };
}
/**
 * The payroll book month by month, shared by the variance engine and the month-by-month sheet (2026-11-18): the runs this
 * viewer may open (per pay group a month's locked runs when there are any, else its drafts), each person's totals and lines per
 * month, and which months are net-only (imported from the disbursement report as one "approved net" line, no breakdown).
 */
function payBook_(me, o) {
  o = o || {}; // o.group: one pay group only ('' = the general group); o.runId: that run alone stands for its month (the run page)
  var groups = payGroups_(), gName = {}, oRun = o.runId ? findBy_(SHEETS.RUN, 'id', o.runId) : null;
  readAll_(SHEETS.PGRP).forEach(function (g) { gName[g.id] = g.nameAr || g.code || g.id; });
  // o.open (executives, varianceSummary): every group that is not closed, stopped groups included (their managers list still counts)
  var closed = {}; if (o.open) readAll_(SHEETS.PGRP).forEach(function (g) { if (pgManagers_(g).length) closed[g.id] = 1; });
  var runs = readAll_(SHEETS.RUN).filter(function (r) { return r.status !== 'cancelled' && !isDemoRun_(r) && (o.open ? !closed[String(r.payGroupId || '')] : runAccess_(me, r, groups)) && (o.group === undefined || String(r.payGroupId || '') === o.group); });
  var months = {}; runs.forEach(function (r) { months[r.month] = 1; }); months = Object.keys(months).sort().reverse();
  var runIds = function (m) {
    if (oRun && oRun.month === m && runs.some(function (r) { return r.id === oRun.id; })) return [oRun.id];
    var by = {}; runs.forEach(function (r) { if (r.month !== m) return; var g = String(r.payGroupId || ''); (by[g] = by[g] || []).push(r); });
    var out = []; Object.keys(by).forEach(function (g) { var rs = by[g], lk = rs.filter(function (r) { return r.status === 'locked'; }); (lk.length ? lk : rs).forEach(function (r) { out.push(r.id); }); });
    return out;
  };
  var slipsByRun = {}; readAll_(SHEETS.SLIP).forEach(function (x) { if (x.status !== 'void') (slipsByRun[x.runId] = slipsByRun[x.runId] || []).push(x); });
  var runGroup = {}, runGid = {}; runs.forEach(function (r) { var g = String(r.payGroupId || ''); runGroup[r.id] = g && gName[g] ? gName[g] : 'عام'; runGid[r.id] = g; });
  var cache = {}, netOnly = {};
  var perMonth = function (m) {
    if (cache[m]) return cache[m];
    var out = {}, slips = 0, bare = 0;
    runIds(m).forEach(function (rid) {
      (slipsByRun[rid] || []).forEach(function (x) {
        var ls = lines_(x); slips++;
        if (ls.length === 1 && ls[0].code === 'other_earning' && /صافي الراتب المعتمد|approved net/i.test(String(ls[0].label || ''))) bare++;
        var c = out[x.empId] = out[x.empId] || { gross: 0, deductions: 0, net: 0, gosiEmployee: 0, gosiEmployer: 0, companyCost: 0, paidDays: 0, absentDays: 0, lines: {}, group: runGroup[rid], gids: {}, slips: [] };
        c.gids[runGid[rid]] = 1; c.slips.push({ id: x.id, ref: x.ref, runId: rid });
        c.gross += Number(x.gross) || 0; c.deductions += Number(x.deductions) || 0; c.net += Number(x.net) || 0;
        c.gosiEmployee += Number(x.gosiEmployee) || 0; c.gosiEmployer += Number(x.gosiEmployer) || 0;
        c.companyCost += Number(x.companyCost) || ((Number(x.gross) || 0) + (Number(x.gosiEmployer) || 0));
        c.paidDays += Number(x.paidDays) || 0; c.absentDays += Number(x.absentDays) || 0;
        ls.forEach(function (l) { var k = lineKey_(l); c.lines[k] = r2_((c.lines[k] || 0) + (Number(l.amount) || 0)); });
      });
    });
    if (slips && bare * 2 >= slips) netOnly[m] = true;
    return (cache[m] = out);
  };
  var emps = {}; readAll_(SHEETS.EMP).forEach(function (e) { emps[e.id] = e; });
  var depts = {}; readAll_(SHEETS.DEPT).forEach(function (d) { depts[d.id] = d; });
  var cityMap = varCityMap_();
  var dimsOf = function (e) {
    var d = depts[e.departmentId], c = cityOf_(e.workLocation, cityMap);
    return { department: (d && (d.nameAr || d.nameEn)) || e.department || '-', location: String(e.workLocation || '').trim() || '-', city: c.city, citySource: c.source,
      payGroup: e.payGroupId && gName[e.payGroupId] ? gName[e.payGroupId] : 'عام', nationality: e.nationality || '-', saudi: bool_(e.isSaudi) ? 'saudi' : 'nonSaudi',
      employmentType: e.employmentType || '-', title: e.title || '-' };
  };
  return { months: months, runIds: runIds, perMonth: perMonth, isNetOnly: function (m) { perMonth(m); return !!netOnly[m]; }, emps: emps, dimsOf: dimsOf };
}
/** Filters shared by the variance engine and the month-by-month sheet: every dimension (lists), flags, free text, changed only. */
function varFilter_(f) {
  f = f || {}; var q = normName_(str_(f.q, 60));
  var pass = function (x, skip) {
    for (var i = 0; i < VARM_DIMS_.length; i++) { var k = VARM_DIMS_[i], want = f[k]; if (k !== skip && Array.isArray(want) && want.length && want.indexOf(x.dims[k]) < 0) return false; }
    if (skip !== 'flags' && x.flags && Array.isArray(f.flags) && f.flags.length && !f.flags.some(function (g) { return x.flags.indexOf(g) >= 0; })) return false;
    if (f.changed && x.flags && !x.flags.length) return false;
    if (q && normName_(x.name).indexOf(q) < 0 && String(x.empNo).indexOf(q) < 0) return false;
    return true;
  };
  // option counts per dimension under every OTHER filter, so a count never promises rows the screen will not show
  var options = function (all) {
    var o = {}; VARM_DIMS_.forEach(function (k) { var c = {}; all.forEach(function (x) { var v = x.dims[k]; if (!(v in c)) c[v] = 0; if (pass(x, k)) c[v]++; }); o[k] = Object.keys(c).sort().map(function (v) { return { value: v, count: c[v] }; }); });
    return o;
  };
  return { pass: pass, options: options, narrow: (Array.isArray(f.flags) && f.flags.length) || !!f.changed || !!q, f: f };
}
/**
 * Month by month (2026-11-18): any set of months side by side, every person's gross, deductions, net, company cost, employer
 * GOSI and days in each, filtered by the same filters as the variance engine (option counts follow the other filters). Every
 * total on the screen is summed from the people returned, so the sheet and its totals always agree. Payroll access only, runs
 * through runAccess_; read only; audited as salary_view.
 * req: { months: ['YYYY-MM', ...] (up to 24) | n: 3..24 (the latest n), filters }
 */
function api_payrollMonthly(req, me) {
  if (!canPayroll_(me)) fail_('forbidden');
  var book = payBook_(me), avail = book.months.slice().sort();
  if (!avail.length) return { ok: true, empty: true, months: [], allMonths: [] };
  var want = Array.isArray(req.months) ? req.months.map(String).filter(function (m, i, a) { return /^\d{4}-(0[1-9]|1[0-2])$/.test(m) && a.indexOf(m) === i && avail.indexOf(m) >= 0; }).sort().slice(-24) : [];
  if (!want.length) want = avail.slice(-Math.max(1, Math.min(24, Number(req.n) || 12)));
  var VF = varFilter_(req.filters), all = {};
  want.forEach(function (m) {
    var pm = book.perMonth(m);
    Object.keys(pm).forEach(function (id) {
      var x = all[id];
      if (!x) { var e = book.emps[id] || { id: id, name: '?', empNo: '' }; x = all[id] = { empId: id, empNo: String(e.empNo || ''), name: e.name || '', status: e.status || '', dims: book.dimsOf(e), m: {} }; }
      var c = pm[id]; x.m[m] = [r2_(c.gross), r2_(c.deductions), r2_(c.net), r2_(c.companyCost), r2_(c.paidDays), r2_(c.gosiEmployer), c.group];
    });
  });
  var list = Object.keys(all).map(function (id) { return all[id]; });
  var keep = list.filter(function (x) { return VF.pass(x); });
  keep.sort(function (a, b) { return a.dims.payGroup.localeCompare(b.dims.payGroup) || (Number(a.empNo) || 0) - (Number(b.empNo) || 0) || a.name.localeCompare(b.name); });
  audit_(me.id, 'salary_view', '', { monthly: want[0] + '..' + want[want.length - 1], n: want.length });
  return { ok: true, months: want, allMonths: avail, netOnlyMonths: want.filter(function (m) { return book.isNetOnly(m); }), fields: ['gross', 'deductions', 'net', 'companyCost', 'days', 'gosiEmployer', 'sponsor'],
    people: keep, options: VF.options(list), shown: keep.length, all: list.length };
}
function api_payrollVarianceMonth(req, me) {
  if (!canPayroll_(me)) fail_('forbidden');
  // runId (2026-11-25): one run against its own pay group's earlier months (the run page); someone paid by another group on
  // either side is a transfer, never a joiner or a leaver
  var vRun = null, global = null, book;
  if (req.runId) {
    vRun = findBy_(SHEETS.RUN, 'id', String(req.runId)); if (!vRun || vRun.status === 'cancelled' || isDemoRun_(vRun)) fail_('not_found'); if (!runAccess_(me, vRun)) fail_('forbidden');
    book = payBook_(me, { group: String(vRun.payGroupId || ''), runId: vRun.id }); global = payBook_(me);
  } else book = payBook_(me);
  var months = book.months;
  var month = vRun ? vRun.month : String(req.month || '') || months[0] || '';
  if (!month) return { ok: true, empty: true, months: [] };
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) fail_('bad_date');
  var pct = Math.max(1, Math.min(100, Number(req.pct) || VAR_PCT_));
  var minAmt = req.min === '' || req.min == null || !(Number(req.min) >= 0) ? VAR_MIN_ : Number(req.min);
  var cmp = String(req.compare || 'm1'), baseMonths;
  if (cmp === 'm2') baseMonths = [addMonths_(month, -2)];
  else if (cmp === 'avg3') baseMonths = [addMonths_(month, -1), addMonths_(month, -2), addMonths_(month, -3)];
  else if (cmp === 'yoy') baseMonths = [addMonths_(month, -12)];
  else if (/^avg([1-9]|1\d|2[0-4])$/.test(cmp)) { baseMonths = []; for (var bi = 1; bi <= Number(cmp.slice(3)); bi++) baseMonths.push(addMonths_(month, -bi)); } // average of the last N months
  else if (/^pick:/.test(cmp)) { // any set of earlier months (2026-11-18): their average is the base
    baseMonths = cmp.slice(5).split(',').filter(function (m, i, a) { return /^\d{4}-(0[1-9]|1[0-2])$/.test(m) && m !== month && a.indexOf(m) === i; }).slice(0, 36);
    if (!baseMonths.length) { cmp = 'm1'; baseMonths = [addMonths_(month, -1)]; }
  }
  else if (/^\d{4}-(0[1-9]|1[0-2])$/.test(cmp) && cmp !== month) baseMonths = [cmp];
  else { cmp = 'm1'; baseMonths = [addMonths_(month, -1)]; }
  var runIds = book.runIds, perMonth = book.perMonth;
  var cur = perMonth(month), bases = baseMonths.map(perMonth), haveBase = baseMonths.filter(function (m) { return runIds(m).length; });
  // a net-only month on either side: only net (and headcount) can be compared; line, gross, deduction and package checks are off
  var netOnlyMonths = [month].concat(baseMonths).filter(function (m) { return book.isNetOnly(m); }), netCmp = netOnlyMonths.length > 0;
  // a person's base: the average of the base months they were paid in (one month: that month)
  var baseOf = function (id) {
    var got = bases.filter(function (b) { return b[id]; }).map(function (b) { return b[id]; }); if (!got.length) return null;
    var n = got.length, o = { gross: 0, deductions: 0, net: 0, gosiEmployee: 0, gosiEmployer: 0, companyCost: 0, paidDays: 0, absentDays: 0, lines: {} };
    got.forEach(function (g) { ['gross', 'deductions', 'net', 'gosiEmployee', 'gosiEmployer', 'companyCost', 'paidDays', 'absentDays'].forEach(function (k) { o[k] += g[k] / n; }); Object.keys(g.lines).forEach(function (k) { o.lines[k] = (o.lines[k] || 0) + g.lines[k] / n; }); });
    Object.keys(o).forEach(function (k) { if (k !== 'lines') o[k] = r2_(o[k]); }); Object.keys(o.lines).forEach(function (k) { o.lines[k] = r2_(o.lines[k]); });
    return o;
  };
  var trendMonths = []; for (var i = 11; i >= 0; i--) trendMonths.push(addMonths_(month, -i));
  var emps = book.emps, dimsOf = book.dimsOf, comps = currentCompMap_(monthLast_(month) > today_() ? today_() : monthLast_(month));
  var chg = function (a, b) { a = Number(a) || 0; b = Number(b) || 0; return { diff: r2_(a - b), pct: b ? r2_((a - b) / Math.abs(b) * 100) : (a ? null : 0) }; };
  var big = function (a, b) { var c = chg(a, b); return Math.abs(c.diff) >= minAmt && (c.pct === null || Math.abs(c.pct) >= pct); };
  var compBy = {}; readAll_(SHEETS.COMP).forEach(function (c) { if (c.status === 'approved') (compBy[c.empId] = compBy[c.empId] || []).push(c); });
  Object.keys(compBy).forEach(function (k) { compBy[k].sort(function (a, b) { return String(a.effectiveFrom).localeCompare(String(b.effectiveFrom)) || String(a.approvedAt || '').localeCompare(String(b.approvedAt || '')); }); });
  var winFrom = baseMonths.slice().sort()[0] + '-01', winTo = monthLast_(month);
  var pkgTotal_ = function (c) { var o = parseJson_(c.otherJson, {}) || {}; return r2_((Number(c.basic) || 0) + (Number(c.housing) || 0) + (Number(c.transport) || 0) + Object.keys(o).reduce(function (t, k) { return t + (Number(o[k]) || 0); }, 0)); };
  /** the latest approved package that took effect after the base began and by the end of the month, with the one before it */
  var pkgChange = function (id) {
    var rows = compBy[id] || [], hit = -1;
    for (var i = rows.length - 1; i >= 0; i--) { var ef = String(rows[i].effectiveFrom).slice(0, 10); if (ef > winFrom && ef <= winTo) { hit = i; break; } }
    if (hit < 0) return null;
    var c = rows[hit], p = hit > 0 ? rows[hit - 1] : null, ap = emps[c.approvedBy];
    return { from: String(c.effectiveFrom).slice(0, 10), at: String(c.approvedAt || '').slice(0, 10), by: ap ? (ap.name || '') : '', note: str_(c.reason, 200),
      basic: [p ? r2_(p.basic) : null, r2_(c.basic)], housing: [p ? r2_(p.housing) : null, r2_(c.housing)], total: [p ? pkgTotal_(p) : null, pkgTotal_(c)] };
  };
  var ids = {}; Object.keys(cur).forEach(function (k) { ids[k] = 1; }); bases.forEach(function (b) { Object.keys(b).forEach(function (k) { ids[k] = 1; }); });
  var all = [];
  Object.keys(ids).forEach(function (id) {
    var e = emps[id] || { id: id, name: '?', empNo: '' }, c0 = cur[id] || null, b = baseOf(id), flags = [], score = 0, drv = {};
    VAR_DRIVERS_.forEach(function (k) { drv[k] = 0; });
    var everBefore = trendMonths.slice(0, 11).some(function (m) { return baseMonths.indexOf(m) < 0 && perMonth(m)[id]; });
    var movedIn = c0 && !b && global && baseMonths.some(function (m) { return global.perMonth(m)[id]; }), movedOut = !c0 && b && global && global.perMonth(month)[id];
    if (movedIn) { flags.push('transfer_in'); score += 10; }
    else if (c0 && !b) { if (everBefore) { flags.push('returner'); score += 25; } else { flags.push('joiner'); score += 30; } }
    if (movedOut) { flags.push('transfer_out'); score += 10; }
    else if (!c0 && b) { flags.push('leaver'); score += 35; }
    if (c0 && b && !global) { var gNow = Object.keys(c0.gids || {}).sort().join(), gWas = {}; bases.forEach(function (bb) { if (bb[id]) Object.keys(bb[id].gids || {}).forEach(function (g) { gWas[g] = 1; }); });
      if (gNow !== Object.keys(gWas).sort().join()) { flags.push('transfer'); score += 5; } }
    var reasons = [];
    if (c0 && b) {
      var nc = chg(c0.net, b.net);
      if (big(c0.net, b.net)) { flags.push(nc.diff > 0 ? 'net_up' : 'net_down'); score += Math.min(60, Math.abs(nc.pct || 100) * 0.6); }
      if (!netCmp && big(c0.deductions, b.deductions) && c0.deductions > b.deductions) { flags.push('deductions_spike'); score += 15; }
      if (!netCmp && ['e:basic', 'e:housing', 'e:transport'].some(function (k) { return Math.abs((c0.lines[k] || 0) - (b.lines[k] || 0)) >= 1 && (b.lines[k] || 0) > 0 && (c0.lines[k] || 0) > 0; })) { flags.push('package_change'); score += 20; }
      var keysL = {}; if (!netCmp) Object.keys(c0.lines).concat(Object.keys(b.lines)).forEach(function (k) { keysL[k] = 1; });
      Object.keys(keysL).forEach(function (k) {
        var dd = r2_((c0.lines[k] || 0) - (b.lines[k] || 0)); if (!dd) return;
        var effect = k.indexOf('d:') === 0 ? -dd : dd; drv[varDriver_(k)] = r2_(drv[varDriver_(k)] + effect);
        reasons.push({ line: k, from: r2_(b.lines[k] || 0), to: r2_(c0.lines[k] || 0), effect: effect });
        if (!b.lines[k] && c0.lines[k] >= minAmt) { flags.push('new_line'); score += 10; }
        if (!c0.lines[k] && b.lines[k] >= minAmt) { flags.push('gone_line'); score += 8; }
      });
      var expl = VAR_DRIVERS_.reduce(function (t, k) { return r2_(t + drv[k]); }, 0); drv.other = r2_(drv.other + r2_(nc.diff - expl));
      reasons.sort(function (u, v) { return Math.abs(v.effect) - Math.abs(u.effect); });
    }
    if (c0 && c0.net <= 0) { flags.push('net_zero'); score += 40; }
    if (c0 && (c0.lines['e:bonus'] || c0.lines['e:overtime'] || c0.lines['e:other_earning'])) { flags.push('one_off'); score += 5; }
    if (c0 && Object.keys(c0.lines).some(function (k) { return /^d:(absence|unpaid_leave|sick_75|sick_unpaid|late)/.test(k); })) { flags.push('absence'); score += 5; }
    var pk = comps[id], pkg = null;
    if (c0 && pk && !book.isNetOnly(month)) {
      pkg = r2_((Number(pk.basic) || 0) + (Number(pk.housing) || 0) + (Number(pk.transport) || 0) + Object.keys(pk.other || {}).reduce(function (t, k) { return t + (Number(pk.other[k]) || 0); }, 0));
      if (big(c0.gross, pkg)) { flags.push('off_package'); score += 12; }
    }
    if (c0 && e.status === 'disabled') { flags.push('paid_inactive'); score += 30; }
    flags = flags.filter(function (fl, i2) { return flags.indexOf(fl) === i2; });
    var d = dimsOf(e), hist = trendMonths.map(function (m) { var x = perMonth(m)[id]; return x ? r2_(x.net) : null; }), histDays = trendMonths.map(function (m) { var x = perMonth(m)[id]; return x ? r2_(x.paidDays) : null; });
    var pick = function (x) { return x ? { gross: r2_(x.gross), deductions: r2_(x.deductions), net: r2_(x.net), gosiEmployee: r2_(x.gosiEmployee), gosiEmployer: r2_(x.gosiEmployer), companyCost: r2_(x.companyCost), days: r2_(x.paidDays), absent: r2_(x.absentDays) } : null; };
    var lines = {}; Object.keys((c0 || {}).lines || {}).concat(Object.keys((b || {}).lines || {})).forEach(function (k) { lines[k] = [r2_(((c0 || {}).lines || {})[k] || 0), r2_(((b || {}).lines || {})[k] || 0)]; });
    all.push({ empId: id, empNo: String(e.empNo || ''), name: e.name || '', status: e.status || '', hireDate: String(e.hireDate || '').slice(0, 10), dims: d,
      cur: pick(c0), base: pick(b), net: chg(c0 ? c0.net : 0, b ? b.net : 0), gross: chg(c0 ? c0.gross : 0, b ? b.gross : 0), cost: chg(c0 ? c0.companyCost : 0, b ? b.companyCost : 0),
      package: pkg, pkgChange: c0 ? pkgChange(id) : null, drivers: drv, reasons: reasons.slice(0, 5), lines: lines, flags: flags, score: Math.round(score), hist: hist, histDays: histDays,
      // owner 2026-11-20: the salary change's own record (effective date, reason, approver) beside 'fixed pay changed'
      slips: { cur: c0 ? c0.slips || [] : [], base: [].concat.apply([], bases.map(function (bb) { return bb[id] ? bb[id].slips || [] : []; })) },
      pkgNote: pk && flags.indexOf('package_change') >= 0 ? { from: String(pk.effectiveFrom || '').slice(0, 10), reason: String(pk.reason || '').slice(0, 200), by: ((emps[pk.approvedBy] || {}).name) || '' } : null });
  });
  // control checks (owner 2026-12-13: a variance engine better than any other): the errors a payroll auditor looks for before approval,
  // beside the month-on-month flags. paid_twice: more than one payslip this month; days_over: paid days (30-day basis, absence
  // already out) above the month across all payslips; unusual_self: net far from the person's own last months (median and MAD, at least 4 months, not when a joiner or a
  // package change explains it); peer_high / peer_low: net at least double or at most half the median of the same job title (5+ paid)
  var mDays = new Date(Date.UTC(+month.slice(0, 4), +month.slice(5, 7), 0)).getUTCDate(), med_ = function (a) { a = a.slice().sort(function (x, y) { return x - y; }); var n = a.length; return n ? (n % 2 ? a[(n - 1) / 2] : (a[n / 2 - 1] + a[n / 2]) / 2) : 0; };
  var peers = {}; all.forEach(function (x) { if (x.cur && x.cur.net > 0 && x.dims.title && x.dims.title !== '-') (peers[x.dims.title] = peers[x.dims.title] || []).push(x.cur.net); });
  var peerMed = {}; Object.keys(peers).forEach(function (k) { if (peers[k].length >= 5) peerMed[k] = med_(peers[k]); });
  all.forEach(function (x) {
    if (!x.cur) return; var add = function (fl, sc) { if (x.flags.indexOf(fl) < 0) { x.flags.push(fl); x.score += sc; } };
    if ((x.slips.cur || []).length > 1) add('paid_twice', 40);
    if ((Number(x.cur.days) || 0) > Math.max(30, mDays) + 0.5) add('days_over', 25);
    var past = x.hist.slice(0, 11).filter(function (v) { return v != null; });
    if (past.length >= 4 && x.flags.indexOf('package_change') < 0 && x.flags.indexOf('joiner') < 0 && x.flags.indexOf('returner') < 0) {
      var m0 = med_(past), mad = med_(past.map(function (v) { return Math.abs(v - m0); })), gap = Math.abs(x.cur.net - m0);
      if (gap >= minAmt && gap > Math.max(3 * 1.4826 * mad, Math.abs(m0) * 0.1)) { add('unusual_self', 15); x.usual = r2_(m0); }
    }
    var pm = peerMed[x.dims.title];
    if (pm && Math.abs(x.cur.net - pm) >= minAmt) { if (x.cur.net >= pm * 2) add('peer_high', 10); else if (x.cur.net <= pm / 2) add('peer_low', 10); if (x.flags.indexOf('peer_high') >= 0 || x.flags.indexOf('peer_low') >= 0) x.peerMedian = r2_(pm); }
    x.score = Math.round(x.score);
  });
  // filters; the counts beside each option follow every other filter (varFilter_)
  var VF = varFilter_(req.filters), f = VF.f, dimPass = function (dd) { return VF.pass({ dims: dd, name: '', empNo: '' }); };
  var flagCount = {}; all.forEach(function (x) { if (VF.pass(x, 'flags')) x.flags.forEach(function (fl) { flagCount[fl] = (flagCount[fl] || 0) + 1; }); });
  var keep = all.filter(function (x) { return VF.pass(x); });
  keep.sort(function (a, b) { return b.score - a.score || Math.abs(b.net.diff) - Math.abs(a.net.diff); });
  // totals, bridge, drivers, volume/rate, lines, dimensions: all from the kept people
  var T = { cur: { headcount: 0 }, base: { headcount: 0 } }; VARM_FIELDS_.forEach(function (k) { T.cur[k] = 0; T.base[k] = 0; });
  var bridge = { from: 0, joiners: 0, leavers: 0, stayers: 0, to: 0 }, drivers = {}, lineT = {}, dimT = {};
  VAR_DRIVERS_.forEach(function (k) { drivers[k] = 0; }); VARM_DIMS_.forEach(function (k) { dimT[k] = {}; });
  keep.forEach(function (x) {
    if (x.cur) { T.cur.headcount++; VARM_FIELDS_.forEach(function (k) { T.cur[k] += x.cur[k]; }); }
    if (x.base) { T.base.headcount++; VARM_FIELDS_.forEach(function (k) { T.base[k] += x.base[k]; }); }
    var a = x.cur ? x.cur.net : 0, bb = x.base ? x.base.net : 0;
    if (x.cur && !x.base) bridge.joiners += a; else if (!x.cur && x.base) bridge.leavers -= bb; else { bridge.stayers += a - bb; VAR_DRIVERS_.forEach(function (k) { drivers[k] += x.drivers[k]; }); }
    Object.keys(x.lines).forEach(function (k) { var l = lineT[k] = lineT[k] || { code: k, cur: 0, base: 0, peopleCur: 0, peopleBase: 0 }; l.cur += x.lines[k][0]; l.base += x.lines[k][1]; if (x.lines[k][0]) l.peopleCur++; if (x.lines[k][1]) l.peopleBase++; });
    VARM_DIMS_.forEach(function (k) {
      var v = x.dims[k], r = dimT[k][v] = dimT[k][v] || { key: v, headCur: 0, headBase: 0, joiners: 0, leavers: 0, flagged: 0, grossCur: 0, grossBase: 0, dedCur: 0, dedBase: 0, netCur: 0, netBase: 0, costCur: 0, costBase: 0, drivers: {} };
      if (x.cur) { r.headCur++; r.grossCur += x.cur.gross; r.dedCur += x.cur.deductions; r.netCur += x.cur.net; r.costCur += x.cur.companyCost; }
      if (x.base) { r.headBase++; r.grossBase += x.base.gross; r.dedBase += x.base.deductions; r.netBase += x.base.net; r.costBase += x.base.companyCost; }
      if (x.cur && !x.base) { r.joiners++; r.drivers.joiners = (r.drivers.joiners || 0) + x.cur.net; }
      if (!x.cur && x.base) { r.leavers++; r.drivers.leavers = (r.drivers.leavers || 0) - x.base.net; }
      if (x.cur && x.base) VAR_DRIVERS_.forEach(function (dk) { r.drivers[dk] = (r.drivers[dk] || 0) + x.drivers[dk]; });
      if (x.flags.length) r.flagged++;
      if (k === 'city') { r.assumed = (r.assumed || 0) + (x.dims.citySource === 'assumed' ? 1 : 0); r.source = r.assumed ? 'assumed' : x.dims.citySource; }
    });
  });
  ['cur', 'base'].forEach(function (s) { VARM_FIELDS_.forEach(function (k) { T[s][k] = r2_(T[s][k]); }); });
  var totals = {}; ['headcount'].concat(VARM_FIELDS_).forEach(function (k) { totals[k] = { cur: T.cur[k], base: T.base[k], change: chg(T.cur[k], T.base[k]) }; });
  bridge.from = T.base.net; bridge.to = T.cur.net; bridge.joiners = r2_(bridge.joiners); bridge.leavers = r2_(bridge.leavers); bridge.stayers = r2_(bridge.stayers);
  VAR_DRIVERS_.forEach(function (k) { drivers[k] = r2_(drivers[k]); });
  var h0 = T.cur.headcount, h1 = T.base.headcount, a0 = h0 ? T.cur.net / h0 : 0, a1 = h1 ? T.base.net / h1 : 0;
  var volumeRate = { headcountEffect: r2_((h0 - h1) * a1), rateEffect: r2_((a0 - a1) * h0), avgNow: r2_(a0), avgBefore: r2_(a1) };
  var lines = Object.keys(lineT).map(function (k) { var l = lineT[k]; l.cur = r2_(l.cur); l.base = r2_(l.base); l.change = chg(l.cur, l.base); l.driver = varDriver_(k); return l; })
    .sort(function (a, b) { return Math.abs(b.change.diff) - Math.abs(a.change.diff); });
  var dims = {};
  VARM_DIMS_.forEach(function (k) {
    dims[k] = Object.keys(dimT[k]).map(function (v) {
      var r = dimT[k][v]; ['grossCur', 'grossBase', 'dedCur', 'dedBase', 'netCur', 'netBase', 'costCur', 'costBase'].forEach(function (k2) { r[k2] = r2_(r[k2]); });
      Object.keys(r.drivers).forEach(function (dk) { r.drivers[dk] = r2_(r.drivers[dk]); });
      r.net = chg(r.netCur, r.netBase); r.gross = chg(r.grossCur, r.grossBase); r.cost = chg(r.costCur, r.costBase);
      r.avgCur = r.headCur ? r2_(r.netCur / r.headCur) : 0; r.avgBase = r.headBase ? r2_(r.netBase / r.headBase) : 0;
      r.shareCur = T.cur.net ? r2_(r.netCur / T.cur.net * 100) : 0;
      var top = Object.keys(r.drivers).filter(function (dk) { return r.drivers[dk]; }).sort(function (u, w) { return Math.abs(r.drivers[w]) - Math.abs(r.drivers[u]); })[0];
      r.topDriver = top ? { key: top, amount: r.drivers[top] } : null;
      return r;
    }).sort(function (a, b) { return Math.abs(b.net.diff) - Math.abs(a.net.diff) || b.netCur - a.netCur; });
  });
  // twelve months for the kept people (dimension filters only: anyone paid in those months who passes them)
  var keepIds = {}; keep.forEach(function (x) { keepIds[x.empId] = 1; });
  var narrow = VF.narrow;
  var trend = trendMonths.map(function (m) {
    var pm = perMonth(m), pt = { month: m, headcount: 0, gross: 0, deductions: 0, net: 0, companyCost: 0, none: !runIds(m).length, netOnly: book.isNetOnly(m) };
    Object.keys(pm).forEach(function (id) { if (narrow ? !keepIds[id] : !dimPass(dimsOf(emps[id] || { id: id }))) return; pt.headcount++; pt.gross += pm[id].gross; pt.deductions += pm[id].deductions; pt.net += pm[id].net; pt.companyCost += pm[id].companyCost; });
    pt.gross = r2_(pt.gross); pt.deductions = r2_(pt.deductions); pt.net = r2_(pt.net); pt.companyCost = r2_(pt.companyCost); return pt;
  });
  var opt = VF.options(all);
  // headcount bridge (2026-11-25): opening + joiners + returners + transfers in - leavers - transfers out = closing, with the people
  var hb = { opening: 0, closing: 0, stayers: 0, joiners: [], returners: [], transferIn: [], leavers: [], transferOut: [] };
  keep.forEach(function (x) { if (x.base) hb.opening++; if (x.cur) hb.closing++; if (x.cur && x.base) hb.stayers++;
    var has = function (fl) { return x.flags.indexOf(fl) >= 0; };
    if (!x.base && x.cur) (has('transfer_in') ? hb.transferIn : has('returner') ? hb.returners : hb.joiners).push(x.empId);
    if (x.base && !x.cur) (has('transfer_out') ? hb.transferOut : hb.leavers).push(x.empId); });
  audit_(me.id, 'salary_view', vRun ? vRun.id : '', { variance: month, compare: cmp, run: vRun ? vRun.ref : undefined });
  return { ok: true, month: month, compare: cmp, baseMonths: baseMonths, haveBase: haveBase, months: months, threshold: { pct: pct, min: minAmt },
    totals: totals, bridge: bridge, drivers: drivers, volumeRate: volumeRate, lines: lines, dims: dims, people: keep, trend: trend, netOnlyMonths: netOnlyMonths,
    options: opt, flagCounts: flagCount, shown: keep.length, all: all.length, headBridge: hb,
    run: vRun ? { id: vRun.id, ref: vRun.ref, status: vRun.status, payGroupId: String(vRun.payGroupId || '') } : null };
}


/**
 * Monthly payroll aggregated and pivoted by sponsor (pay group = establishment) (2026-11-17). Payroll access only, every
 * run filtered by runAccess_ (a pay group closed to this viewer never appears). For each month (up to 24, newest last)
 * and sponsor: headcount, gross, deductions, net, GOSI (employee, employer), company cost and every pay line.
 * detail: 'YYYY-MM' also returns every payslip of that month (employee, sponsor, department, location, each line) for
 * the full report. Read only; audited as salary_view.
 */
function api_payrollPivot(req, me) {
  if (!canPayroll_(me)) fail_('forbidden');
  var groups = payGroups_(), gName = {};
  readAll_(SHEETS.PGRP).forEach(function (g) { gName[g.id] = g.nameAr || g.code || g.id; });
  var runs = readAll_(SHEETS.RUN).filter(function (r) { return r.status !== 'cancelled' && !isDemoRun_(r) && runAccess_(me, r, groups); });
  var chosen = {}, by = {};
  runs.forEach(function (r) { var k = r.month + '|' + String(r.payGroupId || ''); (by[k] = by[k] || []).push(r); });
  Object.keys(by).forEach(function (k) { var rs = by[k], lk = rs.filter(function (r) { return r.status === 'locked'; }); (lk.length ? lk : rs).forEach(function (r) { chosen[r.id] = r; }); });
  var allMonths = {}; Object.keys(chosen).forEach(function (id) { allMonths[chosen[id].month] = 1; });
  allMonths = Object.keys(allMonths).sort();
  var n = Math.max(1, Math.min(24, Number(req.months) || 12)), to = /^\d{4}-\d{2}$/.test(String(req.to || '')) ? String(req.to) : allMonths[allMonths.length - 1];
  var months = allMonths.filter(function (m) { return !to || m <= to; }).slice(-n);
  var detail = /^\d{4}-\d{2}$/.test(String(req.detail || '')) ? String(req.detail) : '';
  var emps = {}; readAll_(SHEETS.EMP).forEach(function (e) { emps[e.id] = e; });
  var depts = {}; readAll_(SHEETS.DEPT).forEach(function (d) { depts[d.id] = d; });
  var cells = {}, sponsors = {}, lineKeys = {}, rows = [], F = ['gross', 'deductions', 'net', 'gosiEmployee', 'gosiEmployer', 'companyCost'];
  var cityMap = varCityMap_();
  var privOf = {}; if (detail) readAll_(SHEETS.PRIV).forEach(function (p) { privOf[p.empId] = p; }); // payroll holders may see IDs (canPayroll_ above)
  readAll_(SHEETS.SLIP).forEach(function (x) {
    var run = chosen[x.runId]; if (!run || x.status === 'void' || months.indexOf(run.month) < 0) return;
    var gid = String(run.payGroupId || ''), sp = gid && gName[gid] ? gName[gid] : 'عام'; sponsors[sp] = 1;
    var key = run.month + '|' + sp, c = cells[key] = cells[key] || { month: run.month, sponsor: sp, headcount: 0, lines: {} };
    c.headcount++;
    F.forEach(function (f) { c[f] = r2_((c[f] || 0) + (f === 'companyCost' ? (Number(x.companyCost) || (Number(x.gross) || 0) + (Number(x.gosiEmployer) || 0)) : Number(x[f]) || 0)); });
    var ls = lines_(x), mine = {};
    ls.forEach(function (l) { var k = lineKey_(l); lineKeys[k] = 1; c.lines[k] = r2_((c.lines[k] || 0) + (Number(l.amount) || 0)); mine[k] = r2_((mine[k] || 0) + (Number(l.amount) || 0)); });
    if (run.month === detail) {
      var e = emps[x.empId] || {}, d = depts[e.departmentId];
      rows.push({ sponsor: sp, empNo: String(e.empNo || ''), name: e.name || '', department: (d && (d.nameAr || d.nameEn)) || e.department || '', location: e.workLocation || '',
        title: e.title || '', nationality: e.nationality || '', saudi: bool_(e.isSaudi), status: e.status || '', city: cityOf_(e.workLocation, cityMap).city, employmentType: e.employmentType || '', hireDate: String(e.hireDate || '').slice(0, 10), idNo: String((privOf[x.empId] || {}).nationalId || (privOf[x.empId] || {}).borderNo || ''), run: run.ref, slip: x.ref || '', slipKey: run.id + '.' + x.id, days: Number(x.paidDays) || 0,
        gross: r2_(x.gross), deductions: r2_(x.deductions), net: r2_(x.net), gosiEmployee: r2_(x.gosiEmployee), gosiEmployer: r2_(x.gosiEmployer), lines: mine });
    }
  });
  var sp = Object.keys(sponsors).sort(function (a, b) {
    var ta = months.reduce(function (t, m) { return t + ((cells[m + '|' + a] || {}).net || 0); }, 0), tb = months.reduce(function (t, m) { return t + ((cells[m + '|' + b] || {}).net || 0); }, 0);
    return tb - ta;
  });
  var totals = months.map(function (m) {
    var t = { month: m, headcount: 0, lines: {} };
    sp.forEach(function (s) { var c = cells[m + '|' + s]; if (!c) return; t.headcount += c.headcount; F.forEach(function (f) { t[f] = r2_((t[f] || 0) + c[f]); }); Object.keys(c.lines).forEach(function (k) { t.lines[k] = r2_((t.lines[k] || 0) + c.lines[k]); }); });
    return t;
  });
  rows.sort(function (a, b) { return a.sponsor.localeCompare(b.sponsor) || Number(a.empNo) - Number(b.empNo); });
  audit_(me.id, 'salary_view', '', { pivot: months[0] + '..' + months[months.length - 1], detail: detail || undefined });
  return { ok: true, months: months, allMonths: allMonths, sponsors: sp, cells: Object.keys(cells).map(function (k) { return cells[k]; }), totals: totals,
    lineKeys: Object.keys(lineKeys).sort(), detail: detail, rows: rows };
}


// ======================================================================= preparation wizard (2026-11-24)
// HR prepares a month in nine fixed steps (docs/research/2026-11-24-payroll-prep-wizard-rea.md): working days, employee status,
// new hires, leavers, package changes, additions, deductions, review against last month, then approval by another payroll
// holder (payrollApprove). A step opens only when every earlier step is confirmed. Each confirmation stores who, when and a
// fingerprint of the step's data; when the data changes afterwards (a recalculation, a new adjustment, a package change) the
// fingerprint no longer matches, that step opens again and every later step locks until it is confirmed again.
var PREP_STEPS_ = ['days', 'status', 'hires', 'leavers', 'package', 'additions', 'deductions', 'review'];
var PREP_FIXED_ = { basic: 1, housing: 1, transport: 1, allowance: 1 };

/** A short fingerprint of a value (32-bit FNV-1a over its JSON). */
function prepSig_(v) {
  var s = JSON.stringify(v), h = 0x811c9dc5;
  for (var i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  return ('0000000' + (h >>> 0).toString(16)).slice(-8);
}
function prepState_(run) { var p = parseJson_(run.prepJson, {}) || {}; p.steps = p.steps || {}; return p; }
/** Must this run go through the wizard before approval? Every company run; never a demo run or an imported one. */
function prepRequired_(run) { return !!run && !isDemoRun_(run) && String(run.scope || '') !== 'import'; }
/** Everyone who confirmed a preparation step: none of them may approve the run. */
function prepConfirmers_(run) { var o = {}, s = prepState_(run).steps; Object.keys(s).forEach(function (k) { if (s[k] && s[k].by) o[s[k].by] = 1; }); return o; }

/** Last month's locked payslips of the same pay group, per person: days, fixed pay, net and each line. */
function prepPrev_(run, me) {
  var pm = addMonths_(run.month, -1), groups = payGroups_(), gid = String(run.payGroupId || ''), ids = {}, by = {}, tot = { headcount: 0, gross: 0, deductions: 0, net: 0 };
  readAll_(SHEETS.RUN).forEach(function (r) { if (r.month === pm && r.status === 'locked' && String(r.payGroupId || '') === gid && runScope_(r) === runScope_(run) && runAccess_(me, r, groups)) ids[r.id] = 1; });
  readAll_(SHEETS.SLIP).forEach(function (s) {
    if (!ids[s.runId] || s.status === 'void') return;
    var inf = parseJson_(s.infoJson, {}).info || {}, o = by[s.empId] = by[s.empId] || { days: 0, monthly: 0, gross: 0, deductions: 0, net: 0, lines: {} };
    o.days += Number(s.paidDays) || 0; o.monthly = Number(inf.monthly) || o.monthly;
    o.gross = r2_(o.gross + (Number(s.gross) || 0)); o.deductions = r2_(o.deductions + (Number(s.deductions) || 0)); o.net = r2_(o.net + (Number(s.net) || 0));
    lines_(s).forEach(function (l) { var k = (l.kind === 'deduction' ? 'd:' : 'e:') + l.code; o.lines[k] = r2_((o.lines[k] || 0) + (Number(l.amount) || 0)); });
    tot.headcount++; tot.gross += Number(s.gross) || 0; tot.deductions += Number(s.deductions) || 0; tot.net += Number(s.net) || 0;
  });
  Object.keys(tot).forEach(function (k) { tot[k] = r2_(tot[k]); });
  return { month: pm, has: Object.keys(ids).length > 0, byEmp: by, totals: tot };
}

/** Everything the nine steps show, worked out from the run's current payslips and the books. Read-only. */
function prepBuild_(run, me) {
  var first = run.month + '-01', last = monthLast_(run.month), gid = String(run.payGroupId || ''), groups = payGroups_(), demo = demoEmpIds_();
  var emps = {}; readAll_(SHEETS.EMP).forEach(function (e) { emps[e.id] = e; });
  var slips = readAll_(SHEETS.SLIP).filter(function (s) { return s.runId === run.id && s.status !== 'void'; }).map(function (s) { return publicSlip_(s, emps); });
  var inRun = {}; slips.forEach(function (s) { inRun[s.empId] = s; });
  var prev = prepPrev_(run, me), pv = function (id) { return prev.byEmp[id] || null; };
  var who = function (id) { var e = emps[id] || {}; return { empId: id, name: e.name || '', nameEn: e.nameEn || '', empNo: String(e.empNo || '') }; };
  var mine = function (e) { return !demo[e.id] && groupOf_(e, groups) === gid; };
  var adjs = readAll_(SHEETS.ADJ).filter(function (a) { return a.month === run.month && inRun[a.empId]; });
  var adjByRef = {}; adjs.forEach(function (a) { if (a.ref) adjByRef[a.ref] = a; });
  var steps = {};

  // 1. working days in the attendance window (calendar month, or the pay group's cut-off window)
  var win = pgWindow_(run.month, gid ? groups[gid] || null : null), dAll = [], dRows = [];
  slips.forEach(function (s) {
    var i = s.info || {}, p = pv(s.empId), r = Object.assign(who(s.empId), { days: s.paidDays || 0, was: p ? p.days : null, absent: s.absentDays || 0, lateMin: Number(i.lateMin) || 0,
      otHours: Number(i.overtimeHours) || 0, attFrom: i.attFrom || '', attTo: i.attTo || '' });
    dAll.push([r.empId, r.days, r.absent, r.lateMin, r.otHours, r.attFrom, r.attTo]);
    if (r.days < 30 || r.absent || r.lateMin || r.otHours || (r.was != null && r.was !== r.days) || (prev.has && r.was == null)) dRows.push(r);
  });
  steps.days = { rows: dRows, total: slips.length, window: win, sig: prepSig_(dAll) };

  // 2. status: suspended people of the group (not paid), leave and unpaid leave in the month
  var stRows = [];
  Object.keys(emps).forEach(function (id) { var e = emps[id];
    if (!mine(e) || e.status !== 'suspended') return;
    stRows.push(Object.assign(who(id), { kind: 'suspended', inRun: !!inRun[id], wasPaid: !!pv(id), days: 0, from: '', to: '' }));
  });
  readAll_(SHEETS.REQ).forEach(function (r) {
    if (r.type !== 'leave' || r.status !== 'approved' || !inRun[r.empId]) return;
    var a = maxDate_(String(r.fromDate).slice(0, 10), first), b = minDate_(String(r.toDate).slice(0, 10), last);
    if (a > b) return;
    var kind = r.subtype === 'unpaid' ? 'unpaid' : r.subtype === 'sick' ? 'sick' : 'leave';
    stRows.push(Object.assign(who(r.empId), { kind: kind, subtype: String(r.subtype || ''), inRun: true, days: daysBetween_(a, b) + 1, from: a, to: b, ref: r.ref || '' }));
  });
  stRows.sort(function (x, y) { return String(x.name).localeCompare(String(y.name)) || String(x.from).localeCompare(String(y.from)); });
  steps.status = { rows: stRows, total: slips.length, sig: prepSig_(stRows.map(function (r) { return [r.empId, r.kind, r.days, r.from, r.to, r.inRun]; })) };

  // 3. new hires: on this run and not on last month's (or hired inside the month), paid by the day from the start date
  var hRows = [];
  slips.forEach(function (s) {
    var e = emps[s.empId] || {}, hire = String(e.hireDate || '').slice(0, 10) || joinedDate_(e), i = s.info || {};
    if (!((hire >= first && hire <= last) || (prev.has && !pv(s.empId)))) return;
    hRows.push(Object.assign(who(s.empId), { hireDate: hire, from: i.from || '', days: s.paidDays || 0, monthly: Number(i.monthly) || 0, gross: s.gross, net: s.net,
      late: hire < first, noPackage: (s.warnings || []).indexOf('no_package') >= 0 }));
  });
  steps.hires = { rows: hRows, sig: prepSig_(hRows.map(function (r) { return [r.empId, r.hireDate, r.days, r.gross]; })) };

  // 4. leavers: a last working day up to this month's end, or paid last month and not on this run
  var fs = {}; readAll_(SHEETS.FSET).forEach(function (x) { if (x.status !== 'cancelled') fs[x.empId] = x; });
  var lRows = [], seenL = {};
  var leaver = function (id, why) {
    if (seenL[id]) return; seenL[id] = 1;
    var e = emps[id] || {}, s = inRun[id], f = fs[id], lwd = String(e.lastWorkingDay || '').slice(0, 10);
    lRows.push(Object.assign(who(id), { lastDay: lwd, why: why, inRun: !!s, days: s ? s.paidDays : 0, net: s ? s.net : 0, status: e.status || '',
      settlement: f ? { ref: f.ref, status: f.status, net: Number(f.net) || 0, lastDay: String(f.lastDay).slice(0, 10) } : null, paidBySettlement: fsPaidMonth_(id, run.month) }));
  };
  Object.keys(emps).forEach(function (id) { var e = emps[id], lwd = String(e.lastWorkingDay || '').slice(0, 10);
    if (mine(e) && lwd && lwd <= last && (lwd >= first || inRun[id] || pv(id))) leaver(id, 'last_day'); });
  var lcc = lcCovered_(); // paid in advance by a leave clearance: on leave, not a leaver
  Object.keys(prev.byEmp).forEach(function (id) { if (!inRun[id]) leaver(id, (emps[id] || {}).status === 'suspended' ? 'suspended' : (lcc[id] || []).some(function (c) { return c.to >= first; }) ? 'leave_clearance' : 'not_in_run'); });
  steps.leavers = { rows: lRows, sig: prepSig_(lRows.map(function (r) { return [r.empId, r.lastDay, r.inRun, r.days, r.settlement && r.settlement.status]; })) };

  // 5. package changes: an approved package effective this month, or fixed pay different from last month's (a raise approved
  // after last month was locked, back-dated into it, shows here through the difference)
  var pmFirst = first, pRows = [], comps = readAll_(SHEETS.COMP);
  slips.forEach(function (s) {
    var now = Number((s.info || {}).monthly) || 0, p = pv(s.empId), ch = null;
    comps.forEach(function (c) { if (c.empId === s.empId && c.status === 'approved' && String(c.effectiveFrom) >= pmFirst && String(c.effectiveFrom) <= last && better_(c, ch)) ch = c; });
    if (!ch && !(p && Math.abs(p.monthly - now) > 0.005)) return;
    var pk = (s.info || {}).package || {};
    pRows.push(Object.assign(who(s.empId), { was: p ? p.monthly : null, now: now, basic: Number(pk.basic) || 0, housing: Number(pk.housing) || 0,
      effectiveFrom: ch ? String(ch.effectiveFrom).slice(0, 10) : '', reason: ch ? String(ch.reason || '') : '', approvedBy: ch && emps[ch.approvedBy] ? emps[ch.approvedBy].name : '',
      approvedAt: ch ? String(ch.approvedAt || '').slice(0, 10) : '', ref: ch ? String(ch.ref || '') : '' }));
  });
  steps.package = { rows: pRows, sig: prepSig_(pRows.map(function (r) { return [r.empId, r.was, r.now, r.effectiveFrom, r.ref]; })) };

  // 6. additions (everything earned beyond fixed pay), each supporting document shown; 7. deductions
  var lineRows = function (kind) {
    var rows = [], all = [], ded = kind === 'deduction';
    slips.forEach(function (s) {
      var ls = (s.lines || []).filter(function (l) { return l.kind === kind && !(!ded && PREP_FIXED_[l.code]) && Number(l.amount) > 0; });
      var p = pv(s.empId), was = 0;
      if (p) Object.keys(p.lines).forEach(function (k) { if (k.charAt(0) === (ded ? 'd' : 'e') && !(!ded && PREP_FIXED_[k.slice(2)])) was += p.lines[k]; });
      var now = r2_(ls.reduce(function (t, l) { return t + Number(l.amount); }, 0));
      all.push([s.empId, ls.map(function (l) { return [l.code, l.ref || '', l.amount]; })]);
      if (!ls.length && !(was > 0)) return;
      rows.push(Object.assign(who(s.empId), { slipId: s.id, now: now, was: p ? r2_(was) : null, warnings: (s.warnings || []).filter(function (w) { return /capped|deferred|negative/.test(w); }),
        lines: ls.map(function (l) { var a = l.ref && adjByRef[l.ref];
          return { code: l.code, label: l.label || '', amount: l.amount, ref: l.ref || '', hours: l.hours || 0, days: l.days || 0, reduced: l.reduced || 0,
            doc: (a && a.docRef) || '', copied: !!(a && a.copiedFrom), needDoc: !ded && !!PAY_SUPPORT_CODES[l.code], key: s.id + ':' + l.code + (l.ref ? ':' + l.ref : '') }; }) }));
    });
    return { rows: rows, all: all };
  };
  var ad = lineRows('earning'), dd = lineRows('deduction');
  // adjustments typed (or deleted) after the last calculation are not on the payslips yet: steps 6-8 ask for a recalculation first
  var onSlip = {}; slips.forEach(function (s) { (s.lines || []).forEach(function (l) { if (l.ref) onSlip[s.empId + '|' + l.ref] = 1; }); });
  var pending = adjs.filter(function (a) { return a.status !== 'deleted' && a.code !== 'fine' && a.code !== 'overtime_hours' && !onSlip[a.empId + '|' + a.ref]; }).length +
    adjs.filter(function (a) { return a.status === 'deleted' && onSlip[a.empId + '|' + a.ref]; }).length;
  var adjSig = function (ded) { return adjs.filter(function (a) { return a.status !== 'deleted' && (ADJ_CODES[a.code] === 'deduction') === ded; }).map(function (a) { return [a.ref, a.code, Number(a.amount)]; }).sort(); };
  steps.additions = { rows: ad.rows, sig: prepSig_([ad.all, adjSig(false)]) };
  steps.deductions = { rows: dd.rows, sig: prepSig_([dd.all, adjSig(true)]) };

  // 8. review against last month: totals, people whose net moved by VAR_PCT_ % and VAR_MIN_ SAR or more, blocking problems
  // a negative net blocks; someone with no approved package (an account not paid through payroll) is listed by name, paid nothing
  var t = totals_(readAll_(SHEETS.SLIP).filter(function (s) { return s.runId === run.id; })), vRows = [], errors = [], noPkg = [], warns = {};
  slips.forEach(function (s) {
    (s.warnings || []).forEach(function (w) { warns[w] = (warns[w] || 0) + 1; if (w === 'net_negative') errors.push(Object.assign(who(s.empId), { code: w })); if (w === 'no_package') noPkg.push(who(s.empId)); });
    var p = pv(s.empId); if (!p) return;
    var d = r2_(s.net - p.net);
    if (!(Math.abs(d) >= VAR_MIN_ && (!p.net || Math.abs(d) / Math.abs(p.net) * 100 >= VAR_PCT_))) return;
    // what moved: each pay line against last month, biggest effect on net first (2026-11-25, for the written explanation)
    var now = {}; (s.lines || []).forEach(function (l) { var k = (l.kind === 'deduction' ? 'd:' : 'e:') + l.code; now[k] = r2_((now[k] || 0) + (Number(l.amount) || 0)); });
    var why = Object.keys(now).concat(Object.keys(p.lines)).filter(function (k, i, a) { return a.indexOf(k) === i; }).map(function (k) {
      var df = r2_((now[k] || 0) - (p.lines[k] || 0)); return { line: k, from: p.lines[k] || 0, to: now[k] || 0, effect: k.charAt(0) === 'd' ? -df : df }; })
      .filter(function (x) { return Math.abs(x.effect) >= 0.01; }).sort(function (a, b) { return Math.abs(b.effect) - Math.abs(a.effect); }).slice(0, 4);
    vRows.push(Object.assign(who(s.empId), { was: p.net, now: s.net, diff: d, why: why, daysWas: p.days, daysNow: s.paidDays || 0 }));
  });
  vRows.sort(function (a, b) { return Math.abs(b.diff) - Math.abs(a.diff); });
  var vNotes = varNotesOf_(run, slips, emps); vRows.forEach(function (r) { r.note = vNotes[r.empId] || null; });
  var unexplained = vRows.filter(function (r) { return !r.note || r.note.stale || r.note.status === 'query'; }).length;
  var flags = prepFlags_(run, slips, emps, adjs, pRows, pv, who, first);
  steps.review = { rows: vRows, totals: { headcount: t.headcount, gross: t.gross, deductions: t.deductions, net: t.net }, prevTotals: prev.totals,
    joiners: hRows.length, leavers: lRows.filter(function (r) { return !r.inRun; }).length, errors: errors, noPackage: noPkg, unexplained: unexplained, warnings: warns, pct: VAR_PCT_, min: VAR_MIN_,
    flags: flags,
    // open Qiwa / GOSI wage mismatches for the month, shown here before approval fails on recon_open (redesign §5.4.6)
    recon: prepRecon_(run.month),
    // the flags join the fingerprint only when there are some, so a review confirmed before the checks existed stays confirmed
    sig: prepSig_([t.headcount, t.gross, t.deductions, t.net, slips.map(function (s) { return [s.empId, s.net]; })].concat(flags.length ? [flags.map(function (f) { return [f.code, f.empId, f.detail]; })] : [])) };

  // states: done (confirmed, unchanged), open (the first not done; 'stale' when its confirmation no longer matches), locked
  var st = prepState_(run), ok = true, open = '';
  PREP_STEPS_.forEach(function (k, n) {
    var c = st.steps[k] || null, x = steps[k];
    x.key = k; x.n = n + 1; x.count = x.rows.length;
    x.confirmed = c ? { by: c.by, byName: emps[c.by] ? emps[c.by].name : '', at: c.at, note: c.note || '', count: c.count } : null;
    x.stale = !!(c && c.sig !== x.sig);
    if (ok && c && !x.stale) x.state = 'done';
    else if (ok) { x.state = 'open'; ok = false; open = k; }
    else x.state = 'locked';
  });
  return { steps: PREP_STEPS_.map(function (k) { return steps[k]; }), open: open, complete: ok, pendingAdjustments: pending, prev: { month: prev.month, has: prev.has },
    support: st.support || {} };
}

/** Integrity checks for step 8 (gap review 2026-12-06; variance study P2 fraud flags and prep-wizard study GOSI/WPS items). Each flag
 * names one person and one code; none blocks on its own, but step 8 then needs a written note. Built only from data already
 * in the books (no IBAN history exists, so a shared IBAN is the ghost-employee check). IBANs leave the server as the last 4 only. */
function prepRecon_(month) {
  var demo = demoKeySet_(SHEETS.RECON);
  return readAll_(SHEETS.RECON).filter(function (x) { return x.month === month && x.status === 'open' && !demo['id:' + x.id]; })
    .map(function (x) { return { ref: x.ref, source: x.source, count: parseJson_(x.mismatchesJson, []).length }; });
}
var PREP_OT_MONTH_ = 60; // Art. 106 implementing rules: 720 overtime hours a year, so more than 60 in a month is worth a look
function prepFlags_(run, slips, emps, adjs, pRows, pv, who, first) {
  var out = [], add = function (code, id, detail) { out.push(Object.assign(who(id), { code: code, detail: String(detail == null ? '' : detail) })); };
  var priv = {}; readAll_(SHEETS.PRIV).forEach(function (p) { priv[p.empId] = p; });
  var byIban = {};
  slips.forEach(function (s) {
    var p = priv[s.empId] || {}, iban = String(p.iban || '').replace(/\s+/g, '').toUpperCase(), e = emps[s.empId] || {}, i = s.info || {};
    if (!(Number(s.net) > 0)) return; // nothing is paid: nothing to check
    if (!iban || !validIban_(iban)) add('no_iban', s.empId, iban ? iban.slice(-4) : '');
    else (byIban[iban] = byIban[iban] || []).push(s.empId);
    if (!String(p.nationalId || '').trim()) add('no_id', s.empId, '');
    var lwd = String(e.lastWorkingDay || '').slice(0, 10);
    if (lwd && lwd < first && Number(s.paidDays) > 0) add('paid_after_exit', s.empId, lwd);
    if (Number(s.paidDays) > 30) add('days_over', s.empId, s.paidDays);
    var ot = Number(i.overtimeHours) || 0; if (ot > PREP_OT_MONTH_) add('high_overtime', s.empId, ot);
  });
  Object.keys(byIban).forEach(function (k) { var ids = byIban[k]; if (ids.length > 1) ids.forEach(function (id) { add('shared_iban', id, k.slice(-4) + ' x' + ids.length); }); });
  // paid in another run of the same month (another pay group, or a second run): one person, one salary a month
  var others = {}; readAll_(SHEETS.RUN).forEach(function (r) { if (r.id !== run.id && r.month === run.month && r.status !== 'cancelled' && runScope_(r) === runScope_(run)) others[r.id] = r.ref || r.id; });
  var seenTwice = {};
  readAll_(SHEETS.SLIP).forEach(function (s) {
    if (!others[s.runId] || s.status === 'void' || seenTwice[s.empId] || !slips.some(function (x) { return x.empId === s.empId; })) return;
    seenTwice[s.empId] = 1; add('paid_twice', s.empId, others[s.runId]);
  });
  // the same adjustment typed twice: same person, same code, same amount in the month
  var adjSeen = {};
  adjs.forEach(function (a) { if (a.status === 'deleted') return; var k = a.empId + '|' + a.code + '|' + Number(a.amount);
    if (adjSeen[k] === 1) add('dup_adjustment', a.empId, a.code + ' ' + Number(a.amount)); adjSeen[k] = (adjSeen[k] || 0) + 1; });
  // a new basic + housing changes the GOSI wage: it must be updated with GOSI before the Mudad/WPS file, or the wage check fails
  pRows.forEach(function (r) { var p = pv(r.empId); if (!p || !(p.days >= 30)) return;
    var was = (p.lines['e:basic'] || 0) + (p.lines['e:housing'] || 0), now = r.basic + r.housing;
    if (now > 0 && Math.abs(now - was) > 1) add('gosi_update', r.empId, r2_(was) + ' > ' + r2_(now)); });
  return out.sort(function (a, b) { return a.code < b.code ? -1 : a.code > b.code ? 1 : String(a.name).localeCompare(String(b.name)); });
}

function api_payrollPrep(req, me) {
  if (!canPayroll_(me)) fail_('forbidden');
  var run = findBy_(SHEETS.RUN, 'id', req.id); if (run && !runAccess_(me, run)) fail_('forbidden');
  if (!run || run.status === 'cancelled') fail_('not_found');
  var b = prepBuild_(run, me), emps = {}; readAll_(SHEETS.EMP).forEach(function (e) { emps[e.id] = e.name; });
  audit_(me.id, 'salary_view', run.id, { payroll: run.ref, prep: 1 });
  var o = publicRun_(run); o.preparedByName = emps[run.preparedBy] || ''; o.approvedByName = emps[run.approvedBy] || '';
  return { ok: true, run: o, steps: b.steps, open: b.open, complete: b.complete, required: prepRequired_(run), pendingAdjustments: b.pendingAdjustments, prev: b.prev,
    support: b.support, me: me.id, canApprove: canApprovePayroll_(me) && run.status === 'draft' && run.preparedBy !== me.id && !prepConfirmers_(run)[me.id] };
}

/** Confirm one step. The page sends the fingerprint it showed; a different one means the data moved since (prep_changed). */
function api_payrollPrepConfirm(req, me) {
  if (!canPayroll_(me)) fail_('forbidden');
  var k = String(req.step || '');
  if (PREP_STEPS_.indexOf(k) < 0) fail_('bad_value');
  return withLock_(function () {
    var run = findBy_(SHEETS.RUN, 'id', req.id); if (run && !runAccess_(me, run)) fail_('forbidden');
    if (!run || run.status !== 'draft') fail_('not_found');
    if (!prepRequired_(run)) fail_('bad_value');
    var b = prepBuild_(run, me), x = b.steps[PREP_STEPS_.indexOf(k)];
    if (x.state === 'locked') fail_('prep_step_locked');
    if (String(req.sig || '') !== x.sig) fail_('prep_changed');
    if (b.pendingAdjustments && (k === 'additions' || k === 'deductions' || k === 'review')) fail_('recalc_needed');
    var st = prepState_(run), now = new Date().toISOString();
    if (k === 'additions') { // every addition that needs a document has one: from its adjustment, or typed here (an overtime sheet)
      var given = req.support && typeof req.support === 'object' ? req.support : {}, sup = st.support || {};
      x.rows.forEach(function (r) { r.lines.forEach(function (l) {
        if (!l.needDoc || l.doc) return;
        var doc = str_(given[l.key], 200) || str_(sup[l.key], 200);
        if (!doc) fail_('support_missing');
        sup[l.key] = doc;
      }); });
      st.support = sup;
    }
    if (k === 'review' && x.errors.length) fail_('prep_errors');
    if (k === 'review' && x.unexplained) fail_('variance_unexplained'); // every mover explained in writing first (2026-11-25)
    if (k === 'review' && x.flags.length && !str_(req.note, 300)) fail_('flags_need_note'); // integrity checks (2026-12-06): someone says in writing they looked
    st.steps[k] = { by: me.id, at: now, sig: x.sig, count: x.rows.length, note: str_(req.note, 300) };
    run.prepJson = JSON.stringify(st); run.updatedAt = now;
    update_(SHEETS.RUN, run);
    audit_(me.id, 'payroll_prep_confirm', run.id, { ref: run.ref, step: k, n: x.n, people: x.rows.length });
    return { ok: true, step: k, at: now };
  });
}


// ======================================================================= variance explanations (2026-11-25)
// docs/research/2026-11-25-variance-engine-rea.md P1-2. Every person whose net moved by the review threshold (prep step 8) needs a
// written reason before step 8 can be confirmed, so before the run can be approved. The note is fingerprinted with the payslip it
// explains (net and every line): a recalculation that changes the payslip reopens it. A second payroll person may accept it.
var VAR_REASONS_ = ['pay_rise', 'joiner', 'leaver', 'overtime', 'one_off', 'absence', 'deduction', 'correction', 'error_fix', 'other'];
function varSlipSig_(s) { var ls = (s.lines || lines_(s)).map(function (l) { return [l.kind, l.code, l.ref || '', Number(l.amount)]; }).sort(); return prepSig_([Number(s.net), ls]); }
/** The run's notes per person, each marked stale when its payslip changed since. */
function varNotesOf_(run, slips, emps) {
  var bySlip = {}; slips.forEach(function (s) { bySlip[s.empId] = s; });
  var out = {};
  readAll_(SHEETS.VNOTE).forEach(function (n) {
    if (n.runId !== run.id) return;
    var s = bySlip[n.empId], o = { id: n.id, reason: n.reason, note: n.note, status: n.status, by: n.by, byName: emps && emps[n.by] ? emps[n.by].name : '', at: n.at,
      acceptedBy: n.acceptedBy, acceptedByName: emps && emps[n.acceptedBy] ? emps[n.acceptedBy].name : '', acceptedAt: n.acceptedAt, stale: !s || varSlipSig_(s) !== n.sig };
    out[n.empId] = o;
  });
  return out;
}
/** Write, change or accept one explanation. Never on one's own pay; acceptance by someone other than the author. */
function api_varianceNote(req, me) {
  if (!canPayroll_(me)) fail_('forbidden');
  return withLock_(function () {
    var run = findBy_(SHEETS.RUN, 'id', String(req.runId || '')); if (run && !runAccess_(me, run)) fail_('forbidden');
    if (!run || run.status !== 'draft') fail_('not_found');
    var empId = String(req.empId || ''); if (empId === me.id) fail_('cannot_change_own_salary');
    var slip = readAll_(SHEETS.SLIP).filter(function (s) { return s.runId === run.id && s.empId === empId && s.status !== 'void'; })[0];
    if (!slip) fail_('not_found');
    var now = new Date().toISOString(), row = readAll_(SHEETS.VNOTE).filter(function (n) { return n.runId === run.id && n.empId === empId; })[0] || null, sig = varSlipSig_(slip);
    if (req.accept) {
      if (!row || row.sig !== sig || row.status === 'query') fail_('not_found');
      if (row.by === me.id) fail_('second_approver_required');
      row.status = 'accepted'; row.acceptedBy = me.id; row.acceptedAt = now; update_(SHEETS.VNOTE, row);
      audit_(me.id, 'variance_accept', run.id, { ref: run.ref, emp: empId });
      return { ok: true, status: row.status };
    }
    var reason = String(req.reason || ''), note = str_(req.note, 300), status = req.status === 'query' ? 'query' : 'explained';
    if (VAR_REASONS_.indexOf(reason) < 0) fail_('bad_value');
    if (!note) fail_('note_required');
    var fresh = { runId: run.id, month: run.month, empId: empId, sig: sig, reason: reason, note: note, status: status, by: me.id, at: now, acceptedBy: '', acceptedAt: '' };
    if (row) { Object.keys(fresh).forEach(function (k) { row[k] = fresh[k]; }); update_(SHEETS.VNOTE, row); }
    else { row = Object.assign({ id: newId_('V') }, fresh); append_(SHEETS.VNOTE, row); }
    audit_(me.id, 'variance_note', run.id, { ref: run.ref, emp: empId, reason: reason, status: status });
    return { ok: true, id: row.id, status: status, sig: sig };
  });
}
/** The run's flagged movers (prep step 8 rows) with their explanations and a summary. Read only. */
function api_varianceNotes(req, me) {
  if (!canPayroll_(me)) fail_('forbidden');
  var run = findBy_(SHEETS.RUN, 'id', String(req.runId || '')); if (run && !runAccess_(me, run)) fail_('forbidden');
  if (!run || run.status === 'cancelled') fail_('not_found');
  var b = prepBuild_(run, me), rv = b.steps[PREP_STEPS_.indexOf('review')];
  var sum = { flagged: rv.rows.length, explained: 0, accepted: 0, query: 0, open: 0 };
  rv.rows.forEach(function (r) { var n = r.note; if (!n || n.stale) sum.open++; else if (n.status === 'query') { sum.query++; sum.open++; } else { sum.explained++; if (n.status === 'accepted') sum.accepted++; } });
  var emps = {}; readAll_(SHEETS.EMP).forEach(function (e) { emps[e.id] = e; });
  var slips = readAll_(SHEETS.SLIP).filter(function (x) { return x.runId === run.id && x.status !== 'void'; });
  return { ok: true, run: publicRun_(run), rows: rv.rows, summary: sum, reasons: VAR_REASONS_, me: me.id, all: varNotesOf_(run, slips, emps) }; // all: every note of the run, movers or not
}


// ======================================================================= pay-line trend (2026-11-25, variance study P1-3)
/** Every pay line month by month (up to 24 months): amount, people paid, average per head, change on the month and on the same
 *  month last year, and flags when a line appears, disappears or moves by the threshold. line + month: the people behind that
 *  cell with their payslips. Payroll access only, through payBook_ (closed pay groups stay closed). Read only. */
function api_varianceLines(req, me) {
  if (!canPayroll_(me)) fail_('forbidden');
  var book = payBook_(me), to = /^\d{4}-(0[1-9]|1[0-2])$/.test(String(req.to || '')) ? String(req.to) : book.months[0];
  if (!to) return { ok: true, empty: true, months: [], lines: [] };
  var n = Math.max(2, Math.min(24, Number(req.n) || 12)), months = []; for (var i = n - 1; i >= 0; i--) months.push(addMonths_(to, -i));
  var VF = varFilter_(req.filters), pct = Math.max(1, Math.min(100, Number(req.pct) || VAR_PCT_)), minAmt = req.min == null || req.min === '' ? VAR_MIN_ : Math.max(0, Number(req.min) || 0);
  var emps = book.emps, passes = {};
  var ok = function (id) { if (passes[id] === undefined) { var e = emps[id] || { id: id }; passes[id] = VF.pass({ dims: book.dimsOf(e), name: e.name || '', empNo: e.empNo || '' }); } return passes[id]; };
  var cell = function (m) { var pm = book.perMonth(m), o = {}; Object.keys(pm).forEach(function (id) { if (!ok(id)) return; Object.keys(pm[id].lines).forEach(function (k) { var c = o[k] = o[k] || { amt: 0, people: 0 }; c.amt = r2_(c.amt + pm[id].lines[k]); if (pm[id].lines[k]) c.people++; }); }); return o; };
  var per = {}, keys = {}; months.concat([addMonths_(to, -12)]).forEach(function (m) { if (per[m]) return; per[m] = cell(m); Object.keys(per[m]).forEach(function (k) { if (months.indexOf(m) >= 0) keys[k] = 1; }); });
  var netOnly = months.filter(function (m) { return book.isNetOnly(m); }), have = months.filter(function (m) { return book.runIds(m).length; });
  var lines = Object.keys(keys).map(function (k) {
    var mm = {}, flags = [], prevM = null;
    months.forEach(function (m) {
      var c = per[m][k] || { amt: 0, people: 0 }; mm[m] = { amt: c.amt, people: c.people, avg: c.people ? r2_(c.amt / c.people) : 0 };
      if (prevM && have.indexOf(m) >= 0 && have.indexOf(prevM) >= 0 && netOnly.indexOf(m) < 0 && netOnly.indexOf(prevM) < 0) {
        var a = mm[prevM].amt, b = c.amt, d = r2_(b - a);
        if (!a && b >= minAmt) flags.push({ month: m, kind: 'new' }); else if (a >= minAmt && !b) flags.push({ month: m, kind: 'gone' });
        else if (a && Math.abs(d) >= minAmt && Math.abs(d) / Math.abs(a) * 100 >= pct) flags.push({ month: m, kind: d > 0 ? 'up' : 'down', diff: d });
      }
      prevM = m;
    });
    var ly = (per[addMonths_(to, -12)][k] || { amt: 0 }).amt, last = mm[to].amt;
    return { code: k, driver: varDriver_(k), m: mm, flags: flags, yoy: { base: ly, diff: r2_(last - ly), pct: ly ? r2_((last - ly) / Math.abs(ly) * 100) : null }, total: r2_(months.reduce(function (t, m) { return t + mm[m].amt; }, 0)) };
  }).sort(function (a, b) { return Math.abs(b.total) - Math.abs(a.total); });
  var out = { ok: true, to: to, months: months, have: have, netOnlyMonths: netOnly, threshold: { pct: pct, min: minAmt }, lines: lines, options: VF.options(Object.keys(emps).map(function (id) { var e = emps[id]; return { dims: book.dimsOf(e), name: e.name || '', empNo: e.empNo || '' }; })) };
  var line = String(req.line || ''), cm = String(req.month || '');
  if (line && months.indexOf(cm) >= 0) { // the drill: who is behind one cell, against the month before
    var pm = book.perMonth(cm), pb = book.perMonth(addMonths_(cm, -1));
    out.people = Object.keys(pm).filter(function (id) { return ok(id) && (pm[id].lines[line] || (pb[id] && pb[id].lines[line])); }).concat(Object.keys(pb).filter(function (id) { return ok(id) && !pm[id] && pb[id].lines[line]; }))
      .map(function (id) { var e = emps[id] || {}, a = pm[id] ? pm[id].lines[line] || 0 : 0, b = pb[id] ? pb[id].lines[line] || 0 : 0;
        return { empId: id, empNo: String(e.empNo || ''), name: e.name || '', amount: r2_(a), before: r2_(b), diff: r2_(a - b), slips: pm[id] ? pm[id].slips || [] : [] }; })
      .sort(function (a, b) { return Math.abs(b.amount) - Math.abs(a.amount); });
    out.line = line; out.month = cm;
  }
  audit_(me.id, 'salary_view', '', { varianceLines: to, n: n, drill: line ? line + '@' + cm : undefined });
  return out;
}

// ======================================================================= payroll-to-payment reconciliation (P1-4)
/** For a month (and optionally one pay group): run net against the transferable bank file, against the WPS file as generated and
 *  as confirmed by the bank, the GOSI deducted on payslips against the month's GOSI wage reconciliation, and the run against its
 *  payroll journal (net payable, GOSI payable, balanced, unchanged since generated). Every mismatch names its people. Read only. */
function api_payReconcile(req, me) {
  if (!canPayroll_(me)) fail_('forbidden');
  var month = String(req.month || ''), groups = payGroups_(), gid = req.payGroupId == null ? null : String(req.payGroupId);
  var runs = readAll_(SHEETS.RUN).filter(function (r) { return r.status !== 'cancelled' && !isDemoRun_(r) && runAccess_(me, r, groups) && (gid === null || String(r.payGroupId || '') === gid); });
  var months = runs.map(function (r) { return r.month; }).filter(function (m, i, a) { return a.indexOf(m) === i; }).sort().reverse();
  if (!month) month = months[0] || '';
  if (!month) return { ok: true, empty: true, months: [] };
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) fail_('bad_date');
  var emps = {}; readAll_(SHEETS.EMP).forEach(function (e) { emps[e.id] = e; });
  var priv = {}; readAll_(SHEETS.PRIV).forEach(function (p) { priv[p.empId] = p; });
  var gName = function (g) { return g && groups[g] ? groups[g].nameAr : 'المجموعة العامة'; };
  var who = function (id) { var e = emps[id] || {}; return { empId: id, empNo: String(e.empNo || ''), name: e.name || '' }; };
  var slipsAll = readAll_(SHEETS.SLIP), wps = readAll_(SHEETS.WPS), recon = readAll_(SHEETS.RECON).filter(function (x) { return x.month === month; });
  var mine = runs.filter(function (r) { return r.month === month; }).sort(function (a, b) { return String(a.payGroupId || '').localeCompare(String(b.payGroupId || '')); });
  var check = function (key, ours, theirs, people, extra) { var d = theirs == null ? null : r2_(ours - theirs); return Object.assign({ key: key, ours: r2_(ours), theirs: theirs == null ? null : r2_(theirs), diff: d,
    status: theirs == null ? 'missing' : Math.abs(d) < 0.01 && !(people || []).length ? 'ok' : 'mismatch', people: people || [] }, extra || {}); };
  var out = mine.map(function (run) {
    var slips = slipsAll.filter(function (s) { return s.runId === run.id && s.status !== 'void'; }), t = totals_(slips), checks = [];
    // 1. what the bank can be told to pay: positive net and a valid IBAN; the rest is named
    var bankOk = 0, held = [];
    slips.forEach(function (s) { var net = Number(s.net) || 0, gross = Number(s.gross) || 0, iban = String((priv[s.empId] || {}).iban || '').replace(/\s+/g, '').toUpperCase();
      if (!gross && !net) return;
      var why = !(net > 0) ? 'net_not_positive' : !iban ? 'no_iban' : !ibanOk_(iban) ? 'bad_iban' : '';
      if (why) held.push(Object.assign(who(s.empId), { net: r2_(net), why: why, payslip: s.ref })); else bankOk = r2_(bankOk + net); });
    checks.push(check('bank_file', t.net, bankOk, held));
    // 2. the WPS file as generated, and as the bank / Mudad confirmed it
    var log = wps.filter(function (w) { return w.runId === run.id && w.status !== 'cancelled'; }).sort(function (a, b) { return String(b.generatedAt).localeCompare(String(a.generatedAt)); })[0] || null;
    checks.push(check('wps_generated', t.net, log ? Number(log.total) || 0 : null, [], { ref: log ? log.ref : '', at: log ? log.generatedAt : '' }));
    checks.push(check('wps_confirmed', t.net, log && log.status === 'confirmed' ? Number(log.total) || 0 : null, [], { ref: log ? log.ref : '', bankRef: log ? log.bankRef || '' : '', state: log ? log.status : '' }));
    // 3. GOSI: payslip contributions, and the month's wage reconciliation with GOSI (open mismatches name people)
    var g = recon.filter(function (x) { return x.source === 'gosi'; }).sort(function (a, b) { return String(b.at).localeCompare(String(a.at)); })[0] || null, gp = [];
    if (g && g.status !== 'resolved') parseJson_(g.mismatchesJson, []).forEach(function (m) { var e = Object.keys(emps).filter(function (k) { return String(emps[k].empNo) === String(m.empNo); })[0]; if (e && slips.some(function (s) { return s.empId === e; })) gp.push(Object.assign(who(e), { diff: m.diff, why: 'gosi_wage' })); });
    checks.push(check('gosi', t.gosiEmployee + t.gosiEmployer, g ? r2_(t.gosiEmployee + t.gosiEmployer) : null, gp, { employee: t.gosiEmployee, employer: t.gosiEmployer, ref: g ? g.ref : '', state: g ? g.status : '' }));
    // 4. the payroll journal: generated, balanced, its net payable equal to the run, unchanged since generated
    var jl = readAll_(SHEETS.JOURNAL).filter(function (j) { return j.runId === run.id && j.status !== 'cancelled'; }).sort(function (a, b) { return String(b.generatedAt).localeCompare(String(a.generatedAt)); })[0] || null, jNow = null;
    if (run.status === 'locked') try { jNow = journalOf_(run); } catch (e) { jNow = null; }
    var netPay = jNow ? r2_(jNow.lines.filter(function (l) { return l.key === 'net_payable'; }).reduce(function (s2, l) { return s2 + (Number(l.credit) || 0) - (Number(l.debit) || 0); }, 0)) : null;
    checks.push(check('journal', t.net, jl && jNow ? netPay : null, [], { ref: jl ? jl.ref : '', state: jl ? jl.status : '', balanced: jNow ? Math.abs(jNow.debit - jNow.credit) < 0.005 : null,
      unchanged: jl && jNow ? Math.abs((Number(jl.debit) || 0) - jNow.debit) < 0.005 : null, debit: jNow ? jNow.debit : null }));
    return { run: { id: run.id, ref: run.ref, status: run.status, payGroupId: String(run.payGroupId || ''), group: gName(String(run.payGroupId || '')) }, totals: t, checks: checks,
      ok: checks.every(function (c) { return c.status === 'ok'; }) };
  });
  audit_(me.id, 'salary_view', '', { reconcile: month, runs: out.length });
  return { ok: true, month: month, months: months, runs: out };
}

// ======================================================================= executive variance summary (P1-5)
/** What changed in payroll cost for executives (and HR / payroll): totals, the bridge, the headcount bridge and the main
 *  dimensions, never a name. A dimension row of fewer than 5 people in either month is folded; a filter that leaves fewer
 *  than 5 people is refused (group_too_small); drivers are shown only for 5 people or more. Runs: every pay group that is
 *  not closed (a closed group stays with its own payroll staff); payroll staff see what payBook_ lets them see. Read only. */
function api_varianceSummary(req, me) {
  var exec = hasRole_(me, 'executive'), pay = canPayroll_(me);
  if (!exec && !pay) fail_('forbidden');
  var MIN = MIN_REPORT_GROUP_, book = payBook_(me, pay ? {} : { open: true }), months = book.months;
  var month = /^\d{4}-(0[1-9]|1[0-2])$/.test(String(req.month || '')) ? String(req.month) : months[0];
  if (!month) return { ok: true, empty: true, months: [] };
  var cmp = ['m1', 'avg3', 'yoy'].indexOf(String(req.compare)) >= 0 ? String(req.compare) : 'm1';
  var baseMonths = cmp === 'avg3' ? [1, 2, 3].map(function (k) { return addMonths_(month, -k); }) : [addMonths_(month, cmp === 'yoy' ? -12 : -1)];
  var dimsK = ['department', 'payGroup', 'city', 'saudi'], f = req.filters || {}, emps = book.emps;
  var pass = function (d) { return dimsK.every(function (k) { return !Array.isArray(f[k]) || !f[k].length || f[k].indexOf(d[k]) >= 0; }); };
  var cur = book.perMonth(month), bases = baseMonths.map(book.perMonth), ids = {};
  Object.keys(cur).forEach(function (k) { ids[k] = 1; }); bases.forEach(function (b) { Object.keys(b).forEach(function (k) { ids[k] = 1; }); });
  var rows = [];
  Object.keys(ids).forEach(function (id) {
    var e = emps[id] || { id: id }, d = book.dimsOf(e); if (!pass(d)) return;
    var c0 = cur[id] || null, got = bases.filter(function (bb) { return bb[id]; }).map(function (bb) { return bb[id]; }), n = got.length, b = null, drv = {};
    if (n) { b = { net: 0, cost: 0, lines: {} }; got.forEach(function (g) { b.net += g.net / n; b.cost += g.companyCost / n; Object.keys(g.lines).forEach(function (k) { b.lines[k] = (b.lines[k] || 0) + g.lines[k] / n; }); }); }
    if (c0 && b) Object.keys(c0.lines).concat(Object.keys(b.lines)).filter(function (k, i, a) { return a.indexOf(k) === i; }).forEach(function (k) { var dd = (c0.lines[k] || 0) - (b.lines[k] || 0); drv[varDriver_(k)] = (drv[varDriver_(k)] || 0) + (k.indexOf('d:') === 0 ? -dd : dd); });
    rows.push({ d: d, cur: c0 ? { net: c0.net, cost: c0.companyCost } : null, base: b, drv: drv });
  });
  var curN = rows.filter(function (r) { return r.cur; }).length, baseN = rows.filter(function (r) { return r.base; }).length;
  if (!pay && (curN < MIN || (baseN && baseN < MIN))) fail_('group_too_small'); // fewer than 5 people (a filter, or a small company): no amounts at all
  var sum = function (list, side, k) { return r2_(list.reduce(function (t, r) { return t + (r[side] ? r[side][k] : 0); }, 0)); };
  var joiners = rows.filter(function (r) { return r.cur && !r.base; }), leavers = rows.filter(function (r) { return !r.cur && r.base; }), stay = rows.filter(function (r) { return r.cur && r.base; });
  var drivers = null;
  if (pay || stay.length >= MIN) { drivers = {}; VAR_DRIVERS_.forEach(function (k) { drivers[k] = r2_(stay.reduce(function (t, r) { return t + (r.drv[k] || 0); }, 0)); });
    var expl = VAR_DRIVERS_.reduce(function (t, k) { return t + drivers[k]; }, 0); drivers.other = r2_(drivers.other + r2_(sum(stay, 'cur', 'net') - sum(stay, 'base', 'net') - expl)); }
  // money of joiners and leavers only when each side has 5 people or more (a single joiner's pay is that person's salary)
  var bridge = { from: sum(rows, 'base', 'net'), to: sum(rows, 'cur', 'net'), joiners: pay || joiners.length >= MIN ? sum(joiners, 'cur', 'net') : null,
    leavers: pay || leavers.length >= MIN ? -sum(leavers, 'base', 'net') : null };
  bridge.stayers = r2_(bridge.to - bridge.from - (bridge.joiners || 0) - (bridge.leavers || 0)); if (bridge.joiners === null || bridge.leavers === null) bridge.stayers = null;
  var dims = {}, folded = 0;
  dimsK.forEach(function (k) {
    var by = {};
    rows.forEach(function (r) { var v = r.d[k], o = by[v] = by[v] || { key: v, headCur: 0, headBase: 0, netCur: 0, netBase: 0, costCur: 0, costBase: 0, joiners: 0, leavers: 0 };
      if (r.cur) { o.headCur++; o.netCur += r.cur.net; o.costCur += r.cur.cost; } if (r.base) { o.headBase++; o.netBase += r.base.net; o.costBase += r.base.cost; }
      if (r.cur && !r.base) o.joiners++; if (!r.cur && r.base) o.leavers++; });
    var list = Object.keys(by).map(function (v) { var o = by[v]; ['netCur', 'netBase', 'costCur', 'costBase'].forEach(function (x) { o[x] = r2_(o[x]); }); o.size = Math.min(o.headCur || Infinity, o.headBase || Infinity); if (o.size === Infinity) o.size = 0; return o; });
    if (!pay) { var before = list.length; list = foldSmallRows_(list, { headCur: 1, headBase: 1, netCur: 1, netBase: 1, costCur: 1, costBase: 1, joiners: 1, leavers: 1, size: 1 }, 'key', 'size', MIN, 'أخرى'); folded += Math.max(0, before - list.length); }
    dims[k] = list.map(function (o) { o.change = r2_(o.netCur - o.netBase); return o; }).sort(function (a, b) { return b.netCur - a.netCur; });
  });
  var trend = []; for (var i = 11; i >= 0; i--) { var m = addMonths_(month, -i), pm = book.perMonth(m), hc = 0, net = 0, cost = 0;
    Object.keys(pm).forEach(function (id) { if (!pass(book.dimsOf(emps[id] || { id: id }))) return; hc++; net += pm[id].net; cost += pm[id].companyCost; });
    trend.push({ month: m, headcount: hc, net: pay || hc >= MIN ? r2_(net) : null, cost: pay || hc >= MIN ? r2_(cost) : null, none: !book.runIds(m).length }); }
  audit_(me.id, pay ? 'salary_view' : 'cost_view', '', { varianceSummary: month, compare: cmp });
  return { ok: true, month: month, months: months, compare: cmp, baseMonths: baseMonths, min: MIN, masked: !pay, folded: folded,
    totals: { headcount: { cur: curN, base: baseN }, net: { cur: sum(rows, 'cur', 'net'), base: sum(rows, 'base', 'net') }, cost: { cur: sum(rows, 'cur', 'cost'), base: sum(rows, 'base', 'cost') } },
    headBridge: { opening: baseN, joiners: joiners.length, leavers: leavers.length, closing: curN }, bridge: bridge, drivers: drivers, dims: dims, trend: trend };
}


// ======================================================================= leave financial clearance (2026-11-25)
// مخالصة الإجازة (owner 2026-11-25). Before an employee goes on annual leave, payroll settles in one document: the salary of the
// days worked this month up to the day before the leave, the salary of every leave day (paid in advance), and every addition or
// deduction already entered for this month (bonus, reward, overtime, fines), with GOSI on all of it. End of service is NOT
// touched: it is paid only after the last working day (final settlement). Art. 111: annual leave cannot be paid out instead of
// being taken during employment, so the leave days paid are the days of this approved leave, at most the balance available.
// Once approved, the regular runs leave out every day the clearance paid (calcSlip_ starts after the leave ends) and the
// month's adjustments it carried are marked with its ref so no run pays them twice. Advance and loan instalments stay in the
// regular runs. Two people: prepared by hr or payroll, approved by a payroll holder who did not prepare it; never one's own.
function lcPublic_(c, emps) {
  var e = emps[c.empId] || {}, q = parseJson_(c.quoteJson, {}) || {};
  return { id: c.id, ref: c.ref, empId: c.empId, emp: { name: e.name || '', empNo: String(e.empNo || '') }, leaveRef: c.leaveRef, leaveId: c.leaveReqId, month: c.month,
    leaveStart: String(c.leaveStart).slice(0, 10), leaveEnd: String(c.leaveEnd).slice(0, 10), leaveDays: Number(c.leaveDays) || 0, quote: q, gross: Number(c.gross) || 0,
    deductions: Number(c.deductions) || 0, net: Number(c.net) || 0, status: c.status, preparedBy: emps[c.preparedBy] ? emps[c.preparedBy].name : '', preparedById: c.preparedBy,
    approvedBy: emps[c.approvedBy] ? emps[c.approvedBy].name : '', approvedAt: c.approvedAt, paidOn: String(c.paidOn || '').slice(0, 10), paidRef: c.paidRef || '', note: c.note || '', createdAt: c.createdAt };
}
/** Clearances in force (approved or paid) per employee: the regular runs leave out the days they paid. */
function lcCovered_() { var o = {}; readAll_(SHEETS.LCL).forEach(function (c) { if (c.status === 'approved' || c.status === 'paid') (o[c.empId] = o[c.empId] || []).push({ from: String(c.month) + '-01', to: String(c.leaveEnd).slice(0, 10), ref: c.ref }); }); return o; }
/** Pay days of a calendar span, month by month on the 30-day basis the payslip uses (a whole month counts 30). */
function lcPayDays_(a, b) {
  var t = 0, m = a.slice(0, 7);
  while (m <= b.slice(0, 7)) {
    var f = maxDate_(a, m + '-01'), l = minDate_(b, monthLast_(m));
    if (f <= l) t += f === m + '-01' && l === monthLast_(m) ? 30 : Math.min(30, daysBetween_(f, l) + 1);
    m = addMonths_(m, 1);
  }
  return t;
}
/** The clearance for one approved annual leave, worked out fresh. */
function lcQuote_(leave, me) {
  var emp = findBy_(SHEETS.EMP, 'id', leave.empId); if (!emp) fail_('not_found');
  var start = String(leave.fromDate).slice(0, 10), end = String(leave.toDate).slice(0, 10), month = start.slice(0, 7), dayBefore = addDays_(start, -1);
  var reqs = readAll_(SHEETS.REQ).filter(function (r) { return r.empId === emp.id; });
  var bal = annualBalance_(emp, dayBefore, reqs.filter(function (r) { return r.id !== leave.id; }), null), avail = Math.max(0, Number(bal.available) || 0);
  var comp = compOn_(emp.id, start, readAll_(SHEETS.COMP)); if (!comp) fail_('no_package');
  var locked = monthLocked_(emp.id, month), x = payrollCtx_(month, groupOf_(emp)), warnings = [];
  // 1. the days worked this month before the leave: the payslip engine itself, ending the day before the leave
  var out = { lines: [], warnings: [], info: {} };
  if (!locked && start > month + '-01') {
    var worked = calcSlip_(Object.assign({}, emp, { lastWorkingDay: dayBefore }), x);
    if (worked) out = worked;
  }
  if (locked) warnings.push('month_locked_worked_paid');
  out.lines = out.lines.filter(function (l) { return l.code !== 'advance' && l.code !== 'loan'; }); // instalments stay in the runs
  // 2. the leave itself, paid in advance at the full wage (Art. 109); a locked month's leave days were already paid
  var payFrom = locked ? addMonths_(month, 1) + '-01' : start, leavePayDays = payFrom <= end ? lcPayDays_(payFrom, end) : 0;
  var calDays = daysBetween_(start, end) + 1;
  if (Number(leave.days) > avail + 0.001) warnings.push('leave_over_balance');
  var daily = comp.total / 30;
  if (leavePayDays) out.lines.push({ kind: 'earning', code: 'leave_pay', days: leavePayDays, label: start + ' → ' + end, amount: r2_(leavePayDays * daily) });
  // GOSI on the leave days too (the runs will not see those days); the same wage, cap and rate as the payslip
  var p = x.priv[emp.id] || {}, saudi = bool_(emp.isSaudi), rates = gosiRates_(saudi, p.gosiCohort, month);
  var gWage = Number(p.gosiWage) || (comp.basic + comp.housing), gBase = Math.min(GOSI_MAX, Math.max(saudi ? GOSI_MIN : 0, gWage));
  if (rates.emp && leavePayDays) {
    var g = r2_(gBase * leavePayDays / 30 * rates.emp / 100), gl = out.lines.filter(function (l) { return l.code === 'gosi'; })[0];
    if (gl) gl.amount = r2_(gl.amount + g); else out.lines.push({ kind: 'deduction', code: 'gosi', rate: rates.emp, amount: g, statutory: true });
  }
  out.gosiEmployer = r2_((out.gosiEmployer || 0) + gBase * leavePayDays / 30 * rates.er / 100);
  out.lines = out.lines.filter(function (l) { return Number(l.amount) > 0; });
  out = finish_(out);
  var adjRefs = x.adjs.filter(function (a) { return a.empId === emp.id; }).map(function (a) { return a.ref; });
  return { empId: emp.id, leaveId: leave.id, leaveRef: leave.ref, month: month, leaveStart: start, leaveEnd: end, calendarDays: calDays, leaveDays: Number(leave.days) || calDays,
    leavePayDays: leavePayDays, balanceBefore: r2_(avail), balanceAfter: r2_(avail - (Number(leave.days) || 0)), wage: r2_(comp.total), workedDays: locked ? 0 : out.info.paidDays || 0, monthLocked: locked,
    lines: out.lines, gross: out.gross, deductions: out.deductions, net: out.net, gosiEmployer: out.gosiEmployer, eos: 'untouched', adjustments: adjRefs,
    warnings: warnings.concat(out.warnings || []).filter(function (w, i, a) { return a.indexOf(w) === i; }) };
}
function lcLeave_(id) {
  var r = findBy_(SHEETS.REQ, 'id', String(id || ''));
  if (!r || r.type !== 'leave' || r.subtype !== 'annual') fail_('not_found');
  if (r.status !== 'approved') fail_('leave_not_approved');
  return r;
}
function api_leaveClearanceQuote(req, me) {
  if (!canPayroll_(me)) fail_('forbidden');
  var leave = lcLeave_(req.leaveId), emp = findBy_(SHEETS.EMP, 'id', leave.empId);
  if (!emp || !payGroupAccess_(me, groupOf_(emp))) fail_('forbidden');
  var q = lcQuote_(leave, me);
  audit_(me.id, 'salary_view', leave.empId, { leaveClearance: leave.ref });
  return { ok: true, quote: q };
}
/** Prepare (or refresh a draft of) the clearance for one approved annual leave. */
function api_leaveClearanceSave(req, me) {
  if (!canPayroll_(me)) fail_('forbidden');
  return withLock_(function () {
    var leave = lcLeave_(req.leaveId), emp = findBy_(SHEETS.EMP, 'id', leave.empId);
    if (leave.empId === me.id) fail_('cannot_change_own_salary');
    if (!emp || !payGroupAccess_(me, groupOf_(emp))) fail_('forbidden');
    var rows = readAll_(SHEETS.LCL), cur = rows.filter(function (c) { return c.leaveReqId === leave.id && c.status !== 'cancelled'; })[0] || null;
    if (cur && cur.status !== 'draft') fail_('already_exists');
    var q = lcQuote_(leave, me), now = new Date().toISOString();
    var row = cur || { id: newId_('C'), ref: nextRef_('leaveClearance', refsOf_(SHEETS.LCL)), empId: emp.id, leaveReqId: leave.id, createdAt: now, approvedBy: '', approvedAt: '', paidOn: '', paidRef: '', paidBy: '' };
    Object.assign(row, { leaveRef: leave.ref, month: q.month, leaveStart: q.leaveStart, leaveEnd: q.leaveEnd, leaveDays: q.leaveDays, quoteJson: JSON.stringify(q), gross: q.gross, deductions: q.deductions,
      net: q.net, status: 'draft', preparedBy: me.id, preparedAt: now, note: str_(req.note, 300), updatedAt: now });
    if (cur) update_(SHEETS.LCL, row); else append_(SHEETS.LCL, row);
    audit_(me.id, 'leave_clearance_prepare', emp.id, { ref: row.ref, leave: leave.ref, net: q.net });
    return { ok: true, clearance: lcPublic_(row, fsEmps_()) };
  });
}
/** approve (a payroll holder who did not prepare it; refreshed figures must still match), paid (bank reference), cancel. */
function api_leaveClearanceStep(req, me) {
  if (!canPayroll_(me)) fail_('forbidden');
  return withLock_(function () {
    var c = findBy_(SHEETS.LCL, 'id', String(req.id || '')); if (!c) fail_('not_found');
    var emp = findBy_(SHEETS.EMP, 'id', c.empId); if (!emp || !payGroupAccess_(me, groupOf_(emp))) fail_('forbidden');
    if (c.empId === me.id) fail_('cannot_change_own_salary');
    var now = new Date().toISOString(), op = String(req.op || '');
    if (op === 'approve') {
      if (!canApprovePayroll_(me)) fail_('forbidden');
      if (c.status !== 'draft') fail_('not_found');
      if (c.preparedBy === me.id) fail_('second_approver_required');
      var q = lcQuote_(lcLeave_(c.leaveReqId), me);
      if (Math.abs(q.net - Number(c.net)) > 0.005 || Math.abs(q.gross - Number(c.gross)) > 0.005) fail_('clearance_changed'); // prepare it again first
      if (monthLocked_(c.empId, c.month) && !q.monthLocked) fail_('month_locked');
      // the month's adjustments it pays: marked so no run pays them again
      var mark = {}; q.adjustments.forEach(function (r) { mark[r] = 1; });
      var adjs = readAll_(SHEETS.ADJ).filter(function (a) { return mark[a.ref] && a.empId === c.empId && !a.clearanceRef; });
      adjs.forEach(function (a) { a.clearanceRef = c.ref; });
      if (adjs.length) updateMany_(SHEETS.ADJ, adjs);
      c.status = 'approved'; c.approvedBy = me.id; c.approvedAt = now;
    } else if (op === 'paid') {
      if (!canApprovePayroll_(me)) fail_('forbidden');
      if (c.status !== 'approved') fail_('not_found');
      c.status = 'paid'; c.paidOn = isoDate_(req.paidOn) || today_(); c.paidRef = str_(req.paidRef, 80); c.paidBy = me.id;
      if (!c.paidRef) fail_('missing_fields');
    } else if (op === 'cancel') {
      if (c.status === 'paid' || c.status === 'cancelled') fail_('not_found');
      if (c.status === 'approved') { // its adjustments go back to the regular run
        var back = readAll_(SHEETS.ADJ).filter(function (a) { return a.clearanceRef === c.ref; });
        back.forEach(function (a) { a.clearanceRef = ''; }); if (back.length) updateMany_(SHEETS.ADJ, back);
        if (readAll_(SHEETS.SLIP).some(function (s) { return s.empId === c.empId && s.status === 'locked' && String(s.month) >= c.month && String(s.month) <= String(c.leaveEnd).slice(0, 7); })) fail_('month_locked');
      }
      if (!str_(req.note, 300)) fail_('note_required');
      c.status = 'cancelled'; c.note = str_(req.note, 300);
    } else fail_('bad_value');
    c.updatedAt = now;
    update_(SHEETS.LCL, c);
    audit_(me.id, 'leave_clearance_' + op, c.empId, { ref: c.ref, net: Number(c.net) });
    return { ok: true, clearance: lcPublic_(c, fsEmps_()) };
  });
}
/** Approved annual leaves starting from last month on (without a clearance, or with one), and every clearance. Read only. */
function api_leaveClearanceList(req, me) {
  if (!canPayroll_(me)) fail_('forbidden');
  var emps = fsEmps_(), groups = payGroups_(), from = addMonths_(today_().slice(0, 7), -1) + '-01';
  var mine = function (id) { var e = emps[id]; return e && payGroupAccess_(me, groupOf_(e, groups), groups); };
  var cl = readAll_(SHEETS.LCL).filter(function (c) { return mine(c.empId); }), byLeave = {};
  cl.forEach(function (c) { if (c.status !== 'cancelled') byLeave[c.leaveReqId] = c; });
  var leaves = readAll_(SHEETS.REQ).filter(function (r) { return r.type === 'leave' && r.subtype === 'annual' && r.status === 'approved' && String(r.fromDate).slice(0, 10) >= from && mine(r.empId); })
    .sort(function (a, b) { return String(a.fromDate).localeCompare(String(b.fromDate)); })
    .map(function (r) { var e = emps[r.empId] || {}, c = byLeave[r.id]; return { id: r.id, ref: r.ref, empId: r.empId, name: e.name || '', empNo: String(e.empNo || ''), from: String(r.fromDate).slice(0, 10), to: String(r.toDate).slice(0, 10), days: Number(r.days) || 0,
      clearance: c ? { id: c.id, ref: c.ref, status: c.status, net: Number(c.net) || 0 } : null }; });
  return { ok: true, leaves: leaves, rows: cl.sort(function (a, b) { return String(b.createdAt).localeCompare(String(a.createdAt)); }).map(function (c) { return lcPublic_(c, emps); }), me: me.id, canApprove: canApprovePayroll_(me) };
}

/**
 * One person's payslips across every month (2026-12-13, owner: "easy access" on approved payroll): search by employee number or
 * name (2+ characters), up to 20 people; for each, every payslip in a run this user may open (pay group access as payrollList),
 * newest first. Payroll staff only.
 */
function api_payrollPersonSlips(req, me) {
  if (!canPayroll_(me)) fail_('forbidden');
  var q = String(req.q || '').trim().toLowerCase(); if (q.length < 2 || q.length > 60) fail_('bad_request');
  var groups = payGroups_(), runs = {}, gname = {};
  readAll_(SHEETS.PGRP).forEach(function (g) { gname[g.id] = g; });
  readAll_(SHEETS.RUN).forEach(function (r) { if (r.status !== 'cancelled' && runAccess_(me, r, groups)) runs[r.id] = r; });
  var people = readAll_(SHEETS.EMP).filter(function (e) { return String(e.empNo || '').toLowerCase() === q || String(e.empNo || '').toLowerCase().indexOf(q) === 0 || String(e.name || '').toLowerCase().indexOf(q) >= 0 || String(e.nameEn || '').toLowerCase().indexOf(q) >= 0; }).slice(0, 20);
  var byEmp = {}; people.forEach(function (e) { byEmp[e.id] = []; });
  readAll_(SHEETS.SLIP).forEach(function (s) {
    var run = runs[s.runId]; if (!run || !byEmp[s.empId]) return;
    var g = gname[run.payGroupId];
    byEmp[s.empId].push({ id: s.id, runId: run.id, ref: s.ref || '', month: String(run.month || s.month || ''), status: run.status, group: g ? (g.nameAr || g.nameEn || '') : '',
      gross: r2_(s.gross), deductions: r2_(s.deductions), net: r2_(s.net), days: Number(s.paidDays) || 0 });
  });
  return { ok: true, people: people.map(function (e) {
    return { empNo: String(e.empNo || ''), name: e.name || '', status: e.status || '', slips: byEmp[e.id].sort(function (a, b) { return a.month < b.month ? 1 : a.month > b.month ? -1 : 0; }) };
  }) };
}

// ======================================================================= payroll run report (2026-12-06)
/**
 * The full report of one run, the way a payroll expert reads a month once it is extracted (owner 2026-12-06):
 * - totals: headcount, gross, deductions, net, the employer cost (GOSI company share, medical insurance, end-of-service
 *   provision) and each earning and deduction item;
 * - the same figures by department, city, cost centre, pay group and Saudi / non-Saudi, each against last month (same pay
 *   group, payBook_), with the amount and % of change;
 * - the existing variance engine (api_payrollVariance) for the bridge, the drivers and each person's flags and reasons;
 * - every person: every line, days paid, absence, late minutes, overtime hours, loans and advances, the GOSI split
 *   (base, rates, employee, company), net, bank and IBAN (the page masks the IBAN; files carry it for payroll holders);
 * - the accounting entry from Journal.gs journalOf_ (the one mapping, never a second one); a draft run gets a preview;
 * - checks that every figure ties: lines = gross / deductions, gross - deductions = net, journal debits = credits.
 * Medical is the insurance premium pro rata for the month, worked out exactly as the insurance cost screen does (api_insCost);
 * it is the insurer's invoice, so it is shown as an employer cost and is not part of the payroll journal.
 * Payroll access only, through runAccess_; read only; audited as salary_view.
 */
function payMedical_(month) {
  var out = {}; if (!SHEETS.INSM || !SHEETS.INSP) return out;
  var pol = {}; readAll_(SHEETS.INSP).forEach(function (p) { pol[p.id] = p; });
  var mf = month + '-01', ml = monthLast_(month);
  readAll_(SHEETS.INSM).forEach(function (m) {
    var p = pol[m.policyId]; if (!p || !(m.status === 'active' || m.status === 'pending_delete' || m.status === 'deleted')) return;
    var pf = String(p.fromDate).slice(0, 10), pt = String(p.toDate).slice(0, 10), a = [String(m.fromDate).slice(0, 10), mf, pf].sort()[2];
    var b = [String(m.toDate || pt).slice(0, 10), ml, pt].sort()[0];
    var c = (parseJson_(p.classesJson, []) || []).filter(function (x) { return x.code === m.insClass; })[0] || {}, annual = Number(m.relation === 'self' ? c.premiumEmployee : c.premiumDependant) || 0;
    var v = a <= b && pf && pt ? annual * (daysBetween_(a, b) + 1) / (daysBetween_(pf, pt) + 1) : 0;
    if (v) out[m.empId] = r2_((out[m.empId] || 0) + v);
  });
  return out;
}
var PRPT_DIMS_ = ['department', 'city', 'costCenter', 'payGroup', 'saudi'];
var PRPT_F_ = ['gross', 'deductions', 'net', 'gosiEmployee', 'gosiEmployer', 'eos', 'medical', 'cost'];
function api_payrollReport(req, me) {
  if (!canPayroll_(me)) fail_('forbidden');
  var run = findBy_(SHEETS.RUN, 'id', req.id); if (!run || run.status === 'cancelled') fail_('not_found'); if (!runAccess_(me, run)) fail_('forbidden');
  var gid = String(run.payGroupId || ''), pm = addMonths_(run.month, -1), demo = isDemoRun_(run);
  var book = payBook_(me, { group: gid, runId: run.id }), prev = demo ? {} : book.perMonth(pm);
  var depts = {}; readAll_(SHEETS.DEPT).forEach(function (d) { depts[d.id] = d; });
  var map = glMap_(), med = payMedical_(run.month), emps = book.emps;
  var dimsOf = function (e) {
    var d = book.dimsOf(e), dp = depts[e.departmentId];
    d.costCenter = String(map.analytic[e.departmentId] || (dp && dp.costCenter) || '') || '-';
    return d;
  };
  var H = function (n) { return Math.round((Number(n) || 0) * 100); }; // whole halalas: totals add up exactly
  var tot = { headcount: 0 }, items = {}, checks = [], people = [];
  PRPT_F_.forEach(function (f) { tot[f] = 0; });
  var slips = readAll_(SHEETS.SLIP).filter(function (s) { return s.runId === run.id && s.status !== 'void'; });
  slips.forEach(function (s) {
    var e = emps[s.empId] || { id: s.empId }, ls = lines_(s), info = {}, warns = [];
    try { var ij = JSON.parse(s.infoJson || '{}'); info = ij.info || {}; warns = ij.warnings || []; } catch (x) {}
    var earnH = 0, dedH = 0, loans = 0, unpaidDays = 0, sickDays = 0;
    ls.forEach(function (l) {
      var h = H(l.amount), k = lineKey_(l);
      if (l.kind === 'deduction') dedH += h; else earnH += h;
      var it = items[k] = items[k] || { key: k, kind: l.kind, code: l.code, label: String(l.label || ''), h: 0, people: 0 }; it.h += h; it.people++;
      if (l.code === 'advance' || l.code === 'loan') loans += h;
      if (l.code === 'unpaid_leave') unpaidDays += Number(l.days) || 0;
      if (l.code === 'sick_75' || l.code === 'sick_unpaid') sickDays += Number(l.days) || 0;
    });
    if (earnH !== H(s.gross) || dedH !== H(s.deductions)) checks.push({ level: 'error', code: 'lines_mismatch', ref: s.ref, name: e.name || '' });
    if (H(s.gross) - H(s.deductions) !== H(s.net)) checks.push({ level: 'error', code: 'net_mismatch', ref: s.ref, name: e.name || '' });
    var g = info.gosi || {}, eos = Number(s.eosAccrual) || 0, m = med[s.empId] || 0;
    var cost = r2_((Number(s.companyCost) || r2_(Number(s.gross) + Number(s.gosiEmployer) + eos)) + m);
    var row = { empId: s.empId, slipId: s.id, ref: s.ref, empNo: String(e.empNo || ''), name: e.name || '', nameEn: e.nameEn || '', title: e.title || '', dims: dimsOf(e), status: s.status,
      lines: ls.map(function (l) { return { kind: l.kind, code: l.code, label: String(l.label || ''), amount: r2_(l.amount), days: l.days || null, hours: l.hours || null, minutes: l.minutes || null, rate: l.rate || null, ref: l.ref || '' }; }),
      paidDays: Number(s.paidDays) || 0, absentDays: Number(s.absentDays) || 0, lateMin: Number(info.lateMin) || 0, overtimeHours: Number(info.overtimeHours) || 0, unpaidDays: unpaidDays, sickDays: sickDays,
      attFrom: info.attFrom || '', attTo: info.attTo || '', from: info.from || '', to: info.to || '',
      gross: r2_(s.gross), deductions: r2_(s.deductions), net: r2_(s.net), loans: loans / 100,
      gosi: { base: Number(g.base) || 0, empRate: Number(g.empRate) || 0, erRate: Number(g.erRate) || 0, cohort: g.cohort || '' },
      gosiEmployee: r2_(s.gosiEmployee), gosiEmployer: r2_(s.gosiEmployer), eos: r2_(eos), medical: r2_(m), cost: cost,
      iban: String(info.iban || ''), bankName: String(info.bankName || ''), nationalId: String(info.nationalId || ''), warnings: warns, flags: [], reasons: [] };
    var p = prev[s.empId]; row.prev = p ? { gross: r2_(p.gross), deductions: r2_(p.deductions), net: r2_(p.net), cost: r2_(p.companyCost) } : null;
    people.push(row);
    tot.headcount++; PRPT_F_.forEach(function (f) { tot[f] += H(row[f]); });
  });
  PRPT_F_.forEach(function (f) { tot[f] = tot[f] / 100; });
  var chg = function (a, b) { a = Number(a) || 0; b = Number(b) || 0; return { diff: r2_(a - b), pct: b ? r2_((a - b) / Math.abs(b) * 100) : (a ? null : 0) }; };
  // last month (same pay group): the people paid then, wherever they work now
  var pt = { headcount: 0, gross: 0, deductions: 0, net: 0, gosiEmployer: 0, cost: 0 }, prevPeople = Object.keys(prev);
  prevPeople.forEach(function (id) { var p = prev[id]; pt.headcount++; pt.gross += H(p.gross); pt.deductions += H(p.deductions); pt.net += H(p.net); pt.gosiEmployer += H(p.gosiEmployer); pt.cost += H(p.companyCost); });
  ['gross', 'deductions', 'net', 'gosiEmployer', 'cost'].forEach(function (f) { pt[f] = pt[f] / 100; });
  var costNoMed = r2_(tot.cost - tot.medical); // like for like with last month, whose figures carry no medical
  var compare = { month: pm, has: prevPeople.length > 0, prev: pt,
    headcount: chg(tot.headcount, pt.headcount), gross: chg(tot.gross, pt.gross), deductions: chg(tot.deductions, pt.deductions), net: chg(tot.net, pt.net), gosiEmployer: chg(tot.gosiEmployer, pt.gosiEmployer), cost: chg(costNoMed, pt.cost) };
  // breakdowns: every dimension from the same people, so each table sums to the totals
  var groups = {};
  PRPT_DIMS_.forEach(function (dim) {
    var by = {};
    var slot = function (k) { return by[k] = by[k] || { key: k, headcount: 0, gross: 0, deductions: 0, net: 0, gosiEmployee: 0, gosiEmployer: 0, eos: 0, medical: 0, cost: 0, prevHeadcount: 0, prevNet: 0, prevGross: 0, prevCost: 0 }; };
    people.forEach(function (x) { var b = slot(x.dims[dim]); b.headcount++; PRPT_F_.forEach(function (f) { b[f] = r2_(b[f] + x[f]); }); });
    prevPeople.forEach(function (id) { var e = emps[id] || { id: id }, p = prev[id], b = slot(dimsOf(e)[dim]); b.prevHeadcount++; b.prevNet = r2_(b.prevNet + p.net); b.prevGross = r2_(b.prevGross + p.gross); b.prevCost = r2_(b.prevCost + p.companyCost); });
    groups[dim] = Object.keys(by).map(function (k) { var b = by[k]; b.netChange = chg(b.net, b.prevNet); b.costChange = chg(r2_(b.cost - b.medical), b.prevCost); b.share = tot.cost ? r2_(b.cost / tot.cost * 100) : 0; return b; })
      .sort(function (a, b) { return b.cost - a.cost || String(a.key).localeCompare(String(b.key)); });
  });
  var itemList = Object.keys(items).map(function (k) { var it = items[k]; return { key: it.key, kind: it.kind, code: it.code, label: it.label, amount: it.h / 100, people: it.people }; });
  // the variance engine (same pay group, its own flags and reasons per person)
  var variance = null;
  if (!demo) try {
    var v = api_payrollVariance({ id: run.id }, me), why = {};
    v.people.forEach(function (x) { why[x.empId] = x; });
    people.forEach(function (x) { var w = why[x.empId]; if (w) { x.flags = w.flags || []; x.reasons = w.reasons || []; x.score = w.score || 0; } });
    variance = { months: v.months, totals: v.totals, bridge: v.bridge, drivers: v.drivers, counts: v.counts, volumeRate: v.volumeRate, expected: v.expected,
      leavers: v.people.filter(function (x) { return !x.m0 && x.m1; }).map(function (x) { return { empNo: x.empNo, name: x.name, department: x.department, net: x.m1.net }; }) };
  } catch (err) { variance = null; }
  // the accounting entry: the payroll journal itself (locked runs), a preview of the same entry for a draft
  var draftJ = run.status !== 'locked', j = demo ? null : journalOf_(run, { draft: draftJ }), log = j && !draftJ ? journalLogOf_(run.id) : null;
  if (j) {
    if (!j.balanced) checks.push({ level: 'error', code: 'journal_unbalanced', debit: j.debit, credit: j.credit });
    j.problems.forEach(function (p) { checks.push({ level: p.code === 'unmapped' ? 'warn' : 'error', code: 'journal_' + p.code, key: p.key || '', line: p.line || '', ref: p.payslip || '' }); });
    var jNet = j.lines.filter(function (l) { return l.key === 'net_payable'; }).reduce(function (t, l) { return t + H(l.credit) - H(l.debit); }, 0);
    if (jNet !== H(tot.net)) checks.push({ level: 'error', code: 'journal_net_differs', journal: jNet / 100, net: tot.net });
  }
  var wc = {}; people.forEach(function (x) { x.warnings.forEach(function (w) { wc[w] = (wc[w] || 0) + 1; }); });
  Object.keys(wc).forEach(function (w) { checks.push({ level: w === 'net_negative' || w === 'no_package' ? 'error' : 'warn', code: 'slip_' + w, count: wc[w] }); });
  var grp = gid ? findBy_(SHEETS.PGRP, 'id', gid) : null, names = {}; readAll_(SHEETS.EMP).forEach(function (x) { names[x.id] = x.name; });
  var pr = publicRun_(run); pr.preparedByName = names[run.preparedBy] || ''; pr.approvedByName = names[run.approvedBy] || ''; pr.payGroupName = grp ? grp.nameAr : ''; pr.payGroupNameEn = grp ? grp.nameEn : '';
  people.sort(function (a, b) { return (Number(a.empNo) || 0) - (Number(b.empNo) || 0) || a.name.localeCompare(b.name); });
  var hash = sha256Hex_(JSON.stringify([run.id, run.status, people.map(function (x) { return [x.empId, x.gross, x.deductions, x.net, x.cost]; }), j ? j.hash : '']));
  audit_(me.id, 'salary_view', run.id, { report: run.ref });
  return { ok: true, run: pr, totals: tot, costNoMedical: costNoMed, compare: compare, groups: groups, items: itemList, people: people, variance: variance,
    journal: j, journalPreview: !!j && draftJ, journalLog: log ? publicJournal_(log, me) : null, checks: checks, hash: hash, demo: demo };
}
