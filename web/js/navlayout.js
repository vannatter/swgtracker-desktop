/* Sidebar layout — ONE source of truth for the menu's order: `nav_layout` in config
   (mirrored to localStorage for an instant boot). The HTML's menu is only the
   default; at boot the list is rebuilt from the saved layout, and Edit mode (the
   pencil in the menu's foot, or Settings › Menu layout) lets you drag pages
   between folders or to the top level and drag folders to reorder. Reset puts the
   HTML default back. Pages added in a later version slot into their default spot.

   layout = { entries: [ { page: 'home' } | { group: 'galaxy', label, icon, items: ['pulse', …] } … ], hidden: ['decor', …] }
   hidden = pages you've taken out of the menu (Ideas #71, Murt_88): the eye in Edit mode.
   They stay reachable by search and shortcuts; Edit mode shows them dimmed to bring back.
   Folders carry their label + icon (the HTML's for built-ins, yours for ones you create:
   group ids 'custom-<n>'). Rename / re-icon any folder; custom ones can be deleted.

   Menu customization (Ideas #98, Lamika): hiding was there but nobody found it, and taking
   thirty pages out meant thirty eye clicks. So: right-click any page or folder (Hide, Choose
   pages…, Rearrange…), a sliders button in the menu's foot, a one-time hint for anyone who
   never touched the menu, and the Choose pages dialog — every page as a tick box by folder,
   All / None per folder, ↑↓ to move folders, starter presets, and the sidebar extras
   (Server Pulse panel, New/Updated flags) as switches.
   The layout also lives in the account (api/prefs.php ui.nav_layout — per game server, like
   every ui pref), so other computers and swgtracker.com's menu (js/nav-layout.js there) show
   the same thing. The account copy wins once it answers; an install with a layout the account
   has never seen pushes it up once. Reset saves an empty layout there ({entries:[],hidden:[]}
   = the default) so a reset sticks on every machine.
   layout.hidden may carry keys this app doesn't have (the website's own pages, 'site:…', or
   pages from a newer version): they're kept as they are (navLayoutState.other).
   layout.extras_off = sidebar extras switched off: 'pulse', 'flags'. */

const navLayoutState = { def: null, editing: false, drag: null, dlgGroup: null, dlgIcon: '',
  other: [], extrasOff: new Set(), hasSaved: false, acctAt: 0, acctKnown: false, acctAnswered: false, pick: null };
// sidebar extras you can switch off (layout.extras_off) — 'flags' is honoured by the website too
const NAV_EXTRAS = [
  { key: 'pulse', label: 'Server Pulse panel', sub: 'the status box under the menu' },
  { key: 'flags', label: 'New / Updated flags', sub: 'the pills on pages that changed lately' },
];
// starter sets for Choose pages (Home and Settings always stay). Pick one or more — they add up.
const NAV_PRESETS = [
  { key: 'all', label: 'Everything', icon: 'fa-border-all', pages: null },
  { key: 'crafter', label: 'Crafter', icon: 'fa-hammer', pages: ['resources', 'shop', 'schematics', 'topspawns', 'alerts', 'lab', 'restree',
    'myschematics', 'stockpile', 'components', 'cgroups', 'wishlist', 'harvesters', 'factories', 'characters', 'monitor', 'ideas'] },
  { key: 'hunter', label: 'Resource hunter', icon: 'fa-satellite', pages: ['resources', 'shop', 'topspawns', 'alerts', 'restree', 'planetmap',
    'stockpile', 'wishlist', 'harvesters', 'isd', 'scanner', 'characters', 'monitor', 'ideas'] },
  { key: 'trader', label: 'Trader', icon: 'fa-tags', pages: ['resources', 'schematics', 'shops', 'stockpile', 'networth', 'sales', 'insights', 'customers',
    'commissions', 'purchases', 'inventory', 'restock', 'expired', 'upkeep', 'prices', 'trade', 'factories', 'characters', 'monitor', 'ideas'] },
  { key: 'beast', label: 'Beast master', icon: 'fa-paw', pages: ['resources', 'schematics', 'alerts', 'lab', 'stables', 'pets', 'creatures', 'specials',
    'hydro', 'incubator', 'mutation', 'stockpile', 'characters', 'monitor', 'ideas'] },
];
const NAV_ACCT_MS = 10 * 60 * 1000; // re-read the account copy at most this often (on focus)
const NAV_FOLDER_ICONS = ['fa-folder', 'fa-star', 'fa-bolt', 'fa-gem', 'fa-scroll', 'fa-hammer', 'fa-flask', 'fa-map-location-dot', 'fa-city', 'fa-shield-halved',
  'fa-coins', 'fa-paw', 'fa-dog', 'fa-dragon', 'fa-box-open', 'fa-store', 'fa-tags', 'fa-building', 'fa-toolbox', 'fa-users', 'fa-envelope', 'fa-note-sticky',
  'fa-wand-magic-sparkles', 'fa-terminal', 'fa-bell', 'fa-gear', 'fa-heart', 'fa-cubes', 'fa-tractor', 'fa-industry', 'fa-chart-line', 'fa-cart-shopping',
  'fa-warehouse', 'fa-user-group', 'fa-fire', 'fa-rocket', 'fa-crown', 'fa-bookmark', 'fa-compass', 'fa-earth-americas', 'fa-layer-group', 'fa-list', 'fa-circle-dot', 'fa-jedi'];
