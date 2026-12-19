import { useEffect, useLayoutEffect, useMemo, useRef } from "react";
import { geoAzimuthalEquidistant, geoPath } from "d3-geo";
import { splotShape, tileShape, W } from "../app/splot";
import { FINEST_KM, finestIn, landCache, loadFinestLand, loadLand, pixelRatio } from "./land";
import { bordersCache, drawLabels, labelColors, layoutLabels, loadBorders } from "./detail";
import { biggestTowns, biggestTownsNow, distanceKm } from "../places";
import type { LatLon } from "./types";
import { useClock } from "../show/clock";

/**
 * One place, in a squarish hand-cut window: the map a photo's white part carries (docs/mockups, the show's
 * "words" column). Flat and neutral (water and land as two greys of the ink, white borders, no shading), drawn on
 * the device from the shipped Natural Earth data. It opens wide, so you see where in the world you are, and zooms in
 * to the country around the place; once it rests there, the names of the bigger towns nearby fade in.
 *
 * The zoom is a transform (one scale on a few pictures), so it costs the browser nothing per frame. One picture
 * can't be sharp from a continent down to a region (that would be tens of thousands of pixels a side), so the
 * map is a few pictures, each covering a few times less than the one under it and sharp across its own part of
 * the zoom; each fades in over the one below once it fills the window. The closest is sharp at rest, with the
 * finest coast. The names are drawn on their own picture at rest size, outside the zoom, so they are never scaled.
 */

const EARTH_KM = 6371;
const INK = [32, 29, 29] as const;
/** Ink at `a` on white, as a solid colour. */
const inkAt = (a: number) => `rgb(${INK.map((c) => Math.round(255 - (255 - c) * a)).join(" ")})`;
export const SPOT_WATER = inkAt(0.06);
export const SPOT_LAND = inkAt(0.16);
/** No picture has more pixels than this a side. */
const MAX_PX = 2600;
/** At most this many pictures, and each covers at most this many times the one above it. */
const MAX_LEVELS = 3;
const MAX_STEP = 4;
/** Names: at most this many, and their size in CSS px of the window (at least NAME_MIN_PX) unless given. */
const MAX_NAMES = 3;
const NAME_PX = 1 / 18;
const NAME_MIN_PX = 13;
const NAMES_FADE_MS = 600;
/** The mark on the place, as a part of the window's width: a plain "here", an ink splot with a white rim. */
const HERE_DOT = 0.075;
const FONT = '"Cooper", "Cooper Fallback", Georgia, serif';

/** Whether a box (x0, y0, x1, y1 in px of a window `size` wide) is inside the window's hand-cut shape, with a little room. */
function insideWindow(seed: string, size: number) {
  const outline = new Path2D(tileShape(seed).d);
  const k = size / W;
  const probe = (typeof OffscreenCanvas !== "undefined" ? new OffscreenCanvas(1, 1) : document.createElement("canvas")).getContext("2d") as CanvasRenderingContext2D;
  const pad = 0.035 * W; // a little room from the edge
  return ([x0, y0, x1, y1]: [number, number, number, number]) =>
    [[x0, y0], [x1, y0], [x0, y1], [x1, y1], [(x0 + x1) / 2, y0], [(x0 + x1) / 2, y1]].every(([x, y]) => {
      const sx = x! / k;
      const sy = y! / k;
      return [[0, 0], [pad, 0], [-pad, 0], [0, pad], [0, -pad]].every(([dx, dy]) => probe.isPointInPath(outline, sx + dx!, sy + dy!));
    });
}

export interface PlaceLabel {
  /** Where the name's line starts, ends or is centred (`align`), and its middle, in px of the window. */
  x: number;
  y: number;
  align: "left" | "right" | "center";
  box: [number, number, number, number];
}

let measureCtx: CanvasRenderingContext2D | null = null;
/**
 * Where the place's own name goes at the dot, in the place line's italic at `px`: beside it, else above or below it,
 * where it covers none of `keep` (the biggest towns nearby, in px of the window) if it can; null when it does not fit
 * the window at that size (the place line under the title says it then).
 */
