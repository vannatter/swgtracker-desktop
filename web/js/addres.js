/* Add resource — players add a spawn straight to swgtracker.com, so spawn data
   never hangs on the SWGAide feed alone (when it's down nothing new arrives).
   api/submit_resource.php (includes/player_resources.php on the site):
   - it goes in spawn for everyone right away, marked UNVERIFIED until a second
     player enters the same stats or the SWGAide feed lists it (the feed's stats
     win, and it's never added twice — same name, or same class + stats under a
     misread name, both fold into the one row)
   Doors in: Resources page header, the stale-feed bar, the Scanner (New spawn on
   a capture opens this dialog filled in from the scan; the worklist's Add to
   swgtracker posts in bulk), and a survey-droid name waiting for stats.
   Unverified spawns get a small tag in the Resources views and on the
   resource page (arState.unverified, refreshed every 10 min). */

const AR_PLANETS = [['corellia', 'Corellia'], ['dantooine', 'Dantooine'], ['dathomir', 'Dathomir'], ['endor', 'Endor'],
  ['kashyyyk', 'Kashyyyk'], ['lok', 'Lok'], ['mustafar', 'Mustafar'], ['naboo', 'Naboo'], ['rori', 'Rori'],
  ['talus', 'Talus'], ['tatooine', 'Tatooine'], ['yavin4', 'Yavin IV']];
const AR_STATUS_OK = { added: true, verified: true, confirmed: true, corrected: true };
const arState = { admin: false, fields: [], klass: '', busy: false, lookupSeq: 0, classSeq: 0, prefillStats: null,
  onDone: null, unverified: new Set(), unvAt: 0 };
const AR_AIDE_KEY = 'scanAlsoAide'; // "Also queue for SWGAide" remembers its last setting

// spawnable classes: the tree's leaves (categories like "Steel" can't spawn)
let arClassList = null;
function arClasses() {
  if (!arClassList) {
    arClassList = (typeof RESTREE_ROWS !== 'undefined' ? RESTREE_ROWS : [])
      .filter((r) => !r[4]).map((r) => r[1]).sort((a, b) => a.localeCompare(b));
  }
  return arClassList;
}
const arPlanetKey = (p) => {
  const k = String(p || '').toLowerCase().replace(/[^a-z0-9]/g, '');
  return k === 'yaviniv' ? 'yavin4' : k;
};

