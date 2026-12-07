/* Monthly recap card (Ideas #37) — your month as a seller on one shareable
   image: total sales and how it compares to last month, sales / customers /
   average sale, your top items, best customer, best day and busiest vendor.
   Data: api/sales.php?action=recap&month=YYYY-MM (includes/sales_recap.php).
   Drawn on a canvas in the same look as the WTS/WTB share card (share-card.js
   — that file stays byte-identical with the website's copy, so the recap has
   its own small painter here) and shared the same way: Copy image (clipboard,
   or the shell's copy_image_png), Save PNG (the shell's native Save dialog via
   shareHost() in resource.js) or Copy text for Discord.
   Doors in: the Recap button on My Sales and on Sales Insights. */

const RC_W = 1000;
const RC_FONT = '-apple-system, BlinkMacSystemFont, "Segoe UI", Helvetica, Arial, sans-serif';
// share-card.js tokens, so the two cards sit together in a Discord channel
const RC_C = {
  bg: '#14161d', card: '#20232d', input: '#323546', border: '#2f3442', accent: '#e24350',
  text: '#cccccc', hover: '#eeeeee', muted: '#777777', soft: '#9a9fb0', up: '#45e97e', down: '#ff7b6e', gold: '#ffd76e',
};
const rcState = { month: '', data: null, seq: 0, blob: null, dataUrl: '', text: '' };
const RC_PREFS = 'sales-recap-prefs';

function rcPrefs() {
  let p = {};
  try { p = JSON.parse(localStorage.getItem(RC_PREFS) || '{}') || {}; } catch (_) { p = {}; }
  return { who: typeof p.who === 'string' ? p.who : null, customer: p.customer !== false, vendor: p.vendor !== false };
}
function rcSavePrefs() {
  try {
    localStorage.setItem(RC_PREFS, JSON.stringify({ who: $('#rc-who').value, customer: $('#rc-show-cust').checked, vendor: $('#rc-show-vendor').checked }));
  } catch (_) { /* per-device nicety only */ }
}

// +23% / −8% against last month (null when last month had nothing to compare)
const rcChange = (now, prev) => (safeInt(prev) > 0 ? Math.round((safeInt(now) / safeInt(prev) - 1) * 100) : null);
const rcChangeText = (pct) => (pct == null ? 'first month' : pct === 0 ? 'same as last month' : `${pct > 0 ? '▲' : '▼'} ${Math.abs(pct)}% vs last month`);
const rcClean = (s) => String(s == null ? '' : s).replace(/\s+/g, ' ').trim();
const rcDay = (ymd) => { const [y, m, d] = String(ymd || '').split('-').map(Number); return y ? new Date(y, m - 1, d).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' }) : ''; };

// ---- canvas helpers (same shapes as share-card.js) ----
const rcFontOf = (weight, size) => `${weight} ${size}px ${RC_FONT}`;
function rcRR(ctx, x, y, w, h, r) {
  r = Math.min(r, h / 2, w / 2);
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}
function rcEllipsize(ctx, text, maxW) {
  if (ctx.measureText(text).width <= maxW) return text;
  let t = text;
  while (t.length > 1 && ctx.measureText(`${t}…`).width > maxW) t = t.slice(0, -1);
  return `${t}…`;
}
function rcFit(ctx, text, maxW, weight, size, min) {
  let s = size;
  ctx.font = rcFontOf(weight, s);
  while (s > min && ctx.measureText(text).width > maxW) { s -= 1; ctx.font = rcFontOf(weight, s); }
  return rcEllipsize(ctx, text, maxW);
}
function rcLabel(ctx, t, x, y, color) {
  ctx.fillStyle = color || RC_C.muted; ctx.font = rcFontOf(700, 12);
  let cx = x;
  for (const ch of t) { ctx.fillText(ch, cx, y); cx += ctx.measureText(ch).width + 1.6; }
}
function rcLoadImage(url) {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = url;
  });
}

