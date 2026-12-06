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

const read = f => fs.readFileSync(__dirname + '/../' + f, 'utf8');
const html = read('index.html'), payJs = read('js/payroll.js'), reqJs = read('js/requests.js');
const twice = (src, k) => (src.match(new RegExp('[ {,]' + k + ":'", 'g')) || []).length === 2;
const fnSrc = (src, name) => { const i = src.indexOf('function ' + name + '('); return src.slice(i, src.indexOf('\n}\n', i) + 2); };

console.log('2. A refused punch opens the correction form filled in');
{
  const T = { rfPreWhy: 'Punch refused', rfPreEdge: '{d} m past the zone edge', rcDist: 'Distance', rcAcc: 'Accuracy', m: 'm' };
  const f = new Function('t', 'errText', fnSrc(html, 'rfPrefill') + '; return rfPrefill;')(k => T[k], e => 'outside: ' + e);
  const p = f('out', 'outside_zone', { distance: 180.4, accuracy: 22.6 }, 150);
  ok(p.type === 'correction' && p.punchType === 'out' && /^\d{4}-\d{2}-\d{2}$/.test(p.date) && /^\d{2}:\d{2}$/.test(p.time), 'type, in/out, Riyadh date and time', p);
  ok(/Distance 180 m \(30 m past the zone edge\)/.test(p.reason) && /Accuracy ±23 m/.test(p.reason), 'the reason quotes the distance past the edge and the accuracy', p.reason);
  ok(f('in', 'no_location', null, null).punchType === 'in' && f('in', 'x', { distance: 1e9, accuracy: 1e9 }, 1).reason.length <= 300, 'no reading, or a huge one, still gives a valid form');
  ok(/window\.REQ_PREFILL = rfPrefill\(type, err, res, radius\); goArea\('requests', 'new', 'correction'\)/.test(html), 'the receipt button hands the reading over');
  ok(/var pre = window\.REQ_PREFILL; if \(pre && pre\.type === type\) \{ window\.REQ_PREFILL = null;/.test(reqJs), 'the form uses it once, only for its own type');
  ['rfPreWhy', 'rfPreEdge'].forEach(k => ok(twice(html, k), k + ' in both languages'));
}

console.log('3. Open Qiwa / GOSI reconciliation shown in payroll step 8');
{
  direct(() => {
    X.append_('salaryRecon', { id: 'RC1', ref: 'REC-2026-00001', month: '2026-11', source: 'gosi', mismatchesJson: JSON.stringify([{ empId: 'A' }, { empId: 'C' }]), status: 'open' });
    X.append_('salaryRecon', { id: 'RC2', ref: 'REC-2026-00002', month: '2026-11', source: 'qiwa', mismatchesJson: '[]', status: 'closed' });
    X.append_('salaryRecon', { id: 'RC3', ref: 'REC-2026-00003', month: '2026-10', source: 'qiwa', mismatchesJson: '[]', status: 'open' });
  });
  const rc = direct(() => X.prepRecon_('2026-11'));
  ok(rc.length === 1 && rc[0].ref === 'REC-2026-00001' && rc[0].source === 'gosi' && rc[0].count === 2, 'only the open reconciliations of the run month, with the number of people', rc);
  ok(direct(() => X.reconBlocks_('2026-11')) === true, 'the same one still blocks approval');
  ok(/recon: prepRecon_\(run\.month\)/.test(read('backend/Payroll.gs')), 'step 8 carries them');
  ok(/data-go-recon/.test(payJs) && /goArea\('pay', 'compliance'\)/.test(payJs), 'the wizard links to the reconciliation page');
  ['pzQiwaRecon', 'pzReconGo'].forEach(k => ok(twice(payJs, k), k + ' in both languages'));
}

console.log('4. The leave balance explains itself');
{
  const f = new Function('t', 'num1', 'fmtDate', fnSrc(reqJs, 'balanceWhy') + '; return balanceWhy;')(k => '[' + k + ']', n => String(Math.round(n * 10) / 10), d => d);
  const h = f({ opening: 5, accrued: 10.5, used: 3, pending: 2, balance: 12.5, available: 10.5, since: '2026-01-01', perYear: 21 });
  const nums = [...h.matchAll(/class="num">([^<]*)</g)].map(m => m[1]);
  ok(nums.join('|') === '5|+ 10.5|− 3|= 12.5|− 2|= 10.5', 'opening + earned − taken = balance, − pending = available', nums);
  ok(h.indexOf('<details') === 0 && /\[lvWhyRule\]/.test(h) && /\[lvWhyAccrued\]/.test(h), 'folded under a question, with the rule');
  ok(/balanceWhy\(a\) \+/.test(reqJs), 'the balance card shows it');
  ['lvWhy', 'lvWhyOpening', 'lvWhyAccrued', 'lvWhyBalance', 'lvWhyAvail', 'lvWhyRule'].forEach(k => ok(twice(reqJs, k), k + ' in both languages'));
  ok(/Article 109/.test(reqJs) && /المادة 109/.test(reqJs), 'the rule names Article 109 in both languages');
}

console.log('5. Ten seconds to undo a request withdrawal');
{
  const mk = () => { let iv = null, listeners = {}, removed = 0; const btn = {}, num = { textContent: '' };
    const el = { setAttribute() {}, remove() { removed++; }, querySelector: s => s === 'button' ? btn : num, set innerHTML(v) { this._h = v; }, get innerHTML() { return this._h; } };
    const env = { document: { createElement: () => el, body: { appendChild() {} } }, window: { addEventListener: (k, f) => { listeners[k] = f; }, removeEventListener: (k) => { delete listeners[k]; } },
      setInterval: f => { iv = f; return 1; }, clearInterval: () => { iv = null; }, t: k => k, esc: s => s };
    const u = new Function('document', 'window', 'setInterval', 'clearInterval', 't', 'esc', fnSrc(html, 'undoToast') + '; return undoToast;')(env.document, env.window, env.setInterval, env.clearInterval, env.t, env.esc);
    return { u, btn, num, el, tick: () => iv && iv(), live: () => !!iv, listeners, removed: () => removed }; };
  let m = mk(), sent = 0, undone = 0;
  m.u('Withdrawing in', 10, () => sent++, () => undone++);
  for (let i = 0; i < 9; i++) m.tick();
  ok(sent === 0 && m.num.textContent === 1 && /<b class="num">10<\/b>/.test(m.el._h), 'nothing is sent during the countdown, which is shown', m.num.textContent);
  m.tick(); m.tick();
  ok(sent === 1 && undone === 0 && !m.live() && m.removed() === 1, 'sent exactly once when the time is up');
  m = mk(); sent = 0; undone = 0; m.u('x', 10, () => sent++, () => undone++); m.tick(); m.btn.onclick(); m.tick();
  ok(sent === 0 && undone === 1 && !m.live(), 'Undo cancels: nothing is sent');
  m = mk(); sent = 0; m.u('x', 10, () => sent++); m.listeners.pagehide();
  ok(sent === 1 && !m.listeners.pagehide, 'leaving the page sends it at once (no lost withdrawal)');
  ok(/undoToast\(t\('rqWithdrawing'\), 10, send,/.test(reqJs) && /if \(!b\.dataset\.sure\)/.test(reqJs), 'withdrawing a request: two taps, then the 10-second undo');
  ok(twice(reqJs, 'rqWithdrawing') && twice(html, 'undo'), 'labels in both languages');
}

console.log('6. A payroll run has its own address');
{
  const S = { tab: 'pay', sub: { pay: 'runs' } }, reps = [];
  const env = new Function('S', 'history', fnSrc(payJs, 'runFromLink') + fnSrc(payJs, 'runHash') + '; return { runFromLink, runHash };')(S, { state: null, replaceState: (st, t, h) => reps.push(h) });
  S.deepHash = '#pay/runs/P7a9X2'; ok(env.runFromLink() === 'P7a9X2' && S.deepHash === '', 'opening #pay/runs/<id> opens that run, once');
  ok(env.runFromLink() === '', 'the link is used only once (later visits start at the list)');
  S.deepHash = '#people/runs/P7a9X2'; ok(env.runFromLink() === '', 'an id under another page is ignored');
  S.deepHash = '#pay/runs/x"><img'; ok(env.runFromLink() === '', 'anything that is not a run id is ignored');
  env.runHash('P7a9X2'); env.runHash('');
  ok(reps[0] === '#pay/runs/P7a9X2' && reps[1] === '#pay/runs', 'opening a run writes its address; going back to the list removes it', reps);
  ok(/if \(!S\.prRun\) S\.prRun = runFromLink\(\) \|\| null;\n  runHash\(S\.prRun \|\| ''\);/.test(payJs), 'the payroll page reads and writes the address');
  ok(/S\.deepHash = location\.hash;/.test(fnSrc(html, 'areaFromHash')), 'the address the app opened with is kept for the module');
}

console.log('7. The screen Excel says it is a copy, not a report');
{
  ok(/v2Excel:'Copy of this screen \(Excel\)'/.test(html) && /v2Excel:'نسخة من هذه الشاشة \(Excel\)'/.test(html), 'button label in both languages');
  ok(twice(html, 'v2XlCopy') && twice(html, 'v2XlKind'), 'the copy notice exists in both languages');
  const ev = fnSrc(html, 'exportView');
  ok(/\[t\('v2XlKind'\), t\('v2XlCopy'\)\]/.test(ev) && /footnote: t\('v2XlCopy'\)/.test(ev), 'the file itself carries the notice (info sheet and footnote)');
}

console.log('8. No English left in the Arabic interface');
{
  // Latin words allowed inside Arabic strings: brands, products, file types, codes and units
  const ALLOW = new Set(('Excel ID Face Microsoft CSV Google Safari PNG JPG https WA WebP Org PDF Drive Power BI Chrome Apps Script API ' +
    'Ctrl eNPS Webhooks Wi Fi Mac GPS Meta PHONE TOKEN TEMPLATE JSON HH MM Alt Delete SA SHA RPT A xlsx Odoo LTIFR TRIR Outlook ' +
    'Windows Anthropic ANTHROPIC KEY Enter Esc LinkedIn Mail.Send X-HRIS-Signature sha HMAC Android iPhone iOS Qiwa GOSI WPS Mudad Nafath Absher Muqeem IBAN PIN QR SMS URL Teams WhatsApp').split(' '));
  const files = ['index.html', ...fs.readdirSync(__dirname + '/../js').filter(f => f.endsWith('.js')).map(f => 'js/' + f)];
  let strings = 0; const bad = [];
  for (const f of files) {
    const src = read(f), re = /(?:^|[{,\s])([A-Za-z_$][\w$]*)\s*:\s*'((?:[^'\\\n]|\\.)*)'/g; let m;
    while ((m = re.exec(src))) {
      if (!/[ء-ي]/.test(m[2])) continue; // Arabic letters (an English label may show Arabic-Indic digits)
      strings++;
      const plain = m[2].replace(/\\[nrtu]/g, ' ').replace(/<[^>]*>/g, ' ').replace(/\{[^}]*\}/g, ' ').replace(/&\w+;/g, ' ');
      for (const w of plain.match(/[A-Za-z][A-Za-z.+-]*[A-Za-z]|[A-Za-z]/g) || []) if (!ALLOW.has(w) && !/^[a-z]+[A-Z][A-Za-z]*$/.test(w)) bad.push(f + ' ' + m[1] + ': ' + w);
    }
  }
  ok(strings > 1500, 'the scan reads the Arabic dictionaries (' + strings + ' strings)', strings);
  ok(bad.length === 0, 'no Latin word in an Arabic string outside the allowed list', bad.slice(0, 80));
}

