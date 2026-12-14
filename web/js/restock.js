/* Restock Run (idea #32) — My Inventory's "Needs restock" as a checklist you walk
   vendor by vendor. Start a run and every item at or below its threshold lands
   on it, grouped by vendor, each with how many to add (your sales pace's
   Suggest, or enough to clear the threshold). Tick a line as you stock it and
   its Stocked goes up right then; untick to take it back off.

   The run lives on the site (api/restock_run.php), not in this window, so you
   can start it here and finish it on your phone at the vendor (the website's
   Restock Run page is the same list). Ticking ADDS to Stocked — a sale that
   lands while you're out stocking still counts. */

const rrState = { run: null, needs: [], loading: false, hideDone: false, busy: new Set() };
const RR_HIDE_KEY = 'rr-hide-done';
const RR_NOVENDOR = 'No vendor set';

// how many a line adds: the Suggest number (sales pace over the inventory page's
// window and cover days), never less than what clears the threshold
function rrPlanFor(leaf, pace = invPace()) {
  const s = safeInt(leaf.stocked), t = safeInt(leaf.threshold);
  return Math.max(invSuggest(leaf, pace), t + 1 - s, 1);
}

// every stock row (variants in place of their item) that's at/below its own
// threshold — the same rule as the Needs restock filter
async function rrFetchNeeds() {
  const res = await invFetchAll({ inventory_type: 'restock', sort: 'item_name', order: 'ASC' });
  if (!res.ok || !res.data) return { ok: false, error: res.error || 'failed to load inventory' };
  const pace = invPace();
  const leaves = invLeaves(res.data.results || []).filter((l) => !Number(l.one_off)
    && safeInt(l.threshold) >= 0 && safeInt(l.stocked) <= safeInt(l.threshold));
  return { ok: true, needs: leaves.map((l) => ({ inventory_id: safeInt(l.id), item_name: l.item_name, vendor: String(l.vendor || '').trim(),
    stocked: safeInt(l.stocked), threshold: safeInt(l.threshold), planned: rrPlanFor(l, pace) })) };
}

async function rrApi(data) {
  let res;
  try { res = await apiFetch('POST', 'api/restock_run.php', { data }); } catch (e) { res = { ok: false, error: String(e) }; }
  if (!res.ok) { toast(res.error || 'Restock run: something went wrong', false); checkAuthError(res.error); }
  return res;
}

async function loadRestock() {
  rrState.loading = true;
  $('#rr-loading').hidden = false;
  $('#rr-empty').hidden = true;
  let res;
  try { res = await apiFetch('GET', 'api/restock_run.php'); } catch (e) { res = { ok: false, error: String(e) }; }
  if (res.ok && res.data && !res.data.run) {
    // no run open: show what one would hold
    const n = await rrFetchNeeds();
    rrState.needs = n.ok ? n.needs : [];
    if (!n.ok) res = { ok: false, error: n.error };
  }
  rrState.loading = false;
  $('#rr-loading').hidden = true;
  if (res.ok && res.data) visitMark('restock');
  if (!res.ok || !res.data) {
    $('#rr-body').innerHTML = '';
    $('#rr-empty').textContent = /404|not found/i.test(String(res.error || ''))
      ? 'Restock Run needs the latest swgtracker.com update.' : `Error: ${res.error || 'failed to load'}`;
    $('#rr-empty').hidden = false;
    checkAuthError(res.error);
    return;
  }
  if ('run' in res.data) rrState.run = res.data.run;
  renderRestock();
}

// lines → [[vendor, lines]] sorted by vendor, the no-vendor group last
function rrByVendor(lines) {
  const m = new Map();
  for (const l of lines) {
    const v = l.vendor || RR_NOVENDOR;
    if (!m.has(v)) m.set(v, []);
    m.get(v).push(l);
  }
  return [...m.entries()].sort((a, b) => (a[0] === RR_NOVENDOR) - (b[0] === RR_NOVENDOR) || a[0].localeCompare(b[0]))
    .map(([v, ls]) => [v, ls.sort((a, b) => String(a.item_name).localeCompare(String(b.item_name)))]);
}

