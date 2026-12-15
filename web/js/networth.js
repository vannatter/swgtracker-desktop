/* Net Worth (Ideas #84, requested by Polo) — what you're worth, and how it grows.
   api/networth.php adds up what the tracker already knows and what you type in:
     Credits    — typed in per character
     Assets     — typed in: a name + what you'd say it's worth (houses, rare loot…)
     Inventory  — My Inventory's Stocked × your Match Price, else what the item has
                  been selling for (its last 10 counted sales), else the Price Guide
     Stockpile  — My Stockpile's units × the site's eCPU (the stockpile summary's value)
   Sales and purchases are shown for context only — once sold, the credits are in
   what you typed. The site keeps one dated snapshot a day: the first visit of the
   day takes it, Record now (or any edit) refreshes today's. The chart is that line;
   the table is the same snapshots, newest first. */

const nwState = { data: null, view: 'chart', pts: [], editing: null, chars: null };

const NW_BASIS = {
  yours: 'your Match Price',
  sales: 'what it’s been selling for',
  guide: 'the Price Guide',
};

// "2026-12-14" → Date at local noon (no timezone drift on a plain day)
const nwDate = (day) => { const [y, m, d] = String(day).split('-').map(Number); return new Date(y, (m || 1) - 1, d || 1, 12); };
const nwDayShort = (day) => nwDate(day).toLocaleDateString(appDateFmt === 'intl' ? 'en-GB' : 'en-US', { month: 'short', day: 'numeric' });
const nwDayLong = (day) => nwDate(day).toLocaleDateString(appDateFmt === 'intl' ? 'en-GB' : 'en-US', { month: 'short', day: 'numeric', year: 'numeric' });
const nwDayNum = (day) => nwDate(day).toLocaleDateString(appDateFmt === 'intl' ? 'en-GB' : 'en-US', { month: '2-digit', day: '2-digit', year: '2-digit' });
const nwCr = (v) => `${fmtShort(v)} cr`;
function nwDelta(v) {
  const n = Math.round(Number(v) || 0);
  if (!n) return '<span class="nw-flat">no change</span>';
  return `<span class="${n > 0 ? 'ins-up' : 'nw-down'}">${n > 0 ? '▲' : '▼'} ${fmtShort(Math.abs(n))}</span>`;
}

async function loadNetWorth(force = false) {
  if (nwState.data && !force) renderNetWorth();
  $('#nw-loading').hidden = !!nwState.data;
  $('#nw-empty').hidden = true;
  let res;
  try { res = await apiFetch('GET', 'api/networth.php'); } catch (e) { res = { ok: false, error: String(e) }; }
  $('#nw-loading').hidden = true;
  if (!res.ok || !res.data || !res.data.now) {
    if (!nwState.data) {
      $('#nw-content').hidden = true;
      $('#nw-empty').textContent = /404|not found/i.test(String(res.error || ''))
        ? 'Net Worth needs the latest swgtracker.com update.' : `Error: ${res.error || 'failed to load'}`;
      $('#nw-empty').hidden = false;
    } else toast(res.error || 'Couldn’t refresh Net Worth', false);
    checkAuthError(res.error);
    return;
  }
  nwState.data = res.data;
  visitMark('networth');
  renderNetWorth();
}

