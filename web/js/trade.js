/* Trade Board — a public board of resources players want to buy and have for sale
   (api/trade.php; the website's /trade.php mirrors this page). Ideas #40.

   Listings ARE Wishlist and Stockpile rows: the eye on a My Wishlist row lists it as
   Want to buy (WTB Amt / WTB CPU), the handshake on a My Stockpile row opens the
   For sale dialog. Nothing is public until switched on, per resource. A listing
   comes down by itself when its row goes or when it sells out (stock from spawns
   long gone stays listable — TRADE_HIDE_DESPAWNED); one untouched for 14 days needs a Renew. Matches are worked out on the
   server: sellers see buyers whose wanted stats their stock meets, buyers see
   sellers with something that fits. Each listing shows the character name its
   owner picked and a button that copies an in-game mail to them — no chat or
   payments here. */

const TB_STATS = ['oq', 'cr', 'cd', 'dr', 'hr', 'ma', 'sr', 'ut', 'fl', 'pe'];
const TB_PLANETS = [['Cor', 'Corellia'], ['Dan', 'Dantooine'], ['Dat', 'Dathomir'], ['End', 'Endor'],
  ['Kas', 'Kashyyyk'], ['Lok', 'Lok'], ['Mus', 'Mustafar'], ['Nab', 'Naboo'], ['Ror', 'Rori'],
  ['Tal', 'Talus'], ['Tat', 'Tatooine'], ['Yav', 'Yavin 4']];
const TB_STATE = {
  live: ['On the board', 'tb-st-live'],
  off: ['Off the board', 'tb-st-off'],
  stale: ['Needs renewing', 'tb-st-warn'],
  sold_out: ['Sold out', 'tb-st-off'],
  despawned: ['Despawned', 'tb-st-off'],
  no_name: ['Needs a trade name', 'tb-st-warn'],
};
const TB_SWEEP_MS = 15 * 60 * 1000;

const tbState = {
  tab: 'board', listings: [], total: 0, classes: [], seq: 0,
  mine: null,            // { profile, characters, sale, wtb, stale_days }
  matches: null, newCount: 0,
  edit: null,            // { side, row, onSaved } — the open sale/wtb dialog
  nameResolve: null,     // the trade-name dialog's pending promise
  sweptAt: 0,
};

const tbPrice = (p) => (p === null || p === undefined || p === '' ? '' : `${Number(p).toLocaleString(undefined, { maximumFractionDigits: 2 })}`);
const tbPriceCell = (p) => (tbPrice(p) ? `${tbPrice(p)} <span class="tb-unit">cr</span>` : '<span class="stat_off" title="No price set — make an offer">offer</span>');
const tbAmountCell = (a) => (a ? fmtNum(a) : '<span class="stat_off">any</span>');

// "OQ 950 · SR 544" chips, coloured by % of the spawn's caps
function tbStatChips(stats, caps) {
  const out = TB_STATS.filter((s) => stats && stats[s]).map((s) => {
    const v = safeInt(stats[s]);
    const pct = (v / (safeInt(caps && caps[s]) || 1000)) * 100;
    return `<span class="tb-stat ${qualityClass(pct)}" title="${s.toUpperCase()} ${v} — ${pct.toFixed(1)}% of the cap">${s.toUpperCase()} ${v}</span>`;
  });
  return out.join('') || '<span class="stat_off">—</span>';
}
// a Want to buy's minimums: "OQ 900+" chips
function tbMinChips(min) {
  const out = TB_STATS.filter((s) => min && safeInt(min[s]) > 0)
    .map((s) => `<span class="tb-stat tb-stat-min">${s.toUpperCase()} ${safeInt(min[s])}+</span>`);
  return out.join('') || '<span class="stat_off">any stats</span>';
}

