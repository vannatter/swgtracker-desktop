/* Game mail → Factories and Harvesters (Ideas #85).

   The site reads the game's factory and structure mails as they upload
   (includes/structure_mail.php) and marks the matching factory or harvester:
   mail_state done | ingredients | power | maint | damaged, mail_detail, mail_at.
   This file draws what that means on both pages:
   - a chip on each card / grid row, and a banner on factory cards;
   - the "N game mails didn't match — Match them" strip + its dialog (pick the
     factory once; the site remembers the in-game name);
   - "We found N factories in your mail — add them?" when you have none yet;
   - the desktop "run landed" notice for a finish the game confirmed.
   The account switch (Settings → Mail Handling) is ui pref struct_mail. */

const smState = { groups: [], page: '', starterOff: false, open: false };

const SM_WARN = ['ingredients', 'power', 'maint', 'damaged'];
const smIsWarn = (row) => !!row && SM_WARN.includes(row.mail_state);

// label, colour and hover for a mail state. compact = grid cells
function smInfo(row, compact = false) {
  const st = row && row.mail_state;
  if (!st) return null;
  const d = String(row.mail_detail || '');
  const ago = row.mail_at ? fmtAgo(row.mail_at) : '';
  const when = row.mail_at ? ` (${fmtDate(row.mail_at)})` : '';
  switch (st) {
    case 'done': return { cls: 'ok', icon: 'fa-envelope-circle-check', text: 'Finished',
      tip: `The game mailed that this run finished ${ago}${when}${d ? ` — ${d}` : ''}. Click Done to collect it.` };
    case 'ingredients': return { cls: 'warn', icon: 'fa-triangle-exclamation', text: compact ? 'Out of ingredient' : `Ran out of ${d || 'an ingredient'}`,
      tip: `The game mailed ${ago}${when} that this station ran out of ${d || 'an ingredient'} — the run is paused. Resume or Done clears it.` };
    case 'power': return { cls: 'bad', icon: 'fa-bolt', text: 'Out of power',
      tip: `The game mailed ${ago}${when} that this station ran out of power — the run is paused. Add power, then Resume.` };
    case 'maint': return { cls: 'bad', icon: 'fa-coins', text: compact ? 'Maint empty' : 'Maintenance empty, paying from bank',
      tip: `The game mailed ${ago}${when} that the maintenance pool is empty — it's paying from your bank account now. Topping it up clears this.` };
    case 'damaged': return { cls: 'bad', icon: 'fa-house-crack', text: `${d || 'Damaged'} condition`,
      tip: `The game mailed ${ago}${when} that this structure is at ${d || 'reduced'} condition. Add maintenance before it decays further — topping it up clears this.` };
    default: return null;
  }
}

function smChipHtml(row, compact = false) {
  const i = smInfo(row, compact);
  if (!i) return '';
  return `<span class="sm-chip sm-${i.cls}" title="${escapeHtml(i.tip)}"><i class="fa-solid ${i.icon}"></i>${escapeHtml(i.text)}</span>`;
}

// factory card banner: a finish or a stop the game mailed about
function smFacBannerHtml(f) {
  const st = f && f.mail_state;
  if (st === 'done') {
    return `<div class="fac-banner sm-banner" title="${escapeHtml(fmtDate(f.mail_at))}">✓ Finished (game mail, ${escapeHtml(fmtAgo(f.mail_at))})${f.mail_detail ? ` · ${escapeHtml(f.mail_detail)}` : ''}</div>`;
  }
  if (st === 'ingredients' || st === 'power') {
    const what = st === 'power' ? 'power' : (f.mail_detail || 'an ingredient');
    return `<div class="sm-banner sm-banner-warn${st === 'power' ? ' sm-banner-bad' : ''}" title="${escapeHtml(fmtDate(f.mail_at))}">
      <i class="fa-solid ${st === 'power' ? 'fa-bolt' : 'fa-triangle-exclamation'}"></i>
      Ran out of <b>${escapeHtml(what)}</b> (game mail, ${escapeHtml(fmtAgo(f.mail_at))}) — the run is paused. Resume or Done clears it.</div>`;
  }
  return '';
}

