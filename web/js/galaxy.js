/* Galaxy — server-wide data views ported from the website: Cities, Guilds,
   Wealth, GCW, Professions, Titles. All read-only, all from public endpoints
   on swgtracker.com (api/cities.php, guilds.php, wealth.php, gcw.php,
   professions.php, titles.php) via the generic apiFetch gateway. */

// ---- shared helpers ----
const gxNum = (n) => Number(n || 0).toLocaleString();
// compact credits for cramped axis labels: 1.2B / 465M / 12K
function gxCompact(n) {
  const v = Number(n) || 0, a = Math.abs(v);
  if (a >= 1e9) return (v / 1e9).toFixed(a >= 1e10 ? 0 : 1) + 'B';
  if (a >= 1e6) return (v / 1e6).toFixed(a >= 1e7 ? 0 : 1) + 'M';
  if (a >= 1e3) return (v / 1e3).toFixed(a >= 1e4 ? 0 : 1) + 'K';
  return String(Math.round(v));
}
// downsample an array to at most `max` evenly-spaced points (keeps endpoints)
function gxDownsample(arr, max = 80) {
  const n = arr.length;
  if (n <= max) return arr.slice();
  const out = [];
  for (let i = 0; i < max; i++) out.push(arr[Math.floor(i * (n - 1) / (max - 1))]);
  return out;
}
function gxAgo(ts) {
  if (!ts) return '';
  const s = Math.floor(Date.now() / 1000 - Number(ts));
  if (s < 60) return 'just now';
  const m = Math.floor(s / 60); if (m < 60) return `${m}m ago`;
  const h = Math.floor(m / 60); if (h < 24) return `${h}h ago`;
  const d = Math.floor(h / 24); if (d < 30) return `${d}d ago`;
  const mo = Math.floor(d / 30); return mo < 12 ? `${mo}mo ago` : `${Math.floor(mo / 12)}y ago`;
}
function gxUpdated(sel, ts) {
  const el = $(sel);
  if (el) el.textContent = ts ? `updated ${gxAgo(ts)}` : '';
}
// tiny inline-SVG sparkline from an array of numbers
function gxSpark(vals, { w = 260, h = 44, color = 'var(--accent)', fill = false } = {}) {
  const nums = (vals || []).map(Number).filter((n) => !Number.isNaN(n));
  if (nums.length < 2) return '';
  const min = Math.min(...nums), max = Math.max(...nums), span = (max - min) || 1;
  const pts = nums.map((v, i) => {
    const x = (i / (nums.length - 1)) * (w - 2) + 1;
    const y = h - 1 - ((v - min) / span) * (h - 2);
    return `${x.toFixed(1)},${y.toFixed(1)}`;
  });
  const area = fill ? `<polygon points="1,${h} ${pts.join(' ')} ${w - 1},${h}" fill="${color}" opacity="0.12"/>` : '';
  return `<svg class="gx-spark" viewBox="0 0 ${w} ${h}" preserveAspectRatio="none" width="100%" height="${h}">
    ${area}<polyline points="${pts.join(' ')}" fill="none" stroke="${color}" stroke-width="1.5" stroke-linejoin="round"/></svg>`;
}
// multi-series inline-SVG line chart with y-axis labels, gridlines, legend, and
// hover (vertical cursor + value tooltip). `opts.w` should be the container's
// pixel width so the viewBox matches 1:1 and text/strokes aren't upscaled.
function gxLineChart(series, opts = {}) {
  const w = Math.max(280, opts.w || 580), h = opts.h || 200, padL = 46, padR = 10, padT = 10, padB = opts.xTicks ? 22 : 6;
  const all = series.filter((s) => !s.hidden).flatMap((s) => [...(s.values || []), ...(s.range ? [...(s.range.lo || []), ...(s.range.hi || [])] : [])])
    .filter((v) => v != null).map(Number).filter((v) => !Number.isNaN(v));
  if (all.length < 2) return '<div class="settings-sub">not enough history yet</div>';
  let min = Math.min(...all), max = Math.max(...all);
  if (min === max) { min = Math.max(0, min - 1); max += 1; }
  // zero: counts (players online, accounts) sit on a 0 baseline with round ticks, so a
  // 413 → 318 month reads as the ~25% dip it is instead of a cliff (zeddco)
  if (opts.zero) {
    const raw = Math.max(max, 1) / 4, p = 10 ** Math.floor(Math.log10(raw)), f = raw / p;
    min = 0; max = 4 * p * [1, 1.25, 1.5, 2, 2.5, 3, 4, 5, 6, 7.5, 8, 10].find((x) => f <= x);
  }
  // nice: a tight axis on round steps (ratios like hours per player, where 0 would flatten the swings)
  if (opts.nice && !opts.zero) {
    const lo = min, hi = max;
    let step = (hi - lo) / 4;
    const p = 10 ** Math.floor(Math.log10(step)), f = step / p;
    step = p * [1, 2, 2.5, 5, 10].find((x) => f <= x);
    min = Math.floor(lo / step) * step;
    while (min + 4 * step < hi) step = p * [1, 2, 2.5, 5, 10, 20].find((x) => x * p > step);
    max = min + 4 * step;
    if (min < 0 && lo >= 0) { min = 0; max = 4 * step; }
  }
  const span = (max - min) || 1;
  const iw = w - padL - padR, ih = h - padT - padB;
  const n = Math.max(...series.map((s) => (s.values || []).length));
  // band: one slot per point (bar charts) — points sit in the middle of their slot
  const band = !!opts.band || series.some((s) => s.bars);
  const xAt = (i) => band ? padL + ((i + 0.5) / Math.max(1, n)) * iw : padL + (n <= 1 ? 0 : (i / (n - 1)) * iw);
  // invert flips the axis (used by the rank "bump" chart so #1 sits at the top)
  const yAt = (v) => opts.invert
    ? padT + ((v - min) / span) * ih
    : padT + ih - ((v - min) / span) * ih;
  const ticks = 4;
  let grid = '';
  for (let t = 0; t <= ticks; t++) {
    const val = min + (span * t / ticks);
    const yy = yAt(val);
    grid += `<line x1="${padL}" y1="${yy.toFixed(1)}" x2="${w - padR}" y2="${yy.toFixed(1)}" class="gx-grid"/>`;
    const yl = opts.yFormat ? opts.yFormat(val) : Math.round(val).toLocaleString();
    grid += `<text x="${padL - 6}" y="${(yy + 3).toFixed(1)}" class="gx-ylabel">${yl}</text>`;
  }
  // series.bars: columns from the baseline, 2px gaps, rounded tops; series.faint[i] dims a column
  // (a day with no real count, carried from the day before)
  const base = yAt(min);
  const slot = iw / Math.max(1, n), gap = slot >= 5 ? 2 : slot >= 3 ? 1 : 0, bw = Math.max(0.6, slot - gap);
  const bars = series.filter((s) => s.bars && !s.hidden).map((s) => (s.values || []).map((v, i) => {
    if (v == null || Number.isNaN(Number(v))) return '';
    const x = padL + i * slot + gap / 2, y = Math.min(base - 0.5, yAt(Number(v))), r = Math.min(3, bw / 2, base - y);
    const d = `M${x.toFixed(1)},${base.toFixed(1)}V${(y + r).toFixed(1)}Q${x.toFixed(1)},${y.toFixed(1)} ${(x + r).toFixed(1)},${y.toFixed(1)}H${(x + bw - r).toFixed(1)}Q${(x + bw).toFixed(1)},${y.toFixed(1)} ${(x + bw).toFixed(1)},${(y + r).toFixed(1)}V${base.toFixed(1)}Z`;
    return `<path d="${d}" fill="${s.color}"${s.faint && s.faint[i] ? ' class="gx-bar-faint"' : ''}/>`;
  }).join('')).join('');
  const paths = series.filter((s) => !s.bars && !s.hidden).map((s) => {
    const pts = (s.values || []).map((v, i) => (v == null || Number.isNaN(Number(v))) ? null : `${xAt(i).toFixed(1)},${yAt(Number(v)).toFixed(1)}`).filter(Boolean);
    if (pts.length < 2) return '';
    const area = s.fill ? `<polygon points="${padL},${h - padB} ${pts.join(' ')} ${(w - padR).toFixed(1)},${h - padB}" fill="${s.color}" opacity="0.1"/>` : '';
    // series.range {lo, hi}: a shaded band (the usual range) under the series' own line;
    // series.dash draws that line dashed, series.width sets its weight
    let rng = '';
    if (s.range) {
      const top = [], bot = [];
      (s.values || []).forEach((_, i) => {
        const lo = s.range.lo[i], hi = s.range.hi[i];
        if (lo == null || hi == null) return;
        top.push(`${xAt(i).toFixed(1)},${yAt(Number(hi)).toFixed(1)}`); bot.unshift(`${xAt(i).toFixed(1)},${yAt(Number(lo)).toFixed(1)}`);
      });
      if (top.length > 1) rng = `<polygon points="${top.join(' ')} ${bot.join(' ')}" fill="${s.color}" opacity="0.16"/>`;
    }
    // series.halo rings the line in the surface color so it reads on top of bars (series.swatch: the legend/tooltip color when the line's own color wouldn't show)
    const halo = s.halo ? `<polyline points="${pts.join(' ')}" fill="none" stroke="var(--bg-secondary)" stroke-width="${(s.width || 1.6) + 3}" stroke-linejoin="round" stroke-linecap="round"/>` : '';
    return `${rng}${area}${halo}<polyline points="${pts.join(' ')}" fill="none" stroke="${s.color}" stroke-width="${s.width || 1.6}" stroke-linejoin="round"${s.halo ? ' stroke-linecap="round"' : ''}${s.dash ? ' stroke-dasharray="4 4"' : ''}/>`;
  }).join('');
  // opts.xTicks: [{ i, label?, line? }] — a time axis under the plot and hairlines at boundaries
  let xaxis = '';
  (opts.xTicks || []).forEach((t) => {
    const x = xAt(t.i);
    if (t.line) xaxis += `<line x1="${x.toFixed(1)}" y1="${padT}" x2="${x.toFixed(1)}" y2="${h - padB}" class="gx-xgrid"/>`;
    if (t.label) xaxis += `<text x="${Math.min(w - padR - 14, Math.max(padL + 14, x)).toFixed(1)}" y="${h - 6}" class="gx-xlabel">${escapeHtml(t.label)}</text>`;
  });
  // series.dot: a "now" marker on the series' last point
  const dots = series.filter((s) => s.dot).map((s) => {
    const vals = s.values || [];
    let i = vals.length - 1;
    while (i >= 0 && (vals[i] == null || Number.isNaN(Number(vals[i])))) i--;
    if (i < 0) return '';
    const cx = xAt(i).toFixed(1), cy = yAt(Number(vals[i])).toFixed(1);
    return `<circle class="gx-dot-halo" cx="${cx}" cy="${cy}" r="4" fill="${s.color}"/><circle class="gx-dot" cx="${cx}" cy="${cy}" r="4" fill="${s.color}"/>`;
  }).join('');
  // series.hidden: shown in the hover tooltip only (not drawn, no legend, not on the axis)
  const legend = opts.noLegend ? '' : series.filter((s) => s.name && !s.hidden).map((s) => `<span class="gx-legend-item"><span class="gx-legend-sw" style="background:${s.swatch || s.color}"></span>${escapeHtml(s.name)}</span>`).join('');
  const meta = { w, h, padL, padR, padT, padB, min, max, n, band, labels: opts.labels || [], series: series.map((s) => ({ name: s.name || '', color: s.swatch || s.color, values: s.values || [], range: s.range || null })) };
  return `${legend ? `<div class="gx-legend">${legend}</div>` : ''}<div class="gx-chartwrap">
    <svg class="gx-linechart" viewBox="0 0 ${w} ${h}" width="100%" height="${h}" preserveAspectRatio="none" data-gxmeta='${escapeHtml(JSON.stringify(meta))}'>
      ${grid}${xaxis}${bars}${paths}${dots}
      <line class="gx-cursor" x1="0" y1="${padT}" x2="0" y2="${h - padB}" style="display:none"/>
    </svg>
    <div class="gx-tip" hidden></div>
  </div>`;
}
// one delegated hover handler for every line chart
let gxChartHoverWired = false;
function gxInitChartHover() {
  if (gxChartHoverWired) return;
  gxChartHoverWired = true;
  document.addEventListener('mousemove', (e) => {
    const svg = e.target.closest ? e.target.closest('.gx-linechart') : null;
    if (!svg || !svg.dataset.gxmeta) return;
    let m; try { m = JSON.parse(svg.dataset.gxmeta); } catch (_) { return; }
    const rect = svg.getBoundingClientRect();
    const scale = rect.width / m.w;
    const vx = (e.clientX - rect.left) / scale;
    const iw = m.w - m.padL - m.padR, ih = m.h - m.padT - m.padB;
    const frac = Math.min(1, Math.max(0, (vx - m.padL) / (iw || 1)));
    const idx = m.band ? Math.min(m.n - 1, Math.floor(frac * m.n)) : Math.round(frac * (m.n - 1));
    const cx = m.band ? m.padL + ((idx + 0.5) / m.n) * iw : m.padL + (m.n <= 1 ? 0 : (idx / (m.n - 1)) * iw);
    const cursor = svg.querySelector('.gx-cursor');
    if (cursor) { cursor.setAttribute('x1', cx); cursor.setAttribute('x2', cx); cursor.style.display = ''; }
    const wrap = svg.closest('.gx-chartwrap'); const tip = wrap && wrap.querySelector('.gx-tip');
    if (!tip) return;
    const lines = m.series.filter((s) => s.values[idx] != null && !Number.isNaN(Number(s.values[idx])))
      .map((s) => `<span class="gx-tip-row"><span class="gx-tip-sw" style="background:${s.color}"></span>${s.name ? escapeHtml(s.name) + ' ' : ''}<b>${Number(s.values[idx]).toLocaleString()}</b>${s.range && s.range.lo[idx] != null ? ` <span class="gx-tip-range">(${Number(s.range.lo[idx]).toLocaleString()}–${Number(s.range.hi[idx]).toLocaleString()})</span>` : ''}</span>`).join('');
    tip.innerHTML = `${m.labels[idx] ? `<div class="gx-tip-label">${escapeHtml(m.labels[idx])}</div>` : ''}${lines}`;
    tip.hidden = false;
    // follow the mouse (offset to the bottom-right, flipped near the right edge)
    const wrapRect = wrap.getBoundingClientRect();
    let tx = e.clientX - wrapRect.left + 14;
    let ty = e.clientY - wrapRect.top + 14;
    if (tx + tip.offsetWidth > wrapRect.width - 2) tx = e.clientX - wrapRect.left - tip.offsetWidth - 14;
    if (ty + tip.offsetHeight > wrapRect.height - 2) ty = e.clientY - wrapRect.top - tip.offsetHeight - 14;
    tip.style.left = `${Math.max(0, tx)}px`;
    tip.style.top = `${Math.max(0, ty)}px`;
  });
  document.addEventListener('mouseout', (e) => {
    const svg = e.target.closest ? e.target.closest('.gx-linechart') : null;
    if (!svg) return;
    const wrap = svg.closest('.gx-chartwrap');
    if (wrap && !wrap.contains(e.relatedTarget)) {
      const c = svg.querySelector('.gx-cursor'); if (c) c.style.display = 'none';
      const t = wrap.querySelector('.gx-tip'); if (t) t.hidden = true;
    }
  });
}