// what a Want to buy is for: "Any Steel" (class) or the wished spawn itself
function tbWantsHtml(l) {
  const w = l.wants || {};
  if (w.class_code) return `<span class="tb-res-name">Any ${escapeHtml(w.class_name || w.class_code)}</span>
    <span class="tb-res-sub" title="The spawn on their wishlist">e.g. ${escapeHtml(l.resource.name)}</span>`;
  return `<span class="tb-res-name tb-res-link" data-tbres="${escapeHtml(l.resource.name)}">${escapeHtml(l.resource.name)}</span>
    <span class="tb-res-sub">${escapeHtml(l.resource.type_name)} · this spawn only</span>`;
}

function tbResourceHtml(l) {
  if (l.side === 'wtb') return tbWantsHtml(l);
  const r = l.resource;
  const where = r.planets && r.planets.length ? r.planets.join(', ') : '';
  return `<span class="tb-res-name tb-res-link" data-tbres="${escapeHtml(r.name)}" title="${escapeHtml(where ? `In spawn on ${where}` : '')}">${escapeHtml(r.name)}</span>
    <span class="tb-res-sub">${escapeHtml(r.type_name)}${r.in_spawn ? '' : ' · despawned'}</span>`;
}

const tbSideChip = (side) => (side === 'wtb'
  ? '<span class="tb-side tb-side-wtb" title="Want to buy">WTB</span>'
  : '<span class="tb-side tb-side-sale" title="For sale">For sale</span>');

// ---- the in-game mail ------------------------------------------------------
function tbMailText(l, mine) {
  const r = l.resource;
  const amt = l.amount ? `${fmtNum(l.amount)} ` : '';
  const each = tbPrice(l.price) ? ` at ${tbPrice(l.price)} cr each` : '';
  const stats = (s) => TB_STATS.filter((k) => s && s[k]).map((k) => `${k.toUpperCase()} ${s[k]}`).join(', ');
  let subject, body;
  if (l.side === 'sale') {
    subject = `WTB ${r.name} (${r.type_name})`;
    body = `Hi ${l.character},\n\nI saw your listing on the SWG Tracker Trade Board: ${amt}${r.name} (${r.type_name}${stats(r.stats) ? `, ${stats(r.stats)}` : ''})${each}.\n`
      + `I'd like to buy${l.amount ? ` — how many can you do?` : '.'} Let me know when you're on and where to meet, or if you'd rather use a vendor.\n\nThanks!`;
  } else {
    const what = l.wants && l.wants.class_code ? `any ${l.wants.class_name}` : `${r.name} (${r.type_name})`;
    const mins = stats(l.wants && l.wants.min);
    subject = `WTS ${mine ? mine.name : (l.wants && l.wants.class_code ? l.wants.class_name : r.name)}`;
    body = `Hi ${l.character},\n\nI saw on the SWG Tracker Trade Board that you want to buy ${amt}${what}${mins ? ` (${mins}+)` : ''}${each}.\n`
      + (mine ? `I have ${mine.name}${mine.type_name ? ` (${mine.type_name}${mine.stats ? `, ${mine.stats}` : ''})` : ''} that fits.\n` : 'I have some that fits.\n')
      + `Let me know when you're on and where to meet.\n\nThanks!`;
  }
  return `To: ${l.character}\nSubject: ${subject}\n\n${body}`;
}

// ---- board ----------------------------------------------------------------
function tbRowHtml(l, i, mine) {
  const stats = l.side === 'wtb' ? tbMinChips(l.wants && l.wants.min) : tbStatChips(l.resource.stats, l.resource.caps);
  const contact = l.mine
    ? '<span class="tb-you" title="Your own listing">You</span>'
    : `<button type="button" class="btn btn-icon tb-mail" data-tbmail="${i}" title="Copy an in-game mail to ${escapeHtml(l.character)}"><i class="fa-regular fa-envelope"></i></button>`;
  return `<tr class="tb-row${l.mine ? ' tb-mine' : ''}">
    <td class="tb-side-cell">${tbSideChip(l.side)}</td>
    <td class="col-name tb-res">${tbResourceHtml(l)}</td>
    <td class="tb-stats">${stats}</td>
    <td class="col-num">${tbAmountCell(l.amount)}</td>
    <td class="col-num">${tbPriceCell(l.price)}</td>
    <td class="tb-who">${escapeHtml(l.character)}${mine ? `<span class="tb-res-sub">for your ${escapeHtml(mine.name)}</span>` : ''}</td>
    <td class="col-text tb-age">${fmtAgoTip(l.touched)}</td>
    <td class="pin-cell tb-contact">${contact}</td>
  </tr>`;
}

