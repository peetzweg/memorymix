import { SLIDE_SECONDS, SLIDE_SECONDS_MAX, SLIDE_SECONDS_MIN } from "../core/mix";
import { distanceKm } from "../places";
import type { ShowSlide } from "./types";

/**
 * What the show decides before anything moves: how each photo is shown, whether it has something to say, how
 * long each part lasts, and where the people of the opening stand. Pure: no DOM, no React.
 *
 * Everything is designed on a 1920 x 1080 stage (docs/mockups/round-2.html) and scaled with the screen: `u` is
 * one design pixel in screen pixels. An upright screen is designed as 1080 x 1920.
 */

/** One step from slide to slide: the new one pushes the old one out, as one piece. */
export const PUSH_MS = 800;
export const PUSH_EASE = "cubic-bezier(0.65, 0, 0.35, 1)";
export const REDUCED_MS = 300;
/** The white part of a photo that has something to say, without and with a map (from the moment it has arrived). */
export const WHITE_MS = 2400;
export const WHITE_MAP_MS = 7600;
/** The photo taking the screen from its white part. */
export const TAKE_MS = 1000;
/** How long the person who added a photo stays on it, and their fade. */
export const MARK_MS = 2000;
export const MARK_FADE_MS = 400;
/**
 * The map in the white part rests on its wide view (MAP_FROM_KM across) this long once the slide has arrived, so you
 * see where you are; then it zooms in this long to the area around the place, where the names of the bigger towns
 * nearby fade in, and rests there (about two seconds) until the photo takes the screen. How close it ends is chosen
 * per place, 200 to 360 km across (src/map/rest.ts); MAP_TO_KM is the width until the towns are loaded.
 */
export const MAP_WAIT_MS = 1500;
export const MAP_ZOOM_MS = 4000;
export const MAP_FROM_KM = 4500;
export const MAP_TO_KM = 300;
/**
 * Names on the maps, read from the couch (docs/big-screen.md, "Type for three metres"), in design px (times `u`): a
 * caption is about 40; a town's name a little less, a country's (in capitals, spaced) a little more than a town's. The
 * place map's own place is written at its dot in the place line's italic, clearly bigger than the towns around it.
 * Never under MAP_NAME_MIN_PX CSS px (a phone held at arm's length).
 */
export const CLOSING_TOWN_PX = 30;
/** The closing map's people: each dot's radius, in design px, so a colour is told apart across a room. */
export const CLOSING_DOT_PX = 11;
export const SPOT_TOWN_PX = 27;
export const SPOT_PLACE_PX = 40;
export const MAP_NAME_MIN_PX = 13;
/**
 * A photo that fills the screen drifts along the side that is cut off, there and back for as long as it stays, easing
 * at each end. One way takes this many times the time it once took at an even speed (the slide's time plus two
 * pushes), so at its fastest, halfway, it moves no faster than that did: DRIFT_EASE is steepest at 1.59 times the
 * average speed (a sine ease, pi / 2).
 */
export const DRIFT_SLOWER = 1.6;
export const DRIFT_EASE = "cubic-bezier(0.37, 0, 0.63, 1)";
/** Filling the screen may cut off at most this much of a photo; more, and it is shown whole. */
export const FILL_CUT_MAX = 0.3;
/** Each closing screen stays this long when the show plays by itself; the map from when its last dots are in. */
export const CLOSING_MS = 8000;
export const MAP_REST_MS = 4000;
/** Made into a video, the show ends on its title this long (src/export). */
export const FILM_END_MS = 4000;
/** Two photos further apart than this are at different places. */
export const PLACE_KM = 30;
const CHAPTER_MONTHS_DAYS = 60;

export interface Stage {
  w: number;
  h: number;
  /** One design pixel, in screen pixels. */
  u: number;
  portrait: boolean;
}
export const stageOf = (w: number, h: number): Stage => {
  const portrait = h > w;
  return { w, h, portrait, u: portrait ? Math.min(w / 1080, h / 1920) : Math.min(w / 1920, h / 1080) };
};

/** How long a slide stays once its photo has the screen, in ms: a video's part, or the uploader's seconds, or the default. */
export function slideMs(s: ShowSlide): number {
  if (s.clip) {
    const from = s.show?.from ?? 0;
    const to = s.show?.to ?? s.clip.secs;
    return Math.max(0.5, to - from) * 1000;
  }
  const secs = s.show?.secs;
  return (secs ? Math.max(SLIDE_SECONDS_MIN, Math.min(SLIDE_SECONDS_MAX, secs)) : SLIDE_SECONDS) * 1000;
}

