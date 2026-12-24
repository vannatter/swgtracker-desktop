/* Stockpile page — mirrors src/gui/stockpile_tab.py.
   Pulls the full stockpile from the server once, then filters/sorts locally.
   Stock edits and removals push to the server immediately.

   Folders/buckets: server-persisted groups (synced with the website). Buckets are
   opt-in — with none, the grid is a flat list exactly as before. Create one and the
   grid splits into collapsible sections; multi-select (checkboxes) + drag a selection
   onto a section header to file it. bucket_id null = the "Unfiled" section. */

const STK_COLUMNS = [
  ['Name', 'name', 'col-name'],
  ['Type', 'type_name', 'col-text'],
  ['Score', 'score', 'stat'],
  ['OQ', 'oq', 'stat'], ['CR', 'cr', 'stat'], ['CD', 'cd', 'stat'],
  ['DR', 'dr', 'stat'], ['HR', 'hr', 'stat'], ['MA', 'ma', 'stat'],
  ['SR', 'sr', 'stat'], ['UT', 'ut', 'stat'], ['FL', 'fl', 'stat'],
  ['PE', 'pe', 'stat'],
  ['Amount', 'stock', 'stat', 'Click a value to edit — supports shorthand like 300k / 4.5m'],
  ['My CPU', 'my_cpu', 'stat', 'Your cost per unit — what you paid. Harvested stock picks up its upkeep cost when you empty a hopper (Harvesters › Costs). Click to edit; the Lab, run costs and profit use this.'],
  ['Schem', 'schem_count', 'stat', 'How many of your crafting-list schematics use this resource — hover a count for the names'],
  ['Added', 'date_added', 'col-text', 'When you stockpiled it — click the header to sort newest first'],
];
const STK_NUMERIC = new Set([...STAT_FIELDS, 'stock', 'score', 'my_cpu', 'schem_count']);

// resourceIds: resource ids currently stocked — drives the ✓ marks in other grids
const stkState = {
  items: [], sortField: 'name', sortOrder: 'ASC', resourceIds: new Set(),
  buckets: [],           // [{id, name, sort_order}] — item counts derived locally
  collapsed: new Set(),  // group keys collapsed: 'unfiled' or String(bucketId)
  selection: new Set(),  // selected stockpile_ids (strings)
  lastSid: null,         // anchor row for shift-range select
  tagFilter: null,       // active tag-cloud filter (session-only)
  noteFor: null,         // stockpile_id open in the notes/tags dialog
  treeOrder: null,       // type_code -> taxonomy position (stkLoadTreeOrder)
  typeSort: 'tree',      // 'tree' (taxonomy groups) | 'alpha' — sticky via config stk_typesort
  mySchems: null,        // the user's My Schematics list (lazy-loaded once, for the Schem counts)
  _mySchemsPromise: null,
};

const stkTags = (item) => String(item.tags || '').split(',').map((t) => t.trim()).filter(Boolean);

// type_code -> position in the resource tree's depth-first order, so sorting
// by Type clusters taxonomy groups (irons together, meats together) instead of
// scattering them alphabetically — same ordering the Resources page uses
async function stkLoadTreeOrder() {
  if (stkState.treeOrder) return;
  try {
    const res = await getCategories(); // shared copy (shared.js)
    const flat = (res.ok && res.data && res.data.resource_tree_flat) || [];
    if (flat.length) {
      const m = {};
      const paths = {}; // type_code -> its ancestors' names, for the Summary's class/type rollups
      flat.forEach((t, i) => {
        m[t.code] = i;
        paths[t.code] = [1, 2, 3, 4, 5, 6].map((n) => t[`level${n}_description`]).filter(Boolean);
      });
      stkState.treeOrder = m;
      stkState.treePath = paths;
      if (stkState.sortField === 'type_name') renderStockpile();
      else if (typeof renderStkSummary === 'function') renderStkSummary();
    }
  } catch (_) { /* alphabetical fallback offline */ }
}

const stkHasBuckets = () => stkState.buckets.length > 0;
const UNFILED = 'unfiled';

// total column count so group headers can colspan across the grid
function stkColCount() {
  // [select?] + data columns + [for sale] + [notes] + [remove]
  return (stkHasBuckets() ? 1 : 0) + STK_COLUMNS.length + 3;
}

function buildStkHeader() {
  const sel = stkHasBuckets()
    ? '<th class="stk-sel-cell" title="Select all shown"><input type="checkbox" class="stk-selall"></th>'
    : '';
  $('#stk-head').innerHTML = sel + sortableHeaderHtml(
    STK_COLUMNS, stkState.sortField, stkState.sortOrder)
    + '<th class="pin-cell"></th><th class="pin-cell"></th><th class="pin-cell"></th>'; // for sale + notes + remove
  // Type column carries its sort-mode toggle (like the planet filter icon):
  // taxonomy groups vs plain A-Z
  const typeTh = $('#stk-head th[data-sort="type_name"]');
  if (typeTh) {
    const tree = stkState.typeSort === 'tree';
    typeTh.insertAdjacentHTML('beforeend',
      ` <i class="fa-solid ${tree ? 'fa-folder-tree' : 'fa-arrow-down-a-z'} stk-typesort-ico${tree ? ' active' : ''}"
          data-stktypesort title="Type order: ${tree ? 'taxonomy groups — click for A-Z' : 'A-Z — click for taxonomy groups'}"></i>`);
  }
}

