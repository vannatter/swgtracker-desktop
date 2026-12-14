/* My Inventory page — crafted-item stock (api/inventory.php).
   Server-side list with filters/sort; inline edit of stocked/threshold. */

const INV_COLUMNS = [
  ['Stocked', 'stocked', 'stat'],
  ['Item', 'item_name', 'col-name'],
  ['Threshold', 'threshold', 'stat'],
  ['Vendor', 'vendor', 'col-text'],
  ['Match Price', 'match_price', 'col-num'],
  ['Sales', 'sales_count', 'stat', 'Sales the mail parser matched to this item — click a count to see them'],
  ['Sold/wk', 'pace', 'stat', 'How many you sell a week, from your matched sales over the pace window picked above the list'],
  ['Days Left', 'days_left', 'stat', 'How long your stock lasts at that pace — red under 3 days, yellow at a week or less'],
  ['Suggest', 'suggest', 'stat', 'How many to add to cover the days picked above the list at your current pace'],
  ['Updated', 'last_updated', 'col-text'],
];

// expanded: inventory_ids whose notes row is open. Lives in state, not the DOM,
// so it survives the re-render after a save. Notes is deliberately NOT in
// INV_COLUMNS — the list is server-sorted and api/inventory.php's sort allowlist
// has no `notes`, so a sortable notes header would silently sort by item_name.
const invState = { page: 1, perPage: 100, hasNext: false, sortField: 'item_name', sortOrder: 'ASC', items: [],
                   noteFor: null,   // inventory id open in the notes dialog
                   groups: [], grpCollapsed: new Set(['soldout']), tagFilter: null, tagEdit: null,
                   checked: new Set(),    // checkbox selection — bulk edit / multi-drag filing
                   lastSel: null,         // last-toggled checkbox (anchor for shift-click ranges)
                   selected: new Set(),
                   dlg: { match: 'exact', extra: [], extraWas: [], vars: [], varsWas: [] },   // the Add/Edit dialog's Match + Extra names + Variants
                   editMode: false };   // every Stocked/Threshold cell is a box — run down a column without clicking // click-marked rows (Veizyr) — survive re-renders and window switches

// ---- restock forecast: sell pace from matched sales (api/inventory.php sends
// sold_7d / sold_30d / sold_90d) → days of stock left → how many to add to
// cover N days. Pace window + cover days are per device.
const INV_PACE_KEY = 'inv-pace';
const INV_PACE_DAYS = [7, 30, 90];
const INV_RUNOUT_DAYS = 7;            // "Running out" filter + the Home tile
// sorted here, not by the server: they hang off the pace prefs
const INV_CLIENT_SORT = new Set(['pace', 'days_left', 'suggest']);
function invPace() {
  let p = {};
  try { p = JSON.parse(localStorage.getItem(INV_PACE_KEY) || '{}') || {}; } catch (_) {}
  const days = INV_PACE_DAYS.includes(safeInt(p.days)) ? safeInt(p.days) : 30;
  const cover = Math.min(180, Math.max(1, safeInt(p.cover) || 14));
  return { days, cover };
}
function invSavePace(p) {
  try { localStorage.setItem(INV_PACE_KEY, JSON.stringify(p)); } catch (_) {}
}
// units a day over the pace window; null = the site hasn't sent pace yet
function invRate(item, pace = invPace()) {
  const sold = item[`sold_${pace.days}d`];
  if (sold === undefined) return null;
  return safeInt(sold) / pace.days;
}
// days of stock left at that pace; null = no recent sales (it isn't running out)
function invDaysLeft(item, pace = invPace()) {
  const rate = invRate(item, pace);
  if (!rate) return null;
  return Math.max(0, safeInt(item.stocked)) / rate;
}
// how many to add so stock covers `cover` days
function invSuggest(item, pace = invPace()) {
  const rate = invRate(item, pace);
  if (!rate) return 0;
  return Math.max(0, Math.ceil(rate * pace.cover) - safeInt(item.stocked));
}
// warnings-off items (threshold -1) and one-offs never count as running out;
// an item with variants is running out when any of its variants is
const invRunningOut = (item, pace = invPace()) => {
  if (invHasVars(item)) return item.variants.some((v) => invRunningOut(v, pace));
  if (safeInt(item.threshold) < 0 || Number(item.one_off)) return false;
  const d = invDaysLeft(item, pace);
  return d !== null && d <= INV_RUNOUT_DAYS;
};

// ---- variants (Danvar | Berrillin): one item, several sale names, each with its
// own Stocked + threshold. api/inventory.php sends them on the item as
// `variants` (each a full row, with `label` = its name minus the item's); the
// item's `stocked` / `sales_count` / sold_* are the totals, `own_stocked` its own
// unassigned count. A sale named like a variant draws down that variant.
const invHasVars = (item) => !!(item && Array.isArray(item.variants) && item.variants.length);
const invVarLabel = (v) => String(v.label || v.item_name || '');
// low / oversold for one stock row (an item without variants, or one variant)
function invStockCls(row) {
  const s = safeInt(row.stocked), t = safeInt(row.threshold);
  if (t < 0 || Number(row.one_off)) return '';
  return s < 0 ? 'inv-neg' : s <= t ? 'inv-low' : '';
}
// an item with variants is low when any variant is (oversold beats low)
function invItemStockCls(item) {
  if (!invHasVars(item)) return invStockCls(item);
  const c = item.variants.map(invStockCls);
  return c.includes('inv-neg') ? 'inv-neg' : c.includes('inv-low') ? 'inv-low' : '';
}
// every row that carries its own stock: variants in place of their item. The
// restock counts, alerts and pickers work on these.
const invLeaves = (rows) => rows.flatMap((i) => (invHasVars(i)
  ? i.variants.map((v) => ({ ...v, parent_name: i.item_name, one_off: i.one_off })) : [i]));
// expanded items — per viewer, remembered across launches
const INV_VAROPEN_KEY = 'inv-var-open';
function invVarOpen() {
  if (!invState.varOpen) {
    let ids = [];
    try { ids = JSON.parse(localStorage.getItem(INV_VAROPEN_KEY) || '[]') || []; } catch (_) {}
    invState.varOpen = new Set(ids.map(String));
  }
  return invState.varOpen;
}
function invToggleVars(id) {
  const open = invVarOpen(), k = String(id);
  if (open.has(k)) open.delete(k); else open.add(k);
  try { localStorage.setItem(INV_VAROPEN_KEY, JSON.stringify([...open])); } catch (_) {}
  renderInvRows();
}
// the row a cell edits: data-idx = the item; data-vi = one of its variants
// (-1 = the item's own unassigned stock, as a stand-in row)
function invCellItem(el) {
  const d = el.dataset;
  const item = invState.items[safeInt(d.idx ?? d.sales ?? d.invalert)];
  if (!item || d.vi === undefined) return item;
  const vi = safeInt(d.vi);
  if (vi >= 0) return item.variants[vi];
  if (!item._own) item._own = { id: item.id, item_name: item.item_name, stocked: safeInt(item.own_stocked), threshold: -1, _ownOf: item };
  return item._own;
}
// after a variant's (or the unassigned) count changes in place: the item's total follows
function invRecalcTotal(item) {
  if (!invHasVars(item)) return;
  if (item._own) item.own_stocked = item._own.stocked;
  item.stocked = safeInt(item.own_stocked) + item.variants.reduce((n, v) => n + safeInt(v.stocked), 0);
  const cell = document.querySelector(`#inv-body tr[data-iid="${item.id}"]:not(.inv-var-row) [data-vtotal]`);
  if (cell) {
    const cls = invItemStockCls(item);
    cell.classList.toggle('inv-neg', cls === 'inv-neg');
    cell.classList.toggle('inv-low', cls === 'inv-low');
    cell.innerHTML = invTotalHtml(item);
  }
}
function invTotalHtml(item) {
  const cls = invItemStockCls(item);
  return `${cls ? `<i class="fa-solid fa-triangle-exclamation inv-warnico" title="${cls === 'inv-neg' ? 'A variant is oversold' : 'A variant is at or below its restock threshold'}"></i>` : ''}${fmtNum(safeInt(item.stocked))}`;
}
function invSortVal(item, field, pace) {
  if (field === 'pace') return invRate(item, pace) ?? -1;
  if (field === 'suggest') return invSuggest(item, pace);
  const d = invDaysLeft(item, pace);
  return d === null ? Infinity : d;
}
function invClientSort(rows) {
  const f = invState.sortField;
  if (!INV_CLIENT_SORT.has(f)) return rows;
  const pace = invPace(), dir = invState.sortOrder === 'ASC' ? 1 : -1;
  return rows.map((r) => [r, invSortVal(r, f, pace)])
    .sort((a, b) => {
      // no-pace rows sit at the bottom either way
      const ai = a[1] === Infinity || a[1] === -1, bi = b[1] === Infinity || b[1] === -1;
      if (ai !== bi) return ai ? 1 : -1;
      return (a[1] - b[1]) * dir || String(a[0].item_name).localeCompare(String(b[0].item_name));
    })
    .map(([r]) => r);
}
function invPaceCells(item, pace) {
  const off = '<span class="stat_off">—</span>';
  const rate = invRate(item, pace);
  if (rate === null) return `<td class="stat">${off}</td><td class="stat">${off}</td><td class="stat">${off}</td>`;
  const sold = safeInt(item[`sold_${pace.days}d`]);
  const wk = rate * 7;
  const wkTxt = !sold ? off : wk < 10 ? wk.toFixed(1).replace(/\.0$/, '') : fmtNum(Math.round(wk));
  const d = invDaysLeft(item, pace);
  const warnOff = invHasVars(item) ? item.variants.every((v) => safeInt(v.threshold) < 0) : safeInt(item.threshold) < 0;
  const dCls = d === null || warnOff ? '' : d < 3 ? ' inv-neg' : d <= INV_RUNOUT_DAYS ? ' inv-low' : '';
  const dTxt = d === null ? off : d < 1 ? (safeInt(item.stocked) > 0 ? '&lt;1d' : '0d') : d >= 365 ? '365d+' : `${Math.floor(d)}d`;
  const add = invSuggest(item, pace);
  const tip = sold
    ? `Sold ${fmtNum(sold)} in the last ${pace.days} days — about ${wk < 10 ? wk.toFixed(1) : Math.round(wk)} a week`
    : `No matched sales in the last ${pace.days} days`;
  return `<td class="stat" title="${tip}">${wkTxt}</td>`
    + `<td class="stat${dCls}" title="${d === null ? tip : `${tip}; ${fmtNum(Math.max(0, safeInt(item.stocked)))} in stock lasts about ${d < 1 ? 'under a day' : `${Math.floor(d)} day${Math.floor(d) === 1 ? '' : 's'}`}`}">${dTxt}</td>`
    + `<td class="stat${add ? ' inv-suggest' : ''}" title="${add ? `Add ${fmtNum(add)} to cover ${pace.cover} days` : `Stock already covers ${pace.cover} days`}">${add ? `+${fmtNum(add)}` : off}</td>`;
}
function invSyncPaceControls() {
  const p = invPace();
  $('#inv-pace-days').value = String(p.days);
  $('#inv-pace-cover').value = String(p.cover);
}

