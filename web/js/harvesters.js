/* Harvesters page — track placed harvesters per character with live countdowns
   (hopper fill, power, maintenance), modeled on a community prototype. All data
   rides the API gateway (api/harvesters.php + api/characters.php) — bundle-only.

   The math is client-side: remaining = amount - rate × hours since set. The hopper
   fills at extraction_rate until it's full OR power runs out. Mail-driven events
   (maintenance empty / structure damaged) attach server-side in a later phase. */

// Per-type defaults — maintenance BASE rates per spec (snickerfritz 2026-08:
// personal 16 · medium 30 · heavy 90 · elite 126 cr/hr; the old 32/48/168
// were wrongly back-derived by treating in-game readings as MM-discounted).
// Power: personal 26 · medium 50 · heavy 75 · elite 206 units/hr; generators
// (no power draw) burn maintenance only — their rates are still the old
// derivation and unconfirmed against spec. Hopper size is a CRAFTED attribute (varies per
// deed), so it stays user-entered — elite base ~240k, ~400k experimented.
// ber = the type's MAX (fully-experimented craft; swgr.org wiki confirms
// heavy 14 / elite 44 / geo 15 / fusion 19, rest from the NGE templates) —
// prefilled AND enforced as a ceiling, since no deed can exceed it
// hopper: typical crafted size, prefilled but editable (deeds vary) —
// medium 50k / heavy 100k / elite 400k in-game confirmed; personal estimated.
// maint = BASE cr/hr; Master Merchant owners pay 25% less (in-game confirmed:
// personal 16 base → 12 with MM), applied at display time via the character flag
const HARV_MERCHANT_MULT = 0.75;
const HARV_TIERS = {
  personal: { ber: 5, maint: 16, power: 26, hopper: 25000 },
  medium:   { ber: 11, maint: 30, power: 50, hopper: 50000 },
  heavy:    { ber: 14, maint: 46, power: 75, hopper: 100000 }, // was 90 off the wiki — 46 confirmed in-game (Omi, verified by snickerfritz 2026-09)
  elite:    { ber: 44, maint: 126, power: 206, hopper: 400000 },
};
const HARV_TYPE_DEFAULTS = {
  'Personal Mineral Extractor': HARV_TIERS.personal,
  'Mineral Mining Installation': HARV_TIERS.medium,
  'Heavy Mineral Mining Installation': HARV_TIERS.heavy,
  'Elite Mineral Mining Installation': HARV_TIERS.elite,
  'Personal Chemical Extractor': HARV_TIERS.personal,
  'Chemical Extractor': HARV_TIERS.medium,
  'Deep Crust Chemical Extractor': HARV_TIERS.heavy,
  'Elite Chemical Extractor': HARV_TIERS.elite,
  'Personal Gas Extractor': HARV_TIERS.personal,
  'Natural Gas Processor': HARV_TIERS.medium,
  'Heavy Natural Gas Processor': HARV_TIERS.heavy,
  'Elite Natural Gas Processor': HARV_TIERS.elite,
  'Micro Flora Farm': HARV_TIERS.personal,
  'Automated Flora Farm': HARV_TIERS.medium,
  'High Capacity Flora Farm': HARV_TIERS.heavy,
  'Elite Flora Farm': HARV_TIERS.elite,
  'Personal Moisture Vaporator': HARV_TIERS.personal,
  'Moisture Vaporator': HARV_TIERS.medium,
  'High Efficiency Moisture Vaporator': HARV_TIERS.heavy,
  'Elite Moisture Vaporator': HARV_TIERS.elite,
  // generators bank ENERGY in a hopper too (dsrc: wind 25–50k, solar/geo
  // 50–75k, fusion 100–150k) and pull surveyed energy resources by conc
  'Wind Power Generator': { ber: 10, maint: 40, power: 0, hopper: 30000 },
  'Solar Power Generator': { ber: 15, maint: 20, power: 0, hopper: 55000 },
  'Fusion Power Generator': { ber: 19, maint: 32, power: 0, hopper: 110000 },
  'Geothermal Power Generator': { ber: 15, maint: 32, power: 0, hopper: 55000 },
};
const HARV_TYPES = Object.keys(HARV_TYPE_DEFAULTS);

// dropdown grouping for the add/edit form — families, personal → elite
const HARV_TYPE_GROUPS = {
  Mineral: ['Personal Mineral Extractor', 'Mineral Mining Installation', 'Heavy Mineral Mining Installation', 'Elite Mineral Mining Installation'],
  Chemical: ['Personal Chemical Extractor', 'Chemical Extractor', 'Deep Crust Chemical Extractor', 'Elite Chemical Extractor'],
  Gas: ['Personal Gas Extractor', 'Natural Gas Processor', 'Heavy Natural Gas Processor', 'Elite Natural Gas Processor'],
  Flora: ['Micro Flora Farm', 'Automated Flora Farm', 'High Capacity Flora Farm', 'Elite Flora Farm'],
  Water: ['Personal Moisture Vaporator', 'Moisture Vaporator', 'High Efficiency Moisture Vaporator', 'Elite Moisture Vaporator'],
  'Power Generators': ['Wind Power Generator', 'Solar Power Generator', 'Fusion Power Generator', 'Geothermal Power Generator'],
};

const harvIsGenerator = (type) => String(type || '').includes('Generator');

// full planet name (the form's select values) → the site's short waypoint code
const HARV_PLANET_CODE = {
  corellia: 'cor', dantooine: 'dan', dathomir: 'dat', endor: 'end', lok: 'lok',
  naboo: 'nab', rori: 'ror', talus: 'tal', tatooine: 'tat', 'yavin iv': 'yav',
  kashyyyk: 'kas', mustafar: 'mus',
};

// resource class (level-2 ancestor) → the only harvester family that pulls it
// (renewable energy → generators; creature/space stay unharvestable)
const HARV_FAMILY_BY_CLASS = { min: 'Mineral', chm: 'Chemical', gas: 'Gas', wtr: 'Water', frs: 'Flora', regy: 'Power Generators' };

// class ancestry from the site's resource tree, cached once per session
async function harvLoadTree() {
  if (harvState.treeByCode) return;
  try {
    const res = await getCategories(); // shared copy (shared.js)
    const flat = (res.ok && res.data && res.data.resource_tree_flat) || [];
    const map = {};
    for (const t of flat) map[t.code] = t;
    if (flat.length) harvState.treeByCode = map;
  } catch (_) { /* narrowing just doesn't happen offline */ }
}

// which harvester family mines this resource class — null = unknown/tree not
// loaded, '' = nothing ground-based pulls it (creature drops, space, energy)
function harvFamilyFor(typeCode) {
  const node = harvState.treeByCode && harvState.treeByCode[String(typeCode || '')];
  if (!node) return null;
  return HARV_FAMILY_BY_CLASS[node.level2] || '';
}

// the REVERSE of the resource→type narrowing: with a Type already chosen, which
// resources may the finder offer? A Solar Generator only pulls solar energy, a
// gas processor only gas, etc. Returns a predicate over a resource row, or
// null = no narrowing (no type chosen / tree not loaded / geothermal, whose
// site-restricted energy isn't in the tree).
function harvTypeAccepts(type) {
  if (!type || !harvState.treeByCode) return null;
  const nodeOf = (r) => harvState.treeByCode[String(r.type_code || '')];
  if (harvIsGenerator(type)) {
    const want = /^Wind/.test(type) ? 'weg' : /^Solar/.test(type) ? 'seg'
      : /^Geothermal/.test(type) ? 'geg' : /^Fusion/.test(type) ? 'rad' : null;
    if (!want) return null;
    return (r) => {
      const n = nodeOf(r);
      return !!n && [n.code, n.level1, n.level2, n.level3, n.level4, n.level5, n.level6].includes(want);
    };
  }
  const fam = Object.keys(HARV_TYPE_GROUPS).find((g) => HARV_TYPE_GROUPS[g].includes(type));
  if (!fam || fam === 'Power Generators') return null;
  return (r) => {
    const n = nodeOf(r);
    return !!n && HARV_FAMILY_BY_CLASS[n.level2] === fam;
  };
}

// "/waypoint tatooine -2549 -6627 South Farm" for a harvester with coords —
// same format the Factories page copies. null when the spot was never entered.
function harvWpCmd(h) {
  if (h.x == null || h.y == null || h.x === '' || h.y === '') return null;
  return ['/waypoint', String(h.planet || '').toLowerCase(), h.x, h.y, h.name || h.harvester_type]
    .filter((p) => p !== '' && p != null).join(' ');
}

// "Heavy Natural Gas Processor" → "Heavy Gas"; generators keep their name short
function harvShortType(type) {
  if (!type) return '';
  if (harvIsGenerator(type)) return type.replace(' Power Generator', ' Generator');
  const fam = Object.entries(HARV_TYPE_GROUPS).find(([, list]) => list.includes(type));
  const tier = /Elite/.test(type) ? 'Elite'
    : /Heavy|Deep Crust|High Capacity|High Efficiency/.test(type) ? 'Heavy'
      : /Personal|Micro/.test(type) ? 'Personal' : 'Medium';
  return fam ? `${tier} ${fam[0]}` : type;
}

// the smart nickname: what you're pulling, how rich, with what —
// "Durichewigmiic 74% · Elite Gas". Used when the field is left blank.
function harvNickText() {
  const type = $('#harv-f-type').value;
  return [
    $('#harv-f-resource').value.trim(),
    $('#harv-f-conc').value.trim() ? `${$('#harv-f-conc').value.trim()}%` : '',
    harvShortType(type),
  ].filter(Boolean).join(' · ');
}

// the exact type groups that can pull this class — null = don't narrow,
// {} = nothing can. Radioactives are special: minerals AND fusion generators.
function harvGroupsForCode(typeCode) {
  const node = harvState.treeByCode && harvState.treeByCode[String(typeCode || '')];
  if (!node) return null;
  if ([node.level3, node.level4, node.level5].includes('rad')) {
    return { Mineral: HARV_TYPE_GROUPS.Mineral, 'Power Generators': ['Fusion Power Generator'] };
  }
  const fam = HARV_FAMILY_BY_CLASS[node.level2];
  return fam ? { [fam]: HARV_TYPE_GROUPS[fam] } : {};
}

// rebuild the Type dropdown — narrowed when a resource decided the groups
function harvSetTypeOptions(groups) {
  const use = groups && Object.keys(groups).length ? groups : HARV_TYPE_GROUPS;
  const cur = $('#harv-f-type').value;
  $('#harv-f-type').innerHTML = '<option value="">Select type…</option>'
    + Object.entries(use).map(([g, list]) =>
      `<optgroup label="${g}">${list.map((t) => `<option value="${t}">${t}</option>`).join('')}</optgroup>`).join('');
  if (cur && [...$('#harv-f-type').options].some((o) => o.value === cur)) {
    $('#harv-f-type').value = cur; // still compatible — keep it
  }
}

// a picked resource decides the types: tubers never load into a gas processor
function harvApplyResourceFamily() {
  const code = $('#harv-f-resource').dataset.code || '';
  const groups = code ? harvGroupsForCode(code) : null;
  harvState.resFamilyWarn = (groups && !Object.keys(groups).length)
    ? $('#harv-f-resource').value.trim() : '';
  harvSetTypeOptions(groups);
  harvSyncFormMode();
}

// the site's Extraction Calculator formula: units/min = 1.5 × BER × concentration%
const harvRate = (ber, conc) => (Number(ber) && Number(conc))
  ? 1.5 * Number(ber) * (Math.min(100, Number(conc)) / 100) * 60
  : null;

const harvState = {
  items: [], chars: [], charFilter: '',
  query: '',             // header search — nickname/type/resource/planet/character
  view: 'cards',         // 'cards' | 'grid' — sticky via config (harv_view)
  suggestions: [],       // detected placements from Construction Complete mails
  dismissed: new Set(),  // mail_ids the user waved off (persisted in config)
  expanded: new Set(),   // harvester ids with the event log open
  events: {},            // id -> events array (fetched on expand)
  timer: null,           // re-render tick so countdowns move
  groups: [],            // api/groups.php folders (kind=harvester)
  grpCollapsed: new Set(), // collapsed section keys, session-only
  tagFilter: null,       // active tag-cloud filter, session-only
  checked: new Set(), lastSel: null, // grid-view selection (bulk tags)
  cost: null,            // harvest cost setting (api/prefs.php ui.harvest_cost), loaded on first use
};

// the header toggle: icon shows the view you'd SWITCH TO
function harvPaintViewToggle() {
  const btn = $('#harv-viewtoggle');
  const grid = harvState.view === 'grid';
  btn.innerHTML = `<i class="fa-solid ${grid ? 'fa-grip-vertical' : 'fa-table-cells-large'}"></i>`;
  btn.title = grid ? 'Switch to card view' : 'Switch to grid view';
}

// ---- countdown math ----

const harvNow = () => Math.floor(Date.now() / 1000);

// {remaining, depletesAt} for a drain pool (power units or maintenance credits)
// effective maintenance burn for THIS harvester: base rate × the owner's
// Master Merchant discount (flag lives on the character, so toggling it
// re-prices every harvester they own)
function harvEffMaintRate(h) {
  const c = harvState.chars.find((x) => String(x.id) === String(h.character_id));
  const mult = c && Number(c.master_merchant) ? HARV_MERCHANT_MULT : 1;
  return (Number(h.maint_rate) || 0) * mult;
}

function harvDrain(amount, rate, setAt) {
  amount = Number(amount); rate = Number(rate); setAt = Number(setAt);
  if (!amount || !setAt) return null;
  if (!rate) return { remaining: amount, depletesAt: null }; // no rate = no countdown
  const rem = amount - (rate * (harvNow() - setAt)) / 3600;
  return { remaining: Math.max(0, rem), depletesAt: setAt + (amount / rate) * 3600 };
}

// hopper fill: extraction runs from hopper_emptied_at until now, power death, or full
// resource-gone check: harvState.resStatus[name] = {gone, at} from a mirror
// lookup on load. gone=true → the resource despawned; `at` freezes the fill.
function harvResGone(h) {
  const s = h.resource_name && harvState.resStatus
    ? harvState.resStatus[String(h.resource_name).toLowerCase()] : null;
  return s && s.gone ? s : null;
}

function harvHopper(h) {
  const rate = Number(h.extraction_rate), size = Number(h.hopper_size), since = Number(h.hopper_emptied_at);
  // a zero/negative size or rate is corrupt data, not a hopper — show nothing
  if (!(rate > 0) || !(size > 0) || !since) return null;
  const power = harvDrain(h.power_amount, h.power_rate, h.power_set_at);
  const gone = harvResGone(h);
  const now = harvNow();
  let until = now;
  if (power && power.depletesAt) until = Math.min(until, power.depletesAt);
  // a despawned resource stops extraction — freeze the fill at the despawn time
  if (gone && gone.at) until = Math.min(until, gone.at);
  const units = Math.min(size, Math.max(0, (rate * (until - since)) / 3600));
  const fullAt = since + (size / rate) * 3600;
  const powerEnd = (power && power.depletesAt) || 0;
  return {
    units, size, pct: (units / size) * 100,
    // fullAt only when it will actually get there before power dies
    fullAt: (gone || (powerEnd && powerEnd < fullAt)) ? null : fullAt,
    fullAtRaw: fullAt,   // unconditional projection — the hover explains the rest
    powerEnd,
    // where the fill will freeze when power dies first
    unitsAtPowerEnd: powerEnd ? Math.min(size, Math.max(0, (rate * (powerEnd - since)) / 3600)) : null,
    stalled: !!(powerEnd && powerEnd <= now), // fill STOPPED (power)
    frozen: !!gone, // fill STOPPED (resource despawned)
  };
}