const navHeadLabel = (h) => [...h.childNodes].filter((n) => n.nodeType === Node.TEXT_NODE).map((n) => n.textContent).join(' ').trim();
const navHeadIcon = (h) => { const i = h.querySelector('i:first-child'); return i ? [...i.classList].find((c) => c.startsWith('fa-') && c !== 'fa-solid') || 'fa-folder' : 'fa-folder'; };
// a folder head's markup (built once, re-skinned on rename): icon, label, caret, dot, edit-mode tools
function navHeadFill(h, label, icon) {
  h.innerHTML = `<i class="fa-solid ${escapeHtml(icon || 'fa-folder')}"></i> ${escapeHtml(label)} <span class="nav-head-tools"><a role="button" data-navedit title="Rename or change the icon"><i class="fa-solid fa-pen"></i></a>${h.dataset.navgroup.startsWith('custom-') ? '<a role="button" data-navdel title="Delete this folder (its pages move to the top level)"><i class="fa-solid fa-xmark"></i></a>' : ''}</span><i class="fa-solid fa-caret-down nav-group-caret"></i><span class="nav-group-dot" hidden></span>`;
  h.removeAttribute('title'); // no hover tip on folder heads — it added nothing (Dustin)
}

// read the menu as it stands in the DOM
function navLayoutFromDom() {
  const entries = [];
  let cur = null;
  document.querySelectorAll('.app-sidebar .nav-list > li').forEach((li) => {
    if (li.classList.contains('nav-group-head')) { cur = { group: li.dataset.navgroup, label: navHeadLabel(li), icon: navHeadIcon(li), items: [] }; entries.push(cur); return; }
    if (!li.dataset.page) return;
    if (li.dataset.group && cur && cur.group === li.dataset.group) cur.items.push(li.dataset.page);
    else { cur = null; entries.push({ page: li.dataset.page }); }
  });
  const hidden = [...document.querySelectorAll('.app-sidebar .nav-list > li.nav-item.nav-hidden[data-page]')].map((li) => li.dataset.page);
  return { entries, hidden };
}

// Home and Settings can't be hidden — Settings is where the menu editor lives
const NAV_UNHIDEABLE = new Set(['home', 'settings']);
// a folder whose pages are all hidden drops out of the menu too
function navHideSync() {
  document.querySelectorAll('.app-sidebar .nav-group-head[data-navgroup]').forEach((h) => {
    const its = [...document.querySelectorAll(`.app-sidebar .nav-item[data-group="${h.dataset.navgroup}"]`)];
    h.classList.toggle('nav-allhidden', its.length > 0 && its.every((li) => li.classList.contains('nav-hidden')));
  });
  if (typeof syncNavGroupDots === 'function') syncNavGroupDots();
}
function navHideBtns() {
  document.querySelectorAll('.app-sidebar .nav-list > li.nav-item[data-page]').forEach((li) => {
    if (NAV_UNHIDEABLE.has(li.dataset.page) || li.querySelector('[data-navhide]')) return;
    li.insertAdjacentHTML('beforeend', '<a role="button" class="nav-hide-btn" data-navhide title="Hide from the menu"><i class="fa-solid fa-eye"></i></a>');
  });
}
function navHidePaint(li) {
  const b = li.querySelector('[data-navhide]'); if (!b) return;
  const off = li.classList.contains('nav-hidden');
  b.title = off ? 'Hidden — click to show it in the menu again' : 'Hide from the menu';
  b.innerHTML = `<i class="fa-solid ${off ? 'fa-eye-slash' : 'fa-eye'}"></i>`;
}

// saved layout + anything the default knows that the saved one doesn't (new pages/folders)
function navLayoutMerge(saved) {
  const def = navLayoutState.def;
  const pages = new Set(); const groups = new Set();
  def.entries.forEach((e) => { if (e.page) pages.add(e.page); else { groups.add(e.group); e.items.forEach((p) => pages.add(p)); } });
  const out = { entries: [] }; const placed = new Set(); const placedGroups = new Set();
  const defGroup = (g) => def.entries.find((x) => x.group === g) || {};
  (saved && Array.isArray(saved.entries) ? saved.entries : []).forEach((e) => {
    if (e && e.page && pages.has(e.page) && !placed.has(e.page)) { out.entries.push({ page: e.page }); placed.add(e.page); }
    else if (e && e.group && (groups.has(e.group) || String(e.group).startsWith('custom-')) && !placedGroups.has(e.group)) {
      const items = (Array.isArray(e.items) ? e.items : []).filter((p) => pages.has(p) && !placed.has(p));
      items.forEach((p) => placed.add(p));
      out.entries.push({ group: e.group, label: String(e.label || defGroup(e.group).label || 'Folder').slice(0, 24), icon: NAV_FOLDER_ICONS.includes(e.icon) ? e.icon : (defGroup(e.group).icon || 'fa-folder'), items });
      placedGroups.add(e.group);
    }
  });
  // leftovers go where the default puts them: into their default folder if it exists, else at the end
  def.entries.forEach((e) => {
    if (e.page) { if (!placed.has(e.page)) { out.entries.push({ page: e.page }); placed.add(e.page); } return; }
    let g = out.entries.find((x) => x.group === e.group);
    if (!g) { g = { group: e.group, label: e.label, icon: e.icon, items: [] }; out.entries.push(g); placedGroups.add(e.group); }
    e.items.forEach((p) => { if (!placed.has(p)) { g.items.push(p); placed.add(p); } });
  });
  // hidden: this app's pages, plus keys it doesn't know (the website's own pages, newer pages) kept as they are
  const okKey = (p) => typeof p === 'string' && /^[a-z0-9_:/-]{1,48}$/.test(p) && !NAV_UNHIDEABLE.has(p);
  out.hidden = [...new Set((saved && Array.isArray(saved.hidden) ? saved.hidden : []).filter(okKey))].slice(0, 200);
  const xo = [...new Set((saved && Array.isArray(saved.extras_off) ? saved.extras_off : []).filter(okKey))];
  if (xo.length) out.extras_off = xo;
  return out;
}

