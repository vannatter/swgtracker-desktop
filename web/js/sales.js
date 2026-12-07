/* My Sales page — mirrors src/gui/sales_tab.py (portal/sales.php layout).
   Summary cards + server-side sorted, paginated transaction table. */

const SALES_COLUMNS = [
  ['Item', 'item', 'col-name'],
  ['Type', 'sale_type', ''],
  ['Buyer', 'buyer', 'col-text'],
  ['Vendor', 'vendor', 'col-text'],
  ['Location', 'location', 'col-text'],
  ['Amount', 'sale_amount', 'col-num'],
  ['Date', 'sale_timestamp', 'col-text'],
  ['', '', 'col-actions'],
];
const SALES_PERIODS = [['7 Day', '7_day'], ['30 Day', '30_day'], ['90 Day', '90_day'], ['180 Day', '180_day']];

const salesState = { page: 1, sortField: 'sale_timestamp', sortOrder: 'DESC' };

function buildSalesHeader() {
  $('#sales-head').innerHTML = sortableHeaderHtml(SALES_COLUMNS, salesState.sortField, salesState.sortOrder);
}

function buildSalesCards() {
  $('#sales-cards').innerHTML = SALES_PERIODS.map(([label, key]) => `
    <div class="sum-card" data-period="${key}">
      <div class="sum-avg">--</div>
      <div class="sum-label">${label} avg / sale</div>
      <div class="sum-total">--</div>
      <div class="sum-label">${label} total</div>
    </div>`).join('');
}

// The cards follow the list's filters (Type + search) unless the user pinned them
// to all sales — a per-device preference toggled from this note (Danvar)
const SALES_SCOPE_KEY = 'sales-cards-scope';
let salesCardsSeq = 0;
const salesCardsAll = () => { try { return localStorage.getItem(SALES_SCOPE_KEY) === 'all'; } catch (_) { return false; } };
function updateSalesFilterNote() {
  const q = $('#sales-search').value.trim();
  const type = $('#sales-type').value;
  $('#sales-search-clear').hidden = !q;
  const note = $('#sales-fnote');
  if (!q && !type) { note.hidden = true; note.innerHTML = ''; return; }
  note.hidden = false;
  const toggle = (all) => `<button type="button" class="btn btn-sm btn-link sales-scope" data-salesscope="${all ? 'filtered' : 'all'}">${all ? 'Match filters' : 'Show all sales'}</button>`;
  if (salesCardsAll()) { note.innerHTML = '<span class="res-pills-label">Totals: all sales</span>' + toggle(true); return; }
  note.innerHTML = '<span class="res-pills-label">Totals filtered to</span>'
    + (type ? `<span class="res-pill">${type === '2' ? 'Bazaar' : 'Vendor'}</span>` : '')
    + (q ? `<span class="res-pill">${escapeHtml(q)}`
      + '<button type="button" id="sales-fclear" class="res-pill-x" title="Clear filter"><i class="fa-solid fa-xmark"></i></button>'
      + '</span>' : '')
    + toggle(false);
}

function updateSalesCards(summaries) {
  SALES_PERIODS.forEach(([, key]) => {
    const card = $(`[data-period="${key}"]`);
    if (!card) return;
    const p = (summaries || {})[key] || {};
    card.querySelector('.sum-avg').textContent = fmtNum(p.average || 0);
    card.querySelector('.sum-total').textContent = fmtNum(p.total || 0);
  });
}