// ---- sale-matching buckets: match_mode 'words' (the item name's words appear
// in the sale name, whole and in order) + extra names matched exactly. The
// server's matcher (includes/inventory_match.php) decides what counts — the
// helpers here only pick sensible defaults in the dialogs.
const invNormName = (s) => String(s || '').toLowerCase().replace(/\s+/g, ' ').trim();
const invTokens = (s) => invNormName(s).split(' ')
  .map((t) => t.replace(/^["'`()[\]{}<>,.;:!?]+|["'`()[\]{}<>,.;:!?]+$/g, '')).filter(Boolean);
function invWordsMatch(rule, name) {
  const need = invTokens(rule);
  if (!need.length) return false;
  let i = 0;
  for (const t of invTokens(name)) { if (t === need[i] && ++i === need.length) return true; }
  return false;
}
const invIsBucket = (item) => item.match_mode === 'words' || (item.extra_names || []).length > 0;
function invBucketTip(item) {
  const extra = item.extra_names || [];
  const parts = [];
  if (item.match_mode === 'words') parts.push(`Bucket — counts every sale whose name has the words “${item.item_name}” in that order`);
  if (extra.length) parts.push(`${item.match_mode === 'words' ? 'plus' : 'Also counts'} ${extra.length} extra name${extra.length === 1 ? '' : 's'}: ${extra.slice(0, 5).join(' · ')}${extra.length > 5 ? ' …' : ''}`);
  return parts.join(' — ');
}

// tags live as one comma-separated string server-side, like stockpile/factories
const invTags = (i) => String(i.tags || '').split(',').map((t) => t.trim()).filter(Boolean);

const invColCount = () => INV_COLUMNS.length + 3; // + select checkbox + envelope pin-cell + actions cell

function buildInvHeader() {
  $('#inv-head').innerHTML =
    `<th class="pin-cell"><input type="checkbox" id="inv-selall" title="Select every visible item"></th>` +
    sortableHeaderHtml(INV_COLUMNS, invState.sortField, invState.sortOrder) +
    '<th class="pin-cell"></th><th class="col-actions"></th>'; // restock-email envelope + actions
  invSyncSelAll();
}

// ids of the items the list is currently showing (tag filter respected)
function invVisibleIds() {
  let items = invState.items;
  if (invState.tagFilter) items = items.filter((i) => invTags(i).includes(invState.tagFilter));
  return items.map((i) => String(i.id));
}

// header checkbox mirrors the per-row ones: checked = all visible, dash = some.
// The selection bar (Restock to X) lives or dies with the count.
function invSyncSelAll() {
  const box = $('#inv-selall');
  if (box) {
    const vis = invVisibleIds();
    const on = vis.filter((id) => invState.checked.has(id)).length;
    box.checked = vis.length > 0 && on === vis.length;
    box.indeterminate = on > 0 && on < vis.length;
  }
  const n = invState.checked.size;
  $('#inv-selbar').hidden = !n;
  if (n) $('#inv-selbar-n').textContent = `${n} selected`;
  // group picker (Danvar): refilled when the folders change, keeping a pick in progress
  const gsel = $('#inv-bulk-group');
  if (gsel) {
    gsel.hidden = !invState.groups.length;
    const sig = invState.groups.map((g) => `${g.id}:${g.parent_id || ''}:${g.sort_order}:${g.name}`).join('|');
    if (gsel.dataset.sig !== sig) {
      const keep = gsel.value;
      gsel.innerHTML = '<option value="">Move to group…</option><option value="un">Unfiled</option>' + grpOptionsHtml(invState.groups);
      gsel.dataset.sig = sig;
      gsel.value = [...gsel.options].some((o) => o.value === keep) ? keep : '';
    }
  }
  // group-header checkboxes mirror their members (dash = partial)
  document.querySelectorAll('#inv-body [data-grpselect]').forEach((cb) => {
    const members = invGroupMembers(cb.dataset.grpselect);
    const on = members.filter((i) => invState.checked.has(String(i.id))).length;
    cb.checked = members.length > 0 && on === members.length;
    cb.indeterminate = on > 0 && on < members.length;
  });
}

// New Group (top level) or a header's New subgroup: the folder appears, named inline
async function invNewGroup(parentKey) {
  const parent = parentKey ? safeInt(parentKey) : 0;
  const res = await grpApi({ action: 'create', kind: 'inventory', ...(parent ? { parent_id: parent, name: 'New subgroup' } : {}) });
  if (!res.ok || !res.data) { toast(res.error || 'Could not create group — site update pending?', false); return; }
  if (parent && !res.data.parent_id) {   // a site from before nesting made it at the top level
    toast('Subgroups need a site update — it was added as a top-level group', false);
  }
  const g = { id: res.data.id, name: res.data.name, sort_order: res.data.sort_order, parent_id: res.data.parent_id || null };
  invState.groups.push(g);
  if (parent) invState.grpCollapsed.delete(String(parent));   // open the parent so the new one shows
  renderInvRows();
  grpBeginRename('#inv-body', String(g.id), g, renderInvRows);
}

// a folder's items, its subfolders' included ('un' = Unfiled alone)
function invGroupMembers(key) {
  const keys = key === 'un' ? new Set(['un']) : grpSubtree(invState.groups, key);
  return invState.items.filter((i) => keys.has(i.group_id != null && String(i.group_id) !== '0' ? String(i.group_id) : 'un'));
}

// page-head "Email all" checkbox mirrors the per-row envelopes: checked when
// every tracked item is opted in, dash (indeterminate) when only some are
function invSyncAllToggle() {
  const box = $('#inv-alert-all');
  if (!box) return;
  const on = invState.items.filter((i) => Number(i.notify_email)).length;
  box.checked = invState.items.length > 0 && on === invState.items.length;
  box.indeterminate = on > 0 && on < invState.items.length;
}

// your distinct SELL vendors (from api/sales.php) — cached for the styled
// suggestion dropdown. A native <datalist> was ugly AND merged WKWebView autofill
// history (which pulled in purchase-seller names), so we render our own.
async function invLoadVendorSuggestions() {
  try {
    const res = await apiFetch('GET', 'api/sales.php', { params: { action: 'vendors' } });
    invState.vendors = ((res.ok && res.data && res.data.results) || []).map((r) => r.vendor);
  } catch (_) { invState.vendors = []; }
}

// item-name match for the search box while a vendor is picked — same rules as
// the server's: "quoted" = exact, otherwise contains, case-insensitive
function invItemMatches(q) {
  const exact = q.length >= 2 && q.startsWith('"') && q.endsWith('"');
  const term = (exact ? q.slice(1, -1) : q).toLowerCase();
  return (item) => {
    const name = String(item.item_name || '').toLowerCase();
    return exact ? name === term : name.includes(term);
  };
}

// the vendor filter offers the vendors your INVENTORY sits on — not your sales
// history, which carries one-off strays (a 1 cr sale years ago on someone
// else's vendor). Re-read at most once a minute; rows in view top it up so an
// item just moved to a new vendor shows straight away
async function invLoadFilterVendors() {
  invState.filterVendorsAt = Date.now();
  const names = new Set();
  try {
    for (let page = 1; page <= 10; page++) {
      const res = await api().get_inventory({ page, perpage: 500, sort: 'vendor', order: 'ASC' });
      const rows = (res.ok && res.data && res.data.results) || [];
      rows.forEach((r) => { if (r.vendor) names.add(String(r.vendor).trim()); });
      if (rows.length < 500) break;
    }
    invState.filterVendors = [...names];
  } catch (_) { invState.filterVendorsAt = 0; }
}
function invFillVendorFilter() {
  const sel = $('#inv-vendor');
  const cur = sel.value;
  const seen = new Set();
  const names = [...(invState.filterVendors || []), ...invState.items.map((i) => i.vendor), cur]
    .map((v) => String(v || '').trim())
    .filter((v) => v && !seen.has(v.toLowerCase()) && seen.add(v.toLowerCase()))
    .sort((a, b) => (a === 'Bazaar' ? -1 : b === 'Bazaar' ? 1 : a.localeCompare(b)));   // Bazaar first when you use it
  const html = '<option value="">All vendors</option>'
    + names.map((v) => `<option value="${escapeHtml(v)}"${v === cur ? ' selected' : ''}>${escapeHtml(v)}</option>`).join('');
  if (sel.innerHTML !== html) sel.innerHTML = html;
}

// filtered vendor suggestions under the vendor input (most-sold first).
// NEVER repaint while the pointer is over the list: a keystroke landing as the
// mouse travels to click used to swap the options under the cursor, so the
// click picked a DIFFERENT vendor than the one the user aimed at — Philosophy's
// ~20% "saved the wrong vendor" mystery.
let invSugHover = false;
let invSuppressSug = false; // set right after a pick so the list doesn't pop back up
function invRenderVendorSug() {
  const box = $('#inv-vendor-sug');
  if (invSuppressSug) { box.hidden = true; return; } // just selected — keep it closed
  if (invSugHover && !box.hidden) return; // frozen under the pointer
  const q = $('#inv-new-vendor').value.trim().toLowerCase();
  // "Bazaar" is always offered (pinned first): Bazaar sales carry no vendor, so
  // tagging an item's vendor as Bazaar is how it tracks/depletes on those sales.
  const seen = new Set();
  const candidates = ['Bazaar', ...(invState.vendors || [])].filter((v) => {
    const k = v.toLowerCase();
    if (seen.has(k)) return false; seen.add(k); return true;
  });
  const hits = candidates
    .filter((v) => !q || v.toLowerCase().includes(q))
    .slice(0, 8);
  if (!hits.length) { box.hidden = true; return; }
  box.innerHTML = hits.map((v) =>
    `<div class="inv-vendor-opt" data-vendor="${escapeHtml(v)}">${escapeHtml(v)}</div>`).join('');
  box.hidden = false;
}

// with inventory activity on (invlog.js), every row opens — History is worth
// a look on an item no sale has counted against yet
const invSalesClickable = (item) => safeInt(item.sales_count) > 0 || (typeof invLogState !== 'undefined' && invLogState.on);

function invRowHtml(item, idx, pace = invPace()) {
  const stocked = safeInt(item.stocked);
  const threshold = safeInt(item.threshold);
  // a NEGATIVE threshold (-1) = this item never warns — not low, not oversold
  // (sometimes-stocked specials — Veizyr/Epo). 0 warns again at 0, so a deliberate
  // stock of 1-2 still shouts when it runs out (Danvar).
  const oneOff = !!Number(item.one_off);   // one-offs have no threshold at all (Canda)
  const vars = invHasVars(item);
  const stockCls = invItemStockCls(item);
  const iid = String(item.id);
  const open = vars && invVarOpen().has(iid);
  const notePreview = labNotesText(item.notes);   // rich notes -> plain text for the tooltip
  const hasNotes = !!notePreview;
  const tagged = invTags(item).length > 0;
  return `<tr class="${invState.selected.has(iid) ? 'inv-picked' : ''}" data-idx="${idx}" data-iid="${iid}">
    <td class="pin-cell inv-sel-cell"><input type="checkbox" class="inv-sel" data-selid="${iid}"${invState.checked.has(iid) ? ' checked' : ''}></td>
    ${vars ? `<td class="stat ${stockCls}" data-vtotal="${idx}" title="Total across ${item.variants.length} variant${item.variants.length === 1 ? '' : 's'}${safeInt(item.own_stocked) ? ` and ${fmtNum(safeInt(item.own_stocked))} unassigned` : ''} — open the arrow to edit each">${invTotalHtml(item)}</td>`
      : `<td class="stat inv-edit ${stockCls}" data-edit="stocked" data-idx="${idx}" title="${invState.editMode ? '' : 'Click to edit'}">${invState.editMode
      ? invQuickInput('stocked', idx, stocked)
      : `${stockCls ? `<i class="fa-solid fa-triangle-exclamation inv-warnico" title="${stocked < 0 ? 'Oversold — stock is negative' : 'At or below restock threshold'}"></i>` : ''}${fmtNum(stocked)}`}</td>`}
    <td class="col-name res-name"><span class="stk-tagslot">${tagged
      ? `<i class="fa-solid fa-tag stk-tagind" data-invtaghover="${idx}"></i>` : ''}</span>${vars
      ? `<button type="button" class="inv-var-toggle${open ? ' open' : ''}" data-invvar="${idx}" aria-expanded="${open}" title="${open ? 'Hide' : 'Show'} its ${item.variants.length} variant${item.variants.length === 1 ? '' : 's'}"><i class="fa-solid fa-chevron-right"></i></button>` : ''}${escapeHtml(item.item_name || '')}${vars
      ? ` <span class="inv-var-count" data-invvar="${idx}">${item.variants.length} variant${item.variants.length === 1 ? '' : 's'}</span>` : ''}${invIsBucket(item)
      ? ` <i class="fa-solid fa-layer-group inv-bucketico" title="${escapeHtml(invBucketTip(item))}"></i>` : ''}${typeof pgInvChip === 'function' ? pgInvChip(item) : ''}</td>
    ${vars ? '<td class="stat inv-nowarn" title="Each variant has its own threshold — open the arrow"><span class="stat_off">—</span></td>'
      : oneOff ? '<td class="stat inv-nowarn" title="One-offs have no threshold — they never warn"><span class="stat_off">—</span></td>'
      : `<td class="stat inv-edit${threshold >= 0 ? '' : ' inv-nowarn'}" data-edit="threshold" data-idx="${idx}" title="${threshold >= 0
        ? 'Click to edit — warns at or below this number; set it to -1 to turn off this item’s low-stock and oversold warnings'
        : 'Warnings are off for this item (threshold -1) — click to set a threshold'}">${invState.editMode ? invQuickInput('threshold', idx, threshold) : fmtNum(threshold)}</td>`}
    <td class="col-text">${escapeHtml(item.vendor || '') || '<span class="stat_off">—</span>'}</td>
    <td class="col-num">${item.match_price != null && item.match_price !== '' ? fmtNum(item.match_price) : '<span class="stat_off">—</span>'}</td>
    <td class="stat ${invSalesClickable(item) ? 'inv-sales' : ''}" ${invSalesClickable(item) ? `data-sales="${idx}" title="${safeInt(item.sales_count) ? 'Click to see the matched sales' : 'Click to see this item’s history'}"` : ''}>${safeInt(item.sales_count) ? fmtNum(item.sales_count) : '<span class="stat_off">—</span>'}</td>
    ${invPaceCells(item, pace)}
    <td class="col-text res-type">${fmtAgoTip(item.last_updated)}</td>
    <td class="pin-cell" data-invalert="${idx}" title="${Number(item.notify_email)
        ? 'Emailing you when this drops to its threshold or oversells — click to stop'
        : 'Email me when this needs restocking (below threshold or negative)'}"><i
        class="fa-${Number(item.notify_email) ? 'solid' : 'regular'} fa-envelope${Number(item.notify_email) ? ' mys-alert-on' : ''}"></i></td>
    <td class="col-actions">
      <button class="btn btn-icon" data-notes="${idx}" title="${hasNotes ? escapeHtml(notePreview) : 'Add notes'}"><i class="fa-${hasNotes ? 'solid' : 'regular'} fa-note-sticky${hasNotes ? ' has-notes' : ''}"></i></button>
      <button class="btn btn-icon" data-ioneoff="${idx}" title="${Number(item.one_off)
        ? 'One-off — hidden everywhere except the One-offs filter; click to bring it back'
        : 'Mark as one-off — keeps the sales data but hides it from every view and search except the One-offs filter (you’re not restocking this)'}"><i
        class="fa-solid fa-box-archive${Number(item.one_off) ? ' mys-alert-on' : ''}"></i></button>
      <button class="btn btn-icon" data-iclone="${idx}" title="Clone — same numbers, tweak the name"><i class="fa-solid fa-clone"></i></button>
      <button class="btn btn-icon" data-iedit="${idx}" title="Edit vendor / stock"><i class="fa-solid fa-pen"></i></button>
      <button class="btn btn-icon" data-iremove="${idx}" title="${vars ? 'Remove item and its variants' : 'Remove item'}"><i class="fa-solid fa-trash-can"></i></button>
    </td>
  </tr>${open ? invVarRowsHtml(item, idx, pace) : ''}`;
}

// an open item's variants, indented under it: own Stocked / Threshold (click to
// edit, or boxes in edit mode), sales, pace and restock email per variant.
// Vendor / price / folder / one-off are the item's — edit those on the item.
function invVarRowsHtml(item, idx, pace) {
  const oneOff = !!Number(item.one_off);
  const own = safeInt(item.own_stocked);
  const rows = item.variants.map((v, vi) => {
    const s = safeInt(v.stocked), t = safeInt(v.threshold);
    const cls = invStockCls({ ...v, one_off: item.one_off });
    const ref = `data-idx="${idx}" data-vi="${vi}"`;
    return `<tr class="inv-var-row${invState.selected.has(String(v.id)) ? ' inv-picked' : ''}" data-iid="${v.id}" data-parent="${item.id}">
      <td class="pin-cell"></td>
      <td class="stat inv-edit ${cls}" data-edit="stocked" ${ref} title="${invState.editMode ? '' : 'Click to edit'}">${invState.editMode
        ? `<input type="number" class="stock-input inv-quick" data-qfield="stocked" ${ref} value="${s}">`
        : `${cls ? `<i class="fa-solid fa-triangle-exclamation inv-warnico" title="${s < 0 ? 'Oversold — stock is negative' : 'At or below restock threshold'}"></i>` : ''}${fmtNum(s)}`}</td>
      <td class="col-name res-name inv-var-name" title="${escapeHtml(v.item_name || '')}"><span class="inv-var-branch"></span>${escapeHtml(invVarLabel(v))}</td>
      ${oneOff ? '<td class="stat inv-nowarn" title="One-offs have no threshold — they never warn"><span class="stat_off">—</span></td>'
        : `<td class="stat inv-edit${t >= 0 ? '' : ' inv-nowarn'}" data-edit="threshold" ${ref} title="${t >= 0
          ? 'Click to edit — warns at or below this number; -1 turns this variant’s warnings off'
          : 'Warnings are off for this variant (threshold -1) — click to set a threshold'}">${invState.editMode
          ? `<input type="number" class="stock-input inv-quick" data-qfield="threshold" ${ref} value="${t}">` : fmtNum(t)}</td>`}
      <td class="col-text"></td>
      <td class="col-num"></td>
      <td class="stat ${invSalesClickable(v) ? 'inv-sales' : ''}" ${invSalesClickable(v) ? `data-sales="${idx}" data-vi="${vi}" title="${safeInt(v.sales_count) ? 'Click to see this variant’s sales' : 'Click to see this variant’s history'}"` : ''}>${safeInt(v.sales_count) ? fmtNum(v.sales_count) : '<span class="stat_off">—</span>'}</td>
      ${invPaceCells(v, pace)}
      <td class="col-text res-type">${fmtAgoTip(v.last_updated)}</td>
      <td class="pin-cell" data-invalert="${idx}" data-vi="${vi}" title="${Number(v.notify_email)
          ? 'Emailing you when this variant drops to its threshold or oversells — click to stop'
          : 'Email me when this variant needs restocking'}"><i
          class="fa-${Number(v.notify_email) ? 'solid' : 'regular'} fa-envelope${Number(v.notify_email) ? ' mys-alert-on' : ''}"></i></td>
      <td class="col-actions">
        <button class="btn btn-icon" data-iedit="${idx}" title="Edit the variants of ${escapeHtml(item.item_name || '')}"><i class="fa-solid fa-pen"></i></button>
      </td>
    </tr>`;
  });
  // stock the item held before it had variants (or sales of its own name) — shown
  // so the total adds up; edit it here or hand it to a variant in the dialog
  if (own) {
    rows.push(`<tr class="inv-var-row inv-var-own" data-parent="${item.id}">
      <td class="pin-cell"></td>
      <td class="stat inv-edit${own < 0 ? ' inv-neg' : ''}" data-edit="stocked" data-idx="${idx}" data-vi="-1" title="${invState.editMode ? '' : 'Click to edit'}">${invState.editMode
        ? `<input type="number" class="stock-input inv-quick" data-qfield="stocked" data-idx="${idx}" data-vi="-1" value="${own}">` : fmtNum(own)}</td>
      <td class="col-name res-name inv-var-name" title="Stock not given to a variant yet — it counts in the total, and sales of “${escapeHtml(item.item_name || '')}” itself draw from it"><span class="inv-var-branch"></span><span class="stat_off">Unassigned</span></td>
      <td class="stat"><span class="stat_off">—</span></td>
      <td colspan="${INV_COLUMNS.length - 3}"></td>
      <td class="pin-cell"></td><td class="col-actions"></td>
    </tr>`);
  }
  return rows.join('');
}

const invRowsHtml = (item, idx, pace) => invRowHtml(item, idx, pace);

// Page size is the user's (100 / 250 / 500 / All, remembered per device), but the
// paging runs over the WHOLE grouped + sorted list, so a group's items stay
// together and filters see every item. Returns this page's [{ sec, items }]:
// a group split across pages keeps its header on each; collapsed / empty groups
// sit on the page where they fall in order.
function invPageSlice(secs, isCollapsed, size, page) {
  const total = secs.reduce((n, s) => n + (isCollapsed(s) ? 0 : s.items.length), 0);
  const pages = size ? Math.max(1, Math.ceil(total / size)) : 1;
  const pg = Math.min(Math.max(1, page), pages);
  if (!size) return { out: secs.map((sec) => ({ sec, items: sec.items })), pages, page: pg, total, from: 1, to: total };
  const start = (pg - 1) * size, end = start + size, out = [];
  let pos = 0;
  secs.forEach((sec) => {
    const n = isCollapsed(sec) ? 0 : sec.items.length;
    const items = n ? sec.items.slice(Math.max(0, start - pos), Math.max(0, Math.min(n, end - pos))) : [];
    if (items.length || (!n && ((pos >= start && pos < end) || (pos >= total && pg === pages)))) out.push({ sec, items });
    pos += n;
  });
  return { out, pages, page: pg, total, from: total ? start + 1 : 0, to: Math.min(end, total) };
}
const INV_SIZE_KEY = 'inv-pagesize';
function invPageSize() {
  try { const v = parseInt(localStorage.getItem(INV_SIZE_KEY), 10); return [100, 250, 500].includes(v) ? v : 0; } catch (_) { return 0; }
}

// Re-render from state — no refetch. Folder rows split the page's rows into
// sections (rename/collapse/delete inline); ungrouped-only = a flat list.
function renderInvRows() {
  let pairs = invState.items.map((item, idx) => [item, idx]);
  if (invState.tagFilter) pairs = pairs.filter(([i]) => invTags(i).includes(invState.tagFilter));
  // One-offs view (Canda): sold-out ones (0 or less) sink into a folded "Sold
  // out" section at the bottom — the picked sort holds within each part, and
  // restocking one lifts it back up on the reload
  const soldOut = $('#inv-filter').value === 'one_off' ? pairs.filter(([i]) => safeInt(i.stocked) <= 0) : [];
  if (soldOut.length) pairs = pairs.filter(([i]) => safeInt(i.stocked) > 0);
  // folders nest (Canda, #25): depth-first, and a folded folder hides everything inside it
  let sections = grpSections(invState.groups, pairs, ([i]) => i.group_id, true);
  const secParent = new Map(sections.map((x) => [x.key, x.parent || '']));
  const underFolded = (key) => { for (let p = secParent.get(key); p; p = secParent.get(p)) if (invState.grpCollapsed.has(p)) return true; return false; };
  sections = sections.filter((x) => !underFolded(x.key));
  if (soldOut.length) {
    if (!pairs.length && !invState.groups.length) sections.length = 0; // no empty Unfiled above it
    sections.push({ key: 'soldout', g: null, name: 'Sold out', items: soldOut });
  }
  const spacer = `<tr class="stk-group-gap"><td colspan="${invColCount()}"></td></tr>`;
  const parts = [];
  const pi = invPageSlice(sections, (s) => invState.grpCollapsed.has(s.key), invPageSize(), invState.page);
  const pace = invPace();
  invState.page = pi.page; invState.pageInfo = pi;
  pi.out.forEach(({ sec, items }) => {
    const collapsed = invState.grpCollapsed.has(sec.key);
    if (sec.key !== 'un' || sections.some((s) => s.key !== 'un' && s.key !== 'soldout')) {   // Sold out alone doesn't need an Unfiled header
      if (parts.length && !sec.depth) parts.push(spacer);   // a subfolder sits right under its parent
      parts.push(sec.key === 'soldout'   // not a folder: no rename / delete / drag / select-all
        ? grpTableHeaderHtml(sec.key, sec.name, sec.items.length, collapsed, false, invColCount(), 'col-actions')
        : grpTableHeaderHtml(sec.key, sec.name, sec.items.length, collapsed, sec.key !== 'un', invColCount(), 'col-actions', sec.key !== 'un', true,
          sec.g ? { depth: sec.depth, total: sec.total, canSub: sec.depth + 1 < GRP_MAX_DEPTH } : null));
    }
    // a subfolder's rows carry its depth: an indent rail on the first cell ties them to it
    // every row carries its section key, so a drag knows its target folder without moving rows
    const dAttr = `<tr data-gkey="${sec.key}" ${sec.depth ? `data-gdepth="${Math.min(sec.depth, 2)}" ` : ''}`;
    if (!collapsed) parts.push(...items.map(([item, idx]) => invRowsHtml(item, idx, pace).replace(/<tr /g, dAttr)));
  });
  $('#inv-body').innerHTML = parts.join('');
  invRenderPager();

  // tag cloud from this page's items; an active filter can always be unclicked
  const allTags = [...new Set(invState.items.flatMap(invTags))];
  if (invState.tagFilter && !allTags.includes(invState.tagFilter)) invState.tagFilter = null;
  const tagbar = $('#inv-tagbar');
  tagbar.hidden = !allTags.length;
  tagbar.innerHTML = allTags.length
    ? '<span class="fac-tagbar-label"><i class="fa-solid fa-tags"></i></span>'
      + allTags.map((t) => `<span class="fac-tag${invState.tagFilter === t ? ' active' : ''}"
          data-invtag="${escapeHtml(t)}">${escapeHtml(t)}<i class="fa-solid fa-pen inv-tag-pen" data-invtagedit="${escapeHtml(t)}"
          title="Rename or remove this tag everywhere"></i></span>`).join('')
    : '';
  invSyncSelAll(); // selection bar + header checkbox track every repaint
}

function invRenderPager() {
  const pi = invState.pageInfo || { pages: 1, page: 1, total: invState.items.length, from: 1, to: invState.items.length };
  const n = invState.items.length;
  const vendor = $('#inv-vendor').value, q = $('#inv-search').value.trim();
  const at = vendor && q ? ` at ${vendor}` : '';
  $('#inv-status').textContent = !n ? ''
    : pi.pages > 1 ? `${pi.from}–${pi.to} of ${pi.total}${at}${n > pi.total ? ` (+${n - pi.total} in collapsed groups)` : ''}` : `${n} item${n === 1 ? '' : 's'}${at}`;
  $('#inv-prev').hidden = $('#inv-next').hidden = pi.pages <= 1;
  $('#inv-prev').disabled = pi.page <= 1;
  $('#inv-next').disabled = pi.page >= pi.pages;
  $('#inv-pagesize').value = String(invPageSize());
}

// ---- tag dialog: rename a tag (fix a typo) or strip it from every item ----
// The tag bar only knows this page's items, so the dialog pulls the whole
// inventory (one-offs included — they keep their tags) before touching anything.

async function invFetchAllItems() {
  const all = [];
  for (const extra of [{}, { inventory_type: 'one_off' }]) {
    for (let page = 1; page < 40; page++) {
      let res;
      try { res = await api().get_inventory({ ...extra, page, perpage: 500 }); } catch (_) { res = { ok: false }; }
      const rows = (res.ok && res.data && res.data.results) || [];
      all.push(...rows);
      if (rows.length < 500) break;
    }
  }
  return all;
}

async function invOpenTagDialog(tag) {
  invState.tagEdit = { tag, items: null };
  $('#inv-tag-title').textContent = tag;
  $('#inv-tag-name').value = tag;
  $('#inv-tag-count').textContent = 'Counting items…';
  $('#inv-tag-modal').hidden = false;
  $('#inv-tag-name').focus();
  $('#inv-tag-name').select();
  const items = (await invFetchAllItems()).filter((i) => invTags(i).some((t) => t.toLowerCase() === tag.toLowerCase()));
  if (!invState.tagEdit || invState.tagEdit.tag !== tag) return; // dialog moved on
  invState.tagEdit.items = items;
  $('#inv-tag-count').textContent = `On ${fmtNum(items.length)} item${items.length === 1 ? '' : 's'} — changes apply to all of them`;
}

async function invApplyTagEdit(remove) {
  const ed = invState.tagEdit;
  if (!ed) return;
  const next = remove ? '' : $('#inv-tag-name').value.replace(/,/g, ' ').trim();
  if (!remove && !next) { toast('Type the new tag name first', false); return; }
  if (!remove && next === ed.tag) { $('#inv-tag-modal').hidden = true; return; }
  if (!ed.items) { toast('Still counting items — one moment', false); return; }
  if (remove) {
    const n = ed.items.length;
    // the tag dialog steps aside for the confirm (it used to paint over it — Veizyr) and
    // comes back if you change your mind
    $('#inv-tag-modal').hidden = true;
    const ok = await confirmDialog({
      title: `Remove tag “${ed.tag}”?`,
      message: `It comes off ${n === 1 ? 'the one item' : `all ${fmtNum(n)} items`} carrying it. The items themselves stay put.`,
      confirmLabel: 'Remove tag',
    });
    if (!ok) { $('#inv-tag-modal').hidden = false; return; }
  }
  $('#inv-tag-modal').hidden = true;
  const results = await Promise.all(ed.items.map((i) => {
    const keep = invTags(i).filter((t) => t.toLowerCase() !== ed.tag.toLowerCase());
    const tags = (remove ? keep : mergeTags(keep.join(', '), next).split(',').map((t) => t.trim()).filter(Boolean)).join(', ');
    return apiFetch('PUT', 'api/inventory.php', { data: { inventory_id: safeInt(i.id), tags } })
      .catch((e) => ({ ok: false, error: String(e) }));
  }));
  const failed = results.filter((r) => !r.ok).length;
  const n = ed.items.length - failed;
  if (invState.tagFilter && invState.tagFilter.toLowerCase() === ed.tag.toLowerCase()) invState.tagFilter = remove ? null : next;
  invState.tagEdit = null;
  toast(failed
    ? `${failed} of ${ed.items.length} item${ed.items.length === 1 ? '' : 's'} failed to update`
    : remove ? `Removed “${ed.tag}” from ${fmtNum(n)} item${n === 1 ? '' : 's'}`
             : `Renamed “${ed.tag}” to “${next}” on ${fmtNum(n)} item${n === 1 ? '' : 's'}`, !failed);
  loadInventory();
}

// ---- notes dialog: hover the icon to preview, click to edit (matches the
// stockpile / My Schematics pattern — the old inline expander row is gone) ----

function invOpenNoteDialog(item) {
  invState.noteFor = String(item.id);
  $('#inv-note-title').textContent = item.item_name || 'Notes';
  $('#inv-note-text').innerHTML = labNotesHtml(item.notes);  // rich (lab WYSIWYG)
  $('#inv-note-tags').value = item.tags || '';
  $('#inv-note-modal').hidden = false;
  $('#inv-note-text').focus();
}

async function invSaveNoteDialog() {
  const item = invState.items.find((i) => String(i.id) === invState.noteFor);
  $('#inv-note-modal').hidden = true;
  if (!item) return;
  const v = richNotesValue($('#inv-note-text'));
  const tags = $('#inv-note-tags').value.trim();
  if ((item.notes || '') === v && (item.tags || '') === tags) return; // unchanged
  item.notes = v; // optimistic
  item.tags = tags;
  renderInvRows();
  try {
    // apiFetch, not the shell bridge — this ships as a UI bundle with no client download
    const res = await apiFetch('PUT', 'api/inventory.php', { data: { inventory_id: safeInt(invState.noteFor), notes: v, tags } });
    $('#inv-status').textContent = res.ok
      ? `Notes saved — ${item.item_name}`
      : `Failed to save notes: ${res.error || 'server error'}`;
  } catch (e) { $('#inv-status').textContent = `Failed to save notes: ${e}`; }
}

// ---- restock alerts (bell + native): EDGE-triggered so they can't spam.
// A previous-stock map in localStorage detects the actual crossing (above →
// at/below threshold, or non-negative → negative); an item re-alerts only
// after recovering, with a 24h per-item floor as a second belt.
let invSweepN = null;   // items the last sweep saw — 0 = no inventory, the 10-min sweep stands down
async function invNotifySweep() {
  let rows = [];
  try {
    const res = await api().get_inventory({ perpage: 500 });
    rows = invLeaves((res.ok && res.data && res.data.results) || []);   // an item with variants alerts per variant
    if (res.ok) invSweepN = rows.length;
  } catch (_) { return; }
  if (!rows.length) return;
  let prev = {};
  let fired = {};
  try { prev = JSON.parse(localStorage.getItem('inv_notify_state') || '{}'); } catch (_) {}
  try { fired = JSON.parse(localStorage.getItem('inv_notify_fired') || '{}'); } catch (_) {}
  const now = Math.floor(Date.now() / 1000);
  const next = {};
  for (const it of rows) {
    const id = String(it.id);
    const s = safeInt(it.stocked), t = safeInt(it.threshold);
    next[id] = s;
    if (!(id in prev)) continue;              // first sight — record, never announce
    const p = safeInt(prev[id]);
    if (t < 0) continue;                      // threshold -1 = warnings off for this item
    const crossedNeg = p >= 0 && s < 0;
    const crossedLow = !crossedNeg && s >= 0 && s <= t && p > t;
    if (!crossedNeg && !crossedLow) continue;
    const key = `inv:${id}:${crossedNeg ? 'neg' : 'low'}`;
    if (fired[key] && now - fired[key] < 86400) continue;
    fired[key] = now;
    appLocalAlert(`Restock ${it.item_name}`,
      crossedNeg ? `oversold — ${s} in stock${it.vendor ? ` at ${it.vendor}` : ''}`
                 : `${s} left (threshold ${t})${it.vendor ? ` at ${it.vendor}` : ''}`);
  }
  try {
    localStorage.setItem('inv_notify_state', JSON.stringify(next));
    localStorage.setItem('inv_notify_fired', JSON.stringify(fired));
  } catch (_) {}
}

async function loadInventory() {
  showGridLoading('#inv-loading');
  $('#inv-empty').hidden = true;

  const filter = $('#inv-filter').value;
  // scope rides inside the search string ("vendor:caf") — the server parses the
  // prefix, so the existing bridge needs no new param; quotes = exact match
  const scope = $('#inv-scope').value;
  const q = $('#inv-search').value.trim();
  // vendor dropdown + search = two filters at once (Danvar: "Bazaar" AND
  // "crafting tool"). The server takes one search, so the vendor goes to it as
  // an exact scope and the text narrows item names here.
  const vendor = $('#inv-vendor').value;
  const both = !!(vendor && q);
  // the WHOLE list, no pages: groups, sorts and filters only ever saw the page
  // on screen, so item 102 never showed in its group from page 1 (Danvar).
  // Inventories run to a few hundred; invFetchAll walks the 500-row page cap.
  const params = {
    search: vendor ? `vendor:"${vendor}"` : (q && scope ? `${scope}:${q}` : q),
    sort: INV_CLIENT_SORT.has(invState.sortField) ? 'item_name' : invState.sortField,
    order: INV_CLIENT_SORT.has(invState.sortField) ? 'ASC' : invState.sortOrder,
  };
  $('#inv-scope').disabled = !!vendor;
  if (Date.now() - (invState.filterVendorsAt || 0) > 60000) invLoadFilterVendors().then(invFillVendorFilter);
  if (filter === 'negative_stock' || filter === 'restock' || filter === 'one_off') params.inventory_type = filter;
  else if (filter === 'low') params.threshold = safeInt($('#inv-low').value);

  let res, groups;
  try {
    [res, groups] = await Promise.all([invFetchAll(params), grpList('inventory')]);
  } catch (e) { res = { ok: false, error: String(e) }; groups = invState.groups; }
  invState.groups = groups || [];

  $('#inv-loading').hidden = true;

  if (!res.ok || !res.data) {
    $('#inv-body').innerHTML = '';
    const empty = $('#inv-empty');
    empty.textContent = `Error: ${res.error || 'failed to load'}`;
    empty.hidden = false;
    checkAuthError(res.error);
    return;
  }

  let rows = res.data.results || [];
  if (both) rows = rows.filter(invItemMatches(q));
  if (filter === 'runout') rows = rows.filter((i) => invRunningOut(i));
  rows = invClientSort(rows);
  invState.hasNext = false; invState.vendorCapped = false;   // the page itself is kept (edits repaint in place)
  invState.items = rows;
  invFillVendorFilter();

  buildInvHeader();
  invSyncAllToggle();
  // inventory changed under us — Sales' not-in-inventory index refetches on next use
  if (typeof salesInvNames !== 'undefined') salesInvNames = null;
  invNotifySweep(); // manual stock edits + fresh sale matches alert immediately
  if (typeof pgInvHints === 'function') pgInvHints();   // Price Guide: quiet below/above-market chips
  if (!rows.length) {
    // still render folder rows (if any) so an empty list can be organized
    renderInvRows();
    const empty = $('#inv-empty');
    empty.innerHTML = filter || params.search
      ? (vendor ? `Nothing at ${escapeHtml(vendor)} matches these filters.` : 'Nothing matches these filters.') : 'No items yet — <b>Add Item</b> to start tracking your stock.';
    empty.hidden = invState.groups.length > 0;
    $('#inv-status').textContent = '';
  } else {
    renderInvRows();
    invRenderPager();
  }
}

// every page of one inventory query, merged (the endpoint caps a page at 500)
async function invFetchAll(params) {
  let all = [], first = null;
  for (let page = 1; page <= 40; page++) {
    const res = await api().get_inventory({ ...params, page, perpage: 500 });
    if (!res.ok || !res.data) return first || res;
    if (!first) first = res;
    const rows = res.data.results || [];
    all = all.concat(rows);
    if (rows.length < 500) break;
  }
  first.data = { ...first.data, results: all, page: 1 };
  return first;
}

// ---- edit mode: the whole Stocked / Threshold columns as boxes -------------------
// Each box saves when you leave it; Enter / ↓ / ↑ walk the same column like a
// spreadsheet (arrows don't nudge the number). Nothing re-renders between saves —
// the row's warning colour updates in place — so focus never jumps; switching
// edit mode off reloads the list once.
function invQuickInput(field, idx, value) {
  return `<input type="number" class="stock-input inv-quick" data-qfield="${field}" data-idx="${idx}" value="${value}">`;
}
function invQuickMove(input, step) {
  const all = [...document.querySelectorAll(`#inv-body .inv-quick[data-qfield="${input.dataset.qfield}"]`)];
  const next = all[all.indexOf(input) + step];
  if (next) { next.focus(); next.select(); } else input.blur();
}
async function invQuickSave(input) {
  const item = invCellItem(input);   // the item, one of its variants, or its unassigned stock
  const field = input.dataset.qfield;
  if (!item) return;
  if (input.value.trim() === '') { input.value = safeInt(item[field]); return; }
  const value = safeInt(input.value);
  if (value === safeInt(item[field])) return;
  const before = item[field];
  item[field] = value;   // optimistic, so a fast Enter-Enter-Enter run doesn't re-save
  let res;
  try { res = await api().update_inventory_item({ inventory_id: item.id, [field]: value }); }
  catch (e) { res = { ok: false, error: String(e) }; }
  if (!res.ok) {
    item[field] = before;
    input.value = safeInt(before);
    toast(`${item.item_name}: ${res.error || 'update failed'}`, false);
    checkAuthError(res.error);
    return;
  }
  input.classList.remove('inv-quick-saved'); void input.offsetWidth; input.classList.add('inv-quick-saved');
  if (field === 'stocked' && typeof regOnRestock === 'function') regOnRestock(item, before, value);   // sales-regulars.js
  if (input.dataset.vi !== undefined) invRecalcTotal(invState.items[safeInt(input.dataset.idx)]);
  // the row's low / oversold colour follows the new numbers
  const cell = input.closest('tr')?.querySelector('[data-edit="stocked"]');
  if (cell) {
    const s = safeInt(item.stocked), t = safeInt(item.threshold);
    cell.classList.toggle('inv-neg', t >= 0 && s < 0);
    cell.classList.toggle('inv-low', t >= 0 && s >= 0 && s <= t);
  }
}
function invSetEditMode(on) {
  invState.editMode = on;
  $('#inv-editmode').classList.toggle('active', on);
  $('#page-inventory').classList.toggle('inv-editing', on);
  if (on) {
    renderInvRows();
    const first = document.querySelector('#inv-body .inv-quick');
    if (first) { first.focus(); first.select(); }
  } else {
    loadInventory();   // re-sort / re-highlight with everything just typed
  }
}

