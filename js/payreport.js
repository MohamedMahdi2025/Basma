// Payroll run report (2026-12-06, owner: "once I extract the payroll sheet I need the best report ever seen"). One screen per
// run, from api_payrollReport (Payroll.gs): summary against last month with the variance engine's reasons, totals by
// department, city, cost centre, pay group and Saudi / non-Saudi, every person's lines, GOSI split, loans and bank (IBAN
// masked on screen), the accounting entry from the payroll journal (Journal.gs journalOf_, the one mapping; a draft run
// shows a preview), and the tie-out checks. Print on the company letterhead (doc.js) and Excel (xl.js) in Arabic or English.
// Needs js/payroll.js loaded (the run page opens it) and loads js/journal.js for the account labels.
(function(){
'use strict';

Object.assign(T.ar, {
  rpBtn:'تقرير المسير', rpTitle:'تقرير مسير الرواتب', rpLead:'كل أرقام المسير في مكان واحد: الملخص ومقارنته بالشهر السابق وأسباب الفرق، والتوزيع حسب الإدارة والمدينة ومركز التكلفة ومجموعة الرواتب والجنسية، وتفاصيل كل موظف، والقيد المحاسبي المتوازن.',
  rpSummary:'الملخص', rpBreak:'التوزيع', rpPeople:'الموظفون', rpEntry:'القيد المحاسبي', rpChecks:'الفحوصات', rpLang:'لغة المستند', rpPrint:'طباعة التقرير', rpExcel:'Excel', rpCsv:'قيد أودو CSV',
  rpHead:'عدد الموظفين', rpGross:'إجمالي الاستحقاقات', rpDed:'إجمالي الاستقطاعات', rpNet:'صافي الرواتب', rpCost:'تكلفة صاحب العمل', rpGosiEmp:'تأمينات الموظف', rpGosiEr:'تأمينات الشركة', rpEos:'مخصص نهاية الخدمة', rpMed:'التأمين الطبي',
  rpVs:'مقارنة بشهر {m}', rpNoPrev:'لا يوجد مسير للشهر السابق في هذه المجموعة للمقارنة.', rpThis:'هذا الشهر', rpPrev:'الشهر السابق', rpChange:'الفرق', rpPct:'النسبة', rpCostNote:'تكلفة الشهر السابق بلا تأمين طبي، فتقارن بتكلفة هذا الشهر قبل التأمين الطبي.',
  rpCostMix:'مكونات تكلفة صاحب العمل', rpEarn:'الاستحقاقات', rpDedItems:'الاستقطاعات', rpItem:'البند', rpPeopleN:'الموظفون', rpAmount:'المبلغ', rpOfGross:'من الإجمالي', rpTotal:'الإجمالي',
  rpBridge:'من صافي الشهر السابق إلى صافي هذا الشهر', rpJoiners:'الموظفون الجدد', rpLeavers:'المغادرون', rpStayers:'المستمرون', rpDrivers:'أسباب تغير صافي المستمرين', rpLeaverList:'صرف لهم الشهر السابق ولا يظهرون الآن',
  rpd_pay:'الراتب والبدلات الثابتة', rpd_overtime:'العمل الإضافي', rpd_oneoff:'مكافآت وعمولات ومبالغ لمرة', rpd_absence:'غياب وإجازات بدون أجر وتأخير', rpd_gosi:'التأمينات', rpd_advances:'السلف والقروض', rpd_fines:'الجزاءات', rpd_otherDeductions:'خصومات أخرى', rpd_other:'أخرى وتقريب',
  rpBy:'التوزيع حسب', rpDim_department:'الإدارة', rpDim_city:'المدينة', rpDim_costCenter:'مركز التكلفة', rpDim_payGroup:'مجموعة الرواتب', rpDim_saudi:'الجنسية', rpSaudi:'سعودي', rpNonSaudi:'غير سعودي', rpShare:'الحصة', rpPrevNet:'صافي الشهر السابق',
  rpSearch:'ابحث بالاسم أو الرقم', rpNo:'الرقم', rpName:'الاسم', rpDept:'الإدارة', rpDays:'الأيام', rpAbsent:'غياب', rpOt:'إضافي (س)', rpLoans:'سلف وقروض', rpIban:'الآيبان', rpBank:'البنك', rpFlags:'ملاحظات المقارنة',
  rpDetail:'تفاصيل الموظف', rpLines:'بنود القسيمة', rpGosiBase:'أجر الاشتراك', rpRates:'النسب', rpLate:'دقائق التأخير', rpUnpaid:'أيام بدون أجر', rpSick:'أيام مرضية مخفضة', rpAtt:'فترة الحضور', rpReasons:'أسباب تغير الصافي',
  rpWas:'كان', rpNow:'الآن', rpEffect:'الأثر على الصافي', rpCompany:'على الشركة', rpEmployee:'على الموظف',
  rpPreview:'هذا المسير مسودة: القيد معاينة من القسائم الحالية، ولا يصدر للمحاسبة إلا بعد اعتماد المسير (صفحة قيد الرواتب).', rpDiff:'الفرق', rpEntryNote:'القيد من صفحة قيد الرواتب نفسها وبربط حساباتها. التأمين الطبي فاتورة شركة التأمين فلا يدخل قيد الرواتب.', rpUnmapped:'بنود بلا حساب: أكمل ربط الحسابات في صفحة قيد الرواتب قبل التصدير.',
  rpAllOk:'كل الأرقام متطابقة: البنود تساوي الإجماليات، والصافي يساوي الإجمالي ناقص الاستقطاعات، والقيد متوازن.',
  rpc_lines_mismatch:'بنود القسيمة لا تساوي إجمالياتها', rpc_net_mismatch:'الصافي لا يساوي الإجمالي ناقص الاستقطاعات', rpc_journal_unbalanced:'القيد غير متوازن', rpc_journal_unmapped:'بند بلا حساب في القيد', rpc_journal_unknown_line:'بند غير معروف في قسيمة', rpc_journal_slip_mismatch:'قسيمة لا تطابق صافيها في القيد', rpc_journal_net_differs:'رواتب مستحقة الدفع في القيد لا تساوي صافي المسير', rpc_variance_scope:'المقارنة تشمل مسيرات أخرى',
  rpLevel_error:'خطأ', rpLevel_warn:'تنبيه', rpLevel_info:'ملاحظة', rpDemo:'مسير تجريبي: لا مقارنة ولا قيد محاسبي.',
  rpRun:'المسير', rpMonth:'الشهر', rpStatus:'الحالة', rpGroup:'المجموعة', rpPrepared:'أعده', rpApproved:'اعتمده', rpGeneral:'المجموعة العامة',
  rpPrintNote:'تأمينات الشركة ومخصص نهاية الخدمة والتأمين الطبي لكل مجموعة، والآيبان كاملا، في ملف Excel.', rpsGross:'الإجمالي', rpsDed:'الاستقطاعات', rpsLoans:'السلف', rpsGosiEmp:'تأمينات الموظف', rpsGosiEr:'تأمينات الشركة', rpsEos:'نهاية الخدمة', rpsMed:'الطبي', rpsCost:'التكلفة', rpPrintReg:'طباعة سجل الرواتب (أفقي)', rpPrintRegHint:'سجل الرواتب بكل أعمدته على صفحات A4 أفقية', rpRegFull:'سجل الرواتب التفصيلي', rpRegNote:'الآيبان مخفي في المطبوع، وكاملا في ملف Excel.', rpSlip:'قسيمة الراتب', rpBack:'العودة إلى تقرير المسير', rpOpenDetail:'تفاصيل الموظف في التقرير', rpRowTip:'اضغط الصف لفتح قسيمة الراتب', rpSignPrep:'أعده (الرواتب)', rpSignRev:'راجعه (الموارد البشرية)', rpSignFin:'اعتمده (المالية)', rpRegister:'سجل الرواتب', rpLineDetail:'تفاصيل بنود كل موظف', rpExported:'تم التصدير',
  rpf_joiner:'جديد', rpf_returner:'عاد', rpf_leaver:'غادر', rpf_net_up:'زيادة في الصافي', rpf_net_down:'نقص في الصافي', rpf_deductions_spike:'قفزة في الاستقطاعات', rpf_package_change:'تغير الراتب', rpf_new_line:'بند جديد', rpf_gone_line:'بند توقف', rpf_net_zero:'صافي صفر أو سالب', rpf_one_off:'مبلغ لمرة', rpf_absence:'غياب',
  rpl_basic:'الراتب الأساسي', rpl_housing:'بدل السكن', rpl_transport:'بدل النقل', rpl_allowance:'بدل', rpl_overtime:'العمل الإضافي', rpl_bonus:'مكافأة', rpl_commission:'عمولة', rpl_other_earning:'استحقاق آخر', rpl_reimbursement:'تعويض مصروفات', rpl_per_diem:'بدل انتداب', rpl_arrears:'فروقات سابقة',
  rpl_gosi:'التأمينات الاجتماعية', rpl_fine:'جزاء', rpl_advance:'قسط سلفة', rpl_loan:'قسط قرض', rpl_unpaid_leave:'إجازة بدون أجر', rpl_sick_75:'إجازة مرضية 75%', rpl_sick_unpaid:'إجازة مرضية بدون أجر', rpl_absence:'غياب', rpl_late:'تأخير', rpl_other_deduction:'خصم آخر'
});
Object.assign(T.en, {
  rpBtn:'Run report', rpTitle:'Payroll run report', rpLead:'Every figure of the run in one place: the summary against last month with the reasons, totals by department, city, cost centre, pay group and nationality, each person\'s detail, and the balanced accounting entry.',
  rpSummary:'Summary', rpBreak:'Breakdown', rpPeople:'Employees', rpEntry:'Accounting entry', rpChecks:'Checks', rpLang:'Document language', rpPrint:'Print report', rpExcel:'Excel', rpCsv:'Odoo entry CSV',
  rpHead:'Headcount', rpGross:'Gross earnings', rpDed:'Total deductions', rpNet:'Net pay', rpCost:'Employer cost', rpGosiEmp:'GOSI employee', rpGosiEr:'GOSI company', rpEos:'End-of-service provision', rpMed:'Medical insurance',
  rpVs:'Against {m}', rpNoPrev:'No run last month in this pay group to compare with.', rpThis:'This month', rpPrev:'Last month', rpChange:'Change', rpPct:'%', rpCostNote:'Last month\'s cost has no medical insurance, so it is compared with this month\'s cost before medical.',
  rpCostMix:'Employer cost, by part', rpEarn:'Earnings', rpDedItems:'Deductions', rpItem:'Item', rpPeopleN:'People', rpAmount:'Amount', rpOfGross:'of gross', rpTotal:'Total',
  rpBridge:'From last month\'s net to this month\'s', rpJoiners:'Joiners', rpLeavers:'Leavers', rpStayers:'People paid both months', rpDrivers:'What moved the net of people paid both months', rpLeaverList:'Paid last month, not in this run',
  rpd_pay:'Fixed pay and allowances', rpd_overtime:'Overtime', rpd_oneoff:'Bonuses, commissions, one-offs', rpd_absence:'Absence, unpaid leave, lateness', rpd_gosi:'GOSI', rpd_advances:'Advances and loans', rpd_fines:'Fines', rpd_otherDeductions:'Other deductions', rpd_other:'Other and rounding',
  rpBy:'Breakdown by', rpDim_department:'Department', rpDim_city:'City', rpDim_costCenter:'Cost centre', rpDim_payGroup:'Pay group', rpDim_saudi:'Nationality', rpSaudi:'Saudi', rpNonSaudi:'Non-Saudi', rpShare:'Share', rpPrevNet:'Last month net',
  rpSearch:'Search name or number', rpNo:'No.', rpName:'Name', rpDept:'Department', rpDays:'Days', rpAbsent:'Absent', rpOt:'OT (h)', rpLoans:'Advances and loans', rpIban:'IBAN', rpBank:'Bank', rpFlags:'Comparison notes',
  rpDetail:'Employee detail', rpLines:'Payslip lines', rpGosiBase:'Contribution wage', rpRates:'Rates', rpLate:'Minutes late', rpUnpaid:'Unpaid days', rpSick:'Reduced sick days', rpAtt:'Attendance window', rpReasons:'Why the net changed',
  rpWas:'Was', rpNow:'Now', rpEffect:'Effect on net', rpCompany:'Company', rpEmployee:'Employee',
  rpPreview:'This run is a draft: the entry is a preview from the current payslips; it goes to accounting only after the run is approved (Payroll journal page).', rpDiff:'Difference', rpEntryNote:'The entry comes from the Payroll journal page itself, with its account mapping. Medical insurance is the insurer\'s invoice and is not part of the payroll entry.', rpUnmapped:'Lines without an account: complete the mapping on the Payroll journal page before exporting.',
  rpAllOk:'Every figure ties: lines equal the totals, net equals gross less deductions, and the entry balances.',
  rpc_lines_mismatch:'Payslip lines do not equal its totals', rpc_net_mismatch:'Net is not gross less deductions', rpc_journal_unbalanced:'The entry is not balanced', rpc_journal_unmapped:'An entry line has no account', rpc_journal_unknown_line:'Unknown payslip line', rpc_journal_slip_mismatch:'A payslip does not match its net in the entry', rpc_journal_net_differs:'Salaries payable in the entry differ from the run net', rpc_variance_scope:'The comparison includes other runs',
  rpLevel_error:'Error', rpLevel_warn:'Warning', rpLevel_info:'Note', rpDemo:'Demo run: no comparison and no accounting entry.',
  rpRun:'Run', rpMonth:'Month', rpStatus:'Status', rpGroup:'Pay group', rpPrepared:'Prepared by', rpApproved:'Approved by', rpGeneral:'General group',
  rpPrintNote:'GOSI company share, end-of-service provision and medical insurance per group, and full IBANs, are in the Excel file.', rpsGross:'Gross', rpsDed:'Deductions', rpsLoans:'Loans', rpsGosiEmp:'GOSI emp.', rpsGosiEr:'GOSI co.', rpsEos:'EOS', rpsMed:'Medical', rpsCost:'Cost', rpPrintReg:'Print register (landscape)', rpPrintRegHint:'The payroll register with all its columns, on A4 landscape pages', rpRegFull:'Detailed payroll register', rpRegNote:'IBANs are masked in print; the full IBAN is in the Excel file.', rpSlip:'Payslip', rpBack:'Back to the run report', rpOpenDetail:'Employee detail in the report', rpRowTip:'Tap a row to open the payslip', rpSignPrep:'Prepared by (payroll)', rpSignRev:'Reviewed by (HR)', rpSignFin:'Approved by (finance)', rpRegister:'Payroll register', rpLineDetail:'Each employee\'s lines', rpExported:'Exported',
  rpf_joiner:'Joiner', rpf_returner:'Returner', rpf_leaver:'Leaver', rpf_net_up:'Net up', rpf_net_down:'Net down', rpf_deductions_spike:'Deductions spike', rpf_package_change:'Package change', rpf_new_line:'New item', rpf_gone_line:'Item stopped', rpf_net_zero:'Net zero or negative', rpf_one_off:'One-off', rpf_absence:'Absence',
  rpl_basic:'Basic salary', rpl_housing:'Housing allowance', rpl_transport:'Transport allowance', rpl_allowance:'Allowance', rpl_overtime:'Overtime', rpl_bonus:'Bonus', rpl_commission:'Commission', rpl_other_earning:'Other earning', rpl_reimbursement:'Expense reimbursement', rpl_per_diem:'Travel per diem', rpl_arrears:'Arrears',
  rpl_gosi:'GOSI', rpl_fine:'Fine', rpl_advance:'Advance instalment', rpl_loan:'Loan instalment', rpl_unpaid_leave:'Unpaid leave', rpl_sick_75:'Sick leave 75%', rpl_sick_unpaid:'Sick leave unpaid', rpl_absence:'Absence', rpl_late:'Lateness', rpl_other_deduction:'Other deduction'
});

var DIMS = ['department', 'city', 'costCenter', 'payGroup', 'saudi'];
var DRIVERS = ['pay', 'overtime', 'oneoff', 'absence', 'gosi', 'advances', 'fines', 'otherDeductions', 'other'];
// the payroll screens' pay order (js/payroll.js PAY_ORDER; tests/payorder.js keeps those lists in step)
var ORDER = { e: ['basic', 'housing', 'transport', 'allowance', 'other_allowance', 'arrears', 'overtime', 'commission', 'incentive', 'bonus', 'per_diem', 'reimbursement', 'other_earning'],
  d: ['gosi', 'fine', 'advance', 'loan', 'unpaid_leave', 'sick_75', 'sick_unpaid', 'absence', 'late', 'join', 'other_deduction'] };
function rank(kind, code){ var d = kind === 'deduction', i = ORDER[d ? 'd' : 'e'].indexOf(code); return (d ? 1000 : 0) + (i < 0 ? 500 : i * 10); }

var css = '.rp{display:grid;gap:16px;min-width:0}.rp-bar{display:flex;flex-wrap:wrap;gap:8px;align-items:center}.rp-bar select{width:auto;min-width:120px}' +
  '.rp-meta{margin:0;color:var(--ink-2);font-size:13px;line-height:1.6}.rp-card{background:var(--card);border:1px solid var(--line);border-radius:16px;padding:16px;min-width:0}' +
  '.rp-card h4{margin:0 0 8px;font-size:16px;font-weight:600;display:flex;align-items:center;gap:8px}.rp-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:16px}' +
  '.rp-tiles{display:grid;grid-template-columns:repeat(5,minmax(0,1fr));gap:8px}.rp-tiles.sub{grid-template-columns:repeat(4,minmax(0,1fr))}' +
  '.rp-t{border:1px solid var(--line);border-radius:12px;padding:12px;background:var(--card);min-width:0}.rp-t span{display:block;font-size:12px;color:var(--ink-2)}.rp-t b{display:block;font-size:20px;font-weight:700;color:var(--ink);margin-top:4px}' +
  '.rp-t small{display:block;font-size:12px;color:var(--ink-2);margin-top:4px}.rp-up{color:var(--ok)}.rp-dn{color:var(--bad)}' +
  '.rp .tbl td.n,.rp .tbl th.n{text-align:end;white-space:nowrap}.rp .tbl tr.rp-click{cursor:pointer}.rp .tbl tr.rp-click:hover td{background:var(--q-tray,var(--line-2))}.rp .tbl tr.rp-click:focus-visible{outline:2px solid var(--brand);outline-offset:-2px}' +
  '.rp-chk{display:flex;gap:8px;align-items:flex-start;padding:8px 0;border-top:1px solid var(--line-2);font-size:14px}.rp-chk:first-child{border-top:0}' +
  '.rp-fl{display:inline-block;font-size:12px;padding:2px 8px;border-radius:999px;background:var(--q-tray,var(--line-2));color:var(--ink);margin:2px}' +
  '@media (max-width:900px){.rp-tiles,.rp-tiles.sub{grid-template-columns:repeat(2,minmax(0,1fr))}.rp-grid{grid-template-columns:1fr}}';
var st = document.createElement('style'); st.textContent = css; document.head.appendChild(st);
if (typeof themeLast === 'function') themeLast();

// ---------------- helpers ----------------
function tl(k, lang){ var v = (T[lang] || {})[k]; return v === undefined ? t(k) : v; }
function n2(n){ return acctFmt(n); }
function num(n){ return '<span class="num">' + n2(n) + '</span>'; }
function pctTxt(p){ return p === null || p === undefined ? '-' : (p > 0 ? '+' : '') + (Math.round(p * 10) / 10).toFixed(1) + '%'; }
function delta(c, goodUp){ if (!c) return '-'; var d = c.diff || 0, cls = !d ? '' : (d > 0) === goodUp ? 'rp-up' : 'rp-dn'; return '<span class="num ' + cls + '">' + (d > 0 ? '+' : '') + n2(d) + '</span>'; }
function monthName(m, lang){ return m ? new Date(Date.UTC(+m.slice(0, 4), +m.slice(5, 7) - 1, 15)).toLocaleDateString((lang || S.lang) === 'en' ? 'en-GB' : LOCALE(), { month: 'long', year: 'numeric', timeZone: 'UTC' }) : ''; }
function mask(v){ v = String(v || ''); return v ? '•••• ' + v.slice(-4) : '-'; }
function lineName(l, lang){
  var base = tl('rpl_' + l.code, lang); if (base === 'rpl_' + l.code) base = l.code;
  if (l.code === 'allowance') return /^(بدل|allowance)/i.test(l.label) ? l.label : base + ' ' + l.label;
  return l.label && !l.ref && l.code !== 'basic' && l.code !== 'gosi' && l.code !== 'overtime' ? base + ' - ' + l.label : base;
}
function itemName(it, lang){ return lineName({ code: it.code, label: it.label, ref: '' }, lang); }
function keyName(key, lang){ var p = String(key).split(':'); return lineName({ code: p[1] || '', label: p.slice(2).join(':'), ref: '' }, lang); }
function dimVal(dim, v, lang){ if (dim === 'saudi') return tl(v === 'saudi' ? 'rpSaudi' : 'rpNonSaudi', lang); if (dim === 'payGroup' && v === 'عام') return tl('rpGeneral', lang); return v; }
function flagName(f, lang){ var p = String(f).split(':'), s = tl('rpf_' + p[0], lang); return p[1] ? s + ': ' + keyName(p.slice(1).join(':'), lang) : s; }
function checkText(c, lang){
  var s = tl('rpc_' + c.code, lang);
  if (s === 'rpc_' + c.code) { var w = c.code.replace(/^slip_/, ''); s = tl('pw_' + w, lang); if (s === 'pw_' + w) s = w; }
  var extra = [];
  if (c.count) extra.push(c.count); if (c.name) extra.push(c.name); if (c.ref) extra.push(c.ref); if (c.key) extra.push(tl('gl_' + c.key, lang).indexOf('gl_') === 0 ? c.key : tl('gl_' + c.key, lang)); if (c.line) extra.push(c.line);
  if (c.debit !== undefined) extra.push(n2(c.debit) + ' / ' + n2(c.credit));
  return s + (extra.length ? ': ' + extra.join(' · ') : '');
}
function glName(l, lang){ var k = l.labelKey || l.key, b = k.indexOf('allowance:') === 0 ? k.slice(10) : tl('gl_' + k, lang); return b + (l.dept ? ' - ' + l.dept : ''); }
function ordered(ls){ return ls.slice().sort(function(a, b){ return rank(a.kind, a.code) - rank(b.kind, b.code) || String(a.label).localeCompare(String(b.label)); }); }
function tbl(head, rows, foot){
  return '<div class="tblwrap"><table class="tbl"><thead><tr>' + head.map(function(h){ return '<th' + (h.n ? ' class="n"' : '') + '>' + h.t + '</th>'; }).join('') + '</tr></thead><tbody>' + rows.join('') + '</tbody>' +
    (foot ? '<tfoot><tr>' + foot.map(function(c){ return '<td' + (c.n ? ' class="n"' : '') + '>' + c.t + '</td>'; }).join('') + '</tr></tfoot>' : '') + '</table></div>';
}
function td(v, n){ return '<td' + (n ? ' class="n"' : '') + '>' + v + '</td>'; }

// ---------------- the screen ----------------
function open(run){
  var d = drawer('<h3>' + t('rpTitle') + ' · ' + esc(monthName(run.month)) + '</h3><p class="hr-hint">' + t('rpLead') + '</p><div id="rpB"><span class="sk" style="width:40%"></span><span class="sk"></span><span class="sk" style="width:70%"></span></div>', { wide: true });
  var el = $('#rpB', d);
  Promise.all([loadScript('js/journal.js').catch(function(){}), api('payrollReport', { id: run.id }, true)]).then(function(rs){
    var r = rs[1];
    if (!el.isConnected) return;
    if (!r || !r.ok) { el.innerHTML = '<p class="hr-bad" role="alert">' + esc(errText(r && r.error)) + '</p>'; return; }
    render(el, r);
  });
}
function render(el, r){
  var tab = S.rpTab || 'summary', lang = S.rpLang || S.lang, run = r.run;
  var tabs = [['summary', 'chart-pie-slice', 'rpSummary'], ['break', 'buildings', 'rpBreak'], ['people', 'users-three', 'rpPeople'], ['entry', 'notebook', 'rpEntry'], ['checks', 'list-checks', 'rpChecks']];
  var errs = r.checks.filter(function(c){ return c.level === 'error'; }).length;
  el.innerHTML = '<div class="rp"><p class="rp-meta"><bdi>' + esc(run.ref) + '</bdi> · ' + esc(t('pr_' + run.status)) + (run.payGroupName ? ' · ' + esc(S.lang === 'en' && run.payGroupNameEn ? run.payGroupNameEn : run.payGroupName) : '') +
      (run.preparedByName ? ' · ' + t('rpPrepared') + ' ' + esc(run.preparedByName) : '') + (run.approvedByName ? ' · ' + t('rpApproved') + ' ' + esc(run.approvedByName) : '') + '</p>' +
    '<div class="rp-bar"><label class="sr-only" for="rpLangSel">' + t('rpLang') + '</label><select id="rpLangSel" aria-label="' + t('rpLang') + '"><option value="ar"' + (lang === 'ar' ? ' selected' : '') + '>العربية</option><option value="en"' + (lang === 'en' ? ' selected' : '') + '>English</option></select>' +
      '<button type="button" class="btn btn-line btn-sm" id="rpPr">' + ph('printer') + t('rpPrint') + '</button><button type="button" class="btn btn-line btn-sm" id="rpPrL" title="' + t('rpPrintRegHint') + '">' + ph('rows') + t('rpPrintReg') + '</button><button type="button" class="btn btn-line btn-sm" id="rpXl">' + ph('microsoft-excel-logo') + t('rpExcel') + '</button>' +
      (r.journal ? '<button type="button" class="btn btn-line btn-sm" id="rpCsv"' + (r.journal.problems.length || r.journalPreview ? ' disabled' : '') + '>' + ph('file-csv') + t('rpCsv') + '</button>' : '') + '</div>' +
    (r.demo ? '<p class="notice">' + t('rpDemo') + '</p>' : '') +
    '<div class="op-tabs" role="tablist">' + tabs.map(function(x){ return '<button type="button" role="tab" data-rt="' + x[0] + '" aria-selected="' + (tab === x[0]) + '">' + ph(x[1]) + t(x[2]) + (x[0] === 'checks' && errs ? ' <span class="chip absent">' + errs + '</span>' : '') + '</button>'; }).join('') + '</div><div id="rpT"></div></div>';
  $$('[data-rt]', el).forEach(function(b){ b.onclick = function(){ S.rpTab = b.dataset.rt; render(el, r); }; });
  $('#rpLangSel', el).onchange = function(){ S.rpLang = this.value; };
  $('#rpPr', el).onclick = function(){ printReport(r, S.rpLang || S.lang); };
  $('#rpPrL', el).onclick = function(){ printRegister(r, S.rpLang || S.lang); };
  $('#rpXl', el).onclick = function(){ excel(r, S.rpLang || S.lang); };
  if ($('#rpCsv', el)) $('#rpCsv', el).onclick = function(){ odooCsv(r.journal, S.rpLang || S.lang); };
  var box = $('#rpT', el);
  if (tab === 'break') return breakdown(box, r);
  if (tab === 'people') return people(box, r);
  if (tab === 'entry') return entry(box, r);
  if (tab === 'checks') return checks(box, r);
  summary(box, r);
}
function tile(label, val, sub){ return '<div class="rp-t"><span>' + label + '</span><b>' + val + '</b>' + (sub ? '<small>' + sub + '</small>' : '') + '</div>'; }
function compareRows(r, lang){
  var c = r.compare, T0 = r.totals, rows = [['rpHead', T0.headcount, c.prev.headcount, c.headcount, true, 1], ['rpGross', T0.gross, c.prev.gross, c.gross, true], ['rpDed', T0.deductions, c.prev.deductions, c.deductions, false],
    ['rpNet', T0.net, c.prev.net, c.net, true], ['rpGosiEr', T0.gosiEmployer, c.prev.gosiEmployer, c.gosiEmployer, false], ['rpCost', r.costNoMedical, c.prev.cost, c.cost, false]];
  return rows.map(function(x){ return { label: tl(x[0], lang), now: x[1], was: x[2], diff: x[3].diff, pct: x[3].pct, int: !!x[5], goodUp: x[4] }; });
}
function summary(box, r){
  var T0 = r.totals, c = r.compare, v = r.variance;
  var sub = function(ch, goodUp){ return c.has ? delta(ch, goodUp) + ' · ' + pctTxt(ch.pct) : ''; };
  var h = '<div class="rp-tiles">' + tile(t('rpHead'), '<span class="num">' + T0.headcount + '</span>', c.has ? '<span class="num">' + (c.headcount.diff > 0 ? '+' : '') + c.headcount.diff + '</span>' : '') + tile(t('rpGross'), num(T0.gross), sub(c.gross, true)) +
    tile(t('rpDed'), num(T0.deductions), sub(c.deductions, false)) + tile(t('rpNet'), num(T0.net), sub(c.net, true)) + tile(t('rpCost'), num(T0.cost), sub(c.cost, false)) + '</div>' +
    '<div class="rp-tiles sub">' + tile(t('rpGosiEmp'), num(T0.gosiEmployee)) + tile(t('rpGosiEr'), num(T0.gosiEmployer)) + tile(t('rpEos'), num(T0.eos)) + tile(t('rpMed'), num(T0.medical)) + '</div>';
  h += '<div class="rp-card"><h4>' + ph('scales') + t('rpVs').replace('{m}', esc(monthName(c.month))) + '</h4>' + (c.has ? tbl([{ t: '' }, { t: t('rpThis'), n: 1 }, { t: t('rpPrev'), n: 1 }, { t: t('rpChange'), n: 1 }, { t: t('rpPct'), n: 1 }],
    compareRows(r, S.lang).map(function(x){ return '<tr>' + td(esc(x.label)) + td(x.int ? x.now : num(x.now), 1) + td(x.int ? x.was : num(x.was), 1) + td(x.int ? (x.diff > 0 ? '+' : '') + x.diff : delta({ diff: x.diff }, x.goodUp), 1) + td(pctTxt(x.pct), 1) + '</tr>'; })) + '<p class="hr-hint">' + t('rpCostNote') + '</p>' : '<p class="hr-hint">' + t('rpNoPrev') + '</p>') + '</div>';
  if (v && c.has) {
    var b = v.bridge;
    h += '<div class="rp-grid"><div class="rp-card"><h4>' + ph('chart-bar') + t('rpBridge') + '</h4>' + tbl([{ t: '' }, { t: t('rpAmount'), n: 1 }], [
      '<tr>' + td(t('rpPrev')) + td(num(b.from), 1) + '</tr>', '<tr>' + td(t('rpJoiners')) + td(delta({ diff: b.joiners }, true), 1) + '</tr>', '<tr>' + td(t('rpLeavers')) + td(delta({ diff: b.leavers }, true), 1) + '</tr>',
      '<tr>' + td(t('rpStayers')) + td(delta({ diff: b.stayers }, true), 1) + '</tr>'], [{ t: t('rpThis') }, { t: n2(b.to), n: 1 }]) +
      (v.leavers.length ? '<p class="hr-hint">' + t('rpLeaverList') + ': ' + v.leavers.map(function(x){ return esc(x.name) + ' <bdi>' + esc(x.empNo) + '</bdi>'; }).join('، ') + '</p>' : '') + '</div>' +
      '<div class="rp-card"><h4>' + ph('list-checks') + t('rpDrivers') + '</h4>' + tbl([{ t: '' }, { t: t('rpEffect'), n: 1 }], DRIVERS.filter(function(k){ return v.drivers[k]; }).map(function(k){ return '<tr>' + td(t('rpd_' + k)) + td(delta({ diff: v.drivers[k] }, true), 1) + '</tr>'; }), [{ t: t('rpTotal') }, { t: n2(b.stayers), n: 1 }]) + '</div></div>';
  }
  h += '<div class="rp-grid">' + itemsCard(r, 'earning') + itemsCard(r, 'deduction') + '</div>';
  h += '<div class="rp-card"><h4>' + ph('buildings') + t('rpCostMix') + '</h4>' + tbl([{ t: '' }, { t: t('rpAmount'), n: 1 }, { t: t('rpShare'), n: 1 }],
    [['rpGross', T0.gross], ['rpGosiEr', T0.gosiEmployer], ['rpEos', T0.eos], ['rpMed', T0.medical]].map(function(x){ return '<tr>' + td(t(x[0])) + td(num(x[1]), 1) + td(T0.cost ? pctTxt(x[1] / T0.cost * 100).replace('+', '') : '-', 1) + '</tr>'; }), [{ t: t('rpCost') }, { t: n2(T0.cost), n: 1 }, { t: '100.0%', n: 1 }]) + '</div>';
  box.innerHTML = h;
}
function itemsOf(r, kind){ return r.items.filter(function(i){ return i.kind === kind; }).sort(function(a, b){ return rank(a.kind, a.code) - rank(b.kind, b.code) || b.amount - a.amount; }); }
function itemsCard(r, kind){
  var list = itemsOf(r, kind), tot = kind === 'earning' ? r.totals.gross : r.totals.deductions;
  return '<div class="rp-card"><h4>' + ph(kind === 'earning' ? 'plus-circle' : 'minus-circle') + t(kind === 'earning' ? 'rpEarn' : 'rpDedItems') + '</h4>' + tbl([{ t: t('rpItem') }, { t: t('rpPeopleN'), n: 1 }, { t: t('rpAmount'), n: 1 }, { t: t('rpOfGross'), n: 1 }],
    list.map(function(i){ return '<tr>' + td(esc(itemName(i))) + td(i.people, 1) + td(num(i.amount), 1) + td(r.totals.gross ? pctTxt(i.amount / r.totals.gross * 100).replace('+', '') : '-', 1) + '</tr>'; }), [{ t: t('rpTotal') }, { t: '' }, { t: n2(tot), n: 1 }, { t: '' }]) + '</div>';
}
function dimTable(r, dim, lang){
  var g = r.groups[dim], T0 = r.totals;
  return { head: [tl('rpDim_' + dim, lang), tl('rpHead', lang), tl('rpGross', lang), tl('rpDed', lang), tl('rpNet', lang), tl('rpGosiEr', lang), tl('rpEos', lang), tl('rpMed', lang), tl('rpCost', lang), tl('rpShare', lang), tl('rpPrevNet', lang), tl('rpChange', lang), tl('rpPct', lang)],
    rows: g.map(function(x){ return [dimVal(dim, x.key, lang), x.headcount, x.gross, x.deductions, x.net, x.gosiEmployer, x.eos, x.medical, x.cost, x.share, x.prevNet, x.netChange.diff, x.netChange.pct]; }),
    foot: [tl('rpTotal', lang), T0.headcount, T0.gross, T0.deductions, T0.net, T0.gosiEmployer, T0.eos, T0.medical, T0.cost, 100, r.compare.prev.net, r.compare.net.diff, r.compare.net.pct] };
}
function breakdown(box, r){
  var dim = S.rpDim || 'department';
  box.innerHTML = '<div class="rp-bar"><label for="rpDimSel">' + t('rpBy') + '</label><select id="rpDimSel">' + DIMS.map(function(k){ return '<option value="' + k + '"' + (k === dim ? ' selected' : '') + '>' + t('rpDim_' + k) + '</option>'; }).join('') + '</select></div><div id="rpDim"></div>';
  $('#rpDimSel', box).onchange = function(){ S.rpDim = this.value; breakdown(box, r); };
  var x = dimTable(r, dim, S.lang), fmtRow = function(row, tag){ return row.map(function(v, i){ var s = i === 0 ? esc(v) : i === 1 ? v : i === 9 ? pctTxt(v).replace('+', '') : i === 12 ? pctTxt(v) : i === 11 ? delta({ diff: v }, true) : num(v); return { t: s, n: i > 0 }; }); };
  $('#rpDim', box).innerHTML = '<div class="rp-card">' + tbl(x.head.map(function(h, i){ return { t: esc(h), n: i > 0 }; }), x.rows.map(function(row){ return '<tr>' + fmtRow(row).map(function(c){ return td(c.t, c.n); }).join('') + '</tr>'; }), fmtRow(x.foot)) + '</div>';
}
function people(box, r){
  var q = S.rpQ || '';
  box.innerHTML = '<div class="rp-bar"><input type="search" id="rpQ" value="' + esc(q) + '" placeholder="' + t('rpSearch') + '" aria-label="' + t('rpSearch') + '"></div><div id="rpPl"></div>';
  var draw = function(){
    var nq = (S.rpQ || '').trim().toLowerCase(), list = r.people.filter(function(p){ return !nq || String(p.name).toLowerCase().indexOf(nq) >= 0 || String(p.nameEn).toLowerCase().indexOf(nq) >= 0 || String(p.empNo).indexOf(nq) >= 0; });
    var s = function(f){ return list.reduce(function(a, p){ return a + Math.round(p[f] * 100); }, 0) / 100; };
    $('#rpPl', box).innerHTML = '<div class="rp-card">' + tbl([{ t: t('rpNo') }, { t: t('rpName') }, { t: t('rpDept') }, { t: t('rpDays'), n: 1 }, { t: t('rpAbsent'), n: 1 }, { t: t('rpOt'), n: 1 }, { t: t('rpGross'), n: 1 }, { t: t('rpDed'), n: 1 }, { t: t('rpLoans'), n: 1 }, { t: t('rpNet'), n: 1 }, { t: t('rpGosiEr'), n: 1 }, { t: t('rpCost'), n: 1 }, { t: t('rpIban') }, { t: t('rpFlags') }, { t: '<span class="sr-only">' + t('rpOpenDetail') + '</span>' }],
      list.map(function(p){ var i = r.people.indexOf(p); return '<tr class="rp-click" tabindex="0" data-pi="' + i + '">' + td('<bdi>' + esc(p.empNo) + '</bdi>') + td('<bdi dir="auto">' + esc(S.lang === 'en' && p.nameEn ? p.nameEn : p.name) + '</bdi>') + td(esc(p.dims.department)) + td(p.paidDays, 1) + td(p.absentDays || '-', 1) + td(p.overtimeHours || '-', 1) +
        td(num(p.gross), 1) + td(num(p.deductions), 1) + td(num(p.loans), 1) + td('<b>' + num(p.net) + '</b>', 1) + td(num(p.gosiEmployer), 1) + td(num(p.cost), 1) + td('<span dir="ltr">' + esc(mask(p.iban)) + '</span>') +
        td(p.flags.slice(0, 3).map(function(f){ return '<span class="rp-fl">' + esc(flagName(f)) + '</span>'; }).join('') + (p.warnings.length ? ' ' + ph('warning') : '')) + td('<button type="button" class="btn btn-line btn-sm" data-pd="' + i + '" aria-label="' + t('rpOpenDetail') + '" title="' + t('rpOpenDetail') + '">' + ph('list-magnifying-glass') + '</button>') + '</tr>'; }),
      [{ t: t('rpTotal') + ' (' + list.length + ')' }, { t: '' }, { t: '' }, { t: '' }, { t: '' }, { t: '' }, { t: n2(s('gross')), n: 1 }, { t: n2(s('deductions')), n: 1 }, { t: n2(s('loans')), n: 1 }, { t: n2(s('net')), n: 1 }, { t: n2(s('gosiEmployer')), n: 1 }, { t: n2(s('cost')), n: 1 }, { t: '' }, { t: '' }, { t: '' }]) + '<p class="hr-hint">' + ph('receipt') + ' ' + t('rpRowTip') + '</p></div>';
    $$('[data-pd]', box).forEach(function(b){ b.onclick = function(e){ e.stopPropagation(); person(r, r.people[+b.dataset.pd]); }; b.onkeydown = function(e){ e.stopPropagation(); }; });
    $$('[data-pi]', box).forEach(function(tr){ var go = function(){ payslip(r, r.people[+tr.dataset.pi]); }; tr.onclick = go; tr.onkeydown = function(e){ if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); go(); } }; });
  };
  $('#rpQ', box).oninput = function(){ S.rpQ = this.value; draw(); };
  draw();
}
// The employee's own payslip for this run, from the payslip page of js/payroll.js (lines, "Why?" per deduction, print).
function payslip(r, p){
  if (!window.Payroll || !Payroll.openSlip) return person(r, p);
  var got = r._slips ? Promise.resolve(r._slips) : api('payrollGet', { id: r.run.id }, true).then(function(x){ if (x && x.ok) r._slips = x; return x; });
  got.then(function(x){
    if (!x || !x.ok) { toast(errText(x && x.error)); return; }
    var s = x.slips.filter(function(z){ return z.id === p.slipId || (!p.slipId && z.empId === p.empId); })[0];
    if (!s) { toast(t('psNotFound')); return; }
    var d = Payroll.openSlip(s, null, { run: x.run }); if (!d) return;
    var body = $('#psBody', d), bar = document.createElement('div');
    bar.className = 'rp-bar'; bar.innerHTML = '<button type="button" class="btn btn-line btn-sm" data-rpback>' + ph(S.lang === 'en' ? 'arrow-left' : 'arrow-right') + t('rpBack') + '</button><button type="button" class="btn btn-line btn-sm" data-rpdetail>' + ph('list-magnifying-glass') + t('rpOpenDetail') + '</button>';
    if (body && body.parentNode) body.parentNode.insertBefore(bar, body);
    $('[data-rpback]', bar).onclick = function(){ d.remove(); };
    $('[data-rpdetail]', bar).onclick = function(){ person(r, p); };
  }, function(){ toast(errText('network')); });
}
function person(r, p){
  var ls = ordered(p.lines), row = function(l){ var extra = l.days ? ' (' + l.days + ' ' + t('rpDays') + ')' : l.hours ? ' (' + l.hours + ' h)' : l.minutes ? ' (' + l.minutes + ' min)' : l.rate ? ' (' + l.rate + '%)' : '';
    return '<tr>' + td(esc(lineName(l)) + '<small class="hr-hint">' + esc(extra) + (l.ref ? ' <bdi>' + esc(l.ref) + '</bdi>' : '') + '</small>') + td(l.kind === 'earning' ? num(l.amount) : '', 1) + td(l.kind === 'deduction' ? num(l.amount) : '', 1) + '</tr>'; };
  var kv = function(a, b){ return '<div class="mf-kv"><span>' + a + '</span><b>' + b + '</b></div>'; };
  var pd = drawer('<h3><bdi dir="auto">' + esc(p.name) + '</bdi> <small dir="ltr">' + esc(p.empNo) + '</small></h3><p class="hr-hint">' + esc([p.title, p.dims.department, p.dims.city, p.dims.costCenter, dimVal('saudi', p.dims.saudi)].filter(Boolean).join(' · ')) + '</p>' +
    '<div class="rp"><div class="rp-bar"><button type="button" class="btn btn-dark btn-sm" data-rpslip>' + ph('receipt') + t('rpSlip') + '</button></div><div class="rp-card"><h4>' + ph('file-text') + t('rpLines') + ' <bdi>' + esc(p.ref) + '</bdi></h4>' + tbl([{ t: t('rpItem') }, { t: t('rpEarn'), n: 1 }, { t: t('rpDedItems'), n: 1 }], ls.map(row), [{ t: t('rpTotal') }, { t: n2(p.gross), n: 1 }, { t: n2(p.deductions), n: 1 }]) +
      '<p><b>' + t('rpNet') + ': ' + num(p.net) + '</b>' + (p.prev ? ' · ' + t('rpPrev') + ' ' + num(p.prev.net) : '') + '</p></div>' +
    '<div class="rp-card">' + kv(t('rpDays'), p.paidDays) + kv(t('rpAbsent'), p.absentDays) + kv(t('rpLate'), p.lateMin) + kv(t('rpOt'), p.overtimeHours) + kv(t('rpUnpaid'), p.unpaidDays) + kv(t('rpSick'), p.sickDays) +
      kv(t('rpAtt'), '<span dir="ltr">' + esc((p.attFrom || '') + ' → ' + (p.attTo || '')) + '</span>') + kv(t('rpLoans'), num(p.loans)) + '</div>' +
    '<div class="rp-card"><h4>' + ph('seal-check') + t('rpl_gosi') + '</h4>' + kv(t('rpGosiBase'), num(p.gosi.base)) + kv(t('rpRates'), '<span dir="ltr">' + p.gosi.empRate + '% / ' + p.gosi.erRate + '%</span>') +
      kv(t('rpEmployee'), num(p.gosiEmployee)) + kv(t('rpCompany'), num(p.gosiEmployer)) + kv(t('rpEos'), num(p.eos)) + kv(t('rpMed'), num(p.medical)) + kv(t('rpCost'), '<b>' + num(p.cost) + '</b>') + '</div>' +
    '<div class="rp-card">' + kv(t('rpBank'), esc(p.bankName || '-')) + kv(t('rpIban'), '<span dir="ltr">' + esc(mask(p.iban)) + '</span>') + '</div>' +
    (p.reasons.length ? '<div class="rp-card"><h4>' + ph('chart-bar') + t('rpReasons') + '</h4>' + tbl([{ t: t('rpItem') }, { t: t('rpWas'), n: 1 }, { t: t('rpNow'), n: 1 }, { t: t('rpEffect'), n: 1 }], p.reasons.map(function(x){ return '<tr>' + td(esc(keyName(x.line))) + td(num(x.from), 1) + td(num(x.to), 1) + td(delta({ diff: x.effect }, true), 1) + '</tr>'; })) + '</div>' : '') +
    (p.flags.length || p.warnings.length ? '<div class="rp-card">' + p.flags.map(function(f){ return '<span class="rp-fl">' + esc(flagName(f)) + '</span>'; }).join('') + p.warnings.map(function(w){ return '<span class="chip late">' + esc(tl('pw_' + w, S.lang)) + '</span>'; }).join(' ') + '</div>' : '') + '</div>', { wide: true });
  var sb = $('[data-rpslip]', pd); if (sb) sb.onclick = function(){ payslip(r, p); };
}
function entry(box, r){
  var j = r.journal;
  if (!j) { box.innerHTML = '<p class="notice">' + t('rpDemo') + '</p>'; return; }
  var diff = Math.round((j.debit - j.credit) * 100) / 100, unm = j.problems.some(function(p){ return p.code === 'unmapped'; });
  box.innerHTML = (r.journalPreview ? '<p class="notice">' + ph('info') + ' ' + t('rpPreview') + '</p>' : '') + (unm ? '<p class="notice">' + ph('warning') + ' ' + t('rpUnmapped') + '</p>' : '') +
    '<div class="rp-tiles sub">' + tile(t('jvDebit'), num(j.debit)) + tile(t('jvCredit'), num(j.credit)) + tile(t('rpDiff'), num(diff)) + tile(j.balanced ? t('jvBalanced') : t('jvUnbalanced'), ph(j.balanced ? 'check-circle' : 'warning-circle', 'fill')) + '</div>' +
    '<p class="rp-meta"><bdi>' + esc(j.journal) + '</bdi> · <span dir="ltr">' + esc(j.date) + '</span> · <bdi>' + esc(j.ref) + '</bdi>' + (r.journalLog ? ' · <bdi>' + esc(r.journalLog.ref) + '</bdi> ' + esc(t('jvs_' + r.journalLog.status)) + (r.journalLog.odooRef ? ' · <bdi>' + esc(r.journalLog.odooRef) + '</bdi>' : '') : '') + '</p>' +
    '<div class="rp-card">' + tbl([{ t: t('jvAccount') }, { t: t('jvLabel') }, { t: t('jvAnalytic') }, { t: t('jvPartner') }, { t: t('jvDebit'), n: 1 }, { t: t('jvCredit'), n: 1 }],
      j.lines.map(function(l){ return '<tr>' + td('<bdi>' + esc(l.account || '?') + '</bdi>') + td(esc(glName(l, S.lang))) + td('<bdi>' + esc(l.analytic) + '</bdi>') + td(esc(l.partner)) + td(l.debit ? num(l.debit) : '', 1) + td(l.credit ? num(l.credit) : '', 1) + '</tr>'; }),
      [{ t: t('jvTotal') }, { t: '' }, { t: '' }, { t: '' }, { t: n2(j.debit), n: 1 }, { t: n2(j.credit), n: 1 }]) + '<p class="hr-hint">' + ph('info') + ' ' + t('rpEntryNote') + '</p></div>';
}
function checks(box, r){
  var lv = { error: 'absent', warn: 'late', info: 'off' };
  box.innerHTML = '<div class="rp-card">' + (r.checks.length ? r.checks.map(function(c){ return '<div class="rp-chk"><span class="chip ' + (lv[c.level] || 'off') + '">' + t('rpLevel_' + c.level) + '</span><span>' + esc(checkText(c, S.lang)) + '</span></div>'; }).join('') : '<p>' + ph('check-circle', 'fill') + ' ' + t('rpAllOk') + '</p>') + '</div>';
}