function gxSortClick(state, headSel, rerender) {
  $(headSel).addEventListener('click', (e) => {
    const th = e.target.closest('[data-sort]');
    if (!th) return;
    const f = th.dataset.sort;
    if (state.sortField === f) state.sortOrder = state.sortOrder === 'ASC' ? 'DESC' : 'ASC';
    else { state.sortField = f; state.sortOrder = 'DESC'; }
    rerender();
  });
}
function gxSortRows(rows, field, order, numeric) {
  const dir = order === 'ASC' ? 1 : -1;
  return [...rows].sort((a, b) => numeric.has(field)
    ? dir * (safeInt(a[field]) - safeInt(b[field]))
    : dir * String(a[field] ?? '').toLowerCase().localeCompare(String(b[field] ?? '').toLowerCase()));
}

// ---- pins (favorite a city/guild to float it to the top; config-backed) ----
const gxPins = { cities: new Set(), guilds: new Set() };
function gxCityKey(c) { return `${c.name}|${c.planet}`; }
function gxGuildKey(g) { return String(g.abbrev || g.name); }
async function gxLoadPins() {
  try { const p = JSON.parse(localStorage.getItem('galaxy_pins') || 'null'); if (p) { gxPins.cities = new Set(p.cities || []); gxPins.guilds = new Set(p.guilds || []); } } catch (_) { /* ignore */ }
  try {
    const cfg = await api().get_config();
    const p = cfg && cfg.ok && cfg.data && cfg.data.galaxy_pins;
    if (p) {
      gxPins.cities = new Set(p.cities || []); gxPins.guilds = new Set(p.guilds || []);
      if (citiesState.loaded) renderCities();
      if (guildsState.loaded) renderGuilds();
    }
  } catch (_) { /* localStorage stands */ }
}
function gxSavePins() {
  const p = { cities: [...gxPins.cities], guilds: [...gxPins.guilds] };
  try { localStorage.setItem('galaxy_pins', JSON.stringify(p)); } catch (_) { /* ignore */ }
  try { api().set_config('galaxy_pins', p); } catch (_) { /* ignore */ }
}
function gxPinFirst(rows, pinSet, keyFn) {
  const pinned = rows.filter((r) => pinSet.has(keyFn(r)));
  const rest = rows.filter((r) => !pinSet.has(keyFn(r)));
  return [...pinned, ...rest];
}
function gxPinCell(kind, key, pinned) {
  return `<td class="pin-cell"><i class="fa-solid fa-thumbtack gx-pin ${pinned ? 'pinned-star' : ''}" data-gxpin="${escapeHtml(key)}" data-gxkind="${kind}" title="${pinned ? 'Unpin' : 'Pin to top'}"></i></td>`;
}

// ---- city/guild detail modal with history sparklines ----
async function openGxDetail(kind, item) {
  const modal = $('#gx-detail-modal'); const body = $('#gx-detail-body');
  $('#gx-detail-title').textContent = kind === 'city'
    ? `${item.name} — ${item.planet}`
    : `${item.name}${item.abbrev ? ` [${item.abbrev}]` : ''}`;
  body.innerHTML = '<div class="settings-sub">Loading history…</div>';
  modal.hidden = false;
  const ep = kind === 'city'
    ? `api/city_history.php?name=${encodeURIComponent(item.name)}&planet=${encodeURIComponent(item.planet)}`
    : `api/guild_history.php?abbrev=${encodeURIComponent(item.abbrev)}`;
  let res;
  try { res = await apiFetch('GET', ep); } catch (e) { res = { ok: false }; }
  if (!res.ok || !res.data || res.data.error) { body.innerHTML = '<div class="settings-sub">Could not load history.</div>'; return; }
  if (kind === 'city') renderCityDetail(body, res.data, item); else renderGuildDetail(body, res.data, item);
}
function gxDStat(label, val, small) {
  return `<div class="gx-dstat"><div class="gx-dstat-l">${escapeHtml(label)}</div><div class="gx-dstat-v ${small ? 'gx-dstat-sm' : ''}">${val}</div></div>`;
}
function renderCityDetail(body, d, item) {
  const h = d.history || []; const s = d.stats || {}; const c = Object.assign({}, item, d.city || {});
  const cit = h.map((x) => x.citizens); const act = h.map((x) => x.active);
  const lastChange = act.length >= 2 ? act[act.length - 1] - act[act.length - 2] : null;
  const netGrowth = act.length >= 2 ? act[act.length - 1] - act[0] : null;
  const chart = gxLineChart([
    { values: cit, color: '#5b9bd5', name: 'Citizens' },
    { values: act, color: '#e24350', fill: true, name: 'Active' },
  ], { h: 150, w: 980, labels: h.map((x) => x.label) });
  const recent = h.slice(-12).reverse();
  const rows = recent.map((r) => `<tr><td>${escapeHtml(r.label)}</td><td class="col-num">${gxNum(r.citizens)}</td><td class="col-num">${gxNum(r.active)}</td><td class="col-num">${r.level ?? '—'}</td></tr>`).join('');
  body.innerHTML = `
    <div class="gx-detail-stats gx-detail-stats-8">
      ${gxDStat('Mayor', escapeHtml(c.mayor || '—'), true)}
      ${gxDStat('Faction', escapeHtml(c.faction || 'None'), true)}
      ${gxDStat('Citizens', gxNum(c.citizens))}
      ${gxDStat('Active', gxNum(c.active_citizens))}
      ${gxDStat('Peak citizens', gxNum(s.peak_citizens))}
      ${gxDStat('Peak active', gxNum(s.peak_active))}
      ${gxDStat('Last change', gxDelta(lastChange))}
      ${gxDStat('Net growth', gxDelta(netGrowth))}
    </div>
    ${c.specializations ? `<div class="gx-badges"><span class="gx-badge">${escapeHtml(c.specializations)}</span></div>` : ''}
    <div class="gx-chart">${chart}</div>
    <div class="gx-rechist">
      <div class="gx-chart-h">Record history</div>
      <table class="data-grid gx-rechist-table"><thead><tr><th>When</th><th class="col-num">Citizens</th><th class="col-num">Active</th><th class="col-num">Level</th></tr></thead><tbody>${rows}</tbody></table>
    </div>
    ${item.waypoint ? `<div class="gx-detail-foot"><span class="gx-wp" data-gxcopy="${escapeHtml(item.waypoint)}" title="Copy waypoint"><i class="fa-solid fa-location-dot"></i> ${escapeHtml(item.waypoint)}</span></div>` : ''}`;
}
function gxDelta(n) {
  if (n == null) return '<span class="gx-muted">—</span>';
  if (n === 0) return '<span class="gx-muted">0</span>';
  return `<span class="${n > 0 ? 'gx-up' : 'gx-down'}">${n > 0 ? '+' : ''}${gxNum(n)}</span>`;
}
function renderGuildDetail(body, d, item) {
  const h = d.history || []; const s = d.stats || {}; const g = Object.assign({}, item, d.guild || {}); const det = d.details;
  const act = h.map((x) => x.active); const mem = h.map((x) => x.members);
  const lastChange = act.length >= 2 ? act[act.length - 1] - act[act.length - 2] : null;
  const netGrowth = act.length >= 2 ? act[act.length - 1] - act[0] : null;
  const profile = det ? `
    <div class="gx-badges">
      ${det.recruiting ? '<span class="gx-badge gx-badge-recruit">Recruiting</span>' : ''}
      ${det.city ? `<span class="gx-badge">City: ${escapeHtml(det.city)}</span>` : ''}
    </div>
    ${det.bio ? `<p class="gx-prof-bio">${escapeHtml(det.bio)}</p>` : ''}
    <div class="gx-prof-links">
      ${det.alt_contacts ? `<span class="gx-muted">Contacts: ${escapeHtml(det.alt_contacts)}</span>` : ''}
      ${det.discord ? `<span><i class="fa-brands fa-discord"></i> ${escapeHtml(det.discord)}</span>` : ''}
      ${det.website ? `<span><i class="fa-solid fa-globe"></i> ${escapeHtml(det.website)}</span>` : ''}
    </div>` : '';
  const chart = gxLineChart([
    { values: act, color: '#e24350', fill: true, name: 'Active' },
    { values: mem, color: '#5b9bd5', name: 'Members' },
  ], { h: 150, w: 980, labels: h.map((x) => x.label) });
  const recent = h.slice(-12).reverse();
  const rows = recent.map((r) => {
    const pct = r.members > 0 ? (r.active / r.members * 100).toFixed(1) + '%' : '—';
    return `<tr><td>${escapeHtml(r.label)}</td><td class="col-num">${gxNum(r.members)}</td><td class="col-num">${gxNum(r.active)}</td><td class="col-num">${pct}</td></tr>`;
  }).join('');
  body.innerHTML = `
    <div class="gx-detail-stats gx-detail-stats-8">
      ${gxDStat('Faction', escapeHtml(g.faction || 'None'), true)}
      ${gxDStat('Leader', escapeHtml(g.leader || '—'), true)}
      ${gxDStat('Active', `${gxNum(g.active)} <span class="gx-muted">${g.active_pct != null ? `(${g.active_pct}%)` : ''}</span>`)}
      ${gxDStat('Members', gxNum(g.members))}
      ${gxDStat('Peak active', gxNum(s.peak_active))}
      ${gxDStat('Peak members', gxNum(s.peak_members))}
      ${gxDStat('Last change', gxDelta(lastChange))}
      ${gxDStat('Net growth', gxDelta(netGrowth))}
    </div>
    ${profile}
    <div class="gx-chart">${chart}</div>
    <div class="gx-rechist">
      <div class="gx-chart-h">Record history</div>
      <table class="data-grid gx-rechist-table"><thead><tr><th>When</th><th class="col-num">Members</th><th class="col-num">Active</th><th class="col-num">Active %</th></tr></thead><tbody>${rows}</tbody></table>
    </div>`;
}

// ===================== Cities =====================
const citiesState = { items: [], aggregate: null, planets: [], aggTab: 'active', planet: '', sortField: 'active_citizens', sortOrder: 'DESC', loaded: false };
const GX_PLANET_COLORS = ['#e24350', '#5b9bd5', '#45e97e', '#e9b445', '#a05cf7', '#2fbf71', '#e05b9b', '#5bd6e2', '#e8a35b', '#9aa3b2', '#7a6348', '#626ba3'];
const CITIES_COLUMNS = [
  ['City', 'name', 'col-text'], ['Planet', 'planet', 'col-text'], ['Faction', 'faction', 'col-text'],
  ['Citizens', 'citizens', 'col-num'], ['Active', 'active_citizens', 'col-num'],
  ['Mayor', 'mayor', 'col-text'], ['Specializations', 'specializations', 'col-text'],
  ['Taxes', 'income_tax', 'col-num'], ['Waypoint', 'waypoint', 'col-text'],
];
const CITIES_NUM = new Set(['citizens', 'active_citizens', 'income_tax', 'level']);

async function loadCities() {
  if (citiesState.loaded) { renderCities(); return; }
  $('#cities-loading').hidden = false; $('#cities-empty').hidden = true;
  const agg = document.querySelector('#page-cities .gx-aggchart'); if (agg) agg.hidden = true;
  let res;
  try { res = await apiFetch('GET', 'api/cities.php'); } catch (e) { res = { ok: false, error: String(e) }; }
  $('#cities-loading').hidden = true;
  if (!res.ok) { $('#cities-empty').textContent = res.error || 'Could not load cities.'; $('#cities-empty').hidden = false; return; }
  if (agg) agg.hidden = false;
  citiesState.items = (res.data && res.data.results) || [];
  citiesState.aggregate = (res.data && res.data.aggregate) || null;
  citiesState.planets = (res.data && res.data.planets) || [];
  citiesState.loaded = true;
  gxUpdated('#cities-updated', res.data && res.data.last_updated);
  const psel = $('#cities-planet');
  if (psel) {
    psel.innerHTML = '<option value="">All planets</option>' + citiesState.planets.map((p) => `<option value="${escapeHtml(p)}">${escapeHtml(p)}</option>`).join('');
    psel.value = citiesState.planet;
  }
  renderCitiesAgg();
  renderCities();
}
function renderCitiesAgg() {
  const host = $('#cities-aggbody');
  const a = citiesState.aggregate;
  if (!host) return;
  if (!a || !a.labels || a.labels.length < 2) { host.innerHTML = '<div class="settings-sub">Not enough history yet.</div>'; return; }
  document.querySelectorAll('#cities-aggtabs .gx-aggtab').forEach((b) => b.classList.toggle('active', b.dataset.aggtab === citiesState.aggTab));
  let series;
  if (citiesState.aggTab === 'planet') {
    const planets = Object.keys(a.planet || {});
    series = planets.map((p, i) => ({ values: a.planet[p], color: GX_PLANET_COLORS[i % GX_PLANET_COLORS.length], name: p }));
  } else {
    const label = { active: 'Active citizens', cities: 'Cities', level: 'Avg level' }[citiesState.aggTab] || 'Active';
    series = [{ values: a[citiesState.aggTab], color: 'var(--accent)', fill: true, name: label }];
  }
  host.innerHTML = gxLineChart(series, { h: 220, w: Math.round(host.getBoundingClientRect().width) || 900, labels: a.labels });
}
function renderCities() {
  $('#cities-head').innerHTML = sortableHeaderHtml(CITIES_COLUMNS, citiesState.sortField, citiesState.sortOrder, '<th class="pin-cell"></th>') + '<th>Movement</th>';
  const q = ($('#cities-search')?.value || '').trim().toLowerCase();
  let rows = citiesState.items;
  if (citiesState.planet) rows = rows.filter((c) => c.planet === citiesState.planet);
  if (q) rows = rows.filter((c) => [c.name, c.planet, c.mayor, c.faction, c.specializations]
    .some((v) => String(v || '').toLowerCase().includes(q)));
  rows = gxSortRows(rows, citiesState.sortField, citiesState.sortOrder, CITIES_NUM);
  rows = gxPinFirst(rows, gxPins.cities, gxCityKey);
  const body = $('#cities-body');
  if (!rows.length) { body.innerHTML = ''; $('#cities-empty').textContent = 'Nothing matches these filters.'; $('#cities-empty').hidden = false; return; }
  $('#cities-empty').hidden = true;
  body.innerHTML = rows.map((c) => {
    const taxTip = `Income ${c.income_tax || 0} · Property ${c.property_tax || 0} · Sales ${c.sales_tax || 0}`;
    const key = gxCityKey(c);
    const spark = (c.spark && c.spark.length > 1)
      ? gxSpark(c.spark, { w: 120, h: 26, color: safeInt(c.active_citizens) >= (c.spark[0] || 0) ? '#45e97e' : '#e24350' }) : '';
    return `<tr class="gx-rowlink" data-gxdetail="city" data-gxkey="${escapeHtml(key)}">
      ${gxPinCell('city', key, gxPins.cities.has(key))}
      <td class="col-text"><b class="gx-detail-link">${escapeHtml(c.name)}</b>${c.guild ? ` <span class="gx-citytag">[${escapeHtml(c.guild)}]</span>` : ''}</td>
      <td class="col-text">${escapeHtml(c.planet || '')}</td>
      <td class="col-text">${escapeHtml(c.faction || '—')}</td>
      <td class="col-num">${gxNum(c.citizens)}</td>
      <td class="col-num">${gxNum(c.active_citizens)}</td>
      <td class="col-text">${escapeHtml(c.mayor || '—')}</td>
      <td class="col-text gx-spec">${escapeHtml(c.specializations || '—')}</td>
      <td class="col-num" title="${escapeHtml(taxTip)}">${gxNum(c.income_tax)}</td>
      <td class="col-text"><span class="gx-wp" data-gxcopy="${escapeHtml(c.waypoint || '')}" title="Copy waypoint"><i class="fa-solid fa-location-dot"></i> ${escapeHtml(c.waypoint || '')}</span></td>
      <td class="gx-movecell">${spark}</td>
    </tr>`;
  }).join('');
}