async function rcRenderCard(d, opts) {
  const items = (d.top_items || []).slice(0, 5);
  const H = 560;
  const scale = 2;
  const canvas = document.createElement('canvas');
  canvas.width = RC_W * scale; canvas.height = H * scale;
  const ctx = canvas.getContext('2d');
  ctx.scale(scale, scale);
  // background + glow + accent bar
  ctx.fillStyle = RC_C.bg; ctx.fillRect(0, 0, RC_W, H);
  const glow = ctx.createRadialGradient(RC_W - 120, 20, 10, RC_W - 120, 20, 460);
  glow.addColorStop(0, 'rgba(226,67,80,0.15)'); glow.addColorStop(1, 'rgba(20,22,29,0)');
  ctx.fillStyle = glow; ctx.fillRect(0, 0, RC_W, H);
  ctx.fillStyle = RC_C.accent; ctx.fillRect(0, 0, RC_W, 5);
  // header: logo + name, badge on the right
  const logo = await rcLoadImage('icon.png');
  if (logo) { ctx.save(); rcRR(ctx, 28, 18, 38, 38, 9); ctx.clip(); ctx.drawImage(logo, 28, 18, 38, 38); ctx.restore(); }
  else { ctx.fillStyle = RC_C.accent; rcRR(ctx, 28, 18, 38, 38, 9); ctx.fill(); }
  ctx.fillStyle = RC_C.hover; ctx.font = rcFontOf(700, 23); ctx.fillText('SWG Tracker', 78, 45);
  ctx.font = rcFontOf(700, 13);
  const badge = d.partial ? 'MONTH SO FAR' : 'MONTHLY RECAP';
  let bw = 0; for (const ch of badge) bw += ctx.measureText(ch).width + 2;
  const bx = RC_W - 28 - (bw + 34);
  ctx.fillStyle = RC_C.accent; rcRR(ctx, bx, 17, bw + 34, 40, 20); ctx.fill();
  rcLabel(ctx, badge, bx + 17, 42, '#ffffff');
  // title: the month, and whose
  const who = rcClean(opts.who);
  ctx.fillStyle = RC_C.hover;
  ctx.fillText(rcFit(ctx, d.label || '', 520, 800, 44, 28), 28, 112);
  ctx.fillStyle = RC_C.soft;
  ctx.fillText(rcFit(ctx, who ? `${who} · a month at the vendors` : 'A month at the vendors', 520, 600, 18, 14), 28, 140);
  // total on the right of the title
  ctx.textAlign = 'right';
  ctx.fillStyle = RC_C.hover; ctx.font = rcFontOf(800, 44);
  ctx.fillText(fmtNum(safeInt(d.total)), RC_W - 28 - 34, 112);
  ctx.fillStyle = RC_C.soft; ctx.font = rcFontOf(600, 22); ctx.fillText('cr', RC_W - 28, 112);
  const ch = rcChange(d.total, d.prev && d.prev.total);
  ctx.font = rcFontOf(700, 17);
  ctx.fillStyle = ch == null ? RC_C.muted : ch >= 0 ? RC_C.up : RC_C.down;
  ctx.fillText(d.partial && ch != null ? `${rcChangeText(ch)} (so far)` : rcChangeText(ch), RC_W - 28, 140);
  ctx.textAlign = 'left';
  // the month in a sentence (AI-written when available, else the plain line)
  const line = rcClean(d.headline && d.headline.text);
  if (line) {
    ctx.fillStyle = 'rgba(226,67,80,0.10)'; rcRR(ctx, 28, 156, RC_W - 56, 36, 8); ctx.fill();
    ctx.fillStyle = RC_C.accent; ctx.font = rcFontOf(800, 16); ctx.fillText('✦', 42, 180);
    ctx.fillStyle = RC_C.text;
    ctx.fillText(rcFit(ctx, line, RC_W - 56 - 50, 600, 17, 13), 64, 180);
  }
  // KPI tiles
  const kpis = [
    ['SALES', fmtNum(safeInt(d.sales)), rcChange(d.sales, d.prev && d.prev.sales)],
    ['CUSTOMERS', fmtNum(safeInt(d.buyers)), null, safeInt(d.new_buyers) ? `${fmtNum(safeInt(d.new_buyers))} new` : ''],
    ['AVERAGE SALE', `${fmtShort(safeInt(d.avg_sale))} cr`, null],
    ['BEST DAY', d.best_day ? `${fmtShort(safeInt(d.best_day.total))} cr` : '—', null, d.best_day ? rcDay(d.best_day.date) : ''],
  ];
  const kw = (RC_W - 56 - 3 * 14) / 4;
  kpis.forEach(([lab, val, pct, sub], i) => {
    const x = 28 + i * (kw + 14), y = 206;
    ctx.fillStyle = RC_C.card; rcRR(ctx, x, y, kw, 74, 10); ctx.fill();
    rcLabel(ctx, lab, x + 14, y + 22);
    ctx.fillStyle = RC_C.hover;
    ctx.fillText(rcFit(ctx, val, kw - 28, 800, 26, 16), x + 14, y + 55);
    const note = pct != null ? `${pct >= 0 ? '▲' : '▼'} ${Math.abs(pct)}%` : (sub || '');
    if (note) {
      ctx.font = rcFontOf(600, 13);
      ctx.fillStyle = pct != null ? (pct >= 0 ? RC_C.up : RC_C.down) : RC_C.soft;
      ctx.textAlign = 'right'; ctx.fillText(rcEllipsize(ctx, note, kw / 2), x + kw - 14, y + 22); ctx.textAlign = 'left';
    }
  });
  // top items (left) with revenue bars
  const LX = 28, LW = 560, TY = 302;
  rcLabel(ctx, 'TOP ITEMS', LX, TY + 10);
  const maxT = Math.max(1, ...items.map((x) => safeInt(x.total)));
  if (!items.length) {
    ctx.fillStyle = RC_C.muted; ctx.font = rcFontOf(500, 17); ctx.fillText('No sales this month yet.', LX, TY + 44);
  }
  items.forEach((it, i) => {
    const y = TY + 26 + i * 40;
    ctx.fillStyle = i === 0 ? RC_C.gold : RC_C.soft; ctx.font = rcFontOf(800, 16);
    ctx.fillText(String(i + 1), LX, y + 18);
    ctx.font = rcFontOf(700, 16); ctx.fillStyle = RC_C.hover;
    const right = `${fmtShort(safeInt(it.total))} cr · ${fmtNum(safeInt(it.count))}×`;
    ctx.font = rcFontOf(600, 14); const rw = ctx.measureText(right).width;
    ctx.font = rcFontOf(700, 16); ctx.fillStyle = RC_C.hover;
    ctx.fillText(rcEllipsize(ctx, rcClean(it.name), LW - 30 - rw - 14), LX + 24, y + 16);
    ctx.font = rcFontOf(600, 14); ctx.fillStyle = RC_C.soft; ctx.textAlign = 'right'; ctx.fillText(right, LX + LW, y + 16); ctx.textAlign = 'left';
    ctx.fillStyle = RC_C.input; rcRR(ctx, LX + 24, y + 24, LW - 24, 6, 3); ctx.fill();
    ctx.fillStyle = i === 0 ? RC_C.accent : 'rgba(226,67,80,0.55)';
    rcRR(ctx, LX + 24, y + 24, Math.max(6, (LW - 24) * safeInt(it.total) / maxT), 6, 3); ctx.fill();
  });
  // right column: best customer, top vendor, vs last month
  const RX = 620, RW = RC_W - 28 - RX;
  ctx.fillStyle = RC_C.border; ctx.fillRect(RX - 16, TY, 1, 200);
  let y = TY;
  const block = (lab, big, sub) => {
    rcLabel(ctx, lab, RX, y + 10);
    ctx.fillStyle = RC_C.hover;
    ctx.fillText(rcFit(ctx, big, RW, 800, 24, 15), RX, y + 40);
    if (sub) { ctx.fillStyle = RC_C.soft; ctx.font = rcFontOf(500, 14); ctx.fillText(rcEllipsize(ctx, sub, RW), RX, y + 60); }
    y += 74;
  };
  const bc = d.best_customer;
  if (bc) block('BEST CUSTOMER', opts.customer ? bc.name : 'A loyal regular', `${fmtNum(safeInt(bc.count))} purchase${safeInt(bc.count) === 1 ? '' : 's'} · ${fmtShort(safeInt(bc.total))} cr`);
  if (d.top_vendor && opts.vendor) block('BUSIEST VENDOR', rcClean(d.top_vendor.name), `${fmtShort(safeInt(d.top_vendor.total))} cr`);
  if (d.prev) block(`${String(d.prev.label || 'LAST MONTH').toUpperCase()}`, `${fmtShort(safeInt(d.prev.total))} cr`, `${fmtNum(safeInt(d.prev.sales))} sales · ${fmtNum(safeInt(d.prev.buyers))} customers`);
  // footer
  ctx.fillStyle = RC_C.border; ctx.fillRect(28, H - 38, RC_W - 56, 1);
  ctx.font = rcFontOf(500, 15); ctx.fillStyle = RC_C.muted;
  ctx.fillText(d.partial ? `Month to date · made ${new Date().toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })}` : 'Sales tracked from in-game vendor mail', 28, H - 14);
  ctx.textAlign = 'right'; ctx.font = rcFontOf(600, 15); ctx.fillStyle = RC_C.accent; ctx.fillText('swgtracker.com', RC_W - 28, H - 14); ctx.textAlign = 'left';
  return canvas;
}

