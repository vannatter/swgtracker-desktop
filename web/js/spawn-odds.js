/* Spawn odds (Ideas #28) — "Steel with OQ 900+: about every week · last one
   12 days ago". Two spots:
   - Resources page, filtered to a class: a strip above the grid with the stat
     and threshold to ask about (default OQ 900+, remembered between visits)
   - resource page: one line under the planets — how often a spawn this good
     (its own OQ, rounded down to a step) turns up in its exact type
   The site counts every spawn of the class since the history began (May 2021)
   at each preset step and caches it for hours (api/spawn_odds.php); the app
   turns "n since then" into a mean interval. Spawns are random, so it's always
   "about" — a feel for rarity, not a forecast. */

const ODDS_STAT_LABEL = {
  oq: 'Overall Quality', cd: 'Conductivity', cr: 'Cold Resistance', dr: 'Decay Resistance', er: 'Entangle Resistance',
  fl: 'Flavor', hr: 'Heat Resistance', ma: 'Malleability', pe: 'Potential Energy', sr: 'Shock Resistance', ut: 'Unit Toughness',
};
const oddsState = { cache: new Map(), resCode: '', resSeq: 0, ai: new Map(), aiSeq: 0 };
const ODDS_CACHE_MS = 15 * 60 * 1000;

async function oddsFetch(code) {
  const hit = oddsState.cache.get(code);
  if (hit && Date.now() - hit.at < ODDS_CACHE_MS) return hit.data;
  let res;
  try { res = await apiFetch('GET', 'api/spawn_odds.php', { params: { category: code } }); } catch (_) { return null; }
  const d = res.ok && res.data && res.data.stats ? res.data : null; // an older site: no endpoint → nothing shown
  if (d) oddsState.cache.set(code, { at: Date.now(), data: d });
  return d;
}

function oddsPrefs() {
  try {
    const p = JSON.parse(localStorage.getItem('spawnOdds') || '{}');
    return { stat: ODDS_STAT_LABEL[p.stat] ? p.stat : 'oq', min: safeInt(p.min) || 900 };
  } catch (_) { return { stat: 'oq', min: 900 }; }
}
function oddsSavePrefs(stat, min) { try { localStorage.setItem('spawnOdds', JSON.stringify({ stat, min })); } catch (_) { /* this session */ } }

function oddsYears(sec) {
  const y = Math.round((sec / (365.25 * 86400)) * 2) / 2; // to the half year
  return `${String(y).replace('.5', '½')} year${y === 1 ? '' : 's'}`;
}

// n spawns over the window → "turns up about every 6 weeks" / "turns up about 3 a day" /
// "hasn't turned up in 5½ years" — the whole predicate, so the sentence reads for 0 and 1 too
function oddsEvery(n, windowSec) {
  if (n <= 0) return `hasn't turned up in ${oddsYears(windowSec)}`;
  if (n === 1) return `turned up only once in ${oddsYears(windowSec)}`;
  return `turns up ${oddsEveryGap(n, windowSec)}`;
}
function oddsEveryGap(n, windowSec) {
  const days = windowSec / 86400 / n;
  if (days < 0.75) return `about ${Math.round(1 / days)} a day`;
  if (days < 1.5) return 'about every day';
  if (days < 10.5) return `about every ${Math.round(days)} days`;
  const weeks = Math.round(days / 7);
  if (days < 9 * 7) return weeks <= 1 ? 'about every week' : `about every ${weeks} weeks`;
  const months = Math.round(days / 30.44);
  if (days < 21 * 30.44) return months <= 1 ? 'about every month' : `about every ${months} months`;
  const years = Math.round((days / 365.25) * 2) / 2;
  return years <= 1 ? 'about every year' : `about every ${String(years).replace('.5', '½')} years`;
}

function oddsAgo(ts) {
  const days = Math.floor((Date.now() / 1000 - ts) / 86400);
  if (days < 1) return 'today';
  if (days < 2) return 'yesterday';
  if (days < 60) return `${days} days ago`;
  if (days < 730) return `${Math.round(days / 30.44)} months ago`;
  return `${Math.round(days / 365.25)} years ago`;
}

// the step to show for a wanted threshold: that one if the class has it, else the highest below
function oddsPickStep(steps, min) {
  let pick = steps[0];
  for (const s of steps) if (s.min <= min) pick = s;
  return pick;
}