function tbParams() {
  const p = { side: $('#tb-side').value, q: $('#tb-search').value.trim(), class: $('#tb-class').value,
              planet: $('#tb-planet').value, sort: $('#tb-sort').value };
  const stat = $('#tb-stat').value, min = safeInt($('#tb-statmin').value);
  if (stat && min > 0) p[`min_${stat}`] = Math.min(1000, min);
  return p;
}

function renderTradeBoard() {
  $('#tb-body').innerHTML = tbState.listings.map((l, i) => tbRowHtml(l, i)).join('');
  const empty = $('#tb-empty');
  empty.hidden = tbState.listings.length > 0;
  if (!tbState.listings.length) {
    const p = tbParams();
    const filtered = p.q || p.class || p.planet || Object.keys(p).some((k) => k.startsWith('min_')) || p.side !== 'all';
    empty.innerHTML = filtered ? 'Nothing on the board matches these filters.'
      : 'Nothing on the board yet — <b>For sale</b> on a My Stockpile row or the eye on a My Wishlist row lists a resource here.';
  }
  $('#tb-status').textContent = tbState.listings.length
    ? `${fmtNum(tbState.listings.length)}${tbState.total > tbState.listings.length ? ` of ${fmtNum(tbState.total)}` : ''} listing${tbState.total === 1 ? '' : 's'}` : '';
  // class menu from what's listed (keeps the current pick even if it drops out)
  const sel = $('#tb-class'), cur = sel.value;
  const opts = tbState.classes.map((c) => `<option value="${escapeHtml(c.code)}">${escapeHtml(c.name)} (${fmtNum(c.n)})</option>`);
  if (cur && !tbState.classes.some((c) => c.code === cur)) opts.unshift(`<option value="${escapeHtml(cur)}">${escapeHtml(cur)}</option>`);
  sel.innerHTML = '<option value="">Any class</option>' + opts.join('');
  sel.value = cur;
}

async function loadTradeBoard() {
  const seq = ++tbState.seq;
  showGridLoading('#tb-loading');
  let res;
  try { res = await apiFetch('GET', 'api/trade.php', { params: tbParams() }); } catch (e) { res = { ok: false, error: String(e) }; }
  if (seq !== tbState.seq) return;
  $('#tb-loading').hidden = true;
  if (!res.ok || !res.data || !Array.isArray(res.data.listings)) {
    $('#tb-body').innerHTML = '';
    const empty = $('#tb-empty');
    empty.textContent = /404|not found/i.test(String(res.error || '')) ? 'The Trade Board needs the latest swgtracker.com update.' : `Error: ${res.error || 'failed to load'}`;
    empty.hidden = false;
    return;
  }
  tbState.listings = res.data.listings;
  tbState.total = safeInt(res.data.total);
  tbState.classes = res.data.classes || [];
  renderTradeBoard();
}