function saleRowHtml(sale, idx) {
  const type = String(sale.sale_type ?? '');
  const typeText = type === '1' ? 'Vendor' : type === '2' ? 'Bazaar' : type;
  // item/buyer/vendor/location click-filter the page (aggregates follow)
  const f = (v, cls = 'col-text') => v
    ? `<td class="${cls} sales-cell" data-filter="${escapeHtml(v)}" title="Filter sales to “${escapeHtml(v)}”">${escapeHtml(v)}</td>`
    : `<td class="${cls}"></td>`;
  // buyer cell: name click filters (like the others), the card icon opens the
  // customer scorecard from Sales Insights
  const buyerCell = sale.buyer
    ? `<td class="col-text sales-cell" data-filter="${escapeHtml(sale.buyer)}" title="Filter sales to “${escapeHtml(sale.buyer)}”">${escapeHtml(sale.buyer)}
        <i class="fa-solid fa-address-card sales-scorecard" data-scorecard="${escapeHtml(sale.buyer)}"
           title="Open ${escapeHtml(sale.buyer)}'s customer scorecard"></i></td>`
    : '<td class="col-text"></td>';
  // the server says whether this sale counts (tracked / counted_by — the same
  // matcher as the parser, buckets included); older sites leave them out
  const flag = sale.tracked === undefined ? '' : ` data-tracked="${sale.tracked ? 1 : 0}"`;
  return `<tr data-sidx="${idx}"${flag}>
    ${f(sale.item || '', 'col-name res-name')}
    <td>${escapeHtml(typeText)}</td>
    ${buyerCell}
    ${f(sale.vendor || '')}
    ${f(sale.location || '')}
    <td class="col-num sale-amount">${fmtNum(sale.sale_amount)}</td>
    <td class="col-text">${fmtDate(sale.sale_timestamp)}</td>
    <td class="col-actions"></td>
  </tr>`;
}

async function loadSales() {
  showGridLoading('#sales-loading');
  $('#sales-empty').hidden = true;
  if (typeof sgLoad === 'function') sgLoad();   // goal strip (sales-goals.js) — its own fetch, cached briefly

  let res;
  try {
    res = await api().get_sales({
      search: $('#sales-search').value.trim(),
      type: $('#sales-type').value,
      page: salesState.page,
      sort: salesState.sortField,
      order: salesState.sortOrder,
    });
  } catch (e) { res = { ok: false, error: String(e) }; }

  $('#sales-loading').hidden = true;
  updateSalesFilterNote(); // every path — a zero-result filter still needs its × out

  if (!res.ok || !res.data) {
    showSalesEmpty(`Error: ${res.error || 'failed to load'}`);
    checkAuthError(res.error);
    return;
  }

  const data = res.data;
  updateSalesCards(data.summaries);
  // cards pinned to all sales: one light unfiltered call just for the summaries
  const cardsSeq = ++salesCardsSeq;   // a slow answer never paints over a newer load
  if (salesCardsAll() && ($('#sales-search').value.trim() || $('#sales-type').value)) {
    api().get_sales({ search: '', type: '', page: 1, limit: 1 })
      .then((r) => { if (cardsSeq === salesCardsSeq && r && r.ok && r.data && salesCardsAll()) updateSalesCards(r.data.summaries); })
      .catch(() => {});
  }

  const sales = data.results || [];
  const page = data.page ?? salesState.page;
  const total = data.total_results ?? data.total ?? sales.length;
  const totalPages = data.total_pages ?? 1;

  if (!sales.length) {
    const filtered = !!$('#sales-search').value.trim();
    showSalesEmpty(filtered ? 'Nothing matches these filters.' : 'No sales yet.');
    if (!filtered) mailSetupOffer($('#sales-empty'));
    $('#sales-status').textContent = '';
  } else {
    salesState.rows = sales;
    salesState.serverFlags = sales[0].tracked !== undefined;
    $('#sales-body').innerHTML = sales.map(saleRowHtml).join('');
    $('#sales-status').textContent = `Page ${page} of ${totalPages} — ${fmtNum(total)} total sales`;
    // flag sold items that aren't in My Inventory (index fetched once, then kept fresh)
    if (salesState.serverFlags || salesInvNames) salesMarkMissing();
    else salesLoadInvNames().then(salesMarkMissing);
  }

  $('#sales-prev').disabled = page <= 1;
  $('#sales-next').disabled = page >= totalPages;
}

function showSalesEmpty(msg) {
  $('#sales-body').innerHTML = '';
  const el = $('#sales-empty');
  el.textContent = msg;
  el.hidden = false;
}

