// ---- Shops: the public shop directory (Ideas #39) ----
// Sellers opt a vendor in (off by default) with a shop name, the character to
// credit, where it stands and a one-line blurb; what it sells comes from My
// Inventory — in-stock items assigned to that vendor, minus any the seller hides.
// Buyers search by item and filter by planet; each card carries a Waypoint button (copies the /way command)
// button (the command sits in its tooltip, never as raw text in the row).
// All server-side (api/shops.php, shared with the website's /shops.php).
// Not the Shortlist page (shop.js) — that one compares resources.

const shopsState = { q: '', planet: '', seq: 0, timer: 0, loaded: false, shops: [], total: 0,
  full: new Map(),                      // shop id -> every listed item, after "Show all"
  mine: null, drafts: new Map(), cur: '' };   // the setup dialog: ?mine=1 answer, per-vendor edits, current vendor key

const shopsPrice = (i) => (i.price != null && i.price > 0
  ? `<span class="shops-price" title="${i.price_from === 'match' ? "The seller's price" : 'What it last sold for'}">${fmtNum(i.price)} cr</span>`
  : '<span class="shops-price is-none" title="No price yet — ask the seller">—</span>');

// the search term marked inside an item name (escaped either side)
function shopsMark(text, q) {
  const s = String(text || '');
  const at = q ? s.toLowerCase().indexOf(q.toLowerCase()) : -1;
  if (at < 0) return escapeHtml(s);
  return `${escapeHtml(s.slice(0, at))}<mark>${escapeHtml(s.slice(at, at + q.length))}</mark>${escapeHtml(s.slice(at + q.length))}`;
}

async function loadShops(force = false) {
  if (shopsState.loaded && !force) { renderShops(); return; }
  const seq = ++shopsState.seq;
  $('#shops-loading').hidden = false;
  $('#shops-empty').hidden = true;
  let res;
  try { res = await apiFetch('GET', 'api/shops.php', { params: { q: shopsState.q || null, planet: shopsState.planet || null } }); } catch (e) { res = { ok: false, error: String(e) }; }
  if (seq !== shopsState.seq) return;   // a newer search is on its way
  $('#shops-loading').hidden = true;
  if (!res.ok || !res.data || !Array.isArray(res.data.shops)) {
    $('#shops-grid').innerHTML = '';
    const el = $('#shops-empty');
    el.textContent = /404|not found/i.test(String(res.error || '')) ? 'Shops needs the latest swgtracker.com update.' : `Couldn't load shops — ${res.error || 'try again'}`;
    el.hidden = false;
    return;
  }
  shopsState.shops = res.data.shops;
  shopsState.total = res.data.total || 0;
  shopsState.full.clear();
  shopsState.loaded = true;
  const sel = $('#shops-planet');
  if (Array.isArray(res.data.planets) && sel.options.length <= 1) {
    sel.innerHTML = '<option value="">All planets</option>' + res.data.planets
      .map((p) => `<option value="${escapeHtml(p.code)}">${escapeHtml(p.name)}${p.count ? ` (${fmtNum(p.count)})` : ''}</option>`).join('');
    sel.value = shopsState.planet;
  }
  renderShops();
}

function shopsCard(s) {
  const q = shopsState.q.trim();
  const full = shopsState.full.get(s.id);
  const items = full || s.items;
  const where = [s.planet_name, s.city].filter(Boolean).map(escapeHtml).join(' · ');
  const list = items.map((i) => `<li>
      <span class="shops-item">${shopsMark(i.name, q)}${i.variants && i.variants.length ? ` <span class="shops-vars">${shopsMark(i.variants.join(', '), q)}</span>` : ''}</span>
      ${shopsPrice(i)}</li>`).join('');
  const more = full ? 0 : s.more;
  const moreLabel = q && s.matched ? `Show all ${fmtNum(s.item_count)} items` : `Show ${fmtNum(more)} more`;
  return `<div class="shops-card" data-shopid="${s.id}">
    <div class="shops-card-head">
      <div class="shops-card-title"><b>${escapeHtml(s.name)}</b>${s.owner ? `<span class="shops-owner">by ${escapeHtml(s.owner)}</span>` : ''}</div>
      ${s.waypoint ? `<button type="button" class="btn btn-sm btn-accent shops-way" data-shopway="${escapeHtml(s.waypoint)}" title="Copy the waypoint to this shop, then paste it in game: ${escapeHtml(s.waypoint)}" aria-label="Copy the waypoint to this shop"><i class="fa-solid fa-shop"></i><i class="fa-solid fa-location-dot"></i></button>` : ''}
    </div>
    ${where ? `<div class="shops-where"><i class="fa-solid fa-location-dot"></i> ${where}</div>` : ''}
    ${s.blurb ? `<div class="shops-blurb">${escapeHtml(s.blurb)}</div>` : ''}
    ${q && s.matched ? `<div class="shops-matchnote">${fmtNum(s.matched)} matching item${s.matched === 1 ? '' : 's'} of ${fmtNum(s.item_count)}</div>` : ''}
    ${items.length ? `<ul class="shops-items">${list}</ul>` : '<div class="empty-state is-compact">Nothing in stock right now.</div>'}
    ${more > 0 ? `<button type="button" class="btn btn-sm btn-outline-secondary shops-more" data-shopmore="${s.id}">${moreLabel}</button>` : ''}
  </div>`;
}

