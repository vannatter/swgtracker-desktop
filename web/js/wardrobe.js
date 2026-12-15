/* Wardrobe — dress a character in SWG clothing and armor. A port of the website's
   wardrobe.php (js/page-wardrobe.js there): the same paper-doll layout, item lists,
   armor sets and colours. The 3D viewer and the item models come from swgtracker.com;
   the viewer module is imported as <swg-wardrobe> because <swg-creature> is already the
   Beasts / Schematics viewer here. Saved sets: api/wardrobe_sets.php. */

let wrBooted = false;
let wrFit = null;
const wrOnPage = () => !!document.getElementById('page-wardrobe')?.classList.contains('active');

// The site's plain viewer first (Schematics/Beasts share it), so the wardrobe base's
// fallback define finds <swg-creature> taken and leaves it alone; then the wardrobe viewer.
async function wrEnsureViewer() {
  if (customElements.get('swg-wardrobe')) return true;
  try {
    schEnsureModelLib();
    await Promise.race([customElements.whenDefined('swg-creature'), new Promise((_, no) => setTimeout(() => no(new Error('viewer timeout')), 20000))]);
    const day = new Date().toISOString().slice(0, 10).replace(/-/g, '');   // re-checked daily
    await import(`https://swgtracker.com/js/swg-creature-wardrobe.js?as=swg-wardrobe&v=${day}`);
    await customElements.whenDefined('swg-wardrobe');
    return true;
  } catch (e) {
    try { api().log_js('error', 'wardrobe viewer failed to load: ' + (e && e.message)); } catch (_) { /* no bridge */ }
    return false;
  }
}

function loadWardrobe() {
  if (wrBooted) { if (wrFit) setTimeout(wrFit, 0); return; }
  wrBooted = true;
  wrInit();
}