function renderNetWorth() {
  const d = nwState.data;
  if (!d) return;
  $('#nw-content').hidden = false;
  const now = d.now;
  const hist = d.history || [];
  // the latest point before today: what "change" is measured against
  const prev = [...hist].reverse().find((h) => h.day !== d.today);
  const credits = d.items.filter((i) => i.kind === 'credits');
  const assets = d.items.filter((i) => i.kind === 'asset');
  const ib = d.basis.inventory, sb = d.basis.stockpile;
  const invCounted = ib.yours + ib.sales + ib.guide;

  const kpi = (label, val, sub, tip, cls = '') => `<div class="ins-kpi ${cls}" title="${escapeHtml(tip)}">
      <div class="ins-kpi-label">${label}</div>
      <div class="ins-kpi-val">${escapeHtml(val)}</div>
      <div class="ins-kpi-sub">${sub}</div>
    </div>`;
  $('#nw-kpis').innerHTML = [
    kpi('Net worth', nwCr(now.total),
      prev ? `${nwDelta(now.total - prev.total)} since ${escapeHtml(nwDayShort(prev.day))}` : hist.length ? 'first snapshot today' : 'no snapshots yet',
      `${fmtNum(now.total)} cr — credits + assets + inventory + stockpile`, 'nw-kpi-total'),
    kpi('Credits', nwCr(now.credits), escapeHtml(credits.length ? `typed in · ${credits.length} character${credits.length === 1 ? '' : 's'}` : 'typed in · none yet'),
      `${fmtNum(now.credits)} cr — what you've entered for each character`),
    kpi('Assets', nwCr(now.assets), escapeHtml(assets.length ? `your estimates · ${assets.length}` : 'your estimates · none yet'),
      `${fmtNum(now.assets)} cr — the value you've put on each asset`),
    kpi('Inventory', nwCr(now.inventory), escapeHtml(`${fmtNum(invCounted)} item${invCounted === 1 ? '' : 's'} priced${ib.unpriced ? ` · ${fmtNum(ib.unpriced)} not` : ''}`),
      `${fmtNum(now.inventory)} cr — My Inventory's Stocked × your Match Price, else what the item's been selling for, else the Price Guide`),
    kpi('Stockpile', nwCr(now.stockpile), escapeHtml(`${fmtShort(sb.units)} units at eCPU${sb.unpriced ? ` · ${fmtNum(sb.unpriced)} unvoted` : ''}`),
      `${fmtNum(now.stockpile)} cr — My Stockpile's units × the site's community eCPU (a guide, not a sale price)`),
  ].join('');

  // flows: context, never part of the total
  const f = d.flows || {};
  $('#nw-flows').innerHTML = `<i class="fa-solid fa-arrow-right-arrow-left"></i>
    <span>Last ${safeInt(f.days)} days: sold <b>${nwCr(f.sold)}</b> (${fmtNum(f.sales)} sale${f.sales === 1 ? '' : 's'})
    · bought <b>${nwCr(f.bought)}</b> (${fmtNum(f.purchases)} purchase${f.purchases === 1 ? '' : 's'}).</span>
    <span class="nw-muted">Not added to your net worth — what you earn lands in your credits.</span>`;

  // today's point vs what you're worth right now
  const todayPt = hist.find((h) => h.day === d.today);
  const stale = todayPt && todayPt.total !== now.total;
  $('#nw-trend-sub').innerHTML = hist.length
    ? escapeHtml(`${fmtNum(hist.length)} snapshot${hist.length === 1 ? '' : 's'} since ${nwDayLong(hist[0].day)}`)
      + (stale ? ` · <span class="nw-stale" title="Today's point was taken earlier — Record now to update it to ${escapeHtml(fmtNum(now.total))} cr">today's point is ${escapeHtml(nwCr(todayPt.total))}</span>` : '')
    : 'no snapshots yet';
  nwRenderView();
  nwRenderItems('#nw-credits', credits, 'No credits yet — <b>Add</b> what each character holds.');
  nwRenderItems('#nw-assets', assets, 'No assets yet — <b>Add</b> a house, a rare drop, anything worth counting.');
  nwRenderBasis();
}

function nwRenderView() {
  const hist = nwState.data.history || [];
  document.querySelectorAll('#nw-view button').forEach((b) => b.classList.toggle('active', b.dataset.view === nwState.view));
  $('#nw-chart-wrap').hidden = nwState.view !== 'chart';
  $('#nw-table-wrap').hidden = nwState.view !== 'table';
  const few = hist.length < 2;
  $('#nw-chart-empty').hidden = !(nwState.view === 'chart' && few);
  $('#nw-chart-empty').innerHTML = hist.length
    ? 'One snapshot so far — the line starts with the next one. Net Worth takes one a day when you open it, or press <b>Record now</b>.'
    : 'No snapshots yet — <b>Record now</b> to take the first one.';
  $('#nw-chart').hidden = few;
  if (nwState.view === 'chart') drawNwChart();
  else nwRenderTable();
}