function oddsSentence(d, step) {
  const windowSec = Math.max(86400, safeInt(d.computed) - safeInt(d.since));
  // a new server: a few weeks of history can't say how often anything turns up
  const every = d.thin
    ? `too soon to tell — Tracker has ${fmtNum(Math.max(1, Math.round(windowSec / 86400)))} days of history on this server`
    : oddsEvery(safeInt(step.n), windowSec);
  const bits = [`<b class="odds-every">${escapeHtml(every)}</b>`];
  if (safeInt(step.last)) {
    bits.push(`last one ${escapeHtml(oddsAgo(safeInt(step.last)))}${step.last_name
      ? ` (<a role="button" class="odds-last" data-oddsres="${escapeHtml(step.last_name)}" title="Open ${escapeHtml(step.last_name)}">${escapeHtml(step.last_name)}</a>)` : ''}`);
  }
  if (safeInt(step.now)) bits.push(`<span class="odds-now">${fmtNum(step.now)} in spawn now</span>`);
  return bits.join(' · ');
}

// ---- Resources page strip ----
function oddsResBox() {
  let box = $('#res-odds');
  if (!box) {
    $('#res-tablewrap')?.insertAdjacentHTML('beforebegin', '<div id="res-odds" class="res-odds" hidden></div>');
    box = $('#res-odds');
  }
  return box;
}

// called by loadResources on every grid load; re-reads only when the class changes
async function oddsSyncResStrip() {
  const box = oddsResBox();
  if (!box) return;
  const code = $('#res-category')?.value || '';
  if (!code) { oddsState.resCode = ''; box.hidden = true; return; }
  if (code === oddsState.resCode && !box.hidden) return;
  oddsState.resCode = code;
  const seq = ++oddsState.resSeq;
  const d = await oddsFetch(code);
  if (seq !== oddsState.resSeq) return; // the class changed while this was loading
  if (!d || !Object.keys(d.stats).length) { box.hidden = true; return; }
  oddsRenderRes(d);
}

function oddsRenderRes(d) {
  const box = oddsResBox();
  const prefs = oddsPrefs();
  const stats = Object.keys(d.stats);
  const stat = d.stats[prefs.stat] ? prefs.stat : stats[0];
  const st = d.stats[stat];
  const step = oddsPickStep(st.steps, prefs.min);
  const statOpts = stats.map((s) => `<option value="${s}"${s === stat ? ' selected' : ''}>${s.toUpperCase()}</option>`).join('');
  const minOpts = st.steps.map((s) => `<option value="${s.min}"${s.min === step.min ? ' selected' : ''}>${s.min}+</option>`).join('');
  const canList = safeInt(step.n) > 0 && typeof addResFilter === 'function';
  box.innerHTML = `
    <i class="fa-solid fa-dice odds-ico"></i>
    <span class="odds-text">
      <span class="odds-q"><span class="odds-label">Spawn odds:</span> <b>${escapeHtml(d.name || 'this class')}</b> with
        <select class="form-select filter-select odds-sel" data-odds="stat" title="${escapeHtml(ODDS_STAT_LABEL[stat] || stat)} — pick the stat to ask about">${statOpts}</select>
        <select class="form-select filter-select odds-sel" data-odds="min" title="At or above this">${minOpts}</select></span>
      <span class="odds-a">${oddsSentence(d, step)}</span>
    </span>
    ${canList ? `<button type="button" class="btn btn-sm btn-outline-secondary odds-list" data-oddslist title="Filter the list below to ${escapeHtml(stat.toUpperCase())} ${step.min}+ — every one since ${escapeHtml(new Date(safeInt(d.since) * 1000).getFullYear())}, in spawn or not">List them</button>` : ''}
    <i class="fa-solid fa-circle-info info-tip" title="Counted from every ${escapeHtml(d.name || '')} spawn since swgtracker's history began (${fmtNum(d.spawns)} spawns). It's the average gap between them — spawns are random, so a long wait or two in a row both happen."></i>
    <div class="odds-ai" id="res-odds-ai" hidden></div>`;
  box.dataset.stat = stat;
  box.dataset.min = String(step.min);
  box.hidden = false;
  // a couple of spawns is too little to read a pattern into — the plain count says it all
  if (safeInt(step.n) >= 2) oddsLoadAi(d.category || oddsState.resCode, stat, step.min);
}

