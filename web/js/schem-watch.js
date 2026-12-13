/* Schematic change watch (Ideas #30) — "may be out of date" after a game update.
   api/schematic_watch.php flags a schematic when players report it, when its
   recipe was corrected, or when an update wave corrected several others in its
   category — each since anyone last said it's still correct. Here:
     - the schematic page shows a bar with the why (and the site's one-line AI
       read of the reports, when there is one) plus Still correct / Suggest a
       correction, and a flag button in the header to report it;
     - My Schematics lists the crafter's own schematics that may be out of date
       (a folding panel over the grid) and marks their rows.
   Everything degrades quietly until the site has the endpoint. */

const scwState = { sid: null, status: null, mine: [], mineById: new Map(), wired: false, open: false };

function scwPlural(n, one, many) { return `${n} ${n === 1 ? one : many}`; }

// short date ("Dec 3") — the reasons are about days, not minutes
function scwDay(ts) {
  const d = parseAnyDate(ts);
  return d ? d.toLocaleDateString(appDateFmt === 'intl' ? 'en-GB' : 'en-US', { month: 'short', day: 'numeric' }) : '';
}

// the why, as plain sentences — shared by the bar and the My Schematics list
function scwReasons(st) {
  const out = [];
  if (st.reports > 0) {
    const n = (st.report_notes || []).find((r) => (r.note || '').trim());
    out.push(`${scwPlural(st.reports, 'player', 'players')} reported it out of date${n ? ` — “${escapeHtml(n.note)}”` : ''}`);
  }
  if (st.edits > 0 && st.edited) {
    out.push(`its recipe was corrected ${scwDay(st.edited.at)} — if you craft it, re-check your loadout`);
  }
  if (st.wave) {
    out.push(`${scwPlural(st.wave.corrected, 'other', 'others')} in ${escapeHtml(st.wave.category || 'its category')} were corrected after the update on ${scwDay(st.wave.since)}`);
  }
  return out;
}

// Claude's read of the reports (nightly, stored server-side) — labelled so nobody takes it as fact
function scwAiHtml(st) {
  const ai = st && st.ai;
  if (!ai || !ai.summary) return '';
  return `<div class="scw-ai" title="A summary of the reports and corrections, written by the site's AI — check it against the game"><i class="fa-solid fa-wand-magic-sparkles"></i> ${escapeHtml(ai.summary)}</div>`;
}

// ---- dialogs ----------------------------------------------------------------

function scwEnsureDialog() {
  if ($('#scw-modal')) return;
  const d = document.createElement('div');
  d.id = 'scw-modal';
  d.className = 'key-gate';
  d.hidden = true;
  d.innerHTML = `
    <div class="key-gate-card sp-card inv-add-card">
      <h2>Looks out of date?</h2>
      <div class="settings-hint" id="scw-modal-hint"></div>
      <div class="inv-add-field">
        <label class="sp-field-label" for="scw-note">What changed? <span class="stat_off">(optional)</span></label>
        <textarea id="scw-note" class="form-control filter-input scw-note" maxlength="300" rows="3"
          placeholder="e.g. it takes 14 copper now, and the second chemical is gone"></textarea>
      </div>
      <div class="inv-add-actions">
        <button id="scw-cancel" class="btn btn-sm btn-outline-secondary">Cancel</button>
        <button id="scw-send" class="btn btn-sm btn-accent"><i class="fa-solid fa-flag"></i> Flag it</button>
      </div>
    </div>`;
  document.body.appendChild(d);
  const close = () => { d.hidden = true; };
  bindBackdropClose(d, close);
  $('#scw-cancel').addEventListener('click', close);
  d.addEventListener('keydown', (e) => { if (e.key === 'Escape') close(); });
  $('#scw-send').addEventListener('click', scwSendReport);
}

function scwOpenReport() {
  if (!scwState.sid) return;
  scwEnsureDialog();
  const name = (scdState.schematic && scdState.schematic.schematicName) || 'this schematic';
  $('#scw-modal-hint').innerHTML = `Flag <b>${escapeHtml(name)}</b> so crafters who use it know to double-check it. `
    + 'If you know the right recipe, <b>Suggest a correction</b> fixes it for everyone.';
  $('#scw-note').value = '';
  $('#scw-modal').hidden = false;
  $('#scw-note').focus();
}

async function scwPost(action, sid, extra = {}) {
  try {
    return await apiFetch('POST', 'api/schematic_watch.php', { data: { action, schematic_id: safeInt(sid), ...extra } });
  } catch (e) { return { ok: false, error: String(e) }; }
}

