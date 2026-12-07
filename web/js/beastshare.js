/* Share beast builds (Ideas #48) — pass a pet build to another Beast Master as a
   short code, and open someone else's next to your own.

   A "build" is everything in the three Beasts calculators (Incubator sessions +
   Legacy DNA, Mutation inputs, Hydrolase hardware/consumables) — together they're
   how a BM plans a pet. The code is self-contained: SWGT-BEAST1.<base64url JSON>
   of the raw input strings in fixed field order, plus an optional name. No server
   storage, so it works pasted into Discord, a forum or in-game mail, and the
   decoder pulls the code out of whatever message it came in.

   Opening a code shows their build beside yours (headline results, then just the
   inputs that differ) before anything changes; Load their build swaps it into
   the calculators with an Undo. Scoring uses beastcalc.js's pure incCompute /
   mutCompute / hyCompute, so the numbers are exactly what the calculators show. */

const BSH_PREFIX = 'SWGT-BEAST1.';
const BSH_RE = /SWGT-BEAST1\.([A-Za-z0-9_-]{8,4000})/;
const BSH_PAGES = ['incubator', 'mutation', 'hydro'];
const BSH_STORES = [['i', 'bc_incubator', () => INC_ALL_IDS, 'inc_'], ['m', 'bc_mutation', () => MUT_KEYS, 'mut_'], ['h', 'bc_hydro', () => HY_IDS, 'hy_']];
const bsh = { theirs: null, undo: null };

// ---- encode / decode ----
function bshB64(str) {
  let bin = '';
  new TextEncoder().encode(str).forEach((b) => { bin += String.fromCharCode(b); });
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
function bshUnB64(s) {
  const b64 = s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4);
  const bin = atob(b64);
  return new TextDecoder().decode(Uint8Array.from(bin, (c) => c.charCodeAt(0)));
}

// the build on screen now: { name, i: {iq_1: '26', ...}, m: {...}, h: {...} }
function bshCurrent() {
  const b = { name: '' };
  BSH_STORES.forEach(([k, store, ids, prefix]) => {
    let saved = {};
    try { saved = JSON.parse(localStorage.getItem(store) || '{}') || {}; } catch (_) { saved = {}; }
    const o = {};
    ids().forEach((id) => { const el = document.getElementById(prefix + id); o[id] = el ? el.value : (saved[id] ?? ''); });
    b[k] = o;
  });
  return b;
}

function bshEncode(build) {
  const pack = { v: 1 };
  if (build.name) pack.n = build.name;
  BSH_STORES.forEach(([k, , ids]) => { pack[k] = ids().map((id) => String(build[k][id] ?? '')); });
  return BSH_PREFIX + bshB64(JSON.stringify(pack));
}

// text that contains a code -> build, or null. Everything is clipped and checked:
// the values only ever go into input boxes and through escapeHtml, but a bad
// paste should say so rather than half-load.
function bshDecode(text) {
  const m = BSH_RE.exec(String(text || ''));
  if (!m) return null;
  let pack;
  try { pack = JSON.parse(bshUnB64(m[1])); } catch (_) { return null; }
  if (!pack || pack.v !== 1) return null;
  const b = { name: String(pack.n || '').slice(0, 40) };
  for (const [k, , ids] of BSH_STORES) {
    const list = ids();
    if (!Array.isArray(pack[k]) || pack[k].length !== list.length) return null;
    b[k] = {};
    list.forEach((id, n) => { b[k][id] = String(pack[k][n] ?? '').slice(0, 60); });
  }
  if (!['yes', 'no'].includes(b.i.legacy)) b.i.legacy = 'no';
  if (!['1', '2', '3'].includes(b.h.stage)) b.h.stage = '1';
  return b;
}