function rrLineHtml(l, inRun) {
  const id = safeInt(l.inventory_id);
  const done = inRun && !!Number(l.done);
  const busy = rrState.busy.has(id);
  const now = l.stocked == null ? null : safeInt(l.stocked);
  const stockTxt = l.gone ? '<span class="rr-gone">removed from your inventory</span>'
    : done ? `Stocked <b>${fmtNum(now)}</b> <span class="rr-was">(+${fmtNum(safeInt(l.added))})</span>`
    : `Stocked <b class="${now < 0 ? 'inv-neg' : 'inv-low'}">${fmtNum(now)}</b> <span class="rr-was">· threshold ${fmtNum(safeInt(l.threshold))}</span>`;
  return `<div class="rr-line${done ? ' done' : ''}${l.gone ? ' gone' : ''}" data-rrid="${id}">
    ${inRun ? `<label class="rr-check" title="${done ? 'Untick — takes the added stock back off' : 'Tick when it’s on the vendor — adds this many to Stocked'}">
      <input type="checkbox" data-rrtick="${id}"${done ? ' checked' : ''}${busy || l.gone ? ' disabled' : ''}><span class="rr-box"><i class="fa-solid fa-check"></i></span></label>` : ''}
    <div class="rr-main">
      <div class="rr-name">${escapeHtml(l.item_name || '')}</div>
      <div class="rr-stock">${stockTxt}</div>
    </div>
    <div class="rr-plan" title="${done ? 'Added when you ticked it' : 'How many you’re putting out — change it before you tick'}">
      ${done ? `<span class="rr-plan-done">+${fmtNum(safeInt(l.added))}</span>`
        : `<span class="rr-plus">+</span><input type="number" class="form-control filter-input rr-plan-in" min="0" inputmode="numeric" data-rrplan="${id}" value="${safeInt(l.planned)}"${l.gone ? ' disabled' : ''}>`}
    </div>
    ${inRun && !done ? `<button class="btn btn-icon rr-drop" data-rrdrop="${id}" title="Take it off this run (its stock stays as it is)"><i class="fa-solid fa-xmark"></i></button>` : ''}
  </div>`;
}

function renderRestock() {
  const run = rrState.run;
  const inRun = !!run;
  const lines = inRun ? run.items : rrState.needs;
  $('#rr-start').hidden = inRun;
  $('#rr-finish').hidden = !inRun;
  $('#rr-addnew').hidden = !inRun;
  $('#rr-hidedone-wrap').hidden = !inRun;
  const total = lines.length;
  const doneN = inRun ? lines.filter((l) => Number(l.done)).length : 0;
  const groups = rrByVendor(lines);
  const vendorsLeft = inRun ? groups.filter(([, ls]) => ls.some((l) => !Number(l.done) && !l.gone)).length : groups.length;
  const sum = $('#rr-summary');
  if (!total) {
    sum.hidden = true;
  } else if (inRun) {
    const pct = Math.round((doneN / total) * 100);
    sum.innerHTML = `<div class="rr-prog"><span style="width:${pct}%"></span></div>
      <div class="rr-sumtxt"><b>${fmtNum(doneN)}</b> of ${fmtNum(total)} stocked${vendorsLeft
        ? ` · ${fmtNum(vendorsLeft)} vendor${vendorsLeft === 1 ? '' : 's'} to go` : ' · all done — Finish run when you’re back'}
        <span class="rr-since">started ${fmtAgoTip(run.started_at)}</span></div>`;
    sum.hidden = false;
  } else {
    sum.innerHTML = `<div class="rr-sumtxt"><b>${fmtNum(total)}</b> item${total === 1 ? '' : 's'} need restocking across
      ${fmtNum(groups.length)} vendor${groups.length === 1 ? '' : 's'}. Check the numbers, then <b>Start run</b> and tick each one off as you stock it.</div>`;
    sum.hidden = false;
  }
  const empty = $('#rr-empty');
  if (!total) {
    $('#rr-body').innerHTML = '';
    empty.innerHTML = inRun ? 'This run is empty — <b>Add new</b> picks up anything that needs restocking now, or <b>Finish run</b>.'
      : 'Nothing needs restocking — every item is above its threshold. Set thresholds on <a href="#" data-rrgo="inventory">My Inventory</a>.';
    empty.hidden = false;
    return;
  }
  empty.hidden = true;
  const hide = inRun && rrState.hideDone;
  $('#rr-body').innerHTML = groups.map(([vendor, ls]) => {
    const left = ls.filter((l) => !Number(l.done) && !l.gone).length;
    const shown = hide ? ls.filter((l) => !Number(l.done)) : ls;
    const allDone = inRun && !left;
    return `<section class="rr-vendor${allDone ? ' all-done' : ''}">
      <header class="rr-vhead">
        <i class="fa-solid ${vendor === RR_NOVENDOR ? 'fa-circle-question' : 'fa-store'}"></i>
        <span class="rr-vname">${escapeHtml(vendor)}</span>
        <span class="rr-vcount">${allDone ? '<i class="fa-solid fa-check"></i> all stocked' : inRun ? `${fmtNum(left)} to stock` : `${fmtNum(ls.length)} item${ls.length === 1 ? '' : 's'}`}</span>
        ${inRun && left > 1 ? `<button class="btn btn-sm btn-outline-secondary rr-vall" data-rrvall="${escapeHtml(vendor)}" title="Tick every line at this vendor">Tick all</button>` : ''}
      </header>
      ${shown.length ? shown.map((l) => rrLineHtml(l, inRun)).join('') : '<div class="rr-hidden-note">All stocked — hidden</div>'}
    </section>`;
  }).join('');
}

