/* Game servers (multi-server, 2026-12) — the app shows one game server at a time.
   '' = SWG Restoration: swgtracker.com, the default, and all an older shell can talk to.
   Any other server is a slug from api/servers.php; the shell sends it with every call
   (X-SWGT-Server), keeps its own local DB, web storage and settings (every setting but
   the account key and a few app-level ones — ConfigManager.GLOBAL_KEYS), and restarts
   when you switch (api().set_server). Pages a server doesn't have leave the menu. The
   site decides everything per server — the list, each one's features, and which app pages
   those open (api/servers.php `app`, from includes/servers.php SWGT_APP_*) — so a new
   server needs no app release. The two lists below are only the fallback until the site
   answers. Restoration-only bits inside pages carry the resto-only class. */

// feature group (the site's SWGT_FEATURES keys) → the app pages it opens
let SRV_FEATURE_PAGES = {
  resources: ['resources', 'shop', 'scanner'],
  alerts: ['alerts'],
  stockpile: ['stockpile', 'wishlist'],
  harvesters: ['harvesters'],
  sales: ['sales', 'insights', 'customers', 'purchases', 'inventory', 'restock', 'upkeep',
    'expired', 'commissions', 'prices', 'trade'],
  signs: ['signs'],
  schematics: ['schematics', 'topspawns', 'myschematics', 'lab', 'components', 'cgroups', 'factories'],
};
// built on Restoration's own data or tuning — never on another server (for now)
let SRV_RESTO_ONLY = new Set(['home', 'restree', 'pulse', 'cities', 'shops', 'planetmap', 'guilds', 'wealth',
  'gcw', 'professions', 'titles', 'quests', 'pets', 'creatures', 'specials', 'hydro', 'incubator',
  'mutation', 'stables', 'wardrobe', 'networth', 'ideas', 'isd']);
// sub-pages follow their parent
const SRV_SUBPAGE = { schematic: 'schematics', schembuilder: 'schematics', myschematic: 'myschematics',
  resource: 'resources', pet: 'pets', creature: 'creatures', special: 'specials', quest: 'quests', npc: 'quests' };

const swgtServer = {
  slug: '',                // '' = SWG Restoration
  name: 'SWG Restoration',
  features: null,          // null = everything (Restoration, or not known yet)
  list: [],                // [{slug, name, era, features, default}] from api/servers.php
  supported: false,        // this shell can switch (api().set_server exists)
  liveSince: '',           // 'YYYY-MM-DD' it went live — older NEW/UPDATED badges don't show ('' = no limit)
};

function srvIsResto() { return !swgtServer.slug; }

/** may this app page show on the server the app is showing? */
function srvPageOn(key) {
  if (srvIsResto()) return true;
  const k = SRV_SUBPAGE[key] || key;
  if (SRV_RESTO_ONLY.has(k)) return false;
  if (!swgtServer.features) return true;
  for (const [f, pages] of Object.entries(SRV_FEATURE_PAGES)) {
    if (pages.includes(k)) return swgtServer.features.includes(f);
  }
  return true;   // settings, characters, notes, macros, aliases, mail monitor, about …
}

/** is there a server to pick? (then the header names it and Settings shows the picker) */
function srvHasChoice() {
  return swgtServer.supported && (swgtServer.list.length > 1 || !srvIsResto());
}

// boot: which server (from the shell), then the server list from the site
async function initServers() {
  const b = api();
  swgtServer.supported = !!(b && typeof b.get_server === 'function');
  if (swgtServer.supported) {
    try { const r = await b.get_server(); if (r && r.ok && r.data) swgtServer.slug = String(r.data.server || ''); } catch (_) { /* older shell */ }
  }
  if (!srvIsResto()) {
    // last-known name + features (web storage is per server), so the menu is right
    // before the site answers, or offline
    let c = null;
    try { c = JSON.parse(localStorage.getItem('srv_info') || 'null'); } catch (_) { /* none yet */ }
    swgtServer.name = String((c && c.name) || swgtServer.slug);
    swgtServer.features = c && Array.isArray(c.features) ? c.features : null;
    swgtServer.liveSince = String((c && c.live_since) || '');
    srvTakeAppPages(c && c.app);
  }
  $('#srv-name').addEventListener('click', () => { if (srvHasChoice()) showPage('settings'); });
  $('#set-server-pick').addEventListener('change', srvSyncSwitchBtn);
  $('#set-server-go').addEventListener('click', srvSwitch);
  srvApply();
  srvRefresh();
}