// look up each distinct resource's spawn status; cache gone + despawn epoch,
// then re-render so flags/frozen meters appear. Best-effort, one call per name.
async function harvCheckResourceStatus() {
  const names = [...new Set(harvState.items.map((h) => h.resource_name).filter(Boolean))];
  if (!names.length) return;
  const map = harvState.resStatus || {};
  await Promise.all(names.map(async (name) => {
    try {
      // status:'all' — despawned resources are excluded from the default
      // active-only search, so we'd never see that Corka is gone otherwise
      const res = await api().search_resources({ search: name, status: 'all', page: 1 });
      const rows = (res.ok && res.data && res.data.results) || [];
      const hit = rows.find((r) => String(r.name).toLowerCase() === String(name).toLowerCase());
      const key = name.toLowerCase();
      if (hit) {
        const gone = safeInt(hit.status) !== 1;
        // freeze at the recorded despawn time, or (none recorded) the moment we
        // first noticed — kept stable so the hopper stops growing, not reset.
        const at = gone ? (safeInt(hit.inactive_at) || (map[key] && map[key].at) || harvNow()) : 0;
        // type + spawn date ride along for the resource-name hover
        map[key] = { gone, at, type: hit.type_name || '', ts: safeInt(hit.timestamp) };
      }
    } catch (_) { /* leave unknown = not flagged */ }
  }));
  harvState.resStatus = map;
  renderHarvesters();
}

// resource-name hover: class, spawn date, and time in spawn — the details you'd
// otherwise open each resource's page for (req: snickerfritz). Filled in once
// harvCheckResourceStatus lands; before that, a plain "click for details".
function harvResTip(name) {
  const s = harvState.resStatus ? harvState.resStatus[String(name).toLowerCase()] : null;
  if (!s || !s.type) return 'Click for resource details';
  const bits = [s.type];
  if (s.ts) bits.push(`Spawned ${fmtDate(s.ts)}`);
  if (s.gone) {
    const days = s.ts && s.at ? Math.max(0, Math.floor((s.at - s.ts) / 86400)) : 0;
    bits.push(`Despawned ${s.at ? fmtDate(s.at) : ''}${days ? ` after ${days}d` : ''}`.trim());
  } else if (s.ts) {
    const days = Math.max(0, Math.floor((Date.now() / 1000 - s.ts) / 86400));
    bits.push(days === 0 ? '<1d in spawn' : `${days}d in spawn`);
  }
  return bits.join(' · ');
}

// tags live as one comma-separated string server-side, like factories
const harvTags = (h) => String(h.tags || '').split(',').map((t) => t.trim()).filter(Boolean);

function harvAgo(secs) {
  if (secs <= 0) return 'now';
  const d = Math.floor(secs / 86400), h = Math.floor((secs % 86400) / 3600), m = Math.floor((secs % 3600) / 60);
  if (d) return `${d}d ${h}h`;
  if (h) return `${h}h ${m}m`;
  return `${m}m`;
}

// ---- rendering ----

function harvMeter(label, pct, text, cls, tip = '', attrs = '') {
  return `<div class="harv-meter-row">
    <span class="harv-meter-label">${label}</span>
    <div class="harv-meter ${attrs ? 'harv-meter-click' : ''}" ${attrs}><span class="harv-meter-fill ${cls}" style="width:${Math.max(0, Math.min(100, pct)).toFixed(1)}%"></span></div>
    <span class="harv-meter-text ${cls}" ${tip ? `title="${escapeHtml(tip)}"` : ''}>${text}</span>
  </div>`;
}

function harvCardHtml(h) {
  const power = harvDrain(h.power_amount, h.power_rate, h.power_set_at);
  const maint = harvDrain(h.maint_amount, harvEffMaintRate(h), h.maint_set_at);
  const hopper = harvHopper(h);
  const now = harvNow();

  const gone = harvResGone(h);
  const meters = [];
  if (hopper) {
    const full = hopper.pct >= 99.9;
    // the hover always explains the state — including WHY there's no "full in"
    // (it only shows when the hopper actually gets there before power dies)
    let tip = '';
    if (full) {
      tip = 'Hopper is full — extraction has stopped; empty it to resume.';
    } else if (hopper.frozen) {
      tip = 'The resource despawned, which stops extraction — the hopper is frozen where it was at despawn.';
    } else if (hopper.stalled) {
      tip = `Power ran out ${fmtDate(hopper.powerEnd)} — extraction is stopped until you add power.`;
    } else if (hopper.fullAt) {
      tip = `Fills to ${fmtShort(hopper.size)} around ${fmtDate(hopper.fullAt)} at the current rate`
        + (hopper.powerEnd ? ` — power lasts until ${fmtDate(hopper.powerEnd)}, so it gets there` : '') + '.';
    } else if (hopper.powerEnd) {
      tip = `No "full in" because power ends first: it runs out in ${harvAgo(hopper.powerEnd - now)}, `
        + `stopping the hopper at ≈${fmtShort(hopper.unitsAtPowerEnd)} / ${fmtShort(hopper.size)} `
        + `(${((hopper.unitsAtPowerEnd / hopper.size) * 100).toFixed(0)}%) — a full hopper would need ${harvAgo(hopper.fullAtRaw - now)}.`;
    }
    // green + shimmer while it fills; red "stalled" (no power) or "frozen"
    // (resource despawned). Units tick up live via a 1s ticker while filling.
    meters.push(harvMeter('Hopper', hopper.pct,
      full ? 'FULL'
        : `<span class="harv-units" data-uhid="${h.id}">${fmtNum(Math.floor(hopper.units))}</span> / ${fmtShort(hopper.size)}${hopper.frozen ? ' · paused — resource gone'
          : hopper.stalled ? ' · stalled — no power'
          : hopper.fullAt ? ` · full in ${harvAgo(hopper.fullAt - now)}` : ''}`,
      full ? 'warn' : (hopper.stalled || hopper.frozen) ? 'bad' : 'filling', tip));
  }
  if (power) {
    const out = power.remaining <= 0;
    const low = !out && power.depletesAt && power.depletesAt - now < 86400;
    meters.push(harvMeter('Power', h.power_amount ? (power.remaining / Number(h.power_amount)) * 100 : 0,
      out ? 'OUT OF POWER' : `${fmtShort(power.remaining)}${power.depletesAt ? ` · ${harvAgo(power.depletesAt - now)} left` : ''}`,
      out ? 'bad' : low ? 'warn' : 'ok', '',
      `data-hbar="power" data-hid="${h.id}"`));
  }
  if (maint) {
    const out = maint.remaining <= 0;
    const low = !out && maint.depletesAt && maint.depletesAt - now < 86400;
    meters.push(harvMeter('Maint', h.maint_amount ? (maint.remaining / Number(h.maint_amount)) * 100 : 0,
      out ? 'EMPTY' : `${fmtShort(maint.remaining)} cr · ${maint.depletesAt ? harvAgo(maint.depletesAt - now) + ' left' : ''}`,
      out ? 'bad' : low ? 'warn' : 'ok', '',
      `data-hbar="maint" data-hid="${h.id}"`));
  }

  const alert = gone ? '<span class="harv-flag bad">resource despawned</span>'
    : (power && power.remaining <= 0) || (maint && maint.remaining <= 0)
      ? '<span class="harv-flag bad">needs attention</span>'
      : (hopper && hopper.pct >= 99.9 ? '<span class="harv-flag warn">hopper full</span>' : '');
  // what the game last mailed about it — empty maintenance pool, damage (Ideas #85, structure-mail.js)
  const mailChip = typeof smChipHtml === 'function' ? smChipHtml(h) : '';

  // a despawned-resource harvester is flagged for removal: change its resource
  // or reclaim it (its fill is paused above)
  const goneBanner = gone
    ? `<div class="harv-gone-banner"><i class="fa-solid fa-triangle-exclamation"></i>
        <b>${escapeHtml(h.resource_name)}</b> has despawned — extraction is paused.
        Change the resource or pack this harvester up.</div>` : '';

  const loc = [h.planet, (h.x != null && h.y != null) ? `(${h.x}, ${h.y})` : ''].filter(Boolean).join(' ');
  const open = harvState.expanded.has(String(h.id));

  return `<div class="harv-card ${gone ? 'harv-gone' : ''}" data-hid="${h.id}" draggable="true">${goneBanner}
    <div class="harv-hd">
      <div class="harv-title">
        ${hopper && hopper.pct < 99.9 && !hopper.stalled && !hopper.frozen
          ? '<i class="fa-solid fa-gear harv-gear" title="Extracting"></i>' : ''}
        <span class="harv-name" data-hrename="${h.id}" title="Click to rename">${escapeHtml(h.name || h.harvester_type)}</span>
        ${h.character_name ? `<span class="harv-char"><i class="fa-solid fa-user"></i> ${escapeHtml(h.character_name)}</span>` : ''}
        ${harvTags(h).map((t) => `<span class="fac-pill fac-pill-tag">${escapeHtml(t)}</span>`).join('')}
        ${mailChip}${alert}
      </div>
      <div class="harv-sub" title="${escapeHtml([h.harvester_type, h.ber ? `BER ${h.ber}` : '', h.resource_name ? `${h.resource_name}${h.concentration ? ` @ ${h.concentration}%` : ''}` : '', loc].filter(Boolean).join(' · '))}">
        ${escapeHtml(h.harvester_type)}${h.ber ? ` · BER ${h.ber}` : ''}${h.resource_name ? ` · <b class="harv-reslink" data-res="${escapeHtml(h.resource_name)}" title="${escapeHtml(harvResTip(h.resource_name))}">${escapeHtml(h.resource_name)}</b>` : ''}${h.concentration ? ` @ ${h.concentration}%` : ''}${loc ? ` · ${escapeHtml(loc)}` : ''}
      </div>
    </div>
    <div class="harv-meters">${meters.join('') || '<span class="stat_off">No rates set — edit to enable countdowns.</span>'}</div>
    <div class="harv-actions">
      <button class="btn btn-sm btn-outline-secondary" data-hact="hopper" data-hid="${h.id}" title="Empty the hopper — fill restarts from zero"><i class="fa-solid fa-box-open"></i><span class="harv-btn-label"> Empty</span></button>
      <button class="btn btn-sm btn-outline-secondary" data-hact="sethopper" data-hid="${h.id}" title="Set what's in the hopper right now"><i class="fa-solid fa-sliders"></i><span class="harv-btn-label"> Hopper</span></button>
      ${harvIsGenerator(h.harvester_type) ? '' : `<button class="btn btn-sm btn-outline-secondary" data-hact="power" data-hid="${h.id}" title="Set the power currently loaded"><i class="fa-solid fa-bolt"></i><span class="harv-btn-label"> Power</span></button>`}
      <button class="btn btn-sm btn-outline-secondary" data-hact="maint" data-hid="${h.id}" title="Set the maintenance currently paid"><i class="fa-solid fa-coins"></i><span class="harv-btn-label"> Maint</span></button>
      <button class="btn btn-sm btn-outline-secondary" data-hact="refill" data-hid="${h.id}" title="Refilled it in game — one click sets power and maintenance back to their full loaded amounts (and clears the empty alerts)"><i class="fa-solid fa-battery-full"></i><span class="harv-btn-label"> Filled</span></button>
      <span class="harv-actions-right">
        ${harvWpCmd(h) ? `<button class="btn btn-icon al-rule-btn" data-hact="wp" data-hid="${h.id}" title="${escapeHtml(loc)} — copy a /waypoint command"><i class="fa-solid fa-location-dot"></i></button>` : ''}
        <button class="btn btn-icon al-rule-btn" data-hact="log" data-hid="${h.id}" title="Event log"><i class="fa-solid fa-list"></i></button>
        <button class="btn btn-icon al-rule-btn" data-hact="clone" data-hid="${h.id}" title="Duplicate — same type/resource/spot, for multi-harvester farms"><i class="fa-solid fa-clone"></i></button>
        <button class="btn btn-icon al-rule-btn" data-hact="edit" data-hid="${h.id}" title="Edit"><i class="fa-solid fa-pen"></i></button>
        <button class="btn btn-icon al-rule-btn" data-hact="del" data-hid="${h.id}" title="Remove (reclaimed/destroyed)"><i class="fa-solid fa-trash-can"></i></button>
      </span>
    </div>
    <div class="harv-log" ${open ? '' : 'hidden'}>${open ? harvLogHtml(h.id) : ''}</div>
  </div>`;
}

function harvLogHtml(hid) {
  const evs = harvState.events[String(hid)];
  if (!evs) return '<span class="stat_off">Loading…</span>';
  if (!evs.length) return '<div class="empty-state is-compact">No events yet.</div>';
  const icon = { placed: 'fa-plus', power: 'fa-bolt', maintenance: 'fa-coins', hopper: 'fa-box-open', note: 'fa-pen' };
  return evs.map((e) => `<div class="harv-ev">
    <i class="fa-solid ${icon[e.kind] || 'fa-circle-info'}"></i>
    <span>${escapeHtml(e.detail || e.kind)}</span>
    <span class="harv-ev-when">${fmtAgoTip(e.created_at)}</span>
  </div>`).join('');
}

// ---- local notifications (bell + native), mirroring the factory sweep ------
// Alert-enabled harvesters (the same per-harvester checkbox that opts into
// email) get their upcoming moments PRECOMPUTED and cached, so the 30s sweep
// fires bell/desktop alerts app-wide — even with the Harvesters page closed.
function harvCacheForNotify() {
  const now = harvNow();
  const events = [];
  for (const h of harvState.items) {
    if (!Number(h.notify_email)) continue;
    const name = h.name || h.harvester_type;
    const power = harvDrain(h.power_amount, h.power_rate, h.power_set_at);
    const maint = harvDrain(h.maint_amount, harvEffMaintRate(h), h.maint_set_at);
    const gone = harvResGone(h);
    if (gone) {
      events.push({ key: `h:${h.id}:gone:${h.resource_name}`, at: now, name,
        msg: `resource ${h.resource_name} despawned — extraction stopped` });
    }
    const rate = Number(h.extraction_rate), size = Number(h.hopper_size), since = Number(h.hopper_emptied_at);
    if (rate > 0 && size > 0 && since && !gone) {
      const pct = Math.max(1, Math.min(100, Number(h.alert_pct) || 100));
      const at = since + ((size * pct / 100) / rate) * 3600;
      // only a threshold the hopper can actually reach (power death stops the fill)
      if (!(power && power.depletesAt && power.depletesAt < at)) {
        events.push({ key: `h:${h.id}:hopper:${since}:${pct}`, at: Math.round(at), name,
          msg: pct >= 100 ? 'hopper FULL — extraction has stopped' : `hopper ${pct}% full` });
      }
    }
    if (power && power.depletesAt) {
      events.push({ key: `h:${h.id}:power:${h.power_set_at}:${h.power_amount}`, at: Math.round(power.depletesAt), name,
        msg: 'out of power' });
    }
    if (maint && maint.depletesAt) {
      events.push({ key: `h:${h.id}:maint:${h.maint_set_at}:${h.maint_amount}`, at: Math.round(maint.depletesAt), name,
        msg: 'maintenance EMPTY — the structure is decaying' });
    }
  }
  try { localStorage.setItem('harv_notify_cache', JSON.stringify(events)); } catch (_) {}
}

function harvNotifySweep() {
  let cache = [];
  try { cache = JSON.parse(localStorage.getItem('harv_notify_cache') || '[]'); } catch (_) {}
  if (!cache.length) return;
  let fired = {};
  try { fired = JSON.parse(localStorage.getItem('harv_notify_fired') || '{}'); } catch (_) {}
  const now = harvNow();
  for (const ev of cache) {
    // freshness window: a relaunch (localStorage can reset with the shell)
    // must never re-announce something that happened long ago
    if (now >= ev.at && now - ev.at < 600 && !fired[ev.key]) {
      fired[ev.key] = 1;
      appLocalAlert(`Harvester ${ev.name}`, ev.msg);
    }
  }
  try { localStorage.setItem('harv_notify_fired', JSON.stringify(fired)); } catch (_) {}
}