console.log('9. Home task card says when it failed');
{
  const homeJs = read('js/home.js'), src = fnSrc(homeJs, 'tasksInto');
  let onData = null, painted = 0, calls = 0; const btn = {}, box = { innerHTML: '', querySelector: () => btn };
  const run = new Function('apiFresh', 'tasksPaint', 'ph', 'esc', 't', src + '; return tasksInto;')(
    (a, p, f) => { calls++; onData = f; }, () => { painted++; }, () => '', s => s, k => k);
  run(box, false); onData({ ok: false, error: 'network' });
  ok(/hmMiss/.test(box.innerHTML) && /data-retry-tasks/.test(box.innerHTML), 'a failed load shows the message and a retry button', box.innerHTML);
  btn.onclick(); ok(calls === 2, 'retry asks again');
  box.innerHTML = ''; onData({ ok: true, tasks: [] }); onData({ ok: false });
  ok(painted === 1 && box.innerHTML === '', 'a later failure keeps the tasks already shown');
}

console.log('10. Skip link to the page content');
{
  ok(html.includes(`root('<a class="skip-link" href="#main" data-skip>' + t('skipMain')`), 'the shell starts with a skip link');
  ok(html.includes('<main id="main" tabindex="-1">'), 'the content can take focus');
  ok(html.includes("sk.onclick = function(e){ e.preventDefault(); var m = $('#main'); if (m) { m.focus();"), 'it moves focus without changing the address');
  ok(twice(html, 'skipMain'), 'label in both languages');
  ok(html.includes('.skip-link:focus{top:16px'), 'hidden until focused, then shown');
}

console.log('\n' + passed + ' passed, ' + failed + ' failed');
process.exit(failed ? 1 : 0);