function renderShops() {
  const shops = shopsState.shops;
  $('#shops-grid').innerHTML = shops.map(shopsCard).join('');
  const empty = $('#shops-empty');
  empty.hidden = shops.length > 0;
  if (!shops.length) {
    empty.innerHTML = shopsState.total === 0
      ? 'No shops listed yet — <b>My Shops</b> to put one of your vendors in the directory.'
      : (shopsState.q ? `No listed shop has “${escapeHtml(shopsState.q)}” in stock${shopsState.planet ? ' on that planet' : ''}.` : 'No shops listed on that planet yet.');
  }
  const n = shops.length;
  $('#shops-status').textContent = n ? `${fmtNum(n)} shop${n === 1 ? '' : 's'}${shopsState.q ? ` with “${shopsState.q}”` : ''}` : '';
}

async function shopsShowAll(id) {
  let res;
  try { res = await apiFetch('GET', 'api/shops.php', { params: { id } }); } catch (e) { res = { ok: false, error: String(e) }; }
  if (!res.ok || !res.data || !res.data.shop) { toast(res.error || 'Couldn\'t load that shop', false); return; }
  shopsState.full.set(id, res.data.shop.items || []);
  const card = document.querySelector(`#shops-grid [data-shopid="${id}"]`);
  const s = shopsState.shops.find((x) => x.id === id);
  if (card && s) card.outerHTML = shopsCard(s);
}

// ---- My Shops: the per-vendor opt-in dialog ----
const shopsKey = (v) => (v.vendor_id ? String(v.vendor_id) : `n:${v.vendor_name}`);
const shopsVendor = (key) => ((shopsState.mine && shopsState.mine.vendors) || []).find((v) => shopsKey(v) === key);

// what the form shows for a vendor: its unsaved edits, else what's saved, else sensible defaults
function shopsDraftFor(v) {
  const key = shopsKey(v);
  if (shopsState.drafts.has(key)) return shopsState.drafts.get(key);
  const s = v.shop || {};
  const chars = shopsState.mine.characters || [];
  return {
    is_public: !!v.listed, shop_name: s.shop_name || v.vendor_name, owner_name: s.owner_name || (chars.length === 1 ? chars[0] : ''),
    planet: s.planet || '', city: s.city || '', x: s.x != null ? String(s.x) : '', y: s.y != null ? String(s.y) : '', blurb: s.blurb || '',
    hidden: new Set((v.items || []).filter((i) => i.hidden).map((i) => i.id)),
  };
}

function shopsReadForm() {
  const d = shopsState.drafts.get(shopsState.cur) || {};
  d.is_public = $('#shops-f-public').checked;
  d.shop_name = $('#shops-f-name').value.trim();
  d.owner_name = $('#shops-f-owner').value.trim();
  d.planet = $('#shops-f-planet').value;
  d.city = $('#shops-f-city').value.trim();
  d.x = $('#shops-f-x').value.trim();
  d.y = $('#shops-f-y').value.trim();
  d.blurb = $('#shops-f-blurb').value.trim();
  d.hidden = d.hidden || new Set();
  return d;
}

function shopsFillCities() {
  const p = $('#shops-f-planet').value;
  const list = ((shopsState.mine && shopsState.mine.cities) || []).filter((c) => !p || c.planet === p);
  $('#shops-f-cities').innerHTML = list.map((c) => `<option value="${escapeHtml(c.name)}"></option>`).join('');
}

