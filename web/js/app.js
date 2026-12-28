/* SWG Tracker Desktop — app shell: navigation, server pulse, monitor controls, boot.
   Page controllers live in resources.js / schematics.js / stockpile.js /
   sales.js / settings.js (all classic scripts sharing this scope). */

// Pages lazy-load on first visit, matching the Tk tabs' <Map> behavior.
// Date-driven seasonal logo (auto-reverts, no deploy needed). Halloween logo
// runs all of October; add other windows here to match the website's banner.
function seasonalLogoSrc() {
  const d = new Date();
  const m = d.getMonth() + 1; // 1-12
  const day = d.getDate();
  if (m === 10) return 'icon.halloween.png'; // Oct 1-31
  if (m === 11) {
    // Nov 1 through the day after Thanksgiving (4th Thursday). Count Thursdays.
    let thu = 0, tgDay = 0;
    for (let i = 1; i <= 30; i++) { if (new Date(d.getFullYear(), 10, i).getDay() === 4 && ++thu === 4) { tgDay = i; break; } }
    if (tgDay && day <= tgDay + 1) return 'icon.thanksgiving.png';
  }
  if (m === 12 && day <= 26) return 'icon.holiday.png'; // Dec 1 through day after Christmas
  return 'icon.png';
}
function applySeasonalLogo() {
  const src = seasonalLogoSrc();
  if (src === 'icon.png') return;
  document.querySelectorAll('.app-logo, .about-logo').forEach((img) => {
    img.src = src;
    img.style.display = ''; // in case the default errored out earlier
  });
}

// Date-driven holiday accent bar — mirrors the website's holiday_banner()
// (functions.php): a thin gradient fixed across the top, on/off by itself.
function holidayBar() {
  // the dev decor picker previews a look's date; otherwise today
  const d = (window.decorMount && window.decorMount.date) ? window.decorMount.date() : new Date();
  const m = d.getMonth() + 1, day = d.getDate();
  const md = m * 100 + day;
  if (m === 6) return { label: 'Pride Month', grad: 'linear-gradient(90deg,#e40303 0%,#ff8c00 20%,#ffed00 40%,#008026 60%,#24408e 80%,#732982 100%)' };
  if (md >= 701 && md <= 705) return { label: 'Independence Day', grad: 'linear-gradient(90deg,#b22234 0%,#ffffff 50%,#3c3b6e 100%)' };
  if (md === 504 || md === 505) return { label: 'May the 4th Be With You', grad: 'linear-gradient(90deg,#2e67f8 0%,#2ff923 33%,#a05cf7 66%,#f72d2d 100%)' };
  if (md === 213 || md === 214) return { label: "Valentine's Day", grad: 'linear-gradient(90deg,#ff1744 0%,#ff80ab 50%,#ff1744 100%)' };
  if (md === 317) return { label: "St. Patrick's Day", grad: 'linear-gradient(90deg,#0a5c36 0%,#2fbf71 50%,#f5a623 100%)' };
  if (md >= 1001 && md <= 1031) return { label: 'Halloween', grad: 'linear-gradient(90deg,#6b2fa0 0%,#39d353 100%)' };
  if (m === 11) {
    let thu = 0, tgDay = 0;
    for (let i = 1; i <= 30; i++) { if (new Date(d.getFullYear(), 10, i).getDay() === 4 && ++thu === 4) { tgDay = i; break; } }
    if (tgDay && day <= tgDay + 1) return { label: 'Thanksgiving', grad: 'linear-gradient(90deg,#8c3b0c 0%,#d97b29 35%,#f2b705 70%,#7a1f1f 100%)' };
  }
  if (md === 1215) return { label: 'Happy birthday, SWG Tracker (launched Dec 15, 2021)', grad: 'linear-gradient(90deg,#e24350 0%,#f5c542 50%,#e24350 100%)' };
  if (md >= 1201 && md <= 1226) return { label: 'Happy Holidays', grad: 'linear-gradient(90deg,#c8102e 0%,#ffffff 50%,#0f7b3f 100%)' };
  if (md === 1231 || md === 101) return { label: 'Happy New Year', grad: 'linear-gradient(90deg,#bfa14a 0%,#fff3b0 25%,#bfa14a 50%,#fff3b0 75%,#bfa14a 100%)' };
  return null;
}
function applyHolidayBar() {
  const bar = document.getElementById('holiday-bar');
  if (!bar) return;
  const h = holidayBar();
  // the holiday gradient lives on the header's bottom edge (not a strip pinned
  // to the top of the window — Dustin) and Home's band wears it too
  document.documentElement.style.setProperty('--home-band', h ? h.grad : '');
  document.documentElement.style.setProperty('--holiday-seam', h ? h.grad : '');
  document.body.classList.toggle('holiday-on', !!h);
  bar.hidden = true;                 // the old top strip stays retired
  if (h) bar.title = h.label;
}

const PAGE_LOADERS = {
  home: () => loadHome(),
  resources: () => loadResources(),
  shop: () => loadShop(),
  topspawns: () => loadTopSpawns(),
  schematics: () => loadSchematics(),
  cities: () => loadCities(),
  shops: () => loadShops(),
  guilds: () => loadGuilds(),
  wealth: () => loadWealth(),
  gcw: () => loadGcw(),
  pulse: () => loadPulsePage(),
  restree: () => loadRestree(),
  planetmap: () => loadPlanetMap(),
  professions: () => loadProfessions(),
  titles: () => loadTitles(),
  stables: () => loadStables(),
  pets: () => loadPets(),
  creatures: () => loadCreatures(),
  specials: () => loadSpecials(),
  quests: () => loadQuests(),
  hydro: () => {}, incubator: () => {}, mutation: () => {}, // calculators build themselves at boot (initBeastCalcs)
  myschematics: () => loadMySchematics(),
  stockpile: () => syncStockpile(),
  wishlist: () => syncWishlist(),
  sales: () => { salesInvalidateInvCache(); loadSales(); },
  insights: () => loadInsights(),
  customers: () => loadMyCustomers(),
  purchases: () => loadPurchases(),
  characters: () => loadCharactersPage(),
  wardrobe: () => loadWardrobe(),
  harvesters: () => loadHarvesters(),
  factories: () => loadFactories(),
  inventory: () => loadInventory(),
  components: () => loadComponents(),
  upkeep: () => loadVendorUpkeep(),
  cgroups: () => loadCraftGroups(),
  alerts: () => loadAlerts(),
  notes: () => loadNotes(),
  signs: () => loadSigns(),
  macros: () => loadMacros(),
  aliases: () => loadAliases(),
  schembuilder: () => loadSchemBuilder(),
  lab: () => loadLab(),
  monitor: () => { mmInvIndex = null; loadMail(); },   // fresh inventory names on each visit
  isd: () => isdLoadPanel(),
  scanner: () => loadScanner(),
  settings: () => { loadSettings(); loadScanConfig(); }, // scan config renders into #set-scan-section
  ideas: () => loadIdeas(),
  prices: () => loadPriceGuide(),
  trade: () => loadTradePage(),
  contracts: () => loadContractsPage(),
  about: () => loadAbout(),
};
const loadedPages = new Set();

// ---- Navigation ----
// WebKit autocorrect/autofill hints don't belong in filter boxes; inputs are
// created all over (inline editors, dropdown filters), so patch on first focus.
document.addEventListener('focusin', (e) => {
  const i = e.target;
  if (i.tagName === 'INPUT' && ['text', 'search', 'number', ''].includes(i.type || '')) {
    i.autocomplete = 'off';
    i.setAttribute('autocorrect', 'off');
    i.setAttribute('autocapitalize', 'off');
    i.spellcheck = false;
  }
});

// Collapsed-sidebar tooltips: the item's label on one line, with a live counter
// as "Factories (1)". Only while icons stand alone — expanded labels don't need
// repeating on hover. Clear data-tip too: the tooltip layer migrates title ->
// data-tip on hover.
function syncNavTips() {
  const on = document.querySelector('.app-sidebar')?.classList.contains('collapsed');
  document.querySelectorAll('.app-sidebar .nav-item').forEach((item) => {
    if (!on) { item.removeAttribute('title'); delete item.dataset.tip; return; }
    const label = [...item.childNodes].filter((n) => n.nodeType === Node.TEXT_NODE).map((n) => n.textContent).join(' ').replace(/\s+/g, ' ').trim();
    const pill = item.querySelector('.nav-pill');
    const count = pill && !pill.hidden ? String(pill.textContent).trim() : '';
    item.title = count ? `${label} (${count})` : label;
    delete item.dataset.tip;
  });
}

// Sidebar groups (Crafting, Galaxy, Beasts, My Stuff, Vendors, Structures, Tools):
// each head folds its items. localStorage is the instant path, config the durable
// one (WKWebView can drop localStorage across restarts). A folded group shows a
// dot when a hidden item carries a pill (full hoppers, upgrades…) or is the open page.
function navGroupApply(head, collapsed) {
  head.classList.toggle('collapsed', collapsed);
  const searching = ($('#nav-search')?.value || '').trim() !== '';
  if (!searching) document.querySelectorAll(`.nav-item[data-group="${head.dataset.navgroup}"]`).forEach((el) => { el.style.display = collapsed ? 'none' : ''; });
  syncNavGroupDots();
}
function syncNavGroupDots() {
  document.querySelectorAll('.nav-group-head').forEach((head) => {
    const items = [...document.querySelectorAll(`.nav-item[data-group="${head.dataset.navgroup}"]`)];
    const collapsed = head.classList.contains('collapsed');
    const active = items.some((i) => i.classList.contains('active'));
    // a hidden page's pill doesn't count, nor New/Updated flags when they're switched off (Choose pages › Sidebar extras)
    const noFlags = document.body.classList.contains('nav-no-flags');
    const pills = items.some((i) => !i.classList.contains('nav-hidden') && [...i.querySelectorAll('.nav-pill')].some((p) => !p.hidden && !(noFlags && p.classList.contains('nav-flag'))));
    head.classList.toggle('has-active', collapsed && active);
    const dot = head.querySelector('.nav-group-dot');
    const want = !(collapsed && pills);
    if (dot && dot.hidden !== want) dot.hidden = want; // never rewrite: the observer below would see it and loop
  });
}
function navGroupWire(head) {
  if (head.dataset.wired) return;
  head.dataset.wired = '1';
  const name = head.dataset.navgroup;
  head.addEventListener('click', (e) => {
    if (e.target.closest('.nav-head-tools')) return; // the edit-mode pencil / × on the head
    if (document.querySelector('.app-sidebar').classList.contains('nav-editing')) return; // no folding mid-edit
    const c = !head.classList.contains('collapsed');
    navGroupApply(head, c);
    try { localStorage.setItem(`${name}-collapsed`, c ? '1' : ''); } catch (e) { /* ignore */ }
    try { api().set_config(`${name}_collapsed`, c); } catch (e) { /* ignore */ }
  });
  let ls = false;
  try { ls = localStorage.getItem(`${name}-collapsed`) === '1'; } catch (e) { /* ignore */ }
  if (ls) navGroupApply(head, true);
}
function initNavGroups() {
  document.querySelectorAll('.nav-group-head[data-navgroup]').forEach(navGroupWire);
  // honor the durable copies once they answer (they win over a cleared localStorage)
  (async () => {
    let cfg;
    try { cfg = await api().get_config(); } catch (e) { return; }
    if (!cfg || !cfg.ok || !cfg.data) return;
    document.querySelectorAll('.nav-group-head[data-navgroup]').forEach((head) => {
      const v = cfg.data[`${head.dataset.navgroup}_collapsed`];
      if (v === undefined || !!v === head.classList.contains('collapsed')) return;
      navGroupApply(head, !!v);
      try { localStorage.setItem(`${head.dataset.navgroup}-collapsed`, v ? '1' : ''); } catch (e) { /* ignore */ }
    });
  })();
  // pills come and go on their own schedule (attention sweeps) — keep the dots honest
  new MutationObserver((muts) => {
    if (muts.some((m) => m.target.classList && m.target.classList.contains('nav-pill'))) syncNavGroupDots();
  }).observe(document.querySelector('.nav-list'), { attributes: true, attributeFilter: ['hidden'], subtree: true });
}

