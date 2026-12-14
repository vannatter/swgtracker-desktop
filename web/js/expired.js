/* Expired Listings (idea #34) — bazaar and vendor listings that ended unsold,
   read on the site from the game mail the Mail monitor already uploads
   (api/expired_listings.php, includes/expired_listings.php):
     "Auction Unsuccessful"     — a bazaar listing ended unsold (waits at the terminal)
     "Vendor Sale Unsuccessful" — a vendor listing ended unsold
     "Auction Item Expired"     — an unsold bazaar item was never picked up: gone
   So you know what came back and needs relisting; tick it off as Relisted, or
   Dismiss what you won't put back up. Identical items from the same place fold
   into one row (×4) — the actions cover all of them. */

const exState = { items: [], filter: 'open', q: '', loaded: false, checked: new Set() };
const EX_STATUS = {
  open: { label: 'To relist', icon: 'fa-rotate-left' },
  relisted: { label: 'Relisted', icon: 'fa-check' },
  dismissed: { label: 'Dismissed', icon: 'fa-eye-slash' },
  lost: { label: 'Gone — not picked up', icon: 'fa-hourglass-end' },
};

async function loadExpired(force = false) {
  if (exState.loaded && !force) { renderExpired(); return; }
  $('#ex-loading').hidden = false;
  $('#ex-empty').hidden = true;
  let res;
  try { res = await apiFetch('GET', 'api/expired_listings.php'); } catch (e) { res = { ok: false, error: String(e) }; }
  $('#ex-loading').hidden = true;
  if (!res.ok || !res.data || !Array.isArray(res.data.items)) {
    $('#ex-body').innerHTML = '';
    $('#ex-empty').textContent = /404|not found/i.test(String(res.error || ''))
      ? 'Expired Listings needs the latest swgtracker.com update.' : `Error: ${res.error || 'failed to load'}`;
    $('#ex-empty').hidden = false;
    checkAuthError(res.error);
    return;
  }
  exState.items = res.data.items;
  exState.loaded = true;
  visitMark('expired');
  renderExpired();
  exSyncPill(exState.items.filter((i) => i.status === 'open').length);
}

const exWhere = (i) => (i.kind === 'vendor' ? i.vendor || 'Vendor' : 'Bazaar');
// identical item + place + status = one row; ids carries every line in it
function exRows() {
  const q = exState.q.trim().toLowerCase();
  const f = exState.filter;
  const m = new Map();
  for (const i of exState.items) {
    if (f !== 'all' && i.status !== f) continue;
    if (q && !`${i.item} ${exWhere(i)} ${i.location}`.toLowerCase().includes(q)) continue;
    const key = `${i.status}|${i.kind === 'vendor' ? `v:${i.vendor}` : 'bazaar'}|${i.item}`;
    const g = m.get(key);
    if (g) { g.ids.push(i.id); g.first = Math.min(g.first, i.at); g.last = Math.max(g.last, i.at); }
    else m.set(key, { key, ids: [i.id], item: i.item, kind: i.kind, vendor: i.vendor, location: i.location, status: i.status, first: i.at, last: i.at });
  }
  return [...m.values()].sort((a, b) => b.last - a.last || a.item.localeCompare(b.item));
}

function exRowHtml(g) {
  const st = EX_STATUS[g.status] || EX_STATUS.open;
  const n = g.ids.length;
  const ids = g.ids.join(',');
  const lost = g.status === 'lost';
  const where = g.kind === 'vendor'
    ? `<i class="fa-solid fa-store"></i> ${escapeHtml(g.vendor || 'Vendor')}${g.location ? `<div class="ex-loc">${escapeHtml(g.location)}</div>` : ''}`
    : '<i class="fa-solid fa-building-columns"></i> Bazaar';
  const ended = fmtAgo(g.first) === fmtAgo(g.last) ? fmtAgoTip(g.last)
    : `<span title="${escapeHtml(`${fmtDate(g.first)} – ${fmtDate(g.last)}`)}">${fmtAgo(g.last)} <span class="ex-span">· first ${fmtAgo(g.first)}</span></span>`;
  return `<tr data-exkey="${escapeHtml(g.key)}">
    <td class="pin-cell"><input type="checkbox" class="ex-sel" data-exsel="${escapeHtml(g.key)}"${exState.checked.has(g.key) ? ' checked' : ''}></td>
    <td class="col-name res-name">${escapeHtml(g.item)}${n > 1 ? ` <span class="ex-n" title="${n} of these came back">×${n}</span>` : ''}</td>
    <td class="col-text ex-where">${where}</td>
    <td class="col-text res-type">${ended}</td>
    <td class="col-text"><span class="ex-status ex-st-${g.status}"${lost ? ' title="It ended unsold and wasn’t picked up from the bazaar in time, so the game removed it"' : ''}><i class="fa-solid ${st.icon}"></i> ${st.label}</span></td>
    <td class="col-actions ex-actions">${g.status === 'open'
      ? `<button class="btn btn-icon" data-exset="dismissed" data-exids="${ids}" title="Dismiss — you won't relist ${n > 1 ? 'these' : 'it'}"><i class="fa-solid fa-eye-slash"></i></button>
         <button class="btn btn-sm btn-accent ex-relist" data-exset="relisted" data-exids="${ids}" title="Put back up for sale"><i class="fa-solid fa-check"></i> Relisted</button>`
      : lost ? `<button class="btn btn-icon" data-exset="dismissed" data-exids="${ids}" title="Dismiss"><i class="fa-solid fa-eye-slash"></i></button>`
      : `<button class="btn btn-icon" data-exset="open" data-exids="${ids}" title="Undo — back to To relist"><i class="fa-solid fa-rotate-left"></i></button>`}</td>
  </tr>`;
}

