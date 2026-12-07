/* Factories — power & maintenance, tracked over time like harvesters (Ideas #78,
   requested by Canda). Opt-in per factory: "Track power & maintenance" on a card
   opens the dialog; after that the card shows both pools as bars with the time
   they last, and warns when either won't see the queued or running run through.

   The one difference from harvesters: a factory only burns POWER while a run is
   actually going — idle, paused and finished-but-not-collected time costs none —
   while maintenance ticks every hour no matter what. The server books what each
   pool burned at every run change (start / stop / pause / resume, see
   api/factories.php), so here the stretch since *_settled_at is always one kind
   of time and the live math is exact:
     left = amount − burned − rate × burning seconds since settled_at ÷ 3600 */

const facUp = { f: null, timer: null };

// burning seconds of the CURRENT run between `from` and now — mirrors
// fac_running_secs() in api/factories.php
function facUpRunningSecs(f, from) {
  if (!f.started_at) return 0;
  const per = (Number(f.time_value) || 0) * (FAC_UNIT_SECS[f.time_unit] || 1);
  const due = Number(f.started_at) + Math.ceil(per * (Number(f.quantity) || 0)) + (Number(f.paused_secs) || 0);
  let end = Math.min(facNow(), due);
  if (f.paused_at) end = Math.min(end, Number(f.paused_at));
  return Math.max(0, end - Math.max(Number(from) || 0, Number(f.started_at)));
}

// {loaded, left, rate} for 'power' | 'maint', or null while it isn't tracked
function facUpPool(f, p) {
  const amount = f[`${p}_amount`];
  if (amount === null || amount === undefined || amount === '') return null;
  const loaded = Number(amount) || 0;
  const rate = Number(f[`${p}_rate`]) || 0;
  const since = Number(f[`${p}_settled_at`]) || 0;
  const secs = !since ? 0 : p === 'power' ? facUpRunningSecs(f, since) : Math.max(0, facNow() - since);
  const left = Math.max(0, loaded - (Number(f[`${p}_burned`]) || 0) - (rate * secs) / 3600);
  return { loaded, left, rate };
}

// seconds the run still has to go: the whole run while idle, what's left while
// running or paused, nothing once it's done
function facUpRunLeft(f) {
  const st = facStatus(f);
  if (st === 'done') return 0;
  if (st === 'idle') return (Number(f.time_value) > 0 && Number(f.quantity) > 0) ? facDuration(f) : 0;
  return Math.max(0, facDuration(f) - facElapsed(f));
}

// what's short for the queued/running run: [{p, need, left, outIn}] — outIn =
// seconds of the run before that pool empties
function facUpShort(f) {
  const runLeft = facUpRunLeft(f);
  if (!runLeft) return [];
  const out = [];
  ['power', 'maint'].forEach((p) => {
    const pool = facUpPool(f, p);
    if (!pool || !pool.rate) return;
    const need = (pool.rate * runLeft) / 3600;
    if (pool.left + 0.5 < need) out.push({ p, need, left: pool.left, outIn: (pool.left / pool.rate) * 3600 });
  });
  return out;
}

const facUpTracked = (f) => !!(facUpPool(f, 'power') || facUpPool(f, 'maint'));

function facUpMeter(f, p) {
  const pool = facUpPool(f, p);
  if (!pool) return '';
  const power = p === 'power';
  const out = pool.left <= 0;
  const st = facStatus(f);
  const lasts = pool.rate ? (pool.left / pool.rate) * 3600 : 0;
  const short = facUpShort(f).some((s) => s.p === p);
  // power: amber only when it won't see this run through; maintenance: also
  // when under a day is left (it decays the structure whatever the factory does)
  const low = !out && (short || (!power && lasts && lasts < 86400));
  const cls = out ? 'bad' : low ? 'warn' : 'ok';
  let text;
  if (out) text = power ? 'OUT OF POWER' : 'EMPTY';
  else if (!pool.rate) text = `${fmtShort(pool.left)}${power ? '' : ' cr'} · no rate set`;
  // power only drains while a run is going — say "of running" when it isn't
  else if (power && st !== 'running') text = `${fmtShort(pool.left)} · ${harvAgo(lasts)} of running`;
  else text = `${fmtShort(pool.left)}${power ? '' : ' cr'} · ${harvAgo(lasts)} left`;
  const tip = power
    ? `${fmtNum(Math.round(pool.left))} of ${fmtNum(Math.round(pool.loaded))} power left${pool.rate ? ` · uses ${fmtNum(pool.rate)}/hr, only while a run is going` : ''}`
    : `${fmtNum(Math.round(pool.left))} of ${fmtNum(Math.round(pool.loaded))} credits left${pool.rate ? ` · costs ${fmtNum(pool.rate)}/hr, all the time` : ''}`;
  return `<div class="harv-meter-row">
    <span class="harv-meter-label">${power ? 'Power' : 'Maint'}</span>
    <div class="harv-meter"><span class="harv-meter-fill ${cls}" style="width:${pool.loaded ? Math.max(0, Math.min(100, (pool.left / pool.loaded) * 100)).toFixed(1) : 0}%"></span></div>
    <span class="harv-meter-text ${cls}" title="${escapeHtml(tip)}">${text}</span>
  </div>`;
}