// Inline editor for stocked/threshold cells
function openInvEditor(cell) {
  if (cell.querySelector('input')) return;
  const field = cell.dataset.edit;
  const item = invCellItem(cell);   // the item, one of its variants, or its unassigned stock
  if (!item) return;

  const current = safeInt(item[field]);
  cell.innerHTML = `<input type="number" class="stock-input" value="${current}">`;
  const input = cell.querySelector('input');
  input.focus();
  input.select();

  let done = false;
  const finish = async (save) => {
    if (done) return;
    done = true;
    const value = save ? safeInt(input.value) : current;
    cell.textContent = fmtNum(value); // commas in view mode
    if (save && value !== current) {
      let res;
      try { res = await api().update_inventory_item({ inventory_id: item.id, [field]: value }); }
      catch (e) { res = { ok: false, error: String(e) }; }
      if (res.ok) {
        item[field] = value;
        toast(`${item.item_name}: ${field} → ${value}`);
        // sold out → back in stock: offer the list of past buyers (sales-regulars.js)
        if (field === 'stocked' && typeof regOnRestock === 'function') regOnRestock(item, current, value);
        loadInventory(); // re-render for low/negative highlighting
      } else {
        cell.textContent = String(current);
        toast(`Update failed: ${res.error || 'server error'}`, false);
        checkAuthError(res.error);
      }
    }
  };

  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') finish(true);
    else if (e.key === 'Escape') finish(false);
  });
  input.addEventListener('blur', () => finish(true));
}

