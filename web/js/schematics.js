/* Schematics page — mirrors src/gui/schematics_tab.py.
   Search + pinned-only grid; click a row to load its best-resource detail. */

// sortField null = the default most-viewed order
const schState = { page: 1, pinned: new Set(), rows: [], sortField: null, sortOrder: 'ASC',
  view: localStorage.getItem('sch-view') || 'list',   // 'list' | 'cards' (3D grid, like the site)
  subcategory: '',                                    // breadcrumb navigation filter
  modelIds: null };                                   // Set of schematic ids with a .glb, null = not fetched

// the site's own <swg-creature> viewer, loaded once on first need (detail
// card, zoom, card view). Same module the website's schematic pages run —
// identical rendering, plus the game-palette recolor API model-viewer lacked.
function schEnsureModelLib() {
  if (document.getElementById('mv-lib')) return;
  // WKWebView fix: three's GLTFLoader decodes textures via createImageBitmap,
  // which WebKit PREMULTIPLIES (ignoring premultiplyAlpha:'none') — crushing
  // low-alpha texels to black. The recolor shader keeps its region mask in
  // the alpha channel, so masked regions rendered black (RIS chest top).
  // GLTFLoader's own Safari fallback misses us because the WKWebView UA has
  // no "Safari" token — remove the API so the loader takes its safe path.
  if (window.webkit && window.webkit.messageHandlers && !window.chrome) {
    try { delete window.createImageBitmap; } catch (_) { window.createImageBitmap = undefined; }
  }
  const s = document.createElement('script');
  s.type = 'module';
  s.id = 'mv-lib';
  s.src = 'https://swgtracker.com/js/swg-creature.js';
  s.addEventListener('error', () => {
    try { api().log_js('error', 'swg-creature module failed to load (script error)'); } catch (_) { /* no bridge */ }
  });
  document.head.appendChild(s);
  // if the element never upgrades, say so in the shell log with specifics
  setTimeout(() => {
    if (!customElements.get('swg-creature')) {
      try { api().log_js('error', 'swg-creature not defined 10s after module load started'); } catch (_) { /* no bridge */ }
    }
  }, 10000);
}

// which schematics have models — one call, cached for the session
async function schLoadModelIds() {
  if (schState.modelIds) return;
  try {
    const res = await apiFetch('GET', 'api/item_list.php');
    const items = (res.ok && res.data && res.data.items) || [];
    schState.modelIds = new Set(items.filter((i) => i.model).map((i) => String(i.id)));
    if (schState.view === 'cards') renderSchRows(); // placeholders -> models
  } catch (_) { schState.modelIds = new Set(); }
}
const SCH_COLUMNS = [['Name', 'name', 'col-name'], ['Category', 'parent', 'col-text']];

// community schematics awaiting review share the table: tinted rows + a Community column
const SCH_REVIEW_COL = ['Community', 'review', 'col-text sch-comm-col'];
const schHasReview = () => !!(schReview && schReview.items && schReview.items.length);

function buildSchHeader() {
  $('#sch-head').innerHTML =
    `<th class="pin-cell pin-reset ${schState.sortField ? '' : 'active'}" data-pinsort
       title="Pinned first (default order) — click to reset sort"><i class="fa-solid fa-thumbtack"></i></th>` +
    '<th class="pin-cell"></th>' +
    sortableHeaderHtml(schHasReview() ? [...SCH_COLUMNS, SCH_REVIEW_COL] : SCH_COLUMNS, schState.sortField, schState.sortOrder);
}

function renderSchRows() {
  // always from the loaded page (folding drops review rows from the shown order only)
  if (schState.source) schState.rows = [...schState.source];
  if (schState.sortField) {
    const dir = schState.sortOrder === 'DESC' ? -1 : 1;
    const blank = schState.sortField === 'review' ? '9' : ''; // review rows sort ahead of settled ones
    schState.rows.sort((a, b) => dir * String(a[schState.sortField] ?? blank).toLowerCase()
      .localeCompare(String(b[schState.sortField] ?? blank).toLowerCase()));
  } else {
    schState.rows.sort((a, b) => safeInt(b.viewed) - safeInt(a.viewed)); // most-viewed default
  }
  // pinned float to the top only in the default order, under their own foldable header
  // ...then the community schematics waiting for review (same kind of header), then the rest
  schState.group = null;
  schState.pinGroup = null;
  if (!schState.sortField) {
    const pin = (s) => schState.pinned.has(String(s.id ?? s.schematic_id ?? ''));
    const pins = schState.rows.filter((s) => pin(s));
    const rev = schState.rows.filter((s) => !pin(s) && s.reviewItem);
    if (pins.length && !$('#sch-pinned-only').checked) schState.pinGroup = { n: pins.length, rows: pins, folded: schFolded(SCH_PIN_FOLD) };
    const pinsShown = schState.pinGroup && schState.pinGroup.folded ? [] : pins;
    if (rev.length && !$('#sch-review-only').checked) schState.group = { at: pinsShown.length, n: rev.length, folded: schReviewFolded() };
    schState.rows = [...pinsShown, ...(schState.group && schState.group.folded ? [] : rev),
      ...schState.rows.filter((s) => !pin(s) && !s.reviewItem)];
  }
  const cards = schState.view === 'cards';
  $('#sch-tablewrap').hidden = cards;
  $('#sch-cards').hidden = !cards;
  if (cards) {
    schEnsureModelLib();
    if (!schState.modelIds) schLoadModelIds();
    // the 3D grid only shows schematics that HAVE a model (like the site's
    // "3D only" view) — everything else stays reachable in list view
    // (community schematics waiting for review always show — badged, model or not)
    const withModels = schState.modelIds
      ? schState.rows.map((s, i) => [s, i]).filter(([s]) => s.reviewItem ||
          schState.modelIds.has(String(s.id ?? s.schematic_id ?? '')))
      : [];
    const cardsHtml = withModels.map(([s, i]) => schCardHtml(s, i));
    if (schState.group && withModels.length) {
      let at = withModels.findIndex(([s]) => s.reviewItem);
      if (at < 0) at = withModels.filter(([s]) => schState.pinned.has(String(s.id ?? ''))).length;
      cardsHtml.splice(at, 0, `<div class="sch-group-card${schState.group.folded ? ' is-folded' : ''}" data-groupfold="review" role="button" tabindex="0">${schGroupInner(schState.group.n)}</div>`);
    }
    // the Pinned header counts the pins this grid can show (it only has schematics with models)
    const pinCards = schState.pinGroup && schState.modelIds
      ? schState.pinGroup.rows.filter((s) => schState.modelIds.has(String(s.id ?? s.schematic_id ?? ''))).length : 0;
    if (pinCards) {
      cardsHtml.unshift(`<div class="sch-group-card sch-group-pin${schState.pinGroup.folded ? ' is-folded' : ''}" data-groupfold="pin" role="button" tabindex="0">${schPinGroupInner(pinCards)}</div>`);
    }
    $('#sch-cards').innerHTML = cardsHtml.length
      ? cardsHtml.join('')
      : `<div class="empty-state sch-cards-empty">${schState.modelIds
          ? 'No 3D models among these schematics — switch to list view to see them all.'
          : 'Loading models…'}</div>`;
    schObserveCardModels(); // mount viewers only while visible (WebGL context cap)
  } else {
    const html = schState.rows.map(schRowHtml);
    if (schState.group) {
      const cols = $('#sch-head').children.length;
      html.splice(schState.group.at, 0, `<tr class="sch-group-row${schState.group.folded ? ' is-folded' : ''}" data-groupfold="review" role="button" tabindex="0"
        title="${schState.group.folded ? 'Show' : 'Fold away'} the community schematics waiting for review"><td colspan="${cols}">${schGroupInner(schState.group.n)}</td></tr>`);
    }
    if (schState.pinGroup) {
      const cols = $('#sch-head').children.length;
      html.unshift(`<tr class="sch-group-row sch-group-pin${schState.pinGroup.folded ? ' is-folded' : ''}" data-groupfold="pin" role="button" tabindex="0"
        title="${schState.pinGroup.folded ? 'Show' : 'Fold away'} your pinned schematics"><td colspan="${cols}">${schPinGroupInner(schState.pinGroup.n)}</td></tr>`);
    }
    $('#sch-body').innerHTML = html.join('');
    // no community rows showing (folded / filtered out) — drop the empty Community column
    $('#sch-grid').classList.toggle('sch-no-comm', !schState.rows.some((s) => s.reviewItem));
  }
}

// Card models: every <swg-creature> owns a WebGL context and browsers cap
// ~16 live contexts per page, so a wide window (15+ cards on screen) can never
// run them all at once — the old "mount while visible" approach left the
// overflow as cubes and evicted the oldest when you hovered (Dustin). Now each
// card's model is mounted ONCE, snapshotted into a static image after its first
// frames, and unmounted — a couple of contexts in flight at a time, every visible
// card ends up with its picture, and only the card under the cursor runs live.
const MV_THUMB_MAX = 400;                 // snapshots kept this session (≈40KB each)
const mvThumbs = new Map();               // src url -> data url ('' = failed, no retry)
const mvThumbQueue = [];                  // hosts waiting for a snapshot
let mvThumbBusy = 0;
const MV_THUMB_PARALLEL = 2;
let mvLiveHost = null;                    // the one hovered card running a real viewer
const mvCardSrc = (host) => host.dataset.mvsrc || `https://swgtracker.com/items/${encodeURIComponent(host.dataset.mvlazy)}.glb`;
function mvCardViewer(host, autoRotate) {
  const color = host.dataset.mvcolor ? ` default-color="${escapeHtml(host.dataset.mvcolor)}"` : '';
  host.innerHTML = `<swg-creature src="${escapeHtml(mvCardSrc(host))}" no-picker${autoRotate ? ' auto-rotate' : ' auto-rotate="false"'} fit="0.92"${color}></swg-creature>`;
  return host.querySelector('swg-creature');
}
function mvShowThumb(host) {
  const src = mvCardSrc(host);
  const url = mvThumbs.get(src);
  if (url) host.innerHTML = `<img class="sch-card-thumb" src="${url}" alt="" draggable="false">`;
  else host.innerHTML = `<i class="fa-solid fa-cube sch-card-nomodel"${url === '' ? ' title="This model could not be rendered"' : ''}></i>`;
}
function mvRemember(src, url) {
  if (mvThumbs.size >= MV_THUMB_MAX) mvThumbs.delete(mvThumbs.keys().next().value); // oldest out
  mvThumbs.set(src, url);
}
// snapshot one card: mount, wait for the model + a few rendered frames, read the
// canvas (same frame as the viewer's own render, so the buffer is still there)
function mvSnapshot(host) {
  const src = mvCardSrc(host);
  if (!host.isConnected || mvThumbs.has(src)) { mvShowThumb(host); return Promise.resolve(); }
  return new Promise((resolve) => {
    let done = false;
    const finish = (url) => {
      if (done) return; done = true;
      mvRemember(src, url);
      if (host !== mvLiveHost) mvShowThumb(host);
      resolve();
    };
    const mv = mvCardViewer(host, false);
    const timer = setTimeout(() => finish(''), 20000);
    mv.addEventListener('swg-error', () => { clearTimeout(timer); finish(''); });
    mv.addEventListener('swg-load', () => {
      let frames = 0;
      const tick = () => {
        if (done) return;
        if (++frames < 4) { requestAnimationFrame(tick); return; }
        clearTimeout(timer);
        try {
          const canvas = mv.shadowRoot && mv.shadowRoot.querySelector('canvas');
          if (!canvas || !canvas.width) { finish(''); return; }
          // downscale to the card's size so 400 of these stay a few MB
          const scale = Math.min(1, 320 / canvas.width);
          const out = document.createElement('canvas');
          out.width = Math.round(canvas.width * scale); out.height = Math.round(canvas.height * scale);
          out.getContext('2d').drawImage(canvas, 0, 0, out.width, out.height);
          finish(out.toDataURL('image/png'));
        } catch (_) { finish(''); }
      };
      requestAnimationFrame(tick);
    });
  });
}
function mvPumpThumbs() {
  while (mvThumbBusy < MV_THUMB_PARALLEL && mvThumbQueue.length) {
    const host = mvThumbQueue.shift();
    if (!host.isConnected || host.dataset.mvstate !== 'queued') continue;
    host.dataset.mvstate = 'shooting';
    mvThumbBusy++;
    mvSnapshot(host).then(() => { delete host.dataset.mvstate; mvThumbBusy--; mvPumpThumbs(); });
  }
}
// a card scrolled in: show its picture, or queue a snapshot for it
function schMvMount(host) {
  if (!host || host.querySelector('swg-creature')) return;
  if (mvThumbs.has(mvCardSrc(host))) { mvShowThumb(host); return; }
  if (host.dataset.mvstate) return;
  host.dataset.mvstate = 'queued';
  mvThumbQueue.push(host);
  mvPumpThumbs();
}
// a card scrolled out (or the page hid): drop a live viewer, keep the picture
function schMvUnmount(host) {
  if (host.dataset.mvstate === 'queued') { delete host.dataset.mvstate; }
  if (host === mvLiveHost) { mvLiveHost = null; mvShowThumb(host); }
}
// hover: the real, spinning viewer — one at a time
function mvHoverLive(host) {
  if (host === mvLiveHost || host.dataset.mvstate === 'shooting') return;
  if (mvLiveHost) { const prev = mvLiveHost; mvLiveHost = null; mvShowThumb(prev); }
  if (!mvThumbs.get(mvCardSrc(host))) return; // no picture yet (or failed) — nothing to animate
  mvLiveHost = host;
  mvCardViewer(host, true);
}
// one observer per card container (Schematics, Pets, Creatures)
const mvCardObservers = new Map();
function mvObserveCards(sel) {
  let ob = mvCardObservers.get(sel);
  if (!ob) {
    ob = new IntersectionObserver((entries) => {
      for (const en of entries) {
        if (en.isIntersecting) schMvMount(en.target);
        else schMvUnmount(en.target);
      }
    }, { rootMargin: '120px 0px' });
    mvCardObservers.set(sel, ob);
    const el = $(sel);
    el.addEventListener('mouseover', (e) => {
      const host = e.target.closest('[data-mvlazy]');
      if (host) mvHoverLive(host);
      else if (mvLiveHost && !e.target.closest('.sch-card, .beast-tile')) { const prev = mvLiveHost; mvLiveHost = null; mvShowThumb(prev); }
    });
    el.addEventListener('mouseleave', () => { if (mvLiveHost) { const prev = mvLiveHost; mvLiveHost = null; mvShowThumb(prev); } });
  }
  ob.disconnect();
  if (mvLiveHost && mvLiveHost.closest(sel)) mvLiveHost = null;
  mvThumbQueue.length = 0;
  document.querySelectorAll(`${sel} [data-mvlazy]`).forEach((el) => { delete el.dataset.mvstate; ob.observe(el); });
}
function schObserveCardModels() { mvObserveCards('#sch-cards'); }