// ---- unmatched mail: strip + dialog ------------------------------------------

const SM_KIND_WORDS = { done: 'finished', ingredients: 'out of ingredients', power: 'out of power', maint: 'maintenance empty', damaged: 'damaged' };

function smGroupSummary(g) {
  const kinds = Object.entries(g.kinds || {}).map(([k, n]) => `${SM_KIND_WORDS[k] || k}${n > 1 ? ` ×${n}` : ''}`).join(' · ');
  const planet = String(g.planet || '').replace(/_main$/i, '').replace(/^yavin4$/i, 'Yavin IV');
  const where = g.family === 'struct' && g.x != null
    ? ` · ${planet.charAt(0).toUpperCase() + planet.slice(1)} (${g.x}, ${g.y})` : '';
  // stations that share a name are listed one product or ingredient at a time
  const what = g.shared && g.latest_detail ? ` · ${g.latest_detail}` : '';
  return `${kinds}${what}${where}`;
}

// what the strip says: matching is remembered, except for a name several stations could have
function smStripText(groups, n, page) {
  const it = n === 1 ? 'it' : 'them';
  if (groups.every((g) => g.shared)) {
    return `${n} game mail${n === 1 ? '' : 's'} came from a station name that more than one station can have, so we can't tell which it was. Match ${it} by hand, or give each station its own name in game.`;
  }
  return `${n} game mail${n === 1 ? '' : 's'} didn't match ${page === 'harvesters' ? 'a harvester' : 'a factory'}. ${groups.some((g) => g.shared) ? `Match ${it} to update your list.` : `Match ${it} once and the next ones land on their own.`}`;
}
const smPickTitle = (g) => (g.shared ? "Which of yours was it? Not remembered, because other stations can have this name" : 'Which of yours is it? Remembered for the next mails from it');

// the groups a page shows: Harvesters only gets structure mail (stations are factories)
// a shared station name is only worth asking about when there's a factory to pick
const smPageGroups = (page) => smState.groups.filter((g) => (page !== 'harvesters' || g.family === 'struct')
  && !(g.shared && typeof facState !== 'undefined' && !facState.items.length));

async function smLoadUnmatched(page) {
  smState.page = page;
  try {
    const r = await apiFetch('GET', 'api/factories.php', { params: { action: 'mail_unmatched' } });
    smState.groups = (r.ok && r.data && r.data.groups) || [];
  } catch (_) { smState.groups = []; }
  smRenderStrip(page);
  if (page === 'factories') smRenderStarter();
}

function smRenderStrip(page) {
  const el = $(page === 'harvesters' ? '#harv-mailstrip' : '#fac-mailstrip');
  if (!el) return;
  const groups = smPageGroups(page);
  const n = groups.reduce((a, g) => a + (g.count || 0), 0);
  // the starter banner already covers "you have no factories" — don't say it twice
  const starter = page === 'factories' && typeof facState !== 'undefined' && !facState.items.length && !smState.starterOff
    && groups.some((g) => g.family === 'run' && !g.shared);
  el.hidden = !n || starter;
  if (!n || starter) { el.innerHTML = ''; return; }
  el.innerHTML = `<i class="fa-solid fa-envelope-open-text"></i>
    <span>${smStripText(groups, n, page)}</span>
    <span class="harv-suggest-actions"><button class="btn btn-sm btn-accent" data-smmatch>Match ${n === 1 ? 'it' : 'them'}</button></span>`;
}

function smTargetOptions(g) {
  const fac = (typeof facState !== 'undefined' && facState.items) || [];
  const harv = (typeof harvState !== 'undefined' && harvState.items) || [];
  const opt = (v, label) => `<option value="${v}">${escapeHtml(label)}</option>`;
  const facOpts = fac.map((f) => opt(`factory:${f.id}`, f.name + (f.product ? ` — ${f.product}` : ''))).join('');
  const harvOpts = g.family === 'struct'
    ? harv.map((h) => opt(`harvester:${h.id}`, (h.name || h.harvester_type) + (h.planet ? ` — ${h.planet}` : ''))).join('') : '';
  return `<option value="">Leave for now</option><option value="ignore">Ignore these mails</option>`
    + (facOpts ? `<optgroup label="Factories">${facOpts}</optgroup>` : '')
    + (harvOpts ? `<optgroup label="Harvesters">${harvOpts}</optgroup>` : '');
}