// ---------------- files ----------------
function fileBase(r){ return 'PAYROLL_REPORT_' + r.run.ref + '_' + r.run.month; }
function odooCsv(j, lang){
  var q = function(v){ v = csvText(String(v == null ? '' : v)); return /[",\n]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v; };
  var an = function(c){ if (!c) return ''; var o = {}; o[c] = 100; return JSON.stringify(o); };
  var rows = [['journal_id', 'date', 'ref', 'line_ids/account_id', 'line_ids/partner_id', 'line_ids/name', 'line_ids/debit', 'line_ids/credit', 'line_ids/analytic_distribution']];
  j.lines.forEach(function(l, i){ rows.push([i ? '' : j.journal, i ? '' : j.date, i ? '' : j.ref, l.account, l.partner, glName(l, lang), l.debit ? l.debit.toFixed(2) : '0.00', l.credit ? l.credit.toFixed(2) : '0.00', an(l.analytic)]); });
  var blob = new Blob(['﻿' + rows.map(function(x){ return x.map(q).join(','); }).join('\r\n')], { type: 'text/csv;charset=utf-8' });
  var a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = 'ODOO_' + j.ref + '_' + j.month + '.csv'; document.body.appendChild(a); a.click(); setTimeout(function(){ URL.revokeObjectURL(a.href); a.remove(); }, 2000);
}
function excel(r, lang){
  var L = function(k){ return tl(k, lang); }, en = lang === 'en', run = r.run;
  loadScript('js/xl.js').then(function(){
    var title = L('rpTitle') + ' · ' + monthName(run.month, lang);
    var sheets = [];
    var cmp = r.compare.has ? compareRows(r, lang) : [];
    sheets.push({ name: L('rpSummary'), title: title, columns: [{ key: 'm', label: '', type: 'text' }, { key: 'now', label: L('rpThis'), type: 'money' }, { key: 'was', label: L('rpPrev'), type: 'money' }, { key: 'diff', label: L('rpChange'), type: 'money' }, { key: 'pct', label: L('rpPct'), type: 'pct' }],
      rows: (cmp.length ? cmp.map(function(x){ return { m: x.label, now: x.now, was: x.was, diff: x.diff, pct: x.pct === null ? '' : x.pct / 100 }; }) : [{ m: L('rpHead'), now: r.totals.headcount }, { m: L('rpGross'), now: r.totals.gross }, { m: L('rpDed'), now: r.totals.deductions }, { m: L('rpNet'), now: r.totals.net }])
        .concat([{ m: L('rpGosiEmp'), now: r.totals.gosiEmployee }, { m: L('rpGosiEr'), now: r.totals.gosiEmployer }, { m: L('rpEos'), now: r.totals.eos }, { m: L('rpMed'), now: r.totals.medical }, { m: L('rpCost'), now: r.totals.cost }]) });
    sheets.push({ name: L('rpEarn') + ' - ' + L('rpDedItems'), title: title, columns: [{ key: 'k', label: '', type: 'text' }, { key: 'i', label: L('rpItem'), type: 'text' }, { key: 'p', label: L('rpPeopleN'), type: 'int' }, { key: 'a', label: L('rpAmount'), type: 'money' }],
      rows: itemsOf(r, 'earning').concat(itemsOf(r, 'deduction')).map(function(i){ return { k: L(i.kind === 'earning' ? 'rpEarn' : 'rpDedItems'), i: itemName(i, lang), p: i.people, a: i.kind === 'earning' ? i.amount : -i.amount }; }) });
    if (r.variance && r.compare.has) sheets.push({ name: L('rpDrivers').slice(0, 28), title: L('rpBridge'), columns: [{ key: 'k', label: '', type: 'text' }, { key: 'a', label: L('rpAmount'), type: 'money' }],
      rows: [{ k: L('rpPrev'), a: r.variance.bridge.from }, { k: L('rpJoiners'), a: r.variance.bridge.joiners }, { k: L('rpLeavers'), a: r.variance.bridge.leavers }].concat(DRIVERS.filter(function(k){ return r.variance.drivers[k]; }).map(function(k){ return { k: L('rpStayers') + ': ' + L('rpd_' + k), a: r.variance.drivers[k] }; }), [{ k: L('rpThis'), a: r.variance.bridge.to }]) });
    DIMS.forEach(function(dim){
      var x = dimTable(r, dim, lang), types = ['text', 'int', 'money', 'money', 'money', 'money', 'money', 'money', 'money', 'pct', 'money', 'money', 'pct'];
      sheets.push({ name: L('rpDim_' + dim), title: L('rpBy') + ' ' + L('rpDim_' + dim), columns: x.head.map(function(h, i){ return { key: 'c' + i, label: h, type: types[i], sum: i > 0 && i < 9 || i === 10 || i === 11 }; }),
        rows: x.rows.map(function(row){ var o = {}; row.forEach(function(v, i){ o['c' + i] = (i === 9 || i === 12) ? (v === null ? '' : v / 100) : v; }); return o; }) });
    });
    // the register: one column per pay item, in pay order, then totals, employer cost and bank
    var its = itemsOf(r, 'earning').concat(itemsOf(r, 'deduction'));
    var cols = [{ key: 'no', label: L('rpNo'), type: 'text' }, { key: 'name', label: L('rpName'), type: 'text' }, { key: 'dept', label: L('rpDim_department'), type: 'text' }, { key: 'cc', label: L('rpDim_costCenter'), type: 'text' }, { key: 'city', label: L('rpDim_city'), type: 'text' },
      { key: 'grp', label: L('rpDim_payGroup'), type: 'text' }, { key: 'nat', label: L('rpDim_saudi'), type: 'text' }, { key: 'days', label: L('rpDays'), type: 'num' }, { key: 'abs', label: L('rpAbsent'), type: 'num' }, { key: 'ot', label: L('rpOt'), type: 'num' }]
      .concat(its.map(function(i){ return { key: 'i:' + i.key, label: itemName(i, lang), type: 'money', sum: true }; }))
      .concat([{ key: 'gross', label: L('rpGross'), type: 'money', sum: true }, { key: 'ded', label: L('rpDed'), type: 'money', sum: true }, { key: 'net', label: L('rpNet'), type: 'money', sum: true }, { key: 'loans', label: L('rpLoans'), type: 'money', sum: true },
        { key: 'gbase', label: L('rpGosiBase'), type: 'money' }, { key: 'ge', label: L('rpGosiEmp'), type: 'money', sum: true }, { key: 'gr', label: L('rpGosiEr'), type: 'money', sum: true }, { key: 'eos', label: L('rpEos'), type: 'money', sum: true }, { key: 'med', label: L('rpMed'), type: 'money', sum: true },
        { key: 'cost', label: L('rpCost'), type: 'money', sum: true }, { key: 'prev', label: L('rpPrevNet'), type: 'money', sum: true }, { key: 'bank', label: L('rpBank'), type: 'text' }, { key: 'iban', label: L('rpIban'), type: 'text' }, { key: 'flags', label: L('rpFlags'), type: 'text', wrap: true }]);
    var keyOf = function(l){ var lb = String(l.label || '').trim(), split = lb && !l.ref && l.code !== 'basic' && l.code !== 'gosi' && l.code !== 'overtime'; return (l.kind === 'deduction' ? 'd:' : 'e:') + l.code + (split ? ':' + lb.replace(/:/g, ' ') : ''); };
    sheets.push({ name: L('rpRegister'), title: L('rpRegister') + ' · ' + monthName(run.month, lang), columns: cols, rows: r.people.map(function(p){
      var o = { no: p.empNo, name: en && p.nameEn ? p.nameEn : p.name, dept: p.dims.department, cc: p.dims.costCenter, city: p.dims.city, grp: dimVal('payGroup', p.dims.payGroup, lang), nat: dimVal('saudi', p.dims.saudi, lang), days: p.paidDays, abs: p.absentDays, ot: p.overtimeHours,
        gross: p.gross, ded: p.deductions, net: p.net, loans: p.loans, gbase: p.gosi.base, ge: p.gosiEmployee, gr: p.gosiEmployer, eos: p.eos, med: p.medical, cost: p.cost, prev: p.prev ? p.prev.net : '', bank: p.bankName, iban: p.iban,
        flags: p.flags.map(function(f){ return flagName(f, lang); }).concat(p.warnings.map(function(w){ return tl('pw_' + w, lang); })).join('، ') };
      p.lines.forEach(function(l){ var k = 'i:' + keyOf(l); o[k] = Math.round(((o[k] || 0) + l.amount) * 100) / 100; });
      return o; }) });
    var detail = []; r.people.forEach(function(p){ ordered(p.lines).forEach(function(l){ detail.push({ no: p.empNo, name: en && p.nameEn ? p.nameEn : p.name, kind: L(l.kind === 'earning' ? 'rpEarn' : 'rpDedItems'), item: lineName(l, lang), qty: l.days || l.hours || l.minutes || l.rate || '', ref: l.ref, e: l.kind === 'earning' ? l.amount : '', d: l.kind === 'deduction' ? l.amount : '' }); }); });
    sheets.push({ name: L('rpLineDetail'), title: L('rpLineDetail'), columns: [{ key: 'no', label: L('rpNo'), type: 'text' }, { key: 'name', label: L('rpName'), type: 'text' }, { key: 'kind', label: '', type: 'text' }, { key: 'item', label: L('rpItem'), type: 'text' }, { key: 'qty', label: L('rpDays') + ' / h / %', type: 'num' }, { key: 'ref', label: L('rpRun'), type: 'text' }, { key: 'e', label: L('rpEarn'), type: 'money', sum: true }, { key: 'd', label: L('rpDedItems'), type: 'money', sum: true }], rows: detail });
    if (r.journal) sheets.push({ name: L('rpEntry'), title: L('rpEntry') + ' · ' + r.journal.ref + (r.journalPreview ? ' (' + L('pr_draft') + ')' : ''), columns: [{ key: 'account', label: L('jvAccount'), type: 'text' }, { key: 'label', label: L('jvLabel'), type: 'text' }, { key: 'analytic', label: L('jvAnalytic'), type: 'text' }, { key: 'partner', label: L('jvPartner'), type: 'text' },
      { key: 'debit', label: L('jvDebit'), type: 'money', sum: true }, { key: 'credit', label: L('jvCredit'), type: 'money', sum: true }], rows: r.journal.lines.map(function(l){ return { account: l.account, label: glName(l, lang), analytic: l.analytic, partner: l.partner, debit: l.debit, credit: l.credit }; }) });
    return XL.download({ fileName: fileBase(r), title: title, description: L('rpLead'), lang: lang, company: coName(lang), by: S.me && S.me.name, logo: logoInk(), ref: run.ref,
      meta: [[L('rpRun'), run.ref], [L('rpMonth'), monthName(run.month, lang)], [L('rpStatus'), L('pr_' + run.status)], [L('rpPrepared'), run.preparedByName || '-'], [L('rpApproved'), run.approvedByName || '-'], ['SHA-256', r.hash, true]],
      checks: r.checks.map(function(c){ return { level: c.level, text: checkText(c, lang) }; }), footnote: L('rpEntryNote'), sheets: sheets });
  }).then(function(){ toast(t('rpExported')); }, function(){ toast(errText('network')); });
}
// A4 portrait throughout (doc.js lays the letterhead out as one table across pages, so one orientation per document);
// the wide tables keep 8-9 columns so nothing is clipped, and the full columns are in the Excel file. Body 9.5 pt, tables 8.5 pt (wide ones 8 pt), headings 12-14 pt. Table heads repeat
// on every page, rows never split, totals print once at the end of their table.
var PRINT_CSS = '' +
  'body{font-size:10pt;line-height:1.45}h1.dt{font-size:14pt}h2.sh{font-size:12pt;margin:0 0 4px}.grid dd{font-size:10pt}.grid dt{font-size:8pt}.note{font-size:9pt}' +
  'section{break-inside:auto;margin-top:8px}h2.sh{break-after:avoid}' +
  'table.tb{font-size:9.5pt}table.tb th,table.tb td{padding:4px 6px}table.tb thead{display:table-header-group}table.tb tfoot{display:table-row-group}' +
  'table.tb tr{break-inside:avoid;page-break-inside:avoid}table.tb th{font-size:9pt;line-height:1.3}' +
  'table.tb.sm{font-size:9pt}table.tb.sm th{font-size:8.5pt}table.tb.sm th,table.tb.sm td{padding:3px 4px}table.tb td.n,table.tb th.n{white-space:nowrap}.nw{white-space:nowrap}' +
  'table.tb.reg td:nth-child(2),table.tb.reg th:nth-child(2){min-width:34mm}section.jv{break-before:page}' +
  'table.tb td small{font-size:8pt}table.tb th small{display:block;font-weight:400;font-size:7.5pt;opacity:.85}.sign{margin-top:12mm}';
// The register with all its columns on A4 landscape: a document of its own, since doc.js prints one orientation per document.
var LAND_CSS = '@page{size:A4 landscape;margin:0}.sheet{min-height:210mm}' +
  '@media screen{.sheet{width:297mm}.foot{width:297mm}}' +
  'body{font-size:9.5pt;line-height:1.4}h1.dt{font-size:14pt}h2.sh{font-size:12pt}.grid dd{font-size:9.5pt}.note{font-size:8.5pt}section{break-inside:auto}' +
  'table.tb{font-size:8.5pt}table.tb th{font-size:8pt;line-height:1.25}table.tb th,table.tb td{padding:3px 4px}table.tb thead{display:table-header-group}table.tb tfoot{display:table-row-group}' +
  'table.tb tr{break-inside:avoid;page-break-inside:avoid}table.tb td.n,table.tb th.n{white-space:nowrap}table.tb td small{font-size:7.5pt}table.tb th small{display:block;font-weight:400;font-size:7pt;opacity:.85}' +
  'table.lreg td:nth-child(2),table.lreg th:nth-child(2){min-width:30mm}table.lreg td:last-child{white-space:nowrap}.sign{margin-top:10mm}';
function printRegister(r, lang){
  if (!window.Doc) return loadScript('js/doc.js').then(function(){ printRegister(r, lang); });
  var D = Doc, L = function(k){ return tl(k, lang); }, E = D.esc, en = lang === 'en', run = r.run, T0 = r.totals;
  var m = function(v){ return '<span class="num">' + D.money(v, lang) + '</span>'; };
  var cols = [['rpNo', 0], ['rpName', 0], ['rpDays', 1], ['rpsGross', 1], ['rpsDed', 1], ['rpsLoans', 1], ['rpNet', 1], ['rpsGosiEmp', 1], ['rpsGosiEr', 1], ['rpsEos', 1], ['rpsMed', 1], ['rpsCost', 1], ['rpIban', 0]];
  var head = '<tr>' + cols.map(function(c){ return '<th' + (c[1] ? ' class="n"' : '') + '>' + E(L(c[0])) + (c[0] === 'rpName' ? '<small>' + E(L('rpDept')) + ' · ' + E(L('rpDim_costCenter')) + '</small>' : '') + '</th>'; }).join('') + '</tr>';
  var rows = r.people.map(function(p){ return '<tr><td><span class="num">' + E(p.empNo) + '</span></td><td>' + E(en && p.nameEn ? p.nameEn : p.name) + '<small>' + E(p.dims.department || '-') + ' · ' + E(p.dims.costCenter || '-') + '</small></td>' +
    '<td class="n"><span class="num">' + p.paidDays + '</span>' + (p.absentDays ? '<small>' + E(L('rpAbsent')) + ' ' + p.absentDays + '</small>' : '') + '</td>' +
    [p.gross, p.deductions, p.loans].map(function(v){ return '<td class="n">' + m(v) + '</td>'; }).join('') + '<td class="n"><b>' + m(p.net) + '</b></td>' +
    [p.gosiEmployee, p.gosiEmployer, p.eos, p.medical, p.cost].map(function(v){ return '<td class="n">' + m(v) + '</td>'; }).join('') + '<td><span class="num">' + E(mask(p.iban)) + '</span></td></tr>'; }).join('');
  var loans = r.people.reduce(function(a, p){ return a + Math.round(p.loans * 100); }, 0) / 100;
  var foot = '<tr><td>' + E(L('rpTotal')) + '</td><td><span class="num">' + T0.headcount + '</span></td><td></td>' + [T0.gross, T0.deductions, loans, T0.net, T0.gosiEmployee, T0.gosiEmployer, T0.eos, T0.medical, T0.cost].map(function(v){ return '<td class="n">' + m(v) + '</td>'; }).join('') + '<td></td></tr>';
  var grp = run.payGroupName ? (en && run.payGroupNameEn ? run.payGroupNameEn : run.payGroupName) : L('rpGeneral');
  var body = '<section><dl class="grid c4">' + [[L('rpMonth'), monthName(run.month, lang)], [L('rpRun'), run.ref], [L('rpStatus'), L('pr_' + run.status)], [L('rpGroup'), grp]].map(function(x){ return '<div><dt>' + E(x[0]) + '</dt><dd>' + E(x[1]) + '</dd></div>'; }).join('') + '</dl></section>' +
    '<section><table class="tb lreg"><thead>' + head + '</thead><tbody>' + rows + '</tbody><tfoot>' + foot + '</tfoot></table><p class="note">' + E(L('rpRegNote')) + '</p></section>';
  D.open({ lang: lang, kind: L('rpRegFull'), title: L('rpRegFull') + ' · ' + monthName(run.month, lang), ref: run.ref, body: body, qr: run.ref + '|' + r.hash, by: S.me && S.me.name, extraCss: LAND_CSS,
    signatures: [L('rpSignPrep'), L('rpSignRev'), L('rpSignFin')] });
}
function printReport(r, lang){
  if (!window.Doc) return loadScript('js/doc.js').then(function(){ printReport(r, lang); });
  var D = Doc, L = function(k){ return tl(k, lang); }, E = D.esc, en = lang === 'en', run = r.run, T0 = r.totals;
  var m = function(v){ return '<span class="num">' + D.money(v, lang) + '</span>'; };
  var table = function(head, rows, foot, cls){ return '<table class="tb' + (cls ? ' ' + cls : '') + '"><thead><tr>' + head.map(function(h, i){ return '<th' + (h.n ? ' class="n"' : '') + '>' + h.t + '</th>'; }).join('') + '</tr></thead><tbody>' +
    rows.map(function(row){ return '<tr>' + row.map(function(c){ return '<td' + (c.n ? ' class="n"' : '') + '>' + c.t + '</td>'; }).join('') + '</tr>'; }).join('') + '</tbody>' + (foot ? '<tfoot><tr>' + foot.map(function(c){ return '<td' + (c.n ? ' class="n"' : '') + '>' + c.t + '</td>'; }).join('') + '</tr></tfoot>' : '') + '</table>'; };
  var sec = function(title, inner, cls){ return '<section' + (cls ? ' class="' + cls + '"' : '') + '><h2 class="sh">' + E(title) + '</h2>' + inner + '</section>'; };
  var grp = run.payGroupName ? (en && run.payGroupNameEn ? run.payGroupNameEn : run.payGroupName) : L('rpGeneral');
  var body = '<section><dl class="grid c4">' + [[L('rpMonth'), monthName(run.month, lang)], [L('rpRun'), run.ref], [L('rpStatus'), L('pr_' + run.status)], [L('rpGroup'), grp], [L('rpPrepared'), run.preparedByName || '-'], [L('rpApproved'), run.approvedByName || '-'], [L('rpHead'), String(T0.headcount)], [L('rpNet'), D.money(T0.net, lang)]]
    .map(function(x){ return '<div><dt>' + E(x[0]) + '</dt><dd>' + E(x[1]) + '</dd></div>'; }).join('') + '</dl></section>';
  var cmp = r.compare.has ? compareRows(r, lang) : null;
  body += sec(L('rpSummary') + (cmp ? ' · ' + L('rpVs').replace('{m}', monthName(r.compare.month, lang)) : ''), cmp ? table([{ t: '' }, { t: E(L('rpThis')), n: 1 }, { t: E(L('rpPrev')), n: 1 }, { t: E(L('rpChange')), n: 1 }, { t: E(L('rpPct')), n: 1 }],
      cmp.map(function(x){ return [{ t: E(x.label) }, { t: x.int ? x.now : m(x.now), n: 1 }, { t: x.int ? x.was : m(x.was), n: 1 }, { t: x.int ? x.diff : m(x.diff), n: 1 }, { t: '<span class="num">' + pctTxt(x.pct) + '</span>', n: 1 }]; })) + '<p class="note">' + E(L('rpCostNote')) + '</p>'
    : '<p class="note">' + E(L('rpNoPrev')) + '</p>');
  body += sec(L('rpCostMix'), table([{ t: '' }, { t: E(L('rpAmount')), n: 1 }, { t: E(L('rpShare')), n: 1 }], [['rpGross', T0.gross], ['rpGosiEr', T0.gosiEmployer], ['rpEos', T0.eos], ['rpMed', T0.medical]].map(function(x){ return [{ t: E(L(x[0])) }, { t: m(x[1]), n: 1 }, { t: '<span class="num">' + (T0.cost ? (x[1] / T0.cost * 100).toFixed(1) + '%' : '-') + '</span>', n: 1 }]; }),
    [{ t: E(L('rpCost')) }, { t: m(T0.cost), n: 1 }, { t: '<span class="num">100.0%</span>', n: 1 }]) + '<p class="note">' + E(L('rpGosiEmp')) + ': ' + D.money(T0.gosiEmployee, lang) + '</p>');
  ['earning', 'deduction'].forEach(function(kind){
    var list = itemsOf(r, kind);
    body += sec(L(kind === 'earning' ? 'rpEarn' : 'rpDedItems'), table([{ t: E(L('rpItem')) }, { t: E(L('rpPeopleN')), n: 1 }, { t: E(L('rpAmount')), n: 1 }, { t: E(L('rpOfGross')), n: 1 }], list.map(function(i){ return [{ t: E(itemName(i, lang)) }, { t: i.people, n: 1 }, { t: m(i.amount), n: 1 }, { t: '<span class="num">' + (T0.gross ? (i.amount / T0.gross * 100).toFixed(1) + '%' : '-') + '</span>', n: 1 }]; }),
      [{ t: E(L('rpTotal')) }, { t: '' }, { t: m(kind === 'earning' ? T0.gross : T0.deductions), n: 1 }, { t: '' }]));
  });
  if (r.variance && cmp) {
    var b = r.variance.bridge;
    body += sec(L('rpBridge'), table([{ t: '' }, { t: E(L('rpAmount')), n: 1 }], [[{ t: E(L('rpPrev')) }, { t: m(b.from), n: 1 }], [{ t: E(L('rpJoiners')) }, { t: m(b.joiners), n: 1 }], [{ t: E(L('rpLeavers')) }, { t: m(b.leavers), n: 1 }]]
      .concat(DRIVERS.filter(function(k){ return r.variance.drivers[k]; }).map(function(k){ return [{ t: E(L('rpStayers') + ': ' + L('rpd_' + k)) }, { t: m(r.variance.drivers[k]), n: 1 }]; })), [{ t: E(L('rpThis')) }, { t: m(b.to), n: 1 }]) +
      (r.variance.leavers.length ? '<p class="note">' + E(L('rpLeaverList')) + ': ' + r.variance.leavers.map(function(x){ return E(x.name) + ' (' + E(x.empNo) + ')'; }).join('، ') + '</p>' : ''));
  }
  DIMS.forEach(function(dim){
    var x = dimTable(r, dim, lang), keep = [0, 1, 2, 3, 4, 8, 10, 11], f = function(v, i){ return i === 0 ? E(v) : i === 1 ? String(v) : m(v); };
    body += sec(L('rpBy') + ' ' + L('rpDim_' + dim), table(keep.map(function(i){ return { t: E(x.head[i]), n: i > 0 }; }), x.rows.map(function(row){ return keep.map(function(i){ return { t: f(row[i], i), n: i > 0 }; }); }), keep.map(function(i){ return { t: f(x.foot[i], i), n: i > 0 }; }), 'sm'));
  });
  body += '<p class="note">' + E(L('rpPrintNote')) + '</p>';
  // one row per person; department and the masked IBAN sit under the name so the table fits A4 portrait
  body += sec(L('rpRegister'), table([{ t: E(L('rpNo')) }, { t: E(L('rpName')) + '<small>' + E(L('rpDept')) + ' · ' + E(L('rpIban')) + '</small>' }, { t: E(L('rpDays')), n: 1 }, { t: E(L('rpGross')), n: 1 }, { t: E(L('rpDed')), n: 1 }, { t: E(L('rpNet')), n: 1 }, { t: E(L('rpGosiEr')), n: 1 }, { t: E(L('rpCost')), n: 1 }],
    r.people.map(function(p){ return [{ t: '<span class="num">' + E(p.empNo) + '</span>' }, { t: E(en && p.nameEn ? p.nameEn : p.name) + '<small>' + E(p.dims.department || '-') + ' · <span class="num">' + E(mask(p.iban)) + '</span></small>' }, { t: p.paidDays, n: 1 }, { t: m(p.gross), n: 1 }, { t: m(p.deductions), n: 1 }, { t: '<b>' + m(p.net) + '</b>', n: 1 }, { t: m(p.gosiEmployer), n: 1 }, { t: m(p.cost), n: 1 }]; }),
    [{ t: E(L('rpTotal')) }, { t: '<span class="num">' + T0.headcount + '</span>' }, { t: '' }, { t: m(T0.gross), n: 1 }, { t: m(T0.deductions), n: 1 }, { t: m(T0.net), n: 1 }, { t: m(T0.gosiEmployer), n: 1 }, { t: m(T0.cost), n: 1 }], 'sm reg'));
  body += sec(L('rpLineDetail'), table([{ t: E(L('rpName')) }, { t: E(L('rpEarn')) }, { t: E(L('rpDedItems')) }, { t: E(L('rpNet')), n: 1 }], r.people.map(function(p){
    var ls = ordered(p.lines), one = function(k){ return ls.filter(function(l){ return l.kind === k; }).map(function(l){ return E(lineName(l, lang)) + ' <span class="num">' + D.money(l.amount, lang) + '</span>'; }).join('<br>'); };
    return [{ t: E(en && p.nameEn ? p.nameEn : p.name) + '<small>' + E(p.empNo) + ' · ' + E(L('rpDays')) + ' ' + p.paidDays + (p.absentDays ? ' · ' + E(L('rpAbsent')) + ' ' + p.absentDays : '') + (p.overtimeHours ? ' · ' + E(L('rpOt')) + ' ' + p.overtimeHours : '') + ' · GOSI ' + p.gosi.empRate + '% / ' + p.gosi.erRate + '%</small>' }, { t: one('earning') }, { t: one('deduction') }, { t: m(p.net), n: 1 }]; }), null, 'sm'));
  if (r.journal) {
    var j = r.journal;
    body += sec(L('rpEntry') + ' · ' + j.journal + ' · ' + j.date + (r.journalPreview ? ' (' + L('pr_draft') + ')' : ''), (r.journalPreview ? '<p class="note warn">' + E(L('rpPreview')) + '</p>' : '') +
      table([{ t: E(L('jvAccount')) }, { t: E(L('jvLabel')) }, { t: E(L('jvAnalytic')) }, { t: E(L('jvPartner')) }, { t: E(L('jvDebit')), n: 1 }, { t: E(L('jvCredit')), n: 1 }], j.lines.map(function(l){ return [{ t: '<span class="num">' + E(l.account || '?') + '</span>' }, { t: E(glName(l, lang)) }, { t: E(l.analytic) }, { t: E(l.partner) }, { t: l.debit ? m(l.debit) : '', n: 1 }, { t: l.credit ? m(l.credit) : '', n: 1 }]; }),
        [{ t: E(L('jvTotal')) + ' · ' + E(L(j.balanced ? 'jvBalanced' : 'jvUnbalanced')) }, { t: '' }, { t: '' }, { t: '' }, { t: m(j.debit), n: 1 }, { t: m(j.credit), n: 1 }], 'sm') + '<p class="note">' + E(D.words(j.debit, lang)) + '<br>' + E(L('rpEntryNote')) + '</p>', 'jv');
  }
  body += sec(L('rpChecks'), r.checks.length ? '<ul>' + r.checks.map(function(c){ return '<li><b>' + E(L('rpLevel_' + c.level)) + ':</b> ' + E(checkText(c, lang)) + '</li>'; }).join('') + '</ul>' : '<p class="note">' + E(L('rpAllOk')) + '</p>');
  D.open({ lang: lang, kind: L('rpTitle'), title: L('rpTitle') + ' · ' + monthName(run.month, lang), ref: run.ref, body: body, qr: run.ref + '|' + r.hash, by: S.me && S.me.name,
    extraCss: PRINT_CSS,
    signatures: [L('rpSignPrep'), L('rpSignRev'), L('rpSignFin')] });
}

window.PayReport = { open: open };
})();