// one line over time: x by date (snapshots skip the days you didn't open it),
// y fitted to the range so growth shows — the scale's ends are labelled
function drawNwChart() {
  const canvas = $('#nw-chart');
  nwState.pts = [];
  if (!canvas || canvas.hidden) return;
  const hist = nwState.data.history || [];
  const ctx = canvas.getContext('2d');
  const dpr = window.devicePixelRatio || 1;
  const w = canvas.clientWidth || 720;
  const h = canvas.clientHeight || 200;
  canvas.width = w * dpr; canvas.height = h * dpr;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, w, h);
  if (hist.length < 2) return;

  const padL = 8, padR = 8, padT = 16, padB = 22;
  const t = hist.map((p) => nwDate(p.day).getTime());
  const vals = hist.map((p) => p.total);
  let lo = Math.min(...vals), hi = Math.max(...vals);
  const span = hi - lo || Math.max(1, hi * 0.1);
  lo = Math.max(0, lo - span * 0.15); hi += span * 0.15;
  const t0 = t[0], t1 = t[t.length - 1] === t0 ? t0 + 1 : t[t.length - 1];
  const x = (i) => padL + ((t[i] - t0) / (t1 - t0)) * (w - padL - padR);
  const y = (v) => (h - padB) - ((v - lo) / (hi - lo)) * (h - padT - padB);

  // top / bottom gridlines with their values (the scale doesn't start at 0)
  ctx.strokeStyle = 'rgba(255,255,255,.06)';
  ctx.lineWidth = 1;
  [padT, h - padB].forEach((gy) => { ctx.beginPath(); ctx.moveTo(padL, gy); ctx.lineTo(w - padR, gy); ctx.stroke(); });
  ctx.fillStyle = 'rgba(255,255,255,.4)';
  ctx.font = '10px system-ui, sans-serif';
  ctx.textAlign = 'left';
  ctx.fillText(fmtShort(hi), padL + 2, padT - 4);
  ctx.fillText(fmtShort(lo), padL + 2, h - padB - 4);

  // area + line (Sales Insights' revenue trend style)
  ctx.beginPath();
  vals.forEach((v, i) => (i ? ctx.lineTo(x(i), y(v)) : ctx.moveTo(x(0), y(v))));
  ctx.lineTo(x(vals.length - 1), h - padB);
  ctx.lineTo(x(0), h - padB);
  ctx.closePath();
  const grad = ctx.createLinearGradient(0, padT, 0, h - padB);
  grad.addColorStop(0, 'rgba(226, 67, 80, .32)');
  grad.addColorStop(1, 'rgba(226, 67, 80, 0)');
  ctx.fillStyle = grad; ctx.fill();
  ctx.beginPath();
  vals.forEach((v, i) => (i ? ctx.lineTo(x(i), y(v)) : ctx.moveTo(x(0), y(v))));
  ctx.strokeStyle = '#e24350'; ctx.lineWidth = 1.75;
  ctx.lineJoin = 'round'; ctx.stroke();
  if (vals.length <= 60) {
    ctx.fillStyle = '#e24350';
    vals.forEach((v, i) => { ctx.beginPath(); ctx.arc(x(i), y(v), 2.5, 0, Math.PI * 2); ctx.fill(); });
  }

  // first / last dates on the axis
  ctx.fillStyle = 'rgba(255,255,255,.4)';
  ctx.textAlign = 'left'; ctx.fillText(nwDayShort(hist[0].day), x(0), h - 6);
  ctx.textAlign = 'right'; ctx.fillText(nwDayShort(hist[hist.length - 1].day), x(hist.length - 1), h - 6);

  nwState.pts = hist.map((p, i) => ({ ...p, x: x(i), y: y(p.total), prev: i ? hist[i - 1] : null }));
}

function nwChartHover(evt) {
  const pts = nwState.pts;
  const tip = $('#nw-tip');
  if (!pts.length) { tip.hidden = true; return; }
  const rect = evt.currentTarget.getBoundingClientRect();
  const mx = evt.clientX - rect.left;
  let best = pts[0], bd = Infinity;
  for (const p of pts) { const dd = Math.abs(p.x - mx); if (dd < bd) { bd = dd; best = p; } }
  tip.innerHTML = `<b>${escapeHtml(nwDayLong(best.day))}</b> — ${escapeHtml(fmtNum(best.total))} cr`
    + (best.prev ? ` · ${nwDelta(best.total - best.prev.total)}` : '');
  tip.style.left = Math.min(Math.max(best.x, 90), rect.width - 90) + 'px';
  tip.hidden = false;
}

