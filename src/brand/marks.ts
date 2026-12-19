/**
 * The app's marks, drawn from its own splots (src/app/splot.ts): the ring of eight (the app icon, I17), the flat
 * pinwheel (I19, the ring without mixing) and terrazzo (I22). Shared by the icon candidates
 * (scripts/icon-candidates.ts), the landing page (site/vite.config.ts) and the link preview (scripts/og.ts), so all
 * three are cut the same way. Everything is laid out in a 1024 × 1024 box, the icon's.
 *
 * The pieces come as data (`ringSpots`, `terrazzoChips`), for a page that moves each one by itself, and as SVG
 * (`ring`, `pinwheel`, `terrazzo`), for a still picture.
 */
import { splotShape, tileShape, W } from "../app/splot";

export const INK = "#201D1D";
export const C = { red: "#BB3102", blue: "#4B72B0", yellow: "#F5CC47", green: "#1C9063", orange: "#E2702F", teal: "#2B9A98", plum: "#8C3A6B", pink: "#EFA3B5" } as const;
/** All eight in rainbow order, from the top of the ring clockwise. */
export const ALL = [C.red, C.orange, C.yellow, C.green, C.teal, C.blue, C.plum, C.pink] as const;
/** Where two pieces overlap, their colours mix. */
export const MIX = 'style="mix-blend-mode:multiply"';

/** One piece: a splot cut from `seed`, centred on x, y, `w` wide and `h` high, turned by `rot` degrees. */
export interface Piece {
  seed: string;
  x: number;
  y: number;
  w: number;
  h: number;
  rot: number;
  fill: string;
}

/** A splot from `seed`, `w` wide (and `h` high, or its own height), centred on cx, cy, turned by `rot` degrees, as an SVG path. */
export function splot(seed: string, cx: number, cy: number, w: number, fill: string, { h, rot = 0, attrs = "" }: { h?: number; rot?: number; attrs?: string } = {}) {
  const s = splotShape(seed);
  const sx = w / W;
  const sy = (h ?? w * s.aspect) / s.h;
  return `<path d="${s.d}" fill="${fill}" ${attrs} transform="translate(${cx} ${cy}) rotate(${rot}) scale(${sx.toFixed(4)} ${sy.toFixed(4)}) translate(${-W / 2} ${-s.h / 2})"/>`;
}

/** The same for a tile, the hand-cut rounded square (the show's map window, and in an icon a photo or a screen). */
export function tile(seed: string, cx: number, cy: number, w: number, fill: string, { h, rot = 0 }: { h?: number; rot?: number } = {}) {
  const s = tileShape(seed);
  const sx = w / W;
  const sy = (h ?? w * s.aspect) / s.h;
  return `<path d="${s.d}" fill="${fill}" transform="translate(${cx} ${cy}) rotate(${rot}) scale(${sx.toFixed(4)} ${sy.toFixed(4)}) translate(${-W / 2} ${-s.h / 2})"/>`;
}

const piece = (p: Piece, attrs = "") => splot(p.seed, p.x, p.y, p.w, p.fill, { h: p.h, rot: p.rot, attrs });

/** All eight colours round the middle, in rainbow order from the top: each a splot `w` wide and `h` long, `d` out, pointing outwards. */
export function ringSpots(d: number, w: number, h: number): Piece[] {
  return ALL.map((fill, i) => {
    const deg = -90 + i * 45;
    const a = (deg * Math.PI) / 180;
    return { seed: `icon-ring-${i}`, x: Math.round(512 + d * Math.cos(a)), y: Math.round(512 + d * Math.sin(a)), w, h, rot: deg + 90, fill };
  });
}

/** The ring as SVG paths. The app icon is `ring(250, 262, 262, MIX)`. */
export function ring(d: number, w: number, h: number, attrs = "") {
  return ringSpots(d, w, h)
    .map((p) => piece(p, attrs))
    .join("\n  ");
}

/**
 * The ring again, overlapping like a pinwheel: every petal lies on the one before it, the first one on the last.
 * `edge` is a white cut between them (0 for none). Needs no blending, so it looks the same everywhere.
 */
export function pinwheel(d: number, w: number, h: number, edge: number) {
  const petal = (i: number, fill: string, grow = 0) => {
    const p = ringSpots(d, w, h)[i]!;
    return splot(p.seed, p.x, p.y, w + grow, fill, { h: h + grow, rot: p.rot });
  };
  const all = ALL.flatMap((fill, i) => [petal(i, "#FFFFFF", edge), petal(i, fill)]);
  // Drawn in order, the last petal would lie on the first. Draw the first once more on top, except where the second covers it.
  const seam = `<mask id="under-second"><rect width="1024" height="1024" fill="#fff"/>${petal(1, "#000", edge)}</mask>
  <g mask="url(#under-second)">${petal(0, "#FFFFFF", edge)}${petal(0, ALL[0])}</g>`;
  return [...all, seam].join("\n  ");
}

/** A plain seeded generator, so a drawing is the same every time it is made. */
export function lcg(seed: number) {
  let s = seed >>> 0;
  return () => (s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 2 ** 32;
}

/**
 * Terrazzo: chips of all eight colours scattered between `lo` and `hi`. `plan` is [how many, smallest, largest] from
 * the big chips down to the specks; `gap` is the room between two chips (negative lets them overlap by that much).
 * A chip never gets the colour of a chip next to it.
 */
export function terrazzoChips(seed: number, plan: readonly (readonly [number, number, number])[], gap: number, lo: number, hi: number): Piece[] {
  const r = lcg(seed);
  const placed: { x: number; y: number; rad: number; fill: string }[] = [];
  const out: Piece[] = [];
  let turn = 0;
  for (const [count, min, max] of plan) {
    let made = 0;
    for (let tries = 0; made < count && tries < 6000; tries++) {
      const w = min + r() * (max - min);
      const x = lo + r() * (hi - lo);
      const y = lo + r() * (hi - lo);
      const rad = w / 2;
      if (placed.some((p) => Math.hypot(p.x - x, p.y - y) < p.rad + rad + gap)) continue;
      const near = placed.filter((p) => Math.hypot(p.x - x, p.y - y) < p.rad + rad + 150).map((p) => p.fill);
      let fill: string = ALL[turn++ % 8]!;
      for (let k = 0; k < 8 && near.includes(fill); k++) fill = ALL[turn++ % 8]!;
      placed.push({ x, y, rad, fill });
      out.push({ seed: `chip-${seed}-${out.length}`, x: Math.round(x), y: Math.round(y), w: Math.round(w), h: Math.round(w * (0.72 + r() * 0.5)), rot: Math.round(r() * 360), fill });
      made++;
    }
  }
  return out;
}

/** Terrazzo as SVG paths. The candidate the owner liked is `terrazzo(7, [[5, 230, 300], [9, 130, 190], [16, 60, 100], [16, 26, 44]], 26, -70, 1094)`. */
export function terrazzo(seed: number, plan: readonly (readonly [number, number, number])[], gap: number, lo: number, hi: number, attrs = "") {
  return terrazzoChips(seed, plan, gap, lo, hi)
    .map((p) => piece(p, attrs))
    .join("\n  ");
}