function stkRowHtml(item, idx) {
  const cells = STK_COLUMNS.map(([, field]) => {
    if (field === 'name') {
      const tagged = stkTags(item).length > 0;
      // fixed-width leading slot: names line up whether or not the row is tagged
      return `<td class="col-name res-name"><span class="stk-tagslot">${tagged
        ? `<i class="fa-solid fa-tag stk-tagind" data-taghover="${idx}"></i>` : ''}</span>${escapeHtml(item.name || '')}</td>`;
    }
    if (field === 'schem_count') {
      const n = safeInt(item.schem_count);
      return `<td class="stat ${n ? 'stk-schem-count' : 'stat_off'}"${n ? ` data-schemhover="${idx}"` : ''}>${n || '—'}</td>`;
    }
    if (field === 'type_name') return `<td class="col-text res-type">${escapeHtml(item.type_name || '')}</td>`;
    if (field === 'stock') return `<td class="stat stk-stock" data-stock="${idx}">${fmtNum(item.stock)}</td>`;
    if (field === 'date_added') return `<td class="col-text">${fmtAgoTip(item.date_added)}</td>`;
    if (field === 'my_cpu') {
      const has = item.my_cpu !== null && item.my_cpu !== undefined && item.my_cpu !== '';
      if (has) return `<td class="stat stk-stock" data-mycpu="${idx}" title="Your cost per unit — what you paid. Harvested stock picks up its upkeep cost when you empty a hopper (Harvesters › Costs)">${Number(item.my_cpu)}</td>`;
      const e = stkEcpu(item);
      return `<td class="stat stk-stock" data-mycpu="${idx}" title="${e ? `Not set — the site's eCPU for this resource is ${e} cr, which the Lab uses until you set yours. Click to set what you paid` : 'Your cost per unit — what you paid. Harvested stock picks up its upkeep cost when you empty a hopper (Harvesters › Costs)'}">${stkMyCpuEmpty(item)}</td>`;
    }
    if (field === 'score') {
      const v = safeInt(item.score); // 0–100, already a percent
      return `<td class="stat ${qualityClass(v)}">${v}</td>`;
    }
    return statCell(item[field], item[`${field}_max`]);
  }).join('');

  const buckets = stkHasBuckets();
  const sid = String(item.stockpile_id);
  const selected = stkState.selection.has(sid);
  const selCell = buckets
    ? `<td class="stk-sel-cell"><input type="checkbox" class="stk-sel" data-sid="${sid}"${selected ? ' checked' : ''}></td>`
    : '';
  const group = item.bucket_id != null ? String(item.bucket_id) : UNFILED;
  const notePreview = labNotesText(item.notes);   // rich notes -> plain text for the tooltip
  const hasNotes = !!notePreview;
  // hover previews the note text; clicking opens the notes/tags dialog
  const noteCell = `<td class="pin-cell note-cell" data-notes="${idx}" title="${hasNotes ? escapeHtml(notePreview) : 'Add notes / tags'}"><i class="fa-${hasNotes ? 'solid' : 'regular'} fa-note-sticky${hasNotes ? ' has-notes' : ''}"></i></td>`;
  return `<tr data-idx="${idx}" data-sid="${sid}"${buckets ? ` data-group="${group}" draggable="true"` : ''} class="stk-row${selected ? ' stk-selected' : ''}">
    ${selCell}${cells}
    ${typeof tbStkCellHtml === 'function' ? tbStkCellHtml(item, idx) : '<td class="pin-cell"></td>'}
    ${noteCell}
    <td class="pin-cell" data-remove="${idx}" title="Remove from stockpile"><i class="fa-solid fa-trash-can"></i></td>
  </tr>`;
}

const stkRowsHtml = (item, idx) => stkRowHtml(item, idx);

// the user's crafting-list schematics (loaded once) so the detail panel can show
// which of THEIR schematics a resource is assigned to
async function stkGetMySchems() {
  if (stkState.mySchems) return stkState.mySchems;
  if (!stkState._mySchemsPromise) {
    stkState._mySchemsPromise = (async () => {
      const all = [];
      let page = 1;
      while (true) {
        let res;
        try { res = await api().get_my_schematics({ page, perpage: 200 }); }
        catch (_) { break; }
        if (!res.ok || !res.data) break;
        const rows = res.data.results || [];
        all.push(...rows);
        if (rows.length < 200) break;
        page++;
      }
      stkState.mySchems = all;
      return all;
    })();
  }
  return stkState._mySchemsPromise;
}

// show the user's schematics where this resource is the assigned pick for an ingredient
// per-row "how many of my schematics use this" — computed once the My
// Schematics list is in, then rendered as a sortable column with hover names
function stkApplySchemCounts() {
  const mine = stkState.mySchems || [];
  for (const item of stkState.items) {
    const using = mine.filter((s) => (s.resources || []).some((r) =>
      (r.resource && String(r.resource.id) === String(item.id))
      || (r.resource_name && r.resource_name === item.name)));
    item.schem_count = using.length;
    item.schem_using = using.map((s) => ({
      usid: String(s.user_schematic_id),
      label: s.custom_name ? `${s.name} · ${s.custom_name}` : (s.name || ''),
    }));
  }
}

// hover popover for the Schem count: the schematic names as LINKS that jump
// straight to their My Schematics page
let stkPopHide = null;
function stkShowSchemPop(cell, item) {
  clearTimeout(stkPopHide);
  const pop = $('#stk-schem-pop');
  pop.innerHTML = item.schem_using.map((u) =>
    `<span class="stk-schem-chip" data-usid="${escapeHtml(u.usid)}">${escapeHtml(u.label)}</span>`).join('');
  const r = cell.getBoundingClientRect();
  pop.hidden = false;
  const w = Math.min(320, Math.max(180, pop.offsetWidth));
  pop.style.left = `${Math.max(8, Math.min(r.left, window.innerWidth - w - 8))}px`;
  pop.style.top = r.bottom + pop.offsetHeight + 8 < window.innerHeight
    ? `${r.bottom + 4}px` : `${r.top - pop.offsetHeight - 4}px`;
}
function stkScheduleSchemPopHide() {
  clearTimeout(stkPopHide);
  stkPopHide = setTimeout(() => { $('#stk-schem-pop').hidden = true; }, 250);
}

// tag-indicator popover: the item's tags as chips — click one to filter by it
function stkShowTagPop(anchor, item) {
  clearTimeout(stkPopHide);
  const pop = $('#stk-schem-pop');
  pop.innerHTML = `<div class="fac-tagbar" style="margin:0">${stkTags(item).map((t) =>
    `<span class="fac-tag${stkState.tagFilter === t ? ' active' : ''}" data-stktag="${escapeHtml(t)}">${escapeHtml(t)}</span>`).join('')}</div>`;
  const r = anchor.getBoundingClientRect();
  pop.hidden = false;
  pop.style.left = `${Math.max(8, Math.min(r.left, window.innerWidth - 328))}px`;
  pop.style.top = r.bottom + pop.offsetHeight + 8 < window.innerHeight
    ? `${r.bottom + 4}px` : `${r.top - pop.offsetHeight - 4}px`;
}