// ---- "not in My Inventory" indicator ---------------------------------------
// A sold item that matches nothing in My Inventory gets a cart icon: game
// mails pad names with runs of spaces, so a hand-typed inventory entry can
// silently miss its sales — this makes the gap visible right where the sale
// is, and one click adds the item with the sale's exact name and vendor.
// Matching mirrors the server's sales matcher: case- and whitespace-blind,
// and vendor-aware — a row pinned to a vendor only covers sales from that
// vendor (vendor-less rows cover sales from anywhere), same as the depletion
// cron. So an item tracked only at vendor A still flags its vendor-B sales.
let salesInvNames = null; // Map normalized item name -> Set of normalized vendors ('' = any), null = not loaded

// Drop the cached inventory index so the next Sales render re-fetches it. Called
// on each navigation TO the Sales page (not on pagination/filter, which reuse the
// cache) so inventory changes made elsewhere — the website, another device — are
// reflected instead of leaving a stale "not in inventory" flag. (Danvar: a Bazaar
// row added on the site still showed the cart icon until an app restart.)
function salesInvalidateInvCache() { salesInvNames = null; }

const salesNormItem = (s) => String(s || '').toLowerCase().replace(/\s+/g, ' ').trim();

async function salesLoadInvNames() {
  const names = new Map();
  for (let p = 1; p <= 6; p++) { // 500/page — covers 3000 tracked items
    let r;
    try { r = await api().get_inventory({ page: p, perpage: 500 }); } catch (_) { return; }
    if (!r.ok || !r.data) return; // unknown state — leave the flags off rather than wrong
    const rows = r.data.results || [];
    // an item's variants are tracked names too (they share its vendor)
    rows.flatMap((i) => [i, ...(i.variants || [])]).forEach((i) => {
      const k = salesNormItem(i.item_name);
      if (!names.has(k)) names.set(k, new Set());
      names.get(k).add(salesNormItem(i.vendor));
    });
    if (rows.length < 500) break;
  }
  salesInvNames = names;
}

function salesMarkMissing() {
  if (!salesState.serverFlags && !salesInvNames) return;
  document.querySelectorAll('#sales-body td.col-name[data-filter]').forEach((td) => {
    const tr = td.closest('tr');
    const sale = salesState.rows?.[Number(tr?.dataset.sidx)];
    const act = tr?.querySelector('td.col-actions');
    if (!act) return;
    // Count toward… — move this sale's count to another item (or a bucket)
    if (sale && sale.id && !act.querySelector('.sales-cnt')) {
      act.insertAdjacentHTML('beforeend', `<button type="button" class="btn btn-icon sales-cnt" data-salecnt="1" title="${sale.counted_by
        ? 'Counts toward one of your items — click to count it toward another (or a bucket), or uncount it'
        : 'Count this sale toward one of your items (or a bucket)'}"><i class="fa-solid fa-right-left"></i></button>`);
    }
    let missing;
    if (tr?.dataset.tracked !== undefined) {
      missing = tr.dataset.tracked === '0';
    } else {
    const vendors = salesInvNames.get(salesNormItem(td.dataset.filter));
    let saleVendor = salesNormItem(tr?.children[3]?.dataset.filter);
    // Bazaar sales carry no vendor; treat them as the pseudo-vendor "Bazaar" so a
    // Bazaar-tracked inventory row matches them (Danvar). Vendor-less rows still
    // catch everything via vendors.has('').
    if (!saleVendor && (tr?.children[1]?.textContent || '').trim().toLowerCase() === 'bazaar') saleVendor = 'bazaar';
    missing = !vendors || !(vendors.has('') || vendors.has(saleVendor));
    }
    const ico = act.querySelector('.sales-notinv');
    if (missing && !ico) {
      act.insertAdjacentHTML('afterbegin',
        '<button type="button" class="btn btn-icon sales-notinv" data-addinv="1" title="Not in My Inventory —'
        + ' this sale isn\'t depleting any tracked stock (check for a name typo, or click to add it'
        + ' with this exact name and vendor)"><i class="fa-solid fa-cart-plus"></i></button>');
    } else if (!missing && ico) {
      ico.remove();
    }
  });
}

