/* Factories — timed factory runs, site-synced (api/factories.php).
   A factory is a label + what it's producing + per-unit time + quantity;
   Start stamps the clock server-side and the card counts down to collection.
   Not tied to a character on purpose: players run friends' factories too.
   Desktop notification fires from here when a run lands (the email path is
   the site cron's job, for people away from the machine). */

const facState = { flashId: null,   // card to spotlight after "Manufacture" hands off here
                   checked: new Set(), lastSel: null, // grid-view selection (bulk tags)
                   items: [], history: [], timer: null, saveTimers: {}, dragId: null,
                   costRuns: [], unitCosts: {},       // logged run costs (factories-cost.js, Ideas #9)
                   view: 'cards', viewLoaded: false,  // 'cards' | 'grid', sticky via config fac_view
                   tagFilter: null,                    // active tag-cloud filter, session-only
                   groups: [],                         // api/groups.php folders (kind=factory)
                   collapsed: new Set(),               // collapsed section keys, session-only
                   detailsOpen: new Set(),             // cards with the details editor open
                   histOpen: null, histQuery: '', histType: '',  // history combobox state
                   gridEdit: null };                   // factory id open in the grid-view edit dialog

// run-type tags for remembered runs — powers the history dropdown's filter chips
const FAC_RUN_TYPES = ['Armor', 'Clothing', 'Weapon', 'Architect', 'Droid', 'Food', 'Medicine', 'Other'];

const FAC_UNITS = { s: 'Seconds', m: 'Minutes', h: 'Hours' };
const FAC_UNIT_SECS = { s: 1, m: 60, h: 3600 };

// tags live as one comma-separated string server-side; chips/cloud split it here
const facTags = (f) => String(f.tags || '').split(',').map((t) => t.trim()).filter(Boolean);
const facLoc = (f) => [f.planet, (f.x != null && f.y != null) ? `(${f.x}, ${f.y})` : '']
  .filter(Boolean).join(' ');

const facDuration = (f) =>
  Math.ceil((Number(f.time_value) || 0) * (FAC_UNIT_SECS[f.time_unit] || 1) * (Number(f.quantity) || 0));
const facNow = () => Math.floor(Date.now() / 1000);
// paused time pushes the finish line out; while paused the due point slides
// forward second-for-second, so "remaining" holds still
const facDue = (f) => (f.started_at || 0) + facDuration(f) + (f.paused_secs || 0)
  + (f.paused_at ? facNow() - f.paused_at : 0);
const facElapsed = (f) =>
  Math.min(Math.max(0, (f.paused_at || facNow()) - f.started_at - (f.paused_secs || 0)), facDuration(f));
// components off the line so far: elapsed ÷ per-unit time, capped at the batch
const facUnitsDone = (f) => {
  const per = (Number(f.time_value) || 0) * (FAC_UNIT_SECS[f.time_unit] || 1);
  if (per <= 0 || !f.started_at) return 0;
  return Math.min(Number(f.quantity) || 0, Math.floor(facElapsed(f) / per));
};

function facFmtDur(secs) {
  secs = Math.max(0, Math.round(secs));
  const h = Math.floor(secs / 3600), m = Math.floor((secs % 3600) / 60), s = secs % 60;
  if (h) return `${h}h ${m}m`;
  if (m) return `${m}m ${s}s`;
  return `${s}s`;
}

function facEta(f) {
  const d = new Date(facDue(f) * 1000);
  const sameDay = new Date().toDateString() === d.toDateString();
  const t = d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  return sameDay ? t : `${d.toLocaleDateString([], { month: 'short', day: 'numeric' })} ${t}`;
}

function facStatus(f) {
  if (!f.started_at) return 'idle';
  if (f.paused_at) return 'paused';
  return facNow() >= facDue(f) ? 'done' : 'running';
}

// ---- rendering ------------------------------------------------------------