// ---- scoring + text ----
function bshScore(b) {
  const inc = incCompute(b.i); const mut = mutCompute(b.m); const hy = hyCompute(b.h);
  return {
    dps: `${inc.finalBonus.toFixed(1)}%`,
    dpsSub: `${inc.dpsSum.toFixed(4)} of ${inc.need.toFixed(2)}`,
    legacy: inc.legacy ? 'Yes' : 'No',
    lyase: inc.lyMaxed ? '+4.8 / +48.0' : `+${(inc.lySum / 10).toFixed(2)} / +${inc.lySum.toFixed(1)}`,
    mut: `${mut.chance}%`,
    hyRange: `${hy.fmt(hy.finalP[0])} to ${hy.fmt(hy.finalP[1])}`,
    hyChance: `${hy.pct}% for ${hy.fmt(hy.target)}p+`,
  };
}
function bshShareText(b) {
  const s = bshScore(b);
  return `Beast build${b.name ? ` "${b.name}"` : ''}: ${s.dps} DPS/Armor${s.legacy === 'Yes' ? ' (Legacy DNA)' : ''}, ${s.lyase} lyase, `
    + `${s.mut} mutation chance, ${s.hyChance} hydro\n`
    + 'Open it in SWG Tracker Desktop (Beasts > any calculator > Open a build):\n'
    + bshEncode(b);
}

// friendly labels for the "inputs that differ" list
const BSH_HY_LABELS = { input_p: 'Start enzyme purity', input_m: 'Start enzyme mutagen', stage: 'Starting stage', ge: 'GE expertise',
  target: 'Target purity', cent_p: 'Centrifuge purity', cent_m: 'Centrifuge mutagen', proc_p: 'Processor purity', proc_m: 'Processor mutagen',
  reproc_p: 'Re-Processor purity', reproc_m: 'Re-Processor mutagen', tray_p: 'Tray purity', tray_m: 'Tray mutagen',
  canister_p: 'Canister purity', canister_m: 'Canister mutagen', capsule_p: 'Capsule purity', capsule_m: 'Capsule mutagen' };
const BSH_INC_LABELS = { iq: 'Incubation Quality', iqr: 'Incubator Quality Rating', fem: 'Focused Enzyme Manipulation',
  geo: 'Geothermal Energy OQ', top: 'Top Isomerase %', bot: 'Bottom Isomerase %' };
function bshLabel(k, id) {
  if (k === 'h') return `Hydro: ${BSH_HY_LABELS[id] || id}`;
  if (k === 'm') { const f = MUT_FIELDS.find((x) => x[0] === id); return `Mutation: ${f ? f[1] : id}`; }
  if (id === 'legacy') return 'Incubator: Legacy DNA';
  const [key, s] = id.split('_');
  return `Incubator: ${BSH_INC_LABELS[key] || key}, session ${s}`;
}
const BSH_STAGE_NAMES = { 1: 'Centrifuge', 2: 'Processor', 3: 'Re-Processor' };
const bshShow = (k, id, v) => (k === 'h' && id === 'stage' ? (BSH_STAGE_NAMES[v] || v) : (id === 'legacy' ? (v === 'yes' ? 'Yes' : 'No') : v));
// "4" and "4.0" are the same input; "17 + 16" (a re-processor list) only matches itself
const BSH_NUM = /^\s*-?(\d+\.?\d*|\.\d+)\s*$/;
const bshSame = (a, b) => String(a).trim() === String(b).trim()
  || (BSH_NUM.test(a) && BSH_NUM.test(b) && parseFloat(a) === parseFloat(b));