async function srvRefresh() {
  const r = await apiFetch('GET', 'api/servers.php');
  if (!r.ok || !r.data || !Array.isArray(r.data.servers)) {
    if (!srvIsResto() && /not on Tracker/i.test(String(r.error || ''))) srvGone();
    return;   // older site or offline: keep what we have
  }
  swgtServer.list = r.data.servers;
  srvTakeAppPages(r.data.app);
  if (!srvIsResto()) {
    const me = swgtServer.list.find((s) => s.slug === swgtServer.slug);
    if (!me) { srvGone(); return; }
    swgtServer.name = me.name;
    swgtServer.features = Array.isArray(me.features) ? me.features : [];
    swgtServer.liveSince = String(me.live_since || '');
    try { localStorage.setItem('srv_info', JSON.stringify({ name: me.name, features: swgtServer.features, live_since: swgtServer.liveSince, app: r.data.app || null })); } catch (_) {}
  }
  srvApply();
}

// the site's say on which app pages each feature opens / stay Restoration-only
function srvTakeAppPages(app) {
  if (!app || typeof app !== 'object') return;
  if (app.feature_pages && typeof app.feature_pages === 'object' && !Array.isArray(app.feature_pages)) {
    SRV_FEATURE_PAGES = Object.fromEntries(Object.entries(app.feature_pages)
      .filter(([, v]) => Array.isArray(v)).map(([k, v]) => [k, v.map(String)]));
  }
  if (Array.isArray(app.resto_only)) SRV_RESTO_ONLY = new Set(app.resto_only.map(String));
}

// the site no longer lists this server (taken down) — back to Restoration
function srvGone() {
  toast(`${swgtServer.name} isn't on Tracker any more — switching back to SWG Restoration`, false);
  setTimeout(() => { try { api().set_server(''); } catch (_) {} }, 3000);
}

function srvApply() {
  document.body.classList.toggle('srv-other', !srvIsResto());
  if (typeof navBadgesRecheck === 'function') navBadgesRecheck();   // launch date may be new
  const named = srvHasChoice();
  const sub = $('#srv-name');   // header subtitle
  sub.textContent = named ? swgtServer.name : 'swgtracker.com companion';
  sub.classList.toggle('is-server', named);
  sub.title = named ? 'The game server the app is showing — click to switch in Settings' : '';
  document.querySelectorAll('.app-sidebar .nav-item[data-page]').forEach((li) => {
    li.classList.toggle('srv-off', !srvPageOn(li.dataset.page));
  });
  // a folder left with nothing in it goes too
  document.querySelectorAll('.app-sidebar .nav-group-head[data-navgroup]').forEach((h) => {
    const items = [...document.querySelectorAll(`.app-sidebar .nav-item[data-group="${h.dataset.navgroup}"]`)];
    h.classList.toggle('srv-off', items.length > 0 && items.every((i) => i.classList.contains('srv-off')));
  });
  if (!srvPageOn(currentPageKey())) showPage('resources', { internal: true });
  // Settings › Game server band
  $('#set-server').hidden = !named;
  if (!named) return;
  $('#set-server-cur').textContent = swgtServer.name;
  $('#set-server-pick').innerHTML = swgtServer.list.map((s) => `<option value="${escapeHtml(s.slug)}"${s.slug === swgtServer.slug ? ' selected' : ''}>`
    + `${escapeHtml(s.name)}${s.era === 'precu' ? ' (Pre-CU)' : ''}${s.preview ? ' — preview, admins only' : ''}</option>`).join('');
  srvSyncSwitchBtn();
}

function srvSyncSwitchBtn() {
  const changed = $('#set-server-pick').value !== swgtServer.slug;
  $('#set-server-go').disabled = !changed;
  $('#set-server-go').classList.toggle('btn-accent', changed);
}

async function srvSwitch() {
  const slug = $('#set-server-pick').value;
  if (slug === swgtServer.slug) return;
  $('#set-server-go').disabled = true;
  const name = (swgtServer.list.find((s) => s.slug === slug) || {}).name || 'SWG Restoration';
  toast(`Switching to ${name} — the app restarts…`);
  let r;
  try { r = await api().set_server(slug); } catch (e) { r = { ok: false, error: String(e) }; }
  if (!r || !r.ok) { toast((r && r.error) || 'Couldn’t switch servers', false); srvSyncSwitchBtn(); }
}
