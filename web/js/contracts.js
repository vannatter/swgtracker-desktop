/* Resource contracts (Ideas #104, requested by Lothar) — api/contracts.php.
   One file for the desktop app AND the website: swgtracker.com serves a verbatim copy
   (js/contracts.js) behind js/contracts-shim.js, which maps the app helpers used here
   ($, apiFetch, toast, fmtNum, …) onto the site's own. Keep the two copies identical.

   A buyer posts a contract for one spawn: credits per unit, units wanted and a deadline
   of N days after the spawn leaves, with an optional drop-off waypoint. Open = the buyer
   takes any amount from anyone at the price; closed = one seller fills the whole thing.
   Sellers offer at the price or bid their own; the buyer accepts or declines; after the
   trade in game the buyer marks it received (adding it to My Stockpile in the same step)
   and both sides rate the trade privately. A player enough traders rated badly carries a
   warning for the other side. Each step notifies the other party (resource_contract_events:
   the sidebar count + a native notice in the app, the Activity tab on both).

   Hosts: the Contracts page (#page-contracts: a static .page-head with #ct-search,
   #ct-kind, #ct-sort, #ct-new, then #ct-root, which this file fills), the resource page's
   Contracts tab (ctMountResource), and the website's shared link (CT_BOOT.share). The
   dialogs are built here too, so every host gets the same ones. */

const CT_STATS = ['oq', 'cr', 'cd', 'dr', 'hr', 'ma', 'sr', 'ut', 'fl', 'pe'];
const CT_SWEEP_MS = 3 * 60 * 1000;
const CT_STATE = {
  open: ['Taking offers', 'ct-st-live'],
  expired: ['Deadline passed', 'ct-st-off'],
  awarded: ['Seller picked', 'ct-st-deal'],
  filled: ['Filled', 'ct-st-done'],
  closed: ['Closed', 'ct-st-off'],
};
const CT_OFFER_STATE = {
  pending: ['Waiting on the buyer', 'ct-st-warn'],
  accepted: ['Deal — trade in game', 'ct-st-deal'],
  delivered: ['Received', 'ct-st-done'],
  declined: ['Declined', 'ct-st-off'],
  withdrawn: ['Withdrawn', 'ct-st-off'],
  cancelled: ['Cancelled', 'ct-st-off'],
};
const CT_EVENT_ICON = {
  offer: 'fa-hand-holding-dollar', bid: 'fa-gavel', withdrawn: 'fa-rotate-left', accepted: 'fa-handshake',
  declined: 'fa-xmark', lost: 'fa-xmark', full: 'fa-check-double', closed: 'fa-lock', cancelled: 'fa-ban', received: 'fa-box-open',
};
const CT_WARN_TIP = 'Several traders reported a bad experience with this player. Ratings are private — this is only a heads-up.';

const ctState = {
  boot: (typeof window !== 'undefined' && window.CT_BOOT) || {},
  tab: 'board', board: [], total: 0, seq: 0,
  signedIn: null,          // null = not known yet (the app is always signed in)
  charName: '',
  mine: null,              // GET ?action=mine
  events: null, unseen: 0,
  byId: {},                // contract id → row (every list feeds it)
  offerById: {},           // offer id → { offer, contract, side: 'buyer'|'seller' }
  resCache: {},            // resource id → { at, list }
  resHost: null, resRes: null,
  edit: null,              // the open create/edit dialog: { id?, resource }
  offerFor: null,          // the open offer dialog's contract
  recv: null,              // the open received dialog: { offer, contract }
  sweptAt: 0,
};
// its own querySelector: on the website the global $ is jQuery
const ct$ = (sel) => document.querySelector(sel);
const ctIsSite = () => !!ctState.boot.site;
const ctSignedIn = () => (ctIsSite() ? !!ctState.boot.signedIn : true);

// ---- formatting -------------------------------------------------------------
const ctCpu = (v) => Number(v || 0).toLocaleString(undefined, { maximumFractionDigits: 2 });
const ctCr = (v) => `${ctCpu(v)} <span class="ct-unit">cr</span>`;
function ctKindChip(kind) {
  return kind === 'closed'
    ? '<span class="ct-kind ct-kind-closed" title="Closed: one seller fills the whole amount">Closed</span>'
    : '<span class="ct-kind ct-kind-open" title="Open: any amount from anyone at this price">Open</span>';
}
function ctStatChips(stats, caps) {
  const out = CT_STATS.filter((s) => stats && stats[s]).map((s) => {
    const v = safeInt(stats[s]);
    const pct = (v / (safeInt(caps && caps[s]) || 1000)) * 100;
    return `<span class="ct-stat ${qualityClass(pct)}" title="${s.toUpperCase()} ${v} — ${pct.toFixed(1)}% of the cap">${s.toUpperCase()} ${v}</span>`;
  });
  return out.join('') || '<span class="stat_off">—</span>';
}
function ctDayLabel(ts) {
  return new Date(ts * 1000).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}
// when it stops taking offers: "5 days after it despawns" / "in 3 days" / "Deadline passed"
function ctDeadlineHtml(c, short = false) {
  const days = safeInt(c.days_after);
  if (c.deadline === null || c.deadline === undefined) {
    const txt = days ? `${days} day${days === 1 ? '' : 's'} after it despawns` : 'when it despawns';
    return `<span class="ct-dl" title="The spawn is still in — the clock starts when it leaves">${short ? `despawn + ${days}d` : txt}</span>`;
  }
  const left = safeInt(c.deadline) - Math.floor(Date.now() / 1000);
  if (left <= 0) return `<span class="ct-dl ct-dl-past" title="${escapeHtml(ctDayLabel(c.deadline))}">Deadline passed</span>`;
  const d = Math.floor(left / 86400), h = Math.floor(left / 3600);
  const rel = d >= 1 ? `${d} day${d === 1 ? '' : 's'} left` : (h >= 1 ? `${h}h left` : 'under an hour');
  return `<span class="ct-dl${d < 1 ? ' ct-dl-soon' : ''}" title="Until ${escapeHtml(ctDayLabel(c.deadline))}">${rel}</span>`;
}
function ctResHtml(r, sub = '') {
  return `<span class="ct-res-name ct-res-link" data-ct="res" data-name="${escapeHtml(r.name)}">${escapeHtml(r.name)}</span>
    <span class="ct-res-sub">${escapeHtml(r.type_name)}${r.in_spawn ? '' : ' · despawned'}${sub}</span>`;
}
function ctWantedHtml(c) {
  if (c.kind === 'closed') return `${fmtNum(c.amount)}<span class="ct-res-sub">the whole lot</span>`;
  return safeInt(c.remaining) < safeInt(c.amount)
    ? `${fmtNum(c.remaining)}<span class="ct-res-sub">of ${fmtNum(c.amount)}</span>`
    : fmtNum(c.amount);
}
const ctWarnIcon = (who) => `<i class="fa-solid fa-triangle-exclamation ct-warn-ico" title="${escapeHtml(CT_WARN_TIP)}" aria-label="Warning about ${escapeHtml(who)}"></i>`;
function ctDropBtn(c) {
  if (!c.dropoff) return '';
  return `<button type="button" class="btn btn-icon ct-drop" data-ct="drop" data-id="${c.id}" title="Drop-off: ${escapeHtml(c.dropoff)} — click to copy"><i class="fa-solid fa-location-dot"></i></button>`;
}
function ctLoginUrl() { return `/portal/login.php?r=${encodeURIComponent(location.pathname + location.search)}`; }
function ctNeedSignIn() {
  if (ctSignedIn()) return false;
  location.href = ctLoginUrl();
  return true;
}
function ctRemember(list) { (list || []).forEach((c) => { if (c && c.id) ctState.byId[c.id] = c; }); }

