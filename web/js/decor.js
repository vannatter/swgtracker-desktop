/* web/js/decor.js — holiday decorations in Home's header band. Date-driven like the
   seasonal logo and the holiday accent bar (app.js), so they turn on and off by
   themselves. A layer behind the greeting and buttons (pointer-events: none);
   reduced-motion keeps it still. The website runs the same file as js/decor.js.

   October: bats drifting across a pale moon (Dustin, 2026-10-27).
   December 1–26: slow snowfall under a twinkling string of lights (Dustin, 2026-12-03) —
   the same window as the holiday logo.
   December 27 – January 2: fireworks bursting over a starry night sky (Dustin, 2026-12-14) —
   one small canvas, a few shells at a time, paused while hidden or scrolled away.
   Preview another season: localStorage.setItem('decor-preview', 'halloween').

     decorMount(hostEl)   // idempotent; call once the header exists
*/
(function () {
  'use strict';

  // one bat: a body and two wings, each wing a group hinged at its shoulder so the
  // wingbeat lifts, then sweeps down folding toward the body (not a whole-shape squash)
  const WING = '<path d="M30 13C25 7 15 5 3 9c4 1.4 5.2 4 4.4 7.4 3-1.8 6.4-1.2 8.4 1.4 1.6-2.4 4.4-3 7-1.6 1.8-2.4 4.6-3 7.2-2z"/>';
  const BAT = '<svg viewBox="0 0 64 32" aria-hidden="true">'
    + `<g class="hd-wing">${WING}</g>`
    + `<g transform="translate(64 0) scale(-1 1)"><g class="hd-wing">${WING}</g></g>`
    + '<ellipse cx="32" cy="16" rx="3.4" ry="6"/><circle cx="32" cy="9.6" r="2.8"/>'
    + '<path d="M29.8 8.6 30.4 4.6 31.6 7.8zM34.2 8.6 33.6 4.6 32.4 7.8z"/></svg>';

  // New Year: rockets climb from the band's foot and burst into sparks that spread,
  // droop under gravity and fade. Bursts keep to the upper band and go dimmer over the
  // greeting (left); a few shells at a time, random gaps so it never reads as a loop.
  const FW_COLORS = ['#ffd36b', '#ff5c5c', '#5dfc8d', '#62b6ff', '#c58bff', '#ffffff', '#ff7fd1', '#ffa24d'];
  const FW_MAX = 5, FW_SPARKS = 240;   // caps: shells in the air at once, sparks on screen

  function fireworks(canvas) {
    const ctx = canvas && canvas.getContext('2d');
    if (!ctx) return () => {};
    const still = !!(window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches);
    const rnd = (a, b) => a + Math.random() * (b - a);
    const pick = (a) => a[Math.floor(Math.random() * a.length)];
    let W = 0, H = 0, raf = 0, last = 0, clock = 0, next = 0.15, inView = true, live = true;
    let shells = [], bursts = [];

    const dimAt = (x) => (W < 600                                        // softer over the greeting
      ? (x < W * 0.75 ? 0.45 : 0.8)                                       // phones: it spans most of the band
      : (x < W * 0.4 ? 0.5 : 0.95));
    const radius = () => Math.max(18, Math.min(44, H * 0.5));

    function size() {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      W = canvas.clientWidth; H = canvas.clientHeight;
      canvas.width = Math.round(W * dpr); canvas.height = Math.round(H * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      if (still) drawStill();
    }

    function burst(x, y) {
      const type = Math.random() < 0.22 ? 'willow' : (Math.random() < 0.3 ? 'ring' : 'peony');
      const used = bursts.reduce((t, b) => t + b.sparks.length, 0);
      let n = type === 'ring' ? 28 : Math.round(rnd(34, 48));
      n = Math.min(n, FW_SPARKS - used);
      if (n < 10) return;
      const R = radius() * rnd(0.65, 1), drag = type === 'willow' ? 2.6 : 3.2;
      const c1 = type === 'willow' ? pick(['#ffcf70', '#fff1c4']) : pick(FW_COLORS);
      const c2 = Math.random() < 0.35 ? pick(FW_COLORS) : c1;               // some shells two-tone
      const crackle = Math.random() < 0.3, dim = dimAt(x), sparks = [];
      for (let i = 0; i < n; i++) {
        const a = (i / n) * Math.PI * 2 + rnd(-0.12, 0.12);
        const v = R * drag * (type === 'ring' ? rnd(0.92, 1) : rnd(0.45, 1));
        sparks.push({
          x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v, age: 0,
          life: type === 'willow' ? rnd(1.8, 2.4) : rnd(1.1, 1.7),
          c: i % 2 ? c2 : c1, w: type === 'willow' ? 1.3 : 1.7,
        });
      }
      bursts.push({ x, y, R, dim, drag, g: type === 'willow' ? 26 : 16, crackle, age: 0, sparks });
    }

    function launch() {
      // mostly the open middle-right; sometimes over the greeting (drawn dimmer there)
      const x = Math.random() < 0.7 ? rnd(0.42, 0.97) * W : rnd(0.04, 0.42) * W;
      const ty = rnd(0.22, 0.42) * H;
      const x0 = x + rnd(-12, 12), y0 = H + 4;
      shells.push({ x0, y0, x: x0, y: y0, tx: x, ty, t: 0, T: rnd(0.7, 1.1), trail: [] });
    }

    function step(dt) {
      for (const s of shells) {
        s.t += dt;
        const k = Math.min(s.t / s.T, 1), e = 1 - (1 - k) * (1 - k);    // eases out: slows near the top
        s.trail.push(s.x, s.y);
        if (s.trail.length > 12) s.trail.splice(0, 2);
        s.x = s.x0 + (s.tx - s.x0) * e; s.y = s.y0 + (s.ty - s.y0) * e;
        if (k >= 1) { s.done = true; burst(s.x, s.y); }
      }
      shells = shells.filter((s) => !s.done);
      for (const b of bursts) {
        b.age += dt;
        const f = Math.exp(-b.drag * dt);
        for (const p of b.sparks) {
          p.age += dt;
          p.vx *= f; p.vy = p.vy * f + b.g * dt;
          p.x += p.vx * dt; p.y += p.vy * dt;
        }
        b.sparks = b.sparks.filter((p) => p.age < p.life);
      }
      bursts = bursts.filter((b) => b.sparks.length);
    }

    function draw() {
      ctx.clearRect(0, 0, W, H);
      ctx.globalCompositeOperation = 'lighter';
      ctx.lineCap = 'round';
      for (const s of shells) {
        const dim = dimAt(s.x), tr = s.trail;
        ctx.strokeStyle = '#ffe6b0'; ctx.lineWidth = 1.2;
        tr.push(s.x, s.y);                                                 // the trail runs up to the head
        for (let i = 2; i < tr.length; i += 2) {
          ctx.globalAlpha = dim * 0.6 * (i / tr.length);
          ctx.beginPath(); ctx.moveTo(tr[i - 2], tr[i - 1]); ctx.lineTo(tr[i], tr[i + 1]); ctx.stroke();
        }
        tr.length -= 2;
        ctx.globalAlpha = dim; ctx.fillStyle = '#fff6dc';
        ctx.beginPath(); ctx.arc(s.x, s.y, 1.3, 0, Math.PI * 2); ctx.fill();
      }
      for (const b of bursts) {
        if (b.age < 0.25) {                                                // the bloom of the break
          const r = b.R * 0.7, g = ctx.createRadialGradient(b.x, b.y, 0, b.x, b.y, r);
          g.addColorStop(0, 'rgba(255, 244, 214, .9)'); g.addColorStop(1, 'rgba(255, 244, 214, 0)');
          ctx.globalAlpha = b.dim * 0.4 * (1 - b.age / 0.25); ctx.fillStyle = g;
          ctx.beginPath(); ctx.arc(b.x, b.y, r, 0, Math.PI * 2); ctx.fill();
        }
        for (const p of b.sparks) {
          const k = p.age / p.life;
          let a = Math.pow(1 - k, 1.2) * b.dim;
          if (b.crackle && k > 0.6 && Math.random() < 0.45) a *= 0.2;      // glitter as it dies
          ctx.globalAlpha = a; ctx.strokeStyle = p.c; ctx.lineWidth = p.w;
          ctx.beginPath(); ctx.moveTo(p.x - p.vx * 0.06, p.y - p.vy * 0.06); ctx.lineTo(p.x, p.y); ctx.stroke();
        }
      }
      ctx.globalAlpha = 1;
      ctx.globalCompositeOperation = 'source-over';
    }

    function drawStill() {
      // reduced motion: three bursts caught mid-bloom
      shells = []; bursts = [];
      [[0.56, 0.3], [0.76, 0.22], [0.9, 0.36]].forEach(([fx, fy]) => burst(fx * W, fy * H));
      for (let i = 0; i < 27; i++) step(1 / 60);
      bursts.forEach((b) => { b.age = 1; });                              // no bloom flash
      draw();
      bursts = [];
    }

    function frame(t) {
      raf = 0;
      if (!canvas.isConnected) return stop();
      const dt = Math.max(0, Math.min((t - last) / 1000, 0.05));
      last = t; clock += dt;
      if (W && clock >= next && shells.length + bursts.length < FW_MAX) {
        launch();
        next = clock + (Math.random() < 0.25 ? rnd(0.12, 0.35) : rnd(0.45, 1.5));   // now and then a quick pair
      }
      step(dt); draw();
      raf = requestAnimationFrame(frame);
    }

    function sync() {
      if (live && !canvas.isConnected) return stop();
      const run = live && !still && inView && !document.hidden;
      if (run && !raf) { last = performance.now(); raf = requestAnimationFrame(frame); }
      else if (!run && raf) { cancelAnimationFrame(raf); raf = 0; }
    }

    const ro = window.ResizeObserver ? new ResizeObserver(size) : null;
    const io = window.IntersectionObserver
      ? new IntersectionObserver((es) => { inView = es[es.length - 1].isIntersecting; sync(); }) : null;
    if (ro) ro.observe(canvas); else window.addEventListener('resize', size);
    if (io) io.observe(canvas);
    document.addEventListener('visibilitychange', sync);

    function stop() {
      live = false;
      if (raf) cancelAnimationFrame(raf);
      raf = 0;
      if (ro) ro.disconnect(); else window.removeEventListener('resize', size);
      if (io) io.disconnect();
      document.removeEventListener('visibilitychange', sync);
    }

    size();
    if (!still && W) {                                                   // open on a sky already going
      launch(); shells[0].t = shells[0].T * 0.98;
      launch(); shells[1].t = shells[1].T * 0.4;
      step(0.25);
    }
    sync();
    return stop;
  }

  const SEASONS = {
    halloween: {
      when: (m) => m === 10,
      html() {
        // the moon half-hidden by slow clouds (Dustin), then the bats
        const wisps = [[4, 70, 0], [16, 92, -38], [26, 60, -70], [10, 110, -20]]   // [top px, seconds, delay]
          .map(([t, d, dl], k) => `<div class="hd-wisp" style="--wt:${t}px;--wd:${d}s;--wdl:${dl}s;--ww:${180 + k * 30}px"></div>`).join('');
        const n = 7, out = [`<div class="hd-sky"><div class="hd-moon"></div>${wisps}</div>`];
        for (let i = 0; i < n; i++) {
          const size = 18 + Math.round(Math.random() * 20);        // 18–38px wide
          const top = 4 + Math.round(Math.random() * 40);          // % down the band (upper part — the band fades to page below)
          const dur = 26 + Math.round(Math.random() * 30);         // seconds per crossing
          const delay = -Math.round(Math.random() * dur);          // spread out from the start
          const flap = (0.22 + Math.random() * 0.18).toFixed(2);   // wingbeat
          const bob = (4 + Math.random() * 8).toFixed(1);          // px of rise and fall
          out.push(`<span class="hd-bat" style="--x:${Math.round(Math.random() * 90)}%;--sz:${size}px;--top:${top}%;--dur:${dur}s;--delay:${delay}s;--flap:${flap}s;--bob:${bob}px;--o:${(0.75 + Math.random() * 0.25).toFixed(2)}">`
            + `<span class="hd-bat-bob">${BAT}</span></span>`);
        }
        return out.join('');
      },
    },
    christmas: {
      when: (m, d) => m === 12 && d <= 26,
      html() {
        const out = [];
        // the light string: a wire sagging in drapes along the top, bulbs hung on it
        const drapes = 8, perDrape = 4, sag = 10, top = 3;
        const w = 1000 / drapes;
        let path = `M0 ${top}`;
        for (let k = 0; k < drapes; k++) path += ` Q${(k + 0.5) * w} ${top + sag * 2} ${(k + 1) * w} ${top}`;
        out.push(`<svg class="hd-wire" viewBox="0 0 1000 ${top + sag * 2}" preserveAspectRatio="none"><path d="${path}"/></svg>`);
        const colors = ['r', 'g', 'y', 'b'];
        const n = drapes * perDrape;
        for (let i = 0; i < n; i++) {
          const u = ((i % perDrape) + 0.5) / perDrape;             // position inside its drape
          const y = top + sag * 4 * u * (1 - u);                     // on the wire's curve
          const dur = (1.6 + Math.random() * 1.8).toFixed(2);
          out.push(`<span class="hd-bulb hd-bulb-${colors[i % colors.length]}" style="left:${(((i + 0.5) / n) * 100).toFixed(2)}%;top:${y.toFixed(1)}px;--tw:${dur}s;--twd:-${(Math.random() * dur).toFixed(2)}s"></span>`);
        }
        // snow: soft flakes falling with a little sideways sway, near ones bigger and quicker
        for (let i = 0; i < 46; i++) {
          const near = Math.random();
          const size = (1.6 + near * 3.4).toFixed(1);               // 1.6–5px
          const dur = Math.round(16 - near * 8 + Math.random() * 4); // 8–20s per fall
          out.push(`<span class="hd-flake" style="left:${(Math.random() * 100).toFixed(1)}%;--fs:${size}px;--fd:${dur}s;--fdl:-${(Math.random() * dur).toFixed(1)}s;--fo:${(0.45 + near * 0.5).toFixed(2)};--sw:${(6 + Math.random() * 14).toFixed(0)}px;--swd:${(2.5 + Math.random() * 3).toFixed(1)}s;--fy:${(10 + Math.random() * 80).toFixed(0)}%">`
            + '<span class="hd-flake-sway"></span></span>');
        }
        return out.join('');
      },
    },
    newyear: {
      when: (m, d) => (m === 12 && d >= 27) || (m === 1 && d <= 2),   // wraps the year
      html() {
        // a deep night sky with a few faint stars, then the fireworks canvas over it
        const out = ['<div class="hd-night"></div>'];
        for (let i = 0; i < 16; i++) {
          const dur = (2.4 + Math.random() * 3).toFixed(1);
          out.push(`<span class="hd-star" style="left:${(Math.random() * 100).toFixed(1)}%;top:${(4 + Math.random() * 46).toFixed(0)}%;--ss:${(1 + Math.random() * 1.2).toFixed(1)}px;--st:${dur}s;--std:-${(Math.random() * dur).toFixed(1)}s;--so:${(0.35 + Math.random() * 0.45).toFixed(2)}"></span>`);
        }
        out.push('<canvas class="hd-fw"></canvas>');
        return out.join('');
      },
      start: (layer) => fireworks(layer.querySelector('.hd-fw')),
    },
  };

  function pickSeason(now = new Date()) {
    let preview = '';
    try { preview = localStorage.getItem('decor-preview') || ''; } catch (_) { /* private mode */ }
    if (preview && SEASONS[preview]) return preview;
    const m = now.getMonth() + 1, d = now.getDate();
    return Object.keys(SEASONS).find((k) => SEASONS[k].when(m, d)) || '';
  }

  function decorMount(host) {
    // already mounted: leave it (an animated season stops itself once its layer leaves the page)
    if (!host || host.querySelector(':scope > .hd-layer')) return;
    const key = pickSeason();
    if (!key) return;
    const layer = document.createElement('div');
    layer.className = `hd-layer hd-${key}`;
    layer.setAttribute('aria-hidden', 'true');
    layer.innerHTML = SEASONS[key].html();
    host.prepend(layer);
    if (SEASONS[key].start) SEASONS[key].start(layer);   // canvas seasons run their own loop
  }

  window.decorMount = decorMount;
})();