// one grid row = the card's numbers flattened; the same data-hact icons work
// because the dispatcher listens on #harv-list either way
function harvGridHtml(items) {
  const now = harvNow();
  const rowFor = (h) => {
    const power = harvDrain(h.power_amount, h.power_rate, h.power_set_at);
    const maint = harvDrain(h.maint_amount, harvEffMaintRate(h), h.maint_set_at);
    const hopper = harvHopper(h);
    const hopFull = hopper && hopper.pct >= 99.9;
    const hopCls = hopper ? (hopFull ? 'warn' : (hopper.stalled || hopper.frozen) ? 'bad' : '') : '';
    const powOut = power && power.remaining <= 0;
    const mntOut = maint && maint.remaining <= 0;
    return `<tr data-hid="${h.id}" draggable="true">
      <td class="pin-cell harv-sel-cell"><input type="checkbox" class="harv-sel" data-selid="${h.id}"${harvState.checked.has(String(h.id)) ? ' checked' : ''}></td>
      <td class="col-name" title="${escapeHtml(h.harvester_type)}${h.ber ? ` · BER ${h.ber}` : ''} — click to rename"><span class="harv-name" data-hrename="${h.id}">${escapeHtml(h.name || h.harvester_type)}</span></td>
      <td class="col-text">${h.character_name ? escapeHtml(h.character_name) : '<span class="stat_off">—</span>'}</td>
      <td class="col-text">${h.resource_name ? `<b class="harv-reslink" data-res="${escapeHtml(h.resource_name)}" title="${escapeHtml(harvResTip(h.resource_name))}">${escapeHtml(h.resource_name)}</b>${h.concentration ? ` @ ${h.concentration}%` : ''}${harvResGone(h) ? ' <span class="harv-gone-tag">despawned</span>' : ''}` : '<span class="stat_off">—</span>'}</td>
      <td class="col-text harv-cell ${hopCls}">${hopper
        ? `<span class="harv-minibar"><span class="harv-meter-fill ${hopFull ? 'warn' : (hopper.stalled || hopper.frozen) ? 'bad' : 'filling'}" style="width:${Math.max(0, Math.min(100, hopper.pct)).toFixed(1)}%"></span></span>`
          + `<span class="harv-minibar-text">${hopFull ? 'FULL' : `<span class="harv-units" data-uhid="${h.id}">${fmtNum(Math.floor(hopper.units))}</span> / ${fmtShort(hopper.size)}${hopper.frozen ? ' · paused' : hopper.stalled ? ' · stalled' : ''}`}</span>`
        : '—'}</td>
      <td class="col-text harv-cell ${powOut ? 'bad' : ''}">${power ? (powOut ? 'OUT' : `${fmtShort(power.remaining)}${power.depletesAt ? ` · ${harvAgo(power.depletesAt - now)}` : ''}`) : '—'}</td>
      <td class="col-text harv-cell ${mntOut ? 'bad' : ''}">${maint ? (mntOut ? 'EMPTY' : `${fmtShort(maint.remaining)} cr${maint.depletesAt ? ` · ${harvAgo(maint.depletesAt - now)}` : ''}`) : '—'}${typeof smChipHtml === 'function' ? smChipHtml(h, true) : ''}</td>
      <td class="col-actions">
        ${harvWpCmd(h) ? `<button class="btn btn-icon" data-hact="wp" data-hid="${h.id}" title="Copy a /waypoint command"><i class="fa-solid fa-location-dot"></i></button>` : ''}
        <button class="btn btn-icon" data-hact="hopper" data-hid="${h.id}" title="Empty the hopper"><i class="fa-solid fa-box-open"></i></button>
        <button class="btn btn-icon" data-hact="sethopper" data-hid="${h.id}" title="Set hopper amount"><i class="fa-solid fa-sliders"></i></button>
        ${harvIsGenerator(h.harvester_type) ? '' : `<button class="btn btn-icon" data-hact="power" data-hid="${h.id}" title="Set power"><i class="fa-solid fa-bolt"></i></button>`}
        <button class="btn btn-icon" data-hact="refill" data-hid="${h.id}" title="Refilled in game — power + maintenance back to full"><i class="fa-solid fa-battery-full"></i></button>
        <button class="btn btn-icon" data-hact="maint" data-hid="${h.id}" title="Set maintenance"><i class="fa-solid fa-coins"></i></button>
        <button class="btn btn-icon" data-hact="clone" data-hid="${h.id}" title="Duplicate"><i class="fa-solid fa-clone"></i></button>
        <button class="btn btn-icon" data-hact="edit" data-hid="${h.id}" title="Edit"><i class="fa-solid fa-pen"></i></button>
        <button class="btn btn-icon" data-hact="del" data-hid="${h.id}" title="Remove"><i class="fa-solid fa-trash-can"></i></button>
      </td>
    </tr>`;
  };
  // grouped: the shared gold-standard header rows split the table
  // folders nest (#65): depth-first, and a folded folder hides everything inside it
  const all = grpSections(harvState.groups, items, (h) => h.group_id, true);
  const sections = grpUnfolded(all, harvState.grpCollapsed);
  const HARV_GRID_COLS = 8; // checkbox + 6 data columns + actions
  const rows = sections.map((s) => {
    const collapsed = harvState.grpCollapsed.has(s.key);
    // a subfolder's rows carry its depth: the indent rail on the first cell ties them to it
    const rowHtml = (h) => (s.depth ? rowFor(h).replace('<tr ', `<tr data-gdepth="${Math.min(s.depth, 2)}" `) : rowFor(h));
    return ((s.key !== 'un' || all.length > 1)
      ? grpTableHeaderHtml(s.key, s.name, s.items.length, collapsed, s.key !== 'un', HARV_GRID_COLS, 'col-actions', s.key !== 'un', true, grpNestInfo(s)) : '')
      + (collapsed ? '' : s.items.map(rowHtml).join(''));
  }).join('');
  return `<div class="table-wrap"><table class="data-grid"><thead><tr>
      <th class="pin-cell"><input type="checkbox" id="harv-selall" title="Select every visible harvester"></th>
      <th class="col-name">Name</th><th class="col-text">Character</th><th class="col-text">Resource</th>
      <th class="col-text">Hopper</th><th class="col-text">Power</th><th class="col-text">Maint</th><th class="col-actions"></th>
    </tr></thead><tbody>${rows}</tbody></table></div>`;
}

// what's currently IN VIEW (character filter + search applied) — the bulk
// actions operate on exactly this set
function harvFilteredItems() {
  let items = harvState.items;
  if (harvState.charFilter) items = items.filter((h) => String(h.character_id) === harvState.charFilter);
  if (harvState.tagFilter) items = items.filter((h) => harvTags(h).includes(harvState.tagFilter));
  const q = (harvState.query || '').toLowerCase();
  if (q) {
    items = items.filter((h) => [h.name, h.harvester_type, h.resource_name, h.planet, h.character_name,
      harvState.groups.find((g) => g.id === Number(h.group_id))?.name]
      .some((v) => String(v || '').toLowerCase().includes(q)));
  }
  return items;
}

// selection bar + select-all + group checkboxes track the checked set
function harvSyncSel() {
  const n = harvState.checked.size;
  const bar = $('#harv-selbar');
  if (bar) {
    bar.hidden = !n;
    if (n) $('#harv-selbar-n').textContent = `${n} selected`;
  }
  const vis = [...document.querySelectorAll('#harv-list .harv-sel')].map((x) => x.dataset.selid);
  const on = vis.filter((id) => harvState.checked.has(id)).length;
  const all = $('#harv-selall');
  if (all) {
    all.checked = vis.length > 0 && on === vis.length;
    all.indeterminate = on > 0 && on < vis.length;
  }
  document.querySelectorAll('#harv-list [data-grpselect]').forEach((cb) => {
    const inFolder = grpMemberTest(harvState.groups, cb.dataset.grpselect);   // subfolders' too
    const members = harvState.items.filter((h) => inFolder(h.group_id));
    const sel = members.filter((h) => harvState.checked.has(String(h.id))).length;
    cb.checked = members.length > 0 && sel === members.length;
    cb.indeterminate = sel > 0 && sel < members.length;
  });
}

// ---- "What you're pulling" summary (#57, Murt_88) ----
// One row per resource across the harvesters in view: how many are on it, what's
// sitting in their hoppers now, the combined rate, and when it's likely to
// despawn. SWG doesn't publish despawn times, so the window is from history:
// 80% of resources despawn 7–20 days after they spawn (3,165 despawns, Oct–Nov 2026).
const HARV_LIFE_MIN = 7, HARV_LIFE_MAX = 20, HARV_LIFE_MID = 11;

function harvSummaryRows(items) {
  const by = new Map();
  for (const h of items) {
    if (!h.resource_name) continue;
    const key = String(h.resource_name).toLowerCase();
    const r = by.get(key) || { name: h.resource_name, n: 0, units: 0, size: 0, fullAt: 0, rate: 0, running: 0 };
    const hop = harvHopper(h);
    r.n++;
    if (hop) {
      r.units += hop.units;
      r.size += hop.size;
      if (hop.fullAt && hop.units < hop.size && (!r.fullAt || hop.fullAt < r.fullAt)) r.fullAt = hop.fullAt;
      if (!hop.stalled && !hop.frozen && hop.units < hop.size) { r.rate += Number(h.extraction_rate) || 0; r.running++; }
    }
    by.set(key, r);
  }
  const now = harvNow();
  return [...by.entries()].map(([key, r]) => {
    const st = harvState.resStatus ? harvState.resStatus[key] : null;
    r.gone = !!(st && st.gone);
    r.spawned = st && st.ts ? st.ts : 0;
    r.age = r.spawned ? (now - r.spawned) / 86400 : null;
    r.from = r.spawned ? r.spawned + HARV_LIFE_MIN * 86400 : 0;
    r.to = r.spawned ? r.spawned + HARV_LIFE_MAX * 86400 : 0;
    // sort: despawned first (go move them), then soonest likely end, unknowns last
    r.sort = r.gone ? -1 : (r.spawned ? r.spawned + HARV_LIFE_MID * 86400 : Infinity);
    return r;
  }).sort((a, b) => a.sort - b.sort || b.units - a.units);
}

function harvDay(ts) {
  const d = new Date(ts * 1000);
  const o = { month: 'short', day: 'numeric' };
  if (appTimeZone) o.timeZone = appTimeZone;
  return d.toLocaleDateString(appDateFmt === 'intl' ? 'en-GB' : 'en-US', o);
}

function harvDespawnCell(r) {
  if (r.gone) return '<span class="harv-gone-tag" title="Its harvesters have stopped — move them to a live spawn">despawned</span>';
  if (r.age === null) return '<span class="stat_off">—</span>';
  const now = harvNow();
  if (now >= r.to) return `<span class="harv-sum-late" title="In spawn ${Math.floor(r.age)} days — longer than most resources last">any time now</span>`;
  if (now >= r.from) return `<span class="harv-sum-soon" title="Most resources despawn ${HARV_LIFE_MIN}–${HARV_LIFE_MAX} days after spawning">likely by ${harvDay(r.to)}</span>`;
  return `<span title="Most resources despawn ${HARV_LIFE_MIN}–${HARV_LIFE_MAX} days after spawning">${harvDay(r.from)} – ${harvDay(r.to)}</span>`;
}

function renderHarvSummary(items) {
  const box = $('#harv-summary');
  if (!box) return;
  const rows = harvSummaryRows(items);
  if (!rows.length) { box.hidden = true; return; }
  let open = true;
  try { open = localStorage.getItem('harv_summary_open') !== '0'; } catch (_) {}
  const totUnits = rows.reduce((t, r) => t + r.units, 0);
  const totRate = rows.reduce((t, r) => t + r.rate, 0);
  box.hidden = false;
  // hopper bars: how full that resource's hoppers are against their combined
  // capacity — they used to scale against the resource with the most units, so
  // the top row always read full at 0.5% (Danvar). Lifelines share one 0–24 day
  // track (stretched if something has outlived it)
  const fillPct = (r) => (r.size > 0 ? Math.min(100, (r.units / r.size) * 100) : 0);
  const pctText = (p) => (p > 0 && p < 1 ? '<1%' : `${Math.round(p)}%`);
  const span = Math.max(24, ...rows.filter((r) => !r.gone && r.age !== null).map((r) => Math.ceil(r.age) + 1));
  const pct = (d) => `${Math.min(100, (d / span) * 100).toFixed(2)}%`;
  const ticks = [0, HARV_LIFE_MIN, HARV_LIFE_MAX].map((d) =>
    `<span class="harv-life-tick" style="left:${pct(d)}">${d}d</span>`).join('');
  box.innerHTML = `<div class="harv-sum-hd" data-harvsum role="button" title="${open ? 'Hide' : 'Show'} the summary">
      <i class="fa-solid ${open ? 'fa-caret-down' : 'fa-caret-right'} grp-caret"></i>
      <span class="harv-sum-title">What you're pulling</span>
      <span class="harv-sum-tot">${rows.length} resource${rows.length === 1 ? '' : 's'} · ${fmtNum(Math.floor(totUnits))} units in hoppers · ${fmtNum(Math.round(totRate))}/hr</span>
      ${open ? `<span class="harv-sum-key"><span class="harv-sum-key-hop"></span> hopper fill
        <span class="harv-sum-key-win"></span> usual despawn (${HARV_LIFE_MIN}–${HARV_LIFE_MAX} days in spawn)</span>` : ''}
    </div>
    ${open ? `<div class="harv-sum-body">
      ${rows.map((r) => {
        const state = r.gone ? 'gone' : r.age === null ? 'unknown'
          : harvNow() >= r.to ? 'late' : harvNow() >= r.from ? 'soon' : 'fresh';
        const lifeTip = r.gone ? `${r.name} has despawned — its harvesters have stopped`
          : r.age === null ? 'Spawn date not known yet'
          : `In spawn ${Math.floor(r.age)} days (spawned ${harvDay(r.spawned)}). Most resources despawn ${HARV_LIFE_MIN}–${HARV_LIFE_MAX} days in: ${harvDay(r.from)} – ${harvDay(r.to)}.`;
        return `<div class="harv-sum-row">
          <span class="harv-sum-name">
            <b class="harv-reslink" data-res="${escapeHtml(r.name)}" title="${escapeHtml(harvResTip(r.name))}">${escapeHtml(r.name)}</b>
            <span class="harv-sum-sub">${r.n} harvester${r.n === 1 ? '' : 's'}${r.rate ? ` · ${fmtNum(Math.round(r.rate))}/hr` : r.n ? ' · stopped' : ''}</span>
          </span>
          <span class="harv-hop" title="${fmtNum(Math.floor(r.units))} of ${fmtNum(Math.floor(r.size))} units of hopper space full (${pctText(fillPct(r))}) across ${r.n === 1 ? 'its hopper' : `${r.n} hoppers`}${r.fullAt ? ` — the first fills ${harvDay(r.fullAt)}` : ''}${r.running < r.n ? ` · ${r.n - r.running} stopped (full, out of power or despawned)` : ''}">
            <span class="harv-hop-track">${r.units >= 1 ? `<span class="harv-hop-fill" style="width:${Math.max(1.5, fillPct(r)).toFixed(1)}%"></span>` : ''}</span>
            <span class="harv-hop-val">${fmtNum(Math.floor(r.units))} <span class="harv-hop-pct">${r.size ? pctText(fillPct(r)) : ''}</span></span>
          </span>
          <span class="harv-life" title="${escapeHtml(lifeTip)}">
            <span class="harv-life-track${r.gone ? ' is-gone' : ''}">
              <span class="harv-life-window" style="left:${pct(HARV_LIFE_MIN)};width:calc(${pct(HARV_LIFE_MAX)} - ${pct(HARV_LIFE_MIN)})"></span>
              ${r.age !== null && !r.gone ? `<span class="harv-life-fill" style="width:${pct(r.age)}"></span>
              <span class="harv-life-now is-${state}" style="left:${pct(r.age)}"></span>` : ''}
            </span>
            <span class="harv-life-text">${harvDespawnCell(r)}</span>
          </span>
        </div>`;
      }).join('')}
      <div class="harv-sum-row harv-sum-axis"><span></span><span></span><span class="harv-life-axis">${ticks}</span></div>
    </div>` : ''}`;
}