// ---- notes/tags dialog ----------------------------------------------------

function stkOpenNoteDialog(item) {
  stkState.noteFor = String(item.stockpile_id);
  $('#stk-note-title').textContent = item.name || 'Notes';
  $('#stk-note-text').innerHTML = labNotesHtml(item.notes);  // rich (lab WYSIWYG)
  $('#stk-note-tags').value = item.tags || '';
  $('#stk-note-modal').hidden = false;
  $('#stk-note-text').focus();
}

async function stkSaveNoteDialog() {
  const item = stkState.items.find((i) => String(i.stockpile_id) === stkState.noteFor);
  $('#stk-note-modal').hidden = true;
  if (!item) return;
  const notes = richNotesValue($('#stk-note-text'));
  const tags = $('#stk-note-tags').value.trim();
  if ((item.notes || '') === notes && (item.tags || '') === tags) return;
  item.notes = notes; // optimistic
  item.tags = tags;
  renderStockpile();
  try {
    const res = await apiFetch('PUT', 'api/stockpile.php', {
      data: { stockpile_id: safeInt(stkState.noteFor), notes, tags },
    });
    $('#stk-status').textContent = res.ok ? `Saved — ${item.name}` : `Save failed: ${res.error || 'server error'}`;
  } catch (e) { $('#stk-status').textContent = `Save failed: ${e}`; }
}

// a folder's units + value at eCPU (Ideas #43 "per folder"), shown beside its item count
function stkGroupMetaHtml(list) {
  let units = 0, value = 0;
  for (const it of list || []) {
    const u = Math.max(0, Number(it.stock) || 0);
    units += u;
    value += u * ecpuClamp(it.cpu, safeInt(it.status) === 1, safeInt(it.planet_mustafar) === 1);
  }
  if (!units) return '';
  return `<span class="stk-group-meta" title="${fmtNum(units)} units · ${fmtNum(value)} cr at the site's eCPU">`
    + `${fmtShort(units)} units${value ? ` · ~${fmtShort(value)} cr` : ''}</span>`;
}

function stkGroupHeaderHtml(key, name, count, deletable, list, nest = null) {
  // the shared gold-standard header row (see grpTableHeaderHtml/grpWireGroups);
  // bucket keys are unchanged, persistence adapts to the bucket API in initStockpile
  return grpTableHeaderHtml(key, name, count, stkState.collapsed.has(key),
    deletable, stkColCount(), 'pin-cell', deletable, true, nest, stkGroupMetaHtml(list));
}

// group-header checkboxes reflect their members' selection (dash = partial)
function stkBucketKeyOf(item) { return item.bucket_id != null ? String(item.bucket_id) : UNFILED; }
// a folder's resources, its subfolders' included (Unfiled = Unfiled alone)
function stkFolderMembers(key) {
  const inFolder = grpMemberTest(stkState.buckets, key, UNFILED);
  return stkState.items.filter((i) => inFolder(i.bucket_id));
}
function stkSyncGroupSelects() {
  document.querySelectorAll('#stk-body [data-grpselect]').forEach((cb) => {
    const members = stkFolderMembers(cb.dataset.grpselect);
    const on = members.filter((i) => stkState.selection.has(String(i.stockpile_id))).length;
    cb.checked = members.length > 0 && on === members.length;
    cb.indeterminate = on > 0 && on < members.length;
  });
}

function stkVisibleItems(opts = {}) {
  const q = $('#stk-search').value.trim().toLowerCase();
  let items = stkState.items;
  if (stkState.tagFilter) items = items.filter((i) => stkTags(i).includes(stkState.tagFilter));
  // a class / type picked on the Summary donuts (js/stockpile-summary.js)
  if (stkState.catFilter && !opts.ignoreCat && typeof stkSumMatches === 'function') items = items.filter((i) => stkSumMatches(i, stkState.catFilter));
  if (q) {
    items = items.filter((i) =>
      String(i.name || '').toLowerCase().includes(q) ||
      String(i.type_name || '').toLowerCase().includes(q) ||
      String(i.tags || '').toLowerCase().includes(q));
  }
  const { sortField, sortOrder } = stkState;
  const dir = sortOrder === 'DESC' ? -1 : 1;
  return [...items].sort((a, b) => {
    // added-order lives in the auto-increment id — also right for rows
    // stockpiled before date_added existed
    if (sortField === 'date_added') return dir * (safeInt(a.stockpile_id) - safeInt(b.stockpile_id));
    if (sortField === 'type_name' && stkState.typeSort === 'tree' && stkState.treeOrder) {
      const pos = (x) => stkState.treeOrder[x.type_code] ?? 1e9;
      return dir * ((pos(a) - pos(b))
        || String(a.type_name || '').localeCompare(String(b.type_name || '')));
    }
    if (STK_NUMERIC.has(sortField)) return dir * (safeInt(a[sortField]) - safeInt(b[sortField]));
    return dir * String(a[sortField] ?? '').toLowerCase().localeCompare(String(b[sortField] ?? '').toLowerCase());
  });
}