// inventory.js calls this after any add so the flags clear without a reload
function salesOnInvAdded(name, vendor) {
  // server-flagged rows: ask again rather than guess (buckets, extra names)
  if (salesState.serverFlags && $('#page-sales')?.classList.contains('active')) { loadSales(); return; }
  if (salesInvNames) {
    const k = salesNormItem(name);
    if (!salesInvNames.has(k)) salesInvNames.set(k, new Set());
    salesInvNames.get(k).add(salesNormItem(vendor));
  }
  salesMarkMissing();
}

const custState = { rows: [], visible: [], sortField: 'total', sortOrder: 'DESC' };

function renderCustomers() {
  const min = Math.max(1, safeInt($('#cust-min').value) || 1);
  const { sortField, sortOrder } = custState;
  const dir = sortOrder === 'DESC' ? -1 : 1;
  const rows = custState.rows
    .filter((r) => safeInt(r.purchases) >= min)
    .sort((a, b) => sortField === 'buyer'
      ? dir * String(a.buyer).toLowerCase().localeCompare(String(b.buyer).toLowerCase())
      : dir * (safeInt(a[sortField]) - safeInt(b[sortField])));
  custState.visible = rows.map((r) => r.buyer); // copy copies what you see
  $('#cust-count').textContent =
    `${rows.length} of ${custState.rows.length} customer${custState.rows.length === 1 ? '' : 's'}`;
  const arrow = (f) => (f === sortField ? (sortOrder === 'DESC' ? ' ▼' : ' ▲') : '');
  $('#cust-body').innerHTML = rows.length
    ? `<table class="inv-sales-table"><thead><tr>
         <th data-csort="buyer">Customer${arrow('buyer')}</th>
         <th class="col-num" data-csort="purchases">Purchases${arrow('purchases')}</th>
         <th class="col-num" data-csort="total">Total${arrow('total')}</th>
         <th data-csort="last_purchase">Last${arrow('last_purchase')}</th>
       </tr></thead><tbody>${rows.map((r) => `<tr>
         <td>${escapeHtml(r.buyer)}
           <i class="fa-solid fa-address-card sales-scorecard" data-scorecard="${escapeHtml(r.buyer)}"
              title="Open ${escapeHtml(r.buyer)}'s customer scorecard"></i></td>
         <td class="col-num">${fmtNum(r.purchases)}</td>
         <td class="col-num sale-amount">${fmtNum(r.total)} cr</td>
         <td>${fmtAgoTip(r.last_purchase)}</td>
       </tr>`).join('')}</tbody></table>`
    : '<div class="empty-state is-compact">Nothing matches this window and threshold.</div>';
}

async function loadCustomers() {
  $('#cust-body').innerHTML = 'Loading…';
  let rows = [];
  try {
    const res = await api().sale_buyers(safeInt($('#cust-days').value));
    rows = (res.ok && res.data && res.data.results) || [];
  } catch (_) { /* renders empty below */ }
  custState.rows = rows;
  renderCustomers();
}

