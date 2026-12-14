/* Commissions (idea #35) — custom orders taken from customers: who ordered
   what, the agreed price and any deposit, when it's due, and where it's at
   (ordered → crafted → delivered → paid, or cancelled). Saved on the site
   (api/commissions.php). The list is small, so filtering and sorting happen
   here; the sidebar pill counts open orders that are overdue or due within a day. */

const CO_STATUS = {
  ordered: { label: 'Ordered', icon: 'fa-clipboard-list', next: 'crafted', nextLabel: 'Crafted' },
  crafted: { label: 'Crafted', icon: 'fa-hammer', next: 'delivered', nextLabel: 'Delivered' },
  delivered: { label: 'Delivered', icon: 'fa-truck-fast', next: 'paid', nextLabel: 'Paid' },
  paid: { label: 'Paid', icon: 'fa-circle-check' },
  cancelled: { label: 'Cancelled', icon: 'fa-ban' },
};
const CO_OPEN = new Set(['ordered', 'crafted', 'delivered']);
const CO_DUE_SOON = 86400;    // the pill counts open orders due within a day
const coState = { orders: [], filter: 'open', q: '', editId: 0, loaded: false };

const coOwed = (o) => (o.status === 'paid' || o.status === 'cancelled' || o.price == null ? 0 : Math.max(0, safeInt(o.price) - safeInt(o.deposit)));
const coNow = () => Math.floor(Date.now() / 1000);
// "2026-12-24" (the date box) <-> unix end of that day, local time — "due the 24th" means by the end of it
const coDateToTs = (v) => { if (!v) return 0; const d = new Date(`${v}T23:59:59`); return Number.isNaN(d.getTime()) ? 0 : Math.floor(d.getTime() / 1000); };
const coTsToDate = (ts) => { if (!ts) return ''; const d = new Date(ts * 1000); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const coDayLabel = (ts) => new Date(ts * 1000).toLocaleDateString(appDateFmt === 'intl' ? 'en-GB' : 'en-US', { month: 'short', day: 'numeric' });

function coDueHtml(o) {
  if (!o.due_at) return '<span class="stat_off">—</span>';
  const left = safeInt(o.due_at) - coNow();
  const days = Math.ceil(left / 86400);
  const open = CO_OPEN.has(o.status);
  let rel = '', cls = '';
  if (open) {
    if (left < 0) { rel = `${Math.max(1, Math.floor(-left / 86400))}d overdue`; cls = 'co-late'; }
    else if (left <= CO_DUE_SOON) { rel = coTsToDate(o.due_at) === coTsToDate(coNow()) ? 'due today' : 'due tomorrow'; cls = 'co-soon'; }
    else rel = `in ${days}d`;
  }
  return `<span class="co-due ${cls}" title="Due by the end of ${escapeHtml(new Date(o.due_at * 1000).toLocaleDateString())}">${escapeHtml(coDayLabel(o.due_at))}${rel ? ` <span class="co-rel">${rel}</span>` : ''}</span>`;
}

async function loadCommissions(force = false) {
  if (coState.loaded && !force) { renderCommissions(); return; }
  $('#co-loading').hidden = false;
  $('#co-empty').hidden = true;
  let res;
  try { res = await apiFetch('GET', 'api/commissions.php'); } catch (e) { res = { ok: false, error: String(e) }; }
  $('#co-loading').hidden = true;
  if (!res.ok || !res.data || !Array.isArray(res.data.orders)) {
    $('#co-body').innerHTML = '';
    $('#co-empty').textContent = /404|not found/i.test(String(res.error || ''))
      ? 'Commissions needs the latest swgtracker.com update.' : `Error: ${res.error || 'failed to load orders'}`;
    $('#co-empty').hidden = false;
    checkAuthError(res.error);
    return;
  }
  coState.orders = res.data.orders;
  coState.loaded = true;
  renderCommissions();
  coSyncPill();
}

function coVisible() {
  const q = coState.q.trim().toLowerCase();
  const f = coState.filter;
  return coState.orders.filter((o) => {
    if (f === 'open' ? !CO_OPEN.has(o.status) : f === 'owed' ? !coOwed(o) : f !== 'all' && o.status !== f) return false;
    return !q || `${o.customer} ${o.item} ${o.notes}`.toLowerCase().includes(q);
  }).sort((a, b) => {
    // open work first by due date (no date last), then the rest newest first
    const ao = CO_OPEN.has(a.status), bo = CO_OPEN.has(b.status);
    if (ao !== bo) return ao ? -1 : 1;
    if (ao) return (safeInt(a.due_at) || 9e12) - (safeInt(b.due_at) || 9e12) || safeInt(a.created_at) - safeInt(b.created_at);
    return safeInt(b.updated_at) - safeInt(a.updated_at);
  });
}

function coRowHtml(o) {
  const st = CO_STATUS[o.status] || CO_STATUS.ordered;
  const owed = coOwed(o);
  return `<tr data-coid="${o.id}">
    <td class="col-name"><span class="co-cust">${escapeHtml(o.customer)}</span></td>
    <td class="col-text co-item">${escapeHtml(o.item)}${safeInt(o.quantity) > 1 ? ` <span class="co-qty">×${fmtNum(o.quantity)}</span>` : ''}${o.notes
      ? ` <i class="fa-solid fa-note-sticky co-noteico" title="${escapeHtml(o.notes)}"></i>` : ''}</td>
    <td class="col-text"><span class="co-status co-st-${o.status}"><i class="fa-solid ${st.icon}"></i> ${st.label}</span>${st.next
      ? ` <button class="btn btn-sm btn-outline-secondary co-next" data-conext="${o.id}" title="Move it on to ${st.nextLabel}">${st.nextLabel} <i class="fa-solid fa-arrow-right"></i></button>` : ''}</td>
    <td class="col-text">${coDueHtml(o)}</td>
    <td class="col-num">${o.price != null ? fmtNum(o.price) : '<span class="stat_off">—</span>'}</td>
    <td class="col-num">${o.deposit != null && safeInt(o.deposit) ? fmtNum(o.deposit) : '<span class="stat_off">—</span>'}</td>
    <td class="col-num">${owed ? `<span class="co-owed">${fmtNum(owed)}</span>` : '<span class="stat_off">—</span>'}</td>
    <td class="col-actions">
      <button class="btn btn-icon" data-coedit="${o.id}" title="Edit this order"><i class="fa-solid fa-pen"></i></button>
      <button class="btn btn-icon" data-codel="${o.id}" title="Remove this order"><i class="fa-solid fa-trash-can"></i></button>
    </td>
  </tr>`;
}

function renderCommissions() {
  const rows = coVisible();
  const open = coState.orders.filter((o) => CO_OPEN.has(o.status));
  const late = open.filter((o) => o.due_at && safeInt(o.due_at) < coNow()).length;
  const owed = coState.orders.reduce((n, o) => n + coOwed(o), 0);
  const sum = $('#co-summary');
  sum.hidden = !coState.orders.length;
  sum.innerHTML = `<span><b>${fmtNum(open.length)}</b> open</span>${late ? `<span class="co-late"><b>${fmtNum(late)}</b> overdue</span>` : ''}${owed
    ? `<span title="Agreed price minus deposit, on every order not yet marked paid"><b>${fmtShort(owed)}</b> still owed</span>` : ''}`;
  $('#co-body').innerHTML = rows.map(coRowHtml).join('');
  const empty = $('#co-empty');
  if (!rows.length) {
    empty.innerHTML = !coState.orders.length
      ? 'No orders yet — <b>New Order</b> keeps track of a custom order: who it’s for, the price and deposit, and when it’s due.'
      : 'No orders match.';
    empty.hidden = false;
  } else empty.hidden = true;
  $('#co-status').textContent = rows.length ? `${fmtNum(rows.length)} order${rows.length === 1 ? '' : 's'}` : '';
}

function coSyncPill() {
  const pill = $('#nav-comm-pill');
  if (!pill) return;
  const soon = coState.orders.filter((o) => CO_OPEN.has(o.status) && o.due_at && safeInt(o.due_at) - coNow() <= CO_DUE_SOON).length;
  pill.textContent = soon;
  pill.hidden = !soon;
  pill.title = `${soon} order${soon === 1 ? '' : 's'} overdue or due today`;
}

async function coPost(data) {
  let res;
  try { res = await apiFetch('POST', 'api/commissions.php', { data }); } catch (e) { res = { ok: false, error: String(e) }; }
  if (!res.ok) { toast(res.error || 'Could not save', false); checkAuthError(res.error); }
  return res;
}

function coModal() {
  let m = $('#co-modal');
  if (m) return m;
  document.body.insertAdjacentHTML('beforeend', `
  <div id="co-modal" class="key-gate" hidden>
    <div class="key-gate-card sp-card inv-add-card co-card" role="dialog" aria-modal="true" aria-labelledby="co-modal-title">
      <h2 id="co-modal-title">New Order</h2>
      <div class="inv-add-row">
        <div class="inv-add-field">
          <label class="sp-field-label" for="co-f-customer">Customer</label>
          <input id="co-f-customer" type="text" class="form-control filter-input" maxlength="100" autocomplete="off" placeholder="Who ordered it">
        </div>
        <div class="inv-add-field co-f-status">
          <label class="sp-field-label" for="co-f-status">Status</label>
          <select id="co-f-status" class="form-select filter-select">
            ${Object.entries(CO_STATUS).map(([k, s]) => `<option value="${k}">${s.label}</option>`).join('')}
          </select>
        </div>
      </div>
      <div class="inv-add-row">
        <div class="inv-add-field co-f-item">
          <label class="sp-field-label" for="co-f-item">Item</label>
          <input id="co-f-item" type="text" class="form-control filter-input" maxlength="255" autocomplete="off" placeholder="What they ordered">
        </div>
        <div class="inv-add-field co-f-qty">
          <label class="sp-field-label" for="co-f-qty">How many</label>
          <input id="co-f-qty" type="number" class="form-control filter-input" min="1" value="1" inputmode="numeric">
        </div>
      </div>
      <div class="inv-add-row">
        <div class="inv-add-field">
          <label class="sp-field-label" for="co-f-price">Price <span class="settings-sub">whole order, optional</span></label>
          <input id="co-f-price" type="text" class="form-control filter-input" placeholder="e.g. 250k" inputmode="decimal">
        </div>
        <div class="inv-add-field">
          <label class="sp-field-label" for="co-f-deposit">Deposit paid <span class="settings-sub">optional</span></label>
          <input id="co-f-deposit" type="text" class="form-control filter-input" placeholder="e.g. 50k" inputmode="decimal">
        </div>
        <div class="inv-add-field">
          <label class="sp-field-label" for="co-f-due">Due <span class="settings-sub">optional</span></label>
          <input id="co-f-due" type="date" class="form-control filter-input">
        </div>
      </div>
      <label class="sp-field-label" for="co-f-notes">Notes <span class="settings-sub">optional — colours, stats, where to deliver</span></label>
      <textarea id="co-f-notes" class="form-control filter-input settings-input-wide" rows="2" maxlength="1000"></textarea>
      <div class="inv-add-actions">
        <span id="co-f-msg" class="key-gate-status"></span>
        <button id="co-cancel" class="btn btn-sm btn-outline-secondary">Cancel</button>
        <button id="co-save" class="btn btn-sm btn-accent"><i class="fa-solid fa-plus"></i> Add Order</button>
      </div>
    </div>
  </div>`);
  m = $('#co-modal');
  const close = () => { m.hidden = true; };
  $('#co-cancel').addEventListener('click', close);
  $('#co-save').addEventListener('click', coSave);
  bindBackdropClose(m, close);
  m.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') close();
    else if (e.key === 'Enter' && e.target.tagName !== 'TEXTAREA') { e.preventDefault(); coSave(); }
  });
  return m;
}

