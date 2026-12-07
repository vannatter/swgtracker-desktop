/* Where it sells best (Ideas #38) — for the item picked on Sales Insights →
   Pricing, which places move it fastest, pooled from every seller's sales on
   swgtracker.com. api/sales.php?action=where&item=NAME (includes/sales_where.php).
   Anonymous and aggregate-only: the site sends nothing until at least
   min_sellers different players sell the item, lists a place only once that
   many sell it there, and pools or hides the rest — so no figure points at one
   seller. "Place" is what the sale mail says (a city or region); the mail
   doesn't name the planet. Ranked by sales per seller per week, so a crowded
   place doesn't win on headcount alone. */

const wsbState = { item: '', cache: new Map(), seq: 0 };

function wsbRowHtml(p, top, max, other) {
  const w = max > 0 ? Math.max(3, Math.round(Number(p.per_week) / max * 100)) : 0;
  const rate = Number(p.per_week);
  const rateTxt = rate >= 10 ? Math.round(rate) : rate >= 1 ? rate.toFixed(1).replace(/\.0$/, '') : rate.toFixed(2);
  return `<tr class="${top ? 'wsb-top' : ''}${other ? ' wsb-other' : ''}">
    <td class="col-name">${top ? '<i class="fa-solid fa-trophy wsb-trophy" title="Moves it fastest"></i> ' : ''}${escapeHtml(p.place)}${other ? ` <span class="settings-sub">(${fmtNum(safeInt(p.places))} places)</span>` : ''}</td>
    <td class="wsb-barcell"><span class="wsb-bar"><span style="width:${w}%"></span></span></td>
    <td class="stat" title="Sales per seller per week there">${rateTxt}/wk</td>
    <td class="stat" title="Middle selling price there">${fmtShort(safeInt(p.median_price))} cr</td>
    <td class="stat">${fmtNum(safeInt(p.sales))}</td>
    <td class="stat">${fmtNum(safeInt(p.sellers))}</td>
  </tr>`;
}

function wsbRender(d) {
  const body = $('#wsb-body');
  const sub = $('#wsb-sub');
  if (!body) return;
  const span = safeInt(d.days) >= 365 ? 'the last year' : `the last ${safeInt(d.days)} days`;
  if (!d.enough) {
    sub.textContent = '';
    body.innerHTML = `<div class="empty-state is-compact">Not enough sellers yet — fewer than ${safeInt(d.min_sellers)} players have sold
      <b>${escapeHtml(d.item)}</b> on swgtracker.com lately. To keep everyone's sales private, places only show once
      ${safeInt(d.min_sellers)} or more sellers have sold the same item.</div>`;
    return;
  }
  sub.textContent = `${fmtNum(safeInt(d.sellers))} sellers · ${fmtNum(safeInt(d.sales))} sales · ${span}`;
  const rows = [...(d.places || [])];
  const max = Math.max(0, ...rows.map((p) => Number(p.per_week)), d.other ? Number(d.other.per_week) : 0);
  const hidden = safeInt(d.hidden_places);
  const note = !rows.length
    ? `No single place has ${safeInt(d.min_sellers)} sellers of this item yet, so places aren't split out — here's how it sells everywhere combined.`
    : hidden ? `${fmtNum(hidden)} smaller place${hidden === 1 ? '' : 's'} left out to keep sellers private.` : '';
  body.innerHTML = `<table class="data-grid wsb-table"><thead><tr>
      <th class="col-name">Place</th><th></th>
      <th class="stat" title="Sales per seller per week — how fast it moves there">Speed</th>
      <th class="stat">Typical price</th><th class="stat">Sales</th><th class="stat">Sellers</th>
    </tr></thead><tbody>
      ${rows.map((p, i) => wsbRowHtml(p, i === 0 && rows.length > 1, max)).join('')}
      ${d.other ? wsbRowHtml({ ...d.other, place: rows.length ? 'Other places' : 'All places' }, false, max, true) : ''}
    </tbody></table>
    ${note ? `<div class="settings-sub wsb-note">${escapeHtml(note)}</div>` : ''}
    <div class="settings-sub wsb-note"><i class="fa-solid fa-user-shield"></i> Combined from every seller on swgtracker.com — no names, and a place only shows once ${safeInt(d.min_sellers)}+ sellers sell there.</div>`;
}

async function wsbLoad(item) {
  const panel = $('#wsb-panel');
  if (!panel) return;
  wsbState.item = item || '';
  panel.hidden = !item;
  if (!item) return;
  $('#wsb-item').textContent = item.replace(/\s+/g, ' ').trim();
  const hit = wsbState.cache.get(item);
  if (hit && Date.now() - hit.at < 10 * 60 * 1000) { wsbRender(hit.data); return; }
  const seq = ++wsbState.seq;
  $('#wsb-body').innerHTML = '<div class="settings-sub"><span class="spinner"></span> Looking across all sellers…</div>';
  $('#wsb-sub').textContent = '';
  let r;
  try { r = await apiFetch('GET', 'api/sales.php', { params: { action: 'where', item } }); } catch (e) { r = { ok: false, error: String(e) }; }
  if (seq !== wsbState.seq) return;
  if (!r || !r.ok || !r.data || r.data.enough === undefined) {
    $('#wsb-body').innerHTML = `<div class="empty-state is-compact">${escapeHtml((r && r.data && r.data.error) || 'Where it sells best needs the latest swgtracker.com update.')}</div>`;
    return;
  }
  wsbState.cache.set(item, { at: Date.now(), data: r.data });
  wsbRender(r.data);
}

(function wsbInit() {
  const pane = document.querySelector('[data-inspane="pricing"]');
  if (!pane || $('#wsb-panel')) return;
  pane.insertAdjacentHTML('beforeend', `
    <div class="ins-panel" id="wsb-panel" hidden>
      <div class="ins-panel-head">
        <h2><i class="fa-solid fa-map-location-dot"></i> Where it sells best</h2>
        <span class="ins-sub"><span id="wsb-item"></span> · <span id="wsb-sub"></span></span>
      </div>
      <div class="ins-panel-body" id="wsb-body"></div>
    </div>`);
}());