// ===================== Guilds =====================
const guildsState = { items: [], aggregate: null, factions: [], aggTab: 'active', faction: '', sortField: 'active', sortOrder: 'DESC', loaded: false };
const GUILDS_COLUMNS = [
  ['Guild', 'name', 'col-text'], ['Tag', 'abbrev', 'col-text'], ['Faction', 'faction', 'col-text'],
  ['Leader', 'leader', 'col-text'], ['Members', 'members', 'col-num'],
  ['Active', 'active', 'col-num'],
];
const GUILDS_NUM = new Set(['members', 'active', 'active_pct']);

async function loadGuilds() {
  if (guildsState.loaded) { renderGuilds(); return; }
  $('#guilds-loading').hidden = false; $('#guilds-empty').hidden = true;
  const agg = document.querySelector('#page-guilds .gx-aggchart'); if (agg) agg.hidden = true;
  let res;
  try { res = await apiFetch('GET', 'api/guilds.php'); } catch (e) { res = { ok: false, error: String(e) }; }
  $('#guilds-loading').hidden = true;
  if (!res.ok) { $('#guilds-empty').textContent = res.error || 'Could not load guilds.'; $('#guilds-empty').hidden = false; return; }
  if (agg) agg.hidden = false;
  guildsState.items = (res.data && res.data.results) || [];
  gxUpdated('#guilds-updated', res.data && res.data.last_updated); // same stamp as Cities (Dustin)
  guildsState.aggregate = (res.data && res.data.aggregate) || null;
  guildsState.factions = (res.data && res.data.factions) || [];
  guildsState.loaded = true;
  // faction filter options
  const fsel = $('#guilds-faction');
  if (fsel) {
    fsel.innerHTML = '<option value="">All factions</option>' + guildsState.factions.map((f) => `<option value="${escapeHtml(f)}">${escapeHtml(f)}</option>`).join('');
    fsel.value = guildsState.faction;
  }
  renderGuildsAgg();
  renderGuilds();
}

// top server-wide aggregate chart, driven by the active toggle tab
function renderGuildsAgg() {
  const host = $('#guilds-aggbody');
  const a = guildsState.aggregate;
  if (!host) return;
  if (!a || !a.labels || a.labels.length < 2) { host.innerHTML = '<div class="settings-sub">Not enough history yet.</div>'; return; }
  document.querySelectorAll('#guilds-aggtabs .gx-aggtab').forEach((b) => b.classList.toggle('active', b.dataset.aggtab === guildsState.aggTab));
  let series;
  if (guildsState.aggTab === 'faction') {
    series = [
      { values: a.faction.Imperial, color: '#5b9bd5', name: 'Imperial' },
      { values: a.faction.Rebel, color: '#e24350', name: 'Rebel' },
      { values: a.faction.Neutral, color: '#9aa3b2', name: 'Neutral' },
    ];
  } else {
    const label = { active: 'Active members', members: 'Total members', guilds: 'Guilds' }[guildsState.aggTab] || 'Active';
    series = [{ values: a[guildsState.aggTab], color: 'var(--accent)', fill: true, name: label }];
  }
  host.innerHTML = gxLineChart(series, { h: 220, w: Math.round(host.getBoundingClientRect().width) || 900, labels: a.labels });
}
function renderGuilds() {
  $('#guilds-head').innerHTML = sortableHeaderHtml(GUILDS_COLUMNS, guildsState.sortField, guildsState.sortOrder, '<th class="pin-cell"></th>') + '<th>Movement</th>';
  const q = ($('#guilds-search')?.value || '').trim().toLowerCase();
  let rows = guildsState.items;
  if (guildsState.faction) rows = rows.filter((g) => g.faction === guildsState.faction);
  if (q) rows = rows.filter((g) => [g.name, g.abbrev, g.leader, g.faction]
    .some((v) => String(v || '').toLowerCase().includes(q)));
  rows = gxSortRows(rows, guildsState.sortField, guildsState.sortOrder, GUILDS_NUM);
  rows = gxPinFirst(rows, gxPins.guilds, gxGuildKey);
  const body = $('#guilds-body');
  if (!rows.length) { body.innerHTML = ''; $('#guilds-empty').textContent = 'Nothing matches these filters.'; $('#guilds-empty').hidden = false; return; }
  $('#guilds-empty').hidden = true;
  body.innerHTML = rows.map((g) => {
    const key = gxGuildKey(g);
    const spark = (g.spark && g.spark.length > 1)
      ? gxSpark(g.spark, { w: 120, h: 26, color: g.active >= (g.spark[0] || 0) ? '#45e97e' : '#e24350' }) : '';
    return `<tr class="gx-rowlink" data-gxdetail="guild" data-gxkey="${escapeHtml(key)}">
      ${gxPinCell('guild', key, gxPins.guilds.has(key))}
      <td class="col-text"><b class="gx-detail-link">${escapeHtml(g.name)}</b>${g.recruiting ? ' <span class="gx-badge gx-badge-recruit gx-badge-sm">Recruiting</span>' : ''}</td>
      <td class="col-text">${escapeHtml(g.abbrev || '')}</td>
      <td class="col-text">${escapeHtml(g.faction || '—')}</td>
      <td class="col-text">${escapeHtml(g.leader || '—')}</td>
      <td class="col-num">${gxNum(g.members)}</td>
      <td class="col-num">${gxNum(g.active)} <span class="gx-muted">${g.active_pct != null ? g.active_pct + '%' : ''}</span></td>
      <td class="gx-movecell">${spark}</td>
    </tr>`;
  }).join('');
}

// ===================== Wealth =====================
const wealthState = { snapshot: null, history: [], series: [], labels: [], chartTab: 'avg', chartCollapsed: false, loaded: false };
// muted theme palette for the top ranks, matching the website's wealth chart
const WEALTH_COLORS = ['#e24350', '#e0a44a', '#45e97e', '#5b9bd5', '#b07be0', '#4fd1c5',
  '#f06595', '#9aa3b2', '#a3c057', '#e8794a', '#64b5f6', '#ce93d8'];
// short unix → 'M/D/YY' for chart x-labels
function wealthDateLabel(ts) {
  const d = new Date(safeInt(ts) * 1000);
  return `${d.getMonth() + 1}/${d.getDate()}/${String(d.getFullYear()).slice(2)}`;
}
// Chart collapse preference — remembered across relaunches (config, with a
// localStorage fast path) so the leaderboard stays full-height if you prefer it.
function wealthLoadCollapsePref() {
  try { wealthState.chartCollapsed = localStorage.getItem('wealth-chart-collapsed') === '1'; } catch (_) { wealthState.chartCollapsed = false; }
  wealthApplyCollapsed();
  (async () => {
    try {
      const cfg = await api().get_config();
      const v = cfg && cfg.ok && cfg.data ? cfg.data.wealth_chart_collapsed : undefined;
      if (v === undefined || !!v === wealthState.chartCollapsed) return;
      wealthState.chartCollapsed = !!v;
      try { localStorage.setItem('wealth-chart-collapsed', v ? '1' : '0'); } catch (_) { /* ignore */ }
      wealthApplyCollapsed();
    } catch (_) { /* no config bridge — localStorage stands */ }
  })();
}
function wealthApplyCollapsed() {
  const wrap = $('#wealth-chartwrap');
  if (wrap) wrap.classList.toggle('collapsed', !!wealthState.chartCollapsed);
  const btn = $('#wealth-chartcollapse');
  if (btn) {
    btn.innerHTML = wealthState.chartCollapsed ? '<i class="fa-solid fa-chevron-down"></i>' : '<i class="fa-solid fa-chevron-up"></i>';
    btn.title = wealthState.chartCollapsed ? 'Show charts' : 'Collapse charts for more table room';
  }
}
function wealthSetCollapsed(v) {
  wealthState.chartCollapsed = !!v;
  try { localStorage.setItem('wealth-chart-collapsed', v ? '1' : '0'); } catch (_) { /* ignore */ }
  try { api().set_config('wealth_chart_collapsed', !!v); } catch (_) { /* ignore */ }
  wealthApplyCollapsed();
  if (!v) renderWealthChart(); // re-measure width when expanding back
}

async function loadWealth() {
  if (wealthState.loaded) { renderWealth(); return; }
  $('#wealth-loading').hidden = false; $('#wealth-empty').hidden = true;
  // blank-chart frames look broken while fetching — hide them until data's in
  const aggs = document.querySelectorAll('#page-wealth .gx-aggchart');
  aggs.forEach((a) => { a.hidden = true; });
  let res;
  try { res = await apiFetch('GET', 'api/wealth.php'); } catch (e) { res = { ok: false, error: String(e) }; }
  $('#wealth-loading').hidden = true;
  aggs.forEach((a) => { a.hidden = false; });
  if (!res.ok) { $('#wealth-empty').textContent = res.error || 'Could not load wealth data.'; $('#wealth-empty').hidden = false; return; }
  wealthState.snapshot = res.data && res.data.snapshot;
  wealthState.history = (res.data && res.data.history) || [];
  wealthState.series = (res.data && res.data.series) || [];
  wealthState.labels = (res.data && res.data.labels) || [];
  wealthState.loaded = true;
  gxUpdated('#wealth-updated', res.data && res.data.last_updated);
  renderWealth();
}
function renderWealth() {
  const s = wealthState.snapshot;
  if (!s) { $('#wealth-empty').textContent = 'No wealth data yet.'; $('#wealth-empty').hidden = false; return; }
  $('#wealth-empty').hidden = true;
  // Stat cards: big number + "± since last scan" delta (vs the previous snapshot).
  const h = wealthState.history || [];
  const last = h[h.length - 1], prev = h[h.length - 2];
  const avgDelta = (last && prev) ? last.avg - prev.avg : null;
  const medDelta = (last && prev) ? last.med - prev.med : null;
  const wealthiest = (s.richest[0] || {}).credits || 0;
  const wealthiestDelta = (s.richest[0] || {}).change;
  const top20 = s.richest.reduce((a, r) => a + (r.credits || 0), 0);
  // group delta: sum of the per-character changes we could match to the prior scan
  const top20Delta = s.richest.reduce((a, r) => a + (r.change == null ? 0 : r.change), 0);
  const deltaHtml = (d) => {
    if (d == null) return '<div class="wealth-delta wealth-delta-flat">—<div class="wealth-delta-sub">since last scan</div></div>';
    const cls = d > 0 ? 'wealth-delta-up' : d < 0 ? 'wealth-delta-down' : 'wealth-delta-flat';
    return `<div class="wealth-delta ${cls}">${d > 0 ? '+' : ''}${gxNum(d)}<div class="wealth-delta-sub">since last scan</div></div>`;
  };
  // faint trend sparklines bleeding to the bottom of each card (pulse-style, not interactive)
  const avgTrend = h.map((x) => x.avg);
  const medTrend = h.map((x) => x.med);
  const topChar = (wealthState.series || []).find((x) => x.latest_rank === 1) || (wealthState.series || [])[0];
  const topCharTrend = topChar ? topChar.credits.filter((v) => v != null) : [];
  const total20Trend = (wealthState.labels || []).map((_, i) =>
    (wealthState.series || []).reduce((a, sx) => a + (sx.credits[i] || 0), 0)).filter((v) => v > 0);
  const spark = (vals, color) => {
    const sv = gxDownsample((vals || []).filter((v) => v != null), 48);
    const svg = gxSpark(sv, { w: 240, h: 40, color, fill: true });
    return svg ? `<div class="wealth-spark">${svg}</div>` : '';
  };
  const card = (num, label, delta, trend, color) =>
    `<div class="wealth-statcard"><div class="wealth-stat-num">${gxNum(num)}</div><div class="wealth-stat-label">${label}</div>${deltaHtml(delta)}${spark(trend, color)}</div>`;
  $('#wealth-cards').innerHTML =
    card(s.avg, 'character average wealth', avgDelta, avgTrend, 'var(--accent)')
    + card(s.med, 'character median wealth', medDelta, medTrend, '#45e97e')
    + card(wealthiest, 'wealthiest character', wealthiestDelta, topCharTrend, 'var(--accent)')
    + card(top20, 'top 20 total wealth', top20Delta, total20Trend, 'var(--accent)');
  renderWealthChart();
  $('#wealth-body').innerHTML = s.richest.map((r) => {
    const chg = r.change == null ? '<span class="gx-muted">—</span>'
      : `<span class="${r.change >= 0 ? 'gx-up' : 'gx-down'}">${r.change >= 0 ? '+' : ''}${gxNum(r.change)}</span>`;
    let move = '<span class="gx-muted">—</span>';
    if (r.is_new) move = '<span class="gx-new">new</span>';
    else if (r.rank_move > 0) move = `<span class="gx-up">▲ ${r.rank_move}</span>`;
    else if (r.rank_move < 0) move = `<span class="gx-down">▼ ${Math.abs(r.rank_move)}</span>`;
    else if (r.rank_move === 0) move = '<span class="gx-muted">—</span>';
    const who = r.short
      ? `<span class="gx-charid">${escapeHtml(r.short)}</span>` : '<span class="gx-muted">—</span>';
    const hist = r.id
      ? `<i class="fa-solid fa-clock-rotate-left gx-histicon" title="View this character's wealth history"></i>` : '';
    const rowAttr = r.id ? ` class="gx-rowlink" data-wealthid="${escapeHtml(r.id)}"` : '';
    return `<tr${rowAttr}><td class="col-num gx-rank">#${r.rank}</td><td class="col-text">${who}</td><td class="col-num"><b>${gxNum(r.credits)}</b></td><td class="col-num">${chg}</td><td class="col-num">${move}</td><td class="col-num">${hist}</td></tr>`;
  }).join('');
}