// card view: the site's 3D grid, app-side — models lazy-load as they scroll in
function schCardHtml(schem, idx) {
  const id = String(schem.id ?? schem.schematic_id ?? '');
  const isPinned = schState.pinned.has(id);
  const inMys = mysState.schematicIds.has(id);
  const hasModel = schState.modelIds ? schState.modelIds.has(id) : false;
  const rv = schem.reviewItem;
  const badge = rv ? `<span class="sch-card-badge sch-kind sch-kind-${rv.fixes ? 'fix' : 'missing'}"><i class="fa-solid ${rv.fixes ? 'fa-wrench' : 'fa-plus'}"></i>${rv.fixes ? 'Correction' : 'Missing'}</span>` : '';
  return `<div class="sch-card ${isPinned ? 'pinned' : ''}${rv ? ' sch-card-review' : ''}${rv && !rv.mine && !rv.voted ? ' is-todo' : ''}" data-idx="${idx}" data-id="${id}">
    ${badge}<div class="sch-card-model"${hasModel ? ` data-mvlazy="${id}"` : ''}>${hasModel
      ? '<i class="fa-solid fa-cube sch-card-nomodel"></i>'
      : '<i class="fa-solid fa-scroll sch-card-nomodel"></i>'}</div>
    <div class="sch-card-name">${escapeHtml(schem.name || '')}</div>
    <div class="sch-card-cat">${escapeHtml(schem.parent || '')}</div>
    ${rv ? '' : `<span class="sch-card-actions">
      <span class="pin-cell ${isPinned ? 'pinned-star' : ''}" data-pin="${id}" title="Pin"><i class="fa-solid fa-thumbtack"></i></span>
      <span class="pin-cell mys-add ${inMys ? 'in-mys' : ''}" data-mys="${id}" data-name="${escapeHtml(schem.name || '')}"
        title="${inMys ? 'In My Schematics' : 'Add to My Schematics'}"><i class="fa-solid ${inMys ? 'fa-check add-ok' : 'fa-screwdriver-wrench'}"></i></span>
    </span>`}
  </div>`;
}

function schRowHtml(schem, idx) {
  const id = String(schem.id ?? schem.schematic_id ?? '');
  const isPinned = schState.pinned.has(id);
  const star = 'fa-solid fa-thumbtack'; // pin; color (red when pinned) via .pinned-star
  const rv = schem.reviewItem;
  const cls = [isPinned ? 'pinned' : '', rv ? 'sch-row-review' : '', rv && !rv.mine && !rv.voted ? 'is-todo' : ''].filter(Boolean).join(' ');
  return `<tr class="${cls}" data-idx="${idx}" data-id="${id}"${rv ? ` data-review="${rv.fixes ? 'fix' : 'missing'}"` : ''}>
    ${rv ? /* no pinning or My Schematics until the community confirms it */
      '<td class="pin-cell sch-locked" title="Pin and My Schematics unlock once the community confirms it"></td><td class="pin-cell sch-locked"></td>'
      : `<td class="pin-cell ${isPinned ? 'pinned-star' : ''}" data-pin="${id}" title="Pin"><i class="${star}"></i></td>
    <td class="pin-cell mys-add ${mysState.schematicIds.has(id) ? 'in-mys' : ''}" data-mys="${id}"
        data-name="${escapeHtml(schem.name || '')}"
        title="${mysState.schematicIds.has(id) ? 'In My Schematics' : 'Add to My Schematics'}">
        <i class="fa-solid ${mysState.schematicIds.has(id) ? 'fa-check add-ok' : 'fa-screwdriver-wrench'}"></i></td>`}
    <td class="col-name res-name">${escapeHtml(schem.name || '')}</td>
    <td class="col-text res-type">${escapeHtml(schem.parent || '')}</td>
    ${schHasReview() ? schCommCell(schem.reviewItem) : ''}
  </tr>`;
}

// the Community cell on a review row: kind, confirmations, your state (+ flagged), submitter
// (the note rides the tooltip)
function schCommCell(i) {
  if (!i) return '<td class="col-text sch-comm"></td>';
  const tip = (i.fixes ? `A correction — verifying it replaces “${i.fixes}” in place` : 'A schematic the tracker didn’t have — verifying it adds it')
    + (i.fix_note ? ` · Note: “${i.fix_note}”` : '');
  const need = safeInt(i.needed) || 2;
  const votes = Math.min(safeInt(i.votes), need);
  return `<td class="col-text sch-comm" title="${escapeHtml(tip)}">${i.fixes
      ? '<span class="sch-kind sch-kind-fix"><i class="fa-solid fa-wrench"></i>Correction</span>'
      : '<span class="sch-kind sch-kind-missing"><i class="fa-solid fa-plus"></i>Missing</span>'}<span class="sch-votes" title="${safeInt(i.votes)} of ${need} confirmations">${'<i class="on"></i>'.repeat(votes)}${'<i></i>'.repeat(need - votes)}</span><span class="sch-me">${i.mine
      ? '<i class="fa-solid fa-user sch-mine" title="Yours — others confirm it"></i>'
      : i.voted ? '<i class="fa-solid fa-circle-check sch-confirmed" title="You confirmed it"></i>'
      : '<i class="sch-todo-dot" title="Needs your review"></i>'}${safeInt(i.flags) ? '<i class="fa-solid fa-flag sch-flagged" title="A reviewer flagged this as incorrect"></i>' : ''}</span><span class="sch-by">${escapeHtml(i.by || '')}</span></td>`;
}

// the Community review group: one foldable header row over the review rows (default order)
const SCH_REVIEW_FOLD = 'sch_review_folded';
const SCH_PIN_FOLD = 'sch_pinned_folded'; // the Pinned header above it folds the same way
const schFolded = (key) => { try { return localStorage.getItem(key) === '1'; } catch (_) { return false; } };
const schReviewFolded = () => schFolded(SCH_REVIEW_FOLD);
function schPinGroupInner(n) {
  return `<i class="fa-solid fa-caret-down sch-group-caret"></i><i class="fa-solid fa-thumbtack"></i>
    Pinned <span class="sch-group-n">${n} pinned schematic${n === 1 ? '' : 's'}</span>
    <span class="sch-group-hint">your pins follow your account — click a pin to unpin</span>`;
}
function schGroupInner(n) {
  const todo = schReviewTodo(schReview && schReview.items).length;
  return `<i class="fa-solid fa-caret-down sch-group-caret"></i><i class="fa-solid fa-user-check"></i>
    Community review <span class="sch-group-n">${n} waiting for confirmations${todo ? ` · <b>${todo} need${todo === 1 ? 's' : ''} your review</b>` : ' · all reviewed by you — thanks'}</span>
    <span class="sch-group-hint">open one, check it against its proof, and confirm</span>`;
}

// ---- community review queue (unverified schematics awaiting confirmations) ----

let schReview = null; // {items, needed}, refreshed with each schematics page load
let schReviewAt = 0;  // last fetch — the sidebar sweep runs every minute, the queue needs far less

// still needs YOUR eyes: not yours, not confirmed by you yet
const schReviewTodo = (items) => (items || []).filter((i) => !i.mine && !i.voted);

// maxAge: reuse a queue read at most that long ago (perf 2026-12-14 — every search
// keystroke and page turn re-read it); any write voids that (shared.js visitFresh)
const SCH_REVIEW_REUSE_MS = 90 * 1000;
async function schLoadReview(maxAge = 0) {
  if (maxAge && schReview && visitFresh('schreview', maxAge)) { schReviewPill(); return; }
  try {
    // shared: Home's glance tile asks for the same queue at boot
    const res = await apiGetShared('api/user_schematics.php', { action: 'review' });
    if (!res.ok || !res.data || !Array.isArray(res.data.items)) return; // server predates the queue
    schReview = res.data;
    schReviewAt = Date.now();
    visitMark('schreview');
  } catch (_) { return; }
  schReviewPill();
}

// sidebar pill on Schematics: how many community schematics are waiting on you
function schReviewPill() {
  const p = $('#nav-sch-pill');
  if (!p || !schReview) return;
  const n = schReviewTodo(schReview.items).length;
  p.textContent = n;
  p.hidden = n <= 0;
  p.title = `${n} community schematic${n === 1 ? '' : 's'} waiting on your review — check ${n === 1 ? 'it' : 'them'} against the proof and confirm`;
}
// app-wide (navAttnSweep, every minute): refresh the queue at most every 5 minutes
function schReviewSweep() {
  if (Date.now() - schReviewAt < 5 * 60 * 1000) return;
  schLoadReview();
}

// Category dropdown from api/categories.php (12 profession parents); once per session
let schCategoriesLoaded = false;
async function loadSchCategories() {
  if (schCategoriesLoaded) return;
  schCategoriesLoaded = true;
  let res;
  try { res = await getCategories(); } catch (_) { return; } // shared copy (shared.js)
  if (!res.ok || !res.data) return;
  const cats = (res.data.schematic_categories || []).map((c) => c.parent).filter(Boolean);
  $('#sch-category').innerHTML = '<option value="">All Categories</option>' +
    cats.map((c) => `<option value="${escapeHtml(c)}">${escapeHtml(c)}</option>`).join('');
}