function rrLine(id) { return (rrState.run?.items || []).find((l) => safeInt(l.inventory_id) === id); }

async function rrTick(id, done) {
  const l = rrLine(id);
  if (!l || rrState.busy.has(id)) return false;
  rrState.busy.add(id);
  const res = await rrApi({ action: 'tick', inventory_id: id, done: done ? 1 : 0 });
  rrState.busy.delete(id);
  if (res.ok && res.data) {
    if (res.data.status !== 'unchanged') {
      l.done = done ? 1 : 0;
      l.added = done ? safeInt(l.planned) : 0;
      if (res.data.stocked != null) l.stocked = safeInt(res.data.stocked);
    } else {
      await loadRestock();   // the phone (or another window) got there first
      return true;
    }
  }
  renderRestock();
  if (typeof salesInvNames !== 'undefined') salesInvNames = null;
  loadedPages.delete('inventory');
  return res.ok;
}

async function rrStart() {
  const btn = $('#rr-start');
  btn.disabled = true;
  // fresh numbers at the moment of starting — the preview may be minutes old
  const n = await rrFetchNeeds();
  if (!n.ok) { btn.disabled = false; toast(n.error, false); return; }
  // keep any amount typed into the preview
  const typed = new Map(rrState.needs.map((l) => [l.inventory_id, l.planned]));
  const items = n.needs.map((l) => ({ inventory_id: l.inventory_id, planned: typed.has(l.inventory_id) ? typed.get(l.inventory_id) : l.planned }));
  const res = await rrApi({ action: 'start', items });
  btn.disabled = false;
  if (res.ok && res.data) {
    rrState.run = res.data.run;
    renderRestock();
    toast(`Restock run started — ${items.length} item${items.length === 1 ? '' : 's'}`);
  }
}