function arModal() {
  let m = $('#ar-modal');
  if (m) return m;
  document.body.insertAdjacentHTML('beforeend', `
  <div id="ar-modal" class="key-gate" hidden>
    <div class="key-gate-card sp-card inv-add-card ar-card" role="dialog" aria-modal="true" aria-labelledby="ar-title">
      <h2 id="ar-title">Add a resource</h2>
      <div class="settings-hint">Type it from the game's examine window. It goes in spawn for everyone right away, marked
        <span class="ar-unv-chip">unverified</span> until another player enters the same stats or the SWGAide feed lists it.</div>
      <div class="inv-add-row ar-row">
        <div class="inv-add-field">
          <label class="sp-field-label" for="ar-name">Name</label>
          <input id="ar-name" type="text" class="form-control filter-input" autocomplete="off" spellcheck="false" maxlength="40" placeholder="e.g. Voha">
        </div>
        <div class="inv-add-field ar-class-field">
          <label class="sp-field-label" for="ar-class">Resource class</label>
          <input id="ar-class" type="text" class="form-control filter-input" autocomplete="off" spellcheck="false" placeholder="Type to search — e.g. duralloy">
          <div id="ar-class-menu" class="ar-class-menu" hidden></div>
        </div>
      </div>
      <div id="ar-known" class="ar-known" hidden></div>
      <label class="sp-field-label">Planet(s)</label>
      <div class="ar-planets" id="ar-planets">${AR_PLANETS.map(([k, n]) => `
        <label class="ar-planet"><input type="checkbox" value="${k}"> ${n}</label>`).join('')}</div>
      <div class="isd-stats-grid" id="ar-fields"><div class="settings-hint">Pick the class to see its stats.</div></div>
      <div class="inv-add-actions">
        <label class="ar-aide" id="ar-aide-wrap" hidden
          title="Also put it on the Scanner's New spawn worklist, so you can copy its line into your SWGAide submit file">
          <input type="checkbox" id="ar-aide"> Also queue for SWGAide</label>
        <span id="ar-status" class="key-gate-status"></span>
        <button id="ar-cancel" class="btn btn-sm btn-outline-secondary">Cancel</button>
        <button id="ar-save" class="btn btn-sm btn-accent"><i class="fa-solid fa-plus"></i> Add resource</button>
      </div>
    </div>
  </div>`);
  m = $('#ar-modal');
  // closing without adding drops the opener's callback (the Scanner keeps its capture)
  const close = () => { m.hidden = true; $('#ar-class-menu').hidden = true; arState.onDone = null; };
  $('#ar-cancel').addEventListener('click', close);
  $('#ar-save').addEventListener('click', arSave);
  bindBackdropClose(m, close);
  m.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') { if (!$('#ar-class-menu').hidden) $('#ar-class-menu').hidden = true; else close(); }
    else if (e.key === 'Enter' && !e.target.closest('#ar-class')) { e.preventDefault(); arSave(); }
  });
  $('#ar-aide').addEventListener('change', (e) => {
    try { localStorage.setItem(AR_AIDE_KEY, e.target.checked ? '1' : '0'); } catch (_) {}
  });
  $('#ar-name').addEventListener('change', () => arLookup());
  $('#ar-name').addEventListener('blur', () => arLookup());
  const cls = $('#ar-class');
  cls.addEventListener('input', () => arClassMenu(cls.value));
  cls.addEventListener('focus', () => arClassMenu(cls.value));
  cls.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      const first = $('#ar-class-menu [data-arcls]');
      if (first && !$('#ar-class-menu').hidden) arPickClass(first.dataset.arcls);
      else arPickClass(cls.value);
    }
  });
  cls.addEventListener('blur', () => setTimeout(() => {
    $('#ar-class-menu').hidden = true;
    if (cls.value.trim() && cls.value.trim() !== arState.klass) arPickClass(cls.value);
  }, 150));
  $('#ar-class-menu').addEventListener('mousedown', (e) => {
    const o = e.target.closest('[data-arcls]');
    if (o) { e.preventDefault(); arPickClass(o.dataset.arcls); }
  });
  return m;
}

function arClassMenu(q) {
  const menu = $('#ar-class-menu');
  const t = String(q || '').trim().toLowerCase();
  const all = arClasses();
  const rows = (t ? all.filter((c) => c.toLowerCase().includes(t)) : all).slice(0, 60);
  menu.innerHTML = rows.map((c) => `<div class="mysd-opt" data-arcls="${escapeHtml(c)}">${escapeHtml(c)}</div>`).join('')
    || '<div class="mysd-opt-none">No class matches.</div>';
  menu.hidden = false;
}