// Sidebar search: type to filter the menu by page (or folder) name. Matches show
// even inside folded folders; folders with no match hide; Enter opens the first
// match; Esc or × clears; "/" anywhere outside a field jumps to the box.
function navSearchApply() {
  const box = $('#nav-search');
  const q = (box.value || '').trim().toLowerCase();
  $('#nav-search-x').hidden = !q;
  document.querySelector('.app-sidebar').classList.toggle('nav-searching', !!q);
  const heads = {};
  document.querySelectorAll('.nav-group-head').forEach((h) => {
    const label = [...h.childNodes].filter((n) => n.nodeType === Node.TEXT_NODE).map((n) => n.textContent).join(' ').trim().toLowerCase();
    heads[h.dataset.navgroup] = { el: h, label, hits: 0 };
  });
  document.querySelectorAll('.app-sidebar .nav-item').forEach((item) => {
    const label = [...item.childNodes].filter((n) => n.nodeType === Node.TEXT_NODE).map((n) => n.textContent).join(' ').replace(/\s+/g, ' ').trim().toLowerCase();
    const grp = item.dataset.group ? heads[item.dataset.group] : null;
    const hit = !q || label.includes(q) || (grp && grp.label.includes(q));
    if (q) item.style.display = hit ? '' : 'none';
    else item.style.display = grp && grp.el.classList.contains('collapsed') ? 'none' : ''; // back to the folds
    item.classList.toggle('nav-hit', !!q && hit);
    if (grp && hit) grp.hits++;
  });
  Object.values(heads).forEach((g) => { g.el.style.display = q && !g.hits ? 'none' : ''; });
}
function initNavSearch() {
  const box = $('#nav-search');
  if (!box) return;
  box.addEventListener('input', navSearchApply);
  box.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') { box.value = ''; navSearchApply(); box.blur(); return; }
    if (e.key === 'Enter') {
      const first = [...document.querySelectorAll('.app-sidebar .nav-item')].find((i) => i.style.display !== 'none' && i.classList.contains('nav-hit') && i.offsetParent !== null); // offsetParent: skips dev-only items hidden by CSS
      if (first) { showPage(first.dataset.page); box.value = ''; navSearchApply(); box.blur(); }
    }
  });
  $('#nav-search-x').addEventListener('click', () => { box.value = ''; navSearchApply(); box.focus(); });
  // the / shortcut (configurable) lives in shortcuts.js
}

function initNav() {
  initNavLayout();  // the saved order first — folds and search read the rebuilt list
  initNavGroups();
  initNavSearch();
  if (typeof initNavBadges === 'function') initNavBadges(); // New / Updated flags (navbadges.js)
  initGlobalSearch();
  initShortcuts();
  // Scope to the sidebar — Bootstrap tab markup also uses .nav-item (see scd-tabs).
  document.querySelectorAll('.app-sidebar .nav-item').forEach((item) => {
    item.addEventListener('click', () => showPage(item.dataset.page));
  });

  const sidebar = document.querySelector('.app-sidebar');
  const applyCollapsed = (on) => {
    sidebar.classList.toggle('collapsed', on);
    syncNavTips();
    $('#side-collapse i').className = `fa-solid ${on ? 'fa-angles-right' : 'fa-angles-left'}`;
    $('#side-collapse').title = on ? 'Expand menu' : 'Collapse menu';
    localStorage.setItem('sidebar-collapsed', on ? '1' : '');
  };
  $('#side-collapse').addEventListener('click', (e) => {
    applyCollapsed(!sidebar.classList.contains('collapsed'));
    e.currentTarget.blur(); // WebView2 keeps click focus (WKWebView doesn't) — sticky pressed look
  });
  if (localStorage.getItem('sidebar-collapsed') === '1') applyCollapsed(true);

  // Back/forward is keyboard-only: ⌘←/⌘→ (Ctrl on Windows) navigate — but stay
  // out of the way of cursor/line motion while the user is typing in a field.
  document.addEventListener('keydown', (e) => {
    if (!(e.metaKey || e.ctrlKey) || e.altKey || e.shiftKey) return;
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
    const el = document.activeElement;
    if (el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA'
      || el.tagName === 'SELECT' || el.isContentEditable)) return;
    e.preventDefault();
    if (e.key === 'ArrowLeft') goBack(); else goForward();
  });
}

// Browser-style back/forward across page visits (sidebar clicks, drill-ins to
// detail pages, category jumps, …). Two stacks; the floating arrows + ⌘←/⌘→
// drive them. A fresh navigation clears the forward trail, like a browser.
const navBack = [];
const navForward = [];

function currentPageKey() {
  return document.querySelector('.page.active')?.id?.replace(/^page-/, '') || '';
}

function updateNavArrows() {
  const wrap = document.getElementById('nav-arrows');
  if (!wrap) return;
  const b = document.getElementById('nav-back');
  const f = document.getElementById('nav-fwd');
  if (b) b.disabled = navBack.length === 0;
  if (f) f.disabled = navForward.length === 0;
  wrap.hidden = navBack.length === 0 && navForward.length === 0;
}

function goBack() {
  if (!navBack.length) return;
  const from = currentPageKey();
  const prev = navBack.pop();
  if (from) navForward.push(from);
  showPage(prev, { internal: true });
  updateNavArrows();
}

function goForward() {
  if (!navForward.length) return;
  const from = currentPageKey();
  const next = navForward.pop();
  if (from) navBack.push(from);
  showPage(next, { internal: true });
  updateNavArrows();
}

function showPage(key, opts = {}) {
  if (!document.getElementById(`page-${key}`)) return; // never blank the app on a bad key
  // Quests can be re-gated to dev mode (quests.js questsGated — the `dev-only` class)
  if ((key === 'quests' || key === 'quest' || key === 'npc') && typeof questsGated === 'function' && questsGated()) key = 'home';
  // Record where we were so back can return there — but a back/forward hop
  // manages the stacks itself, and a fresh navigation drops the forward trail.
  const from = currentPageKey();
  // asking for the page you're already on (menu click or its shortcut) means
  // "take me back to its clean state" — pages that keep filters listen for this
  if (!opts.internal && from === key) document.dispatchEvent(new CustomEvent('page:again', { detail: { key } }));
  if (!opts.internal && from && from !== key) { navBack.push(from); navForward.length = 0; }
  updateNavArrows();
  // Sub-pages (detail views) keep their parent sidebar item lit.
  const navKey = { schematic: 'schematics', resource: 'resources', myschematic: 'myschematics', schembuilder: 'schematics',
    pet: 'pets', creature: 'creatures', special: 'specials', quest: 'quests', npc: 'quests' }[key] || key;
  document.querySelectorAll('.nav-item').forEach((n) => n.classList.toggle('active', n.dataset.page === navKey));
  syncNavGroupDots();
  if (typeof navBadgeVisit === 'function') navBadgeVisit(navKey);
  document.querySelectorAll('.page').forEach((p) => p.classList.toggle('active', p.id === `page-${key}`));
  // pages that size themselves from their container (Leaflet maps) re-measure on every visit
  document.dispatchEvent(new CustomEvent('page:show', { detail: { key } }));
  // live-state pages reload on every visit, not just the first — mail uploads
  // and cron inventory depletion both move underneath a cached render
  const ALWAYS_RELOAD = new Set(['monitor', 'isd', 'inventory', 'characters', 'home', 'shop']); // shop: live stats each visit // home throttles itself (5 min)
  if (PAGE_LOADERS[key] && (!loadedPages.has(key) || (ALWAYS_RELOAD.has(key) && !pageVisitFresh(key)))) {
    loadedPages.add(key);
    if (RELOAD_REUSE_MS[key]) visitMark('page:' + key);
    PAGE_LOADERS[key]();
  }
  // Clicking the Laboratory nav always returns to the experiments list, even if you
  // left it mid-workbench. (Back/forward — opts.internal — keeps its place.)
  if (key === 'lab' && !opts.internal && loadedPages.has('lab') && typeof labShowView === 'function') {
    labShowView('home');
  }
}

// perf 2026-12-14: a revisit inside this window re-shows the page as it was instead of
// re-reading it — unless anything was written since (any POST/PUT/DELETE or bridge
// update voids it, shared.js visitFresh) or, for Shop, the shortlist changed.
// Refresh buttons always reload. monitor/isd stay live; home has its own 5-min TTL.
const RELOAD_REUSE_MS = { inventory: 90 * 1000, characters: 90 * 1000, shop: 90 * 1000 };
function pageVisitFresh(key) {
  if (!RELOAD_REUSE_MS[key] || !visitFresh('page:' + key, RELOAD_REUSE_MS[key])) return false;
  if (key === 'shop' && (typeof shopState === 'undefined' || shopState.dirty)) return false;
  return true;
}