function initRestock() {
  // the page itself, injected so index.html only carries its menu entry
  const host = document.querySelector('main.app-content');
  if (!host || $('#page-restock')) return;
  host.insertAdjacentHTML('beforeend', `
      <section id="page-restock" class="page">
        <div class="page-head">
          <h1>Restock Run</h1>
          <i class="fa-solid fa-circle-info info-tip"
             title="Everything at or below its restock threshold on My Inventory, as a checklist grouped by vendor. Start a run, then tick each item as you put it out — its Stocked goes up right away. The run is saved on swgtracker.com, so you can finish it on your phone (swgtracker.com › Restock Run)."></i>
          <label class="pin-toggle rr-hidedone" id="rr-hidedone-wrap" hidden title="Hide lines you've already stocked">
            <input type="checkbox" id="rr-hidedone"> Hide stocked</label>
          <button class="btn btn-icon" data-refresh="restock" title="Refresh"><i class="fa-solid fa-rotate-right"></i></button>
          <button id="rr-addnew" class="btn btn-sm btn-outline-secondary" hidden title="Add anything that's dropped to its threshold since the run started"><i class="fa-solid fa-plus"></i> Add new</button>
          <button id="rr-finish" class="btn btn-sm btn-outline-secondary" hidden title="Close this run — the stock you ticked stays added"><i class="fa-solid fa-flag-checkered"></i> Finish run</button>
          <button id="rr-start" class="btn btn-sm btn-accent" title="Save this list as your run so you can tick items off here or on your phone"><i class="fa-solid fa-list-check"></i> Start run</button>
        </div>
        <div id="rr-summary" class="rr-summary" hidden></div>
        <div class="rr-wrap">
          <div id="rr-body" class="rr-body"></div>
          <div id="rr-loading" class="grid-loading" hidden><span class="spinner"></span> Loading…</div>
          <div id="rr-empty" class="grid-empty" hidden></div>
        </div>
      </section>`);

  // My Inventory's head gets a door in, next to Add Item
  const add = $('#inv-add-open');
  if (add && !$('#inv-restock-run')) {
    add.insertAdjacentHTML('beforebegin', `<button id="inv-restock-run" class="btn btn-sm btn-outline-secondary" title="Walk your Needs restock list vendor by vendor and tick items off as you stock them"><i class="fa-solid fa-list-check"></i> Restock run</button>`);
    $('#inv-restock-run').addEventListener('click', () => showPage('restock'));
  }

  try { rrState.hideDone = localStorage.getItem(RR_HIDE_KEY) === '1'; } catch (_) {}
  $('#rr-hidedone').checked = rrState.hideDone;
  $('#rr-hidedone').addEventListener('change', (e) => {
    rrState.hideDone = e.target.checked;
    try { localStorage.setItem(RR_HIDE_KEY, rrState.hideDone ? '1' : ''); } catch (_) {}
    renderRestock();
  });
  $('[data-refresh="restock"]').addEventListener('click', () => loadRestock());
  $('#rr-start').addEventListener('click', rrStart);
  $('#rr-finish').addEventListener('click', async (e) => {
    const btn = e.currentTarget;
    const left = (rrState.run?.items || []).filter((l) => !Number(l.done) && !l.gone).length;
    if (!confirmArmLabeled(btn, left ? `Finish with ${left} unticked?` : 'Finish run?')) return;
    const res = await rrApi({ action: 'finish' });
    if (res.ok) { rrState.run = null; toast('Restock run finished'); loadRestock(); }
  });
  $('#rr-addnew').addEventListener('click', async () => {
    const n = await rrFetchNeeds();
    if (!n.ok) { toast(n.error, false); return; }
    const res = await rrApi({ action: 'add', items: n.needs.map((l) => ({ inventory_id: l.inventory_id, planned: l.planned })) });
    if (res.ok && res.data) {
      rrState.run = res.data.run;
      renderRestock();
      const k = safeInt(res.data.added);
      toast(k ? `Added ${k} item${k === 1 ? '' : 's'} that need restocking` : 'Nothing new needs restocking');
    }
  });

  const body = $('#rr-body');
  body.addEventListener('change', async (e) => {
    const tick = e.target.closest('[data-rrtick]');
    if (tick) { rrTick(safeInt(tick.dataset.rrtick), tick.checked); return; }
    const plan = e.target.closest('[data-rrplan]');
    if (!plan) return;
    const id = safeInt(plan.dataset.rrplan);
    const v = Math.max(0, safeInt(plan.value));
    plan.value = v;
    if (rrState.run) {
      const l = rrLine(id);
      if (!l || safeInt(l.planned) === v) return;
      const res = await rrApi({ action: 'plan', inventory_id: id, planned: v });
      if (res.ok) l.planned = v; else plan.value = safeInt(l.planned);
    } else {
      const l = rrState.needs.find((x) => x.inventory_id === id);
      if (l) l.planned = v;
    }
  });
  // Enter in an amount box = save it and tick the line (stocking one at a time at the vendor)
  body.addEventListener('keydown', (e) => {
    const plan = e.target.closest('[data-rrplan]');
    if (!plan || e.key !== 'Enter' || !rrState.run) return;
    e.preventDefault();
    plan.dispatchEvent(new Event('change', { bubbles: true }));
    setTimeout(() => rrTick(safeInt(plan.dataset.rrplan), true), 0);
  });
  body.addEventListener('click', async (e) => {
    const go = e.target.closest('[data-rrgo]');
    if (go) { e.preventDefault(); showPage(go.dataset.rrgo); return; }
    const drop = e.target.closest('[data-rrdrop]');
    if (drop) {
      const id = safeInt(drop.dataset.rrdrop);
      const res = await rrApi({ action: 'remove', inventory_id: id });
      if (res.ok && rrState.run) { rrState.run.items = rrState.run.items.filter((l) => safeInt(l.inventory_id) !== id); renderRestock(); }
      return;
    }
    const all = e.target.closest('[data-rrvall]');
    if (all) {
      const ids = (rrState.run?.items || []).filter((l) => (l.vendor || RR_NOVENDOR) === all.dataset.rrvall && !Number(l.done) && !l.gone)
        .map((l) => safeInt(l.inventory_id));
      all.disabled = true;
      let ok = 0;
      for (const id of ids) if (await rrTick(id, true)) ok++;   // one at a time: each is its own logged stock change
      toast(`Stocked ${ok} item${ok === 1 ? '' : 's'} at ${all.dataset.rrvall}`, ok === ids.length);
    }
  });
}

initRestock();
document.addEventListener('DOMContentLoaded', () => {
  if (typeof PAGE_LOADERS !== 'undefined') PAGE_LOADERS.restock = () => loadRestock();
});
// a run moves under us (ticks from the phone) — refresh on every visit, not just the first,
// unless the last read is under a minute old and nothing changed since (perf 2026-12-14)
document.addEventListener('page:show', (e) => {
  if (e.detail?.key === 'restock' && loadedPages.has('restock') && !rrState.loading && !visitFresh('restock', 60 * 1000)) loadRestock();
});