async function loadSchematics() {
  showGridLoading('#sch-loading');
  $('#sch-empty').hidden = true;

  loadSchCategories(); // fire-and-forget; fills the dropdown on first load
  const reviewLoad = schLoadReview(SCH_REVIEW_REUSE_MS); // the queue's rows join the table (below)

  let res;
  try {
    res = await api().search_schematics({
      search: $('#sch-search').value.trim(),
      category: $('#sch-category').value,
      subcategory: schState.subcategory || '',
      page: schState.page,
    });
  } catch (e) { res = { ok: false, error: String(e) }; }
  // breadcrumb subcategory filter: visible + clearable while active
  const chip = $('#sch-subchip');
  chip.hidden = !schState.subcategory;
  if (schState.subcategory) {
    chip.innerHTML = `${escapeHtml(schState.subcategory)} <i class="fa-solid fa-xmark" title="Clear"></i>`;
  }

  $('#sch-loading').hidden = true;

  if (!res.ok) {
    showSchEmpty(`Error: ${res.error || 'failed to load'}`);
    checkAuthError(res.error);
    return;
  }

  const data = res.data || {};
  let rows = data.results || data.schematics || (Array.isArray(data) ? data : []);
  // unverified community submissions stay OUT of the main list (they live in
  // the review queue) — pending FIXES deliberately share the original's name,
  // which read as duplicates here (Izre). Matches the website's filter.
  rows = rows.filter((s) => !(safeInt(s.user_submitted) === 1 && safeInt(s.verified) === 0));
  // ...and join the table from the queue instead (all of them, matching the filters), tinted,
  // with a Community column — on page 1, or alone under "Needs review"
  await reviewLoad;
  const reviewRows = schReviewRows();
  if ($('#sch-review-only').checked) rows = reviewRows;
  else if (schState.page === 1) rows = [...reviewRows, ...rows];
  buildSchHeader();
  const total = data.total_results ?? data.total ?? rows.length;
  const totalPages = data.total_pages ?? 1;
  const page = data.page ?? schState.page;

  if ($('#sch-pinned-only').checked) {
    rows = rows.filter((s) => schState.pinned.has(String(s.id ?? s.schematic_id ?? '')));
  }

  schState.rows = rows;
  schState.source = rows;

  if (!rows.length) {
    showSchEmpty($('#sch-review-only').checked ? 'Nothing waiting for review matches these filters — thanks for keeping up!'
      : $('#sch-pinned-only').checked ? 'No pinned schematics on this page.' : 'Nothing matches these filters.');
    $('#sch-status').textContent = '';
  } else {
    renderSchRows();
    $('#sch-status').textContent = `Page ${page} of ${totalPages} — ${fmtNum(total)} total schematics`
      + (data.offline ? ' · offline data' : '');
    if (data.offline) setOffline(true); // don't wait for the next pulse poll
  }

  $('#sch-prev').disabled = page <= 1;
  $('#sch-next').disabled = page >= totalPages;
}

// the review queue as table rows, through the same search / category filters
function schReviewRows() {
  const q = $('#sch-search').value.trim().toLowerCase();
  const cat = $('#sch-category').value;
  const sub = schState.subcategory || '';
  return ((schReview && schReview.items) || [])
    .filter((i) => (!q || i.name.toLowerCase().includes(q)) && (!cat || i.parent === cat) && (!sub || i.category === sub))
    .map((i) => ({ id: i.id, name: i.name, parent: i.parent, viewed: 0, reviewItem: i,
      review: `0${i.fixes ? 'fix' : 'missing'} ${safeInt(i.votes)}` }));
}

function showSchEmpty(msg) {
  $('#sch-body').innerHTML = '';
  const el = $('#sch-empty');
  el.textContent = msg;
  el.hidden = false;
}

// ---- Schematic detail PAGE — mirrors swgtracker.com/?s=<id> ----
// api/schematics.php?id= returns {schematic: {schematicName, resourcesNeeded,
// componentTypes, formula, resourceDtoList (current + server best spawns), ...}}

const SCD_STATS = ['oq', 'cr', 'cd', 'dr', 'hr', 'ma', 'sr', 'ut', 'fl', 'pe'];
// activeFormulas: Set of formula index strings currently checked. formulaIds:
// the formulaId parallel to s.formula, so a toggle re-fetches the server-ranked
// best lists for exactly the selected lines. hideMustafar: server-side filter.
const scdState = {
  schematic: null, tab: 'best', id: null,
  activeFormulas: new Set(), formulaIds: [], hideMustafar: false,
  colOrder: null, colHidden: new Set(), // user column layout (localStorage), like Resources
};

// --- resource-list columns: show/hide + reorder, like the Resources page ---
// Resource Name (and the +/♡ cells before it) stay put; these are the movable ones.
const SCD_COLUMNS = ['quality', ...SCD_STATS, 'cpu', 'timestamp'];
const SCD_COL_LABELS = {
  quality: 'Quality', cpu: 'eCPU', timestamp: 'Age',
  oq: 'Overall Quality (OQ)', cr: 'Cold Resist (CR)', cd: 'Conductivity (CD)',
  dr: 'Decay Resist (DR)', hr: 'Heat Resist (HR)', ma: 'Malleability (MA)',
  sr: 'Shock Resist (SR)', ut: 'Unit Toughness (UT)', fl: 'Flavor (FL)', pe: 'Potential Energy (PE)',
};

function scdLoadColPref() {
  try {
    const p = JSON.parse(localStorage.getItem('scd-colpref') || 'null');
    if (p && Array.isArray(p.order)) {
      scdState.colOrder = p.order;
      scdState.colHidden = new Set(Array.isArray(p.hidden) ? p.hidden : []);
      return;
    }
  } catch (_) { /* fall through to defaults */ }
  scdState.colOrder = [...SCD_COLUMNS];
  scdState.colHidden = new Set();
}
function scdSaveColPref() {
  try {
    localStorage.setItem('scd-colpref', JSON.stringify({ order: scdState.colOrder, hidden: [...scdState.colHidden] }));
  } catch (_) { /* best effort */ }
}
// every movable column in the user's order (hidden included) — a column added
// later lands before its default neighbour, as on Resources
function scdColsAll() {
  if (!scdState.colOrder) scdLoadColPref();
  const out = scdState.colOrder.filter((f, i, a) => SCD_COLUMNS.includes(f) && a.indexOf(f) === i);
  SCD_COLUMNS.forEach((f, i) => {
    if (out.includes(f)) return;
    const next = SCD_COLUMNS.slice(i + 1).find((d) => out.includes(d));
    const at = next ? out.indexOf(next) : -1;
    if (at >= 0) out.splice(at, 0, f); else out.push(f);
  });
  return out;
}
function scdCols() { return scdColsAll().filter((f) => !scdState.colHidden.has(f)); }

function scdColHeadHtml(f, rel) {
  if (f === 'quality') return '<th>Quality</th>';
  if (f === 'cpu') return '<th title="Estimated credits per unit — players vote it on each resource\'s page">eCPU</th>';
  if (f === 'timestamp') return '<th>Age</th>';
  return `<th class="${rel.has(f) ? 'lab-rel-h' : 'lab-dim'}">${f.toUpperCase()}</th>`;
}

// The server ranks the best-resource lists by the active formulas (re-fetched on
// toggle) and by the Mustafar filter, so we just read its resourceQuality.
function scdSpawnQuality(spawn) {
  return Number(spawn.resourceQuality) || 0;
}

function scdSpawnAge(ts) {
  const n = safeInt(ts);
  if (n <= 0) return '';
  const days = Math.max(0, Math.floor((Date.now() / 1000 - n) / 86400));
  return days === 0 ? '(<1d in spawn)' : `(${days}d in spawn)`;
}

// stats that matter for the currently-checked formulas — highlighted like the lab
// bench; everything else is dimmed so the columns you're capping stand out.
function scdRelevantStats() {
  const s = scdState.schematic;
  const set = new Set();
  (s?.formula || []).forEach((f, i) => {
    if (!scdState.activeFormulas.has(String(i))) return;
    const w = mysParseWeights(f.formulaDescription);
    if (w) Object.keys(w).forEach((k) => set.add(k));
  });
  return set;
}

// One stat cell, "--" like the site's .stat_off.blank when the stat doesn't apply.
// relevant → green underline (lab-rel); irrelevant → dimmed (lab-dim).
// Coloured against the SLOT's class cap, the way the game scores a spawn: Copper caps
// SR/UT at 1000, so a Thallium Copper's UT 413 is 41%, not the 96% of its own 428
// cap it showed before (Mace, 2026-12-17).
function scdStatCell(spawn, field, relevant, code) {
  const cls = relevant ? 'lab-rel' : 'lab-dim';
  const v = safeInt(spawn[field]);
  if (v <= 0) return `<td class="stat stat_off ${cls}">--</td>`;
  const caps = typeof classCaps === 'function' ? classCaps(code) : null;
  const pct = (v / ((caps ? safeInt(caps[field]) : 0) || 1000)) * 100;
  return `<td class="stat ${qualityClass(pct)} ${cls}" title="${pct.toFixed(1)}%">${v}</td>`;
}

// eCPU with the site's up/down vote arrows — both were lost when the site page
// was rebuilt from this one, which never had the column (Dustin, 2026-10-30)
function scdCpuClass(cpu) {
  return cpu >= 15 ? 'q-great' : cpu >= 9 ? 'q-good' : cpu >= 5 ? 'q-fair'
    : cpu >= 3 ? 'q-ok' : cpu >= 1 ? 'q-poor' : 'stat_off';
}
function scdCpuCellHtml(spawn) {
  const cpu = safeInt(spawn.cpu);
  const rid = safeInt(spawn.resourceId);
  return `<td class="stat scd-cpu ${scdCpuClass(cpu)}">${rid ? `<i class="fa-solid fa-arrow-up scd-cpuvote" data-cpuvote="up" data-rid="${rid}" title="eCPU feels too low — vote it up"></i>` : ''}<span data-cpuval>${cpu || '--'}</span>${rid ? `<i class="fa-solid fa-arrow-down scd-cpuvote" data-cpuvote="down" data-rid="${rid}" title="eCPU feels too high — vote it down"></i>` : ''}</td>`;
}

function scdSpawnRowHtml(spawn, group, highlight, rel) {
  const q = scdSpawnQuality(spawn);
  // Age like the site's Best tab ("Added 3 days ago", exact date on hover) —
  // Philosophy/Eponine's request
  const ts = safeInt(spawn.timestamp);
  const cell = (f) => {
    if (f === 'quality') return `<td class="stat ${qualityClass(q / 10)}">${q.toFixed(2)}</td>`;
    if (f === 'cpu') return scdCpuCellHtml(spawn);
    if (f === 'timestamp') return `<td class="scd-agecell" ${ts ? `title="${escapeHtml(fmtDate(ts))}"` : ''}>${ts ? `Added ${fmtAgo(ts)}` : '--'}</td>`;
    return scdStatCell(spawn, f, rel.has(f), group);
  };
  return `<tr class="scd-row ${highlight ? 'activeResource' : ''}" data-group="${group}">
    ${addCellHtml(safeInt(spawn.resourceId), spawn.resourceName)}
    ${wishCellHtml(safeInt(spawn.resourceId), spawn.resourceName)}
    <td class="col-text"><span class="scd-reslink" data-res="${escapeHtml(spawn.resourceName || '')}"
      title="${escapeHtml(spawn.resourceTypeName || 'Open resource page')}">${escapeHtml(spawn.resourceName || '')}</span></td>
    ${scdCols().map(cell).join('')}
  </tr>`;
}