async function removeInvItem(idx) {
  const item = invState.items[idx];
  if (!item) return;
  let res;
  try { res = await api().remove_inventory_item(item.id); }
  catch (e) { res = { ok: false, error: String(e) }; }
  if (res.ok) {
    toast(`${item.item_name} removed from inventory`);
    loadInventory();
  } else {
    toast(`Couldn't remove ${item.item_name}: ${res.error || 'server error'}`, false);
    checkAuthError(res.error);
  }
}

async function addInvItem() {
  const name = $('#inv-new-name').value.trim();
  if (!name) { toast('Enter an item name first', false); return; }
  // variants: each needs a real name of its own (not the untouched "Name - " start)
  const vars = invState.dlg.vars.map((v) => ({ ...v, item_name: String(v.item_name || '').replace(/\s+/g, ' ').trim() }));
  if (vars.some((v) => !v.item_name.replace(/[\s\-–—:]+$/, '') || invNormName(v.item_name.replace(/[\s\-–—:]+$/, '')) === invNormName(name))) {
    toast('Give each variant its own name — the name it sells under', false); return;
  }
  const varsChanged = JSON.stringify(vars) !== invState.dlg.varsOrig;
  const dropping = invState.dlg.varsWas.filter((id) => !vars.some((v) => v.id === id));
  if (dropping.length) {
    // the dialog steps aside for the confirm and comes back if you change your mind
    $('#inv-add-modal').hidden = true;
    const ok = await confirmDialog({
      title: `Remove ${dropping.length === 1 ? 'a variant' : `${dropping.length} variants`}?`,
      message: `${dropping.length === 1 ? 'Its' : 'Their'} stock and sales history go with ${dropping.length === 1 ? 'it' : 'them'}. Sales under ${dropping.length === 1 ? 'that name' : 'those names'} stop counting anywhere until you add ${dropping.length === 1 ? 'it' : 'them'} back.`,
      confirmLabel: 'Remove',
    });
    $('#inv-add-modal').hidden = false;
    if (!ok) return;
  }
  const btn = $('#inv-add');
  btn.disabled = true;
  const editId = $('#inv-add-modal').dataset.editId || '';
  const group = safeInt($('#inv-new-group').value);
  const oneOff = $('#inv-new-oneoff').checked;
  const tags = mergeTags('', $('#inv-new-tags').value);   // tidy: trimmed, de-duplicated
  const tagsChanged = tags !== ($('#inv-add-modal').dataset.tagsWas || '');
  let res;
  try {
    // gateway (not the shell bridge): it carries the vendor field. POST for a
    // new item (server dedupes per item+vendor); PUT to update an existing one.
    if (editId) {
      res = await apiFetch('PUT', 'api/inventory.php', { data: {
        inventory_id: safeInt(editId),
        match_mode: invState.dlg.match,
        item_name: name,
        vendor: $('#inv-new-vendor').value.trim(),
        stocked: safeInt($('#inv-new-stocked').value),
        // a one-off keeps its stored threshold untouched — it just never warns
        ...(oneOff ? {} : { threshold: safeInt($('#inv-new-threshold').value) }),
        one_off: oneOff ? 1 : 0,
        // only when it moved — filing is metadata the row may not carry
        ...(group !== safeInt($('#inv-add-modal').dataset.groupWas) ? { group_id: group || null } : {}),
        ...(tagsChanged ? { tags } : {}),
      } });
    } else {
      res = await apiFetch('POST', 'api/inventory.php', { data: {
        item_name: name,
        match_mode: invState.dlg.match,
        vendor: $('#inv-new-vendor').value.trim(),
        stocked: safeInt($('#inv-new-stocked').value),
        ...(oneOff ? {} : { threshold: safeInt($('#inv-new-threshold').value) }),
        one_off: oneOff ? 1 : 0,
      } });
      // POST has no group / tags fields — set them with a follow-up PUT (Danvar)
      const newId = res.ok && res.data ? safeInt(res.data.inventory_id) : 0;
      if (newId && (group || tags)) {
        const g = await apiFetch('PUT', 'api/inventory.php', { data: { inventory_id: newId, ...(group ? { group_id: group } : {}), ...(tags ? { tags } : {}) } });
        if (!g.ok) toast(`Added, but couldn't set its group or tags: ${g.error || 'server error'}`, false);
      }
    }
  } catch (e) { res = { ok: false, error: String(e) }; }
  btn.disabled = false;
  // extra names: apply what changed in the dialog (adds/removes, one call each)
  const savedId = editId ? safeInt(editId) : safeInt(res.ok && res.data && res.data.inventory_id);
  if (res.ok && savedId) {
    const was = new Set(invState.dlg.extraWas), now = new Set(invState.dlg.extra);
    const calls = [...[...now].filter((n) => !was.has(n)).map((n) => ['extra_add', n]),
                   ...[...was].filter((n) => !now.has(n)).map((n) => ['extra_remove', n])];
    const results = await Promise.all(calls.map(([action, n]) =>
      apiFetch('POST', 'api/inventory.php', { data: { action, inventory_id: savedId, name: n } }).catch((e) => ({ ok: false, error: String(e) }))));
    if (results.some((r) => !r.ok)) toast('Saved, but the extra names didn’t — site update pending?', false);
    // variants: one call saves the whole list (new / renamed / re-counted / removed)
    if (varsChanged) {
      let vr;
      try {
        vr = await apiFetch('POST', 'api/inventory.php', { data: { action: 'variants', inventory_id: savedId,
          variants: vars.map((v) => ({ id: v.id || 0, item_name: v.item_name, stocked: safeInt(v.stocked), threshold: safeInt(v.threshold) })),
          remove: dropping } });
      } catch (e) { vr = { ok: false, error: String(e) }; }
      if (!vr.ok) {
        // the item itself saved — keep the dialog open (now editing it) so the variants can be fixed
        const modal = $('#inv-add-modal');
        modal.dataset.editId = String(savedId);
        $('#inv-modal-title').textContent = 'Edit Inventory Item';
        $('#inv-add').innerHTML = '<i class="fa-solid fa-check"></i> Save';
        invState.dlg.extraWas = [...invState.dlg.extra];
        toast(`Saved ${name}, but not its variants: ${vr.error || 'site update pending?'}`, false);
        loadInventory();
        return;
      }
      // the new ids, so a second Save in this dialog updates instead of re-adding
      invState.dlg.vars = ((vr.data && vr.data.variants) || []).map((v) => ({ id: safeInt(v.id), item_name: v.item_name, stocked: safeInt(v.stocked), threshold: safeInt(v.threshold) }));
      if (typeof salesOnInvAdded === 'function') vars.forEach((v) => salesOnInvAdded(v.item_name, $('#inv-new-vendor').value));
    }
  }
  if (res.ok) {
    // a new one-off (or one just ticked) leaves the normal views — say where it went
    const movedAway = oneOff && $('#inv-filter').value !== 'one_off';
    toast(`${name} ${editId ? 'updated' : 'added to inventory'}${movedAway ? ' — find it under the One-offs filter' : ''}`);
    $('#inv-add-modal').hidden = true;
    loadInventory();
    if (typeof salesOnInvAdded === 'function') salesOnInvAdded(name, $('#inv-new-vendor').value); // clear Sales' "not in inventory" flags
  } else {
    toast(`Couldn't save ${name}: ${res.error || 'server error'}`, false); // 409 = duplicate
    checkAuthError(res.error);
  }
}