// rebuild the DOM list in the layout's order (the <li>s are moved, never recreated —
// their pills, listeners and fold state ride along)
function navLayoutApply(layout) {
  const ul = document.querySelector('.app-sidebar .nav-list');
  const heads = {}; const items = {};
  ul.querySelectorAll('.nav-group-head').forEach((h) => { heads[h.dataset.navgroup] = h; });
  ul.querySelectorAll('.nav-item[data-page]').forEach((i) => { items[i.dataset.page] = i; });
  const frag = document.createDocumentFragment();
  const keepHeads = new Set();
  layout.entries.forEach((e) => {
    if (e.page) {
      const li = items[e.page]; if (!li) return;
      delete li.dataset.group; li.classList.remove('nav-group-item'); li.style.display = '';
      frag.appendChild(li);
    } else {
      let h = heads[e.group];
      if (!h) {
        if (!String(e.group).startsWith('custom-')) return;
        h = document.createElement('li'); h.className = 'nav-group-head'; h.dataset.navgroup = e.group; heads[e.group] = h;
      }
      keepHeads.add(e.group);
      navHeadFill(h, e.label || navHeadLabel(h) || 'Folder', e.icon || navHeadIcon(h));
      if (typeof navGroupWire === 'function') navGroupWire(h);
      frag.appendChild(h);
      e.items.forEach((p) => {
        const li = items[p]; if (!li) return;
        li.dataset.group = e.group; li.classList.add('nav-group-item');
        li.style.display = h.classList.contains('collapsed') && !navLayoutState.editing ? 'none' : '';
        frag.appendChild(li);
      });
    }
  });
  ul.appendChild(frag);
  const hid = new Set(layout.hidden || []);
  Object.entries(items).forEach(([p, li]) => { li.classList.toggle('nav-hidden', hid.has(p)); navHidePaint(li); });
  navLayoutState.other = [...hid].filter((p) => !items[p]);
  navExtrasApply(layout.extras_off);
  navHideSync();
  Object.keys(heads).forEach((g) => { if (g.startsWith('custom-') && !keepHeads.has(g)) heads[g].remove(); }); // deleted / reset-away folders
  if (typeof syncNavGroupDots === 'function') syncNavGroupDots();
  if (typeof navSearchApply === 'function' && $('#nav-search') && $('#nav-search').value) navSearchApply();
}

// the layout as saved: the DOM's order and hidden pages + the keys this app doesn't show + extras
function navLayoutCurrent() {
  const l = navLayoutFromDom();
  navLayoutState.other.forEach((p) => { if (!l.hidden.includes(p)) l.hidden.push(p); });
  const xo = [...navLayoutState.extrasOff];
  if (xo.length) l.extras_off = xo;
  return l;
}
// this install's copies: localStorage (instant boot) + config (survives a storage wipe)
function navLocalStore(layout) {
  try { if (layout) localStorage.setItem('nav_layout', JSON.stringify(layout)); else localStorage.removeItem('nav_layout'); } catch (_) {}
  try { api().set_config('nav_layout', layout || null); } catch (_) {}
}
let navAcctTimer = 0;
function navAcctPut(layout) {
  clearTimeout(navAcctTimer);
  navAcctTimer = setTimeout(() => {
    apiFetch('PUT', 'api/prefs.php', { data: { ui: { nav_layout: layout } } })
      .then((r) => { if (r && r.ok) navLayoutState.acctKnown = true; })
      .catch(() => { /* offline — the next save or launch pushes it */ });
  }, 700);
}
function navLayoutSave() {
  const layout = navLayoutCurrent();
  navLocalStore(layout);
  navLayoutState.hasSaved = true;
  navAcctPut(layout);
  navHintDone();
}
// put a layout back (Undo) and save it
function navRestore(layout) {
  navLayoutApply(navLayoutMerge(layout));
  navRefold();
  navLayoutSave();
}
function navRefold() {
  document.querySelectorAll('.nav-group-head[data-navgroup]').forEach((h) => { if (typeof navGroupApply === 'function') navGroupApply(h, h.classList.contains('collapsed')); });
}
function navLayoutReset() {
  const before = navLayoutCurrent();
  navLocalStore(null);
  navLayoutState.hasSaved = false;
  navLayoutApply(navLayoutState.def);
  navRefold();
  navAcctPut({ entries: [], hidden: [] }); // the account's "default" — so the reset sticks on every machine
  toastAction('Menu back to the default layout', 'Undo', () => navRestore(before));
}

// ---- sidebar extras (Server Pulse panel, New/Updated flags) ----
function navExtrasApply(off) {
  navLayoutState.extrasOff = new Set(Array.isArray(off) ? off : []);
  document.body.classList.toggle('nav-no-pulse', navLayoutState.extrasOff.has('pulse'));
  document.body.classList.toggle('nav-no-flags', navLayoutState.extrasOff.has('flags'));
  if (typeof syncNavGroupDots === 'function') syncNavGroupDots();
}

