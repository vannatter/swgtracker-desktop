/* web/js/decor.js — seasonal decorations in Home's header band. Date-driven like the
   seasonal logo and the holiday accent bar (app.js), so they turn on and off by
   themselves. A layer behind the greeting and buttons (pointer-events: none);
   reduced-motion keeps it still. The website runs the same file as js/decor.js.

   October: bats drifting across a pale moon (Dustin, 2026-10-27).
   December 1–26: slow snowfall under a twinkling string of lights (Dustin, 2026-12-03) —
   the same window as the holiday logo.
   December 27 – January 2: fireworks bursting over a starry night sky (Dustin, 2026-12-14) —
   one small canvas, a few shells at a time, paused while hidden or scrolled away.
   The rest of the year (2026-12-14): a few small holidays, otherwise quiet weather for the
   season — snow, showers and rainbows, blossoms, sunshine and fireflies, storms, leaves,
   fog. The day's weather is rolled from the local date, so everyone sees the same sky all
   day and a refresh doesn't change it. Holidays always win over the weather.

   Preview: localStorage 'decor-preview' = '<look>[:<weather>][:<time of day>][:@YYYY-MM-DD[Thh]]'
     'halloween'            a look, with today's weather roll
     'spring:rainbow'       force a weather (see each look's `weather` below)
     'summer:clear:evening' force the time of day: morning | day | evening | night
     '@2027-04-28T07'       no look: run the real calendar for that date and hour
   Dev pickers use decorMount.previews() / setPreview(key) / clearPreview() — no reload.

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

  // opt (July's lighter show): { max: shells at once, sparks: spark cap, gap: × the wait between launches }
  function fireworks(canvas, opt = {}) {
    const MAX = opt.max || FW_MAX, SPARKS = opt.sparks || FW_SPARKS, GAP = opt.gap || 1;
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
      n = Math.min(n, SPARKS - used);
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
      if (W && clock >= next && shells.length + bursts.length < MAX) {
        launch();
        next = clock + GAP * (Math.random() < 0.25 ? rnd(0.12, 0.35) : rnd(0.45, 1.5));   // now and then a quick pair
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

  // ---- year-round weather (2026-12-14) ------------------------------------------------
  // Each look is a list of parts: [name, options]. A part writes its markup (CSS does the
  // moving, transform + opacity only) and may run something: the spring shower cycle, or
  // the fireworks canvas. Quieter than the holidays: fewer pieces, lower opacity.
  const TODS = ['morning', 'day', 'evening', 'night'];
  const todOf = (h) => (h >= 5 && h < 11 ? 'morning' : h >= 11 && h < 18 ? 'day' : h >= 18 && h < 22 ? 'evening' : 'night');
  const R = (a, b) => a + Math.random() * (b - a);
  const f = (v, n = 1) => v.toFixed(n);
  const pickR = (a) => a[Math.floor(Math.random() * a.length)];
  const reduced = () => !!(window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches);

  // the day's dice: FNV-1a of the local date, then mulberry32 — same numbers all day for everyone
  function dayRng(y, m, d) {
    let h = 2166136261;
    const s = `${y}-${m}-${d}`;
    for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
    return () => {
      h = (h + 0x6D2B79F5) | 0;
      let t = Math.imul(h ^ (h >>> 15), 1 | h);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  // how far through a stretch of the calendar a day is, 0–1 (month*100 + day; no year wrap needed)
  const dayNo = (md) => Date.UTC(2001, Math.floor(md / 100) - 1, md % 100) / 864e5;
  const through = (md, a, b) => Math.min(1, Math.max(0, (dayNo(md) - dayNo(a)) / (dayNo(b) - dayNo(a))));
  // spring's meadow comes up through the season: short with buds in March, full by June
  const springGrass = (c) => { const g = through(c.md, 320, 619); return ['grass', { grow: g, flowers: 0.12 + 0.25 * g, sprout: true }]; };

  // something that drifts across the band (petal, leaf, heart, confetti): an outer span on
  // a straight path (x0,y0 → x1,y1, in cqw/cqh of the band), a sway inside it, then a spin
  function drifter(cls, o, inner) {
    const v = {
      dd: `${f(o.dur)}s`, ddl: `-${f(Math.random() * o.dur)}s`, o: f(o.op, 2), sz: `${f(o.size)}px`,
      x0: o.x0, y0: o.y0, x1: o.x1, y1: o.y1,
      sx: `${f(R(2, 96))}cqw`, sy: `${f(R(12, 70))}cqh`,                  // still frame: scattered
      sw: `${f(R(3, 9))}px`, swd: `${f(R(1.8, 3.6))}s`, rot: `${f(R(6, 18))}deg`,
      sd: `${f(R(3, 7))}s`, r0: `${Math.round(R(0, 360))}deg`, c: o.color || '',
    };
    const style = Object.keys(v).filter((k) => v[k] !== '').map((k) => `--${k}:${v[k]}`).join(';');
    return `<span class="hd-drift ${cls}" style="${style}"><span class="hd-swing"><span class="hd-spin">${inner || ''}</span></span></span>`;
  }

  const HEART = '<svg viewBox="0 0 24 22" aria-hidden="true"><path d="M12 21C5.2 15.6 1 12 1 7.2A5.6 5.6 0 0 1 12 5.4a5.6 5.6 0 0 1 11 1.8C23 12 18.8 15.6 12 21z"/></svg>';
  const LEAF = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 1C6.5 5 3.6 10 4.4 15.4 5 19.4 8 22 12 23c4-1 7-3.6 7.6-7.6C20.4 10 17.5 5 12 1z"/><path class="hd-vein" d="M12 4v19"/></svg>';
  const LEAF_COLORS = ['#d9822b', '#c4561f', '#e3b23c', '#a8452a', '#b8742f', '#8f3b22'];
  // dandelion seed: a fine stem under an umbrella of filaments (with a dot at each tip)
  const SEED = (() => {
    const rays = [];
    for (let i = 0; i <= 10; i++) {
      const a = Math.PI * (1.05 + 0.9 * (i / 10)), x = 12 + 10 * Math.cos(a), y = 9 + 8 * Math.sin(a);
      rays.push(`M12 9L${x.toFixed(1)} ${y.toFixed(1)}`);
    }
    return `<svg viewBox="0 0 24 30" aria-hidden="true"><path class="hd-seed-f" d="${rays.join('')}"/><path class="hd-seed-s" d="M12 9V27"/><ellipse cx="12" cy="27.5" rx="1.1" ry="1.8"/></svg>`;
  })();
  const CONFETTI = ['#ffd36b', '#ff6b6b', '#5dfc8d', '#62b6ff', '#c58bff', '#ff7fd1', '#ffffff'];

  const PARTS = {
    // a wash over the band: night, evening, dusk, space or storm
    tint: { html: (o) => `<div class="hd-tint hd-tint-${o.kind}"></div>` },

    stars: {
      html(o) {
        const out = [];
        for (let i = 0; i < o.n; i++) {
          const dur = R(2.4, 5.4);
          out.push(`<span class="hd-star" style="left:${f(R(0, 100))}%;top:${Math.round(R(4, 55))}%;--ss:${f(R(0.9, 1.9))}px;--st:${f(dur)}s;--std:-${f(Math.random() * dur)}s;--so:${f(R(0.25, 0.6), 2)}"></span>`);
        }
        return out.join('');
      },
    },

    // light snow: Christmas's flakes, fewer, smaller, slower and fainter
    snow: {
      html(o) {
        const out = [];
        for (let i = 0; i < o.n; i++) {
          const near = Math.random();
          const dur = Math.round(24 - near * 9 + R(0, 6));             // 15–30s per fall
          out.push(`<span class="hd-flake" style="left:${f(R(0, 100))}%;--fs:${f(1.4 + near * 2.4)}px;--fd:${dur}s;--fdl:-${f(Math.random() * dur)}s;--fo:${f((0.3 + near * 0.35) * (o.op || 1), 2)};--sw:${Math.round(R(5, 14))}px;--swd:${f(R(2.5, 5))}s;--fy:${Math.round(R(10, 85))}%">`
            + '<span class="hd-flake-sway"></span></span>');
        }
        return out.join('');
      },
    },

    // rain: thin slanted streaks; kind drizzle | shower | storm. A shower may come and go
    // (o.cycle) and end in a rainbow (o.bow) — the cycle runs on the layer's 1s tick.
    rain: {
      html(o) {
        const k = { drizzle: [20, 5, 8, 1.4, 2, 0.16, 0.26], shower: [32, 10, 15, 0.7, 1, 0.2, 0.32], storm: [46, 13, 18, 0.55, 0.8, 0.26, 0.38] }[o.kind || 'shower'];
        const out = ['<div class="hd-rain">'];
        for (let i = 0; i < k[0]; i++) {
          const dur = R(k[3], k[4]);
          out.push(`<span class="hd-drop" style="left:${f(R(-2, 112))}%;--rl:${Math.round(R(k[1], k[2]))}px;--rd:${f(dur, 2)}s;--rdl:-${f(Math.random() * dur, 2)}s;--ro:${f(R(k[5], k[6]), 2)};--sy:${Math.round(R(0, 80))}%"></span>`);
        }
        out.push('</div>');
        if (o.bow) out.push('<div class="hd-rainbow"></div>');
        return out.join('');
      },
      run(layer, o, ctx) {
        const arc = layer.querySelector('.hd-rainbow');
        if (ctx.still) { if (arc) arc.classList.add('is-on'); return null; }   // still frame: the arc, a few drops
        if (!o.cycle) return null;
        const rain = layer.querySelector('.hd-rain');
        let phase = 'rain', left = ctx.preview ? 6 : R(80, 150), dry = 0, first = true;
        const wet = (on) => {
          if (on) { rain.classList.remove('is-gone'); void rain.offsetWidth; rain.classList.remove('is-off'); dry = 0; }
          else rain.classList.add('is-off');
        };
        return () => {                                                    // once a second while running
          if (phase !== 'rain' && ++dry === 7) rain.classList.add('is-gone');   // faded out: stop its animations
          if (--left > 0) return;
          if (phase === 'rain') {
            wet(false);
            if (arc && (first || Math.random() < 0.5)) { arc.classList.add('is-on'); phase = 'bow'; left = 8 + 60; }   // fade in, hold a minute
            else { phase = 'dry'; left = R(60, 140); }
            first = false;
          } else if (phase === 'bow') { arc.classList.remove('is-on'); phase = 'dry'; left = 10 + R(50, 120); }
          else { wet(true); phase = 'rain'; left = R(80, 150); }
        };
      },
    },

    // summer storms: a rare soft brightening from the top — one slow pulse and a faint echo,
    // two out-of-step timers so it never settles into a beat; none at all for reduced motion
    lightning: {
      html: () => [41, 67].map((d) => `<div class="hd-flash" style="--fl:${d}s;--fld:-${f(R(0, d * 0.8))}s"></div>`).join(''),
    },

    hearts: {
      html(o) {
        const out = [];
        for (let i = 0; i < o.n; i++) {
          const x = R(4, 96);
          out.push(drifter('hd-heart', {
            dur: R(14, 22), op: R(0.3, 0.5), size: R(8, 14),
            x0: `${f(x)}cqw`, y0: 'calc(100cqh + 12px)', x1: `calc(${f(x)}cqw + ${Math.round(R(-20, 40))}px)`, y1: '-20px',
          }, HEART));
        }
        return out.join('');
      },
    },

    // blossom petals riding a light breeze left → right, settling as they go
    petals: {
      html(o) {
        const out = [];
        for (let i = 0; i < o.n; i++) {
          const x = R(-25, 85);
          out.push(drifter('hd-petal', {
            dur: R(9, 15), op: R(0.75, 0.95), size: R(4, 7), color: pickR(['#ff9fc0', '#ffb3cc', '#ff8fb5', '#ffc9dc']),    // small, pink enough to read as blossoms on the dark band
            x0: `${f(x)}cqw`, y0: '-10px', x1: `${f(x + R(18, 36))}cqw`, y1: 'calc(100cqh + 10px)',
          }));
        }
        return out.join('');
      },
    },

    // dandelion seeds: drifting sideways on the breeze, rising and settling, rocking gently
    seeds: {
      html(o) {
        const out = [];
        for (let i = 0; i < o.n; i++) {
          const x = R(-30, 60), y = R(15, 75);
          out.push(drifter('hd-seed', {
            dur: R(16, 26), op: R(0.75, 0.95), size: R(9, 13),
            x0: `${f(x)}cqw`, y0: `${f(y)}cqh`, x1: `${f(x + R(45, 70))}cqw`, y1: `${f(y + R(-35, 10))}cqh`,
          }, SEED));
        }
        return out.join('');
      },
    },

    // falling leaves, tumbling; o.wind sends them sideways faster (November)
    leaves: {
      html(o) {
        const out = [];
        for (let i = 0; i < o.n; i++) {
          const x = o.wind ? R(-40, 70) : R(-10, 90);
          out.push(drifter('hd-leaf', {
            dur: o.wind ? R(6, 10) : R(9, 15), op: R(0.6, 0.85), size: R(5, 8), color: pickR(LEAF_COLORS),
            x0: `${f(x)}cqw`, y0: '-14px', x1: `${f(x + (o.wind ? R(40, 70) : R(8, 28)))}cqw`, y1: 'calc(100cqh + 14px)',
          }, LEAF));
        }
        return out.join('');
      },
    },

    // morning fog: long low wisps hugging the bottom edge, over the grass, creeping across
    // left to right (evenly staggered so a few are always in view)
    fog: {
      html: () => { const n = 5; return Array.from({ length: n }, (_, k) => { const d = R(55, 85); return `<span class="hd-fog" style="bottom:${Math.round(R(0, 14))}px;--fw:${Math.round(R(30, 55))}cqw;--fh:${Math.round(R(18, 30))}px;--fgd:${f(d)}s;--fgdl:-${f(d * (k + R(0, 0.6)) / n)}s;--fgo:${f(R(0.35, 0.55), 2)};--fs:${f(k * 22 - 10)}cqw"></span>`; }).join(''); },
    },

    // summer daytime: a warm glow off the top right and a few slow light rays
    sun: {
      html() {
        const out = ['<div class="hd-sun"></div><div class="hd-rays">'];
        [118, 132, 146, 160, 172].forEach((a) => {
          const d = R(14, 24);
          out.push(`<span class="hd-ray" style="--ra:${f(a + R(-4, 4))}deg;--rw:${Math.round(R(320, 560))}px;--rh:${Math.round(R(34, 70))}px;--rd:${f(d)}s;--rdl:-${f(Math.random() * d)}s;--rop:${f(R(0.5, 1), 2)}"></span>`);
        });
        out.push('</div>');
        return out.join('');
      },
    },

    // meadow: grass and a few wildflowers in shadow along the bottom edge, swaying in the
    // breeze — each blade bends from its root, and a slow wave rolls across left to right.
    // o.grow (0–1) is how far into the season it is: spring starts short with buds and fills
    // in toward June; o.sprout makes each clump rise from the ground when the band appears.
    grass: {
      html(o) {
        const out = [], FLOWERS = [['#eceae4', '#d9b44a'], ['#e3c35a', '#7a5a2a'], ['#d690b8', '#f0d27a'], ['#a99ae0', '#f0d27a'], ['#e0907e', '#f0d27a']];
        const n = o.n || 30, wave = o.storm ? 2.5 : o.breezy ? 4.5 : 7, g = o.grow ?? 1, tall = 0.4 + 0.6 * g;
        for (let i = 0; i < n; i++) {
          const x = (i + R(-0.3, 0.3)) * (100 / n), paths = [];
          const blades = 4 + Math.floor(R(0, 4));
          for (let b = 0; b < blades; b++) {
            const sc = o.scraggly, bx = R(4, 36), h = R(12, 36) * tall, lean = (sc ? R(-12, 12) : R(-7, 7)) * tall;
            const d = o.storm ? R(0.9, 1.5) : o.breezy ? R(1.8, 2.6) : R(3.2, 5), w = sc ? R(0.6, 1.1) : 1.4;
            const del = -(d - (x / 100) * wave % d) - R(0, 0.6);
            const st = `style="--bd:${f(d)}s;--bdl:${f(del)}s;--ba:${f(o.storm ? R(12, 20) : o.breezy ? R(7, 12) : R(3, 7))}deg"`;
            if (sc && Math.random() < 0.4) {                             // a dead blade, snapped and folded over near the top
              const mx = bx + lean * 0.6, my = 30 - h * R(0.6, 0.85), tx = mx + (lean >= 0 ? 1 : -1) * R(4, 9), ty = my + R(2, 7);
              paths.push(`<path class="hd-blade" ${st} d="M${f(bx - w)} 30L${f(mx - 0.4)} ${f(my)}L${f(tx)} ${f(ty)}L${f(mx + 0.5)} ${f(my + 1.3)}L${f(bx + w)} 30Z"/>`);
            } else {
              paths.push(`<path class="hd-blade" ${st} d="M${f(bx - w)} 30Q${f(bx + lean * 0.3)} ${f(30 - h * 0.6)} ${f(bx + lean)} ${f(30 - h)}Q${f(bx + lean * 0.3 + w * 0.6)} ${f(30 - h * 0.55)} ${f(bx + w)} 30Z"/>`);
            }
          }
          if (Math.random() < (o.flowers ?? 0.3)) {                    // a wildflower on a taller stem
            const fx = R(10, 30), h = R(26, 40) * tall, [pc, cc] = pickR(FLOWERS), d = o.storm ? R(1, 1.7) : R(3.6, 5.2), cy = 30 - h;
            const leaf = `<path class="hd-stem-leaf" d="M${f(fx + 0.4)} ${f(30 - h * 0.45)}q3 -1.2 4.2 -3.6q-3 0.4 -4.2 3.6Z"/>`;
            let head;
            if (g < 0.2) {                                              // early spring (before ~Apr 8): a closed bud
              head = `<ellipse cx="${f(fx)}" cy="${f(cy)}" rx="1.1" ry="1.8" fill="${pc}"/>`;
            } else {                                                    // five round petals around a centre
              const pr = R(1.4, 1.9), rot = R(0, 72);
              head = [0, 1, 2, 3, 4].map((k) => `<ellipse cx="${f(fx + pr)}" cy="${f(cy)}" rx="${f(pr)}" ry="${f(pr * 0.62)}" transform="rotate(${f(rot + k * 72)} ${f(fx)} ${f(cy)})" fill="${pc}"/>`).join('')
                + `<circle cx="${f(fx)}" cy="${f(cy)}" r="${f(pr * 0.55)}" fill="${cc}"/>`;
            }
            paths.push(`<g class="hd-blade" style="--bd:${f(d)}s;--bdl:-${f(Math.random() * d)}s;--ba:${f(o.storm ? R(14, 24) : R(4, 8))}deg"><path class="hd-stem" d="M${f(fx)} 30Q${f(fx + 1)} ${f(30 - h / 2)} ${f(fx)} ${f(cy)}"/>${leaf}${head}</g>`);
          }
          const sp = o.sprout ? ` hd-sprout" style="left:${f(x - 1)}%;--sp:${f(R(2.2, 3.4))}s;--spd:${f(0.2 + (x / 100) * 1.6 + R(0, 0.4))}s` : `" style="left:${f(x - 1)}%`;
          out.push(`<svg class="hd-grass${sp}" viewBox="0 0 40 30" aria-hidden="true">${paths.join('')}</svg>`);
        }
        return out.join('');
      },
    },

    // northern lights (summer nights): a soft haze across the top of the band, its colours
    // sliding slowly between green and purple — two layers drifting at different speeds
    aurora: { html: () => `<div class="hd-aurora" style="--adl:-${f(R(0, 40))}s"></div><div class="hd-aurora hd-aurora-b" style="--adl:-${f(R(0, 60))}s"></div>` },

    // fireflies: wandering points that glow and fade, mostly away from the greeting
    fireflies: {
      html(o) {
        const out = [];
        for (let i = 0; i < o.n; i++) {
          const w = () => `${Math.round(R(-30, 30))}px`, d = R(9, 16), b = R(3, 6);
          out.push(`<span class="hd-ffly" style="left:${f(Math.random() < 0.75 ? R(35, 98) : R(4, 35))}%;top:${Math.round(R(25, 85))}%;`
            + `--w1x:${w()};--w1y:${w()};--w2x:${w()};--w2y:${w()};--w3x:${w()};--w3y:${w()};--fd:${f(d)}s;--fdl:-${f(Math.random() * d)}s;--fb:${f(b)}s;--fbd:-${f(Math.random() * b)}s;--fo:${f(R(0.55, 0.9), 2)}"></span>`);
        }
        return out.join('');
      },
    },

    // shooting stars: each crosses in under a second, then waits out the rest of its cycle
    meteors: {
      html(o) {
        const out = [];
        for (let i = 0; i < o.n; i++) {
          const d = o.rare ? R(28, 50) : R(9, 20);                          // rare: a lone streak now and then
          out.push(`<span class="hd-meteor${i ? '' : ' hd-keep'}" style="left:${f(R(40, 96))}%;top:${Math.round(R(12, 40))}%;--md:${f(d)}s;--mdl:-${f(Math.random() * d)}s"><span></span></span>`);
        }
        return out.join('');
      },
    },

    // May 4: lightspeed — streaks stretching out from a point right of centre
    lightspeed: {
      html(o) {
        const out = ['<div class="hd-warp-glow"></div><div class="hd-warp">'];
        for (let i = 0; i < o.n; i++) {
          const d = R(1.4, 2.6);
          out.push(`<span class="hd-ls" style="--a:${f((i / o.n) * 360 + R(-5, 5))}deg"><span style="--lw:${Math.round(R(90, 200))}px;--lr:${Math.round(R(420, 720))}px;--ls:${Math.round(R(30, 260))}px;--ld:${f(d, 2)}s;--ldl:-${f(Math.random() * d, 2)}s;--lo:${f(R(0.35, 0.7), 2)}"></span></span>`);
        }
        out.push('</div>');
        return out.join('');
      },
    },

    // June 26: a light confetti drift for SWG's birthday
    confetti: {
      html(o) {
        const out = [];
        for (let i = 0; i < o.n; i++) {
          const x = R(0, 100);
          out.push(drifter('hd-confetti', {
            dur: R(8, 13), op: R(0.5, 0.75), size: R(4, 6), color: pickR(CONFETTI),
            x0: `${f(x)}cqw`, y0: '-10px', x1: `calc(${f(x)}cqw + ${Math.round(R(-50, 50))}px)`, y1: 'calc(100cqh + 10px)',
          }));
        }
        return out.join('');
      },
    },

    // July: the New Year fireworks, fewer shells and longer gaps
    fireworks: {
      html: () => '<canvas class="hd-fw"></canvas>',
      run(layer, o) { fireworks(layer.querySelector('.hd-fw'), o); return null; },
    },
  };

  // keeps a weather layer cheap: its CSS animations pause (and its 1s tick holds) while the
  // page is hidden or the band is scrolled away; all of it is let go once the layer leaves
  function watch(layer, tick) {
    let inView = true, live = true, timer = 0;
    const host = layer.parentNode;
    function sync() {
      if (!live) return;
      if (!layer.isConnected) return stop();
      const run = inView && !document.hidden;
      layer.classList.toggle('hd-paused', !run);
      if (run && tick && !timer) timer = setInterval(() => (layer.isConnected ? tick() : stop()), 1000);
      else if (!run && timer) { clearInterval(timer); timer = 0; }
    }
    const io = window.IntersectionObserver
      ? new IntersectionObserver((es) => { inView = es[es.length - 1].isIntersecting; sync(); }) : null;
    const mo = window.MutationObserver && host ? new MutationObserver(sync) : null;   // the layer was removed
    if (io) io.observe(layer);
    if (mo) mo.observe(host, { childList: true });
    document.addEventListener('visibilitychange', sync);
    function stop() {
      live = false;
      if (timer) clearInterval(timer);
      timer = 0;
      if (io) io.disconnect();
      if (mo) mo.disconnect();
      document.removeEventListener('visibilitychange', sync);
    }
    sync();
    return stop;
  }

  const SEASONS = {
    // the site's own birthday: swgtracker.com was registered Dec 1, 2021 (whois) —
    // first in the table so it wins over Christmas for the day
    birthday: {
      label: 'SWG Tracker birthday (Dec 1)',
      when: (m, d) => m === 12 && d === 1,
      look: () => [['tint', { kind: 'night' }], ['stars', { n: 12 }], ['fireworks', { max: 4, sparks: 200, gap: 1.2 }], ['confetti', { n: 14 }]],
    },
    halloween: {
      label: 'Halloween (Oct 15–31)',
      when: (m, d) => m === 10 && d >= 15,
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
        out.push(PARTS.grass.html({ flowers: 0 }));                  // black grass along the foot, swaying
        return out.join('');
      },
    },
    christmas: {
      label: 'Christmas (Dec 1–26)',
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
      label: 'New Year (Dec 27 – Jan 2)',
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

    // ---- small holidays: they win over the weather (table order is priority) ----
    love: {
      label: 'Love Day (Feb 10–16)',
      when: (m, d) => m === 2 && d >= 10 && d <= 16,
      look: () => [['hearts', { n: 6 }]],
    },
    may4: {
      label: 'May 4th — lightspeed',
      when: (m, d) => m === 5 && d === 4,
      look: () => [['tint', { kind: 'space' }], ['stars', { n: 14 }], ['lightspeed', { n: 34 }]],
    },
    launch: {
      label: 'SWG launch anniversary (Jun 26)',
      when: (m, d) => m === 6 && d === 26,
      look: () => [['confetti', { n: 22 }]],
    },
    july: {
      label: 'Summer fireworks (Jul 1–5)',
      when: (m, d) => m === 7 && d <= 5,
      look: () => [['tint', { kind: 'dusk' }], ['stars', { n: 8 }], ['fireworks', { max: 3, sparks: 150, gap: 1.6 }]],
    },
    meteors: {
      label: 'Meteor shower (Aug 10–14, evenings)',
      tod: 'night',                                                       // a preview's default time
      when: (m, d, c) => m === 8 && d >= 10 && d <= 14 && (c.tod === 'evening' || c.tod === 'night'),
      look: () => [['tint', { kind: 'night' }], ['stars', { n: 18 }], ['meteors', { n: 3 }]],
    },

    // ---- the rest of the year: the season's weather, rolled once a day (c.rnd) ----
    winter: {
      label: 'Winter (Jan 3 – Feb 9)',
      when: (m, d) => (m === 1 && d >= 3) || (m === 2 && d <= 9),
      roll: () => 'snow',
      weather: { snow: (c) => [['snow', { n: 14 + Math.floor(c.rnd() * 8) }]] },
    },
    latewinter: {
      label: 'Late winter (Feb 17 – Mar 19)',
      when: (m, d) => (m === 2 && d >= 17) || (m === 3 && d <= 19),
      roll: (c) => (c.rnd() < 0.18 + 0.2 * through(c.md, 217, 319) ? 'drizzle' : 'snow'),   // thaw days grow toward March
      weather: {
        snow: (c) => [['snow', { n: Math.round(16 - 11 * through(c.md, 217, 319)), op: 0.9 }]],   // thinning toward March
        drizzle: () => [['rain', { kind: 'drizzle' }]],
      },
    },
    spring: {
      label: 'Spring (Mar 20 – Jun 19)',
      when: (m, d) => (m === 3 && d >= 20) || m === 4 || m === 5 || (m === 6 && d <= 19),
      roll(c) {
        if (c.rnd() < 1 / 3) return c.rnd() < 0.5 ? 'rainbow' : 'rain';   // a shower day; half end in a rainbow
        return c.md >= 420 ? 'blooms' : 'blossoms';                         // late April on: more petals
      },
      weather: {
        rain: (c) => [['rain', { kind: 'shower', cycle: true }], springGrass(c)],
        rainbow: (c) => [['rain', { kind: 'shower', cycle: true, bow: true }], springGrass(c)],
        blossoms: (c) => [['petals', { n: 9 }], ['seeds', { n: 4 }], springGrass(c)],
        blooms: (c) => [['petals', { n: 16 }], ['seeds', { n: 7 }], springGrass(c)],
      },
    },
    summer: {
      label: 'Summer (Jun 20 – Sep 21)',
      when: (m, d) => (m === 6 && d >= 20) || m === 7 || m === 8 || (m === 9 && d <= 21),
      roll: (c) => (c.rnd() < 0.16 ? 'storm' : 'clear'),
      todWeathers: ['clear'],                                             // looks different by time of day
      weather: {
        clear: (c) => (c.tod === 'morning' || c.tod === 'day'
          ? [['sun'], ['grass']]
          : [['tint', { kind: c.tod }], c.tod === 'night' && ['aurora'], ['stars', { n: c.tod === 'night' ? 10 : 6 }], ['fireflies', { n: 9 }], ['grass', { flowers: 0.15 }]]),
        storm: () => [['tint', { kind: 'storm' }], ['rain', { kind: 'storm' }], ['lightning'], ['grass', { storm: true }]],
      },
    },
    autumn: {
      label: 'Autumn (Sep 22 – Oct 14)',
      when: (m, d) => (m === 9 && d >= 22) || (m === 10 && d <= 14),     // Halloween takes Oct 15–31
      roll(c) { const r = c.rnd(); return r < 0.25 ? 'rain' : r < 0.55 ? 'fog' : 'leaves'; },
      wxTod: { fog: 'morning' },                                          // a preview's default time
      weather: {
        leaves: () => [['leaves', { n: 9 }], ['grass', { flowers: 0 }]],
        rain: () => [['rain', { kind: 'shower' }], ['leaves', { n: 4 }], ['grass', { flowers: 0 }]],
        fog: (c) => (c.tod === 'morning' ? [['leaves', { n: 5 }], ['grass', { flowers: 0 }], ['fog']] : [['leaves', { n: 9 }], ['grass', { flowers: 0 }]]),   // burns off by 11
      },
    },
    lateautumn: {
      label: 'Late autumn (November)',
      when: (m) => m === 11,
      roll: (c) => (c.md >= 1120 && c.rnd() < 0.3 + 0.4 * through(c.md, 1120, 1130) ? 'flurries' : 'wind'),
      weather: {
        wind: () => [['leaves', { n: 8, wind: true }], ['grass', { flowers: 0, breezy: true, scraggly: true }]],
        flurries: () => [['leaves', { n: 3, wind: true }], ['snow', { n: 8, op: 0.8 }], ['grass', { flowers: 0, grow: 0.9, breezy: true, scraggly: true }]],
      },
    },
  };

  const CLOUDY = ['snow', 'drizzle', 'rain', 'rainbow', 'storm', 'fog', 'flurries'];

  const WX_LABEL = {
    snow: 'light snow', drizzle: 'thaw drizzle', rain: 'rain showers', rainbow: 'showers + rainbow',
    blossoms: 'blossoms', blooms: 'blooms', clear: 'clear', storm: 'thunderstorm',
    leaves: 'leaves', fog: 'morning fog', wind: 'leaves + wind', flurries: 'first flurries',
  };

  // 'decor-preview' → { key, wx, tod, now } (see the top of the file)
  function readPreview() {
    let raw = '';
    try { raw = localStorage.getItem('decor-preview') || ''; } catch (_) { /* private mode */ }
    const pv = { key: '', wx: '', tod: '', now: null };
    raw.toLowerCase().split(':').forEach((t) => {
      t = t.trim();
      const at = /^@(\d{4})-(\d\d)-(\d\d)(?:t(\d\d?))?$/.exec(t);
      if (at) pv.now = new Date(+at[1], at[2] - 1, +at[3], at[4] != null ? +at[4] : new Date().getHours(), 30);
      else if (TODS.includes(t)) pv.tod = t;
      else if (SEASONS[t]) pv.key = t;
      else if (t) pv.wx = t;
    });
    return pv;
  }

  function pickLook() {
    const pv = readPreview(), now = pv.now || new Date();
    const P = SEASONS[pv.key];
    if (P && !pv.tod) pv.tod = (P.wxTod && P.wxTod[pv.wx]) || P.tod || (P.weather ? 'day' : '');   // a season previews by day unless a time is picked
    const m = now.getMonth() + 1, d = now.getDate();
    const ctx = {
      m, d, md: m * 100 + d, tod: pv.tod || todOf(now.getHours()), wx: '',
      rnd: dayRng(now.getFullYear(), m, d), still: reduced(), preview: !!(pv.key || pv.now),
    };
    const key = pv.key || Object.keys(SEASONS).find((k) => SEASONS[k].when(m, d, ctx)) || '';
    const S = SEASONS[key];
    if (!S) return null;
    if (S.weather) ctx.wx = pv.key && S.weather[pv.wx] ? pv.wx : S.roll(ctx);
    return { key, S, ctx };
  }

  let lastHost = null;
  function decorMount(host) {
    if (!host) return;
    lastHost = host;
    // already mounted: leave it (an animated season stops itself once its layer leaves the page)
    if (host.querySelector(':scope > .hd-layer')) return;
    const pick = pickLook();
    if (!pick) return;
    const { key, S, ctx } = pick;
    const layer = document.createElement('div');
    layer.className = `hd-layer hd-${key}`;
    layer.setAttribute('aria-hidden', 'true');
    if (S.html) {                                                       // the holiday looks, as they were
      layer.dataset.decor = key;
      layer.innerHTML = S.html();
      host.prepend(layer);
      if (S.start) S.start(layer);   // canvas seasons run their own loop
      return;
    }
    const parts = (S.look ? S.look(ctx) : S.weather[ctx.wx](ctx)).filter(Boolean);
    // clear nights all year (the up-late crowd): a dark wash, faint stars and the odd shooting
    // star. Cloud cover — rain, snow, fog, storms — keeps the sky hidden; holidays keep their own.
    if (!S.look && ctx.tod === 'night' && !CLOUDY.includes(ctx.wx)) {
      const has = (p) => parts.some(([n]) => n === p);
      if (!has('tint')) parts.unshift(['tint', { kind: 'night' }]);
      if (!has('stars')) parts.splice(1, 0, ['stars', { n: 10 }]);
      if (!has('meteors')) parts.splice(2, 0, ['meteors', { n: 1, rare: true }]);
    }
    layer.dataset.decor = [key, ctx.wx, ctx.tod].filter(Boolean).join(':');
    layer.classList.add(`hd-tod-${ctx.tod}`);
    if (ctx.wx) layer.classList.add(`hd-wx-${ctx.wx}`);
    layer.innerHTML = parts.map(([p, o]) => PARTS[p].html(o || {}, ctx)).join('');
    host.prepend(layer);
    const ticks = parts.map(([p, o]) => PARTS[p].run && PARTS[p].run(layer, o || {}, ctx)).filter(Boolean);
    watch(layer, ticks.length ? () => ticks.forEach((t) => t()) : null);
  }

  // dev pickers: every preview key, labelled and grouped; set/clear re-mount the band live
  function previews() {
    const out = [];
    Object.keys(SEASONS).forEach((k) => {
      const S = SEASONS[k], group = S.weather ? S.label : 'Holidays', name = S.label.replace(/ \(.*$/, '');
      out.push({ key: k, label: S.weather ? `${name} — today's roll` : S.label, group });
      Object.keys(S.weather || {}).forEach((w) => {
        if ((S.todWeathers || []).includes(w)) TODS.forEach((t) => out.push({ key: `${k}:${w}:${t}`, label: `${name} — ${WX_LABEL[w]}, ${t}`, group }));
        else {
          out.push({ key: `${k}:${w}`, label: `${name} — ${WX_LABEL[w]}`, group });
          if (!CLOUDY.includes(w)) out.push({ key: `${k}:${w}:night`, label: `${name} — ${WX_LABEL[w]}, night`, group });   // the clear-night sky
        }
      });
    });
    return out;
  }
  function remount(host) {
    host = host || lastHost;
    if (!host) return;
    const old = host.querySelector(':scope > .hd-layer');
    if (old) old.remove();                                              // its loop and observers let go on their own
    decorMount(host);
  }
  // the date a preview stands for, so the greeting and the holiday accent bar follow the
  // picked look too (dev picker): an @date wins, else each look's showcase day (its own
  // label's day for holidays), at the picked time of day; no preview → the real clock.
  const DAYS = {
    birthday: [12, 1], halloween: [10, 31], christmas: [12, 25], newyear: [12, 31], love: [2, 14],
    may4: [5, 4], launch: [6, 26], july: [7, 4], meteors: [8, 12], winter: [1, 15], latewinter: [3, 1],
    spring: [4, 15], summer: [7, 15], autumn: [10, 5], lateautumn: [11, 10],
  };
  const TOD_HOUR = { morning: 9, day: 14, evening: 20, night: 1 };   // 1am: the up-late greeting
  function previewDate() {
    const pv = readPreview(), real = new Date();
    if (pv.now) return pv.now;
    const day = DAYS[pv.key];
    if (!day) return real;
    const S = SEASONS[pv.key];
    const tod = pv.tod || (S && ((S.wxTod && S.wxTod[pv.wx]) || S.tod)) || (S && S.weather ? 'day' : '');   // a season shows by day unless a time is picked
    return new Date(real.getFullYear(), day[0] - 1, day[1], tod ? TOD_HOUR[tod] : real.getHours(), real.getMinutes());
  }
  function changed() { try { window.dispatchEvent(new CustomEvent('decor-preview')); } catch (_) { /* old engines */ } }
  decorMount.date = previewDate;
  decorMount.previews = previews;
  decorMount.tods = TODS.slice();
  decorMount.preview = () => { try { return localStorage.getItem('decor-preview') || ''; } catch (_) { return ''; } };
  decorMount.setPreview = (key, host) => { try { localStorage.setItem('decor-preview', key); } catch (_) { /* private mode */ } remount(host); changed(); };
  decorMount.clearPreview = (host) => { try { localStorage.removeItem('decor-preview'); } catch (_) { /* private mode */ } remount(host); changed(); };

  window.decorMount = decorMount;
})();