// ---- my listings ------------------------------------------------------------
function tbMineRowHtml(m) {
  const [label, cls] = TB_STATE[m.state] || [m.state, 'tb-st-off'];
  const what = m.side === 'wtb'
    ? (m.class_code ? `<span class="tb-res-name">Any ${escapeHtml((m.class_options || []).find((c) => c.code === m.class_code)?.name || m.class_code)}</span><span class="tb-res-sub">from ${escapeHtml(m.name)}</span>`
      : `<span class="tb-res-name">${escapeHtml(m.name)}</span><span class="tb-res-sub">${escapeHtml(m.type_name)} · this spawn only</span>`)
    : `<span class="tb-res-name">${escapeHtml(m.name)}</span><span class="tb-res-sub">${escapeHtml(m.type_name)}${m.in_spawn ? '' : ' · despawned'}</span>`;
  const who = m.character || (tbState.mine && tbState.mine.profile.char_name) || '';
  const renew = m.state === 'live' || m.state === 'stale'
    ? `<button type="button" class="btn btn-sm btn-outline-secondary" data-tbrenew="${m.id}" title="Keeps it on the board another ${(tbState.mine && tbState.mine.stale_days) || 14} days">Renew</button>` : '';
  return `<tr>
    <td class="tb-side-cell">${tbSideChip(m.side)}</td>
    <td class="col-name tb-res">${what}</td>
    <td class="tb-stats">${m.side === 'wtb' ? tbMinChips(m.min) : tbStatChips(m.stats, m.caps)}</td>
    <td class="col-num">${m.side === 'sale' ? fmtNum(m.amount) : tbAmountCell(m.amount)}</td>
    <td class="col-num">${tbPriceCell(m.price)}</td>
    <td class="tb-who">${who ? escapeHtml(who) : '<span class="stat_off">—</span>'}</td>
    <td class="col-text"><span class="tb-state ${cls}">${label}</span><span class="tb-res-sub">${m.touched ? `saved ${fmtAgo(m.touched)}` : ''}</span></td>
    <td class="tb-actions">${renew}
      <button type="button" class="btn btn-sm btn-outline-secondary" data-tbedit="${m.side}:${m.id}">Edit</button></td>
  </tr>`;
}

function renderTradeMine() {
  const d = tbState.mine;
  if (!d) return;
  $('#tb-name').value = d.profile.char_name || '';
  $('#tb-chars').innerHTML = (d.characters || []).map((c) => `<option value="${escapeHtml(c)}"></option>`).join('');
  $('#tb-al-bell').checked = !!d.profile.alerts.bell;
  $('#tb-al-push').checked = !!d.profile.alerts.push;
  $('#tb-al-email').checked = !!d.profile.alerts.email;
  const rows = [...d.sale, ...d.wtb];
  $('#tb-mine-body').innerHTML = rows.map(tbMineRowHtml).join('');
  $('#tb-mine-empty').hidden = rows.length > 0;
  const stale = rows.filter((m) => m.state === 'stale').length;
  $('#tb-renew-bar').hidden = !stale;
  if (stale) $('#tb-renew-n').textContent = `${stale} listing${stale === 1 ? '' : 's'} haven’t been touched in ${d.stale_days} days and are off the board until you renew them.`;
  const cnt = $('#tb-tab-mine-n');
  cnt.textContent = stale;
  cnt.hidden = !stale;
}

async function loadTradeMine(quiet = false) {
  let res;
  try { res = await apiFetch('GET', 'api/trade.php', { params: { action: 'mine' } }); } catch (e) { res = { ok: false, error: String(e) }; }
  if (!res.ok || !res.data) { if (!quiet) toast(`Trade Board: ${res.error || 'couldn’t load your listings'}`, false); return null; }
  tbState.mine = res.data;
  renderTradeMine();
  return res.data;
}

async function tbSaveProfile(fields) {
  let res;
  try { res = await apiFetch('POST', 'api/trade.php', { data: { action: 'profile', ...fields } }); } catch (e) { res = { ok: false, error: String(e) }; }
  if (!res.ok || !res.data) { toast(res.error || 'Couldn’t save that', false); return null; }
  if (tbState.mine) tbState.mine.profile = res.data.profile;
  return res.data.profile;
}

// ---- matches ----------------------------------------------------------------
function renderTradeMatches() {
  const list = (tbState.matches || []);
  $('#tb-match-body').innerHTML = list.map((m, i) => {
    const html = tbRowHtml(m.theirs, `m${i}`, m.mine);
    return m.new ? html.replace('class="tb-row', 'class="tb-row tb-new') : html;
  }).join('');
  $('#tb-match-empty').hidden = list.length > 0;
  tbPaintCount();
}