/**
 * Fills the screen, or shown whole. The uploader's choice wins; otherwise it fills when filling cuts off at most
 * FILL_CUT_MAX of it. The same rule on any screen: on an upright phone it is the upright photos that fill.
 */
export function fitOf(s: Pick<ShowSlide, "w" | "h" | "show">, W: number, H: number): "fill" | "whole" {
  if (s.show?.fit === "fill") return "fill";
  if (s.show?.fit === "whole") return "whole";
  const a = s.w / s.h;
  const b = W / H;
  return 1 - Math.min(a / b, b / a) <= FILL_CUT_MAX + 1e-6 ? "fill" : "whole";
}

/** What a photo says in its white part. */
export interface Words {
  title?: string;
  place?: string;
  /** The day or month it starts, on the first photo of a new one that has words. */
  chapter?: string;
  /** A new place with a position: the map. */
  map?: { lat: number; lon: number };
}

const norm = (s: string) => s.trim().toLocaleLowerCase();

/**
 * Per slide: its words, or null when it has nothing to say. It has something to say when it has a title, or when
 * its place is new: a position more than PLACE_KM from the last known one, or (with no position) a place name
 * other than the last one. A chapter (a new day, or a new month over a long mix) is told on the first photo of
 * that chapter that has words; a chapter whose photos all have none goes untold.
 */