function renderExpired() {
  const rows = exRows();
  const keys = new Set(rows.map((g) => g.key));
  for (const k of [...exState.checked]) if (!keys.has(k)) exState.checked.delete(k);
  $('#ex-body').innerHTML = rows.map(exRowHtml).join('');
  const open = exState.items.filter((i) => i.status === 'open');
  const bazaar = open.filter((i) => i.kind === 'bazaar').length;
  const hint = $('#ex-hint');
  hint.hidden = !(bazaar && exState.filter === 'open');
  hint.innerHTML = `<i class="fa-solid fa-circle-info"></i> Unsold bazaar items wait at any bazaar terminal under <b>Available Items</b> — pick them up before they expire, or the game removes them.`;
  const empty = $('#ex-empty');
  if (!rows.length) {
    empty.innerHTML = exState.filter === 'open' && !exState.q
      ? 'Nothing to relist. Bazaar and vendor listings that end unsold show up here from your game mail — keep the <b>Mail</b> monitor running.'
      : 'Nothing here.';
    empty.hidden = false;
  } else empty.hidden = true;
  const lines = rows.reduce((n, g) => n + g.ids.length, 0);
  $('#ex-count').textContent = rows.length ? `${fmtNum(lines)} listing${lines === 1 ? '' : 's'}` : '';
  exSyncSel(rows);
}

function exSyncSel(rows = exRows()) {
  const n = exState.checked.size;
  const all = $('#ex-selall');
  all.checked = rows.length > 0 && n === rows.length;
  all.indeterminate = n > 0 && n < rows.length;
  $('#ex-selbar').hidden = !n;
  const lines = rows.filter((g) => exState.checked.has(g.key)).reduce((k, g) => k + g.ids.length, 0);
  if (n) $('#ex-selbar-n').textContent = `${fmtNum(lines)} selected`;
  // what the bar offers follows what's checked: open rows relist, handled rows go back
  const st = new Set(rows.filter((g) => exState.checked.has(g.key)).map((g) => g.status));
  $('#ex-bulk-relist').hidden = !st.has('open');
  $('#ex-bulk-dismiss').hidden = !(st.has('open') || st.has('lost'));
  $('#ex-bulk-undo').hidden = !(st.has('relisted') || st.has('dismissed'));
}

function exSyncPill(open) {
  const pill = $('#nav-exp-pill');
  if (!pill) return;
  pill.textContent = open;
  pill.hidden = !open;
  pill.title = `${open} unsold listing${open === 1 ? '' : 's'} to relist`;
}

async function exSet(ids, status) {
  if (!ids.length) return;
  let res;
  try { res = await apiFetch('POST', 'api/expired_listings.php', { data: { action: 'set', ids, status } }); } catch (e) { res = { ok: false, error: String(e) }; }
  if (!res.ok) { toast(res.error || 'Could not save', false); checkAuthError(res.error); return; }
  const set = new Set(ids);
  const now = Math.floor(Date.now() / 1000);
  for (const i of exState.items) {
    if (!set.has(i.id)) continue;
    // mirror the server: lost lines only ever leave by Dismiss
    if (status !== 'dismissed' && (i.status === 'lost' || i.kind === 'lost')) continue;
    i.status = status; i.handled_at = status === 'open' ? null : now;
  }
  exState.checked.clear();
  renderExpired();
  exSyncPill(exState.items.filter((i) => i.status === 'open').length);
  const n = safeInt(res.data?.changed) || ids.length;
  const word = { relisted: 'marked relisted', dismissed: 'dismissed', open: 'back on To relist' }[status];
  if (status === 'open') toast(`${n} listing${n === 1 ? '' : 's'} ${word}`);
  else toastAction(`${n} listing${n === 1 ? '' : 's'} ${word}`, 'Undo', () => exSet(ids, 'open'));
}

let exOpenN = null;   // last open count — 0 with the mail monitor off = nothing can change, skip the sweep
async function exSweep() {
  let res;
  try { res = await apiFetch('GET', 'api/expired_listings.php', { params: { count: 1 } }); } catch (_) { return; }
  if (!res || !res.ok || !res.data || res.data.open === undefined) return;   // older site: no pill
  exOpenN = safeInt(res.data.open);
  exSyncPill(exOpenN);
}