// the action cell on a contract row (board, resource tab, shared link)
function ctRowAction(c) {
  if (c.mine) return '<span class="ct-you" title="Your own contract">You</span>';
  if (c.my_offer) {
    const deal = c.my_offer.status === 'accepted';
    return `<span class="ct-state ${deal ? 'ct-st-deal' : 'ct-st-warn'}" title="${deal ? 'You have a deal on this — see My offers' : 'Your offer is waiting on the buyer — see My offers'}">${deal ? 'Deal on' : 'Offer sent'}</span>`
      + (deal ? '' : ` <button type="button" class="btn btn-sm btn-outline-secondary" data-ct="offer" data-id="${c.id}" title="Change your offer">Change</button>`);
  }
  return `<button type="button" class="btn btn-sm btn-accent" data-ct="offer" data-id="${c.id}" title="Sell at their price, or bid your own">Offer</button>`;
}

function ctBoardRowHtml(c, withRes = true) {
  return `<tr class="ct-row${c.mine ? ' ct-mine' : ''}">
    <td class="ct-kind-cell">${ctKindChip(c.kind)}</td>
    ${withRes ? `<td class="col-name ct-res">${ctResHtml(c.resource)}<span class="ct-phone-sub">${escapeHtml(c.buyer)} · ${ctDeadlineHtml(c, true)}</span></td>` : ''}
    <td class="${withRes ? 'ct-stats' : 'col-text'} ct-hide-phone">${withRes ? ctStatChips(c.resource.stats, c.resource.caps) : (c.note ? `<span class="ct-note">${escapeHtml(c.note)}</span>` : '<span class="stat_off">—</span>')}</td>
    <td class="col-num">${ctWantedHtml(c)}</td>
    <td class="col-num">${ctCr(c.cpu)}</td>
    <td class="col-text ct-hide-phone">${ctDeadlineHtml(c)}</td>
    <td class="ct-who ct-hide-phone">${escapeHtml(c.buyer)}${c.warn ? ` ${ctWarnIcon(c.buyer)}` : ''}${ctDropBtn(c)}</td>
    <td class="ct-actions">${ctRowAction(c)}</td>
  </tr>`;
}
const CT_BOARD_HEAD = `<tr><th class="ct-kind-th"></th><th class="col-name">Resource</th><th class="ct-hide-phone">Stats</th>
  <th class="col-num" title="Units still wanted">Wanted</th><th class="col-num" title="Credits per unit">Price</th>
  <th class="col-text ct-hide-phone" title="When it stops taking offers">Deadline</th><th class="ct-hide-phone">Buyer</th><th></th></tr>`;

// ---- page skeleton (#ct-root) -------------------------------------------------
function ctRootHtml() {
  if (ctState.boot.share) {
    return `<div class="ct-share-head" id="ct-share-head"></div>
      <div class="table-wrap ct-wrap"><table class="data-grid ct-grid"><thead>${CT_BOARD_HEAD}</thead><tbody id="ct-body"></tbody></table>
        <div id="ct-loading" class="grid-loading" hidden><span class="spinner"></span> Loading…</div>
        <div id="ct-empty" class="empty-state" hidden></div></div>`;
  }
  return `<ul class="scd-tabs ct-tabs">
      <li><button type="button" class="scd-tab active" data-cttab="board" title="Every contract taking offers">Board</button></li>
      <li><button type="button" class="scd-tab" data-cttab="mine" title="Contracts you posted, and the offers on them">My contracts<span id="ct-n-mine" class="ct-tab-count" hidden></span></button></li>
      <li><button type="button" class="scd-tab" data-cttab="offers" title="Offers you made on other players' contracts">My offers<span id="ct-n-offers" class="ct-tab-count" hidden></span></button></li>
      <li><button type="button" class="scd-tab" data-cttab="activity" title="Offers, answers and deals — yours and theirs">Activity<span id="ct-n-activity" class="ct-tab-count" hidden></span></button></li>
    </ul>
    <div id="ct-pane-board" class="ct-pane">
      <div class="table-wrap ct-wrap"><table class="data-grid ct-grid"><thead>${CT_BOARD_HEAD}</thead><tbody id="ct-body"></tbody></table>
        <div id="ct-loading" class="grid-loading" hidden><span class="spinner"></span> Loading…</div>
        <div id="ct-empty" class="empty-state" hidden></div></div>
      <div class="pager"><span id="ct-status" class="pager-status"></span></div>
    </div>
    <div id="ct-pane-mine" class="ct-pane" hidden>
      <div class="ct-toolbar">
        <span class="ct-toolbar-text">Your contracts, newest first. Offers waiting on you are at the top of each.</span>
        <button type="button" id="ct-share" class="btn btn-sm btn-outline-secondary" title="A link to your contracts that are taking offers — paste it in Discord"><i class="fa-solid fa-link"></i> Share my contracts</button>
      </div>
      <div class="ct-scroll"><div id="ct-mine-list" class="ct-cards"></div>
        <div id="ct-mine-empty" class="empty-state" hidden></div></div>
    </div>
    <div id="ct-pane-offers" class="ct-pane" hidden>
      <div class="table-wrap ct-wrap"><table class="data-grid ct-grid"><thead><tr>
          <th class="ct-kind-th"></th><th class="col-name">Resource</th><th class="ct-hide-phone">Buyer</th><th class="col-num">Amount</th>
          <th class="col-num">Price</th><th class="col-text">Status</th><th></th></tr></thead><tbody id="ct-offers-body"></tbody></table>
        <div id="ct-offers-empty" class="empty-state" hidden></div></div>
    </div>
    <div id="ct-pane-activity" class="ct-pane" hidden>
      <div class="ct-scroll"><div id="ct-act-list" class="ct-act-list"></div>
        <div id="ct-act-empty" class="empty-state" hidden>Nothing yet — offers on your contracts and answers to your offers show up here.</div></div>
    </div>`;
}

function ctSignInHtml(what) {
  return `<a href="${escapeHtml(ctLoginUrl())}">Sign in</a> to ${what}.`;
}

// ---- board --------------------------------------------------------------------
function ctBoardParams() {
  const p = {};
  const q = ct$('#ct-search'), k = ct$('#ct-kind'), s = ct$('#ct-sort');
  if (q && q.value.trim()) p.q = q.value.trim();
  if (k && k.value) p.kind = k.value;
  if (s && s.value) p.sort = s.value;
  if (ctState.boot.share) p.b = ctState.boot.share;
  return p;
}

function ctRenderBoard() {
  const body = ct$('#ct-body');
  if (!body) return;
  body.innerHTML = ctState.board.map((c) => ctBoardRowHtml(c)).join('');
  const empty = ct$('#ct-empty');
  empty.hidden = ctState.board.length > 0;
  if (!ctState.board.length) {
    const p = ctBoardParams();
    empty.innerHTML = ctState.boot.share ? 'No contracts taking offers on this link right now.'
      : (p.q || p.kind ? 'Nothing matches these filters.'
        : 'No contracts yet — <b>New contract</b> asks sellers for a resource you need, or use the Contracts tab on any resource.');
  }
  const st = ct$('#ct-status');
  if (st) st.textContent = ctState.board.length ? `${fmtNum(ctState.total)} contract${ctState.total === 1 ? '' : 's'} taking offers` : '';
}

async function ctLoadBoard() {
  const seq = ++ctState.seq;
  const loading = ct$('#ct-loading');
  if (loading) loading.hidden = false;
  let res;
  try { res = await apiFetch('GET', 'api/contracts.php', { params: ctBoardParams(), noRedirect: true }); } catch (e) { res = { ok: false, error: String(e) }; }
  if (seq !== ctState.seq) return;
  if (loading) loading.hidden = true;
  if (!res.ok || !res.data || !Array.isArray(res.data.contracts)) {
    const body = ct$('#ct-body'), empty = ct$('#ct-empty');
    if (body) body.innerHTML = '';
    if (empty) {
      empty.textContent = /404|not found/i.test(String(res.error || '')) && !ctState.boot.share
        ? 'Contracts need the latest swgtracker.com update.' : (res.error || 'Couldn’t load contracts');
      empty.hidden = false;
    }
    return;
  }
  ctState.board = res.data.contracts;
  ctState.total = safeInt(res.data.total);
  if (res.data.me) { ctState.charName = res.data.me.char_name || ctState.charName; }
  ctRemember(ctState.board);
  if (ctState.boot.share) {
    const head = ct$('#ct-share-head');
    const who = (res.data.buyer && res.data.buyer.character) || 'A player';
    if (head) head.innerHTML = `<b>${escapeHtml(who)}</b> wants these resources. Offer at their price or bid your own — ${ctSignedIn() ? 'the buyer is told straight away.' : `<a href="${escapeHtml(ctLoginUrl())}">sign in</a> to make an offer.`}`;
  }
  ctRenderBoard();
}

