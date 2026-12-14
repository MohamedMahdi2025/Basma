// Redesign phases 2-4 and readability (2026-11-30, docs/research/2026-11-17-system-redesign-rea.md §5.3-5.5). Static checks on the
// client, plus the contrast guard's arithmetic run in Node. node tests/redesign.js
const fs = require('fs'), path = require('path');
const read = f => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
const html = read('index.html'), home = read('js/home.js'), pay = read('js/payroll.js'), req = read('js/requests.js');
let passed = 0, failed = 0;
const ok = (c, n, x) => { if (c) { passed++; console.log('  ok  ' + n); } else { failed++; console.log('  FAIL ' + n + (x !== undefined ? '  -> ' + JSON.stringify(x) : '')); } };
const both = (src, k) => src.split(' ' + k + ":'").length - 1 === 2;

// §5.3 role homes
const render = home.slice(home.indexOf('function render(main){'), home.indexOf('\n}\n', home.indexOf('function render(main){')));
ok(!/hm-scope|data-sc=/.test(render), 'Today has no Company / Me toggle');
ok(render.indexOf('myHome(') >= 0 && render.indexOf('myHome(') < render.indexOf('companyHome('), 'company roles see their own day before the company block');
ok(/daily = store\('hmDaily'\) === '1'/.test(render) && /\(daily \? dailyHtml\(\) : ''\)/.test(render), 'the daily wisdom and on-this-day are off until turned on');
ok(/if \(daily\) loadOnThisDay/.test(render), 'Wikipedia is not called unless the widget is on');
['hmDailyOn', 'hmDailyOff'].forEach(k => ok(both(home, k), k + ' in both languages'));
ok(/function scMine\(\)[\s\S]{0,400}slice\(0, 6\)/.test(html), 'pinned shortcuts are capped at six');
ok(/function scKey\(\)\{ return 'sc:' \+ \(S\.orgId/.test(html), 'pins are kept per organisation and person');
ok(/b\.disabled = !b\.checked && c >= 6/.test(html), 'the picker stops at six');
['tdScEdit', 'tdScLead', 'tdScCount', 'tdScSaved', 'tdScReset', 'scHistory', 'scSettings'].forEach(k => ok(both(html, k), k + ' in both languages'));
// every shortcut names a page that exists in the old menu (so nav2Key can place it)
const a0 = html.indexOf('var AREAS = ['), areasTxt = html.slice(a0, html.indexOf('\n];', a0));
const pages = new Set(); let area = null;
areasTxt.split('\n').forEach(l => { const m = l.match(/\{ id: '([a-z]+)', i: '/); if (m) area = m[1]; const re = /\{ id: '([a-z]+)', n: '/g; let x; while ((x = re.exec(l))) pages.add(area + ':' + x[1]); });
const scTxt = html.slice(html.indexOf('var SHORTCUTS = ['), html.indexOf('function scKey'));
const scs = [...scTxt.matchAll(/\['([a-z]+:[a-z]+)(?::[a-z]+)?', '[a-z-]+', '(sc[A-Za-z]+)'\]/g)];
ok(scs.length >= 15, 'the shortcut catalogue has ' + scs.length + ' entries');
const lost = scs.map(m => m[1]).filter(k => !pages.has(k) && k !== 'me:punch');
ok(lost.length === 0, 'every shortcut opens an existing page', lost);
// §5.4 trust
ok(/data-cancel[\s\S]{0,200}if \(!b\.dataset\.sure\)/.test(req), 'cancelling a request from the list needs a second tap');
ok(/function whyHtml\(l\)/.test(pay) && /money\(l\.amount\) \+ '<\/b><\/div>' \+ whyHtml\(l\)/.test(pay), 'each payslip deduction carries its rule');
['absence', 'late', 'unpaid_leave', 'sick_75', 'fine', 'gosi'].forEach(c => ok(new RegExp(c + ": \\['psWhy").test(pay), 'rule text for ' + c));
['psWhy', 'psWhyRows', 'psWhyAppeal', 'psWhyAbsence', 'psWhyLate', 'psWhySick', 'psWhyFine', 'psWhyGosi'].forEach(k => ok(both(pay, k), k + ' in both languages'));
ok(/@media print\{\.ps-why\{display:none\}\}/.test(pay), 'the rule notes do not print');
// §5.5 Arabic-first
ok(/'ar-SA-u-nu-' \+ \(arabDigits\(\) \? 'arab' : 'latn'\)/.test(html), 'dates and times follow the digit choice');
ok(/DIG_SKIP = 'INPUT,TEXTAREA/.test(html) && /getAttribute\('dir'\) === 'ltr'/.test(html), 'inputs and left-to-right runs (IDs, IBANs) keep Latin digits');
ok(/paintNav\(\); paintChip\(\); digitWatch\(\);/.test(html), 'the digit choice applies from the first screen');
['digArab', 'digLatin'].forEach(k => ok(both(html, k), k + ' in both languages'));
// company default for digits (2026-12-06): the person's own choice wins, otherwise the company's
const ad = html.slice(html.indexOf('function arabDigits(){'), html.indexOf(String.fromCharCode(10), html.indexOf('function arabDigits(){')));
const arabFor = (lang, mine, co) => new Function('S', 'store', ad + '; return arabDigits();')({ lang, company: { digits: co } }, () => mine);
ok(arabFor('ar', null, 'arab') === true && arabFor('ar', null, 'latn') === false, 'with no personal choice the company default applies');
ok(arabFor('ar', 'latn', 'arab') === false && arabFor('ar', 'arab', 'latn') === true, 'a personal choice overrides the company default');
ok(arabFor('en', 'arab', 'arab') === false, 'English always uses Latin digits');
ok(/store\('digits', arabDigits\(\) \? 'latn' : 'arab'\)/.test(html), 'the avatar switch saves an explicit choice, so it can override the company');
ok(/name="digits"/.test(html) && /digits: f\.digits\.value \} \}\)/.test(html), 'Settings has the company digits field and saves it');
['digDefault', 'digDefaultLead', 'swWeak', 'swWeakLead'].forEach(k => ok(both(html, k), k + ' in both languages'));
ok(/allowWeakFix: f\.allowWeakFix\.checked/.test(html), 'Settings saves the coarse-location switch');
ok(/html\[lang="ar"\] body\.v2-on\{line-height:1\.65\}/.test(html), 'Arabic line height at least 1.6');
ok(/html\[lang="ar"\] body\.v2-on :is\(h1,h2,h3,h4,b,strong,span,em,button,a,th\)\{letter-spacing:0!important\}/.test(html), 'Arabic is never letter-spaced');
// readability
ok(/html\[data-theme="dark"\][^{]*:is\(\.btn-dark,\.btn-primary\)[^{]*\{color:#0E1210!important\}/.test(html), 'dark appearance: primary buttons take dark ink on the light brand');
ok(/\.v2-side \.v2-foot :is\(button,a,span,i,\.v2-ver\)/.test(html), 'the sidebar foot is light on the deep brand');
// the guard's arithmetic, run here
const g0 = html.indexOf('function cgParse'), g1 = html.indexOf('function cgBg');
const cg = new Function(html.slice(g0, g1) + '; return { cgParse, cgMix, cgRatio };')();
ok(Math.abs(cg.cgRatio([0, 0, 0, 1], [255, 255, 255, 1]) - 21) < 0.01, 'contrast of black on white is 21:1');
ok(cg.cgParse('color(srgb 0.5 0.5 0.5 / 0.5)').join() === '127.5,127.5,127.5,0.5', 'reads color-mix results (color(srgb ...))');
ok(cg.cgParse('rgba(255, 255, 255, 0.78)')[3] === 0.78, 'reads alpha');
const deep = [23, 63, 42, 1], ink = [74, 87, 78, 1];
ok(cg.cgRatio(ink, deep) < 3 && cg.cgRatio([255, 255, 255, 1], deep) > 7, 'the case the owner saw (grey ink on the deep green sidebar) is caught and white fixes it');
ok(/\.closest\('svg,\.sk,\[disabled\]/.test(html), 'the guard leaves charts, skeletons and disabled controls alone');
// print is A4 with print-sized type (owner 2026-12-15)
const has = (src, s) => src.indexOf(s) >= 0;
ok(has(html, '@page{size:A4;margin:15mm 12mm 16mm}'), 'print is A4 with 15 / 12 mm margins');
ok(has(html, 'size:A4 landscape') && has(html, 'r.cells.length > 10'), 'a table of more than 10 columns prints landscape');
ok(has(html.replace(/\r/g, ''), '@media print{\n  html body.v2-on.v2-on.v2-on.v2-on.v2-on.v2-on :is(.v2-side,.v2-top'), 'the print block hides the app chrome with the strongest selector');
ok(has(html, 'table{width:100%!important;min-width:0!important;max-width:100%!important;border-collapse:collapse!important;font-size:7.5pt'), 'tables print at 7.5pt inside the page width');
console.log('\n' + passed + ' passed, ' + failed + ' failed');
process.exitCode = failed ? 1 : 0;