function initSales() {
  buildSalesCards();
  buildSalesHeader();

  $('#sales-body').addEventListener('click', (e) => {
    const cnt = e.target.closest('[data-salecnt]');
    if (cnt) {
      const sale = salesState.rows?.[Number(cnt.closest('tr')?.dataset.sidx)];
      if (sale && typeof invOpenReassign === 'function') invOpenReassign(sale, () => loadSales());
      return;
    }
    const add = e.target.closest('[data-addinv]');
    if (add) {
      const tr = add.closest('tr');
      // Bazaar sales have no vendor — prefill "Bazaar" so the row tracks Bazaar
      // sales as its own pseudo-vendor (matches the matcher's bazaar handling)
      let vendor = tr?.children[3]?.dataset.filter || '';
      if (!vendor && (tr?.children[1]?.textContent || '').trim().toLowerCase() === 'bazaar') vendor = 'Bazaar';
      openInvDialog(null, false, {
        item_name: tr.querySelector('td.col-name').dataset.filter,   // exact name, padding and all
        vendor,
      });
      return;
    }
    const card = e.target.closest('[data-scorecard]');
    if (card) { insOpenScorecard(card.dataset.scorecard); return; }
    const cell = e.target.closest('[data-filter]');
    if (!cell) return;
    $('#sales-search').value = cell.dataset.filter;
    salesState.page = 1;
    loadSales();
  });
  $('#sales-fnote').addEventListener('click', (e) => {
    const sc = e.target.closest('[data-salesscope]');
    if (sc) {
      try { localStorage.setItem(SALES_SCOPE_KEY, sc.dataset.salesscope); } catch (_) {}
      loadSales();
      return;
    }
    if (!e.target.closest('#sales-fclear')) return;
    $('#sales-search').value = '';
    salesState.page = 1;
    loadSales();
  });
  $('#sales-search-clear').addEventListener('click', () => {
    $('#sales-search').value = '';
    salesState.page = 1;
    loadSales();
  });

  $('#sales-customers').addEventListener('click', () => {
    $('#cust-modal').hidden = false;
    loadCustomers();
  });
  $('#cust-days').addEventListener('change', loadCustomers);
  $('#cust-min').addEventListener('input', renderCustomers);
  $('#cust-body').addEventListener('click', (e) => {
    const card = e.target.closest('[data-scorecard]');
    if (card) { insOpenScorecard(card.dataset.scorecard); return; }
    const th = e.target.closest('[data-csort]');
    if (!th) return;
    const f = th.dataset.csort;
    if (custState.sortField === f) {
      custState.sortOrder = custState.sortOrder === 'DESC' ? 'ASC' : 'DESC';
    } else {
      custState.sortField = f;
      custState.sortOrder = f === 'buyer' ? 'ASC' : 'DESC';
    }
    renderCustomers();
  });
  $('#cust-close').addEventListener('click', () => { $('#cust-modal').hidden = true; });
  bindBackdropClose($('#cust-modal'), () => { $('#cust-modal').hidden = true; });
  $('#cust-copy').addEventListener('click', async () => {
    // in-game mail addresses by FIRST name only (unique per server) — and
    // "; " is the To-field separator
    const firsts = [...new Set(custState.visible
      .map((n) => String(n).trim().split(/\s+/)[0])
      .filter(Boolean))];
    const list = firsts.join('; ');
    if (!list) { toast('No customers to copy', false); return; }
    try {
      await navigator.clipboard.writeText(list);
    } catch (_) { // WKWebView can refuse the async API — legacy path
      const ta = document.createElement('textarea');
      ta.value = list; document.body.appendChild(ta);
      ta.select(); document.execCommand('copy'); ta.remove();
    }
    toast(`Copied ${firsts.length} first names for in-game mail`);
  });

  // typeahead (server-side search → debounced) + Enter for instant
  let salesSearchTimer = null;
  $('#sales-search').addEventListener('input', () => {
    clearTimeout(salesSearchTimer);
    salesSearchTimer = setTimeout(() => { salesState.page = 1; loadSales(); }, 300);
  });
  $('#sales-search').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { clearTimeout(salesSearchTimer); salesState.page = 1; loadSales(); }
  });
  $('#sales-type').addEventListener('change', () => { salesState.page = 1; loadSales(); });
  $('#sales-prev').addEventListener('click', () => { if (salesState.page > 1) { salesState.page--; loadSales(); } });
  $('#sales-next').addEventListener('click', () => { salesState.page++; loadSales(); });

  // Refresh resets filters/sort/page, like the Tk tab's ⟳
  $('[data-refresh="sales"]').addEventListener('click', () => {
    salesState.page = 1;
    salesState.sortField = 'sale_timestamp';
    salesState.sortOrder = 'DESC';
    $('#sales-search').value = '';
    $('#sales-type').value = '';
    buildSalesHeader();
    loadSales();
  });

  // Server-side column sort
  $('#sales-head').addEventListener('click', (e) => {
    const th = e.target.closest('[data-sort]');
    if (!th) return;
    const field = th.dataset.sort;
    if (!field) return;   // actions column
    if (salesState.sortField === field) {
      salesState.sortOrder = salesState.sortOrder === 'DESC' ? 'ASC' : 'DESC';
    } else {
      salesState.sortField = field;
      salesState.sortOrder = 'DESC';
    }
    salesState.page = 1;
    buildSalesHeader();
    loadSales();
  });
}