function nwRenderTable() {
  const hist = [...(nwState.data.history || [])].reverse();
  const cell = (v) => `<td class="col-num nw-col-part" title="${escapeHtml(fmtNum(v))} cr">${escapeHtml(fmtShort(v))}</td>`;
  $('#nw-table-body').innerHTML = hist.length
    ? hist.map((p, i) => {
      const older = hist[i + 1];
      return `<tr>
        <td>${escapeHtml(nwDayNum(p.day))}</td>
        <td class="col-num nw-total-cell" title="${escapeHtml(fmtNum(p.total))} cr">${escapeHtml(fmtShort(p.total))}</td>
        <td class="col-num">${older ? nwDelta(p.total - older.total) : '<span class="stat_off">—</span>'}</td>
        ${cell(p.credits)}${cell(p.assets)}${cell(p.inventory)}${cell(p.stockpile)}
      </tr>`;
    }).join('')
    : '<tr><td colspan="7"><div class="empty-state is-compact">No snapshots yet — <b>Record now</b> to take the first one.</div></td></tr>';
}

function nwRenderItems(sel, items, empty) {
  $(sel).innerHTML = items.length
    ? items.map((i) => `<div class="nw-item" data-nwedit="${i.id}" role="button" tabindex="0" title="Edit">
        <span class="nw-item-name">${escapeHtml(i.name)}${i.notes ? `<small>${escapeHtml(i.notes)}</small>` : ''}</span>
        <span class="nw-item-val" title="${escapeHtml(fmtNum(i.value))} cr">${escapeHtml(nwCr(i.value))}</span>
        <i class="fa-solid fa-pen nw-item-edit"></i>
      </div>`).join('')
    : `<div class="empty-state is-compact">${empty}</div>`;
}

function nwRenderBasis() {
  const ib = nwState.data.basis.inventory, sb = nwState.data.basis.stockpile;
  const parts = ['yours', 'sales', 'guide'].filter((k) => ib[k])
    .map((k) => `${fmtNum(ib[k])} at ${NW_BASIS[k]} (${nwCr(ib['value_' + k])})`);
  $('#nw-inv-sub').textContent = ib.unpriced ? `${fmtNum(ib.unpriced)} with no price aren't counted` : '';
  $('#nw-inv').innerHTML = ib.top.length
    ? `<div class="nw-basis-note">${escapeHtml(parts.join(' · '))}</div>` + ib.top.map((l) => `<div class="nw-line">
        <span class="nw-line-name">${escapeHtml(l.name)}</span>
        <span class="nw-chip nw-chip-${escapeHtml(l.source)}" title="Priced at ${escapeHtml(NW_BASIS[l.source] || '')}">${escapeHtml({ yours: 'your price', sales: 'sells for', guide: 'guide' }[l.source] || '')}</span>
        <span class="nw-line-math">${escapeHtml(fmtNum(l.stocked))} × ${escapeHtml(fmtShort(l.each))}</span>
        <span class="nw-line-val" title="${escapeHtml(fmtNum(l.value))} cr">${escapeHtml(nwCr(l.value))}</span>
      </div>`).join('')
    : `<div class="empty-state is-compact">${ib.unpriced
      ? 'Nothing on your vendors has a price yet — set a <b>Match Price</b> in My Inventory, or sell a few so their price shows.'
      : 'Nothing stocked in My Inventory yet.'}</div>`;
  $('#nw-stk-sub').textContent = sb.unpriced ? `${fmtNum(sb.unpriced)} with no eCPU votes aren't counted` : '';
  $('#nw-stk').innerHTML = sb.top.length
    ? `<div class="nw-basis-note">Units × the site's community eCPU — a guide, not a sale price.</div>` + sb.top.map((l) => `<div class="nw-line nw-line-3">
        <span class="nw-line-name">${escapeHtml(l.name)}<small>${escapeHtml(l.type || '')}</small></span>
        <span class="nw-line-math">${escapeHtml(fmtShort(l.units))} × ${escapeHtml(fmtNum(l.ecpu))}</span>
        <span class="nw-line-val" title="${escapeHtml(fmtNum(l.value))} cr">${escapeHtml(nwCr(l.value))}</span>
      </div>`).join('')
    : `<div class="empty-state is-compact">${sb.unpriced ? 'None of your stockpile has an eCPU yet.' : 'Nothing in My Stockpile yet.'}</div>`;
}