function bshCompareHtml(theirs, mine) {
  const t = bshScore(theirs); const y = bshScore(mine);
  const row = (label, a, b, sub) => `<tr class="${a === b ? '' : 'bsh-diff'}"><td class="bc-muted">${label}</td>`
    + `<td>${escapeHtml(a)}${sub ? `<small>${escapeHtml(sub[0])}</small>` : ''}</td><td>${escapeHtml(b)}${sub ? `<small>${escapeHtml(sub[1])}</small>` : ''}</td></tr>`;
  const diffs = [];
  BSH_STORES.forEach(([k, , ids]) => ids().forEach((id) => {
    const a = theirs[k][id]; const b = mine[k][id];
    if (!bshSame(a, b)) diffs.push(`<tr><td class="bc-muted">${escapeHtml(bshLabel(k, id))}</td><td>${escapeHtml(bshShow(k, id, a))}</td><td>${escapeHtml(bshShow(k, id, b))}</td></tr>`);
  }));
  return `<table class="bc-table bsh-table"><thead><tr><th></th><th>${escapeHtml(theirs.name || 'Their build')}</th><th>Your build</th></tr></thead><tbody>
      ${row('DPS/Armor bonus at egg', t.dps, y.dps, [t.dpsSub, y.dpsSub])}
      ${row('Legacy DNA', t.legacy, y.legacy)}
      ${row('Lyase stats', t.lyase, y.lyase)}
      ${row('Mutation chance', t.mut, y.mut)}
      ${row('Hydro final purity', t.hyRange, y.hyRange)}
      ${row('Hydro target', t.hyChance, y.hyChance)}
    </tbody></table>
    <h6 class="bsh-h6">${diffs.length ? `Inputs that differ (${diffs.length})` : 'Every input matches yours'}</h6>
    ${diffs.length ? `<div class="bsh-diffs"><table class="bc-table bsh-table"><tbody>${diffs.join('')}</tbody></table></div>` : ''}`;
}

// ---- dialogs ----
function bshModal() {
  let m = $('#bsh-modal');
  if (m) return m;
  document.body.insertAdjacentHTML('beforeend', `
  <div id="bsh-modal" class="key-gate" hidden>
    <div class="key-gate-card sp-card bsh-card" role="dialog" aria-modal="true" aria-labelledby="bsh-title">
      <h2 id="bsh-title"></h2>
      <div id="bsh-share" hidden>
        <div class="settings-hint">Covers all three calculators — Incubator, Mutation and Hydro. Another Beast Master opens it with
          <b>Open a build</b> on any Beasts calculator and sees it next to their own.</div>
        <label class="sp-field-label" for="bsh-name">Build name <span class="settings-sub">optional</span></label>
        <input id="bsh-name" type="text" class="form-control filter-input" maxlength="40" autocomplete="off" placeholder="e.g. Legacy max DPS">
        <label class="sp-field-label" for="bsh-text">Message to share</label>
        <textarea id="bsh-text" class="form-control filter-input bsh-text" rows="4" readonly spellcheck="false"></textarea>
      </div>
      <div id="bsh-open" hidden>
        <label class="sp-field-label" for="bsh-paste">Paste a build code <span class="settings-sub">or the whole message it came in</span></label>
        <textarea id="bsh-paste" class="form-control filter-input bsh-text" rows="3" spellcheck="false" placeholder="SWGT-BEAST1.…"></textarea>
        <div id="bsh-compare" class="bsh-compare" hidden></div>
      </div>
      <div class="inv-add-actions">
        <span id="bsh-status" class="key-gate-status"></span>
        <button id="bsh-cancel" class="btn btn-sm btn-outline-secondary">Close</button>
        <button id="bsh-go" class="btn btn-sm btn-accent"></button>
      </div>
    </div>
  </div>`);
  m = $('#bsh-modal');
  const close = () => { m.hidden = true; };
  $('#bsh-cancel').addEventListener('click', close);
  bindBackdropClose(m, close);
  m.addEventListener('keydown', (e) => { if (e.key === 'Escape') close(); });
  $('#bsh-name').addEventListener('input', bshRefreshShare);
  $('#bsh-paste').addEventListener('input', bshRefreshOpen);
  $('#bsh-go').addEventListener('click', () => (m.dataset.mode === 'share' ? bshCopy() : bshLoad()));
  return m;
}