function facCardHtml(f, embed = false) {
  const st = facStatus(f);
  const dur = facDuration(f);
  const running = st === 'running', done = st === 'done';
  const open = facState.detailsOpen.has(String(f.id));
  const tags = facTags(f), loc = facLoc(f);
  // support data shows as pills in the header; EDITING it lives behind the
  // sliders toggle so the everyday card stays about the run
  // header pills: owner + tags only — location lives in the details editor
  // (and the name's hover title), it was wrapping the title row
  const pills = [
    f.owner ? `<span class="fac-pill"><i class="fa-solid fa-user"></i>${escapeHtml(f.owner)}</span>` : '',
    ...tags.map((t) => `<span class="fac-pill fac-pill-tag">${escapeHtml(t)}</span>`),
  ].filter(Boolean).join('');
  return `<div class="fac-card fac-${st}" data-facid="${f.id}" data-facstate="${st}"${embed ? '' : ' draggable="true"'}>
    <div class="fac-hd">
      <div class="fac-title">
        <input class="fac-name" data-facfield="name" value="${escapeHtml(f.name)}" spellcheck="false" maxlength="64">
        ${(f.x != null && f.y != null) ? `<button class="btn btn-icon fac-wpbtn" data-facwpcopy="${f.id}"
          title="${escapeHtml(loc)} — click to copy a /waypoint command"><i class="fa-solid fa-location-dot"></i></button>` : ''}
        ${pills ? `<span class="fac-sub">${pills}</span>` : ''}
        <span class="fac-badge">${running ? '<i class="fa-solid fa-gear fac-gear"></i> ' : ''}${st.toUpperCase()}</span>
        ${typeof smChipHtml === 'function' ? smChipHtml(f) : ''}
        <button class="btn btn-icon fac-details${open ? ' open' : ''}" data-facdetails="${f.id}"
                title="Details — group, owner, tags, location"><i class="fa-solid fa-sliders"></i></button>
        <button class="btn btn-icon" data-facclone="${f.id}" title="Duplicate — same product, time, quantity and spot, ready to start"><i class="fa-solid fa-clone"></i></button>
        <button class="btn btn-icon" data-facremove="${f.id}" title="Remove factory"><i class="fa-solid fa-xmark"></i></button>
      </div>
    </div>
    <div class="fac-body">
      ${!f.started_at && facState.history.length ? `
        <div class="fac-histrow">
          <label class="fac-label">Load from history</label>
          <div class="fac-histbox">
            <input class="form-control filter-input" data-fachistq="${f.id}"
                   placeholder="Search previous runs…" autocomplete="off" spellcheck="false">
            <div class="fac-hist-menu" data-fachistmenu="${f.id}" hidden></div>
          </div>
        </div>` : ''}
      <div class="fac-grid">
        <label class="fac-field"><span class="fac-label">Product</span>
          <input class="form-control filter-input" data-facfield="product" value="${escapeHtml(f.product)}"
                 placeholder="What's it making?" spellcheck="false" ${f.started_at ? 'disabled' : ''}></label>
        <label class="fac-field"><span class="fac-label">Time per unit</span>
          <input class="form-control filter-input" data-facfield="time_value" value="${f.time_value || ''}"
                 inputmode="decimal" ${f.started_at ? 'disabled' : ''}></label>
        <label class="fac-field"><span class="fac-label">Unit</span>
          <select class="form-select filter-select" data-facfield="time_unit" ${f.started_at ? 'disabled' : ''}>
            ${Object.entries(FAC_UNITS).map(([u, label]) =>
              `<option value="${u}"${f.time_unit === u ? ' selected' : ''}>${label}</option>`).join('')}
          </select></label>
        <label class="fac-field"><span class="fac-label">Quantity</span>
          <input class="form-control filter-input" data-facfield="quantity" value="${f.quantity || ''}"
                 inputmode="numeric" ${f.started_at ? 'disabled' : ''}></label>
      </div>
      ${typeof facReadyCardHtml === 'function' ? facReadyCardHtml(f) : ''}
      ${typeof facStkCardHtml === 'function' ? facStkCardHtml(f) : ''}
      ${typeof facCostCardHtml === 'function' ? facCostCardHtml(f) : ''}
      ${typeof facUpCardHtml === 'function' ? facUpCardHtml(f) : ''}
      ${open ? `<div class="fac-grid fac-meta">
        <label class="fac-field"><span class="fac-label">Group</span>
          <select class="form-select filter-select" data-facfield="group_id">
            <option value="">—</option>
            ${grpOptionsHtml(facState.groups, f.group_id)}
          </select></label>
        <label class="fac-field"><span class="fac-label">Owner</span>
          <input class="form-control filter-input" data-facfield="owner" value="${escapeHtml(f.owner || '')}"
                 placeholder="Whose is it?" maxlength="64" spellcheck="false"></label>
        <label class="fac-field"><span class="fac-label">Planet</span>
          <select class="form-select filter-select" data-facfield="planet">
            <option value="">—</option>
            ${Object.values(PLANET_FULL).filter((p) => p !== 'Mustafar' && p !== 'Kashyyyk')
              .map((p) => `<option value="${escapeHtml(p)}"${f.planet === p ? ' selected' : ''}>${escapeHtml(p)}</option>`).join('')}
          </select></label>
        <label class="fac-field fac-field-tags"><span class="fac-label">Tags</span>
          <input class="form-control filter-input" data-facfield="tags" value="${escapeHtml(f.tags || '')}"
                 placeholder="comma, separated" maxlength="255" spellcheck="false"></label>
        <label class="fac-field"><span class="fac-label">Waypoint</span>
          <input class="form-control filter-input" data-facwp
                 value="${(f.x != null && f.y != null) ? `${f.x} ${f.y}` : ''}" placeholder="x y" spellcheck="false"></label>
      </div>` : ''}
      <div class="fac-grid fac-outputs">
        <div class="fac-out"><span class="fac-label">Run time</span><b>${dur ? facFmtDur(dur) : '—'}</b></div>
        <div class="fac-out"><span class="fac-label">Est. done</span><b class="fac-eta">${f.started_at ? facEta(f) : '—'}</b></div>
        <div class="fac-out"><span class="fac-label">Remaining</span>
          <b class="fac-remaining">${done ? 'Done' : f.started_at ? facFmtDur(facDue(f) - facNow()) : '—'}</b></div>
        <div class="fac-out"><span class="fac-label">Completed</span>
          <b class="fac-units">${f.started_at ? `${fmtNum(facUnitsDone(f))} / ${fmtNum(f.quantity)}` : '—'}</b></div>
      </div>
      ${f.started_at ? `
        <div class="fac-progressrow">
          <span class="fac-elapsed">Elapsed: ${facFmtDur(facElapsed(f))}${f.paused_at ? ' · paused' : ''}</span>
          <div class="fac-track"><div class="fac-fill" style="width:${Math.min(100, facElapsed(f) / Math.max(1, dur) * 100).toFixed(1)}%"></div></div>
          <span class="fac-pct">${Math.min(100, Math.round(facElapsed(f) / Math.max(1, dur) * 100))}%</span>
        </div>` : ''}
      ${typeof smFacBannerHtml === 'function' ? smFacBannerHtml(f) : ''}
      ${done && f.mail_state !== 'done' ? `<div class="fac-banner">✓ ${escapeHtml(f.name)} complete — ${fmtNum(f.quantity)} × ${escapeHtml(f.product || 'items')} ready to collect</div>` : ''}
    </div>
    <div class="fac-foot">
      ${f.started_at
        ? `${done ? '' : f.paused_at
             ? `<button class="btn btn-sm btn-outline-secondary" data-facresume="${f.id}"><i class="fa-solid fa-play"></i> Resume</button>`
             : `<button class="btn btn-sm btn-outline-secondary" data-facpause="${f.id}" title="Freeze the countdown without ending the run"><i class="fa-solid fa-pause"></i> Pause</button>`}
           <button class="btn btn-sm btn-outline-secondary" data-facreset="${f.id}" title="Start this exact run over from the top — same product, time and quantity"><i class="fa-solid fa-rotate-left"></i> Restart</button>
           <button class="btn btn-sm ${done ? 'btn-accent' : 'btn-outline-secondary'}" data-facdone="${f.id}" title="End this run — collected, cleared"><i class="fa-solid fa-xmark"></i> Done</button>`
        : `<button class="btn btn-sm btn-accent" data-facstart="${f.id}">Start</button>`}
      <label class="pin-toggle fac-notify" title="Desktop notification when this run finishes">
        <input type="checkbox" data-facfield="notify_desktop" ${f.notify_desktop ? 'checked' : ''}> Notify</label>
      <label class="pin-toggle fac-notify" title="Email when this run finishes (needs your swgtracker.com account email)">
        <input type="checkbox" data-facfield="notify_email" ${f.notify_email ? 'checked' : ''}> Email</label>
    </div>
  </div>`;
}

