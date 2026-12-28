/* Year in review: the player's own year as a story they tap through, dawn to night, then a
   picture card (and link) to share in Discord. The website (portal/recap.php) and the
   desktop app (started by web/js/year-recap-page.js) run this same file; keep the copies identical.
   Numbers, pictures and links come from api/year_recap.php. The pictures are drawn there
   too, so what gets copied is exactly what a link unfolds into.

     SWGTYearRecap.mount(el, host)
       host.api(method, endpoint, {params, data}) → {ok, data, error}
       host.toast(msg, ok)
       host.copyImage(dataUrl) → bool, host.saveImage(dataUrl, filename) → message   (app shell, optional)
       host.fill     true when css already gives el its height (the dialog)
       host.bottom   px kept free under the story on wide screens (default 12)
       host.salesHref or host.openSales()   where someone without a story yet is sent
     SWGTYearRecap.card(el, host)   the Home page's card: hidden until there is a year to show, opens the dialog,
                                    can be hidden, and stops by itself after YR_HOME_UNTIL
     SWGTYearRecap.restore(el, host)   put a hidden card back (from the bell)
     SWGTYearRecap.open(host)       the story in a dialog over the page */
window.SWGTYearRecap = (function () {
  'use strict';
  const API = 'api/year_recap.php';
  const W = 390;
  const MINH = 760;
  const MAXH = 844;
  const CREAM = '#FFF3E0';
  const FIELDS_KEY = 'swgt-year-recap-fields';
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  // ---------------------------------------------------------------- scenery ---
  // drawn for a 390x844 phone; includes/year_recap_card.php has the wide versions
  const f0 = (n) => Math.round(n);
  function dunes(c, base = 0.66, near = base + 0.17) {
    const w = W; const h = MAXH; const a = h * base; const b = h * (base + 0.1); const d = h * near;
    return `<path d="M0 ${f0(a + 30)} L47 ${f0(a + 4)} L78 ${f0(a + 14)} L133 ${f0(a - 26)} L172 ${f0(a - 22)} L195 ${f0(a + 16)} L265 ${f0(a + 8)} L312 ${f0(a - 12)} L351 ${f0(a - 8)} L${w} ${f0(a + 22)} V${h} H0 Z" fill="${c[0]}"/>`
      + `<path d="M0 ${f0(b)} C86 ${f0(b - 52)} 156 ${f0(b - 36)} 218 ${f0(b + 6)} S335 ${f0(b + 34)} ${w} ${f0(b - 18)} V${h} H0 Z" fill="${c[1]}"/>`
      + `<path d="M0 ${f0(d + 20)} C117 ${f0(d + 38)} 203 ${f0(d - 44)} 289 ${f0(d - 40)} S367 ${f0(d - 14)} ${w} ${f0(d - 6)} V${h} H0 Z" fill="${c[2]}"/>`
      + `<path d="M289 ${f0(d - 40)} C234 ${f0(d + 10)} 257 ${f0(d + 60)} 195 ${h} H0 V${f0(d + 20)} C117 ${f0(d + 38)} 203 ${f0(d - 44)} 289 ${f0(d - 40)} Z" fill="${c[3]}"/>`;
  }
  const sun = (x, y, r, f, late) => `<circle class="yr-sun${late ? ' yr-late' : ''}" cx="${x}" cy="${y}" r="${r}" fill="${f}"/>`;
  const tower = (x, y, s, f, l) => `<g transform="translate(${x} ${y}) scale(${s})"><path d="M-5 0 L-3 -120 H3 L5 0 Z M-13 -92 h26 v7 h-26 Z M-10 -76 h20 v5 h-20 Z M-16 -52 h32 v8 h-32 Z M-1 -146 h2 v28 h-2 Z" fill="${f}"/><path d="M0 -120 H3 L5 0 H0 Z" fill="${l}"/></g>`;
  const hut = (x, y, s, wall, shade, door) => `<g transform="translate(${x} ${y}) scale(${s})"><path d="M-60 0 V-30 A60 52 0 0 1 60 -30 V0 Z" fill="${wall}"/><path d="M8 -82 A60 52 0 0 1 60 -30 V0 H22 C34 -30 28 -62 8 -82 Z" fill="${shade}"/><path d="M-16 0 V-26 A16 16 0 0 1 16 -26 V0 Z" fill="${door}"/><rect x="-66" y="-6" width="132" height="8" fill="${shade}"/></g>`;
  const crate = (x, y, s, a, b, c) => `<g transform="translate(${x} ${y}) scale(${s})"><rect y="-70" width="92" height="70" fill="${a}"/><rect x="62" y="-70" width="30" height="70" fill="${b}"/><rect y="-70" width="92" height="9" fill="${c}"/><rect y="-9" width="92" height="9" fill="${b}"/><rect x="22" y="-46" width="28" height="18" fill="${c}"/></g>`;
  const crates = (x, y, s = 1) => crate(x, y, s, '#C98A5A', '#8C5238', '#F0BC84') + crate(x + 76 * s, y + 6 * s, 0.8 * s, '#B8744C', '#7C4632', '#E3A873') + crate(x + 22 * s, y - 70 * s, 0.8 * s, '#D99A66', '#96593C', '#F7CB95');
  const figure = (x, y, s, f, g) => `<g transform="translate(${x} ${y}) scale(${s})"><path d="M-17 0 C-19 -40 -15 -62 0 -64 C15 -62 19 -40 17 0 Z" fill="${f}"/><path d="M4 -63 C16 -58 19 -38 17 0 H6 C10 -30 10 -50 4 -63 Z" fill="${g}"/><circle cy="-73" r="12" fill="${f}"/></g>`;
  function stars(n, fill, seed, y0, y1) {
    let s = seed; let out = '';
    const rnd = () => { s = (s * 16807) % 2147483647; return s / 2147483647; };
    for (let i = 0; i < n; i++) out += `<circle cx="${f0(6 + rnd() * 378)}" cy="${f0(y0 + rnd() * (y1 - y0))}" r="${[1, 1, 1.5, 2.2][f0(rnd() * 3)]}" fill="${fill}"/>`;
    return out;
  }
  // the biggest sale's picture arrives as [path, colour] pairs (includes/year_recap_art.php)
  const picture = (art) => `<g transform="translate(24.6 80.2) scale(.88)">${art.map(([p, c]) => `<path d="${p}" fill="${c}"/>`).join('')}</g>`;
  function monthBars(d) {
    const top = Math.max(...d.months, 1);
    return d.months.map((v, k) => {
      const x = 26 + k * 28.4; const hot = k === d.peak.i; const y = 690;
      const h = v ? Math.max(24, (v / top) * 300) : 0;
      if (!h) return `<rect x="${x}" y="${y - 5}" width="22" height="5" fill="#1F6470"/>`;
      return `<path d="M${x} ${y} V${y - h + 11} A11 11 0 0 1 ${x + 22} ${y - h + 11} V${y} Z" fill="${hot ? '#D8344A' : '#1F6470'}"/><path d="M${x + 13} ${y} V${y - h + 0.5} A11 11 0 0 1 ${x + 22} ${y - h + 11} V${y} Z" fill="${hot ? '#A82038' : '#164C57'}"/><rect x="${x + 5}" y="${y - h + 13}" width="5" height="5" fill="#FFE3B0"/>`;
    }).join('') + [...'JFMAMJJASOND'].map((c, k) => `<text x="${37 + k * 28.4}" y="712" text-anchor="middle" font-size="16" font-weight="700" fill="#3B1F14">${c}</text>`).join('');
  }

  // ---------------------------------------------------------------- screens ---
  const big = (t, px, lines = 1) => `<h1 class="yr-big" data-fit="${lines}" style="font-size:${px}px">${t}</h1>`;
  const say = (t) => `<p class="yr-say">${t}</p>`;
  const itemPx = (n) => (n.length <= 18 ? 78 : n.length <= 30 ? 58 : 44);

  // each: sky, ink, scene, body, foot, and the card its Copy button copies
  function screens(d) {
    const s = d.say; const buy = d.mode === 'buy';
    const has = (c) => d.cards.includes(c);
    const out = [];
    out.push({ key: 'open', sky: '#F7C49A', ink: '#43152F', off: '#D99A78',
      scene: sun(292, 548, 74, '#FFF0CF') + sun(188, 590, 40, '#EE6C4D', 1) + dunes(['#D9705A', '#B14A55', '#6B2449', '#571B3E']) + hut(96, 664, 0.62, '#8E3550', '#6B2449', '#43152F') + tower(166, 668, 0.62, '#6B2449', '#571B3E'),
      body: big('Two suns up.<br>One big year.', 59, 2) + say(`${d.name ? esc(d.name) + ', this' : 'This'} was your ${d.year} ${buy ? 'on the other side of the counter' : 'behind the counter'}.`),
      foot: d.since ? `Your history here starts in ${esc(d.since)}, so that's where we begin` : (d.partial ? `January 1 to today, on SWG Tracker` : 'January 1 to December 31, on SWG Tracker'), next: 'Start' });

    const parts = String(s.total).split(' ');
    out.push({ key: 'total', card: 'summary', sky: '#FBD277', ink: '#3A1530', off: '#D9AC55',
      scene: sun(300, 512, 82, '#FFF3D2') + sun(196, 474, 42, '#F0803C', 1) + dunes(['#E8994A', '#CE6A3C', '#8A3440', '#722838'])
        + (buy ? crates(60, 700) : tower(70, 640, 0.9, '#8A3440', '#722838') + tower(118, 656, 0.6, '#8A3440', '#722838')) + hut(300, 700, 0.8, '#F3B765', '#A54A3C', '#4B1A30'),
      body: say(buy ? 'You kept the vendors in business with' : 'You sold your way to') + big(parts.map(esc).join('<br>'), 104, parts.length) + say(`credits, across ${s.count} ${buy ? 'purchases' : 'sales'}.`),
      foot: `${buy ? 'You bought something' : 'Something sold'} on ${d.days} ${d.days === 1 ? 'day' : 'days'} of the year` });

    if (has('month')) out.push({ key: 'month', card: 'month', sky: '#86CFC6', ink: '#0E2C33', off: '#5FA79F',
      scene: sun(66, 410, 34, '#FFF6DC') + sun(122, 448, 18, '#F08A4B', 1) + '<path d="M0 690 H390 V844 H0 Z" fill="#EBC583"/><path d="M0 726 C120 716 220 738 390 722 V844 H0 Z" fill="#8A4A35"/>' + monthBars(d),
      body: say(buy ? 'You shopped hardest in' : 'Your vendors peaked in') + big(esc(d.peak.name), 104) + say(`${s.peak_total} credits in one month.`), foot: `Credits ${buy ? 'spent' : 'earned'} each month` });

    out.push({ key: 'sale', card: 'sale', sky: '#F2953B', ink: '#34102B', off: '#C9702A',
      scene: sun(330, 420, 58, '#FFE7AE') + dunes(['#D9612F', '#B8432F', '#6A1F33', '#57182B'], 0.7) + (d.biggest.art.length ? picture(d.biggest.art) : crates(112, 684, 1.35)),
      body: say(`Your biggest ${buy ? 'buy' : 'sale'} was one`) + big(esc(d.biggest.item), itemPx(d.biggest.item), d.biggest.item.length <= 18 ? 2 : 3) + `<p class="yr-say yr-strong">${s.big} credits</p>`, foot: `${buy ? 'Bought' : 'Sold'} ${esc(s.big_when)}` });

    if (has('best')) out.push({ key: 'best', card: 'best', sky: '#BE2A40', ink: CREAM, off: '#E8707A', copyBg: '#8F2040',
      scene: sun(120, 590, 66, '#FFD08A') + sun(222, 600, 34, '#FF9A5C', 1) + dunes(['#8F2040', '#6B1A3C', '#3C1030', '#310C28'], 0.7) + crates(214, 716),
      body: say(buy ? 'You kept coming back for' : 'Nothing moved like your') + `<ol class="yr-list">${d.top.map((t) => `<li><span>${esc(t.name)}</span><b>${t.count.toLocaleString('en-US')}</b></li>`).join('')}</ol>`, foot: buy ? 'Times you bought each' : 'Times each one sold' });

    if (has('customers')) out.push({ key: 'customers', card: 'customers', sky: '#7B2A63', ink: CREAM, off: '#B0689A',
      scene: sun(306, 560, 58, '#FFB36B') + sun(222, 588, 28, '#F0605A', 1) + stars(16, '#F3C6DC', 9, 430, 540) + dunes(['#5E1F56', '#4A184A', '#351139', '#2B0D30'], 0.7) + hut(330, 680, 1.1, '#C2586B', '#8F3560', '#FFD08A')
        + Array.from({ length: 9 }, (_, k) => figure(22 + k * 35, 700 + (k % 3) * 4 - k * 2, 0.92 - 0.02 * k, '#2B0F33', '#451A4C')).join(''),
      body: say('The line out your door') + big(s.people, 124) + say('different customers.' + (d.returned * 2 >= d.people ? ` More than half of them, ${s.returned}, came back for more.` : d.returned >= 2 ? ` ${s.returned} of them came back for more.` : '')),
      foot: d.regular >= 3 ? `Your best regular bought ${d.regular} times` : '' });

    if (has('streak')) out.push({ key: 'streak', card: 'streak', sky: '#1F1C4D', ink: CREAM, off: '#6B66A8',
      scene: stars(90, '#E9E4FF', 2, 425, 560) + '<path class="yr-sun" d="M316 397 A46 46 0 1 1 257 455 A46 46 0 0 0 316 397 Z" fill="#F3EBD2"/>' + sun(212, 486, 14, '#D9A79A', 1) + dunes(['#2F2A6B', '#28235C', '#171438', '#110F2C'], 0.68) + hut(120, 690, 1, '#4A438F', '#352F74', '#FFD08A') + tower(214, 694, 1.05, '#3B357E', '#28235C') + tower(262, 706, 0.7, '#3B357E', '#28235C'),
      body: say('You kept the lights on for') + big(String(d.streak.days), 150) + say('days in a row with at least one sale.'), foot: `From ${esc(s.streak_from)} to ${esc(s.streak_to)}` });

    out.push({ key: 'end', card: 'summary', sky: '#110F2C', ink: CREAM, off: '#6B66A8', scene: stars(60, '#6B66A8', 5, 560, 840), next: 'Watch again',
      body: big('Lights out on a very good year.', 62, 3) + '<button type="button" class="yr-thumb" data-act="picker" aria-label="Choose what your card shows"><img alt="" data-card="summary"></button>'
        + '<div class="yr-endbtns"><button type="button" class="yr-btn yr-btn-red" data-act="copy">Copy my year for Discord</button><div class="yr-row"><button type="button" class="yr-btn yr-btn-plum" data-act="link"><i class="fa-solid fa-link"></i> Copy link</button><button type="button" class="yr-btn yr-btn-plum yr-grow" data-act="picker">Choose what it shows</button></div></div>',
      foot: 'Only you can see this until you share it' });
    return out;
  }

  // ------------------------------------------------------------------ mount ---
  function mount(root, host) {
    const st = { d: null, list: [], i: 0, fields: null, img: new Map(), links: {}, picker: false, card: 'summary' };
    const $ = (q, el = root) => el.querySelector(q);
    const toast = (m, ok = true) => host.toast && host.toast(m, ok);

    // ---- pictures
    const fieldsOf = (card) => (card === 'summary' ? st.fields : ['name'].filter((f) => st.fields.includes(f)));
    function image(card) {
      const fields = fieldsOf(card).join(',') || 'none';
      const k = card + '|' + fields;
      if (!st.img.has(k)) {
        st.img.set(k, host.api('GET', API, { params: { card, fields } }).then((r) => {
          if (r.ok && r.data && r.data.image) return r.data;
          st.img.delete(k);
          throw new Error(r.error || 'Could not draw the card');
        }));
        st.img.get(k).catch(() => {});
      }
      return st.img.get(k);
    }
    const blobOf = (dataUrl) => {
      const bin = atob(dataUrl.split(',')[1]); const a = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) a[i] = bin.charCodeAt(i);
      return new Blob([a], { type: 'image/png' });
    };
    async function busy(btn, fn) {
      if (btn.disabled) return;
      btn.disabled = true;
      try { await fn(); } catch (e) { toast((e && e.message) || 'Something went wrong. Try again', false); }
      btn.disabled = false;
    }
    async function copyPicture(card) {
      const p = image(card);
      if (navigator.clipboard && navigator.clipboard.write && window.ClipboardItem) {
        try {   // a promise keeps Safari's "only on a click" rule happy while the picture loads
          await navigator.clipboard.write([new ClipboardItem({ 'image/png': p.then((r) => blobOf(r.image)) })]);
          toast('Picture copied. Paste it in Discord');
          return;
        } catch (_) { /* the app shell can still do it */ }
      }
      const r = await p;
      if (host.copyImage && await host.copyImage(r.image)) { toast('Picture copied. Paste it in Discord'); return; }
      toast("Couldn't copy the picture here. Use Save picture instead", false);
    }
    async function savePicture(card, quiet) {
      const r = await image(card);
      const fn = `my-${st.d.year}-${card}.png`;
      if (host.saveImage) { const msg = await host.saveImage(r.image, fn); const ok = /^Saved /.test(msg || ''); if (msg && (!ok || !quiet)) toast(msg, ok); return ok; }   // '' = cancelled
      const url = URL.createObjectURL(blobOf(r.image));
      const a = document.createElement('a'); a.href = url; a.download = fn; document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 10000);
      return true;
    }

    // ---- links
    async function copyLink(card) {
      const made = host.api('POST', API, { data: { action: 'share', card, fields: fieldsOf(card) } }).then((r) => {
        if (!r.ok || !r.data || !r.data.url) throw new Error(r.error || 'Could not make the link');
        st.links = r.data.links || {};
        return r.data.url;
      });
      let copied = false;
      if (navigator.clipboard && navigator.clipboard.write && window.ClipboardItem) {
        try { await navigator.clipboard.write([new ClipboardItem({ 'text/plain': made.then((u) => new Blob([u], { type: 'text/plain' })) })]); copied = true; } catch (_) { /* next way */ }
      }
      const url = await made;
      if (!copied) { try { await navigator.clipboard.writeText(url); copied = true; } catch (_) { /* shown in the panel */ } }
      if (copied) toast('Link copied. Anyone with it can see this card');
      if (st.picker) drawLinks(); else if (!copied) openPicker(card);
      if (!copied) toast("The link is on, but it couldn't be copied. Select it under Links that are on", false);
    }
    async function unshare(card) {
      const r = await host.api('POST', API, { data: { action: 'unshare', card } });
      if (!r.ok) throw new Error(r.error || 'Could not turn the link off');
      st.links = r.data.links || {};
      drawLinks();
      toast(card ? 'Link turned off' : 'All links turned off');
    }

    // ---- the story
    function layout() {
      const box = $('.yr-story'); const stage = $('.yr-stage');
      if (!box || !stage) return;
      const w = box.clientWidth; const h = box.clientHeight;
      if (!w || !h) return;
      const lh = Math.min(MAXH, Math.max(MINH, h * W / w));
      const k = Math.min(w / W, h / lh);
      stage.style.height = lh + 'px';
      stage.style.width = w / k + 'px';   // a short phone gets a slightly wider desert, not bars at the sides
      stage.style.transform = `translate(0, ${(h - lh * k) / 2}px) scale(${k})`;
      const say_ = $('.yr-body', stage);
      say_.querySelectorAll('[data-fit]').forEach((el) => {
        let px = parseFloat(el.style.fontSize);
        while (px > 28 && (el.scrollWidth > el.clientWidth + 1 || el.offsetHeight > px * 0.9 * (Number(el.dataset.fit) + 0.4))) { px -= 2; el.style.fontSize = px + 'px'; }
      });
    }
    function show(i) {
      st.i = (i + st.list.length) % st.list.length;
      const s = st.list[st.i]; const last = s.key === 'end';
      const box = $('.yr-story');
      box.style.background = s.sky;
      box.innerHTML = `<div class="yr-stage" data-key="${s.key}" style="background:${s.sky};color:${s.ink}">
        <svg class="yr-scene" viewBox="0 0 ${W} ${MAXH}" width="100%" height="${MAXH}" preserveAspectRatio="xMidYMax slice" aria-hidden="true">${s.scene}</svg>
        <div class="yr-in">
          <div class="yr-ticks" role="img" aria-label="Screen ${st.i + 1} of ${st.list.length}">${st.list.map((_, k) => `<i style="background:${k <= st.i ? s.ink : s.off}"></i>`).join('')}</div>
          <div class="yr-body">${s.body}</div>
          <div class="yr-foot" style="color:${CREAM}"><span>${s.foot || ''}</span>
            <div class="yr-row">${s.card && !last ? `<button type="button" class="yr-btn yr-btn-icon" data-act="link" title="Copy a link to this card" aria-label="Copy a link to this card"><i class="fa-solid fa-link"></i></button><button type="button" class="yr-btn yr-btn-red yr-grow" data-act="copy"${s.copyBg ? ` style="background:${s.copyBg}"` : ''}>Copy for Discord</button>` : ''}
              <button type="button" class="yr-btn yr-btn-cream" data-act="next">${s.next || 'Next'}</button></div></div>
        </div></div>`;
      const prev = $('.yr-prev'); if (prev) prev.disabled = st.i === 0;
      const nx = $('.yr-next'); if (nx) nx.disabled = last;
      if (s.card) image(s.card).then((r) => { const im = $('.yr-thumb img', box); if (im && last) im.src = r.image; }).catch(() => {});
      layout();
      if (document.fonts && document.fonts.ready) document.fonts.ready.then(layout);
    }

    // ---- your card, your call
    const CARD_NAMES = { summary: 'Whole year', month: 'Best month', sale: 'Biggest sale', best: 'Best sellers', customers: 'Customers', streak: 'Streak' };
    const BUY_NAMES = { sale: 'Biggest buy', best: 'Bought most', month: 'Biggest month' };
    const cardName = (c) => (st.d.mode === 'buy' && BUY_NAMES[c]) || CARD_NAMES[c];
    function options() {
      const d = st.d; const s = d.say; const buy = d.mode === 'buy';
      return [['name', 'Name on the card', d.name], ['total', buy ? 'Credits spent' : 'Credits sold', s.total], ['count', buy ? 'Number of purchases' : 'Number of sales', s.count],
        d.cards.includes('customers') && ['customers', 'Customers', s.people], d.cards.includes('streak') && ['streak', 'Selling streak', d.streak.days + ' days'],
        d.cards.includes('month') && ['month', 'Best month', d.peak.name], ['sale', buy ? 'Biggest buy' : 'Biggest sale', s.big], d.cards.includes('best') && ['top', 'Top item', d.top[0].name],
        !buy && d.spent > 0 && ['spent', 'Credits spent', s.spent]].filter((o) => o && (o[0] !== 'name' || d.name));
    }
    function openPicker(card) {
      st.picker = true; st.card = st.d.cards.includes(card) ? card : 'summary';
      const p = $('.yr-picker');
      p.hidden = false;
      p.innerHTML = `<div class="yr-pk">
        <div class="yr-pk-head"><h2>Your card, your call</h2><button type="button" class="yr-btn yr-btn-icon" data-act="closepicker" title="Back to the story" aria-label="Back to the story"><i class="fa-solid fa-xmark"></i></button></div>
        <p class="yr-pk-sub">Nobody else can see any of this until you share it. Customer names are never on a card.</p>
        <div class="yr-pk-cards" role="group" aria-label="Card">${st.d.cards.map((c) => `<button type="button" class="yr-chip" data-pick="${c}">${cardName(c)}</button>`).join('')}</div>
        <div class="yr-pk-cols"><div class="yr-pk-img"><img alt=""></div><div class="yr-pk-opts"></div></div>
        <div class="yr-pk-btns"><button type="button" class="yr-btn yr-btn-plum" data-act="saveall">Save all ${st.d.cards.length} cards</button><button type="button" class="yr-btn yr-btn-plum" data-act="save">Save picture</button><button type="button" class="yr-btn yr-btn-plum" data-act="link"><i class="fa-solid fa-link"></i> Copy link</button><button type="button" class="yr-btn yr-btn-red" data-act="copy">Copy for Discord</button></div>
        <p class="yr-pk-sub">Copy for Discord copies the picture. A link opens a page with just this card, and Discord shows the card under it.</p>
        <div class="yr-pk-links"></div></div>`;
      drawPicker(); drawLinks();
      const x = $('[data-act="closepicker"]', p); if (x) x.focus({ preventScroll: true });
    }
    function drawPicker() {
      root.querySelectorAll('[data-pick]').forEach((b) => { b.classList.toggle('on', b.dataset.pick === st.card); b.setAttribute('aria-pressed', b.dataset.pick === st.card); });
      const opts = options().filter((o) => st.card === 'summary' || o[0] === 'name');
      $('.yr-pk-opts').innerHTML = opts.map(([k, l, v]) => `<label><input type="checkbox" data-field="${k}"${st.fields.includes(k) ? ' checked' : ''}><b>${l}</b><span>${esc(v)}</span></label>`).join('');
      drawPreview();
    }
    function drawPreview() {
      const box = $('.yr-pk-img'); const card = st.card;
      box.classList.add('busy');
      const want = card + fieldsOf(card).join();
      image(card).then((r) => {
        if (!st.picker || st.card + fieldsOf(st.card).join() !== want) return;
        const im = $('img', box); im.src = r.image; im.alt = r.text; box.classList.remove('busy');
      }).catch((e) => toast(e.message, false));
    }
    function drawLinks() {
      const el = $('.yr-pk-links'); if (!el) return;
      const on = Object.keys(st.links);
      el.innerHTML = on.length ? `<h3>Links that are on</h3><ul>${on.map((c) => `<li><b>${cardName(c)}</b><input type="text" readonly value="${esc(st.links[c])}" aria-label="${cardName(c)} link"><button type="button" class="yr-btn yr-btn-plum" data-off="${c}">Turn off</button></li>`).join('')}</ul>
        <p class="yr-pk-sub">A link keeps showing what was switched on when you copied it. Copy it again to update it. Once it's off the page is gone, but a preview already posted in Discord may stay there.</p>` : '';
    }
    function closePicker() {
      st.picker = false; $('.yr-picker').hidden = true; show(st.i);
    }

    // ---- wiring
    root.addEventListener('click', (e) => {
      const off = e.target.closest('[data-off]'); if (off) { busy(off, () => unshare(off.dataset.off)); return; }
      const pick = e.target.closest('[data-pick]'); if (pick) { st.card = pick.dataset.pick; drawPicker(); return; }
      const b = e.target.closest('[data-act]');
      const card = st.picker ? st.card : (st.list[st.i] || {}).card;
      if (b) {
        const a = b.dataset.act;
        if (a === 'next') show(st.i + 1);
        else if (a === 'prev') show(st.i - 1);
        else if (a === 'copy') busy(b, () => copyPicture(card));
        else if (a === 'link') busy(b, () => copyLink(card));
        else if (a === 'save') busy(b, () => savePicture(card));
        else if (a === 'saveall') busy(b, async () => { let n = 0; for (const c of st.d.cards) { if (!await savePicture(c, true)) break; n++; } if (n) toast(`Saved ${n} card${n === 1 ? '' : 's'}`); });
        else if (a === 'picker') openPicker('summary');
        else if (a === 'closepicker') closePicker();
        else if (a === 'sales') { if (host.openSales) host.openSales(); else location.href = host.salesHref || '/'; }
        return;
      }
      const stage = e.target.closest('.yr-stage');   // tap the left third to go back, the rest to go on
      if (stage && !st.picker) {
        const r = stage.getBoundingClientRect();
        if (e.clientX - r.left < r.width / 3) { if (st.i) show(st.i - 1); } else if (st.i < st.list.length - 1) show(st.i + 1);
      }
    });
    root.addEventListener('change', (e) => {
      const c = e.target.closest('[data-field]'); if (!c) return;
      const on = new Set(st.fields); if (c.checked) on.add(c.dataset.field); else on.delete(c.dataset.field);
      st.fields = Object.keys(st.d.fields).filter((k) => on.has(k));
      try { localStorage.setItem(FIELDS_KEY, JSON.stringify(st.fields)); } catch (_) { /* private mode */ }
      drawPreview();
    });
    root.addEventListener('focusin', (e) => { if (e.target.matches('.yr-pk-links input')) e.target.select(); });
    document.addEventListener('keydown', (e) => {
      if (!st.d || !root.clientWidth || e.metaKey || e.ctrlKey || e.altKey || /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName)) return;
      if (st.picker) { if (e.key === 'Escape') { e.preventDefault(); closePicker(); } return; }
      if (e.key === 'ArrowRight' && st.i < st.list.length - 1) show(st.i + 1);
      else if (e.key === 'ArrowLeft' && st.i) show(st.i - 1);
    });
    if (window.ResizeObserver) new ResizeObserver(() => { size(); layout(); }).observe(root.parentElement);
    window.addEventListener('resize', () => { size(); layout(); });
    function size() {   // fill what's left under the page's own header
      if (host.fill) return;
      const top = root.getBoundingClientRect().top + (document.scrollingElement ? document.scrollingElement.scrollTop : 0);
      root.style.height = Math.max(520, window.innerHeight - Math.max(0, top) - (window.innerWidth > 700 ? host.bottom || 12 : 0)) + 'px';
    }
    function message(title, text, btn) {
      root.innerHTML = `<div class="yr-msg"><h2>${title}</h2><p>${text}</p>${btn || ''}</div>`;
    }

    async function load() {
      if (!st.d) root.innerHTML = '<div class="yr-msg"><p>Adding up your year…</p></div>';
      size();
      const r = await host.api('GET', API, {});
      if (!r.ok || !r.data) { message("Couldn't load your year", esc(r.error || 'Try again in a minute.')); return; }
      const d = r.data;
      if (d.mode === 'none') {
        message(`Your ${d.year} is still being written`, 'There are fewer than 5 sales or purchases on your account for this year. They come from your in-game vendor mail, which the desktop app reads and uploads.',
          '<button type="button" class="yr-btn yr-btn-red" data-act="sales">Open My Sales</button>');
        return;
      }
      st.d = d; st.links = d.links || {}; st.img.clear();
      st.fields = Object.keys(d.fields).filter((k) => d.fields[k]);
      try { const f = JSON.parse(localStorage.getItem(FIELDS_KEY) || 'null'); if (Array.isArray(f)) st.fields = Object.keys(d.fields).filter((k) => f.includes(k)); } catch (_) { /* defaults */ }
      st.list = screens(d);
      root.innerHTML = `<button type="button" class="yr-side yr-prev" data-act="prev" aria-label="Previous"><i class="fa-solid fa-chevron-left"></i></button><div class="yr-story"></div><button type="button" class="yr-side yr-next" data-act="next" aria-label="Next"><i class="fa-solid fa-chevron-right"></i></button><div class="yr-picker" hidden></div>`;
      st.picker = false;
      show(0);
    }
    load();
    return { reload: load, relayout: () => { size(); layout(); } };
  }

  // ------------------------------------------------------------ home card ---
  let dlg = null;   // one dialog a page, kept so its pictures don't load twice
  function open(host) {
    const back = document.activeElement;
    if (!dlg) {
      const el = document.createElement('div');
      el.className = 'yr-dlg'; el.hidden = true;
      el.setAttribute('role', 'dialog'); el.setAttribute('aria-modal', 'true'); el.setAttribute('aria-label', 'Your year in review');
      el.innerHTML = '<div class="yr-root"></div><button type="button" class="yr-side yr-x" title="Close" aria-label="Close"><i class="fa-solid fa-xmark"></i></button>';
      document.body.appendChild(el);
      const root = el.firstChild; const x = el.lastChild;
      dlg = { el, x, page: null };
      dlg.close = () => { el.hidden = true; document.documentElement.classList.remove('yr-lock'); if (dlg.back && dlg.back.focus) dlg.back.focus({ preventScroll: true }); };
      x.addEventListener('click', () => dlg.close());
      root.addEventListener('click', (e) => { if (e.target === root) dlg.close(); });   // the dark either side of the story
      el.hidden = false;
      dlg.page = mount(root, Object.assign({}, host, { fill: true }));
      document.addEventListener('keydown', (e) => {
        if (el.hidden || e.defaultPrevented) return;
        if (e.key === 'Escape') { dlg.close(); return; }
        if (e.key !== 'Tab') return;
        const f = [...el.querySelectorAll('button, input, a[href]')].filter((n) => !n.disabled && n.offsetParent);
        const at = f.indexOf(document.activeElement);
        if (at < 0 || (e.shiftKey ? at === 0 : at === f.length - 1)) { e.preventDefault(); (e.shiftKey ? f[f.length - 1] : f[0]).focus(); }
      });
    } else { dlg.el.hidden = false; dlg.page.reload(); }
    dlg.back = back;
    document.documentElement.classList.add('yr-lock');
    dlg.x.focus({ preventScroll: true });
  }

  // host.onHome({ active, hidden, year }) hears where the card stands, so the bell can offer it back
  async function card(el, host) {
    const get = (m, o) => host.api(m, API, o).catch(() => null);
    const tell = (d) => { if (host.onHome) host.onHome(d); };
    const clear = () => { el.hidden = true; el.innerHTML = ''; };
    const r = await get('GET', { params: { home: 1 } });
    const d = r && r.ok && r.data;
    if (!d) { clear(); return; }
    tell(d);
    if (!d.active || d.hidden || !d.total || d.mode === 'none') { clear(); return; }
    const what = d.mode === 'buy' ? 'spent' : 'sold';
    el.innerHTML = `<div class="yr-homewrap"><button type="button" class="yr-home" aria-haspopup="dialog">
      <svg viewBox="0 440 390 200" preserveAspectRatio="xMaxYMid slice" aria-hidden="true">${sun(292, 520, 62, '#FFF0CF') + sun(196, 556, 32, '#EE6C4D', 1) + dunes(['#D9705A', '#B14A55', '#6B2449', '#571B3E'], 0.66, 0.735) + hut(120, 634, 0.5, '#8E3550', '#6B2449', '#43152F') + tower(172, 632, 0.55, '#6B2449', '#571B3E')}</svg>
      <span class="yr-home-txt"><b>${d.name ? `${esc(d.name)}, your` : 'Your'} ${Number(d.year)} is here</b><span>${esc(d.total)} credits ${what}, and the story behind them.</span></span>
      <span class="yr-btn yr-btn-red">See my year</span></button>
      <button type="button" class="yr-hide" title="Hide this" aria-label="Hide this"><i class="fa-solid fa-xmark"></i></button></div>`;
    el.hidden = false;
    el.querySelector('.yr-home').addEventListener('click', () => open(host));
    el.querySelector('.yr-hide').addEventListener('click', async (e) => {
      const b = e.currentTarget; b.disabled = true;
      const h = await get('POST', { data: { action: 'hide' } });
      if (!h || !h.ok) { b.disabled = false; if (host.toast) host.toast("Couldn't hide it. Try again", false); return; }
      clear(); tell(h.data);
      if (host.toast) host.toast('Hidden. You can bring it back from your notifications');
    });
  }
  // put a hidden card back (el is null on pages without one)
  async function restore(el, host) {
    const r = await host.api('POST', API, { data: { action: 'show' } }).catch(() => null);
    if (!r || !r.ok) { if (host.toast) host.toast("Couldn't bring it back. Try again", false); return false; }
    if (el) await card(el, host);
    return true;
  }
  return { mount, open, card, restore };
}());