// ---- the account copy (api/prefs.php ui.nav_layout) ----
async function navAcctSync(force = false) {
  if (!force && Date.now() - navLayoutState.acctAt < NAV_ACCT_MS) return;
  if (navLayoutState.editing || navLayoutState.pick) return; // never yank the menu out from under an edit
  navLayoutState.acctAt = Date.now();
  let ui = null;
  try {
    const r = await apiGetShared('api/prefs.php', null, 5000);
    if (r && r.ok && r.data) ui = r.data.ui || {};
  } catch (_) { /* offline / older site */ }
  navLayoutState.acctAnswered = true;
  if (!ui) { navHintCheck(); return; }
  const acct = ui.nav_layout;
  if (!acct || typeof acct !== 'object') {
    // the account has never had one: this install's layout goes up once
    if (navLayoutState.hasSaved) navAcctPut(navLayoutCurrent());
    navHintCheck();
    return;
  }
  navLayoutState.acctKnown = true;
  if (navLayoutState.editing || navLayoutState.pick) return;
  const merged = navLayoutMerge(acct);
  const isDefault = !(acct.entries || []).length && !(acct.hidden || []).length && !(acct.extras_off || []).length;
  if (JSON.stringify(merged) !== JSON.stringify(navLayoutCurrent())) { navLayoutApply(merged); navRefold(); }
  navLocalStore(isDefault ? null : merged);
  navLayoutState.hasSaved = !isDefault;
  if (!isDefault) navHintDone();
  navHintCheck();
}

// ---- one-time hint for anyone who never customized the menu ----
function navHintDone() {
  try { localStorage.setItem('nav_hint_done', '1'); } catch (_) {}
  try { api().set_config('nav_hint_done', true); } catch (_) {}
  const h = $('#nav-hint'); if (h) h.hidden = true;
}
async function navHintCheck() {
  const h = $('#nav-hint'); if (!h) return;
  let done = false;
  try { done = localStorage.getItem('nav_hint_done') === '1'; } catch (_) {}
  if (done || navLayoutState.hasSaved || navLayoutState.acctKnown || !navLayoutState.acctAnswered) { h.hidden = true; return; }
  let cfg = null;
  try { const r = await api().get_config(); cfg = r && r.ok ? r.data : null; } catch (_) { /* no config */ }
  if (!cfg || cfg.nav_hint_done || cfg.nav_layout) { h.hidden = true; return; }
  let toured = !!cfg.tour_seen;
  try { toured = toured || localStorage.getItem('tourSeen') === '1'; } catch (_) {}
  h.hidden = !toured; // first-run tour first — the hint waits for the next launch
}

// ---- hide from the right-click menu ----
const navItemLabel = (li) => (li.querySelector('.nav-label')?.textContent
  || [...li.childNodes].filter((n) => n.nodeType === Node.TEXT_NODE).map((n) => n.textContent).join(' ')).replace(/\s+/g, ' ').trim();
// a page the player could see in the menu right now (not off on this game server, not an Advanced-tools page while that's off)
const navPickable = (li) => !li.classList.contains('srv-off') && !(li.classList.contains('power-only') && !document.body.classList.contains('power-tools'));
function navHidePages(pages, msg) {
  const before = navLayoutCurrent();
  pages.forEach((p) => {
    const li = document.querySelector(`.app-sidebar .nav-item[data-page="${p}"]`);
    if (!li || NAV_UNHIDEABLE.has(p)) return;
    li.classList.add('nav-hidden'); navHidePaint(li);
  });
  navHideSync();
  navLayoutSave();
  toastAction(msg, 'Undo', () => navRestore(before));
}
function navShowAll() {
  const before = navLayoutCurrent();
  document.querySelectorAll('.app-sidebar .nav-item.nav-hidden[data-page]').forEach((li) => { li.classList.remove('nav-hidden'); navHidePaint(li); });
  navHideSync();
  navLayoutSave();
  toastAction('Every page is back in the menu', 'Undo', () => navRestore(before));
}
function navEditStart() {
  const sb = document.querySelector('.app-sidebar');
  if (sb.classList.contains('collapsed')) $('#side-collapse').click(); // editing needs the labels
  navEditSet(true);
}

function navCtxClose() { const m = $('#nav-ctx'); if (m) m.hidden = true; }
function navCtxOpen(e) {
  if (navLayoutState.editing) return; // edit mode has its own tools
  if (e.target.closest('input, textarea')) return; // text fields keep their own menu
  e.preventDefault();
  const li = e.target.closest('.nav-item[data-page]');
  const head = e.target.closest('.nav-group-head[data-navgroup]');
  const rows = [];
  if (li) {
    const name = navItemLabel(li);
    if (NAV_UNHIDEABLE.has(li.dataset.page)) rows.push({ label: `${name} always stays in the menu`, icon: 'fa-lock', off: true });
    else rows.push({ label: `Hide ${name}`, icon: 'fa-eye-slash', fn: () => navHidePages([li.dataset.page], `${name} is hidden from the menu`) });
  } else if (head) {
    const name = navHeadLabel(head);
    const pages = [...document.querySelectorAll(`.app-sidebar .nav-item[data-group="${head.dataset.navgroup}"]`)].filter((x) => navPickable(x) && !x.classList.contains('nav-hidden')).map((x) => x.dataset.page);
    if (pages.length) rows.push({ label: `Hide the ${name} folder`, icon: 'fa-eye-slash', fn: () => navHidePages(pages, `${name} is hidden from the menu`) });
  }
  if (rows.length) rows.push(null);
  rows.push({ label: 'Choose pages…', icon: 'fa-list-check', fn: navPickOpen });
  rows.push({ label: 'Rearrange the menu…', icon: 'fa-up-down-left-right', fn: navEditStart });
  const nHid = [...document.querySelectorAll('.app-sidebar .nav-item.nav-hidden[data-page]')].filter(navPickable).length;
  if (nHid) rows.push({ label: `Show ${nHid === 1 ? 'the hidden page' : `all ${nHid} hidden pages`}`, icon: 'fa-eye', fn: navShowAll });
  let m = $('#nav-ctx');
  if (!m) {
    m = document.createElement('div'); m.id = 'nav-ctx'; m.className = 'nav-ctx'; m.setAttribute('role', 'menu');
    document.body.appendChild(m);
    m.addEventListener('click', (ev) => {
      const b = ev.target.closest('[data-i]'); if (!b || b.disabled) return;
      const fn = m._fns[+b.dataset.i]; navCtxClose(); if (fn) fn();
    });
  }
  m._fns = rows.map((r) => (r && r.fn) || null);
  m.innerHTML = rows.map((r, i) => (r ? `<button type="button" role="menuitem" class="nav-ctx-row" data-i="${i}"${r.off ? ' disabled' : ''}><i class="fa-solid ${r.icon}"></i> ${escapeHtml(r.label)}</button>` : '<div class="nav-ctx-sep"></div>')).join('');
  m.hidden = false;
  const w = m.offsetWidth; const hgt = m.offsetHeight;
  m.style.left = `${Math.max(4, Math.min(e.clientX, window.innerWidth - w - 6))}px`;
  m.style.top = `${Math.max(4, Math.min(e.clientY, window.innerHeight - hgt - 6))}px`;
}