// grid view: a compact monitor table — editing happens in card view
function facGridHtml(items) {
  const rowFor = (f) => {
    const st = facStatus(f), dur = facDuration(f);
    return `<tr class="fac-${st}" data-facid="${f.id}" data-facstate="${st}" draggable="true">
      <td class="pin-cell fac-sel-cell"><input type="checkbox" class="fac-sel" data-selid="${f.id}"${facState.checked.has(String(f.id)) ? ' checked' : ''}></td>
      <td class="col-name" title="${escapeHtml([facLoc(f), f.tags].filter(Boolean).join(' · '))}">${escapeHtml(f.name)}${typeof facUpGridFlag === 'function' ? facUpGridFlag(f) : ''}</td>
      <td class="col-text">${escapeHtml(f.owner || '—')}</td>
      <td><span class="fac-badge">${st === 'running' ? '<i class="fa-solid fa-gear fac-gear"></i> ' : ''}${st.toUpperCase()}</span>${typeof smChipHtml === 'function' ? smChipHtml(f, true) : ''}</td>
      <td class="col-name">${escapeHtml(f.product || '—')}</td>
      <td class="col-num">${f.quantity ? fmtNum(f.quantity) : '—'}</td>
      <td class="col-num fac-units">${f.started_at ? fmtNum(facUnitsDone(f)) : '—'}</td>
      <td class="fac-progcell">${f.started_at
        ? `<div class="fac-track fac-track-grid"><div class="fac-fill" style="width:${Math.min(100, facElapsed(f) / Math.max(1, dur) * 100).toFixed(1)}%"></div></div>
           <span class="fac-gridpct">${Math.min(100, Math.round(facElapsed(f) / Math.max(1, dur) * 100))}%</span>`
        : '<span class="stat_off">—</span>'}</td>
      <td class="col-num">${f.time_value ? `${f.time_value}${f.time_unit}` : '—'}</td>
      <td>${dur ? facFmtDur(dur) : '—'}</td>
      <td>${f.started_at ? facEta(f) : '—'}</td>
      <td class="fac-remaining">${st === 'done' ? 'Done' : f.started_at ? facFmtDur(facDue(f) - facNow()) : '—'}</td>
      <td class="col-actions">${f.started_at
        ? `${st === 'done' ? '' : f.paused_at
             ? `<button class="btn btn-icon" data-facresume="${f.id}" title="Resume the run"><i class="fa-solid fa-play"></i></button>`
             : `<button class="btn btn-icon" data-facpause="${f.id}" title="Pause — freeze the countdown"><i class="fa-solid fa-pause"></i></button>`}
           <button class="btn btn-icon" data-facdone="${f.id}" title="Done — end this run"><i class="fa-solid fa-xmark"></i></button>`
        : `<button class="btn btn-icon" data-facstart="${f.id}" title="Start the run"><i class="fa-solid fa-play"></i></button>`}
        <button class="btn btn-icon" data-facclone="${f.id}" title="Duplicate — same setup, ready to start"><i class="fa-solid fa-clone"></i></button>
        <button class="btn btn-icon${facState.gridEdit === String(f.id) ? ' open' : ''}" data-facedit="${f.id}" title="Edit"><i class="fa-solid fa-pen"></i></button>
        <button class="btn btn-icon" data-facremove="${f.id}" title="Remove factory"><i class="fa-solid fa-trash-can"></i></button></td>
    </tr>`;
  };
  // folders nest (#65): depth-first, and a folded folder hides everything inside it
  const all = grpSections(facState.groups, items, (f) => f.group_id, true);
  const sections = grpUnfolded(all, facState.collapsed);
  const FAC_GRID_COLS = 13; // checkbox + 11 data columns (incl. Progress) + actions
  const rows = sections.map((s) => {
    const collapsed = facState.collapsed.has(s.key);
    // a subfolder's rows carry its depth: the indent rail on the first cell ties them to it
    const rowHtml = (f) => (s.depth ? rowFor(f).replace('<tr ', `<tr data-gdepth="${Math.min(s.depth, 2)}" `) : rowFor(f));
    return ((s.key !== 'un' || all.length > 1)
      ? grpTableHeaderHtml(s.key, s.name, s.items.length, collapsed, s.key !== 'un', FAC_GRID_COLS, 'col-actions', s.key !== 'un', true, grpNestInfo(s)) : '')
      + (collapsed ? '' : s.items.map(rowHtml).join(''));
  }).join('');
  return `<div class="table-wrap"><table class="data-grid"><thead><tr>
    <th class="pin-cell"><input type="checkbox" id="fac-selall" title="Select every visible factory"></th>
    <th class="col-name">Factory</th><th class="col-text">Owner</th>
    <th>Status</th><th class="col-name">Product</th>
    <th class="col-num">Qty</th><th class="col-num">Made</th><th>Progress</th><th class="col-num">Per unit</th><th>Run time</th>
    <th>Est. done</th><th>Remaining</th><th></th></tr></thead><tbody>${rows}</tbody></table></div>`;
}

// the history combobox panel: type-filter chips + matching runs, each row
// pickable, taggable (type select) and deletable. Rebuilt in place on every
// keystroke/chip click so the search input never loses focus.
function facHistMenuHtml() {
  const q = facState.histQuery.trim().toLowerCase();
  const usedTypes = FAC_RUN_TYPES.filter((t) => facState.history.some((h) => h.run_type === t));
  let items = facState.history;
  if (facState.histType) items = items.filter((h) => h.run_type === facState.histType);
  if (q) items = items.filter((h) => String(h.product || '').toLowerCase().includes(q));
  const chips = usedTypes.length ? `<div class="fac-hist-chips">
      <span class="fac-tag${!facState.histType ? ' active' : ''}" data-fachistchip="">All</span>
      ${usedTypes.map((t) =>
        `<span class="fac-tag${facState.histType === t ? ' active' : ''}" data-fachistchip="${t}">${t}</span>`).join('')}
    </div>` : '';
  const rows = items.map((h) => `
    <div class="fac-hist-item" data-fachistpick="${h.id}">
      <span class="fac-hist-prod">${escapeHtml(h.product)}</span>
      <span class="fac-hist-sub">${fmtNum(h.quantity)} @ ${h.time_value}${h.time_unit}</span>
      <select class="form-select filter-select fac-hist-type" data-fachisttype="${h.id}" title="Tag this run's type">
        <option value="">type…</option>
        ${FAC_RUN_TYPES.map((t) => `<option value="${t}"${h.run_type === t ? ' selected' : ''}>${t}</option>`).join('')}
      </select>
      <button class="fac-hist-del" data-fachistdel="${h.id}" title="Forget this run"><i class="fa-solid fa-trash-can"></i></button>
    </div>`).join('');
  return chips + (rows || '<div class="empty-state is-compact">Nothing matches that search.</div>');
}

function facRefreshHistMenu() {
  const menu = document.querySelector(`[data-fachistmenu="${facState.histOpen}"]`);
  if (menu) { menu.hidden = false; menu.innerHTML = facHistMenuHtml(); }
}

