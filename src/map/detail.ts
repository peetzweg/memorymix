import { feature, mesh } from "topojson-client";
import { geoArea, geoCentroid, geoPath, type GeoPermissibleObjects, type GeoProjection } from "d3-geo";
import { biggestTowns, nearestPlace, type Town } from "../places";
import { wallClock, type Clock } from "../show/clock";
import { pixelRatio } from "./land";
type Topology = Parameters<typeof feature>[0];

/**
 * Detail on top of the land: country borders, and names (towns and countries) at rest.
 * Everything is shipped with the app (world-atlas, src/places) and loaded lazily from its own origin.
 * Borders go into the same picture as the land (drawn once, moved while the camera moves);
 * names are laid out and drawn only once the camera is still, never per frame.
 */

const EARTH_KM = 6371;

export interface Country {
  name: string;
  /** Where its name goes: its shape's centre. */
  at: [number, number];
  shape: GeoPermissibleObjects;
  /** Area in steradians, to put big countries' names first. */
  area: number;
}
interface Borders {
  lines: GeoPermissibleObjects;
  countries: Country[];
}

/** coarse: 1:110m (moving, or wider than a continent). fine: 1:50m (closer in, at rest). */
export const bordersCache: { coarse?: Promise<Borders>; fine?: Promise<Borders>; coarseV?: Borders; fineV?: Borders } = {};
export const loadBorders = (fine: boolean): Promise<Borders> => {
  const key = fine ? "fine" : "coarse";
  return (bordersCache[key] ??= (fine ? import("world-atlas/countries-50m.json?url") : import("world-atlas/countries-110m.json?url"))
    .then((m) => fetch(m.default))
    .then((r) => r.json() as Promise<Topology>)
    .then((topo) => {
      const obj = topo.objects.countries! as Parameters<typeof mesh>[1];
      const lines = mesh(topo, obj, (a, b) => a !== b) as unknown as GeoPermissibleObjects;
      const fc = feature(topo, obj as Parameters<typeof feature>[1]) as unknown as { features: { properties?: { name?: string } }[] };
      const countries = fc.features
        .filter((f) => f.properties?.name)
        .map((f) => {
          const shape = f as unknown as GeoPermissibleObjects;
          // The name goes on the biggest piece (France's mainland, not its overseas parts).
          const g = (f as unknown as { geometry?: { type: string; coordinates: number[][][][] } }).geometry;
          const main =
            g?.type === "MultiPolygon"
              ? g.coordinates.map((c) => ({ type: "Polygon", coordinates: c }) as GeoPermissibleObjects).reduce((a, b) => (geoArea(b) > geoArea(a) ? b : a))
              : shape;
          return { name: f.properties!.name!, at: geoCentroid(main), shape: main, area: geoArea(shape) };
        })
        .sort((a, b) => b.area - a.area);
      const v = { lines, countries };
      bordersCache[key === "fine" ? "fineV" : "coarseV"] = v;
      return v;
    }));
};

/** Borders: quieter than the coast (lighter, thinner), never under 1 px at 1080p. */
export const borderWidth = (size: number, dpr: number) => Math.max(1 * dpr, size / 1080);

export function drawBorders(c: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D, path: ReturnType<typeof geoPath>, fine: boolean, size: number, dpr: number, color: string) {
  const b = (fine && bordersCache.fineV) || bordersCache.coarseV || bordersCache.fineV;
  if (!b) return;
  c.beginPath();
  path.context(c as CanvasRenderingContext2D)(b.lines);
  c.strokeStyle = color;
  c.lineWidth = borderWidth(size, dpr);
  c.lineJoin = "round";
  c.stroke();
}

// ——— Names ———