function renderStockpile(statusMsg) {
  buildStkHeader();
  const items = stkVisibleItems();
  const idxOf = (item) => stkState.items.indexOf(item); // data-idx points into the master list

  let rowsHtml;
  if (!stkHasBuckets()) {
    rowsHtml = items.map((item) => stkRowsHtml(item, idxOf(item))).join('');
  } else {
    // one section per bucket, depth-first — folders nest (#65), and a folded folder
    // hides everything inside it — then Unfiled, always (it's a drop target)
    const all = grpSections(stkState.buckets, items, (item) => item.bucket_id, true)
      .filter((sec) => sec.key !== 'un');
    const filed = new Set(all.flatMap((sec) => sec.items));
    const unfiled = items.filter((item) => !filed.has(item));
    const parts = [];
    const spacer = `<tr class="stk-group-gap"><td colspan="${stkColCount()}"></td></tr>`;
    grpUnfolded(all, stkState.collapsed).forEach((sec) => {
      if (parts.length && !sec.depth) parts.push(spacer); // slight gap between folders; a subfolder sits right under its parent
      // the folder's meta (units · value) counts its subfolders' too, like its item total
      const inFolder = sec.total > sec.items.length ? grpMemberTest(stkState.buckets, sec.key, UNFILED) : null;
      const deep = inFolder ? items.filter((item) => inFolder(item.bucket_id)) : sec.items;
      parts.push(stkGroupHeaderHtml(sec.key, sec.name, sec.items.length, true, deep, grpNestInfo(sec)));
      const rowHtml = (item) => (sec.depth
        ? stkRowsHtml(item, idxOf(item)).replace(/<tr /g, `<tr data-gdepth="${Math.min(sec.depth, 2)}" `) : stkRowsHtml(item, idxOf(item)));
      if (!stkState.collapsed.has(sec.key)) parts.push(...sec.items.map(rowHtml));
    });
    if (parts.length) parts.push(spacer);
    parts.push(stkGroupHeaderHtml(UNFILED, 'Unfiled', unfiled.length, false, unfiled));
    if (!stkState.collapsed.has(UNFILED)) parts.push(...unfiled.map((item) => stkRowsHtml(item, idxOf(item))));
    rowsHtml = parts.join('');
  }
  $('#stk-body').innerHTML = rowsHtml;
  if (typeof renderStkSummary === 'function') renderStkSummary();
  stkSyncGroupSelects();
  stkSyncSelBar();
  // fill any open detail panels with their linked schematics (cached after first load)
  // tag cloud built from every item so an active filter can always be unclicked
  const allTags = [...new Set(stkState.items.flatMap(stkTags))];
  if (stkState.tagFilter && !allTags.includes(stkState.tagFilter)) stkState.tagFilter = null;
  const tagbar = $('#stk-tagbar');
  tagbar.hidden = !allTags.length;
  tagbar.innerHTML = allTags.length
    ? '<span class="fac-tagbar-label"><i class="fa-solid fa-tags"></i></span>'
      + allTags.map((t) => `<span class="fac-tag${stkState.tagFilter === t ? ' active' : ''}"
          data-stktag="${escapeHtml(t)}">${escapeHtml(t)}</span>`).join('')
    : '';

  const empty = $('#stk-empty');
  if (!items.length && !stkHasBuckets()) {
    empty.textContent = stkState.items.length ? 'Nothing matches these filters.' : 'No resources in your stockpile yet.';
    empty.hidden = false;
  } else {
    empty.hidden = true;
  }

  // keep the header select-all in sync so it reads (and toggles) correctly
  const selall = $('#stk-head .stk-selall');
  if (selall) {
    const vis = [...$('#stk-body').querySelectorAll('tr.stk-row')];
    const selCount = vis.filter((r) => stkState.selection.has(r.dataset.sid)).length;
    selall.checked = vis.length > 0 && selCount === vis.length;
    selall.indeterminate = selCount > 0 && selCount < vis.length;
  }

  const sel = stkState.selection.size;
  $('#stk-status').textContent = statusMsg
    || (sel ? `${sel} selected — drag onto a folder to file` : null)
    || `${items.length}${items.length === stkState.items.length ? '' : ` of ${stkState.items.length}`} items in stockpile`;
}

// the sync in flight + when the last clean one landed: Home's stockpile tile reads
// these rows instead of fetching page 1 again at boot (perf 2026-12-14)
let stkSyncP = null;
let stkSyncedAt = 0;
// the boot key check's read of page 1 (app.js apiKeyWorks) — the next sync's page 1, once, if fresh
let stkPage1 = null;
function stkPage1Stash(res) { stkPage1 = { res, at: Date.now(), epoch: _visitEpoch }; } // a write since voids it
function syncStockpile() {
  const p = syncStockpileRun().finally(() => { if (stkSyncP === p) stkSyncP = null; });
  stkSyncP = p;
  return p;
}
async function syncStockpileRun() {
  showGridLoading('#stk-loading');
  $('#stk-empty').hidden = true;

  // Pull every page (perpage 500, same as the Tk app's sync)
  const all = [];
  let page = 1, error = null;
  while (true) {
    let res;
    const stash = page === 1 && stkPage1 && stkPage1.epoch === _visitEpoch && Date.now() - stkPage1.at < 30 * 1000 ? stkPage1.res : null;
    stkPage1 = null;
    try { res = stash || await api().get_stockpile({ page, perpage: 500 }); }
    catch (e) { res = { ok: false, error: String(e) }; }
    if (!res.ok || !res.data) { error = res.error; break; }
    const results = (res.data.results) || [];
    all.push(...results);
    if (results.length < 500) break;
    page++;
  }

  // Buckets are best-effort: if the endpoint isn't there (older server) just show a flat list.
  try {
    const br = await api().get_stockpile_buckets();
    stkState.buckets = (br.ok && br.data && Array.isArray(br.data.buckets)) ? br.data.buckets : [];
  } catch (_) { stkState.buckets = []; }
  // drop selection/collapsed state that no longer maps to a live bucket
  const liveKeys = new Set(stkState.buckets.map((b) => String(b.id)).concat(UNFILED));
  [...stkState.collapsed].forEach((k) => { if (!liveKeys.has(k)) stkState.collapsed.delete(k); });
  stkState.selection.clear();
  stkState.mySchems = null; stkState._mySchemsPromise = null; // refresh the Schem counts too
  stkLoadTreeOrder(); // taxonomy order for the Type sort (no-op once cached)
  if (typeof stkMinSweep === 'function') stkMinSweep(); // stockpile alerts: strip + any fresh drop
  // sticky Type-sort mode
  api().get_config().then((cfg) => {
    const v = cfg.ok && cfg.data && cfg.data.stk_typesort;
    if ((v === 'alpha' || v === 'tree') && v !== stkState.typeSort) {
      stkState.typeSort = v;
      renderStockpile(); // repaints the header icon + reorders if sorted by type
    }
  }).catch(() => {});
  // Schem column fills in as soon as the (cached) My Schematics list arrives
  stkGetMySchems().then(() => { stkApplySchemCounts(); renderStockpile(); }).catch(() => {});

  $('#stk-loading').hidden = true;

  if (error) {
    // Never mask a failed sync behind cached data — say it loudly.
    toast(`Stockpile sync failed: ${error}`, false);
    checkAuthError(error);
    if (!all.length) {
      renderStockpile(`Sync failed: ${error}`);
      return;
    }
  }

  // Older rows may lack the public `score` alias — fall back to value_rating
  all.forEach((i) => { if (i.score == null) i.score = safeInt(i.value_rating); });
  stkState.items = all;
  stkState.resourceIds = new Set(all.map((i) => String(i.id)));
  stkSyncedAt = error ? 0 : Date.now();
  renderStockpile(`Synced ${all.length} items from server`);
  refreshAddIcons();
}