function coOpen(id = 0) {
  const m = coModal();
  const o = id ? coState.orders.find((x) => x.id === id) : null;
  coState.editId = o ? o.id : 0;
  $('#co-modal-title').textContent = o ? 'Edit Order' : 'New Order';
  $('#co-save').innerHTML = o ? '<i class="fa-solid fa-check"></i> Save' : '<i class="fa-solid fa-plus"></i> Add Order';
  $('#co-f-customer').value = o ? o.customer : '';
  $('#co-f-item').value = o ? o.item : '';
  $('#co-f-qty').value = o ? safeInt(o.quantity) || 1 : 1;
  $('#co-f-status').value = o ? o.status : 'ordered';
  $('#co-f-price').value = o && o.price != null ? fmtNum(o.price) : '';
  $('#co-f-deposit').value = o && o.deposit != null ? fmtNum(o.deposit) : '';
  $('#co-f-due').value = o ? coTsToDate(o.due_at) : '';
  $('#co-f-notes').value = o ? o.notes : '';
  $('#co-f-msg').textContent = '';
  m.hidden = false;
  $(o ? '#co-f-item' : '#co-f-customer').focus();
}

async function coSave() {
  const msg = $('#co-f-msg');
  const credits = (sel) => { const v = $(sel).value.trim(); if (!v) return ''; const n = parseAmount(v); return Number.isFinite(n) && n >= 0 ? Math.round(n) : NaN; };
  const price = credits('#co-f-price'), deposit = credits('#co-f-deposit');
  const data = {
    customer: $('#co-f-customer').value.trim(),
    item: $('#co-f-item').value.trim(),
    quantity: Math.max(1, safeInt($('#co-f-qty').value) || 1),
    status: $('#co-f-status').value,
    price, deposit,
    due_at: coDateToTs($('#co-f-due').value),
    notes: $('#co-f-notes').value.trim(),
  };
  if (!data.customer) { msg.textContent = 'Who ordered it?'; $('#co-f-customer').focus(); return; }
  if (!data.item) { msg.textContent = 'What did they order?'; $('#co-f-item').focus(); return; }
  if (Number.isNaN(price) || Number.isNaN(deposit)) { msg.textContent = 'Price and deposit take numbers like 250000 or 250k'; return; }
  const btn = $('#co-save');
  btn.disabled = true;
  const res = await coPost(coState.editId ? { action: 'update', id: coState.editId, ...data } : { action: 'add', ...data });
  btn.disabled = false;
  if (!res.ok || !res.data?.order) return;
  const o = res.data.order;
  const i = coState.orders.findIndex((x) => x.id === o.id);
  if (i >= 0) coState.orders[i] = o; else coState.orders.unshift(o);
  $('#co-modal').hidden = true;
  toast(coState.editId ? 'Order saved' : `Order added for ${o.customer}`);
  renderCommissions();
  coSyncPill();
}