async function scwSendReport() {
  const btn = $('#scw-send');
  btn.disabled = true;
  const res = await scwPost('report', scwState.sid, { note: $('#scw-note').value.trim() });
  btn.disabled = false;
  if (!res.ok) { toast(res.error || 'Couldn’t flag it — site update pending?', false); return; }
  $('#scw-modal').hidden = true;
  scwState.status = (res.data && res.data.watch) || scwState.status;
  scwRenderBar();
  toast('Flagged — crafters who use it will see it may be out of date');
}

async function scwConfirm(sid, btn) {
  if (btn) btn.disabled = true;
  const res = await scwPost('confirm', sid);
  if (btn) btn.disabled = false;
  if (!res.ok) { toast(res.error || 'Couldn’t save that — site update pending?', false); return false; }
  if (String(sid) === String(scwState.sid)) {
    scwState.status = (res.data && res.data.watch) || null;
    scwRenderBar();
  }
  // drop it from the crafter's list without a refetch
  scwState.mine = scwState.mine.filter((x) => String(x.schematic_id) !== String(sid));
  scwState.mineById.delete(String(sid));
  scwRenderMine();
  scwDecorateMys();
  toast('Thanks — marked still correct for everyone');
  return true;
}

// ---- schematic page ---------------------------------------------------------

function scwEnsurePageBits() {
  if (!$('#scd-watch')) {
    const bar = document.createElement('div');
    bar.id = 'scd-watch';
    bar.className = 'scw-bar';
    bar.hidden = true;
    const after = $('#scd-community');
    if (after) after.insertAdjacentElement('afterend', bar);
  }
  if (!$('#scd-outdated')) {
    const hist = $('#scd-history');
    if (hist) {
      const b = document.createElement('button');
      b.id = 'scd-outdated';
      b.className = 'btn btn-sm';
      b.title = 'Recipe changed in a game update? Flag it so crafters who use it know';
      b.innerHTML = '<i class="fa-solid fa-flag"></i> Flag as outdated';
      hist.insertAdjacentElement('afterend', b);
    }
  }
  if (scwState.wired) return;
  scwState.wired = true;
  $('#scd-outdated')?.addEventListener('click', scwOpenReport);
  $('#scd-watch')?.addEventListener('click', (e) => {
    if (e.target.closest('[data-scwok]')) { scwConfirm(scwState.sid, e.target.closest('button')); return; }
    if (e.target.closest('[data-scwfix]')) { $('#scd-correct')?.click(); return; }
    if (e.target.closest('[data-scwreport]')) scwOpenReport();
  });
}

function scwRenderBar() {
  const bar = $('#scd-watch');
  if (!bar) return;
  const st = scwState.status;
  if (!st || !st.flagged) { bar.hidden = true; bar.innerHTML = ''; return; }
  const reasons = scwReasons(st);
  const canFix = $('#scd-correct') && !$('#scd-correct').hidden;
  bar.innerHTML = `
    <i class="fa-solid fa-triangle-exclamation scw-bar-ico"></i>
    <div class="scw-bar-info">
      <div class="scw-bar-title">May be out of date</div>
      <div class="scw-bar-sub">${reasons.map((r) => r.charAt(0).toUpperCase() + r.slice(1)).join('. ')}.</div>
      ${scwAiHtml(st)}
    </div>
    <div class="scw-bar-actions">
      ${canFix ? '<button class="btn btn-sm btn-outline-secondary" data-scwfix title="Open it in the builder prefilled and change what’s different"><i class="fa-solid fa-wrench"></i> Suggest a correction</button>' : ''}
      <button class="btn btn-sm btn-accent" data-scwok title="You crafted it lately and the recipe matches — clears the flag for everyone"><i class="fa-solid fa-check"></i> Still correct</button>
    </div>`;
  bar.hidden = false;
}

async function scwLoadSchematic(sid) {
  scwState.sid = String(sid);
  scwState.status = null;
  scwEnsurePageBits();
  if ($('#scd-outdated')) $('#scd-outdated').hidden = false;
  scwRenderBar();
  let res;
  try { res = await apiFetch('GET', 'api/schematic_watch.php', { params: { schematic_id: sid } }); }
  catch (_) { return; }
  if (String(sid) !== String(scwState.sid)) return; // navigated on
  scwState.status = (res.ok && res.data && res.data.status) || null;
  // unconfirmed community schematic: its review bar already has Flag as incorrect
  const ob = $('#scd-outdated');
  if (ob) ob.hidden = !!(scwState.status && scwState.status.unconfirmed);
  scwRenderBar();
  // Suggest a correction appears once the verify bar has looked — re-render then
  setTimeout(() => { if (String(sid) === String(scwState.sid)) scwRenderBar(); }, 1500);
}