// One chart, five views (tabs): Average / Median server trend, and the richest
// characters' Wealth / Rank / Movement journeys. Series are downsampled so the
// lines stay legible, and credit axes use compact (1.2B) labels so they don't clip.
function renderWealthChart() {
  const host = $('#wealth-chartbody');
  if (!host) return;
  const tab = wealthState.chartTab;
  document.querySelectorAll('#wealth-charttabs .gx-aggtab').forEach((b) => b.classList.toggle('active', b.dataset.wtab === tab));
  const w = Math.round(host.getBoundingClientRect().width) || 900;
  const credFmt = { yFormat: gxCompact, h: 260, w };

  // Average / Median: server-wide economy trend (one filled line)
  if (tab === 'avg' || tab === 'med') {
    const h = wealthState.history || [];
    if (h.length < 2) { host.innerHTML = '<div class="settings-sub">Not enough history yet.</div>'; return; }
    const labels = gxDownsample(h.map((x) => wealthDateLabel(x.timestamp)));
    const vals = gxDownsample(h.map((x) => (tab === 'avg' ? x.avg : x.med)));
    const color = tab === 'avg' ? 'var(--accent)' : '#45e97e';
    host.innerHTML = gxLineChart([{ values: vals, color, fill: true, name: tab === 'avg' ? 'Average wealth' : 'Median wealth' }], { ...credFmt, labels });
    return;
  }

  // Richest journeys (Wealth / Rank / Movement) — top 12 currently-ranked characters
  const lbls = wealthState.labels || [];
  const tracked = (wealthState.series || []).filter((s) => s.latest_rank != null).slice(0, 12);
  if (lbls.length < 2 || !tracked.length) { host.innerHTML = '<div class="settings-sub">Not enough per-character history yet.</div>'; return; }
  const colorFor = (s) => WEALTH_COLORS[((s.latest_rank || 1) - 1) % WEALTH_COLORS.length];
  const idx = gxDownsample(lbls.map((_, i) => i)); // the sampled snapshot indices
  const labels = idx.map((i) => wealthDateLabel(lbls[i]));

  if (tab === 'wealth') {
    const series = tracked.map((s) => ({ values: idx.map((i) => s.credits[i]), color: colorFor(s), name: s.short }));
    host.innerHTML = gxLineChart(series, { ...credFmt, h: 300, labels });
  } else if (tab === 'rank') {
    const all = wealthState.series;
    const rankSeries = tracked.map((s) => {
      const vals = idx.map((i) => {
        const c = s.credits[i];
        if (c == null) return null;
        let r = 1; all.forEach((o) => { const v = o.credits[i]; if (v != null && v > c) r++; });
        return r;
      });
      return { values: vals, color: colorFor(s), name: s.short };
    });
    host.innerHTML = gxLineChart(rankSeries, { h: 300, w, labels, invert: true });
  } else {
    // movement: first vs latest known wealth in the window (a slope per character)
    const firstLast = (arr) => {
      const f = arr.find((v) => v != null) ?? null;
      let l = null; for (let i = arr.length - 1; i >= 0; i--) { if (arr[i] != null) { l = arr[i]; break; } }
      return [f, l];
    };
    const series = tracked.map((s) => ({ values: firstLast(s.credits), color: colorFor(s), name: s.short }));
    host.innerHTML = gxLineChart(series, { ...credFmt, h: 300, labels: ['First', 'Latest'] });
  }
}

// Single-character "wealth journey" modal (reuses the galaxy detail modal shell)
function openWealthJourney(id) {
  const s = (wealthState.series || []).find((x) => x.id === id);
  if (!s) return;
  const labels = (wealthState.labels || []).map(wealthDateLabel);
  const vals = s.credits.filter((v) => v != null);
  const peak = vals.length ? Math.max(...vals) : 0;
  const cur = (() => { for (let i = s.credits.length - 1; i >= 0; i--) if (s.credits[i] != null) return s.credits[i]; return 0; })();
  const first = s.credits.find((v) => v != null) ?? 0;
  const net = cur - first;
  $('#gx-detail-title').textContent = `Wealth Journey — ${s.short}`;
  $('#gx-detail-body').innerHTML = `
    <div class="gx-detail-stats gx-detail-stats-8">
      <div class="gx-dstat"><div class="gx-dstat-label">Current rank</div><div class="gx-dstat-val">${s.latest_rank != null ? '#' + s.latest_rank : '—'}</div></div>
      <div class="gx-dstat"><div class="gx-dstat-label">Current wealth</div><div class="gx-dstat-val">${gxNum(cur)}</div></div>
      <div class="gx-dstat"><div class="gx-dstat-label">Peak wealth</div><div class="gx-dstat-val">${gxNum(peak)}</div></div>
      <div class="gx-dstat"><div class="gx-dstat-label">Net change</div><div class="gx-dstat-val ${net >= 0 ? 'gx-up' : 'gx-down'}">${net >= 0 ? '+' : ''}${gxNum(net)}</div></div>
    </div>
    <div class="gx-chart"><div class="gx-chart-h">Wealth over time</div>${gxLineChart([{ values: s.credits, color: 'var(--accent)', fill: true, name: s.short }], { h: 260, w: 940, labels })}</div>`;
  $('#gx-detail-modal').hidden = false;
}

// ===================== GCW =====================
const gcwState = { results: [], latest: null, loaded: false };
async function loadGcw() {
  if (gcwState.loaded) { renderGcw(); return; }
  let res;
  try { res = await apiFetch('GET', 'api/gcw.php'); } catch (e) { res = { ok: false, error: String(e) }; }
  if (!res.ok) { $('#gcw-empty').textContent = res.error || 'Could not load GCW data.'; $('#gcw-empty').hidden = false; return; }
  gcwState.results = (res.data && res.data.results) || [];
  gcwState.latest = res.data && res.data.latest;
  gcwState.loaded = true;
  gxUpdated('#gcw-updated', res.data && res.data.last_updated);
  renderGcw();
}
function renderGcw() {
  const l = gcwState.latest;
  if (!l) { $('#gcw-empty').textContent = 'No GCW data yet.'; $('#gcw-empty').hidden = false; return; }
  $('#gcw-empty').hidden = true;
  const total = (l.imperial + l.rebel) || 1;
  const impPct = Math.round((l.imperial / total) * 100);
  $('#gcw-cards').innerHTML = `
    <div class="gx-card gx-imp"><div class="gx-card-label">Imperial</div><div class="gx-card-val">${gxNum(l.imperial)}</div><div class="gx-card-sub">${impPct}% of active</div></div>
    <div class="gx-card gx-reb"><div class="gx-card-label">Rebel</div><div class="gx-card-val">${gxNum(l.rebel)}</div><div class="gx-card-sub">${100 - impPct}% of active</div></div>`;
  // Dual line chart: Imperial vs Rebel on one set of axes so the crossovers and the
  // gap between them are visible (the whole point of tracking both factions).
  const host = $('#gcw-trend');
  const labels = gcwState.results.map((r) => (r.timestamp ? wealthDateLabel(r.timestamp) : ''));
  const chart = gxLineChart([
    { values: gcwState.results.map((r) => r.imperial), color: '#5b9bd5', name: 'Imperial' },
    { values: gcwState.results.map((r) => r.rebel), color: '#e24350', name: 'Rebel' },
  ], { h: 260, w: Math.round(host.getBoundingClientRect().width) || 900, labels });
  host.innerHTML = `
    <div class="gx-balance"><div class="gx-balance-imp" style="width:${impPct}%"></div><div class="gx-balance-reb" style="width:${100 - impPct}%"></div></div>
    <div class="gx-balance-legend"><span class="gx-imp-txt">Imperial ${impPct}%</span><span class="gx-reb-txt">Rebel ${100 - impPct}%</span></div>
    ${chart}`;
}

// ===================== Professions =====================
// labels = shared timestamp axis; history[key] = counts aligned to it. The compare
// chart overlays the selected classes, and a class row opens a per-class detail modal;
// both honor the selected range (7/30/90 days or All).
const profState = { items: [], total: 0, labels: [], history: {}, range: '30', compare: new Set(), collapsedGroups: new Set(), loaded: false };

// Profession families (mirrors the website's 7 groups) — the list is organized under
// these headers, and a whole family can be added to the compare chart as one summed line.
const PROF_GROUPS = [
  { key: 'crafter', name: 'Crafter', color: '#A0AB71', keys: ['architect', 'artisan', 'armorsmith', 'weaponsmith', 'shipwright', 'droid_engineer', 'chef', 'merchant', 'tailor'] },
  { key: 'ranged', name: 'Ranged', color: '#626BA3', keys: ['carbineer', 'sharpshooter', 'sniper', 'pistoleer'] },
  { key: 'melee', name: 'Melee', color: '#7A6348', keys: ['berserker', 'brawler', 'lancer', 'tkm', 'fencer'] },
  { key: 'healing', name: 'Healing', color: '#477778', keys: ['combat_medic', 'bio_engineer', 'doctor', 'medic'] },
  { key: 'space', name: 'Space', color: '#487A5A', keys: ['pilot_imp', 'pilot_rebel', 'pilot_neutral'] },
  { key: 'hybrid', name: 'Hybrid', color: '#7A484E', keys: ['sl', 'commando', 'creature_handler', 'bounty_hunter', 'scout', 'ranger', 'smuggler'] },
  { key: 'social', name: 'Social', color: '#624778', keys: ['dancer', 'entertainer', 'musician', 'image_designer'] },
];
const profGroupOf = (key) => PROF_GROUPS.find((g) => g.keys.includes(key));
// A class the endpoint adds before this map learns it (Ranger, 2026-10-15) must
// still be listed — it lands in a trailing "Other" family instead of vanishing.
function profGroupsFor(items) {
  const known = new Set(PROF_GROUPS.flatMap((g) => g.keys));
  const extra = items.map((p) => p.key).filter((k) => !known.has(k));
  return extra.length ? [...PROF_GROUPS, { key: 'other', name: 'Other', color: '#777', keys: extra }] : PROF_GROUPS;
}

async function loadProfessions() {
  if (profState.loaded) { renderProfessions(); return; }
  let res;
  try { res = await apiFetch('GET', 'api/professions.php'); } catch (e) { res = { ok: false, error: String(e) }; }
  if (!res.ok) { $('#prof-empty').textContent = res.error || 'Could not load professions.'; $('#prof-empty').hidden = false; return; }
  profState.items = (res.data && res.data.professions) || [];
  profState.total = (res.data && res.data.total) || 0;
  profState.labels = (res.data && res.data.labels) || [];
  profState.history = (res.data && res.data.history) || {};
  // default the compare overlay to the three biggest classes
  if (!profState.compare.size) {
    [...profState.items].sort((a, b) => b.count - a.count).slice(0, 3).forEach((p) => profState.compare.add(p.key));
  }
  profState.loaded = true;
  gxUpdated('#prof-updated', res.data && res.data.last_updated);
  renderProfessions();
}

// the indices of profState.labels within the selected range (All = everything)
function profRangeIdx() {
  const lbls = profState.labels || [];
  if (profState.range === 'all') return lbls.map((_, i) => i);
  const days = safeInt(profState.range) || 30;
  const cutoff = (Date.now() / 1000) - days * 86400;
  const idx = [];
  lbls.forEach((ts, i) => { if (ts >= cutoff) idx.push(i); });
  return idx.length >= 2 ? idx : lbls.map((_, i) => i); // fall back to all if the window is too thin
}
const profSeries = (key, idx) => (profState.history[key] || []).filter((_, i) => idx.includes(i));

function renderProfessions() {
  renderProfCompare();
  const q = ($('#prof-search')?.value || '').trim().toLowerCase();
  const all = profState.items.filter((p) => p.count > 0 || !q);
  const matches = q ? all.filter((p) => p.name.toLowerCase().includes(q)) : all;
  if (!matches.length) { $('#prof-list').innerHTML = ''; $('#prof-empty').textContent = 'Nothing matches that search.'; $('#prof-empty').hidden = false; return; }
  $('#prof-empty').hidden = true;
  const max = Math.max(1, ...all.map((p) => p.count)); // bars scale against the whole server, not per group
  const byKey = Object.fromEntries(profState.items.map((p) => [p.key, p]));

  // When searching, show a flat ranked list; otherwise group by family (collapsible).
  if (q) {
    $('#prof-list').innerHTML = [...matches].sort((a, b) => b.count - a.count).map((p) => profRowHtml(p, max)).join('');
    return;
  }
  const html = profGroupsFor(profState.items).map((g) => {
    const members = g.keys.map((k) => byKey[k]).filter(Boolean).sort((a, b) => b.count - a.count);
    if (!members.length) return '';
    const gTotal = members.reduce((s, p) => s + p.count, 0);
    const gShare = profState.total ? ((gTotal / profState.total) * 100).toFixed(1) : '0';
    const collapsed = profState.collapsedGroups.has(g.key);
    const head = `<div class="gx-prof-grouphead${collapsed ? ' collapsed' : ''}" data-profgroup="${g.key}">
      <i class="fa-solid fa-chevron-down gx-prof-gcaret"></i>
      <span class="gx-pdot" style="background:${g.color}"></span>
      <span class="gx-prof-gname">${g.name}</span>
      <span class="gx-prof-gcount">${gxNum(gTotal)} <span class="gx-muted">· ${gShare}%</span></span>
      <i class="fa-solid fa-chart-line gx-prof-gcmp" data-profgroupcompare="${g.key}" title="Add the whole ${g.name} family to the compare chart"></i>
    </div>`;
    const body = collapsed ? '' : `<div class="gx-prof-gbody">${members.map((p) => profRowHtml(p, max)).join('')}</div>`;
    return head + body;
  }).join('');
  $('#prof-list').innerHTML = html;
}

function profRowHtml(p, max) {
  const pct = Math.round((p.count / max) * 100);
  const share = profState.total ? ((p.count / profState.total) * 100).toFixed(1) : '0';
  const chg = p.change_recent == null || p.change_recent === 0 ? ''
    : `<span class="${p.change_recent > 0 ? 'gx-up' : 'gx-down'} gx-prof-chg">${p.change_recent > 0 ? '+' : ''}${p.change_recent}</span>`;
  // new endpoint: history map; older endpoint: per-item p.history — support both
  const hist = (profState.history[p.key] || p.history || []).filter((v) => v != null);
  const spark = (hist.length > 1) ? gxSpark(hist.slice(-40), { w: 90, h: 22, color: p.color, fill: true }) : '';
  const cmp = profState.compare.has(p.key);
  return `<div class="gx-prof-row">
    <i class="fa-solid fa-chart-line gx-prof-cmp${cmp ? ' on' : ''}" data-profcompare="${escapeHtml(p.key)}" title="${cmp ? 'Remove from compare chart' : 'Add to compare chart'}" style="${cmp ? `color:${escapeHtml(p.color)}` : ''}"></i>
    <div class="gx-prof-name gx-prof-detaillink" data-profdetail="${escapeHtml(p.key)}" title="View ${escapeHtml(p.name)} history">${escapeHtml(p.name)}</div>
    <div class="gx-prof-barwrap"><div class="gx-prof-bar" style="width:${pct}%;background:${escapeHtml(p.color)}"></div></div>
    <div class="gx-prof-spark" title="Population trend (recent)">${spark}</div>
    <div class="gx-prof-count">${gxNum(p.count)} <span class="gx-muted">· ${share}%</span> ${chg}</div>
  </div>`;
}

// one compare entry → {name, color, series} for an idx window. A key prefixed "g:"
// is a whole family (its member counts summed); otherwise a single class.
function profCompareEntry(k, idx, byKey) {
  if (k.startsWith('g:')) {
    const g = profGroupsFor(profState.items).find((x) => x.key === k.slice(2));
    if (!g) return null;
    const sums = idx.map((i) => g.keys.reduce((s, mk) => s + ((profState.history[mk] || [])[i] || 0), 0));
    return { name: `${g.name} family`, color: g.color, values: sums };
  }
  if (!byKey[k]) return null;
  return { name: byKey[k].name, color: byKey[k].color, values: profSeries(k, idx) };
}