// Notes is a PANE tab — swap the resource table for the notes section
function scdSyncNotesTab() {
  const notes = scdState.tab === 'notes';
  document.querySelector('#page-schematic .scd-table-wrap').hidden = notes;
  $('#scd-comments').hidden = !notes;
}

function renderScdTable() {
  const s = scdState.schematic;
  if (!s) return;
  $('#scd-loading').hidden = true;

  // LQ / no-experimentation schematics have no ranking lists at all (the
  // payload carries no resourceDtoList) — the site shows its "use whatever"
  // note there; an empty grid here read as broken
  const hasLists = Array.isArray(s.resourceDtoList) && s.resourceDtoList.length;
  $('#scd-tabs').hidden = !hasLists;
  if (!hasLists) {
    $('#scd-head').innerHTML = '';
    $('#scd-body').innerHTML = `<tr><td class="col-text scd-noranks">
      <i class="fa-solid fa-circle-info"></i> ${(s.resourcesNeeded || []).length
        ? 'Resource stats don\'t matter for this schematic — any spawn of the resources it needs will do.'
        : 'Resource stats don\'t matter for this schematic.'}</td></tr>`;
    return;
  }

  const rel = scdRelevantStats();
  $('#scd-head').innerHTML =
    '<th class="pin-cell"></th><th class="pin-cell"></th><th class="col-name">Resource Name</th>'
    + scdCols().map((f) => scdColHeadHtml(f, rel)).join('');

  const listKey = scdState.tab === 'current' ? 'currentBestResourceList' : 'serverBestResourceList';
  const groups = (s.resourceDtoList || []).map((dto) => {
    // Re-sort by the currently-active-formula quality (best first), so toggling
    // formulas reorders the list the way the site does.
    const spawns = [...(dto[listKey] || [])].sort((a, b) => scdSpawnQuality(b) - scdSpawnQuality(a));
    const age = scdState.tab === 'current' && spawns.length ? scdSpawnAge(spawns[0].timestamp) : '';
    const header = `<tr class="scd-group" data-toggle="${dto.resourceTypeCode}">
      <td class="col-text" colspan="${scdCols().length + 3}">
        <i class="fa-solid fa-caret-down"></i> ${escapeHtml(dto.resourceTypeName || '')}
        ${age ? `<span class="scd-age">${age}</span>` : ''}
        ${spawns.length ? '' : '<span class="scd-age">(none in spawn)</span>'}
      </td>
    </tr>`;
    // Green tint semantics: Best tab = best-ever that's currently farmable;
    // Current tab = in spawn AND ranks among the all-time best (everything on
    // that tab is "current", so plain active would tint every row).
    const bestIds = new Set((dto.serverBestResourceList || []).map((x) => String(x.resourceId)));
    return header + spawns.map((sp) => {
      const active = mysSpawnActive(sp);
      const highlight = scdState.tab === 'current'
        ? active && bestIds.has(String(sp.resourceId))
        : active;
      return scdSpawnRowHtml(sp, dto.resourceTypeCode, highlight, rel);
    }).join('');
  });

  $('#scd-body').innerHTML = groups.join('');
}

// a recipe names a component slot for its role ("Basic Logic Unit"); the server adds the name of
// the part you craft for it (partName, "Component - Droid Brain"). Show it when it reads
// differently: case, spacing, punctuation and a trailing "(optional)" don't count.
function scdPartDiffers(label, name) {
  const n = (x) => String(x || '').replace(/\s*\(optional\)\s*$/i, '').toLowerCase().replace(/[^a-z0-9]+/g, '');
  return n(name) !== '' && n(label) !== n(name);
}

function renderSchematicPage(s) {
  scdState.schematic = s;
  // the Lab only has something to do when there are resource slots to fill
  $('#scd-lab').hidden = !(s.resourcesNeeded || []).some((r) => safeInt(r.units) > 0);

  // Breadcrumb — every level navigates: Schematics (all) › Parent (profession
  // filter) › Category (exact subcategory filter) › Name
  $('#scd-crumbs').innerHTML = [
    '<a role="button" data-nav="schematics">Schematics</a>',
    s.schematicCategoryParent
      ? `<a role="button" data-catnav="${escapeHtml(s.schematicCategoryParent)}">${escapeHtml(s.schematicCategoryParent)}</a>` : '',
    s.schematicCategory
      ? `<a role="button" data-catnav="${escapeHtml(s.schematicCategoryParent || '')}" data-subnav="${escapeHtml(s.schematicCategory)}">${escapeHtml(s.schematicCategory)}</a>` : '',
    `<span class="crumb-current">${escapeHtml(s.schematicName || '')}</span>`,
  ].filter(Boolean).join('<span class="crumb-sep">›</span>');

  // Info card. Quantities, crate size and the exp-benefit chip are
  // community-editable (same as the site's pencils) — see scdSaveQty below.
  $('#scd-name').textContent = s.schematicName || '';
  $('#scd-desc').textContent = s.schematicDescription || '';
  $('#scd-meta').innerHTML = [
    s.crateSize ? `Crate Size: <span class="scd-eqty" data-eqty="crateSize">${safeInt(s.crateSize)}</span>` : '',
    s.schematicQuality ? `Quality: ${escapeHtml(String(s.schematicQuality).toUpperCase())}` : '',
  ].filter(Boolean).join('   ');
  const expKnown = s.expBenefit !== undefined && s.expBenefit !== null;
  const expOn = expKnown ? safeInt(s.expBenefit) === 1
    : (String(s.manufactured) === 'yes' || !!s.formula?.length);
  // the one quick edit that stays (Dustin): signed-in, audited, shows in Edit history
  $('#scd-benefit').innerHTML = `<span class="benefits${expOn ? '' : ' scd-noexp'}" ${expKnown
    ? 'role="button" data-exptoggle title="Click twice to flip whether this schematic benefits from experimenting — saved under your name in Edit history"' : ''}>${expOn
    ? 'Benefits from Experimenting' : 'NO Benefit from Experimenting'}</span>`;

  // Resources needed — "40 of Beyrllius Copper" + total units. Zeroed rows
  // are community-hidden (matching the site); dev mode still sees them with
  // a "hidden" tag, and clicking the qty re-enables one (site: admins).
  const neededAll = s.resourcesNeeded || [];
  const needed = neededAll.filter((r) => safeInt(r.units) > 0);
  const total = needed.reduce((sum, r) => sum + safeInt(r.units), 0);
  // slot labels visible inline (not tooltip-only) so reviewers can check the
  // label ("Reaction Medium") against the class ("Reactive Gas") in the proof
  $('#scd-resneeded').innerHTML = neededAll.map((r) => {
    const hid = safeInt(r.units) <= 0;
    return `<div class="scd-line${hid ? ' scd-hiddenrow' : ''}" data-ri="${neededAll.indexOf(r)}"><span class="scd-eqty" data-eqty="${escapeHtml(String(r.id ?? ''))}" title="${hid ? 'Hidden by an earlier community edit (qty 0)' : ''}">${safeInt(r.units)}</span> of <span class="scd-restype">${escapeHtml(r.resourceName || '')}</span>${(r.desc || '').trim()
      ? ` <span class="scd-slotlabel">(${escapeHtml(r.desc)})</span>` : ''}${hid ? ' <span class="scd-hidden-tag">hidden</span>' : ''}</div>`;
  }).join('') + (needed.length ? `<div class="scd-line scd-total"><span id="scd-restotal">${total}</span> Total Resource Units</div>` : '<div class="scd-line">None</div>');

  // Components needed — one line per entry, names open that schematic's page.
  // Category slots ("1 Armor Core") expand to their matching schematics, like
  // the site's hover list — but click-to-toggle, sturdier than a tooltip.
  const comps = s.componentTypes || [];
  $('#scd-components').innerHTML = comps.length ? comps.map((c, i) => {
    const chid = safeInt(c.number) <= 0; // zeroed = community-removed; dev mode can restore
    const verb = c.optional === 'yes' ? 'Optional' : 'Requires';
    // identical vs similar inline in the phrasing (Danvar), the game's own words:
    // "Requires 2 identical …" / "Requires 6 similar …". Only meaningful for required
    // components of quantity 2+ — optional ones are looted (Danvar).
    const kind = (c.optional === 'yes' || safeInt(c.number) < 2)
      ? ''
      : c.similar === 'yes'
        ? '<span class="scd-match">similar</span> '
        : '<span class="scd-match">identical</span> ';
    const items = Array.isArray(c.categoryItems) ? c.categoryItems : [];
    let name;
    if (c.type === 'schematic' && scdPartDiffers(c.desc, c.partName)) {
      // the slot label ("Basic Logic Unit") with the part you craft for it ("→ Component - Droid Brain")
      name = `<span class="scd-cmplabel">${escapeHtml(c.desc || '')}</span> <span class="scd-partname" title="The part you craft for it">→ <a role="button" class="scd-complink" data-schem="${escapeHtml(String(c.id))}">${escapeHtml(c.partName)}</a></span>`;
    } else if (c.type === 'schematic') {
      name = `<a role="button" class="scd-complink" data-schem="${escapeHtml(String(c.id))}">${escapeHtml(c.desc || '')}</a>`;
    } else if (items.length) {
      name = `<a role="button" class="scd-catlink" data-cattoggle="${i}"
        title="A category — any of ${items.length} matching schematic${items.length === 1 ? '' : 's'} fits; click to list them">${escapeHtml(c.desc || '')} <i class="fa-solid fa-caret-down"></i></a>`;
    } else {
      name = escapeHtml(c.desc || '');
    }
    const looted = c.looted === 'yes' ? ' <span class="scd-age">(looted)</span>' : '';
    const sub = items.length ? `<div class="scd-catitems" data-catitems="${i}" hidden>${items.map((ci) =>
      `<a role="button" class="scd-complink" data-schem="${escapeHtml(String(ci.schematicId))}">${escapeHtml(ci.schematicName || '')}</a>`).join('')}</div>` : '';
    return `<div class="scd-line${chid ? ' scd-hiddenrow' : ''}" data-ci="${i}">${verb} <span class="scd-eqty" data-eqty="${escapeHtml(String(c.id ?? ''))}" title="${chid ? 'Removed by an earlier community edit (count 0)' : ''}">${safeInt(c.number)}</span> ${kind}${name}${looted}${chid ? ' <span class="scd-hidden-tag">hidden</span>' : ''}</div>${sub}`;
  }).join('') : '<div class="scd-line">None</div>';

  // Formula switches — toggling re-fetches the server-ranked best lists for the
  // checked lines (like the site). Track the formulaId parallel to s.formula.
  scdState.formulaIds = (s.formula || []).map((f) => f.formulaId);
  scdState.activeFormulas = new Set(
    (s.formula || []).map((f, i) => [f, i]).filter(([f]) => f.active !== false).map(([, i]) => String(i)));
  $('#scd-formulas').innerHTML = (s.formula || []).map((f, i) => `
    <div class="form-check form-switch scd-formula">
      <input class="form-check-input" type="checkbox" id="scd-f${i}" data-scdfid="${i}" ${f.active !== false ? 'checked' : ''}>
      <label class="form-check-label" for="scd-f${i}">${escapeHtml(f.formulaDescription || '')}</label>
    </div>`).join('');

  renderScdTable();
  updateScdMysButton();
  updateScdMustafarBtn();
  // what you hold in My Components per slot (components.js) — quiet when you don't use it
  if (typeof cmpSchematicHoldings === 'function') cmpSchematicHoldings(s);
}