async function smOpenMatch() {
  // the dialog lists both pages' rows — make sure the other page's list is here
  if (typeof harvState !== 'undefined' && !harvState.items.length) {
    try { const r = await apiFetch('GET', 'api/harvesters.php'); if (r.ok && r.data) harvState.items = r.data.harvesters || []; } catch (_) { /* factories only */ }
  }
  if (typeof facState !== 'undefined' && !facState.items.length) {
    try { const r = await apiFetch('GET', 'api/factories.php', { params: { action: 'list' } }); if (r.ok && r.data) facState.items = r.data.factories || []; } catch (_) { /* harvesters only */ }
  }
  const groups = smPageGroups(smState.page);
  $('#sm-list').innerHTML = groups.map((g, i) => `
    <div class="sm-row">
      <div class="sm-row-main">
        <b>${escapeHtml(g.structure)}</b>
        <span class="settings-sub">${escapeHtml(smGroupSummary(g))} · latest ${escapeHtml(fmtAgo(g.latest_at))}</span>
      </div>
      <select class="form-select filter-select sm-pick" data-smi="${i}" title="${escapeHtml(smPickTitle(g))}">${smTargetOptions(g)}</select>
    </div>`).join('') || '<div class="empty-state is-compact">Nothing left to match.</div>';
  $('#sm-err').textContent = '';
  $('#sm-modal').hidden = false;
  smState.open = true;
}

function smCloseMatch() {
  $('#sm-modal').hidden = true;
  smState.open = false;
}

async function smSaveMatch() {
  const groups = smPageGroups(smState.page);
  const picks = [...document.querySelectorAll('#sm-list .sm-pick')].filter((s) => s.value);
  if (!picks.length) { smCloseMatch(); return; }
  const btn = $('#sm-save');
  btn.disabled = true;
  let done = 0, failed = '';
  for (const s of picks) {
    const g = groups[Number(s.dataset.smi)];
    if (!g) continue;
    const body = s.value === 'ignore'
      ? { action: 'mail_ignore', group: g.key, structure: g.structure, family: g.family }
      : { action: 'mail_assign', group: g.key, structure: g.structure, family: g.family,
          target: s.value.split(':')[0], target_id: safeInt(s.value.split(':')[1]) };
    try {
      const r = await apiFetch('POST', 'api/factories.php', { data: body });
      if (r.ok) done++; else failed = r.error || 'Could not save that match';
    } catch (e) { failed = String(e); }
  }
  btn.disabled = false;
  if (failed) { $('#sm-err').textContent = failed; }
  else smCloseMatch();
  if (done) {
    toast(`Matched — ${done} group${done === 1 ? '' : 's'} of game mail sorted`);
    smReloadPage();
  }
}

function smReloadPage() {
  if (smState.page === 'harvesters' && typeof loadHarvesters === 'function') loadHarvesters();
  else if (typeof loadFactories === 'function') loadFactories();
}

// ---- starter suggestions (no factories yet) ----------------------------------

function smRenderStarter() {
  const el = $('#fac-mailsuggest');
  if (!el) return;
  const runs = smState.groups.filter((g) => g.family === 'run' && !g.shared);
  const show = typeof facState !== 'undefined' && !facState.items.length && runs.length && !smState.starterOff;
  el.hidden = !show;
  if (!show) { el.innerHTML = ''; return; }
  const names = runs.slice(0, 3).map((g) => `<b>${escapeHtml(g.structure)}</b>`).join(', ') + (runs.length > 3 ? ` and ${runs.length - 3} more` : '');
  el.innerHTML = `<div class="harv-suggest-row">
      <i class="fa-solid fa-wand-magic-sparkles"></i>
      <span>We found ${runs.length} factor${runs.length === 1 ? 'y' : 'ies'} in your game mail (${names}) — add ${runs.length === 1 ? 'it' : 'them'}?</span>
      <span class="harv-suggest-actions">
        <button class="btn btn-sm btn-outline-secondary" data-smstarter="off">Not now</button>
        <button class="btn btn-sm btn-accent" data-smstarter="add"><i class="fa-solid fa-plus"></i> Add ${runs.length === 1 ? 'it' : 'them'}</button>
      </span>
    </div>`;
}