// ---- my contracts (as buyer) ----------------------------------------------------
function ctOfferActions(o, c) {
  const b = (ct, label, cls = 'btn-outline-secondary', tip = '') => `<button type="button" class="btn btn-sm ${cls}" data-ct="${ct}" data-id="${o.id}"${tip ? ` title="${escapeHtml(tip)}"` : ''}>${label}</button>`;
  const out = [];
  if (o.status === 'pending' && ['open', 'expired'].includes(c.state)) {
    out.push(b('decline', 'Decline'), b('accept', '<i class="fa-solid fa-check"></i> Accept', 'btn-accent', 'Tell them it’s a deal'));
  } else if (o.status === 'pending') {
    out.push(b('decline', 'Decline'));
  } else if (o.status === 'accepted') {
    out.push(`<button type="button" class="btn btn-icon" data-ct="mail" data-id="${o.id}" title="Copy an in-game mail to ${escapeHtml(o.seller)}"><i class="fa-regular fa-envelope"></i></button>`,
      b('cancel', 'Cancel deal', 'btn-outline-secondary', 'Call it off — they’re told'),
      b('received', '<i class="fa-solid fa-box-open"></i> Received', 'btn-accent', 'The trade happened — mark it done'));
  } else if (o.status === 'delivered' && !o.stocked) {
    out.push(b('stock', '<i class="fa-solid fa-cubes"></i> Add to stockpile', 'btn-accent', `Add ${fmtNum(o.got)} to My Stockpile`));
  }
  return out.join('');
}

function ctRateHtml(o) {
  if (o.my_rating !== null && o.my_rating !== undefined) {
    return `<span class="ct-rated" title="Your private rating of this trade">You rated it <i class="fa-solid ${o.my_rating > 0 ? 'fa-thumbs-up' : 'fa-thumbs-down'}"></i></span>`;
  }
  if (!o.can_rate) return '';
  return `<span class="ct-rate" title="Private — nobody sees ratings; enough bad ones only warn other traders">Rate this trade
    <button type="button" class="btn btn-icon ct-rate-btn" data-ct="rate" data-id="${o.id}" data-v="1" title="Went well"><i class="fa-regular fa-thumbs-up"></i></button>
    <button type="button" class="btn btn-icon ct-rate-btn" data-ct="rate" data-id="${o.id}" data-v="-1" title="Went badly"><i class="fa-regular fa-thumbs-down"></i></button></span>`;
}

function ctOfferStateHtml(o, asBuyer) {
  const [label, cls] = CT_OFFER_STATE[o.status] || [o.status, 'ct-st-off'];
  let sub = '';
  if (o.status === 'delivered') sub = `${fmtNum(o.got)} came in${asBuyer && o.stocked ? ' · in My Stockpile' : ''}`;
  else if (o.status === 'cancelled') sub = o.cancelled_by === 'buyer' ? 'by the buyer' : 'by the seller';
  else if (o.created_at) sub = fmtAgo(o.created_at);
  return `<span class="ct-state ${cls}">${label}</span>${sub ? `<span class="ct-res-sub">${escapeHtml(sub)}</span>` : ''}`;
}

function ctPriceCell(o, c) {
  if (!o.is_bid) return ctCr(o.cpu);
  const up = Number(o.cpu) > Number(c.cpu);
  return `${ctCr(o.cpu)}<span class="ct-res-sub ct-bid ${up ? 'is-up' : 'is-down'}" title="A bid — your price is ${ctCpu(c.cpu)} cr">bid ${up ? '▲' : '▼'} vs ${ctCpu(c.cpu)}</span>`;
}

function ctMineCardHtml(c) {
  let [label, cls] = CT_STATE[c.state] || [c.state, 'ct-st-off'];
  if (c.state === 'open' && c.kind === 'open' && safeInt(c.remaining) <= 0) [label, cls] = ['All agreed', 'ct-st-deal'];
  const offers = c.offer_list || [];
  const live = ['open', 'awarded'].includes(c.state) || (c.state === 'expired');
  const progress = c.kind === 'closed'
    ? `${fmtNum(c.amount)} from one seller`
    : `${fmtNum(c.delivered)} in · ${fmtNum(Math.max(0, safeInt(c.committed) - safeInt(c.delivered)))} agreed · ${fmtNum(c.remaining)} still wanted of ${fmtNum(c.amount)}`;
  const rows = offers.map((o) => {
    ctState.offerById[o.id] = { offer: o, contract: c, side: 'buyer' };
    return `<tr class="ct-offer-row is-${o.status}">
      <td class="ct-who col-name">${escapeHtml(o.seller)}${o.warn ? ` ${ctWarnIcon(o.seller)}` : ''}${o.note ? `<span class="ct-res-sub ct-note" title="${escapeHtml(o.note)}">“${escapeHtml(o.note)}”</span>` : ''}</td>
      <td class="col-num">${fmtNum(o.amount)}</td>
      <td class="col-num">${ctPriceCell(o, c)}</td>
      <td class="col-text">${ctOfferStateHtml(o, true)}${ctRateHtml(o)}</td>
      <td class="ct-actions">${ctOfferActions(o, c)}</td>
    </tr>`;
  }).join('');
  const editable = c.state === 'open';
  return `<div class="ct-card${live ? '' : ' is-done'}">
    <div class="ct-card-head">
      ${ctKindChip(c.kind)}
      <span class="ct-card-title">${ctResHtml(c.resource)}</span>
      <span class="ct-card-terms"><b>${ctCr(c.cpu)}</b> each<span class="ct-res-sub">${progress}</span></span>
      <span class="ct-card-dl">${ctDeadlineHtml(c)}</span>
      <span class="ct-state ${cls}">${label}</span>
      <span class="ct-card-actions">${ctDropBtn(c)}
        ${['open', 'awarded'].includes(c.state) ? `<button type="button" class="btn btn-sm btn-outline-secondary" data-ct="close" data-id="${c.id}" title="Stop taking offers — waiting offers are declined">Close</button>` : ''}
        ${editable ? `<button type="button" class="btn btn-sm btn-outline-secondary" data-ct="edit" data-id="${c.id}">Edit</button>` : ''}</span>
    </div>
    ${offers.length ? `<table class="data-grid ct-grid ct-offer-grid"><thead><tr><th class="col-name">Seller</th><th class="col-num">Amount</th><th class="col-num">Price</th><th class="col-text">Status</th><th></th></tr></thead><tbody>${rows}</tbody></table>`
      : `<div class="empty-state is-compact">${c.state === 'open' ? 'No offers yet — sellers see it on the board and on the resource’s Contracts tab.' : 'No offers.'}</div>`}
  </div>`;
}

function ctRenderMine() {
  const list = ct$('#ct-mine-list');
  if (!list) return;
  const empty = ct$('#ct-mine-empty');
  if (!ctSignedIn()) { list.innerHTML = ''; empty.innerHTML = ctSignInHtml('post contracts'); empty.hidden = false; return; }
  const d = ctState.mine;
  if (!d) return;
  ctRemember(d.contracts);
  list.innerHTML = d.contracts.map(ctMineCardHtml).join('');
  empty.innerHTML = 'No contracts yet — <b>New contract</b> asks sellers for a resource you need.';
  empty.hidden = d.contracts.length > 0;
  const waiting = d.contracts.reduce((n, c) => n + (c.offer_list || []).filter((o) => o.status === 'pending' && ['open', 'expired'].includes(c.state)).length, 0);
  const cnt = ct$('#ct-n-mine');
  if (cnt) { cnt.textContent = waiting; cnt.hidden = !waiting; cnt.title = `${waiting} offer${waiting === 1 ? '' : 's'} waiting on you`; }
}

