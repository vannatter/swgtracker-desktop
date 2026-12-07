/* Factories — what a run cost, feeding your profit (Ideas #9). Optional: "Note
   what this run cost" on a factory card lists what went into the run — resources,
   parts, anything else — with a cost each. Saved server-side per run
   (api/factories.php action run_cost); the run's cost per unit (total ÷
   quantity) then prices that item in Sales Insights → Profit by item, so made
   items get a real margin without typing a unit cost there
   (includes/insights_profit.php — a cost you type on Profit still wins).

   The dialog fills itself in where it can, so most runs are one click:
     1. the last run you logged of the same product, scaled to this quantity
     2. else the run's schematic (factories-ready.js facReadyMatch): resource
        slots × quantity, named by what you took from your stockpile for this run
        (factories-stock.js), else your My Schematics pick, else the one you hold
        most of — costed at your stockpile cost (My CPU), else the market eCPU;
        parts × quantity, costed at their own logged run cost when you make them
     3. else one empty line
   Every line stays editable; "Sells as" covers items you rename before selling. */

const facCost = { f: null, lines: [], prior: null };

const facCostNorm = (s) => String(s || '').trim().replace(/\s+/g, ' ').toLowerCase();

// the logged cost row for this factory's current run (or its next one while idle)
function facCostRow(f) {
  const run = safeInt(f.started_at);
  return (facState.costRuns || []).find((r) => String(r.factory_id) === String(f.id) && safeInt(r.run_started) === run) || null;
}

function facCostCardHtml(f) {
  const row = facCostRow(f);
  if (row && row.total_cost > 0) {
    const each = safeInt(row.quantity) ? row.total_cost / safeInt(row.quantity) : 0;
    const tip = (row.lines || []).map((l) => `${fmtNum(l.units)} × ${l.name} @ ${fmtNum(l.unit_cost)}`).join('\n');
    return `<div class="fac-stk is-drawn fac-cost"><i class="fa-solid fa-receipt"></i>
      <span title="${escapeHtml(tip)}">This run cost ${fmtShort(row.total_cost)} — <b>${fmtNum(Math.round(each))} cr each</b>, counted in your profit</span>
      <button class="btn btn-sm btn-outline-secondary" data-faccostopen="${f.id}" title="Change what this run used">Edit</button></div>`;
  }
  if (!String(f.product || '').trim() || !(safeInt(f.quantity) > 0)) return '';
  return `<div class="fac-stk fac-mini"><a role="button" data-faccostopen="${f.id}"
    title="List what this run used and its cost — the cost per unit shows up in Sales Insights → Profit by item"><i class="fa-solid fa-receipt"></i> Note what this run cost</a></div>`;
}

// your stockpile row for a resource name, if you hold it
const facCostStk = (name) => (typeof stkState !== 'undefined' ? stkState.items : [])
  .find((i) => facCostNorm(i.name) === facCostNorm(name)) || null;

// cost each for a resource line: your stockpile cost, else the market estimate
function facCostResPrice(name) {
  const it = facCostStk(name);
  if (!it) return { cost: '', src: '' };
  if (it.my_cpu !== null && it.my_cpu !== undefined && it.my_cpu !== '') return { cost: Math.max(0, Number(it.my_cpu)), src: 'your stockpile cost' };
  const e = ecpuClamp(it.cpu, safeInt(it.status) === 1, safeInt(it.planet_mustafar) === 1);
  return e ? { cost: e, src: 'market estimate' } : { cost: '', src: '' };
}

// cost each for a part: what it cost you to make (your logged runs of it)
function facCostPartPrice(name) {
  const c = (facState.unitCosts || {})[facCostNorm(name)];
  return c !== undefined ? { cost: c, src: 'your factory runs' } : { cost: '', src: '' };
}

async function facCostOpen(f) {
  facCost.f = f;
  facCost.prior = facCostRow(f);
  const modal = $('#faccost-modal');
  $('#faccost-run').textContent = `${fmtNum(safeInt(f.quantity))} × ${f.product}`;
  $('#faccost-soldas').value = (facCost.prior && facCost.prior.sold_as) || '';
  $('#faccost-soldas').placeholder = f.product || '';
  $('#faccost-forget').hidden = !facCost.prior;
  $('#faccost-body').innerHTML = '<div class="settings-hint"><span class="spinner"></span> Working out what this run used…</div>';
  $('#faccost-total').textContent = '';
  modal.hidden = false;
  facCost.lines = facCost.prior ? (facCost.prior.lines || []).map((l) => ({ ...l, src: '' })) : await facCostGuess(f);
  if (facCost.f !== f || modal.hidden) return;
  if (!facCost.lines.length) facCost.lines.push({ name: '', kind: 'other', units: '', unit_cost: '', src: '' });
  facCostRender();
}