// ---- Minimum supported shell ----
// The bundle only stays compatible with old shell bridges so far. Shells below
// this floor get a BLOCKING update gate — the UI is closed until they update,
// while the shell's mail monitor keeps uploading underneath, so nobody loses
// data by procrastinating. Raise the floor with a normal bundle ship.
const MIN_SUPPORTED_SHELL = '0.14.0'; // persistent web storage + cache purge: every pref now survives restarts (Dustin, 2026-10-16)

function verCmp(a, b) {
  const pa = String(a).split('.').map((n) => parseInt(n, 10) || 0);
  const pb = String(b).split('.').map((n) => parseInt(n, 10) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    if ((pa[i] || 0) !== (pb[i] || 0)) return (pa[i] || 0) - (pb[i] || 0);
  }
  return 0;
}

async function enforceMinShell() {
  let ver = null;
  let realVer = null;
  try {
    const r = await api().app_info();
    ver = r.ok ? r.data?.version : null;
    realVer = r.ok ? r.data?.real_version : null;
  } catch (_) { return; } // bridge too old to even ask — the gate can't reach it
  if (!ver || verCmp(ver, MIN_SUPPORTED_SHELL) >= 0) return;
  showUpdateGate(ver, realVer);
}

// The server is the other authority: when swgtracker.com answers an API call with
// its 426 ("no longer supported"), raise the same screen at once — whatever bundle
// this is, however old the shell. Old bundles only ever showed the error text in
// their grids, which left people limping along (Dustin).
let _updateGateUp = false;
function gateOnUnsupported(err) {
  if (_updateGateUp || !/no longer supported/i.test(String(err || ''))) return false;
  (async () => {
    let ver = '', realVer = '';
    try { const r = await api().app_info(); ver = r.ok ? r.data?.version : ''; realVer = r.ok ? r.data?.real_version : ''; } catch (_) { /* still gate */ }
    showUpdateGate(ver || '?', realVer);
  })();
  return true;
}

async function showUpdateGate(ver, realVer) {
  if (_updateGateUp) return;
  _updateGateUp = true;
  // dev-mode version mimicry must not lock the tester out of their own gate —
  // a REAL old shell reports no differing real_version, so this can't be spoofed
  const mimicking = realVer && realVer !== ver;
  let url = 'https://swgtracker.com/download.php';
  try {
    const u = await api().check_update();
    if (u.ok && u.data?.url) url = u.data.url;
  } catch (_) { /* keep the default link */ }
  const gate = document.createElement('div');
  gate.className = 'key-gate'; // full-screen, no dismiss path on purpose
  gate.innerHTML = `<div class="key-gate-card">
    <div class="key-gate-icon"><i class="fa-solid fa-circle-up"></i></div>
    <h2>Update required</h2>
    <p>This app version (v${escapeHtml(ver)}) is no longer supported — the new
       features need the latest app to work right.</p>
    <p>Mail monitoring keeps running in the background; only the interface is
       waiting on the update.</p>
    <button class="btn btn-accent" id="update-gate-btn" style="margin-top:8px">
      <i class="fa-solid fa-download"></i> Download the update</button>
    ${mimicking ? `<p style="margin-top:14px"><a role="button" id="update-gate-unmimic" class="settings-sub"
      style="cursor:pointer; text-decoration:underline">Dev: mimicking v${escapeHtml(ver)}
      (really v${escapeHtml(realVer)}) — stop mimicking</a></p>` : ''}
  </div>`;
  document.body.appendChild(gate);
  gate.querySelector('#update-gate-btn').addEventListener('click', () => {
    try { api().open_external(url); } catch (_) { /* nothing else to do */ }
  });
  if (mimicking) {
    gate.querySelector('#update-gate-unmimic').addEventListener('click', async () => {
      try { await api().set_config('dev_fake_version', ''); } catch (_) { return; }
      location.reload(); // gate re-evaluates against the real version
    });
  }
}

// ---- App updates ----
// Checks swgtracker.com/app/version.json once per launch; the version number in
// the header turns green when a newer version is published.
async function showBuildId() {
  try {
    const res = await api().app_info();
    if (res.ok && res.data?.version) $('#build-id').textContent = `v${res.data.version}`;
  } catch (_) { /* ignore */ }
}

async function checkForUpdate() {
  let res;
  try { res = await api().check_update(); } catch (_) { return null; }
  const info = res.ok ? res.data : null;
  if (!info?.update_available) return null;
  // the version number itself turns green and becomes the download link
  _shellUpdate = info;
  const b = $('#build-id');
  b.classList.add('has-update');
  b.innerHTML = `<i class="fa-solid fa-circle-up"></i>v${escapeHtml(info.latest)} available`;
  b.title = (info.notes ? relNotesBrief(info.notes) + '\n\n' : '') + `Version ${info.latest} is available — click to download`;
  return info;
}
let _shellUpdate = null;   // version.json says a newer app exists
// Once per launch, a newer app gets a dialog, not just the green version number in the
// header: people sat on 0.15.1 for two months without noticing it (Dustin, 2026-12-18).
// Later just closes it; the green version number stays as the way back.
async function offerShellUpdate(info) {
  if (_updateGateUp || !info?.latest) return;            // the hard gate already says it
  const open = $('#confirm-dialog');
  if (open && !open.hidden) return;                      // never on top of another question
  const cur = info.current || '';
  const brief = info.notes ? relNotesBrief(info.notes) : '';
  const go = await confirmDialog({
    title: `Version ${info.latest} is available`,
    message: `You're on v${cur}. Download the new version from swgtracker.com and install it `
      + `over this one; your settings and data are kept.` + (brief ? `\n\nWhat's new:\n${brief}` : ''),
    icon: 'fa-download', confirmLabel: 'Download', cancelLabel: 'Later',
  });
  if (go) { try { api().open_external(info.url || 'https://swgtracker.com/download.php'); } catch (_) { /* header link still works */ } }
}
let _bundlePending = null; // a downloaded UI bundle is waiting to apply
// Header version numbers: plain click re-checks; when an update is waiting the
// click takes it (download the app / apply the UI bundle without a restart).
function onBuildIdClick() {
  if (_shellUpdate) return api().open_external(_shellUpdate.url);
  return checkUpdatesNow();
}
async function onBundleIdClick() {
  if (!_bundlePending) return checkUpdatesNow();
  const b = $('#bundle-id');
  b.style.pointerEvents = 'none';
  try { await api().bundle_apply(); } catch (_) { b.style.pointerEvents = ''; }
  // on success the shell reloads this page out from under us
}

// Manual update check — clicking the version/badge asks the shell to fetch
// the manifest right now instead of waiting for the hourly background tick.
async function checkUpdatesNow() {
  toast('Checking for updates…');
  let st = null;
  let shell = null;
  try { const r = await api().bundle_check_now(); st = r?.ok && r.data; } catch (_) { /* offline */ }
  try { shell = await checkForUpdate(); } catch (_) { /* best-effort */ }
  if (st?.pending) {
    renderBundleChip(st.pending);
    toast(`UI update ${st.pending.version} is ready — click the green ui version to apply`);
  } else if (shell) {
    toast(`App version ${shell.latest} is available — click the green version to download`);
  } else if (st?.gated) {
    toast(`Update ${st.gated.version} needs app version ${st.gated.min_shell} — update the app itself first`, false);
  } else {
    toast('You\u2019re up to date');
  }
}

function renderBundleChip(pending) {
  _bundlePending = pending;
  const b = $('#bundle-id');
  b.hidden = false;
  b.classList.add('has-update');
  b.innerHTML = `<i class="fa-solid fa-cloud-arrow-down"></i>ui ${escapeHtml(pending.version)} ready`;
  b.title = (pending.notes ? relNotesBrief(pending.notes) + '\n\n' : '') + 'A UI update is ready — click to apply now (no restart); it applies on its own in a few minutes';
}

// ---- Release notes ----
// Notes arrive as '• a\n• b' (UI bundles), '- a\n- b' (shell version.json) or
// older free text. A release can run to a dozen-plus bullets, so they render
// grouped by their "Page:" prefix ("Quests: …", "Sales Insights: …").
function relNotesItems(notes) {
  return String(notes || '').split(/\n+/)
    .map((l) => l.replace(/^\s*[•\-*]\s*/, '').trim())
    .filter(Boolean);
}
function relNotesGroups(notes) {
  const groups = [];
  const byKey = new Map();
  for (const line of relNotesItems(notes)) {
    // a short leading "Page:" (≤4 words) is the group; "+N more" and plain lines go under Also
    const m = /^\+\d+ more$/.test(line) ? null : line.match(/^([^:—]{2,32}?):\s+(.+)$/);
    const key = m && m[1].trim().split(/\s+/).length <= 4 ? m[1].trim() : '';
    if (!byKey.has(key)) { const g = { key, items: [] }; byKey.set(key, g); groups.push(g); }
    byKey.get(key).items.push(key ? m[2] : line);
  }
  // ungrouped lines read best last, under "Also" (or bare when nothing else is grouped)
  const loose = byKey.get('');
  if (loose && groups.length > 1) { groups.splice(groups.indexOf(loose), 1); groups.push(loose); }
  return groups;
}
function relNotesHtml(notes) {
  const groups = relNotesGroups(notes);
  if (!groups.length) return '—';
  const solo = groups.length === 1 && !groups[0].key;
  return `<div class="rn-list">${groups.map((g) => `<div class="rn-group">
      ${solo ? '' : `<div class="rn-head">${escapeHtml(g.key || 'Also')}</div>`}
      <ul>${g.items.map((t) => `<li${/^\+\d+ more$/.test(t) ? ' class="rn-more"' : ''}>${escapeHtml(t)}</li>`).join('')}</ul>
    </div>`).join('')}</div>`;
}
// plain-text digest for a hover title — a full dozen bullets makes an unreadable tooltip
function relNotesBrief(notes, max = 6) {
  const items = relNotesItems(notes);
  const head = items.slice(0, max).map((t) => `• ${t}`).join('\n');
  return items.length > max ? `${head}\n…and ${items.length - max} more — the full list is in About` : head;
}

