/* My Stockpile › Import / Export CSV (Ideas #102, requested by Datura Nightmist) — api/stockpile.php
   ?action=import (POST, 500 rows a call, dry_run first) and ?action=export.
   One file for the desktop app AND the website: swgtracker.com serves a verbatim copy
   (js/stockpile-import.js) behind js/stockpile-import-shim.js, which maps the app helpers used
   here (apiFetch, toast, escapeHtml, fmtNum, bindBackdropClose, copyTextToClipboard) onto the
   site's own and sets window.STI_SITE. Keep the two copies identical.

   The file is read and parsed here (comma / semicolon / tab / pipe, quoted fields, Excel's BOM,
   header row optional); the server matches names to resources and does the writing. Steps:
   1 pick a file or paste → 2 map columns + options → 3 preview (a dry run) → 4 import + summary.

   Hosts: any button with data-sti="import" opens the dialog, data-sti="export" downloads the CSV.
   When an import writes anything, document gets a 'stockpile-imported' event so the page reloads. */

const STI_CHUNK = 500;
const STI_MAX_ROWS = 20000;
const STI_FIELDS = [
  ['ignore', 'Ignore'], ['name', 'Name'], ['class', 'Class'], ['amount', 'Amount'],
  ['cpu', 'My CPU'], ['notes', 'Notes'], ['tags', 'Tags'],
];
// header text -> field (compared lowercased, letters/digits/spaces only)
const STI_HEADERS = {
  name: /^(name|resource|resource name|resourcename|spawn|spawn name)$/,
  class: /^(class|type|resource class|resource type|type name|category|resourceclass|resourcetype)$/,
  amount: /^(amount|amt|units?|qty|quantity|stock|count|total|held|have|owned|on hand)$/,
  cpu: /^(cpu|my cpu|cost|price|ppu|cpu paid|paid|cost per unit|price per unit|unit cost|unit price)$/,
  notes: /^(notes?|comments?|memo|description)$/,
  tags: /^(tags?|labels?)$/,
};
const STI_STATUS = {
  added: ['Will add', 'Added', 'sti-st-add'],
  promoted: ['From wishlist', 'Moved from wishlist', 'sti-st-add'],
  updated: ['Will update', 'Updated', 'sti-st-upd'],
  unchanged: ['No change', 'No change', 'sti-st-off'],
  skipped: ['Skipped', 'Skipped', 'sti-st-off'],
  missing: ['Not on the site', 'Not on the site', 'sti-st-bad'],
  ambiguous: ['Pick one', 'Ambiguous', 'sti-st-warn'],
  invalid: ['Bad row', 'Bad row', 'sti-st-bad'],
  notsaved: ['Not saved', 'Not saved', 'sti-st-bad'],
};
const STI_PREVIEW_CAP = 1000;

const sti$ = (sel) => document.querySelector(sel);
const stiState = {
  step: 1, text: '', fileName: '', table: [], header: true, map: [],
  rows: [], results: [], mode: 'replace', buckets: [], filter: '', busy: false, merged: 0, cancelled: false, previewFailed: false,
};

// ---- parsing ------------------------------------------------------------------------------

function stiDelimiter(text) {
  const lines = text.split(/\r?\n/).filter((l) => l.trim() && !l.trim().startsWith('#')).slice(0, 25)
    .map((l) => l.replace(/"[^"]*"/g, '""'));
  let best = ',', bestScore = 0;
  ['\t', ';', '|', ','].forEach((d) => {
    const counts = lines.map((l) => l.split(d).length - 1);
    const freq = {};
    counts.forEach((c) => { if (c > 0) freq[c] = (freq[c] || 0) + 1; });
    const score = Math.max(0, ...Object.values(freq));
    if (score > bestScore) { best = d; bestScore = score; }
  });
  return best;
}

// RFC 4180-ish: quotes wrap fields (with "" for a quote), any line ending; blank and # lines dropped
function stiParseCsv(text) {
  text = String(text || '').replace(/^﻿/, '');
  const d = stiDelimiter(text);
  const out = [];
  let row = [], cell = '', q = false;
  const endRow = () => {
    row.push(cell.trim()); cell = '';
    if (row.some((c) => c !== '') && !row[0].startsWith('#')) out.push(row);
    row = [];
  };
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (q) {
      if (ch === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else q = false; }
      else cell += ch;
    } else if (ch === '"' && cell.trim() === '') { q = true; cell = ''; }
    else if (ch === d) { row.push(cell.trim()); cell = ''; }
    else if (ch === '\n' || ch === '\r') { if (ch === '\r' && text[i + 1] === '\n') i++; endRow(); }
    else cell += ch;
    if (out.length > STI_MAX_ROWS + 1) break;
  }
  if (cell !== '' || row.length) endRow();
  return out;
}