// file items in a folder (gid null = Unfiled): optimistic, one PUT per item that moves.
// Returns how many moved. Used by drag-to-folder and the bulk bar's group picker.
async function invFileItems(ids, gid) {
  const want = new Set(ids.map(String));
  const movers = invState.items.filter((i) => want.has(String(i.id)) && (safeInt(i.group_id) || null) !== gid);
  movers.forEach((i) => { i.group_id = gid; });
  renderInvRows();
  const results = await Promise.all(movers.map((i) =>
    apiFetch('PUT', 'api/inventory.php', { data: { inventory_id: safeInt(i.id), group_id: gid } })
      .catch((e) => ({ ok: false, error: String(e) }))));
  const failed = results.filter((r) => !r.ok).length;
  if (failed) { toast(`${failed} item${failed > 1 ? 's' : ''} could not move — site update pending?`, false); loadInventory(); }
  return movers.length - failed;
}

// open the shared dialog: no item = add mode, item = edit mode (name locked,
// since a rename would orphan the sales that match on it), item + clone =
// add mode prefilled from the row — name selected for a quick "Style 2" tweak;
// preset = add mode with just name/vendor prefilled (Sales' "not in inventory")
function openInvDialog(item = null, clone = false, preset = null) {
  invLoadVendorSuggestions();
  const modal = $('#inv-add-modal');
  // Group picker (Danvar): edit and clone start in the row's folder
  const gid = item ? safeInt(item.group_id) : 0;
  const groups = invState.groups;
  $('#inv-new-group').innerHTML = '<option value="0">Unfiled</option>' + grpOptionsHtml(groups);
  $('#inv-new-group').value = String(groups.some((g) => safeInt(g.id) === gid) ? gid : 0);
  modal.dataset.groupWas = String(item && !clone ? gid : 0);
  // Tags (Danvar): edit and clone carry the row's tags
  $('#inv-new-tags').value = item ? invTags(item).join(', ') : '';
  modal.dataset.tagsWas = item && !clone ? invTags(item).join(', ') : '';
  const nameInput = $('#inv-new-name');
  nameInput.readOnly = false;
  if (item && !clone) {
    modal.dataset.editId = String(item.id);
    $('#inv-modal-title').textContent = 'Edit Inventory Item';
    $('#inv-add').innerHTML = '<i class="fa-solid fa-check"></i> Save';
    nameInput.value = item.item_name || '';
    $('#inv-new-vendor').value = item.vendor || '';
    // an item with variants edits its own (unassigned) count here — the total is a sum
    $('#inv-new-stocked').value = String(safeInt(item.own_stocked ?? item.stocked));
    $('#inv-new-threshold').value = String(safeInt(item.threshold));
  } else {
    delete modal.dataset.editId;
    $('#inv-modal-title').textContent = clone ? 'Clone Inventory Item' : 'Add Inventory Item';
    $('#inv-add').innerHTML = '<i class="fa-solid fa-plus"></i> Add Item';
    nameInput.value = clone && item ? (item.item_name || '') : (preset?.item_name || '');
    $('#inv-new-vendor').value = clone && item ? (item.vendor || '') : (preset?.vendor || '');
    $('#inv-new-stocked').value = clone && item ? String(safeInt(item.stocked)) : '10';
    $('#inv-new-threshold').value = clone && item ? String(safeInt(item.threshold)) : '1';
  }
  // One-off (Canda): edit/clone carry the row's flag; adding from the One-offs view starts ticked
  $('#inv-new-oneoff').checked = item ? !!Number(item.one_off) : $('#inv-filter').value === 'one_off';
  invDlgSyncOneOff();
  const src = item || null;
  invState.dlg = { match: src && src.match_mode === 'words' ? 'words' : 'exact',
                   extra: [...((src && src.extra_names) || [])], extraWas: clone ? [] : [...((src && src.extra_names) || [])] };
  // variants edit with their item (a clone starts without them — names are per vendor)
  invState.dlg.vars = (src && !clone && invHasVars(src) ? src.variants : [])
    .map((v) => ({ id: safeInt(v.id), item_name: v.item_name, stocked: safeInt(v.stocked), threshold: safeInt(v.threshold) }));
  invState.dlg.varsWas = invState.dlg.vars.map((v) => v.id);
  invState.dlg.varsOrig = JSON.stringify(invState.dlg.vars);
  invDlgRenderVars();
  $('#inv-extra-input').value = '';
  invDlgSetMatch(invState.dlg.match);
  invDlgRenderExtra();
  invDlgPreview(true);
  invPriceHint(true);
  modal.hidden = false;
  // preset arrives with name+vendor filled — the stock count is what's left to set
  ((item && !clone) ? $('#inv-new-vendor') : preset ? $('#inv-new-stocked') : nameInput).focus();
  if (clone) nameInput.select();
  if (preset) $('#inv-new-stocked').select();
}

// Suggested price (Ideas #12): the Price Guide's going rate for the name being typed,
// filed the way the guide files sales (api/price_guide.php ?price_for= → pg_item_key),
// so a pasted listing like "… 7000/5000/6000 [SENA]" still finds its market.
const invPriceCache = new Map();
let invPriceTimer = 0;
let invPriceSeq = 0;
function invPriceHint(now = false) {
  clearTimeout(invPriceTimer);
  const box = $('#inv-price-hint');
  const name = $('#inv-new-name').value.trim();
  if (name.length < 3) { box.hidden = true; return; }
  invPriceTimer = setTimeout(async () => {
    const seq = ++invPriceSeq;
    let item = invPriceCache.get(name.toLowerCase());
    if (item === undefined) {
      let res;
      try { res = await apiFetch('GET', 'api/price_guide.php', { params: { price_for: name } }); } catch (_) { res = { ok: false }; }
      // an older site ignores price_for and answers with a list — treat as "no price"
      item = res.ok && res.data && res.data.item && res.data.item.median ? res.data.item : null;
      invPriceCache.set(name.toLowerCase(), item);
    }
    if (seq !== invPriceSeq) return;
    if (!item) { box.hidden = true; return; }
    const range = item.p25 && item.p75 && item.p25 !== item.p75 ? ` · most ${fmtShort(item.p25)}–${fmtShort(item.p75)}` : '';
    const stack = item.qty > 1 ? ` · stacks of ${fmtNum(item.qty)}` : '';
    box.innerHTML = `<i class="fa-solid fa-tags"></i> <span>Going rate <b>~${fmtShort(item.median)} cr</b> each${range}${stack}</span>`;
    box.title = `${item.name} in the Price Guide: median ${fmtNum(item.median)} cr per unit; the middle half of sales went for ${fmtNum(item.p25)}–${fmtNum(item.p75)} cr (${fmtNum(item.sales)} sales by ${fmtNum(item.sellers)} sellers)`;
    box.hidden = false;
  }, now ? 0 : 400);
}

// one-offs have no threshold — the field steps aside while the box is ticked
function invDlgSyncOneOff() {
  $('#inv-new-threshold-field').hidden = $('#inv-new-oneoff').checked || invState.dlg.vars.length > 0;
}

// ---- the Add/Edit dialog's Variants: name it sells under + Stocked + threshold each.
// With variants, the Stocked box above becomes the item's unassigned stock — what
// it held before (kept, never silently moved) plus sales of its own name — and
// can be handed to the first variant in one click.
const invVarShort = (parent, name) => {
  const p = invNormName(parent), n = String(name || '').replace(/\s+/g, ' ').trim();
  if (p && n.toLowerCase().startsWith(p)) {
    const rest = n.slice(p.length).replace(/^[\s\-–—:|/,]+|[\s\-–—:|/,]+$/g, '');
    if (rest) return rest;
  }
  return n;
};
function invDlgRenderVars() {
  const vars = invState.dlg.vars;
  const name = $('#inv-new-name').value.trim();
  $('#inv-var-list').innerHTML = vars.length
    ? '<div class="inv-var-edit inv-var-edit-head"><span>Name it sells under</span><span>Stocked</span><span>Threshold</span><span></span></div>'
      + vars.map((v, i) => `<div class="inv-var-edit">
          <input type="text" class="form-control filter-input" data-vf="item_name" data-vrow="${i}" value="${escapeHtml(v.item_name)}" placeholder="e.g. ${escapeHtml(name || 'Metal Chair')} - Blue" autocomplete="off">
          <input type="number" class="form-control filter-input" data-vf="stocked" data-vrow="${i}" value="${safeInt(v.stocked)}" title="This variant’s stock">
          <input type="number" class="form-control filter-input" data-vf="threshold" data-vrow="${i}" value="${safeInt(v.threshold)}" min="-1" title="Warns at or below this; -1 = never warn">
          <button type="button" class="btn btn-icon" data-vrm="${i}" title="Remove this variant${v.id ? ' — its stock and sales history go with it' : ''}"><i class="fa-solid fa-xmark"></i></button>
        </div>`).join('')
    : '';
  $('#inv-var-hint').textContent = vars.length
    ? 'one row with the total; a sale named like a variant counts there'
    : 'names it sells under, each with its own stock';
  $('#inv-var-hint').title = 'Sells under several names — “Metal Chair - Blue”, “Metal Chair - Fancy”…? Add each as a variant to track its own stock, all in one row. The list shows the item as one row with the total — open its arrow to see each variant.';
  $('#inv-var-fromextra').hidden = !invState.dlg.extra.length;
  invDlgSyncOwn();
}
function invDlgSyncOwn() {
  const has = invState.dlg.vars.length > 0;
  $('#inv-new-stocked-label').textContent = has ? 'Unassigned stock' : 'Stocked';
  invDlgSyncOneOff();
  const hint = $('#inv-own-hint');
  hint.hidden = !has;
  if (!has) return;
  const own = safeInt($('#inv-new-stocked').value);
  const first = invState.dlg.vars[0];
  hint.innerHTML = 'Stock not given to a variant yet — it stays on the item and counts in its total, and sales of the item’s own name draw from it. Each variant has its own threshold.'
    + (own > 0 && first ? ` <a href="#" id="inv-own-give">Give ${fmtNum(own)} to “${escapeHtml(invVarShort($('#inv-new-name').value, first.item_name) || 'the first variant')}”</a>` : '');
}
function invDlgAddVar(name = null) {
  const parent = $('#inv-new-name').value.trim();
  const t = $('#inv-new-threshold').value.trim();
  invState.dlg.vars.push({ id: 0, item_name: name ?? (parent ? `${parent} - ` : ''), stocked: 0, threshold: t === '' ? 1 : safeInt(t) });
}

// ---- the Add/Edit dialog's Match + Extra names + live preview ----
function invDlgSetMatch(mode) {
  invState.dlg.match = mode === 'words' ? 'words' : 'exact';
  document.querySelectorAll('#inv-new-match [data-invmatch]').forEach((b) => b.classList.toggle('active', b.dataset.invmatch === invState.dlg.match));
  $('#inv-match-hint').textContent = invState.dlg.match === 'words'
    ? 'every word, in order — “CL54 Elite Carbine” counts CL54 "Dog" Elite Carbine'
    : 'the sale’s name, ignoring spacing and capitals';
  $('#inv-match-hint').title = invState.dlg.match === 'words'
    ? 'A bucket: every word of the name must appear in the sale’s name, whole and in the same order. An item with the exact name still wins.'
    : 'The sale’s name must be exactly this (spacing and capitals don’t matter). Sales parsed from your mail deplete the matching item’s stock.';
}
function invDlgRenderExtra() {
  const list = invState.dlg.extra;
  $('#inv-extra-chips').innerHTML = list.length
    ? list.map((n, i) => `<span class="fac-tag inv-extra-chip" title="${escapeHtml(n)}">${escapeHtml(n)}<i class="fa-solid fa-xmark" data-invextrarm="${i}" title="Remove"></i></span>`).join('')
    : '';
}
let invPreviewTimer = null, invPreviewSeq = 0;
function invDlgPreview(now = false) {
  clearTimeout(invPreviewTimer);
  invPreviewTimer = setTimeout(async () => {
    const el = $('#inv-match-preview');
    const name = $('#inv-new-name').value.trim();
    if (!name) { el.textContent = ''; return; }
    const seq = ++invPreviewSeq;
    const editId = $('#inv-add-modal').dataset.editId || '';
    let res;
    try {
      res = await apiFetch('GET', 'api/inventory.php', { params: {
        action: 'preview', item_name: name, match_mode: invState.dlg.match, vendor: $('#inv-new-vendor').value.trim(),
        extra_names: JSON.stringify(invState.dlg.extra), id: editId } });
    } catch (e) { res = { ok: false }; }
    if (seq !== invPreviewSeq) return;            // a newer keystroke won
    if (!res.ok || !res.data || res.data.count === undefined) { el.textContent = ''; return; }
    const d = res.data;
    if (!d.count) { el.innerHTML = `<i class="fa-solid fa-magnifying-glass"></i> No sales in the last ${d.days || 90} days fit this yet.`; return; }
    const eg = (d.examples || []).slice(0, 3).map((x) => `<span class="inv-prev-eg">${escapeHtml(x)}</span>`).join(', ');
    const taken = Object.entries(d.taken_by || {});
    el.innerHTML = `<i class="fa-solid fa-magnifying-glass"></i> Fits <b>${fmtNum(d.count)}</b> sale${d.count === 1 ? '' : 's'} in the last ${d.days || 90} days — e.g. ${eg}`
      + (d.taken ? `<div class="inv-prev-taken">${fmtNum(d.taken)} of them still count toward ${taken.slice(0, 2).map(([n, c]) => `“${escapeHtml(n)}” (${fmtNum(c)})`).join(', ')}${taken.length > 2 ? ` and ${taken.length - 2} more` : ''} — an exact name (or a bucket with more words) wins</div>` : '');
  }, now ? 0 : 400);
}