// selection bar + select-all + group checkboxes track the checked set
function facSyncSel() {
  const n = facState.checked.size;
  const bar = $('#fac-selbar');
  if (bar) {
    bar.hidden = !n;
    if (n) $('#fac-selbar-n').textContent = `${n} selected`;
  }
  const vis = [...document.querySelectorAll('#fac-list .fac-sel')].map((x) => x.dataset.selid);
  const on = vis.filter((id) => facState.checked.has(id)).length;
  const all = $('#fac-selall');
  if (all) {
    all.checked = vis.length > 0 && on === vis.length;
    all.indeterminate = on > 0 && on < vis.length;
  }
  document.querySelectorAll('#fac-list [data-grpselect]').forEach((cb) => {
    const inFolder = grpMemberTest(facState.groups, cb.dataset.grpselect);   // subfolders' too
    const members = facState.items.filter((f) => inFolder(f.group_id));
    const sel = members.filter((f) => facState.checked.has(String(f.id))).length;
    cb.checked = members.length > 0 && sel === members.length;
    cb.indeterminate = sel > 0 && sel < members.length;
  });
}

function facUpdateViewToggle() {
  const btn = $('#fac-viewtoggle');
  const grid = facState.view === 'grid';
  btn.innerHTML = `<i class="fa-solid ${grid ? 'fa-grip-vertical' : 'fa-table-cells-large'}"></i>`; // same pair as Lab
  btn.title = grid ? 'Switch to card view' : 'Switch to grid view';
}

// A re-render rebuilds every card, which used to drop the caret — tabbing
// Product → Duration → … landed nowhere (Ideas #70, Canda). Remember which
// card field had focus (by factory + field) and put it back afterwards.
const FAC_FOCUS_ATTRS = ['data-facfield', 'data-facwp', 'data-fachistq'];
function facFocusKey() {
  const el = document.activeElement;
  const card = el && el.closest && el.closest('#fac-list [data-facid]');
  if (!card) return null;
  const attr = FAC_FOCUS_ATTRS.find((a) => el.hasAttribute(a));
  if (!attr) return null;
  let sel = null;
  try { sel = el.selectionStart != null ? [el.selectionStart, el.selectionEnd] : null; } catch (_) { /* select/checkbox */ }
  return { id: card.dataset.facid, attr, val: el.getAttribute(attr), sel };
}
function facFocusRestore(k) {
  if (!k) return;
  const card = document.querySelector(`#fac-list [data-facid="${CSS.escape(k.id)}"]`);
  const el = card && card.querySelector(`[${k.attr}="${CSS.escape(k.val)}"]`);
  if (!el || el.disabled) return;
  el.focus({ preventScroll: true });
  if (k.sel) { try { el.setSelectionRange(k.sel[0], k.sel[1]); } catch (_) { /* not a text input */ } }
}

function renderFactories() {
  // never re-render mid-press: clicking Start right after typing a value fires
  // blur → change → render, which destroyed the button under the cursor and
  // swallowed the click ("you have to press Start twice"). Defer instead; the
  // pointerup/dragend listeners in initFactories flush the queued render.
  if (facState._press) { facState._renderQueued = true; return; }
  $('#fac-empty').hidden = !!facState.items.length;
  $('#fac-empty').classList.toggle('is-below', (facState.groups || []).length > 0);

  // tag cloud builds from EVERY factory (not the filtered set — else you
  // couldn't click a filter back off) and doubles as the filter UI
  const allTags = [...new Set(facState.items.flatMap(facTags))];
  if (facState.tagFilter && !allTags.includes(facState.tagFilter)) facState.tagFilter = null;
  const bar = $('#fac-tagbar');
  bar.hidden = !allTags.length;
  bar.innerHTML = allTags.length
    ? '<span class="fac-tagbar-label"><i class="fa-solid fa-tags"></i></span>'
      + allTags.map((t) => `<span class="fac-tag${facState.tagFilter === t ? ' active' : ''}"
          data-factag="${escapeHtml(t)}">${escapeHtml(t)}</span>`).join('')
    : '';
  const items = facState.tagFilter
    ? facState.items.filter((f) => facTags(f).includes(facState.tagFilter))
    : facState.items;
  const allSecs = grpSections(facState.groups, items, (f) => f.group_id, true);
  const sections = grpUnfolded(allSecs, facState.collapsed);   // a folded folder hides its subfolders (#65)
  const keep = facFocusKey();

  if (facState.view === 'grid') {
    // the edit dialog hosts the regular card and lives INSIDE #fac-list so
    // every delegated card handler (fields, history, actions) works unchanged
    const ef = facState.gridEdit && facState.items.find((x) => String(x.id) === facState.gridEdit);
    if (facState.gridEdit && !ef) facState.gridEdit = null; // factory got removed
    $('#fac-list').innerHTML = facGridHtml(items) + (ef ? `
      <div class="key-gate fac-editdlg" data-faceditbg>
        <div class="fac-editdlg-card">${facCardHtml(ef, true)}
          <div class="fac-editdlg-foot"><button class="btn btn-sm btn-outline-secondary" data-faceditclose>Close</button></div>
        </div>
      </div>` : '');
  } else {
    $('#fac-list').innerHTML = sections.map((s) => {
      const collapsed = facState.collapsed.has(s.key);
      const body = `<div class="fac-cards" data-facgroup="${s.key}"${collapsed ? ' hidden' : ''}>${s.items.map((f) => facCardHtml(f)).join('')}</div>`;
      // groups render as contained panels (header caps the box); a lone
      // Unfiled section stays chromeless — same as before groups existed
      return (s.key !== 'un' || allSecs.length > 1)
        ? grpSecHtml(s, grpHeaderHtml(s.key, s.name, s.items.length, collapsed, 'factories', grpNestInfo(s)), body)
        : body;
    }).join('');
  }
  facFocusRestore(keep);
  facUpdateViewToggle();
  facCacheForNotify();
  facSyncSel();
  if (typeof facReadyPaint === 'function') facReadyPaint();   // Advanced tools: parts ready? (factories-ready.js)

  // spotlight the card "Manufacture" just filled, once, then let it fade
  if (facState.flashId) {
    const el = document.querySelector(`#fac-list [data-facid="${facState.flashId}"]`);
    if (el) {
      facState.flashId = null;
      el.scrollIntoView({ block: 'center' });
      el.classList.add('fac-flash');
      setTimeout(() => el.classList.remove('fac-flash'), 1800);
    }
  }
}

