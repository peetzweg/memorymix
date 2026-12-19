// The button sheet (buttons.html): the shapes, the phone screens they sit in, and the live hover, press and
// focus. Not part of the app. The cut of every shape comes from src/app/splot.ts, copied below unchanged, so A1
// is exactly the button the app draws today and every other shape has the same hand-cut edge.
(() => {
  const $ = (sel, el = document) => el.querySelector(sel);
  const $$ = (sel, el = document) => [...el.querySelectorAll(sel)];
  const root = document.documentElement;
  const TAU = Math.PI * 2;

  // ---- From src/app/splot.ts ----
  const W = 100;
  const N = 72;
  const WOBBLE = 1.5;
  function hash(s) {
    let h = 2166136261;
    for (let i = 0; i < s.length; i++) {
      h ^= s.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    return h >>> 0;
  }
  function rng(seed) {
    let s = seed >>> 0;
    return () => (s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 2 ** 32;
  }
  const f = (n) => n.toFixed(2).replace(/\.?0+$/, "");
  /** A closed curve through every point (Catmull-Rom as cubic Béziers), as splot.ts joins its samples. */
  function curve(P) {
    const M = P.length;
    let d = `M${f(P[0][0])} ${f(P[0][1])}`;
    for (let i = 0; i < M; i++) {
      const p0 = P[(i - 1 + M) % M];
      const p1 = P[i];
      const p2 = P[(i + 1) % M];
      const p3 = P[(i + 2) % M];
      d += `C${f(p1[0] + (p2[0] - p0[0]) / 6)} ${f(p1[1] + (p2[1] - p0[1]) / 6)} ${f(p2[0] - (p3[0] - p1[0]) / 6)} ${f(p2[1] - (p3[1] - p1[1]) / 6)} ${f(p2[0])} ${f(p2[1])}`;
    }
    return d + "Z";
  }
  /** The seeded draws of splot.ts, in the same order: four slow waves (the shape), three quick faint ones (the cut). */
  function cut(seed) {
    const r = rng(hash(seed) || 1);
    for (let i = 0; i < 4; i++) r();
    const terms = [];
    for (let k = 2; k <= 5; k++) terms.push([k, ((0.016 + r() * 0.05) * WOBBLE) / (k * 0.5), r() * TAU]);
    const rough = [
      [11, 0.004, r() * 6.28],
      [17, 0.003, r() * 6.28],
      [23, 0.0025, r() * 6.28],
    ];
    return { terms, rough, turn: r() * TAU };
  }
  /** splotShape(seed): today's round button, exactly. */
  const splotCache = new Map();
  function splotShape(seed) {
    if (splotCache.has(seed)) return splotCache.get(seed);
    const { terms, rough, turn } = cut(seed);
    const pts = [];
    for (let i = 0; i < N; i++) {
      const t = (i / N) * TAU;
      let rad = 1;
      for (const [k, a, p] of [...terms, ...rough]) rad += a * Math.sin(k * t + p);
      pts.push([Math.cos(t + turn) * rad, Math.sin(t + turn) * rad]);
    }
    const xs = pts.map((p) => p[0]);
    const ys = pts.map((p) => p[1]);
    const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
    const aspect = (y1 - y0) / (x1 - x0);
    const h = W * aspect;
    const P = pts.map(([x, y]) => [((x - x0) / (x1 - x0)) * W, ((y - y0) / (y1 - y0)) * h]);
    const out = { d: curve(P), aspect, h };
    splotCache.set(seed, out);
    return out;
  }

  // ---- The pebble: the same cut around a wide rounded shape ----
  /**
   * A superellipse w x h (exponent n: 2 is an ellipse, higher is fuller at the ends), sampled at even steps
   * along its edge. The splot's waves run along the edge (not around an angle), so the cut is as fine on the
   * long sides as at the ends, and they push the edge out along its normal by a share of the half height: a
   * pebble 84 px tall has the edge of a splot 84 px across. The quick waves get more crests on a longer edge,
   * so the cut keeps its grain. The rest shape is scaled once to fill the box; a moving shape keeps that
   * scale, so the box (and the word in it) never moves.
   */
  class Pebble {
    constructor(seed, w, h, { n = 2.4, amp = 0.85, M = 96 } = {}) {
      this.w = w;
      this.h = h;
      const A = w / 2;
      const B = h / 2;
      this.A = A;
      this.B = B;
      const D = 2048;
      const X = new Float64Array(D + 1);
      const Y = new Float64Array(D + 1);
      const L = new Float64Array(D + 1);
      for (let i = 0; i <= D; i++) {
        const u = (i / D) * TAU;
        const c = Math.cos(u);
        const s = Math.sin(u);
        X[i] = A * Math.sign(c) * Math.abs(c) ** (2 / n);
        Y[i] = B * Math.sign(s) * Math.abs(s) ** (2 / n);
        if (i) L[i] = L[i - 1] + Math.hypot(X[i] - X[i - 1], Y[i] - Y[i - 1]);
      }
      const total = L[D];
      this.M = M;
      this.bx = new Float64Array(M);
      this.by = new Float64Array(M);
      this.nx = new Float64Array(M);
      this.ny = new Float64Array(M);
      this.s = new Float64Array(M);
      this.ang = new Float64Array(M);
      let j = 0;
      for (let m = 0; m < M; m++) {
        const target = (m / M) * total;
        while (L[j + 1] < target) j++;
        const t = (target - L[j]) / (L[j + 1] - L[j] || 1);
        const x = X[j] + (X[j + 1] - X[j]) * t;
        const y = Y[j] + (Y[j + 1] - Y[j]) * t;
        // The outward normal: the gradient of |x/A|^n + |y/B|^n.
        let gx = (Math.sign(x) * Math.abs(x / A) ** (n - 1)) / A;
        let gy = (Math.sign(y) * Math.abs(y / B) ** (n - 1)) / B;
        const g = Math.hypot(gx, gy) || 1;
        this.bx[m] = x;
        this.by[m] = y;
        this.nx[m] = gx / g;
        this.ny[m] = gy / g;
        this.s[m] = (m / M) * TAU;
        this.ang[m] = Math.atan2(y, x);
      }
      const { terms, rough, turn } = cut(seed);
      const longer = Math.max(1, total / (Math.PI * h));
      this.slow = terms.map(([k, a, p]) => ({ k, a: a * amp * B, p }));
      this.quick = rough.map(([k, a, p]) => ({ k: Math.round(k * longer), a: a * amp * B, p }));
      this.turn = turn;
      // The rest edge, the quick waves on their own (they never move), and the scale that fills the box.
      this.rest = this.wave();
      this.grain = new Float64Array(M);
      for (let m = 0; m < M; m++) for (const q of this.quick) this.grain[m] += q.a * Math.sin(q.k * (this.s[m] + this.turn) + q.p);
      let [x0, x1, y0, y1] = [Infinity, -Infinity, Infinity, -Infinity];
      for (let m = 0; m < M; m++) {
        const x = this.bx[m] + this.nx[m] * this.rest[m];
        const y = this.by[m] + this.ny[m] * this.rest[m];
        x0 = Math.min(x0, x);
        x1 = Math.max(x1, x);
        y0 = Math.min(y0, y);
        y1 = Math.max(y1, y);
      }
      this.sx = w / (x1 - x0);
      this.sy = h / (y1 - y0);
      this.ox = -x0;
      this.oy = -y0;
      this.restD = this.path(this.rest);
    }
    /** The edge's push at every sample: the slow waves (phases shifted by `shift`, one per wave) and the grain. */
    wave(shift) {
      const out = new Float64Array(this.M);
      for (let m = 0; m < this.M; m++) {
        let d = 0;
        const s = this.s[m] + this.turn;
        for (let i = 0; i < this.slow.length; i++) {
          const w = this.slow[i];
          d += w.a * Math.sin(w.k * s + w.p + (shift ? shift[i] : 0));
        }
        if (this.grain) d += this.grain[m];
        else for (const q of this.quick) d += q.a * Math.sin(q.k * s + q.p);
        out[m] = d;
      }
      return out;
    }
    path(push) {
      const P = new Array(this.M);
      for (let m = 0; m < this.M; m++) {
        P[m] = [(this.bx[m] + this.nx[m] * push[m] + this.ox) * this.sx, (this.by[m] + this.ny[m] * push[m] + this.oy) * this.sy];
      }
      return curve(P);
    }
    /** Where along the edge (0..2π) the ray from the centre through (dx, dy) leaves the shape. */
    along(dx, dy) {
      const a = Math.atan2(dy, dx);
      const M = this.M;
      for (let m = 0; m < M; m++) {
        const a0 = this.ang[m];
        let a1 = this.ang[(m + 1) % M];
        let t = a;
        if (a1 < a0) a1 += TAU;
        if (t < a0) t += TAU;
        if (t >= a0 && t <= a1) return this.s[m] + ((t - a0) / (a1 - a0 || 1)) * (TAU / M);
      }
      return 0;
    }
  }

  // ---- The shapes on this page ----
  // Sizes in CSS px at a 390 px phone. `small` is the size in a tray (the app's .small-go).
  const VARIANTS = {
    A1: { kind: "round", size: 140, font: 24, small: { size: 116, font: 21 } },
    A2: { kind: "round", size: 108, font: 20, small: { size: 96, font: 18 } },
    A3: { kind: "pebble", w: 168, h: 112, font: 23, n: 2.4, small: { w: 148, h: 98, font: 21 } },
    A4: { kind: "fit", h: 60, font: 21, padX: 28, n: 2.8, line: Infinity, minRatio: 2 },
    A5: { kind: "pebble", w: 168, h: 112, font: 23, n: 2.4, tilt: -5, small: { w: 148, h: 98, font: 21 } },
    A6: { kind: "fit", h: 84, font: 22, padX: 24, n: 2.4, line: 160, minRatio: 1.45, maxRatio: 2.1 },
  };
  // For the questions: A6 a step smaller in a tray (Q2b), and A6 that never breaks a line (Q3b).
  VARIANTS.A6s = { ...VARIANTS.A6, h: 76, font: 20 };
  VARIANTS.A6w = { ...VARIANTS.A6, line: Infinity };

  const ICON = {
    back: '<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M19 12H5M11 6l-6 6 6 6"/></svg>',
    more: '<svg width="24" height="24" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><circle cx="5" cy="12" r="2.2"/><circle cx="12" cy="12" r="2.2"/><circle cx="19" cy="12" r="2.2"/></svg>',
    plus: '<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg>',
    plusBig: '<svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg>',
    close: '<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg>',
  };

  /** The button's markup; its shape is cut once it is on the page and its word can be measured. */
  const go = (code, seed, label, { small = false, cls = "" } = {}) =>
    `<button type="button" class="bt ${cls}" data-v="${code}" data-seed="${seed}"${small ? " data-small" : ""}><svg aria-hidden="true" focusable="false"><path class="ring-out"/><path class="ring-gap"/><path class="ink"/></svg><span class="bt-in">${label}</span></button>`;

  /** A person: their splot in their colour, cut by splot.ts. */
  const person = (seed, color, width, label, cls = "", ink = "#fff") => {
    const s = splotShape(seed);
    return `<span class="ps ${cls}" style="width:${width}px;height:${f(width * s.aspect)}px;color:${ink}"><svg viewBox="0 0 100 ${f(s.h)}" aria-hidden="true"><path d="${s.d}" fill="${color}"/></svg><span>${label}</span></span>`;
  };

  // ---- The screens, as the app draws them at 390 x 844 (and 320 x 568) ----
  const SCREENS = {
    home: (v) => `
      <main class="screen">
        <header class="top"><span class="brand">Memory Mix</span></header>
        <h1>Your mixes</h1>
        <ul class="mixes">
          <li class="mix-row"><span class="mix-thumbs"><img src="photos/t-beach.jpg" alt=""><img src="photos/t-tram.jpg" alt=""><img src="photos/t-cafe.jpg" alt=""></span><span class="mix-text"><strong>Lisbon 2026</strong><span>3 photos</span></span></li>
          <li class="mix-row"><span class="mix-thumbs"><img src="photos/t-sparkler.jpg" alt=""><img src="photos/t-cow.jpg" alt=""><img src="photos/t-gondola.jpg" alt=""></span><span class="mix-text"><strong>Christmas at Oma’s</strong><span>12 photos</span></span></li>
        </ul>
        <div class="end">${go(v, "go:new", "New mix")}<button type="button" class="wd">I have a link</button></div>
      </main>`,
    mix: (v) => `
      <main class="screen to-end">
        <header class="top"><span class="icon">${ICON.back}</span><span class="icon">${ICON.more}</span></header>
        <h1>Lisbon 2026</h1>
        <div class="you">${person("anna", "#BB3102", 52, "An", "you-splot")}<span class="you-text"><b class="you-name">Anna</b><span class="you-ask">Add your picture and a hello</span></span></div>
        <ul class="people"><li>${person("invite", "#f3f2f2", 48, ICON.plus, "", "#201D1D")}<span>Invite</span></li></ul>
        <p class="aside">Nobody else yet. Send them the link.</p>
        <div><button type="button" class="wd">Put it on the TV</button></div>
        <div class="mine-head"><b>Your photos</b><button type="button" class="wd">Preview yours</button></div>
        <div class="grid"><img src="photos/t-beach.jpg" alt=""><img src="photos/t-tram.jpg" alt=""><img src="photos/t-cafe.jpg" alt=""><span class="tile add">${ICON.plusBig}Add</span>${'<span class="tile"></span>'.repeat(8)}</div>
        <p class="count"><b>3 added.</b> You can add 9 more.</p>
        <p class="aside">Tap a photo to say something about it.</p>
        <div class="end first">${go(v, "go:done", "I’m finished")}<button type="button" class="wd">Start the show</button></div>
      </main>`,
    join: (v) => `
      <main class="screen join">
        <h1>Lisbon 2026</h1>
        <p class="lede">Anna invites you to share a few photos. Everyone watches them together later.</p>
        <div><button type="button" class="wd">How it works</button></div>
        <div class="join-stage">
          ${person("ben", "#4B72B0", 0, "Ben", "join-splot")}
          <p class="join-under"><em class="qt">This is you.</em><button type="button" class="wd">Another colour</button></p>
          ${go(v, "go:join", "Join")}
        </div>
      </main>`,
    tray: (v) => `
      <main class="screen behind">
        <header class="top"><span class="icon">${ICON.back}</span><span class="icon">${ICON.more}</span></header>
        <h1>Lisbon 2026</h1>
        <div class="you">${person("anna", "#BB3102", 52, "An", "you-splot")}<span class="you-text"><b class="you-name">Anna</b><span class="you-ask">Add your picture and a hello</span></span></div>
        <div class="grid"><img src="photos/t-beach.jpg" alt=""><img src="photos/t-tram.jpg" alt=""><img src="photos/t-cafe.jpg" alt=""><span class="tile"></span></div>
      </main>
      <div class="scrim"><div class="tray">
        <div class="tray-head"><h2>Show where they were taken?</h2><span class="icon">${ICON.close}</span></div>
        <div class="stack">
          <p>Your phone remembers where these photos were taken. May we show the town on a map during the show?</p>
          ${go(v, "go:map", "Yes, show the town", { small: true })}
          <button type="button" class="wd">No, keep it private</button>
        </div>
      </div></div>`,
  };

  // ---- Cutting a button to its word ----
  const ready = Promise.all(["400 20px Cooper", "600 20px Cooper", "italic 400 20px Cooper"].map((font) => document.fonts.load(font))).catch(() => {});

  /** The box a "fit" shape needs so the word's corners sit well inside the curve, not just inside the box. */
  function fitBox(v, tw, th, lines) {
    const n = v.n;
    // Two lines get a slightly taller pebble: 21 px above and below the words at least.
    let H = Math.max(v.h, th + (lines > 1 ? 42 : 24));
    // Room for the inward wobble: the word's corners stay inside 80% of the curve.
    const c = 0.8;
    let q = ((th / 2 + 3) / (H / 2)) ** n;
    while (q > c - 0.2) {
      H += 4;
      q = ((th / 2 + 3) / (H / 2)) ** n;
    }
    let w = 0;
    // A long word makes the pebble a little taller as well as wider, so it stays a pebble (maxRatio).
    for (let i = 0; i < 3; i++) {
      q = ((th / 2 + 3) / (H / 2)) ** n;
      const A = (tw / 2 + 3) / (c - q) ** (1 / n);
      w = Math.max(2 * A, tw + 2 * v.padX, H * v.minRatio);
      if (!v.maxRatio || w / H <= v.maxRatio) break;
      H = w / v.maxRatio;
    }
    return [Math.round(w), Math.round(H)];
  }

  function cutButton(btn) {
    const code = btn.dataset.v;
    const base = VARIANTS[code];
    let v = btn.hasAttribute("data-small") && base.small ? { ...base, ...base.small } : base;
    if (v.kind === "round" && btn.dataset.narrow === "join") v = { ...v, size: Math.min(118, 0.26 * 284), font: 21 };
    else if (code === "A1" && btn.dataset.narrow === "short" && !btn.hasAttribute("data-small")) v = { ...v, size: 120, font: 22 };
    const seed = btn.dataset.seed;
    const word = $(".bt-in", btn);
    const svg = $("svg", btn);
    const paths = $$("path", svg);
    btn.style.fontSize = v.font + "px";
    btn.classList.add("k-" + v.kind);
    let d;
    if (v.kind === "round") {
      const s = splotShape(seed);
      btn.style.width = v.size + "px";
      svg.setAttribute("viewBox", `0 0 100 ${f(s.h)}`);
      d = s.d;
      // The ring is drawn in px, whatever the viewBox's scale.
      paths.forEach((p) => p.setAttribute("vector-effect", "non-scaling-stroke"));
    } else {
      let w = v.w;
      let h = v.h;
      if (v.kind === "fit") {
        word.style.whiteSpace = "nowrap";
        let tw = word.offsetWidth;
        let th = word.offsetHeight;
        let lines = 1;
        if (tw > v.line) {
          // Too long for one line: two balanced lines, and the pebble gets a little taller instead of longer.
          word.style.whiteSpace = "";
          word.style.width = Math.ceil(tw * 0.56) + "px";
          tw = word.offsetWidth;
          th = word.offsetHeight;
          lines = 2;
        }
        [w, h] = fitBox(v, tw, th, lines);
      } else {
        word.style.maxWidth = Math.round(w * 0.74) + "px";
      }
      btn.style.width = w + "px";
      btn.style.height = h + "px";
      svg.setAttribute("viewBox", `0 0 ${w} ${h}`);
      const peb = new Pebble(seed, w, h, { n: v.n });
      btn._pebble = peb;
      d = peb.restD;
      if (v.tilt) $$("path", svg).forEach((p) => p.setAttribute("transform", `rotate(${v.tilt} ${w / 2} ${h / 2})`));
    }
    paths.forEach((p) => p.setAttribute("d", d));
    btn.dataset.cut = "1";
  }

  /** Does the word fit inside the ink, with room to spare? (Checked on every button; reported on the page.) */
  function fits(btn, margin = 4) {
    const ink = $("path.ink", btn);
    const word = $(".bt-in", btn);
    const svg = $("svg", btn);
    const vb = svg.viewBox.baseVal;
    const scale = vb.width / btn.offsetWidth;
    const range = document.createRange();
    range.selectNodeContents(word);
    const bRect = btn.getBoundingClientRect();
    const k = btn.offsetWidth / bRect.width; // undo the screen's scale
    const misses = [];
    for (const r of range.getClientRects()) {
      const x0 = (r.left - bRect.left) * k;
      const y0 = (r.top - bRect.top) * k;
      const x1 = x0 + r.width * k;
      const y1 = y0 + r.height * k * 0.86; // the line box runs past the letters at the bottom
      for (const [x, y] of [[x0 - margin, y0 + 2], [x1 + margin, y0 + 2], [x0 - margin, y1], [x1 + margin, y1]]) {
        const pt = svg.createSVGPoint();
        pt.x = x * scale;
        pt.y = y * scale;
        if (!ink.isPointInFill(pt)) misses.push([Math.round(x), Math.round(y)]);
      }
    }
    return misses;
  }

  // ---- Phones: fill and scale ----
  function fillScreens() {
    for (const s of $$(".s[data-screen]")) {
      s.classList.add("app");
      s.innerHTML = SCREENS[s.dataset.screen](s.dataset.v);
      if (s.closest(".ph320")) s.classList.add("narrow");
    }
    // The short phone: the app's round button steps down (app.css, max-height 760px), and on the join screen it
    // is 26% of the width beside your splot.
    for (const btn of $$(".narrow .bt")) btn.dataset.narrow = btn.closest(".join-stage") ? "join" : "short";
  }
  // The 320 px phones (review.js scales the 390 ones).
  const sizes = new ResizeObserver((entries) => entries.forEach((e) => (e.target.firstElementChild.style.transform = `scale(${e.target.clientWidth / 320})`)));

  function layoutScreens() {
    for (const s of $$(".s.app")) {
      // The join stage: the person's splot takes what is left, as the app's container query does.
      const stage = $(".join-stage", s);
      if (stage) {
        const ben = $(".join-splot", stage);
        const btn = $(".bt", stage);
        const narrow = s.classList.contains("narrow");
        const room = stage.clientWidth;
        const sw = narrow ? Math.min(230, room - btn.offsetWidth - 14, stage.clientHeight - 70) : Math.min(250, room * 0.66);
        const sh = splotShape("ben");
        ben.style.width = sw + "px";
        ben.style.height = sw * sh.aspect + "px";
        ben.style.fontSize = Math.round(sw * 0.24) + "px";
      }
      // The mix screen, scrolled to its end, where the button is.
      const end = $(".to-end", s);
      if (end) end.style.transform = `translateY(${-Math.max(0, end.scrollHeight - s.clientHeight)}px)`;
    }
  }

  // ---- Springs (Apple's damping and response), stepped in small slices ----
  class Spring {
    constructor(response, damping, x = 0) {
      this.w = TAU / response;
      this.z = damping;
      this.x = x;
      this.v = 0;
      this.to = x;
    }
    step(dt) {
      const h = 1 / 240;
      for (let t = 0; t < dt; t += h) {
        const s = Math.min(h, dt - t);
        const a = -this.w * this.w * (this.x - this.to) - 2 * this.z * this.w * this.v;
        this.v += a * s;
        this.x += this.v * s;
      }
      return this.moving;
    }
    get moving() {
      return Math.abs(this.x - this.to) > 0.002 || Math.abs(this.v) > 0.002;
    }
  }

  const motionAllowed = () => matchMedia("(hover: hover) and (pointer: fine)").matches && !matchMedia("(prefers-reduced-motion: reduce)").matches && !root.classList.contains("rm");

  // ---- The hovers ----
  // Each returns the edge's push for this frame, and whether it is still moving.
  const HOVERS = {
    // B1: while the mouse is over it, the slow waves sway: each swings its phase up to 0.9 rad either way and
    // back, at its own pace, so the shape breathes round its own and never wanders off. It fades in and out (a
    // critically damped spring on the mix of the two shapes), so leaving half-way glides back from wherever it is.
    B1: (peb) => {
      const SWING = 0.9; // rad
      const SPEED = [1.1, -0.85, 0.7, -0.55]; // rad/s, for the waves with 2, 3, 4 and 5 crests: one sway in 6 to 11 s
      const mix = new Spring(0.45, 1);
      const shift = [0, 0, 0, 0];
      let over = false;
      let t = 0;
      return {
        enter() { over = true; mix.to = 1; },
        leave() { over = false; mix.to = 0; },
        frame(dt) {
          const moving = mix.step(dt);
          if (over || mix.x > 0.002) t += dt;
          else t = 0;
          for (let i = 0; i < 4; i++) shift[i] = SWING * Math.sin(SPEED[i] * t);
          const drift = peb.wave(shift);
          const m = Math.max(0, Math.min(1, mix.x));
          const push = new Float64Array(peb.M);
          for (let i = 0; i < peb.M; i++) push[i] = peb.rest[i] + (drift[i] - peb.rest[i]) * m;
          return [push, over || moving];
        },
      };
    },
    // B2: going in gives it one nudge where the mouse came in: that side dips, the ends swell, and it
    // settles in under a second (a spring with some bounce). Leaving does nothing; going in again before it
    // settles adds to the motion it has, up to a cap.
    B2: (peb) => {
      const PEAK = 3.2; // px
      const wob = new Spring(0.5, 0.5);
      // How fast to push for a 3.2 px first swing: found by running the spring once.
      const probe = new Spring(0.5, 0.5);
      probe.v = 1;
      let top = 0;
      for (let i = 0; i < 120; i++) {
        probe.step(1 / 120);
        top = Math.max(top, Math.abs(probe.x));
      }
      const KICK = PEAK / top;
      let at = 0;
      return {
        enter(x, y) {
          at = peb.along(x, y);
          wob.v = Math.max(-1.4 * KICK, wob.v - KICK);
        },
        leave() {},
        frame(dt) {
          const moving = wob.step(dt);
          const push = new Float64Array(peb.M);
          for (let i = 0; i < peb.M; i++) push[i] = peb.rest[i] + wob.x * Math.cos(2 * (peb.s[i] - at));
          return [push, moving];
        },
      };
    },
    // B3: the edge nearest the mouse swells out a little, the far side gives a little, following the mouse
    // (critically damped springs on where it points and on how much). Nothing moves while the mouse rests.
    // Leaving lets the swell go back, from wherever it was.
    B3: (peb) => {
      const PEAK = 4; // px at the edge, nothing at the centre
      const SIGMA = 0.42; // how wide the swell is, along the edge (rad of 2π)
      const amount = new Spring(0.3, 1);
      const px = new Spring(0.16, 1);
      const py = new Spring(0.16, 1);
      return {
        enter(x, y) { px.x = px.to = x; py.x = py.to = y; px.v = py.v = 0; amount.to = 1; },
        move(x, y) { px.to = x; py.to = y; },
        leave() { amount.to = 0; },
        frame(dt) {
          const moving = [amount.step(dt), px.step(dt), py.step(dt)].some(Boolean);
          const nx = px.x / peb.A;
          const ny = py.x / peb.B;
          const r = Math.min(1, Math.hypot(nx, ny));
          const reach = r * r * (3 - 2 * r); // smoothstep: no swell with the mouse in the middle
          const at = peb.along(px.x, py.x);
          const k = PEAK * reach * Math.max(0, amount.x);
          const push = new Float64Array(peb.M);
          for (let i = 0; i < peb.M; i++) {
            let dl = peb.s[i] - at;
            dl -= TAU * Math.round(dl / TAU);
            let far = dl + Math.PI;
            far -= TAU * Math.round(far / TAU);
            push[i] = peb.rest[i] + k * (Math.exp(-(dl * dl) / (2 * SIGMA * SIGMA)) - 0.35 * Math.exp(-(far * far) / (2 * SIGMA * SIGMA)));
          }
          return [push, moving];
        },
      };
    },
  };

  /** Run a hover on a cut pebble: one requestAnimationFrame loop while it moves, none at rest. */
  function liven(btn, code) {
    const peb = btn._pebble;
    if (!peb || !HOVERS[code]) return;
    const h = HOVERS[code](peb);
    const paths = $$("path", btn);
    let raf = 0;
    let last = 0;
    btn._frames = 0;
    const local = (e) => {
      const r = btn.getBoundingClientRect();
      return [((e.clientX - r.left) / r.width - 0.5) * peb.w, ((e.clientY - r.top) / r.height - 0.5) * peb.h];
    };
    const frame = (now) => {
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      if (!motionAllowed()) {
        paths.forEach((p) => p.setAttribute("d", peb.restD));
        raf = 0;
        return;
      }
      const [push, moving] = h.frame(dt);
      const d = peb.path(push);
      paths.forEach((p) => p.setAttribute("d", d));
      btn._frames++;
      raf = moving ? requestAnimationFrame(frame) : 0;
    };
    const run = () => {
      if (raf) return;
      last = performance.now();
      raf = requestAnimationFrame(frame);
    };
    btn.addEventListener("pointerenter", (e) => {
      if (e.pointerType !== "mouse" || !motionAllowed()) return;
      h.enter(...local(e));
      run();
    });
    btn.addEventListener("pointermove", (e) => {
      if (e.pointerType !== "mouse" || !motionAllowed() || !h.move) return;
      h.move(...local(e));
      run();
    });
    btn.addEventListener("pointerleave", (e) => {
      if (e.pointerType !== "mouse") return;
      h.leave();
      run();
    });
  }

  // ---- The hovers, frame by frame ----
  /**
   * Runs a hover on its own clock at 60 frames a second through a scripted mouse, and keeps the edge at the
   * given moments. Also measures the largest step any point of the edge takes from one frame to the next.
   */
  function film(peb, code, events, times) {
    const h = HOVERS[code](peb);
    const dt = 1 / 60;
    const end = Math.max(...times, ...events.map((e) => e.t)) + dt;
    const out = [];
    let prev = null;
    let step = 0;
    let far = 0;
    let ev = 0;
    let at = { x: 0, y: 0 };
    for (let t = 0; t <= end; t += dt) {
      while (ev < events.length && events[ev].t <= t + 1e-9) {
        const e = events[ev++];
        if (e.type !== "leave") at = { x: e.x, y: e.y };
        if (e.type === "enter") h.enter(e.x, e.y);
        else if (e.type === "move") h.move?.(e.x, e.y);
        else h.leave();
      }
      const push = h.frame(dt)[0];
      for (let m = 0; m < peb.M; m++) far = Math.max(far, Math.abs(push[m] - peb.rest[m]));
      if (prev) for (let m = 0; m < peb.M; m++) step = Math.max(step, Math.abs(push[m] - prev[m]));
      prev = push;
      for (const want of times) if (Math.abs(want - t) < dt / 2) out.push({ t: want, d: peb.path(push), mouse: { ...at } });
    }
    return { frames: out, step, far };
  }

  /** The frames under a live hover: six moments at real size; the thin line is the shape at rest. */
  function strip(el) {
    const cell = el.closest(".r-cell");
    const btn = $(`[data-hover] .bt[data-v="${el.dataset.v}"]`, cell);
    const peb = btn._pebble;
    const code = $("[data-hover]", cell).dataset.hover;
    const { w, h } = peb;
    let events;
    let times;
    let names;
    let mouseShown = () => true;
    if (code === "B1") {
      events = [{ t: 0.2, type: "enter", x: 30 - w / 2, y: -h / 4 }, { t: 4.2, type: "leave" }];
      times = [0, 1.2, 2.2, 3.2, 4.4, 5];
      names = ["at rest", "in for 1 s", "2 s", "3 s", "out, 0.2 s later", "0.8 s later"];
      mouseShown = (t) => t > 0.1 && t < 4.2;
    } else if (code === "B2") {
      events = [{ t: 0, type: "enter", x: 0, y: -h / 2 + 2 }];
      times = [0, 0.1, 0.2, 0.3, 0.45, 0.9];
      names = ["in from the top", "0.1 s", "0.2 s", "0.3 s", "0.45 s", "0.9 s"];
    } else {
      events = [{ t: 0, type: "enter", x: -w / 2 + 6, y: -h / 4 }];
      for (let i = 1; i <= 60; i++) events.push({ t: i / 60, type: "move", x: -w / 2 + 6 + (i / 60) * (w - 12), y: -h / 2 + 6 });
      events.push({ t: 1.6, type: "leave" });
      times = [0, 0.25, 0.5, 0.75, 1.2, 1.95];
      names = ["in at the left", "0.25 s", "0.5 s", "0.75 s", "still, 1.2 s", "out, 0.35 s later"];
      mouseShown = (t) => t < 1.6;
    }
    const { frames, step } = film(peb, code, events, times);
    // How far it goes, over a longer hover than the frames show (B1 sways for 12 s).
    const { far } = film(peb, code, code === "B1" ? [{ t: 0, type: "enter", x: 0, y: 0 }] : events, [code === "B1" ? 12 : Math.max(...times)]);
    const pad = 12;
    el.innerHTML = frames
      .map((fr, i) => {
        const m = fr.mouse;
        const mouse = mouseShown(fr.t) ? `<path class="bt-cursor" d="M${f(m.x + w / 2)} ${f(m.y + h / 2)}l0 15 4-4 7 0z"/>` : "";
        return `<figure><svg viewBox="${-pad} ${-pad} ${w + 2 * pad} ${h + 2 * pad}" width="${w + 2 * pad}" height="${h + 2 * pad}" aria-hidden="true"><path d="${fr.d}" fill="#201D1D"/><path d="${peb.restD}" fill="none" stroke="#c9c4bd" stroke-width="1"/><text x="${w / 2}" y="${h / 2}" dy="0.35em" text-anchor="middle">${btn.textContent}</text>${mouse}</svg><figcaption>${names[i]}</figcaption></figure>`;
      })
      .join("");
    const say = $("[data-step]", cell);
    if (say) say.textContent = `Measured on this pebble: the edge goes at most ${far.toFixed(1)} px from its own shape, and no point of it moves more than ${step.toFixed(2)} px from one frame to the next at 60 frames a second.`;
  }

  // ---- The page ----
  async function build() {
    fillScreens();
    // The live buttons, written in the page as <i data-go="A6" data-seed="go:play">Play the mix</i>.
    for (const i of $$("i[data-go]")) i.outerHTML = go(i.dataset.go, i.dataset.seed, i.innerHTML, { cls: i.dataset.cls || "" });
    for (const frame of $$(".ph320")) {
      sizes.observe(frame);
      frame.firstElementChild.style.transform = `scale(${frame.clientWidth / 320})`;
    }
    await ready;
    $$(".bt").forEach(cutButton);
    layoutScreens();
    // The live ones.
    for (const btn of $$("[data-hover] .bt")) liven(btn, btn.closest("[data-hover]").dataset.hover);
    for (const el of $$(".bt-film")) strip(el);
    // Report any word that touches its edge.
    const bad = $$(".bt").map((btn) => [btn, fits(btn)]).filter(([, m]) => m.length);
    for (const [btn] of bad) btn.classList.add("is-tight");
    root.dataset.tight = String(bad.length);
    root.dataset.built = "1";
    window.__tight = bad.map(([btn, m]) => ({ v: btn.dataset.v, word: btn.textContent, misses: m }));
  }

  // "As someone who asked for less motion": the page's own switch, as well as the system's setting.
  for (const box of $$("[data-rm]")) {
    box.addEventListener("change", () => {
      root.classList.toggle("rm", box.checked);
      $$("[data-rm]").forEach((other) => (other.checked = box.checked));
    });
  }
  for (const box of $$("[data-hold]")) box.addEventListener("change", () => box.closest(".r-cell").classList.toggle("held", box.checked));

  window.__buttons = { splotShape, Pebble, VARIANTS, film, go, cutButton, fits };
  build();
})();