// ---- About page ----
// ---- The Wall: community graffiti on the About page -----------------------
// Deterministic "spray" look per tag: color/tilt/size seeded by post id, so
// the wall renders identically for everyone and doesn't reshuffle on reload.
const WALL_COLORS = ['#fe614f', '#45e97e', '#6ea8fe', '#e9b445', '#c792ea', '#4fd6d1', '#ff8fab'];
function wallTagHtml(p) {
  const seed = safeInt(p.id);
  const color = WALL_COLORS[seed % WALL_COLORS.length];
  const tilt = ((seed * 7) % 9) - 4;          // -4..4deg
  const size = 18 + ((seed * 13) % 5);        // 18..22px — graffiti reads BIG
  return `<div class="wall-tag" style="--wc:${color}; transform:rotate(${tilt}deg); font-size:${size}px">
      <div class="wall-msg">${escapeHtml(p.message)}</div>
      <div class="wall-sig">— ${escapeHtml(p.by)} <span class="wall-when">${fmtAgoTip(p.at)}</span>
        ${p.mine ? `<a role="button" class="wall-del" data-walldel="${p.id}" title="Scrub your tag off the wall"><i class="fa-solid fa-eraser"></i></a>` : ''}</div>
    </div>`;
}
async function loadWall() {
  const host = $('#wall-posts');
  if (host && host.closest('#about-wall-card')?.hidden) return; // the wall is parked — don't fetch for a hidden card
  if (!host) return;
  let res;
  try { res = await apiFetch('GET', 'api/wall.php'); } catch (e) { res = { ok: false, error: String(e) }; }
  if (!res.ok) {
    host.innerHTML = '<div class="empty-state is-compact">The wall isn\'t up yet — site update pending.</div>';
    return;
  }
  const posts = (res.data && res.data.posts) || [];
  host.innerHTML = posts.length
    ? posts.map(wallTagHtml).join('')
    : '<div class="empty-state is-compact">No tags yet — bare duracrete. <b>Tag it</b> to be the first.</div>';
}

async function loadAbout() {
  loadWall(); // fire-and-forget; the rest of About renders instantly
  // Back/forward keyboard nav — ⌘ on Mac, Ctrl on Windows.
  const isMac = /Mac|iPhone|iPad/i.test(navigator.platform || navigator.userAgent || '');
  const nk = $('#about-nav-keys');
  if (nk) nk.textContent = isMac ? 'Back  ⌘ ←   ·   Forward  ⌘ →' : 'Back  Ctrl + ←   ·   Forward  Ctrl + →';
  try {
    const r = await api().app_info();
    if (r.ok && r.data?.version) $('#about-shell').textContent = `v${r.data.version}`;
  } catch (_) { /* leave the dash */ }
  try {
    const r = await api().bundle_state();
    const st = r?.ok && r.data;
    if (st?.source === 'bundle' && st.active_version) {
      $('#about-ui').textContent = `${st.active_version} — delivered as a live update`;
    } else {
      $('#about-ui').textContent = 'built-in (shipped with the app)';
    }
    let hist = [];
    try {
      const h = await api().bundle_history();
      hist = (h?.ok && Array.isArray(h.data)) ? h.data : [];
    } catch (_) { /* offline — fall through */ }
    // beta-only releases (Ideas #51) show for beta players, or whoever is running one
    hist = hist.filter((r) => !r.beta || betaUpdatesOn || r.version === st?.active_version);
    if (hist.length) {
      // newest release open, older ones fold to "N changes \u00b7 Quests, Sales Insights\u2026"
      const cell = (r, i) => {
        if (i === 0) return relNotesHtml(r.notes);
        const groups = relNotesGroups(r.notes);
        const n = groups.reduce((s, g) => s + g.items.length, 0);
        if (!n) return relNotesHtml(r.notes);
        const names = groups.map((g) => g.key).filter(Boolean);
        const sum = `${n} change${n === 1 ? '' : 's'}${names.length ? ` \u00b7 ${names.slice(0, 3).join(', ')}${names.length > 3 ? '\u2026' : ''}` : ''}`;
        return `<details class="rn-fold"><summary>${escapeHtml(sum)}</summary>${relNotesHtml(r.notes)}</details>`;
      };
      $('#about-notes').innerHTML = `<table class="inv-sales-table"><thead><tr>
          <th>Version</th><th>Published</th><th>Changes</th>
        </tr></thead><tbody>${hist.map((r, i) => `<tr>
          <td>${escapeHtml(r.version)}${r.beta ? ' <span class="rel-beta" title="Beta — out early for players with Get updates early on; everyone gets it soon">beta</span>' : ''}${st?.active_version === r.version ? ' <span class="mm-tracked" title="You are here"><i class="fa-solid fa-check"></i></span>' : ''}</td>
          <td>${fmtAgoTip(r.published)}</td>
          <td class="about-note-cell">${cell(r, i)}</td>
        </tr>`).join('')}</tbody></table>`;
    } else if (st?.active_notes) {
      $('#about-notes').innerHTML = relNotesHtml(st.active_notes);
    } else {
      $('#about-notes').textContent = 'Release history isn\u2019t available right now.';
    }
  } catch (_) { /* leave the dashes */ }
}

function initAbout() {
  $('#about-check').addEventListener('click', checkUpdatesNow);
  // the Wall: spray a tag / scrub your own
  const spray = async () => {
    const inp = $('#wall-input');
    const msg = inp.value.trim();
    if (msg.length < 2) { toast('Say something first', false); return; }
    $('#wall-spray').disabled = true;
    let res;
    try { res = await apiFetch('POST', 'api/wall.php', { data: { message: msg } }); }
    catch (e) { res = { ok: false, error: String(e) }; }
    $('#wall-spray').disabled = false;
    if (!res.ok) { toast(res.error || 'The wall rejected that one', false); return; }
    inp.value = '';
    toast('Tagged — your mark is up for everyone');
    loadWall();
  };
  $('#wall-spray').addEventListener('click', spray);
  $('#wall-input').addEventListener('keydown', (e) => { if (e.key === 'Enter') spray(); });
  $('#wall-posts').addEventListener('click', async (e) => {
    const del = e.target.closest('[data-walldel]');
    if (!del) return;
    const res = await apiFetch('DELETE', `api/wall.php?id=${safeInt(del.dataset.walldel)}`)
      .catch((err) => ({ ok: false, error: String(err) }));
    if (res.ok) { toast('Scrubbed'); loadWall(); }
  });
  $('#page-about').addEventListener('click', async (e) => {
    const ext = e.target.closest('[data-ext]');
    if (ext) { try { await api().open_external(ext.dataset.ext); } catch (_) { /* ignore */ } }
  });
}

// ---- Web bundle updates (thin client) ----
// The shell downloads+installs new UI bundles in the background; when one is
// pending we surface the same header chip and apply without a restart.
async function pollBundleState() {
  let res;
  try { res = await api().bundle_state(); } catch (_) { return; }
  const st = res?.ok && res.data;
  // downloaded-UI badge next to the shell version
  if (st?.source === 'bundle' && st.active_version && !_bundlePending) {
    const b = $('#bundle-id');
    b.hidden = false;
    b.innerHTML = `<i class="fa-solid fa-cloud"></i>ui ${escapeHtml(st.active_version)}`; // plain grey cloud: nothing waiting
    b.title = `Interface delivered as update ${st.active_version} — click to check for updates`;
  }
  if (st?.pending) {
    renderBundleChip(st.pending);
    scheduleBundleAutoApply(st.pending);
    return; // stop polling — the green version is up
  }
  if (st?.enabled) setTimeout(pollBundleState, 2 * 60 * 1000); // the shell checks every 5 min; this keeps the chip within a couple of minutes of it
}

// ---- Beta channel (Ideas #51) ----
// "Get updates early" points the shell's bundle check at the beta manifest. The
// shell re-reads config bundle_manifest_url on every check, so this works on every
// installed shell — no new installer. The site keeps the beta manifest on the
// newest waiting beta, or on the live bundle when there isn't one, so a beta player
// is never behind. The account owns the choice (ui pref beta_updates); config
// beta_updates caches it for boots without a connection.
const BETA_MANIFEST = 'https://swgtracker.com/app/bundle-manifest-beta.json';
const STABLE_MANIFESTS = ['', 'https://swgtracker.com/app/bundle-manifest.json'];
let betaUpdatesOn = false;

async function betaManifestReady() {
  try {
    const r = await apiFetch('GET', 'app/bundle-manifest-beta.json');
    return !!(r && r.ok && r.data && r.data.bundle_version);
  } catch (_) { return false; }
}

// Point this install at the right manifest. Returns 'beta', 'stable', 'waiting'
// (on, but the site has no beta manifest yet — stays on the live one until it does)
// or 'custom' (a hand-set test manifest in config.json, which is left alone).
async function betaApply(on, cfg = null) {
  betaUpdatesOn = !!on;
  if (!cfg) {
    try { const r = await api().get_config(); cfg = (r && r.ok && r.data) || null; } catch (_) { cfg = null; }
    if (!cfg) return 'stable';
  }
  if (!!cfg.beta_updates !== betaUpdatesOn) {
    try { await api().set_config('beta_updates', betaUpdatesOn); } catch (_) { /* next boot retries */ }
  }
  const cur = String(cfg.bundle_manifest_url || '');
  if (cur !== BETA_MANIFEST && !STABLE_MANIFESTS.includes(cur)) return 'custom';
  // once on the beta manifest, stay there: a failed look (offline boot) mustn't
  // drop this install back to the live channel for the rest of the session
  const ready = betaUpdatesOn && (cur === BETA_MANIFEST || await betaManifestReady());
  const want = ready ? BETA_MANIFEST : '';
  if (cur !== want) {
    try { await api().set_config('bundle_manifest_url', want); } catch (_) { return 'stable'; }
    if (want) {
      // fetch the beta now instead of at the shell's next 5-minute tick
      api().bundle_check_now().then((r) => {
        const p = r && r.ok && r.data && r.data.pending;
        if (p) { renderBundleChip(p); scheduleBundleAutoApply(p); }
      }).catch(() => { /* the background check gets it */ });
    }
  }
  return betaUpdatesOn ? (ready ? 'beta' : 'waiting') : 'stable';
}

// boot: the account's choice wins (it may have changed on another computer)
async function betaSyncFromAccount() {
  let cfg = null;
  try { const r = await api().get_config(); cfg = (r && r.ok && r.data) || null; } catch (_) { cfg = null; }
  if (!cfg) return;
  let on = !!cfg.beta_updates;
  try {
    const r = await apiGetShared('api/prefs.php', null, 5000);
    const ui = r && r.ok && r.data && r.data.ui;
    if (ui && typeof ui.beta_updates === 'boolean') on = ui.beta_updates;
  } catch (_) { /* offline — keep the cached choice */ }
  await betaApply(on, cfg);
}

