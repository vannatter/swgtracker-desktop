/* Signs page (Ideas #68, Murt_88) — colour structure names, paint-style.

   The game colours sign text with inline hex codes: \#RRGGBB, each running
   until the next code; a new line has to be a real line break pasted in — a
   typed \n shows as the letter n — so Copy for game swaps them (radial menu →
   Set Name, paste). The editor keeps the sign as plain text plus one colour per
   character: type in one box (Enter = new line), pick letters by dragging
   across the sign preview or selecting them in the text box, then click a
   colour — or Fade them between two colours. Nothing picked = whole sign.
   The game text is rebuilt with a code only where the colour changes (spaces
   and line breaks never need one). The library, with each sign's earlier
   versions, lives on the account (api/signs.php) — the website's Signs page
   runs this same file — and config.json keeps a copy for offline. */

const signsState = {
  items: [],          // [{id, title, code, created, updated, versions:[{code, at}]}]
  sel: null,          // selected sign id; null = an unsaved draft
  text: '',
  cols: [],           // '#rrggbb' per character of text
  brush: '#ffffff',   // colour for newly typed text when there's nothing to inherit
  pick: null,         // {a, b} picked character range (b exclusive), or null
  title: '',
  custom: [],         // the player's own colours ('#rrggbb', newest first), kept in config
  bg: 'dark',         // preview background: a SIGN_BGS key or '#rrggbb' (preview only, not game text)
  dirty: false,
};
// preview backgrounds, to see colours on the sign you actually placed
const SIGN_BGS = [
  ['dark', 'Dark', '#0b0d10'],
  ['wood', 'Wood', 'linear-gradient(#6b4a2b, #47301b)'],
  ['metal', 'Metal', 'linear-gradient(#6c737a, #42484e)'],
  ['stone', 'Stone', 'linear-gradient(#7a7368, #57514a)'],
  ['light', 'Light', 'linear-gradient(#efe8d6, #d9cfb6)'],
];
const signBgCss = (bg) => (/^#[0-9a-f]{6}$/i.test(bg || '') ? bg : (SIGN_BGS.find((b) => b[0] === bg) || SIGN_BGS[0])[2]);
const SIGN_VERSIONS_MAX = 10;
// the game's Set Name box: 125 characters INCLUDING the \#RRGGBB colour codes, and 3
// lines (measured by Izre Idress — 13 letters with a colour each is the most that fits)
const SIGN_MAX_CHARS = 125;
const SIGN_MAX_LINES = 3;
const SIGN_CUSTOM_MAX = 18;
// effects: colour stops spread across the picked letters
const signsFx = { mode: 'fade', stops: ['#ffcc00', '#ff0000'], fit: true };
const SIGN_FX_MAX = 6;
const SIGN_FX_MODES = [
  ['fade', 'Fade', 'Blend through the colours in order'],
  ['mirror', 'There & back', 'Blend to the last colour and back again'],
  ['alt', 'Alternate', 'Cycle the colours letter by letter'],
  ['word', 'By word', 'Each word takes the next colour'],
  ['sparkle', 'Sparkle', 'Scatter the colours at random — apply again to reshuffle'],
];
// [name, stops, style it looks best in (optional)]
const SIGN_FX_PRESETS = [
  ['Chrome', ['#ffffff', '#b8c0c8', '#555c64', '#c8d0d8', '#ffffff'], 'fade'],
  ['Gold', ['#fff2a8', '#ffcc00', '#b8860b', '#ffdd55']],
  ['Rainbow', ['#ff0000', '#ff9900', '#ffff00', '#00ff00', '#00ccff', '#9933ff'], 'fade'],
  ['Fire', ['#ffee00', '#ff6600', '#cc0000']],
  ['Ice', ['#ffffff', '#99ddff', '#0066ff']],
  ['Sunset', ['#ffcc33', '#ff6666', '#cc3399', '#663399']],
  ['Ocean', ['#00ffcc', '#0099ff', '#0033aa']],
  ['Neon', ['#ff00ff', '#00ffff']],
  ['Holo', ['#99ffff', '#ff99ff', '#ffff99', '#99ffff']],
  ['Toxic', ['#ccff00', '#00ff66', '#008844']],
];
// named colours players already know — ship part grades first, then a general palette
const SIGN_SWATCHES = [
  ['Reward part', '9999FF'], ['D ship part', '29DB35'], ['D+ ship part', '00FF00'], ['C ship part', '0096FF'],
  ['C+ ship part', '00E5E5'], ['B ship part', 'EA4DFF'], ['B+ ship part', 'FF4D6A'], ['A ship part', 'FF8C00'],
  ['A+ ship part', 'FFCC00'], null,
  ['White', 'FFFFFF'], ['Light grey', 'A0A0A0'], ['Gunmetal grey', '7D8185'], ['Dark grey', '606060'], ['Charcoal', '202020'],
  ['Red', 'FF0000'], ['Soft red', 'FF6666'], ['Tangerine', 'DD4124'], ['Orange', 'F79B00'], ['Peach', 'FFB266'],
  ['Yellow', 'FFFF00'], ['Lime', 'C8F205'], ['Green', '00FF00'], ['Mint', '00FF80'], ['Forest green', '065535'],
  ['Teal', '10898D'], ['Cyan', '00F7F7'], ['Icy blue', 'CCFFFF'], ['Cerulean blue', '98B4D4'], ['Blue', '0000FF'],
  ['Dark blue', '0E2E59'], ['Purple', '6600CC'], ['Lavender', 'CC99FF'], ['Pink', 'FF007F'], ['Light pink', 'F7B0BB'],
  ['Tan', 'CBAE88'], ['Brown', '623100'],
];

const signIsBlank = (ch) => !ch.trim();
const signSafeCol = (c) => (/^#[0-9a-f]{6}$/.test(c) ? c : '#ffffff');

// ---- game text <-> text + colours ----
function signParse(code) {
  let text = '', col = '#ffffff';
  const cols = [];
  // a line break is a typed \n (saved signs, older pastes) or a real one (Notepad, the game)
  const re = /\\#([0-9a-fA-F]{6})|\\n|\r\n?|\n/g;
  let last = 0, m;
  const add = (s) => { text += s; for (let k = 0; k < s.length; k++) cols.push(col); };
  while ((m = re.exec(code || ''))) {
    add(code.slice(last, m.index));
    if (m[1]) col = `#${m[1].toLowerCase()}`; else add('\n');
    last = re.lastIndex;
  }
  add((code || '').slice(last));
  return { text, cols };
}

function signBuild(text, cols) {
  let out = '', cur = null;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch === '\n') { out += '\\n'; continue; }
    if (signIsBlank(ch)) { out += ch; continue; }
    const h = signSafeCol(cols[i]).slice(1).toUpperCase();
    if (h !== cur) { out += `\\#${h}`; cur = h; }
    out += ch;
  }
  return out.trim() ? out : '';
}

