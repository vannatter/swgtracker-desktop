/* Tell regulars it's back (Ideas #33) — when a sold-out item is restocked, the
   customers who bought it before, ready to paste into an in-game mail.
   api/inventory.php?action=buyers&id=N: one row per customer (first name — what
   in-game mail addresses by), from the sales counted toward the item and its
   variants plus same-name sales from before it was tracked.
   Doors in:
   - restocking an item from 0 (or oversold) to something on My Inventory —
     the inline Stocked editor and edit mode call regOnRestock(), which offers
     "Tell them" in a toast when anyone has bought it before
   - the item's Sales dialog (click its sales count): "Tell regulars"
   The dialog: tick who to mail (bought within / bought at least N times),
   Copy names puts "Name1; Name2; …" on the clipboard for the mail's To field,
   and Copy message copies a short note you can edit (remembered per device). */

const REG_MSG_KEY = 'regulars-message';
const REG_MSG_DEFAULT = '{item} is back in stock! Thanks for buying from me before — come grab one while they last.';
const regState = { item: null, buyers: [], off: new Set() };

async function regFetch(id) {
  try { return await apiFetch('GET', 'api/inventory.php', { params: { action: 'buyers', id: safeInt(id) } }); } catch (e) { return { ok: false, error: String(e) }; }
}

// inventory.js: a Stocked edit just saved — sold out (≤ 0) to in stock (> 0)?
async function regOnRestock(item, before, after) {
  if (!item || safeInt(before) > 0 || safeInt(after) <= 0) return;
  const r = await regFetch(item.id);
  const n = (r && r.ok && r.data && r.data.buyers || []).length;
  if (!n) return;
  const name = String(item.item_name || 'It').replace(/\s+/g, ' ').trim();
  toastAction(`${name} is back — ${n} customer${n === 1 ? '' : 's'} bought it before`, 'Tell them', () => regOpen(item, r.data));
}

function regModal() {
  let m = $('#reg-modal');
  if (m) return m;
  document.body.insertAdjacentHTML('beforeend', `
  <div id="reg-modal" class="key-gate" hidden>
    <div class="key-gate-card sp-card cust-card reg-card" role="dialog" aria-modal="true" aria-labelledby="reg-title">
      <div class="mm-raw-head">
        <h2 id="reg-title">Tell your regulars it's back</h2>
        <button id="reg-close" class="btn btn-icon" title="Close"><i class="fa-solid fa-xmark"></i></button>
      </div>
      <div class="settings-hint" id="reg-hint"></div>
      <div class="cust-bar">
        <span>Bought within</span>
        <select id="reg-days" class="form-select filter-select cust-days">
          <option value="30">30 days</option><option value="90">90 days</option><option value="180">180 days</option>
          <option value="365">a year</option><option value="0" selected>All time</option>
        </select>
        <span>at least</span>
        <input id="reg-min" type="number" class="form-control filter-input cust-min" value="1" min="1">
        <span>times</span>
        <span id="reg-count" class="settings-sub"></span>
      </div>
      <div id="reg-body" class="inv-sales-box">Loading…</div>
      <label class="sp-field-label" for="reg-msg">Message <span class="settings-sub">— {item} becomes the item's name</span></label>
      <textarea id="reg-msg" class="form-control reg-msg" rows="3" maxlength="500"></textarea>
      <div class="inv-add-actions">
        <span id="reg-status" class="key-gate-status"></span>
        <button id="reg-copymsg" class="btn btn-sm btn-outline-secondary"><i class="fa-regular fa-envelope"></i> Copy message</button>
        <button id="reg-copy" class="btn btn-sm btn-accent"><i class="fa-solid fa-copy"></i> Copy names</button>
      </div>
    </div>
  </div>`);
  m = $('#reg-modal');
  const close = () => { m.hidden = true; };
  $('#reg-close').addEventListener('click', close);
  bindBackdropClose(m, close);
  m.addEventListener('keydown', (e) => { if (e.key === 'Escape') close(); });
  $('#reg-days').addEventListener('change', regRender);
  $('#reg-min').addEventListener('input', regRender);
  $('#reg-body').addEventListener('change', (e) => {
    const cb = e.target.closest('[data-regname]');
    if (cb) { if (cb.checked) regState.off.delete(cb.dataset.regname); else regState.off.add(cb.dataset.regname); regRender(); return; }
    if (e.target.id === 'reg-all') {
      regVisible().forEach((b) => { if (e.target.checked) regState.off.delete(b.name); else regState.off.add(b.name); });
      regRender();
    }
  });
  $('#reg-msg').addEventListener('input', () => { try { localStorage.setItem(REG_MSG_KEY, $('#reg-msg').value); } catch (_) {} });
  $('#reg-copy').addEventListener('click', async () => {
    const names = regVisible().filter((b) => !regState.off.has(b.name)).map((b) => b.name);
    if (!names.length) { $('#reg-status').textContent = 'Tick at least one customer.'; return; }
    // "; " separates names in the in-game mail's To field
    await copyTextToClipboard(names.join('; '), `Copied ${names.length} name${names.length === 1 ? '' : 's'} — paste them into the mail's To field`);
    $('#reg-status').textContent = `${names.length} name${names.length === 1 ? '' : 's'} copied.`;
  });
  $('#reg-copymsg').addEventListener('click', async () => {
    const item = String((regState.item && regState.item.item_name) || '').replace(/\s+/g, ' ').trim();
    const text = ($('#reg-msg').value || REG_MSG_DEFAULT).replace(/\{item\}/g, item);
    await copyTextToClipboard(text, 'Message copied — paste it into the mail');
    $('#reg-status').textContent = 'Message copied.';
  });
  return m;
}