// "12,345" / "12.345.678" / "1 234" / "300k" / "4.5m" -> number; NaN when it isn't one.
// decimal: a column of small prices (My CPU), where "1.250" is one and a quarter
function stiNumber(raw, decimal) {
  let s = String(raw == null ? '' : raw).trim().toLowerCase()
    .replace(/[\s _']/g, '').replace(/^\$/, '').replace(/(credits?|cr|units?|u)$/, '');
  const m = s.match(/^(.*?)([kmb])?$/);
  const mult = { k: 1e3, m: 1e6, b: 1e9 }[m[2]] || 1;
  s = m[1];
  if ((decimal ? /^[1-9]\d{0,2}(\.\d{3}){2,}$/ : /^[1-9]\d{0,2}(\.\d{3})+$/).test(s)) s = s.replace(/\./g, '');            // 1.234.567
  else if (/^[1-9]\d{0,2}(,\d{3})+(\.\d+)?$/.test(s)) s = s.replace(/,/g, ''); // 1,234,567.5
  else if (/^\d+,\d+$/.test(s)) s = s.replace(',', '.');                  // 12,5
  if (!/^\d+(\.\d+)?$/.test(s)) return NaN;
  return parseFloat(s) * mult;
}

const stiHeadKey = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9 ]+/g, ' ').replace(/\s+/g, ' ').trim();
const stiHeaderField = (s) => {
  const k = stiHeadKey(s);
  return Object.keys(STI_HEADERS).find((f) => STI_HEADERS[f].test(k)) || null;
};