function tbPaintCount() {
  const n = tbState.newCount;
  const tab = $('#tb-tab-match-n');
  if (tab) { tab.textContent = n; tab.hidden = !n; }
  const pill = $('#nav-trade-pill');
  const bell = tbState.mine ? !!tbState.mine.profile.alerts.bell : true;
  if (pill) { pill.textContent = n; pill.hidden = !(n > 0 && bell); pill.title = `${n} new Trade Board match${n === 1 ? '' : 'es'}`; }
}

async function loadTradeMatches(markSeen) {
  let res;
  try { res = await apiFetch('GET', 'api/trade.php', { params: { action: 'matches' } }); } catch (e) { res = { ok: false, error: String(e) }; }
  if (!res.ok || !res.data) return;
  tbState.matches = res.data.matches || [];
  tbState.newCount = safeInt(res.data.new_count);
  renderTradeMatches();
  if (markSeen && tbState.newCount) {
    apiFetch('POST', 'api/trade.php', { data: { action: 'seen' } }).catch(() => {});
    tbState.newCount = 0;
    tbPaintCount();
  }
}

// the sidebar bell: new matches since you last looked (every 15 min, from navAttnSweep)
async function tradeSweep() {
  if (Date.now() - tbState.sweptAt < TB_SWEEP_MS) return;
  tbState.sweptAt = Date.now();
  if (!tbState.mine) await loadTradeMine(true);   // quiet: a background check, never a toast
  if (!tbState.mine || !tbState.mine.profile.alerts.bell) { tbPaintCount(); return; }
  if (!tbState.mine.sale.length && !tbState.mine.wtb.length) return;
  loadTradeMatches(false);
}

// ---- tabs + page --------------------------------------------------------------
function tbShowTab(tab) {
  tbState.tab = tab;
  document.querySelectorAll('.tb-tabs .scd-tab').forEach((t) => t.classList.toggle('active', t.dataset.tbtab === tab));
  ['board', 'mine', 'matches'].forEach((k) => { $(`#tb-pane-${k}`).hidden = k !== tab; });
  document.querySelectorAll('.tb-board-only').forEach((el) => { el.hidden = tab !== 'board'; });
  if (tab === 'mine') loadTradeMine();
  if (tab === 'matches') loadTradeMine().then(() => loadTradeMatches(true));
}

function loadTradePage() {
  loadTradeBoard();
  loadTradeMine();
  loadTradeMatches(tbState.tab === 'matches');
}

// ---- dialogs: For sale / Want to buy / trade name ------------------------------
async function tbEnsureMine() { return tbState.mine || loadTradeMine(); }

// resolves the trade name ('' if cancelled) — asks only when none is saved yet
async function tbEnsureName() {
  const d = await tbEnsureMine();
  if (d && d.profile.char_name) return d.profile.char_name;
  $('#tb-name-in').value = '';
  $('#tb-name-chars').innerHTML = ((d && d.characters) || []).map((c) => `<option value="${escapeHtml(c)}"></option>`).join('');
  $('#tb-name-modal').hidden = false;
  $('#tb-name-in').focus();
  return new Promise((resolve) => { tbState.nameResolve = resolve; });
}

function tbCloseName(val) {
  $('#tb-name-modal').hidden = true;
  const r = tbState.nameResolve; tbState.nameResolve = null;
  if (r) r(val);
}

function tbStatInputsHtml(min) {
  return TB_STATS.map((s) => `<label class="tb-min"><span>${s.toUpperCase()}</span>
    <input type="number" min="0" max="1000" step="1" class="form-control filter-input" data-tbmin="${s}" value="${min && min[s] ? safeInt(min[s]) : ''}" placeholder="—"></label>`).join('');
}

