import { feature } from "topojson-client";
import { geoArea, type GeoPermissibleObjects } from "d3-geo";
import { splotShape, W as SPLOT_W } from "../app/splot";
type Topology = Parameters<typeof feature>[0];

/**
 * Land shapes from Natural Earth (world-atlas), shipped with the app and loaded lazily from its own origin.
 * coarse: 1:110m, for the whole world or while moving. fine: 1:50m, for a country or region at rest.
 */
export type Land = GeoPermissibleObjects;
export const landCache: { coarse?: Promise<Land>; fine?: Promise<Land>; finest?: Promise<Land>; coarseV?: Land; fineV?: Land; finestV?: Land } = {};
/** A view at rest closer than this (km across) draws the finest coast. */
export const FINEST_KM = 400;
/** finest: 1:10m (2.9 MB, about 760 kB over the wire), only for a view at rest closer than FINEST_KM. */
export const loadFinestLand = (): Promise<Land> =>
  (landCache.finest ??= import("world-atlas/land-10m.json?url")
    .then((m) => fetch(m.default))
    .then((r) => r.json() as Promise<Topology>)
    .then((topo) => {
      const fc = feature(topo, topo.objects.land! as Parameters<typeof feature>[1]) as unknown as { features: { geometry: { type: string; coordinates: number[][][][] } }[] };
      // A few tiny 1:10m polygons come out wound the wrong way for spherical maths (they would fill the whole
      // world): turn them round.
      for (const f of fc.features) {
        if (f.geometry.type !== "MultiPolygon") continue;
        f.geometry.coordinates = f.geometry.coordinates.map((poly) =>
          geoArea({ type: "Polygon", coordinates: poly } as GeoPermissibleObjects) > 2 * Math.PI ? poly.map((ring) => [...ring].reverse()) : poly);
      }
      finestPolys = fc.features.flatMap((f) =>
        f.geometry.type === "MultiPolygon"
          ? f.geometry.coordinates.map((poly) => {
              let x0 = 180, y0 = 90, x1 = -180, y1 = -90;
              for (const [x, y] of poly[0]!) {
                x0 = Math.min(x0, x!); x1 = Math.max(x1, x!); y0 = Math.min(y0, y!); y1 = Math.max(y1, y!);
              }
              return { poly, box: [x0, y0, x1, y1] as [number, number, number, number] };
            })
          : []);
      return (landCache.finestV = fc as unknown as Land);
    }));
let finestPolys: { poly: number[][][]; box: [number, number, number, number] }[] = [];
/**
 * The 1:10m land inside a lon/lat box only: projecting (and resampling) the whole world's 10m coast at city zoom
 * costs seconds; the few polygons in view cost milliseconds.
 */
export const finestIn = (west: number, south: number, east: number, north: number): Land | undefined =>
  landCache.finestV && ({
    type: "MultiPolygon",
    coordinates: finestPolys.filter(({ box: b }) => b[2] - b[0] > 180 || (b[0] <= east && b[2] >= west && b[1] <= north && b[3] >= south)).map((p) => p.poly),
  } as unknown as Land);
export const loadLand = (fine: boolean): Promise<Land> => {
  const key = fine ? "fine" : "coarse";
  return (landCache[key] ??= (fine ? import("world-atlas/land-50m.json?url") : import("world-atlas/land-110m.json?url"))
    .then((m) => fetch(m.default))
    .then((r) => r.json() as Promise<Topology>)
    .then((topo) => {
      const land = feature(topo, topo.objects.land! as Parameters<typeof feature>[1]) as unknown as Land;
      landCache[fine ? "fineV" : "coarseV"] = land;
      return land;
    }));
};

/** The map's colours, from CSS custom properties on the canvas (shared by the globe and the closing map). */
export const mapColors = (el: Element) => {
  const s = getComputedStyle(el);
  const css = (name: string, fallback: string) => s.getPropertyValue(name).trim() || fallback;
  return {
    // Light by default: a warm off-white sea, land a clearly warmer tone, a dark coast that reads from the couch.
    // A dark variant is a matter of setting these properties; nothing uses one.
    sea: css("--globe-sea", "#e4ebea"),
    land: css("--globe-land", "#f3e6c9"),
    coast: css("--globe-coast", "#5b4c3a"),
    line: css("--globe-line", "rgba(91,76,58,0.10)"),
    accent: css("--globe-dot", "#e5482a"),
    quiet: css("--globe-dot-quiet", "#7a6d5c"),
    ring: css("--globe-dot-ring", "rgba(43,33,24,0.9)"),
    route: css("--globe-route", "#2b2118"),
    // Country borders: quieter than the coast.
    border: css("--globe-border", "rgba(91,76,58,0.42)"),
  };
};

/** Line width for coasts and routes: never a hairline, at least 1.5 px at 1080p, growing with the canvas. */
export const lineWidth = (size: number, dpr: number) => Math.max(1.5 * dpr, size / 720);

/**
 * A place's mark: a small splot in the person's colour (src/app/splot.ts), the shape cut from the colour so each
 * person's marks match. Starts a new path, centred on (x, y), `r` its half width; fill and stroke are the caller's.
 */
const splotPaths = new Map<string, { path: Path2D; aspect: number }>();
export function splotDot(ctx: CanvasRenderingContext2D, x: number, y: number, r: number, seed: string) {
  let p = splotPaths.get(seed);
  if (!p) {
    const sh = splotShape(`dot:${seed}`);
    splotPaths.set(seed, (p = { path: new Path2D(sh.d), aspect: sh.aspect }));
  }
  const k = (2 * r) / SPLOT_W;
  ctx.save();
  ctx.translate(x - r, y - r * p.aspect);
  ctx.scale(k, k);
  ctx.beginPath();
  return {
    fill: () => ctx.fill(p!.path),
    stroke: (w: number) => {
      ctx.lineWidth = w / k;
      ctx.stroke(p!.path);
    },
    done: () => ctx.restore(),
  };
}

/**
 * Device pixels per CSS px for a map's bitmap: the screen's (up to `max`) live; 1 in a video, which is drawn at one
 * pixel per CSS px whatever the screen it is made on, so the file comes out the same on any display.
 */
export const pixelRatio = (clock: { virtual: boolean }, max = 3) => (clock.virtual ? 1 : Math.min(window.devicePixelRatio || 1, max));

/** An element's size as laid out, in CSS px (fractions kept): what `getBoundingClientRect` gives, without any scaling transform around it. */
export function layoutSize(el: Element): { width: number; height: number } {
  const cs = getComputedStyle(el);
  const width = parseFloat(cs.width);
  const height = parseFloat(cs.height);
  if (Number.isFinite(width) && Number.isFinite(height)) return { width, height };
  return el.getBoundingClientRect();
}