function renderHarvesters() {
  const wrap = $('#harv-list');
  const items = harvFilteredItems();
  renderHarvSummary(items);

  $('#harv-empty').hidden = items.length > 0;
  $('#harv-empty').classList.toggle('is-below', (harvState.groups || []).length > 0);
  wrap.classList.toggle('harv-list-grid', harvState.view === 'grid');
  wrap.classList.toggle('harv-list-grouped', harvState.view !== 'grid');
  harvCacheForNotify(); // sweep math stays current with every repaint
  const all = grpSections(harvState.groups, items, (h) => h.group_id, true);
  wrap.innerHTML = harvState.view === 'grid'
    ? harvGridHtml(items)
    : grpUnfolded(all, harvState.grpCollapsed).map((s) => {
        const collapsed = harvState.grpCollapsed.has(s.key);
        const body = `<div class="grp-cards" data-hgroup="${s.key}"${collapsed ? ' hidden' : ''}>${s.items.map(harvCardHtml).join('')}</div>`;
        return (s.key !== 'un' || all.length > 1)
          ? grpSecHtml(s, grpHeaderHtml(s.key, s.name, s.items.length, collapsed, 'harvesters', grpNestInfo(s)), body)
          : body;
      }).join('');

  // tag cloud from every harvester so an active filter can always be unclicked
  const allTags = [...new Set(harvState.items.flatMap(harvTags))];
  if (harvState.tagFilter && !allTags.includes(harvState.tagFilter)) harvState.tagFilter = null;
  const tagbar = $('#harv-tagbar');
  if (tagbar) {
    tagbar.hidden = !allTags.length;
    tagbar.innerHTML = allTags.length
      ? '<span class="fac-tagbar-label"><i class="fa-solid fa-tags"></i></span>'
        + allTags.map((t) => `<span class="fac-tag${harvState.tagFilter === t ? ' active' : ''}"
            data-harvtag="${escapeHtml(t)}">${escapeHtml(t)}</span>`).join('')
      : '';
  }
  harvSyncSel();

  // a card left expanded across a reload must fetch its events, not sit on
  // "Loading…" forever (loadHarvesters wipes the cache after every action)
  if (!harvState.evFetching) harvState.evFetching = new Set();
  for (const hid of harvState.expanded) {
    if (harvState.events[String(hid)] || harvState.evFetching.has(String(hid))) continue;
    harvState.evFetching.add(String(hid));
    apiFetch('GET', 'api/harvesters.php', { params: { action: 'events', id: hid } })
      .then((res) => {
        harvState.events[String(hid)] = (res.ok && res.data && res.data.events) || [];
        harvState.evFetching.delete(String(hid));
        renderHarvesters();
      })
      .catch(() => harvState.evFetching.delete(String(hid)));
  }

  // character filter dropdown (keep selection)
  const opts = ['<option value="">All characters</option>']
    .concat(harvState.chars.map((c) => `<option value="${c.id}"${harvState.charFilter === String(c.id) ? ' selected' : ''}>${escapeHtml(c.name)}</option>`));
  $('#harv-charfilter').innerHTML = opts.join('');
}

// "Construction of your NAME is now complete" -> NAME when it's a harvester type
function harvParsePlacement(raw) {
  const m = /Construction of your (.+?) is now complete/.exec(raw || '');
  if (!m) return null;
  const name = m[1].trim();
  const known = Object.keys(HARV_TYPE_DEFAULTS)
    .find((t) => t.toLowerCase() === name.toLowerCase() || name.toLowerCase().includes(t.toLowerCase()));
  if (known) return known;
  // generator deeds don't always carry our exact catalog names (players place
  // "Radioactive"/"Geothermal Energy Generator" variants) — fall back to the
  // energy keyword so those mails still suggest the right catalog type
  const n = name.toLowerCase();
  if (n.includes('generator')) {
    if (n.includes('wind')) return 'Wind Power Generator';
    if (n.includes('solar')) return 'Solar Power Generator';
    if (n.includes('geothermal')) return 'Geothermal Power Generator';
    if (n.includes('fusion') || n.includes('radioactive')) return 'Fusion Power Generator';
  }
  return null;
}

// scan the last week of Construction Complete mails for harvester placements the
// user hasn't added or dismissed — each becomes an "Add?" suggestion banner
async function harvLoadSuggestions() {
  harvState.suggestions = [];
  try {
    const res = await api().mail_history(30, 0, '', 'Construction Complete');
    const rows = (res.ok && res.data && res.data.rows) || [];
    const cutoff = harvNow() - 7 * 86400;
    const fresh = rows.filter((r) => r.subject === 'Construction Complete' && r.has_raw
      && (r.sent_at || r.uploaded_at) > cutoff && !harvState.dismissed.has(r.mail_id));
    for (const r of fresh.slice(0, 10)) {
      const raw = await api().mail_raw(r.mail_id);
      const type = harvParsePlacement(raw.ok && raw.data);
      if (type) harvState.suggestions.push({ mail_id: r.mail_id, type, at: r.sent_at || r.uploaded_at, character: r.character || '' });
    }
  } catch (_) { /* banner just stays empty */ }
  renderHarvSuggestions();
}

function renderHarvSuggestions() {
  $('#harv-suggest').innerHTML = harvState.suggestions.map((s) => `
    <div class="harv-suggest-row" data-mailid="${escapeHtml(s.mail_id)}">
      <i class="fa-solid fa-wand-magic-sparkles"></i>
      <span>Detected: <b>${escapeHtml(s.type)}</b> placed ${fmtAgoTip(s.at)}${s.character ? ` on <b>${escapeHtml(s.character)}</b>` : ''} — add it?</span>
      <span class="harv-suggest-actions">
        <button class="btn btn-sm btn-outline-secondary" data-sugdismiss="${escapeHtml(s.mail_id)}">Dismiss</button>
        <button class="btn btn-sm btn-accent" data-sugadd="${escapeHtml(s.mail_id)}"><i class="fa-solid fa-plus"></i> Add</button>
      </span>
    </div>`).join('');
}

async function loadHarvesters() {
  showGridLoading('#harv-loading');
  $('#harv-empty').hidden = true;
  let hv, ch, groups;
  try {
    [hv, ch, groups] = await Promise.all([
      apiFetch('GET', 'api/harvesters.php'),
      apiFetch('GET', 'api/characters.php'),
      grpList('harvester'),
    ]);
  } catch (e) { hv = { ok: false, error: String(e) }; }
  harvState.groups = groups || [];
  $('#harv-loading').hidden = true;
  if (!hv.ok || !hv.data) {
    $('#harv-list').innerHTML = '';
    const el = $('#harv-empty');
    el.textContent = `Error: ${(hv && hv.error) || 'failed to load'}`;
    el.hidden = false;
    checkAuthError(hv && hv.error);
    return;
  }
  harvState.items = hv.data.harvesters || [];
  harvState.chars = (ch && ch.ok && ch.data && ch.data.characters) || [];
  renderHarvesters();
  harvCheckResourceStatus(); // flag harvesters whose resource has despawned
  navAttnSweep(); // emptying a hopper should drop the sidebar pill right away

  // one-time correction: heavy-tier maint shipped as 90 cr/hr off the wiki;
  // the game says 46 (Omi, confirmed by snickerfritz). Rates were never
  // user-typable before, so a stored 90 on a heavy can only be OUR default —
  // fix it in place (fire-and-forget; the local row updates immediately)
  for (const h of harvState.items) {
    const d = HARV_TYPE_DEFAULTS[h.harvester_type];
    if (d === HARV_TIERS.heavy && Number(h.maint_rate) === 90) {
      h.maint_rate = 46;
      apiFetch('PUT', 'api/harvesters.php', { data: { id: h.id, maint_rate: 46 } })
        .catch(() => { /* next load retries */ });
    }
  }
  try {
    const cfg = await api().get_config();
    harvState.dismissed = new Set((cfg.ok && cfg.data && cfg.data.harv_dismissed_mails) || []);
    const rememberedPct = safeInt(cfg.ok && cfg.data && cfg.data.harv_alert_pct);
    if (rememberedPct >= 1 && rememberedPct <= 100) harvState.defaultAlertPct = rememberedPct;
    if (cfg.ok && cfg.data && (cfg.data.harv_view === 'grid' || cfg.data.harv_view === 'cards')) {
      harvState.view = cfg.data.harv_view;
      harvPaintViewToggle();
      renderHarvesters();
    }
  } catch (_) { /* keep empty */ }
  harvLoadSuggestions(); // fire-and-forget
  if (typeof smLoadUnmatched === 'function') smLoadUnmatched('harvesters'); // game mail that matched nothing (Ideas #85)
  harvLoadTree(); // class tree for the resource finder's harvestability filter

  clearInterval(harvState.timer); // countdowns tick — client-side math, no network
  harvState.timer = setInterval(() => {
    if (!document.getElementById('page-harvesters').classList.contains('active')) return;
    // never re-render out from under a group rename or a card mid-drag
    if (document.querySelector('#harv-list .grp-rename-input') || document.querySelector('.harv-dragging')) return;
    renderHarvesters();
  }, 15000);

  // the fun part: hopper unit counters tick UP every second, in place — no
  // re-render, just the numbers (an elite pulls ~0.8 units/sec, so they move)
  clearInterval(harvState.unitsTimer);
  harvState.unitsTimer = setInterval(() => {
    if (!document.getElementById('page-harvesters').classList.contains('active')) return;
    document.querySelectorAll('.harv-units').forEach((el) => {
      const h = harvState.items.find((x) => String(x.id) === el.dataset.uhid);
      if (!h) return;
      const hop = harvHopper(h);
      if (hop) {
        const v = fmtNum(Math.floor(hop.units));
        if (el.textContent !== v) el.textContent = v;
      }
    });
  }, 1000);
}

// ---- actions ----

async function harvExpandLog(hid) {
  hid = String(hid);
  if (harvState.expanded.has(hid)) { harvState.expanded.delete(hid); renderHarvesters(); return; }
  harvState.expanded.add(hid);
  renderHarvesters();
  const res = await apiFetch('GET', 'api/harvesters.php', { params: { action: 'events', id: hid } });
  harvState.events[hid] = (res.ok && res.data && res.data.events) || [];
  renderHarvesters();
}

// inline rename: click the name in card or grid view, type, Enter/blur saves.
// The input carries .grp-rename-input so the 15s re-render ticker leaves it be.
function harvRenameInline(el) {
  const h = harvState.items.find((x) => String(x.id) === String(el.dataset.hrename));
  if (!h) return;
  const old = h.name || '';
  el.innerHTML = `<input type="text" class="form-control filter-input grp-rename-input harv-rename-input"
    value="${escapeHtml(old)}" maxlength="120" placeholder="${escapeHtml(h.harvester_type)}" spellcheck="false">`;
  const inp = el.querySelector('input');
  inp.focus();
  inp.select();
  let done = false;
  const finish = async (save) => {
    if (done) return;
    done = true;
    const val = inp.value.trim();
    if (!save || val === old) { renderHarvesters(); return; }
    const res = await apiFetch('PUT', 'api/harvesters.php', { data: { id: h.id, name: val } })
      .catch((err) => ({ ok: false, error: String(err) }));
    if (!res.ok) { toast(res.error || 'Rename failed', false); renderHarvesters(); return; }
    h.name = val;
    toast(val ? `Renamed to ${val}` : 'Name cleared — back to auto-naming');
    renderHarvesters();
  };
  inp.addEventListener('keydown', (e) => {
    e.stopPropagation();
    if (e.key === 'Enter') finish(true);
    if (e.key === 'Escape') finish(false);
  });
  inp.addEventListener('blur', () => finish(true));
  inp.addEventListener('click', (e) => e.stopPropagation());
}

// one-click "I refilled it in game" (Veizyr): power + maintenance snap back to
// their full loaded amounts by resetting the burn clocks — kills empty alerts
// without opening either dialog
async function harvRefill(h) {
  const now = harvNow();
  const fields = { id: h.id };
  const bits = [];
  if (!harvIsGenerator(h.harvester_type) && Number(h.power_amount) > 0) {
    fields.power_set_at = now;
    bits.push('power');
  }
  if (Number(h.maint_amount) > 0) {
    fields.maint_set_at = now;
    bits.push('maintenance');
  }
  if (!bits.length) {
    toast('Nothing to refill yet — set the amounts once with the Power / Maint buttons', false);
    return;
  }
  const res = await apiFetch('PUT', 'api/harvesters.php', { data: fields });
  if (!res.ok) { toast(res.error || 'Update failed', false); return; }
  await apiFetch('POST', 'api/harvesters.php?action=event', { data: {
    harvester_id: h.id, kind: 'maintenance',
    detail: `Marked filled — ${bits.join(' + ')} back to full`, amount: 0,
  } }).catch(() => { /* log entry is best-effort */ });
  toast(`Filled — ${bits.join(' + ')} back to full`);
  harvState.events = {};
  loadHarvesters();
}

// pool update fields for "it's at AMOUNT right now" — WITHOUT collapsing the
// bar's denominator (Veizyr's bug: clicking half-bar shrank max to current).
// The loaded total stays put and the burn clock back-dates so the remaining
// lands on the target, same trick the hopper uses. Only topping past the
// loaded total (or a no-rate pool that can't back-date) resets the total.
function harvPoolFields(h, power, amount) {
  const now = harvNow();
  const loaded = Number(power ? h.power_amount : h.maint_amount) || 0;
  const rate = power ? (Number(h.power_rate) || 0) : harvEffMaintRate(h);
  if (amount >= loaded || !rate) {
    return power ? { id: h.id, power_amount: amount, power_set_at: now }
      : { id: h.id, maint_amount: amount, maint_set_at: now };
  }
  const setAt = now - Math.round(((loaded - amount) / rate) * 3600);
  return power ? { id: h.id, power_set_at: setAt } : { id: h.id, maint_set_at: setAt };
}

// click-to-set on the power/maint bars (Veizyr): the click position becomes
// the new level, as a fraction of the loaded amount
async function harvBarClick(bar, clientX) {
  const h = harvState.items.find((x) => String(x.id) === String(bar.dataset.hid));
  if (!h) return;
  const power = bar.dataset.hbar === 'power';
  const loaded = Number(power ? h.power_amount : h.maint_amount) || 0;
  if (!loaded) { toast(`Set an amount first — use the ${power ? 'Power' : 'Maint'} button`, false); return; }
  const r = bar.getBoundingClientRect();
  const frac = Math.min(1, Math.max(0, (clientX - r.left) / r.width));
  const amount = Math.round(loaded * frac);
  const fields = harvPoolFields(h, power, amount);
  const res = await apiFetch('PUT', 'api/harvesters.php', { data: fields });
  if (!res.ok) { toast(res.error || 'Update failed', false); return; }
  await apiFetch('POST', 'api/harvesters.php?action=event', { data: {
    harvester_id: h.id, kind: power ? 'power' : 'maintenance',
    detail: `Set ${power ? 'power' : 'maintenance'} to ${fmtNum(amount)} (bar click)`, amount,
  } }).catch(() => { /* best-effort */ });
  toast(`${power ? 'Power' : 'Maintenance'} set to ${fmtShort(amount)}${power ? '' : ' cr'}`);
  harvState.events = {};
  loadHarvesters();
}