// side 'sale': row from My Stockpile (stockpile_id, name, stock, for_sale, sale_cpu, sale_public)
//            or from My listings (id, amount, price, public, character)
// side 'wtb':  row from My listings (id, amount, price, public, class_code, min, class_options, character)
//            or My Wishlist (wishlist_id, name, wtb_amount, wtb_cpu, wtb_public) — the class list loads after
async function tbOpenEditor(side, row, onSaved) {
  const d = await tbEnsureMine();
  const id = safeInt(row.id && row.side ? row.id : (side === 'sale' ? row.stockpile_id : row.wishlist_id));
  let mine = d ? [...d.sale, ...d.wtb].find((m) => m.side === side && m.id === id) : null;
  tbState.edit = { side, id, onSaved };
  const pick = (a, b) => (a !== undefined && a !== null && a !== '' ? a : b);
  const amount = mine ? mine.amount : safeInt(side === 'sale' ? pick(row.for_sale, 0) || row.stock : row.wtb_amount);
  const price = mine ? mine.price : (side === 'sale' ? row.sale_cpu : row.wtb_cpu);
  const isPublic = mine ? mine.public : String(side === 'sale' ? row.sale_public : row.wtb_public) === '1';
  $('#tb-ed-title').textContent = side === 'sale' ? `Sell ${mine ? mine.name : row.name}` : `Want to buy: ${mine ? mine.name : row.name}`;
  $('#tb-ed-sub').textContent = side === 'sale'
    ? 'Buyers see this spawn’s stats, so they know exactly what they’re getting.'
    : 'Sellers whose stock meets what you need see you as a match.';
  $('#tb-ed-amount').value = amount ? String(amount) : '';
  $('#tb-ed-amount-hint').textContent = side === 'sale' && safeInt(row.stock || (mine && mine.stock)) > 0
    ? `You have ${fmtNum(row.stock || mine.stock)}` : '';
  $('#tb-ed-price').value = price ? String(Number(price)) : '';
  $('#tb-ed-char').value = mine ? mine.character : '';
  $('#tb-ed-char').placeholder = (d && d.profile.char_name) || 'Your character';
  $('#tb-ed-chars').innerHTML = ((d && d.characters) || []).map((c) => `<option value="${escapeHtml(c)}"></option>`).join('');
  $('#tb-ed-public').checked = mine ? !!mine.public : (isPublic || !mine);
  $('#tb-ed-wtb').hidden = side !== 'wtb';
  if (side === 'wtb') {
    const opts = (mine && mine.class_options) || [];
    $('#tb-ed-class').innerHTML = `<option value="">Only ${escapeHtml(mine ? mine.name : row.name)}</option>`
      + opts.map((c) => `<option value="${escapeHtml(c.code)}">Any ${escapeHtml(c.name)}</option>`).join('');
    $('#tb-ed-class').value = mine ? mine.class_code : (opts[0] ? opts[0].code : '');
    $('#tb-ed-mins').innerHTML = tbStatInputsHtml(mine ? mine.min : {});
    if (!mine) tbFillClassOptions(id, row);
  }
  $('#tb-ed-modal').hidden = false;
  $('#tb-ed-amount').focus();
}

// a wishlist row that isn't listed yet: ask the server for its class choices
async function tbFillClassOptions(id, row) {
  let res;
  try { res = await apiFetch('GET', 'api/trade.php', { params: { action: 'classes', wishlist_id: id } }); } catch (_) { return; }
  if (!res.ok || !res.data || !tbState.edit || tbState.edit.id !== id) return;
  const opts = res.data.class_options || [];
  const sel = $('#tb-ed-class');
  sel.innerHTML = `<option value="">Only ${escapeHtml(row.name)}</option>`
    + opts.map((c) => `<option value="${escapeHtml(c.code)}">Any ${escapeHtml(c.name)}</option>`).join('');
  sel.value = opts[0] ? opts[0].code : '';
}

