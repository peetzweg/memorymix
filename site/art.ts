/**
 * The landing page's picture, written into index.html at build time (site/vite.config.ts): no script draws or moves it.
 *
 * At rest it is the app's mark, the ring of eight (src/brand/marks.ts, the app icon), and nothing else. In motion,
 * once: the page opens as terrazzo across the first screen, the eight big chips drift together into the ring,
 * overlapping and mixing, and the gathering pushes every other chip out of the screen, each on its own way out.
 * Every piece is laid out in place (the ring's where it rests, the others where they start, unseen at rest); the
 * animation only moves them (transform and opacity), so the page's layout never moves. styles.css has the timing.
 *
 * Lengths the CSS knows and this file doesn't:
 *   --U   the terrazzo's unit: a chip `w` wide (in the icon's 1024 box) starts w / 1024 of it wide.
 *   --k   the ring's size as a part of --U (so a chip's starting scale, a plain number, is computed here).
 *   --ry  where the ring's middle is, from the top of the screen (an estimate per layout; only the motion depends on it).
 */
import { lcg, ringSpots, splot, terrazzoChips, type Piece } from "../src/brand/marks";
import { splotShape, W, type SplotShape } from "../src/app/splot";

/** The ring, as the app icon draws it: `ring(250, 262, 262, MIX)`. */
const RING = ringSpots(250, 262, 262);
/** The terrazzo the page opens as: 8 big chips (they become the ring), then medium, small and specks. In the icon's 1024 box, standing for the first screen. */
const CHIPS = terrazzoChips(7, [[8, 170, 230], [6, 96, 130], [10, 50, 78], [12, 22, 40]], 34, 40, 984);

const f = (n: number, d = 3) => String(+n.toFixed(d));
const angle = (x: number, y: number) => Math.atan2(y - 512, x - 512);

/** The ring's pieces, each brought in from a big chip of the terrazzo: the chips and pieces are matched by their angle round the middle, so each travels inwards and nothing crosses. */
export function mark() {
  const big = CHIPS.slice(0, 8).sort((a, b) => angle(a.x, a.y) - angle(b.x, b.y));
  const ring = [...RING].sort((a, b) => angle(a.x, a.y) - angle(b.x, b.y));
  // Turn the chips round until the total way travelled is least.
  let best = 0;
  let bestCost = Infinity;
  for (let k = 0; k < 8; k++) {
    const cost = ring.reduce((sum, p, i) => sum + Math.hypot(big[(i + k) % 8]!.x - p.x, big[(i + k) % 8]!.y - p.y), 0);
    if (cost < bestCost) [best, bestCost] = [k, cost];
  }
  const r = lcg(41);
  const pieces = ring.map((p, i) => {
    const c = big[(i + best) % 8]!;
    const style = [
      `--ox:${f((p.x / 1024) * 100, 2)}%`,
      `--oy:${f((p.y / 1024) * 100, 2)}%`,
      // Where the chip's middle starts, as a part of the screen, and where the piece's middle is, as a part of the ring.
      `--sx:${f((c.x / 1024) * 100, 2)}`,
      `--sy:${f((c.y / 1024) * 100, 2)}`,
      `--px:${f((p.x - 512) / 1024)}`,
      `--py:${f((p.y - 512) / 1024)}`,
      `--cw:${f(c.w / p.w)}`,
      `--ch:${f(c.h / p.h)}`,
      `--tr:${Math.round(c.rot - p.rot)}deg`,
      `--d:${Math.round(r() * 160)}ms`,
    ].join(";");
    return `<i style="${style}"><svg viewBox="0 0 1024 1024" aria-hidden="true" focusable="false">${splot(p.seed, p.x, p.y, p.w, p.fill, { h: p.h, rot: p.rot })}</svg></i>`;
  });
  return `<div class="mark" aria-hidden="true">${pieces.join("")}</div>`;
}

/** Where the ring's middle stands in the terrazzo's 1024 box: half way across, a little above half way down (--ry). */
const MIDDLE = { x: 512, y: 500 };

/**
 * Every chip that isn't in the ring. Each is laid out where it starts and rests unseen there; the animation pushes
 * it out of the screen, away from the ring's middle, as the ring gathers. Each has its own push: the chips nearest
 * the middle go first (the push spreads outwards), the big ones are heavier (slower to get going, a slower turn),
 * and each strays a little off the straight line out. How far is worked out in the CSS, per screen, so each one
 * ends wholly past whichever edge it reaches first, at any size.
 */
export function specks() {
  const rest = CHIPS.slice(8);
  const r = lcg(23);
  const sizes = rest.map((c) => c.w);
  const [small, big] = [Math.min(...sizes), Math.max(...sizes)];
  // The specks share a few shapes (they are small, turned and stretched differently): the page stays light.
  const shapes = SHAPES.map((seed) => splotShape(seed));
  const defs = `<svg class="defs" aria-hidden="true" focusable="false"><defs>${shapes.map((sh, i) => `<symbol id="speck-${i}" viewBox="0 0 ${W} ${f(sh.h, 2)}"><path d="${sh.d}"/></symbol>`).join("")}</defs></svg>`;
  const chips = rest.map((c, i) => {
    const weight = (c.w - small) / (big - small);
    const out = Math.hypot(c.x - MIDDLE.x, c.y - MIDDLE.y) / 724;
    return speck(c, i % SHAPES.length, shapes[i % SHAPES.length]!, {
      delay: 150 + out * 1150 + r() * 250,
      duration: 1000 + weight * 420 + r() * 150,
      turn: (r() < 0.5 ? -1 : 1) * (30 + (1 - weight) * 110 + r() * 50),
      stray: (r() - 0.5) * 26,
    });
  });
  return `<div class="specks" aria-hidden="true">${defs}${chips.join("")}</div>`;
}

const SHAPES = ["speck-a", "speck-b", "speck-c", "speck-d", "speck-e"];

function speck(c: Piece, shape: number, s: SplotShape, push: { delay: number; duration: number; turn: number; stray: number }) {
  const style = [
    `left:${f((c.x / 1024) * 100, 2)}%`,
    `top:${f((c.y / 1024) * 100, 2)}%`,
    `--sx:${f((c.x / 1024) * 100, 2)}`,
    `--sy:${f((c.y / 1024) * 100, 2)}`,
    `--w:${f(c.w / 1024)}`,
    // Half its longest reach, as a part of --U: past an edge by this much, none of it shows.
    `--m:${f((Math.hypot(c.w, c.h) / 2 / 1024) * 1.15)}`,
    `--r:${c.rot}deg`,
    `--hy:${f(c.h / (c.w * s.aspect))}`,
    `--t:${Math.round(push.turn)}deg`,
    `--j:${f(push.stray, 1)}deg`,
    `--d:${Math.round(push.delay)}ms`,
    `--dur:${Math.round(push.duration)}ms`,
    `fill:${c.fill}`,
  ].join(";");
  return `<i style="${style}"><svg viewBox="0 0 ${W} ${f(s.h, 2)}"><use href="#speck-${shape}"/></svg></i>`;
}