// Discord-ready text version
function rcText(d, opts) {
  const who = rcClean(opts.who);
  const ch = rcChange(d.total, d.prev && d.prev.total);
  const lines = [`**${who ? `${who} — ` : ''}${d.label}${d.partial ? ' (so far)' : ''} sales recap**`,
    `**${fmtNum(safeInt(d.total))} cr** from ${fmtNum(safeInt(d.sales))} sales to ${fmtNum(safeInt(d.buyers))} customers${ch == null ? '' : ` (${rcChangeText(ch)})`}`];
  if (d.headline && d.headline.text) lines.splice(1, 0, `*${rcClean(d.headline.text)}*`);
  const items = (d.top_items || []).slice(0, 5);
  if (items.length) {
    lines.push('Top items:');
    items.forEach((it, i) => lines.push(`${i + 1}. ${rcClean(it.name)} — ${fmtNum(safeInt(it.count))}× · ${fmtShort(safeInt(it.total))} cr`));
  }
  if (d.best_customer) lines.push(`Best customer: ${opts.customer ? d.best_customer.name : 'a loyal regular'} (${fmtNum(safeInt(d.best_customer.count))} purchases)`);
  if (d.best_day) lines.push(`Best day: ${rcDay(d.best_day.date)} — ${fmtShort(safeInt(d.best_day.total))} cr`);
  lines.push('https://swgtracker.com');
  return lines.join('\n');
}

