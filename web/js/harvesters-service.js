/* Harvester service run (Ideas #46) — one trip list for topping everything up.

   The harvesters in view (character filter / tag / search apply) that need a
   visit within the window you pick — power or maintenance running out, or the
   hopper filling up — grouped by planet, most urgent planet first. Each planet
   says how much power and how many credits to bring to cover the window, and
   copies its /waypoints; "Copy trip list" puts the whole run on the clipboard
   for a note or a second monitor. Read-only: topping up still happens on each
   harvester's own Power / Maint meters. Built on harvesters.js's math
   (harvDrain, harvEffMaintRate, harvHopper, harvWpCmd). */

const harvSvc = { days: 3 };
const HARV_SVC_DAYS = [1, 3, 7, 14, 30];

// one harvester's service needs over the window, or null when it's fine
function harvSvcNeeds(h, days) {
  const now = harvNow(), horizon = now + days * 86400, secs = days * 86400;
  const out = { h, power: null, maint: null, hopper: null, soonest: Infinity };
  const power = harvIsGenerator(h.harvester_type) ? null : harvDrain(h.power_amount, h.power_rate, h.power_set_at);
  if (power && Number(h.power_rate) > 0 && power.depletesAt && power.depletesAt <= horizon) {
    out.power = { at: power.depletesAt, bring: Math.ceil(Math.max(0, (Number(h.power_rate) * secs) / 3600 - power.remaining)) };
    out.soonest = Math.min(out.soonest, power.depletesAt);
  }
  const rate = harvEffMaintRate(h);
  const maint = harvDrain(h.maint_amount, rate, h.maint_set_at);
  if (maint && rate > 0 && maint.depletesAt && maint.depletesAt <= horizon) {
    out.maint = { at: maint.depletesAt, bring: Math.ceil(Math.max(0, (rate * secs) / 3600 - maint.remaining)) };
    out.soonest = Math.min(out.soonest, maint.depletesAt);
  }
  const hop = harvHopper(h);
  if (hop && !hop.stalled) {
    const fullAt = hop.units >= hop.size ? now : hop.fullAt;
    if (fullAt && fullAt <= horizon) {
      out.hopper = { at: fullAt, units: Math.floor(hop.units) };
      out.soonest = Math.min(out.soonest, fullAt);
    }
  }
  return (out.power || out.maint || out.hopper) ? out : null;
}

function harvSvcPlan(days) {
  const rows = harvFilteredItems().map((h) => harvSvcNeeds(h, days)).filter(Boolean);
  const by = new Map();
  for (const r of rows) {
    const key = String(r.h.planet || '').trim() || 'No planet set';
    const p = by.get(key) || { planet: key, rows: [], power: 0, maint: 0, soonest: Infinity };
    p.rows.push(r);
    p.power += r.power ? r.power.bring : 0;
    p.maint += r.maint ? r.maint.bring : 0;
    p.soonest = Math.min(p.soonest, r.soonest);
    by.set(key, p);
  }
  const planets = [...by.values()].sort((a, b) => a.soonest - b.soonest);
  planets.forEach((p) => p.rows.sort((a, b) => a.soonest - b.soonest));
  return planets;
}

const harvSvcPlanetName = (p) => p.replace(/\b\w/g, (c) => c.toUpperCase());
const harvSvcWhen = (at) => (at <= harvNow() ? 'now' : `in ${harvAgo(at - harvNow())}`);

function harvSvcCell(need, label, unit) {
  if (!need) return '<span class="stat_off">—</span>';
  const late = need.at <= harvNow();
  return `<span class="${late ? 'harv-svc-late' : 'harv-svc-soon'}">${late ? `${label} out` : harvSvcWhen(need.at).replace('in ', '')}</span>`
    + (need.bring ? ` <span class="harv-svc-bring">+${fmtShort(need.bring)}${unit}</span>` : '');
}