// compact refill dialog: shows the math's current estimate, then take your pick —
// drag the slider, smash a +pill onto the estimate, or type the exact total
function harvSetPool(h, which) {
  const power = which === 'power';
  const isHopper = which === 'hopper';
  const hop = isHopper ? harvHopper(h) : null;
  const drain = isHopper ? null : harvDrain(power ? h.power_amount : h.maint_amount,
    power ? h.power_rate : harvEffMaintRate(h),
    power ? h.power_set_at : h.maint_set_at);
  const current = isHopper
    ? (hop ? Math.max(0, Math.round(hop.units)) : 0)
    : (drain ? Math.max(0, Math.round(drain.remaining)) : 0);
  const loaded = isHopper ? (Number(h.hopper_size) || 0) : (Number(power ? h.power_amount : h.maint_amount) || 0);
  const rate = isHopper ? (Number(h.extraction_rate) || 0)
    : (power ? (Number(h.power_rate) || 0) : harvEffMaintRate(h));
  const unit = power || isHopper ? '' : ' cr';

  if (isHopper && (!rate || !loaded)) {
    toast('Set the resource/BER and hopper size first — the hopper math needs them', false);
    return;
  }

  $('#harv-pool-title').textContent = `${isHopper ? 'Hopper' : power ? 'Power' : 'Maintenance'} — ${h.name || h.harvester_type}`;
  $('#harv-pool-now').innerHTML = isHopper
    ? `right now ≈ <b>${fmtShort(current)}</b> of ${fmtShort(loaded)} · filling at ${fmtNum(Math.floor(rate))}/hr`
    : loaded
      ? `right now ≈ <b>${fmtShort(current)}${unit}</b> left of ${fmtShort(loaded)} loaded${rate ? ` · burning ${rate}/hr` : ''}`
      : `nothing tracked yet${rate ? ` · burns ${rate}/hr` : ''}`;

  const slider = $('#harv-pool-slider');
  const roof = isHopper
    ? loaded // the hopper physically caps at its size
    : Math.max(10000, Math.ceil(Math.max(current, loaded) * 2 / 5000) * 5000);
  slider.max = roof;
  slider.step = 500; // chunky on purpose — nobody refills in dribbles
  slider.value = current;
  const input = $('#harv-pool-input');
  input.value = '';
  input.placeholder = `exact — e.g. ${power ? '12k' : '13k'}`;

  const value = () => {
    const typed = input.value.trim();
    if (typed) { const v = Math.round(parseAmount(typed)); return Number.isNaN(v) ? null : v; }
    return Math.round(Number(slider.value));
  };
  // the track's filled portion, painted as a gradient (no native fill once
  // -webkit-appearance is off)
  const paintSlider = () => {
    const pct = Math.max(0, Math.min(100, (Number(slider.value) / Number(slider.max)) * 100));
    slider.style.background = `linear-gradient(90deg, var(--accent-dark) ${pct}%, var(--bg-primary) ${pct}%)`;
  };
  const paint = () => {
    paintSlider();
    let v = value();
    const el = $('#harv-pool-new');
    if (v == null || v < 0) { el.hidden = false; el.innerHTML = '<span class="harv-derived-warn">can\'t read that amount — try 12000 or 12k</span>'; return; }
    if (isHopper) v = Math.min(v, roof);
    el.hidden = false;
    if (isHopper) {
      const toFull = rate ? (roof - v) / rate : 0;
      el.innerHTML = `hopper at <b>${fmtNum(v)}</b> units${v >= roof ? ' · <b>FULL</b>' : toFull ? ` · full in ≈ <b>${harvAgo(toFull * 3600)}</b>` : ''}`;
    } else {
      const hrs = rate ? v / rate : 0;
      el.innerHTML = `new total <b>${fmtNum(v)}${unit}</b>${hrs ? ` · lasts ≈ <b>${harvAgo(hrs * 3600)}</b>` : ''}`;
    }
  };
  slider.oninput = () => { input.value = ''; paint(); };
  input.oninput = () => {
    const v = value();
    if (v != null && v >= 0) slider.value = Math.min(roof, v);
    paint();
  };
  document.querySelectorAll('[data-pooladd]').forEach((b) => {
    b.onclick = () => {
      let v = Math.max(0, (value() ?? current)) + safeInt(b.dataset.pooladd);
      if (isHopper) v = Math.min(v, roof); // can't overfill a hopper
      input.value = '';
      slider.value = Math.min(roof, v);
      if (v > roof) input.value = String(v); // power/maint pills can push past the slider roof
      paint();
    };
  });
  paint();

  const modal = $('#harv-pool-modal');
  modal.hidden = false;
  const close = () => { modal.hidden = true; cleanup(); };
  async function save() {
    let amount = value();
    if (amount == null || amount < 0) { toast('Couldn\'t read that amount — try 12000 or 12k', false); return; }
    const now = harvNow();
    let fields;
    if (isHopper) {
      // no "hopper units" column — a target amount back-computes into the
      // emptied-at timestamp the fill math already runs on
      amount = Math.min(amount, roof);
      fields = { id: h.id, hopper_emptied_at: now - Math.round((amount / rate) * 3600) };
    } else {
      // typing a value below the loaded total keeps the total (back-dated
      // clock) — typing above it becomes the new total; see harvPoolFields
      fields = harvPoolFields(h, power, amount);
    }
    const res = await apiFetch('PUT', 'api/harvesters.php', { data: fields });
    if (!res.ok) { toast(res.error || 'Update failed', false); return; }
    await apiFetch('POST', 'api/harvesters.php?action=event', { data: {
      harvester_id: h.id, kind: isHopper ? 'hopper' : power ? 'power' : 'maintenance',
      detail: isHopper ? `Set hopper to ~${fmtNum(amount)} units` : `Set ${power ? 'power' : 'maintenance'} to ${fmtNum(amount)}`,
      amount,
    } });
    close();
    harvState.events = {};
    loadHarvesters();
  }
  function onKey(e) { if (e.key === 'Escape') close(); if (e.key === 'Enter') save(); }
  function onBackdrop(e) { if (e.target === modal) close(); }
  function cleanup() {
    modal.removeEventListener('keydown', onKey);
    modal.removeEventListener('click', onBackdrop);
    $('#harv-pool-save').removeEventListener('click', save);
    $('#harv-pool-cancel').removeEventListener('click', close);
  }
  modal.addEventListener('keydown', onKey);
  modal.addEventListener('click', onBackdrop);
  $('#harv-pool-save').addEventListener('click', save);
  $('#harv-pool-cancel').addEventListener('click', close);
  input.focus();
}

async function harvEmptyHopper(h) {
  const hopper = harvHopper(h);
  const cost = harvBatchCost(h, hopper, await harvCostSettings(true)); // before the clock resets
  const res = await apiFetch('PUT', 'api/harvesters.php', { data: { id: h.id, hopper_emptied_at: harvNow(), was_emptied_at: h.hopper_emptied_at } });
  if (!res.ok) { toast(res.error || 'Update failed', false); loadHarvesters(); return; }
  await apiFetch('POST', 'api/harvesters.php?action=event', { data: {
    harvester_id: h.id, kind: 'hopper',
    detail: harvEmptyDetail(hopper, cost),
    amount: hopper ? Math.round(hopper.units) : null,
  } });
  harvState.events = {};
  loadHarvesters();
  if (hopper && hopper.units > 0 && h.resource_name) {
    await harvOfferStockpile(h.resource_name, hopper.units, cost);
  }
}

// ---- harvest cost (Ideas #89) ----
// What a harvested unit really cost: the maintenance and power spent since the
// hopper was last emptied, spread over the units pulled. Emptying a hopper
// blends that into the resource's My CPU, so factory run costs and profit stop
// counting harvested stock as free. The setting is account-synced
// (api/prefs.php ui.harvest_cost), and the website's js/portal-harvesters.js
// carries this same math — keep the two matching.
//   upkeep (default): maintenance at the harvester's own rate (Master Merchant
//          discount included) + power drawn × what a unit of power costs you
//   fixed:  one price per harvested unit
//   free:   harvested stock adds no cost (My CPU left alone, the old behaviour)
const HARV_COST_MODES = ['upkeep', 'fixed', 'free'];

function harvCostNormalize(v) {
  const o = (v && typeof v === 'object') ? v : {};
  const num = (x) => {
    if (x === null || x === undefined || x === '') return null;
    const n = Number(x);
    return Number.isFinite(n) && n >= 0 ? n : null;
  };
  return {
    mode: HARV_COST_MODES.includes(o.mode) ? o.mode : 'upkeep',
    power_cpu: num(o.power_cpu) || 0,
    fixed_cpu: num(o.fixed_cpu),
  };
}

// the account's setting; fresh re-reads it, so a change made on the website counts right away
async function harvCostSettings(fresh = false) {
  if (harvState.cost && !fresh) return harvState.cost;
  try {
    const r = await apiGetShared('api/prefs.php');
    if (r && r.ok && r.data) {
      harvState.cost = harvCostNormalize(r.data.ui ? r.data.ui.harvest_cost : null);
      return harvState.cost;
    }
  } catch (_) { /* offline — the default this time, the account copy next time */ }
  return harvState.cost || harvCostNormalize(null);
}

// one harvester's batch → { units, total, maint, power, powerUnits, hours, n, fixed }
// or null when it carries no cost (Free mode, no fixed price set, no clock)
function harvBatchCost(h, hop, s) {
  if (!hop || !(hop.units > 0) || !s || s.mode === 'free') return null;
  const units = hop.units;
  if (s.mode === 'fixed') {
    if (s.fixed_cpu === null) return null;
    return { units, total: s.fixed_cpu * units, maint: 0, power: 0, powerUnits: 0, hours: 0, n: 1, fixed: true };
  }
  const since = Number(h.hopper_emptied_at);
  const now = harvNow();
  if (!since || since >= now) return null;
  // maintenance burns whether or not it extracts, from the last empty until now —
  // once the pool runs dry the game takes it from your bank instead
  const rate = harvEffMaintRate(h);
  const hours = (now - since) / 3600;
  const maint = rate * hours;
  // power is drawn only while extracting — the units pulled ÷ the extraction
  // rate is exactly that time (it stops at power death, despawn or a full hopper)
  const ext = Number(h.extraction_rate);
  const powerUnits = ext > 0 ? (Number(h.power_rate) || 0) * (units / ext) : 0;
  const power = powerUnits * (s.power_cpu || 0);
  return { units, total: maint + power, maint, power, powerUnits, hours, n: 1, fixed: false };
}

// Empty All / Pack All: one resource from several harvesters — sum, then divide
function harvCostAdd(a, b) {
  if (!a) return b ? { ...b } : null;
  if (!b) return a;
  return {
    units: a.units + b.units, total: a.total + b.total, maint: a.maint + b.maint,
    power: a.power + b.power, powerUnits: a.powerUnits + b.powerUnits,
    hours: a.hours + b.hours, n: a.n + b.n, fixed: a.fixed && b.fixed,
  };
}

// a cost per unit for display — small numbers keep a fourth decimal
function harvFmtCpu(v) {
  const n = Number(v) || 0;
  return n.toLocaleString(undefined, { maximumFractionDigits: n > 0 && n < 1 ? 4 : 2 });
}
const harvRoundCpu = (v) => Math.round((Number(v) || 0) * 10000) / 10000; // My CPU keeps 4 decimals

function harvFmtHours(hours) {
  return hours >= 48 ? `${Math.round(hours / 24)} days` : `${Math.max(1, Math.round(hours))} h`;
}

// "maintenance 1,104 cr over 23 h + power 2,600 × 0.4 cr ≈ 0.9 cr each"
function harvCostLine(c, s) {
  if (!c || !(c.units > 0)) return '';
  const each = c.total / c.units;
  if (c.fixed) return `Fixed price — ${harvFmtCpu(each)} cr each (Costs).`;
  const over = c.n > 1 ? `from ${c.n} harvesters` : `over ${harvFmtHours(c.hours)}`;
  const bits = [`maintenance ${fmtNum(Math.round(c.maint))} cr ${over}`];
  if (c.powerUnits > 0) {
    bits.push(s && s.power_cpu > 0
      ? `power ${fmtNum(Math.round(c.powerUnits))} × ${harvFmtCpu(s.power_cpu)} cr`
      : `power ${fmtNum(Math.round(c.powerUnits))} units at 0 cr (set a power price in Costs)`);
  }
  return `${bits.join(' + ')} ≈ <b>${harvFmtCpu(each)} cr each</b>`;
}

function harvEmptyDetail(hop, cost) {
  if (!hop) return 'Emptied hopper';
  const each = cost && cost.units > 0 ? `, ~${harvFmtCpu(cost.total / cost.units)} cr each` : '';
  return `Emptied hopper (~${fmtShort(hop.units)} units${each})`;
}

// My CPU after adding `add` units at `cpu` each: a weighted average with what's
// already in stock. undefined = leave My CPU alone (no cost given)
function harvBlendCpu(oldStock, oldCpu, add, cpu) {
  if (cpu === null || cpu === undefined || !Number.isFinite(cpu)) return undefined;
  const has = oldCpu !== null && oldCpu !== undefined && oldCpu !== '' && Number.isFinite(Number(oldCpu));
  const s = Math.max(0, Number(oldStock) || 0);
  if (!has || s <= 0 || !(add > 0)) return harvRoundCpu(cpu);
  return harvRoundCpu((s * Number(oldCpu) + add * cpu) / (s + add));
}

// the Costs dialog (key-gate): mode + power price or fixed price, saved to the account
async function harvOpenCosts() {
  const s = await harvCostSettings(true);
  const modal = $('#harv-cost-modal');
  const mode = $('#harv-cost-mode');
  const power = $('#harv-cost-power');
  const fixed = $('#harv-cost-fixed');
  mode.value = s.mode;
  power.value = s.power_cpu ? String(s.power_cpu) : '';
  fixed.value = s.fixed_cpu !== null ? String(s.fixed_cpu) : '';
  const sync = () => {
    $('#harv-cost-powerwrap').hidden = mode.value !== 'upkeep';
    $('#harv-cost-fixedwrap').hidden = mode.value !== 'fixed';
  };
  sync();
  modal.hidden = false;
  (mode.value === 'fixed' ? fixed : mode.value === 'upkeep' ? power : mode).focus();
  const readNum = (el) => {
    const raw = el.value.trim();
    if (raw === '') return { ok: true, v: null };
    const n = Number(raw.replace(/,/g, ''));
    return Number.isFinite(n) && n >= 0 ? { ok: true, v: n } : { ok: false };
  };
  const close = () => { modal.hidden = true; cleanup(); };
  async function save() {
    const p = readNum(power), f = readNum(fixed);
    if (!p.ok) { toast(`"${power.value}" isn't a price — use a number like 0.4`, false); return; }
    if (!f.ok) { toast(`"${fixed.value}" isn't a price — use a number like 2 or 4.5`, false); return; }
    if (mode.value === 'fixed' && f.v === null) { toast('Enter the price per harvested unit', false); fixed.focus(); return; }
    const value = { mode: mode.value, power_cpu: p.v || 0, fixed_cpu: f.v };
    let res;
    try { res = await apiFetch('PUT', 'api/prefs.php', { data: { ui: { harvest_cost: value } } }); }
    catch (e) { res = { ok: false, error: String(e) }; }
    if (!res || !res.ok) { toast((res && res.error) || 'Couldn\'t save the harvest cost', false); return; }
    harvState.cost = harvCostNormalize(value);
    close();
    toast(value.mode === 'free' ? 'Harvested stock stays free'
      : value.mode === 'fixed' ? `Harvested units now cost ${harvFmtCpu(value.fixed_cpu)} cr each`
        : 'Harvested units now carry their maintenance and power');
  }
  function onKey(e) {
    if (e.key === 'Escape') close();
    if (e.key === 'Enter' && e.target.tagName !== 'SELECT') save();
  }
  function onBackdrop(e) { if (e.target === modal) close(); }
  function cleanup() {
    modal.removeEventListener('keydown', onKey);
    modal.removeEventListener('click', onBackdrop);
    mode.removeEventListener('change', sync);
    $('#harv-cost-save').removeEventListener('click', save);
    $('#harv-cost-cancel').removeEventListener('click', close);
  }
  modal.addEventListener('keydown', onKey);
  modal.addEventListener('click', onBackdrop);
  mode.addEventListener('change', sync);
  $('#harv-cost-save').addEventListener('click', save);
  $('#harv-cost-cancel').addEventListener('click', close);
}