// light per-second refresh of the moving parts only (full re-render would
// fight the user's typing)
function facTick() {
  if (!$('#page-factories').classList.contains('active')) return;
  let needsFull = false;
  for (const f of facState.items) {
    // a grid row and its inline edit card both carry the id — tick them all
    const els = document.querySelectorAll(`#fac-list [data-facid="${f.id}"]`);
    if (!els.length || !f.started_at) continue;
    const st = facStatus(f);
    for (const card of els) {
      if (card.dataset.facstate !== st) { needsFull = true; continue; } // crossed the finish line
      const dur = facDuration(f);
      const rem = card.querySelector('.fac-remaining');
      if (rem && st === 'running') rem.textContent = facFmtDur(facDue(f) - facNow());
      // while paused only the ETA moves (the finish line slides out as you wait)
      const eta = card.querySelector('.fac-eta');
      if (eta && st === 'paused') eta.textContent = facEta(f);
      const fill = card.querySelector('.fac-fill');
      if (fill) fill.style.width = `${Math.min(100, facElapsed(f) / Math.max(1, dur) * 100).toFixed(1)}%`;
      const pct = card.querySelector('.fac-pct');
      if (pct) pct.textContent = `${Math.min(100, Math.round(facElapsed(f) / Math.max(1, dur) * 100))}%`;
      const el = card.querySelector('.fac-elapsed');
      if (el) el.textContent = `Elapsed: ${facFmtDur(facElapsed(f))}${f.paused_at ? ' · paused' : ''}`;
      const un = card.querySelector('.fac-units');
      if (un) {
        un.textContent = card.tagName === 'TR'
          ? fmtNum(facUnitsDone(f))
          : `${fmtNum(facUnitsDone(f))} / ${fmtNum(f.quantity)}`;
      }
    }
  }
  if (needsFull) renderFactories();
}

// ---- data -----------------------------------------------------------------

async function loadFactories() {
  if (!facState.viewLoaded) {
    facState.viewLoaded = true;
    try {
      const cfg = await api().get_config();
      if (cfg.ok && (cfg.data.fac_view === 'grid' || cfg.data.fac_view === 'cards')) {
        facState.view = cfg.data.fac_view;
      }
    } catch (_) { /* default view */ }
  }
  $('#fac-loading').hidden = false;
  let res;
  let groups = facState.groups;
  try {
    [res, groups] = await Promise.all([
      apiFetch('GET', 'api/factories.php', { params: { action: 'list' } }),
      grpList('factory'),
    ]);
  } catch (e) { res = { ok: false, error: String(e) }; }
  facState.groups = groups || [];
  $('#fac-loading').hidden = true;
  if (!res.ok || !res.data) {
    $('#fac-empty').hidden = false;
    $('#fac-empty').innerHTML = `Couldn't load factories: ${escapeHtml(res.error || 'server error')}`
      + ' — the site may need its update deployed.';
    checkAuthError(res.error);
    return;
  }
  facState.items = res.data.factories || [];
  facState.history = res.data.history || [];
  facState.costRuns = res.data.cost_runs || [];   // older site: none
  facState.unitCosts = res.data.unit_costs || {};
  renderFactories();
  clearInterval(facState.timer);
  facState.timer = setInterval(facTick, 1000);
  navAttnSweep(); // clearing a run should drop the sidebar pill right away
  // game mail (Ideas #85, structure-mail.js): unmatched strip, starter banner, mailed finishes
  if (typeof smLoadUnmatched === 'function') smLoadUnmatched('factories');
  if (typeof smNotify === 'function') smNotify(facState.items);
}