// class picked → the server says which stats it takes and their caps
async function arPickClass(name) {
  const cls = $('#ar-class');
  const exact = arClasses().find((c) => c.toLowerCase() === String(name || '').trim().toLowerCase());
  $('#ar-class-menu').hidden = true;
  if (!exact) {
    arState.klass = ''; arState.fields = [];
    $('#ar-fields').innerHTML = '<div class="settings-hint">Pick the exact class from the list — e.g. "Duralloy Steel", not "Steel".</div>';
    return;
  }
  cls.value = exact;
  if (exact === arState.klass && arState.fields.length) return;
  arState.klass = exact;
  const seq = ++arState.classSeq;
  $('#ar-fields').innerHTML = '<div class="settings-hint">Loading stats…</div>';
  let res;
  try { res = await apiFetch('GET', 'api/submit_resource.php', { params: { class: exact } }); } catch (e) { res = { ok: false, error: String(e) }; }
  if (seq !== arState.classSeq) return;
  const c = res.ok && res.data && res.data.class;
  if (!c) {
    arState.fields = [];
    $('#ar-fields').innerHTML = `<div class="settings-hint">${escapeHtml((res.data && res.data.error) || res.error || 'Could not load that class — are you online?')}</div>`;
    return;
  }
  // keep anything already typed (switching class after entering stats)
  const typed = {};
  document.querySelectorAll('#ar-fields input[data-code]').forEach((el) => { if (el.value.trim()) typed[el.dataset.code] = el.value.trim(); });
  const pre = Object.assign({}, arState.prefillStats || {}, typed);
  arState.fields = c.fields;
  $('#ar-fields').innerHTML = c.fields.map((f) => `
    <div class="inv-add-field">
      <label class="sp-field-label" for="ar-st-${f.code}" title="${escapeHtml(f.label)}">${f.code.toUpperCase()} <span class="settings-sub">1–${f.max}</span></label>
      <input id="ar-st-${f.code}" data-code="${f.code}" type="number" class="form-control filter-input" min="1" max="${f.max}" step="1"
        autocomplete="off" value="${pre[f.code] != null ? escapeHtml(String(pre[f.code])) : ''}">
    </div>`).join('');
  // a planet-bound class names its world — tick it if nothing is picked yet
  if (c.planet && !document.querySelector('#ar-planets input:checked')) {
    const box = document.querySelector(`#ar-planets input[value="${c.planet}"]`);
    if (box) box.checked = true;
  }
}

// name typed → is it on the site already, or a droid-report name waiting for stats?
async function arLookup() {
  const name = $('#ar-name').value.trim();
  const box = $('#ar-known');
  if (!/^[A-Za-z]{3,40}$/.test(name)) { box.hidden = true; return; }
  if (box.dataset.for === name.toLowerCase()) return;
  box.dataset.for = name.toLowerCase();
  const seq = ++arState.lookupSeq;
  let res;
  try { res = await apiFetch('GET', 'api/submit_resource.php', { params: { name } }); } catch (_) { return; }
  if (seq !== arState.lookupSeq) return;
  const l = res.ok && res.data && res.data.lookup;
  if (!l || l.state === 'new') { box.hidden = true; return; }
  const where = (l.planets || []).map((k) => (AR_PLANETS.find((p) => p[0] === k) || [k, k])[1]).join(', ');
  if (l.state === 'pending') {
    box.className = 'ar-known ar-known-info';
    box.innerHTML = `<i class="fa-solid fa-satellite"></i> A survey droid saw <b>${escapeHtml(l.name)}</b>${where ? ` on ${escapeHtml(where)}` : ''} — it's waiting for its stats. Class and planets filled in.`;
    if (l.type_name && !$('#ar-class').value.trim()) arPickClass(l.type_name);
    (l.planets || []).forEach((k) => { const b = document.querySelector(`#ar-planets input[value="${k}"]`); if (b) b.checked = true; });
  } else if (l.state === 'in_spawn') {
    box.className = 'ar-known ar-known-info';
    box.innerHTML = `<i class="fa-solid fa-circle-check"></i> <b>${escapeHtml(l.name)}</b> (${escapeHtml(l.type_name || '')}) is already on the site${where ? ` — ${escapeHtml(where)}` : ''}.
      ${l.unverified ? 'It\'s <span class="ar-unv-chip">unverified</span> — enter the stats you see to confirm it.' : 'Add it again only to add a planet it\'s missing.'}`;
    if (l.type_name && !$('#ar-class').value.trim()) arPickClass(l.type_name);
  } else {
    box.className = 'ar-known ar-known-warn';
    box.innerHTML = `<i class="fa-solid fa-circle-exclamation"></i> <b>${escapeHtml(l.name)}</b> is on the site as despawned — names don't come back once a spawn ends. Check the spelling.`;
  }
  box.hidden = false;
}