async function nwPost(data, okMsg) {
  let res;
  try { res = await apiFetch('POST', 'api/networth.php', { data }); } catch (e) { res = { ok: false, error: String(e) }; }
  if (!res.ok || !res.data || !res.data.now) { toast(res.error || 'Something went wrong', false); return null; }
  nwState.data = res.data;
  visitMark('networth');
  renderNetWorth();
  if (okMsg) toast(okMsg);
  return res;
}

async function nwRecord() {
  const btn = $('#nw-record');
  btn.disabled = true;
  await nwPost({ action: 'snapshot' }, 'Recorded today’s net worth');
  btn.disabled = false;
}

// ---- add / edit dialog (credits or an asset)
async function nwCharNames() {
  if (nwState.chars) return nwState.chars;
  let res;
  try { res = await apiFetch('GET', 'api/characters.php'); } catch (_) { res = { ok: false }; }
  nwState.chars = res.ok && res.data && Array.isArray(res.data.characters) ? res.data.characters.map((c) => c.name) : [];
  return nwState.chars;
}

function nwOpen(kind, id = 0) {
  const item = id ? nwState.data.items.find((i) => i.id === id) : null;
  if (item) kind = item.kind;
  nwState.editing = { kind, id: item ? item.id : 0 };
  const credits = kind === 'credits';
  $('#nw-modal-title').textContent = `${item ? 'Edit' : 'Add'} ${credits ? 'credits' : 'asset'}`;
  $('#nw-f-name-label').textContent = credits ? 'Character' : 'Asset';
  $('#nw-f-name').placeholder = credits ? 'Who holds them' : 'e.g. Large Mustafar house, Krayt pearl';
  $('#nw-f-value-label').firstChild.textContent = credits ? 'Credits ' : 'Estimated value ';
  $('#nw-f-name').value = item ? item.name : '';
  $('#nw-f-value').value = item ? String(item.value) : '';
  $('#nw-f-notes').value = item ? item.notes : '';
  $('#nw-f-notes-field').hidden = credits;
  $('#nw-remove').hidden = !item;
  $('#nw-save').innerHTML = item ? '<i class="fa-solid fa-check"></i> Save' : '<i class="fa-solid fa-plus"></i> Add';
  $('#nw-f-msg').textContent = '';
  $('#nw-chars').innerHTML = '';
  if (credits) nwCharNames().then((names) => {
    const taken = new Set(nwState.data.items.filter((i) => i.kind === 'credits' && i.id !== nwState.editing.id).map((i) => i.name));
    $('#nw-chars').innerHTML = names.filter((n) => !taken.has(n)).map((n) => `<option value="${escapeHtml(n)}">`).join('');
  });
  $('#nw-modal').hidden = false;
  (item ? $('#nw-f-value') : $('#nw-f-name')).focus();
  if (item) $('#nw-f-value').select();
}

async function nwSave() {
  const ed = nwState.editing;
  const name = $('#nw-f-name').value.trim();
  const raw = $('#nw-f-value').value.trim();
  const value = parseAmount(raw);
  const msg = $('#nw-f-msg');
  if (!name) { msg.textContent = ed.kind === 'credits' ? 'Which character holds these?' : 'Give it a name.'; $('#nw-f-name').focus(); return; }
  if (!raw || Number.isNaN(value) || value < 0) { msg.textContent = `Couldn't read "${raw}" — try 2500000, 2.5m or 300k`; $('#nw-f-value').focus(); return; }
  const btn = $('#nw-save');
  btn.disabled = true;
  const res = await nwPost({ action: 'save', id: ed.id || undefined, kind: ed.kind, name, value: Math.round(value), notes: $('#nw-f-notes').value.trim() },
    ed.id ? 'Saved' : (ed.kind === 'credits' ? 'Credits added' : 'Asset added'));
  btn.disabled = false;
  if (res) $('#nw-modal').hidden = true;
}

async function nwRemove() {
  const ed = nwState.editing;
  const item = nwState.data.items.find((i) => i.id === ed.id);
  if (!item) return;
  $('#nw-modal').hidden = true;
  const res = await nwPost({ action: 'delete', id: item.id });
  if (res) toastAction(`Removed ${item.name}`, 'Undo', () => nwPost({ action: 'save', kind: item.kind, name: item.name, value: item.value, notes: item.notes }, 'Put back'));
}