// ---- dialog ----------------------------------------------------------------------
function rcModal() {
  let m = $('#rc-modal');
  if (m) return m;
  document.body.insertAdjacentHTML('beforeend', `
  <div id="rc-modal" class="key-gate" hidden>
    <div class="key-gate-card sp-card rc-card" role="dialog" aria-modal="true" aria-labelledby="rc-title">
      <div class="mm-raw-head">
        <h2 id="rc-title">Monthly recap</h2>
        <button id="rc-close" class="btn btn-icon" title="Close"><i class="fa-solid fa-xmark"></i></button>
      </div>
      <div class="rc-bar">
        <select id="rc-month" class="form-select filter-select" title="Which month"></select>
        <input id="rc-who" type="text" class="form-control filter-input" maxlength="40" placeholder="Your name or shop (optional)" autocomplete="off">
        <label class="rc-opt" title="Show your best customer's name on the card"><input type="checkbox" id="rc-show-cust"> Customer name</label>
        <label class="rc-opt" title="Show your busiest vendor on the card"><input type="checkbox" id="rc-show-vendor"> Vendor</label>
      </div>
      <div id="rc-headline" class="rc-headline" hidden></div>
      <div class="rc-img-wrap" id="rc-img"><div class="rc-rendering"><span class="spinner"></span> Loading your month…</div></div>
      <div class="inv-add-actions">
        <span id="rc-status" class="key-gate-status"></span>
        <button id="rc-copytext" class="btn btn-sm btn-outline-secondary" title="A text version for Discord"><i class="fa-regular fa-file-lines"></i> Copy text</button>
        <button id="rc-save" class="btn btn-sm btn-outline-secondary"><i class="fa-solid fa-download"></i> Save PNG</button>
        <button id="rc-copy" class="btn btn-sm btn-accent"><i class="fa-regular fa-copy"></i> Copy image</button>
      </div>
    </div>
  </div>`);
  m = $('#rc-modal');
  const close = () => { m.hidden = true; };
  $('#rc-close').addEventListener('click', close);
  bindBackdropClose(m, close);
  m.addEventListener('keydown', (e) => { if (e.key === 'Escape') close(); });
  $('#rc-month').addEventListener('change', () => rcLoad($('#rc-month').value));
  let t = null;
  $('#rc-who').addEventListener('input', () => { clearTimeout(t); t = setTimeout(() => { rcSavePrefs(); rcPaint(); }, 250); });
  ['#rc-show-cust', '#rc-show-vendor'].forEach((s) => $(s).addEventListener('change', () => { rcSavePrefs(); rcPaint(); }));
  $('#rc-copy').addEventListener('click', rcCopyImage);
  $('#rc-save').addEventListener('click', rcSaveImage);
  $('#rc-copytext').addEventListener('click', async () => {
    if (!rcState.text) return;
    try { await navigator.clipboard.writeText(rcState.text); } catch (_) {
      const ta = document.createElement('textarea');
      ta.value = rcState.text; document.body.appendChild(ta); ta.select(); document.execCommand('copy'); ta.remove();
    }
    rcDone('Text copied — paste it into Discord');
  });
  return m;
}
const rcOpts = () => ({ who: $('#rc-who').value, customer: $('#rc-show-cust').checked, vendor: $('#rc-show-vendor').checked });
function rcDone(msg) { $('#rc-status').textContent = msg; toast(msg); }
function rcButtons(on) { ['#rc-copy', '#rc-save', '#rc-copytext'].forEach((s) => { $(s).disabled = !on; }); }

