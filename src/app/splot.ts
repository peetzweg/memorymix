/**
 * A splot: a flat, hand-cut, not-quite-round shape. Every person has their own, made from their member id, so it
 * is the same on every device and nothing has to be stored. (After docs/mockups/blobs.mjs, which cut them as
 * percent polygons; this draws a smooth SVG path instead, so a splot stays clean at 600 px on a TV as well as
 * at 40 px on a phone.)
 *
 * The outline is a circle whose radius wobbles: a few slow waves (the shape) and three faint quick ones (the cut
 * edge), each with a seeded strength and phase. It is sampled, scaled to fill its box, and joined into a closed
 * curve through every sample (Catmull-Rom as cubic Béziers).
 *
 * The screen's one main action is a pebble (below): the same cut around a wide rounded shape, as wide as its word.
 */

export interface SplotShape {
  /** The outline, in a box `W` wide and `h` high. */
  d: string;
  /** Height over width: a splot is a little wider or taller than round, never more than a few percent. */
  aspect: number;
  /** The box's height in path units (its width is always W). */
  h: number;
}

export const W = 100;

/** FNV-1a: a string to a 32-bit seed. */
function hash(s: string) {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

/** The mockups' generator (a plain LCG), so the shapes have the same character. */
function rng(seed: number) {
  let s = seed >>> 0;
  return () => (s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 2 ** 32;
}

/** A wave along the edge: how many crests, how strong, where it starts. */
type Wave = [k: number, a: number, p: number];

/** The seeded draws, always in this order: four slow waves (the shape), three quick faint ones (the cut), a turn. */
function cut(key: string) {
  const r = rng(hash(key) || 1);
  // Warm the generator: neighbouring ids give neighbouring first draws.
  for (let i = 0; i < 4; i++) r();
  const terms: Wave[] = [];
  for (let k = 2; k <= 5; k++) terms.push([k, ((0.016 + r() * 0.05) * WOBBLE) / (k * 0.5), r() * Math.PI * 2]);
  const rough: Wave[] = [
    [11, 0.004, r() * 6.28],
    [17, 0.003, r() * 6.28],
    [23, 0.0025, r() * 6.28],
  ];
  return { terms, rough, turn: r() * Math.PI * 2 };
}

const f = (n: number) => n.toFixed(2).replace(/\.?0+$/, "");

/** A closed curve through every point (Catmull-Rom as cubic Béziers). */
function curve(P: ArrayLike<readonly [number, number]>) {
  const M = P.length;
  let d = `M${f(P[0]![0])} ${f(P[0]![1])}`;
  for (let i = 0; i < M; i++) {
    const p0 = P[(i - 1 + M) % M]!;
    const p1 = P[i]!;
    const p2 = P[(i + 1) % M]!;
    const p3 = P[(i + 2) % M]!;
    d += `C${f(p1[0] + (p2[0] - p0[0]) / 6)} ${f(p1[1] + (p2[1] - p0[1]) / 6)} ${f(p2[0] - (p3[0] - p1[0]) / 6)} ${f(p2[1] - (p3[1] - p1[1]) / 6)} ${f(p2[0])} ${f(p2[1])}`;
  }
  return d + "Z";
}

const cache = new Map<string, SplotShape>();
const N = 72;
const WOBBLE = 1.5;

export function splotShape(seed: string): SplotShape {
  return shape(seed, false);
}

/**
 * The same hand-cut edge on a rounded square: a window for something that wants its room (the show's map,
 * docs/mockups/final.css `--tile1`). A squircle, its edge wobbling like a splot's, only less.
 */
export function tileShape(seed: string): SplotShape {
  return shape(seed, true);
}

function shape(seed: string, tile: boolean): SplotShape {
  const key = tile ? `tile:${seed}` : seed;
  const hit = cache.get(key);
  if (hit) return hit;
  const { terms, rough, turn: spin } = cut(key);
  const turn = tile ? 0 : spin;
  const pts: [number, number][] = [];
  const M = tile ? 96 : N;
  for (let i = 0; i < M; i++) {
    const t = (i / M) * Math.PI * 2;
    let rad = 1;
    for (const [k, a, p] of [...terms, ...rough]) rad += (tile ? 0.35 : 1) * a * Math.sin(k * t + p);
    // A squircle: |x|^5 + |y|^5 = 1.
    if (tile) rad *= (Math.abs(Math.cos(t)) ** 5 + Math.abs(Math.sin(t)) ** 5) ** -0.2;
    pts.push([Math.cos(t + turn) * rad, Math.sin(t + turn) * rad]);
  }
  const xs = pts.map((p) => p[0]);
  const ys = pts.map((p) => p[1]);
  const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
  // The box keeps the shape's own proportions, so a picture cut to it isn't stretched.
  const aspect = (y1 - y0) / (x1 - x0);
  const h = W * aspect;
  const P = pts.map(([x, y]) => [((x - x0) / (x1 - x0)) * W, ((y - y0) / (y1 - y0)) * h] as const);
  const out = { d: curve(P), aspect, h };
  cache.set(key, out);
  return out;
}

/**
 * A pebble: the splot's cut around a wide rounded shape, `w` by `h` px, for the screen's one main action
 * (src/app/ui.tsx, Go), which is as wide as its word (docs/mockups/buttons.html, A6). The cut comes from the
 * seed as a splot's does, so every button keeps its own.
 *
 * The base is a superellipse (exponent `n`: 2 is an ellipse, higher is fuller at the ends), sampled at even steps
 * along its edge. The splot's waves run along that edge, not round an angle, so the cut is as fine on the long
 * sides as at the ends, and they push the edge out along its normal by a share of the half height: a pebble
 * 84 px tall has the edge of a splot 84 px across. The quick waves get more crests on a longer edge, so the cut
 * keeps its grain. The shape at rest is scaled once to fill the box; a moving edge (the hover) keeps that scale,
 * so the box, and the word in it, never move.
 */
export class Pebble {
  readonly w: number;
  readonly h: number;
  /** How many points the edge is drawn through. */
  readonly M: number;
  /** The edge's push at every point, at rest. */
  readonly rest: Float64Array;
  /** The path at rest, in a box `w` by `h`. */
  readonly restD: string;
  private readonly bx: Float64Array;
  private readonly by: Float64Array;
  private readonly nx: Float64Array;
  private readonly ny: Float64Array;
  private readonly s: Float64Array;
  private readonly slow: { k: number; a: number; p: number }[];
  /** The quick waves on their own: the cut's grain, which never moves. */
  private readonly grain: Float64Array;
  private readonly turn: number;
  private readonly sx: number;
  private readonly sy: number;
  private readonly ox: number;
  private readonly oy: number;

  constructor(seed: string, w: number, h: number, { n = 2.4, amp = 0.85, M = 96 } = {}) {
    this.w = w;
    this.h = h;
    this.M = M;
    const TAU = Math.PI * 2;
    const A = w / 2;
    const B = h / 2;
    // The superellipse, finely, with the length along its edge, so the points can be spaced evenly by length.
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
      if (i) L[i] = L[i - 1]! + Math.hypot(X[i]! - X[i - 1]!, Y[i]! - Y[i - 1]!);
    }
    const total = L[D]!;
    this.bx = new Float64Array(M);
    this.by = new Float64Array(M);
    this.nx = new Float64Array(M);
    this.ny = new Float64Array(M);
    this.s = new Float64Array(M);
    let j = 0;
    for (let m = 0; m < M; m++) {
      const target = (m / M) * total;
      while (L[j + 1]! < target) j++;
      const t = (target - L[j]!) / (L[j + 1]! - L[j]! || 1);
      const x = X[j]! + (X[j + 1]! - X[j]!) * t;
      const y = Y[j]! + (Y[j + 1]! - Y[j]!) * t;
      // The outward normal: the gradient of |x/A|^n + |y/B|^n.
      const gx = (Math.sign(x) * Math.abs(x / A) ** (n - 1)) / A;
      const gy = (Math.sign(y) * Math.abs(y / B) ** (n - 1)) / B;
      const g = Math.hypot(gx, gy) || 1;
      this.bx[m] = x;
      this.by[m] = y;
      this.nx[m] = gx / g;
      this.ny[m] = gy / g;
      this.s[m] = (m / M) * TAU;
    }
    const { terms, rough, turn } = cut(seed);
    const longer = Math.max(1, total / (Math.PI * h));
    this.slow = terms.map(([k, a, p]) => ({ k, a: a * amp * B, p }));
    this.turn = turn;
    this.grain = new Float64Array(M);
    for (let m = 0; m < M; m++) for (const [k, a, p] of rough) this.grain[m]! += a * amp * B * Math.sin(Math.round(k * longer) * (this.s[m]! + turn) + p);
    this.rest = this.wave();
    // The scale that makes the shape at rest fill the box exactly.
    let [x0, x1, y0, y1] = [Infinity, -Infinity, Infinity, -Infinity];
    for (let m = 0; m < M; m++) {
      const x = this.bx[m]! + this.nx[m]! * this.rest[m]!;
      const y = this.by[m]! + this.ny[m]! * this.rest[m]!;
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

  /** The edge's push at every point: the slow waves, each phase moved by its `shift` (radians), and the grain. */
  wave(shift?: ArrayLike<number>) {
    const out = new Float64Array(this.M);
    for (let m = 0; m < this.M; m++) {
      let d = this.grain[m]!;
      const s = this.s[m]! + this.turn;
      for (let i = 0; i < this.slow.length; i++) {
        const w = this.slow[i]!;
        d += w.a * Math.sin(w.k * s + w.p + (shift?.[i] ?? 0));
      }
      out[m] = d;
    }
    return out;
  }

  /** The outline for a push at every point (from `wave`), in the box at rest's scale. */
  path(push: ArrayLike<number>) {
    const P = new Array<[number, number]>(this.M);
    for (let m = 0; m < this.M; m++) {
      P[m] = [(this.bx[m]! + this.nx[m]! * push[m]! + this.ox) * this.sx, (this.by[m]! + this.ny[m]! * push[m]! + this.oy) * this.sy];
    }
    return curve(P);
  }
}