function initNetWorth() {
  const host = document.querySelector('main.app-content');
  if (!host || $('#page-networth')) return;
  host.insertAdjacentHTML('beforeend', `
      <section id="page-networth" class="page">
        <div class="page-head">
          <h1>Net Worth</h1>
          <i class="fa-solid fa-circle-info info-tip"
             title="What you're worth, and how it grows. Credits and assets are what you type in; Inventory and Stockpile come from your tracked stock. One snapshot is kept per day — opening this page takes it, and Record now updates today's."></i>
          <button class="btn btn-icon" data-refresh="networth" title="Refresh"><i class="fa-solid fa-rotate-right"></i></button>
          <button id="nw-record" class="btn btn-sm btn-accent" title="Save what you're worth right now as today's point on the chart"><i class="fa-solid fa-camera"></i> Record now</button>
        </div>
        <div id="nw-loading" class="grid-loading" hidden><span class="spinner"></span> Loading…</div>
        <div id="nw-empty" class="grid-empty" hidden></div>
        <div id="nw-content" class="nw-scroll" hidden>
          <div class="ins-kpis nw-kpis" id="nw-kpis"></div>
          <div class="nw-flows" id="nw-flows"></div>
          <div class="ins-panel nw-panel">
            <div class="ins-panel-head">
              <h2>Growth</h2><span id="nw-trend-sub" class="ins-sub"></span>
              <div class="ins-seg" id="nw-view">
                <button type="button" data-view="chart" class="active">Chart</button>
                <button type="button" data-view="table">Table</button>
              </div>
            </div>
            <div id="nw-chart-wrap" class="ins-trend-wrap">
              <canvas id="nw-chart"></canvas>
              <div id="nw-tip" class="ins-trend-tip" hidden></div>
              <div id="nw-chart-empty" class="empty-state is-compact" hidden></div>
            </div>
            <div id="nw-table-wrap" class="nw-table-wrap" hidden>
              <table class="data-grid nw-table">
                <thead><tr><th>Date</th><th class="col-num">Net worth</th><th class="col-num">Change</th><th class="col-num">Credits</th><th class="col-num">Assets</th><th class="col-num">Inventory</th><th class="col-num">Stockpile</th></tr></thead>
                <tbody id="nw-table-body"></tbody>
              </table>
            </div>
          </div>
          <div class="ins-cols2">
            <div class="ins-panel nw-panel">
              <div class="ins-panel-head"><h2>Credits</h2><span class="ins-sub">per character, as you enter them</span>
                <button type="button" class="btn btn-sm btn-outline-secondary nw-add" data-nwadd="credits" title="Add what a character holds"><i class="fa-solid fa-plus"></i> Add</button></div>
              <div id="nw-credits" class="nw-items"></div>
            </div>
            <div class="ins-panel nw-panel">
              <div class="ins-panel-head"><h2>Valuable assets</h2><span class="ins-sub">your own estimates</span>
                <button type="button" class="btn btn-sm btn-outline-secondary nw-add" data-nwadd="asset" title="Add something worth counting"><i class="fa-solid fa-plus"></i> Add</button></div>
              <div id="nw-assets" class="nw-items"></div>
            </div>
          </div>
          <div class="ins-cols2">
            <div class="ins-panel nw-panel">
              <div class="ins-panel-head"><h2>Inventory</h2><span id="nw-inv-sub" class="ins-sub"></span>
                <button type="button" class="btn btn-sm btn-outline-secondary nw-add" data-nwgo="inventory" title="Open My Inventory">My Inventory</button></div>
              <div id="nw-inv"></div>
            </div>
            <div class="ins-panel nw-panel">
              <div class="ins-panel-head"><h2>Stockpile</h2><span id="nw-stk-sub" class="ins-sub"></span>
                <button type="button" class="btn btn-sm btn-outline-secondary nw-add" data-nwgo="stockpile" title="Open My Stockpile">My Stockpile</button></div>
              <div id="nw-stk"></div>
            </div>
          </div>
        </div>
      </section>`);
  document.body.insertAdjacentHTML('beforeend', `
  <div id="nw-modal" class="key-gate" hidden>
    <div class="key-gate-card sp-card nw-card" role="dialog" aria-modal="true" aria-labelledby="nw-modal-title">
      <h2 id="nw-modal-title">Add credits</h2>
      <label class="sp-field-label" for="nw-f-name" id="nw-f-name-label">Character</label>
      <input id="nw-f-name" type="text" class="form-control filter-input settings-input-wide" maxlength="120" autocomplete="off" list="nw-chars">
      <datalist id="nw-chars"></datalist>
      <label class="sp-field-label" for="nw-f-value" id="nw-f-value-label">Credits <span class="settings-sub">300k, 2.5m and 1.2b work too</span></label>
      <input id="nw-f-value" type="text" class="form-control filter-input settings-input-wide" inputmode="decimal" placeholder="e.g. 2.5m">
      <div id="nw-f-notes-field">
        <label class="sp-field-label" for="nw-f-notes">Notes <span class="settings-sub">optional</span></label>
        <input id="nw-f-notes" type="text" class="form-control filter-input settings-input-wide" maxlength="255" autocomplete="off" placeholder="Where it is, how you priced it">
      </div>
      <div class="stk-note-actions">
        <button id="nw-remove" class="btn btn-sm btn-outline-danger nw-remove" hidden><i class="fa-solid fa-trash-can"></i> Remove</button>
        <span id="nw-f-msg" class="key-gate-status"></span>
        <button id="nw-cancel" class="btn btn-sm btn-outline-secondary">Cancel</button>
        <button id="nw-save" class="btn btn-sm btn-accent"><i class="fa-solid fa-plus"></i> Add</button>
      </div>
    </div>
  </div>`);

  $('[data-refresh="networth"]').addEventListener('click', () => loadNetWorth(true));
  $('#nw-record').addEventListener('click', nwRecord);
  $('#nw-view').addEventListener('click', (e) => {
    const b = e.target.closest('button[data-view]');
    if (!b || !nwState.data) return;
    nwState.view = b.dataset.view;
    try { localStorage.setItem('nw-view', nwState.view); } catch (_) { /* ignore */ }
    nwRenderView();
  });
  try { if (localStorage.getItem('nw-view') === 'table') nwState.view = 'table'; } catch (_) { /* ignore */ }
  const page = $('#page-networth');
  page.addEventListener('click', (e) => {
    const add = e.target.closest('[data-nwadd]');
    if (add) { nwOpen(add.dataset.nwadd); return; }
    const go = e.target.closest('[data-nwgo]');
    if (go) { showPage(go.dataset.nwgo); return; }
    const row = e.target.closest('[data-nwedit]');
    if (row) nwOpen('', safeInt(row.dataset.nwedit));
  });
  page.addEventListener('keydown', (e) => {
    const row = e.target.closest('[data-nwedit]');
    if (row && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); nwOpen('', safeInt(row.dataset.nwedit)); }
  });
  const canvas = $('#nw-chart');
  canvas.addEventListener('mousemove', nwChartHover);
  canvas.addEventListener('mouseleave', () => { $('#nw-tip').hidden = true; });
  window.addEventListener('resize', () => {
    if (page.classList.contains('active') && nwState.data && nwState.view === 'chart') drawNwChart();
  });

  const m = $('#nw-modal');
  const close = () => { m.hidden = true; };
  $('#nw-cancel').addEventListener('click', close);
  $('#nw-save').addEventListener('click', nwSave);
  $('#nw-remove').addEventListener('click', nwRemove);
  bindBackdropClose(m, close);
  m.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') close();
    else if (e.key === 'Enter' && e.target.tagName === 'INPUT') { e.preventDefault(); nwSave(); }
  });
}

initNetWorth();
document.addEventListener('DOMContentLoaded', () => {
  if (typeof PAGE_LOADERS !== 'undefined') PAGE_LOADERS.networth = () => loadNetWorth();
});
// stock and sales change all the time — a visit re-reads unless the last read is fresh
document.addEventListener('page:show', (e) => {
  if (e.detail?.key !== 'networth' || !nwState.data) return;
  if (!visitFresh('networth', 60 * 1000)) loadNetWorth(true);
  else if (nwState.view === 'chart') drawNwChart();   // the canvas measured 0 while hidden
});
