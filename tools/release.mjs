#!/usr/bin/env node
/* ============================================================
   Depot Cockpit – release helper
   ------------------------------------------------------------
   The version lives in two places: the top entry of CHANGELOG in
   index.html (what Settings → Version shows) and VERSION in sw.js
   (what makes phones fetch the new app). Forgetting the second one
   leaves every installed copy on the old version.

     node tools/release.mjs           sync: copy the CHANGELOG version into sw.js
     node tools/release.mjs --check   check only, change nothing; exit code 1 on a problem

   Both modes also check the CHANGELOG itself (unique, rising version
   numbers, valid dates, English and German text for every line), that the
   MANUAL of Settings → Manual has both languages everywhere, and
   that the app's script still parses. --check runs in GitHub Actions
   on every push, so a forgotten step shows up as a red cross even when
   the files were edited in the GitHub web interface.

   No dependencies: Node 18 or newer is enough.
   ============================================================ */
import { readFileSync, writeFileSync, mkdtempSync, rmSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { tmpdir } from 'node:os';
import { execFileSync } from 'node:child_process';
import vm from 'node:vm';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const HTML = join(ROOT, 'index.html');
const SW   = join(ROOT, 'sw.js');
const check = process.argv.includes('--check');

const html = readFileSync(HTML, 'utf8');
const sw   = readFileSync(SW, 'utf8');
const errors = [];

/* ---------- CHANGELOG ---------- */
function readChangelog(src){
  const start = src.indexOf('const CHANGELOG=[');
  const end   = src.indexOf('const APP_VERSION', start);
  if(start < 0 || end < 0) throw new Error('CHANGELOG not found in index.html');
  const body = src.slice(start + 'const CHANGELOG='.length, end).trim().replace(/;$/, '');
  return vm.runInNewContext('(' + body + ')', {}, {timeout: 1000});
}
/* 'v20.2' → [20,2]; compared part by part */
const parts = v => String(v).replace(/^v/, '').split('.').map(Number);
const cmp = (a, b) => {
  const x = parts(a), y = parts(b);
  for(let i = 0; i < Math.max(x.length, y.length); i++){
    const d = (x[i] || 0) - (y[i] || 0);
    if(d) return d;
  }
  return 0;
};

let log = [];
try{ log = readChangelog(html); }catch(e){ errors.push(e.message); }

if(log.length){
  const seen = new Set();
  log.forEach((r, i) => {
    const where = `CHANGELOG entry ${i + 1} (${r && r.v})`;
    if(!r || !/^v\d+(\.\d+)*$/.test(r.v)) errors.push(`${where}: version must look like v56 or v20.1`);
    if(seen.has(r.v)) errors.push(`${where}: version appears twice`);
    seen.add(r.v);
    if(!/^\d{4}-\d{2}-\d{2}$/.test(r.d || '')) errors.push(`${where}: date must be YYYY-MM-DD`);
    if(!Array.isArray(r.items) || !r.items.length) errors.push(`${where}: no items`);
    (r.items || []).forEach((it, j) => {
      if(!it || !String(it.en || '').trim()) errors.push(`${where}, line ${j + 1}: English text missing`);
      if(!it || !String(it.de || '').trim()) errors.push(`${where}, line ${j + 1}: German text missing`);
    });
    if(i && cmp(log[i - 1].v, r.v) <= 0) errors.push(`${where}: must be lower than the entry above it (${log[i - 1].v})`);
    if(i && (log[i - 1].d || '') < (r.d || '')) errors.push(`${where}: dated after the entry above it`);
  });
}
const top = log[0] && log[0].v;

/* ---------- MANUAL (Settings → Manual) ---------- */
/* Every text of the manual needs English and German – a feature added without its German
   explanation would show an English line in the German app. */
try{
  const i = html.indexOf('const MANUAL='), j = html.indexOf('/* ---- end of MANUAL ---- */');
  if(i < 0 || j < 0) throw new Error('MANUAL not found in index.html');
  const T = (en, de) => ({en, de});
  const M = vm.runInNewContext('(' + html.slice(i + 'const MANUAL='.length, j).trim().replace(/;$/, '') + ')', {T}, {timeout: 1000});
  const need = (o, where) => ['en', 'de'].forEach(l => { if(!o || !String(o[l] || '').trim()) errors.push(`MANUAL ${where}: ${l === 'en' ? 'English' : 'German'} text missing`); });
  M.feat.forEach((g, n) => { need(g.h, `feature group ${n + 1} heading`); g.b.forEach((x, k) => need(x, `feature group ${n + 1} (${g.h && g.h.en}), line ${k + 1}`)); });
  M.kpi.forEach(k => ['n', 's', 'd', 'w'].forEach(f => need(k[f], `figure “${k.n && k.n.en}” (${f})`)));
}catch(e){ errors.push(e.message); }

/* ---------- sw.js ---------- */
const VRE = /const VERSION\s*=\s*'([^']*)'/;
const m = VRE.exec(sw);
if(!m) errors.push('const VERSION = \'…\' not found in sw.js');
const swVersion = m && m[1];

/* ---------- The app's script still parses ---------- */
/* The last inline <script> is the app. node --check only parses, it runs nothing. */
const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map(x => x[1]);
if(!scripts.length) errors.push('no inline <script> found in index.html');
else{
  const dir = mkdtempSync(join(tmpdir(), 'depot-'));
  try{
    scripts.forEach((code, i) => {
      const f = join(dir, `s${i}.js`);
      writeFileSync(f, code);
      try{ execFileSync(process.execPath, ['--check', f], {stdio: 'pipe'}); }
      catch(e){ errors.push(`script ${i + 1} in index.html does not parse:\n` + String(e.stderr || e.message).trim()); }
    });
  }finally{ rmSync(dir, {recursive: true, force: true}); }
}

/* ---------- Result ---------- */
if(top && swVersion && top !== swVersion){
  if(check){
    errors.push(`sw.js has VERSION '${swVersion}', the top CHANGELOG entry is '${top}'. ` +
                `Run: node tools/release.mjs`);
  }else if(!errors.length){
    if(cmp(top, swVersion) < 0) errors.push(`the top CHANGELOG entry '${top}' is older than sw.js '${swVersion}' – add the new entry first`);
    else{
      writeFileSync(SW, sw.replace(VRE, `const VERSION = '${top}'`));
      console.log(`sw.js: VERSION '${swVersion}' → '${top}'`);
    }
  }
}

if(errors.length){
  console.error('✗ ' + errors.join('\n✗ '));
  process.exit(1);
}
console.log(`✓ ${top}: CHANGELOG, sw.js and the app script agree` + (check ? ' (check only)' : ''));