// overlay chart of the selected classes/families over the chosen range + removable chips
function renderProfCompare() {
  document.querySelectorAll('#prof-rangetabs .gx-aggtab').forEach((b) => b.classList.toggle('active', b.dataset.profrange === profState.range));
  const chipHost = $('#prof-compare-chips');
  const host = $('#prof-chartbody');
  if (!chipHost || !host) return;
  const byKey = Object.fromEntries(profState.items.map((p) => [p.key, p]));
  const idxAll = profState.labels.map((_, i) => i);
  const keys = [...profState.compare].map((k) => ({ k, e: profCompareEntry(k, idxAll, byKey) })).filter((x) => x.e);
  chipHost.innerHTML = keys.length
    ? keys.map(({ k, e }) => `<span class="gx-prof-chip" style="border-color:${escapeHtml(e.color)}"><span class="gx-pdot" style="background:${escapeHtml(e.color)}"></span>${escapeHtml(e.name)} <i class="fa-solid fa-xmark" data-profuncompare="${escapeHtml(k)}" title="Remove"></i></span>`).join('')
    : '<span class="settings-sub">Add a class or a whole family to compare them here — use the chart icon on a row or a group header.</span>';
  if (!keys.length) { host.innerHTML = ''; return; }
  if (!profState.labels.length) { host.innerHTML = '<div class="settings-sub">Population history isn\'t available yet — pending a site update.</div>'; return; }
  const idx = profRangeIdx();
  const labels = gxDownsample(idx.map((i) => wealthDateLabel(profState.labels[i])));
  const series = keys.map(({ k }) => {
    const e = profCompareEntry(k, idx, byKey);
    return { values: gxDownsample(e.values), color: e.color, name: e.name };
  });
  host.innerHTML = gxLineChart(series, { h: 260, w: Math.round(host.getBoundingClientRect().width) || 900, labels });
}

// per-class history detail modal (reuses the galaxy detail modal shell)
function openProfDetail(key) {
  const p = profState.items.find((x) => x.key === key);
  if (!p) return;
  const idx = profRangeIdx();
  const vals = profSeries(key, idx).filter((v) => v != null);
  const peak = vals.length ? Math.max(...vals) : 0;
  const low = vals.length ? Math.min(...vals) : 0;
  const first = vals.length ? vals[0] : 0;
  const net = p.count - first;
  const ranked = [...profState.items].sort((a, b) => b.count - a.count);
  const rank = ranked.findIndex((x) => x.key === key) + 1;
  const labels = gxDownsample(idx.map((i) => wealthDateLabel(profState.labels[i])));
  const chart = gxLineChart([{ values: gxDownsample(profSeries(key, idx)), color: p.color, fill: true, name: p.name }],
    { h: 260, w: 940, labels });
  $('#gx-detail-title').textContent = `${p.name} — population history`;
  $('#gx-detail-body').innerHTML = `
    <div class="gx-detail-stats gx-detail-stats-8">
      <div class="gx-dstat"><div class="gx-dstat-label">Current</div><div class="gx-dstat-val">${gxNum(p.count)}</div></div>
      <div class="gx-dstat"><div class="gx-dstat-label">Rank</div><div class="gx-dstat-val">#${rank} of ${profState.items.length}</div></div>
      <div class="gx-dstat"><div class="gx-dstat-label">Share</div><div class="gx-dstat-val">${profState.total ? ((p.count / profState.total) * 100).toFixed(1) : '0'}%</div></div>
      <div class="gx-dstat"><div class="gx-dstat-label">Net (range)</div><div class="gx-dstat-val ${net >= 0 ? 'gx-up' : 'gx-down'}">${net >= 0 ? '+' : ''}${gxNum(net)}</div></div>
      <div class="gx-dstat"><div class="gx-dstat-label">Peak (range)</div><div class="gx-dstat-val">${gxNum(peak)}</div></div>
      <div class="gx-dstat"><div class="gx-dstat-label">Low (range)</div><div class="gx-dstat-val">${gxNum(low)}</div></div>
    </div>
    <div class="gx-chart"><div class="gx-chart-h">Characters mastering ${escapeHtml(p.name)} — ${profRangeLabel()}</div>${chart}</div>`;
  $('#gx-detail-modal').hidden = false;
}
function profRangeLabel() {
  return profState.range === 'all' ? 'all history' : `last ${profState.range} days`;
}

// ===================== Titles =====================
const titlesState = { items: [], sortField: 'friendly', sortOrder: 'ASC', loaded: false };
const TITLES_COLUMNS = [['Title', 'friendly', 'col-text'], ['Key', 'titlekey', 'col-text'], ['Command', 'command', 'col-text']];
async function loadTitles() {
  if (titlesState.loaded) { renderTitles(); return; }
  $('#titles-loading').hidden = false; $('#titles-empty').hidden = true;
  let res;
  try { res = await apiFetch('GET', 'api/titles.php'); } catch (e) { res = { ok: false, error: String(e) }; }
  $('#titles-loading').hidden = true;
  if (!res.ok) { $('#titles-empty').textContent = res.error || 'Could not load titles.'; $('#titles-empty').hidden = false; return; }
  titlesState.items = (res.data && res.data.results) || [];
  titlesState.loaded = true;
  renderTitles();
}
function renderTitles() {
  $('#titles-head').innerHTML = sortableHeaderHtml(TITLES_COLUMNS, titlesState.sortField, titlesState.sortOrder);
  const q = ($('#titles-search')?.value || '').trim().toLowerCase();
  let rows = titlesState.items;
  if (q) rows = rows.filter((t) => String(t.friendly || '').toLowerCase().includes(q) || String(t.titlekey || '').toLowerCase().includes(q));
  rows = gxSortRows(rows, titlesState.sortField, titlesState.sortOrder, new Set());
  const body = $('#titles-body');
  if (!rows.length) { body.innerHTML = ''; $('#titles-empty').textContent = 'Nothing matches these filters.'; $('#titles-empty').hidden = false; return; }
  $('#titles-empty').hidden = true;
  body.innerHTML = rows.map((t) => `<tr>
      <td class="col-text"><b>${escapeHtml(t.friendly || t.titlekey)}</b></td>
      <td class="col-text gx-muted">${escapeHtml(t.titlekey)}</td>
      <td class="col-text"><span class="gx-cmd" data-gxcopy="${escapeHtml(t.command)}" title="Copy command"><i class="fa-solid fa-copy"></i> ${escapeHtml(t.command)}</span></td>
    </tr>`).join('');
}

// ===================== init =====================
function initGalaxy() {
  gxInitChartHover();
  // collapsible nav group
  // (the sidebar group folds via initNavGroups in app.js)

  // copy-on-click for waypoints + commands (delegated, whole Galaxy)
  document.addEventListener('click', (e) => {
    const c = e.target.closest('[data-gxcopy]');
    if (!c) return;
    const txt = c.dataset.gxcopy;
    if (!txt) return;
    try { navigator.clipboard.writeText(txt); toast('Copied to clipboard'); } catch (_) { /* ignore */ }
  });

  gxLoadPins();

  // pin / open-detail for cities + guilds (delegated per table)
  const wireGxTable = (bodySel, state, pinSet, keyFn, kind, rerender) => {
    $(bodySel).addEventListener('click', (e) => {
      const pin = e.target.closest('[data-gxpin]');
      if (pin) {
        const k = pin.dataset.gxpin;
        if (pinSet.has(k)) pinSet.delete(k); else pinSet.add(k);
        gxSavePins();
        rerender();
        return;
      }
      if (e.target.closest('[data-gxcopy]')) return; // waypoint copy, not a row-open
      const link = e.target.closest('[data-gxdetail]');
      if (link) {
        const item = state.items.find((x) => keyFn(x) === link.dataset.gxkey);
        if (item) openGxDetail(kind, item);
      }
    });
  };
  wireGxTable('#cities-body', citiesState, gxPins.cities, gxCityKey, 'city', renderCities);
  wireGxTable('#guilds-body', guildsState, gxPins.guilds, gxGuildKey, 'guild', renderGuilds);
  $('#gx-detail-x').addEventListener('click', () => { $('#gx-detail-modal').hidden = true; });
  $('#gx-detail-modal').addEventListener('click', (e) => { if (e.target === $('#gx-detail-modal')) $('#gx-detail-modal').hidden = true; });

  // Cities
  $('#cities-search').addEventListener('input', renderCities);
  $('#cities-reload').addEventListener('click', () => { citiesState.loaded = false; loadCities(); });
  gxSortClick(citiesState, '#cities-head', renderCities);
  $('#cities-planet').addEventListener('change', () => { citiesState.planet = $('#cities-planet').value; renderCities(); });
  $('#cities-aggtabs').addEventListener('click', (e) => {
    const b = e.target.closest('[data-aggtab]');
    if (b) { citiesState.aggTab = b.dataset.aggtab; renderCitiesAgg(); }
  });
  // Guilds
  $('#guilds-search').addEventListener('input', renderGuilds);
  $('#guilds-reload').addEventListener('click', () => { guildsState.loaded = false; loadGuilds(); });
  gxSortClick(guildsState, '#guilds-head', renderGuilds);
  $('#guilds-faction').addEventListener('change', () => { guildsState.faction = $('#guilds-faction').value; renderGuilds(); });
  $('#guilds-aggtabs').addEventListener('click', (e) => {
    const b = e.target.closest('[data-aggtab]');
    if (b) { guildsState.aggTab = b.dataset.aggtab; renderGuildsAgg(); }
  });
  // Wealth
  $('#wealth-reload').addEventListener('click', () => { wealthState.loaded = false; loadWealth(); });
  $('#wealth-charttabs').addEventListener('click', (e) => {
    if (e.target.closest('#wealth-chartcollapse')) { wealthSetCollapsed(!wealthState.chartCollapsed); return; }
    const t = e.target.closest('[data-wtab]'); if (!t) return;
    const wasCollapsed = wealthState.chartCollapsed;
    wealthState.chartTab = t.dataset.wtab;
    if (wasCollapsed) { wealthSetCollapsed(false); return; } // picking a view expands + renders
    renderWealthChart();
  });
  wealthLoadCollapsePref();
  $('#wealth-body').addEventListener('click', (e) => {
    const h = e.target.closest('[data-wealthid]');
    if (h) openWealthJourney(h.dataset.wealthid);
  });
  // GCW
  $('#gcw-reload').addEventListener('click', () => { gcwState.loaded = false; loadGcw(); });
  // Professions
  $('#prof-search').addEventListener('input', renderProfessions);
  $('#prof-reload').addEventListener('click', () => { profState.loaded = false; loadProfessions(); });
  // range buttons (7/30/90/All) + collapse toggle
  $('#prof-rangetabs').addEventListener('click', (e) => {
    if (e.target.closest('#prof-chartcollapse')) {
      const wrap = $('#prof-chartwrap'); const on = wrap.classList.toggle('collapsed');
      $('#prof-chartcollapse').innerHTML = on ? '<i class="fa-solid fa-chevron-down"></i>' : '<i class="fa-solid fa-chevron-up"></i>';
      return;
    }
    const t = e.target.closest('[data-profrange]'); if (!t) return;
    profState.range = t.dataset.profrange; renderProfCompare();
  });
  // compare toggles, group collapse, and open-detail on the list rows
  $('#prof-list').addEventListener('click', (e) => {
    const gcmp = e.target.closest('[data-profgroupcompare]');
    if (gcmp) {
      const k = 'g:' + gcmp.dataset.profgroupcompare;
      if (profState.compare.has(k)) profState.compare.delete(k); else profState.compare.add(k);
      renderProfessions();
      return;
    }
    const ghead = e.target.closest('[data-profgroup]');
    if (ghead) {
      const g = ghead.dataset.profgroup;
      if (profState.collapsedGroups.has(g)) profState.collapsedGroups.delete(g); else profState.collapsedGroups.add(g);
      renderProfessions();
      return;
    }
    const cmp = e.target.closest('[data-profcompare]');
    if (cmp) {
      const k = cmp.dataset.profcompare;
      if (profState.compare.has(k)) profState.compare.delete(k); else profState.compare.add(k);
      renderProfessions();
      return;
    }
    const det = e.target.closest('[data-profdetail]');
    if (det) openProfDetail(det.dataset.profdetail);
  });
  // remove a class from the compare chart via its chip
  $('#prof-compare-chips').addEventListener('click', (e) => {
    const x = e.target.closest('[data-profuncompare]'); if (!x) return;
    profState.compare.delete(x.dataset.profuncompare);
    renderProfessions();
  });
  // Titles
  $('#titles-search').addEventListener('input', renderTitles);
  $('#titles-reload').addEventListener('click', () => { titlesState.loaded = false; loadTitles(); });
  gxSortClick(titlesState, '#titles-head', renderTitles);
}


// ===================== Server Pulse =====================
// How many people play and when: online right now against a typical day for this
// weekday (in the viewer's own time), each day this week against a typical one, and —
// folded under Trends — today / 7 / 30-day averages, a day × hour heatmap, history
// over a range (online at once, active accounts, hours per player) and the
// all-time records. api/pulse_history.php — population data only.
const pulseState = { range: '6m', from: '', to: '', data: null, loaded: false, loading: false };
// series colors (checked for colorblind separation on the dark card surface):
// average = accent, daily peak = amber, last year = de-emphasis gray, active accounts = blue, hours = teal
// one brand hue for this year's numbers; neutrals for peaks, last year and the usual range
const PULSE_C = { avg: 'var(--accent)', peak: 'rgba(226, 67, 80, .45)', ly: '#7d8291', acct: 'rgba(226, 67, 80, .62)', hpp: 'var(--accent)' };
const PULSE_DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
// folded cards (click a card's head), remembered across visits; cards side by side
// share a key (hero, daily), so one click folds the pair
let pulseFolded = null;
function pulseFoldSet() {
  if (!pulseFolded) {
    let c = [];
    // nothing starts folded (v2 key: the old one saved the Trends-folded default along with any fold)
    try { c = JSON.parse(localStorage.getItem('pulse_folds_v2') || '[]'); } catch (_) { /* fresh */ }
    pulseFolded = new Set(Array.isArray(c) ? c : []);
  }
  return pulseFolded;
}
function pulseApplyFolds() {
  const set = pulseFoldSet();
  document.querySelectorAll('[data-pulsetoggle]').forEach((head) => {
    const on = set.has(head.dataset.pulsetoggle);
    const box = head.classList.contains('pulse-sechead') ? head.nextElementSibling : head.closest('.pulse-card');
    head.classList.toggle('collapsed', on);
    head.setAttribute('aria-expanded', on ? 'false' : 'true');
    if (box) box.classList.toggle('collapsed', on);
  });
}

