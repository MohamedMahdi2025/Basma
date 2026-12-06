// Gap review 2026-12-06 (docs/research/2026-12-06-gap-review.md): node tests/gapreview.js
const fs = require('fs');
const crypto = require('crypto');
const { load } = require('./harness');
let passed = 0, failed = 0;
function ok(c, name, extra) { if (c) { passed++; console.log('  ok  ' + name); } else { failed++; console.log('  FAIL ' + name + (extra !== undefined ? '  -> ' + JSON.stringify(extra) : '')); } }
const sha = s => crypto.createHash('sha256').update(s).digest('hex');
const B = load({ setupKeyHash: sha('k'), now: Date.parse('2026-11-04T06:00:00Z') });
const X = B.ctx;
function direct(fn) { X.USE_TAB_CACHE_ = false; X.TAB_PREFETCH_ = null; X.READ_MEMO_ = {}; const v = X.withLock_(fn); X.READ_MEMO_ = {}; return v; }

console.log('1. Payroll integrity checks in preparation step 8');
{
  const emps = { A: { id: 'A', name: 'A', empNo: '1' }, Bb: { id: 'Bb', name: 'B', empNo: '2', lastWorkingDay: '2026-10-20' }, C: { id: 'C', name: 'C', empNo: '3' }, D: { id: 'D', name: 'D', empNo: '4' } };
  direct(() => {
    X.append_('empPrivate', { empId: 'A', iban: 'SA0380000000608010167519', nationalId: '1012345678' });
    X.append_('empPrivate', { empId: 'Bb', iban: 'SA00BAD', nationalId: '1012345679' });
    X.append_('empPrivate', { empId: 'C', iban: 'SA4420000001234567891234', nationalId: '' });
    X.append_('empPrivate', { empId: 'D', iban: 'SA4420000001234567891234', nationalId: '2123456789' });
    X.append_('payrollRuns', { id: 'R1', ref: 'PR-1', month: '2026-11', status: 'draft', payGroupId: '', scope: '' });
    X.append_('payrollRuns', { id: 'R2', ref: 'PR-2', month: '2026-11', status: 'draft', payGroupId: 'G2', scope: '' });
    X.append_('payrollRuns', { id: 'R3', ref: 'PR-3', month: '2026-11', status: 'cancelled', payGroupId: 'G3', scope: '' });
    X.append_('payslips', { id: 'S9', runId: 'R2', month: '2026-11', empId: 'A', status: 'draft', net: 100 });
    X.append_('payslips', { id: 'S8', runId: 'R3', month: '2026-11', empId: 'C', status: 'draft', net: 100 });
  });
  const slips = [
    { id: 's1', empId: 'A', net: 9000, paidDays: 30, info: { overtimeHours: 61 } },
    { id: 's2', empId: 'Bb', net: 500, paidDays: 5, info: {} },
    { id: 's3', empId: 'C', net: 4000, paidDays: 31, info: {} },
    { id: 's4', empId: 'D', net: 4000, paidDays: 30, info: {} },
    { id: 's5', empId: 'E', net: 0, paidDays: 0, info: {} } ];
  const adjs = [{ empId: 'A', code: 'bonus', amount: 500, status: '' }, { empId: 'A', code: 'bonus', amount: 500, status: '' }, { empId: 'C', code: 'bonus', amount: 500, status: 'deleted' }, { empId: 'C', code: 'bonus', amount: 500, status: '' }];
  const prev = { A: { days: 30, lines: { 'e:basic': 8000, 'e:housing': 2000 } }, D: { days: 15, lines: { 'e:basic': 2000, 'e:housing': 500 } } };
  const pRows = [{ empId: 'A', basic: 9000, housing: 2250 }, { empId: 'D', basic: 5000, housing: 1250 }];
  const who = id => ({ empId: id, name: (emps[id] || {}).name || '', empNo: (emps[id] || {}).empNo || '' });
  const fl = direct(() => X.prepFlags_({ id: 'R1', month: '2026-11', scope: '' }, slips, emps, adjs, pRows, id => prev[id] || null, who, '2026-11-01'));
  const has = (code, id) => fl.some(f => f.code === code && f.empId === id);
  ok(has('no_iban', 'Bb') && !has('no_iban', 'A'), 'an invalid IBAN is flagged, a valid one is not', fl);
  ok(has('no_id', 'C') && !has('no_id', 'D'), 'a missing national ID is flagged');
  ok(has('paid_after_exit', 'Bb'), 'paid days after a last working day before the month');
  ok(has('days_over', 'C') && !has('days_over', 'A'), 'more than 30 paid days');
  ok(has('high_overtime', 'A'), 'more than 60 overtime hours in the month');
  ok(has('shared_iban', 'C') && has('shared_iban', 'D') && fl.find(f => f.code === 'shared_iban').detail === '1234 x2', 'one IBAN on two people: both flagged, last 4 only');
  ok(has('paid_twice', 'A') && fl.find(f => f.code === 'paid_twice').detail === 'PR-2' && !has('paid_twice', 'C'), 'a payslip in another live run of the month (a cancelled run does not count)');
  ok(fl.filter(f => f.code === 'dup_adjustment').length === 1 && has('dup_adjustment', 'A') && !has('dup_adjustment', 'C'), 'the same adjustment twice is flagged once; a deleted copy does not count');
  ok(has('gosi_update', 'A') && fl.find(f => f.code === 'gosi_update').detail === '10000 > 11250' && !has('gosi_update', 'D'), 'basic + housing changed against a full previous month: update GOSI first');
  ok(!fl.some(f => f.empId === 'E'), 'a zero payslip is not checked');
  ok(!JSON.stringify(fl).includes('SA4420000001234567891234'), 'no full IBAN in any flag');
  const pj = fs.readFileSync(__dirname + '/../js/payroll.js', 'utf8');
  ['no_iban', 'no_id', 'paid_after_exit', 'days_over', 'high_overtime', 'shared_iban', 'paid_twice', 'dup_adjustment', 'gosi_update'].forEach(c =>
    ok((pj.match(new RegExp('pf_' + c + ':', 'g')) || []).length === 2, 'flag ' + c + ' has an Arabic and an English label'));
}

console.log('\n' + passed + ' passed, ' + failed + ' failed');
process.exit(failed ? 1 : 0);