// --- Inline stock editor ---

function openStockEditor(cell) {
  if (cell.querySelector('input')) return;
  const idx = safeInt(cell.dataset.stock);
  const item = stkState.items[idx];
  if (!item) return;

  const current = safeInt(item.stock);
  // text input, not number: shorthand like 300k / 4.5m must be typeable
  cell.innerHTML = `<input type="text" inputmode="decimal" class="stock-input" value="${current}"
    title="Supports shorthand: 300k, 4m, 4.5m">`;
  const input = cell.querySelector('input');
  input.focus();
  input.select();

  let done = false;
  const finish = (save) => {
    if (done) return;
    done = true;
    const parsed = Math.round(parseAmount(input.value));
    const bad = save && Number.isNaN(parsed);
    const value = save && !bad ? parsed : current;
    cell.textContent = fmtNum(value); // commas in view mode, plain while editing
    if (bad) toast(`Couldn't read "${input.value}" — try 300000, 300k, or 4.5m`, false);
    else if (save && value !== current) pushStockUpdate(item, value);
  };

  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') finish(true);
    else if (e.key === 'Escape') finish(false);
  });
  input.addEventListener('blur', () => finish(true));
}

// the site's eCPU for a stockpiled resource (0 = no votes yet) — hinted, muted, where My CPU is unset
const stkEcpu = (item) => ecpuClamp(item.cpu, safeInt(item.status) === 1, safeInt(item.planet_mustafar) === 1);
const stkMyCpuEmpty = (item) => (stkEcpu(item) ? `<span class="stk-cpu-hint">~${stkEcpu(item)}</span>` : '—');

function openMyCpuEditor(cell) {
  if (cell.querySelector('input')) return;
  const idx = safeInt(cell.dataset.mycpu);
  const item = stkState.items[idx];
  if (!item) return;
  const has = item.my_cpu !== null && item.my_cpu !== undefined && item.my_cpu !== '';
  const current = has ? Number(item.my_cpu) : '';
  const e = stkEcpu(item);
  cell.innerHTML = `<input type="text" inputmode="decimal" class="stock-input" value="${current}"${!has && e ? ` placeholder="~${e}"` : ''}
    title="Cost per unit — 0 = free, blank clears">`;
  const input = cell.querySelector('input');
  input.focus();
  input.select();

  let done = false;
  const finish = async (save) => {
    if (done) return;
    done = true;
    const raw = input.value.trim();
    const value = raw === '' ? null : Number(raw);
    const bad = save && raw !== '' && (Number.isNaN(value) || value < 0);
    if (!save || bad || (!has && raw === '')) {   // clicking an unset one and leaving it empty changes nothing
      if (has) cell.textContent = current; else cell.innerHTML = stkMyCpuEmpty(item);
      if (bad) toast(`"${input.value}" isn't a cost — use a number like 2 or 4.5`, false);
      return;
    }
    item.my_cpu = value; // optimistic
    if (value === null) cell.innerHTML = stkMyCpuEmpty(item); else cell.textContent = value;
    try {
      const res = await api().update_stockpile(item.stockpile_id, null, value);
      $('#stk-status').textContent = res.ok
        ? `My CPU updated — ${item.name}: ${value === null ? 'cleared' : value}`
        : `Failed to update ${item.name}: ${res.error || 'server error'}`;
    } catch (e) {
      $('#stk-status').textContent = `Failed to update ${item.name}: ${e}`;
    }
  };
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') finish(true);
    else if (e.key === 'Escape') finish(false);
  });
  input.addEventListener('blur', () => finish(true));
}

async function pushStockUpdate(item, stock) {
  item.stock = stock; // optimistic — grid already shows the new value
  try {
    const res = await api().update_stockpile(item.stockpile_id, stock);
    if (res.ok && typeof stkMinSoon === 'function') stkMinSoon(); // stockpile alerts re-judge
    $('#stk-status').textContent = res.ok
      ? `Stock updated — ${item.name}: ${fmtNum(stock)}`
      : `Failed to update ${item.name}: ${res.error || 'server error'}`;
  } catch (e) {
    $('#stk-status').textContent = `Failed to update ${item.name}: ${e}`;
  }
}

async function removeStockItem(idx) {
  const item = stkState.items[idx];
  if (!item) return;
  await removeFromStockpileByResource(item.id, item.name); // shared.js — updates grid + icons
}

// --- Buckets: selection, drag-to-file, and folder CRUD ---

// the bulk-tag bar lives or dies with the selection count
function stkSyncSelBar() {
  const n = stkState.selection.size;
  const bar = $('#stk-selbar');
  if (!bar) return;
  bar.hidden = !n;
  if (n) $('#stk-selbar-n').textContent = `${n} selected`;
}

function stkSetSelected(sid, on) {
  sid = String(sid);
  if (on) stkState.selection.add(sid); else stkState.selection.delete(sid);
  stkSyncSelBar();
  const row = $(`#stk-body tr[data-sid="${sid}"]`);
  if (row) {
    row.classList.toggle('stk-selected', on);
    const cb = row.querySelector('.stk-sel');
    if (cb) cb.checked = on;
  }
}