/* Open the dialog. pre = {name, klass, planets: [names or keys], stats: {oq: 512, ...},
   onDone(result, {aide, body}) — called after a successful add (not on cancel);
     body is what was sent ({name, class, planets: [keys], stats}),
   aideBox — show the "Also queue for SWGAide" checkbox (the Scanner) } */
function arOpen(pre = {}) {
  const m = arModal();
  arState.prefillStats = pre.stats || null;
  arState.onDone = typeof pre.onDone === 'function' ? pre.onDone : null;
  $('#ar-aide-wrap').hidden = !pre.aideBox;
  let aide = false;
  try { aide = localStorage.getItem(AR_AIDE_KEY) === '1'; } catch (_) {}
  $('#ar-aide').checked = aide;
  arState.klass = ''; arState.fields = [];
  $('#ar-name').value = pre.name || '';
  $('#ar-class').value = '';
  $('#ar-known').hidden = true; delete $('#ar-known').dataset.for;
  $('#ar-status').textContent = '';
  $('#ar-fields').innerHTML = '<div class="settings-hint">Pick the class to see its stats.</div>';
  const keys = (pre.planets || []).map(arPlanetKey);
  document.querySelectorAll('#ar-planets input').forEach((b) => { b.checked = keys.includes(b.value); });
  m.hidden = false;
  if (pre.name) arLookup();
  if (pre.name && pre.klass) {
    // fully prefilled (a scan): once the class's stats load, land on the first
    // empty one, or on Add when the scan filled them all
    $('#ar-name').focus();
    const seq = arState.classSeq + 1;
    $('#ar-class').value = pre.klass; // kept as read if it isn't an exact class, to fix by hand
    arPickClass(pre.klass).then(() => {
      if (m.hidden) return;
      if (!arState.klass) { $('#ar-class').focus(); return; } // opens the class list on what was read
      if (seq !== arState.classSeq || !arState.fields.length) return;
      const empty = [...m.querySelectorAll('#ar-fields input[data-code]')].find((el) => !el.value.trim());
      (empty || $('#ar-save')).focus();
    });
    return;
  }
  if (pre.klass) arPickClass(pre.klass);
  (pre.name ? $('#ar-class') : $('#ar-name')).focus();
}

async function arSave() {
  if (arState.busy) return;
  const status = $('#ar-status');
  const name = $('#ar-name').value.trim();
  if (!/^[A-Za-z]{3,40}$/.test(name)) { status.textContent = 'The name is letters only, as the game shows it.'; $('#ar-name').focus(); return; }
  if (!arState.klass || !arState.fields.length) { status.textContent = 'Pick the resource class from the list.'; $('#ar-class').focus(); return; }
  const planets = [...document.querySelectorAll('#ar-planets input:checked')].map((b) => b.value);
  if (!planets.length) { status.textContent = 'Tick the planet(s) it spawned on.'; return; }
  const stats = {};
  for (const f of arState.fields) {
    const el = $(`#ar-st-${f.code}`);
    const v = el.value.trim();
    const n = Number(v);
    if (v === '' || !Number.isInteger(n)) { status.textContent = `${f.code.toUpperCase()} is needed — a whole number.`; el.focus(); return; }
    if (n < 1 || n > f.max) { status.textContent = `${f.code.toUpperCase()} must be between 1 and ${f.max} for ${arState.klass}.`; el.focus(); return; }
    stats[f.code] = n;
  }
  arState.busy = true; $('#ar-save').disabled = true; status.textContent = 'Adding…';
  const body = { name, class: arState.klass, planets, stats };
  const r = await arSubmit(body);
  arState.busy = false; $('#ar-save').disabled = false;
  if (r.error) { status.textContent = r.error; return; }
  $('#ar-modal').hidden = true;
  const done = arState.onDone;
  arState.onDone = null;
  arToastResult(r);
  if (done) {
    const aide = !$('#ar-aide-wrap').hidden && $('#ar-aide').checked;
    try { done(r, { aide, body }); } catch (e) { console.error('arOpen onDone', e); }
  }
}