// ---- a community correction under review: show what it changes ----
// Loads the schematic it would replace and marks every difference on this page —
// changed numbers/names carry a "was …" note, new lines a "new" tag, and lines the
// correction drops are listed struck through — so reviewers can check exactly the
// changed parts against the proof instead of re-reading the whole recipe.
// Returns the number of changes (or -1 when the original couldn't be loaded).
async function scdShowFixDiff(origId, sid) {
  let res;
  try { res = await api().get_schematic(origId); } catch (_) { return -1; }
  const o = res.ok && res.data ? (res.data.schematic || res.data) : null;
  const s = scdState.schematic;
  if (!o || !o.schematicName || !s || String(scdState.id) !== String(sid)) return -1;
  let n = 0;
  const norm = (x) => String(x ?? '').replace(/\s+/g, ' ').trim().toLowerCase(); // the original data has stray double spaces
  const was = (txt) => ` <span class="scd-was" title="What the schematic it replaces says">was ${escapeHtml(String(txt))}</span>`;
  const mark = (el, old) => { if (!el) return; el.classList.add('scd-chg'); el.insertAdjacentHTML('afterend', was(old)); n++; };

  if (norm(o.schematicName) !== norm(s.schematicName)) mark($('#scd-name'), o.schematicName);
  if (norm(o.schematicDescription) !== norm(s.schematicDescription)) {
    $('#scd-desc').classList.add('scd-chg'); n++;
    $('#scd-desc').insertAdjacentHTML('afterend', `<div class="scd-was scd-was-block">was: ${escapeHtml(o.schematicDescription || '(none)')}</div>`);
  }
  if (safeInt(o.crateSize) !== safeInt(s.crateSize)) mark($('#scd-meta [data-eqty="crateSize"]'), safeInt(o.crateSize) || 'none');
  if (o.expBenefit != null && s.expBenefit != null && safeInt(o.expBenefit) !== safeInt(s.expBenefit)) {
    mark($('#scd-benefit .benefits'), safeInt(o.expBenefit) ? 'benefits' : 'no benefit');
  }

  // pair lines by slot label (resources) / name (components), falling back to position
  const pair = (oldList, newList, key) => {
    const used = new Set(), out = new Map();
    newList.forEach((x, i) => {
      let j = oldList.findIndex((y, k) => !used.has(k) && key(y) && key(y) === key(x));
      if (j < 0 && oldList[i] && !used.has(i) && oldList.length === newList.length) j = i;
      if (j >= 0) { used.add(j); out.set(i, oldList[j]); }
    });
    return { out, gone: oldList.filter((_, k) => !used.has(k)) };
  };
  const newTag = '<span class="scd-new-tag" title="Not in the schematic it replaces">new</span>';

  const oRes = (o.resourcesNeeded || []).filter((r) => safeInt(r.units) > 0);
  const sRes = s.resourcesNeeded || [];
  const rp = pair(oRes, sRes, (r) => norm(r.desc) || norm(r.resourceName));
  sRes.forEach((r, i) => {
    const line = $(`#scd-resneeded [data-ri="${i}"]`);
    if (!line || safeInt(r.units) <= 0) return;
    const old = rp.out.get(i);
    if (!old) { line.classList.add('scd-chg-line'); line.insertAdjacentHTML('beforeend', ' ' + newTag); n++; return; }
    if (safeInt(old.units) !== safeInt(r.units)) mark(line.querySelector('.scd-eqty'), safeInt(old.units));
    if (norm(old.resourceName) !== norm(r.resourceName)) mark(line.querySelector('.scd-restype'), old.resourceName);
    if (norm(old.desc) !== norm(r.desc) && (old.desc || r.desc)) mark(line.querySelector('.scd-slotlabel') || line.querySelector('.scd-restype'), `(${old.desc || 'no label'})`);
  });
  const total = $('#scd-resneeded .scd-total');
  rp.gone.forEach((r) => {
    n++;
    const html = `<div class="scd-line scd-gone" title="In the schematic it replaces — this correction drops it">${safeInt(r.units)} of ${escapeHtml(r.resourceName || '')}${r.desc ? ` (${escapeHtml(r.desc)})` : ''} <span class="scd-gone-tag">removed</span></div>`;
    if (total) total.insertAdjacentHTML('beforebegin', html); else $('#scd-resneeded').insertAdjacentHTML('beforeend', html);
  });

  const oComp = (o.componentTypes || []).filter((c) => safeInt(c.number) > 0);
  const sComp = s.componentTypes || [];
  const cp = pair(oComp, sComp, (c) => norm(c.desc));
  const kindOf = (c) => (c.optional === 'yes' ? 'optional' : safeInt(c.number) < 2 ? '' : c.similar === 'yes' ? 'similar' : 'identical');
  sComp.forEach((c, i) => {
    const line = $(`#scd-components [data-ci="${i}"]`);
    if (!line || safeInt(c.number) <= 0) return;
    const old = cp.out.get(i);
    if (!old) { line.classList.add('scd-chg-line'); line.insertAdjacentHTML('beforeend', ' ' + newTag); n++; return; }
    if (safeInt(old.number) !== safeInt(c.number)) mark(line.querySelector('.scd-eqty'), safeInt(old.number));
    // identical/similar only exists at 2+ (and optional is its own thing) — a count change alone isn't a kind change
    if (kindOf(old) !== kindOf(c) && (old.optional === 'yes' || c.optional === 'yes' || (safeInt(old.number) >= 2 && safeInt(c.number) >= 2))) {
      const k = line.querySelector('.scd-match');
      if (k) mark(k, kindOf(old) || 'required');
      else { line.classList.add('scd-chg-line'); line.insertAdjacentHTML('beforeend', was(kindOf(old) || 'required')); n++; }
    }
    if (norm(old.desc) !== norm(c.desc)) mark(line.querySelector('.scd-cmplabel, .scd-complink, .scd-catlink') || line.lastElementChild, old.desc);
  });
  cp.gone.forEach((c) => {
    n++;
    $('#scd-components').insertAdjacentHTML('beforeend', `<div class="scd-line scd-gone" title="In the schematic it replaces — this correction drops it">${c.optional === 'yes' ? 'Optional' : 'Requires'} ${safeInt(c.number)} ${escapeHtml(c.desc || '')} <span class="scd-gone-tag">removed</span></div>`);
  });

  // experimentation lines ("Experimental Durability CD=50% OQ=50%") — weights live in the text
  const oF = (o.formula || []).map((f) => f.formulaDescription || '');
  const sF = (s.formula || []).map((f) => f.formulaDescription || '');
  const head = (t) => norm(t).replace(/\s+[a-z]{2}=.*$/, ''); // "experimental durability"
  sF.forEach((t, i) => {
    if (oF.some((x) => norm(x) === norm(t))) return;
    const lab = $(`#scd-formulas label[for="scd-f${i}"]`);
    const old = oF.find((x) => head(x) === head(t));
    if (!lab) return;
    if (old) mark(lab, old.slice(old.search(/\s[A-Z]{2}=/) + 1) || old);
    else { lab.classList.add('scd-chg'); lab.insertAdjacentHTML('beforeend', ' ' + newTag); n++; }
  });
  oF.filter((x) => !sF.some((t) => head(t) === head(x))).forEach((x) => {
    n++;
    $('#scd-formulas').insertAdjacentHTML('beforeend', `<div class="scd-formula scd-gone" title="In the schematic it replaces — this correction drops it">${escapeHtml(x)} <span class="scd-gone-tag">removed</span></div>`);
  });
  return n;
}

function updateScdMustafarBtn() {
  const btn = $('#scd-mustafar');
  if (!btn) return;
  btn.classList.toggle('active', scdState.hideMustafar);
  btn.innerHTML = scdState.hideMustafar
    ? '<i class="fa-solid fa-fire-flame-curved"></i> Show Mustafar'
    : '<i class="fa-solid fa-fire"></i> Hide Mustafar';
}

async function openSchematicPage(id, name) {
  scdState.id = String(id);
  scdState.hideMustafar = false;
  showPage('schematic');
  $('#page-schematic').classList.add('scd-busy'); // hide empty card shells while loading
  $('#scd-mys').hidden = true;
  $('#scd-crumbs').innerHTML = '<a href="#" data-nav="schematics">Schematics</a>';
  // a correction's review diff (scdShowFixDiff) marks #scd-name/#scd-desc and puts its "was …"
  // notes beside them, outside the containers cleared below — drop them, or the next schematic
  // (e.g. the one the correction fixed) wears the last review's yellow highlights
  $('#page-schematic').querySelectorAll('.scd-was').forEach((el) => el.remove());
  ['#scd-name', '#scd-desc'].forEach((sel) => $(sel)?.classList.remove('scd-chg'));
  $('#scd-name').textContent = name || 'Loading…';
  $('#scd-desc').textContent = '';
  $('#scd-meta').textContent = '';
  $('#scd-benefit').innerHTML = '';
  $('#scd-resneeded').innerHTML = '';
  $('#scd-components').innerHTML = '';
  if ($('#scd-cmp')) $('#scd-cmp').hidden = true;
  $('#scd-formulas').innerHTML = '';
  $('#scd-body').innerHTML = '';
  $('#scd-head').innerHTML = '';
  showGridLoading('#scd-loading');

  let res;
  try { res = await api().get_schematic(id); }
  catch (e) { res = { ok: false, error: String(e) }; }

  $('#scd-loading').hidden = true;
  $('#page-schematic').classList.remove('scd-busy');

  const s = res.ok && res.data ? (res.data.schematic || res.data) : null;
  if (!s || !s.schematicName) {
    const bar = $('#scd-community'); if (bar) bar.hidden = true; // no stale banner from the last schematic
    $('#scd-name').textContent = 'Failed to load schematic';
    $('#scd-desc').textContent = res.error || 'Unexpected response from the server.';
    return;
  }
  renderSchematicPage(s);
  // add-ons that hang off a loaded schematic (schem-watch.js: out-of-date bar,
  // schem-catfix.js: Fix category) listen for this instead of being wired in here
  document.dispatchEvent(new CustomEvent('scd:loaded', { detail: { id: scdState.id, schematic: s } }));
  if (typeof sbRenderVerifyBar === 'function') {
    sbRenderVerifyBar(scdState.id, !!s.communitySubmitted); // community badge + Confirm (also pending-fix banner on normal schematics)
  }
  scdRenderModel(scdState.id);
  cmtMount('#scd-comments', 'schematic', scdState.id); // community notes live in the Notes tab
  scdSyncNotesTab();
  if (s.communitySubmitted || s.communityFixed) {
    // no blackbox for community schematics — fill best/current from the mirror
    await scdComputeCommunityLists(s);
    if (String(s.schematicId) === String(scdState.id)) renderScdTable();
  }
}

