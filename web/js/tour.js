/* First-run tour (Ideas #18) — a short, skippable walk round the app for new
   installs: a dimmed backdrop with a cut-out over the thing being explained and a
   small card beside it (Back / Skip / Next).

   Who sees it automatically: only a genuinely new install. The signal is the
   API-key gate — a fresh install has no key, so it always passes through the gate
   (app.js sets _tourKeyGateShown in showKeyGate). Someone whose key works at boot
   is an existing user, and so is anyone whose local profile already has data
   (mail folders, alerts, pins, folded sidebar folders) even if their key needed
   re-entering. Existing users are marked as having seen it the first time this
   runs, so the tour never pops up for them after this update.
   Seen-state lives in config (tour_seen — survives a WebView storage wipe) with a
   localStorage copy for a fast check. Anyone can re-run it from Settings or About
   ([data-take-tour] buttons).

   It must never trap anyone: Esc / Skip / the close button always end it, the
   backdrop swallows clicks rather than letting them hit the page underneath,
   and a step whose target is hidden (a folded sidebar folder, a page moved by a
   custom menu layout, a narrow window) falls back to the folder heading, then to
   a centred card.

   The engine is shared: tourStart(steps, onEnd) walks any list of cards, so a
   page can bring its own walkthrough (the Scanner's, Ideas #96 — scanner.js)
   with its own seen-state. With no arguments it's this first-run tour. */

const TOUR_STEPS = [
  { title: 'Welcome to SWG Tracker Desktop',
    body: 'A quick look round — about a minute. You can skip at any time, and take the tour again later from Settings or About.' },
  { target: ['.app-sidebar .nav-list'], side: 'right',
    title: 'Everything is in the sidebar',
    body: 'Pages are grouped into folders — Crafting, Galaxy, Beasts, My Stuff, Sales and more. Click a folder to open or close it. Press S anywhere to search resources, schematics and pages.' },
  { target: ['.nav-item[data-page="resources"]'], side: 'right',
    title: 'Resources',
    body: 'Every spawn on the server with its stats, ranked against its class. Filter by class or planet, and add spawns to your stockpile, wishlist or shortlist from the list.' },
  { target: ['.nav-item[data-page="alerts"]'], side: 'right',
    title: 'Spawn Alerts',
    body: "Tell it what you're after — a class, minimum stats or a schematic — and get a notification when a spawn that fits turns up." },
  { target: ['.nav-item[data-page="harvesters"]', '.nav-item[data-page="stockpile"]'], side: 'right',
    title: 'Harvesters and your stockpile',
    body: 'Harvesters tracks your hoppers, power and maintenance so you know when to empty or top them up. My Stockpile (under My Stuff) keeps what resources you have on hand, and My Components does the same for crafted parts.' },
  { target: ['.nav-group-head[data-navgroup="vendors"]', '.nav-item[data-page="sales"]'], side: 'right',
    title: 'Sales and the Price Guide',
    body: "My Sales tracks your vendor sales from your in-game mail, with insights, customers and purchases alongside. The Price Guide shows going rates from everyone's tracked sales." },
  { target: ['#btn-monitor'], side: 'below',
    title: 'The mail monitor',
    body: 'Run /mailsave in-game and the monitor reads the exported mail — vendor sales, harvester and survey reports — and keeps your pages up to date. Set up your mail folders on the Mail page (under Tools).' },
  { target: ['.nav-item[data-page="settings"]'], side: 'right',
    title: 'Settings',
    body: "Your swgtracker.com key, notifications, mail folders and more. You'll find Take the tour there too if you ever want this again. Happy crafting!" },
];

// steps/onEnd: the walk that's running. The first-run tour is the default; a
// page can bring its own steps (Scanner walkthrough, scanner.js) and its own
// "seen" bookkeeping.
const tour = { i: 0, root: null, onKey: null, onResize: null, steps: TOUR_STEPS, onEnd: null };

// visible = actually laid out on screen (display:none / folded folders give an empty rect)
function tourVisible(el) {
  if (!el || !el.isConnected) return false;
  const r = el.getBoundingClientRect();
  return r.width > 2 && r.height > 2 && r.bottom > 0 && r.right > 0 && r.top < innerHeight && r.left < innerWidth;
}