// ---- my offers (as seller) -------------------------------------------------------
function ctSellerActions(o) {
  const b = (ct, label, cls = 'btn-outline-secondary', tip = '') => `<button type="button" class="btn btn-sm ${cls}" data-ct="${ct}" data-id="${o.id}"${tip ? ` title="${escapeHtml(tip)}"` : ''}>${label}</button>`;
  const c = o.contract;
  if (o.status === 'pending') {
    return b('withdraw', 'Withdraw') + (c.state === 'open' ? b('offer', 'Change', 'btn-outline-secondary', 'Change your amount or price').replace(`data-id="${o.id}"`, `data-id="${c.id}"`) : '');
  }
  if (o.status === 'accepted') {
    return `<button type="button" class="btn btn-icon" data-ct="mail" data-id="${o.id}" title="Copy an in-game mail to ${escapeHtml(c.buyer)}"><i class="fa-regular fa-envelope"></i></button>`
      + b('cancel', 'Cancel deal', 'btn-outline-secondary', 'Call it off — they’re told');
  }
  return '';
}

function ctRenderOffers() {
  const body = ct$('#ct-offers-body');
  if (!body) return;
  const empty = ct$('#ct-offers-empty');
  if (!ctSignedIn()) { body.innerHTML = ''; empty.innerHTML = ctSignInHtml('offer on contracts'); empty.hidden = false; return; }
  const d = ctState.mine;
  if (!d) return;
  const list = d.offers || [];
  body.innerHTML = list.map((o) => {
    const c = o.contract;
    ctState.byId[c.id] = c;
    ctState.offerById[o.id] = { offer: o, contract: c, side: 'seller' };
    return `<tr class="ct-offer-row is-${o.status}">
      <td class="ct-kind-cell">${ctKindChip(c.kind)}</td>
      <td class="col-name ct-res">${ctResHtml(c.resource)}<span class="ct-phone-sub">${escapeHtml(c.buyer)}</span></td>
      <td class="ct-who ct-hide-phone">${escapeHtml(c.buyer)}${c.warn ? ` ${ctWarnIcon(c.buyer)}` : ''}${ctDropBtn(c)}</td>
      <td class="col-num">${fmtNum(o.status === 'delivered' ? o.got : o.amount)}</td>
      <td class="col-num">${ctPriceCell(o, c)}</td>
      <td class="col-text">${ctOfferStateHtml(o)}${ctRateHtml(o)}</td>
      <td class="ct-actions">${ctSellerActions(o)}</td>
    </tr>`;
  }).join('');
  empty.innerHTML = 'No offers yet — <b>Offer</b> on a contract on the Board, or on a resource’s Contracts tab.';
  empty.hidden = list.length > 0;
  const deals = list.filter((o) => o.status === 'accepted').length;
  const cnt = ct$('#ct-n-offers');
  if (cnt) { cnt.textContent = deals; cnt.hidden = !deals; cnt.title = `${deals} deal${deals === 1 ? '' : 's'} to trade in game`; }
}

async function ctLoadMine(quiet = false) {
  if (!ctSignedIn()) { ctRenderMine(); ctRenderOffers(); return null; }
  let res;
  try { res = await apiFetch('GET', 'api/contracts.php', { params: { action: 'mine' } }); } catch (e) { res = { ok: false, error: String(e) }; }
  if (!res.ok || !res.data) { if (!quiet) toast(`Contracts: ${res.error || 'couldn’t load yours'}`, false); return null; }
  ctState.mine = res.data;
  ctState.charName = res.data.profile.char_name || ctState.charName;
  ctState.offerById = {};
  ctRenderMine();
  ctRenderOffers();
  ctPaintUnseen(safeInt(res.data.unseen));
  return res.data;
}

// ---- activity (notifications) ------------------------------------------------------
function ctRenderActivity() {
  const list = ct$('#ct-act-list');
  if (!list) return;
  const empty = ct$('#ct-act-empty');
  if (!ctSignedIn()) { list.innerHTML = ''; empty.innerHTML = ctSignInHtml('see your contract activity'); empty.hidden = false; return; }
  const ev = ctState.events || [];
  list.innerHTML = ev.map((e) => `<div class="ct-act${e.seen ? '' : ' is-new'}">
      <i class="fa-solid ${CT_EVENT_ICON[e.kind] || 'fa-circle-info'} ct-act-ico ct-act-${escapeHtml(e.kind)}"></i>
      <span class="ct-act-text">${escapeHtml(e.text)}</span>
      <span class="ct-act-when">${fmtAgoTip(e.created_at)}</span></div>`).join('');
  empty.hidden = ev.length > 0;
}

function ctPaintUnseen(n) {
  ctState.unseen = n;
  const tab = ct$('#ct-n-activity');
  if (tab) { tab.textContent = n; tab.hidden = !n; }
  const pill = ct$('#nav-contracts-pill');
  if (pill) { pill.textContent = n; pill.hidden = !(n > 0); pill.title = `${n} new on Contracts`; }
}

async function ctLoadEvents(markSeen) {
  if (!ctSignedIn()) { ctRenderActivity(); return; }
  let res;
  try { res = await apiFetch('GET', 'api/contracts.php', { params: { action: 'events' } }); } catch (e) { res = { ok: false }; }
  if (!res.ok || !res.data) return;
  ctState.events = res.data.events || [];
  ctRenderActivity();
  ctPaintUnseen(safeInt(res.data.unseen));
  if (markSeen && ctState.unseen) {
    apiFetch('POST', 'api/contracts.php', { data: { action: 'seen' } }).catch(() => {});
    ctPaintUnseen(0);
  }
}

// the app: new notifications since the last look → native notice + bell inbox + sidebar count
async function ctSweep() {
  if (Date.now() - ctState.sweptAt < CT_SWEEP_MS - 5000) return;
  ctState.sweptAt = Date.now();
  // where this account's notices got to on this device (the Activity tab doesn't move it)
  const meKey = 'ct_last_event_who';
  let KEY = `ct_last_event_${localStorage.getItem(meKey) || ''}`;
  let res;
  try { res = await apiFetch('GET', 'api/contracts.php', { params: { action: 'events', after: safeInt(localStorage.getItem(KEY)) } }); } catch (_) { return; }
  if (!res.ok || !res.data) return;
  if (res.data.me && `ct_last_event_${res.data.me}` !== KEY) {
    // first sweep for this account here (or after switching accounts): read its own marker, fetch from there
    try { localStorage.setItem(meKey, res.data.me); } catch (_) { /* private storage */ }
    KEY = `ct_last_event_${res.data.me}`;
    if (localStorage.getItem(KEY) !== null) {
      try { res = await apiFetch('GET', 'api/contracts.php', { params: { action: 'events', after: safeInt(localStorage.getItem(KEY)) } }); } catch (_) { return; }
      if (!res.ok || !res.data) return;
    }
  }
  const raw = localStorage.getItem(KEY);   // null = this account's first look on this device: no notices for old news
  const stored = safeInt(raw);
  const fresh = (res.data.events || []).filter((e) => e.id > stored && !e.seen);
  if (raw !== null && fresh.length && typeof appLocalAlert === 'function') {
    fresh.slice(0, 3).reverse().forEach((e) => appLocalAlert('Contracts', e.text, { page: 'contracts', label: 'Open Contracts' }));
    if (fresh.length > 3) appLocalAlert('Contracts', `${fresh.length - 3} more updates on your contracts`, { page: 'contracts', label: 'Open Contracts' });
  }
  const last = Math.max(stored, safeInt(res.data.last_id));
  try { localStorage.setItem(KEY, String(last)); } catch (_) { /* private storage */ }
  ctPaintUnseen(safeInt(res.data.unseen));
  // the page is open: show what just came in
  if (fresh.length && typeof loadedPages !== 'undefined' && loadedPages.has('contracts')) { ctLoadMine(true); if (ctState.tab === 'activity') ctLoadEvents(true); }
}

