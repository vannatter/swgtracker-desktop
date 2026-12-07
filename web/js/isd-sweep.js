/* Survey Droid page — galaxy sweep grid (Ideas #64). Every planet × droid class,
   coloured by how old the newest report from ANY player is, so droid owners can
   see which surveys the galaxy needs next instead of all re-surveying Naboo.
   Fresh reports keep resource planets current and take despawned resources off
   for everyone — the site only takes a resource off on a report under 2 days old
   (ISD_ABSENT_MAX_AGE), which is why "fresh" means under 2 days here.
   Data: api/isd.php?sweep=1 (galaxy-wide counts, no player names). Loaded with
   the page's report list (isdLoadPanel calls isdLoadSweep). */

const isdSweepState = { at: 0, loading: false };
const ISD_SWEEP_AGING = 7 * 86400; // older than a week = red: nothing's checked that planet's class lately

function isdSweepCollapsed() { try { return localStorage.getItem('isdSweepCollapsed') === '1'; } catch (_) { return false; } }

// "3h" / "2d" / "5w" — the cells are small, the tooltip says it in full
function isdSweepAge(sec) {
  if (sec < 3600) return '<1h';
  if (sec < 86400) return `${Math.floor(sec / 3600)}h`;
  if (sec < 14 * 86400) return `${Math.floor(sec / 86400)}d`;
  if (sec < 120 * 86400) return `${Math.floor(sec / (7 * 86400))}w`;
  return `${Math.floor(sec / (30 * 86400))}mo`;
}

function isdSweepTier(age, fresh) {
  if (age === null) return 'never';
  if (age < fresh) return 'fresh';
  if (age < ISD_SWEEP_AGING) return 'aging';
  return 'stale';
}

async function isdLoadSweep(force = false) {
  const box = $('#isd-sweep');
  if (!box || isdSweepState.loading) return;
  if (!force && Date.now() - isdSweepState.at < 30000) return; // the report list redraws often
  isdSweepState.loading = true;
  let res;
  try { res = await apiFetch('GET', 'api/isd.php', { params: { sweep: 1 } }); } catch (_) { res = null; }
  isdSweepState.loading = false;
  const d = res && res.ok && res.data;
  // an older site without the sweep answers with the report list — just stay hidden
  if (!d || !Array.isArray(d.planets) || !Array.isArray(d.classes)) { box.hidden = true; return; }
  isdSweepState.at = Date.now();
  isdRenderSweep(d);
}