async function facCostGuess(f) {
  const qty = safeInt(f.quantity);
  // 1. the last logged run of the same product, scaled to this quantity
  const last = (facState.costRuns || []).find((r) => facCostNorm(r.product) === facCostNorm(f.product)
    && (r.lines || []).length && safeInt(r.quantity) > 0);
  if (last) {
    const k = qty / safeInt(last.quantity);
    if (!$('#faccost-soldas').value) $('#faccost-soldas').value = last.sold_as || '';
    return last.lines.map((l) => ({ name: l.name, kind: l.kind || 'other', units: Math.round(Number(l.units) * k * 100) / 100,
      unit_cost: l.unit_cost, src: 'same as your last run' }));
  }
  // 2. the schematic
  const m = typeof facReadyMatch === 'function' ? await facReadyMatch(f) : null;
  if (!m || m.many || typeof cmpPlanSchematic !== 'function') return [];
  const plan = await cmpPlanSchematic(m.id);
  if (plan.error) return [];
  if (typeof stkState !== 'undefined' && !stkState.items.length && typeof syncStockpile === 'function') {
    try { await syncStockpile(); } catch (_) { /* no stockpile costs then */ }
  }
  const draw = typeof facStkDraw === 'function' ? facStkDraw(f) : null;
  const mine = typeof mysState !== 'undefined'
    ? mysState.items.find((i) => String(i.schematic_id) === String(m.id)) : null;
  const tree = typeof facStkTree === 'function' ? await facStkTree() : null;
  const stock = (typeof stkState !== 'undefined' ? stkState.items : []).filter((i) => safeInt(i.stock) > 0);
  const lines = [];
  const usedTakes = new Set();
  plan.res.forEach((s) => {
    const need = s.units * qty;
    // what you took from the stockpile for this slot (matched by class), else
    // your schematic's pick, else the best-held stock that fits, else the class
    let name = '';
    if (draw && tree && typeof facStkFits === 'function') {
      const all = typeof stkState !== 'undefined' ? stkState.items : [];
      const t = draw.takes.find((x) => {
        if (usedTakes.has(x.sid)) return false;
        const it = all.find((i) => String(i.stockpile_id) === x.sid);
        return it && facStkFits(tree, String(it.type_code || ''), s.code);
      });
      if (t) { usedTakes.add(t.sid); name = t.name; }
    }
    if (!name && mine) {
      const r = (mine.resources || []).find((x) => String(x.resource_type) === String(s.code));
      if (r && r.resource_name) name = r.resource_name;
    }
    if (!name && tree && typeof facStkFits === 'function') {
      const c = stock.filter((i) => facStkFits(tree, String(i.type_code || ''), s.code)).sort((a, b) => safeInt(b.stock) - safeInt(a.stock))[0];
      if (c) name = c.name;
    }
    const price = name ? facCostResPrice(name) : { cost: '', src: '' };
    lines.push({ name: name || s.name || s.code, kind: 'resource', units: need, unit_cost: price.cost, src: price.src });
  });
  plan.comps.filter((c) => c.optional !== 'yes').forEach((c) => {
    const name = (c.type === 'schematic' && cmpSlotNames.get(String(c.id))) || cmpSlotLabel(c);
    const price = facCostPartPrice(name);
    lines.push({ name, kind: 'part', units: safeInt(c.number) * qty, unit_cost: price.cost, src: price.src });
  });
  return lines;
}

function facCostTotals() {
  let total = 0;
  facCost.lines.forEach((l) => { total += (Number(l.units) || 0) * (Number(l.unit_cost) || 0); });
  const qty = safeInt(facCost.f && facCost.f.quantity);
  return { total, each: qty ? total / qty : 0 };
}