function stkToggleSelect(sid, shift) {
  const order = [...$('#stk-body').querySelectorAll('tr.stk-row')].map((r) => r.dataset.sid);
  if (shift && stkState.lastSid && order.includes(stkState.lastSid)) {
    const a = order.indexOf(stkState.lastSid);
    const b = order.indexOf(String(sid));
    if (a >= 0 && b >= 0) {
      const [lo, hi] = a < b ? [a, b] : [b, a];
      for (let i = lo; i <= hi; i++) stkSetSelected(order[i], true);
    }
  } else {
    stkSetSelected(sid, !stkState.selection.has(String(sid)));
    stkState.lastSid = String(sid);
  }
  renderStockpile();
}

async function stkAssignSelectionTo(groupKey) {
  const sids = [...stkState.selection];
  if (!sids.length) return;
  const bucketId = groupKey === UNFILED ? null : Number(groupKey);
  const sidSet = new Set(sids.map(String));
  // optimistic move
  stkState.items.forEach((it) => { if (sidSet.has(String(it.stockpile_id))) it.bucket_id = bucketId; });
  stkState.selection.clear();
  stkState.lastSid = null;
  const dest = bucketId == null ? 'Unfiled' : (stkState.buckets.find((b) => b.id === bucketId)?.name || 'folder');
  renderStockpile(`Moved ${sids.length} to ${dest}`);
  try {
    const res = await api().assign_stockpile_bucket(sids, bucketId);
    if (!res.ok) { toast(res.error || 'Move failed — resyncing', false); await syncStockpile(); }
  } catch (e) { toast(String(e), false); await syncStockpile(); }
}

// New folder (top level) or a header's New subgroup (#65) — the shared nesting kit,
// saved through the bucket API (a subgroup rides the gateway: the shell's bridge call
// predates parent_id)
function stkNewBucket(parentKey) {
  return grpNewFolder({ groups: stkState.buckets, collapsed: stkState.collapsed, parentKey,
    listSel: '#stk-body', render: () => renderStockpile(), persistRename: stkPersistRename,
    create: (parent) => (parent
      ? apiFetch('POST', 'api/stockpile_buckets.php', { data: { name: 'New subgroup', parent_id: parent } })
      : api().create_stockpile_bucket('New folder')).catch((e) => ({ ok: false, error: String(e) })) });
}

// rename persistence for the shared inline rename (buckets, not the groups API)
async function stkPersistRename(bucket, name) {
  try {
    const res = await api().update_stockpile_bucket(bucket.id, name);
    if (!res.ok) { toast(res.error || 'Rename failed', false); await syncStockpile(); }
  } catch (e) { toast(String(e), false); }
}

async function stkDeleteBucket(key) {
  const id = Number(key);
  const bucket = stkState.buckets.find((b) => b.id === id);
  if (!bucket) return;
  // its resources and subfolders move up to the folder above (top level: Unfiled)
  stkState.buckets = grpDropFolder(stkState.buckets, id, stkState.items, 'bucket_id');
  stkState.collapsed.delete(key);
  renderStockpile(`Deleted folder "${bucket.name}"`);
  try {
    const res = await api().delete_stockpile_bucket(id);
    if (!res.ok) { toast(res.error || 'Delete failed — resyncing', false); await syncStockpile(); }
  } catch (e) { toast(String(e), false); await syncStockpile(); }
}

