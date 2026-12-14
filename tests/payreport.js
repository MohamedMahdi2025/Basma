// Payroll run report: totals, breakdowns that tie to the totals, per-person detail, medical, last-month comparison and the
// accounting entry (Journal.gs) balanced to the halala, for a locked run and as a preview of a draft: node tests/payreport.js
const crypto = require('crypto');
const { load, Authenticator } = require('./harness');
let passed = 0, failed = 0;
function ok(c, name, extra) { if (c) { passed++; console.log('  ok  ' + name); } else { failed++; console.log('  FAIL ' + name + (extra !== undefined ? '  -> ' + JSON.stringify(extra) : '')); } }
const sha = s => crypto.createHash('sha256').update(s).digest('hex');
const B = load({ setupKeyHash: sha('k'), now: Date.parse('2026-11-04T06:00:00Z') }); // October is complete
B.ctx.DEFAULT_SETTINGS.adminSeesPay = false; // strict mode: the administrator maps accounts but sees no journal amounts
const devs = {}, ids = {}, toks = {};
function tok(no, fresh) { if (toks[no] && !fresh) return toks[no]; const b = B.call({ action: 'authBegin', empNo: no }); return (toks[no] = B.call({ action: 'authFinish', credential: devs[no].get(b.options) }).token); }
function person(no, name, role) {
  const r = no === '1000' ? B.call({ action: 'bootstrap', setupKey: 'k', name, empNo: no }) : B.call({ action: 'empSave', token: tok('1000'), emp: { empNo: no, name, role } });
  devs[no] = new Authenticator(); const b = B.call({ action: 'enrollBegin', empNo: no, code: r.activationCode });
  const f = B.call({ action: 'enrollFinish', credential: devs[no].create(b.options) }); ids[no] = f.me.id; toks[no] = f.token;
}
const call = (no, action, extra) => B.call(Object.assign({ action, token: tok(no) }, extra || {}));
function direct(fn) { B.ctx.USE_TAB_CACHE_ = false; B.ctx.TAB_PREFETCH_ = null; B.ctx.READ_MEMO_ = {}; const v = B.ctx.withLock_(fn); B.ctx.READ_MEMO_ = {}; return v; }
const cents = n => Math.round(n * 100);

person('1000', 'مدير النظام', 'admin');
person('3001', 'الموارد البشرية', 'hr');
person('4001', 'محاسب الرواتب', 'employee');
person('4002', 'مدير مالي', 'employee');
person('5002', 'مندوب مبيعات', 'employee');
person('5004', 'فني تشغيل', 'employee');
['4001', '4002'].forEach(no => call('1000', 'hrRolesSave', { id: ids[no], extraRoles: 'payroll' }));
Object.keys(toks).forEach(k => delete toks[k]);
const SAL = call('3001', 'hrDeptSave', { dept: { nameAr: 'المبيعات', costCenter: 'CC-SAL' } }).dept.id;
const OPS = call('3001', 'hrDeptSave', { dept: { nameAr: 'التشغيل', costCenter: 'CC-OPS' } }).dept.id;
call('3001', 'hrEmpSave', { emp: { id: ids['5002'], departmentId: SAL, nationality: 'SA', hireDate: '2019-01-01' } });
call('3001', 'hrEmpSave', { emp: { id: ids['5004'], departmentId: OPS, nationality: 'EG', hireDate: '2023-01-01', contractType: 'fixed', contractEnd: '2027-12-31' } });
call('3001', 'hrPrivateSave', { empId: ids['5002'], priv: { iban: 'SA0380000000608010167519', nationalId: '1012345678', gosiCohort: 'legacy' } });
call('3001', 'hrPrivateSave', { empId: ids['5004'], priv: { iban: 'SA0380000000608010167519', nationalId: '2123456789' } });
direct(() => {
  ['5002', '5004'].forEach(no => { const e = B.ctx.findBy_('employees', 'empNo', no); e.createdAt = '2026-09-01T00:00:00.000Z'; B.ctx.update_('employees', e); });
  const pk = { '5002': [9000, 2250, 900, { 'بدل هاتف': 200 }], '5004': [8000, 2000, 800, {}] };
  Object.keys(pk).forEach((no, i) => B.ctx.append_('compensation', { id: 'C' + no, ref: 'SAL-T' + i, empId: ids[no], effectiveFrom: '2026-01-01', basic: pk[no][0], housing: pk[no][1], transport: pk[no][2],
    otherJson: JSON.stringify(pk[no][3]), currency: 'SAR', reason: 'initial', enteredBy: ids['3001'], approvedBy: ids['4001'], approvedAt: '2026-01-01T00:00:00Z', status: 'approved', createdAt: '2026-01-01T00:00:00Z', batchId: '' }));
  const now = '2026-09-20T00:00:00.000Z';
  B.ctx.append_('requests', { id: 'R-ADV', ref: 'AD-2026-00001', empId: ids['5004'], type: 'advance', subtype: '', fromDate: '', toDate: '', days: '', amount: 1200, months: 3,
    payloadJson: JSON.stringify({ startMonth: '2026-10', installment: 400 }), reason: '', docNo: '', status: 'approved', step: 'done', stepsJson: '[]', effectJson: '{}', createdAt: now, updatedAt: now, decidedAt: now });
  B.ctx.append_('requests', { id: 'R-UNP', ref: 'LV-2026-00001', empId: ids['5004'], type: 'leave', subtype: 'unpaid', fromDate: '2026-10-05', toDate: '2026-10-06', days: 2, amount: '', months: '',
    payloadJson: '{}', reason: '', docNo: '', status: 'approved', step: 'done', stepsJson: '[]', effectJson: '{}', createdAt: now, updatedAt: now, decidedAt: now });
});
call('4001', 'payrollAdjSave', { adj: { empId: ids['5002'], month: '2026-10', code: 'bonus', amount: 500, reason: 'مكافأة مبيعات' } });
call('4001', 'payrollAdjSave', { adj: { empId: ids['5002'], month: '2026-10', code: 'other_deduction', amount: 300, reason: 'تسوية' } });
call('4001', 'payrollAdjSave', { adj: { empId: ids['5002'], month: '2026-10', code: 'fine', amount: 100, reason: 'DSC-2026-00001 جزاء' } });
const run = call('4001', 'payrollCreate', { month: '2026-10' }).run;
let r = call('4002', 'payrollApprove', { id: run.id });
ok(r.ok, 'October payroll prepared by one payroll holder and locked by the other');