function stiGuess() {
  const t = stiState.table;
  const width = Math.max(0, ...t.slice(0, 50).map((r) => r.length));
  const first = t[0] || [];
  const sample = t.slice(1, 40);
  const numericCol = (c, rows) => {
    const vals = rows.map((r) => r[c]).filter((v) => v != null && v !== '');
    return vals.length > 0 && vals.filter((v) => Number.isFinite(stiNumber(v))).length / vals.length >= 0.8;
  };
  // a header: any cell names a known column, or a column that's numbers below starts with text
  stiState.header = first.some((c) => stiHeaderField(c))
    || first.some((c, i) => c && !Number.isFinite(stiNumber(c)) && numericCol(i, sample));
  const map = new Array(width).fill('ignore');
  if (stiState.header) {
    first.forEach((c, i) => { const f = stiHeaderField(c); if (f && !map.includes(f)) map[i] = f; });
  }
  const rows = stiState.header ? sample : t.slice(0, 40);
  if (!map.includes('name')) {
    const i = [...Array(width).keys()].find((c) => map[c] === 'ignore' && !numericCol(c, rows));
    if (i != null) map[i] = 'name';
  }
  if (!map.includes('amount')) {
    const i = [...Array(width).keys()].find((c) => map[c] === 'ignore' && numericCol(c, rows));
    if (i != null) map[i] = 'amount';
  }
  if (!map.includes('class')) {
    // a later text column whose values look like class names ("Polymer", "Corellian Steel")
    const i = [...Array(width).keys()].find((c) => map[c] === 'ignore' && !numericCol(c, rows)
      && rows.some((r) => /^[A-Za-z][A-Za-z0-9' -]{2,44}$/.test(r[c] || '')));
    if (i != null && !stiState.header) map[i] = 'class';
  }
  stiState.map = map;
}

// table + mapping -> rows to send; the same resource twice in a file adds up into one row.
// A row with no class is the same resource as the rows of that name that have one, unless
// the file has that name under two classes (names do come back)
function stiBuildRows() {
  const col = (f) => stiState.map.indexOf(f);
  const c = { name: col('name'), class: col('class'), amount: col('amount'), cpu: col('cpu'), notes: col('notes'), tags: col('tags') };
  const body = stiState.header ? stiState.table.slice(1) : stiState.table;
  const byKey = new Map();
  const rows = [];
  let merged = 0;
  const classKey = (k) => k.toLowerCase().replace(/[^a-z0-9]/g, '');
  const classes = new Map(); // name -> the classes the file gives it
  body.forEach((r) => {
    const n = (r[c.name] || '').trim().toLowerCase();
    const k = c.class >= 0 ? classKey(r[c.class] || '') : '';
    if (!classes.has(n)) classes.set(n, new Set());
    if (k) classes.get(n).add(k);
  });
  body.forEach((r, idx) => {
    const line = idx + (stiState.header ? 2 : 1);
    const name = (r[c.name] || '').trim();
    const klass = c.class >= 0 ? (r[c.class] || '').trim() : '';
    const amtRaw = r[c.amount];
    const amt = stiNumber(amtRaw);
    const cpu = c.cpu >= 0 ? stiNumber(r[c.cpu], true) : NaN;
    const row = {
      name, class: klass, amount: Number.isFinite(amt) ? Math.floor(amt) : null,
      cpu: Number.isFinite(cpu) ? cpu : '',
      notes: c.notes >= 0 ? (r[c.notes] || '').trim() : '',
      tags: c.tags >= 0 ? (r[c.tags] || '').trim() : '',
      lines: [line], amountRaw: amtRaw == null ? '' : String(amtRaw),
    };
    if (!name && !amtRaw) return;
    const key = name ? `${name.toLowerCase()}|${classes.get(name.toLowerCase()).size > 1 ? classKey(klass) : ''}` : null;
    const prev = key && byKey.get(key);
    if (prev) {
      merged++;
      prev.lines.push(line);
      if (!prev.class) prev.class = klass;
      prev.amount = prev.amount == null || row.amount == null ? null : prev.amount + row.amount;
      if (prev.cpu === '' && row.cpu !== '') prev.cpu = row.cpu;
      if (!prev.notes && row.notes) prev.notes = row.notes;
      if (row.tags) prev.tags = [prev.tags, row.tags].filter(Boolean).join(', ');
      return;
    }
    if (key) byKey.set(key, row);
    rows.push(row);
  });
  stiState.rows = rows;
  stiState.merged = merged;
}

// ---- dialog -------------------------------------------------------------------------------

function stiEnsureDialog() {
  if (sti$('#sti-modal')) return;
  const wrap = document.createElement('div');
  wrap.innerHTML = `
  <div id="sti-modal" class="key-gate" hidden>
    <div class="key-gate-card sti-dlg" role="dialog" aria-modal="true" aria-labelledby="sti-title">
      <h2><span id="sti-title">Import stockpile</span>${window.STI_SITE ? '' : ' <i class="fa-regular fa-circle-question sti-help" data-help="stockpile-import"></i>'}</h2>
      <div id="sti-step1" class="sti-step">
        <p class="sti-sub">Bring in a list you keep elsewhere — a spreadsheet saved as .csv, or rows pasted straight in. Resources are matched by name, and you see what will change before anything is saved.</p>
        <div class="sti-drop" id="sti-drop">
          <i class="fa-solid fa-file-csv"></i>
          <div><button type="button" id="sti-pick" class="btn btn-sm btn-outline-secondary">Choose a file…</button>
            <span id="sti-filename" class="sti-hint">.csv or .txt — or drop it here</span></div>
          <input id="sti-file" type="file" accept=".csv,.txt,.tsv,text/csv,text/plain" hidden>
        </div>
        <label class="sti-label" for="sti-paste">Or paste</label>
        <textarea id="sti-paste" class="form-control filter-input sti-paste" rows="6" spellcheck="false"
          placeholder="Name, Class, Amount&#10;Elonaxi, Polymer, 250000&#10;Ostoriz, Corellian Steel, 1.2m"></textarea>
        <p class="sti-hint">Needs a resource name and an amount on each row. Class, My CPU, Notes and Tags are picked up too. Commas, semicolons or tabs all work, and a header row is optional.</p>
      </div>
      <div id="sti-step2" class="sti-step" hidden>
        <p class="sti-sub"><b id="sti-rowcount"></b> Check which column is which — the guesses come from the header row.</p>
        <label class="sti-check"><input type="checkbox" id="sti-header"> The first row is a header</label>
        <div class="sti-mapwrap"><table class="data-grid sti-map"><thead id="sti-map-head"></thead><tbody id="sti-map-body"></tbody></table></div>
        <div class="sti-form">
          <span class="sti-label">Already in my stockpile</span>
          <div class="sti-seg" role="radiogroup">
            <label class="sti-seg-opt" title="The file is what you hold now"><input type="radio" name="sti-mode" value="replace" checked> <span><b>Replace</b> the amount</span></label>
            <label class="sti-seg-opt" title="The file is new stock on top of what's there"><input type="radio" name="sti-mode" value="add"> <span><b>Add</b> to it</span></label>
            <label class="sti-seg-opt"><input type="radio" name="sti-mode" value="skip"> <span><b>Leave</b> it alone</span></label>
          </div>
          <label class="sti-label" for="sti-group">Put new rows in</label>
          <div class="sti-grouprow"><select id="sti-group" class="form-select filter-select"></select>
            <input id="sti-group-new" type="text" class="form-control filter-input" maxlength="100" placeholder="New group name" hidden autocomplete="off"></div>
          <label class="sti-label" for="sti-tag">Tag new rows</label>
          <div><input id="sti-tag" type="text" class="form-control filter-input sti-tagin" maxlength="60" value="imported" autocomplete="off" spellcheck="false">
            <span class="sti-hint">so what this import adds can be found (and deleted) with the tag filter</span></div>
        </div>
      </div>
      <div id="sti-step3" class="sti-step" hidden>
        <p id="sti-prev-sub" class="sti-sub"></p>
        <div id="sti-progress" class="sti-progress" hidden><div id="sti-progress-bar"></div></div>
        <div id="sti-chips" class="sti-chips"></div>
        <div class="sti-prevwrap"><table class="data-grid sti-prev"><thead><tr><th class="col-num sti-hide-phone">Row</th><th class="col-text">Name</th><th class="col-text sti-hide-phone">Class</th><th class="col-num">Amount</th><th class="col-text">Status</th></tr></thead>
          <tbody id="sti-prev-body"></tbody></table></div>
        <div id="sti-prev-more" class="sti-hint"></div>
      </div>
      <div class="stk-note-actions sti-actions">
        <button type="button" id="sti-export" class="btn btn-sm btn-outline-secondary sti-left" title="Download My Stockpile as a CSV file — the same columns this dialog reads back"><i class="fa-solid fa-file-export"></i> Export my stockpile</button>
        <button type="button" id="sti-copy-missing" class="btn btn-sm btn-outline-secondary sti-left" hidden title="Copy the names that aren't on the site, to add them by hand"><i class="fa-regular fa-copy"></i> Copy missing names</button>
        <button type="button" id="sti-back" class="btn btn-sm btn-outline-secondary" hidden>Back</button>
        <button type="button" id="sti-cancel" class="btn btn-sm btn-outline-secondary">Cancel</button>
        <button type="button" id="sti-next" class="btn btn-sm btn-accent">Next</button>
      </div>
    </div>
  </div>`;
  while (wrap.firstElementChild) document.body.appendChild(wrap.firstElementChild);

  bindBackdropClose(sti$('#sti-modal'), stiClose);
  sti$('#sti-cancel').addEventListener('click', stiClose);
  sti$('#sti-back').addEventListener('click', () => stiGo(stiState.step - 1));
  sti$('#sti-next').addEventListener('click', stiNext);
  sti$('#sti-export').addEventListener('click', () => stiExport());
  sti$('#sti-copy-missing').addEventListener('click', stiCopyMissing);
  sti$('#sti-pick').addEventListener('click', () => sti$('#sti-file').click());
  sti$('#sti-file').addEventListener('change', (e) => { const f = e.target.files && e.target.files[0]; if (f) stiReadFile(f); });
  const drop = sti$('#sti-drop');
  ['dragenter', 'dragover'].forEach((ev) => drop.addEventListener(ev, (e) => { e.preventDefault(); drop.classList.add('is-over'); }));
  ['dragleave', 'drop'].forEach((ev) => drop.addEventListener(ev, () => drop.classList.remove('is-over')));
  drop.addEventListener('drop', (e) => {
    e.preventDefault();
    const f = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
    if (f) stiReadFile(f);
  });
  sti$('#sti-paste').addEventListener('input', () => { stiState.fileName = ''; sti$('#sti-filename').textContent = '.csv or .txt — or drop it here'; });
  sti$('#sti-header').addEventListener('change', (e) => { stiState.header = e.target.checked; stiPaintMap(); });
  sti$('#sti-map-head').addEventListener('change', (e) => {
    const sel = e.target.closest('[data-sticol]');
    if (!sel) return;
    const i = Number(sel.dataset.sticol);
    // one column per field: picking Name here frees the column that had it
    if (sel.value !== 'ignore') stiState.map = stiState.map.map((f, j) => (j !== i && f === sel.value ? 'ignore' : f));
    stiState.map[i] = sel.value;
    stiPaintMap();
  });
  sti$('#sti-group').addEventListener('change', (e) => {
    sti$('#sti-group-new').hidden = e.target.value !== 'new';
    if (e.target.value === 'new') sti$('#sti-group-new').focus();
  });
  sti$('#sti-chips').addEventListener('click', (e) => {
    const chip = e.target.closest('[data-stifilter]');
    if (!chip) return;
    stiState.filter = stiState.filter === chip.dataset.stifilter ? '' : chip.dataset.stifilter;
    stiPaintPreview();
  });
  sti$('#sti-prev-body').addEventListener('change', (e) => {
    const sel = e.target.closest('[data-stipick]');
    if (!sel) return;
    const i = Number(sel.dataset.stipick);
    const row = stiState.rows[i];
    if (!row || stiState.busy) return;
    row.rid = Number(sel.value) || 0;
    // re-check just this row with the pick
    stiState.busy = true;
    stiSend([i], true).then((err) => {
      stiState.busy = false;
      if (err) toast(`Couldn't check it: ${err}`, false);
      stiPaintPreview();
    });
  });
  document.addEventListener('keydown', (e) => {
    const m = sti$('#sti-modal');
    if (e.key === 'Escape' && m && !m.hidden) stiClose();
  });
}

function stiClose() {
  if (stiState.busy) { stiState.cancelled = true; return; } // stops after the batch in flight
  sti$('#sti-modal').hidden = true;
}

async function stiOpen() {
  stiEnsureDialog();
  Object.assign(stiState, { step: 1, text: '', fileName: '', table: [], rows: [], results: [], filter: '', busy: false, cancelled: false });
  sti$('#sti-paste').value = '';
  sti$('#sti-file').value = '';
  sti$('#sti-filename').textContent = '.csv or .txt — or drop it here';
  stiGo(1);
  sti$('#sti-modal').hidden = false;
  // groups for "Put new rows in" (best effort — no groups just means Unfiled)
  try {
    const res = await apiFetch('GET', 'api/stockpile_buckets.php');
    stiState.buckets = res.ok && res.data && Array.isArray(res.data.buckets) ? res.data.buckets : [];
  } catch (_) { stiState.buckets = []; }
  const byId = new Map(stiState.buckets.map((b) => [String(b.id), b]));
  const label = (b) => { const p = b.parent_id && byId.get(String(b.parent_id)); return p ? `${p.name} › ${b.name}` : b.name; };
  sti$('#sti-group').innerHTML = '<option value="">Unfiled (no group)</option>'
    + stiState.buckets.map((b) => `<option value="${escapeHtml(String(b.id))}">${escapeHtml(label(b))}</option>`).join('')
    + '<option value="new">New group…</option>';
  sti$('#sti-group-new').hidden = true;
}

function stiReadFile(file) {
  if (file.size > 8 * 1024 * 1024) { toast('That file is over 8 MB — split it into smaller files', false); return; }
  const reader = new FileReader();
  reader.onload = () => {
    stiState.fileName = file.name;
    sti$('#sti-paste').value = String(reader.result || '');
    sti$('#sti-filename').textContent = file.name;
    stiNext(); // straight on to the columns
  };
  reader.onerror = () => toast("Couldn't read that file", false);
  reader.readAsText(file);
}

function stiGo(step) {
  stiState.step = step;
  [1, 2, 3].forEach((n) => { sti$(`#sti-step${n}`).hidden = n !== step; });
  sti$('#sti-back').hidden = step === 1 || step === 4;
  sti$('#sti-export').hidden = step !== 1;
  sti$('#sti-copy-missing').hidden = true;
  sti$('#sti-cancel').hidden = step === 4;
  sti$('#sti-next').disabled = false;
  sti$('#sti-title').textContent = step === 4 ? 'Import finished' : 'Import stockpile';
  if (step === 1) sti$('#sti-next').innerHTML = 'Next';
  if (step === 2) { sti$('#sti-next').innerHTML = '<i class="fa-solid fa-magnifying-glass"></i> Preview'; stiPaintMap(); }
  if (step === 3) stiPreview();
  if (step === 4) sti$('#sti-next').innerHTML = 'Done';
}

async function stiNext() {
  if (stiState.busy) return;
  if (stiState.step === 1) {
    const text = sti$('#sti-paste').value;
    if (!text.trim()) { toast('Choose a file or paste some rows first', false); return; }
    stiState.table = stiParseCsv(text);
    if (!stiState.table.length) { toast('No rows found in that', false); return; }
    if (stiState.table.length > STI_MAX_ROWS + 1) {
      toast(`That's more than ${fmtNum(STI_MAX_ROWS)} rows — split it into smaller files`, false); return;
    }
    stiGuess();
    stiGo(2);
  } else if (stiState.step === 2) {
    if (!stiState.map.includes('name') || !stiState.map.includes('amount')) {
      toast('Pick which column is the Name and which is the Amount', false); return;
    }
    stiBuildRows();
    if (!stiState.rows.length) { toast('No rows to import', false); return; }
    stiState.mode = (document.querySelector('input[name="sti-mode"]:checked') || {}).value || 'replace';
    stiGo(3);
  } else if (stiState.step === 3) {
    if (stiState.previewFailed) stiPreview(); else stiCommit();
  } else {
    sti$('#sti-modal').hidden = true;
  }
}

function stiPaintMap() {
  const t = stiState.table;
  const width = stiState.map.length;
  sti$('#sti-header').checked = stiState.header;
  const n = t.length - (stiState.header ? 1 : 0);
  sti$('#sti-rowcount').textContent = `${fmtNum(n)} row${n === 1 ? '' : 's'}${stiState.fileName ? ` in ${stiState.fileName}` : ''}.`;
  const opts = (sel) => STI_FIELDS.map(([v, l]) => `<option value="${v}"${v === sel ? ' selected' : ''}>${l}</option>`).join('');
  sti$('#sti-map-head').innerHTML = `<tr>${stiState.map.map((f, i) =>
    `<th><select class="form-select filter-select sti-colsel${f !== 'ignore' ? ' is-set' : ''}" data-sticol="${i}">${opts(f)}</select></th>`).join('')}</tr>`
    + (stiState.header ? `<tr class="sti-headrow">${[...Array(width).keys()].map((i) => `<th>${escapeHtml((t[0] || [])[i] || '')}</th>`).join('')}</tr>` : '');
  const body = (stiState.header ? t.slice(1) : t).slice(0, 6);
  sti$('#sti-map-body').innerHTML = body.map((r) => `<tr>${[...Array(width).keys()].map((i) =>
    `<td class="${stiState.map[i] === 'ignore' ? 'sti-dim' : ''}">${escapeHtml(r[i] || '')}</td>`).join('')}</tr>`).join('');
}

// ---- preview + import ---------------------------------------------------------------------

const stiPayloadRow = (r) => {
  const o = { name: r.name, amount: r.amount, line: r.lines[0] };
  if (r.class) o.class = r.class;
  if (r.cpu !== '') o.cpu = r.cpu;
  if (r.notes) o.notes = r.notes;
  if (r.tags) o.tags = r.tags;
  if (r.rid) o.rid = r.rid;
  return o;
};

function stiSetProgress(done, total) {
  const bar = sti$('#sti-progress');
  bar.hidden = total <= 0 || done >= total;
  sti$('#sti-progress-bar').style.width = `${total ? Math.round((done / total) * 100) : 0}%`;
}

// the server spots a resource listed twice within one batch; this does it across batches
function stiSkipRepeats() {
  const seen = new Map();
  stiState.results.forEach((r, i) => {
    if (!r || !r.resource_id || r.status === 'skipped') return;
    const first = seen.get(r.resource_id);
    if (first == null) { seen.set(r.resource_id, i); return; }
    stiState.results[i] = Object.assign({}, r, { status: 'skipped', reason: `Listed twice — row ${stiState.rows[first].lines[0]} is used` });
  });
}

// send idx (row indexes) in 500-row batches; results land on stiState.results[idx]
async function stiSend(idx, dry, extra) {
  for (let s = 0; s < idx.length; s += STI_CHUNK) {
    if (stiState.cancelled) return 'cancelled';
    const part = idx.slice(s, s + STI_CHUNK);
    stiSetProgress(s, idx.length);
    let res;
    try {
      res = await apiFetch('POST', 'api/stockpile.php?action=import', {
        data: Object.assign({ rows: part.map((i) => stiPayloadRow(stiState.rows[i])), mode: stiState.mode, dry_run: dry }, extra || {}),
      });
    } catch (e) { res = { ok: false, error: String(e) }; }
    if (!res.ok || !res.data || !Array.isArray(res.data.results)) return res.error || 'The server didn’t answer';
    res.data.results.forEach((r) => { stiState.results[part[r.i]] = r; });
  }
  if (dry) stiSkipRepeats();
  stiSetProgress(1, 1);
  return null;
}

async function stiPreview() {
  stiState.busy = true;
  stiState.cancelled = false;
  stiState.previewFailed = false;
  sti$('#sti-next').disabled = true;
  sti$('#sti-next').innerHTML = '<span class="spinner"></span> Checking…';
  sti$('#sti-prev-sub').textContent = `Matching ${fmtNum(stiState.rows.length)} resources by name — nothing is saved yet.`;
  stiState.results = [];
  sti$('#sti-chips').innerHTML = '';
  sti$('#sti-prev-body').innerHTML = '';
  const err = await stiSend(stiState.rows.map((_, i) => i), true);
  stiState.busy = false;
  if (err === 'cancelled') { sti$('#sti-modal').hidden = true; return; }
  if (err) {
    sti$('#sti-prev-sub').textContent = `Couldn't check the rows: ${err}`;
    sti$('#sti-next').innerHTML = 'Try again';
    sti$('#sti-next').disabled = false;
    stiState.previewFailed = true; // Next re-runs the preview
    return;
  }
  stiPaintPreview();
}

const stiCount = (st) => stiState.results.filter((r) => r && r.status === st).length;
const stiActionable = () => stiState.results.map((r, i) => (r && ['added', 'updated', 'promoted'].includes(r.status) ? i : -1)).filter((i) => i >= 0);

function stiPaintPreview(done) {
  const order = ['added', 'promoted', 'updated', 'unchanged', 'skipped', 'missing', 'ambiguous', 'invalid', 'notsaved'];
  const n = stiActionable().length;
  const missing = stiCount('missing');
  const merged = stiState.merged ? ` ${fmtNum(stiState.merged)} repeated row${stiState.merged === 1 ? ' was' : 's were'} added together.` : '';
  sti$('#sti-prev-sub').innerHTML = done ? done
    : (n ? `<b>${fmtNum(n)}</b> resource${n === 1 ? '' : 's'} will be saved to My Stockpile when you press Import.${merged}`
      : `Nothing to import — every row is already up to date or couldn't be matched.${merged}`);
  sti$('#sti-chips').innerHTML = order.filter((st) => stiCount(st)).map((st) =>
    `<button type="button" class="sti-chip ${STI_STATUS[st][2]}${stiState.filter === st ? ' active' : ''}" data-stifilter="${st}">${done ? STI_STATUS[st][1] : STI_STATUS[st][0]} <b>${fmtNum(stiCount(st))}</b></button>`).join('');
  const list = stiState.rows.map((r, i) => [r, stiState.results[i], i]).filter(([, res]) => res && (!stiState.filter || res.status === stiState.filter));
  // problems first, so they're the first thing seen
  const rank = { notsaved: 0, ambiguous: 1, invalid: 2, missing: 3 };
  list.sort((a, b) => (rank[a[1].status] ?? 9) - (rank[b[1].status] ?? 9) || a[2] - b[2]);
  sti$('#sti-prev-body').innerHTML = list.slice(0, STI_PREVIEW_CAP).map(([r, res, i]) => {
    const st = STI_STATUS[res.status] || [res.status, res.status, ''];
    const amt = res.old != null && res.new != null && res.old !== res.new && res.status !== 'skipped'
      ? `${fmtNum(res.old)} → <b>${fmtNum(res.new)}</b>`
      : (res.new != null ? fmtNum(res.new) : escapeHtml(r.amountRaw || '—'));
    const nameCell = res.name && r.name && res.name !== r.name ? `${escapeHtml(res.name)} <span class="sti-hint">(${escapeHtml(r.name)})</span>` : escapeHtml(r.name || '—');
    let klass = escapeHtml(res.class || r.class || '');
    if (res.class_mismatch) klass += ` <i class="fa-solid fa-triangle-exclamation sti-st-warn" title="The file says ${escapeHtml(r.class)}"></i>`;
    let status = `<span class="${st[2]}">${done ? st[1] : st[0]}</span>`;
    if (res.reason) status += ` <span class="sti-hint">${escapeHtml(res.reason)}</span>`;
    if (res.status === 'ambiguous' && !done) {
      status = `<select class="form-select filter-select sti-pick" data-stipick="${i}"><option value="">${res.candidates.length} share this name — pick one</option>${
        res.candidates.map((c) => `<option value="${c.id}">${escapeHtml(c.class)}${c.in_spawn ? ' (in spawn)' : ''}</option>`).join('')}</select>`;
    }
    return `<tr><td class="col-num sti-dim sti-hide-phone">${r.lines.slice(0, 3).join(', ')}${r.lines.length > 3 ? '…' : ''}</td><td class="col-text">${nameCell}</td><td class="col-text sti-hide-phone">${klass}</td><td class="col-num sti-amt">${amt}</td><td class="col-text">${status}</td></tr>`;
  }).join('');
  sti$('#sti-prev-more').textContent = list.length > STI_PREVIEW_CAP ? `Showing the first ${fmtNum(STI_PREVIEW_CAP)} of ${fmtNum(list.length)} rows.` : '';
  sti$('#sti-copy-missing').hidden = !missing;
  if (done) return;
  sti$('#sti-next').disabled = !n;
  sti$('#sti-next').innerHTML = `<i class="fa-solid fa-file-import"></i> Import ${fmtNum(n)}`;
}

function stiCopyMissing() {
  const names = stiState.rows.filter((_, i) => stiState.results[i] && stiState.results[i].status === 'missing')
    .map((r) => (r.class ? `${r.name}, ${r.class}` : r.name));
  if (names.length) copyTextToClipboard(names.join('\n'), `Copied ${fmtNum(names.length)} name${names.length === 1 ? '' : 's'}`);
}

async function stiCommit() {
  const idx = stiActionable();
  if (!idx.length) return;
  const extra = { tag: sti$('#sti-tag').value.trim() };
  const g = sti$('#sti-group').value;
  const name = sti$('#sti-group-new').value.trim();
  if (g === 'new' && !name) { toast('Name the new group, or pick another', false); return; }

  // busy before the first request: a second click on Import must not start a second import
  stiState.busy = true;
  stiState.cancelled = false;
  sti$('#sti-next').disabled = true;
  sti$('#sti-back').hidden = true;
  sti$('#sti-next').innerHTML = '<span class="spinner"></span> Importing…';
  // a new group is made first, so every batch files into it
  if (g === 'new') {
    let res;
    try { res = await apiFetch('POST', 'api/stockpile_buckets.php', { data: { name } }); } catch (e) { res = { ok: false, error: String(e) }; }
    if (!res.ok || !res.data || !res.data.id) {
      stiState.busy = false;
      toast(`Couldn't make the group: ${res.error || 'server error'}`, false);
      if (stiState.cancelled) { stiClose(); return; }
      sti$('#sti-back').hidden = false;
      stiPaintPreview();
      return;
    }
    stiState.buckets.push({ id: res.data.id, name });
    const opt = document.createElement('option');
    opt.value = String(res.data.id); opt.textContent = name;
    sti$('#sti-group').insertBefore(opt, sti$('#sti-group option[value="new"]'));
    sti$('#sti-group').value = String(res.data.id);
    sti$('#sti-group-new').hidden = true;
    extra.bucket_id = res.data.id;
  } else if (g) extra.bucket_id = Number(g);

  sti$('#sti-prev-sub').textContent = `Saving ${fmtNum(idx.length)} resources…`;
  // each batch's answer replaces these; any left are batches that never went
  idx.forEach((i) => { stiState.results[i] = Object.assign({}, stiState.results[i], { status: 'notsaved', reason: '' }); });
  const err = await stiSend(idx, false, extra);
  stiState.busy = false;
  const c = (st) => idx.filter((i) => stiState.results[i] && stiState.results[i].status === st).length;
  if (c('added') + c('updated') + c('promoted')) document.dispatchEvent(new CustomEvent('stockpile-imported', { detail: { added: c('added'), updated: c('updated'), promoted: c('promoted') } }));
  const parts = [];
  if (c('added')) parts.push(`${fmtNum(c('added'))} added`);
  if (c('promoted')) parts.push(`${fmtNum(c('promoted'))} moved from your wishlist`);
  if (c('updated')) parts.push(`${fmtNum(c('updated'))} updated`);
  const missing = stiCount('missing');
  if (missing) parts.push(`${fmtNum(missing)} not on the site`);
  const summary = parts.join(' · ') || 'Nothing changed';
  stiGo(4);
  sti$('#sti-step3').hidden = false;
  stiState.filter = '';
  const stopped = err === 'cancelled' ? '<br>Stopped before the end — the batches already sent are saved.'
    : err ? `<br>Stopped with an error: ${escapeHtml(err)}. The batches before it are saved; run the import again to finish (Replace is safe to repeat).` : '';
  stiPaintPreview(`<b>${escapeHtml(summary)}</b>${stopped}${missing ? '<br>Names not on the site can be added one at a time with Add resource, then imported again.' : ''}`);
  if (!err) toast(summary);
}

// ---- export -------------------------------------------------------------------------------

async function stiExport() {
  if (window.STI_SITE) { window.location.href = '/api/stockpile.php?action=export'; return; }
  let res;
  try { res = await apiFetch('GET', 'api/stockpile.php', { params: { action: 'export', format: 'json' } }); } catch (e) { res = { ok: false, error: String(e) }; }
  if (!res.ok || !res.data || typeof res.data.csv !== 'string') { toast(`Export failed: ${res.error || 'server error'}`, false); return; }
  const bridge = (window.pywebview && window.pywebview.api) || {};
  if (typeof bridge.save_text_file === 'function') {
    const r = await bridge.save_text_file(res.data.csv, res.data.filename || 'swgtracker-stockpile.csv');
    if (!r || !r.ok) { toast(`Couldn't save: ${(r && r.error) || 'unknown error'}`, false); return; }
    if (r.data && r.data.path) toast(`Saved ${fmtNum(res.data.count)} resources to ${r.data.path}`);
    return;
  }
  // older app shells can't save files: the CSV goes on the clipboard, ready to paste into a sheet
  await copyTextToClipboard(res.data.csv.replace(/^﻿/, ''), `Copied ${fmtNum(res.data.count)} resources as CSV — paste into a spreadsheet`);
}

document.addEventListener('click', (e) => {
  const b = e.target.closest('[data-sti]');
  if (!b) return;
  e.preventDefault();
  if (b.dataset.sti === 'import') stiOpen();
  else if (b.dataset.sti === 'export') stiExport();
});