const signCurCode = () => signBuild(signsState.text, signsState.cols);
// what Copy for game puts on the clipboard: the game prints a typed \n as the letter n
// (Izre), but a real line break pasted in works (Danvar, from Notepad) — so line breaks go
// out as Notepad's CR+LF. Saved signs keep the \n form.
const signGameText = (code) => code.replace(/\\n/g, '\r\n');

// coloured runs as HTML; oneLine shows line breaks as a muted ↵ (list / version rows)
function signPreviewHtml(code, oneLine) {
  const { text, cols } = signParse(code);
  let html = '', run = '', runCol = null;
  const flush = () => { if (run) html += `<span style="color:${runCol || '#ffffff'}">${escapeHtml(run)}</span>`; run = ''; };
  for (let i = 0; i < text.length; i++) {
    if (text[i] === '\n') { flush(); html += oneLine ? '<span class="sign-br-mark">↵</span>' : '<br>'; continue; }
    const c = signSafeCol(cols[i]);
    if (c !== runCol && !signIsBlank(text[i])) { flush(); runCol = c; }
    run += text[i];
  }
  flush();
  return html || '<span class="sign-placeholder">Your sign</span>';
}

// n colours blended evenly through the stops
function signFadeCols(stops, n) {
  const hex = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
  const rgb = stops.map(hex);
  if (rgb.length === 1) return Array(n).fill(stops[0]);
  return Array.from({ length: n }, (_, k) => {
    const pos = (n > 1 ? k / (n - 1) : 0) * (rgb.length - 1);
    const i = Math.min(Math.floor(pos), rgb.length - 2), t = pos - i;
    return `#${rgb[i].map((v, c) => Math.round(v + (rgb[i + 1][c] - v) * t).toString(16).padStart(2, '0')).join('')}`;
  });
}

// colours for n letters under an effect; words[k] = word number of letter k (By word)
function signFxCols(mode, stops, n, words, rnd) {
  if (mode === 'sparkle') {
    const r = rnd || Math.random;
    return Array.from({ length: n }, () => stops[Math.floor(r() * stops.length)]);
  }
  if (mode === 'alt') return Array.from({ length: n }, (_, k) => stops[k % stops.length]);
  if (mode === 'word') return Array.from({ length: n }, (_, k) => stops[(words ? words[k] : k) % stops.length]);
  if (mode === 'mirror') return signFadeCols([...stops, ...stops.slice(0, -1).reverse()], n);
  return signFadeCols(stops, n);
}