// 3D model when the site has one exported (swgtracker.com/items/<id>.glb —
// same files the website's schematic pages spin). The viewer lib loads lazily
// on first use; a schematic without a model (fetch 404 / CORS pending) just
// keeps the card hidden.
function scdRenderModel(id) {
  const card = $('#scd-modelcard');
  const host = $('#scd-model');
  if (!card || !host) return;
  card.hidden = true;
  host.innerHTML = '';
  // the expand button lives on the CARD, not the host — drop the previous
  // schematic's or its zoom keeps opening the model you navigated away from
  card.querySelector('.scd-mv-expand')?.remove();
  schEnsureModelLib(); // one loader for every surface (was an inline copy that kept loading model-viewer)
  const url = `https://swgtracker.com/items/${encodeURIComponent(String(id))}.glb`;
  if (!schState.modelIds) schLoadModelIds(); // warm the has-a-model cache
  // No layout snap: when we KNOW a model exists (cached item list), the card
  // reserves its space immediately with a quiet spinner; the model itself
  // stays invisible until fully rendered, then fades in.
  const start = () => {
    if (String(id) !== String(scdState.id)) return;
    card.hidden = false;
    host.innerHTML = '<div class="scd-model-loading"><span class="spinner"></span></div>';
    card.querySelector('.scd-mv-recolor')?.remove(); // previous schematic's palette
    document.getElementById('scd-recolor-pop')?.remove();
    const mv = document.createElement('swg-creature');
    mv.setAttribute('src', url);
    mv.setAttribute('no-picker', '');   // the in-canvas picker bar — we build our own popover
    mv.setAttribute('auto-rotate', '');
    mv.setAttribute('fit', '0.92');
    mv.classList.add('scd-mv-pending');
    scdState.modelEl = mv;
    mv.addEventListener('swg-ready', (e) => {
      if (String(id) !== String(scdState.id)) return;
      host.querySelector('.scd-model-loading')?.remove();
      mv.classList.remove('scd-mv-pending');
      const btn = card.querySelector('.scd-mv-expand');
      if (btn) {
        btn.dataset.mvzoom = url; // never trust a leftover button's url
      } else {
        card.insertAdjacentHTML('beforeend',
          `<button class="btn btn-icon scd-mv-expand" data-mvzoom="${escapeHtml(url)}" title="View full size"><i class="fa-solid fa-expand"></i></button>`);
      }
      // recolorable regions -> palette button (real game palettes, like the site)
      const slots = ((e.detail && e.detail.slots) || [])
        .map((sl, i) => ({ idx: i, slot: sl }))
        .filter((u) => u.slot && u.slot.palette && u.slot.palette.length);
      scdState.modelSlots = slots;
      if (slots.length && !card.querySelector('.scd-mv-recolor')) {
        card.insertAdjacentHTML('beforeend',
          `<button class="btn btn-icon scd-mv-recolor" data-mvrecolor title="Recolor — pick from the item's real in-game palette"><i class="fa-solid fa-palette"></i></button>`);
      }
    });
    // saved colours re-apply AFTER the widget's own defaults land (site parity)
    mv.addEventListener('swg-load', () => scdApplySavedColors(mv, id));
    mv.addEventListener('swg-error', () => { card.hidden = true; });
    host.appendChild(mv);
  };
  if (schState.modelIds) {
    if (schState.modelIds.has(String(id))) start(); // known model — reserve instantly
    // known modelless — card stays hidden, zero probes
  } else {
    // cache not warm yet — fall back to a HEAD probe
    fetch(url, { method: 'HEAD' }).then((r) => { if (r.ok) start(); })
      .catch(() => { /* offline — card stays hidden */ });
  }
}

// full-screen model modal — drag to orbit, scroll to zoom, ✕ or backdrop closes
// opts: { defaultColor: "r,g,b" (the beast's default tint), onLoad(mv) (re-apply saved
// colours — defaults to the current schematic's) }
function scdModelZoom(url, opts = {}) {
  const ov = document.createElement('div');
  ov.className = 'sb-lightbox scd-mv-zoom';
  ov.innerHTML = `<swg-creature src="${escapeHtml(url)}" no-picker auto-rotate fit="0.92"${opts.defaultColor ? ` default-color="${escapeHtml(opts.defaultColor)}"` : ''}></swg-creature>
    <button class="btn btn-icon scd-mv-close" title="Close"><i class="fa-solid fa-xmark"></i></button>`;
  const mv = ov.querySelector('swg-creature');
  mv.addEventListener('swg-load', () => (opts.onLoad ? opts.onLoad(mv) : scdApplySavedColors(mv, scdState.id)));
  ov.addEventListener('click', (e) => {
    if (e.target === ov || e.target.closest('.scd-mv-close')) ov.remove();
  });
  document.body.appendChild(ov);
}

// ---- game-palette recolor (site parity: recolorSlot API + per-schematic
// saved choices; same localStorage convention as the website) ---------------
function scdColorKey(id) { return `swgItemColors:${id}`; }
function scdLoadColors(id) { try { return JSON.parse(localStorage.getItem(scdColorKey(id))) || {}; } catch (_) { return {}; } }
function scdApplySavedColors(mv, id) {
  const saved = scdLoadColors(id);
  Object.keys(saved).forEach((slot) => {
    const rgb = saved[slot];
    if (Array.isArray(rgb) && rgb.length === 3 && mv.recolorSlot) mv.recolorSlot(safeInt(slot), rgb);
  });
}
function scdSlotLabel(name) {
  const n = String(name || '').toLowerCase();
  if (n.includes('metal')) return 'Metal';
  if (n.includes('cloth')) return 'Cloth';
  if (n.includes('leather')) return 'Leather';
  if (n.includes('wood')) return 'Wood';
  return 'Color';
}
function scdOpenRecolorPop() {
  mvOpenRecolorPanel({ card: $('#scd-modelcard'), mv: scdState.modelEl, slots: scdState.modelSlots || [], key: scdColorKey(scdState.id) });
}
// The recolor flyout, shared by the schematic card and the pet/creature pages.
//   card  — the positioned element the panel docks to
//   mv    — the <swg-creature> being recoloured
//   slots — [{ idx, slot: { name, palette: [[r,g,b], …] } }] (the viewer's swg-ready slots,
//           or a synthetic one for a beast's whole-model palette)
//   key   — localStorage key for the saved picks
//   apply(slotIdx, rgb) / reset() — override the per-slot calls (beasts tint the whole model)
function mvOpenRecolorPanel({ card, mv, slots, key, apply, reset }) {
  let pop = document.getElementById('scd-recolor-pop');
  if (pop) { const same = pop.parentElement === card; pop.remove(); if (same) return; }   // palette button toggles
  if (!slots.length || !card) return;
  const loadSaved = () => { try { return JSON.parse(localStorage.getItem(key)) || {}; } catch (_) { return {}; } };
  // friendly labels, numbered only when a type repeats (site convention)
  const totals = {};
  slots.forEach((u) => { const b = scdSlotLabel(u.slot.name); totals[b] = (totals[b] || 0) + 1; });
  const seen = {};
  const labs = slots.map((u) => {
    const b = scdSlotLabel(u.slot.name);
    seen[b] = (seen[b] || 0) + 1;
    return totals[b] > 1 ? `${b} ${seen[b]}` : b;
  });
  const saved = loadSaved();
  // a docked side panel INSIDE the model card — the model stays visible on
  // the left and previews every pick live; one tab per recolorable region
  pop = document.createElement('div');
  pop.id = 'scd-recolor-pop';
  pop.className = 'scd-recolor-panel';
  pop.innerHTML = `<div class="scd-recolor-head">
      ${slots.length > 1
        ? `<div class="scd-paltabs">${labs.map((lab, i) =>
            `<button class="scd-paltab${i === 0 ? ' active' : ''}" data-paltab="${i}">${escapeHtml(lab)}</button>`).join('')}</div>`
        : `<span class="scd-pallabel">${escapeHtml(labs[0])}</span>`}
      <button class="btn btn-icon" data-palreset title="Reset all regions to default"><i class="fa-solid fa-rotate-left"></i></button>
      <button class="btn btn-icon" data-palclose title="Close"><i class="fa-solid fa-xmark"></i></button></div>
    <div class="scd-truedark-row">
      <label title="True dark — dark colour picks render actually dark instead of washing out (same setting as the website)">
        <input type="checkbox" data-truedark> True dark</label>
      <input type="range" data-truedarkref min="0.05" max="0.5" step="0.01" hidden title="Darkness depth">
    </div>`
    + slots.map((u, i) => {
      const cur = (saved[u.idx] || []).join(',');
      return `<div class="scd-palgrid" data-palpane="${i}"${i ? ' hidden' : ''}>${u.slot.palette.map((c) =>
        `<button class="scd-swatch${cur === `${c[0]},${c[1]},${c[2]}` ? ' active' : ''}" data-palslot="${u.idx}" data-palrgb="${c[0]},${c[1]},${c[2]}"
           style="background:rgb(${c[0]},${c[1]},${c[2]})"></button>`).join('')}</div>`;
    }).join('');
  pop.addEventListener('click', (e) => {
    const tab = e.target.closest('[data-paltab]');
    if (tab) {
      pop.querySelectorAll('.scd-paltab').forEach((t) => t.classList.toggle('active', t === tab));
      pop.querySelectorAll('[data-palpane]').forEach((p) => { p.hidden = p.dataset.palpane !== tab.dataset.paltab; });
      return;
    }
    if (e.target.closest('[data-palclose]')) { pop.remove(); return; }
    if (e.target.closest('[data-palreset]')) {
      if (reset) reset(); else mv?.resetColor?.();
      try { localStorage.removeItem(key); } catch (_) { /* fine */ }
      pop.querySelectorAll('.scd-swatch.active').forEach((x) => x.classList.remove('active'));
      return;
    }
    const sw = e.target.closest('[data-palrgb]');
    if (!sw) return;
    const slot = safeInt(sw.dataset.palslot);
    const rgb = sw.dataset.palrgb.split(',').map(Number);
    sw.closest('.scd-palgrid').querySelectorAll('.scd-swatch').forEach((x) => x.classList.remove('active'));
    sw.classList.add('active');
    if (apply) apply(slot, rgb); else mv?.recolorSlot?.(slot, rgb);
    const cur = loadSaved();
    cur[slot] = rgb;
    try { localStorage.setItem(key, JSON.stringify(cur)); } catch (_) { /* fine */ }
  });
  // "True dark" tuning (site parity — recolor-tune.js): same localStorage key,
  // so the viewer honours it on every future load by itself; live changes here
  const tune = (() => { try { return JSON.parse(localStorage.getItem('swgRecolorTune')) || {}; } catch (_) { return {}; } })();
  tune.on = !!tune.on;
  if (typeof tune.ref !== 'number') tune.ref = 0.21;
  const tdBox = pop.querySelector('[data-truedark]');
  const tdRef = pop.querySelector('[data-truedarkref]');
  tdBox.checked = tune.on;
  tdRef.value = tune.ref;
  tdRef.hidden = !tune.on;
  const applyTune = () => {
    document.querySelectorAll('swg-creature').forEach((el) => {
      el.setRecolorMode?.(tune.on ? 1 : 0);
      el.setRecolorRef?.(tune.ref);
    });
    try { localStorage.setItem('swgRecolorTune', JSON.stringify(tune)); } catch (_) { /* fine */ }
  };
  tdBox.addEventListener('change', () => { tune.on = tdBox.checked; tdRef.hidden = !tune.on; applyTune(); });
  tdRef.addEventListener('input', () => { tune.ref = parseFloat(tdRef.value); applyTune(); });
  card.appendChild(pop);
}