async function coSetStatus(id, status) {
  const res = await coPost({ action: 'status', id, status });
  if (!res.ok || !res.data?.order) return;
  const i = coState.orders.findIndex((x) => x.id === id);
  if (i >= 0) coState.orders[i] = res.data.order;
  const o = res.data.order;
  toast(`${o.item} for ${o.customer}: ${CO_STATUS[o.status]?.label || o.status}`);
  renderCommissions();
  coSyncPill();
}

// the pill without opening the page: once a few minutes after launch, then every 30
async function coSweep() {
  if (coState.loaded) { coSyncPill(); return; }
  let res;
  try { res = await apiFetch('GET', 'api/commissions.php'); } catch (_) { return; }
  if (!res || !res.ok || !res.data || !Array.isArray(res.data.orders)) return;   // older site: no pill
  coState.orders = res.data.orders;
  coState.swept = true;
  coSyncPill();
}

function initCommissions() {
  const host = document.querySelector('main.app-content');
  if (!host || $('#page-commissions')) return;
  host.insertAdjacentHTML('beforeend', `
      <section id="page-commissions" class="page">
        <div class="page-head">
          <h1>Commissions</h1>
          <i class="fa-solid fa-circle-info info-tip"
             title="Custom orders you've taken: who it's for, the price and deposit, when it's due, and where it's at. Move an order along with the button next to its status — Ordered, Crafted, Delivered, Paid. Still owed is the price minus the deposit until it's marked paid."></i>
          <select id="co-filter" class="form-select filter-select head-filter" title="Which orders">
            <option value="open">Open orders</option>
            <option value="ordered">Ordered</option>
            <option value="crafted">Crafted</option>
            <option value="delivered">Delivered</option>
            <option value="owed">Still owed</option>
            <option value="paid">Paid</option>
            <option value="cancelled">Cancelled</option>
            <option value="all">All orders</option>
          </select>
          <input id="co-search" type="text" class="form-control filter-input head-search" placeholder="Search...">
          <button class="btn btn-icon" data-refresh="commissions" title="Refresh"><i class="fa-solid fa-rotate-right"></i></button>
          <button id="co-add-open" class="btn btn-sm btn-accent"><i class="fa-solid fa-plus"></i> New Order</button>
        </div>
        <div id="co-summary" class="co-summary" hidden></div>
        <div class="table-wrap">
          <table class="data-grid co-grid" id="co-grid">
            <thead><tr><th>Customer</th><th>Item</th><th>Status</th><th>Due</th><th class="col-num">Price</th><th class="col-num">Deposit</th>
              <th class="col-num" title="Price minus deposit, until it's marked paid">Owed</th><th class="col-actions"></th></tr></thead>
            <tbody id="co-body"></tbody>
          </table>
          <div id="co-loading" class="grid-loading" hidden><span class="spinner"></span> Loading…</div>
          <div id="co-empty" class="grid-empty" hidden></div>
        </div>
        <div class="pager"><span id="co-status" class="pager-status"></span></div>
      </section>`);
  $('#co-filter').addEventListener('change', (e) => { coState.filter = e.target.value; renderCommissions(); });
  $('#co-search').addEventListener('input', (e) => { coState.q = e.target.value; renderCommissions(); });
  $('#co-add-open').addEventListener('click', () => coOpen(0));
  $('[data-refresh="commissions"]').addEventListener('click', () => loadCommissions(true));
  $('#co-body').addEventListener('click', async (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    if (b.dataset.coedit) coOpen(safeInt(b.dataset.coedit));
    else if (b.dataset.conext) {
      const o = coState.orders.find((x) => x.id === safeInt(b.dataset.conext));
      if (o && CO_STATUS[o.status]?.next) { b.disabled = true; await coSetStatus(o.id, CO_STATUS[o.status].next); }
    } else if (b.dataset.codel) {
      const o = coState.orders.find((x) => x.id === safeInt(b.dataset.codel));
      if (!o || !await confirmDialog({ title: 'Remove order?', message: `Remove ${o.customer}'s order for ${o.item}? This can't be undone.`, confirmLabel: 'Remove' })) return;
      const res = await coPost({ action: 'remove', id: o.id });
      if (res.ok) { coState.orders = coState.orders.filter((x) => x.id !== o.id); toast('Order removed'); renderCommissions(); coSyncPill(); }
    }
  });
  $('#co-body').addEventListener('dblclick', (e) => {
    const tr = e.target.closest('tr[data-coid]');
    if (tr && !e.target.closest('button')) coOpen(safeInt(tr.dataset.coid));
  });
}

initCommissions();
document.addEventListener('DOMContentLoaded', () => {
  if (typeof PAGE_LOADERS !== 'undefined') PAGE_LOADERS.commissions = () => loadCommissions();
});
// sidebar pill: shared clock (shared.js bgSweep) — skipped while hidden, catches up on
// return; stands down for players with no orders (adding one on the page brings it back)
bgSweep('commissions', coSweep, { first: 4 * 60 * 1000, every: 30 * 60 * 1000,
  inUse: () => coState.loaded || !coState.swept || coState.orders.length > 0 });