// 7 × 24 grid of average online in the viewer's time, from the API's UTC grid
function pulseLocalGrid(utc) {
  const off = -Math.round(new Date().getTimezoneOffset() / 60); // hours ahead of UTC
  const g = Array.from({ length: 7 }, () => Array(24).fill(null));
  for (let w = 0; w < 7; w++) for (let h = 0; h < 24; h++) {
    const v = utc && utc[w] ? utc[w][h] : null;
    if (v == null) continue;
    let lh = h + off, lw = w;
    if (lh >= 24) { lh -= 24; lw = (lw + 1) % 7; } else if (lh < 0) { lh += 24; lw = (lw + 6) % 7; }
    g[lw][lh] = v;
  }
  return g;
}
const pulseHr = (h) => { h = ((h % 24) + 24) % 24; return { n: h % 12 || 12, ap: h < 12 ? 'AM' : 'PM' }; };
const pulseHourLabel = (h) => { const x = pulseHr(h); return `${x.n} ${x.ap}`; };
function pulseSpan(s, len) {
  const a = pulseHr(s), b = pulseHr(s + len);
  return a.ap === b.ap ? `${a.n}–${b.n} ${b.ap}` : `${a.n} ${a.ap}–${b.n} ${b.ap}`;
}
function pulseTzName() {
  try { return new Date().toLocaleTimeString([], { timeZoneName: 'short' }).split(' ').pop(); } catch (_) { return ''; }
}
// signed % change chip with an arrow (direction never rides on color alone)
function pulseChip(cur, prev, vs, fmt = gxNum) {
  if (cur == null || !prev) return '';
  const pct = Math.round((cur - prev) / prev * 100);
  const cls = pct > 0 ? 'up' : pct < 0 ? 'down' : 'flat';
  const icon = pct > 0 ? 'fa-caret-up' : pct < 0 ? 'fa-caret-down' : 'fa-minus';
  return `<span class="pulse-chip pulse-chip-${cls}" title="${escapeHtml(vs)}: ${escapeHtml(fmt(prev))}"><i class="fa-solid ${icon}"></i>${Math.abs(pct)}%<span class="pulse-chip-vs">${escapeHtml(vs)}</span></span>`;
}
const pulseDate = (ts, opts = { month: 'short', day: 'numeric', year: 'numeric' }) => ts ? new Date(ts * 1000).toLocaleDateString([], opts) : '';
const pulseTime = (ts) => new Date(ts * 1000).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
const pulseHrs = (v) => (v == null ? '—' : Number(v).toFixed(1));
// time-axis ticks: 'days' = weekday names centred on each day with a hairline at
// midnight (the live week); otherwise week starts, month starts or years by span.
// Labels closer than ~48px are dropped so they never collide.
function pulseTimeTicks(ts, mode, w) {
  const n = ts.length, out = [];
  if (n < 2) return out;
  const pxPer = Math.max(1, (w || 580) - 56) / (n - 1);
  const dt = (t) => new Date(t * 1000);
  if (mode === 'days') {
    const days = [];
    ts.forEach((t, i) => {
      const k = dt(t).toDateString();
      if (!days.length || days[days.length - 1].k !== k) days.push({ k, a: i, b: i, t }); else days[days.length - 1].b = i;
    });
    const full = Math.max(...days.map((d) => d.b - d.a));
    days.forEach((d, j) => {
      if (j > 0) out.push({ i: d.a, line: true });
      if (d.b - d.a >= full * 0.4) out.push({ i: Math.round((d.a + d.b) / 2), label: dt(d.t).toLocaleDateString([], { weekday: 'short' }) });
    });
    return out;
  }
  const span = ts[n - 1] - ts[0];
  let last = -Infinity;
  ts.forEach((t, i) => {
    const d = dt(t), p = i ? dt(ts[i - 1]) : null;
    let label = '';
    if (span <= 50 * 86400) { if (p && d.getDay() === 1 && p.getDay() !== 1) label = d.toLocaleDateString([], { month: 'short', day: 'numeric' }); }
    else if (span <= 420 * 86400) { if (p && d.getMonth() !== p.getMonth()) label = d.getMonth() === 0 ? String(d.getFullYear()) : d.toLocaleDateString([], { month: 'short' }); }
    else if (p && d.getFullYear() !== p.getFullYear()) label = String(d.getFullYear());
    if (label && (i - last) * pxPer >= (span <= 50 * 86400 ? 48 : 36)) { out.push({ i, label }); last = i; }
  });
  return out;
}
// the accounts chart's columns: a day each, or a week each (averaged) when there are too many days
function pulseDailyCols(daily, dly, w) {
  const md = (day) => pulseDate(pulseDayTs({ day }), { month: 'short', day: 'numeric' });
  const days = daily.map((x) => ({
    t: pulseDayTs(x), total: x.total, ly: dly[x.day] != null ? dly[x.day] : null, filled: !!x.filled, day: x.day,
    label: (x.date || x.day) + (x.filled ? ' · no count that day (shows the day before)' : ''),
  }));
  if ((Math.max(280, w || 580) - 56) / Math.max(1, days.length) >= 3) return days;
  const weeks = [];
  days.forEach((d) => {
    const dt = new Date(d.t * 1000), wk = new Date(dt); wk.setDate(dt.getDate() - ((dt.getDay() + 6) % 7));
    const k = wk.toDateString();
    let c = weeks[weeks.length - 1];
    if (!c || c.k !== k) { c = { k, t: Math.round(wk.getTime() / 1000) + 43200, first: d.day, tot: [], ly: [], real: 0 }; weeks.push(c); }
    c.tot.push(d.total); if (d.ly != null) c.ly.push(d.ly); if (!d.filled) c.real++;
  });
  const avg = (a) => (a.length ? Math.round(a.reduce((x, y) => x + y, 0) / a.length) : null);
  const out = weeks.map((c) => ({ t: c.t, total: avg(c.tot), ly: avg(c.ly), filled: c.real === 0, label: `Week of ${md(c.first)}${c.real === 0 ? ' · no counts that week (carried over)' : ''}` }));
  out.weekly = true;
  return out;
}
const pulseDayTs = (x) => Math.round(new Date(`${x.day}T12:00:00`).getTime() / 1000) || x.ts;

// ---- today vs a typical day ----
const pulseMidnight = (dt) => { const m = new Date(dt); m.setHours(0, 0, 0, 0); return Math.round(m.getTime() / 1000); };
// a day's readings as 144 ten-minute slots from local midnight (null where there's none)
function pulseDaySlots(points, t0) {
  const out = Array(144).fill(null);
  (points || []).forEach((p) => { const i = Math.floor((p[0] - t0) / 600); if (i >= 0 && i < 144) out[i] = p[1]; });
  return out;
}
// the usual range for each of a local day's slots, from the API's UTC weekday × slot grid
function pulseTypicalDay(utc, t0) {
  if (!utc) return null;
  const lo = [], mid = [], hi = [];
  for (let i = 0; i < 144; i++) {
    const dt = new Date((t0 + i * 600 + 300) * 1000);
    const c = (utc[dt.getUTCDay()] || [])[Math.floor((dt.getUTCHours() * 60 + dt.getUTCMinutes()) / 10)];
    lo.push(c ? c[0] : null); mid.push(c ? c[1] : null); hi.push(c ? c[2] : null);
  }
  return mid.some((v) => v != null) ? { lo, mid, hi } : null;
}
function pulseNear(arr, i) {
  for (let k = 0; k < arr.length; k++) {
    if (arr[i - k] != null) return arr[i - k];
    if (arr[i + k] != null) return arr[i + k];
  }
  return null;
}
// what this time of the week usually looks like — a fact from history, not a verdict on today
// (the chart shows today against that range); only a near-record gets a callout
function pulseStatus(now, typ, slot, allTime, dayName, hour) {
  if (!typ) return '';
  const mid = pulseNear(typ.mid, slot), lo = pulseNear(typ.lo, slot), hi = pulseNear(typ.hi, slot);
  if (!mid) return '';
  const part = hour < 5 ? 'nights' : hour < 12 ? 'mornings' : hour < 17 ? 'afternoons' : hour < 22 ? 'evenings' : 'nights';
  const r10 = (v) => gxNum(Math.round(v / 10) * 10);
  const range = lo && hi && hi > lo ? `${r10(lo)}–${r10(hi)}` : `about ${gxNum(mid)}`;
  const rec = allTime && now >= allTime * 0.97;
  return `<div class="pulse-status-line${rec ? ' rec' : ''}">${rec ? '<i class="fa-solid fa-fire"></i>As busy as it gets <span class="pulse-status-for">— the server is nearly full</span>'
      : `${dayName} ${part} usually have <span class="pulse-status-range">${range}</span> online`}</div>
    <div class="pulse-status-sub">typically about <b>${gxNum(mid)}</b> at this time · last 4 weeks</div>`;
}
const pulsePeak = (label, val, sub, icon) => `<div class="pulse-peak">${icon ? `<span class="pulse-peak-ico"><i class="fa-solid ${icon}"></i></span>` : ''}<div class="pulse-tile-label">${label}</div><div class="pulse-peak-val">${val}</div><div class="pulse-tile-sub">${sub}</div></div>`;
// the busiest 3-hour stretch of a typical day (slot medians → hourly → best window)
function pulseTypicalPeak(mid) {
  const hrs = Array.from({ length: 24 }, (_, h) => { const v = mid.slice(h * 6, h * 6 + 6).filter((x) => x != null); return v.length ? v.reduce((a, b) => a + b, 0) / v.length : null; });
  let best = null;
  for (let h = 0; h < 24; h++) {
    const w = [0, 1, 2].map((k) => hrs[(h + k) % 24]);
    if (w.some((x) => x == null)) continue;
    const v = w.reduce((a, b) => a + b, 0) / 3;
    if (!best || v > best.v) best = { h, v: Math.round(v) };
  }
  return best;
}
// a midnight-to-midnight axis: a label every 3 hours (every 6 when narrow), hairlines between
function pulseDayTicks(w) {
  const every = (w || 580) < 520 ? 6 : 3, out = [];
  for (let h = 0; h < 24; h += every) out.push({ i: h * 6, label: `${pulseHr(h).n}${pulseHr(h).ap === 'AM' ? 'a' : 'p'}`, line: h > 0 });
  return out;
}
// a day tile's little picture: the day's line over its usual range
function pulseMiniDay(vals, ty) {
  const all = [...vals, ...(ty ? ty.hi : [])].filter((v) => v != null);
  if (all.length < 2) return '';
  const W = 144, H = 36, max = Math.max(...all) || 1;
  const y = (v) => (H - 1 - (v / max) * (H - 4)).toFixed(1);
  let band = '';
  if (ty) {
    const top = [], bot = [];
    ty.hi.forEach((v, i) => { if (v != null && ty.lo[i] != null) { top.push(`${i},${y(v)}`); bot.unshift(`${i},${y(ty.lo[i])}`); } });
    if (top.length > 1) band = `<polygon points="${top.join(' ')} ${bot.join(' ')}" fill="${PULSE_C.ly}" opacity="0.22"/>`;
  }
  const pts = vals.map((v, i) => (v == null ? null : `${i},${y(v)}`)).filter(Boolean);
  return `<svg class="pulse-day-spark" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" width="100%" height="${H}" aria-hidden="true">${band}<polyline points="${pts.join(' ')}" fill="none" stroke="${PULSE_C.avg}" stroke-width="1.6" stroke-linejoin="round" vector-effect="non-scaling-stroke"/></svg>`;
}

// the big number counts to each new reading (from 0 on first show) and gives a little bump when it changes
function pulseCountTo(el, to) {
  const from = el.dataset.v != null ? Number(el.dataset.v) : 0;
  el.dataset.v = to;
  if (from === to) { el.textContent = gxNum(to); return; }
  if (el.dataset.v != null && from) { el.classList.remove('bump'); void el.offsetWidth; el.classList.add('bump'); }
  if (window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches) { el.textContent = gxNum(to); return; }
  const t0 = performance.now(), dur = from ? 700 : 900;
  cancelAnimationFrame(el._raf);
  const step = (t) => {
    const k = Math.min(1, (t - t0) / dur), e = 1 - Math.pow(1 - k, 3);
    el.textContent = gxNum(Math.round(from + (to - from) * e));
    if (k < 1) el._raf = requestAnimationFrame(step);
  };
  el._raf = requestAnimationFrame(step);
}
async function loadPulsePage(force = false, quiet = false) {
  if (pulseState.loaded && !force) { renderPulsePage(); return; }
  if (pulseState.loading) return;
  pulseState.loading = true;
  // a refetch keeps the last render on screen, dimmed — no spinner, no jump
  // (quiet = the background refresh: no dimming, no error toast — it just tries again next time)
  const refetch = !!pulseState.data;
  if (refetch && !quiet) $('#pulse-body').classList.add('pulse-refetch');
  else $('#pulse-loading').hidden = false;
  $('#pulse-empty').hidden = true;
  const params = pulseState.from && pulseState.to ? { from: pulseState.from, to: pulseState.to } : { range: pulseState.range };
  let res;
  try { res = await apiFetch('GET', 'api/pulse_history.php', { params }); } catch (e) { res = { ok: false, error: String(e) }; }
  pulseState.loading = false;
  $('#pulse-loading').hidden = true;
  $('#pulse-body').classList.remove('pulse-refetch');
  if (!res.ok || !res.data) {
    if (refetch) { if (!quiet) toast(`Server Pulse: ${res.error || 'failed to load'}`, false); return; }
    $('#pulse-empty').textContent = `Error: ${res.error || 'failed to load'}`;
    $('#pulse-empty').hidden = false;
    $('#pulse-body').hidden = true;
    return;
  }
  pulseState.data = res.data;
  pulseState.loaded = true;
  gxUpdated('#pulse-updated', res.data.generated);
  renderPulsePage();
}