function initExpired() {
  const host = document.querySelector('main.app-content');
  if (!host || $('#page-expired')) return;
  host.insertAdjacentHTML('beforeend', `
      <section id="page-expired" class="page">
        <div class="page-head">
          <h1>Expired Listings</h1>
          <i class="fa-solid fa-circle-info info-tip"
             title="Bazaar and vendor listings that ended without selling, read from the game's auction mail that the Mail monitor uploads. Mark them Relisted as you put them back up, or Dismiss the ones you won't. Identical items from the same place share one row."></i>
          <select id="ex-filter" class="form-select filter-select head-filter" title="Which listings">
            <option value="open">To relist</option>
            <option value="relisted">Relisted</option>
            <option value="dismissed">Dismissed</option>
            <option value="lost">Gone — not picked up</option>
            <option value="all">All</option>
          </select>
          <input id="ex-search" type="text" class="form-control filter-input head-search" placeholder="Search...">
          <button class="btn btn-icon" data-refresh="expired" title="Refresh — checks for new auction mail"><i class="fa-solid fa-rotate-right"></i></button>
        </div>
        <div id="ex-hint" class="ex-hint" hidden></div>
        <div id="ex-selbar" class="inv-selbar" hidden>
          <span id="ex-selbar-n" class="inv-selbar-count"></span>
          <button id="ex-bulk-undo" class="btn btn-sm btn-outline-secondary" title="Back to To relist"><i class="fa-solid fa-rotate-left"></i> Undo</button>
          <button id="ex-bulk-dismiss" class="btn btn-sm btn-outline-secondary" title="You won't relist these"><i class="fa-solid fa-eye-slash"></i> Dismiss</button>
          <button id="ex-bulk-relist" class="btn btn-sm btn-accent" title="You've put these back up"><i class="fa-solid fa-check"></i> Mark relisted</button>
          <button id="ex-sel-clear" class="btn btn-icon" title="Clear selection"><i class="fa-solid fa-xmark"></i></button>
        </div>
        <div class="table-wrap">
          <table class="data-grid ex-grid" id="ex-grid">
            <thead><tr><th class="pin-cell"><input type="checkbox" id="ex-selall" title="Select every row shown"></th><th>Item</th><th>Where</th><th>Ended</th><th>Status</th><th class="col-actions"></th></tr></thead>
            <tbody id="ex-body"></tbody>
          </table>
          <div id="ex-loading" class="grid-loading" hidden><span class="spinner"></span> Loading…</div>
          <div id="ex-empty" class="grid-empty" hidden></div>
        </div>
        <div class="pager"><span id="ex-count" class="pager-status"></span></div>
      </section>`);
  $('#ex-filter').addEventListener('change', (e) => { exState.filter = e.target.value; exState.checked.clear(); renderExpired(); });
  $('#ex-search').addEventListener('input', (e) => { exState.q = e.target.value; renderExpired(); });
  $('[data-refresh="expired"]').addEventListener('click', () => loadExpired(true));
  const idsOf = (keys) => exRows().filter((g) => keys.has(g.key)).flatMap((g) => g.ids);
  $('#ex-body').addEventListener('change', (e) => {
    const cb = e.target.closest('.ex-sel');
    if (!cb) return;
    if (cb.checked) exState.checked.add(cb.dataset.exsel); else exState.checked.delete(cb.dataset.exsel);
    exSyncSel();
  });
  $('#ex-selall').addEventListener('change', (e) => {
    exState.checked = new Set(e.target.checked ? exRows().map((g) => g.key) : []);
    renderExpired();
  });
  $('#ex-sel-clear').addEventListener('click', () => { exState.checked.clear(); renderExpired(); });
  const bulk = (status, from) => () => {
    const keys = new Set(exRows().filter((g) => exState.checked.has(g.key) && from.includes(g.status)).map((g) => g.key));
    exSet(idsOf(keys), status);
  };
  $('#ex-bulk-relist').addEventListener('click', bulk('relisted', ['open']));
  $('#ex-bulk-dismiss').addEventListener('click', bulk('dismissed', ['open', 'lost']));
  $('#ex-bulk-undo').addEventListener('click', bulk('open', ['relisted', 'dismissed']));
  $('#ex-body').addEventListener('click', (e) => {
    const b = e.target.closest('[data-exset]');
    if (!b) return;
    b.disabled = true;
    exSet(String(b.dataset.exids).split(',').map(safeInt).filter(Boolean), b.dataset.exset);
  });
}

initExpired();
document.addEventListener('DOMContentLoaded', () => {
  if (typeof PAGE_LOADERS !== 'undefined') PAGE_LOADERS.expired = () => loadExpired();
});
// new auction mail arrives all the time — a visit re-reads it unless the last read is
// under 90 s old and nothing was changed since (perf 2026-12-14; Refresh always reloads)
document.addEventListener('page:show', (e) => {
  if (e.detail?.key === 'expired' && exState.loaded && !visitFresh('expired', 90 * 1000)) loadExpired(true);
});
// sidebar pill: shared clock (shared.js bgSweep) — skipped while hidden, catches up on return;
// stands down while there's nothing to relist and the mail monitor (the only source) is off
bgSweep('expired', exSweep, { first: 5 * 60 * 1000, every: 30 * 60 * 1000,
  inUse: () => exOpenN !== 0 || exState.items.length > 0 || !!document.getElementById('btn-monitor')?.classList.contains('running') });