function bshRefreshShare() {
  const b = bshCurrent();
  b.name = $('#bsh-name').value.trim().slice(0, 40);
  $('#bsh-text').value = bshShareText(b);
}

function bshOpenShare() {
  const m = bshModal();
  m.dataset.mode = 'share';
  $('#bsh-title').textContent = 'Share this beast build';
  $('#bsh-share').hidden = false; $('#bsh-open').hidden = true;
  $('#bsh-status').textContent = '';
  $('#bsh-go').disabled = false;
  $('#bsh-go').innerHTML = '<i class="fa-solid fa-copy"></i> Copy';
  try { $('#bsh-name').value = localStorage.getItem('bshName') || ''; } catch (_) { $('#bsh-name').value = ''; }
  bshRefreshShare();
  m.hidden = false;
  $('#bsh-name').focus();
}

function bshCopy() {
  const name = $('#bsh-name').value.trim();
  try { localStorage.setItem('bshName', name); } catch (_) { /* fine */ }
  copyTextToClipboard($('#bsh-text').value, 'Build copied — paste it wherever you share builds');
  $('#bsh-modal').hidden = true;
}

function bshRefreshOpen() {
  const txt = $('#bsh-paste').value;
  bsh.theirs = bshDecode(txt);
  const cmp = $('#bsh-compare');
  $('#bsh-go').disabled = !bsh.theirs;
  if (!bsh.theirs) {
    cmp.hidden = true;
    $('#bsh-status').textContent = txt.trim() ? "That doesn't look like a beast build code — copy the whole SWGT-BEAST1. line." : '';
    return;
  }
  $('#bsh-status').textContent = '';
  cmp.innerHTML = bshCompareHtml(bsh.theirs, bshCurrent());
  cmp.hidden = false;
}

function bshOpenOpen(prefill) {
  const m = bshModal();
  m.dataset.mode = 'open';
  $('#bsh-title').textContent = 'Open a beast build';
  $('#bsh-share').hidden = true; $('#bsh-open').hidden = false;
  $('#bsh-go').innerHTML = '<i class="fa-solid fa-download"></i> Load their build';
  $('#bsh-paste').value = prefill || '';
  bshRefreshOpen();
  m.hidden = false;
  $('#bsh-paste').focus();
}

// write a build into the calculators: each one restores from its localStorage on init
function bshApply(b) {
  BSH_STORES.forEach(([k, store]) => { try { localStorage.setItem(store, JSON.stringify(b[k])); } catch (_) { /* below still redraws */ } });
  initIncubator(); initMutation(); initHydro();
}

function bshLoad() {
  if (!bsh.theirs) return;
  const prev = bshCurrent();
  const name = bsh.theirs.name;
  bshApply(bsh.theirs);
  $('#bsh-modal').hidden = true;
  toastAction(`Loaded ${name ? `"${name}"` : 'their build'} into the Incubator, Mutation and Hydro calculators`, 'Undo', () => {
    bshApply(prev);
    toast('Your build is back');
  });
}

function initBeastShare() {
  BSH_PAGES.forEach((p) => {
    const head = document.querySelector(`#page-${p} .page-head`);
    if (!head || head.querySelector('[data-bsh-share]')) return;
    head.insertAdjacentHTML('beforeend',
      '<button type="button" class="btn btn-sm btn-outline-secondary head-right" data-bsh-open title="Paste a build another Beast Master shared, and compare it with yours"><i class="fa-solid fa-file-import"></i> Open a build</button>'
      + '<button type="button" class="btn btn-sm btn-accent" data-bsh-share title="Share your Incubator, Mutation and Hydro inputs as a code other Beast Masters can open"><i class="fa-solid fa-share-nodes"></i> Share build</button>');
  });
  document.addEventListener('click', (e) => {
    if (e.target.closest('[data-bsh-share]')) bshOpenShare();
    else if (e.target.closest('[data-bsh-open]')) bshOpenOpen();
  });
}