// ---- Count toward… — one sale's count moves to another item (or nowhere).
// Used by My Inventory's sales list, the activity log and My Sales.
// sale: { id, item, vendor, sale_type, sale_amount, sale_timestamp, counted_by }
const invReassign = { sale: null, after: null, items: [], at: 0, pick: '' };
async function invOpenReassign(sale, after) {
  invReassign.sale = sale; invReassign.after = after || null;
  const at = sale.sale_type == 2 && !sale.vendor ? 'Bazaar' : (sale.vendor || '');
  $('#inv-reassign-sale').innerHTML = `<b>${escapeHtml(String(sale.item || '').replace(/\s+/g, ' '))}</b>`
    + `<span class="stat_off">${at ? ` · ${escapeHtml(at)}` : ''}${sale.sale_amount != null ? ` · ${fmtNum(sale.sale_amount)} cr` : ''}${sale.sale_timestamp ? ` · ${fmtAgo(sale.sale_timestamp)}` : ''}</span>`;
  $('#inv-reassign-q').value = '';
  $('#inv-reassign-un').hidden = !safeInt(sale.counted_by);
  $('#inv-reassign-sep').hidden = !safeInt(sale.counted_by);
  invReassign.pick = '';
  $('#inv-reassign-modal').hidden = false;
  if (Date.now() - invReassign.at > 60000 || !invReassign.items.length) {
    $('#inv-reassign-list').innerHTML = '<div class="inv-reassign-empty">Loading…</div>';
    const res = await invFetchAll({ sort: 'item_name', order: 'ASC' });
    // variants are targets of their own, listed under their item
    invReassign.items = ((res.ok && res.data && res.data.results) || []).flatMap((i) => (invHasVars(i)
      ? [i, ...i.variants.map((v) => ({ ...v, parent_name: i.item_name, parent_bucket: invIsBucket(i) }))] : [i]));
    invReassign.at = Date.now();
  }
  invRenderReassignList(true);
  $('#inv-reassign-q').focus();
}
function invRenderReassignList(preselect = false) {
  const sale = invReassign.sale;
  const q = invNormName($('#inv-reassign-q').value);
  const cur = safeInt(sale.counted_by);
  const list = invReassign.items
    .filter((i) => !q || invNormName(i.item_name).includes(q) || invNormName(i.vendor).includes(q))
    .sort((a, b) => ((b.parent_bucket ?? invIsBucket(b)) - (a.parent_bucket ?? invIsBucket(a)))
      || String(a.parent_name ?? a.item_name).localeCompare(String(b.parent_name ?? b.item_name))
      || (a.parent_name !== undefined) - (b.parent_name !== undefined) || String(a.item_name).localeCompare(String(b.item_name)));
  // first pick: a bucket whose words fit this sale, else nothing
  if (preselect) {
    const fit = list.find((i) => i.match_mode === 'words' && safeInt(i.id) !== cur && invWordsMatch(i.item_name, sale.item));
    invReassign.pick = fit ? String(fit.id) : '';
  }
  $('#inv-reassign-list').innerHTML = list.length ? list.map((i) => {
    const id = safeInt(i.id);
    return `<button type="button" class="inv-reassign-opt${String(id) === invReassign.pick ? ' active' : ''}${id === cur ? ' is-current' : ''}" data-rid="${id}" role="option">
      ${i.parent_name !== undefined ? '<span class="inv-var-branch" title="A variant"></span>' : ''}${invIsBucket(i) ? '<i class="fa-solid fa-layer-group inv-bucketico"></i> ' : ''}<span class="inv-reassign-name">${escapeHtml(String(i.item_name).replace(/\s+/g, ' '))}</span>${i.vendor ? `<span class="inv-reassign-vendor">${escapeHtml(i.vendor)}</span>` : ''}${id === cur ? '<span class="inv-reassign-now">counts it now</span>' : ''}
    </button>`;
  }).join('') : '<div class="inv-reassign-empty">No items match</div>';
  const act = $('#inv-reassign-list .inv-reassign-opt.active');
  if (preselect && act) act.scrollIntoView({ block: 'nearest' });
  invSyncReassignAlso();
}
function invSyncReassignAlso() {
  const sale = invReassign.sale;
  const t = invReassign.items.find((i) => String(i.id) === invReassign.pick);
  const nm = invNormName(sale.item);
  // offer "also match" only when the name wouldn't match this item on its own
  const already = !t || invNormName(t.item_name) === nm || (t.extra_names || []).some((x) => invNormName(x) === nm)
    || (t.match_mode === 'words' && invWordsMatch(t.item_name, sale.item));
  $('#inv-reassign-also-wrap').hidden = already;
  $('#inv-reassign-also').checked = !already && invIsBucket(t);
  $('#inv-reassign-ok').disabled = !t || safeInt(t.id) === safeInt(sale.counted_by);
}
async function invDoReassign(saleId, inventoryId, also) {
  return apiFetch('POST', 'api/inventory.php', { data: inventoryId
    ? { action: 'reassign', sale_id: saleId, inventory_id: inventoryId, also_match_name: !!also }
    : { action: 'unassign', sale_id: saleId } }).catch((e) => ({ ok: false, error: String(e) }));
}
async function invReassignSubmit(unassign) {
  const sale = invReassign.sale;
  const target = unassign ? null : invReassign.items.find((i) => String(i.id) === invReassign.pick);
  if (!unassign && !target) return;
  const res = await invDoReassign(sale.id, target ? safeInt(target.id) : 0, !$('#inv-reassign-also-wrap').hidden && $('#inv-reassign-also').checked);
  if (!res.ok || !res.data || !res.data.status) { toast(res.error || 'Couldn’t move that sale — site update pending?', false); return; }
  $('#inv-reassign-modal').hidden = true;
  invReassign.at = 0;   // extra names / stock changed
  const after = invReassign.after;
  const prev = safeInt(res.data.previous_inventory_id);
  const done = () => { if (typeof loadInventory === 'function' && invState.items.length) loadInventory(); if (after) after(); };
  done();
  const label = target ? `Counted toward “${String(target.item_name).replace(/\s+/g, ' ')}”` : 'Sale uncounted — its stock went back';
  toastAction(label, 'Undo', async () => {
    const u = await invDoReassign(sale.id, prev, false);
    toast(u.ok ? 'Undone' : (u.error || 'Undo failed'), !!u.ok);
    done();
  });
}