// ---- tabs + page ---------------------------------------------------------------------
function ctShowTab(tab) {
  ctState.tab = tab;
  document.querySelectorAll('.ct-tabs .scd-tab').forEach((t) => t.classList.toggle('active', t.dataset.cttab === tab));
  ['board', 'mine', 'offers', 'activity'].forEach((k) => { const p = ct$(`#ct-pane-${k}`); if (p) p.hidden = k !== tab; });
  document.querySelectorAll('.ct-board-only').forEach((el) => { el.hidden = tab !== 'board'; });
  if (tab === 'mine' || tab === 'offers') ctLoadMine();
  if (tab === 'activity') ctLoadEvents(true);
}

function loadContractsPage() {
  ctLoadBoard();
  if (ctState.boot.share) return;
  ctLoadMine(true);
  ctLoadEvents(ctState.tab === 'activity');
}

// ---- a resource's Contracts tab ----------------------------------------------------------
async function ctResourceList(rid, force = false) {
  const hit = ctState.resCache[rid];
  if (hit && !force && Date.now() - hit.at < 60 * 1000) return hit.list;
  let res;
  try { res = await apiFetch('GET', 'api/contracts.php', { params: { resource_id: rid }, noRedirect: true }); } catch (_) { return hit ? hit.list : []; }
  const list = res.ok && res.data && Array.isArray(res.data.contracts) ? res.data.contracts : [];
  if (res.ok && res.data && res.data.me) ctState.charName = res.data.me.char_name || ctState.charName;
  ctRemember(list);
  ctState.resCache[rid] = { at: Date.now(), list };
  // hosts (the resource page's tab label) follow the count
  try { document.dispatchEvent(new CustomEvent('ct:rescount', { detail: { rid: safeInt(rid), n: list.length } })); } catch (_) { /* old webview */ }
  return list;
}
// how many contracts are taking offers for a spawn (cached briefly) — the tab label
async function ctResourceCount(rid) { return (await ctResourceList(rid)).length; }
// the tab shows on a spawn that's in, or one with contracts still taking offers
function ctResourceTabWanted(res, count) { return !!res && (String(res.status) === '1' || safeInt(count) > 0); }

async function ctMountResource(host, res, force = false) {
  if (!host || !res) return;
  ctState.resHost = host; ctState.resRes = res;
  host.innerHTML = '<div class="grid-loading ct-inline-loading"><span class="spinner"></span> Loading…</div>';
  const list = await ctResourceList(res.id, force);
  if (ctState.resRes !== res) return;
  const live = String(res.status) === '1';
  host.innerHTML = `<div class="ct-toolbar">
      <span class="ct-toolbar-text">${list.length ? `${fmtNum(list.length)} contract${list.length === 1 ? ' wants' : 's want'} ${escapeHtml(res.name)}.` : ''}
        Open contracts take any amount at the price; closed ones want one seller for the lot.</span>
      <button type="button" class="btn btn-sm btn-accent" data-ct="new-res" title="Ask sellers for this spawn at your price"><i class="fa-solid fa-file-contract"></i> New contract</button>
    </div>
    ${list.length ? `<div class="table-wrap ct-wrap ct-res-wrap"><table class="data-grid ct-grid"><thead><tr><th class="ct-kind-th"></th><th class="col-text ct-hide-phone">Note</th>
      <th class="col-num">Wanted</th><th class="col-num">Price</th><th class="col-text ct-hide-phone">Deadline</th><th class="ct-hide-phone">Buyer</th><th></th></tr></thead>
      <tbody>${list.map((c) => ctBoardRowHtml(c, false)).join('')}</tbody></table></div>`
    : `<div class="empty-state is-compact">No contracts for ${escapeHtml(res.name)} yet — <b>New contract</b> asks sellers for it at your price${live ? '' : ' (it has despawned, so the deadline counts from today)'}.</div>`}`;
}
function ctRefreshResource() {
  if (ctState.resHost && ctState.resRes && !ctState.resHost.hidden) ctMountResource(ctState.resHost, ctState.resRes, true);
}