// ---- Choose pages: every page as a tick box, by folder ----
function navPickOpen() {
  navCtxClose();
  if (navLayoutState.editing) navEditSet(false);
  const cur = navLayoutCurrent();
  navLayoutState.pick = {
    hidden: new Set(cur.hidden),
    order: cur.entries.filter((e) => e.group).map((e) => e.group),
    extrasOff: new Set(navLayoutState.extrasOff),
    presets: new Set(),
  };
  navPickRender();
  $('#navpick-modal').hidden = false;
}
function navPickClose() { $('#navpick-modal').hidden = true; navLayoutState.pick = null; }
const navItemIcon = (li) => { const i = li.querySelector('i.fa-solid'); return i ? [...i.classList].find((c) => c.startsWith('fa-') && c !== 'fa-solid') || 'fa-circle' : 'fa-circle'; };
function navPickRender() {
  const pk = navLayoutState.pick; if (!pk) return;
  $('#navpick-presets').innerHTML = '<span class="navpick-lbl">Start from</span>' + NAV_PRESETS.map((p) =>
    `<button type="button" class="navpick-preset${pk.presets.has(p.key) ? ' active' : ''}" data-preset="${p.key}"><i class="fa-solid ${p.icon}"></i> ${escapeHtml(p.label)}</button>`).join('');
  const box = (li) => {
    const p = li.dataset.page; const lock = NAV_UNHIDEABLE.has(p);
    return `<label class="navpick-item${lock ? ' is-locked' : ''}"${lock ? ' title="Always in the menu"' : ''}><input type="checkbox" data-page="${escapeHtml(p)}"${lock || !pk.hidden.has(p) ? ' checked' : ''}${lock ? ' disabled' : ''}>`
      + `<i class="fa-solid ${navItemIcon(li)}"></i><span>${escapeHtml(navItemLabel(li))}</span></label>`;
  };
  const shown = pk.order.filter((g) => [...document.querySelectorAll(`.app-sidebar .nav-item[data-group="${g}"]`)].some(navPickable));
  let html = '';
  shown.forEach((g, i) => {
    const head = document.querySelector(`.app-sidebar .nav-group-head[data-navgroup="${g}"]`); if (!head) return;
    const its = [...document.querySelectorAll(`.app-sidebar .nav-item[data-group="${g}"]`)].filter(navPickable);
    const on = its.filter((li) => !pk.hidden.has(li.dataset.page)).length;
    html += `<section class="navpick-sec" data-g="${escapeHtml(g)}"><div class="navpick-sec-head"><i class="fa-solid ${navHeadIcon(head)}"></i><span class="navpick-sec-name">${escapeHtml(navHeadLabel(head))}</span>`
      + `<span class="navpick-count">${on}/${its.length}</span><span class="navpick-tools">`
      + `<a role="button" data-all title="Show every page in this folder">All</a><a role="button" data-none title="Hide this whole folder">None</a>`
      + `<button type="button" class="btn btn-icon" data-up title="Move this folder up"${i === 0 ? ' disabled' : ''}><i class="fa-solid fa-arrow-up"></i></button>`
      + `<button type="button" class="btn btn-icon" data-down title="Move this folder down"${i === shown.length - 1 ? ' disabled' : ''}><i class="fa-solid fa-arrow-down"></i></button>`
      + `</span></div><div class="navpick-grid">${its.map(box).join('')}</div></section>`;
  });
  const loose = [...document.querySelectorAll('.app-sidebar .nav-list > li.nav-item[data-page]')].filter((li) => !li.dataset.group && navPickable(li));
  if (loose.length) html += `<section class="navpick-sec" data-g=""><div class="navpick-sec-head"><i class="fa-solid fa-bars"></i><span class="navpick-sec-name">Outside folders</span></div><div class="navpick-grid">${loose.map(box).join('')}</div></section>`;
  const body = $('#navpick-body'); const top = body.scrollTop;
  body.innerHTML = html;
  body.scrollTop = top; // a tick re-renders the counts — keep your place
  $('#navpick-extras').innerHTML = '<div class="navpick-sec-head"><i class="fa-solid fa-wand-magic-sparkles"></i><span class="navpick-sec-name">Sidebar extras</span></div><div class="navpick-grid">'
    + NAV_EXTRAS.map((x) => `<label class="navpick-item" title="${escapeHtml(x.sub)}"><input type="checkbox" data-extra="${x.key}"${pk.extrasOff.has(x.key) ? '' : ' checked'}><span>${escapeHtml(x.label)}</span></label>`).join('')
    + '</div>';
}
function navPickPreset(key) {
  const pk = navLayoutState.pick;
  if (key === 'all') pk.presets = new Set(['all']);
  else { pk.presets.delete('all'); if (pk.presets.has(key)) pk.presets.delete(key); else pk.presets.add(key); }
  if (!pk.presets.size) pk.presets.add('all');
  const want = new Set(NAV_UNHIDEABLE);
  let everything = false;
  pk.presets.forEach((k) => { const p = NAV_PRESETS.find((x) => x.key === k); if (!p) return; if (!p.pages) everything = true; else p.pages.forEach((x) => want.add(x)); });
  document.querySelectorAll('.app-sidebar .nav-item[data-page]').forEach((li) => {
    if (!navPickable(li)) return; // pages you can't see here keep what they had
    const p = li.dataset.page;
    if (everything || want.has(p)) pk.hidden.delete(p); else pk.hidden.add(p);
  });
  navPickRender();
}
function navPickSave() {
  const pk = navLayoutState.pick; if (!pk) return;
  const before = navLayoutCurrent();
  const l = navLayoutFromDom();
  // folders take the dialog's order, in the slots folders already hold (loose pages stay put)
  const slots = []; l.entries.forEach((e, i) => { if (e.group) slots.push(i); });
  const groups = slots.map((i) => l.entries[i]);
  const ordered = pk.order.map((g) => groups.find((e) => e.group === g)).filter(Boolean);
  groups.forEach((e) => { if (!ordered.includes(e)) ordered.push(e); });
  slots.forEach((at, k) => { l.entries[at] = ordered[k]; });
  l.hidden = [...pk.hidden];
  const xo = [...pk.extrasOff]; if (xo.length) l.extras_off = xo;
  navLayoutState.pick = null;
  $('#navpick-modal').hidden = true;
  navLayoutApply(navLayoutMerge(l));
  navRefold();
  navLayoutSave();
  toastAction('Menu saved — to your account too', 'Undo', () => navRestore(before));
}
function initNavPick() {
  const modal = $('#navpick-modal'); if (!modal) return;
  $('#navpick-cancel').addEventListener('click', navPickClose);
  $('#navpick-save').addEventListener('click', navPickSave);
  $('#navpick-reset').addEventListener('click', () => { navPickClose(); navLayoutReset(); });
  $('#navpick-drag').addEventListener('click', () => { navPickClose(); navEditStart(); });
  modal.addEventListener('click', (e) => {
    if (e.target === modal) { navPickClose(); return; }
    const pk = navLayoutState.pick; if (!pk) return;
    const pre = e.target.closest('[data-preset]');
    if (pre) { navPickPreset(pre.dataset.preset); return; }
    const sec = e.target.closest('.navpick-sec'); const g = sec ? sec.dataset.g : null;
    const its = () => [...document.querySelectorAll(`.app-sidebar .nav-item[data-group="${g}"]`)].filter(navPickable).map((li) => li.dataset.page);
    if (g && e.target.closest('[data-all]')) { its().forEach((p) => pk.hidden.delete(p)); pk.presets.clear(); navPickRender(); return; }
    if (g && e.target.closest('[data-none]')) { its().forEach((p) => { if (!NAV_UNHIDEABLE.has(p)) pk.hidden.add(p); }); pk.presets.clear(); navPickRender(); return; }
    const mv = e.target.closest('[data-up], [data-down]');
    if (g && mv && !mv.disabled) {
      // swap with the next folder that shows in the dialog (empty / server-off ones keep their spot)
      const vis = pk.order.filter((x) => modal.querySelector(`.navpick-sec[data-g="${x}"]`));
      const k = vis.indexOf(g); const other = vis[k + (mv.hasAttribute('data-up') ? -1 : 1)];
      if (other) { const a = pk.order.indexOf(g); const b = pk.order.indexOf(other); pk.order[a] = other; pk.order[b] = g; }
      navPickRender();
      modal.querySelector(`.navpick-sec[data-g="${g}"]`)?.scrollIntoView({ block: 'nearest' });
    }
  });
  modal.addEventListener('change', (e) => {
    const pk = navLayoutState.pick; if (!pk) return;
    const cb = e.target.closest('input[type="checkbox"]'); if (!cb) return;
    if (cb.dataset.extra) { if (cb.checked) pk.extrasOff.delete(cb.dataset.extra); else pk.extrasOff.add(cb.dataset.extra); return; }
    if (!cb.dataset.page) return;
    if (cb.checked) pk.hidden.delete(cb.dataset.page); else pk.hidden.add(cb.dataset.page);
    pk.presets.clear();
    navPickRender();
  });
  modal.addEventListener('keydown', (e) => { if (e.key === 'Escape') navPickClose(); });
}