async function tbSaveEditor() {
  const e = tbState.edit;
  if (!e) return;
  const amount = parseAmount($('#tb-ed-amount').value || '0');
  const price = parseAmount($('#tb-ed-price').value || '0');
  if (Number.isNaN(amount) || Number.isNaN(price)) { toast('Couldn’t read that number — try 5000, 5k or 4.5m', false); return; }
  const isPublic = $('#tb-ed-public').checked;
  const character = $('#tb-ed-char').value.trim();
  if (isPublic && !character) {
    const name = await tbEnsureName();
    if (!name) return;
  }
  const data = { action: e.side, amount: Math.round(amount), price, public: isPublic ? 1 : 0, character };
  if (e.side === 'sale') data.stockpile_id = e.id; else data.wishlist_id = e.id;
  if (e.side === 'wtb') {
    data.class_code = $('#tb-ed-class').value;
    data.min = {};
    document.querySelectorAll('#tb-ed-mins [data-tbmin]').forEach((inp) => { const v = safeInt(inp.value); if (v > 0) data.min[inp.dataset.tbmin] = Math.min(1000, v); });
  }
  let res;
  try { res = await apiFetch('POST', 'api/trade.php', { data }); } catch (err) { res = { ok: false, error: String(err) }; }
  if (!res.ok || !res.data) {
    if (res.data && res.data.needs_name) { const n = await tbEnsureName(); if (n) tbSaveEditor(); return; }
    toast(res.error || 'Couldn’t save that listing', false);
    return;
  }
  $('#tb-ed-modal').hidden = true;
  tbState.edit = null;
  const item = res.data.item;
  toast(item && item.state === 'live' ? `${item.name} is on the Trade Board` : `${item ? item.name : 'Listing'} saved — ${item ? (TB_STATE[item.state] || [''])[0].toLowerCase() : ''}`);
  if (e.onSaved) e.onSaved(item);
  tbState.sweptAt = 0;
  loadTradeMine();
  if (loadedPages.has('trade')) loadTradeBoard();
}

// My Stockpile's handshake cell
function tbStkCellHtml(item, idx) {
  const on = String(item.sale_public) === '1' && safeInt(item.for_sale) > 0;
  const tip = on ? `For sale on the Trade Board — ${fmtNum(item.for_sale)}${item.sale_cpu ? ` at ${tbPrice(item.sale_cpu)} cr each` : ''}. Click to change`
    : 'Sell it on the Trade Board';
  return `<td class="pin-cell tb-stk-cell${on ? ' is-on' : ''}" data-tbsell="${idx}" title="${escapeHtml(tip)}"><i class="fa-solid fa-handshake"></i></td>`;
}