export interface Label {
  text: string;
  x: number;
  y: number;
  /** A town: the mark's position; the text sits beside it. */
  mark?: [number, number];
  align: CanvasTextAlign;
  country?: boolean;
  /** Its type size in device px, when the layout chose one (`LabelOpts.townPx`); else drawn at the view's own size. */
  px?: number;
}
export interface LabelOpts {
  proj: GeoProjection;
  w: number;
  h: number;
  /** Circles to keep clear: dots and stops, [x, y, r]. */
  avoid: [number, number, number][];
  /** For the globe: whether a point is on the near side. */
  visible?: (lon: number, lat: number) => boolean;
  maxTowns?: number;
  /** Device pixels per CSS px of the canvas (see `pixelRatio`); the screen's when left out. */
  dpr?: number;
  /**
   * Names at these sizes (device px) instead of the view's own: a screen seen from the couch, where the type
   * follows the show's unit and not the map's size. Country names default to 1.2 times the towns'.
   */
  townPx?: number;
  countryPx?: number;
  /**
   * The places themselves (the closing map's dots, [x, y, r] around each group), in the order they came in: each is
   * named first, by the town a person would name (`nearestPlace`), beside its dots and without a mark of its own.
   */
  places?: [number, number, number][];
  /** Boxes already taken (x0, y0, x1, y1): the place's own name on the place map. */
  taken?: [number, number, number, number][];
  /** Where a name may go, besides inside the canvas: a window that is not a rectangle. */
  inside?: (r: [number, number, number, number]) => boolean;
}

const FONT = '"Cooper", "Cooper Fallback", Georgia, serif';
// About 1/40 of the shorter side (27 px on a 1080p TV), never under 13 CSS px (a phone held at arm's length).
const dprNow = () => (typeof window === "undefined" ? 1 : Math.min(window.devicePixelRatio || 1, 3));
const townPx = (w: number, h: number, dpr = dprNow()) => Math.round(Math.max(13 * dpr, Math.min(w, h) / 40));
const countryPx = (w: number, h: number, dpr = dprNow()) => Math.round(Math.max(15 * dpr, Math.min(w, h) / 32));

type Rect = [number, number, number, number];
const hit = (a: Rect, b: Rect) => a[0] < b[2] && b[0] < a[2] && a[1] < b[3] && b[1] < a[3];
const hitCircle = (r: Rect, [x, y, rad]: [number, number, number]) => {
  const dx = Math.max(r[0] - x, 0, x - r[2]);
  const dy = Math.max(r[1] - y, 0, y - r[3]);
  return dx * dx + dy * dy < rad * rad;
};

let measureCtx: OffscreenCanvasRenderingContext2D | CanvasRenderingContext2D | null = null;
const measure = (text: string, font: string, spacing = "0px") => {
  measureCtx ??= (typeof OffscreenCanvas !== "undefined" ? new OffscreenCanvas(1, 1) : document.createElement("canvas")).getContext("2d") as CanvasRenderingContext2D;
  measureCtx.font = font;
  (measureCtx as CanvasRenderingContext2D).letterSpacing = spacing;
  return measureCtx.measureText(text).width;
};

/** The view's width in km, roughly (scale is px per radian at the centre for both projections). */
export const kmAcross = (proj: GeoProjection, w: number) => (w / proj.scale()) * EARTH_KM;

/**
 * Lay out names for a view at rest: country names when the view is country-sized or wider, and the biggest towns
 * in view, spaced so none collide with each other, a dot or a stop. Async (the town table loads on first use).
 */