// A downloaded UI update applies itself after a few minutes unless you're mid-
// typing or a dialog is open (then it waits and retries) — an unclicked chip used
// to leave people on the old interface indefinitely (Dustin). Click the chip to
// go sooner.
// Windows applies an update by restarting the whole app (WebView2 won't reload in
// place), and with several UI updates a day people saw the app "keep restarting" —
// so there it waits until you're away: the window hidden, or no mouse/keys for 10
// minutes. A launch picks the new UI up anyway. Mac swaps in place, unchanged.
const BUNDLE_RESTARTS = /Win/i.test(navigator.platform || navigator.userAgent || '');
let _lastInputAt = Date.now();
if (BUNDLE_RESTARTS) {
  ['pointerdown', 'pointermove', 'keydown', 'wheel'].forEach((ev) =>
    document.addEventListener(ev, () => { _lastInputAt = Date.now(); }, { passive: true, capture: true }));
}
let _bundleAutoTimer = null;
function scheduleBundleAutoApply(pending) {
  if (_bundleAutoTimer) return;
  const GRACE = 5 * 60 * 1000;
  toast(BUNDLE_RESTARTS
    ? `UI update ${pending.version} is ready — it installs when you next open the app or step away from it, or click the green ui version to restart now`
    : `UI update ${pending.version} is ready — it applies in 5 minutes, or click the green ui version now`);
  const attempt = async () => {
    const el = document.activeElement;
    const typing = el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.isContentEditable);
    const dialog = document.querySelector('.key-gate:not([hidden])');
    if (typing || dialog) { _bundleAutoTimer = setTimeout(attempt, 60 * 1000); return; }
    if (BUNDLE_RESTARTS && !document.hidden && Date.now() - _lastInputAt < 10 * 60 * 1000) {
      _bundleAutoTimer = setTimeout(attempt, 60 * 1000); return;   // you're using it — no restart under you
    }
    try { await api().bundle_apply(); } catch (_) { _bundleAutoTimer = setTimeout(attempt, 5 * 60 * 1000); }
  };
  _bundleAutoTimer = setTimeout(attempt, GRACE);
}

// ---- Server pulse ----

// Sparkline of player count (last few hours), site-red. history comes from
// pulse.php as 10-minute samples since midnight.
const pulseChart = { pts: [] }; // [{x, y, online, timestamp}] in CSS px, for hover lookup

function drawPulseChart(history) {
  const canvas = $('#pulse-chart');
  if (!canvas) return;
  const ctx = canvas.getContext('2d');
  const dpr = window.devicePixelRatio || 1;
  const w = canvas.clientWidth || 180;
  const h = canvas.clientHeight || 36;
  canvas.width = w * dpr;
  canvas.height = h * dpr;
  ctx.scale(dpr, dpr);
  ctx.clearRect(0, 0, w, h);

  const HOURS = 6;
  const cutoff = Date.now() / 1000 - HOURS * 3600;
  let pts = (history || []).filter((p) => safeInt(p.timestamp) >= cutoff);
  if (pts.length < 2) pts = (history || []).slice(-36); // early morning: take what exists
  if (pts.length < 2) { canvas.title = ''; $('#pulse-dot').hidden = true; return; }

  const vals = pts.map((p) => safeInt(p.online));
  const min = Math.min(...vals);
  const max = Math.max(...vals);
  const span = Math.max(1, max - min);
  const pad = 3;
  const x = (i) => pad + (i / (pts.length - 1)) * (w - 2 * pad);
  const y = (v) => (h - pad) - ((v - min) / span) * (h - 2 * pad);

  // gradient fill under the line
  ctx.beginPath();
  vals.forEach((v, i) => (i ? ctx.lineTo(x(i), y(v)) : ctx.moveTo(x(0), y(v))));
  ctx.lineTo(x(vals.length - 1), h);
  ctx.lineTo(x(0), h);
  ctx.closePath();
  const grad = ctx.createLinearGradient(0, 0, 0, h);
  grad.addColorStop(0, 'rgba(226, 67, 80, .35)');
  grad.addColorStop(1, 'rgba(226, 67, 80, 0)');
  ctx.fillStyle = grad;
  ctx.fill();

  // the line itself + a dot on "now"
  ctx.beginPath();
  vals.forEach((v, i) => (i ? ctx.lineTo(x(i), y(v)) : ctx.moveTo(x(0), y(v))));
  ctx.strokeStyle = '#e24350';
  ctx.lineWidth = 1.5;
  ctx.lineJoin = 'round';
  ctx.stroke();
  // hover lookup data + the live dot (an animated overlay, not canvas-drawn)
  pulseChart.pts = pts.map((p, i) => ({
    x: x(i), y: y(vals[i]), online: vals[i], timestamp: safeInt(p.timestamp),
  }));
  const last = pulseChart.pts[pulseChart.pts.length - 1];
  const dot = $('#pulse-dot');
  dot.hidden = false;
  dot.style.left = `${last.x}px`;
  dot.style.top = `${last.y}px`;
  // restart the one-shot ping so every refresh visibly beats
  dot.classList.remove('ping');
  void dot.offsetWidth; // reflow to reset the animation
  dot.classList.add('ping');

  canvas.title = '';
}

function pulseTimeLabel(ts) {
  return new Date(ts * 1000).toLocaleTimeString(appDateFmt === 'intl' ? 'en-GB' : 'en-US',
    { hour: 'numeric', minute: '2-digit' });
}

function initPulseChart() {
  const canvas = $('#pulse-chart');
  const tip = $('#pulse-tip');
  canvas.addEventListener('mousemove', (e) => {
    if (!pulseChart.pts.length) return;
    const rect = canvas.getBoundingClientRect();
    const mx = e.clientX - rect.left;
    let nearest = pulseChart.pts[0];
    for (const p of pulseChart.pts) if (Math.abs(p.x - mx) < Math.abs(nearest.x - mx)) nearest = p;
    tip.textContent = `${nearest.online.toLocaleString()} players · ${pulseTimeLabel(nearest.timestamp)}`;
    tip.hidden = false;
    // keep the tip inside the narrow sidebar
    const half = tip.offsetWidth / 2;
    tip.style.left = `${Math.max(half, Math.min(rect.width - half, nearest.x))}px`;
    tip.style.top = `${nearest.y - 8}px`;
  });
  canvas.addEventListener('mouseleave', () => { tip.hidden = true; });
}

// Single switch for the bottom offline banner — flipped by the pulse poll and by
// any grid load that got served from the local mirror (data.offline).
function setOffline(off) {
  document.body.classList.toggle('offline', !!off);
  $('#offline-bar').hidden = !off;
}

// one failed poll is not "offline": the banner needs two misses in a row, and a miss
// retries in 30s instead of waiting the full 3 min (Dustin: the app said offline a lot)
let _pulseMisses = 0;
async function fetchPulse() {
  let res;
  try { res = await api().get_pulse(); } catch (e) { res = { ok: false }; }
  const good = !!(res.ok && res.data);
  _pulseMisses = good ? 0 : _pulseMisses + 1;
  if (good) setOffline(false);
  else if (_pulseMisses >= 2) setOffline(true);
  else { setTimeout(fetchPulse, 30 * 1000); return; } // first miss: quiet retry, keep the last good panel
  const statusEl = $('#pulse-status');
  const mini = $('#pulse-mini');
  if (res.ok && res.data) {
    const online = res.data.online || {};
    document.body.classList.toggle('pulse-admin', !!res.data.admin);
    mini.classList.remove('offline');
    mini.title = `Online — ${(online.current || 0).toLocaleString()} accounts logged in right now · peak today ${(online.peak_today || 0).toLocaleString()}`;
    statusEl.textContent = 'Online';
    statusEl.className = 'pulse-status online';
    $('#pulse-online').innerHTML = `Online now: ${(online.current || 0).toLocaleString()}`
      + ` <span class="pulse-peak-inline">· peak ${(online.peak_today || 0).toLocaleString()}</span>`;
    // admins only: how many desktop apps are phoning home right now
    $('#pulse-desktop').textContent = res.data.desktop_online != null
      ? `Desktop apps: ${res.data.desktop_online.toLocaleString()}` : '';
    showBroadcasts(res.data.broadcasts);
    showFund(res.data.fund);
    drawPulseChart(online.history);
  } else {
    statusEl.textContent = 'Offline';
    statusEl.className = 'pulse-status offline';
    mini.classList.add('offline');
    mini.title = 'Server offline';
    $('#pulse-online').innerHTML = '';
  }
}

// ---- Funding drive ----
// The site runs a server/app fund every Nov 1 – Dec 31 for next year (PayPal
// donations, totalled by IPN). The total rides the pulse; the card opens PayPal.
let _fundUrl = '';
function showFund(f) {
  window.appFund = f || null;   // Home's drive block falls back to this (js/home-fund.js)
  if (typeof homeFund !== 'undefined' && !homeFund.noteApi && homeFund.loaded) { homeFund.data = f ? { fund: f, notes: [], limits: {} } : null; homeFundRender(); }
  const card = $('#fund-card');
  if (!f || !f.active) { card.hidden = true; return; }
  _fundUrl = String(f.url || '');
  const money = (v) => '$' + (Number.isInteger(v) ? v.toLocaleString() : Number(v).toFixed(2));
  $('#fund-year').textContent = safeInt(f.year);
  // past the base, the bar shows the new year's server bill month by month
  // ($month each — DoS pays it out of pocket); before it, progress to the base
  const raised = Number(f.raised) || 0, goal = Number(f.goal) || 0;
  const month = f.month != null ? Number(f.month) : 50;
  const months = f.months != null ? Number(f.months) : (month > 0 ? Math.min(12, Math.max(0, (raised - goal) / month)) : 0);
  const onMonths = raised >= goal && month > 0;
  $('#fund-fill').style.width = `${onMonths ? Math.floor(months / 12 * 100) : (goal > 0 ? Math.min(100, Math.floor(raised / goal * 100)) : 0)}%`;
  $('#fund-mark').hidden = true;
  $('#fund-sub').textContent = !onMonths ? `${money(raised)} of ${money(goal)} · Donate`
    : months >= 12 ? 'Whole year covered — thank you!'
    : months < 1 ? `Base covered · January ${Math.floor(months * 100)}%`
    : `${Math.floor(months)}/12 months · $${Math.floor(raised).toLocaleString()}`;   // short — the sidebar card is narrow
  card.title = `SWG Tracker runs on donations — DoS pays the ${money(month)}/month server bill out of pocket. Past the ${money(goal)} base, every ${money(month)} covers a month of ${safeInt(f.year)}. Opens PayPal in your browser.`;
  card.hidden = false;
}