function facUpWarnHtml(f) {
  const st = facStatus(f);
  return facUpShort(f).map((s) => {
    const more = Math.ceil(s.need - s.left);
    const msg = s.p === 'power'
      ? (s.left <= 0
        ? `Out of power — the factory can't ${st === 'idle' ? 'start this run' : 'keep running'} until you add about ${fmtNum(more)}.`
        : `Not enough power to finish this run — it runs out ${harvAgo(s.outIn)} ${st === 'idle' ? 'into the run' : 'from now'}. Add about ${fmtNum(more)} more.`)
      : (s.left <= 0
        ? `Maintenance is empty — pay about ${fmtNum(more)} credits to cover this run.`
        : `Maintenance runs out before this run finishes — pay about ${fmtNum(more)} more credits.`);
    return `<div class="fac-up-warn"><i class="fa-solid fa-triangle-exclamation"></i> ${msg}</div>`;
  }).join('');
}

// card block: the opt-in link, or the two bars + warnings + quick buttons
function facUpCardHtml(f) {
  if (!facUpTracked(f)) {
    return `<div class="fac-stk fac-mini" data-facup="${f.id}"><a role="button" data-facupopen="${f.id}"
      title="Keep an eye on this factory's power and maintenance — get warned before a run stalls"><i class="fa-solid fa-bolt"></i> Track power &amp; maintenance</a></div>`;
  }
  return `<div class="fac-up" data-facup="${f.id}">
    <div class="fac-up-meters">${facUpMeter(f, 'power')}${facUpMeter(f, 'maint')}</div>
    ${facUpWarnHtml(f)}
    <div class="fac-up-acts">
      <button class="btn btn-sm btn-outline-secondary" data-facupopen="${f.id}" data-facupfocus="power" title="Set the power in it now, or how much it uses"><i class="fa-solid fa-bolt"></i> Power</button>
      <button class="btn btn-sm btn-outline-secondary" data-facupopen="${f.id}" data-facupfocus="maint" title="Set the maintenance paid now, or what it costs per hour"><i class="fa-solid fa-coins"></i> Maint</button>
      <button class="btn btn-sm btn-outline-secondary" data-facupfill="${f.id}" title="Topped it up in game — one click puts power and maintenance back to full"><i class="fa-solid fa-battery-full"></i> Filled</button>
    </div>
  </div>`;
}

// grid view: a small flag beside the name when a pool is out or short
function facUpGridFlag(f) {
  const short = facUpShort(f);
  const out = ['power', 'maint'].some((p) => { const x = facUpPool(f, p); return x && x.left <= 0; });
  if (!short.length && !out) return '';
  const tip = short.length
    ? short.map((s) => (s.p === 'power' ? 'Not enough power' : 'Not enough maintenance')).join(' · ') + ' to finish this run'
    : 'Out of power or maintenance';
  return ` <i class="fa-solid fa-triangle-exclamation fac-up-flag" title="${tip}"></i>`;
}

// the bars move slowly — repaint just the upkeep blocks every 30 s while the
// page is open, rather than re-rendering whole cards under the player's typing
function facUpRepaint() {
  facUpNotifySweep();   // app-wide, like the run-done alert
  if (!$('#page-factories') || !$('#page-factories').classList.contains('active')) return;
  document.querySelectorAll('#fac-list [data-facup]').forEach((el) => {
    const f = facState.items.find((x) => String(x.id) === el.dataset.facup);
    if (!f) return;
    const html = facUpCardHtml(f);
    if (el.outerHTML !== html) el.outerHTML = html;
  });
}