// ---- community edit history: a proper dialog, in plain sentences ----------
function scdEditFieldLabel(f) {
  const s = scdState.schematic || {};
  if (f === 'crateSize') return 'the crate size';
  if (f === 'expBenefit') return 'the experimentation benefit';
  if (f === 'description') return 'the description';
  const r = (s.resourcesNeeded || []).find((x) => String(x.id) === String(f));
  if (r) return `the ${r.resourceName}${(r.desc || '').trim() ? ` (${r.desc})` : ''} quantity`;
  const c = (s.componentTypes || []).find((x) => String(x.id) === String(f));
  if (c) return `the ${c.desc} count`;
  return `“${f}”`;
}
function scdEditSentence(ed) {
  const who = escapeHtml(ed.by);
  if (ed.field === 'category') { // Ideas #73 — moved to the right item category
    return `${who} moved it to <b>${escapeHtml(ed.new_label || 'another category')}</b>${ed.old_label
      ? ` <span class="stat_off">(was ${escapeHtml(ed.old_label)})</span>` : ''}`;
  }
  if (ed.field === 'recipe') {
    // a community correction: say what it changed, not just that it happened (api/schematic_edits.php → changes)
    const head = ed.takeover ? `${who} took over this flagged submission and corrected it` : `${who} corrected the recipe`;
    const note = ed.note ? `<div class="scd-editnote">“${escapeHtml(ed.note)}”</div>` : '';
    const list = Array.isArray(ed.changes) && ed.changes.length
      ? `<ul class="scd-editchanges">${ed.changes.map((c) => `<li>${escapeHtml(c)}</li>`).join('')}</ul>`
      : Array.isArray(ed.changes) ? ' <span class="stat_off">— the recipe itself stayed the same</span>' : '';
    return `<i class="fa-solid fa-wrench"></i> ${head}${list.startsWith(' ') ? list + note : note + list}`;
  }
  if (ed.text || ed.field === 'description') {
    return `${who} rewrote the description${ed.preview ? ` <span class="stat_off">— “${escapeHtml(ed.preview)}${ed.preview.length >= 140 ? '…' : ''}”</span>` : ''}`;
  }
  const what = escapeHtml(scdEditFieldLabel(ed.field));
  if (ed.field === 'expBenefit') {
    return `${who} turned ${what} <b>${ed.new ? 'on' : 'off'}</b>`;
  }
  if (safeInt(ed.new) === 0) return `${who} hid ${what} <span class="stat_off">(set it to 0${ed.old !== null ? `, was ${ed.old}` : ''})</span>`;
  if (ed.old !== null && safeInt(ed.old) === 0) return `${who} restored ${what} to <b>${ed.new}</b>`;
  return `${who} set ${what} to <b>${ed.new}</b>${ed.old !== null ? ` <span class="stat_off">(was ${ed.old})</span>` : ''}`;
}
async function scdShowEditHistory() {
  const existing = document.querySelector('.scd-histbox');
  if (existing) { existing.remove(); return; }
  const res = await apiFetch('GET', 'api/schematic_edits.php',
    { params: { action: 'log', schematic_id: scdState.id } }).catch((err) => ({ ok: false, error: String(err) }));
  const edits = (res.ok && res.data && res.data.edits) || [];
  const ov = document.createElement('div');
  ov.className = 'sb-lightbox scd-histbox'; // sb-lightbox = Escape closes it for free
  ov.innerHTML = `<div class="scd-histcard">
      <div class="scd-histhead"><i class="fa-solid fa-clock-rotate-left"></i> Community edit history
        <button class="btn btn-icon" data-histclose title="Close"><i class="fa-solid fa-xmark"></i></button></div>
      ${edits.length
        ? edits.map((ed) => `<div class="scd-editrow"><span class="scd-editwhat">${scdEditSentence(ed)}</span>
            <span class="scd-editwhen">${fmtAgoTip(ed.at)}</span></div>`).join('')
        : '<div class="empty-state is-compact">No community edits yet — every dotted number on this page (and the description) can be fixed by any app user, and changes land here.</div>'}
    </div>`;
  ov.addEventListener('click', (e) => {
    if (e.target === ov || e.target.closest('[data-histclose]')) ov.remove();
  });
  document.body.appendChild(ov);
}

// ---- description editing (community text edit) ----------------------------
function scdEditDescription(el) {
  const old = el.textContent;
  el.innerHTML = `<textarea class="scd-desc-input" maxlength="2000">${escapeHtml(old)}</textarea>
    <div class="scd-desc-actions">
      <button class="btn btn-sm btn-outline-secondary" data-desccancel>Cancel</button>
      <button class="btn btn-sm btn-accent" data-descsave>Save</button>
    </div>`;
  const ta = el.querySelector('textarea');
  ta.focus();
  el.querySelector('[data-desccancel]').addEventListener('click', (e) => {
    e.stopPropagation();
    el.textContent = old;
  });
  el.querySelector('[data-descsave]').addEventListener('click', async (e) => {
    e.stopPropagation();
    const val = ta.value.trim();
    if (!val || val === old.trim()) { el.textContent = old; return; }
    const res = await apiFetch('POST', 'api/schematic_edits.php', {
      data: { action: 'text', schematic_id: scdState.id, field: 'description', value: val },
    }).catch((err) => ({ ok: false, error: String(err) }));
    if (!res.ok) { toast(res.error || 'Saving failed — site update pending?', false); el.textContent = old; return; }
    el.textContent = val;
    if (scdState.schematic) scdState.schematic.schematicDescription = val;
    toast('Description updated for everyone — thanks for the fix');
  });
}

// Community schematics have no blackbox behind them — compute the best and
// current lists from the local mirror, the same math My Schematics and the
// Lab use (weighted quality of the ACTIVE formulas against the class caps).
async function scdComputeCommunityLists(s) {
  if (!s || (!s.communitySubmitted && !s.communityFixed) || !Array.isArray(s.resourceDtoList)) return;
  const fl = s.formula || [];
  const act = [...scdState.activeFormulas].map((i) => fl[Number(i)]).filter(Boolean);
  const weightsList = (act.length ? act : fl)
    .map((f) => mysParseWeights(f.formulaDescription)).filter(Boolean);
  for (const dto of s.resourceDtoList) {
    const code = String(dto.resourceTypeCode || '');
    if (!code) continue;
    let res;
    try { res = await classPool(code); } catch (_) { continue; }
    // recycled canonicals (source 9) are always "in spawn" with degenerate
    // caps — legit for slot picking, but not spawns to rank in Best/Current
    const rows = ((res && res.ok && res.data) || []).filter((p) => safeInt(p.source) !== 9);
    const caps = typeof classCaps === 'function' ? classCaps(code) : null;
    const scored = rows.map((p) => ({
      resourceId: p.id, resourceName: p.name, resourceTypeName: p.type_name,
      resourceQuality: mysWeightedQuality(p, weightsList, caps) || 0,
      timestamp: p.timestamp, status: p.status,
      ...Object.fromEntries(SCD_STATS.flatMap((f) => [[f, p[f]], [`${f}_max`, p[`${f}_max`]]])),
    })).sort((a, b) => b.resourceQuality - a.resourceQuality);
    dto.serverBestResourceList = scored.slice(0, 10);
    dto.currentBestResourceList = scored.filter((x) => safeInt(x.status) === 1).slice(0, 10);
  }
}

// Re-fetch the best/current resource lists ranked by the checked formulas (and
// the Mustafar filter) — the server does the ranking, matching the website.
// Community schematics skip the server and recompute locally instead.
let scdReqToken = 0;
async function refetchScdBest() {
  if (!scdState.id) return;
  if (scdState.schematic?.communitySubmitted || scdState.schematic?.communityFixed) {
    await scdComputeCommunityLists(scdState.schematic);
    renderScdTable();
    return;
  }
  const token = ++scdReqToken;
  const ids = [...scdState.activeFormulas]
    .map((i) => scdState.formulaIds[i]).filter((x) => x != null).join(',');
  showGridLoading('#scd-loading');
  let res;
  try { res = await api().get_schematic(scdState.id, ids, !scdState.hideMustafar); }
  catch (_) { res = { ok: false }; }
  if (token !== scdReqToken) return; // a newer toggle superseded this fetch
  $('#scd-loading').hidden = true;
  const s = res.ok && res.data ? (res.data.schematic || res.data) : null;
  if (s && s.resourceDtoList && scdState.schematic) {
    scdState.schematic.resourceDtoList = s.resourceDtoList;
  }
  renderScdTable();
}

// ---- column picker dialog (the Resources one's markup and behaviour) ----
function scdRenderColsList() {
  $('#scd-cols-list').innerHTML = scdColsAll().map((f) => `<div class="rescol-row" draggable="true" data-colfield="${escapeHtml(f)}">
      <i class="fa-solid fa-grip-vertical rescol-grip"></i>
      <label class="rescol-label">
        <input type="checkbox" ${scdState.colHidden.has(f) ? '' : 'checked'} data-coltoggle="${escapeHtml(f)}">
        <span>${escapeHtml(SCD_COL_LABELS[f] || f)}</span>
      </label>
    </div>`).join('');
}

function initScdCols() {
  scdLoadColPref();
  const list = $('#scd-cols-list');
  const changed = () => { scdSaveColPref(); scdRenderColsList(); renderScdTable(); };
  $('#scd-cols-btn').addEventListener('click', () => { scdRenderColsList(); $('#scd-cols-modal').hidden = false; });
  $('#scd-cols-x').addEventListener('click', () => { $('#scd-cols-modal').hidden = true; });
  $('#scd-cols-modal').addEventListener('click', (e) => { if (e.target === $('#scd-cols-modal')) $('#scd-cols-modal').hidden = true; });
  $('#scd-cols-reset').addEventListener('click', () => {
    scdState.colOrder = [...SCD_COLUMNS];
    scdState.colHidden = new Set();
    changed();
  });
  list.addEventListener('change', (e) => {
    const cb = e.target.closest('[data-coltoggle]');
    if (!cb) return;
    if (cb.checked) scdState.colHidden.delete(cb.dataset.coltoggle); else scdState.colHidden.add(cb.dataset.coltoggle);
    changed();
  });
  let dragField = null;
  const clearOver = () => list.querySelectorAll('.rescol-over').forEach((el) => el.classList.remove('rescol-over'));
  list.addEventListener('dragstart', (e) => {
    const row = e.target.closest('[data-colfield]');
    if (!row) return;
    dragField = row.dataset.colfield;
    e.dataTransfer.effectAllowed = 'move';
    row.classList.add('rescol-dragging');
  });
  list.addEventListener('dragend', (e) => {
    e.target.closest('[data-colfield]')?.classList.remove('rescol-dragging');
    clearOver();
  });
  list.addEventListener('dragover', (e) => {
    const row = e.target.closest('[data-colfield]');
    if (!row || !dragField || row.dataset.colfield === dragField) return;
    e.preventDefault();
    clearOver();
    row.classList.add('rescol-over');
  });
  list.addEventListener('drop', (e) => {
    const row = e.target.closest('[data-colfield]');
    if (!row || !dragField) return;
    e.preventDefault();
    const order = scdColsAll().filter((f) => f !== dragField);
    const at = order.indexOf(row.dataset.colfield);
    order.splice(at < 0 ? order.length : at, 0, dragField);
    scdState.colOrder = order;
    dragField = null;
    changed();
  });
}