function facCostRender() {
  const kinds = { resource: 'Resource', part: 'Part', other: 'Other' };
  $('#faccost-body').innerHTML = `<div class="faccost-row faccost-head">
      <span>What it used</span><span>Units</span><span>Cost each</span><span>Line</span><span></span></div>`
    + facCost.lines.map((l, i) => `<div class="faccost-row">
      <div class="faccost-name">
        <input type="text" class="form-control filter-input" data-faccostf="name" data-i="${i}" value="${escapeHtml(l.name)}" placeholder="e.g. Duralloy Steel" spellcheck="false" maxlength="128">
        <span class="settings-sub">${kinds[l.kind] || 'Other'}${l.src ? ` · ${escapeHtml(l.src)}` : ''}</span>
      </div>
      <input type="text" inputmode="decimal" class="form-control filter-input" data-faccostf="units" data-i="${i}" value="${l.units === '' ? '' : l.units}" placeholder="0">
      <input type="text" inputmode="decimal" class="form-control filter-input" data-faccostf="unit_cost" data-i="${i}" value="${l.unit_cost === '' ? '' : l.unit_cost}" placeholder="credits">
      <span class="faccost-line" data-faccostline="${i}">${fmtShort((Number(l.units) || 0) * (Number(l.unit_cost) || 0))}</span>
      <button class="btn btn-icon" data-faccostdel="${i}" title="Remove this line"><i class="fa-solid fa-xmark"></i></button>
    </div>`).join('');
  facCostPaintTotal();
}

function facCostPaintTotal() {
  const t = facCostTotals();
  const missing = facCost.lines.filter((l) => String(l.name).trim() && Number(l.units) > 0 && l.unit_cost === '').length;
  $('#faccost-total').innerHTML = `Run total <b>${fmtNum(Math.round(t.total))} cr</b> · <b>${fmtNum(Math.round(t.each * 100) / 100)} cr each</b>`
    + (missing ? ` <span class="harv-derived-warn">· ${missing} line${missing === 1 ? ' has' : 's have'} no cost yet</span>` : '');
}

async function facCostSave(forget = false) {
  const f = facCost.f;
  if (!f) return;
  const lines = forget ? [] : facCost.lines
    .map((l) => ({ name: String(l.name).trim(), kind: l.kind || 'other', units: Number(l.units) || 0, unit_cost: Number(l.unit_cost) || 0 }))
    .filter((l) => l.name && l.units > 0);
  if (!forget && !lines.some((l) => l.unit_cost > 0)) { toast('Add a cost to at least one line', false); return; }
  const res = await facPost({ action: 'run_cost', id: f.id, lines, sold_as: $('#faccost-soldas').value.trim() });
  if (!res.ok) return;
  $('#faccost-modal').hidden = true;
  facCost.f = null;
  toast(forget ? 'Run cost removed' : `Saved — ${fmtNum(Math.round(safeInt(res.data && res.data.total_cost) / Math.max(1, safeInt(f.quantity))))} cr each now counts in your profit`);
  loadFactories();
}

document.addEventListener('DOMContentLoaded', () => {
  if (!$('#faccost-modal')) return;
  const close = () => { $('#faccost-modal').hidden = true; facCost.f = null; };
  document.addEventListener('click', (e) => {
    const open = e.target.closest('[data-faccostopen]');
    if (!open) return;
    const f = facState.items.find((x) => String(x.id) === open.dataset.faccostopen);
    if (f) facCostOpen(f);
  });
  $('#faccost-cancel').addEventListener('click', close);
  $('#faccost-save').addEventListener('click', () => facCostSave(false));
  $('#faccost-forget').addEventListener('click', () => {
    if (confirmArmLabeled($('#faccost-forget'), 'Remove cost?')) facCostSave(true);
  });
  $('#faccost-add').addEventListener('click', () => {
    facCost.lines.push({ name: '', kind: 'other', units: '', unit_cost: '', src: '' });
    facCostRender();
    const rows = document.querySelectorAll('#faccost-body [data-faccostf="name"]');
    if (rows.length) rows[rows.length - 1].focus();
  });
  bindBackdropClose($('#faccost-modal'), close);
  $('#faccost-modal').addEventListener('keydown', (e) => { if (e.key === 'Escape') close(); });
  $('#faccost-body').addEventListener('input', (e) => {
    const el = e.target.closest('[data-faccostf]');
    if (!el) return;
    const l = facCost.lines[safeInt(el.dataset.i)];
    if (!l) return;
    const k = el.dataset.faccostf;
    if (k === 'name') { l.name = el.value; return; }
    const v = el.value.trim() === '' ? '' : parseAmount(el.value);
    l[k] = Number.isNaN(v) ? '' : v;
    l.src = k === 'unit_cost' ? '' : l.src;
    const cell = document.querySelector(`[data-faccostline="${el.dataset.i}"]`);
    if (cell) cell.textContent = fmtShort((Number(l.units) || 0) * (Number(l.unit_cost) || 0));
    facCostPaintTotal();
  });
  $('#faccost-body').addEventListener('click', (e) => {
    const del = e.target.closest('[data-faccostdel]');
    if (!del) return;
    facCost.lines.splice(safeInt(del.dataset.faccostdel), 1);
    facCostRender();
  });
});