function initStockpile() {
  buildStkHeader();

  // bulk "Add tags" over the selection — merge, never replace
  $('#stk-bulk-apply').addEventListener('click', async () => {
    const addTags = $('#stk-bulk-tags').value.trim();
    const sids = new Set([...stkState.selection].map(String));
    if (!addTags || !sids.size) return;
    const rows = stkState.items.filter((i) => sids.has(String(i.stockpile_id)));
    const results = await Promise.all(rows.map((i) => {
      i.tags = mergeTags(i.tags, addTags);
      return apiFetch('PUT', 'api/stockpile.php',
        { data: { stockpile_id: safeInt(i.stockpile_id), tags: i.tags } }).catch((e) => ({ ok: false, error: String(e) }));
    }));
    const failed = results.filter((r) => !r.ok).length;
    if (failed) { toast(`${failed} tag update${failed > 1 ? 's' : ''} failed`, false); return; }
    stkState.selection.clear();
    $('#stk-bulk-tags').value = '';
    stkSyncSelBar();
    renderStockpile(`Tagged ${rows.length} resource${rows.length === 1 ? '' : 's'}`);
  });
  $('#stk-bulk-tags').addEventListener('keydown', (e) => { if (e.key === 'Enter') $('#stk-bulk-apply').click(); });

  // bulk Remove: strip the entered tag(s) from every selected resource
  $('#stk-bulk-remove').addEventListener('click', async () => {
    const drop = $('#stk-bulk-tags').value.split(',').map((t) => t.trim().toLowerCase()).filter(Boolean);
    if (!drop.length) { toast('Type the tag(s) to remove first', false); return; }
    const sids = new Set([...stkState.selection].map(String));
    const rows = stkState.items.filter((i) => sids.has(String(i.stockpile_id)));
    let failed = 0, touched = 0;
    for (const i of rows) {
      const cur = String(i.tags || '').split(',').map((t) => t.trim()).filter(Boolean);
      const keep = cur.filter((t) => !drop.includes(t.toLowerCase()));
      if (keep.length === cur.length) continue;
      const r = await apiFetch('PUT', 'api/stockpile.php',
        { data: { stockpile_id: safeInt(i.stockpile_id), tags: keep.join(', ') } }).catch(() => ({ ok: false }));
      if (r.ok) { i.tags = keep.join(', '); touched++; } else failed++;
    }
    if (failed) { toast(`${failed} update${failed > 1 ? 's' : ''} failed`, false); return; }
    $('#stk-bulk-tags').value = '';
    renderStockpile(touched ? `Removed from ${touched} resource${touched === 1 ? '' : 's'}` : 'None of the selected carry those tags');
  });

  // bulk Delete: confirm in a dialog, then remove the selected from the stockpile
  $('#stk-bulk-delete').addEventListener('click', async () => {
    const sids = [...stkState.selection].map(String);
    if (!sids.length) return;
    const n = sids.length;
    const ok = await confirmDialog({
      title: `Delete ${n} resource${n === 1 ? '' : 's'}?`,
      message: `${n === 1 ? 'This resource' : 'These resources'} will be removed from your stockpile. This can't be undone.`,
      confirmLabel: 'Delete',
    });
    if (!ok) return;
    const rows = stkState.items.filter((i) => sids.includes(String(i.stockpile_id)));
    let failed = 0;
    for (const i of rows) {
      let r; try { r = await api().remove_from_stockpile(i.stockpile_id); } catch (e) { r = { ok: false }; }
      if (r.ok) {
        const idx = stkState.items.findIndex((x) => String(x.stockpile_id) === String(i.stockpile_id));
        if (idx >= 0) stkState.items.splice(idx, 1);
        stkState.resourceIds.delete(String(i.id));
      } else failed++;
    }
    stkState.selection.clear();
    stkSyncSelBar();
    if (typeof refreshAddIcons === 'function') refreshAddIcons();
    renderStockpile(failed ? `${failed} couldn't be deleted` : `Deleted ${n} resource${n === 1 ? '' : 's'}`);
  });

  $('#stk-sel-clear').addEventListener('click', () => {
    stkState.selection.clear();
    stkSyncSelBar();
    renderStockpile();
  });

  // group-header checkbox selects/deselects everything in that folder
  $('#stk-body').addEventListener('change', (e) => {
    const cb = e.target.closest('[data-grpselect]');
    if (!cb) return;
    stkFolderMembers(cb.dataset.grpselect)   // subfolders' too
      .forEach((i) => stkSetSelected(i.stockpile_id, cb.checked));
    stkSyncGroupSelects();
  });

  $('#stk-search').addEventListener('input', () => renderStockpile());
  $('[data-refresh="stockpile"]').addEventListener('click', () => syncStockpile());
  $('#stk-new-bucket')?.addEventListener('click', () => stkNewBucket());
  // Import CSV (js/stockpile-import.js): reload once an import has saved anything
  document.addEventListener('stockpile-imported', (e) => {
    stkPage1 = null;
    syncStockpile();
    // rows that came off the wishlist
    if (e.detail && e.detail.promoted && typeof syncWishlist === 'function') syncWishlist();
  });

  // Column sort (+ select-all lives in the header when buckets are on)
  $('#stk-head').addEventListener('click', (e) => {
    const selall = e.target.closest('.stk-selall');
    if (selall) {
      const rows = [...$('#stk-body').querySelectorAll('tr.stk-row')];
      const turnOn = selall.checked;
      stkState.selection.clear();
      if (turnOn) rows.forEach((r) => stkState.selection.add(r.dataset.sid));
      renderStockpile();
      return;
    }
    const th = e.target.closest('[data-sort]');
    if (!th) return;
    const field = th.dataset.sort;
    if (stkState.sortField === field) {
      stkState.sortOrder = stkState.sortOrder === 'DESC' ? 'ASC' : 'DESC';
    } else {
      stkState.sortField = field;
      stkState.sortOrder = (STK_NUMERIC.has(field) || field === 'date_added') ? 'DESC' : 'ASC'; // Added: newest first
    }
    renderStockpile();
  });

  // Body clicks: selection, folder controls, inline edits, remove, name → resource page
  $('#stk-body').addEventListener('click', (e) => {
    const cb = e.target.closest('.stk-sel');
    if (cb) { stkToggleSelect(cb.dataset.sid, e.shiftKey); return; }

    if (e.target.closest('tr.stk-group')) return; // folder headers belong to the shared wiring

    // note icon: hover previews, click opens the notes/tags dialog
    const noteCell = e.target.closest('[data-notes]');
    if (noteCell) {
      const item = stkState.items[safeInt(noteCell.dataset.notes)];
      if (item) stkOpenNoteDialog(item);
      return;
    }

    const stockCell = e.target.closest('[data-stock]');
    if (stockCell) { openStockEditor(stockCell); return; }
    const cpuCell = e.target.closest('[data-mycpu]');
    if (cpuCell) { openMyCpuEditor(cpuCell); return; }
    const removeCell = e.target.closest('[data-remove]');
    if (removeCell) {
      if (confirmArm(removeCell, 'Click again to remove from stockpile')) {
        removeStockItem(safeInt(removeCell.dataset.remove));
      }
      return;
    }
    const nameCell = e.target.closest('td.res-name');
    if (nameCell) openResourcePage(nameCell.textContent);
  });

  // hover popovers: Schem count → schematic links; tag icon → clickable tag chips
  $('#stk-body').addEventListener('mouseover', (e) => {
    const cell = e.target.closest('[data-schemhover]');
    if (cell) {
      const item = stkState.items[safeInt(cell.dataset.schemhover)];
      if (item && item.schem_using && item.schem_using.length) stkShowSchemPop(cell, item);
      return;
    }
    const tag = e.target.closest('[data-taghover]');
    if (tag) {
      const item = stkState.items[safeInt(tag.dataset.taghover)];
      if (item) stkShowTagPop(tag, item);
    }
  });
  $('#stk-body').addEventListener('mouseout', (e) => {
    if (e.target.closest('[data-schemhover],[data-taghover]')) stkScheduleSchemPopHide();
  });
  $('#stk-schem-pop').addEventListener('mouseenter', () => clearTimeout(stkPopHide));
  $('#stk-schem-pop').addEventListener('mouseleave', () => stkScheduleSchemPopHide());
  $('#stk-schem-pop').addEventListener('click', (e) => {
    const chip = e.target.closest('.stk-schem-chip');
    if (chip) {
      const s = (stkState.mySchems || []).find((x) => String(x.user_schematic_id) === chip.dataset.usid);
      $('#stk-schem-pop').hidden = true;
      if (s) openMySchematicPage(s);
      return;
    }
    const t = e.target.closest('[data-stktag]');
    if (t) {
      $('#stk-schem-pop').hidden = true;
      stkState.tagFilter = stkState.tagFilter === t.dataset.stktag ? null : t.dataset.stktag;
      renderStockpile();
    }
  });

  // tag cloud filter + notes/tags dialog
  $('#stk-tagbar').addEventListener('click', (e) => {
    const t = e.target.closest('[data-stktag]');
    if (!t) return;
    stkState.tagFilter = stkState.tagFilter === t.dataset.stktag ? null : t.dataset.stktag;
    renderStockpile();
  });
  $('#stk-head').addEventListener('click', (e) => {
    const tog = e.target.closest('[data-stktypesort]');
    if (!tog) return;
    e.stopPropagation(); // the toggle must not also fire the column sort
    stkState.typeSort = stkState.typeSort === 'tree' ? 'alpha' : 'tree';
    try { api().set_config('stk_typesort', stkState.typeSort); } catch (_) {}
    renderStockpile();
  }, true); // capture: beats the column-sort click handler
  $('#stk-note-save').addEventListener('click', () => stkSaveNoteDialog());
  $('#stk-note-cancel').addEventListener('click', () => { $('#stk-note-modal').hidden = true; });
  wireRichToolbar($('#stk-note-modal'));
  bindBackdropClose($('#stk-note-modal'), () => { $('#stk-note-modal').hidden = true; });
  // Drag any row (grab anywhere except the link/editable cells/actions) onto a folder
  // header to file it — no need to select first. If rows ARE multi-selected, the whole
  // selection moves together.
  $('#stk-body').addEventListener('dragstart', (e) => {
    const row = e.target.closest('tr.stk-row[draggable="true"]');
    if (!row) return;
    // the name link, amount/cpu editors, remove, and the checkbox keep their own behavior
    if (e.target.closest('[data-stock], [data-mycpu], [data-remove], [data-notes], td.res-name, .stk-sel')) {
      e.preventDefault();
      return;
    }
    const sid = row.dataset.sid;
    if (!stkState.selection.has(sid)) {
      // grab just this row — update the DOM in place; a full re-render here would
      // replace the dragged element and abort the drag.
      $('#stk-body').querySelectorAll('tr.stk-row.stk-selected').forEach((r) => {
        r.classList.remove('stk-selected');
        const cb = r.querySelector('.stk-sel'); if (cb) cb.checked = false;
      });
      stkState.selection.clear();
      stkState.selection.add(sid);
      row.classList.add('stk-selected');
      const cb = row.querySelector('.stk-sel'); if (cb) cb.checked = true;
    }
    e.dataTransfer.effectAllowed = 'move';
    e.dataTransfer.setData('text/plain', [...stkState.selection].join(','));
    // a solid chip as the drag image — rows drag as transparent text otherwise
    const n = stkState.selection.size;
    const ghost = document.createElement('div');
    ghost.className = 'stk-drag-ghost';
    ghost.textContent = `${n} item${n === 1 ? '' : 's'}`;
    document.body.appendChild(ghost);
    e.dataTransfer.setDragImage(ghost, -12, -8);
    setTimeout(() => ghost.remove(), 0);
  });
  // double-click a row (not on the link/editable cells) to toggle its selection,
  // so you can pick several and drag them together
  $('#stk-body').addEventListener('dblclick', (e) => {
    if (!stkHasBuckets()) return;
    const row = e.target.closest('tr.stk-row');
    if (!row) return;
    if (e.target.closest('[data-stock], [data-mycpu], [data-remove], td.res-name, .stk-sel')) return;
    stkToggleSelect(row.dataset.sid, e.shiftKey);
  });
  const clearDropHover = () => $('#stk-body').querySelectorAll('.stk-drop-hover, .stk-reorder-over')
    .forEach((el) => el.classList.remove('stk-drop-hover', 'stk-reorder-over'));
  $('#stk-body').addEventListener('dragover', (e) => {
    // headers carry data-grpkey (shared builder); item rows carry data-group
    const zone = e.target.closest('[data-group], tr[data-grpkey]');
    if (!zone || !stkState.selection.size) return;
    const key = zone.dataset.group ?? zone.dataset.grpkey;
    const header = $(`#stk-body tr.stk-group[data-grpkey="${key}"]`);
    // filing items into a folder
    e.preventDefault();
    e.dataTransfer.dropEffect = 'move';
    clearDropHover();
    header?.classList.add('stk-drop-hover');
  });
  $('#stk-body').addEventListener('dragleave', (e) => {
    if (!e.relatedTarget || !$('#stk-body').contains(e.relatedTarget)) clearDropHover();
  });
  $('#stk-body').addEventListener('drop', (e) => {
    const zone = e.target.closest('[data-group], tr[data-grpkey]');
    clearDropHover();
    if (!zone) return;
    e.preventDefault();
    if (stkState.selection.size) stkAssignSelectionTo(zone.dataset.group ?? zone.dataset.grpkey);
  });
  $('#stk-body').addEventListener('dragend', () => clearDropHover());

  // folder headers: the shared gold-standard wiring, persisted via the bucket API
  grpWireGroups('#stk-body', {
    groups: () => stkState.buckets,
    collapsed: () => stkState.collapsed,
    render: () => renderStockpile(),
    unfiledKey: UNFILED,
    persistRename: stkPersistRename,
    onDelete: (key) => stkDeleteBucket(key),
    onSubgroup: (key) => stkNewBucket(key),
    // drop a folder into another — the bucket API's PUT takes parent_id (null = top level)
    onNest: (key, parentKey) => grpNestMove(stkState.buckets, stkState.collapsed, key, parentKey,
      (id, pid) => apiFetch('PUT', 'api/stockpile_buckets.php', { data: { id, parent_id: pid } })
        .catch((e) => ({ ok: false, error: String(e) }))),
    onReorder: async () => {
      try {
        await Promise.all(stkState.buckets.map((b) => api().update_stockpile_bucket(b.id, null, b.sort_order)));
        return { ok: true };
      } catch (e) { await syncStockpile(); return { ok: false, error: String(e) }; }
    },
  });
}