// first visible candidate; a page hidden inside a folded folder falls back to its folder heading
function tourTarget(step) {
  for (const sel of step.target || []) {
    const el = document.querySelector(sel);
    if (!el) continue;
    if (el.classList.contains('nav-item')) el.scrollIntoView({ block: 'nearest' });
    if (tourVisible(el)) return el;
    const g = el.dataset && el.dataset.group;
    const head = g ? document.querySelector(`.nav-group-head[data-navgroup="${g}"]`) : null;
    if (head) { head.scrollIntoView({ block: 'nearest' }); if (tourVisible(head)) return head; }
  }
  return null;
}

function tourMount() {
  if (tour.root) return tour.root;
  document.body.insertAdjacentHTML('beforeend', `
  <div id="tour" class="tour-root" role="dialog" aria-modal="true" aria-labelledby="tour-title">
    <div class="tour-veil"></div>
    <div class="tour-spot" hidden></div>
    <div class="tour-card">
      <button type="button" class="tour-x" id="tour-x" title="Close the tour"><i class="fa-solid fa-xmark"></i></button>
      <div class="tour-count" id="tour-count"></div>
      <h3 id="tour-title" class="tour-title"></h3>
      <p id="tour-body" class="tour-body"></p>
      <div class="tour-actions">
        <button type="button" class="btn btn-sm btn-link tour-skip" id="tour-skip">Skip tour</button>
        <span class="tour-gap"></span>
        <button type="button" class="btn btn-sm btn-outline-secondary" id="tour-back"><i class="fa-solid fa-arrow-left"></i> Back</button>
        <button type="button" class="btn btn-sm btn-accent" id="tour-next">Next <i class="fa-solid fa-arrow-right"></i></button>
      </div>
    </div>
  </div>`);
  tour.root = $('#tour');
  $('#tour-x').addEventListener('click', tourEnd);
  $('#tour-skip').addEventListener('click', tourEnd);
  $('#tour-back').addEventListener('click', () => tourGo(tour.i - 1));
  $('#tour-next').addEventListener('click', () => (tour.i >= tour.steps.length - 1 ? tourEnd() : tourGo(tour.i + 1)));
  return tour.root;
}

function tourPlace() {
  const root = tour.root;
  if (!root) return;
  const step = tour.steps[tour.i];
  const card = root.querySelector('.tour-card');
  const spot = root.querySelector('.tour-spot');
  const veil = root.querySelector('.tour-veil');
  const el = step.target ? tourTarget(step) : null;
  const W = innerWidth; const H = innerHeight; const M = 12;
  card.style.left = ''; card.style.top = '';
  if (!el) { // welcome step, or the target is hidden right now: centred card on a plain dim
    spot.hidden = true; veil.hidden = false;
    card.classList.add('tour-centre');
    return;
  }
  card.classList.remove('tour-centre');
  veil.hidden = true; // the spotlight's huge shadow does the dimming, with a hole over the target
  const r = el.getBoundingClientRect();
  const pad = 4;
  const s = { l: Math.max(2, r.left - pad), t: Math.max(2, r.top - pad) };
  s.w = Math.min(W - 2, r.right + pad) - s.l; s.h = Math.min(H - 2, r.bottom + pad) - s.t;
  Object.assign(spot.style, { left: `${s.l}px`, top: `${s.t}px`, width: `${s.w}px`, height: `${s.h}px` });
  spot.hidden = false;
  const cw = card.offsetWidth; const ch = card.offsetHeight;
  let x; let y;
  const fitsRight = s.l + s.w + M + cw <= W - M;
  if (step.side === 'right' && fitsRight) {
    x = s.l + s.w + M; y = s.t + Math.min(s.h, 40) / 2 - 24;
  } else if (s.t + s.h + M + ch <= H - M) { // below, right edges lined up for header controls
    x = step.side === 'below' ? s.l + s.w - cw : s.l; y = s.t + s.h + M;
  } else if (s.t - M - ch >= M) {
    x = s.l; y = s.t - M - ch;
  } else { // nowhere beside it fits (a tall target in a small window): float it centred
    x = (W - cw) / 2; y = (H - ch) / 2;
  }
  card.style.left = `${Math.round(Math.min(Math.max(M, x), W - cw - M))}px`;
  card.style.top = `${Math.round(Math.min(Math.max(M, y), H - ch - M))}px`;
}