function rcOpen(month = '') {
  const m = rcModal();
  const p = rcPrefs();
  $('#rc-who').value = p.who != null ? p.who : (typeof appPrefs !== 'undefined' && appPrefs.name) || '';
  $('#rc-show-cust').checked = p.customer;
  $('#rc-show-vendor').checked = p.vendor;
  $('#rc-status').textContent = '';
  m.hidden = false;
  // the 1st–3rd of a month you most likely want the month that just ended
  const now = new Date();
  let def = month;
  if (!def && now.getDate() <= 3) { const pm = new Date(now.getFullYear(), now.getMonth() - 1, 1); def = `${pm.getFullYear()}-${String(pm.getMonth() + 1).padStart(2, '0')}`; }
  rcLoad(def);
}

async function rcLoad(month) {
  const seq = ++rcState.seq;
  rcButtons(false);
  $('#rc-img').innerHTML = '<div class="rc-rendering"><span class="spinner"></span> Loading your month…</div>';
  let r;
  try { r = await apiFetch('GET', 'api/sales.php', { params: { action: 'recap', month: month || '' } }); } catch (e) { r = { ok: false, error: String(e) }; }
  if (seq !== rcState.seq) return;
  if (!r || !r.ok || !r.data || !r.data.month) {
    $('#rc-img').innerHTML = `<div class="rc-rendering">${escapeHtml((r && r.data && r.data.error) || (r && r.error) || 'The recap needs the latest swgtracker.com update.')}</div>`;
    checkAuthError(r && r.error);
    return;
  }
  rcState.data = r.data;
  rcState.month = r.data.month;
  const sel = $('#rc-month');
  const months = (r.data.months || []).includes(r.data.month) ? r.data.months : [r.data.month, ...(r.data.months || [])];
  sel.innerHTML = months.map((ym) => {
    const [y, mo] = ym.split('-').map(Number);
    return `<option value="${ym}"${ym === r.data.month ? ' selected' : ''}>${new Date(y, mo - 1, 1).toLocaleDateString('en-US', { month: 'long', year: 'numeric' })}</option>`;
  }).join('');
  rcShowHeadline(false);
  rcPaint();
  // no AI line stored yet: ask for one (Claude, from the numbers only), then redraw with it
  const ai = r.data.ai || {};
  if (!(r.data.headline && r.data.headline.ai) && ai.optin && ai.available) {
    const want = r.data.month;
    rcShowHeadline(true);
    let n = null;
    try { n = await apiFetch('POST', 'api/sales.php?action=recap_note', { data: { month: want } }); } catch (_) { n = null; }
    if (!rcState.data || rcState.data.month !== want) return;   // switched months meanwhile
    if (n && n.ok && n.data && n.data.headline && n.data.headline.text) {
      rcState.data.headline = n.data.headline;
      rcPaint();
    }
    rcShowHeadline(false);
  }
}