function renderPulsePage() {
  const d = pulseState.data;
  if (!d) return;
  $('#pulse-body').hidden = false;
  document.querySelectorAll('#pulse-rangetabs .gx-aggtab').forEach((b) => b.classList.toggle('active', d.range !== 'custom' && b.dataset.pulserange === pulseState.range));
  // the History head names the range the filters above picked (the cards up top are fixed windows)
  const RANGE_LBL = { '1m': 'last month', '3m': 'last 3 months', '6m': 'last 6 months', '1y': 'last year', all: 'all time' };
  $('#pulse-range-label').textContent = d.range === 'custom' && d.from
    ? `${pulseDate(d.from)} – ${pulseDate(d.to)}` : (RANGE_LBL[d.range] || '');
  pulseApplyFolds();   // before any chart measures its width
  const k = d.kpis || {}, rec = d.records || {}, sp = d.spark || {};
  const chartW = (sel) => Math.round($(sel).clientWidth || 580);
  // an older api/pulse_history.php has no hours / records / hours per player yet:
  // those pieces stay hidden (set before any chart measures its width)
  const hasHours = !!(d.hours && d.hours.utc), hasHpp = k.hpp_30 !== undefined, hasTyp = !!(d.typical && d.typical.utc);
  $('#pulse-heat').closest('.pulse-card').hidden = !hasHours;
  $('#pulse-records').hidden = !d.records;
  $('#pulse-records').previousElementSibling.hidden = !d.records;
  $('#pulse-hpp-chart').closest('.pulse-card').hidden = !hasHpp;
  $('#page-pulse .pulse-grid2').classList.toggle('solo', !hasHpp);
  $('#pulse-tiles').classList.toggle('three', !hasHpp);

  // ---- online now: today drawn over a typical day for this weekday ----
  const live = d.live || { points: [], now: 0 };
  const lp = live.points || [];
  const tz = pulseTzName();
  const nowD = new Date();
  const t0 = pulseMidnight(nowD);
  const dayName = PULSE_DAYS[nowD.getDay()];
  const typUtc = hasTyp ? d.typical.utc : null;
  const today = pulseDaySlots(lp, t0);
  const typ = pulseTypicalDay(typUtc, t0);
  const nowSlot = Math.min(143, Math.max(0, Math.floor((Date.now() / 1000 - t0) / 600)));
  $('#pulse-live-sub').textContent = `today against a typical ${dayName} · your time${tz ? ` (${tz})` : ''}`;
  pulseCountTo($('#pulse-now'), live.now); $('#pulse-now-mini').innerHTML = `${gxNum(live.now)}<span>online</span>`;   // shown while the card is folded
  // the slot of the latest reading (the same moment the AI line describes)
  const lastSlot = lp.length ? Math.min(143, Math.max(0, Math.floor((lp[lp.length - 1][0] - t0) / 600))) : nowSlot;
  $('#pulse-now-status').innerHTML = pulseStatus(live.now, typ, lastSlot, rec.peak_online ? rec.peak_online.value : 0, dayName, nowD.getHours());
  // today's peak · when this weekday usually peaks · the all-time high
  const peaks = [];
  const tMax = Math.max(...today.filter((v) => v != null), 0);
  if (tMax) {
    const at = today.lastIndexOf(tMax);
    let sub = pulseTime(t0 + at * 600);
    if (tMax === rec.today_peak && rec.today_since === 0) sub += ' · an all-time high';
    else if (tMax === rec.today_peak && rec.today_since && rec.today_since < Date.now() / 1000 - 3 * 86400) sub += ` · most since ${pulseDate(rec.today_since, { month: 'short', day: 'numeric' })}`;
    peaks.push(pulsePeak("Today's peak", gxNum(tMax), sub, 'fa-bolt'));
  } else peaks.push(pulsePeak("Today's peak", '—', 'no readings yet today', 'fa-bolt'));   // keep the card so the row never shifts
  const usualPeak = typ ? pulseTypicalPeak(typ.mid) : null;
  if (usualPeak) peaks.push(pulsePeak("Usual peak", pulseSpan(usualPeak.h, 3), `${dayName}s · about ${gxNum(usualPeak.v)}`, 'fa-clock'));
  // different accounts on the latest finished day (999 at once is the server's cap, so no all-time-high tile)
  const ac = d.accounts;
  if (ac && ac.total) peaks.push(pulsePeak('Active accounts', gxNum(ac.total), `players on ${new Date(`${ac.day}T12:00:00`).toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric' })}`, 'fa-users'));
  $('#pulse-peaks').innerHTML = peaks.join('');
  // the AI read of the numbers (api/pulse_history.php → includes/pulse_ai.php, every 10 minutes)
  const ai = d.ai && d.ai.text ? d.ai : null;
  $('#pulse-ai').hidden = !ai;
  if (ai) $('#pulse-ai').innerHTML = `<i class="fa-solid fa-wand-magic-sparkles"></i><span class="pulse-ai-text">${escapeHtml(ai.text)}</span><span class="pulse-ai-meta" title="Written by AI from the numbers on this page">AI summary · ${gxAgo(ai.created)}</span>`;
  const todayVals = today.map((v, i) => (i <= nowSlot ? v : null));
  const todaySeries = [];
  if (typ) todaySeries.push({ name: `Usual ${dayName}`, values: typ.mid, range: { lo: typ.lo, hi: typ.hi }, color: PULSE_C.ly, dash: true, width: 1.2 });
  todaySeries.push({ name: 'Today', values: todayVals, color: PULSE_C.avg, width: 2.2, dot: true });
  const tW = chartW('#pulse-today-chart');
  // expanded: the chart takes the whole card (the number, tiles and AI line step aside)
  const big = !!pulseState.todayBig;
  $('.pulse-live').classList.toggle('pulse-live-big', big);
  $('[data-pulseexpand]').innerHTML = big ? '<i class="fa-solid fa-compress"></i>Shrink chart' : '<i class="fa-solid fa-expand"></i>Expand chart';
  const drawToday = (h) => {
    $('#pulse-today-chart').innerHTML = todayVals.some((v) => v != null) || typ
      ? gxLineChart(todaySeries, { zero: true, h, w: tW, xTicks: pulseDayTicks(tW), labels: today.map((_, i) => pulseTime(t0 + i * 600)) })
      : '<div class="settings-sub">no samples yet</div>';
  };
  // expanded fills the card's own height (it never grows the card): draw small, measure, grow into the freed space
  drawToday(170);
  if (!big) pulseState.liveCardH = $('.pulse-live').offsetHeight;
  else drawToday(Math.min(520, 170 + Math.max(0, (pulseState.liveCardH || 0) - $('.pulse-live').offsetHeight)));

  // ---- this week: each day against a typical one ----
  const days = [];
  for (let j = 0; j <= 6; j++) {   // newest first: Today, then back through the week
    const dd = new Date(nowD); dd.setDate(nowD.getDate() - j);
    const d0 = pulseMidnight(dd);
    const vals = j === 0 ? todayVals : pulseDaySlots(lp, d0);
    const ty = pulseTypicalDay(typUtc, d0);
    const pairs = vals.map((v, i) => [v, ty ? ty.mid[i] : null]).filter((x) => x[0] != null);
    // past days need 2h of readings to count; today always shows (just after midnight it has only a few)
    if (pairs.length < 12 && j !== 0) continue;
    const avg = pairs.length >= 12 ? pairs.reduce((a, x) => a + x[0], 0) / pairs.length : null;
    const withTyp = pairs.filter((x) => x[1] != null);
    const pct = withTyp.length ? Math.round((withTyp.reduce((a, x) => a + x[0], 0) / Math.max(1, withTyp.reduce((a, x) => a + x[1], 0)) - 1) * 100) : null;
    const typAvg = withTyp.length ? withTyp.reduce((a, x) => a + x[1], 0) / withTyp.length : null;
    days.push({ j, dd, avg, pct, typAvg, vals, ty });
  }
  $('#pulse-days').innerHTML = days.length ? days.map((x) => {
    // the day's own peak and when — the shaded band in the spark is the typical day
    let pi = -1;
    x.vals.forEach((v, i) => { if (v != null && (pi < 0 || v > x.vals[pi])) pi = i; });
    const peak = pi >= 0 ? `peak <b>${gxNum(x.vals[pi])}</b> ${x.j === 0 ? 'so far' : `at ${pulseTime(pulseMidnight(x.dd) + pi * 600)}`}` : '';
    const name = x.j === 0 ? 'Today' : x.dd.toLocaleDateString([], { weekday: 'short' });
    return `<div class="pulse-day${x.j === 0 ? ' today' : ''}" title="${escapeHtml(x.dd.toLocaleDateString([], { weekday: 'long', month: 'short', day: 'numeric' }))}${x.j === 0 ? ' (so far)' : ''}">
      <div class="pulse-day-head"><span class="pulse-day-name">${name}</span><span class="pulse-day-date">${x.dd.toLocaleDateString([], { month: 'short', day: 'numeric' })}</span></div>
      <div class="pulse-day-val">${x.avg != null ? `${gxNum(Math.round(x.avg))}<span class="pulse-tile-unit">avg</span>${x.pct != null && x.j !== 0 ? `<span class="pulse-day-vs ${x.pct > 0 ? 'gx-up' : x.pct < 0 ? 'gx-down' : ''}" data-tipday="${escapeHtml(x.dd.toLocaleDateString([], { weekday: 'long' }))}" data-tipavg="${Math.round(x.avg)}" data-tiptyp="${x.typAvg != null ? Math.round(x.typAvg) : ''}" data-tippct="${x.pct}">${x.pct > 0 ? '+' : x.pct < 0 ? '−' : ''}${Math.abs(x.pct)}%</span>` : ''}` : '<span class="pulse-day-soon">just started</span>'}</div>
      <div class="pulse-day-peak">${peak || 'no readings yet'}</div>
      ${pulseMiniDay(x.vals, x.ty)}
    </div>`;
  }).join('') : '<div class="settings-sub">not enough samples yet</div>';

  // the day × hour grid (Trends) in the viewer's time
  const grid = pulseLocalGrid(hasHours ? d.hours.utc : null);

  // ---- KPI tiles ----
  const spark = (vals, color) => {
    const sv = gxDownsample((vals || []).filter((v) => v != null), 48);
    return sv.length > 1 ? `<div class="pulse-tile-spark">${gxSpark(sv, { w: 240, h: 34, color, fill: true })}</div>` : '';
  };
  const tile = (label, value, unit, sub, chips, trend) => `<div class="pulse-tile">
      <div class="pulse-tile-label">${label}</div>
      <div class="pulse-tile-val">${value}${unit ? `<span class="pulse-tile-unit">${unit}</span>` : ''}</div>
      <div class="pulse-tile-chips">${chips || '<span class="pulse-chip pulse-chip-flat">—</span>'}</div>
      <div class="pulse-tile-sub">${sub}</div>${trend}</div>`;
  const hppTrend = (d.daily || []).slice(-30).map((x) => x.hpp);
  $('#pulse-tiles').innerHTML =
    (k.today_avg ? tile('Online today', gxNum(k.today_avg), 'avg', `peak ${gxNum(k.today_max)}`, pulseChip(k.today_avg, k.yesterday_avg, 'vs yesterday'), spark(sp.today, PULSE_C.avg))
      : tile('Online today', '—', '', 'no readings yet today', '&nbsp;', ''))   // just after midnight: no 0 / −100%
    + tile('Last 7 days', gxNum(k.seven_avg), 'avg', `peak ${gxNum(k.seven_max)}`, pulseChip(k.seven_avg, k.prev_seven_avg, 'vs week before') + pulseChip(k.seven_avg, k.seven_avg_ly, 'vs last year'), spark(sp.seven, PULSE_C.avg))
    + tile('Last 30 days', gxNum(k.thirty_avg), 'avg', `peak ${gxNum(k.thirty_max)}`, pulseChip(k.thirty_avg, k.prev_thirty_avg, 'vs month before') + pulseChip(k.thirty_avg, k.thirty_avg_ly, 'vs last year'), spark(sp.thirty, PULSE_C.avg))
    + (!hasHpp ? '' : tile('Hours per player', pulseHrs(k.hpp_30), 'h a day', 'average over 30 days', pulseChip(k.hpp_30, k.prev_hpp_30, 'vs 30 days before', pulseHrs), spark(hppTrend, PULSE_C.hpp)));

  // ---- day × hour heatmap (Monday first, weekend together at the bottom) ----
  const vals = grid.flat().filter((v) => v != null);
  if (vals.length) {
    const lo = Math.min(...vals), hi = Math.max(...vals), span = (hi - lo) || 1;
    // curved so ordinary hours stay quiet and only the real peaks glow (a straight scale read as one solid red block)
    const heatA = (t) => (0.04 + 0.86 * Math.pow(Math.max(0, Math.min(1, t)), 2.2)).toFixed(3);
    const alpha = (v) => heatA((v - lo) / span);
    const head = '<span></span>' + Array.from({ length: 24 }, (_, h) => `<span class="pulse-heat-h">${h % 3 === 0 ? `${pulseHr(h).n}${pulseHr(h).ap === 'AM' ? 'a' : 'p'}` : ''}</span>`).join('');
    const rows = [1, 2, 3, 4, 5, 6, 0].map((w) => `<span class="pulse-heat-day">${PULSE_DAYS[w].slice(0, 3)}</span>`
      + grid[w].map((v, h) => v == null
        ? `<span class="pulse-heat-cell empty" data-day="${PULSE_DAYS[w]}" data-hr="${pulseHourLabel(h)}"></span>`
        : `<span class="pulse-heat-cell" style="--a:${alpha(v)}" data-day="${PULSE_DAYS[w]}" data-hr="${pulseHourLabel(h)}" data-v="${gxNum(v)}"${v === hi ? ' data-top="week"' : v === Math.max(...grid[w].filter((x) => x != null)) ? ' data-top="day"' : ''}></span>`).join('')).join('');
    const steps = [0, 0.25, 0.5, 0.75, 1].map((t) => `<span class="pulse-heat-cell" style="--a:${heatA(t)}"></span>`).join('');
    $('#pulse-heat').innerHTML = `<div class="pulse-heat-grid">${head}${rows}</div>
      <div class="pulse-heat-key"><em class="pulse-heat-key-top"><b class="pulse-heat-cell" data-top="week" style="--a:${heatA(1)}"></b>busiest hour<b class="pulse-heat-cell" data-top="day" style="--a:${heatA(0.6)}"></b>busiest on each day</em><span>about ${gxNum(lo)} online</span>${steps}<span>about ${gxNum(hi)}</span></div>`;
  } else {
    $('#pulse-heat').innerHTML = '<div class="settings-sub">not enough history yet</div>';
  }
  $('#pulse-heat-sub').textContent = `average online · your time${tz ? ` (${tz})` : ''} · last 8 weeks`;

  // ---- history over the range ----
  const pulse = d.pulse || [], daily = d.daily || [];
  const lyOn = new Map((d.pulse_ly || []).map((p) => [p.ts, p.online]));
  const dly = d.daily_ly || {};
  const hasLy = lyOn.size > 0;
  const fmtDay = (ts) => wealthDateLabel(ts);
  $('#pulse-hist-sub').textContent = pulse.length ? (d.bucket >= 86400 ? 'daily average and daily peak' : d.bucket >= 3600 ? 'hourly average and peak' : '10-minute samples') + (hasLy ? ' · gray is the same days last year' : '') : '';
  const histSeries = [
    { values: pulse.map((p) => p.peak), color: PULSE_C.peak, name: 'Peak', width: 1.2 },
    { values: pulse.map((p) => p.online), color: PULSE_C.avg, name: 'Average', fill: true },
  ];
  if (hasLy) histSeries.push({ values: pulse.map((p) => (lyOn.has(p.ts) ? lyOn.get(p.ts) : null)), color: PULSE_C.ly, name: 'Average last year', dash: true });
  $('#pulse-hist-chart').innerHTML = pulse.length > 1
    ? gxLineChart(histSeries, { zero: true, h: 236, w: chartW('#pulse-hist-chart'), xTicks: pulseTimeTicks(pulse.map((p) => p.ts), 'auto', chartW('#pulse-hist-chart')), labels: pulse.map((p) => fmtDay(p.ts)) })
    : '<div class="settings-sub">no samples in this range</div>';
  // one column per day — or per week when days would be thinner than 3px (1Y / All)
  const acctW = chartW('#pulse-acct-chart');
  const cols = pulseDailyCols(daily, dly, acctW);
  const acctSeries = [{ values: cols.map((c) => c.total), color: PULSE_C.acct, name: cols.weekly ? 'Weekly average' : 'Active accounts', bars: true, faint: cols.map((c) => c.filled) }];
  // last year cuts through the bars as a gap in the card's surface color — no extra ink
  const lyCols = cols.filter((c) => c.ly != null && !c.filled);
  if (lyCols.length) acctSeries.push({ values: cols.map((c) => (c.filled ? null : c.ly)), color: 'var(--bg-secondary)', swatch: PULSE_C.ly, name: 'Same time last year', width: 3 });
  const lyPct = lyCols.length ? Math.round((lyCols.reduce((a, c) => a + c.total, 0) / Math.max(1, lyCols.reduce((a, c) => a + c.ly, 0)) - 1) * 100) : null;
  $('#pulse-acct-sub').textContent = (cols.weekly ? 'daily, averaged by week' : 'different accounts each day')
    + (lyPct == null ? '' : lyPct === 0 ? ' · same as last year' : ` · ${lyPct > 0 ? 'up' : 'down'} ${Math.abs(lyPct)}% on last year`);
  $('#pulse-acct-chart').innerHTML = cols.length > 1
    ? gxLineChart(acctSeries, { zero: true, h: 196, w: acctW, xTicks: pulseTimeTicks(cols.map((c) => c.t), 'auto', acctW), labels: cols.map((c) => c.label) })
    : '<div class="settings-sub">no daily counts in this range</div>';
  const stale = d.daily_last && d.daily_last < Date.now() / 1000 - 2 * 86400;
  $('#pulse-acct-note').hidden = !stale;
  if (stale) $('#pulse-acct-note').textContent = `No new daily counts since ${pulseDate(d.daily_last, { month: 'short', day: 'numeric' })} — the game's daily-account feed hasn't updated.`;
  const hpp = daily.filter((x) => x.hpp != null);
  $('#pulse-hpp-chart').innerHTML = hpp.length > 1
    ? gxLineChart([{ values: hpp.map((x) => x.hpp), color: PULSE_C.hpp, name: '', fill: true }], { zero: true, h: 196, w: chartW('#pulse-hpp-chart'), xTicks: pulseTimeTicks(hpp.map(pulseDayTs), 'auto', chartW('#pulse-hpp-chart')), labels: hpp.map((x) => x.date || fmtDay(x.ts)), yFormat: (v) => `${Math.round(v * 100) / 100}h` })
    : '<div class="settings-sub">no daily counts in this range</div>';

  // ---- records ----
  const recTile = (icon, label, value, unit, when) => `<div class="pulse-record"><i class="fa-solid ${icon} pulse-record-icon"></i><div><div class="pulse-tile-label">${label}</div><div class="pulse-record-val">${value}${unit ? `<span class="pulse-tile-unit">${unit}</span>` : ''}</div><div class="pulse-tile-sub">${when}</div></div></div>`;
  const po = rec.peak_online, pd = rec.peak_daily, bm = rec.best_month;
  $('#pulse-records').innerHTML = [
    po ? recTile('fa-trophy', 'Most online at once', gxNum(po.value), '', `${po.value >= 999 ? 'the server’s cap · first reached ' : ''}${pulseDate(po.ts)}`) : '',
    pd ? recTile('fa-users', 'Most players in a day', gxNum(pd.value), '', pulseDate(pd.ts)) : '',
    bm ? recTile('fa-calendar-check', 'Busiest month', gxNum(bm.value), 'avg online', pulseDate(bm.ts, { month: 'long', year: 'numeric' })) : '',
  ].join('');
}