function isdRenderSweep(d) {
  const box = $('#isd-sweep');
  const now = safeInt(d.now) || Math.floor(Date.now() / 1000);
  const fresh = safeInt(d.absent_max_age) || 2 * 86400;
  const cells = d.cells || {};
  // planets no one has ever surveyed (Kashyyyk, Mustafar — droids don't go there) would
  // sit at the top of "Most needed" forever; show only planets with at least one report
  d = { ...d, planets: d.planets.filter((p) => Object.keys(cells[p.key] || {}).length) };
  const counts = { fresh: 0, aging: 0, stale: 0, never: 0 };
  const needed = []; // [age or Infinity, planet, class] — the stalest first
  const body = d.planets.map((p) => {
    const tds = d.classes.map((c) => {
      const cell = (cells[p.key] || {})[c];
      const last = cell ? safeInt(cell.last) : 0;
      const age = last ? Math.max(0, now - last) : null;
      const tier = isdSweepTier(age, fresh);
      counts[tier]++;
      if (tier !== 'fresh') needed.push([age === null ? Infinity : age, p.name, c]);
      const week = cell ? safeInt(cell.week) : 0;
      const tip = age === null
        ? `${p.name} · ${c} — no droid report yet`
        : `${p.name} · ${c} — last surveyed ${fmtAgo(last)}${week ? ` · ${week} report${week === 1 ? '' : 's'} this week` : ''}`;
      return `<td class="isd-sw-cell isd-sw-${tier}" title="${escapeHtml(tip)}">${age === null ? '' : isdSweepAge(age)}</td>`;
    }).join('');
    return `<tr><th scope="row">${escapeHtml(p.name)}</th>${tds}</tr>`;
  }).join('');
  needed.sort((a, b) => b[0] - a[0]);
  const total = d.planets.length * d.classes.length;
  const next = needed.slice(0, 4).map(([age, p, c]) =>
    `<b>${escapeHtml(p)}</b> ${escapeHtml(c)} <span class="isd-sw-nextage">(${age === Infinity ? 'never' : isdSweepAge(age)})</span>`).join(', ');
  const collapsed = isdSweepCollapsed();
  box.innerHTML = `
    <div class="isd-head isd-sw-head" data-isdsweep-toggle role="button" tabindex="0" aria-expanded="${collapsed ? 'false' : 'true'}">
      <i class="fa-solid fa-earth-americas"></i> Galaxy sweep
      <span class="isd-count">${fmtNum(counts.fresh)} of ${fmtNum(total)} fresh</span>
      <i class="fa-solid fa-circle-info info-tip" title="How old the newest survey droid report is for each planet and class — from every player, not just you. Fresh reports keep resource planets and despawns current for everyone, so send your droid where it's amber, red or empty."></i>
      <i class="fa-solid fa-chevron-${collapsed ? 'down' : 'up'} isd-sw-caret"></i>
    </div>
    <div class="isd-sw-body"${collapsed ? ' hidden' : ''}>
      <p class="isd-sw-intro">Everyone's droid reports keep resource planets and despawns current for the whole galaxy. Send yours where it's amber, red or empty.</p>
      <div class="isd-sw-wrap">
        <table class="isd-sw-grid">
          <thead><tr><th></th>${d.classes.map((c) => `<th scope="col">${escapeHtml(c)}</th>`).join('')}</tr></thead>
          <tbody>${body}</tbody>
        </table>
      </div>
      <div class="isd-sw-foot">
        <span class="isd-sw-legend">
          <span><i class="isd-sw-key isd-sw-fresh"></i> Under 2 days</span>
          <span><i class="isd-sw-key isd-sw-aging"></i> 2–7 days</span>
          <span><i class="isd-sw-key isd-sw-stale"></i> Over a week</span>
          <span><i class="isd-sw-key isd-sw-never"></i> Never</span>
        </span>
        ${next ? `<span class="isd-sw-next">Most needed: ${next}</span>` : '<span class="isd-sw-next">Every survey is fresh — nice work, galaxy.</span>'}
      </div>
    </div>`;
  box.hidden = false;
}

function isdToggleSweep() {
  const collapsed = !isdSweepCollapsed();
  try { localStorage.setItem('isdSweepCollapsed', collapsed ? '1' : '0'); } catch (_) { /* this session only */ }
  const body = $('#isd-sweep .isd-sw-body');
  if (body) body.hidden = collapsed;
  const head = $('#isd-sweep [data-isdsweep-toggle]');
  if (head) head.setAttribute('aria-expanded', collapsed ? 'false' : 'true');
  const caret = $('#isd-sweep .isd-sw-caret');
  if (caret) caret.className = `fa-solid fa-chevron-${collapsed ? 'down' : 'up'} isd-sw-caret`;
}

document.addEventListener('click', (e) => {
  if (e.target.closest('#isd-sweep [data-isdsweep-toggle]') && !e.target.closest('.info-tip')) isdToggleSweep();
  // the page's refresh button re-reads the grid too, not just the report list
  if (e.target.closest('[data-refresh="isd"]')) isdLoadSweep(true);
});
document.addEventListener('keydown', (e) => {
  if ((e.key === 'Enter' || e.key === ' ') && e.target.closest?.('#isd-sweep [data-isdsweep-toggle]')) { e.preventDefault(); isdToggleSweep(); }
});