function shopsRenderItems() {
  const v = shopsVendor(shopsState.cur);
  const d = shopsState.drafts.get(shopsState.cur);
  const items = (v && v.items) || [];
  const f = $('#shops-f-filter').value.trim().toLowerCase();
  $('#shops-f-filter').hidden = items.length < 12;
  const shown = items.filter((i) => i.in_stock && !d.hidden.has(i.id)).length;
  $('#shops-f-count').textContent = items.length ? `${fmtNum(shown)} of ${fmtNum(items.length)} will show` : '';
  $('#shops-f-items').innerHTML = items.length
    ? items.filter((i) => !f || i.name.toLowerCase().includes(f)).map((i) => `<label class="shops-f-item${i.in_stock ? '' : ' is-out'}"${i.in_stock ? '' : ' title="Out of stock — it shows once you restock it"'}>
        <input type="checkbox" data-shopitem="${i.id}"${d.hidden.has(i.id) ? '' : ' checked'}>
        <span class="shops-f-name">${escapeHtml(i.name)}${i.variants && i.variants.length ? ` <span class="settings-sub">${escapeHtml(i.variants.join(', '))}</span>` : ''}${i.in_stock ? '' : ' <span class="settings-sub">out of stock</span>'}</span>
        ${shopsPrice(i)}</label>`).join('')
    : '<div class="empty-state is-compact">Nothing in My Inventory is assigned to this vendor yet — set the vendor on your items there and they show up here.</div>';
}

function shopsShowVendor(key) {
  const v = shopsVendor(key);
  if (!v) return;
  shopsState.cur = key;
  const d = shopsDraftFor(v);
  shopsState.drafts.set(key, d);
  $('#shops-f-vendor').value = key;
  $('#shops-f-public').checked = d.is_public;
  $('#shops-f-name').value = d.shop_name;
  $('#shops-f-owner').value = d.owner_name;
  $('#shops-f-planet').value = d.planet;
  $('#shops-f-city').value = d.city;
  $('#shops-f-x').value = d.x;
  $('#shops-f-y').value = d.y;
  $('#shops-f-blurb').value = d.blurb;
  $('#shops-f-filter').value = '';
  shopsFillCities();
  shopsRenderItems();
}

// open the dialog; vendorId (from Vendor Upkeep) picks that vendor first
async function shopsOpenSetup(vendorId = 0) {
  const m = $('#shops-setup-modal');
  shopsState.drafts.clear();
  $('#shops-setup-body').hidden = true;
  $('#shops-setup-msg').hidden = false;
  $('#shops-setup-msg').innerHTML = '<span class="spinner"></span> Loading your vendors…';
  $('#shops-save').disabled = true;
  m.hidden = false;
  let res;
  try { res = await apiFetch('GET', 'api/shops.php', { params: { mine: 1 } }); } catch (e) { res = { ok: false, error: String(e) }; }
  if (m.hidden) return;
  if (!res.ok || !res.data || !Array.isArray(res.data.vendors)) {
    $('#shops-setup-msg').textContent = /404|not found/i.test(String(res.error || '')) ? 'Shops needs the latest swgtracker.com update.' : `Couldn't load your vendors — ${res.error || 'try again'}`;
    return;
  }
  shopsState.mine = res.data;
  const vendors = res.data.vendors;
  if (!vendors.length) {
    $('#shops-setup-msg').innerHTML = 'No vendors yet — they show up here from your vendor sales, or set a vendor on your items in <b>My Inventory</b>.';
    return;
  }
  $('#shops-f-vendor').innerHTML = vendors.map((v) => `<option value="${escapeHtml(shopsKey(v))}">${escapeHtml(v.vendor_name)}${v.shop && v.shop.taken_down ? ' — taken down by the site admin' : (v.listed ? ' — listed' : '')}</option>`).join('');
  $('#shops-f-chars').innerHTML = (res.data.characters || []).map((c) => `<option value="${escapeHtml(c)}"></option>`).join('');
  $('#shops-f-planet').innerHTML = '<option value="">Pick a planet</option>' + (res.data.planets || [])
    .map((p) => `<option value="${escapeHtml(p.code)}">${escapeHtml(p.name)}</option>`).join('');
  $('#shops-setup-msg').hidden = true;
  $('#shops-setup-body').hidden = false;
  $('#shops-save').disabled = false;
  const pick = vendors.find((v) => vendorId && v.vendor_id === vendorId) || vendors[0];
  shopsShowVendor(shopsKey(pick));
}