// out of power / maintenance → one desktop alert, for factories with Notify on
function facUpNotifySweep() {
  let fired = {};
  try { fired = JSON.parse(localStorage.getItem('fac_up_fired') || '{}'); } catch (_) {}
  const now = facNow();
  let changed = false;
  facState.items.filter((f) => f.notify_desktop).forEach((f) => {
    ['power', 'maint'].forEach((p) => {
      const pool = facUpPool(f, p);
      if (!pool || pool.left > 0 || !pool.loaded) return;
      if (p === 'power' && facStatus(f) !== 'running') return;   // only news while a run needs it
      const key = `${f.id}:${p}:${f[`${p}_set_at`]}:${f[`${p}_amount`]}`;
      if (fired[key]) return;
      fired[key] = now;
      changed = true;
      appLocalAlert(`Factory ${f.name} is out of ${p === 'power' ? 'power' : 'maintenance'}`,
        p === 'power' ? 'its run stops until you add power' : 'the structure is decaying — pay maintenance soon',
        { page: 'factories' });
    });
  });
  if (changed) {
    Object.keys(fired).forEach((k) => { if (now - fired[k] > 30 * 86400) delete fired[k]; });
    try { localStorage.setItem('fac_up_fired', JSON.stringify(fired)); } catch (_) {}
  }
}

// the last rate set on any of your factories — most players run the same kind
const facUpLastRate = (p) => {
  const rates = facState.items.map((x) => Number(x[`${p}_rate`]) || 0).filter((r) => r > 0);
  return rates.length ? rates[rates.length - 1] : '';
};

function facUpOpen(f, focus) {
  facUp.f = f;
  const modal = $('#facup-modal');
  $('#facup-name').textContent = f.name || 'Factory';
  ['power', 'maint'].forEach((p) => {
    const pool = facUpPool(f, p);
    const unit = p === 'power' ? '' : ' cr';
    $(`#facup-${p}-now`).innerHTML = pool
      ? `Right now ≈ <b>${fmtNum(Math.round(pool.left))}${unit}</b> of ${fmtNum(Math.round(pool.loaded))}`
      : 'Not tracked yet';
    const left = $(`#facup-${p}-left`);
    left.value = '';
    left.placeholder = pool ? `≈ ${fmtShort(Math.round(pool.left))} now` : (p === 'power' ? 'e.g. 5k' : 'e.g. 20k');
    const rate = Number(f[`${p}_rate`]) || facUpLastRate(p);
    $(`#facup-${p}-rate`).value = rate || '';
  });
  $('#facup-clear').hidden = !facUpTracked(f);
  facUpPreview();
  modal.hidden = false;
  setTimeout(() => $(`#facup-${focus === 'maint' ? 'maint' : 'power'}-left`).focus(), 0);
}

// "lasts about …" under each pool, from what's typed (or the live estimate)
function facUpPreview() {
  const f = facUp.f;
  if (!f) return;
  ['power', 'maint'].forEach((p) => {
    const pool = facUpPool(f, p);
    const typed = $(`#facup-${p}-left`).value.trim();
    const amt = typed ? parseAmount(typed) : (pool ? pool.left : NaN);
    const rate = Number($(`#facup-${p}-rate`).value) || 0;
    const el = $(`#facup-${p}-lasts`);
    if (typed && (Number.isNaN(amt) || amt < 0)) { el.innerHTML = '<span class="harv-derived-warn">can\'t read that amount — try 12000 or 12k</span>'; return; }
    if (Number.isNaN(amt) || !rate) { el.textContent = ''; return; }
    const secs = (amt / rate) * 3600;
    const need = facUpRunLeft(f);
    const enough = need ? (rate * need) / 3600 <= amt : true;
    el.innerHTML = `lasts ≈ <b>${harvAgo(secs)}</b>${p === 'power' ? ' of running' : ''}`
      + (need ? (enough ? ' · <span class="harv-derived-good">enough for this run</span>'
        : ` · <span class="harv-derived-warn">${fmtNum(Math.ceil((rate * need) / 3600 - amt))} short for this run</span>`) : '');
  });
}