function initTradeBoard() {
  let t = null;
  $('#tb-search').addEventListener('input', () => { clearTimeout(t); t = setTimeout(loadTradeBoard, 300); });
  $('#tb-statmin').addEventListener('input', () => { clearTimeout(t); t = setTimeout(loadTradeBoard, 400); });
  ['#tb-side', '#tb-class', '#tb-planet', '#tb-sort', '#tb-stat'].forEach((s) => $(s).addEventListener('change', loadTradeBoard));
  $('#tb-planet').insertAdjacentHTML('beforeend', TB_PLANETS.map(([c, n]) => `<option value="${c}">${n}</option>`).join(''));
  $('#tb-stat').insertAdjacentHTML('beforeend', TB_STATS.map((s) => `<option value="${s}">${s.toUpperCase()} at least</option>`).join(''));
  $('[data-refresh="trade"]').addEventListener('click', () => { tbState.sweptAt = 0; loadTradePage(); });
  document.querySelectorAll('.tb-tabs .scd-tab').forEach((b) => b.addEventListener('click', () => tbShowTab(b.dataset.tbtab)));

  // copy mail (board + matches)
  document.querySelector('#page-trade').addEventListener('click', (e) => {
    const mail = e.target.closest('[data-tbmail]');
    if (mail) {
      const key = mail.dataset.tbmail;
      let l, mine = null;
      if (key.startsWith('m')) {
        const m = (tbState.matches || [])[safeInt(key.slice(1))];
        if (!m) return;
        l = m.theirs;
        const mm = tbState.mine && [...tbState.mine.sale, ...tbState.mine.wtb].find((x) => x.id === m.mine.id);
        mine = { name: m.mine.name, type_name: mm ? mm.type_name : '' };
      } else l = tbState.listings[safeInt(key)];
      if (l) copyTextToClipboard(tbMailText(l, mine), `Mail to ${l.character} copied — paste it into a new in-game mail`);
      return;
    }
    const res = e.target.closest('[data-tbres]');
    if (res) { openResourcePage(res.dataset.tbres); return; }
    const renew = e.target.closest('[data-tbrenew]');
    if (renew) {
      apiFetch('POST', 'api/trade.php', { data: { action: 'renew', id: safeInt(renew.dataset.tbrenew) } })
        .then((r) => { toast(r.ok ? 'Renewed — it stays on the board another 14 days' : (r.error || 'Couldn’t renew'), r.ok); loadTradeMine(); });
      return;
    }
    const edit = e.target.closest('[data-tbedit]');
    if (edit) {
      const [side, id] = edit.dataset.tbedit.split(':');
      const m = tbState.mine && [...tbState.mine.sale, ...tbState.mine.wtb].find((x) => x.side === side && x.id === safeInt(id));
      if (m) tbOpenEditor(side, m, () => { if (side === 'sale' && loadedPages.has('stockpile')) syncStockpile(); if (side === 'wtb' && loadedPages.has('wishlist')) syncWishlist(); });
    }
  });
  $('#tb-renew-all').addEventListener('click', async () => {
    const r = await apiFetch('POST', 'api/trade.php', { data: { action: 'renew' } }).catch(() => ({ ok: false }));
    toast(r.ok ? `Renewed ${fmtNum(r.data.renewed)} listing${safeInt(r.data.renewed) === 1 ? '' : 's'}` : (r.error || 'Couldn’t renew'), r.ok);
    loadTradeMine();
    loadTradeBoard();
  });

  // trade name + alert switches (My listings)
  $('#tb-name-save').addEventListener('click', async () => {
    const p = await tbSaveProfile({ char_name: $('#tb-name').value });
    if (p) { toast(p.char_name ? `Traders will mail ${p.char_name}` : 'Trade name cleared — your listings are off the board until you set one'); loadTradeMine(); loadTradeBoard(); }
  });
  $('#tb-name').addEventListener('keydown', (e) => { if (e.key === 'Enter') $('#tb-name-save').click(); });
  [['#tb-al-bell', 'alert_bell'], ['#tb-al-push', 'alert_push'], ['#tb-al-email', 'alert_email']].forEach(([id, key]) => {
    $(id).addEventListener('change', async () => {
      const p = await tbSaveProfile({ [key]: $(id).checked ? 1 : 0 });
      if (!p) { $(id).checked = !$(id).checked; return; }
      tbPaintCount();
    });
  });

  // dialogs
  $('#tb-ed-save').addEventListener('click', tbSaveEditor);
  $('#tb-ed-cancel').addEventListener('click', () => { $('#tb-ed-modal').hidden = true; tbState.edit = null; });
  bindBackdropClose($('#tb-ed-modal'), () => { $('#tb-ed-modal').hidden = true; tbState.edit = null; });
  $('#tb-name-ok').addEventListener('click', async () => {
    const v = $('#tb-name-in').value.trim();
    if (!v) { $('#tb-name-in').focus(); return; }
    const p = await tbSaveProfile({ char_name: v });
    if (p && p.char_name) { if (tbState.mine) renderTradeMine(); tbCloseName(p.char_name); }
  });
  $('#tb-name-in').addEventListener('keydown', (e) => { if (e.key === 'Enter') $('#tb-name-ok').click(); });
  $('#tb-name-cancel').addEventListener('click', () => tbCloseName(''));
  bindBackdropClose($('#tb-name-modal'), () => tbCloseName(''));

  // My Stockpile: the handshake cell opens the For sale dialog
  $('#stk-body').addEventListener('click', (e) => {
    const cell = e.target.closest('[data-tbsell]');
    if (!cell) return;
    e.stopPropagation();
    const item = stkState.items[safeInt(cell.dataset.tbsell)];
    if (!item) return;
    tbOpenEditor('sale', item, (saved) => {
      if (!saved) return;
      item.for_sale = saved.amount; item.sale_cpu = saved.price; item.sale_public = saved.public ? '1' : '0';
      renderStockpile();
    });
  }, true);

  setTimeout(() => { if (typeof tradeSweep === 'function') tradeSweep(); }, 8000);
}