export function wordsOf(slides: ShowSlide[], locale?: string, mixed = false): (Words | null)[] {
  // Mixed order: no day or month to start, and no map (a new place would be nearly every photo); the title and the
  // place are still said, by the same rule.
  const dated = mixed ? [] : slides.filter((s) => s.takenAt != null).map((s) => s.takenAt!);
  const span = dated.length ? Math.max(...dated) - Math.min(...dated) : 0;
  const byMonth = span > CHAPTER_MONTHS_DAYS * 86_400_000;
  const years = new Set(dated.map((t) => new Date(t).getFullYear())).size > 1;
  const fmt = new Intl.DateTimeFormat(
    locale,
    byMonth ? { month: "long", ...(years ? { year: "numeric" } : {}) } : { weekday: "long", day: "numeric", month: "long", ...(years ? { year: "numeric" } : {}) },
  );
  const keyOf = (t: number) => {
    const d = new Date(t);
    return byMonth ? `${d.getFullYear()}-${d.getMonth()}` : `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;
  };
  // Only worth saying when there is more than one chapter.
  const chapters = new Set(dated.map(keyOf)).size > 1;
  let lastPos: { lat: number; lon: number } | undefined;
  let lastPlace: string | undefined;
  let lastKey: string | undefined;
  let pending: string | undefined;
  return slides.map((s) => {
    if (chapters && s.takenAt != null) {
      const k = keyOf(s.takenAt);
      if (k !== lastKey) pending = fmt.format(s.takenAt);
      lastKey = k;
    }
    let fresh = false;
    const pos = s.lat != null && s.lon != null ? { lat: s.lat, lon: s.lon } : undefined;
    if (pos) fresh = !lastPos || distanceKm(lastPos, pos) > PLACE_KM;
    else if (s.place?.trim()) fresh = lastPlace == null || norm(s.place) !== lastPlace;
    if (pos) lastPos = pos;
    if (s.place?.trim()) lastPlace = norm(s.place);
    const title = s.title?.trim() || undefined;
    if (!title && !fresh) return null;
    const out: Words = { title, place: s.place?.trim() || undefined };
    if (pos && fresh && !mixed) out.map = pos;
    if (pending) (out.chapter = pending), (pending = undefined);
    return out;
  });
}

/** The parts of a photo's time, in ms from the moment it starts coming in. */
export interface Timeline {
  /** Its white part ends (the photo starts taking the screen); equals `screen` when it has nothing to say. */
  white: number;
  /** The photo has the screen. */
  screen: number;
  /** The person starts to fade. */
  mark: number;
  /**
   * When the show plays by itself: the slide is done and the next comes in. Stepped, nothing ends: from `mark +
   * MARK_FADE_MS` the photo is at rest, and it stays (drifting, see `drift`) until the next press.
   */
  end: number;
  /** The drift starts (as the photo comes in when it has nothing to say, else when it has the screen), and one way takes `leg`; then back, and so on. */
  drift: number;
  leg: number;
}
export function timelineOf(s: ShowSlide, words: Words | null, reduced: boolean): Timeline {
  const arrive = reduced ? REDUCED_MS : PUSH_MS;
  const leg = (from: number, end: number) => Math.round((end + 2 * PUSH_MS - from) * DRIFT_SLOWER);
  if (!words) {
    const end = arrive + slideMs(s);
    return { white: arrive, screen: arrive, mark: arrive + MARK_MS, end, drift: 0, leg: leg(0, end) };
  }
  const white = arrive + (words.map ? WHITE_MAP_MS : WHITE_MS);
  const screen = white + (reduced ? REDUCED_MS : TAKE_MS);
  const end = screen + slideMs(s);
  return { white, screen, mark: screen + MARK_MS, end, drift: screen, leg: leg(screen, end) };
}

/** Where a photo that fills the screen is along its drift, 0 (`from`) to 1 (`to`), `t` ms after it starts coming in. For a renderer that draws frames itself (docs/video-export.md). */
export function driftAt(tl: Timeline, t: number): number {
  if (t <= tl.drift) return 0;
  const legs = (t - tl.drift) / tl.leg;
  const k = Math.floor(legs);
  const x = legs - k;
  const eased = (1 - Math.cos(Math.PI * x)) / 2;
  return k % 2 === 0 ? eased : 1 - eased;
}

/** A box for a picture: its top left corner and its size, in screen px. */
export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}
/** The photo, all of it, as large as it fits in `area`; `align` 1 puts it against the area's right edge. */
export function contain(ar: number, area: Box, alignX = 0.5, alignY = 0.5): Box {
  const w = Math.min(area.w, area.h * ar);
  const h = w / ar;
  return { x: area.x + (area.w - w) * alignX, y: area.y + (area.h - h) * alignY, w, h };
}

/**
 * Where a photo is, in each of its moments. `cover` is the size that fills the screen; every other place is that
 * box moved and scaled, so the picture is one element that only ever changes its transform.
 */
export interface Geometry {
  fit: "fill" | "whole";
  cover: { w: number; h: number };
  /** While its words are beside it. */
  intro: Box;
  /** Filling the screen: where the drift starts and where it ends. Shown whole: the same box twice. */
  from: Box;
  to: Box;
  /** The area left for the words: the left quarter, or the bottom on an upright screen. */
  words: Box;
}
export function geometryOf(s: Pick<ShowSlide, "w" | "h" | "show" | "clip">, st: Stage, still: boolean): Geometry {
  const { w: W, h: H, u } = st;
  const ar = s.w / s.h;
  const fit = fitOf(s, W, H);
  const k = Math.max(W / s.w, H / s.h);
  const cover = { w: s.w * k, h: s.h * k };
  const m = 64 * u;
  const rest: Box = st.portrait ? { x: 0, y: 0, w: W, h: H * 0.6 } : { x: W * 0.25, y: 0, w: W * 0.75, h: H };
  let from: Box;
  let to: Box;
  if (fit === "fill") {
    const fx = s.show?.fx;
    const fy = s.show?.fy;
    const overX = cover.w - W;
    const overY = cover.h - H;
    const alongX = overX > overY;
    const f = alongX ? fx : fy;
    const over = alongX ? overX : overY;
    // From one end to the other; with a point that matters, from the far end to that point.
    const start = still ? (f ?? 0.5) : f == null ? 0 : f >= 0.5 ? 0 : 1;
    const end = f ?? (still ? 0.5 : 1);
    const at = (t: number): Box => (alongX ? { x: -over * t, y: -overY / 2, ...cover } : { x: -overX / 2, y: -over * t, ...cover });
    from = at(start);
    to = at(end);
  } else {
    from = to = contain(ar, { x: 0, y: 0, w: W, h: H });
  }
  // While the words are beside it: whole, centred if that leaves the words their room, otherwise in the rest.
  const centred = contain(ar, { x: 0, y: 0, w: W, h: H });
  const roomy = st.portrait ? centred.y + centred.h <= rest.h + 1 : centred.x >= rest.x - 1;
  const intro = fit === "whole" && roomy ? centred : contain(ar, rest, st.portrait ? 0.5 : 1, 0.5);
  // The words: the white beside it (the left quarter, or more beside an upright photo), or below on an upright screen.
  const words: Box = st.portrait
    ? { x: m, y: Math.max(H * 0.6, intro.y + intro.h) + m * 0.5, w: W - 2 * m, h: H - Math.max(H * 0.6, intro.y + intro.h) - m * 1.5 }
    : { x: m, y: m, w: Math.max(W * 0.25, intro.x) - m - 24 * u, h: H - 2 * m };
  return { fit, cover, intro, from, to, words };
}

/** A box as a transform of the cover-sized element (origin top left). */
export const boxTransform = (b: Box, cover: { w: number }) => `translate(${b.x.toFixed(2)}px, ${b.y.toFixed(2)}px) scale(${(b.w / cover.w).toFixed(5)})`;

/* ---------------- The opening ---------------- */

export interface Spot {
  /** Centre, screen px. */
  x: number;
  y: number;
  /** Width, screen px. */
  size: number;
}
export interface OpeningLayout {
  /** Where each person stands in the row, and the size of their splot there. */
  row: Spot[];
  /** Where each person rests at the edge, big and cut off; `name` is where their name sits in the part on screen. */
  edge: (Spot & { name: { x: number; y: number } })[];
  /** Off the screen, where each one comes from. */
  far: { x: number; y: number }[];
  /** A few px on from `edge`: they keep drifting. */
  drift: { x: number; y: number }[];
  rows: number;
  /** The title in the row: its centre and its scale. */
  title: { y: number; scale: number };
  /** The type under a splot in the row, px. */
  nameSize: number;
  /** Width a name under a splot may take. */
  cell: number;
}

/** Minimum-cost assignment (Hungarian algorithm): `cost[i][j]` of giving person i place j. Returns each person's place. */
export function assign(cost: number[][]): number[] {
  const n = cost.length;
  const INF = Number.POSITIVE_INFINITY;
  const uu = new Array<number>(n + 1).fill(0);
  const v = new Array<number>(n + 1).fill(0);
  const p = new Array<number>(n + 1).fill(0);
  const way = new Array<number>(n + 1).fill(0);
  for (let i = 1; i <= n; i++) {
    p[0] = i;
    let j0 = 0;
    const minv = new Array<number>(n + 1).fill(INF);
    const used = new Array<boolean>(n + 1).fill(false);
    do {
      used[j0] = true;
      const i0 = p[j0]!;
      let delta = INF;
      let j1 = 0;
      for (let j = 1; j <= n; j++) {
        if (used[j]) continue;
        const cur = cost[i0 - 1]![j - 1]! - uu[i0]! - v[j]!;
        if (cur < minv[j]!) (minv[j] = cur), (way[j] = j0);
        if (minv[j]! < delta) (delta = minv[j]!), (j1 = j);
      }
      for (let j = 0; j <= n; j++) {
        if (used[j]) (uu[p[j]!] = uu[p[j]!]! + delta), (v[j] = v[j]! - delta);
        else minv[j] = minv[j]! - delta;
      }
      j0 = j1;
    } while (p[j0] !== 0);
    do {
      const j1 = way[j0]!;
      p[j0] = p[j1]!;
      j0 = j1;
    } while (j0);
  }
  const out = new Array<number>(n).fill(0);
  for (let j = 1; j <= n; j++) if (p[j]) out[p[j]! - 1] = j - 1;
  return out;
}

/** A seeded number in [0, 1) from a string. */
export function seeded(s: string, k = 0): number {
  let h = 2166136261 ^ k;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  h = Math.imul(h ^ (h >>> 15), 2246822507);
  return ((h ^ (h >>> 13)) >>> 0) / 2 ** 32;
}

/**
 * The opening's places. Everyone in rows under the title (four or fewer: one row; five to eight: two; more:
 * smaller and more rows), and big at the edges before that: top and bottom for up to eight, all round for more.
 * Each person gets the edge place nearest their place in the row, by the smallest total distance, so no two
 * paths cross on the way.
 */
export function openingLayout(n: number, st: Stage, titleH: number, seeds: string[], safe = 0): OpeningLayout {
  const { w: W, h: H, u } = st;
  // `safe`: px kept clear at the top and bottom for a device's own controls (never on the big screen).
  const margin = Math.max(80 * u, safe);
  const titleScaleFor = (r: number) => (r === 1 ? 0.8 : r === 2 ? 0.68 : 0.55);
  const gap = 70 * u;
  const tryRows = (r: number) => {
    const cols = Math.ceil(n / r);
    const cellW = (W - 2 * margin) / cols;
    const cellH = (H - 2 * margin - titleH * titleScaleFor(r) - gap) / r;
    const size = Math.min(300 * u, cellW * 0.78, cellH / 1.5);
    return { r, cols, cellW, size };
  };
  let g = tryRows(n <= 4 ? 1 : 2);
  if (st.portrait && n > 2) {
    // Upright: fewer to a row.
    g = tryRows(Math.ceil(n / 3));
    for (let r = Math.ceil(n / 4); r <= n; r++) {
      const t = tryRows(r);
      if (t.size > g.size) g = t;
    }
  } else if (n > 8) {
    g = tryRows(3);
    for (let r = 3; r <= n; r++) {
      const t = tryRows(r);
      if (t.size > g.size) g = t;
    }
  }
  const { r: rows, cols, size } = g;
  const step = Math.min(g.cellW, size * 1.3);
  const rowStep = size * 1.5;
  const tScale = titleScaleFor(rows);
  const block = titleH * tScale + gap + rows * rowStep - (rowStep - size) + size * 0.3;
  const top = Math.max(safe || margin * 0.5, (H - block) / 2);
  const titleY = top + (titleH * tScale) / 2;
  const row: Spot[] = [];
  for (let i = 0; i < n; i++) {
    const r = Math.floor(i / cols);
    const inRow = Math.min(cols, n - r * cols);
    const c = i - r * cols;
    row.push({ x: W / 2 + (c - (inRow - 1) / 2) * step, y: top + titleH * tScale + gap + r * rowStep + size / 2, size });
  }
  // The edge: places along the top and bottom (and the sides, for a crowd).
  const all = n > 8;
  const slots: { x: number; y: number; nx: number; ny: number }[] = [];
  let edgeSize: number;
  if (!all) {
    const top = Math.ceil(n / 2);
    const bot = n - top;
    edgeSize = Math.min(600 * u, (W / Math.max(1, top)) * 1.08, H * 0.62);
    const inset = edgeSize * 0.12;
    for (let k = 0; k < top; k++) slots.push({ x: (W * (k + 0.5)) / top, y: inset, nx: 0, ny: -1 });
    for (let k = 0; k < bot; k++) slots.push({ x: (W * (k + 0.5)) / bot, y: H - inset, nx: 0, ny: 1 });
  } else {
    const per = 2 * (W + H);
    const d = per / n;
    edgeSize = Math.min(600 * u, d * 1.15);
    const inset = edgeSize * 0.12;
    for (let k = 0; k < n; k++) {
      let t = (k + 0.5) * d;
      if (t < W) slots.push({ x: t, y: inset, nx: 0, ny: -1 });
      else if ((t -= W) < H) slots.push({ x: W - inset, y: t, nx: 1, ny: 0 });
      else if ((t -= H) < W) slots.push({ x: W - t, y: H - inset, nx: 0, ny: 1 });
      else slots.push({ x: inset, y: H - (t - W), nx: -1, ny: 0 });
    }
  }
  const cost = row.map((p) => slots.map((s) => Math.hypot(p.x - s.x, p.y - s.y)));
  const pick = assign(cost);
  const edge = row.map((_, i) => {
    const s = slots[pick[i]!]!;
    // The name sits in the middle of the part that is on screen.
    const half = edgeSize / 2;
    const x0 = Math.max(0, s.x - half);
    const x1 = Math.min(W, s.x + half);
    const y0 = Math.max(0, s.y - half);
    const y1 = Math.min(H, s.y + half);
    return { x: s.x, y: s.y, size: edgeSize, name: { x: (x0 + x1) / 2, y: (y0 + y1) / 2 }, n: [s.nx, s.ny] as const };
  });
  const far = edge.map((e) => {
    const dx = e.x - W / 2;
    const dy = e.y - H / 2;
    const l = Math.hypot(dx, dy) || 1;
    const out = edgeSize + 240 * u;
    return { x: e.x + (dx / l) * out, y: e.y + (dy / l) * out };
  });
  const drift = edge.map((e, i) => {
    const a = seeded(seeds[i] ?? String(i), 7) * Math.PI * 2;
    const r = (10 + seeded(seeds[i] ?? String(i), 8) * 10) * u;
    return { x: e.x + Math.cos(a) * r, y: e.y + Math.sin(a) * r };
  });
  const nameSize = Math.max(26 * u, Math.min(rows === 1 ? 52 * u : 38 * u, size * 0.19));
  return { row, edge: edge.map(({ n: _n, ...e }) => e), far, drift, rows, title: { y: titleY, scale: tScale }, nameSize, cell: step * 0.96 };
}

/** The opening's own timing, from the moment it starts. */
export function openingTimes(n: number, reduced: boolean) {
  if (reduced) return { title: 0, stagger: 0, arrive: 0, first: 0, gather: 0, rested: 2500 };
  const stagger = n > 1 ? Math.min(150, 1500 / (n - 1)) : 0;
  const arrive = 1400;
  const first = 500;
  const gather = Math.max(3000, first + (n - 1) * stagger + arrive + 600);
  return { title: 0, stagger, arrive, first, gather, rested: gather + 1500 + 1500 };
}
export const GATHER_MS = 1500;
/** Someone stepping forward, and back (docs/mockups/final.css, h12-grow). */
export const STEP_MS = 1000;
/** How long a greeting stays: long enough to read. */
export const helloMs = (text: string) => STEP_MS + 3500 + 55 * [...text.trim()].length;