export async function layoutLabels(o: LabelOpts): Promise<Label[]> {
  const { proj, w, h, avoid } = o;
  const across = kmAcross(proj, Math.min(w, h));
  const margin = Math.min(w, h) * 0.04;
  const inView = (lon: number, lat: number) => {
    if (o.visible && !o.visible(lon, lat)) return null;
    const p = proj([lon, lat]);
    return p && p[0] > margin && p[0] < w - margin && p[1] > margin && p[1] < h - margin ? p : null;
  };
  const taken: Rect[] = [...(o.taken ?? [])];
  const out: Label[] = [];
  const clear = (r: Rect) =>
    r[0] >= 0 && r[2] <= w && r[1] >= 0 && r[3] <= h && (!o.inside || o.inside(r)) && !taken.some((t) => hit(t, r)) && !avoid.some((c) => hitCircle(r, c));

  // Towns first (they are what a family recognises), then countries in the room that is left.
  const tp = o.townPx ?? townPx(w, h, o.dpr);
  const tFont = `600 ${tp}px ${FONT}`;
  const markR = Math.max(3, tp * 0.2);
  const gap = tp * 0.45;
  // Towns at least this far apart on screen; couch-sized type needs more room, so fewer and calmer names.
  const spacing = Math.max(Math.min(w, h) / 7, tp * 5);
  const placed: [number, number][] = [];
  const max = o.maxTowns ?? 8;
  const said = new Set<string>();
  const half = tp * 0.62;
  // Where it happened: the places' own names, beside their dots, before any other town.
  for (const [x, y, r] of o.places ?? []) {
    if (placed.length >= max) break;
    const ll = proj.invert?.([x, y]);
    const near = ll && (await nearestPlace({ lon: ll[0], lat: ll[1] }));
    if (!near || said.has(near.name)) continue;
    const tw = measure(near.name, tFont);
    const g = r + gap * 0.6;
    const tries: [Rect, number, number, CanvasTextAlign][] = [
      [[x + g, y - half, x + g + tw, y + half], x + g, y, "left"],
      [[x - g - tw, y - half, x - g, y + half], x - g, y, "right"],
      [[x - tw / 2, y - g - 2 * half, x + tw / 2, y - g], x, y - g - half, "center"],
      [[x - tw / 2, y + g, x + tw / 2, y + g + 2 * half], x, y + g + half, "center"],
    ];
    const ok = tries.find(([b]) => clear(b));
    if (!ok) continue;
    said.add(near.name);
    taken.push(ok[0]);
    placed.push([x, y]);
    out.push({ text: near.name, x: ok[1], y: ok[2], align: ok[3], ...(o.townPx ? { px: tp } : {}) });
  }
  // Then the biggest towns around, for where that is; not on the whole world, where the countries say enough and
  // towns would be a scatter of megacities nobody went to.
  const towns: Town[] = across < 6000 ? await biggestTowns((lat, lon) => !!inView(lon, lat), 60) : [];
  const nPlaces = placed.length;
  // With the places named, only a few more, and only while there are few names: context, not a crowd of suburbs.
  const upTo = o.places ? Math.min(max, Math.max(3, nPlaces)) : max;
  for (const t of towns) {
    if (placed.length >= upTo) break;
    if (said.has(t.name)) continue;
    const p = inView(t.lon, t.lat);
    if (!p) continue;
    if (placed.some((q, i) => Math.hypot(q[0] - p[0], q[1] - p[1]) < (i < nPlaces ? spacing * 0.6 : spacing))) continue;
    const markBox: Rect = [p[0] - markR * 2, p[1] - markR * 2, p[0] + markR * 2, p[1] + markR * 2];
    if (!clear(markBox)) continue;
    const tw = measure(t.name, tFont);
    const tries: [Rect, number, number, CanvasTextAlign][] = [
      [[p[0] + gap, p[1] - half, p[0] + gap + tw, p[1] + half], p[0] + gap, p[1], "left"],
      [[p[0] - gap - tw, p[1] - half, p[0] - gap, p[1] + half], p[0] - gap, p[1], "right"],
      [[p[0] - tw / 2, p[1] - gap - 2 * half, p[0] + tw / 2, p[1] - gap], p[0], p[1] - gap - half, "center"],
      [[p[0] - tw / 2, p[1] + gap, p[0] + tw / 2, p[1] + gap + 2 * half], p[0], p[1] + gap + half, "center"],
    ];
    const ok = tries.find(([r]) => clear(r));
    if (!ok) continue;
    taken.push(markBox, ok[0]);
    placed.push(p);
    out.push({ text: t.name, x: ok[1], y: ok[2], mark: p, align: ok[3], ...(o.townPx ? { px: tp } : {}) });
  }

  if (across > 500) {
    const b = bordersCache.coarseV ?? (await loadBorders(false).catch(() => undefined));
    const cp = o.countryPx ?? (o.townPx ? Math.round(o.townPx * 1.2) : countryPx(w, h, o.dpr));
    const sp = `${(cp * 0.12).toFixed(1)}px`;
    const cFont = `600 ${cp}px ${FONT}`;
    const path = geoPath(proj);
    let n = 0;
    for (const c of b?.countries ?? []) {
      if (n >= 4) break;
      if (c.name === "Antarctica") continue;
      const p = inView(c.at[0], c.at[1]);
      if (!p) continue;
      const text = c.name.toUpperCase();
      const tw = measure(text, cFont, sp);
      const [[x0, y0], [x1, y1]] = path.bounds(c.shape);
      if (x1 - x0 < tw * 0.9 || y1 - y0 < cp * 1.4) continue; // the name doesn't fit the country
      // At its centre, or a line above or below when a town's name is there (Madrid in Spain).
      const y = [0, -1.5 * cp, 1.5 * cp].map((d) => p[1] + d).find((y) => clear([p[0] - tw / 2, y - cp * 0.6, p[0] + tw / 2, y + cp * 0.6]));
      if (y === undefined) continue;
      taken.push([p[0] - tw / 2, y - cp * 0.6, p[0] + tw / 2, y + cp * 0.6]);
      out.push({ text, x: p[0], y, align: "center", country: true, ...(o.townPx || o.countryPx ? { px: cp } : {}) });
      n++;
    }
  }
  return out;
}