// ---- edit mode: drag pages and folders around ----
function navEditSet(on) {
  navLayoutState.editing = on;
  const sb = document.querySelector('.app-sidebar');
  sb.classList.toggle('nav-editing', on);
  document.querySelectorAll('.app-sidebar .nav-item[data-page], .app-sidebar .nav-group-head').forEach((li) => {
    li.draggable = on;
    if (on) li.style.display = ''; // every item visible while editing, even in folded folders
  });
  if (!on) {
    // folded folders hide their items again
    document.querySelectorAll('.nav-group-head.collapsed').forEach((h) => {
      document.querySelectorAll(`.nav-item[data-group="${h.dataset.navgroup}"]`).forEach((el) => { el.style.display = 'none'; });
    });
  }
  const bar = $('#nav-edit-bar');
  if (bar) bar.hidden = !on;
  const sbtn = $('#set-menu-edit');
  if (sbtn) sbtn.innerHTML = on ? '<i class="fa-solid fa-check"></i> Done rearranging' : '<i class="fa-solid fa-up-down-left-right"></i> Rearrange…';
}

// the block a group head drags with: the head + its items
function navGroupBlock(head) {
  const out = [head]; let n = head.nextElementSibling;
  while (n && n.dataset.group === head.dataset.navgroup) { out.push(n); n = n.nextElementSibling; }
  return out;
}