console.log('The payslips, by hand');
r = call('4001', 'payrollGet', { id: run.id });
const s2 = r.slips.find(s => s.empId === ids['5002']), s4 = r.slips.find(s => s.empId === ids['5004']);
// 5002 (Saudi, legacy): 9,000 + 2,250 + 900 + 200 + 500 bonus = 12,850; GOSI 9.75% x 11,250 = 1,096.88; 300 + 100; net 11,353.12; employer 11.75% = 1,321.88; EOS 12,350 / 12 = 1,029.17
ok(s2.gross === 12850 && s2.net === 11353.12 && s2.gosiEmployee === 1096.88 && s2.gosiEmployer === 1321.88 && s2.eosAccrual === 1029.17, '5002: gross 12,850, net 11,353.12, GOSI 1,096.88 / 1,321.88, EOS 1,029.17', s2);
// 5004 (non-Saudi): 10,800; unpaid 2 x 360 = 720; advance 400; net 9,680; employer 2% x 10,000 = 200; EOS 10,800 / 24 = 450
ok(s4.gross === 10800 && s4.net === 9680 && s4.gosiEmployer === 200 && s4.eosAccrual === 450, '5004: gross 10,800, net 9,680, employer GOSI 200, EOS 450', s4);

// medical: one policy, 3,650 a year for the employee (10 a day), 5002 covered all year
direct(() => {
  B.ctx.append_('insPolicies', { id: 'P1', ref: 'INP-001', insurer: 'تأمين تجريبي', policyNo: 'X1', fromDate: '2026-01-01', toDate: '2026-12-31', status: 'active',
    classesJson: JSON.stringify([{ code: 'A', nameAr: 'أ', premiumEmployee: 3650, premiumDependant: 1825 }]), createdAt: '2026-01-01T00:00:00Z' });
  B.ctx.append_('insMembers', { id: 'M1', policyId: 'P1', empId: ids['5002'], relation: 'self', name: 'x', insClass: 'A', fromDate: '2026-01-01', toDate: '', status: 'active', premium: 3650 });
});
const sum = (a, f) => a.reduce((t, x) => t + cents(f(x)), 0) / 100;

console.log('Access');
ok(call('5002', 'payrollReport', { id: run.id }).error === 'forbidden', 'an employee cannot open the run report');
ok(call('1000', 'payrollReport', { id: run.id }).error === 'forbidden', 'nor an administrator alone (amounts)');
ok(call('4001', 'payrollReport', { id: 'NOPE' }).error === 'not_found', 'an unknown run is not found');

console.log('Totals and breakdowns');
let R = call('4001', 'payrollReport', { id: run.id });
const T = R.totals;
ok(R.ok && T.headcount === 2 && T.gross === 23650 && T.deductions === 2616.88 && T.net === 21033.12, 'headcount 2, gross 23,650, deductions 2,616.88, net 21,033.12', T);
ok(T.gosiEmployee === 1096.88 && T.gosiEmployer === 1521.88 && T.eos === 1479.17, 'GOSI 1,096.88 employee / 1,521.88 company; EOS provision 1,479.17', T);
ok(T.medical === 310 && T.cost === 26961.05 && R.costNoMedical === 26651.05, 'medical 310 (3,650 x 31/365), employer cost 26,961.05 = gross + company GOSI + EOS + medical', { m: T.medical, c: T.cost });
['department', 'city', 'costCenter', 'payGroup', 'saudi'].forEach(dim => {
  const g = R.groups[dim];
  ok(g.reduce((t, x) => t + x.headcount, 0) === 2 && sum(g, x => x.net) === T.net && sum(g, x => x.cost) === T.cost && sum(g, x => x.gross) === T.gross, 'by ' + dim + ': rows add up to the totals', g.map(x => x.key));
});
ok(R.groups.costCenter.some(x => x.key === 'CC-SAL') && R.groups.saudi.find(x => x.key === 'saudi').net === 11353.12, 'cost centres from the departments; Saudi net 11,353.12');
const earn = R.items.filter(i => i.kind === 'earning'), ded = R.items.filter(i => i.kind === 'deduction');
ok(sum(earn, i => i.amount) === T.gross && sum(ded, i => i.amount) === T.deductions, 'earning items add up to gross, deduction items to deductions');
ok(R.checks.filter(c => c.level === 'error').length === 0, 'no tie-out errors', R.checks);