async function facUpSave() {
  const f = facUp.f;
  if (!f) return;
  const body = { action: 'upkeep', id: f.id };
  for (const p of ['power', 'maint']) {
    const typed = $(`#facup-${p}-left`).value.trim();
    if (typed) {
      const v = Math.round(parseAmount(typed));
      if (Number.isNaN(v) || v < 0) { toast('Couldn\'t read that amount — try 12000 or 12k', false); return; }
      body[`${p}_left`] = v;
    }
    const rate = $(`#facup-${p}-rate`).value.trim();
    if (rate !== '') {
      const r = Number(rate);
      if (!Number.isFinite(r) || r < 0) { toast('Per hour must be a number, like 30', false); return; }
      body[`${p}_rate`] = r;
    }
  }
  if (!facUpTracked(f) && body.power_left === undefined && body.maint_left === undefined) {
    toast('Type how much power or maintenance it has right now', false);
    return;
  }
  const res = await facPost(body);
  if (!res.ok) return;
  facUpApply(res.data && res.data.factory);
  $('#facup-modal').hidden = true;
  facUp.f = null;
  toast('Power & maintenance saved');
}

function facUpApply(row) {
  if (!row) { loadFactories(); return; }
  const f = facState.items.find((x) => String(x.id) === String(row.id));
  if (f) Object.assign(f, row);
  renderFactories();
}

async function facUpFill(id) {
  const f = facState.items.find((x) => String(x.id) === String(id));
  if (!f) return;
  const res = await facPost({ action: 'upkeep', id: f.id, refill: 'both' });
  if (!res.ok) return;
  facUpApply(res.data && res.data.factory);
  toast('Filled — power and maintenance back to full');
}

async function facUpClear() {
  const f = facUp.f;
  if (!f) return;
  if (!confirmArmLabeled($('#facup-clear'), 'Stop tracking?')) return;
  const r1 = await facPost({ action: 'upkeep', id: f.id, clear: 'power' });
  const r2 = r1.ok ? await facPost({ action: 'upkeep', id: f.id, clear: 'maint' }) : r1;
  if (!r2.ok) return;
  facUpApply(r2.data && r2.data.factory);
  $('#facup-modal').hidden = true;
  facUp.f = null;
  toast('Stopped tracking power & maintenance');
}

// a new run that can't finish on what's loaded gets a heads-up after Start
function facUpStartWarn(f) {
  const short = facUpShort(f);
  if (!short.length) return;
  toast(short.map((s) => (s.p === 'power' ? 'Not enough power' : 'Not enough maintenance')).join(' and ')
    + ` to finish ${f.name || 'this run'} — top it up in game`, false);
}

document.addEventListener('DOMContentLoaded', () => {
  if (!$('#facup-modal')) return;
  const close = () => { $('#facup-modal').hidden = true; facUp.f = null; };
  document.addEventListener('click', (e) => {
    const open = e.target.closest('[data-facupopen]');
    if (open) {
      const f = facState.items.find((x) => String(x.id) === open.dataset.facupopen);
      if (f) facUpOpen(f, open.dataset.facupfocus);
      return;
    }
    const fill = e.target.closest('[data-facupfill]');
    if (fill) facUpFill(fill.dataset.facupfill);
  });
  $('#facup-cancel').addEventListener('click', close);
  $('#facup-save').addEventListener('click', facUpSave);
  $('#facup-clear').addEventListener('click', facUpClear);
  bindBackdropClose($('#facup-modal'), close);
  $('#facup-modal').addEventListener('keydown', (e) => {
    if (e.key === 'Escape') close();
    if (e.key === 'Enter' && e.target.tagName === 'INPUT') facUpSave();
  });
  $('#facup-modal').addEventListener('input', facUpPreview);
  $('#facup-modal').addEventListener('click', (e) => {
    const add = e.target.closest('[data-facupadd]');
    if (!add) return;
    const [p, n] = add.dataset.facupadd.split(':');
    const input = $(`#facup-${p}-left`);
    const pool = facUp.f ? facUpPool(facUp.f, p) : null;
    const typed = input.value.trim() ? parseAmount(input.value.trim()) : NaN;
    const base = Number.isNaN(typed) ? (pool ? Math.round(pool.left) : 0) : typed;
    input.value = String(Math.max(0, base) + safeInt(n));
    facUpPreview();
  });
  facUp.timer = setInterval(facUpRepaint, 30000);
});