function tourGo(i) {
  tour.i = Math.min(Math.max(0, i), tour.steps.length - 1);
  const step = tour.steps[tour.i];
  const last = tour.i === tour.steps.length - 1;
  $('#tour-count').textContent = `${tour.i + 1} of ${tour.steps.length}`;
  $('#tour-title').textContent = step.title;
  $('#tour-body').textContent = step.body;
  $('#tour-back').hidden = tour.i === 0;
  $('#tour-skip').hidden = last;
  $('#tour-next').innerHTML = last ? '<i class="fa-solid fa-check"></i> Done'
    : (tour.i === 0 && !step.target ? "Let's go <i class=\"fa-solid fa-arrow-right\"></i>" : 'Next <i class="fa-solid fa-arrow-right"></i>');
  tourPlace();
  $('#tour-next').focus({ preventScroll: true });
}

// steps: the cards to walk (default: the first-run tour). onEnd: called once
// when it closes by any route (Done, Skip, ✕, Esc) — the first-run tour marks
// itself seen; another walk passes its own.
function tourStart(steps = TOUR_STEPS, onEnd = tourMarkSeen) {
  if (tour.root && !tour.root.hidden) return;
  tour.steps = (Array.isArray(steps) && steps.length) ? steps : TOUR_STEPS;
  tour.onEnd = typeof onEnd === 'function' ? onEnd : null;
  tourMount().hidden = false;
  // the tour owns the keyboard while it's up — page shortcuts (S, arrows) must not fire underneath
  tour.onKey = (e) => {
    if (!tour.root || tour.root.hidden) return;
    if (e.key === 'Tab') return; // let focus move between the card's buttons
    e.stopImmediatePropagation();
    if (e.key === 'Escape') { e.preventDefault(); tourEnd(); }
    else if (e.key === 'ArrowRight') { e.preventDefault(); $('#tour-next').click(); }
    else if (e.key === 'ArrowLeft') { e.preventDefault(); if (tour.i > 0) tourGo(tour.i - 1); }
  };
  tour.onResize = () => tourPlace();
  window.addEventListener('keydown', tour.onKey, true);
  window.addEventListener('resize', tour.onResize);
  tourGo(0);
}

function tourEnd() {
  if (!tour.root) return;
  tour.root.hidden = true;
  window.removeEventListener('keydown', tour.onKey, true);
  window.removeEventListener('resize', tour.onResize);
  const done = tour.onEnd;
  tour.onEnd = null;
  if (done) { try { done(); } catch (_) { /* bookkeeping only — never block closing */ } }
}

function tourMarkSeen() {
  try { localStorage.setItem('tourSeen', '1'); } catch (_) { /* config below is the authority */ }
  try { api().set_config('tour_seen', true); } catch (_) { /* best effort */ }
}

// local signs this profile has been used before — any of them means "existing user"
function tourProfileUsed(cfg) {
  if (!cfg) return false;
  const has = (k) => Array.isArray(cfg[k]) && cfg[k].length > 0;
  if (has('mail_paths') || has('alerts') || has('pinned_resources') || has('pinned_schematics')) return true;
  return Object.keys(cfg).some((k) => /_collapsed$/.test(k));
}

// Called once from startData (after the key + terms gates). Shows the tour to
// a brand-new install; quietly marks everyone else as having seen it.
async function tourAutoStart() {
  let seen = false;
  try { seen = localStorage.getItem('tourSeen') === '1'; } catch (_) { /* check config */ }
  if (seen) return;
  let cfg = null;
  try { const r = await api().get_config(); cfg = r.ok ? r.data : null; } catch (_) { cfg = null; }
  if (!cfg) return; // can't tell — never risk showing it to an existing user
  if (cfg.tour_seen) { try { localStorage.setItem('tourSeen', '1'); } catch (_) { /* fine */ } return; }
  const fresh = !!window._tourKeyGateShown && !tourProfileUsed(cfg);
  tourMarkSeen(); // once only, whichever way this goes
  if (!fresh) return;
  // let Home draw first, and wait out any dialog that's up (What's new, etc.)
  let tries = 0;
  const go = () => {
    if (document.querySelector('.key-gate:not([hidden])') && tries++ < 20) { setTimeout(go, 1500); return; }
    tourStart();
  };
  setTimeout(go, 1200);
}

function initTour() {
  document.addEventListener('click', (e) => {
    const b = e.target.closest('[data-take-tour]');
    if (!b) return;
    e.preventDefault();
    tourStart(); // the first-run tour — the Scanner walkthrough has its own buttons
  });
}