// ---- dialogs ---------------------------------------------------------------------------
function ctEnsureDialogs() {
  if (ct$('#ct-new-modal')) return;
  const wrap = document.createElement('div');
  wrap.innerHTML = `
  <div id="ct-new-modal" class="key-gate" hidden>
    <div class="key-gate-card ct-dlg" role="dialog" aria-modal="true" aria-labelledby="ct-new-title">
      <h2 id="ct-new-title">New contract</h2>
      <p class="ct-dlg-sub">Sellers see it on the Contracts board and on the resource’s page. You’re told about every offer.</p>
      <div class="ct-form">
        <label class="ct-label" for="ct-f-res">Resource</label>
        <div class="ct-res-pick"><input id="ct-f-res" type="text" class="form-control filter-input" placeholder="Search spawns in now…" autocomplete="off" spellcheck="false">
          <div id="ct-f-reslist" class="ct-reslist" hidden></div></div>
        <span class="ct-label">Kind</span>
        <div class="ct-seg" role="radiogroup">
          <label class="ct-seg-opt"><input type="radio" name="ct-f-kind" value="open" checked> <span><b>Open</b> — any amount from anyone</span></label>
          <label class="ct-seg-opt"><input type="radio" name="ct-f-kind" value="closed"> <span><b>Closed</b> — one seller fills it all</span></label>
        </div>
        <label class="ct-label" for="ct-f-cpu">Price per unit</label>
        <div><input id="ct-f-cpu" type="text" inputmode="decimal" class="form-control filter-input ct-num" placeholder="e.g. 12" autocomplete="off"> <span class="ct-hint">cr</span></div>
        <label class="ct-label" for="ct-f-amount">Amount</label>
        <div><input id="ct-f-amount" type="text" inputmode="decimal" class="form-control filter-input ct-num" placeholder="e.g. 50k" autocomplete="off"> <span id="ct-f-total" class="ct-hint"></span></div>
        <label class="ct-label" for="ct-f-days">Deadline</label>
        <div><input id="ct-f-days" type="number" min="0" max="30" class="form-control filter-input ct-num ct-days" value="7"> <span class="ct-hint">days after the spawn leaves</span></div>
        <label class="ct-label" for="ct-f-drop">Drop-off</label>
        <div><input id="ct-f-drop" type="text" maxlength="200" class="form-control filter-input ct-wide" placeholder="optional — a vendor waypoint, e.g. /wp naboo 1234 -567 My vendor" autocomplete="off" spellcheck="false"></div>
        <label class="ct-label" for="ct-f-char">Character</label>
        <div><input id="ct-f-char" type="text" maxlength="40" list="ct-chars" class="form-control filter-input ct-wide" placeholder="who sellers should mail" autocomplete="off" spellcheck="false"></div>
        <label class="ct-label" for="ct-f-note">Note</label>
        <div><input id="ct-f-note" type="text" maxlength="255" class="form-control filter-input ct-wide" placeholder="optional" autocomplete="off"></div>
      </div>
      <div class="stk-note-actions">
        <button type="button" id="ct-new-cancel" class="btn btn-sm btn-outline-secondary">Cancel</button>
        <button type="button" id="ct-new-save" class="btn btn-sm btn-accent"><i class="fa-solid fa-file-contract"></i> Post contract</button>
      </div>
    </div>
  </div>
  <div id="ct-offer-modal" class="key-gate" hidden>
    <div class="key-gate-card ct-dlg" role="dialog" aria-modal="true" aria-labelledby="ct-offer-title">
      <h2 id="ct-offer-title">Offer</h2>
      <p id="ct-offer-sub" class="ct-dlg-sub"></p>
      <div id="ct-offer-warn" class="ct-warn-box" hidden><i class="fa-solid fa-triangle-exclamation"></i> <span></span></div>
      <div class="ct-form">
        <label class="ct-label" for="ct-o-amount">Amount</label>
        <div><input id="ct-o-amount" type="text" inputmode="decimal" class="form-control filter-input ct-num" autocomplete="off"> <span id="ct-o-amount-hint" class="ct-hint"></span></div>
        <span class="ct-label">Price</span>
        <div class="ct-seg ct-seg-col" role="radiogroup">
          <label class="ct-seg-opt"><input type="radio" name="ct-o-price" value="theirs" checked> <span id="ct-o-theirs">At their price</span></label>
          <label class="ct-seg-opt"><input type="radio" name="ct-o-price" value="bid"> <span>Bid my own: <input id="ct-o-cpu" type="text" inputmode="decimal" class="form-control filter-input ct-num ct-inline" autocomplete="off"> cr each</span></label>
        </div>
        <label class="ct-label" for="ct-o-char">Character</label>
        <div><input id="ct-o-char" type="text" maxlength="40" list="ct-chars" class="form-control filter-input ct-wide" placeholder="who the buyer should mail" autocomplete="off" spellcheck="false"></div>
        <label class="ct-label" for="ct-o-note">Note</label>
        <div><input id="ct-o-note" type="text" maxlength="255" class="form-control filter-input ct-wide" placeholder="optional — e.g. when you can deliver" autocomplete="off"></div>
      </div>
      <div class="stk-note-actions">
        <button type="button" id="ct-offer-cancel" class="btn btn-sm btn-outline-secondary">Cancel</button>
        <button type="button" id="ct-offer-save" class="btn btn-sm btn-accent"><i class="fa-solid fa-paper-plane"></i> Send offer</button>
      </div>
    </div>
  </div>
  <div id="ct-recv-modal" class="key-gate" hidden>
    <div class="key-gate-card ct-dlg ct-dlg-sm" role="dialog" aria-modal="true" aria-labelledby="ct-recv-title">
      <h2 id="ct-recv-title">Mark received</h2>
      <p id="ct-recv-sub" class="ct-dlg-sub"></p>
      <div class="ct-form">
        <label class="ct-label" for="ct-r-got">Units that came in</label>
        <div><input id="ct-r-got" type="text" inputmode="decimal" class="form-control filter-input ct-num" autocomplete="off"></div>
      </div>
      <label class="ct-check"><input type="checkbox" id="ct-r-stock" checked> <span id="ct-r-stock-label">Add them to My Stockpile</span></label>
      <div class="stk-note-actions">
        <button type="button" id="ct-recv-cancel" class="btn btn-sm btn-outline-secondary">Cancel</button>
        <button type="button" id="ct-recv-save" class="btn btn-sm btn-accent"><i class="fa-solid fa-box-open"></i> Mark received</button>
      </div>
    </div>
  </div>
  <datalist id="ct-chars"></datalist>`;
  while (wrap.firstElementChild) document.body.appendChild(wrap.firstElementChild);

  const close = (id) => () => { ct$(id).hidden = true; };
  ct$('#ct-new-cancel').addEventListener('click', close('#ct-new-modal'));
  ct$('#ct-offer-cancel').addEventListener('click', close('#ct-offer-modal'));
  ct$('#ct-recv-cancel').addEventListener('click', close('#ct-recv-modal'));
  bindBackdropClose(ct$('#ct-new-modal'), close('#ct-new-modal'));
  bindBackdropClose(ct$('#ct-offer-modal'), close('#ct-offer-modal'));
  bindBackdropClose(ct$('#ct-recv-modal'), close('#ct-recv-modal'));
  ct$('#ct-new-save').addEventListener('click', ctSaveContract);
  ct$('#ct-offer-save').addEventListener('click', ctSendOffer);
  ct$('#ct-recv-save').addEventListener('click', ctSaveReceived);
  ['#ct-f-cpu', '#ct-f-amount'].forEach((s) => ct$(s).addEventListener('input', ctPaintTotal));
  ['focus', 'input'].forEach((ev) => ct$('#ct-o-cpu').addEventListener(ev, () => { document.querySelector('input[name="ct-o-price"][value="bid"]').checked = true; }));
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    ['#ct-new-modal', '#ct-offer-modal', '#ct-recv-modal'].forEach((id) => { const m = ct$(id); if (m && !m.hidden) m.hidden = true; });
  });
  ctWireResPicker();
}

function ctFillChars() {
  const chars = (ctState.mine && ctState.mine.characters) || [];
  ct$('#ct-chars').innerHTML = chars.map((c) => `<option value="${escapeHtml(c)}"></option>`).join('');
}

function ctPaintTotal() {
  const cpu = parseAmount(ct$('#ct-f-cpu').value || '0'), amt = parseAmount(ct$('#ct-f-amount').value || '0');
  ct$('#ct-f-total').textContent = cpu > 0 && amt > 0 ? `${fmtNum(Math.round(cpu * amt))} cr in all` : '';
}

// resource typeahead: spawns in now, by name or class
function ctWireResPicker() {
  const inp = ct$('#ct-f-res'), list = ct$('#ct-f-reslist');
  let t = null, seq = 0;
  inp.addEventListener('input', () => {
    delete inp.dataset.rid;
    clearTimeout(t);
    const q = inp.value.trim();
    if (q.length < 2) { list.hidden = true; return; }
    t = setTimeout(async () => {
      const my = ++seq;
      let res;
      try { res = await apiFetch('GET', 'api/resources.php', { params: { search: q, status: 'active', perpage: 8, sort: 'value_rating', order: 'DESC' }, noRedirect: true }); } catch (_) { return; }
      if (my !== seq) return;
      const rows = (res.ok && res.data && res.data.results) || [];
      list.innerHTML = rows.length ? rows.map((r) => `<div class="ct-res-opt" data-rid="${safeInt(r.id)}" data-name="${escapeHtml(r.name)}">
          <b>${escapeHtml(r.name)}</b> <span class="ct-res-sub">${escapeHtml(r.type_name || '')}</span></div>`).join('')
        : '<div class="ct-res-none">No spawn in now by that name — open a despawned one’s page to post for it.</div>';
      list.hidden = false;
    }, 250);
  });
  list.addEventListener('mousedown', (e) => {
    const opt = e.target.closest('.ct-res-opt');
    if (!opt) return;
    e.preventDefault();
    inp.value = opt.dataset.name;
    inp.dataset.rid = opt.dataset.rid;
    list.hidden = true;
    ct$('#ct-f-cpu').focus();
  });
  inp.addEventListener('blur', () => setTimeout(() => { list.hidden = true; }, 150));
}

// create (opts.resource = {id, name}) or edit (opts.contract)
async function ctOpenCreate(opts = {}) {
  if (ctNeedSignIn()) return;
  ctEnsureDialogs();
  if (!ctState.mine) await ctLoadMine(true);
  ctFillChars();
  const c = opts.contract || null;
  const res = c ? c.resource : (opts.resource || null);
  ctState.edit = { id: c ? c.id : 0, resource: res };
  ct$('#ct-new-title').textContent = c ? `Change contract — ${res.name}` : (res ? `New contract — ${res.name}` : 'New contract');
  const inp = ct$('#ct-f-res');
  inp.value = res ? res.name : '';
  inp.disabled = !!res;
  if (res) inp.dataset.rid = res.id; else delete inp.dataset.rid;
  document.querySelectorAll('input[name="ct-f-kind"]').forEach((r) => { r.checked = r.value === (c ? c.kind : 'open'); r.disabled = !!c; });
  ct$('#ct-f-cpu').value = c ? String(c.cpu) : '';
  ct$('#ct-f-amount').value = c ? String(c.amount) : '';
  ct$('#ct-f-days').value = c ? String(c.days_after) : '7';
  ct$('#ct-f-drop').value = c ? c.dropoff : '';
  ct$('#ct-f-char').value = c ? c.buyer : (ctState.charName || '');
  ct$('#ct-f-note').value = c ? c.note : '';
  ct$('#ct-new-save').innerHTML = c ? '<i class="fa-solid fa-check"></i> Save' : '<i class="fa-solid fa-file-contract"></i> Post contract';
  ctPaintTotal();
  ct$('#ct-new-modal').hidden = false;
  (res ? ct$('#ct-f-cpu') : inp).focus();
}