// ---- folder dialog: new folder, or rename / re-icon an existing one ----
function navFolderDialog(groupId) {
  const modal = $('#navfolder-modal'); if (!modal) return;
  const head = groupId ? document.querySelector(`.nav-group-head[data-navgroup="${groupId}"]`) : null;
  navLayoutState.dlgGroup = groupId || null;
  navLayoutState.dlgIcon = head ? navHeadIcon(head) : 'fa-folder';
  $('#navfolder-title').textContent = head ? 'Edit folder' : 'New folder';
  $('#navfolder-name').value = head ? navHeadLabel(head) : '';
  $('#navfolder-icons').innerHTML = NAV_FOLDER_ICONS.map((ic) => `<button type="button" class="navfolder-ico${ic === navLayoutState.dlgIcon ? ' active' : ''}" data-ico="${ic}" title="${ic.replace('fa-', '')}"><i class="fa-solid ${ic}"></i></button>`).join('');
  $('#navfolder-delete').hidden = !(groupId && groupId.startsWith('custom-'));
  modal.hidden = false;
  $('#navfolder-name').focus(); $('#navfolder-name').select();
}
function navFolderSave() {
  const name = $('#navfolder-name').value.trim().slice(0, 24);
  if (!name) { $('#navfolder-name').focus(); return; }
  const ul = document.querySelector('.app-sidebar .nav-list');
  let head = navLayoutState.dlgGroup ? ul.querySelector(`.nav-group-head[data-navgroup="${navLayoutState.dlgGroup}"]`) : null;
  if (!head) {
    head = document.createElement('li'); head.className = 'nav-group-head'; head.dataset.navgroup = `custom-${Date.now().toString(36)}`;
    ul.appendChild(head); // a new folder lands at the bottom — drag it where you want it
    if (typeof navGroupWire === 'function') navGroupWire(head);
    head.draggable = navLayoutState.editing;
  }
  navHeadFill(head, name, navLayoutState.dlgIcon);
  $('#navfolder-modal').hidden = true;
  navLayoutSave();
  if (typeof syncNavGroupDots === 'function') syncNavGroupDots();
}
function navFolderDelete() {
  const g = navLayoutState.dlgGroup; if (!g || !g.startsWith('custom-')) return;
  const ul = document.querySelector('.app-sidebar .nav-list');
  const head = ul.querySelector(`.nav-group-head[data-navgroup="${g}"]`); if (!head) return;
  navGroupBlock(head).slice(1).forEach((li) => { delete li.dataset.group; li.classList.remove('nav-group-item'); li.style.display = ''; }); // pages stay put, now top-level
  head.remove();
  $('#navfolder-modal').hidden = true;
  navLayoutSave();
}

