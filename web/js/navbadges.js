// "New" / "Updated" flags on sidebar pages.
//
// PAGE_BADGES is the one registry: sidebar data-page key → { tag: 'new' | 'updated',
// since: 'YYYY-MM-DD' }. Entries are added at ship time, alongside the release notes
// (mirror the website's list in js/nav-badges.js). A flag shows until the player opens
// that page — then it fades and stays gone — or until 30 days after `since`, whichever
// comes first. Bumping `since` on an existing entry shows it again ("updated again").
// The flag is a .nav-pill, so folded groups dot it and the collapsed rail shrinks it
// like any other pill. Seen state is per device (localStorage) — losing it only means
// seeing a flag twice.
const PAGE_BADGES = {
  recap: { tag: 'new', since: '2026-12-28' },
  contracts: { tag: 'new', since: '2026-12-24' },
  creatures: { tag: 'updated', since: '2026-12-24' },
  scanner: { tag: 'updated', since: '2026-12-24' },
  wardrobe: { tag: 'new', since: '2026-12-15' },
  networth: { tag: 'new', since: '2026-12-14' },
  shops: { tag: 'new', since: '2026-12-14' },
  trade: { tag: 'new', since: '2026-12-14' },
  pulse: { tag: 'updated', since: '2026-12-12' },
  restock: { tag: 'new', since: '2026-12-07' },
  commissions: { tag: 'new', since: '2026-12-07' },
  expired: { tag: 'new', since: '2026-12-07' },
  incubator: { tag: 'updated', since: '2026-12-07' },
  mutation: { tag: 'updated', since: '2026-12-07' },
  hydro: { tag: 'updated', since: '2026-12-07' },
  signs: { tag: 'updated', since: '2026-12-16' },
  stables: { tag: 'new', since: '2026-11-24' },
  components: { tag: 'updated', since: '2026-11-05' },
  ideas: { tag: 'updated', since: '2026-11-20' },
  quests: { tag: 'updated', since: '2026-11-05' },
  settings: { tag: 'updated', since: '2026-12-24' }, // Menu layout: Choose pages, presets, account sync (Ideas #98)
  prices: { tag: 'updated', since: '2026-11-16' },
  lab: { tag: 'updated', since: '2026-12-07' },
  insights: { tag: 'updated', since: '2026-12-07' },
  harvesters: { tag: 'updated', since: '2026-12-24' },
  upkeep: { tag: 'updated', since: '2026-11-12' },
  schematics: { tag: 'updated', since: '2026-12-24' },
  inventory: { tag: 'updated', since: '2026-12-07' },
  monitor: { tag: 'updated', since: '2026-11-05' },
  isd: { tag: 'updated', since: '2026-12-07' },
  sales: { tag: 'updated', since: '2026-12-07' },
  myschematics: { tag: 'updated', since: '2026-12-07' },
  resources: { tag: 'updated', since: '2026-12-24' }, // iCPU (beta) + Contracts tab
  alerts: { tag: 'updated', since: '2026-11-18' },
  stockpile: { tag: 'updated', since: '2026-12-24' },
  factories: { tag: 'updated', since: '2026-12-24' },
};
const NAV_BADGE_DAYS = 30;
const NAV_BADGE_KEY = 'nav-badges-seen';

function navBadgeSeenMap() {
  try { return JSON.parse(localStorage.getItem(NAV_BADGE_KEY) || '{}') || {}; } catch (_) { return {}; }
}

function navBadgeLive(key, seen) {
  const b = PAGE_BADGES[key];
  if (!b) return false;
  // a game server that launched later: nothing from before it went live is new there
  const floor = (typeof swgtServer === 'object' && swgtServer.liveSince) || '';
  if (floor && b.since < floor) return false;
  const start = new Date(`${b.since}T00:00:00`).getTime();
  if (!start || Date.now() > start + NAV_BADGE_DAYS * 86400000) return false;
  return seen[key] !== b.since;
}

// servers.js learns the launch date after the badges are drawn: drop the ones it rules out
function navBadgesRecheck() {
  const seen = navBadgeSeenMap();
  document.querySelectorAll('.app-sidebar .nav-item[data-page] .nav-flag').forEach((pill) => {
    if (!navBadgeLive(pill.closest('.nav-item').dataset.page, seen)) pill.remove();
  });
  if (typeof syncNavGroupDots === 'function') syncNavGroupDots();
}

function initNavBadges() {
  const seen = navBadgeSeenMap();
  Object.keys(PAGE_BADGES).forEach((key) => {
    const item = document.querySelector(`.app-sidebar .nav-item[data-page="${key}"]`);
    if (!item || item.querySelector('.nav-flag') || !navBadgeLive(key, seen)) return;
    // an Advanced-tools page stays unflagged (and can't dot its group) while the switch is off
    if (item.classList.contains('power-only') && !document.body.classList.contains('power-tools')) return;
    const upd = PAGE_BADGES[key].tag === 'updated';
    const pill = document.createElement('span');
    pill.className = `nav-pill nav-flag${upd ? ' nav-flag-upd' : ''}`;
    pill.textContent = upd ? 'Updated' : 'New';
    pill.title = upd ? 'Recently updated — open it to see what changed' : 'New page';
    // the name goes in a span so a long one trims with … instead of shoving the flag off the edge
    const txt = [...item.childNodes].find((n) => n.nodeType === 3 && n.textContent.trim());
    if (txt && !item.querySelector('.nav-label')) {
      const lbl = document.createElement('span');
      lbl.className = 'nav-label';
      lbl.textContent = txt.textContent.trim();
      txt.replaceWith(lbl);
    }
    item.appendChild(pill);
  });
  if (typeof syncNavGroupDots === 'function') syncNavGroupDots();
}

// showPage calls this with the sidebar key it lit up: mark seen, fade the flag out
function navBadgeVisit(key) {
  const b = PAGE_BADGES[key];
  if (!b) return;
  const seen = navBadgeSeenMap();
  if (seen[key] !== b.since) {
    seen[key] = b.since;
    try { localStorage.setItem(NAV_BADGE_KEY, JSON.stringify(seen)); } catch (_) { /* private mode — it just shows again */ }
  }
  const pill = document.querySelector(`.app-sidebar .nav-item[data-page="${key}"] .nav-flag`);
  if (!pill || pill.classList.contains('nav-flag-out')) return;
  pill.classList.add('nav-flag-out');
  setTimeout(() => { pill.hidden = true; pill.remove(); if (typeof syncNavGroupDots === 'function') syncNavGroupDots(); }, 700);
}