function regVisible() {
  const days = safeInt($('#reg-days').value);
  const min = Math.max(1, safeInt($('#reg-min').value) || 1);
  const since = days ? Math.floor(Date.now() / 1000) - days * 86400 : 0;
  return regState.buyers.filter((b) => safeInt(b.purchases) >= min && safeInt(b.last_ts) >= since);
}

function regRender() {
  const rows = regVisible();
  const on = rows.filter((b) => !regState.off.has(b.name));
  $('#reg-count').textContent = `${on.length} of ${regState.buyers.length} selected`;
  $('#reg-copy').disabled = !on.length;
  $('#reg-body').innerHTML = rows.length
    ? `<table class="inv-sales-table"><thead><tr>
        <th class="reg-cb"><input type="checkbox" id="reg-all" ${on.length === rows.length ? 'checked' : ''} title="All / none"></th>
        <th>Customer</th><th class="col-num">Bought</th><th class="col-num">Spent</th><th>Last bought</th>
      </tr></thead><tbody>${rows.map((b) => `<tr>
        <td class="reg-cb"><input type="checkbox" data-regname="${escapeHtml(b.name)}" ${regState.off.has(b.name) ? '' : 'checked'}></td>
        <td>${escapeHtml(b.full_name || b.name)}</td>
        <td class="col-num">${fmtNum(safeInt(b.purchases))}×</td>
        <td class="col-num sale-amount">${fmtNum(safeInt(b.total))} cr</td>
        <td>${fmtAgoTip(safeInt(b.last_ts))}</td>
      </tr>`).join('')}</tbody></table>`
    : `<div class="empty-state is-compact">${regState.buyers.length ? 'Nobody matches these filters — try a longer window.' : 'No one has bought this item yet.'}</div>`;
}

async function regOpen(item, data = null) {
  if (!item) return;
  const m = regModal();
  regState.item = item;
  regState.buyers = [];
  regState.off = new Set();
  const name = String(item.item_name || '').replace(/\s+/g, ' ').trim();
  $('#reg-hint').innerHTML = `Everyone who has bought <b>${escapeHtml(name)}</b> from you. Copy the names into an in-game mail's To field, then paste the message.`;
  let msg = null;
  try { msg = localStorage.getItem(REG_MSG_KEY); } catch (_) { msg = null; }
  $('#reg-msg').value = msg || REG_MSG_DEFAULT;
  $('#reg-status').textContent = '';
  $('#reg-body').innerHTML = 'Loading…';
  $('#reg-count').textContent = '';
  m.hidden = false;
  const r = data ? { ok: true, data } : await regFetch(item.id);
  if (regState.item !== item) return;
  if (!r || !r.ok || !r.data || !Array.isArray(r.data.buyers)) {
    $('#reg-body').innerHTML = `<div class="empty-state is-compact">${escapeHtml((r && r.data && r.data.error) || 'This needs the latest swgtracker.com update.')}</div>`;
    $('#reg-copy').disabled = true;
    return;
  }
  regState.buyers = r.data.buyers;
  regRender();
}

(function regInit() {
  const close = $('#inv-sales-close');
  if (!close || $('#reg-from-sales')) return;
  close.insertAdjacentHTML('beforebegin', '<button id="reg-from-sales" class="btn btn-sm btn-outline-secondary reg-from-sales" title="Back in stock? Get everyone who bought this before, ready for an in-game mail"><i class="fa-solid fa-bullhorn"></i> Tell regulars</button>');
  $('#reg-from-sales').addEventListener('click', () => {
    const it = typeof invState !== 'undefined' ? invState.salesItem : null;
    if (it) regOpen(it);
  });
}());