async function ctSaveContract() {
  const e = ctState.edit;
  if (!e) return;
  const rid = safeInt(ct$('#ct-f-res').dataset.rid);
  if (!e.id && !rid) { toast('Pick the resource from the list', false); ct$('#ct-f-res').focus(); return; }
  const cpu = parseAmount(ct$('#ct-f-cpu').value || '');
  const amount = parseAmount(ct$('#ct-f-amount').value || '');
  if (!(cpu > 0)) { toast('Set the price you’ll pay per unit', false); ct$('#ct-f-cpu').focus(); return; }
  if (!(amount > 0)) { toast('Set how many units you want — 5000, 5k or 1.5m', false); ct$('#ct-f-amount').focus(); return; }
  const character = ct$('#ct-f-char').value.trim();
  if (!character) { toast('Which character should sellers mail?', false); ct$('#ct-f-char').focus(); return; }
  const data = { action: e.id ? 'update' : 'create', cpu, amount: Math.round(amount),
    days_after: Math.max(0, Math.min(30, safeInt(ct$('#ct-f-days').value))), dropoff: ct$('#ct-f-drop').value.trim(),
    note: ct$('#ct-f-note').value.trim(), character };
  if (e.id) data.id = e.id;
  else { data.resource_id = rid; data.kind = (document.querySelector('input[name="ct-f-kind"]:checked') || {}).value || 'open'; }
  const btn = ct$('#ct-new-save');
  btn.disabled = true;
  let res;
  try { res = await apiFetch('POST', 'api/contracts.php', { data }); } catch (err) { res = { ok: false, error: String(err) }; }
  btn.disabled = false;
  if (!res.ok || !res.data) { toast(res.error || 'Couldn’t save that contract', false); return; }
  ct$('#ct-new-modal').hidden = true;
  ctState.edit = null;
  ctState.charName = character;
  const name = (res.data.contract && res.data.contract.resource.name) || 'Contract';
  toast(e.id ? `${name} contract saved` : `Contract posted — sellers can offer on ${name} now`);
  ctAfterChange(rid || (res.data.contract && res.data.contract.resource.id));
}

function ctOpenOffer(c) {
  if (ctNeedSignIn()) return;
  ctEnsureDialogs();
  ctState.offerFor = c;
  const mine = c.my_offer && c.my_offer.status === 'pending' ? c.my_offer : null;
  const open = c.kind === 'open';
  ct$('#ct-offer-title').textContent = `${mine ? 'Change your offer' : 'Offer'} — ${c.resource.name}`;
  ct$('#ct-offer-sub').innerHTML = `${escapeHtml(c.buyer)} wants ${open ? `up to ${fmtNum(c.remaining)}` : `${fmtNum(c.amount)} from one seller`}
    at ${ctCpu(c.cpu)} cr each · ${ctDeadlineHtml(c)}${c.note ? `<br>“${escapeHtml(c.note)}”` : ''}`;
  const warn = ct$('#ct-offer-warn');
  warn.hidden = !c.warn;
  warn.querySelector('span').textContent = `Heads-up: several traders reported a bad experience with ${c.buyer}. Ratings are private, so there’s nothing more to see — trade carefully.`;
  const amt = ct$('#ct-o-amount');
  amt.value = mine ? String(mine.amount) : String(open ? c.remaining : c.amount);
  amt.disabled = !open;
  ct$('#ct-o-amount-hint').textContent = open ? `of ${fmtNum(c.remaining)} still wanted` : 'a closed contract takes the whole lot';
  ct$('#ct-o-theirs').textContent = `At their price: ${ctCpu(c.cpu)} cr each`;
  const bid = mine && Math.abs(Number(mine.cpu) - Number(c.cpu)) >= 0.005;
  document.querySelector(`input[name="ct-o-price"][value="${bid ? 'bid' : 'theirs'}"]`).checked = true;
  ct$('#ct-o-cpu').value = bid ? String(mine.cpu) : '';
  ct$('#ct-o-char').value = ctState.charName || '';
  ct$('#ct-o-note').value = '';
  ct$('#ct-offer-save').innerHTML = `<i class="fa-solid fa-paper-plane"></i> ${mine ? 'Update offer' : 'Send offer'}`;
  if (!ctState.mine && ctSignedIn()) ctLoadMine(true).then(() => { ctFillChars(); if (!ct$('#ct-o-char').value) ct$('#ct-o-char').value = ctState.charName || ''; });
  else ctFillChars();
  ct$('#ct-offer-modal').hidden = false;
  (open ? amt : ct$('#ct-o-char')).focus();
}

async function ctSendOffer() {
  const c = ctState.offerFor;
  if (!c) return;
  const data = { action: 'offer', contract_id: c.id, character: ct$('#ct-o-char').value.trim(), note: ct$('#ct-o-note').value.trim() };
  if (!data.character) { toast('Which character should the buyer mail?', false); ct$('#ct-o-char').focus(); return; }
  if (c.kind === 'open') {
    const amt = parseAmount(ct$('#ct-o-amount').value || '');
    if (!(amt > 0)) { toast('How many can you sell? 5000, 5k or 1.5m', false); return; }
    data.amount = Math.round(amt);
  }
  if ((document.querySelector('input[name="ct-o-price"]:checked') || {}).value === 'bid') {
    const cpu = parseAmount(ct$('#ct-o-cpu').value || '');
    if (!(cpu > 0)) { toast('Set your price per unit', false); ct$('#ct-o-cpu').focus(); return; }
    data.cpu = cpu;
  }
  const btn = ct$('#ct-offer-save');
  btn.disabled = true;
  let res;
  try { res = await apiFetch('POST', 'api/contracts.php', { data }); } catch (err) { res = { ok: false, error: String(err) }; }
  btn.disabled = false;
  if (!res.ok || !res.data) { toast(res.error || 'Couldn’t send that offer', false); return; }
  ct$('#ct-offer-modal').hidden = true;
  ctState.offerFor = null;
  ctState.charName = data.character;
  toast(`Offer sent — ${c.buyer} is told now, and you’ll hear back here`);
  ctAfterChange(c.resource.id);
}

function ctOpenReceived(o, c) {
  ctEnsureDialogs();
  ctState.recv = { offer: o, contract: c };
  ct$('#ct-recv-sub').textContent = `${o.seller} — ${fmtNum(o.amount)} ${c.resource.name} at ${ctCpu(o.cpu)} cr each (${fmtNum(Math.round(o.amount * o.cpu))} cr). Mark it once the trade is done in game.`;
  ct$('#ct-r-got').value = String(o.amount);
  ct$('#ct-r-stock').checked = true;
  ct$('#ct-recv-modal').hidden = false;
  ct$('#ct-r-got').focus();
}

async function ctSaveReceived() {
  const r = ctState.recv;
  if (!r) return;
  const got = parseAmount(ct$('#ct-r-got').value || '');
  if (!(got > 0)) { toast('How many units came in?', false); return; }
  const stock = ct$('#ct-r-stock').checked;
  const res = await ctPost({ action: 'received', offer_id: r.offer.id, got: Math.round(got), stock: stock ? 1 : 0 });
  if (!res) return;
  ct$('#ct-recv-modal').hidden = true;
  ctState.recv = null;
  ctAfterStock(res.stockpile, res.got, r.contract.resource);
  toast(res.stockpile ? `Received — ${fmtNum(res.got)} ${r.contract.resource.name} added to My Stockpile. Rate the trade when you’re ready.`
    : `Marked received — rate the trade when you’re ready`);
  ctAfterChange(r.contract.resource.id);
}