async function wrInit() {
	const viewport = document.getElementById('wr-viewport');
	const panel = document.getElementById('wr-stage');
	const SITE = 'https://swgtracker.com';
	// the export's mtime (wardrobe.json's Last-Modified) — the same token the website uses,
	// so the ~800MB of GLBs stay cached between exports
	let CB = '';
	const bust = u => { if (!u) return u; if (/^https?:/.test(u)) return u; const a = u.startsWith('/') ? u : '/' + u;
	                    return SITE + a + (a.includes('?') ? '&' : '?') + 'v=' + CB; };

	let wardrobe = null;
	try {
		const r = await fetch(SITE + '/wardrobe/wardrobe.json', { cache: 'no-cache' });
		if (r.ok) { const lm = Date.parse(r.headers.get('Last-Modified') || ''); CB = lm ? String(Math.floor(lm / 1000)) : ''; wardrobe = await r.json(); }
	} catch (e) { wardrobe = null; }
	if (!wardrobe || !(await wrEnsureViewer())) {
		document.getElementById('wrBar').innerHTML = '<div class="grid-empty">The wardrobe isn\'t available right now — check your connection and try again.</div>';
		wrBooted = false;
		return;
	}

	// (the website dresses its Image Designer look here; the app has no designer yet)
	let look = null;

	// Pick the body: the saved character's species+sex if we baked a wardrobe body for
	// it, else fall back to the first available body.
	const bodyKeys = Object.keys(wardrobe.bodies);
	let species = look && look.species || 'hum';
	let sex = look && look.sex || 'm';
	if (!wardrobe.bodies[`${species}_${sex}`]) { const k = bodyKeys[0].split('_'); species = k[0]; sex = k[1]; }

	let el = null;
	const worn = {};   // slot -> item name (so the dropdowns reflect what's on)
	// slot -> { regionIndex: [r,g,b] }. Kept separate from `worn` because recolor picks
	// arrive later than the item does — only once the viewer fires swg-wearable for it.
	let wornColors = {};
	let pendingWorn = null;   // outfit to re-apply once the next body finishes loading
	const randomColor = new Set();

	/* Fit the stage to the window so the page never scrolls. */
	const stageEl = panel;
	function fitStage() {
		if (!wrOnPage()) return;
		const top = stageEl.getBoundingClientRect().top;
		stageEl.style.height = Math.max(420, Math.floor(window.innerHeight - top - 16)) + 'px';
	}
	window.addEventListener('resize', fitStage);
	wrFit = fitStage;

	// Take everything off — clothing AND armor. Used by Remove all, Random and wearSet,
	// which each previously rolled their own loop (Random's forgot the armor slots).
	function undressAll() {
		for (const slot of [...wardrobe.slots, ...(wardrobe.armorSlots || [])]) {
			worn[slot] = ''; el.setWearable(slot, '');
		}
		wornColors = {};
		loading.clear();
	}

	/* Outfit save + share — same shape as designer.php's look sharing: base64url JSON in
	   the hash, and localStorage for "leave and come back". We store item NAMES, not
	   model_urls, so a saved outfit survives the models being re-exported to new paths. */
	const WR_SAVE_KEY = 'swg-wardrobe-state';
	const encodeFit = s => btoa(JSON.stringify(s)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
	const decodeFit = c => { try { return JSON.parse(atob(c.replace(/-/g, '+').replace(/_/g, '/'))); } catch (e) { return null; } };
	// drop the empty slots so a share link stays short
	const outfit = () => {
		const w = {}, c = {};
		for (const k in worn) if (worn[k]) {
			w[k] = worn[k];
			if (wornColors[k] && Object.keys(wornColors[k]).length) c[k] = wornColors[k];
		}
		return { species, sex, worn: w, colors: c };
	};
	const saveOutfit = () => { try { localStorage.setItem(WR_SAVE_KEY, JSON.stringify(outfit())); } catch (e) {} };
	const shareURL = () => SITE + '/wardrobe.php#w=' + encodeFit(outfit());

	/* Saved sets (api/wardrobe_sets.php, signed in with the app's key). Sets can be filed
	   under one of your characters. */
	let ME = true;            // false once the site says the sets aren't available to us
	let MY_CHARACTERS = [];
	let mySets = [];
	const setsApi = async (method, body) => {
		const res = await apiFetch(method, 'api/wardrobe_sets.php', body ? { data: body } : {});
		if (!res || !res.ok) throw new Error((res && res.error) || 'Request failed');
		return res.data || {};
	};
	const _appToast = window.toast;
	const toast = (text, type = 'success') => _appToast(text, type !== 'error');
	// character names are user-authored and go into option markup
	const escapeHtml = s => String(s).replace(/[&<>"']/g, c =>
		({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
	async function loadSets() {
		try { mySets = (await setsApi('GET')).sets || []; ME = true; } catch (e) { mySets = []; ME = false; }
		try {
			const r = await apiFetch('GET', 'api/characters.php');
			MY_CHARACTERS = ((r.ok && r.data && r.data.characters) || []).map(c => ({ id: Number(c.id), name: c.name }));
		} catch (e) { MY_CHARACTERS = []; }
	}

	// Look an item up by its manifest name (clothing or armor) for the current sex.
	function findItem(name) {
		const all = (wardrobe.items[sex] || []).concat((wardrobe.armor && wardrobe.armor[sex]) || []);
		return all.find(i => i.name === name) || null;
	}

	// Re-dress the body from a {slot: itemName} map. Silently skips anything the current
	// species/sex has no variant of, so a shared Wookiee outfit degrades rather than breaks.
	function applyWorn(map) {
		for (const [slot, name] of Object.entries(map || {})) {
			const it = findItem(name);
			if (!it) continue;
			worn[slot] = name;
			loading.add(slot);
			el.setWearable(slot, bust(it.model_url));
		}
	}

	// Reproduce the Image-Designer character on the (zone-split) wardrobe body: same
	// morph/skin/eye/hair/overlay API, so the saved look renders identically.
	function applyLook() {
		if (!el || !look) return;
		const isPat = s => /pattern|spot/i.test(s.palette || '') || /pattern|spot/i.test(s.name || '');
		for (const [name, v] of Object.entries(look.morphs || {})) el.setMorph(name, v);
		if (look.weight) { el.setMorph('fat', Math.max(0, look.weight)); el.setMorph('skinny', Math.max(0, -look.weight)); }
		if (look.skin) { el.colorSlots.filter(s => /skin/i.test(s.palette) && !/leccu/i.test(s.palette) && !isPat(s))
		                   .forEach(s => el.recolorSlot(s.index, look.skin)); el.setFaceSkin(look.skin); }
		if (look.patternColor) el.colorSlots.filter(s => /leccu/i.test(s.palette)).forEach(s => el.recolorSlot(s.index, look.patternColor));
		if (look.eye) el.colorSlots.filter(s => /eye/i.test(s.palette)).forEach(s => el.recolorSlot(s.index, look.eye));
		if (look.bakedHairColor) el.colorSlots.filter(s => /hair/i.test(s.palette)).forEach(s => el.recolorSlot(s.index, look.bakedHairColor));
		if (look.spotColor) el.colorSlots.filter(isPat).forEach(s => el.recolorSlot(s.index, look.spotColor));
		// Hair + facial overlays are meshes/textures built for the SAVED character's
		// species and head shape (a human hairstyle floats/clips on a Sullustan), so only
		// carry them over when previewing that same species.
		const sameSp = species === (look.species || 'hum');
		el.setHair(sameSp && look.hair ? bust(look.hair) : '');
		if (sameSp && look.hairColor) el.setHairColor(look.hairColor);
		el.setFaceOverlay('beard', sameSp && look.beard ? bust(look.beard) : '', look.beardColor);
		el.setFaceOverlay('tattoo', sameSp && look.tattoo ? bust(look.tattoo) : '', look.tattooColor);
		el.setFaceOverlay('freckle', sameSp && look.freckle ? bust(look.freckle) : '', null);
		el.setFaceOverlay('eyebrow', sameSp && look.eyebrow ? bust(look.eyebrow) : '', look.eyebrowColor);
		el.setFaceOverlay('eyeshadow', sameSp && look.eyeshadow ? bust(look.eyeshadow) : '', look.eyeshadowColor);
		el.setFaceOverlay('lips', sameSp && look.lips ? bust(look.lips) : '', look.lipsColor);
	}

	function mount() {
		if (el) el.remove();
		// Claimed here, not in the load handler: a fast species switch could otherwise
		// re-dress the wrong body.
		const restore = pendingWorn; pendingWorn = null;
		Object.keys(worn).forEach(k => delete worn[k]);
		el = document.createElement('swg-wardrobe');
		el.setAttribute('no-picker', '');
		el.setAttribute('src', bust(`/wardrobe/${species}_${sex}.glb`));
		el.addEventListener('swg-load', () => {
			applyLook();
			if (restore) { applyWorn(restore); buildPanel(); }
			saveOutfit();
		});
		// Fired once a worn item's recolor regions are known — the only point at which a
		// saved colour can be re-applied, so restore rides this rather than setWearable.
		el.addEventListener('swg-wearable', (ev) => {
			const { slot, slots } = ev.detail;
			if (randomColor.has(slot)) {
				randomColor.delete(slot);
				const pick = a => a[Math.floor(Math.random() * a.length)];
				wornColors[slot] = {};
				for (const s of slots || []) if (s.colors && s.colors.length) wornColors[slot][s.index] = pick(s.colors);
				saveOutfit();
			}
			const saved = wornColors[slot];
			if (saved) for (const [idx, rgb] of Object.entries(saved)) el.recolorWearableSlot(slot, Number(idx), rgb);
			loading.delete(slot);
			refresh();
			buildColorRow(slot, slots);   // only lands when that slot's list is open
			if (popView && popView.kind === 'armorcolors' && slot.startsWith('a_')) buildPop();
		});
		el.addEventListener('swg-wearable-error', (ev) => {
			const { slot } = ev.detail;
			loading.delete(slot);
			worn[slot] = '';
			saveOutfit();
			refresh();
			toast(`That ${slotName(slot).toLowerCase()} didn't load — try again, or pick another`, 'error');
		});
		viewport.appendChild(el);
		buildPanel();
	}

	// Isolated-skeleton races (Ithorian) can't wear the generic all_b clothing, so show
	// ONLY their own items. Everyone else: generic items + their species-fit variants.
	const ISOLATED = new Set(wardrobe.isolatedSpecies || []);
	const speciesMatch = it => ISOLATED.has(species) ? it.species === species
	                                                 : (!it.species || it.species === species);
	// Armor-restricted races (Ithorian) only ever show their OWN armor, never the
	// generic sets (armor is rigid/body-fitted and they're armor-restricted in SWG).
	const ARMOR_ISOLATED = new Set(wardrobe.armorIsolatedSpecies || []);
	const armorMatch = it => ARMOR_ISOLATED.has(species) ? it.species === species : speciesMatch(it);

	// dedupe by style key, PREFERRING the species-fit variant over the human default
	// (e.g. a Wookiee gets the Wookiee-cut Jedi robe, not the loose human one)
	function dedupeByBase(all) {
		const byBase = {};
		for (const it of all) {
			const k = it.base || it.name;
			if (!byBase[k] || (it.species && !byBase[k].species)) byBase[k] = it;
		}
		return Object.values(byBase);
	}
	function itemsForSlot(slot) {
		return dedupeByBase((wardrobe.items[sex] || []).filter(it => it.slot === slot && speciesMatch(it)))
			.sort((a, b) => (a.label || '').localeCompare(b.label || ''));
	}
	function armorList() {
		return dedupeByBase(((wardrobe.armor && wardrobe.armor[sex]) || []).filter(armorMatch));
	}

	const SLOT_LABEL = {
		shirt: 'Shirt', jacket: 'Jacket', legs: 'Pants', outfit: 'Outfit', feet: 'Boots',
		hands: 'Gloves', head: 'Hat/Helmet', eyes: 'Goggles',
		bandolier: 'Bandolier', back: 'Backpack', necklace: 'Necklace', apron: 'Apron',
		a_helmet: 'Helmet', a_chest: 'Chest',
		a_bicep_l: 'Bicep L', a_bicep_r: 'Bicep R', a_bracer_l: 'Bracer L', a_bracer_r: 'Bracer R',
		a_gloves: 'Gloves', a_belt: 'Belt', a_leggings: 'Leggings', a_boots: 'Boots',
	};
	const slotName = s => SLOT_LABEL[s] || s;
	const SLOT_ICON = {
		shirt: 'fa-shirt', jacket: 'fa-vest', legs: 'fa-person-walking', outfit: 'fa-user-tie', feet: 'fa-shoe-prints',
		hands: 'fa-hand', head: 'fa-hat-cowboy', eyes: 'fa-glasses', bandolier: 'fa-ribbon', back: 'fa-briefcase',
		necklace: 'fa-gem', apron: 'fa-utensils', a_helmet: 'fa-helmet-safety', a_chest: 'fa-shield-halved',
		a_gloves: 'fa-hand-fist', a_boots: 'fa-shoe-prints', a_belt: 'fa-grip-lines', a_leggings: 'fa-person-walking',
	};
	const slotIcon = s => SLOT_ICON[s] || (s.startsWith('a_') ? 'fa-shield-halved' : 'fa-shirt');
	// head to toe, so the columns read like the body next to them
	const CLOTH_ORDER = ['head', 'eyes', 'necklace', 'shirt', 'jacket', 'outfit', 'bandolier', 'back', 'apron', 'hands', 'legs', 'feet'];
	const ARMOR_ORDER = ['a_helmet', 'a_chest', 'a_bicep_l', 'a_bicep_r', 'a_bracer_l', 'a_bracer_r', 'a_gloves', 'a_belt', 'a_leggings', 'a_boots'];
	const byOrder = order => (a, b) => (order.indexOf(a) + 1 || 99) - (order.indexOf(b) + 1 || 99);
	// A full outfit (robe, jumpsuit) is worn INSTEAD of a shirt / pants / jacket — wearing one
	// takes the others off and vice versa, so the two never clip through each other.
	// Clothing also takes off the armor covering the same body part, so a piece picked after
	// an armor suit actually shows instead of hiding under the plates. (Backpacks, bandoliers,
	// necklaces and aprons sit over armor fine, so they take nothing off.)
	const ARMS = ['a_chest', 'a_bicep_l', 'a_bicep_r', 'a_bracer_l', 'a_bracer_r'];
	const CONFLICTS = {
		outfit: ['shirt', 'legs', 'jacket', ...ARMS, 'a_belt', 'a_leggings'],
		shirt: ['outfit', ...ARMS], jacket: ['outfit', ...ARMS], legs: ['outfit', 'a_leggings'],
		head: ['a_helmet'], eyes: ['a_helmet'], feet: ['a_boots'], hands: ['a_gloves'],
	};

	/* ---- Item picking. Players found twelve long dropdowns (one try-on per open) clunky,
	   and the old side panel scrolled. Now: slot tiles flank the model (clothing left, armor
	   right); a tile opens that slot's list over its side of the viewer, where one click puts
	   an item on and the list STAYS open (↑/↓ step through). A search in the bar finds any
	   item in any slot. ---- */
	const bar = document.getElementById('wrBar');
	const colL = document.getElementById('wrLeft');
	const colR = document.getElementById('wrRight');
	const pop = document.getElementById('wrPop');
	let popView = null;          // null | {kind:'slot', slot} | {kind:'armorsets'} | {kind:'sets'} | {kind:'search'}
	let searchQ = '';
	const loading = new Set();   // slots whose model is still downloading

	// the list a slot offers, with repeated names told apart ("Apron", "Apron · 2")
	function slotItems(slot) {
		const list = slot.startsWith('a_') ? armorList().filter(it => it.slot === slot) : itemsForSlot(slot);
		const seen = {};
		return list.map(it => {
			const n = (seen[it.label] = (seen[it.label] || 0) + 1);
			return { ...it, shown: n > 1 ? `${it.label} · ${n}` : it.label };
		});
	}
	const shownName = (slot, name) => { const it = slotItems(slot).find(i => i.name === name); return it ? it.shown : ''; };
	const slotsIn = kind => kind === 'armor'
		? (wardrobe.armorSlots || []).filter(s => slotItems(s).length).sort(byOrder(ARMOR_ORDER))
		: wardrobe.slots.filter(s => itemsForSlot(s).length).sort(byOrder(CLOTH_ORDER));

	// put an item on (or take the slot off with null) — the one path every picker uses
	function wear(slot, it) {
		for (const other of (it ? CONFLICTS[slot] || [] : [])) {
			if (worn[other]) { worn[other] = ''; el.setWearable(other, ''); delete wornColors[other]; loading.delete(other); }
		}
		worn[slot] = it ? it.name : '';
		delete wornColors[slot];   // different garment, different colour regions
		randomColor.delete(slot);
		if (it) loading.add(slot); else loading.delete(slot);
		el.setWearable(slot, it ? bust(it.model_url) : '');
		if (!it) { const c = document.getElementById('col-' + slot); if (c) c.innerHTML = ''; }
		syncPopTabs();
		saveOutfit();
		refresh();
	}

	// redraw just what shows state (keeps the open list's scroll position and focus)
	function refresh() {
		panel.querySelectorAll('[data-wslot]').forEach(t => {
			const slot = t.dataset.wslot;
			t.classList.toggle('on', !!worn[slot]);
			t.classList.toggle('busy', loading.has(slot));
			t.classList.toggle('open', !!popView && popView.kind === 'slot' && popView.slot === slot);
			// empty: just the slot's name; worn: a small slot label over the item's name
			const v = t.querySelector('.wt-val');
			if (v) v.textContent = worn[slot] ? shownName(slot, worn[slot]) : slotName(slot);
		});
		panel.querySelectorAll('[data-witem]').forEach(r => {
			const slot = r.dataset.wis, name = r.dataset.witem;
			const on = name ? worn[slot] === name : !worn[slot];
			r.classList.toggle('on', on);
			r.classList.toggle('busy', on && !!name && loading.has(slot));
			r.setAttribute('aria-selected', on ? 'true' : 'false');
		});
		const setsBtn = colR.querySelector('.wr-setbtn');
		if (setsBtn) setsBtn.classList.toggle('open', !!popView && popView.kind === 'armorsets');
		const colBtn = colR.querySelector('.wr-colbtn');
		if (colBtn) colBtn.classList.toggle('open', !!popView && popView.kind === 'armorcolors');
		const mine = bar.querySelector('[data-act="sets"]');
		if (mine) mine.classList.toggle('active', !!popView && popView.kind === 'sets');
		const n = wardrobe.slots.filter(sl => worn[sl]).length;
		const na = (wardrobe.armorSlots || []).filter(sl => worn[sl]).length;
		const cnt = colL.querySelector('[data-count="clothing"]'); if (cnt) cnt.textContent = n ? `${n} worn` : '';
		const cna = colR.querySelector('[data-count="armor"]'); if (cna) cna.textContent = na ? `${na} worn` : '';
	}

	function buildPanel() {
		buildBar();
		buildCols();
		buildPop();
		refresh();
	}

	function buildBar() {
		bar.innerHTML = '';
		const speciesList = {};
		for (const key of bodyKeys) {
			const sp = key.split('_')[0];
			speciesList[sp] = (wardrobe.bodies[key].name || sp).replace(/ (Male|Female)$/, '');
		}
		const who = document.createElement('div'); who.className = 'wr-who';
		const spSel = document.createElement('select'); spSel.className = 'drop'; spSel.setAttribute('aria-label', 'Species');
		spSel.innerHTML = Object.entries(speciesList).map(([c, n]) => `<option value="${c}">${n}</option>`).join('');
		spSel.value = species;
		spSel.title = look ? 'Showing your saved Image Designer look' : 'No saved character found — showing a default body. Build one in the Image Designer and it loads here.';
		spSel.onchange = () => {
			species = spSel.value;
			if (!wardrobe.bodies[`${species}_${sex}`]) sex = wardrobe.bodies[`${species}_m`] ? 'm' : 'f';
			mount();
		};
		const seg = document.createElement('div'); seg.className = 'seg';
		for (const [code, lbl, ico] of [['m', 'Male', 'fa-mars'], ['f', 'Female', 'fa-venus']]) {
			if (!wardrobe.bodies[`${species}_${code}`]) continue;
			const b = document.createElement('button'); b.type = 'button'; b.title = lbl; b.setAttribute('aria-label', lbl);
			b.innerHTML = `<i class="fa-solid ${ico}" aria-hidden="true"></i><span>${lbl}</span>`;
			if (code === sex) b.className = 'on';
			b.onclick = () => { if (sex !== code) { sex = code; mount(); } };
			seg.appendChild(b);
		}
		// phones: search is an icon that opens the sheet (which carries its own search box)
		const find = document.createElement('button'); find.type = 'button';
		find.className = 'wr-findbtn'; find.title = 'Find an item'; find.setAttribute('aria-label', 'Find an item');
		find.innerHTML = '<i class="fa-solid fa-magnifying-glass" aria-hidden="true"></i>';
		find.onclick = () => togglePop({ kind: 'search' });
		who.append(spSel, seg);

		const sbox = document.createElement('div'); sbox.className = 'wr-search';
		sbox.innerHTML = '<i class="fa-solid fa-magnifying-glass" aria-hidden="true"></i>'
			+ '<input type="search" class="drop" placeholder="Find any clothing or armor…" aria-label="Find an item">';
		const sin = sbox.querySelector('input');
		sin.value = searchQ;
		sin.addEventListener('input', () => {
			searchQ = sin.value;
			if (searchQ.trim()) {
				if (popView && popView.kind === 'search') fillSearch();
				else { popView = { kind: 'search' }; buildPop(); refresh(); }
			}
			else if (popView && popView.kind === 'search') closePop();
		});
		sin.addEventListener('focus', () => { if (searchQ.trim() && (!popView || popView.kind !== 'search')) { popView = { kind: 'search' }; buildPop(); refresh(); } });

		const acts = document.createElement('div'); acts.className = 'wr-acts';
		const btn = (act, icon, label, cls, title) => {
			const b = document.createElement('button'); b.type = 'button'; b.dataset.act = act;
			b.className = 'btn btn-sm ' + (cls || 'btn-outline-secondary'); b.title = title || label;
			b.innerHTML = `<i class="fa-solid ${icon}" aria-hidden="true"></i><span>${label}</span>`;
			acts.appendChild(b); return b;
		};
		acts.appendChild(find);
		btn('sets', 'fa-bookmark', 'My Sets', '', 'Saved outfits').onclick = () => togglePop({ kind: 'sets' });
		btn('random', 'fa-shuffle', 'Random').onclick = randomOutfit;
		btn('undress', 'fa-xmark', 'Remove all', '', 'Take everything off').onclick = () => { undressAll(); saveOutfit(); buildPanel(); };
		// Same as the Image Designer's Share: copy a link that rebuilds this exact outfit, and
		// put it in the address bar so copying the URL by hand captures the same thing.
		btn('share', 'fa-share-nodes', 'Share', 'btn-accent', 'Copy a link that reproduces this outfit').onclick = () => {
			copyTextToClipboard(shareURL(), 'Share link copied — it opens this outfit on swgtracker.com');
		};
		bar.append(who, sbox, acts);
	}

	// Phones: Clothing and Armor fold away under their headings (remembered). On desktop
	// everything fits beside the model, so the headings aren't toggles there.
	const FOLD_KEY = 'swg-wardrobe-folded';
	let folded = {};
	try { folded = JSON.parse(localStorage.getItem(FOLD_KEY) || '{}') || {}; } catch (e) { folded = {}; }
	function colHead(col, key, title) {
		const h = document.createElement('h3'); h.className = 'wr-colhead';
		h.innerHTML = `<i class="fa-solid fa-caret-down wr-fold" aria-hidden="true"></i>${title} <span class="wr-count" data-count="${key}"></span>`;
		col.classList.toggle('folded', !!folded[key]);
		h.onclick = () => {
			if (!window.matchMedia('(max-width: 767px)').matches) return;
			folded[key] = !folded[key];
			try { localStorage.setItem(FOLD_KEY, JSON.stringify(folded)); } catch (e) {}
			col.classList.toggle('folded', folded[key]);
		};
		col.appendChild(h);
	}

	function buildCols() {
		colL.innerHTML = '';
		colHead(colL, 'clothing', 'Clothing');
		const lt = document.createElement('div'); lt.className = 'wr-tiles';
		for (const slot of slotsIn('clothing')) lt.appendChild(slotTile(slot));
		colL.appendChild(lt);

		colR.innerHTML = '';
		const armorSlots = slotsIn('armor');
		colR.hidden = !armorSlots.length;
		if (!armorSlots.length) return;
		colHead(colR, 'armor', 'Armor');
		// one short row: whole-set picker + whole-suit colours
		const row = document.createElement('div'); row.className = 'wr-armorbtns';
		const sb = document.createElement('button'); sb.type = 'button'; sb.className = 'wr-setbtn';
		sb.title = 'Put on a whole armor set at once';
		sb.innerHTML = '<i class="fa-solid fa-shield" aria-hidden="true"></i><b>Sets</b>';
		sb.onclick = () => togglePop({ kind: 'armorsets' });
		const cb = document.createElement('button'); cb.type = 'button'; cb.className = 'wr-setbtn wr-colbtn';
		cb.title = 'Colour the whole suit — every armor piece you have on';
		cb.innerHTML = '<i class="fa-solid fa-palette" aria-hidden="true"></i><b>Colours</b>';
		cb.onclick = () => togglePop({ kind: 'armorcolors' });
		row.append(sb, cb);
		colR.appendChild(row);
		const rt = document.createElement('div'); rt.className = 'wr-tiles';
		for (const slot of armorSlots) rt.appendChild(slotTile(slot));
		colR.appendChild(rt);
	}

	function slotTile(slot) {
		const t = document.createElement('div'); t.className = 'wr-tile'; t.dataset.wslot = slot;
		t.innerHTML = `<button type="button" class="wt-open" title="Choose ${slotName(slot)}"><i class="fa-solid ${slotIcon(slot)} wt-ico" aria-hidden="true"></i>`
			+ `<span class="wt-txt"><span class="wt-slot">${slotName(slot)}</span><span class="wt-val"></span></span><span class="spinner wt-spin"></span></button>`
			+ `<button type="button" class="wt-x" title="Take off ${slotName(slot)}" aria-label="Take off ${slotName(slot)}"><i class="fa-solid fa-xmark"></i></button>`;
		t.querySelector('.wt-open').onclick = () => togglePop({ kind: 'slot', slot });
		t.querySelector('.wt-x').onclick = () => wear(slot, null);
		return t;
	}

	const samePop = (a, b) => !!a && !!b && a.kind === b.kind && a.slot === b.slot;
	function togglePop(v) {
		if (samePop(popView, v)) return closePop();
		popView = { ...v, tab: 'items' }; buildPop(); refresh();
	}
	function closePop() { popView = null; buildPop(); refresh(); }

	// the floating list over the viewer, on the side of whatever opened it
	function buildPop() {
		pop.innerHTML = '';
		pop.hidden = !popView;
		delete pop.dataset.tab;   // the Items|Colours state belongs to slot lists only — a stale 'colors' hid the search box
		document.body.classList.toggle('wr-sheet-open', !!popView);   // phones: pins the model above the sheet
		if (!popView) return;
		const k = popView.kind;
		pop.dataset.side = (k === 'slot' && !popView.slot.startsWith('a_')) || k === 'search' ? 'l' : 'r';
		if (k === 'slot') return popSlot(popView.slot);
		if (k === 'armorsets') return popArmorSets();
		if (k === 'armorcolors') return popArmorColors();
		if (k === 'sets') return popSets();
		return popSearch();
	}

	function popHead(icon, title, extra) {
		const head = document.createElement('div'); head.className = 'wr-vhead';
		head.innerHTML = `<h3><i class="fa-solid ${icon}" aria-hidden="true"></i> ${title}</h3>${extra || ''}`
			+ '<button type="button" class="wr-close" title="Close (Esc)" aria-label="Close"><i class="fa-solid fa-xmark"></i></button>';
		head.querySelector('.wr-close').onclick = closePop;
		pop.appendChild(head);
		return head;
	}

	// one row in a list: click puts it on and the list stays open
	function itemRow(slot, it, withSlot) {
		const r = document.createElement('button'); r.type = 'button'; r.className = 'wr-item';
		r.dataset.wis = slot; r.dataset.witem = it ? it.name : '';
		r.setAttribute('role', 'option');
		r.innerHTML = `<i class="fa-solid fa-check wi-check" aria-hidden="true"></i><span class="wi-name">${it ? escapeHtml(it.shown) : 'Nothing'}</span>`
			+ (withSlot ? `<span class="wi-slot">${slotName(slot)}</span>` : '') + '<span class="spinner wi-spin"></span>';
		r.onclick = () => wear(slot, it);
		return r;
	}

	function popSlot(slot) {
		const items = slotItems(slot);
		const head = popHead(slotIcon(slot), slotName(slot),
			`<span class="wr-step"><button type="button" data-step="-1" title="Previous (↑)" aria-label="Previous"><i class="fa-solid fa-chevron-up"></i></button>`
			+ `<button type="button" data-step="1" title="Next (↓)" aria-label="Next"><i class="fa-solid fa-chevron-down"></i></button></span>`);
		head.querySelectorAll('[data-step]').forEach(b => b.onclick = () => stepSlot(Number(b.dataset.step)));
		// Phones: the sheet is too short for palettes AND the list, so an Items | Colours
		// toggle gives each the whole sheet. (Desktop shows both; the toggle is hidden there.)
		pop.dataset.tab = popView.tab || 'items';
		const tabs = document.createElement('div'); tabs.className = 'seg wr-poptabs';
		tabs.innerHTML = '<button type="button" data-tab="items"><i class="fa-solid fa-list"></i> Items</button>'
			+ '<button type="button" data-tab="colors"><i class="fa-solid fa-palette"></i> Colours</button>';
		tabs.querySelectorAll('button').forEach(b => b.onclick = () => {
			if (b.disabled) return;
			popView.tab = b.dataset.tab; pop.dataset.tab = b.dataset.tab; syncPopTabs();
		});
		pop.appendChild(tabs);
		const col = document.createElement('div'); col.id = 'col-' + slot; col.className = 'wr-colors';
		pop.appendChild(col);
		let list;
		if (items.length > 8) {
			const f = document.createElement('div'); f.className = 'wr-search';
			f.innerHTML = `<i class="fa-solid fa-magnifying-glass" aria-hidden="true"></i><input type="search" class="drop" placeholder="Filter ${items.length} items…" aria-label="Filter">`;
			f.querySelector('input').addEventListener('input', (e) => {
				const q = e.target.value.trim().toLowerCase();
				list.querySelectorAll('.wr-item').forEach(r => { r.hidden = !!q && !!r.dataset.witem && !r.textContent.toLowerCase().includes(q); });
			});
			pop.appendChild(f);
		}
		list = document.createElement('div'); list.className = 'wr-list'; list.setAttribute('role', 'listbox');
		list.appendChild(itemRow(slot, null));
		for (const it of items) list.appendChild(itemRow(slot, it));
		pop.appendChild(list);
		const tip = document.createElement('div'); tip.className = 'wr-tip';
		tip.textContent = 'Click to try it on — the list stays open. ↑ ↓ step through.';
		pop.appendChild(tip);
		// the colour swatches of what's on now (the viewer re-sends them whenever an item loads)
		if (worn[slot] && el && el.wearableColorSlots) buildColorRow(slot, el.wearableColorSlots(slot));
		syncPopTabs();
		refresh();
		const on = list.querySelector('.wr-item.on');
		if (on) list.scrollTop = on.offsetTop - list.clientHeight / 2;
	}

	// Items | Colours toggle state: Colours is only usable once something with colour regions
	// is on (it fills in when the item finishes loading)
	function syncPopTabs() {
		const tabs = pop.querySelector('.wr-poptabs');
		if (!tabs) return;
		const col = pop.querySelector('.wr-colors');
		const hasColors = !!(col && col.children.length);
		if (!hasColors && pop.dataset.tab === 'colors') { pop.dataset.tab = 'items'; if (popView) popView.tab = 'items'; }
		tabs.querySelectorAll('button').forEach(b => {
			b.classList.toggle('on', b.dataset.tab === pop.dataset.tab);
			if (b.dataset.tab === 'colors') { b.disabled = !hasColors; b.title = hasColors ? '' : 'Put something on first'; }
		});
	}

	// put on the next / previous visible item in the open slot list
	function stepSlot(dir) {
		if (!popView || popView.kind !== 'slot') return;
		const rows = [...pop.querySelectorAll('.wr-list .wr-item')].filter(r => !r.hidden);
		if (!rows.length) return;
		const cur = rows.findIndex(r => r.classList.contains('on'));
		const next = rows[Math.min(rows.length - 1, Math.max(0, (cur < 0 ? (dir > 0 ? -1 : rows.length) : cur) + dir))];
		next.click();
		next.focus({ preventScroll: true });
		next.scrollIntoView({ block: 'nearest' });
	}

	const isPhone = () => window.matchMedia('(max-width: 767px)').matches;
	function popSearch() {
		popHead('fa-magnifying-glass', 'Search');
		// phones: the pinned model covers the bar, so the sheet carries its own search box
		if (isPhone()) {
			const f = document.createElement('div'); f.className = 'wr-search';
			f.innerHTML = '<i class="fa-solid fa-magnifying-glass" aria-hidden="true"></i><input type="search" class="drop" placeholder="Find any clothing or armor…" aria-label="Find an item">';
			const inp = f.querySelector('input'); inp.value = searchQ;
			inp.addEventListener('input', () => { searchQ = inp.value; const b = bar.querySelector('.wr-search input'); if (b) b.value = searchQ; fillSearch(); });
			pop.appendChild(f);
			setTimeout(() => { inp.focus(); inp.setSelectionRange(inp.value.length, inp.value.length); }, 0);
		}
		const list = document.createElement('div'); list.className = 'wr-list wr-hits'; list.setAttribute('role', 'listbox');
		pop.appendChild(list);
		fillSearch();
	}
	function fillSearch() {
		const list = pop.querySelector('.wr-hits');
		if (!list) return;
		list.innerHTML = '';
		const q = searchQ.trim().toLowerCase();
		if (!q) { list.innerHTML = '<div class="note">Type part of an item\'s name.</div>'; return; }
		const hits = [];
		for (const slot of [...slotsIn('clothing'), ...slotsIn('armor')])
			for (const it of slotItems(slot))
				if (it.shown.toLowerCase().includes(q) || (it.setLabel || '').toLowerCase().includes(q)) hits.push([slot, it]);
		if (!hits.length) { list.innerHTML = '<div class="note">Nothing matches — try fewer letters.</div>'; return; }
		for (const [slot, it] of hits.slice(0, 300)) list.appendChild(itemRow(slot, it, true));
		refresh();
	}

	function popArmorSets() {
		popHead('fa-shield', 'Armor sets');
		const armor = armorList();
		const setLabels = {}; armor.forEach(it => { setLabels[it.set] = it.setLabel; });
		const sets = [...new Set(armor.map(it => it.set))].sort((a, b) => (setLabels[a] || '').localeCompare(setLabels[b] || ''));
		const list = document.createElement('div'); list.className = 'wr-list';
		for (const key of sets) {
			const pieces = armor.filter(it => it.set === key);
			const r = document.createElement('button'); r.type = 'button'; r.className = 'wr-item';
			r.innerHTML = `<i class="fa-solid fa-check wi-check" aria-hidden="true"></i><span class="wi-name">${escapeHtml(setLabels[key] || key)}</span><span class="wi-slot">${pieces.length} pieces</span>`;
			r.classList.toggle('on', pieces.every(it => worn[it.slot] === it.name));
			r.onclick = () => { equipFullSet(key); list.querySelectorAll('.wr-item').forEach(x => x.classList.remove('on')); r.classList.add('on'); };
			list.appendChild(r);
		}
		pop.appendChild(list);
		const tip = document.createElement('div'); tip.className = 'wr-tip';
		tip.textContent = 'A set replaces your clothing. Swap single pieces from the armor slots.';
		pop.appendChild(tip);
	}

	// A click anywhere outside the open list closes it — but not a drag (orbiting the model),
	// and not the controls that open/switch lists themselves (slot tiles, the bar, dialogs).
	let downAt = null;
	document.addEventListener('pointerdown', (e) => { downAt = popView && wrOnPage() ? [e.clientX, e.clientY] : null; }, true);
	document.addEventListener('pointerup', (e) => {
		if (!popView || !downAt) return;
		const moved = Math.hypot(e.clientX - downAt[0], e.clientY - downAt[1]);
		downAt = null;
		if (moved > 6) return;
		const t = e.target;
		if (!(t instanceof Element) || pop.contains(t) || t.closest('.wr-tile, .wr-setbtn, .wr-bar, .key-gate, #toast')) return;
		closePop();
	}, true);

	// keyboard: Esc closes the open list; ↑/↓ step through a slot list
	document.addEventListener('keydown', (e) => {
		if (!popView || !wrOnPage() || document.querySelector('.key-gate:not([hidden])')) return;
		if (e.target && /^(INPUT|SELECT|TEXTAREA)$/.test(e.target.tagName) && e.key !== 'Escape') return;
		if (e.key === 'Escape') { e.preventDefault(); closePop(); }
		else if (popView.kind === 'slot' && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) { e.preventDefault(); stepSlot(e.key === 'ArrowDown' ? 1 : -1); }
	});

	// Equip every piece of one armor set across its slots at once (single pieces can be
	// swapped afterwards from the armor slots).
	function equipFullSet(setkey) {
		const armor = armorList();
		// A full set replaces clothing rather than layering over it: armor is worn instead
		// of a shirt/pants in-game, and leaving them on pokes fabric through the plates.
		for (const slot of wardrobe.slots) { worn[slot] = ''; el.setWearable(slot, ''); delete wornColors[slot]; loading.delete(slot); }
		for (const slot of wardrobe.armorSlots) {
			delete wornColors[slot];
			const it = armor.find(i => i.set === setkey && i.slot === slot);
			worn[slot] = it ? it.name : '';
			if (it) loading.add(slot); else loading.delete(slot);
			el.setWearable(slot, it ? bust(it.model_url) : '');
		}
		saveOutfit();
		refresh();
	}

	/* My Sets — named outfits grouped by character. Signed-out users get a pointer to the
	   login rather than nothing, since the list is the only reason to have an account here. */
	function popSets() {
		popHead('fa-bookmark', 'My Sets');
		const b = document.createElement('div'); b.className = 'wr-sets';
		pop.appendChild(b);
		if (!ME) {
			b.innerHTML = '<div class="hint">Saved sets aren\'t available right now. <strong>Share</strong> still copies a link to this outfit.</div>';
			return;
		}
		if (!mySets.length) b.innerHTML = '<div class="empty-state is-compact">No saved sets yet — dress your character, then <b>Save this outfit</b> below.</div>';
		// group by character; unfiled last (the endpoint already orders them that way)
		let lastKey = null;
		for (const s of mySets) {
			const key = s.character_id || 0;
			if (key !== lastKey) {
				lastKey = key;
				const h = document.createElement('div'); h.className = 'cap';
				h.textContent = s.character_name || 'Unfiled';
				b.appendChild(h);
			}
			const row = document.createElement('div'); row.className = 'set-row';
			const load = document.createElement('button');
			load.type = 'button'; load.className = 'set-load';
			load.textContent = s.name; load.title = 'Wear this set';
			load.onclick = () => wearSet(s);
			const del = document.createElement('button');
			del.type = 'button'; del.className = 'set-del';
			del.innerHTML = '<i class="fa-solid fa-trash" aria-hidden="true"></i>';
			del.title = 'Delete this set';
			del.onclick = async () => {
				if (!(await confirmDialog({ title: 'Delete this set?', message: `"${s.name}" will be removed from your saved sets.` }))) return;
				try {
					await setsApi('DELETE', { id: s.id });
					mySets = mySets.filter(x => x.id !== s.id);
					toast('Set deleted');
					buildPop();
				} catch (e) { toast(e.message || 'Could not delete the set', 'error'); }
			};
			row.append(load, del);
			b.appendChild(row);
		}
		// save the current outfit (a dialog, like every create form in the app)
		const nrow = document.createElement('div'); nrow.className = 'set-save';
		const save = document.createElement('button');
		save.type = 'button'; save.className = 'btn btn-sm btn-accent set-savebtn';
		save.innerHTML = '<i class="fa-solid fa-floppy-disk" aria-hidden="true"></i> Save this outfit…';
		save.onclick = () => openSaveDialog();
		nrow.append(save);
		pop.appendChild(nrow);
	}

	function openSaveDialog() {
		const m = document.getElementById('wr-save-modal');
		const name = document.getElementById('wr-save-name');
		const who = document.getElementById('wr-save-char');
		const ok = document.getElementById('wr-save-ok');
		name.value = '';
		who.innerHTML = '<option value="0">Unfiled</option>' +
			MY_CHARACTERS.map(c => `<option value="${c.id}">${escapeHtml(c.name)}</option>`).join('');
		const close = () => { m.hidden = true; };
		const submit = async () => {
			const n = name.value.trim();
			if (!n) { name.focus(); return; }
			const o = outfit();
			ok.disabled = true;
			try {
				const res = await setsApi('POST', { name: n, character_id: Number(who.value), species: o.species, sex: o.sex, worn: o.worn, colors: o.colors });
				const c = MY_CHARACTERS.find(x => x.id === Number(who.value));
				mySets.push({ id: res.id, character_id: Number(who.value), character_name: c ? c.name : '',
					name: n, species: o.species, sex: o.sex, worn: o.worn, colors: o.colors });
				mySets.sort((a, z) => (a.character_name || '￿').localeCompare(z.character_name || '￿')
					|| a.name.localeCompare(z.name));
				toast('Set saved');
				close();
				if (popView && popView.kind === 'sets') buildPop();
			} catch (e) { toast(e.message || 'Could not save the set', 'error'); }
			ok.disabled = false;
		};
		ok.onclick = submit;
		name.onkeydown = (e) => { if (e.key === 'Enter') submit(); else if (e.key === 'Escape') close(); };
		document.getElementById('wr-save-cancel').onclick = close;
		if (!m._wired) { m._wired = true; bindBackdropClose(m, close); }
		m.hidden = false;
		setTimeout(() => name.focus(), 0);
	}

	// Wear a saved set: swap the body if it was built on another species, then re-dress.
	function wearSet(s) {
		pendingWorn = s.worn || {};
		wornColors = s.colors || {};
		if (s.species && wardrobe.bodies[`${s.species}_${s.sex || 'm'}`]
			&& (s.species !== species || s.sex !== sex)) {
			species = s.species; sex = s.sex || 'm';
			mount();              // remount claims pendingWorn and re-dresses on load
			return;
		}
		undressAll();
		wornColors = s.colors || {};
		applyWorn(pendingWorn); pendingWorn = null;
		saveOutfit();
		buildPanel();
	}

	// Colour swatches for a just-worn item's recolor regions.
	/* Armor colour regions come in three materials, named by their palette (wr_metal,
	   wr_leather, wr_cloth_general). A piece can have two of one material (a main plate and
	   its trim), so a region's group is material + which occurrence it is on that piece. */
	const MATERIAL = { wr_metal: 'Metal', wr_leather: 'Leather', wr_cloth_general: 'Cloth' };
	const materialOf = s => MATERIAL[s.name] || (s.label || 'Colour');
	function regionGroup(slots, s) {
		const nth = slots.filter(x => x.index < s.index && x.name === s.name).length;
		return (s.name || 'c') + '#' + Math.min(nth, 1);
	}
	function regionLabel(slots, s) {
		const nth = slots.filter(x => x.index < s.index && x.name === s.name).length;
		return materialOf(s) + (nth ? ' — trim' : '');
	}

	// Whole-suit colouring: one swatch row per material, applied to that material on every
	// armor piece being worn. Single pieces are still coloured from their own slot.
	function popArmorColors() {
		popHead('fa-palette', 'Armor colours');
		const worn = (wardrobe.armorSlots || []).filter(s => el && el._wearables && el._wearables[s]);
		const box = document.createElement('div'); box.className = 'wr-acolor';
		pop.appendChild(box);
		if (!worn.length) {
			box.innerHTML = '<div class="note">Put on some armor first — a whole set from <b>Armor sets</b>, or single pieces from the slots.</div>';
			return;
		}
		const groups = new Map();   // group key -> {label, colors, members:[[slot, index]]}
		for (const slot of worn) {
			const regions = el.wearableColorSlots(slot) || [];
			for (const r of regions) {
				if (!r.colors || !r.colors.length) continue;
				const key = regionGroup(regions, r);
				if (!groups.has(key)) groups.set(key, { label: regionLabel(regions, r), colors: r.colors, members: [] });
				groups.get(key).members.push([slot, r.index]);
			}
		}
		const order = k => ['wr_metal#0', 'wr_leather#0', 'wr_cloth_general#0', 'wr_metal#1', 'wr_leather#1', 'wr_cloth_general#1'].indexOf(k) + 1 || 99;
		for (const [key, g] of [...groups].sort((a, b) => order(a[0]) - order(b[0]))) {
			const cap = document.createElement('div'); cap.className = 'cap';
			cap.textContent = `${g.label} · ${g.members.length} piece${g.members.length === 1 ? '' : 's'}`;
			const wrap = document.createElement('div'); wrap.className = 'sw-wrap';
			const cur = g.members.map(([sl, i]) => (wornColors[sl] || {})[i]);
			const same = cur.every(c => c && cur[0] && c.join() === cur[0].join()) ? cur[0] : null;
			for (const rgb of g.colors) {
				const sw = document.createElement('div'); sw.className = 'sw';
				if (same && same.join() === rgb.join()) sw.classList.add('sel');
				sw.style.background = `rgb(${rgb[0]},${rgb[1]},${rgb[2]})`;
				sw.onclick = () => {
					for (const [sl, i] of g.members) {
						el.recolorWearableSlot(sl, i, rgb);
						(wornColors[sl] || (wornColors[sl] = {}))[i] = rgb;
					}
					saveOutfit();
					wrap.querySelectorAll('.sw.sel').forEach(x => x.classList.remove('sel'));
					sw.classList.add('sel');
				};
				wrap.appendChild(sw);
			}
			const grp = document.createElement('div'); grp.className = 'wr-agrp';
			grp.append(cap, wrap);
			box.appendChild(grp);
		}
		const tip = document.createElement('div'); tip.className = 'wr-tip';
		tip.textContent = 'Colours every armor piece you have on. To colour one piece, open its slot.';
		pop.appendChild(tip);
	}

	function buildColorRow(slot, slots) {
		const col = document.getElementById('col-' + slot);
		if (!col) return;
		col.innerHTML = '';
		(slots || []).forEach(s => {
			const cap = document.createElement('div'); cap.className = 'cap';
			cap.textContent = slot.startsWith('a_') ? regionLabel(slots, s)
				: (slots.length > 1 ? (s.index === 0 ? 'pattern' : 'color') : 'color');
			const wrap = document.createElement('div'); wrap.className = 'sw-wrap';
			const chosen = (wornColors[slot] || {})[s.index];
			(s.colors || []).forEach(rgb => {
				const sw = document.createElement('div'); sw.className = 'sw';
				// mark the saved pick so a restored outfit shows which swatch is live
				if (chosen && chosen[0] === rgb[0] && chosen[1] === rgb[1] && chosen[2] === rgb[2]) sw.classList.add('sel');
				sw.style.background = `rgb(${rgb[0]},${rgb[1]},${rgb[2]})`;
				sw.onclick = () => {
					el.recolorWearableSlot(slot, s.index, rgb);
					(wornColors[slot] || (wornColors[slot] = {}))[s.index] = rgb;
					saveOutfit();
					wrap.querySelectorAll('.sw.sel').forEach(x => x.classList.remove('sel'));
					sw.classList.add('sel');
				};
				wrap.appendChild(sw);
			});
			col.appendChild(cap); col.appendChild(wrap);
		});
		syncPopTabs();
	}

	function randomOutfit() {
		const pick = arr => arr[Math.floor(Math.random() * arr.length)];
		// Strip EVERYTHING first — armor included. Clearing only wardrobe.slots left any
		// worn armor in place and piled the random clothes underneath it.
		undressAll();
		const useOutfit = itemsForSlot('outfit').length && Math.random() < 0.35;
		const chosen = [];
		const maybe = (slot, chance) => { if (Math.random() < chance && itemsForSlot(slot).length) chosen.push([slot, pick(itemsForSlot(slot))]); };
		if (useOutfit) chosen.push(['outfit', pick(itemsForSlot('outfit'))]);
		else { maybe('shirt', 1); maybe('legs', 1); maybe('jacket', 0.4); }
		maybe('feet', 1);          // boots always — a random look barefoot reads as a bug
		maybe('hands', 0.35);
		maybe('head', 0.4);        // hats and helmets
		maybe('back', 0.25);
		maybe('bandolier', 0.25);
		maybe('necklace', 0.2);
		maybe('eyes', 0.15);
		maybe('apron', 0.08);
		randomColor.clear();
		for (const [slot, it] of chosen) { worn[slot] = it.name; loading.add(slot); randomColor.add(slot); el.setWearable(slot, bust(it.model_url)); }
		saveOutfit();
		buildPanel();
	}

	/* Restore the last outfit worn in the app. */
	try {
		const saved = JSON.parse(localStorage.getItem(WR_SAVE_KEY) || 'null');
		if (saved && saved.worn) {
			if (saved.species && wardrobe.bodies[`${saved.species}_${saved.sex || 'm'}`]) {
				species = saved.species; sex = saved.sex || 'm';
			}
			pendingWorn = saved.worn;
			wornColors = saved.colors || {};
		}
	} catch (e) { /* nothing to restore */ }

	await loadSets();
	mount();
	fitStage();

}