// POST one submission → {status, id, name, message} or {error}
async function arSubmit(body) {
  let r;
  try { r = await apiFetch('POST', 'api/submit_resource.php', { data: body }); } catch (e) { r = { ok: false, error: String(e) }; }
  if (!r.ok || !r.data || r.data.error) return { error: (r.data && r.data.error) || r.error || 'Could not add it — are you online?' };
  arState.unvAt = 0; arLoadUnverified();
  return r.data;
}

function arToastResult(d) {
  const ok = !!AR_STATUS_OK[d.status];
  if (d.name && typeof openResourcePage === 'function' && (d.status === 'added' || d.status === 'verified' || d.status === 'same_stats')) {
    toastAction(d.message, 'View', () => openResourcePage(d.name), ok);
  } else {
    toast(d.message, ok);
  }
}

// ---- unverified tags --------------------------------------------------------
async function arLoadUnverified(maxAge = 10 * 60 * 1000) {
  if (Date.now() - arState.unvAt < maxAge) return;
  arState.unvAt = Date.now();
  let res;
  try { res = await apiFetch('GET', 'api/submit_resource.php', { params: { unverified: 1 } }); } catch (_) { return; }
  const list = (res.ok && res.data && res.data.unverified) || null;
  if (!list) return;
  arState.unverified = new Set(list.map((x) => String(x.id)));
  arState.admin = !!res.data.admin;
  // a resource page opened before this answered: catch its chip and admin Delete up
  if (typeof rdState !== 'undefined' && rdState.id && $('#page-resource')?.classList.contains('active')) {
    arRdAdmin({ id: rdState.id, name: rdState.name });
    const cur = document.querySelector('#rd-crumbs .crumb-current');
    if (cur && !document.querySelector('#rd-crumbs .ar-unv-chip')) cur.insertAdjacentHTML('afterend', arCrumbChip(rdState.id));
  }
  document.querySelectorAll('.ar-unv-tag').forEach((t) => { if (!arState.unverified.has(t.dataset.unvfor)) t.remove(); });
  arAnnotate();
}
const arIsUnverified = (id) => arState.unverified.has(String(id));
const AR_UNV_TIP = 'Unverified — a player added this spawn directly. It\'s confirmed once a second player enters the same stats or the SWGAide feed lists it.';

function arAnnotate() {
  if (!arState.unverified.size) return;
  document.querySelectorAll('#page-resources .res-name[data-resid]').forEach((el) => {
    if (!arState.unverified.has(el.dataset.resid) || el.querySelector('.ar-unv-tag')) return;
    const tag = document.createElement('span');
    tag.className = 'ar-unv-tag';
    tag.dataset.unvfor = el.dataset.resid;
    tag.title = AR_UNV_TIP;
    tag.innerHTML = '<i class="fa-solid fa-user-pen"></i>';
    el.appendChild(tag);
  });
}

// resource page: the chip next to the name (resource.js renderResourcePage calls this)
function arCrumbChip(id) {
  return arIsUnverified(id) ? ` <span class="ar-unv-chip" title="${escapeHtml(AR_UNV_TIP)}"><i class="fa-solid fa-user-pen"></i> unverified</span>` : '';
}