function initInventory() {
  buildInvHeader();

  // restock alerts fire even if the user never opens this page — sales deplete
  // stock server-side while they play. Delay the first pass so boot stays snappy.
  // perf 2026-12-14: one shared clock (shared.js bgSweep). Keeps running while the
  // window is hidden — the player is in game, that's when the notice matters — but
  // stands down once a pass finds no inventory (until the Inventory page shows some).
  bgSweep('inventory', invNotifySweep, { first: 20000, every: 10 * 60 * 1000, hidden: true,
    inUse: () => invSweepN !== 0 || invState.items.length > 0 });

  // Typeahead (server-side search, so debounced) + Enter for the impatient
  let invSearchTimer = null;
  $('#inv-search').addEventListener('input', () => {
    clearTimeout(invSearchTimer);
    invSearchTimer = setTimeout(() => { invState.page = 1; loadInventory(); }, 300);
  });
  $('#inv-search').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { clearTimeout(invSearchTimer); invState.page = 1; loadInventory(); }
  });
  $('#inv-filter').addEventListener('change', () => {
    $('#inv-low').hidden = $('#inv-filter').value !== 'low';
    invState.page = 1;
    loadInventory();
  });
  $('#inv-low').addEventListener('change', () => { invState.page = 1; loadInventory(); });
  // pace window / cover days: numbers are already on the rows — repaint, or
  // refetch when the list itself depends on them (Running out / a pace sort)
  invSyncPaceControls();
  const invPaceChanged = () => {
    invSavePace({ days: safeInt($('#inv-pace-days').value), cover: safeInt($('#inv-pace-cover').value) });
    invSyncPaceControls();
    if ($('#inv-filter').value === 'runout' || INV_CLIENT_SORT.has(invState.sortField)) loadInventory();
    else renderInvRows();
  };
  $('#inv-pace-days').addEventListener('change', invPaceChanged);
  $('#inv-pace-cover').addEventListener('change', invPaceChanged);
  $('#inv-scope').addEventListener('change', () => { invState.page = 1; loadInventory(); });
  $('#inv-vendor').addEventListener('change', () => { invState.page = 1; loadInventory(); });
  // paging is local (the whole list is loaded) — no refetch, just repaint
  const invGo = (d) => { invState.page += d; renderInvRows(); $('#inv-body').closest('.table-wrap')?.scrollTo?.(0, 0); window.scrollTo(0, 0); };
  $('#inv-prev').addEventListener('click', () => invGo(-1));
  $('#inv-next').addEventListener('click', () => invGo(1));
  $('#inv-pagesize').addEventListener('change', (e) => {
    try { localStorage.setItem(INV_SIZE_KEY, e.target.value); } catch (_) {}
    invState.page = 1; renderInvRows();
  });
  $('[data-refresh="inventory"]').addEventListener('click', () => loadInventory());
  $('#inv-add-open').addEventListener('click', () => openInvDialog());
  // styled vendor suggestions (own dropdown, not native datalist)
  $('#inv-new-vendor').addEventListener('focus', () => { invSuppressSug = false; invRenderVendorSug(); });
  $('#inv-new-vendor').addEventListener('input', () => { invSuppressSug = false; invRenderVendorSug(); });
  $('#inv-vendor-sug').addEventListener('mouseenter', () => { invSugHover = true; });
  $('#inv-vendor-sug').addEventListener('mouseleave', () => { invSugHover = false; invRenderVendorSug(); });
  $('#inv-new-vendor').addEventListener('blur', () => setTimeout(() => { $('#inv-vendor-sug').hidden = true; }, 150));
  $('#inv-vendor-sug').addEventListener('mousedown', (e) => {
    const opt = e.target.closest('[data-vendor]');
    if (!opt) return;
    e.preventDefault();
    invSuppressSug = true; // stop the mouseleave re-render from reopening the list
    invSugHover = false;
    $('#inv-new-vendor').value = opt.dataset.vendor;
    $('#inv-vendor-sug').hidden = true;
  });
  $('#inv-new-oneoff').addEventListener('change', invDlgSyncOneOff);
  $('#inv-add-cancel').addEventListener('click', () => { $('#inv-add-modal').hidden = true; });
  bindBackdropClose($('#inv-add-modal'), () => { $('#inv-add-modal').hidden = true; });
  // Sales expander: one open at a time, click the count again to close
  $('#inv-sales-close').addEventListener('click', () => { $('#inv-sales-modal').hidden = true; });
  bindBackdropClose($('#inv-sales-modal'), () => { $('#inv-sales-modal').hidden = true; });
  $('#inv-editmode').addEventListener('click', () => invSetEditMode(!invState.editMode));
  $('#inv-body').addEventListener('keydown', (e) => {
    const input = e.target.closest('.inv-quick');
    if (!input) return;
    if (e.key === 'Enter' || e.key === 'ArrowDown') { e.preventDefault(); invQuickMove(input, e.shiftKey && e.key === 'Enter' ? -1 : 1); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); invQuickMove(input, -1); }
    else if (e.key === 'Tab') {
      // Tab only visits the edit boxes — Stocked, Threshold, next row's Stocked… — never the row buttons
      const all = [...document.querySelectorAll('#inv-body .inv-quick')];
      const next = all[all.indexOf(input) + (e.shiftKey ? -1 : 1)];
      if (next) { e.preventDefault(); next.focus(); next.select(); }
    }
    else if (e.key === 'Escape') {
      const item = invCellItem(input);
      if (item) input.value = safeInt(item[input.dataset.qfield]);
      input.blur();
    }
  });
  $('#inv-body').addEventListener('focusout', (e) => { if (e.target.classList.contains('inv-quick')) invQuickSave(e.target); });
  // Notes: hover the icon previews, click opens the dialog
  $('#inv-body').addEventListener('click', (e) => {
    const noteCell = e.target.closest('[data-notes]');
    if (!noteCell) return;
    const item = invState.items[safeInt(noteCell.dataset.notes)];
    if (item) invOpenNoteDialog(item);
  });

  // group-header checkbox selects/deselects everything in that folder
  $('#inv-body').addEventListener('change', (e) => {
    const cb = e.target.closest('[data-grpselect]');
    if (!cb) return;
    invGroupMembers(cb.dataset.grpselect)
      .forEach((i) => { if (cb.checked) invState.checked.add(String(i.id)); else invState.checked.delete(String(i.id)); });
    renderInvRows();
    invSyncSelAll();
  });

  // checkbox selection (bulk actions) — kept separate from the green marking.
  // shift+click extends from the last-toggled checkbox across the visible order.
  $('#inv-body').addEventListener('click', (e) => {
    const cb = e.target.closest('.inv-sel');
    if (!cb) return;
    const iid = cb.dataset.selid;
    if (e.shiftKey && invState.lastSel && invState.lastSel !== iid) {
      const vis = invVisibleIds();
      const a = vis.indexOf(invState.lastSel), b = vis.indexOf(iid);
      if (a >= 0 && b >= 0) {
        const on = cb.checked; // the state this click produced drives the range
        vis.slice(Math.min(a, b), Math.max(a, b) + 1)
          .forEach((id) => { if (on) invState.checked.add(id); else invState.checked.delete(id); });
        renderInvRows();
        invState.lastSel = iid;
        return;
      }
    }
    if (cb.checked) invState.checked.add(iid);
    else invState.checked.delete(iid);
    invState.lastSel = iid;
    invSyncSelAll();
  });
  $('#inv-head').addEventListener('change', (e) => {
    if (!e.target.closest('#inv-selall')) return;
    const vis = invVisibleIds();
    if (e.target.checked) vis.forEach((id) => invState.checked.add(id));
    else vis.forEach((id) => invState.checked.delete(id));
    renderInvRows();
    invSyncSelAll();
  });

  // click a row to mark it — the highlight is state, not hover/focus, so it
  // stays lit while you alt-tab to the game and read your vendor (Veizyr).
  // Clicks on anything interactive (edit cells, buttons, checkbox, folder rows) don't count.
  $('#inv-body').addEventListener('click', (e) => {
    if (invDragSwallowClick) return;   // that click ended a drag
    if (e.target.closest('button, a, input, [data-edit], [data-sales], [data-invalert], [data-invtaghover], [data-invvar], .inv-sel-cell, .stk-group')) return;
    const tr = e.target.closest('tr[data-iid]');
    if (!tr) return;
    const iid = tr.dataset.iid;
    if (invState.selected.has(iid)) invState.selected.delete(iid);
    else invState.selected.add(iid);
    tr.classList.toggle('inv-picked'); // in place — no re-render, keeps scroll
  });
  $('#inv-note-save').addEventListener('click', () => invSaveNoteDialog());
  $('#inv-note-cancel').addEventListener('click', () => { $('#inv-note-modal').hidden = true; });
  wireRichToolbar($('#inv-note-modal'));
  bindBackdropClose($('#inv-note-modal'), () => { $('#inv-note-modal').hidden = true; });

  $('#inv-body').addEventListener('click', async (e) => {
    const cell = e.target.closest('[data-sales]');
    if (!cell) return;
    const item = invCellItem(cell);   // the item (its variants' sales too) or one variant
    if (!item) return;
    $('#inv-sales-title').textContent = `Sales — ${item.item_name}`;
    invState.salesItem = item;   // the dialog's "Tell regulars" button (sales-regulars.js) works on it
    $('#inv-sales-modal').hidden = false;
    const renderSales = async () => {
      $('#inv-sales-body').innerHTML = 'Loading…';
      let rows = [];
      try {
        const res = await api().inventory_sales(item.id);
        rows = (res.ok && res.data && res.data.results) || [];
      } catch (_) { /* renders the empty message */ }
      // a bucket's list says which actual names sold
      const named = invIsBucket(item) || invHasVars(item);   // which variant sold, too
      invState.salesRows = rows;
      $('#inv-sales-body').innerHTML = rows.length
        ? `<table class="inv-sales-table"><thead><tr>
             <th>When</th>${named ? '<th>Sold as</th>' : ''}<th>Buyer</th><th>Vendor</th><th class="col-num">Amount</th><th></th>
           </tr></thead><tbody>${rows.map((s, i) => `<tr>
             <td>${fmtAgoTip(s.sale_timestamp)}</td>
             ${named ? `<td class="inv-sold-as">${escapeHtml(String(s.item || '').replace(/\s+/g, ' '))}</td>` : ''}
             <td>${escapeHtml(s.buyer || '')}</td>
             <td>${escapeHtml(s.vendor || '')}</td>
             <td class="col-num sale-amount">${fmtNum(s.sale_amount)} cr</td>
             <td class="col-actions"><button type="button" class="btn btn-icon" data-invsalemv="${i}" title="Count this sale toward another item, or uncount it"><i class="fa-solid fa-right-left"></i></button></td>
           </tr>`).join('')}</tbody></table>`
        : '<div class="empty-state is-compact">No matched sales for this item yet.</div>';
      $('#inv-sales-body').onclick = (ev) => {
        const b = ev.target.closest('[data-invsalemv]');
        const s = b && invState.salesRows[Number(b.dataset.invsalemv)];
        if (!s) return;
        invOpenReassign({ ...s, counted_by: s.counted_by || item.id }, renderSales);
      };
    };
    // History tab (invlog.js) when Settings has inventory activity on
    if (typeof invLogSalesTabs === 'function') invLogSalesTabs(item, renderSales);
    renderSales();
  });

  // folders: create, collapse, rename, delete, drag rows in
  $('#inv-newgroup').addEventListener('click', () => invNewGroup(null));
  $('#inv-tagbar').addEventListener('click', (e) => {
    const pen = e.target.closest('[data-invtagedit]');
    if (pen) { invOpenTagDialog(pen.dataset.invtagedit); return; }
    const tag = e.target.closest('[data-invtag]');
    if (!tag) return;
    invState.tagFilter = invState.tagFilter === tag.dataset.invtag ? null : tag.dataset.invtag;
    renderInvRows();
  });
  // tag rename / remove-everywhere dialog (opened from a chip's pencil)
  $('#inv-tag-rename').addEventListener('click', () => invApplyTagEdit(false));
  $('#inv-tag-remove').addEventListener('click', () => invApplyTagEdit(true));
  $('#inv-tag-cancel').addEventListener('click', () => { $('#inv-tag-modal').hidden = true; invState.tagEdit = null; });
  $('#inv-tag-name').addEventListener('keydown', (e) => { if (e.key === 'Enter') invApplyTagEdit(false); });
  bindBackdropClose($('#inv-tag-modal'), () => { $('#inv-tag-modal').hidden = true; invState.tagEdit = null; });

  // tag indicator popover — identical to stockpile's (same popover element +
  // hide timers); chips filter this list
  $('#inv-body').addEventListener('mouseover', (e) => {
    const tag = e.target.closest('[data-invtaghover]');
    if (!tag) return;
    const item = invState.items[safeInt(tag.dataset.invtaghover)];
    if (!item) return;
    clearTimeout(stkPopHide);
    const pop = $('#stk-schem-pop');
    pop.innerHTML = `<div class="fac-tagbar" style="margin:0">${invTags(item).map((t) =>
      `<span class="fac-tag${invState.tagFilter === t ? ' active' : ''}" data-invtag="${escapeHtml(t)}">${escapeHtml(t)}</span>`).join('')}</div>`;
    const r = tag.getBoundingClientRect();
    pop.hidden = false;
    pop.style.left = `${Math.max(8, Math.min(r.left, window.innerWidth - 328))}px`;
    pop.style.top = r.bottom + pop.offsetHeight + 8 < window.innerHeight
      ? `${r.bottom + 4}px` : `${r.top - pop.offsetHeight - 4}px`;
  });
  $('#inv-body').addEventListener('mouseout', (e) => {
    if (e.target.closest('[data-invtaghover]')) stkScheduleSchemPopHide();
  });
  $('#stk-schem-pop').addEventListener('click', (e) => {
    const t = e.target.closest('[data-invtag]');
    if (!t) return;
    $('#stk-schem-pop').hidden = true;
    invState.tagFilter = invState.tagFilter === t.dataset.invtag ? null : t.dataset.invtag;
    renderInvRows();
  });
  // folder headers: collapse / rename / delete / drag-reorder — the ONE shared
  // wiring every page uses (grpWireGroups in shared.js); inventory defined the
  // behavior, shared.js now owns it
  grpWireGroups('#inv-body', {
    groups: () => invState.groups,
    collapsed: () => invState.grpCollapsed,
    render: renderInvRows,
    onDelete: (key) => {
      const gid = safeInt(key);
      grpApi({ action: 'remove', id: gid }).then((res) => {
        if (!res.ok) return;
        // its items and subfolders move up to its parent (top level: items unfiled)
        const up = (invState.groups.find((g) => g.id === gid) || {}).parent_id || null;
        invState.groups = invState.groups.filter((g) => g.id !== gid);
        invState.groups.forEach((g) => { if (Number(g.parent_id) === gid) g.parent_id = up; });
        invState.items.forEach((i) => { if (Number(i.group_id) === gid) i.group_id = up; });
        renderInvRows();
      });
    },
    onSubgroup: (key) => invNewGroup(key),
    // drop a folder into another (or beside one at another level)
    onNest: async (key, parentKey) => {
      const g = invState.groups.find((x) => String(x.id) === String(key));
      if (!g || String(key) === String(parentKey)) return false;
      if (parentKey && grpSubtree(invState.groups, key).has(String(parentKey))) { toast('A folder can’t go inside its own subfolder', false); return false; }
      if ((parentKey ? grpLevel(invState.groups, parentKey) : 0) + grpHeight(invState.groups, key) > GRP_MAX_DEPTH) {
        toast(`Folders go ${GRP_MAX_DEPTH} levels deep at most`, false);
        return false;
      }
      const res = await grpApi({ action: 'move', id: safeInt(key), parent_id: parentKey ? safeInt(parentKey) : null });
      if (!res.ok) { toast(res.error || 'Could not move the folder — site update pending?', false); return false; }
      g.parent_id = parentKey ? safeInt(parentKey) : null;
      if (parentKey) invState.grpCollapsed.delete(String(parentKey));
      return true;
    },
  });
  // drag a row onto a folder (its header or any row in it) to file it — if the dragged
  // row is CHECKED, the whole checked selection files together (Veizyr, Danvar).
  // Pointer events, not HTML5 drag-and-drop: native DnD in the app's WebKit view is
  // laggy and never scrolls the list, so a folder off-screen was unreachable. Here a
  // light ghost follows the cursor (transform only, once per frame), the target
  // folder's header lights up, and the list scrolls when you hold near its edge.
  let invDrag = null;   // { el, item, x, y, started, multi, ghost, target, px, py, raf, scroller }
  let invDragSwallowClick = false;
  const INV_DRAG_START = 6, INV_EDGE = 60, INV_SCROLL_MAX = 22;
  const invScroller = (el) => {
    for (let p = el.parentElement; p && p !== document.body; p = p.parentElement) {
      const oy = getComputedStyle(p).overflowY;
      if ((oy === 'auto' || oy === 'scroll') && p.scrollHeight > p.clientHeight) return p;
    }
    return document.scrollingElement;
  };
  const invSetDrop = (key) => {
    if (invDrag.target === key) return;
    invDrag.target = key;
    const was = $('#inv-body').querySelector('tr.inv-drop-target');
    if (was) was.classList.remove('inv-drop-target');
    const hd = key ? $('#inv-body').querySelector(`tr.stk-group[data-grpkey="${key}"]`) : null;
    if (hd) hd.classList.add('inv-drop-target');
  };
  const invDragFrame = () => {
    const d = invDrag;
    if (!d || !d.started) return;
    d.ghost.style.transform = `translate(${d.px + 14}px, ${d.py + 10}px)`;
    // target under the cursor (the ghost has pointer-events: none)
    const under = document.elementFromPoint(d.px, d.py);
    const tr = under && under.closest('#inv-body tr[data-grpkey], #inv-body tr[data-gkey]');
    const key = tr ? (tr.dataset.grpkey || tr.dataset.gkey) : null;
    invSetDrop(key && key !== 'soldout' ? key : null);   // Sold out isn't a folder
    d.ghost.classList.toggle('inv-pdrag-none', !d.target);
    // edge auto-scroll, faster the closer to the edge
    const sc = d.scroller;
    const r = sc === document.scrollingElement ? { top: 0, bottom: window.innerHeight } : sc.getBoundingClientRect();
    let dy = 0;
    if (d.py < r.top + INV_EDGE) dy = -Math.ceil(INV_SCROLL_MAX * (1 - Math.max(0, d.py - r.top) / INV_EDGE));
    else if (d.py > r.bottom - INV_EDGE) dy = Math.ceil(INV_SCROLL_MAX * (1 - Math.max(0, r.bottom - d.py) / INV_EDGE));
    if (dy) sc.scrollTop += dy;
    d.raf = dy ? requestAnimationFrame(invDragFrame) : 0;   // keep scrolling while held at the edge
  };
  const invDragEnd = async (commit) => {
    const d = invDrag;
    invDrag = null;
    document.removeEventListener('pointermove', invDragMove);
    document.removeEventListener('pointerup', invDragUp);
    document.removeEventListener('pointercancel', invDragCancel);
    document.removeEventListener('keydown', invDragKey, true);
    if (!d || !d.started) return;
    if (d.raf) cancelAnimationFrame(d.raf);
    d.ghost.remove();
    document.body.classList.remove('inv-pdragging');
    $('#inv-body').querySelectorAll('.inv-dragging, .inv-drop-target').forEach((r) => r.classList.remove('inv-dragging', 'inv-drop-target'));
    invDragSwallowClick = true;   // the pointerup's click must not toggle the row highlight
    setTimeout(() => { invDragSwallowClick = false; }, 0);
    if (!commit || !d.target) return;
    const gid = d.target === 'un' ? null : safeInt(d.target);
    const ids = d.multi ? [...invState.checked] : [String(d.item.id)];
    const n = await invFileItems(ids, gid);
    const name = d.target === 'un' ? 'Unfiled' : ((invState.groups.find((g) => String(g.id) === d.target) || {}).name || 'the folder');
    if (n) toast(n > 1 ? `Filed ${n} items in ${name}` : `Filed in ${name}`);
  };
  function invDragMove(e) {
    const d = invDrag;
    if (!d) return;
    d.px = e.clientX; d.py = e.clientY;
    if (!d.started) {
      if (Math.abs(d.px - d.x) + Math.abs(d.py - d.y) < INV_DRAG_START) return;
      d.started = true;
      d.multi = invState.checked.has(String(d.item.id)) && invState.checked.size > 1;
      const n = d.multi ? invState.checked.size : 1;
      d.ghost = document.createElement('div');
      d.ghost.className = 'inv-pdrag-ghost';
      d.ghost.innerHTML = `<i class="fa-solid fa-folder-open"></i> ${n > 1 ? `${n} items` : escapeHtml(d.item.item_name || 'item')}`;
      document.body.appendChild(d.ghost);
      document.body.classList.add('inv-pdragging');
      try { window.getSelection().removeAllRanges(); } catch (_) { /* nothing selected */ }
      if (d.multi) $('#inv-body').querySelectorAll('tr[data-iid]').forEach((r) => { if (invState.checked.has(r.dataset.iid)) r.classList.add('inv-dragging'); });
      else d.el.classList.add('inv-dragging');
      d.scroller = invScroller($('#inv-body'));
    }
    e.preventDefault();
    if (!d.raf) d.raf = requestAnimationFrame(() => { d.raf = 0; invDragFrame(); });
  }
  function invDragUp() { invDragEnd(true); }
  function invDragCancel() { invDragEnd(false); }
  function invDragKey(e) { if (e.key === 'Escape' && invDrag && invDrag.started) { e.preventDefault(); e.stopPropagation(); invDragEnd(false); } }
  $('#inv-body').addEventListener('pointerdown', (e) => {
    if (e.button !== 0 || !invState.groups.length || invDrag) return;
    const el = e.target.closest('tr[data-iid]');
    if (!el || el.classList.contains('inv-var-row')) return;   // variants file with their item
    // interactive bits keep their jobs (checkbox, edit cells, buttons, notes …)
    if (e.target.closest('button, a, input, select, textarea, [contenteditable], [data-edit], [data-sales], [data-invalert], [data-invtaghover], [data-invvar], .inv-sel-cell')) return;
    const item = invState.items[safeInt(el.dataset.idx)];
    if (!item) return;
    invDrag = { el, item, x: e.clientX, y: e.clientY, px: e.clientX, py: e.clientY, started: false, target: null, raf: 0 };
    document.addEventListener('pointermove', invDragMove);
    document.addEventListener('pointerup', invDragUp);
    document.addEventListener('pointercancel', invDragCancel);
    document.addEventListener('keydown', invDragKey, true);
  });

  // Mass edit — whichever fields are filled apply to every checked row;
  // blank means "keep". Covers restock-to-X, threshold sweeps, and vendor
  // renames (Veizyr) in one bar.
  $('#inv-bulk-apply').addEventListener('click', async () => {
    const ids = [...invState.checked];
    if (!ids.length) return;
    const set = {};
    if ($('#inv-bulk-stocked').value.trim() !== '') set.stocked = safeInt($('#inv-bulk-stocked').value);
    if ($('#inv-bulk-threshold').value.trim() !== '') set.threshold = safeInt($('#inv-bulk-threshold').value);
    if ($('#inv-bulk-vendor').value.trim() !== '') set.vendor = $('#inv-bulk-vendor').value.trim();
    const addTags = $('#inv-bulk-tags').value.trim();
    const groupTo = $('#inv-bulk-group').value;   // '' = keep, 'un' = Unfiled, else a folder id
    if (!Object.keys(set).length && !addTags && !groupTo) { toast('Fill in Stocked, Threshold, Vendor, a group and/or tags first', false); return; }
    let changed = 0;
    if (Object.keys(set).length) {
      const res = await apiFetch('PUT', 'api/inventory.php',
        { data: { bulk_set: set, ids: ids.map((i) => safeInt(i)) } });
      if (!res.ok) { toast(res.error || 'Bulk edit failed — site update pending?', false); return; }
      changed = safeInt(res.data && res.data.changed);
    }
    if (addTags) {
      // tags MERGE per item (existing kept), so this is one PUT per row
      const rows = invState.items.filter((i) => invState.checked.has(String(i.id)));
      const results = await Promise.all(rows.map((i) => {
        i.tags = mergeTags(i.tags, addTags);
        return apiFetch('PUT', 'api/inventory.php',
          { data: { inventory_id: safeInt(i.id), tags: i.tags } }).catch((e) => ({ ok: false, error: String(e) }));
      }));
      const failed = results.filter((r) => !r.ok).length;
      if (failed) { toast(`${failed} tag update${failed > 1 ? 's' : ''} failed — site update pending?`, false); return; }
      changed = Math.max(changed, rows.length);
    }
    if (groupTo) changed = Math.max(changed, await invFileItems(ids, groupTo === 'un' ? null : safeInt(groupTo)));
    toast(`Updated ${fmtNum(changed)} item${changed === 1 ? '' : 's'}`);
    invState.checked.clear(); // the job's done — the bar folds away
    ['#inv-bulk-stocked', '#inv-bulk-threshold', '#inv-bulk-vendor', '#inv-bulk-tags', '#inv-bulk-group'].forEach((s) => { $(s).value = ''; });
    loadInventory();
  });
  // Restock to suggested: each checked row's Stocked goes up by its own
  // Suggest number (so one PUT per row — bulk_set takes a single value)
  $('#inv-bulk-suggest').addEventListener('click', async () => {
    const pace = invPace();
    // an item with variants restocks each variant by its own suggestion
    const rows = invLeaves(invState.items.filter((i) => invState.checked.has(String(i.id)))).filter((i) => invSuggest(i, pace) > 0);
    if (!rows.length) { toast(`The selected items already cover ${pace.cover} days`, false); return; }
    const results = await Promise.all(rows.map((i) =>
      apiFetch('PUT', 'api/inventory.php', { data: { inventory_id: safeInt(i.id), stocked: safeInt(i.stocked) + invSuggest(i, pace) } })
        .catch((e) => ({ ok: false, error: String(e) }))));
    const failed = results.filter((r) => !r.ok).length;
    const n = rows.length - failed;
    toast(failed ? `${failed} of ${rows.length} couldn't be restocked` : `Restocked ${fmtNum(n)} item${n === 1 ? '' : 's'} to cover ${pace.cover} days`, !failed);
    invState.checked.clear();
    loadInventory();
  });
  // bulk Delete: confirm, then remove the selected items from inventory
  $('#inv-bulk-delete').addEventListener('click', async () => {
    const ids = [...invState.checked].map(String);
    if (!ids.length) return;
    const n = ids.length;
    const ok = await confirmDialog({
      title: `Delete ${n} item${n === 1 ? '' : 's'}?`,
      message: `${n === 1 ? 'This item' : 'These items'} will be removed from your inventory. This can't be undone.`,
      confirmLabel: 'Delete',
    });
    if (!ok) return;
    const rows = invState.items.filter((i) => ids.includes(String(i.id)));
    let failed = 0;
    for (const i of rows) {
      let r; try { r = await api().remove_inventory_item(i.id); } catch (e) { r = { ok: false }; }
      if (!r.ok) failed++;
    }
    invState.checked.clear();
    toast(failed ? `${failed} couldn't be deleted` : `Deleted ${n} item${n === 1 ? '' : 's'}`);
    loadInventory();
  });

  $('#inv-sel-clear').addEventListener('click', () => {
    invState.checked.clear();
    renderInvRows();
    invSyncSelAll();
  });
  ['#inv-bulk-stocked', '#inv-bulk-threshold', '#inv-bulk-vendor', '#inv-bulk-tags'].forEach((s) =>
    $(s).addEventListener('keydown', (e) => { if (e.key === 'Enter') $('#inv-bulk-apply').click(); }));

  $('#inv-add').addEventListener('click', addInvItem);
  // Match + Extra names + preview
  $('#inv-new-match').addEventListener('click', (e) => {
    const b = e.target.closest('[data-invmatch]');
    if (!b) return;
    invDlgSetMatch(b.dataset.invmatch);
    invDlgPreview();
  });
  ['#inv-new-name', '#inv-new-vendor'].forEach((sel) => $(sel).addEventListener('input', () => invDlgPreview()));
  $('#inv-new-name').addEventListener('input', () => invPriceHint());
  const invAddExtra = () => {
    const v = $('#inv-extra-input').value.replace(/\s+/g, ' ').trim();
    if (!v) return;
    if (!invState.dlg.extra.some((x) => invNormName(x) === invNormName(v))) invState.dlg.extra.push(v);
    $('#inv-extra-input').value = '';
    invDlgRenderExtra(); invDlgPreview();
  };
  $('#inv-extra-addbtn').addEventListener('click', invAddExtra);
  $('#inv-extra-input').addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); e.stopPropagation(); invAddExtra(); } });
  $('#inv-extra-chips').addEventListener('click', (e) => {
    const x = e.target.closest('[data-invextrarm]');
    if (!x) return;
    invState.dlg.extra.splice(Number(x.dataset.invextrarm), 1);
    invDlgRenderExtra(); invDlgRenderVars(); invDlgPreview();
  });
  // Variants: add / edit / remove rows, turn extra names into variants, hand the
  // unassigned stock to the first variant
  $('#inv-var-add').addEventListener('click', () => {
    invDlgAddVar();
    invDlgRenderVars();
    const last = [...document.querySelectorAll('#inv-var-list [data-vf="item_name"]')].pop();
    if (last) { last.focus(); last.setSelectionRange(last.value.length, last.value.length); }
  });
  $('#inv-var-fromextra').addEventListener('click', () => {
    invState.dlg.extra.forEach((x) => {
      if (!invState.dlg.vars.some((v) => invNormName(v.item_name) === invNormName(x))) invDlgAddVar(x);
    });
    invState.dlg.extra = [];
    invDlgRenderExtra(); invDlgRenderVars(); invDlgPreview();
  });
  $('#inv-var-list').addEventListener('input', (e) => {
    const el = e.target.closest('[data-vf]');
    const v = el && invState.dlg.vars[safeInt(el.dataset.vrow)];
    if (!v) return;
    v[el.dataset.vf] = el.dataset.vf === 'item_name' ? el.value : safeInt(el.value);
    if (safeInt(el.dataset.vrow) === 0) invDlgSyncOwn();   // the hint names the first variant
  });
  $('#inv-var-list').addEventListener('click', (e) => {
    const x = e.target.closest('[data-vrm]');
    if (!x) return;
    invState.dlg.vars.splice(safeInt(x.dataset.vrm), 1);
    invDlgRenderVars();
  });
  $('#inv-new-stocked').addEventListener('input', invDlgSyncOwn);
  $('#inv-own-hint').addEventListener('click', (e) => {
    if (!e.target.closest('#inv-own-give')) return;
    e.preventDefault();
    const first = invState.dlg.vars[0];
    if (!first) return;
    first.stocked = safeInt(first.stocked) + safeInt($('#inv-new-stocked').value);
    $('#inv-new-stocked').value = '0';
    invDlgRenderVars();
  });
  // Count toward…
  $('#inv-reassign-q').addEventListener('input', () => invRenderReassignList());
  $('#inv-reassign-list').addEventListener('click', (e) => {
    const o = e.target.closest('[data-rid]');
    if (!o) return;
    invReassign.pick = o.dataset.rid;
    document.querySelectorAll('#inv-reassign-list .inv-reassign-opt').forEach((b) => b.classList.toggle('active', b === o));
    invSyncReassignAlso();
  });
  $('#inv-reassign-list').addEventListener('dblclick', (e) => {
    if (e.target.closest('[data-rid]') && !$('#inv-reassign-ok').disabled) invReassignSubmit(false);
  });
  $('#inv-reassign-ok').addEventListener('click', () => invReassignSubmit(false));
  $('#inv-reassign-un').addEventListener('click', () => invReassignSubmit(true));
  $('#inv-reassign-cancel').addEventListener('click', () => { $('#inv-reassign-modal').hidden = true; });
  bindBackdropClose($('#inv-reassign-modal'), () => { $('#inv-reassign-modal').hidden = true; });
  // Enter anywhere in the dialog submits
  $('#inv-add-modal').addEventListener('keydown', (e) => { if (e.key === 'Enter') addInvItem(); });

  // Server-side sort
  $('#inv-head').addEventListener('click', (e) => {
    const th = e.target.closest('[data-sort]');
    if (!th) return;
    const field = th.dataset.sort;
    if (invState.sortField === field) {
      invState.sortOrder = invState.sortOrder === 'DESC' ? 'ASC' : 'DESC';
    } else {
      invState.sortField = field;
      invState.sortOrder = field === 'item_name' || field === 'vendor' || field === 'days_left' ? 'ASC' : 'DESC';
    }
    invState.page = 1;
    loadInventory();
  });

  // page-head "Email all" checkbox: restock emails for EVERY tracked item
  $('#inv-alert-all').addEventListener('change', () => {
    const turnOn = $('#inv-alert-all').checked;
    apiFetch('PUT', 'api/inventory.php', { data: { notify_email_all: turnOn ? 1 : 0 } }).then((res) => {
      if (!res.ok) { toast(res.error || 'Could not update — site update pending?', false); invSyncAllToggle(); return; }
      invState.items.forEach((i) => { i.notify_email = turnOn ? 1 : 0; });
      invSyncAllToggle();
      renderInvRows();
      toast(turnOn ? `Restock emails ON for all ${fmtNum(safeInt(res.data?.changed))} tracked items`
                   : 'Restock emails off for all items');
    }).catch((err) => { toast(String(err), false); invSyncAllToggle(); });
  });

  // Inline edits + two-step delete (arm, then confirm within 2.5s)
  $('#inv-body').addEventListener('click', (e) => {
    const alertBtn = e.target.closest('[data-invalert]');
    if (alertBtn) {
      const item = invCellItem(alertBtn);   // an item (its variants follow) or one variant
      if (!item) return;
      item.notify_email = Number(item.notify_email) ? 0 : 1; // optimistic
      if (invHasVars(item)) item.variants.forEach((v) => { v.notify_email = item.notify_email; });
      invSyncAllToggle(); // the Email-all checkbox may flip state
      renderInvRows();
      apiFetch('PUT', 'api/inventory.php', {
        data: { inventory_id: safeInt(item.id), notify_email: item.notify_email },
      }).then((res) => {
        if (!res.ok) toast(res.error || 'Could not save the alert toggle — site update pending?', false);
        else toast(item.notify_email
          ? `Restock emails ON — ${item.item_name}`
          : `Restock emails off — ${item.item_name}`);
      }).catch((err) => toast(String(err), false));
      return;
    }
    const oneOff = e.target.closest('[data-ioneoff]');
    if (oneOff) {
      const item = invState.items[safeInt(oneOff.dataset.ioneoff)];
      if (!item) return;
      const on = Number(item.one_off) ? 0 : 1;
      apiFetch('PUT', 'api/inventory.php', {
        data: { inventory_id: safeInt(item.id), one_off: on },
      }).then((res) => {
        if (!res.ok) { toast(res.error || 'Could not save — site update pending?', false); return; }
        toast(on
          ? `${item.item_name} marked one-off — find it under the One-offs filter`
          : `${item.item_name} is back in the list`);
        loadInventory(); // it just left (or rejoined) the current view
      }).catch((err) => toast(String(err), false));
      return;
    }
    const varToggle = e.target.closest('[data-invvar]');
    if (varToggle) { const it = invState.items[safeInt(varToggle.dataset.invvar)]; if (it) invToggleVars(it.id); return; }
    const editRow = e.target.closest('[data-iedit]');
    if (editRow) { openInvDialog(invState.items[safeInt(editRow.dataset.iedit)]); return; }
    const cloneRow = e.target.closest('[data-iclone]');
    if (cloneRow) { openInvDialog(invState.items[safeInt(cloneRow.dataset.iclone)], true); return; }
    const editCell = e.target.closest('[data-edit]');
    if (editCell) { openInvEditor(editCell); return; }
    const removeCell = e.target.closest('[data-iremove]');
    if (removeCell && confirmArm(removeCell)) removeInvItem(safeInt(removeCell.dataset.iremove));
  });
}