async function smAdoptAll() {
  const runs = smState.groups.filter((g) => g.family === 'run' && !g.shared).slice(0, 20);
  const r = await apiFetch('POST', 'api/factories.php', { data: { action: 'mail_adopt', structures: runs.map((g) => g.structure) } });
  if (!r.ok) { toast(r.error || 'Could not add them', false); return; }
  const n = ((r.data && r.data.ids) || []).length;
  toast(n ? `Added ${n} factor${n === 1 ? 'y' : 'ies'} from your game mail — set each one's time per unit to start timing runs` : 'Nothing to add');
  if (typeof loadFactories === 'function') loadFactories();
}

// ---- desktop notice for a finish the game confirmed ----------------------------
// shares facNotifySweep's fired-set and key (id:started_at), so a run the timer
// already announced isn't announced again — and vice versa
function smNotify(factories) {
  const now = Math.floor(Date.now() / 1000);
  let fired = {};
  try { fired = JSON.parse(localStorage.getItem('fac_notify_fired') || '{}'); } catch (_) { /* fresh */ }
  let changed = false;
  for (const f of factories || []) {
    if (f.mail_state !== 'done' || !f.notify_desktop || !f.mail_at || now - f.mail_at > 600) continue;
    const key = f.started_at ? `${f.id}:${f.started_at}` : `${f.id}:mail:${f.mail_at}`;
    if (fired[key]) continue;
    fired[key] = 1; changed = true;
    appLocalAlert(`Factory ${f.name} is done`, `The game says so — ${f.mail_detail || 'ready to collect'}`);
  }
  if (changed) { try { localStorage.setItem('fac_notify_fired', JSON.stringify(fired)); } catch (_) { /* ignore */ } }
}

// ---- Settings → Mail Handling switch (ui pref struct_mail, absent = on) --------
let smPrefWas = null;
async function smLoadPref() {
  const el = $('#set-structmail');
  if (!el) return;
  let res;
  try { res = await apiGetShared('api/prefs.php'); } catch (_) { res = null; } // joins loadPrefs(true)'s read
  const ui = res && res.ok && res.data && res.data.ui;
  if (!ui) { smPrefWas = null; el.disabled = true; return; }
  smPrefWas = ui.struct_mail !== false;
  el.disabled = false;
  el.checked = smPrefWas;
}
async function smSavePref() {
  const el = $('#set-structmail');
  if (!el || smPrefWas === null || el.checked === smPrefWas) return;
  const res = await apiFetch('PUT', 'api/prefs.php', { data: { ui: { struct_mail: el.checked } } });
  if (!res.ok) throw new Error(res.error || 'Could not save the game mail switch — site update pending?');
  smPrefWas = el.checked;
}

function initStructMail() {
  const modal = $('#sm-modal');
  if (!modal) return;
  try { smState.starterOff = localStorage.getItem('sm_starter_off') === '1'; } catch (_) { /* ignore */ }
  $('#sm-cancel').addEventListener('click', smCloseMatch);
  $('#sm-x').addEventListener('click', smCloseMatch);
  $('#sm-save').addEventListener('click', smSaveMatch);
  bindBackdropClose(modal, smCloseMatch);
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && smState.open) smCloseMatch(); });
  document.addEventListener('click', (e) => {
    const mb = e.target.closest('[data-smmatch]');
    if (mb) {   // both pages may have loaded — the dialog follows the strip you clicked
      smState.page = mb.closest('#harv-mailstrip') ? 'harvesters' : 'factories';
      smOpenMatch();
      return;
    }
    const st = e.target.closest('[data-smstarter]');
    if (!st) return;
    if (st.dataset.smstarter === 'add') { smAdoptAll(); return; }
    smState.starterOff = true;
    try { localStorage.setItem('sm_starter_off', '1'); } catch (_) { /* ignore */ }
    smRenderStarter();
    smRenderStrip('factories');
  });
}