/** Draw names: dark on the light ground with a soft light halo, each town with a small solid mark. */
export function drawLabels(c: CanvasRenderingContext2D, labels: Label[], w: number, h: number, colors: { halo: string; text: string; country: string; mark: string }, dpr = dprNow()) {
  const tp = townPx(w, h, dpr);
  const cp = countryPx(w, h, dpr);
  c.save();
  c.textBaseline = "middle";
  c.lineJoin = "round";
  for (const l of labels) {
    if (l.country) {
      const px = l.px ?? cp;
      c.font = `600 ${px}px ${FONT}`;
      c.letterSpacing = `${(px * 0.12).toFixed(1)}px`;
      c.lineWidth = px * 0.3;
    } else {
      c.font = `600 ${l.px ?? tp}px ${FONT}`;
      c.letterSpacing = "0px";
      c.lineWidth = (l.px ?? tp) * 0.3;
    }
    c.textAlign = l.align;
    c.strokeStyle = colors.halo;
    c.strokeText(l.text, l.x, l.y);
    c.fillStyle = l.country ? colors.country : colors.text;
    c.fillText(l.text, l.x, l.y);
    if (l.mark) {
      const r = Math.max(3, (l.px ?? tp) * 0.2);
      c.beginPath();
      c.arc(l.mark[0], l.mark[1], r, 0, Math.PI * 2);
      c.fillStyle = colors.mark;
      c.fill();
      c.lineWidth = Math.max(1.5, r * 0.5);
      c.strokeStyle = colors.halo;
      c.stroke();
    }
  }
  c.restore();
}

export const labelColors = (el: Element) => {
  const s = getComputedStyle(el);
  const css = (name: string, fallback: string) => s.getPropertyValue(name).trim() || fallback;
  return {
    halo: css("--globe-label-halo", "rgba(253,249,240,0.92)"),
    text: css("--globe-label", "#2b2118"),
    country: css("--globe-label-country", "#6e5f4c"),
    mark: css("--globe-label", "#2b2118"),
  };
};

/**
 * Fade names in over what is on the canvas now: the current picture is kept, and only the names are drawn
 * on top of it each frame. Returns a cancel.
 */
export function fadeInLabels(canvas: HTMLCanvasElement, labels: Label[], ms = 600, clock: Clock = wallClock): () => void {
  if (!labels.length) return () => {};
  const ctx = canvas.getContext("2d")!;
  const w = canvas.width;
  const h = canvas.height;
  const base = typeof OffscreenCanvas !== "undefined" ? new OffscreenCanvas(w, h) : Object.assign(document.createElement("canvas"), { width: w, height: h });
  (base.getContext("2d") as CanvasRenderingContext2D).drawImage(canvas, 0, 0);
  const colors = labelColors(canvas);
  const reduced = !clock.virtual && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  let raf = 0;
  const t0 = clock.now();
  const step = (now: number) => {
    if (canvas.width !== w || canvas.height !== h) return; // resized: the owner redraws
    const t = reduced ? 1 : Math.min(1, (now - t0) / ms);
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, w, h);
    ctx.drawImage(base as CanvasImageSource, 0, 0);
    ctx.globalAlpha = 1 - (1 - t) ** 2;
    drawLabels(ctx, labels, w, h, colors, pixelRatio(clock));
    ctx.globalAlpha = 1;
    if (t < 1) raf = clock.frame(step);
  };
  raf = clock.frame(step);
  return () => clock.cancelFrame(raf);
}