function initAddRes() {
  $('#res-add')?.addEventListener('click', () => arOpen());
  $('#fresh-add')?.addEventListener('click', () => arOpen());
  // every Resources view (table, cards, tree) redraws its rows — tag after each
  const page = $('#page-resources');
  if (page) {
    let t = 0;
    new MutationObserver(() => { clearTimeout(t); t = setTimeout(arAnnotate, 60); })
      .observe(page, { childList: true, subtree: true });
  }
  // perf 2026-12-14: the list only tags rows on the Resources page (and the resource
  // page, which asks for itself) — load it on the first Resources visit, then keep it
  // fresh every 10 min while the window is showing, instead of for everyone at boot
  document.addEventListener('page:show', (e) => { if (e.detail?.key === 'resources') arLoadUnverified(); });
  bgSweep('unverified', () => arLoadUnverified(9 * 60 * 1000), { every: 10 * 60 * 1000,
    inUse: () => typeof loadedPages !== 'undefined' && (loadedPages.has('resources') || loadedPages.has('resource')) });
}
initAddRes();

// ---- admin: delete a player-added spawn (resource page ⋯ menu) ---------------
// Only for admins (the unverified list says so) and only on unverified player
// spawns; verified ones are handled on the site's admin page (admin/player_spawns.php).
function arRdAdmin(r) {
  const btn = $('#rd-delete');
  if (!btn) return;
  btn.hidden = !(arState.admin && arIsUnverified(r.id));
  btn.dataset.rid = String(r.id || '');
  btn.dataset.name = r.name || '';
  // opening a resource page re-asks when the list is over a minute old (it re-syncs this page)
  if (Date.now() - arState.unvAt > 60 * 1000) arLoadUnverified(60 * 1000);
}

async function arAdminDelete(btn) {
  const id = safeInt(btn.dataset.rid);
  if (!id || !confirmArmLabeled(btn, `Delete ${btn.dataset.name} for good?`)) return;
  btn.disabled = true;
  let r;
  try { r = await apiFetch('POST', 'api/submit_resource.php', { data: { action: 'delete', id } }); } catch (e) { r = { ok: false, error: String(e) }; }
  btn.disabled = false;
  if (!r.ok || !r.data || r.data.error) { toast((r.data && r.data.error) || r.error || 'Could not delete it', false); return; }
  arState.unverified.delete(String(id));
  toast(`${r.data.name} deleted`);
  $('#rd-more-menu').hidden = true;
  showPage('resources');
}

// the ⋯ menu on the resource page: opens/closes, and hides itself when it has nothing to offer
function initRdMore() {
  const more = $('#rd-more'), menu = $('#rd-more-menu');
  if (!more || !menu) return;
  const sync = () => { more.hidden = ![...menu.children].some((b) => !b.hidden); };
  new MutationObserver(sync).observe(menu, { attributes: true, subtree: true, attributeFilter: ['hidden'] });
  sync();
  more.addEventListener('click', (e) => { e.stopPropagation(); menu.hidden = !menu.hidden; });
  document.addEventListener('click', (e) => { if (!menu.hidden && !e.target.closest('.rd-more-wrap')) menu.hidden = true; });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') menu.hidden = true; });
  // Edit stats opens its own dialog — close the menu behind it
  ['#rd-edit'].forEach((s) => $(s)?.addEventListener('click', () => { menu.hidden = true; }));
  $('#rd-delete')?.addEventListener('click', (e) => arAdminDelete(e.currentTarget));
}
initRdMore();

// the schematic page's ⋯ menu (Suggest a correction, history, outdated flag, columns)
function initScdMore() {
  const more = $('#scd-more'), menu = $('#scd-more-menu');
  if (!more || !menu) return;
  more.addEventListener('click', (e) => { e.stopPropagation(); menu.hidden = !menu.hidden; });
  document.addEventListener('click', (e) => { if (!menu.hidden && !e.target.closest('.scd-more-wrap')) menu.hidden = true; });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') menu.hidden = true; });
  // a picked item does its thing and the menu steps aside
  menu.addEventListener('click', (e) => { if (e.target.closest('button')) menu.hidden = true; });
}
initScdMore();