// ---- library: on the account (api/signs.php), so it follows the player between
// machines and the website (Danvar); config.json keeps a copy for when the site
// can't be reached. The website runs this same file (swgtracker js/signs-core.js)
// with a shim for api()/apiFetch — there SIGNS_WEB is set and nothing is cached.
let signsRemote = false;   // the account answered this session — saves go there
const signsCleanCols = (cs) => (Array.isArray(cs) ? cs.filter((c) => /^#[0-9a-f]{6}$/.test(c)) : []);
const signsOnWeb = () => typeof SIGNS_WEB !== 'undefined' && SIGNS_WEB;

async function loadSigns() {
  let local = [], custom = [], synced = false;
  try {
    const res = await api().get_config();
    if (res.ok) {
      local = Array.isArray(res.data.signs_library) ? res.data.signs_library : [];
      custom = signsCleanCols(res.data.signs_custom_colours);
      synced = !!res.data.signs_synced;
    }
  } catch (_) { /* no cache */ }
  signsState.items = local;
  signsState.custom = custom;
  let r = null;
  try { r = await apiFetch('GET', 'api/signs.php'); } catch (_) { r = null; }
  if (r && r.ok && r.data && Array.isArray(r.data.signs)) {
    signsRemote = true;
    let data = r.data;
    // this machine's first sync brings up every sign kept here; after that only the
    // ones saved while the site was out of reach (so a sign deleted elsewhere stays gone)
    const up = synced ? local.filter((x) => x.unsynced) : local;
    let ok = true;
    if (up.length) {
      const u = await apiFetch('POST', 'api/signs.php', { data: { action: 'import', signs: up } });
      if (u.ok && u.data && Array.isArray(u.data.signs)) data = u.data; else ok = false;
    }
    if (!synced && custom.length && !(data.custom || []).length) {
      const c = await apiFetch('POST', 'api/signs.php', { data: { action: 'custom', colours: custom } });
      if (c.ok) data = { ...data, custom };
    }
    // anything that didn't make it up stays (and goes up next time) — the account's
    // list never wipes a sign kept here
    const there = new Set(data.signs.map((x) => x.id));
    const left = up.filter((x) => !there.has(x.id)).map((x) => ({ ...x, unsynced: true }));
    if (left.length) ok = false;
    signsState.items = [...data.signs, ...left];
    signsState.custom = signsCleanCols(data.custom).length ? signsCleanCols(data.custom) : custom;
    await signsCache(ok);
  } else if (signsOnWeb()) {
    toast((r && r.error) || 'Your signs could not be loaded — try again', false);
  }
  if (!signsSelected() && signsState.items.length && !signsState.dirty) signsOpen(signsNewest()?.id || null);
  renderSigns();
}

// the offline copy (app only; the website shim's set_config does nothing)
async function signsCache(synced) {
  try {
    await api().set_config('signs_library', signsState.items);
    await api().set_config('signs_custom_colours', signsState.custom);
    if (synced) await api().set_config('signs_synced', true);
  } catch (_) { /* cache only */ }
}

// op: { sign } saved or added, { del: id } deleted
async function signsSave(op = {}) {
  let r = { ok: true };
  if (signsRemote) {
    r = op.del ? await apiFetch('POST', 'api/signs.php', { data: { action: 'delete', id: op.del } })
      : op.sign ? await apiFetch('POST', 'api/signs.php', { data: { action: 'save', sign: op.sign } }) : r;
  }
  // a save that didn't reach the account goes up on the next load
  if (op.sign) { if (r.ok && signsRemote) delete op.sign.unsynced; else op.sign.unsynced = true; }
  if (!r.ok) toast(signsOnWeb() ? (r.error || 'Saving failed — try again') : 'Couldn\'t reach your account — kept on this machine for now', false);
  await signsCache(false);
  return r.ok;
}

const signsSelected = () => signsState.items.find((s) => s.id === signsState.sel) || null;
const signsNewest = () => [...signsState.items].sort((a, b) => (b.updated || 0) - (a.updated || 0))[0];
const signsPlain = (code) => signParse(code).text.replace(/\n/g, ' ');

function signsLoadCode(code) {
  const { text, cols } = signParse(code || '');
  signsState.text = text;
  signsState.cols = cols;
  signsState.pick = null;
  for (let i = text.length - 1; i >= 0; i--) {
    if (!signIsBlank(text[i])) { signsState.brush = cols[i]; break; }
  }
}

function signsOpen(id) {
  const s = signsState.items.find((x) => x.id === id) || null;
  signsState.sel = s ? s.id : null;
  signsLoadCode(s ? s.code : '');
  if (s) signsState.bg = s.bg || 'dark';   // a new sign keeps the last background
  signsState.title = s ? (s.title || '') : '';
  signsState.dirty = false;
}

async function signsCommit() {
  const code = signCurCode();
  if (!code) { toast('Type some sign text first', false); return; }
  let s = signsSelected();
  if (!s) {
    s = { id: `s${Date.now()}${Math.floor(Math.random() * 1000)}`, title: '', code: '', created: Date.now(), versions: [] };
    signsState.items.push(s);
    signsState.sel = s.id;
  }
  if (s.code && s.code !== code) {
    s.versions = [{ code: s.code, at: s.updated || Date.now() }, ...(s.versions || []).filter((v) => v.code !== code)]
      .map((v) => ({ code: v.code, at: v.at })).slice(0, SIGN_VERSIONS_MAX);
  }
  s.code = code;
  delete s.segs;
  s.bg = signsState.bg;
  s.title = signsState.title.trim();
  s.updated = Date.now();
  signsState.dirty = false;
  const ok = await signsSave({ sign: s });
  renderSigns();
  if (ok) toast('Sign saved');
}

// ---- render ----
function renderSigns() {
  renderSignsList();
  renderSignEditor();
}

function renderSignsList() {
  const filter = ($('#signs-search').value || '').toLowerCase();
  const items = [...signsState.items]
    .filter((s) => !filter || `${s.title} ${signsPlain(s.code)}`.toLowerCase().includes(filter))
    .sort((a, b) => (b.updated || 0) - (a.updated || 0));
  $('#signs-list').innerHTML = (signsState.sel === null && signsState.dirty
    ? `<div class="notes-item notes-item-sel"><div class="notes-item-title">New sign</div><div class="notes-item-sub">not saved yet</div></div>` : '')
    + (items.map((s) => `
    <div class="notes-item ${s.id === signsState.sel ? 'notes-item-sel' : ''}" data-signid="${escapeHtml(s.id)}">
      <div class="notes-item-title sign-list-preview" style="background:${signBgCss(s.bg)}">${signPreviewHtml(s.code, true)}</div>
      <div class="notes-item-sub">${s.title ? `<span class="notes-item-char">${escapeHtml(s.title)}</span>` : ''}
        ${fmtAgoTip(Math.round((s.updated || 0) / 1000))}</div>
    </div>`).join('')
    || (signsState.items.length ? '<div class="empty-state is-compact">Nothing matches that search.</div>'
      : '<div class="empty-state is-compact">Saved signs show up here — with their earlier versions, so you can always go back.</div>'));
}

function renderSignEditor() {
  $('#sign-f-title').value = signsState.title;
  $('#sign-f-text').value = signsState.text;
  signsFitText();
  const cut = SIGN_SWATCHES.indexOf(null);
  const sw = (list) => list.map((x) =>
    `<button type="button" class="sign-swatch" data-swatch="#${x[1].toLowerCase()}" style="background:#${x[1]}" title="${x[0]} — \\#${x[1]}"></button>`).join('');
  $('#sign-swatches').innerHTML = `<div class="sign-sw-label">Ship part grades</div><div class="sign-swatches">${sw(SIGN_SWATCHES.slice(0, cut))}</div>
    <div class="sign-sw-label">Palette</div><div class="sign-swatches">${sw(SIGN_SWATCHES.slice(cut + 1))}</div>`;
  renderSignCustom();
  renderSignBgs();
  renderSignOutput(true);
  renderSignVersions();
  $('#sign-del').hidden = !signsSelected();
  $('#sign-dup').disabled = !signCurCode();
}

function renderSignBgs() {
  const cur = signsState.bg, custom = /^#/.test(cur);
  $('#sign-bgs').innerHTML = SIGN_BGS.map(([k, name, css]) =>
    `<button type="button" class="sign-bg${k === cur ? ' is-on' : ''}" data-signbg="${k}" title="${name} sign"><span style="background:${css}"></span>${name}</button>`).join('')
    + `<label class="sign-bg${custom ? ' is-on' : ''}" title="Any background colour"><input type="color" id="sign-bg-custom" value="${custom ? escapeHtml(cur) : '#203040'}">Custom</label>`;
  $('#sign-preview').style.background = signBgCss(cur);
}

function renderSignCustom() {
  const cs = signsState.custom;
  $('#sign-custom-label').innerHTML = `My colours${cs.length ? ' <button type="button" class="sign-pick-clear" data-customclear title="Remove all your colours">Clear</button>' : ''}`;
  $('#sign-custom-list').innerHTML = cs.map((c) =>
    `<span class="sign-swatch-wrap"><button type="button" class="sign-swatch" data-swatch="${c}" style="background:${c}" title="Your colour — \\#${c.slice(1).toUpperCase()}"></button>`
    + `<button type="button" class="sign-swatch-x" data-customdel="${c}" title="Remove from my colours"><i class="fa-solid fa-xmark"></i></button></span>`).join('');
}

async function signsSaveCustom() {
  if (signsRemote) {
    const r = await apiFetch('POST', 'api/signs.php', { data: { action: 'custom', colours: signsState.custom } });
    if (!r.ok && signsOnWeb()) toast(r.error || 'Saving your colours failed', false);
  }
  await signsCache(false);
}

function signsFitCode() {
  const ta = $('#sign-f-code');
  ta.style.height = 'auto';
  if (!ta.scrollHeight) return;   // page not on screen yet — rows="2" until it is
  ta.style.height = `${ta.scrollHeight + 2}px`;
}

// the text box grows with the sign so every line stays visible
function signsFitText() {
  const ta = $('#sign-f-text');
  ta.style.height = 'auto';
  ta.style.height = `${ta.scrollHeight + 2}px`;
}

// the sign preview doubles as the paint surface: one span per character
function renderSignPreview() {
  const { text, cols } = signsState;
  $('#sign-preview').innerHTML = text.trim()
    ? text.split('').map((ch, i) => (ch === '\n' ? '<br>'
      : `<span data-i="${i}" style="color:${signSafeCol(cols[i])}">${escapeHtml(ch)}</span>`)).join('')
    : '<span class="sign-placeholder">Your sign</span>';
  renderSignPick();
}

function renderSignPick() {
  const p = signsState.pick;
  $('#sign-preview').querySelectorAll('[data-i]').forEach((el) => {
    const i = safeInt(el.dataset.i);
    el.classList.toggle('sign-ch-pick', !!p && i >= p.a && i < p.b);
  });
  const n = p ? [...signsState.text.slice(p.a, p.b)].filter((ch) => !signIsBlank(ch)).length : 0;
  $('#sign-hint').innerHTML = n
    ? `<b>${n}</b> letter${n === 1 ? '' : 's'} picked <button type="button" class="sign-pick-clear" data-pickclear>Pick none</button>`
    : (signsState.text.trim()
      ? 'Drag across letters (or select them in the text box) to colour just those.'
      : 'Type your sign below, then click a colour.');
}

// '' when the sign fits the game's Set Name box, else what's over
function signOverLimit() {
  const len = signCurCode().length;
  const lines = signsState.text.split('\n').length;
  const out = [];
  if (len > SIGN_MAX_CHARS) out.push(`over the game's ${SIGN_MAX_CHARS}-character limit by ${len - SIGN_MAX_CHARS}`);
  if (lines > SIGN_MAX_LINES) out.push(`over the game's ${SIGN_MAX_LINES}-line limit`);
  return out.join(' and ');
}

// rawToo=false while the player is typing in the game-text field itself
function renderSignOutput(rawToo) {
  const code = signCurCode();
  renderSignPreview();
  // the box shows what the game gets: real line breaks, never a typed \n (it prints as n)
  if (rawToo) { $('#sign-f-code').value = code.replace(/\\n/g, '\n'); signsFitCode(); }
  const plain = signsState.text.replace(/\n/g, '').length;
  const lines = signsState.text.split('\n').length;
  const over = signOverLimit();
  const cnt = $('#sign-count');
  cnt.textContent = code
    ? `${code.length}/${SIGN_MAX_CHARS} characters · ${lines}/${SIGN_MAX_LINES} lines — ${plain} letters${code.length > plain ? ` + ${code.length - plain} for colour and line codes` : ''}`
      + (over ? ` — ${over}, the game cuts off the rest` : '')
    : '';
  cnt.classList.toggle('is-over', !!code && !!over);
  $('#sign-copy').disabled = !code;
  $('#sign-dup').disabled = !code;
  $('#sign-save').disabled = !signsState.dirty;
  $('#sign-save').classList.toggle('btn-accent', signsState.dirty);
}

function renderSignVersions() {
  const s = signsSelected();
  const vs = (s && s.versions) || [];
  $('#sign-versions').hidden = !vs.length;
  $('#sign-versions-n').textContent = vs.length;
  $('#sign-versions-list').innerHTML = vs.map((v, i) => `
    <div class="sign-version">
      <span class="sign-version-preview" style="background:${signBgCss(s.bg)}">${signPreviewHtml(v.code, true)}</span>
      <span class="sign-version-at">${fmtAgoTip(Math.round((v.at || 0) / 1000))}</span>
      <button type="button" class="btn btn-sm btn-outline-secondary" data-signver="${i}" title="Load this version into the editor — Save to keep it">Restore</button>
    </div>`).join('');
}

function signsMarkDirty() {
  const wasDraftClean = signsState.sel === null && !signsState.dirty;
  signsState.dirty = true;
  if (wasDraftClean) renderSignsList();   // shows the "New sign" row (editor keeps focus)
}

// picked range, or the whole sign
const signsRange = () => signsState.pick || { a: 0, b: signsState.text.length };

function signsPaint(col) {
  const { a, b } = signsRange();
  for (let i = a; i < b; i++) signsState.cols[i] = col;
  signsState.brush = col;
  signsMarkDirty();
  renderSignOutput(true);
}

function signsFade() {
  const { a, b } = signsRange();
  const idx = [], words = [];
  let w = -1, gap = true;
  for (let i = a; i < b; i++) {
    if (signIsBlank(signsState.text[i])) { gap = true; continue; }
    if (gap) { w++; gap = false; }
    idx.push(i);
    words.push(w);
  }
  if (idx.length < 2) { toast('Pick at least two letters for an effect', false); return; }
  const before = signsState.cols.slice();
  // g letters share a colour; g = 1 is the full effect. Every colour change costs an
  // 8-character code the game counts, so with Fit on the effect coarsens until the
  // sign fits the limit (Danvar) — By word already colours whole words, so it's left be
  const paint = (g) => {
    signsState.cols = before.slice();
    const n = Math.ceil(idx.length / g);
    const cols = signFxCols(signsFx.mode, signsFx.stops, n, words.filter((_, k) => k % g === 0));
    idx.forEach((i, k) => { signsState.cols[i] = cols[Math.floor(k / g)]; });
  };
  let g = 1;
  paint(1);
  if (signsFx.fit && signsFx.mode !== 'word' && signCurCode().length > SIGN_MAX_CHARS) {
    let fit = 0;
    for (let t = 2; Math.ceil(idx.length / t) >= 2; t++) {
      paint(t);
      if (signCurCode().length <= SIGN_MAX_CHARS) { fit = t; break; }
    }
    if (fit) g = fit;
    else paint(1);   // too long even with two colours — the text itself is over; the counter says so
  }
  signsMarkDirty();
  renderSignOutput(true);
  if (g > 1) toast(`Fitted to the game's ${SIGN_MAX_CHARS}-character limit — one colour every ${g} letters`);
}

function renderSignFx() {
  $('#sign-fx-mode').innerHTML = SIGN_FX_MODES.map(([k, name]) =>
    `<option value="${k}"${k === signsFx.mode ? ' selected' : ''}>${name}</option>`).join('');
  $('#sign-fx-mode').title = (SIGN_FX_MODES.find((m) => m[0] === signsFx.mode) || [])[2] || '';
  const many = signsFx.stops.length > 2;
  $('#sign-fx-stops').innerHTML = signsFx.stops.map((c, i) =>
    `<span class="sign-swatch-wrap sign-fx-stop"><input type="color" class="sign-fade-col" data-fxstop="${i}" value="${c}" title="Colour ${i + 1}">`
    + (many ? `<button type="button" class="sign-swatch-x" data-fxdel="${i}" title="Remove this colour"><i class="fa-solid fa-xmark"></i></button>` : '') + '</span>'
    + (i < signsFx.stops.length - 1 ? '<i class="fa-solid fa-arrow-right sign-fade-arrow"></i>' : '')).join('')
    + (signsFx.stops.length < SIGN_FX_MAX ? '<button type="button" class="btn btn-icon sign-fx-add" data-fxadd title="Add another colour"><i class="fa-solid fa-plus"></i></button>' : '');
  $('#sign-fx-presets').innerHTML = SIGN_FX_PRESETS.map(([name, st], i) =>
    `<button type="button" class="sign-fx-dot" data-fxpreset="${i}" title="${name}" style="background:linear-gradient(135deg, ${st.join(', ')})"></button>`).join('');
  renderSignFxBar();
}

// a strip showing what the effect does across a sample word
function renderSignFxBar() {
  const n = 24;
  let seed = 7;
  const rnd = () => ((seed = (seed * 9301 + 49297) % 233280) / 233280);   // steady strip for Sparkle
  const cols = signFxCols(signsFx.mode, signsFx.stops, n, Array.from({ length: n }, (_, k) => Math.floor(k / 6)), rnd);
  $('#sign-fx-bar').style.background = `linear-gradient(90deg, ${cols.map((c, k) => `${c} ${(k / n) * 100}%, ${c} ${((k + 1) / n) * 100}%`).join(', ')})`;
}

// keep colours lined up with the text after an edit: new characters take the
// colour of the one before them (or after, at the start; or the brush)
function signsTextEdited(nw) {
  const old = signsState.text, oc = signsState.cols;
  let p = 0;
  while (p < old.length && p < nw.length && old[p] === nw[p]) p++;
  let s = 0;
  while (s < old.length - p && s < nw.length - p && old[old.length - 1 - s] === nw[nw.length - 1 - s]) s++;
  const inherit = p > 0 ? oc[p - 1] : (oc.length ? oc[0] : signsState.brush);
  const ins = Array(nw.length - p - s).fill(inherit || signsState.brush);
  signsState.cols = [...oc.slice(0, p), ...ins, ...oc.slice(old.length - s)];
  signsState.text = nw;
}

// ---- wiring ----
function initSignsPage() {
  if (!$('#page-signs')) return;
  $('#signs-search').addEventListener('input', renderSignsList);
  $('#signs-new').addEventListener('click', async () => {
    if (signsState.dirty && signCurCode()) await signsCommit();
    signsOpen(null);
    renderSigns();
    $('#sign-f-text').focus();
  });
  $('#signs-list').addEventListener('click', async (e) => {
    const row = e.target.closest('[data-signid]');
    if (!row || row.dataset.signid === signsState.sel) return;
    if (signsState.dirty && signCurCode()) await signsCommit();
    signsOpen(row.dataset.signid);
    renderSigns();
  });
  $('#sign-f-title').addEventListener('input', (e) => { signsState.title = e.target.value; signsMarkDirty(); renderSignOutput(true); });

  // text box: typing keeps colours aligned; a selection here is a pick
  const ta = $('#sign-f-text');
  const pickFromTa = () => {
    signsState.pick = ta.selectionStart !== ta.selectionEnd ? { a: ta.selectionStart, b: ta.selectionEnd } : null;
    renderSignPick();
  };
  ta.addEventListener('input', () => {
    signsTextEdited(ta.value);
    signsFitText();
    signsState.pick = null;
    signsMarkDirty();
    renderSignOutput(true);
  });
  ['select', 'mouseup', 'keyup'].forEach((t) => ta.addEventListener(t, pickFromTa));

  // sign preview: drag across letters to pick them, double-click picks a word
  const pv = $('#sign-preview');
  let anchor = null;
  const chAt = (e) => { const el = e.target.closest('[data-i]'); return el ? safeInt(el.dataset.i) : null; };
  pv.addEventListener('mousedown', (e) => {
    const i = chAt(e);
    if (i === null) { signsState.pick = null; renderSignPick(); return; }
    e.preventDefault();
    anchor = e.shiftKey && signsState.pick ? signsState.pick.a : i;
    signsState.pick = { a: Math.min(anchor, i), b: Math.max(anchor, i) + 1 };
    renderSignPick();
  });
  pv.addEventListener('mouseover', (e) => {
    if (anchor === null || !(e.buttons & 1)) return;
    const i = chAt(e);
    if (i === null) return;
    signsState.pick = { a: Math.min(anchor, i), b: Math.max(anchor, i) + 1 };
    renderSignPick();
  });
  document.addEventListener('mouseup', () => { anchor = null; });
  pv.addEventListener('dblclick', (e) => {
    const i = chAt(e), t = signsState.text;
    if (i === null || signIsBlank(t[i])) return;
    let a = i, b = i + 1;
    while (a > 0 && !signIsBlank(t[a - 1])) a--;
    while (b < t.length && !signIsBlank(t[b])) b++;
    signsState.pick = { a, b };
    renderSignPick();
  });
  $('#sign-hint').addEventListener('click', (e) => {
    if (e.target.closest('[data-pickclear]')) { signsState.pick = null; renderSignPick(); }
  });

  // colours
  $('#sign-swatches').addEventListener('click', (e) => {
    const b = e.target.closest('[data-swatch]');
    if (b) signsPaint(b.dataset.swatch);
  });
  $('#sign-custom').addEventListener('input', (e) => signsPaint(e.target.value.toLowerCase()));
  // settled on a colour (picker closed) → keep it in My colours
  $('#sign-custom').addEventListener('change', (e) => {
    const c = e.target.value.toLowerCase();
    signsState.custom = [c, ...signsState.custom.filter((x) => x !== c)].slice(0, SIGN_CUSTOM_MAX);
    renderSignCustom();
    signsSaveCustom();
  });
  $('#sign-custom-box').addEventListener('click', (e) => {
    const del = e.target.closest('[data-customdel]');
    if (del) {
      signsState.custom = signsState.custom.filter((x) => x !== del.dataset.customdel);
    } else if (e.target.closest('[data-customclear]')) {
      if (!confirmArm(e.target.closest('button'), 'Click again to remove all your colours')) return;
      signsState.custom = [];
    } else {
      const b = e.target.closest('[data-swatch]');
      if (b) signsPaint(b.dataset.swatch);
      return;
    }
    renderSignCustom();
    signsSaveCustom();
  });
  $('#sign-fade-go').addEventListener('click', signsFade);
  $('#sign-fx-fit').addEventListener('change', (e) => { signsFx.fit = e.target.checked; });
  const fxBox = $('#sign-fx-panel');
  fxBox.addEventListener('click', (e) => {
    const add = e.target.closest('[data-fxadd]');
    const del = e.target.closest('[data-fxdel]'), pre = e.target.closest('[data-fxpreset]');
    if (add) signsFx.stops.push(signsFx.stops[0]);
    else if (del) signsFx.stops.splice(safeInt(del.dataset.fxdel), 1);
    else if (pre) {
      const p = SIGN_FX_PRESETS[safeInt(pre.dataset.fxpreset)];
      signsFx.stops = [...p[1]];
      if (p[2]) signsFx.mode = p[2];
    }
    else return;
    renderSignFx();
  });
  $('#sign-fx-mode').addEventListener('change', (e) => { signsFx.mode = e.target.value; renderSignFx(); });
  fxBox.addEventListener('input', (e) => {
    const st = e.target.closest('[data-fxstop]');
    if (!st) return;
    signsFx.stops[safeInt(st.dataset.fxstop)] = st.value.toLowerCase();
    renderSignFxBar();
  });
  renderSignFx();
  const setBg = (bg) => { signsState.bg = bg; signsMarkDirty(); renderSignBgs(); renderSignOutput(true); };
  $('#sign-bgs').addEventListener('click', (e) => { const b = e.target.closest('[data-signbg]'); if (b) setBg(b.dataset.signbg); });
  $('#sign-bgs').addEventListener('input', (e) => { if (e.target.id === 'sign-bg-custom') setBg(e.target.value.toLowerCase()); });

  $('#sign-f-code').addEventListener('input', (e) => {
    signsLoadCode(e.target.value);
    signsFitCode();
    ta.value = signsState.text;
    signsFitText();
    signsMarkDirty();
    renderSignOutput(false);
  });
  $('#sign-copy').addEventListener('click', () => {
    const code = signCurCode();
    if (!code) return;
    const over = signOverLimit();
    copyTextToClipboard(signGameText(code), over
      ? `Sign copied, but it's ${over} — the game will cut it short`
      : 'Sign copied — in game: radial menu → Set Name, then paste');
  });
  $('#sign-save').addEventListener('click', signsCommit);
  $('#page-signs').addEventListener('keydown', (e) => {
    if ((e.metaKey || e.ctrlKey) && e.key === 's') { e.preventDefault(); if (signsState.dirty) signsCommit(); }
    if (e.key === 'Escape' && signsState.pick && e.target !== ta) { signsState.pick = null; renderSignPick(); }
  });
  $('#sign-versions-list').addEventListener('click', (e) => {
    const b = e.target.closest('[data-signver]');
    const v = b && (signsSelected()?.versions || [])[safeInt(b.dataset.signver)];
    if (!v) return;
    signsLoadCode(v.code);
    ta.value = signsState.text;
    signsFitText();
    signsState.dirty = true;
    renderSignOutput(true);
    toast('Earlier version loaded — Save to keep it');
  });
  // duplicate what's in the editor (unsaved edits included) as a new saved sign;
  // the original keeps its last saved state
  $('#sign-dup').addEventListener('click', async () => {
    const code = signCurCode();
    if (!code) return;
    const base = signsState.title.trim() || signsPlain(code).trim().slice(0, 40);
    const copy = { id: `s${Date.now()}${Math.floor(Math.random() * 1000)}`, title: `${base} (copy)`.slice(0, 60), code,
      bg: signsState.bg, created: Date.now(), updated: Date.now(), versions: [] };
    signsState.items.push(copy);
    await signsSave({ sign: copy });
    signsOpen(copy.id);
    renderSigns();
    toast('Copy saved — editing the copy now');
  });
  $('#sign-del').addEventListener('click', async (e) => {
    const s = signsSelected();
    if (!s) return;
    if (!confirmArm(e.target.closest('button'), 'Click again to delete this sign')) return;
    signsState.items = signsState.items.filter((x) => x.id !== s.id);
    await signsSave({ del: s.id });
    signsOpen(signsNewest()?.id || null);
    renderSigns();
  });
  renderSigns();
}
