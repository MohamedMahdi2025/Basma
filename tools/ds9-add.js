#!/usr/bin/env node
'use strict';
// Adds a block of rules to <style id="ds9"> in index.html, before its first phone media query:
//   node tools/ds9-add.js <marker> <css-file>
// The marker is a comment text that must not be there yet (so running it twice does nothing).
const fs = require('fs');
const path = require('path');
const [marker, cssFile] = process.argv.slice(2);
const f = path.join(__dirname, '..', 'index.html');
let s = fs.readFileSync(f, 'utf8').replace(/\r\n/g, '\n');
if (s.includes(marker)) { console.log('already there'); process.exit(0); }
const a = s.indexOf('<style id="ds9">'); if (a < 0) throw new Error('ds9 missing');
const b = s.indexOf('@media (max-width:900px){', a), end = s.indexOf('</style>', a);
if (b < 0 || b > end) throw new Error('ds9 phone block missing');
const P = 'html body.v2-on.v2-on.v2-on.v2-on';
const css = fs.readFileSync(cssFile, 'utf8').replace(/\r\n/g, '\n').split('${P}').join(P);
s = s.slice(0, b) + css.trim() + '\n' + s.slice(b);
fs.writeFileSync(f, s); console.log('added');