console.log('Per person');
const p2 = R.people.find(x => x.empNo === '5002'), p4 = R.people.find(x => x.empNo === '5004');
ok(p2.gosi.base === 11250 && p2.gosi.empRate === 9.75 && p2.gosi.erRate === 11.75 && p2.gosiEmployee === 1096.88 && p2.gosiEmployer === 1321.88, '5002: GOSI base 11,250 at 9.75% / 11.75%');
ok(p2.lines.length >= 8 && sum(p2.lines.filter(l => l.kind === 'earning'), l => l.amount) === p2.gross && p2.iban === 'SA0380000000608010167519' && p2.dims.saudi === 'saudi', '5002: every line, IBAN for the payroll holder, Saudi');
ok(p4.loans === 400 && p4.unpaidDays === 2 && p4.paidDays === 30 && p4.medical === 0 && p4.dims.costCenter === 'CC-OPS', '5004: advance 400, 2 unpaid days, 30 paid days, cost centre CC-OPS', p4);

console.log('Accounting entry (the payroll journal, one mapping)');
ok(R.journal && R.journal.balanced && R.journal.debit === R.journal.credit && !R.journalPreview, 'locked run: the journal itself, balanced', R.journal && [R.journal.debit, R.journal.credit]);
ok(R.checks.some(c => c.code === 'journal_unmapped'), 'unmapped accounts are reported as a check (the export stays blocked in the journal page)');
const MAP = { journal: 'SAL', accounts: { basic: '610101', housing: '610102', transport: '610103', allowance: '610104', overtime: '610105', bonus: '610106', commission: '610106', other_earning: '610107',
  reimbursement: '620500', gosi_expense: '610201', pay_reduction: '610101', gosi_payable: '220301', net_payable: '220101', advances: '130501', fines: '220401', other_deductions: '220402',
  eos_expense: '610301', eos_provision: '230101' }, analytic: {} };
ok(call('1000', 'journalMapSave', { map: MAP }).ok, 'accounts mapped');
R = call('4001', 'payrollReport', { id: run.id });
const J = R.journal, jb = call('4001', 'journalBuild', { id: run.id }).entry;
ok(J.debit === 26651.05 && J.credit === 26651.05 && J.debitH === J.creditH && J.problems.length === 0, 'debits 26,651.05 = credits 26,651.05 to the halala', [J.debit, J.credit]);
ok(J.hash === jb.hash && J.lines.length === jb.lines.length, 'the same entry as the journal page (journalBuild), not a second one');
ok(sum(J.lines.filter(l => l.account === '220101'), l => l.credit) === T.net && J.debit === R.costNoMedical, 'salaries payable = net; total debits = employer cost before medical');
ok(!R.checks.some(c => /^journal_/.test(c.code)), 'no journal checks once mapped');

console.log('Draft run: preview of the entry, and last month');
const nov = call('4001', 'payrollCreate', { month: '2026-11' });
if (!nov.ok) ok(false, 'November draft created', nov);
else {
  R = call('4001', 'payrollReport', { id: nov.run.id });
  ok(R.ok && R.run.status === 'draft' && R.journalPreview && R.journal.balanced && R.journal.lines.length > 0, 'draft: the entry is a balanced preview', R.journal && R.journal.problems);
  ok(R.compare.has && R.compare.month === '2026-10' && R.compare.prev.net === 21033.12 && R.compare.prev.headcount === 2, 'compared with October (net 21,033.12, 2 people)', R.compare.prev);
  ok(R.compare.net.diff === Math.round((R.totals.net - 21033.12) * 100) / 100, 'net change = November net - October net');
  ok(R.variance && R.variance.months.m1 === '2026-10' && R.people.every(x => Array.isArray(x.flags)), 'the variance engine is attached (flags and reasons per person)');
  ok(R.groups.department.every(g => g.prevHeadcount >= 0) && sum(R.groups.department, g => g.prevNet) === 21033.12, 'each department carries last month too, adding up to October');
  ok(call('4001', 'journalStep', { id: nov.run.id, step: 'generated' }).error === 'run_not_locked', 'a preview can never be exported as a journal');
}

console.log('\n' + passed + ' passed, ' + failed + ' failed');
process.exit(failed ? 1 : 0);