// ---- Broadcasts ----
// Server-pushed announcements ride the pulse payload (admin/broadcasts.php on
// the site). A new one fires a native notification (reaches the user in game),
// then sticks to a bottom banner until dismissed; every one stays in the bell
// inbox (header) until deleted. Inbox lives in localStorage, capped at 50.
function loadBroadcastInbox() {
  try { return JSON.parse(localStorage.getItem('broadcastInbox')) || []; } catch (_) { return []; }
}
function saveBroadcastInbox(inbox) {
  localStorage.setItem('broadcastInbox', JSON.stringify(inbox.slice(-50)));
}

function showBroadcasts(list) {
  if (!Array.isArray(list) || !list.length) return;
  const inbox = loadBroadcastInbox();
  let added = false;
  for (const b of list) {
    if (!b || !b.id || !b.message || inbox.some((i) => i.id === b.id)) continue;
    inbox.push({ id: b.id, message: String(b.message), ts: b.created_at || 0, dismissed: false });
    try { api().notify('SWG Tracker', String(b.message)); } catch (_) {}
    added = true;
  }
  if (added) { saveBroadcastInbox(inbox); renderBroadcastUI(); }
}

// App-generated events (factory done, harvester full/out/despawned) share the
// broadcast plumbing: native notification + bottom banner + a bell inbox entry
// that sticks until deleted. `link` (optional) puts go-to buttons on the bell
// entry: { page, focus?, label?, release? } — release adds a Release notes
// button that opens About → What's new (a shipped idea, js/ideas.js).
function appLocalAlert(title, message, link = null) {
  const inbox = loadBroadcastInbox();
  inbox.push({
    id: Date.now() * 10 + Math.floor(Math.random() * 10), // numeric, delete-compatible
    message: `${title} — ${message}`,
    ts: Math.floor(Date.now() / 1000),
    dismissed: false,
    ...(link && link.page ? { link } : {}),
  });
  saveBroadcastInbox(inbox);
  try { api().notify(title, message); } catch (_) { /* shell too old */ }
  renderBroadcastUI();
}

function renderBroadcastUI() {
  const inbox = loadBroadcastInbox();
  const open = inbox.filter((i) => !i.dismissed);
  const bar = $('#broadcast-bar');
  if (open.length) {
    const latest = open[open.length - 1];
    $('#broadcast-bar-msg').textContent = latest.message
      + (open.length > 1 ? `  (+${open.length - 1} more in the bell)` : '');
    bar.hidden = false;
  } else {
    bar.hidden = true;
  }
  // unseen spawn-alert matches ride the bell too — they were invisible
  // outside the Spawn Alerts tabs
  const alerts = typeof alState !== 'undefined' ? safeInt(alState.unseenCount) : 0;
  const badge = $('#bell-badge');
  const total = open.length + alerts;
  badge.hidden = !total;
  badge.textContent = total;
  renderBellPanel(inbox);
}

function renderBellPanel(inbox) {
  const items = (inbox || loadBroadcastInbox()).slice().reverse();
  const alerts = typeof alState !== 'undefined' ? safeInt(alState.unseenCount) : 0;
  const alertRow = alerts
    ? `<div class="bell-item unread bell-item-alerts" data-gotoalerts role="button">
        <div class="bell-item-msg"><i class="fa-solid fa-bullhorn"></i> ${alerts} spawn alert match${alerts === 1 ? '' : 'es'} you haven't seen</div>
        <span class="bell-item-meta">open Spawn Alerts <i class="fa-solid fa-arrow-right"></i></span>
      </div>` : '';
  const recapRow = typeof yearRecapBellRow === 'function' ? yearRecapBellRow() : '';   // My 2026, once its Home card is hidden
  $('#bell-list').innerHTML = alertRow + recapRow + (items.length ? items.map((i) => `
    <div class="bell-item ${i.dismissed ? '' : 'unread'}">
      <div class="bell-item-msg">${escapeHtml(i.message)}${i.link ? `<div class="bell-item-go">
        <button class="btn btn-sm btn-outline-secondary" data-bcgo="${i.id}">${escapeHtml(i.link.label || 'Open')}</button>
        ${i.link.release ? `<button class="btn btn-sm btn-outline-secondary" data-bcgo="${i.id}" data-bcrel>Release notes</button>` : ''}
      </div>` : ''}</div>
      <span class="bell-item-meta">${i.ts ? fmtAgo(i.ts) : ''}</span>
      <button class="bell-item-del" data-delbc="${i.id}" title="Delete"><i class="fa-solid fa-trash"></i></button>
    </div>`).join('')
    : (alertRow || recapRow ? '' : '<div class="empty-state is-compact">No notifications yet.</div>'));
}

function initBroadcasts() {
  // the whole bar dismisses (Dustin: "clickable anywhere to close"), not just the ×
  $('#broadcast-bar').addEventListener('click', () => {
    // dismiss just the banner's current message; the rest surface in turn
    const inbox = loadBroadcastInbox();
    const open = inbox.filter((i) => !i.dismissed);
    if (open.length) { open[open.length - 1].dismissed = true; saveBroadcastInbox(inbox); }
    renderBroadcastUI();
  });
  $('#bell-btn').addEventListener('click', () => {
    const panel = $('#bell-panel');
    panel.hidden = !panel.hidden;
    if (!panel.hidden) {
      // opening the inbox acknowledges everything: banner + badge clear
      const inbox = loadBroadcastInbox();
      inbox.forEach((i) => { i.dismissed = true; });
      saveBroadcastInbox(inbox);
      renderBroadcastUI();
    }
  });
  $('#bell-panel').addEventListener('click', (e) => {
    if (e.target.closest('[data-gotoalerts]')) {
      $('#bell-panel').hidden = true;
      showPage('alerts');
      if (typeof alShowTab === 'function') alShowTab('matches');
      return;
    }
    const recap = e.target.closest('[data-recap]');
    if (recap) { yearRecapBellClick(recap.dataset.recap); return; }
    const go = e.target.closest('[data-bcgo]');
    if (go) {
      const it = loadBroadcastInbox().find((i) => i.id === safeInt(go.dataset.bcgo));
      if (!it || !it.link) return;
      $('#bell-panel').hidden = true;
      if (go.hasAttribute('data-bcrel')) {
        showPage('about');
        setTimeout(() => $('#about-notes')?.closest('.about-card')?.scrollIntoView({ block: 'start' }), 300);
        return;
      }
      if (it.link.page === 'ideas' && it.link.focus && typeof ideaFocus === 'function') ideaFocus(it.link.focus);
      showPage(it.link.page);
      return;
    }
    const del = e.target.closest('[data-delbc]');
    if (del) {
      saveBroadcastInbox(loadBroadcastInbox().filter((i) => i.id !== safeInt(del.dataset.delbc)));
      renderBroadcastUI();
    } else if (e.target.closest('#bell-clear')) {
      saveBroadcastInbox([]);
      renderBroadcastUI();
    }
  });
  document.addEventListener('click', (e) => {
    if (!e.target.closest('#bell-panel') && !e.target.closest('#bell-btn')) $('#bell-panel').hidden = true;
  });
  renderBroadcastUI(); // undismissed banner survives a restart
}

// ---- Dev mode: header decor picker ----
// Beside Home's greeting, shown only in dev mode (.dev-only): every season, weather and
// time of day decor.js knows, applied live (no reload). Auto clears the preview so the
// band follows today's date again. The choice sits in localStorage 'decor-preview'.
function initDecorPicker() {
  const sel = $('#home-decor-pick'), dm = window.decorMount;
  if (!sel || !dm || !dm.previews) return;
  const host = $('#page-home .hm-pagehead');
  const opt = (key, label) => { const o = document.createElement('option'); o.value = key; o.textContent = label; return o; };
  sel.appendChild(opt('', 'Auto (today\'s date)'));
  const groups = {};
  dm.previews().forEach((p) => {
    if (!groups[p.group]) { groups[p.group] = document.createElement('optgroup'); groups[p.group].label = p.group; sel.appendChild(groups[p.group]); }
    groups[p.group].appendChild(opt(p.key, p.label));
  });
  const cur = dm.preview();
  if (cur && ![...sel.options].some((o) => o.value === cur)) sel.appendChild(opt(cur, cur));   // a hand-typed key
  sel.value = cur;
  sel.addEventListener('change', () => (sel.value ? dm.setPreview(sel.value, host) : dm.clearPreview(host)));
  // the picked look's date drives the greeting and the accent bar too
  window.addEventListener('decor-preview', () => {
    applyHolidayBar();
    const g = $('#home-greet'); if (g && typeof homeGreeting === 'function') g.textContent = homeGreeting();
  });
}

// ---- Dev mode ----
// 10 quick clicks on the logo toggles the dev wall (Test Connection,
// Simulate offline); 10 more hides it again. Persists in the app CONFIG so it
// survives restarts and rebuilds — WKWebView localStorage does not.
function initDevMode() {
  if (localStorage.getItem('devMode') === '1') document.body.classList.add('dev-mode');
  // config is the durable copy; localStorage is just the first-paint cache
  (async () => {
    try {
      const res = await api().get_config();
      if (res.ok && res.data && res.data.dev_mode != null) {
        const on = !!res.data.dev_mode;
        document.body.classList.toggle('dev-mode', on);
        localStorage.setItem('devMode', on ? '1' : '0');
      }
    } catch (_) { /* localStorage verdict stands */ }
  })();
  let clicks = 0;
  let timer = null;
  $('.app-header-brand').addEventListener('click', () => {
    clearTimeout(timer);
    timer = setTimeout(() => { clicks = 0; }, 1200); // stall too long and the count resets
    clicks += 1;
    const on = document.body.classList.contains('dev-mode');
    if (clicks >= 10) {
      clicks = 0;
      document.body.classList.toggle('dev-mode', !on);
      localStorage.setItem('devMode', on ? '0' : '1');
      try { api().set_config('dev_mode', !on); } catch (_) { /* localStorage still has it */ }
      toast(on ? 'Dev mode hidden' : 'Dev mode unlocked');
      if (on) $('#set-ds-simulate')?.checked && $('#set-ds-simulate').click(); // leaving dev mode ends the simulation too
    } else if (clicks >= 7) {
      toast(`${10 - clicks} more to ${on ? 'hide' : 'unlock'} dev mode`);
    }
  });
}