// AI spawn outlook: one plain line the site's AI writes from the numbers above (and only
// those — the site checks it against them). Cached server-side per question for a day or
// until a spawn changes the numbers; no line at all when the site has none to give
// (no AI, the day's cap, a miss) — the computed odds stand on their own.
async function oddsLoadAi(code, stat, min) {
  const key = `${code}|${stat}|${min}`;
  const seq = ++oddsState.aiSeq;
  let hit = oddsState.ai.get(key);
  if (!hit || Date.now() - hit.at > ODDS_CACHE_MS) {
    let res;
    try { res = await apiFetch('GET', 'api/spawn_odds.php', { params: { category: code, stat, min, ai: 1 } }); } catch (_) { res = null; }
    hit = { at: Date.now(), outlook: (res && res.ok && res.data && res.data.outlook) || null };
    oddsState.ai.set(key, hit);
  }
  const el = $('#res-odds-ai');
  if (seq !== oddsState.aiSeq || !el) return; // the question changed while this was loading
  const o = hit.outlook;
  if (!o || !o.forecast) { el.hidden = true; return; }
  const conf = ['low', 'medium', 'high'].includes(o.confidence) ? o.confidence : 'low';
  el.innerHTML = `<i class="fa-solid fa-wand-magic-sparkles"></i> <span class="odds-ai-label">Spawn outlook</span>
    <span class="odds-ai-text">${escapeHtml(o.forecast)}</span>
    <span class="odds-ai-conf odds-ai-${conf}" title="${escapeHtml(o.reasoning || '')}">${conf} confidence</span>
    <i class="fa-solid fa-circle-info info-tip" title="Written by AI from the spawn counts on this line — a reading of the history, not a promise. ${escapeHtml(o.reasoning || '')}"></i>`;
  el.hidden = false;
}

// ---- resource page line ----
async function oddsRdShow(r) {
  const foot = $('.rd-herofoot');
  if (!foot) return;
  let el = $('#rd-odds');
  if (!el) { foot.insertAdjacentHTML('beforeend', '<span class="rd-planets rd-odds" id="rd-odds" hidden></span>'); el = $('#rd-odds'); }
  el.hidden = true;
  el.innerHTML = '';
  // another game server's spawn history starts at its launch — too thin to call odds on yet
  if (typeof srvIsResto === 'function' && !srvIsResto()) return;
  const oq = safeInt(r && r.oq);
  const code = r && r.type_code;
  if (!code || oq < 100) return;
  const name = r.name;
  const d = await oddsFetch(code);
  if (!d || !d.stats.oq || (rdState.res && rdState.res.name !== name)) return; // another resource opened meanwhile
  const steps = d.stats.oq.steps.filter((s) => s.min <= oq);
  if (!steps.length) return;
  const step = steps[steps.length - 1];
  const windowSec = Math.max(86400, safeInt(d.computed) - safeInt(d.since));
  el.innerHTML = `<span class="rd-planets-label">Spawns like this:</span>
    <a role="button" data-oddscat="${escapeHtml(code)}" data-oddsstat="oq" data-oddsmin="${step.min}" data-oddsname="${escapeHtml(d.name || r.type_name || '')}"
       title="Every ${escapeHtml(d.name || '')} spawn with OQ ${step.min}+ since ${new Date(safeInt(d.since) * 1000).getFullYear()}: ${fmtNum(step.n)} — open the list">${escapeHtml(d.name || r.type_name || '')} with OQ ${step.min}+ <b>${escapeHtml(oddsEvery(safeInt(step.n), windowSec))}</b></a>`;
  el.hidden = false;
}

document.addEventListener('change', (e) => {
  const sel = e.target.closest('#res-odds [data-odds]');
  if (!sel) return;
  const box = $('#res-odds');
  const stat = sel.dataset.odds === 'stat' ? sel.value : box.dataset.stat;
  // a stat change keeps the threshold the player asked for, not the one this stat could show
  // (MA tops out at 400 in Carbonite Steel; back on OQ it should be 900+ again)
  const min = sel.dataset.odds === 'min' ? safeInt(sel.value) : oddsPrefs().min;
  oddsSavePrefs(stat, min);
  const hit = oddsState.cache.get(oddsState.resCode);
  if (hit) oddsRenderRes(hit.data);
});

document.addEventListener('click', (e) => {
  const last = e.target.closest('[data-oddsres]');
  if (last) { openResourcePage(last.dataset.oddsres); return; }
  if (e.target.closest('#res-odds [data-oddslist]')) {
    const box = $('#res-odds');
    addResFilter({ t: 'stat', stat: box.dataset.stat, op: '>=', val: safeInt(box.dataset.min) });
    resState.page = 1;
    loadResources();
    return;
  }
  // resource page line → the Resources grid on its exact type, the strip set to the same question
  const cat = e.target.closest('[data-oddscat]');
  if (cat) {
    oddsSavePrefs(cat.dataset.oddsstat, safeInt(cat.dataset.oddsmin));
    oddsState.resCode = ''; // redraw the strip with this question even if the class is already showing
    showPage('resources');
    applyCategoryFilter(cat.dataset.oddscat, cat.dataset.oddsname);
  }
});