async function shopsSave() {
  const v = shopsVendor(shopsState.cur);
  if (!v) return;
  const d = shopsReadForm();
  if (d.is_public) {
    if (!d.shop_name) { toast('Give the shop a name', false); $('#shops-f-name').focus(); return; }
    if (!d.owner_name) { toast('Which character runs it? Buyers see that name', false); $('#shops-f-owner').focus(); return; }
    if (!d.planet) { toast('Pick the planet it\'s on', false); $('#shops-f-planet').focus(); return; }
  }
  if ((d.x === '') !== (d.y === '')) { toast('Enter both coordinates, or neither', false); return; }
  if ((d.x && !/^-?\d+$/.test(d.x)) || (d.y && !/^-?\d+$/.test(d.y))) { toast('Coordinates are whole numbers — e.g. 3520 and -4810', false); return; }
  $('#shops-save').disabled = true;
  const res = await apiFetch('POST', 'api/shops.php', { data: {
    action: 'save', vendor_id: v.vendor_id, vendor_name: v.vendor_id ? undefined : v.vendor_name,
    is_public: d.is_public ? 1 : 0, shop_name: d.shop_name, owner_name: d.owner_name, planet: d.planet, city: d.city,
    x: d.x, y: d.y, blurb: d.blurb, hidden: [...d.hidden],
  } });
  $('#shops-save').disabled = false;
  if (!res.ok) { toast(res.error || 'Couldn\'t save the shop', false); return; }
  $('#shops-setup-modal').hidden = true;
  toast(d.is_public ? `${d.shop_name} is listed in Shops` : `${d.shop_name} saved — not listed`);
  if (typeof vuState !== 'undefined' && vuState.loaded) loadVendorUpkeep(true);   // its storefront icon follows
  if (shopsState.loaded) loadShops(true);
}

function initShops() {
  if (!$('#page-shops')) return;
  $('#shops-search').addEventListener('input', (e) => {
    shopsState.q = e.target.value.trim();
    clearTimeout(shopsState.timer);
    shopsState.timer = setTimeout(() => loadShops(true), 300);
  });
  $('#shops-planet').addEventListener('change', (e) => { shopsState.planet = e.target.value; loadShops(true); });
  $('[data-refresh="shops"]').addEventListener('click', () => loadShops(true));
  $('#shops-mine').addEventListener('click', () => shopsOpenSetup(0));
  $('#shops-grid').addEventListener('click', (e) => {
    const way = e.target.closest('[data-shopway]');
    if (way) { copyTextToClipboard(way.dataset.shopway, 'Waypoint copied — paste it in game'); return; }
    const more = e.target.closest('[data-shopmore]');
    if (more) { more.disabled = true; shopsShowAll(Number(more.dataset.shopmore)); }
  });

  const m = $('#shops-setup-modal');
  const close = () => { m.hidden = true; };
  $('#shops-cancel').addEventListener('click', close);
  bindBackdropClose(m, close);
  m.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') close();
    else if (e.key === 'Enter' && e.target.tagName === 'INPUT' && e.target.type === 'text' && e.target.id !== 'shops-f-filter') shopsSave();
  });
  $('#shops-save').addEventListener('click', shopsSave);
  $('#shops-f-vendor').addEventListener('change', (e) => { shopsReadForm(); shopsShowVendor(e.target.value); });
  $('#shops-f-planet').addEventListener('change', shopsFillCities);
  $('#shops-f-filter').addEventListener('input', shopsRenderItems);
  // a pasted "/way tatooine 3520 -4810 …" (or "3520 -4810") in X fills X and Y — and the planet when it names one
  $('#shops-f-x').addEventListener('paste', (e) => {
    const t = (e.clipboardData && e.clipboardData.getData('text')) || '';
    const nums = t.match(/-?\d+/g) || [];
    if (nums.length < 2) return;   // a lone number pastes as usual
    e.preventDefault();
    // "/wp planet x z y" carries a height in the middle; "/way planet x y" doesn't
    const [x, y] = nums.length >= 3 && /\/wp\b/i.test(t) ? [nums[0], nums[2]] : [nums[0], nums[1]];
    $('#shops-f-x').value = x; $('#shops-f-y').value = y;
    const pl = ((shopsState.mine && shopsState.mine.planets) || []).find((p) => new RegExp(`\\b${p.name.replace(/\s+/g, '\\s*')}\\b`, 'i').test(t));
    if (pl) { $('#shops-f-planet').value = pl.code; shopsFillCities(); }
  });
  $('#shops-f-items').addEventListener('change', (e) => {
    const cb = e.target.closest('[data-shopitem]');
    if (!cb) return;
    const d = shopsState.drafts.get(shopsState.cur);
    const id = Number(cb.dataset.shopitem);
    if (cb.checked) d.hidden.delete(id); else d.hidden.add(id);
    const v = shopsVendor(shopsState.cur);
    const items = (v && v.items) || [];
    $('#shops-f-count').textContent = `${fmtNum(items.filter((i) => i.in_stock && !d.hidden.has(i.id)).length)} of ${fmtNum(items.length)} will show`;
  });
}

initShops();