// while the page is open, check for a new sample every minute (one tiny query) and
// redraw quietly when one lands — samples come about every 10 minutes
setInterval(async () => {
  if (!document.getElementById('page-pulse')?.classList.contains('active') || !pulseState.loaded || pulseState.loading || document.hidden) return;
  const pts = (pulseState.data && pulseState.data.live && pulseState.data.live.points) || [];
  const last = pts.length ? pts[pts.length - 1][0] : 0;
  let res;
  try { res = await apiFetch('GET', 'api/pulse_history.php', { params: { latest: 1 } }); } catch (_) { return; }
  if (res && res.ok && res.data && res.data.ts > last) loadPulsePage(true, true);
}, 60 * 1000);

// ---- custom dates: a booking-site calendar ----
// drag across days, or click a first day and then a last one; two months side by side (one on a phone).
// The pointer is captured by the popover so a drag keeps tracking on touch too.
const pulseIso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const pulseIsoLabel = (iso, year = false) => new Date(`${iso}T12:00`).toLocaleDateString([], year ? { month: 'short', day: 'numeric', year: 'numeric' } : { month: 'short', day: 'numeric' });
function pulseCalLabel() {
  const b = document.getElementById('pulse-datebtn');
  if (!b) return;
  const on = !!(pulseState.from && pulseState.to);
  b.classList.toggle('active', on);
  b.innerHTML = `<i class="fa-solid fa-calendar-days"></i><span>${on ? `${pulseIsoLabel(pulseState.from)} – ${pulseIsoLabel(pulseState.to)}` : 'Dates'}</span>`;
}
function pulseCalClose() {
  const pop = document.querySelector('.pulse-cal');
  if (!pop) return;
  pop._off();
  pop.remove();
  document.getElementById('pulse-datebtn')?.setAttribute('aria-expanded', 'false');
}
function pulseCalOpen(btn, onApply) {
  if (document.querySelector('.pulse-cal')) { pulseCalClose(); return; }
  const today = pulseIso(new Date());
  const st = { a: pulseState.from || '', b: pulseState.to || '', hover: '', picking: false, drag: false };
  const months = () => (window.innerWidth < 640 ? 1 : 2);
  // the right-hand month shows the end date (or this month)
  const end = st.b ? new Date(`${st.b}T12:00`) : new Date();
  let vy = end.getFullYear(), vm = end.getMonth() - (months() - 1);
  const pop = document.createElement('div');
  pop.className = 'pulse-cal';
  pop.setAttribute('role', 'dialog');
  pop.setAttribute('aria-label', 'Pick a date range');
  document.body.appendChild(pop);
  btn.setAttribute('aria-expanded', 'true');

  const span = () => {
    let a = st.a, b = st.picking ? (st.hover || '') : st.b;
    if (a && b && b < a) [a, b] = [b, a];
    return [a, b || a];
  };
  const monthHtml = (y, m) => {
    const first = new Date(y, m, 1), days = new Date(y, m + 1, 0).getDate();
    let h = `<div class="pulse-cal-month"><div class="pulse-cal-title">${first.toLocaleDateString([], { month: 'long', year: 'numeric' })}</div><div class="pulse-cal-grid">`;
    h += ['S', 'M', 'T', 'W', 'T', 'F', 'S'].map((x) => `<span class="pulse-cal-dow">${x}</span>`).join('');
    for (let i = 0; i < first.getDay(); i++) h += '<span></span>';
    for (let d = 1; d <= days; d++) {
      const iso = pulseIso(new Date(y, m, d)), off = iso > today;
      h += `<button type="button" class="pulse-cal-day${off ? ' off' : ''}${iso === today ? ' today' : ''}" data-d="${iso}"${off ? ' disabled' : ''}>${d}</button>`;
    }
    return `${h}</div></div>`;
  };
  // repaint the selection in place (no re-render mid-drag)
  const paint = () => {
    const [lo, hi] = span();
    pop.querySelectorAll('.pulse-cal-day').forEach((el) => {
      const d = el.dataset.d;
      el.classList.toggle('in', !!lo && d >= lo && d <= hi);
      el.classList.toggle('lo', d === lo);
      el.classList.toggle('hi', d === hi);
    });
    const n = lo ? Math.round((new Date(`${hi}T12:00`) - new Date(`${lo}T12:00`)) / 86400000) + 1 : 0;
    const yr = lo && (lo.slice(0, 4) !== hi.slice(0, 4) || lo.slice(0, 4) !== today.slice(0, 4));
    pop.querySelector('.pulse-cal-sel').innerHTML = !lo ? 'Drag across the days, or pick a first and a last day'
      : st.picking && !st.drag ? `<b>${pulseIsoLabel(lo, yr)}</b> · now pick the last day`
      : `<b>${pulseIsoLabel(lo, yr)}</b> – <b>${pulseIsoLabel(hi, yr)}</b> · ${n} day${n === 1 ? '' : 's'}`;
    pop.querySelector('[data-cal="go"]').disabled = !(st.a && st.b && !st.picking);
  };
  const render = () => {
    const ms = [];
    for (let i = 0; i < months(); i++) { const dt = new Date(vy, vm + i, 1); ms.push(monthHtml(dt.getFullYear(), dt.getMonth())); }
    const last = new Date(vy, vm + months() - 1, 1);
    const atEnd = pulseIso(last).slice(0, 7) >= today.slice(0, 7);
    pop.innerHTML = `<button type="button" class="pulse-cal-nav prev" data-cal="prev" aria-label="Earlier months"><i class="fa-solid fa-chevron-left"></i></button>
      <button type="button" class="pulse-cal-nav next" data-cal="next" aria-label="Later months"${atEnd ? ' disabled' : ''}><i class="fa-solid fa-chevron-right"></i></button>
      <div class="pulse-cal-months">${ms.join('')}</div>
      <div class="pulse-cal-foot"><span class="pulse-cal-sel"></span>
        <button type="button" class="btn btn-sm btn-outline-secondary" data-cal="clear">Clear</button>
        <button type="button" class="btn btn-sm btn-accent" data-cal="go">Show</button></div>`;
    paint();
    place();
  };
  const place = () => {
    const r = btn.getBoundingClientRect(), w = pop.offsetWidth, h = pop.offsetHeight;
    pop.style.left = `${Math.max(8, Math.min(r.right - w, window.innerWidth - w - 8))}px`;
    pop.style.top = `${Math.max(8, Math.min(r.bottom + 6, window.innerHeight - h - 8))}px`;
  };
  const dayAt = (e) => {
    const el = document.elementFromPoint(e.clientX, e.clientY)?.closest('.pulse-cal-day');
    return el && !el.disabled && pop.contains(el) ? el.dataset.d : '';
  };

  pop.addEventListener('pointerdown', (e) => {
    const d = dayAt(e);
    if (!d) return;
    e.preventDefault();
    if (st.picking) { st.b = d; st.picking = false; } // second click closes the range
    else { st.a = d; st.b = ''; st.hover = d; st.picking = true; st.drag = true; try { pop.setPointerCapture(e.pointerId); } catch (_) { /* synthetic or already-released pointer */ } }
    if (!st.picking && st.b < st.a) [st.a, st.b] = [st.b, st.a];
    paint();
  });
  pop.addEventListener('pointermove', (e) => {
    if (!st.picking) return;
    const d = dayAt(e);
    if (d && d !== st.hover) { st.hover = d; paint(); }
  });
  pop.addEventListener('pointerup', () => {
    if (!st.drag) return;
    st.drag = false;
    if (st.hover && st.hover !== st.a) { // dragged to another day: the range is done
      st.b = st.hover; st.picking = false;
      if (st.b < st.a) [st.a, st.b] = [st.b, st.a];
    }
    paint();
  });
  pop.addEventListener('click', (e) => {
    const c = e.target.closest('[data-cal]');
    if (!c || c.disabled) return;
    const k = c.dataset.cal;
    if (k === 'prev' || k === 'next') { const dt = new Date(vy, vm + (k === 'prev' ? -1 : 1), 1); vy = dt.getFullYear(); vm = dt.getMonth(); render(); }
    else if (k === 'clear') { st.a = ''; st.b = ''; st.hover = ''; st.picking = false; paint(); }
    else if (k === 'go') { const a = st.a, b = st.b; pulseCalClose(); onApply(a, b); }
  });
  const outside = (e) => { if (!pop.contains(e.target) && !btn.contains(e.target)) pulseCalClose(); };
  const key = (e) => { if (e.key === 'Escape') pulseCalClose(); };
  const moved = () => place();
  document.addEventListener('pointerdown', outside, true);
  document.addEventListener('keydown', key);
  window.addEventListener('resize', moved);
  document.addEventListener('scroll', moved, true);
  pop._off = () => {
    document.removeEventListener('pointerdown', outside, true);
    document.removeEventListener('keydown', key);
    window.removeEventListener('resize', moved);
    document.removeEventListener('scroll', moved, true);
  };
  render();
}

// heatmap: an instant tooltip for the cell under the pointer (and its day label lights up)
function pulseHeatTip(e) {
  let tip = document.querySelector('.pulse-heat-tip');
  const cell = e.type === 'pointerleave' ? null : e.target.closest('.pulse-heat-grid .pulse-heat-cell');
  document.querySelectorAll('.pulse-heat-day.hl').forEach((el) => el.classList.remove('hl'));
  if (!cell) { if (tip) tip.hidden = true; return; }
  tip = pulseTipEl();
  const day = cell.dataset.day, hr = cell.dataset.hr, v = cell.dataset.v;
  let lbl = cell;
  while (lbl && !lbl.classList.contains('pulse-heat-day')) lbl = lbl.previousElementSibling;
  if (lbl) lbl.classList.add('hl');
  const note = cell.dataset.top === 'week' ? 'the busiest hour of the week' : cell.dataset.top === 'day' ? `the busiest hour on ${day}s` : '';
  tip.innerHTML = `<div class="gx-tip-label">${day} · ${hr}</div>`
    + (v ? `<div class="gx-tip-row"><span class="gx-tip-sw" style="background:var(--accent)"></span><b>about ${v}</b>&nbsp;online</div>` : '<div class="gx-tip-row">no samples yet</div>')
    + (note ? `<div class="pulse-heat-tip-note"><i class="fa-solid fa-bolt"></i> ${note}</div>` : '');
  pulseTipPlace(tip, cell);
}
// the shared instant tooltip card (heatmap cells, the day tiles' +/-%)
function pulseTipEl() {
  let tip = document.querySelector('.pulse-heat-tip');
  if (!tip) { tip = document.createElement('div'); tip.className = 'gx-tip pulse-heat-tip'; document.body.appendChild(tip); }
  return tip;
}
function pulseTipPlace(tip, el) {
  tip.hidden = false;
  const r = el.getBoundingClientRect(), w = tip.offsetWidth, h = tip.offsetHeight;
  tip.style.left = `${Math.max(6, Math.min(r.left + r.width / 2 - w / 2, window.innerWidth - w - 6))}px`;
  tip.style.top = `${r.top - h - 8 < 6 ? r.bottom + 8 : r.top - h - 8}px`;
}
// a day tile's +/-%: what the day averaged against an average one of that weekday
function pulseDayTip(e) {
  const el = e.type === 'pointerleave' ? null : e.target.closest('.pulse-day-vs');
  if (!el) { const t = document.querySelector('.pulse-heat-tip'); if (t) t.hidden = true; return; }
  const tip = pulseTipEl(), pct = Number(el.dataset.tippct), day = el.dataset.tipday;
  tip.innerHTML = `<div class="gx-tip-label">${day}</div>`
    + `<div class="gx-tip-row"><span class="gx-tip-sw" style="background:var(--accent)"></span><span>averaged <b>${gxNum(Number(el.dataset.tipavg))}</b> online</span></div>`
    + (el.dataset.tiptyp ? `<div class="gx-tip-row"><span class="gx-tip-sw" style="background:#7d8291"></span><span>an average ${day}: <b>${gxNum(Number(el.dataset.tiptyp))}</b></span></div>` : '')
    + `<div class="pulse-heat-tip-note">${pct === 0 ? 'right on the usual' : `${Math.abs(pct)}% ${pct > 0 ? 'above' : 'below'} the usual`} · last 4 weeks</div>`;
  pulseTipPlace(tip, el);
}

function initPulsePage() {
  $('#pulse-rangetabs').addEventListener('click', (e) => {
    const b = e.target.closest('[data-pulserange]');
    if (!b) return;
    pulseState.range = b.dataset.pulserange; pulseState.from = ''; pulseState.to = '';
    pulseCalClose(); pulseCalLabel();
    loadPulsePage(true);
  });
  $('#pulse-datebtn').addEventListener('click', (e) => pulseCalOpen(e.currentTarget, (f, t) => {
    pulseState.from = f; pulseState.to = t;
    pulseCalLabel();
    loadPulsePage(true);
  }));
  $('#pulse-heat').addEventListener('pointerover', pulseHeatTip);
  $('#pulse-days').addEventListener('pointerover', pulseDayTip);
  $('#pulse-days').addEventListener('pointerleave', pulseDayTip);
  $('#pulse-heat').addEventListener('pointerleave', pulseHeatTip);
  document.addEventListener('scroll', () => { const t = document.querySelector('.pulse-heat-tip'); if (t) t.hidden = true; }, true);
  $('#pulse-reload').addEventListener('click', () => loadPulsePage(true));
  // fold / unfold a card from its head (charts redraw at their real width on unfold)
  $('#page-pulse .pulse-scroll').addEventListener('click', (e) => {
    if (e.target.closest('[data-pulseexpand]')) { pulseState.todayBig = !pulseState.todayBig; if (pulseState.data) renderPulsePage(); return; }
    const head = e.target.closest('[data-pulsetoggle]');
    if (!head || e.target.closest('button, input, a')) return;
    const set = pulseFoldSet(), key = head.dataset.pulsetoggle;
    if (set.has(key)) set.delete(key); else set.add(key);
    try { localStorage.setItem('pulse_folds_v2', JSON.stringify([...set])); } catch (_) { /* ignore */ }
    if (pulseState.data) renderPulsePage(); else pulseApplyFolds();
  });
  window.addEventListener('resize', () => { if (document.getElementById('page-pulse')?.classList.contains('active') && pulseState.data) renderPulsePage(); });
}