document.addEventListener('scd:loaded', (e) => scwLoadSchematic(e.detail.id));

// ---- My Schematics ----------------------------------------------------------

function scwEnsureMysPanel() {
  let p = $('#scw-mys');
  if (p) return p;
  const page = $('#page-myschematics');
  const wrap = page && page.querySelector('.table-wrap');
  if (!wrap) return null;
  p = document.createElement('div');
  p.id = 'scw-mys';
  p.className = 'scw-panel';
  p.hidden = true;
  wrap.insertAdjacentElement('beforebegin', p);
  p.addEventListener('click', (e) => {
    const ok = e.target.closest('[data-scwmok]');
    if (ok) { scwConfirm(ok.dataset.scwmok, ok); return; }
    const open = e.target.closest('[data-scwopen]');
    if (open) { openSchematicPage(open.dataset.scwopen, open.dataset.scwname || ''); return; }
    if (e.target.closest('[data-scwtoggle]')) { scwState.open = !scwState.open; scwRenderMine(); }
  });
  return p;
}

function scwRenderMine() {
  const p = scwEnsureMysPanel();
  if (!p) return;
  const items = scwState.mine;
  if (!items.length) { p.hidden = true; p.innerHTML = ''; return; }
  p.hidden = false;
  p.innerHTML = `
    <div class="scw-panel-head" data-scwtoggle role="button" aria-expanded="${scwState.open}">
      <i class="fa-solid fa-triangle-exclamation scw-bar-ico"></i>
      <b>${scwPlural(items.length, 'of your schematics', 'of your schematics')} may be out of date</b>
      <span class="stat_off">— after a game update, check these before you craft</span>
      <i class="fa-solid fa-chevron-${scwState.open ? 'up' : 'down'} scw-chev"></i>
    </div>
    ${scwState.open ? `<div class="scw-list">${items.map((it) => `
      <div class="scw-row">
        <div class="scw-row-main">
          <a role="button" class="scw-row-name" data-scwopen="${escapeHtml(String(it.schematic_id))}" data-scwname="${escapeHtml(it.name)}">${escapeHtml(it.name)}</a>${(it.loadouts || []).filter((l) => l.custom_name).map((l) =>
            ` <span class="mys-loadout">${escapeHtml(l.custom_name)}</span>`).join('')}
          <div class="scw-row-why">${scwReasons(it).join(' · ')}</div>
          ${scwAiHtml(it)}
        </div>
        <span class="scw-row-actions">
          <button class="btn btn-sm btn-outline-secondary" data-scwopen="${escapeHtml(String(it.schematic_id))}" data-scwname="${escapeHtml(it.name)}">Open</button>
          <button class="btn btn-sm btn-accent" data-scwmok="${escapeHtml(String(it.schematic_id))}" title="The recipe matches the game — clears the flag for everyone"><i class="fa-solid fa-check"></i> Still correct</button>
        </span>
      </div>`).join('')}</div>` : ''}`;
}

// a small warning mark on each flagged row in the grid (re-applied after every re-render)
function scwDecorateMys() {
  document.querySelectorAll('#mys-body .scw-rowflag').forEach((el) => el.remove());
  if (!scwState.mineById.size || typeof mysState === 'undefined') return;
  document.querySelectorAll('#mys-body tr[data-idx]').forEach((tr) => {
    const s = mysState.items[safeInt(tr.dataset.idx)];
    const it = s && scwState.mineById.get(String(s.schematic_id));
    const cell = it && tr.querySelector('td.col-name');
    if (!cell) return;
    const mark = document.createElement('i');
    mark.className = 'fa-solid fa-triangle-exclamation scw-rowflag';
    mark.title = `May be out of date: ${scwReasons(it).join('; ').replace(/<[^>]+>/g, '')}`;
    cell.appendChild(mark);
  });
}

async function scwLoadMine() {
  let res;
  try { res = await apiFetch('GET', 'api/schematic_watch.php', { params: { action: 'mine' } }); }
  catch (_) { return; }
  if (!res.ok || !res.data) return; // site without the endpoint — nothing to show
  scwState.mine = res.data.items || [];
  scwState.mineById = new Map(scwState.mine.map((x) => [String(x.schematic_id), x]));
  scwRenderMine();
  scwDecorateMys();
}