// ---- Header controls ----
function initControls() {
  // the status line IS the test button (the old dev-only Test Connection went away)
  $('#fund-card').addEventListener('click', () => {
    if (/^https:\/\//.test(_fundUrl)) { try { api().open_external(_fundUrl); } catch (_) { /* ignore */ } }
  });
  $('#pulse-status').addEventListener('click', async () => {
    const el = $('#pulse-status');
    const prev = el.textContent;
    el.textContent = 'Testing…';
    try {
      const res = await api().test_connection();
      el.textContent = res.ok ? 'Connected' : 'Disconnected';
      el.className = 'pulse-status ' + (res.ok ? 'online' : 'offline');
    } catch (_) { el.textContent = prev; }
    setTimeout(fetchPulse, 1500);
  });

  $('#btn-monitor').addEventListener('click', async () => {
    const running = $('#btn-monitor').classList.contains('running');
    if (!running) {
      // every watched folder must be tied to one of the account's CHARACTERS
      // (an old free-text label doesn't count) before tracking starts
      try {
        const cfg = await api().get_config();
        const paths = ((cfg.ok && cfg.data && cfg.data.mail_paths) || [])
          .map((m) => (typeof m === 'object' && m ? m : { path: String(m || ''), label: '' }))
          .filter((m) => m.path);
        if (!paths.length) { openMailSetup(); return; }   // first time: the guided setup, not a trip to Settings
        const untied = paths.find((m) => !String(m.label || '').trim());
        if (untied) {
          toast('Assign a character to each mail folder in Settings before starting', false);
          showPage('settings');
          return;
        }
        const labels = paths.map((m) => String(m.label).trim().toLowerCase());
        if (new Set(labels).size !== labels.length) {
          toast('Two folders share a character — give each folder its own in Settings', false);
          showPage('settings');
          return;
        }
        // labels must be real characters — offline we settle for labels existing
        try {
          const cres = await apiFetch('GET', 'api/characters.php');
          if (cres.ok && cres.data && Array.isArray(cres.data.characters)) {
            const known = new Set(cres.data.characters.map((c) => String(c.name).toLowerCase()));
            const stray = paths.find((m) => !known.has(String(m.label).trim().toLowerCase()));
            if (stray) {
              toast(`"${stray.label}" isn't one of your characters — re-save Settings (or add it on the Characters page) first`, false);
              showPage('settings');
              return;
            }
          }
        } catch (_) { /* characters unreachable — labels-present check above stands */ }
      } catch (_) { /* config unreadable — let the shell decide */ }
    }
    const res = running ? await api().stop_monitoring() : await api().start_monitoring();
    if (res.ok) setMonitoring(!running, res.data);
    else toast(res.error || res.data || 'Monitor action failed', false);
  });
}

let monPollTimer = null;
function setMonitoring(on, msg) {
  const btn = $('#btn-monitor');
  btn.classList.toggle('running', on);
  btn.innerHTML = on
    ? '<span class="mon-btn-label"><i class="fa-solid fa-circle-notch fa-spin"></i> Monitoring Mail</span>'
    : '<span class="mon-btn-label"><i class="fa-solid fa-circle-pause"></i> Start Mail Monitor</span>';
  setMonitorTip(on ? (msg || 'Monitoring') : 'Watch your SWG mail folders and upload new mail');
  clearInterval(monPollTimer);
  if (on) monPollTimer = setInterval(refreshMonitorState, 10000);
  // the Mail page mirrors this state — snap it in step when it's on screen
  if ($('#page-monitor').classList.contains('active')) loadMail();
  if (typeof homeQuickSync === 'function') homeQuickSync();
}

// details (folders · uploaded · failed) live in the hover tip, not the bar
function setMonitorTip(text) {
  const btn = $('#btn-monitor');
  btn.setAttribute('title', text);
  delete btn.dataset.tip; // stale migrated tip would shadow the fresh title
}

async function refreshMonitorState() {
  let res;
  try { res = await api().monitor_state(); } catch (_) { return; }
  if (!res.ok || !res.data) return;
  const st = res.data;
  if (!st.running) { setMonitoring(false); return; }
  // auto-start (or anything else) flipped it on outside the button — catch up
  if (!$('#btn-monitor').classList.contains('running')) { setMonitoring(true); }
  const bits = [`${st.folders.length} folder${st.folders.length > 1 ? 's' : ''}`];
  if (st.uploaded) bits.push(`${st.uploaded} uploaded`);
  if (st.failed) bits.push(`${st.failed} failed`);
  setMonitorTip(`Monitoring ${bits.join(' · ')}`);
}

// ---- API-key gate ----
let appStarted = false;

function showKeyGate(msg) {
  const gate = $('#key-gate');
  if (!gate.hidden) return;
  gate.hidden = false;
  window._tourKeyGateShown = true; // a fresh install always lands here — the first-run tour's cue (tour.js)
  $('#gate-status').textContent = msg && !/^\s*$/.test(msg) ? `Server said: ${msg}` : '';
  $('#gate-key').focus();
}

function hideKeyGate() {
  $('#key-gate').hidden = true;
}

// True when the saved key works. Uses the cheapest authenticated call.
// perf 2026-12-14: asks for the stockpile's first page at the sync's size, so the
// stockpile sync that follows a good key reuses it instead of fetching it again
async function apiKeyWorks() {
  let res;
  try { res = await api().get_stockpile({ page: 1, perpage: 500 }); }
  catch (e) { res = { ok: false, error: String(e) }; }
  if (res.ok) { if (typeof stkPage1Stash === 'function') stkPage1Stash(res); return true; }
  if (isAuthError(res.error)) return false;
  return true; // offline/other errors shouldn't lock the app
}

function initKeyGate() {
  $('#gate-site').addEventListener('click', () => {
    api().open_external('https://swgtracker.com/portal').catch?.(() => {});
  });

  // three faces of one card: paste a key / create an account / recover by email
  const gateMode = (m) => {
    $('#gate-mode-key').hidden = m !== 'key';
    $('#gate-mode-register').hidden = m !== 'register';
    $('#gate-mode-recover').hidden = m !== 'recover';
  };
  $('#gate-to-register').addEventListener('click', () => { gateMode('register'); $('#gate-reg-name').focus(); });
  $('#gate-to-recover').addEventListener('click', () => { gateMode('recover'); $('#gate-rec-email').focus(); });
  $('#gate-reg-back').addEventListener('click', () => { gateMode('key'); $('#gate-key').focus(); });
  $('#gate-rec-back').addEventListener('click', () => { gateMode('key'); $('#gate-key').focus(); });

  // in-app registration: the account is created with ToS accepted (the form's
  // own checkbox), the fresh key lands straight in config — zero copy-paste
  $('#gate-reg-agree').addEventListener('change', (e) => {
    $('#gate-reg-create').disabled = !e.target.checked;
  });
  [$('#gate-reg-name'), $('#gate-reg-email')].forEach((el) =>
    el.addEventListener('keydown', (e) => { if (e.key === 'Enter') $('#gate-reg-create').click(); }));
  $('#gate-reg-create').addEventListener('click', async () => {
    const name = $('#gate-reg-name').value.trim();
    const email = $('#gate-reg-email').value.trim();
    const st = $('#gate-reg-status');
    if (!name || !email) { st.textContent = 'Enter a profile name and your email address.'; return; }
    const btn = $('#gate-reg-create');
    btn.disabled = true;
    st.textContent = 'Creating your account…';
    let res;
    try { res = await apiFetch('POST', 'api/app_key.php', { data: { action: 'register', name, email, agree: 1 } }); }
    catch (e) { res = { ok: false, error: String(e) }; }
    if (res.ok && res.data && res.data.key) {
      try { await api().set_config('api_key', res.data.key); } catch (_) { /* verified below */ }
      st.textContent = '';
      hideKeyGate();
      gateMode('key');
      toast('Account created — your key is saved (see it any time in Settings)');
      startData(); // ToS accepted at registration, no second gate
      if (loadedPages.has('settings')) loadSettings();
    } else {
      st.textContent = res.error || 'Could not create the account — please try again.';
      btn.disabled = !$('#gate-reg-agree').checked;
    }
  });

  // key recovery: the server re-keys the account and emails the new one —
  // the key itself never comes back over this call
  $('#gate-rec-email').addEventListener('keydown', (e) => { if (e.key === 'Enter') $('#gate-rec-send').click(); });
  $('#gate-rec-send').addEventListener('click', async () => {
    const email = $('#gate-rec-email').value.trim();
    const st = $('#gate-rec-status');
    if (!email) { st.textContent = 'Enter your account email address.'; return; }
    const btn = $('#gate-rec-send');
    btn.disabled = true;
    st.textContent = 'Sending…';
    let res;
    try { res = await apiFetch('POST', 'api/app_key.php', { data: { action: 'recover', email } }); }
    catch (e) { res = { ok: false, error: String(e) }; }
    btn.disabled = false;
    if (res.ok) {
      gateMode('key');
      $('#gate-rec-status').textContent = '';
      $('#gate-status').textContent = 'New key emailed — paste it above once it arrives.';
      $('#gate-key').focus();
    } else {
      st.textContent = res.error || 'Could not send the email — please try again.';
    }
  });
  $('#gate-key').addEventListener('keydown', (e) => { if (e.key === 'Enter') $('#gate-save').click(); });
  $('#gate-save').addEventListener('click', async () => {
    const key = $('#gate-key').value.trim();
    if (!key) return;
    const btn = $('#gate-save');
    btn.disabled = true;
    $('#gate-status').textContent = 'Checking key…';
    try {
      await api().set_config('api_key', key); // applies to the live session too
      if (await apiKeyWorks()) {
        hideKeyGate();
        $('#gate-key').value = '';
        toast('API key verified');
        await startAfterAuth();
        if (loadedPages.has('settings')) loadSettings(); // don't leave a stale key in the form
      } else {
        $('#gate-status').textContent = 'That key was rejected by swgtracker.com — check it and try again.';
      }
    } finally {
      btn.disabled = false;
    }
  });
}

// ---- Terms-of-Service gate ----
// The site gates every portal page on the current ToS version (users.terms_version,
// see portal/terms_accept.php); this is the desktop counterpart, backed by the same
// users-row columns via api/terms.php — accepting in either place satisfies both.
// Fails open: offline, an auth error, or an older site deploy must never lock the app.
async function termsAccepted() {
  let res;
  try { res = await apiFetch('GET', 'api/terms.php'); } catch (_) { return true; }
  if (!res.ok || !res.data || !res.data.terms) return true;
  return !!res.data.terms.ok;
}

// The one post-key-gate entry point: gate on ToS if needed, else start the app.
async function startAfterAuth() {
  if (await termsAccepted()) startData();
  else $('#terms-gate').hidden = false;
}

function initTermsGate() {
  const gate = $('#terms-gate');
  // document-level: .terms-link also appears in the key gate's register form
  document.addEventListener('click', (e) => {
    const a = e.target.closest('.terms-link');
    if (!a) return;
    e.preventDefault();
    api().open_external(a.dataset.termsUrl).catch?.(() => {});
  });
  $('#terms-agree').addEventListener('change', (e) => {
    $('#terms-accept').disabled = !e.target.checked;
  });
  $('#terms-accept').addEventListener('click', async () => {
    const btn = $('#terms-accept');
    btn.disabled = true;
    $('#terms-status').textContent = 'Saving…';
    const res = await apiFetch('POST', 'api/terms.php', { data: { agree: 1 } });
    if (res.ok) {
      gate.hidden = true;
      $('#terms-status').textContent = '';
      startData();
    } else {
      $('#terms-status').textContent = res.error || 'Could not save your acceptance — please try again.';
      btn.disabled = !$('#terms-agree').checked;
    }
  });
}

// ---- Boot ----
function startData() {
  if (appStarted) { // key restored mid-session: refresh what's stale
    syncStockpile();
    fetchPulse();
    return;
  }
  appStarted = true;

  // Prefetch stockpile + wishlist so ✓/♥ marks are known before those tabs are visited.
  loadedPages.add('stockpile');
  syncStockpile(); // refreshes add-icons in other grids when it lands
  loadedPages.add('wishlist');
  syncWishlist();
  loadedPages.add('myschematics');
  loadMySchematics(); // wrench marks on the Schematics page need the crafting list

  showPage('home'); // the start page — triggers its first load via PAGE_LOADERS
  fetchPulse();
  setInterval(fetchPulse, 3 * 60 * 1000); // every 3 min, matching the Tk app
  navAttnSweep();
  // perf 2026-12-13: was every 60 s (3 server calls each, minimized or not) —
  // now every 10 min, plus a sweep when you come back to the window (≤ 1/min)
  setInterval(() => navAttnTick(false), NAV_ATTN_MS);
  window.addEventListener('focus', () => navAttnTick(true));
  document.addEventListener('visibilitychange', () => navAttnTick(true));
  pinsSync(true); // pins follow the account (shared.js) — again when the window comes back, ≤ every 10 min
  window.addEventListener('focus', () => pinsSync());
  showBuildId();
  checkForUpdate().then((info) => { if (info) setTimeout(() => offerShellUpdate(info), 4000); });
  enforceMinShell();
  if (typeof tourAutoStart === 'function') tourAutoStart(); // first-run tour, new installs only (tour.js)
}

// ---- sidebar attention pills: full hoppers + finished factory runs --------
// App-wide sweep off its own fetches, so the sidebar nudges "go empty/collect"
// even if you never open those pages. Uses the same status math the pages do
// (harvHopper / facStatus); the resource-despawn freeze needs the mirror
// lookup the Harvesters page does, so an off-page sweep can at worst count a
// frozen hopper as full a little early — a harmless nudge.
const NAV_ATTN_MS = 10 * 60 * 1000;
let navAttnAt = 0;
function navAttnTick(focus) {
  // hidden/minimized: nobody sees the pills — only customer follow-ups keep
  // running (they raise a desktop notice; self-throttled to 10 min)
  if (document.hidden) { if (typeof mycFollowSweep === 'function') mycFollowSweep(); return; }
  if (Date.now() - navAttnAt < (focus ? 60 * 1000 : NAV_ATTN_MS / 2)) return; // alt-tabbing can't hammer it
  navAttnSweep(focus);
}
async function navAttnSweep(focus = false) {
  navAttnAt = Date.now();
  // the self-throttled sweeps go first so their clocks line up with the 10-min tick
  // focus: status.php may be ≤ 1 min old; timer/boot: reuse the freshness.js poll's
  if (typeof topSpawnsSweep === 'function') topSpawnsSweep(focus ? 60 * 1000 : NAV_ATTN_MS * 0.6); // "new since you looked" pill on Top Spawns
  if (typeof mycFollowSweep === 'function') mycFollowSweep(); // customer follow-ups due (#15) — throttles itself
  if (typeof schReviewSweep === 'function') schReviewSweep(); // community schematics waiting on your review — throttles itself
  if (typeof tradeSweep === 'function') tradeSweep(); // new Trade Board matches (when the bell is on) — throttles itself
  let hv, fc;
  try {
    [hv, fc] = await Promise.all([
      apiFetch('GET', 'api/harvesters.php'),
      apiFetch('GET', 'api/factories.php', { params: { action: 'list' } }),
    ]);
  } catch (_) { return; }
  const harvList = (hv.ok && hv.data && hv.data.harvesters) || [];
  const facList = (fc.ok && fc.data && fc.data.factories) || [];
  const harvFull = harvList
    .filter((h) => { const hp = harvHopper(h); return hp && hp.pct >= 99.9; }).length;
  // game mail (Ideas #85): a mailed finish counts as done; empty pools, damage and
  // stalled stations count as needing you
  const mailWarn = (r) => typeof smIsWarn === 'function' && smIsWarn(r);
  const harvMail = harvList.filter((h) => mailWarn(h) && !((hp) => hp && hp.pct >= 99.9)(harvHopper(h))).length;
  const facDone = facList.filter((f) => facStatus(f) === 'done' || f.mail_state === 'done').length;
  const facMail = facList.filter((f) => mailWarn(f) && !(facStatus(f) === 'done' || f.mail_state === 'done')).length;
  if (typeof smNotify === 'function') smNotify(facList);
  const set = (id, n, tip) => {
    const p = $(id);
    if (!p) return;
    p.textContent = n;
    p.hidden = n <= 0;
    p.title = tip;
  };
  syncNavTips(); // collapsed-sidebar tooltips carry the count — "Factories (1)"
  set('#nav-harv-pill', harvFull + harvMail,
    [harvFull ? `${harvFull} full hopper${harvFull === 1 ? '' : 's'} — extraction is stopped until emptied` : '',
     harvMail ? `${harvMail} the game mailed about (maintenance empty or damaged)` : ''].filter(Boolean).join(' · '));
  set('#nav-fac-pill', facDone + facMail,
    [facDone ? `${facDone} finished run${facDone === 1 ? '' : 's'} ready to collect` : '',
     facMail ? `${facMail} the game mailed about (out of ingredients or power, maintenance empty, damaged)` : ''].filter(Boolean).join(' · '));
}

async function boot() {
  // (JS error → shell-log forwarding lives in shared.js)
  initNav();
  // which game server (servers.js) — before the pages start loading their data
  if (typeof initServers === 'function') { try { await initServers(); } catch (_) { /* Restoration */ } }
  initControls();
  initBroadcasts();
  initShop();
  initResources();
  initSchematics();
  initStockpile();
  initStkMinimums();
  initStables();
  initWishlist();
  initMySchematics();
  initSales();
  initPgCheck();
  initInsights();
  initPurchases();
  initCharactersPage();
  initHarvesters();
  if (typeof initHarvService === "function") initHarvService();
  initInventory();
  initComponents();
  initInvLog();
  initSettings();
  initAlerts();
  initHome();
  initTopSpawns();
  initPlanetPop();
  initLab();
  initMail();
  initScanner();
  initFactories();
  initNotesPage();
  if (typeof initSignsPage === "function") initSignsPage();
  initIdeas();
  initPriceGuide();
  initTradeBoard();
  if (typeof initContracts === 'function') initContracts();
  initMacros();
  initAliases();
  initCommunityMacros();
  initGalaxy();
  initPulsePage();
  initRestree();
  initPlanetMaps();
  initRdLocations();
  initWaypointAddDialog();
  initBeasts();
  initQuests();
  initBeastCalcs();
  applySeasonalLogo();
  applyHolidayBar();
  if (window.decorMount) decorMount(document.querySelector('#page-home .hm-pagehead')); // October bats etc. (decor.js)
  initDecorPicker();
  initSchemBuilder();
  initMyCustomers();
  initDevMode();
  initAbout();
  refreshMonitorState(); // header button reflects auto-started monitoring
  initKeyGate();
  initTermsGate();
  initPulseChart();
  initTooltips(); // WKWebView shows no native title tooltips
  initHelp();     // delegated — every [data-help] icon, now and later
  if (typeof initTour === 'function') initTour(); // delegated [data-take-tour] buttons
  initMailSetup();
  if (typeof initStructMail === 'function') initStructMail(); // game mail → Factories/Harvesters (structure-mail.js)
  // grid veils are inset-0 of the scroll content — follow the wrap's scroll
  // so a reload while scrolled down shows Loading… in view, not above the fold
  document.addEventListener('scroll', (e) => {
    const w = e.target;
    if (w.classList?.contains('table-wrap')) w.style.setProperty('--wrap-scroll', w.scrollTop + 'px');
  }, true);
  // thin client: confirm this UI booted (crash-rollback guard), then watch
  // for freshly installed bundles and offer a hot apply
  try { api().bundle_mark_ok(); } catch (_) { /* builtin UI — no-op */ }
  pollBundleState();
  betaSyncFromAccount(); // beta channel: follow the account's "Get updates early" choice
  $('#build-id').addEventListener('click', onBuildIdClick);
  $('#bundle-id').addEventListener('click', onBundleIdClick);

  // Seed pinned sets before the first grid renders (local config, no auth).
  try {
    const [resPins, schPins] = await Promise.all([
      api().get_pinned_resources(),
      api().get_pinned_schematics(),
    ]);
    if (resPins.ok) resState.pinned = new Set((resPins.data || []).map(String));
    if (schPins.ok) schState.pinned = new Set((schPins.data || []).map(String));
  } catch (_) { /* ignore */ }

  if (await apiKeyWorks()) {
    await startAfterAuth();
  } else {
    showKeyGate('');
  }
}

// pywebview injects the bridge asynchronously; wait for it.
if (window.pywebview && window.pywebview.api) {
  boot();
} else {
  window.addEventListener('pywebviewready', boot);
}