function renderHarvService() {
  const days = harvSvc.days;
  const planets = harvSvcPlan(days);
  $('#harv-svc-days').innerHTML = HARV_SVC_DAYS.map((d) =>
    `<option value="${d}"${d === days ? ' selected' : ''}>${d === 1 ? 'the next day' : `the next ${d} days`}</option>`).join('');
  const n = planets.reduce((t, p) => t + p.rows.length, 0);
  const totP = planets.reduce((t, p) => t + p.power, 0), totM = planets.reduce((t, p) => t + p.maint, 0);
  $('#harv-svc-sum').innerHTML = n
    ? `<b>${n}</b> harvester${n === 1 ? '' : 's'} on <b>${planets.length}</b> planet${planets.length === 1 ? '' : 's'} ${n === 1 ? 'needs' : 'need'} a visit — bring
       <b>${fmtNum(totP)}</b> power and <b>${fmtNum(totM)}</b> cr to cover ${days === 1 ? 'a day' : `${days} days`}`
    : '';
  $('#harv-svc-copy').disabled = !n;
  if (!n) {
    $('#harv-svc-list').innerHTML = `<div class="empty-state is-compact">Nothing needs a visit in ${days === 1 ? 'the next day' : `the next ${days} days`} — power, maintenance and hoppers are all fine.</div>`;
    return;
  }
  $('#harv-svc-list').innerHTML = planets.map((p, i) => {
    const wps = p.rows.map((r) => harvWpCmd(r.h)).filter(Boolean);
    const bring = [p.power ? `${fmtNum(p.power)} power` : '', p.maint ? `${fmtNum(p.maint)} cr` : ''].filter(Boolean).join(' · ');
    return `<div class="harv-svc-planet">
      <div class="harv-svc-head">
        <span class="harv-svc-pname"><i class="fa-solid fa-earth-americas"></i> ${escapeHtml(harvSvcPlanetName(p.planet))}</span>
        <span class="harv-svc-pmeta">${p.rows.length} harvester${p.rows.length === 1 ? '' : 's'}${bring ? ` · bring ${bring}` : ''}</span>
        ${wps.length ? `<button class="btn btn-sm btn-outline-secondary harv-svc-wp" data-svcwp="${i}" title="Copy /waypoint commands for ${wps.length === p.rows.length ? 'these harvesters' : `the ${wps.length} with coordinates`}"><i class="fa-solid fa-location-dot"></i> Waypoints</button>` : ''}
      </div>
      <table class="data-grid harv-svc-grid"><thead><tr>
        <th class="col-name">Harvester</th><th class="col-text">Character</th><th>Power</th><th>Maint</th><th>Hopper</th>
      </tr></thead><tbody>${p.rows.map((r) => `<tr>
        <td class="col-name">${escapeHtml(r.h.name || harvShortType(r.h.harvester_type))}${r.h.resource_name && !String(r.h.name || '').toLowerCase().includes(String(r.h.resource_name).toLowerCase()) ? ` <span class="harv-svc-res">${escapeHtml(r.h.resource_name)}</span>` : ''}</td>
        <td class="col-text">${r.h.character_name ? escapeHtml(r.h.character_name) : '<span class="stat_off">—</span>'}</td>
        <td>${harvSvcCell(r.power, 'power', '')}</td>
        <td>${harvSvcCell(r.maint, 'maint', ' cr')}</td>
        <td>${r.hopper ? `<span class="${r.hopper.at <= harvNow() ? 'harv-svc-late' : 'harv-svc-soon'}">${r.hopper.at <= harvNow() ? 'full' : `full ${harvSvcWhen(r.hopper.at)}`}</span>` : '<span class="stat_off">—</span>'}</td>
      </tr>`).join('')}</tbody></table>
    </div>`;
  }).join('');
  harvSvc.planets = planets;
}

// plain-text trip list: planet, what to bring, each stop with its waypoint
function harvSvcText() {
  const days = harvSvc.days;
  const out = [`Harvester service run — covering ${days === 1 ? '1 day' : `${days} days`}`];
  for (const p of harvSvc.planets || []) {
    const bring = [p.power ? `${fmtNum(p.power)} power` : '', p.maint ? `${fmtNum(p.maint)} cr` : ''].filter(Boolean).join(', ');
    out.push('', `${harvSvcPlanetName(p.planet)}${bring ? ` — bring ${bring}` : ''}`);
    for (const r of p.rows) {
      const bits = [];
      if (r.power) bits.push(r.power.at <= harvNow() ? 'out of power' : `power ${harvSvcWhen(r.power.at)}`);
      if (r.maint) bits.push(r.maint.at <= harvNow() ? 'maint empty' : `maint ${harvSvcWhen(r.maint.at)}`);
      if (r.hopper) bits.push(r.hopper.at <= harvNow() ? 'hopper full' : `hopper full ${harvSvcWhen(r.hopper.at)}`);
      out.push(`- ${r.h.name || harvShortType(r.h.harvester_type)}${r.h.character_name ? ` (${r.h.character_name})` : ''}: ${bits.join(', ')}`);
      const wp = harvWpCmd(r.h);
      if (wp) out.push(`  ${wp}`);
    }
  }
  return out.join('\n') + '\n';
}

function openHarvService() {
  renderHarvService();
  $('#harv-svc-modal').hidden = false;
}

function initHarvService() {
  const modal = $('#harv-svc-modal');
  if (!modal) return;
  $('#harv-service').addEventListener('click', openHarvService);
  $('#harv-svc-days').addEventListener('change', (e) => {
    harvSvc.days = safeInt(e.target.value) || 3;
    try { localStorage.setItem('harv_svc_days', String(harvSvc.days)); } catch (_) {}
    renderHarvService();
  });
  try { const d = safeInt(localStorage.getItem('harv_svc_days')); if (HARV_SVC_DAYS.includes(d)) harvSvc.days = d; } catch (_) {}
  $('#harv-svc-list').addEventListener('click', (e) => {
    const b = e.target.closest('[data-svcwp]');
    if (!b) return;
    const p = (harvSvc.planets || [])[safeInt(b.dataset.svcwp)];
    const lines = p ? p.rows.map((r) => harvWpCmd(r.h)).filter(Boolean) : [];
    if (lines.length) copyTextToClipboard(lines.join('\n') + '\n', `Copied ${lines.length} waypoint${lines.length === 1 ? '' : 's'} for ${harvSvcPlanetName(p.planet)}`);
  });
  $('#harv-svc-copy').addEventListener('click', () => copyTextToClipboard(harvSvcText(), 'Trip list copied'));
  const close = () => { modal.hidden = true; };
  $('#harv-svc-close').addEventListener('click', close);
  modal.addEventListener('click', (e) => { if (e.target === modal) close(); });
  modal.addEventListener('keydown', (e) => { if (e.key === 'Escape') close(); });
}