// "Add to My Stockpile?" with the batch's cost each (prefilled, editable) and
// the My CPU it blends to. Resolves { add, cpu } (cpu null = leave My CPU) or null.
function harvStockpileDialog({ name, units, cost, settings, item }) {
  return new Promise((resolve) => {
    const modal = $('#harv-stk-modal');
    const unitsIn = $('#harv-stk-units');
    const cpuIn = $('#harv-stk-cpu');
    const free = !settings || settings.mode === 'free';
    $('#harv-stk-hint').innerHTML = `Emptied ≈ <b>${fmtNum(Math.floor(units))}</b> units of <b>${escapeHtml(name)}</b> — save them to your stockpile, or cancel to skip.`;
    $('#harv-stk-units-label').textContent = `${name} units`;
    unitsIn.value = String(Math.floor(units));
    $('#harv-stk-cpuwrap').hidden = free;
    cpuIn.value = cost && cost.units > 0 ? String(harvRoundCpu(cost.total / cost.units)) : '';
    const line = free ? '' : (cost ? harvCostLine(cost, settings)
      : 'No cost worked out for this batch — type one, or leave it blank to keep My CPU as it is.');
    $('#harv-stk-breakdown').innerHTML = line;
    $('#harv-stk-breakdown').hidden = !line;
    const blendEl = $('#harv-stk-blend');
    const readCpu = () => {
      const raw = cpuIn.value.trim();
      if (free || raw === '') return null;
      const n = Number(raw.replace(/,/g, ''));
      return Number.isFinite(n) && n >= 0 ? n : NaN;
    };
    const paint = () => {
      const add = Math.round(parseAmount(unitsIn.value));
      const cpu = readCpu();
      if (free || cpu === null || Number.isNaN(cpu) || !(add > 0)) { blendEl.hidden = true; return; }
      const oldCpu = item ? item.my_cpu : null;
      const has = oldCpu !== null && oldCpu !== undefined && oldCpu !== '';
      const next = harvBlendCpu(item ? item.stock : 0, oldCpu, add, cpu);
      blendEl.innerHTML = has && Number(item.stock) > 0
        ? `My CPU ${harvFmtCpu(oldCpu)} → <b>${harvFmtCpu(next)}</b> cr, averaged with the ${fmtNum(item.stock)} you have.`
        : `My CPU becomes <b>${harvFmtCpu(next)}</b> cr.`;
      blendEl.hidden = false;
    };
    paint();
    modal.hidden = false;
    unitsIn.focus();
    unitsIn.select();
    function close(v) {
      modal.hidden = true;
      modal.removeEventListener('keydown', onKey);
      modal.removeEventListener('click', onBackdrop);
      unitsIn.removeEventListener('input', paint);
      cpuIn.removeEventListener('input', paint);
      $('#harv-stk-ok').removeEventListener('click', onOk);
      $('#harv-stk-cancel').removeEventListener('click', onCancel);
      resolve(v);
    }
    function onOk() {
      const add = Math.round(parseAmount(unitsIn.value));
      if (Number.isNaN(add) || add <= 0) { toast(`"${unitsIn.value}" isn't an amount — try 12000 or 12k`, false); return; }
      const cpu = readCpu();
      if (Number.isNaN(cpu)) { toast(`"${cpuIn.value}" isn't a cost — use a number like 0.5`, false); return; }
      close({ add, cpu });
    }
    function onCancel() { close(null); }
    function onKey(e) { if (e.key === 'Escape') onCancel(); if (e.key === 'Enter') onOk(); }
    function onBackdrop(e) { if (e.target === modal) onCancel(); }
    modal.addEventListener('keydown', onKey);
    modal.addEventListener('click', onBackdrop);
    unitsIn.addEventListener('input', paint);
    cpuIn.addEventListener('input', paint);
    $('#harv-stk-ok').addEventListener('click', onOk);
    $('#harv-stk-cancel').addEventListener('click', onCancel);
  });
}

// resource name → site id (exact match) for the stockpile hand-off
async function harvResourceId(name) {
  try {
    const res = await api().search_resources({ search: name, page: 1 });
    const rows = (res.ok && res.data && res.data.results) || [];
    const hit = rows.find((r) => String(r.name).toLowerCase() === String(name).toLowerCase());
    return hit ? hit.id : null;
  } catch (_) { return null; }
}

// "you just pulled ~N units of X — stockpile them?" — create-or-increment
// cost = harvBatchCost (or harvCostAdd'ed) for the batch, or null — it prefills
// the dialog's Cost each, which blends into My CPU (Ideas #89)
async function harvOfferStockpile(name, units, cost = null) {
  if (!name || !(units > 0)) return;
  const settings = await harvCostSettings();
  // look the row up first so the dialog can show the My CPU it blends to
  if (typeof stkState !== 'undefined' && !stkState.items.length) {
    try { await syncStockpile(); } catch (_) { /* lookup below still tries */ }
  }
  const findRow = () => stkState.items.find((i) => String(i.name).toLowerCase() === name.toLowerCase());
  const got = await harvStockpileDialog({ name, units, cost, settings, item: findRow() || null });
  if (!got) return;
  const { add, cpu } = got;
  try {
    let item = findRow();
    if (!item) {
      const rid = await harvResourceId(name);
      if (!rid) { toast(`Couldn't find ${name} on the site — add it to your stockpile manually`, false); return; }
      // shared helper, NOT the raw api: it promotes a wishlisted resource
      // instead of tripping the server's "already in stockpile" 409
      const res = await addToStockpile(rid, name);
      if (!res || !res.ok) return; // it already toasted the reason
      await syncStockpile();
      item = stkState.items.find((i) => String(i.id) === String(rid));
    }
    if (!item) { toast('Stockpile row not found after adding — check My Stockpile', false); return; }
    const newStock = (Number(item.stock) || 0) + add;
    const newCpu = harvBlendCpu(item.stock, item.my_cpu, add, cpu);
    const res = newCpu === undefined
      ? await api().update_stockpile(item.stockpile_id, newStock)
      : await api().update_stockpile(item.stockpile_id, newStock, newCpu);
    if (res.ok) {
      toast(`${name}: stockpile → ${fmtNum(newStock)}${newCpu === undefined ? '' : `, My CPU ${harvFmtCpu(newCpu)} cr`}`);
      syncStockpile();
    } else toast(res.error || 'Stockpile update failed', false);
  } catch (e) { toast(String(e), false); }
}