function initNavLayout() {
  // built-in heads get the shared markup (edit tools included); their HTML label/icon is the default
  document.querySelectorAll('.app-sidebar .nav-group-head').forEach((h) => navHeadFill(h, navHeadLabel(h), navHeadIcon(h)));
  navHideBtns();
  navLayoutState.def = navLayoutFromDom();
  let saved = null;
  try { saved = JSON.parse(localStorage.getItem('nav_layout') || 'null'); } catch (_) {}
  if (saved) { navLayoutApply(navLayoutMerge(saved)); navLayoutState.hasSaved = true; }
  // the durable copy wins once it answers
  (async () => {
    try {
      const cfg = await api().get_config();
      const v = cfg && cfg.ok && cfg.data ? cfg.data.nav_layout : undefined;
      if (v === null) { if (saved) { try { localStorage.removeItem('nav_layout'); } catch (_) {} navLayoutApply(navLayoutState.def); navLayoutState.hasSaved = false; } }
      else if (v !== undefined) {
        navLayoutState.hasSaved = true;
        const merged = navLayoutMerge(v);
        if (JSON.stringify(merged) !== JSON.stringify(navLayoutCurrent())) {
          navLayoutApply(merged);
          try { localStorage.setItem('nav_layout', JSON.stringify(merged)); } catch (_) {}
          // folds were applied against the old order — redo them for the moved items
          navRefold();
        }
      }
    } catch (_) { /* localStorage stands */ }
    navAcctSync(true); // then the account's copy (other computers, swgtracker.com)
  })();
  window.addEventListener('focus', () => navAcctSync(false));

  // right-click anywhere in the menu: Hide / Choose pages… / Rearrange…
  document.querySelector('.app-sidebar').addEventListener('contextmenu', navCtxOpen);
  document.addEventListener('mousedown', (e) => { if (!e.target.closest('#nav-ctx')) navCtxClose(); });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') navCtxClose(); });
  window.addEventListener('blur', navCtxClose);
  document.querySelector('.app-sidebar .nav-list').addEventListener('scroll', navCtxClose, { passive: true });
  initNavPick();
  $('#nav-custom')?.addEventListener('click', (e) => { e.currentTarget.blur(); navPickOpen(); });
  $('#set-menu-pick')?.addEventListener('click', navPickOpen);
  $('#nav-hint-go')?.addEventListener('click', () => { navHintDone(); navPickOpen(); });
  $('#nav-hint-x')?.addEventListener('click', navHintDone);

  const ul = document.querySelector('.app-sidebar .nav-list');
  // edit mode starts from Settings (no standing button in the menu — wasted space, Dustin);
  // the foot grows a Done / Reset line only while editing
  $('#nav-edit-done')?.addEventListener('click', () => navEditSet(false));
  $('#nav-edit-reset')?.addEventListener('click', navLayoutReset);
  $('#set-menu-edit')?.addEventListener('click', () => {
    const sb = document.querySelector('.app-sidebar');
    if (sb.classList.contains('collapsed')) $('#side-collapse').click(); // editing needs the labels
    navEditSet(!navLayoutState.editing);
  });
  $('#set-menu-reset')?.addEventListener('click', navLayoutReset);

  // clicks don't navigate while editing (a drag that ends in place is a click) — but the
  // head's pencil / × do their jobs
  ul.addEventListener('click', (e) => {
    if (!navLayoutState.editing) return;
    e.stopPropagation(); e.preventDefault();
    const hb = e.target.closest('[data-navhide]');
    if (hb) {
      const li = hb.closest('.nav-item[data-page]');
      if (li) { li.classList.toggle('nav-hidden'); navHidePaint(li); navHideSync(); navLayoutSave(); }
      return;
    }
    const ed = e.target.closest('[data-navedit]'); const del = e.target.closest('[data-navdel]');
    const head = e.target.closest('.nav-group-head');
    if (ed && head) navFolderDialog(head.dataset.navgroup);
    else if (del && head) { navLayoutState.dlgGroup = head.dataset.navgroup; navFolderDelete(); }
  }, true);
  $('#nav-edit-newfolder')?.addEventListener('click', () => navFolderDialog(null));
  $('#navfolder-save')?.addEventListener('click', navFolderSave);
  $('#navfolder-cancel')?.addEventListener('click', () => { $('#navfolder-modal').hidden = true; });
  $('#navfolder-delete')?.addEventListener('click', navFolderDelete);
  $('#navfolder-icons')?.addEventListener('click', (e) => {
    const b = e.target.closest('[data-ico]'); if (!b) return;
    navLayoutState.dlgIcon = b.dataset.ico;
    document.querySelectorAll('#navfolder-icons .navfolder-ico').forEach((x) => x.classList.toggle('active', x === b));
  });
  $('#navfolder-modal')?.addEventListener('keydown', (e) => { if (e.key === 'Enter' && e.target.id === 'navfolder-name') navFolderSave(); if (e.key === 'Escape') $('#navfolder-modal').hidden = true; });
  $('#navfolder-modal')?.addEventListener('click', (e) => { if (e.target === $('#navfolder-modal')) $('#navfolder-modal').hidden = true; });

  ul.addEventListener('dragstart', (e) => {
    if (!navLayoutState.editing) { e.preventDefault(); return; }
    const li = e.target.closest('li'); if (!li) return;
    navLayoutState.drag = li;
    li.classList.add('nav-dragging');
    e.dataTransfer.effectAllowed = 'move';
    try { e.dataTransfer.setData('text/plain', li.dataset.page || li.dataset.navgroup || ''); } catch (_) {}
  });
  ul.addEventListener('dragend', () => {
    const d = navLayoutState.drag; navLayoutState.drag = null;
    if (d) d.classList.remove('nav-dragging');
    ul.querySelectorAll('.nav-drop-before, .nav-drop-after, .nav-drop-into').forEach((x) => x.classList.remove('nav-drop-before', 'nav-drop-after', 'nav-drop-into'));
  });
  ul.addEventListener('dragover', (e) => {
    const d = navLayoutState.drag; if (!d) return;
    const over = e.target.closest('li'); if (!over || over === d) return;
    e.preventDefault(); e.dataTransfer.dropEffect = 'move';
    ul.querySelectorAll('.nav-drop-before, .nav-drop-after, .nav-drop-into').forEach((x) => x.classList.remove('nav-drop-before', 'nav-drop-after', 'nav-drop-into'));
    const r = over.getBoundingClientRect();
    const dragIsGroup = d.classList.contains('nav-group-head');
    if (!dragIsGroup && over.classList.contains('nav-group-head')) {
      // a page over a folder head: top third = above the folder, else = first in the folder
      over.classList.add(e.clientY < r.top + r.height / 3 ? 'nav-drop-before' : 'nav-drop-into');
      return;
    }
    over.classList.add(e.clientY < r.top + r.height / 2 ? 'nav-drop-before' : 'nav-drop-after');
  });
  ul.addEventListener('drop', (e) => {
    const d = navLayoutState.drag; if (!d) return;
    const over = e.target.closest('li'); if (!over || over === d) return;
    e.preventDefault();
    const r = over.getBoundingClientRect();
    const dragIsGroup = d.classList.contains('nav-group-head');
    const overIsHead = over.classList.contains('nav-group-head');
    const block = dragIsGroup ? navGroupBlock(d) : [d];
    if (!dragIsGroup && overIsHead && e.clientY >= r.top + r.height / 3) {
      // into the folder, first
      d.dataset.group = over.dataset.navgroup; d.classList.add('nav-group-item');
      over.after(d);
    } else {
      const before = e.clientY < r.top + r.height / 2;
      // where a GROUP lands it must not split another folder: target the whole block
      let anchor = over;
      if (dragIsGroup && !overIsHead && over.dataset.group) {
        const head = ul.querySelector(`.nav-group-head[data-navgroup="${over.dataset.group}"]`);
        const b = navGroupBlock(head); anchor = before ? head : b[b.length - 1];
      } else if (dragIsGroup && overIsHead && !before) {
        const b = navGroupBlock(over); anchor = b[b.length - 1];
      }
      if (!dragIsGroup) {
        // a page adopts the folder of what it lands next to (or none at the top level)
        const g = overIsHead ? (before ? '' : over.dataset.navgroup) : (over.dataset.group || '');
        if (g) { d.dataset.group = g; d.classList.add('nav-group-item'); } else { delete d.dataset.group; d.classList.remove('nav-group-item'); }
      }
      if (before) anchor.before(...block); else anchor.after(...block);
    }
    navLayoutSave();
    if (typeof syncNavGroupDots === 'function') syncNavGroupDots();
  });
}