// "Primus layers" -> "Primus layers #2" (#3, #4 … skipping taken names) —
// same convention as the harvester clone
function facCloneName(base) {
  const stem = String(base || '').replace(/\s*#\d+$/, '').trim() || 'Factory';
  const names = new Set(facState.items.map((x) => String(x.name || '').toLowerCase()));
  let n = 2;
  while (names.has(`${stem.toLowerCase()} #${n}`)) n += 1;
  return `${stem} #${n}`;
}

// four Primus runs = set one up, duplicate three times. Copies the whole
// SETUP (product/time/qty/owner/spot/tags/group/notify) — never the run state.
async function facClone(f) {
  const res = await facPost({ action: 'save', factory: {
    name: facCloneName(f.name),
    owner: f.owner || '',
    product: f.product || '',
    schematic_id: f.schematic_id || '',
    time_value: f.time_value || null,
    time_unit: f.time_unit || 's',
    quantity: f.quantity || null,
    planet: f.planet || '',
    x: f.x != null ? f.x : null,
    y: f.y != null ? f.y : null,
    tags: f.tags || '',
    group_id: f.group_id || null,
    notify_desktop: f.notify_desktop ? 1 : 0,
    notify_email: f.notify_email ? 1 : 0,
  } });
  if (res.ok) {
    // power/maintenance RATES carry over (same kind of factory); the pools
    // themselves are the new factory's own — set them when you fill it
    const rates = {};
    ['power', 'maint'].forEach((p) => { if (Number(f[`${p}_rate`]) > 0) rates[`${p}_rate`] = Number(f[`${p}_rate`]); });
    if (Object.keys(rates).length && res.data && res.data.id) await facPost({ action: 'upkeep', id: res.data.id, ...rates });
    toast(`Duplicated — ${facCloneName(f.name)} is ready to start`);
    loadFactories();
  }
}

async function facStartRun(f) {
  clearTimeout(facState.saveTimers[f.id]);
  await facPost({ action: 'save', factory: f });   // capture any unsaved edits
  const res = await facPost({ action: 'start', id: f.id });
  if (res.ok) {
    if (typeof facUpStartWarn === 'function') facUpStartWarn(f);   // won't finish on what's loaded (factories-upkeep.js)
    loadFactories();
  }
  return res;
}

async function facPost(body) {
  try {
    const res = await apiFetch('POST', 'api/factories.php', { data: body });
    if (!res.ok) toast(res.error || 'Factory update failed', false);
    return res;
  } catch (e) { toast(String(e), false); return { ok: false }; }
}

function facSaveSoon(f) {
  clearTimeout(facState.saveTimers[f.id]);
  facState.saveTimers[f.id] = setTimeout(() => facPost({ action: 'save', factory: f }), 600);
}

// ---- desktop notification (runs app-wide, not just on this page) ----------

function facCacheForNotify() {
  const cache = facState.items
    .filter((f) => f.started_at && f.notify_desktop && !f.paused_at)  // paused = no fixed due time
    .map((f) => ({ id: f.id, name: f.name, product: f.product, quantity: f.quantity, due: facDue(f), started_at: f.started_at }));
  try { localStorage.setItem('fac_notify_cache', JSON.stringify(cache)); } catch (_) {}
}

function facNotifySweep() {
  let cache = [];
  try { cache = JSON.parse(localStorage.getItem('fac_notify_cache') || '[]'); } catch (_) {}
  if (!cache.length) return;
  let fired = {};
  try { fired = JSON.parse(localStorage.getItem('fac_notify_fired') || '{}'); } catch (_) {}
  const now = facNow();
  for (const f of cache) {
    const key = `${f.id}:${f.started_at}`; // a restarted run notifies again
    // freshness window: localStorage can reset with the shell, so the fired-set
    // alone can't stop a relaunch from re-announcing a long-done run
    if (now >= f.due && now - f.due < 600 && !fired[key]) {
      fired[key] = 1;
      appLocalAlert(`Factory ${f.name} is done`,
        `${fmtNum(f.quantity)} × ${f.product || 'items'} ready to collect`);
    }
  }
  try { localStorage.setItem('fac_notify_fired', JSON.stringify(fired)); } catch (_) {}
}

// ---- events ---------------------------------------------------------------

function initFactories() {
  setInterval(facNotifySweep, 30000); // app-wide: fires even off-page
  if (typeof initFacReady === 'function') initFacReady();   // Advanced tools readiness (factories-ready.js)

  // press tracking for the deferred-render guard in renderFactories(). The
  // flush runs a tick later so the click dispatches against the OLD dom first;
  // dragend/pointercancel also clear it (a native drag eats the pointerup).
  const facEndPress = () => {
    facState._press = false;
    if (facState._renderQueued) {
      facState._renderQueued = false;
      setTimeout(renderFactories, 0);
    }
  };
  document.addEventListener('pointerdown', () => { facState._press = true; }, true);
  document.addEventListener('pointerup', facEndPress, true);
  document.addEventListener('pointercancel', facEndPress, true);
  document.addEventListener('dragend', facEndPress, true);

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && facState.gridEdit) {
      facState.gridEdit = null;
      renderFactories();
    }
  });
  $('[data-refresh="factories"]').addEventListener('click', loadFactories);

  $('#fac-viewtoggle').addEventListener('click', () => {
    facState.view = facState.view === 'grid' ? 'cards' : 'grid';
    try { api().set_config('fac_view', facState.view); } catch (_) {}
    renderFactories();
  });

  $('#fac-tagbar').addEventListener('click', (e) => {
    const t = e.target.closest('[data-factag]');
    if (!t) return;
    facState.tagFilter = facState.tagFilter === t.dataset.factag ? null : t.dataset.factag;
    renderFactories();
  });

  // history combobox: opens on focus, filters as you type, closes on outside click
  $('#fac-list').addEventListener('focusin', (e) => {
    const q = e.target.closest('[data-fachistq]');
    if (q && facState.histOpen !== q.dataset.fachistq) {
      facState.histOpen = q.dataset.fachistq;
      facState.histQuery = q.value || '';
      facState.histType = '';
      facRefreshHistMenu();
    }
  });
  $('#fac-list').addEventListener('input', (e) => {
    const q = e.target.closest('[data-fachistq]');
    if (q) {
      facState.histQuery = q.value;
      facRefreshHistMenu();
    }
  });
  document.addEventListener('click', (e) => {
    // a chip click re-renders the menu first, so its target is detached — not an outside click
    if (facState.histOpen && e.target.isConnected && !e.target.closest('.fac-histbox')) {
      facState.histOpen = null;
      document.querySelectorAll('[data-fachistmenu]').forEach((m) => { m.hidden = true; });
    }
  });

  // New Group (top level) or a header's New subgroup (#65) — the shared nesting kit
  const facNewGroup = (parentKey) => grpNewFolder({ kind: 'factory', groups: facState.groups,
    collapsed: facState.collapsed, parentKey, listSel: '#fac-list', render: renderFactories });
  $('#fac-newgroup').addEventListener('click', () => facNewGroup());

  $('#fac-add').addEventListener('click', async () => {
    const n = facState.items.length + 1;
    const res = await facPost({ action: 'save', factory: { name: `Factory ${n}`, time_unit: 's', notify_desktop: 1 } });
    if (res.ok) loadFactories();
  });

  $('#fac-list').addEventListener('change', (e) => {
    const card = e.target.closest('[data-facid]');
    if (!card) return;
    const f = facState.items.find((x) => String(x.id) === card.dataset.facid);
    if (!f) return;
    const ht = e.target.closest('[data-fachisttype]');
    if (ht) {
      const h = facState.history.find((x) => String(x.id) === ht.dataset.fachisttype);
      if (h) {
        h.run_type = ht.value;
        facPost({ action: 'history_type', id: h.id, run_type: ht.value });
        facRefreshHistMenu(); // chip set may have changed
      }
      return;
    }
    if (e.target.hasAttribute('data-facwp')) {
      const m = e.target.value.trim().match(/-?\d+/g) || [];
      f.x = m.length > 0 ? parseInt(m[0], 10) : null;
      f.y = m.length > 1 ? parseInt(m[1], 10) : null;
      facSaveSoon(f);
      setTimeout(renderFactories, 0);
      return;
    }
    const field = e.target.dataset.facfield;
    if (!field) return;
    f[field] = e.target.type === 'checkbox' ? (e.target.checked ? 1 : 0)
      : field === 'quantity' ? safeInt(e.target.value)
      : field === 'time_value' ? (parseFloat(e.target.value) || 0)
      : field === 'group_id' ? (e.target.value ? Number(e.target.value) : null)
      : e.target.value;
    if (field === 'product') f.schematic_id = '';   // a new product = match its schematic afresh
    facSaveSoon(f);
    // change (not input) = a committed edit, so a re-render never fights typing
    // deferred a tick: a Tab out of the field fires change BEFORE focus moves,
    // so rendering now would destroy the field focus is heading to (Ideas #70)
    if (['time_value', 'time_unit', 'quantity', 'group_id', 'owner', 'tags', 'planet'].includes(field)) setTimeout(renderFactories, 0);
    if (field === 'notify_desktop') facCacheForNotify();
    if (field === 'product' && typeof facReadyPaint === 'function') facReadyPaint();
  });

  $('#fac-list').addEventListener('mousedown', (e) => {
    facState._bgDown = e.target.hasAttribute && e.target.hasAttribute('data-faceditbg');
  });
  // grid-view selection: checkboxes + select-all + shift ranges + group-select;
  // the bar bulk-adds tags (merge, never replace)
  $('#fac-list').addEventListener('click', (e) => {
    const cb = e.target.closest('.fac-sel');
    if (!cb) return;
    const fid = cb.dataset.selid;
    if (e.shiftKey && facState.lastSel && facState.lastSel !== fid) {
      const vis = [...document.querySelectorAll('#fac-list .fac-sel')].map((x) => x.dataset.selid);
      const a = vis.indexOf(facState.lastSel), b = vis.indexOf(fid);
      if (a >= 0 && b >= 0) {
        const on = cb.checked;
        vis.slice(Math.min(a, b), Math.max(a, b) + 1)
          .forEach((id) => { if (on) facState.checked.add(id); else facState.checked.delete(id); });
        renderFactories();
        facState.lastSel = fid;
        return;
      }
    }
    if (cb.checked) facState.checked.add(fid);
    else facState.checked.delete(fid);
    facState.lastSel = fid;
    facSyncSel();
  });
  $('#fac-list').addEventListener('change', (e) => {
    if (e.target.closest('#fac-selall')) {
      const vis = [...document.querySelectorAll('#fac-list .fac-sel')].map((x) => x.dataset.selid);
      if (e.target.checked) vis.forEach((id) => facState.checked.add(id));
      else vis.forEach((id) => facState.checked.delete(id));
      renderFactories();
      return;
    }
    const gs = e.target.closest('[data-grpselect]');
    if (!gs) return;
    const inFolder = grpMemberTest(facState.groups, gs.dataset.grpselect);   // subfolders' too
    facState.items.filter((f) => inFolder(f.group_id))
      .forEach((f) => {
        if (gs.checked) facState.checked.add(String(f.id));
        else facState.checked.delete(String(f.id));
      });
    renderFactories();
  });
  $('#fac-bulk-apply').addEventListener('click', async () => {
    const addTags = $('#fac-bulk-tags').value.trim();
    if (!addTags || !facState.checked.size) return;
    const rows = facState.items.filter((f) => facState.checked.has(String(f.id)));
    for (const f of rows) {
      f.tags = mergeTags(f.tags, addTags);
      await facPost({ action: 'save', factory: f });
    }
    toast(`Tagged ${rows.length} factor${rows.length === 1 ? 'y' : 'ies'}`);
    facState.checked.clear();
    $('#fac-bulk-tags').value = '';
    renderFactories();
  });
  $('#fac-bulk-tags').addEventListener('keydown', (e) => { if (e.key === 'Enter') $('#fac-bulk-apply').click(); });
  $('#fac-sel-clear').addEventListener('click', () => {
    facState.checked.clear();
    renderFactories();
  });

  // folder headers: the shared gold-standard wiring (collapse anywhere,
  // rename, delete, drag-to-reorder)
  grpWireGroups('#fac-list', {
    groups: () => facState.groups,
    collapsed: () => facState.collapsed,
    render: renderFactories,
    onDelete: async (key) => {
      const gid = safeInt(key);
      const res = await grpApi({ action: 'remove', id: gid });
      if (res.ok) {   // its factories and subfolders move up to the folder above
        facState.groups = grpDropFolder(facState.groups, gid, facState.items);
        renderFactories();
      }
    },
    onSubgroup: (key) => facNewGroup(key),
    onNest: (key, parentKey) => grpNestMove(facState.groups, facState.collapsed, key, parentKey),
  });

  $('#fac-list').addEventListener('click', async (e) => {
    const wpc = e.target.closest('[data-facwpcopy]');
    if (wpc) {
      const f = facState.items.find((x) => String(x.id) === wpc.dataset.facwpcopy);
      if (f && f.x != null && f.y != null) {
        const cmd = ['/waypoint', String(f.planet || '').toLowerCase(), f.x, f.y, f.name]
          .filter((p) => p !== '').join(' ');
        try {
          await navigator.clipboard.writeText(cmd);
          toast(`Copied — paste in game: ${cmd}`);
        } catch (_) { toast('Clipboard copy failed', false); }
      }
      return;
    }
    const chip = e.target.closest('[data-fachistchip]');
    if (chip) {
      facState.histType = chip.dataset.fachistchip;
      facRefreshHistMenu();
      return;
    }
    const hdel = e.target.closest('[data-fachistdel]');
    if (hdel) {
      const id = safeInt(hdel.dataset.fachistdel);
      facState.history = facState.history.filter((h) => h.id !== id);
      facPost({ action: 'history_remove', id });
      facRefreshHistMenu();
      return;
    }
    if (e.target.closest('.fac-hist-type')) return; // opening the type select ≠ picking the run
    const pick = e.target.closest('[data-fachistpick]');
    if (pick) {
      const h = facState.history.find((x) => String(x.id) === pick.dataset.fachistpick);
      const card = pick.closest('[data-facid]');
      const f = card && facState.items.find((x) => String(x.id) === card.dataset.facid);
      if (h && f) {
        Object.assign(f, { product: h.product, time_value: h.time_value, time_unit: h.time_unit, quantity: h.quantity, schematic_id: '' });
        facState.histOpen = null;
        facPost({ action: 'save', factory: f }).then(() => renderFactories());
      }
      return;
    }
    const ged = e.target.closest('[data-facedit]');
    if (ged) {
      facState.gridEdit = facState.gridEdit === ged.dataset.facedit ? null : ged.dataset.facedit;
      renderFactories();
      return;
    }
    // dialog close: backdrop click or the Close button. Backdrop only counts
    // when the press STARTED there — a text-selection swipe ending on the
    // overlay must not close the dialog (see bindBackdropClose in shared.js;
    // this dialog re-renders, so it tracks mousedown via delegation instead)
    if ((e.target.hasAttribute('data-faceditbg') && facState._bgDown) || e.target.closest('[data-faceditclose]')) {
      facState.gridEdit = null;
      renderFactories();
      return;
    }
    const det = e.target.closest('[data-facdetails]');
    if (det) {
      const k = det.dataset.facdetails;
      facState.detailsOpen.has(k) ? facState.detailsOpen.delete(k) : facState.detailsOpen.add(k);
      renderFactories();
      return;
    }
    if (e.target.closest('.grp-hd')) return; // folder headers belong to the shared wiring
    const start = e.target.closest('[data-facstart]');
    if (start) {
      const f = facState.items.find((x) => String(x.id) === start.dataset.facstart);
      if (!f) return;
      if (!(Number(f.time_value) > 0) || !(Number(f.quantity) > 0)) {
        toast('Set the per-unit time and quantity first', false);
        return;
      }
      // Advanced tools: a run whose schematic takes parts opens the readiness check first
      // — it starts the run itself (factories-ready.js)
      if (typeof facReadyGate === 'function' && await facReadyGate(f)) return;
      await facStartRun(f);
      return;
    }
    const clone = e.target.closest('[data-facclone]');
    if (clone) {
      const f = facState.items.find((x) => String(x.id) === clone.dataset.facclone);
      if (f) facClone(f);
      return;
    }
    const pause = e.target.closest('[data-facpause]');
    const resume = e.target.closest('[data-facresume]');
    if (pause || resume) {
      const res = await facPost({
        action: pause ? 'pause' : 'resume',
        id: safeInt((pause || resume).dataset.facpause || (pause || resume).dataset.facresume),
      });
      if (res.ok) loadFactories();
      return;
    }
    const done = e.target.closest('[data-facdone]');
    const reset = e.target.closest('[data-facreset]');
    if (done || reset) {
      // Done ENDS the run (collect & clear); Reset ends it and immediately
      // starts a fresh identical one (same product/time/quantity) — they used
      // to both just stop, which read as two buttons doing one thing
      // (Philosophy's question). Armed first so a stray click never kills a
      // countdown. Cards swap in a text label; grid rows just pulse.
      if (done && !(done.closest('tr')
        ? confirmArm(done, 'Click again to end this run')
        : confirmArmLabeled(done, 'End run?'))) return;
      if (reset && !confirmArmLabeled(reset, 'Restart run?')) return;
      const id = safeInt((done || reset).dataset.facdone || (done || reset).dataset.facreset);
      // what came off the line, read before the stop clears the clock — Done offers it to
      // the factory's hopper in My Components (components.js)
      const f = facState.items.find((x) => safeInt(x.id) === id);
      const made = f && done ? facUnitsDone(f) : 0;
      const res = await facPost({ action: 'stop', id });
      if (res.ok) {
        if (reset) {
          const r2 = await facPost({ action: 'start', id });
          toast(r2.ok ? 'Run restarted from the top' : (r2.error || 'Stopped, but the restart failed'), r2.ok);
        } else if (made > 0 && String(f.product || '').trim() && typeof cmpCollectRun === 'function') {
          const run = { ...f };
          toastAction(`Nice haul — ${fmtNum(made)} × ${String(f.product).trim()}`, 'Add to hopper', () => cmpCollectRun(run, made));
        } else {
          toast('Nice haul — run cleared');
        }
        loadFactories();
      }
      return;
    }
    const rm = e.target.closest('[data-facremove]');
    if (rm) {
      const f = facState.items.find((x) => String(x.id) === String(rm.dataset.facremove));
      const running = f && facStatus(f) === 'running';
      const ok = await confirmDialog({
        title: 'Remove factory?',
        message: `${(f && f.name) || 'This factory'} will be removed from your list${running ? ", and its current run will stop" : ''}. This can't be undone.`,
        confirmLabel: 'Remove',
      });
      if (!ok) return;
      const res = await facPost({ action: 'remove', id: safeInt(rm.dataset.facremove) });
      if (res.ok) loadFactories();
    }
  });

  // drag to reorder
  $('#fac-list').addEventListener('dragstart', (e) => {
    if (e.target.closest('.fac-sel-cell')) { e.preventDefault(); return; } // checkbox stays clickable
    const card = e.target.closest('[data-facid]');
    if (!card) return;
    facState.dragId = card.dataset.facid;
    card.classList.add('fac-dragging');
    if (facState.checked.has(card.dataset.facid) && facState.checked.size > 1) {
      const ghost = document.createElement('div');
      ghost.className = 'stk-drag-ghost';
      ghost.textContent = `${facState.checked.size} factories`;
      document.body.appendChild(ghost);
      e.dataTransfer.setDragImage(ghost, -12, -8);
      setTimeout(() => ghost.remove(), 0);
    }
  });
  $('#fac-list').addEventListener('dragover', (e) => {
    e.preventDefault();
    const dragging = document.querySelector('.fac-dragging');
    if (!dragging) return;
    const over = e.target.closest('[data-facid]');
    if (over && over !== dragging) {
      const rect = over.getBoundingClientRect();
      over.parentNode.insertBefore(dragging, e.clientY < rect.top + rect.height / 2 ? over : over.nextSibling);
      return;
    }
    // hovering a group's empty space (or an empty group) → drop at its end;
    // hovering the section HEADER files into that section too
    const hd = e.target.closest('[data-grpkey]');
    if (hd && hd.tagName === 'TR') {  // grid view header row → land right under it
      hd.parentNode.insertBefore(dragging, hd.nextSibling);
      return;
    }
    const cont = hd
      ? document.querySelector(`#fac-list [data-facgroup="${hd.dataset.grpkey}"]`)
      : e.target.closest('[data-facgroup]');
    if (cont && dragging.parentNode !== cont) cont.appendChild(dragging);
  });
  $('#fac-list').addEventListener('dragend', async () => {
    const dragging = document.querySelector('.fac-dragging');
    dragging?.classList.remove('fac-dragging');
    // dropped inside a different group's section → the card adopts that group
    if (dragging) {
      const f = facState.items.find((x) => String(x.id) === dragging.dataset.facid);
      const cont = dragging.closest('[data-facgroup]');
      let key = cont ? cont.dataset.facgroup : null;
      if (!key && dragging.tagName === 'TR') {  // grid view: section = nearest header above
        let p = dragging.previousElementSibling;
        while (p && !p.hasAttribute('data-grpkey')) p = p.previousElementSibling;
        key = p ? p.dataset.grpkey : 'un';
      }
      if (f && key) {
        const gid = key === 'un' ? null : safeInt(key);
        // the dragged card being checked pulls the whole checked set with it
        const ids = facState.checked.has(String(f.id)) && facState.checked.size > 1
          ? [...facState.checked] : [String(f.id)];
        const movers = facState.items.filter((x) =>
          ids.includes(String(x.id)) && (x.group_id || null) !== gid);
        movers.forEach((x) => { x.group_id = gid; }); // optimistic
        for (const x of movers) await facPost({ action: 'save', factory: x });
        if (movers.length > 1) toast(`Filed ${movers.length} factories`);
      }
    }
    const ids = [...document.querySelectorAll('#fac-list [data-facid]')]
      .filter((c) => !c.closest('.fac-editdlg'))  // the dialog's card duplicates the id
      .map((c) => safeInt(c.dataset.facid));
    facState.items.sort((a, b) => ids.indexOf(a.id) - ids.indexOf(b.id));
    await facPost({ action: 'reorder', ids });
    renderFactories(); // snap into the (possibly new) section cleanly
  });
}