// the app: keep My Stockpile and its ✓ marks in step after adding units
function ctAfterStock(stockpile, got, resource) {
  if (!stockpile) return;
  try {
    if (typeof stkState !== 'undefined' && stkState.resourceIds) stkState.resourceIds.add(String(resource.id));
    if (typeof wishState !== 'undefined' && wishState.resourceIds && stockpile.status === 'promoted') wishState.resourceIds.delete(String(resource.id));
    if (typeof refreshAddIcons === 'function') refreshAddIcons();
    if (typeof loadedPages !== 'undefined' && loadedPages.has('stockpile') && typeof syncStockpile === 'function') syncStockpile();
  } catch (_) { /* website: nothing to sync */ }
}

async function ctPost(data) {
  let res;
  try { res = await apiFetch('POST', 'api/contracts.php', { data }); } catch (err) { res = { ok: false, error: String(err) }; }
  if (!res.ok || !res.data) { toast(res.error || 'Couldn’t do that', false); return null; }
  return res.data;
}

// after any change: reload what's on screen
function ctAfterChange(rid) {
  if (rid) delete ctState.resCache[rid];
  if (ct$('#ct-root')) { ctLoadBoard(); ctLoadMine(true); }
  ctRefreshResource();
}

// in-game mails, ready to paste
function ctMailText(o, c, side) {
  const amt = `${fmtNum(o.amount)} ${c.resource.name}`;
  const total = fmtNum(Math.round(o.amount * o.cpu));
  const drop = c.dropoff ? `\nDrop-off: ${c.dropoff}` : '';
  if (side === 'buyer') {
    return `To: ${o.seller}\nSubject: Contract — ${c.resource.name}\n\nHi ${o.seller},\n\nI accepted your offer on SWG Tracker: ${amt} at ${ctCpu(o.cpu)} cr each (${total} cr).${drop}\nLet me know when you're on and we'll make the trade.\n\nThanks!\n${c.buyer}`;
  }
  return `To: ${c.buyer}\nSubject: Contract — ${c.resource.name}\n\nHi ${c.buyer},\n\nYou accepted my offer on SWG Tracker: ${amt} at ${ctCpu(o.cpu)} cr each (${total} cr).${drop}\nLet me know when you're on and I'll bring it over.\n\nThanks!\n${o.seller}`;
}

// ---- clicks (every host) -------------------------------------------------------------
async function ctOnClick(e) {
  const el = e.target.closest('[data-ct]');
  if (!el) return;
  const act = el.dataset.ct;
  const id = safeInt(el.dataset.id);
  if (act === 'res') { if (typeof openResourcePage === 'function') openResourcePage(el.dataset.name); return; }
  if (act === 'drop') {
    const c = ctState.byId[id];
    if (c) copyTextToClipboard(c.dropoff, 'Drop-off waypoint copied — paste it in game');
    return;
  }
  if (act === 'offer') { const c = ctState.byId[id]; if (c) ctOpenOffer(c); return; }
  if (act === 'new-res') { if (ctState.resRes) ctOpenCreate({ resource: { id: safeInt(ctState.resRes.id), name: ctState.resRes.name } }); return; }
  if (act === 'edit') { const c = ctState.byId[id]; if (c) ctOpenCreate({ contract: c }); return; }
  if (act === 'close') {
    const c = ctState.byId[id];
    if (!c) return;
    const ok = await confirmDialog({ title: `Close the ${c.resource.name} contract?`, message: 'It stops taking offers and any waiting offers are declined. Deals you already agreed stay open.', confirmLabel: 'Close contract', icon: 'fa-lock' });
    if (!ok) return;
    if (await ctPost({ action: 'close', id })) { toast('Contract closed'); ctAfterChange(c.resource.id); }
    return;
  }
  const ref = ctState.offerById[id];
  if (!ref) return;
  const { offer: o, contract: c, side } = ref;
  if (act === 'mail') { copyTextToClipboard(ctMailText(o, c, side), `Mail to ${side === 'buyer' ? o.seller : c.buyer} copied — paste it into a new in-game mail`); return; }
  if (act === 'accept') {
    if (o.warn) {
      const ok = await confirmDialog({ title: `Accept ${o.seller}’s offer?`, message: `Heads-up: several traders reported a bad experience with ${o.seller}. Ratings are private, so there’s nothing more to see — trade carefully.`, confirmLabel: 'Accept anyway', icon: 'fa-check' });
      if (!ok) return;
    }
    if (await ctPost({ action: 'decide', offer_id: id, accept: 1 })) {
      toast(`Deal — ${o.seller} is told. Trade in game, then mark it received.`);
      ctAfterChange(c.resource.id);
    }
    return;
  }
  if (act === 'decline') { if (await ctPost({ action: 'decide', offer_id: id, accept: 0 })) { toast(`Declined — ${o.seller} is told`); ctAfterChange(c.resource.id); } return; }
  if (act === 'withdraw') { if (await ctPost({ action: 'withdraw', offer_id: id })) { toast('Offer withdrawn'); ctAfterChange(c.resource.id); } return; }
  if (act === 'cancel') {
    const other = side === 'buyer' ? o.seller : c.buyer;
    const ok = await confirmDialog({ title: 'Cancel this deal?', message: `${other} is told it’s off. Either of you can rate how it went.`, confirmLabel: 'Cancel deal', cancelLabel: 'Keep it', icon: 'fa-ban' });
    if (!ok) return;
    if (await ctPost({ action: 'cancel', offer_id: id })) { toast(`Deal cancelled — ${other} is told`); ctAfterChange(c.resource.id); }
    return;
  }
  if (act === 'received') { ctOpenReceived(o, c); return; }
  if (act === 'stock') {
    const res = await ctPost({ action: 'stock', offer_id: id });
    if (res) { ctAfterStock(res.stockpile, res.got, c.resource); toast(`${fmtNum(res.got)} ${c.resource.name} added to My Stockpile`); ctAfterChange(c.resource.id); }
    return;
  }
  if (act === 'rate') {
    const v = safeInt(el.dataset.v) < 0 ? -1 : 1;
    if (await ctPost({ action: 'rate', offer_id: id, rating: v })) { toast('Thanks — your rating stays private'); ctLoadMine(true); }
  }
}

async function ctShare() {
  if (ctNeedSignIn()) return;
  const res = await ctPost({ action: 'share' });
  if (!res || !res.url) return;
  if (ctState.mine) ctState.mine.share_url = res.url;
  copyTextToClipboard(res.url, 'Link copied — anyone with it sees your contracts that are taking offers');
}

// ---- init --------------------------------------------------------------------------------
let ctWired = false;
function initContracts() {
  if (ctWired) return;
  ctWired = true;
  ctEnsureDialogs();
  document.addEventListener('click', ctOnClick);
  const root = ct$('#ct-root');
  if (root) {
    root.innerHTML = ctRootHtml();
    document.querySelectorAll('.ct-tabs .scd-tab').forEach((b) => b.addEventListener('click', () => ctShowTab(b.dataset.cttab)));
    const share = ct$('#ct-share');
    if (share) share.addEventListener('click', ctShare);
  }
  let t = null;
  const search = ct$('#ct-search');
  if (search) search.addEventListener('input', () => { clearTimeout(t); t = setTimeout(ctLoadBoard, 300); });
  ['#ct-kind', '#ct-sort'].forEach((s) => { const el = ct$(s); if (el) el.addEventListener('change', ctLoadBoard); });
  const nb = ct$('#ct-new');
  if (nb) nb.addEventListener('click', () => ctOpenCreate());
  const rf = ct$('[data-refresh="contracts"]');
  if (rf) rf.addEventListener('click', () => { ctState.sweptAt = 0; loadContractsPage(); });
  if (ctState.boot.tab && root && !ctState.boot.share) ctShowTab(ctState.boot.tab);
}

// the app: background check for new notifications (bgSweep lives in shared.js)
if (typeof bgSweep === 'function') {
  bgSweep('contracts', ctSweep, { first: 30 * 1000, every: CT_SWEEP_MS, hidden: true });
}