// the month-in-a-sentence line above the card; the wand marks an AI-written one
function rcShowHeadline(writing) {
  const el = $('#rc-headline');
  const h = rcState.data && rcState.data.headline;
  if (!el) return;
  if (writing) {
    el.innerHTML = '<i class="fa-solid fa-wand-magic-sparkles"></i> <span class="settings-sub">Writing your month in a sentence…</span>';
    el.hidden = false;
    return;
  }
  el.hidden = !(h && h.text);
  el.innerHTML = h && h.text
    ? `${h.ai ? '<i class="fa-solid fa-wand-magic-sparkles" title="Written by AI from your numbers only — no customer names are sent. Turning off the weekly AI note on Sales Insights turns this off too."></i> ' : ''}${escapeHtml(h.text)}`
    : '';
}

async function rcPaint() {
  const d = rcState.data;
  if (!d) return;
  const seq = ++rcState.seq;
  const opts = rcOpts();
  rcState.text = rcText(d, opts);
  let canvas;
  try { canvas = await rcRenderCard(d, opts); } catch (e) {
    if (seq === rcState.seq) $('#rc-img').innerHTML = '<div class="rc-rendering">Could not draw the card — Copy text still works.</div>';
    $('#rc-copytext').disabled = false;
    return;
  }
  if (seq !== rcState.seq) return;
  try { rcState.dataUrl = canvas.toDataURL('image/png'); } catch (_) { rcState.dataUrl = ''; }
  $('#rc-img').innerHTML = `<img class="rc-img" alt="${escapeHtml(d.label)} recap card" src="${rcState.dataUrl}">`;
  rcState.blob = await new Promise((res) => { try { canvas.toBlob((b) => res(b), 'image/png'); } catch (_) { res(null); } });
  if (seq !== rcState.seq) return;
  rcButtons(!!rcState.dataUrl);
}

// same fallbacks as the share wizard: web clipboard first, then the shell bridge
function rcCopyImage() {
  if (!rcState.blob && !rcState.dataUrl) return;
  let p;
  if (navigator.clipboard && navigator.clipboard.write && window.ClipboardItem && rcState.blob) {
    try { p = navigator.clipboard.write([new window.ClipboardItem({ 'image/png': rcState.blob })]); } catch (e) { p = Promise.reject(e); }
  } else p = Promise.reject(new Error('unsupported'));
  p.then(() => rcDone('Image copied — paste it into Discord'), async () => {
    const host = typeof shareHost === 'function' ? shareHost() : null;
    if (host && rcState.dataUrl) {
      try { if (await host.copyImage(rcState.dataUrl)) { rcDone('Image copied — paste it into Discord'); return; } } catch (_) { /* fall through */ }
    }
    $('#rc-status').textContent = "Couldn't copy the image here — use Save PNG, or Copy text.";
  });
}
async function rcSaveImage() {
  if (!rcState.dataUrl) return;
  const fn = `swgtracker-recap-${rcState.month}.png`;
  const host = typeof shareHost === 'function' ? shareHost() : null;
  if (host) {
    let handled = null;
    try { handled = await host.saveImage(rcState.dataUrl, fn); } catch (_) { handled = null; }
    if (typeof handled === 'string') { if (handled) rcDone(handled); return; }
  }
  const a = document.createElement('a');
  a.href = rcState.dataUrl; a.download = fn; document.body.appendChild(a); a.click(); a.remove();
}

(function rcInit() {
  const btn = (id) => `<button id="${id}" class="btn btn-sm btn-outline-secondary" title="Your month as a seller on one shareable card — top items, best customer, and how it compares to last month"><i class="fa-solid fa-calendar-check"></i> Recap</button>`;
  const sales = $('#sales-customers');
  if (sales && !$('#rc-open-sales')) {
    sales.insertAdjacentHTML('afterend', btn('rc-open-sales'));
    $('#rc-open-sales').addEventListener('click', () => rcOpen());
  }
  const ins = $('#ins-range');
  if (ins && !$('#rc-open-ins')) {
    ins.insertAdjacentHTML('afterend', btn('rc-open-ins'));
    $('#rc-open-ins').addEventListener('click', () => rcOpen());
  }
}());