export function placeLabel(text: string, px: number, size: number, seed: string, keep: [number, number][] = []): PlaceLabel | null {
  measureCtx ??= document.createElement("canvas").getContext("2d");
  if (!measureCtx) return null;
  measureCtx.font = `italic 400 ${px}px ${FONT}`;
  const tw = measureCtx.measureText(text).width;
  const h = (size * tileShape(seed).h) / W;
  const cx = size / 2;
  const cy = h / 2;
  const r = (size * HERE_DOT) / 2;
  const gap = px * 0.3;
  const half = px * 0.6;
  const inside = insideWindow(seed, size);
  const tries: PlaceLabel[] = [
    { x: cx + r + gap, y: cy, align: "left", box: [cx + r + gap, cy - half, cx + r + gap + tw, cy + half] },
    { x: cx - r - gap, y: cy, align: "right", box: [cx - r - gap - tw, cy - half, cx - r - gap, cy + half] },
    { x: cx, y: cy - r - gap - half, align: "center", box: [cx - tw / 2, cy - r - gap - 2 * half, cx + tw / 2, cy - r - gap] },
    { x: cx, y: cy + r + gap + half, align: "center", box: [cx - tw / 2, cy + r + gap, cx + tw / 2, cy + r + gap + 2 * half] },
  ];
  const fits = tries.filter((t) => inside(t.box));
  const m = px * 0.6; // a town's mark and the start of its name
  return fits.find((t) => !keep.some(([x, y]) => x > t.box[0] - m && x < t.box[2] + m && y > t.box[1] - m && y < t.box[3] + m)) ?? fits[0] ?? null;
}

/** The biggest towns that will be named around the place at rest, in px of the window: the place's name keeps off them. */
function townsToKeep(at: LatLon, size: number, h: number, toKm: number): [number, number][] {
  const proj = geoAzimuthalEquidistant().rotate([-at.lon, -at.lat]).translate([size / 2, h / 2]).scale(size / (toKm / EARTH_KM)).clipAngle(80);
  const near = (size * 25) / toKm; // its suburbs are not named
  const pts: [number, number][] = [];
  for (const t of biggestTownsNow((lat, lon) => Math.abs(lat - at.lat) * 111 < toKm && distanceKm(at, { lat, lon }) < toKm, 12) ?? []) {
    const p = proj([t.lon, t.lat]);
    if (!p || p[0] < 0 || p[0] > size || p[1] < 0 || p[1] > h || Math.hypot(p[0] - size / 2, p[1] - h / 2) < near) continue;
    pts.push(p);
    if (pts.length >= 2) break;
  }
  return pts;
}

/** Start loading what the map draws from, before it is needed. */
export function warmSpotMap() {
  void loadLand(true).catch(() => undefined);
  void loadBorders(true).catch(() => undefined);
  void loadFinestLand().catch(() => undefined);
  void biggestTowns(() => false, 0).catch(() => undefined);
}

/** The window's outline scaled to `w` px, for `clip-path: path()`. */
function clipFor(seed: string, w: number) {
  const k = w / W;
  return `path("${tileShape(seed).d.replace(/-?\d+(\.\d+)?/g, (n) => (Number(n) * k).toFixed(1))}")`;
}

/**
 * The pictures of a zoom from `fromKm` to `toKm` across: the km each covers, closest first. Evenly spread in log
 * space, as few as keep each one sharp (`MAX_PX` for a window of `px` device pixels).
 */
export function levelsFor(fromKm: number, toKm: number, px: number): number[] {
  const zoom = Math.max(1, fromKm / toKm);
  const step = Math.max(1.05, Math.min(MAX_STEP, MAX_PX / px));
  const n = Math.max(1, Math.min(MAX_LEVELS, Math.ceil(Math.log(zoom) / Math.log(step) - 1e-9)));
  const f = zoom ** (1 / n);
  return Array.from({ length: n }, (_, i) => toKm * f ** (i + 1));
}