// bulk rounds: Empty All marks every in-view hopper emptied; Pack All also
// redeeds (removes) them — either way the pulled units get offered per resource
async function harvBulk(packUp) {
  const items = harvFilteredItems();
  if (!items.length) { toast('No harvesters in view', false); return; }
  const totals = {};
  const costs = {}; // per resource, summed over its harvesters
  const settings = await harvCostSettings(true);
  const now = harvNow();
  let done = 0, failed = 0;
  for (const h of items) {
    const hop = harvHopper(h);
    const cost = harvBatchCost(h, hop, settings);
    const res = packUp
      ? await apiFetch('DELETE', 'api/harvesters.php', { data: { id: h.id, was_emptied_at: h.hopper_emptied_at } })
      : await apiFetch('PUT', 'api/harvesters.php', { data: { id: h.id, hopper_emptied_at: now, was_emptied_at: h.hopper_emptied_at } });
    if (!res.ok) { failed += 1; continue; }
    done += 1;
    if (hop && hop.units > 0 && h.resource_name) {
      totals[h.resource_name] = (totals[h.resource_name] || 0) + hop.units;
      costs[h.resource_name] = harvCostAdd(costs[h.resource_name] || null, cost);
    }
    if (!packUp) {
      await apiFetch('POST', 'api/harvesters.php?action=event', { data: {
        harvester_id: h.id, kind: 'hopper',
        detail: harvEmptyDetail(hop, cost),
        amount: hop ? Math.round(hop.units) : null,
      } });
    }
  }
  harvState.events = {};
  toast(`${packUp ? `Packed up ${done} harvester${done === 1 ? '' : 's'}` : `Emptied ${done} hopper${done === 1 ? '' : 's'}`}${
    failed ? `. ${failed} skipped: already changed somewhere else, or the site didn't answer` : ''}`, !failed);
  loadHarvesters();
  for (const [name, units] of Object.entries(totals)) {
    await harvOfferStockpile(name, units, costs[name]); // one ask per distinct resource
  }
}

// "Nickname #2", "#3", … — first free number among the current names
function harvCloneName(base) {
  const stem = String(base || '').replace(/\s*#\d+$/, '').trim() || 'Harvester';
  const names = new Set(harvState.items.map((x) => String(x.name || '').toLowerCase()));
  let n = 2;
  while (names.has(`${stem.toLowerCase()} #${n}`)) n += 1;
  return `${stem} #${n}`;
}

// four elites on one node = add one, clone three times. Copies everything about
// the SETUP (type/character/resource/deed/planet) and the current power/maint
// loads (farms get filled identically) — only the exact coordinates stay blank.
async function harvClone(h) {
  const now = harvNow();
  const power = harvDrain(h.power_amount, h.power_rate, h.power_set_at);
  const maint = harvDrain(h.maint_amount, harvEffMaintRate(h), h.maint_set_at);
  const fields = {
    harvester_type: h.harvester_type,
    name: harvCloneName(h.name || h.harvester_type),
    group_id: h.group_id || null,
    notify_email: Number(h.notify_email) || 0,
    alert_pct: Number(h.alert_pct) || 100,
    character_id: h.character_id || null,
    planet: h.planet || '',
    x: '',
    y: '',
    resource_name: h.resource_name || '',
    concentration: h.concentration ?? '',
    ber: h.ber ?? '',
    hopper_size: h.hopper_size ?? '',
    extraction_rate: h.extraction_rate ?? '',
    maint_rate: h.maint_rate ?? '',
    power_rate: h.power_rate ?? '',
    // clone what's LEFT right now, timestamped fresh — the copy's meters match
    power_amount: power ? Math.max(0, Math.round(power.remaining)) : (h.power_amount ?? ''),
    power_set_at: now,
    maint_amount: maint ? Math.max(0, Math.round(maint.remaining)) : (h.maint_amount ?? ''),
    maint_set_at: now,
  };
  const res = await apiFetch('POST', 'api/harvesters.php', { data: fields });
  if (res.ok) { toast(`Cloned → ${fields.name}`); loadHarvesters(); }
  else toast(res.error || 'Clone failed', false);
}

async function harvDelete(h) {
  const hopper = harvHopper(h); // capture before it's gone
  const cost = harvBatchCost(h, hopper, await harvCostSettings(true));
  const res = await apiFetch('DELETE', 'api/harvesters.php', { data: { id: h.id, was_emptied_at: h.hopper_emptied_at } });
  if (!res.ok) { toast(res.error || 'Delete failed', false); loadHarvesters(); return; }
  toast(`Removed ${h.name || h.harvester_type}`);
  loadHarvesters();
  // reclaiming dumps the hopper into your inventory — offer it to the stockpile
  if (hopper && hopper.units > 0 && h.resource_name) {
    await harvOfferStockpile(h.resource_name, hopper.units, cost);
  }
}

// ---- add/edit form (one modal, create or update) ----

// burn-rate expander: collapsed = trust the type defaults; open to tweak
function harvSetRatesOpen(open) {
  $('#harv-f-ratesrow').hidden = !open;
  const i = $('#harv-f-ratestoggle i');
  if (i) i.className = `fa-solid fa-caret-${open ? 'down' : 'right'}`;
  const sub = $('#harv-f-ratestoggle .settings-sub');
  if (sub) sub.textContent = open ? 'blank = type default' : 'using type defaults — expand to tweak';
}

function harvOpenForm(h = null) {
  const m = $('#harv-modal');
  m.dataset.editing = h ? String(h.id) : '';
  // custom rates on a legacy/unknown type survive an edit round-trip
  harvState.editRates = h ? { maint: h.maint_rate, power: h.power_rate } : null;
  $('#harv-form-title').textContent = h ? `Edit ${h.name || h.harvester_type}` : 'Add Harvester';
  $('#harv-f-type').value = h ? (h.harvester_type || '') : '';
  // despawned-resource helper: offer a one-click swap instead of hand-clearing
  harvState.editOrigRes = h ? (h.resource_name || '') : null;
  const goneNow = h && harvResGone(h);
  $('#harv-f-gone').hidden = !goneNow;
  if (goneNow) $('#harv-f-gone-name').textContent = h.resource_name;
  $('#harv-f-name').value = h ? (h.name || '') : '';
  $('#harv-f-maintrate').value = h && h.maint_rate != null && h.maint_rate !== '' ? Number(h.maint_rate) : '';
  $('#harv-f-powerrate').value = h && h.power_rate != null && h.power_rate !== '' ? Number(h.power_rate) : '';
  // burn rates stay tucked away unless this harvester runs on custom ones
  const td = h ? HARV_TYPE_DEFAULTS[h.harvester_type] : null;
  const custom = h && td && (Number(h.maint_rate) !== td.maint || (!harvIsGenerator(h.harvester_type) && Number(h.power_rate) !== td.power));
  harvSetRatesOpen(!!custom);
  $('#harv-f-group').innerHTML = '<option value="">—</option>' + grpOptionsHtml(harvState.groups);   // subfolders indented
  $('#harv-f-group').value = h && h.group_id ? String(h.group_id) : '';
  $('#harv-f-tags').value = h ? (h.tags || '') : '';
  $('#harv-f-email').checked = !!(h && Number(h.notify_email));
  // hopper alert %: existing harvesters keep theirs; new ones start from the
  // last value you set anywhere (sticky via config harv_alert_pct)
  $('#harv-f-alertpct').value = String(h && Number(h.alert_pct)
    ? Number(h.alert_pct) : (harvState.defaultAlertPct || 90));
  $('#harv-f-planet').value = h ? (h.planet || '') : '';
  $('#harv-f-x').value = h && h.x != null ? h.x : '';
  $('#harv-f-y').value = h && h.y != null ? h.y : '';
  $('#harv-f-resource').value = h ? (h.resource_name || '') : '';
  $('#harv-f-conc').value = h && h.concentration != null ? h.concentration : '';
  $('#harv-f-ber').value = h && h.ber != null ? h.ber : '';
  $('#harv-f-hopper').value = h && h.hopper_size != null ? h.hopper_size : '';
  $('#harv-f-power').value = '';
  $('#harv-f-maint').value = '';
  $('#harv-f-reslist').hidden = true;
  $('#harv-f-resinfo').hidden = true;
  delete $('#harv-f-resource').dataset.code;
  harvState.resFamilyWarn = '';
  harvSetTypeOptions(null); // full list until a resource narrows it
  harvLoadTree(); // warm the class tree for the narrowing (no-op once cached)
  // amounts only make sense on creation ("what did you load it with")
  $('#harv-f-amounts').hidden = !!h;
  // a harvester belongs to a character: one toon → preselected, several → you
  // must pick (empty placeholder blocks the save)
  const only = harvState.chars.length === 1 ? harvState.chars[0] : null;
  const selectedId = h ? String(h.character_id || '') : (only ? String(only.id) : '');
  const charOpts = (harvState.chars.length === 1 ? [] : ['<option value="">Select character…</option>'])
    .concat(harvState.chars.map((c) => `<option value="${c.id}"${selectedId === String(c.id) ? ' selected' : ''}>${escapeHtml(c.name)}</option>`));
  $('#harv-f-char').innerHTML = charOpts.join('');
  harvSyncFormMode();
  m.hidden = false;
  $(h ? '#harv-f-type' : '#harv-f-resource').focus(); // adding starts at the resource
}

// generators don't pull resources — hide what doesn't apply; the hint shows
// what got derived (extraction from BER × conc, burn rates from the type)
function harvSyncFormMode() {
  const type = $('#harv-f-type').value;
  const d = HARV_TYPE_DEFAULTS[type];
  // generators PRODUCE power — no power pool to load, so hide+clear that field
  const gen = harvIsGenerator(type);
  $('#harv-f-powerwrap').hidden = gen;
  $('#harv-f-powerratewrap').hidden = gen; // generators produce power — no drain
  if (gen) { $('#harv-f-power').value = ''; $('#harv-f-powerrate').value = ''; }
  // BER never below 0 (no cap — see berOver); concentration within 0..100 — live clamps
  const berEl = $('#harv-f-ber');
  berEl.placeholder = d ? `max ${d.ber}` : 'e.g. 44';
  // no ceiling: buffs (Harvest Faire) lift BER past the type's max (Danvar) — say so instead
  const berOver = d && berEl.value.trim() !== '' && safeInt(berEl.value) > d.ber ? safeInt(berEl.value) : 0;
  if (berEl.value.trim() !== '' && safeInt(berEl.value) < 0) berEl.value = 0;
  const concEl = $('#harv-f-conc');
  if (concEl.value.trim() !== '') {
    const c = Number(concEl.value);
    if (Number.isFinite(c) && c > 100) concEl.value = 100;
    if (Number.isFinite(c) && c < 0) concEl.value = 0;
  }
  const rate = harvRate($('#harv-f-ber').value.trim(), $('#harv-f-conc').value.trim());
  // the derived strip at the bottom — only exists when it has real numbers
  const bits = [];
  if (harvState.resFamilyWarn) bits.push(`<span class="harv-derived-warn">⚠ ${escapeHtml(harvState.resFamilyWarn)} can't be pulled by a harvester (creature/space resource)</span>`);
  if (rate) bits.push(`pulls <b class="harv-derived-good">≈ ${fmtNum(Math.floor(rate))} units/hr</b> · <b>${fmtNum(Math.floor(rate * 24))}/day</b>`);
  if (berOver) bits.push(`BER ${berOver} is above this type's max (${d.ber}) — buffed, e.g. Harvest Faire`);
  if (d) {
    const selChar = harvState.chars.find((c) => String(c.id) === $('#harv-f-char').value);
    const mm = selChar && Number(selChar.master_merchant);
    const maint = mm ? Math.round(d.maint * HARV_MERCHANT_MULT) : d.maint;
    bits.push(`burns <b>${maint} cr/hr</b> maintenance${mm ? ' <span class="harv-derived-good">(Master Merchant −25%)</span>' : ''}${d.power ? ` · <b>${d.power} power/hr</b>` : ' · <b>no power needed</b>'}`);
  }
  const hintEl = $('#harv-f-ratehint');
  hintEl.innerHTML = bits.join(' — ');
  hintEl.hidden = !bits.length;
  const nick = harvNickText();
  $('#harv-f-name').placeholder = nick || 'e.g. Copper #1';

  // waypoint sharing needs the full spot: resource + conc + planet + x/y —
  // the option doesn't even show until the spot is complete
  const wp = $('#harv-f-waypoint');
  const canShare = !!($('#harv-f-resource').value.trim()
    && safeInt($('#harv-f-conc').value) > 0
    && HARV_PLANET_CODE[$('#harv-f-planet').value.toLowerCase()]
    && $('#harv-f-x').value.trim() !== '' && $('#harv-f-y').value.trim() !== '');
  $('#harv-f-wprow').hidden = !canShare;
  wp.disabled = !canShare;
  if (!canShare) wp.checked = false;
}

async function harvSubmitForm() {
  const m = $('#harv-modal');
  const charId = $('#harv-f-char').value;
  const type = $('#harv-f-type').value.trim();
  const d = HARV_TYPE_DEFAULTS[type] || null;
  const fields = {
    harvester_type: type,
    name: $('#harv-f-name').value.trim() || harvNickText(),
    group_id: $('#harv-f-group').value ? Number($('#harv-f-group').value) : null,
    tags: $('#harv-f-tags').value.trim(),
    notify_email: $('#harv-f-email').checked ? 1 : 0,
    alert_pct: Math.max(1, Math.min(100, safeInt($('#harv-f-alertpct').value) || harvState.defaultAlertPct || 90)),
    character_id: charId || null,
    planet: $('#harv-f-planet').value.trim(),
    x: $('#harv-f-x').value.trim(),
    y: $('#harv-f-y').value.trim(),
    // generators track like harvesters: energy resource + conc + a hopper of it
    resource_name: $('#harv-f-resource').value.trim(),
    concentration: $('#harv-f-conc').value.trim(),
    ber: $('#harv-f-ber').value.trim(),
    hopper_size: $('#harv-f-hopper').value.trim() ? Math.min(500000, Math.round(parseAmount($('#harv-f-hopper').value))) : '',
    // burn rates: typed values win (deeds vary, and defaults have been wrong
    // before — snickerfritz asked for these to be tweakable); blank falls back
    // to the type default, or a legacy custom rate surviving the edit
    maint_rate: $('#harv-f-maintrate').value.trim() !== '' ? Number($('#harv-f-maintrate').value)
      : (d ? d.maint : (harvState.editRates && harvState.editRates.maint != null ? Number(harvState.editRates.maint) : '')),
    power_rate: $('#harv-f-powerrate').value.trim() !== '' ? Number($('#harv-f-powerrate').value)
      : (d ? d.power : (harvState.editRates && harvState.editRates.power != null ? Number(harvState.editRates.power) : '')),
  };
  for (const [sel, label] of [['#harv-f-maintrate', 'Maint rate'], ['#harv-f-powerrate', 'Power rate']]) {
    const v = $(sel).value.trim();
    if (v !== '' && !(Number(v) >= 0)) { toast(`${label} must be a number`, false); return; }
  }
  if (!fields.harvester_type) { toast('Pick a harvester type first', false); return; }
  if (!fields.character_id) { toast('Pick which character this belongs to', false); return; }
  // garbage never saves: conc 1–100, BER positive (≤ cap), hopper a positive amount
  if (fields.concentration !== '' && !(Number(fields.concentration) >= 1 && Number(fields.concentration) <= 100)) {
    toast('Concentration must be 1–100', false); return;
  }
  if (fields.ber !== '' && !(Number(fields.ber) >= 1)) {
    toast('BER must be a positive number', false); return;
  }
  if ($('#harv-f-hopper').value.trim() && !(fields.hopper_size > 0)) {
    toast("Couldn't read hopper size — try 240k or 240000", false); return;
  }
  for (const [sel, label] of [['#harv-f-power', 'Power loaded'], ['#harv-f-maint', 'Maintenance paid']]) {
    const v = $(sel).value.trim();
    if (v && !(Math.round(parseAmount(v)) >= 0)) {
      toast(`${label}: couldn't read "${v}" — try 12000 or 12k`, false); return;
    }
  }
  // units/hr from the site's calculator math — nothing extra to type in
  const rate = harvRate(fields.ber, fields.concentration);
  fields.extraction_rate = rate ? rate.toFixed(2) : '';

  const editing = m.dataset.editing;
  // swapped to a different resource (despawn retarget or otherwise): the new
  // pull starts a fresh fill clock, and the change lands in the event log
  const resSwapped = editing && harvState.editOrigRes !== null
    && fields.resource_name && fields.resource_name !== harvState.editOrigRes;
  if (resSwapped) fields.hopper_emptied_at = harvNow();
  let res;
  if (editing) {
    res = await apiFetch('PUT', 'api/harvesters.php', { data: { id: editing, ...fields } });
    if (res.ok && resSwapped) {
      apiFetch('POST', 'api/harvesters.php?action=event', { data: {   // the shell drops params on POST
        harvester_id: editing, kind: 'note',
        detail: `Resource changed: ${harvState.editOrigRes || '—'} → ${fields.resource_name}`,
      } }).catch(() => {});
    }
  } else {
    if ($('#harv-f-power').value.trim()) fields.power_amount = Math.round(parseAmount($('#harv-f-power').value));
    if ($('#harv-f-maint').value.trim()) fields.maint_amount = Math.round(parseAmount($('#harv-f-maint').value));
    res = await apiFetch('POST', 'api/harvesters.php', { data: fields });
  }
  if (!res.ok) { toast(res.error || 'Save failed', false); return; }
  m.hidden = true;
  harvState.events = {};
  // the alert % you just set becomes the default for future harvesters
  if (fields.alert_pct !== harvState.defaultAlertPct) {
    harvState.defaultAlertPct = fields.alert_pct;
    try { api().set_config('harv_alert_pct', fields.alert_pct); } catch (_) {}
  }
  toast(editing ? 'Harvester updated' : 'Harvester added');

  // optional community waypoint for this spot (checkbox unlocks only when
  // resource + conc + planet + x/y are all present)
  if ($('#harv-f-waypoint').checked) {
    const code = HARV_PLANET_CODE[fields.planet.toLowerCase()];
    const wres = await apiFetch('POST', 'api/waypoints.php', { data: {
      rname: fields.resource_name,
      planet: code,
      x: safeInt(fields.x),
      y: safeInt(fields.y),
      concentration: safeInt(fields.concentration),
      note: 'shared from SWG Tracker Desktop',
    } });
    if (wres.ok) toast(`Waypoint shared: ${fields.resource_name} @ ${fields.concentration}% on ${fields.planet}`);
    else toast(wres.error || 'Waypoint share failed — the harvester itself saved fine', false);
  }
  loadHarvesters();
}

function initHarvesters() {
  setInterval(harvNotifySweep, 30000); // app-wide: fires even off-page
  harvSetTypeOptions(null);
  // no player structures on Mustafar/Kashyyyk — they're not placement options
  $('#harv-f-planet').innerHTML = '<option value="">—</option>'
    + Object.values(PLANET_FULL).filter((p) => p !== 'Mustafar' && p !== 'Kashyyyk')
      .map((p) => `<option value="${escapeHtml(p)}">${escapeHtml(p)}</option>`).join('');

  $('[data-refresh="harvesters"]').addEventListener('click', () => loadHarvesters());
  $('#harv-add').addEventListener('click', () => harvOpenForm());
  $('#harv-charfilter').addEventListener('change', () => {
    harvState.charFilter = $('#harv-charfilter').value;
    renderHarvesters();
  });
  $('#harv-search').addEventListener('input', () => {
    harvState.query = $('#harv-search').value.trim();
    renderHarvesters();
  });
  const more = $('#harv-more-menu');
  $('#harv-more').addEventListener('click', () => { more.hidden = !more.hidden; });
  document.addEventListener('click', (e) => { if (!more.hidden && !e.composedPath().includes(more.parentElement)) more.hidden = true; });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') more.hidden = true; });
  ['#harv-costs', '#harv-newgroup'].forEach((s) => $(s).addEventListener('click', () => { more.hidden = true; }));
  $('#harv-costs').addEventListener('click', () => harvOpenCosts());
  $('#harv-emptyall').addEventListener('click', (e) => {
    if (!confirmArmLabeled(e.currentTarget, 'Empty all in view?')) return;
    $('#harv-more-menu').hidden = true;
    harvBulk(false);
  });
  $('#harv-packall').addEventListener('click', (e) => {
    if (!confirmArmLabeled(e.currentTarget, 'Pack up all in view?')) return;
    $('#harv-more-menu').hidden = true;
    harvBulk(true);
  });
  $('#harv-viewtoggle').addEventListener('click', () => {
    harvState.view = harvState.view === 'grid' ? 'cards' : 'grid';
    harvPaintViewToggle();
    renderHarvesters();
    try { api().set_config('harv_view', harvState.view); } catch (_) { /* view still flips for the session */ }
  });

  // picking a type swaps the deed BER to that type's max (most deeds in the
  // wild are capped crafts — edit down for an off-max one) and reshapes the
  // form (generators pull nothing)
  $('#harv-f-ratestoggle').addEventListener('click', () =>
    harvSetRatesOpen($('#harv-f-ratesrow').hidden));
  $('#harv-f-type').addEventListener('change', () => {
    const d = HARV_TYPE_DEFAULTS[$('#harv-f-type').value];
    if (d && d.ber) $('#harv-f-ber').value = d.ber;
    if (d && d.hopper) $('#harv-f-hopper').value = fmtShort(d.hopper); // typical craft — edit if yours differs
    if (d) {
      $('#harv-f-maintrate').value = d.maint || '';
      $('#harv-f-powerrate').value = d.power || '';
    }
    harvSyncFormMode();
  });
  // concentration and BER are whole numbers only — strip anything non-digit as typed
  ['#harv-f-ber', '#harv-f-conc'].forEach((sel) => $(sel).addEventListener('input', (e) => {
    const clean = e.target.value.replace(/[^\d]/g, '');
    if (clean !== e.target.value) e.target.value = clean;
    harvSyncFormMode();
  }));

  // the waypoint checkbox unlocks as the location fields complete; the char
  // pick re-prices maintenance (Master Merchant discount)
  $('#harv-f-char').addEventListener('change', harvSyncFormMode);
  $('#harv-f-planet').addEventListener('change', harvSyncFormMode);
  // despawn banner: clear the dead resource and drop straight into picking a new one
  $('#harv-f-retarget').addEventListener('click', () => {
    $('#harv-f-resource').value = '';
    $('#harv-f-conc').value = '';
    delete $('#harv-f-resource').dataset.code;
    $('#harv-f-resinfo').hidden = true;
    $('#harv-f-reslist').hidden = true;
    harvSetTypeOptions(null);
    $('#harv-f-gone').hidden = true;
    $('#harv-f-resource').focus();
  });
  ['#harv-f-x', '#harv-f-y'].forEach((sel) => $(sel).addEventListener('input', harvSyncFormMode));

  // leaving a field with garbage in it gets called out immediately, not at save
  $('#harv-f-conc').addEventListener('blur', () => {
    const v = $('#harv-f-conc').value.trim();
    if (v && !(Number(v) >= 1 && Number(v) <= 100)) toast('Concentration must be 1–100', false);
  });
  $('#harv-f-ber').addEventListener('blur', () => {
    const v = $('#harv-f-ber').value.trim();
    if (v && !(Number(v) >= 1)) toast('BER must be a positive number', false);
  });
  $('#harv-f-hopper').addEventListener('blur', () => {
    const v = $('#harv-f-hopper').value.trim();
    if (!v) return;
    const n = Math.round(parseAmount(v));
    if (!(n > 0)) { toast("Couldn't read hopper size — try 240k or 240000", false); return; }
    if (n > 500000) { $('#harv-f-hopper').value = '500k'; toast('No hopper goes above 500k — clamped', false); }
  });

  // resource finder — typeahead over active spawns (live API, mirror fallback);
  // an empty field shows the hottest current spawns instead of nothing
  let harvResTimer = null;
  // no player structures on Mustafar/Kashyyyk — a resource spawning ONLY there
  // can't be harvested, so the finder hides it (unknown planet data stays in);
  // creature drops (meat/hide/bone…), space, and energy classes never qualify
  const HARV_PLANET_KEYS = ['planet_corellia', 'planet_dantooine', 'planet_dathomir', 'planet_endor',
    'planet_lok', 'planet_naboo', 'planet_rori', 'planet_talus', 'planet_tatooine', 'planet_yavin4'];
  const harvHarvestable = (r) => {
    if (safeInt(r.source) === 9) return false; // recycled canonicals come from a recycler, not the ground
    if (harvFamilyFor(r.type_code) === '') return false; // known non-harvestable class
    return HARV_PLANET_KEYS.some((p) => safeInt(r[p]) === 1)
      || !(safeInt(r.planet_mustafar) === 1 || safeInt(r.planet_kashyyyk) === 1);
  };
  const harvResRow = (r) => {
    const score = r.score != null ? safeInt(r.score) : (r.value_rating != null ? safeInt(r.value_rating) : null);
    // planet-specific resource (Corellian Wheat…) → the pick pre-fills Planet
    const spawns = Object.keys(PLANET_FULL).filter((k) => safeInt(r[k]) === 1);
    const only = spawns.length === 1 ? PLANET_FULL[spawns[0]] : '';
    return `<div class="harv-res-opt" data-pick="${escapeHtml(r.name)}" data-code="${escapeHtml(r.type_code || '')}" data-planet="${escapeHtml(only)}" data-type="${escapeHtml(r.type_name || '')}">
      <b>${escapeHtml(r.name)}</b> <span class="harv-res-type">${escapeHtml(r.type_name || '')}</span>
      ${score != null ? `<span class="harv-res-score ${qualityClass(score)}">${score}</span>` : ''}</div>`;
  };
  async function harvShowHotList() {
    const list = $('#harv-f-reslist');
    if (!harvState.hotList) {
      try {
        const res = await api().search_resources({ search: '', status: 'active', sort: 'value_rating', order: 'DESC', page: 1 });
        harvState.hotList = (res.ok && res.data && res.data.results) || [];
      } catch (_) { harvState.hotList = []; }
    }
    if ($('#harv-f-resource').value.trim().length >= 2) return; // they typed meanwhile
    // filter at render time — the class tree may have loaded after the cache.
    // A chosen Type narrows further: solar gens see solar energy, gas rigs gas...
    const acc = harvTypeAccepts($('#harv-f-type').value);
    const hot = harvState.hotList.filter(harvHarvestable).filter((r) => !acc || acc(r)).slice(0, 8);
    if (!hot.length) { list.hidden = true; return; }
    list.innerHTML = '<div class="harv-res-head">Hottest current spawns</div>'
      + hot.map(harvResRow).join('');
    list.hidden = false;
  }
  $('#harv-f-resource').addEventListener('focus', harvShowHotList);
  $('#harv-f-resource').addEventListener('input', () => {
    clearTimeout(harvResTimer);
    // typing invalidates a previous pick — the full type list comes back
    if ($('#harv-f-resource').dataset.code) {
      delete $('#harv-f-resource').dataset.code;
      harvApplyResourceFamily();
    }
    $('#harv-f-resinfo').hidden = true;
    const q = $('#harv-f-resource').value.trim();
    const list = $('#harv-f-reslist');
    if (q.length < 2) { harvShowHotList(); return; }
    harvResTimer = setTimeout(async () => {
      let rows = [];
      const acc = harvTypeAccepts($('#harv-f-type').value);
      try {
        const res = await api().search_resources({ search: q, status: 'active', page: 1 });
        rows = ((res.ok && res.data && res.data.results) || [])
          .filter(harvHarvestable).filter((r) => !acc || acc(r)).slice(0, 8);
      } catch (_) { /* finder just stays quiet */ }
      if ($('#harv-f-resource').value.trim() !== q) return; // stale response
      list.innerHTML = rows.length
        ? rows.map(harvResRow).join('')
        : `<div class="harv-res-opt harv-res-none">No active resource matches${acc ? ` this ${escapeHtml(harvShortType($('#harv-f-type').value))} can pull` : ''}</div>`;
      list.hidden = false;
    }, 250);
  });
  // mousedown beats the input's blur; blur closes the list a beat later
  $('#harv-f-reslist').addEventListener('mousedown', (e) => {
    const opt = e.target.closest('[data-pick]');
    if (!opt) return;
    $('#harv-f-resource').value = opt.dataset.pick;
    $('#harv-f-resource').dataset.code = opt.dataset.code || '';
    $('#harv-f-reslist').hidden = true;
    if (opt.dataset.planet) $('#harv-f-planet').value = opt.dataset.planet; // one-planet resource decides it
    harvApplyResourceFamily(); // tubers → Flora Farms only, etc.
    // the picked resource's class rides in the box, right-aligned
    const info = $('#harv-f-resinfo');
    info.textContent = opt.dataset.type ? `— ${opt.dataset.type}` : '';
    info.hidden = !info.textContent;
  });
  $('#harv-f-resource').addEventListener('blur', () => {
    setTimeout(() => { $('#harv-f-reslist').hidden = true; }, 150);
  });

  $('#harv-cancel').addEventListener('click', () => { $('#harv-modal').hidden = true; });
  $('#harv-save').addEventListener('click', () => harvSubmitForm());
  bindBackdropClose($('#harv-modal'), () => { $('#harv-modal').hidden = true; });

  $('#harv-suggest').addEventListener('click', (e) => {
    const add = e.target.closest('[data-sugadd]');
    const dis = e.target.closest('[data-sugdismiss]');
    const mid = (add || dis)?.dataset[add ? 'sugadd' : 'sugdismiss'];
    if (!mid) return;
    const s = harvState.suggestions.find((x) => x.mail_id === mid);
    harvState.dismissed.add(mid);
    api().set_config('harv_dismissed_mails', [...harvState.dismissed]);
    harvState.suggestions = harvState.suggestions.filter((x) => x.mail_id !== mid);
    renderHarvSuggestions();
    if (add && s) {
      harvOpenForm();
      $('#harv-f-type').value = s.type;
      $('#harv-f-type').dispatchEvent(new Event('change')); // pull in the type defaults
      const c = harvState.chars.find((x) => x.name.toLowerCase() === (s.character || '').toLowerCase());
      if (c) $('#harv-f-char').value = String(c.id);
    }
  });

  // New Group (top level) or a header's New subgroup (#65) — the shared nesting kit
  const harvNewGroup = (parentKey) => grpNewFolder({ kind: 'harvester', groups: harvState.groups,
    collapsed: harvState.grpCollapsed, parentKey, listSel: '#harv-list', render: renderHarvesters });
  $('#harv-newgroup').addEventListener('click', () => harvNewGroup());

  // drag a card (or a grid row) into another section — body or header — to file it
  $('#harv-list').addEventListener('dragstart', (e) => {
    if (e.target.closest('.harv-sel-cell')) { e.preventDefault(); return; } // checkbox stays clickable
    const el = e.target.closest('.harv-card, tr[data-hid]');
    if (!el) return;
    el.classList.add('harv-dragging');
    const hid = el.dataset.hid;
    if (hid && harvState.checked.has(String(hid)) && harvState.checked.size > 1) {
      const ghost = document.createElement('div');
      ghost.className = 'stk-drag-ghost';
      ghost.textContent = `${harvState.checked.size} harvesters`;
      document.body.appendChild(ghost);
      e.dataTransfer.setDragImage(ghost, -12, -8);
      setTimeout(() => ghost.remove(), 0);
    }
  });
  $('#harv-list').addEventListener('dragover', (e) => {
    const dragging = document.querySelector('.harv-dragging');
    if (!dragging) return;
    e.preventDefault();
    const hd = e.target.closest('[data-grpkey]');
    if (hd && hd.tagName === 'TR') {  // grid view header row → land right under it
      hd.parentNode.insertBefore(dragging, hd.nextSibling);
      return;
    }
    if (dragging.tagName === 'TR') {  // grid view: slot between rows
      const over = e.target.closest('tr[data-hid]');
      if (over && over !== dragging) {
        const rect = over.getBoundingClientRect();
        over.parentNode.insertBefore(dragging, e.clientY < rect.top + rect.height / 2 ? over : over.nextSibling);
      }
      return;
    }
    const cont = hd
      ? document.querySelector(`#harv-list [data-hgroup="${hd.dataset.grpkey}"]`)
      : e.target.closest('[data-hgroup]');
    if (cont && dragging.parentNode !== cont) cont.appendChild(dragging);
  });
  $('#harv-list').addEventListener('dragend', async () => {
    const dragging = document.querySelector('.harv-dragging');
    if (!dragging) return;
    dragging.classList.remove('harv-dragging');
    const h = harvState.items.find((x) => String(x.id) === dragging.dataset.hid);
    const cont = dragging.closest('[data-hgroup]');
    let key = cont ? cont.dataset.hgroup : null;
    if (!key && dragging.tagName === 'TR') {  // grid view: section = nearest header above
      let p = dragging.previousElementSibling;
      while (p && !p.hasAttribute('data-grpkey')) p = p.previousElementSibling;
      key = p ? p.dataset.grpkey : 'un';
    }
    if (h && key) {
      const gid = key === 'un' ? null : safeInt(key);
      // the dragged harvester being checked pulls the whole checked set with it
      const ids = harvState.checked.has(String(h.id)) && harvState.checked.size > 1
        ? [...harvState.checked] : [String(h.id)];
      const movers = harvState.items.filter((x) =>
        ids.includes(String(x.id)) && (x.group_id || null) !== gid);
      movers.forEach((x) => { x.group_id = gid; }); // optimistic
      const results = await Promise.all(movers.map((x) =>
        apiFetch('PUT', 'api/harvesters.php', { data: { id: x.id, group_id: gid } })
          .catch((err) => ({ ok: false, error: String(err) }))));
      const failed = results.filter((r) => !r.ok).length;
      if (failed) toast(`${failed} harvester${failed > 1 ? 's' : ''} could not move`, false);
      else if (movers.length > 1) toast(`Filed ${movers.length} harvesters`);
    }
    renderHarvesters();
  });

  // tag chips filter the list
  $('#harv-tagbar').addEventListener('click', (e) => {
    const t = e.target.closest('[data-harvtag]');
    if (!t) return;
    harvState.tagFilter = harvState.tagFilter === t.dataset.harvtag ? null : t.dataset.harvtag;
    renderHarvesters();
  });

  // grid-view selection: checkboxes + select-all + shift ranges + group-select;
  // the bar bulk-adds tags (merge, never replace)
  $('#harv-list').addEventListener('click', (e) => {
    const cb = e.target.closest('.harv-sel');
    if (!cb) return;
    const hid = cb.dataset.selid;
    if (e.shiftKey && harvState.lastSel && harvState.lastSel !== hid) {
      const vis = [...document.querySelectorAll('#harv-list .harv-sel')].map((x) => x.dataset.selid);
      const a = vis.indexOf(harvState.lastSel), b = vis.indexOf(hid);
      if (a >= 0 && b >= 0) {
        const on = cb.checked;
        vis.slice(Math.min(a, b), Math.max(a, b) + 1)
          .forEach((id) => { if (on) harvState.checked.add(id); else harvState.checked.delete(id); });
        renderHarvesters();
        harvState.lastSel = hid;
        return;
      }
    }
    if (cb.checked) harvState.checked.add(hid);
    else harvState.checked.delete(hid);
    harvState.lastSel = hid;
    harvSyncSel();
  });
  $('#harv-list').addEventListener('change', (e) => {
    if (e.target.closest('#harv-selall')) {
      const vis = [...document.querySelectorAll('#harv-list .harv-sel')].map((x) => x.dataset.selid);
      if (e.target.checked) vis.forEach((id) => harvState.checked.add(id));
      else vis.forEach((id) => harvState.checked.delete(id));
      renderHarvesters();
      return;
    }
    const gs = e.target.closest('[data-grpselect]');
    if (!gs) return;
    const inFolder = grpMemberTest(harvState.groups, gs.dataset.grpselect);   // subfolders' too
    harvState.items.filter((h) => inFolder(h.group_id))
      .forEach((h) => {
        if (gs.checked) harvState.checked.add(String(h.id));
        else harvState.checked.delete(String(h.id));
      });
    renderHarvesters();
  });
  $('#harv-bulk-apply').addEventListener('click', async () => {
    const addTags = $('#harv-bulk-tags').value.trim();
    if (!addTags || !harvState.checked.size) return;
    const rows = harvState.items.filter((h) => harvState.checked.has(String(h.id)));
    const results = await Promise.all(rows.map((h) => {
      h.tags = mergeTags(h.tags, addTags);
      return apiFetch('PUT', 'api/harvesters.php', { data: { id: h.id, tags: h.tags } })
        .catch((err) => ({ ok: false, error: String(err) }));
    }));
    const failed = results.filter((r) => !r.ok).length;
    if (failed) { toast(`${failed} tag update${failed > 1 ? 's' : ''} failed — site update pending?`, false); return; }
    toast(`Tagged ${rows.length} harvester${rows.length === 1 ? '' : 's'}`);
    harvState.checked.clear();
    $('#harv-bulk-tags').value = '';
    renderHarvesters();
  });
  $('#harv-bulk-tags').addEventListener('keydown', (e) => { if (e.key === 'Enter') $('#harv-bulk-apply').click(); });

  // waypoint lines for the selection — only harvesters with a spot entered
  const harvSelWp = () => {
    const sel = harvState.items.filter((h) => harvState.checked.has(String(h.id)));
    return { lines: sel.map(harvWpCmd).filter(Boolean), total: sel.length };
  };
  $('#harv-bulk-wp').addEventListener('click', () => {
    const { lines, total } = harvSelWp();
    if (!lines.length) { toast('No coordinates on the selected harvesters — edit them to add planet + x/y', false); return; }
    const skipped = total - lines.length;
    copyTextToClipboard(lines.join('\n') + '\n',
      `Copied ${lines.length} waypoint${lines.length === 1 ? '' : 's'}${skipped ? ` (${skipped} without coordinates skipped)` : ''}`);
  });
  $('#harv-bulk-wpnote').addEventListener('click', async () => {
    const { lines, total } = harvSelWp();
    if (!lines.length) { toast('No coordinates on the selected harvesters — edit them to add planet + x/y', false); return; }
    const r = await notesAddFromText('Harvester waypoints', lines.join('\n') + '\n');
    showPage('notes');
    const skipped = total - lines.length;
    toast((r.merged
      ? (r.added ? `Added ${r.added} new waypoint${r.added === 1 ? '' : 's'} to the note` : 'Already in the note — nothing new to add')
      : `Saved ${lines.length} waypoint${lines.length === 1 ? '' : 's'} as a note`)
      + (skipped ? ` (${skipped} without coordinates skipped)` : ''));
  });
  $('#harv-sel-clear').addEventListener('click', () => {
    harvState.checked.clear();
    renderHarvesters();
  });

  // folder headers: the shared gold-standard wiring (collapse anywhere,
  // rename, delete, drag-to-reorder)
  grpWireGroups('#harv-list', {
    groups: () => harvState.groups,
    collapsed: () => harvState.grpCollapsed,
    render: renderHarvesters,
    onDelete: async (key) => {
      const gid = safeInt(key);
      const res = await grpApi({ action: 'remove', id: gid });
      if (res.ok) {   // its harvesters and subfolders move up to the folder above
        harvState.groups = grpDropFolder(harvState.groups, gid, harvState.items);
        renderHarvesters();
      }
    },
    onSubgroup: (key) => harvNewGroup(key),
    onNest: (key, parentKey) => grpNestMove(harvState.groups, harvState.grpCollapsed, key, parentKey),
  });

  // hover preview on the clickable power/maint bars: a pulsing ghost fill
  // tracks the cursor with the would-be amount floating above it, so you see
  // exactly what a click sets before committing
  const harvClearBarPreview = () => {
    document.querySelectorAll('.harv-meter-preview').forEach((x) => x.remove());
    document.querySelectorAll('.harv-meter-tipfloat').forEach((x) => x.remove());
  };
  $('#harv-list').addEventListener('pointermove', (e) => {
    const bar = e.target.closest('.harv-meter[data-hbar]');
    if (!bar) { harvClearBarPreview(); return; }
    const h = harvState.items.find((x) => String(x.id) === String(bar.dataset.hid));
    const power = bar.dataset.hbar === 'power';
    const loaded = h ? Number(power ? h.power_amount : h.maint_amount) || 0 : 0;
    if (!loaded) { harvClearBarPreview(); return; }
    const row = bar.closest('.harv-meter-row');
    // one preview at a time — hovering a new bar drops the old one's
    if (!bar.querySelector('.harv-meter-preview')) harvClearBarPreview();
    let prev = bar.querySelector('.harv-meter-preview');
    if (!prev) { prev = document.createElement('span'); prev.className = 'harv-meter-preview'; bar.appendChild(prev); }
    let tip = row.querySelector('.harv-meter-tipfloat');
    if (!tip) { tip = document.createElement('span'); tip.className = 'harv-meter-tipfloat'; row.appendChild(tip); }
    const r = bar.getBoundingClientRect();
    const frac = Math.min(1, Math.max(0, (e.clientX - r.left) / r.width));
    prev.style.width = `${(frac * 100).toFixed(1)}%`;
    tip.textContent = `click: set to ${fmtShort(Math.round(loaded * frac))}${power ? '' : ' cr'}`;
    const rowRect = row.getBoundingClientRect();
    tip.style.left = `${Math.min(rowRect.width - 70, Math.max(60, e.clientX - rowRect.left))}px`;
  });
  $('#harv-list').addEventListener('pointerleave', harvClearBarPreview);

  $('#harv-summary').addEventListener('click', (e) => {
    const resLink = e.target.closest('.harv-reslink');
    if (resLink) { openResourcePage(resLink.dataset.res); return; }
    if (!e.target.closest('[data-harvsum]')) return;
    let open = true;
    try { open = localStorage.getItem('harv_summary_open') !== '0'; localStorage.setItem('harv_summary_open', open ? '0' : '1'); } catch (_) {}
    renderHarvSummary(harvFilteredItems());
  });
  $('#harv-list').addEventListener('click', async (e) => {
    if (e.target.closest('.grp-hd')) return; // folder headers belong to the shared wiring
    const resLink = e.target.closest('.harv-reslink');
    if (resLink) { openResourcePage(resLink.dataset.res); return; }
    const bar = e.target.closest('.harv-meter[data-hbar]');
    if (bar) { harvBarClick(bar, e.clientX); return; }
    const rn = e.target.closest('[data-hrename]');
    if (rn && !rn.querySelector('input')) { harvRenameInline(rn); return; }
    const btn = e.target.closest('[data-hact]');
    if (!btn) return;
    const h = harvState.items.find((x) => String(x.id) === String(btn.dataset.hid));
    if (!h) return;
    const act = btn.dataset.hact;
    if (act === 'wp') {
      const cmd = harvWpCmd(h);
      if (cmd) copyTextToClipboard(cmd, `Copied — paste in game: ${cmd}`);
      return;
    }
    if (act === 'log') { harvExpandLog(h.id); return; }
    if (act === 'clone') { harvClone(h); return; }
    if (act === 'edit') { harvOpenForm(h); return; }
    if (act === 'power') { harvSetPool(h, 'power'); return; }
    if (act === 'maint') { harvSetPool(h, 'maint'); return; }
    if (act === 'refill') { harvRefill(h); return; }
    if (act === 'sethopper') { harvSetPool(h, 'hopper'); return; }
    if (act === 'hopper') { harvEmptyHopper(h); return; }
    if (act === 'del') {
      if (confirmArm(btn, 'Click again to remove this harvester')) harvDelete(h);
    }
  });
}