function initSchematicPage() {
  initScdCols();
  // Breadcrumb back-nav: plain "Schematics", or a category-filtered list
  $('#scd-crumbs').addEventListener('click', (e) => {
    const cat = e.target.closest('[data-catnav]');
    if (cat) {
      e.preventDefault();
      $('#sch-category').value = cat.dataset.catnav || '';
      schState.subcategory = cat.dataset.subnav || '';
      schState.page = 1;
      showPage('schematics');
      loadSchematics();
      return;
    }
    const link = e.target.closest('[data-nav]');
    if (!link) return;
    e.preventDefault();
    showPage(link.dataset.nav);
  });

  // Tabs
  $('#scd-tabs').addEventListener('click', (e) => {
    const tab = e.target.closest('[data-tab]');
    if (!tab) return;
    e.preventDefault();
    scdState.tab = tab.dataset.tab;
    document.querySelectorAll('#scd-tabs [data-tab]').forEach((t) =>
      t.classList.toggle('active', t === tab));
    scdSyncNotesTab();
    if (scdState.tab !== 'notes') renderScdTable();
  });

  // Formula toggles re-fetch the server-ranked best lists for the checked lines
  $('#scd-formulas').addEventListener('change', (e) => {
    const cb = e.target.closest('[data-scdfid]');
    if (!cb) return;
    if (cb.checked) scdState.activeFormulas.add(cb.dataset.scdfid);
    else scdState.activeFormulas.delete(cb.dataset.scdfid);
    refetchScdBest();
  });

  // Open in Lab (Ideas #75) — a fresh experiment on this schematic
  $('#scd-lab').addEventListener('click', () => {
    if (scdState.id && typeof labOpenWith === 'function') labOpenWith(scdState.id, scdState.schematic?.schematicName);
  });

  // Hide/Show Mustafar resources — re-fetch with the server-side mustafar filter
  $('#scd-mustafar').addEventListener('click', () => {
    scdState.hideMustafar = !scdState.hideMustafar;
    updateScdMustafarBtn();
    refetchScdBest();
  });

  // ---- community edits: quantities / crate size / exp benefit -------------
  // Click a dotted number -> inline input -> Enter/blur saves through
  // api/schematic_edits.php (site parity: schematic_component_overrides +
  // the audit trail admins review). 0 hides a requirement row, like the site.
  const scdSaveQty = async (span, val) => {
    const cid = span.dataset.eqty;
    const res = await apiFetch('POST', 'api/schematic_edits.php', {
      data: { action: 'override', schematic_id: scdState.id, component_id: cid, count: val },
    }).catch((e) => ({ ok: false, error: String(e) }));
    if (!res.ok) { toast(res.error || 'Saving the edit failed — site update pending?', false); return false; }
    toast('Saved — everyone sees the corrected value (site now, app data on the next hourly refresh)');
    return true;
  };
  const scdQtyEdit = (span) => {
    if (span.querySelector('input')) return;
    const old = safeInt(span.textContent);
    span.innerHTML = `<input type="number" min="${span.dataset.eqty === 'crateSize' ? 1 : 0}" max="10000" value="${old}" class="scd-eqty-input">`;
    const inp = span.querySelector('input');
    inp.focus(); inp.select();
    let done = false;
    const finish = async (save) => {
      if (done) return;
      done = true;
      const val = safeInt(inp.value);
      if (!save || val === old || val < 0) { span.textContent = old; return; }
      span.textContent = val;
      if (!(await scdSaveQty(span, val))) span.textContent = old;
      else if (String(scdState.schematic?.schematicId) === String(scdState.id)) {
        // keep the in-memory payload + the running total honest
        const st = scdState.schematic;
        if (span.dataset.eqty === 'crateSize') st.crateSize = val;
        (st.resourcesNeeded || []).forEach((r) => { if (String(r.id) === span.dataset.eqty) r.units = String(val); });
        (st.componentTypes || []).forEach((c) => { if (String(c.id) === span.dataset.eqty) c.number = String(val); });
        const tot = (st.resourcesNeeded || []).reduce((sum, r) => sum + safeInt(r.units), 0);
        const totEl = $('#scd-restotal');
        if (totEl) totEl.textContent = tot;
        // zeroed = hidden right away (dev mode keeps seeing it, dimmed)
        const line = span.closest('.scd-line');
        if (line && span.dataset.eqty !== 'crateSize') line.classList.toggle('scd-hiddenrow', val <= 0);
      }
    };
    inp.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') finish(true);
      if (e.key === 'Escape') finish(false);
    });
    inp.addEventListener('blur', () => finish(true));
  };
  document.querySelector('#page-schematic').addEventListener('click', async (e) => {
    // inline count / crate edits are retired — fixes go through Suggest a correction
    // (community review) so one click can't quietly change a recipe for everyone
    const exp = e.target.closest('[data-exptoggle]');
    if (exp) {
      if (!confirmArm(exp, 'Click again to flip it')) return;
      const res = await apiFetch('POST', 'api/schematic_edits.php', {
        data: { action: 'exp_toggle', schematic_id: safeInt(scdState.id) },
      }).catch((err) => ({ ok: false, error: String(err) }));
      if (!res.ok) { toast(res.error || 'Toggling failed — site update pending?', false); return; }
      if (scdState.schematic) scdState.schematic.expBenefit = safeInt(res.data.exp_benefit);
      const on = safeInt(res.data.exp_benefit) === 1;
      exp.classList.toggle('scd-noexp', !on);
      exp.textContent = on ? 'Benefits from Experimenting' : 'NO Benefit from Experimenting';
      toast('Saved — experimenting benefit updated for everyone');
      return;
    }
    const log = e.target.closest('[data-schemlog]');
    if (log) { scdShowEditHistory(); return; }
    // (description click-to-edit retired with the inline counts — Suggest a correction instead)
  });

  // Component links open that schematic's page; category names toggle their
  // matching-schematics sublist
  $('#scd-components').addEventListener('click', (e) => {
    const cat = e.target.closest('[data-cattoggle]');
    if (cat) {
      const sub = $(`#scd-components [data-catitems="${cat.dataset.cattoggle}"]`);
      if (sub) sub.hidden = !sub.hidden;
      cat.querySelector('i')?.classList.toggle('fa-caret-up', sub && !sub.hidden);
      return;
    }
    const link = e.target.closest('[data-schem]');
    if (!link) return;
    e.preventDefault();
    openSchematicPage(link.dataset.schem, link.textContent);
  });

  // Group collapse + add-to-stockpile + resource-name → resource detail page
  $('#scd-body').addEventListener('click', async (e) => {
    // eCPU vote — same call as the resource page (±0.6, clamped server-side)
    const vote = e.target.closest('[data-cpuvote]');
    if (vote) {
      const res = await apiFetch('POST', 'api/resources.php', {
        data: { action: 'cpu', id: safeInt(vote.dataset.rid), dir: vote.dataset.cpuvote },
      }).catch((err) => ({ ok: false, error: String(err) }));
      if (!res.ok) { toast(res.error || 'Vote failed', false); return; }
      const cpu = safeInt(res.data.cpu);
      // every row of this resource (it can rank in several slots) follows
      document.querySelectorAll(`#scd-body [data-cpuvote="up"][data-rid="${safeInt(vote.dataset.rid)}"]`).forEach((up) => {
        const td = up.closest('td');
        td.className = `stat scd-cpu ${scdCpuClass(cpu)}`;
        td.querySelector('[data-cpuval]').textContent = cpu || '--';
      });
      (scdState.schematic?.resourceDtoList || []).forEach((dto) => ['currentBestResourceList', 'serverBestResourceList']
        .forEach((k) => (dto[k] || []).forEach((sp) => { if (safeInt(sp.resourceId) === safeInt(vote.dataset.rid)) sp.cpu = cpu; })));
      toast(`eCPU nudged ${vote.dataset.cpuvote} — now ${cpu}`);
      return;
    }
    const addCell = e.target.closest('[data-add]');
    if (addCell) { handleAddCellClick(addCell, e); return; }
    const wishCell = e.target.closest('[data-wish]');
    if (wishCell) { handleWishCellClick(wishCell); return; }
    const group = e.target.closest('[data-toggle]');
    if (group) {
      const key = group.dataset.toggle;
      const caret = group.querySelector('i');
      const hidden = caret.classList.toggle('fa-caret-right');
      caret.classList.toggle('fa-caret-down', !hidden);
      document.querySelectorAll(`#scd-body tr.scd-row[data-group="${key}"]`)
        .forEach((r) => { r.hidden = hidden; });
      return;
    }
    const res = e.target.closest('[data-res]');
    if (res) openResourcePage(res.dataset.res);
  });
}

function initSchematics() {
  buildSchHeader();

  // Client-side column sort; third click on a column returns to most-viewed
  $('#sch-head').addEventListener('click', (e) => {
    const pinReset = e.target.closest('[data-pinsort]');
    if (pinReset) {
      if (schState.sortField === null) return; // already default
      schState.sortField = null;
      buildSchHeader();
      if (schState.rows.length) renderSchRows();
      return;
    }
    const th = e.target.closest('[data-sort]');
    if (!th) return;
    const field = th.dataset.sort;
    if (schState.sortField === field && schState.sortOrder === 'ASC') {
      schState.sortOrder = 'DESC';
    } else if (schState.sortField === field) {
      schState.sortField = null; // back to most-viewed
    } else {
      schState.sortField = field;
      schState.sortOrder = 'ASC';
    }
    buildSchHeader();
    if (schState.rows.length) renderSchRows();
  });

  $('#sch-search-btn').addEventListener('click', () => { schState.page = 1; loadSchematics(); });
  // typeahead (server-side search → debounced) + Enter for instant
  let schSearchTimer = null;
  $('#sch-search').addEventListener('input', () => {
    clearTimeout(schSearchTimer);
    schSearchTimer = setTimeout(() => { schState.page = 1; loadSchematics(); }, 300);
  });
  $('#sch-search').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { clearTimeout(schSearchTimer); schState.page = 1; loadSchematics(); }
  });
  $('#sch-category').addEventListener('change', () => { schState.page = 1; loadSchematics(); });
  $('#sch-pinned-only').addEventListener('change', () => loadSchematics());
  $('#sch-review-only').addEventListener('change', () => { schState.page = 1; loadSchematics(); });
  $('[data-refresh="schematics"]').addEventListener('click', () => { visitForget('schreview'); loadSchematics(); });
  $('#sch-prev').addEventListener('click', () => { if (schState.page > 1) { schState.page--; loadSchematics(); } });
  $('#sch-next').addEventListener('click', () => { schState.page++; loadSchematics(); });

  // Pin star toggles / add to My Schematics; any other cell opens the schematic's page.
  // one dispatcher serves the table AND the card grid
  const schListClick = async (e) => {
    const mysCell = e.target.closest('[data-mys]');
    if (mysCell) {
      if (mysCell.classList.contains('in-mys')) { toast(`${mysCell.dataset.name} is already in My Schematics`); return; }
      const icon = mysCell.querySelector('i');
      icon.className = 'fa-solid fa-hourglass-half';
      await addToMySchematics(mysCell.dataset.mys, mysCell.dataset.name);
      refreshMysIcons();
      return;
    }
    const pin = e.target.closest('[data-pin]');
    if (pin) {
      try {
        const res = await api().toggle_pin_schematic(pin.dataset.pin);
        if (res.ok) { schState.pinned = new Set((res.data || []).map(String)); pinsPush('sch', res.data); }
        loadSchematics();
      } catch (_) { /* ignore */ }
      return;
    }
    const row = e.target.closest('tr[data-idx], .sch-card[data-idx]');
    if (!row) return;
    if (e.target.closest('swg-creature')) return; // orbiting a card model isn't a click-through
    const schem = schState.rows[safeInt(row.dataset.idx)];
    if (schem && row.dataset.id) openSchematicPage(row.dataset.id, schem.name);
  };
  // the Pinned / Community review headers (table row / card strip) fold their rows away
  const schToggleGroup = (g) => {
    const key = g.dataset.groupfold === 'pin' ? SCH_PIN_FOLD : SCH_REVIEW_FOLD;
    try { localStorage.setItem(key, schFolded(key) ? '0' : '1'); } catch (_) {}
    renderSchRows();
  };
  ['#sch-body', '#sch-cards'].forEach((sel) => {
    $(sel).addEventListener('click', (e) => { const g = e.target.closest('[data-groupfold]'); if (g) { schToggleGroup(g); return; } schListClick(e); });
    $(sel).addEventListener('keydown', (e) => { const g = (e.key === 'Enter' || e.key === ' ') && e.target.closest('[data-groupfold]'); if (g) { e.preventDefault(); schToggleGroup(g); } });
  });

  // list/cards toggle — same icon pair as Lab and Factories
  const schSyncViewBtn = () => {
    $('#sch-viewtoggle').innerHTML = `<i class="fa-solid ${schState.view === 'cards' ? 'fa-list' : 'fa-table-cells-large'}"></i>`;
    $('#sch-viewtoggle').title = schState.view === 'cards' ? 'Switch to list view' : 'Switch to card view (3D models)';
  };
  schSyncViewBtn();
  $('#sch-viewtoggle').addEventListener('click', () => {
    schState.view = schState.view === 'cards' ? 'list' : 'cards';
    localStorage.setItem('sch-view', schState.view);
    schSyncViewBtn();
    renderSchRows();
  });

  // subcategory chip (breadcrumb filter) — click clears it
  $('#sch-subchip').addEventListener('click', () => {
    schState.subcategory = '';
    schState.page = 1;
    loadSchematics();
  });
  $('#sch-category').addEventListener('change', () => { schState.subcategory = ''; });

  // 3D zoom modal + recolor popover from the detail card's buttons
  document.addEventListener('click', (e) => {
    const z = e.target.closest('[data-mvzoom]');
    if (z) { scdModelZoom(z.dataset.mvzoom); return; }
    const rc = e.target.closest('[data-mvrecolor]');
    if (rc) scdOpenRecolorPop(rc);
  });
  // Escape closes any full-screen lightbox (model zoom), else the frontmost
  // floating screenshot window
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    const ov = document.querySelector('.sb-lightbox');
    if (ov) { ov.remove(); return; }
    const wins = [...document.querySelectorAll('.sb-shotwin')];
    if (wins.length) {
      wins.sort((a, b) => safeInt(a.style.zIndex) - safeInt(b.style.zIndex)).pop().remove();
    }
  });

  initSchematicPage();
}