export interface SpotMapProps {
  at: LatLon;
  /** The place's name, written at the mark (see `placeLabel`) from the start, at `placePx` CSS px. */
  place?: string;
  placePx?: number;
  /** The towns' names in CSS px; left out, by the window's size. */
  namePx?: number;
  /** The window's shape: a hand-cut rounded square (src/app/splot.ts, tileShape). */
  seed: string;
  /** Width in px. */
  size: number;
  /** Km across at the start and at the end of the zoom. */
  fromKm: number;
  toKm: number;
  /** The zoom's length; 0: it rests close in from the start, names and all. It rests on the wide view until `delay`. */
  ms: number;
  /** When the zoom starts, ms from now. */
  delay?: number;
  /**
   * Draw the closer pictures, the detailed land and the names only from this many ms from now: drawing them are
   * long tasks, kept out of a slide's arrival.
   */
  fineAfter?: number;
  className?: string;
}

export function SpotMap({ at, place, placePx = 0, namePx, seed, size, fromKm, toKm, ms, delay = 0, fineAfter = 0, className = "" }: SpotMapProps) {
  const clock = useClock();
  const zoomRef = useRef<HTMLDivElement>(null);
  const namesRef = useRef<HTMLCanvasElement>(null);
  const levelRefs = useRef<(HTMLCanvasElement | null)[]>([]);
  const shape = tileShape(seed);
  const h = (size * shape.h) / W;
  // A window taller than wide needs a little more land above and below than across.
  const cover = Math.max(1, h / size);
  const dpr = pixelRatio(clock, 2);
  const all = levelsFor(fromKm, toKm, size * dpr);
  // At rest from the start: only the closest picture.
  const levels = ms ? all : all.slice(0, 1);
  const key = levels.map((k) => k.toFixed(1)).join(",");
  const label = useMemo(
    () => (place && placePx ? placeLabel(place, placePx, size, seed, townsToKeep(at, size, h, toKm)) : null),
    [place, placePx, size, seed, at.lat, at.lon, h, toKm], // eslint-disable-line react-hooks/exhaustive-deps
  );
  const labelKey = label?.box.map((v) => v.toFixed(1)).join(",") ?? "";

  // The zoom: a scale from the wide view to the close one, even in how fast it feels (in log space), eased in and
  // out; each closer picture fades in over the wider one once it fills the window; the names after it has settled.
  useLayoutEffect(() => {
    const el = zoomRef.current;
    if (!el || !ms) return;
    const ease = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2);
    const N = 48;
    const view = (t: number) => fromKm * (toKm / fromKm) ** ease(t);
    const scale: Keyframe[] = [];
    for (let i = 0; i <= N; i++) scale.push({ offset: i / N, transform: `scale(${(toKm / view(i / N)).toFixed(5)})` });
    const timing = { duration: ms, delay, fill: "both", easing: "linear" } as const;
    const anims = [el.animate(scale, timing)];
    levels.forEach((km, i) => {
      const c = levelRefs.current[i];
      if (!c || i === levels.length - 1) return; // the widest is always there
      const hi = (0.95 * km) / cover;
      const lo = (0.75 * km) / cover;
      const frames: Keyframe[] = [];
      for (let j = 0; j <= N; j++) frames.push({ offset: j / N, opacity: Math.max(0, Math.min(1, (hi - view(j / N)) / (hi - lo))) });
      anims.push(c.animate(frames, timing));
    });
    const names = namesRef.current;
    if (names) anims.push(names.animate([{ opacity: 0 }, { opacity: 1 }], { duration: NAMES_FADE_MS, delay: delay + ms + 150, fill: "both", easing: "ease-out" }));
    return () => anims.forEach((a) => a.cancel());
  }, [ms, delay, fromKm, toKm, key, cover]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    let gone = false;
    const finest = toKm * cover < FINEST_KM;
    /** What each picture has been drawn with: 0 nothing, 1 the coarse land, 2 the fine land, 3 the finest coast. */
    const drawn = levels.map(() => 0);
    const start = ms ? levels.length - 1 : 0; // the picture seen first
    const canvases = levels.map((km, i) => {
      const c = levelRefs.current[i]!;
      const side = (size * km) / toKm;
      const px = Math.min(MAX_PX, Math.round(side * dpr));
      c.width = c.height = px;
      return { c, km, side, px };
    });

    const best = (i: number, fineOk: boolean) => {
      if (fineOk && bordersCache.fineV) {
        if (i === 0 && finest && landCache.finestV) return 3;
        if (landCache.fineV) return 2;
      }
      return landCache.coarseV && bordersCache.coarseV ? 1 : 0;
    };
    const draw = (i: number, q: number) => {
      const { c, km, side, px } = canvases[i]!;
      const ctx = c.getContext("2d");
      if (!ctx) return;
      const cssToPx = px / side;
      const proj = geoAzimuthalEquidistant()
        .rotate([-at.lon, -at.lat])
        .translate([px / 2, px / 2])
        .scale((size * cssToPx) / (toKm / EARTH_KM))
        .clipAngle(80)
        .clipExtent([[-2, -2], [px + 2, px + 2]])
        .precision(0.4);
      const path = geoPath(proj, ctx);
      let land = q === 2 ? landCache.fineV : landCache.coarseV;
      if (q === 3) {
        // Only the 1:10m polygons around the place: the whole world's would cost seconds.
        const dLat = (km / 2 / 111) * 1.3;
        const dLon = dLat / Math.max(0.1, Math.cos((at.lat * Math.PI) / 180));
        land = finestIn(at.lon - dLon, at.lat - dLat, at.lon + dLon, at.lat + dLat);
      }
      if (!land) return;
      ctx.fillStyle = SPOT_WATER;
      ctx.fillRect(0, 0, px, px);
      ctx.beginPath();
      path(land);
      ctx.fillStyle = SPOT_LAND;
      ctx.fill();
      const b = q >= 2 ? bordersCache.fineV : bordersCache.coarseV;
      if (b) {
        ctx.beginPath();
        path(b.lines);
        ctx.strokeStyle = "#fff";
        ctx.lineJoin = "round";
        ctx.lineWidth = Math.max(1, size / 220) * cssToPx;
        ctx.stroke();
      }
      if (drawn[i] === 0 && i === start) c.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 300, easing: "ease-out" });
      drawn[i] = q;
    };

    // The names, at rest size, kept inside the window and off the person's splot.
    let named = false;
    const names = () => {
      named = true;
      const c = namesRef.current!;
      const w = Math.round(size * dpr);
      const hh = Math.round(h * dpr);
      c.width = w;
      c.height = hh;
      const proj = geoAzimuthalEquidistant().rotate([-at.lon, -at.lat]).translate([w / 2, hh / 2]).scale((size * dpr) / (toKm / EARTH_KM)).clipAngle(80);
      const inCss = insideWindow(seed, size);
      const inside = ([x0, y0, x1, y1]: [number, number, number, number]) => inCss([x0 / dpr, y0 / dpr, x1 / dpr, y1 / dpr]);
      const dot = size * HERE_DOT * dpr;
      // The place's own name is there already; a town's name keeps a little more than its own gap from it.
      const tp = Math.round((namePx ?? Math.max(NAME_MIN_PX, size * NAME_PX)) * dpr);
      const m = tp * 0.3;
      const taken = label ? [[label.box[0] * dpr - m, label.box[1] * dpr - m, label.box[2] * dpr + m, label.box[3] * dpr + m] as [number, number, number, number]] : [];
      clock.hold(
        layoutLabels({
          proj,
          w,
          h: hh,
          dpr,
          maxTowns: MAX_NAMES,
          townPx: tp,
          inside,
          taken,
          // Clear of the mark, and of the town the place is in (its name is the place's, or the mark says it).
          avoid: [[w / 2, hh / 2, Math.max(dot * 0.75, (dpr * size * 18) / toKm)]],
        }).then((labels) => {
          if (gone) return;
          const ctx = c.getContext("2d")!;
          ctx.clearRect(0, 0, w, hh);
          drawLabels(ctx, labels, w, hh, labelColors(c), dpr);
        }, () => undefined),
      );
    };

    // One picture per task, so no one task is long; the close pictures, the detail and the names only from `fineAfter`.
    const t0 = clock.now();
    let timer = 0;
    const pump = () => {
      timer = 0;
      if (gone) return;
      const late = clock.now() - t0 >= fineAfter;
      for (let i = levels.length - 1; i >= 0; i--) {
        if (!late && i !== start) continue;
        const q = best(i, late);
        if (q > drawn[i]!) {
          draw(i, q);
          timer = clock.setTimeout(pump, 0);
          return;
        }
      }
      if (late && !named && drawn[0]! > 0) {
        names();
        timer = clock.setTimeout(pump, 0);
        return;
      }
      if (!late) timer = clock.setTimeout(pump, fineAfter - (clock.now() - t0));
    };
    const kick = () => {
      if (gone) return;
      clock.clearTimeout(timer);
      pump();
    };
    // A video waits for the land before it draws the frame.
    clock.hold(Promise.all([loadLand(false), loadBorders(false)]).then(kick, () => undefined));
    clock.hold(Promise.all([loadLand(true), loadBorders(true)]).then(kick, () => undefined));
    if (finest) clock.hold(loadFinestLand().then(kick, () => undefined));
    return () => {
      gone = true;
      clock.clearTimeout(timer);
    };
  }, [at.lat, at.lon, size, toKm, key, dpr, h, seed, labelKey, namePx]); // eslint-disable-line react-hooks/exhaustive-deps

  const dotShape = splotShape(`${seed}:dot`);
  const dot = size * HERE_DOT;
  const dotH = (dot * dotShape.h) / W;
  // The "here" mark's white rim, in the splot's own units.
  const rim = ((size * 0.014) / dot) * W;
  return (
    <div className={`spot-map ${className}`} style={{ position: "relative", overflow: "hidden", width: size, height: h, clipPath: clipFor(seed, size), background: SPOT_WATER }} aria-hidden>
      <div ref={zoomRef} style={{ position: "absolute", inset: 0, transformOrigin: "50% 50%" }}>
        {levels
          .map((km, i) => {
            const side = (size * km) / toKm;
            return (
              <canvas
                key={i}
                ref={(c) => void (levelRefs.current[i] = c)}
                style={{ position: "absolute", left: size / 2 - side / 2, top: h / 2 - side / 2, width: side, height: side }}
              />
            );
          })
          .reverse()}
      </div>
      <canvas ref={namesRef} style={{ position: "absolute", left: 0, top: 0, width: size, height: h }} />
      <svg
        viewBox={`0 0 ${W} ${dotShape.h.toFixed(2)}`}
        preserveAspectRatio="none"
        style={{ position: "absolute", left: size / 2 - dot / 2, top: h / 2 - dotH / 2, width: dot, height: dotH, overflow: "visible" }}
      >
        <path d={dotShape.d} fill="var(--show-ink, #201d1d)" stroke="#fff" strokeWidth={rim * 2} strokeLinejoin="round" paintOrder="stroke" />
      </svg>
      {label && (
        <span
          className="spot-place"
          style={{
            position: "absolute",
            top: label.y,
            left: label.align === "right" ? undefined : label.x,
            right: label.align === "right" ? size - label.x : undefined,
            translate: label.align === "center" ? "-50% -50%" : "0 -50%",
            fontSize: placePx,
            lineHeight: 1.2,
            whiteSpace: "nowrap",
          }}
        >
          <bdi>{place}</bdi>
        </span>
      )}
    </div>
  );
}
