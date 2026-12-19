import { useEffect, useRef } from "react";
import { geoEqualEarth, geoGraticule10, geoPath, type GeoProjection } from "d3-geo";
import { FINEST_KM, finestIn, landCache, layoutSize, loadFinestLand, loadLand, mapColors, pixelRatio, splotDot } from "./land";
import { bordersCache, drawBorders, drawLabels, fadeInLabels, labelColors, layoutLabels, loadBorders, type Label } from "./detail";
import { EARTH_KM, middleLon, placeCount, popPlan, POP_MS } from "./stops";
import type { WorldMapProps } from "./types";
import { useClock } from "../show/clock";

/**
 * The closing map: every place of the mix at once, flat (Equal Earth), each dot in its person's colour. Drawn on a
 * canvas from the same shipped Natural Earth data as the globe; nothing leaves the app's origin. No line joins the
 * places (there need not be one between them), and the camera never moves: the map stands in its finished frame
 * from the start, then the dots pop in, place by place in order of date (src/map/stops.ts, popPlan), and then the
 * names of towns and countries fade in. A few seconds in all.
 *
 * Framing: every dot, with room around them: never closer than about a country for one place, close enough that
 * the towns of a trip around one city stay apart (with the finest coast), and the whole world when the places span
 * most of it on a wide screen (on an upright screen the whole world is a thin band, so it stays on the places).
 * The projection is turned to the places' own middle longitude, so places on both sides of the Pacific are whole.
 * Dots at (nearly) the same spot on screen fan out in a small sunflower around it, in the order they come in.
 */

const MIN_SPAN_KM = 800; // one place: never closer than about a country
const MIN_SPAN_TRIP_KM = 60; // several places close together (a trip around one city): close enough that towns stay apart
const FINE_FRAME = 0.3; // a frame narrower than this (unit ≈ 1900 km): the 1:50m coast
const WORLD_FRACTION = 0.5; // places wider than half the world: the whole world (landscape)
const LAND_WAIT_MS = 1200;
const MAX_TOWNS = 6; // couch-sized names: fewer of them // live, the dots wait at most this long for a close frame's finer coast

// Nothing appears from nothing: a dot comes in at half its size, fading in, goes a little past, and settles.
const popScale = (t: number) => {
  if (t <= 0) return 0;
  if (t >= 1) return 1;
  const c = 1.7;
  return 0.5 + 0.5 * (1 + (c + 1) * (t - 1) ** 3 + c * (t - 1) ** 2);
};
const popAlpha = (t: number) => Math.max(0, Math.min(1, t * 3));

type Box = [number, number, number, number]; // x0 y0 x1 y1, in the unit projection
type Pt = [number, number];

export function WorldMap({ dots, ms, className, onDone, namePx, dotPx }: WorldMapProps) {
  const clock = useClock();
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const done = useRef(onDone);
  done.current = onDone;

  useEffect(() => {
    const canvas = canvasRef.current!;
    const ctx = canvas.getContext("2d")!;
    // A video always moves.
    const reduced = !clock.virtual && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const plan = popPlan(dots);
    const { stops } = plan;
    // `ms`: the whole popping in, stretched or squeezed; 0 (or reduced motion): the finished picture at once.
    const length = reduced ? 0 : ms;
    const instant = length === 0 || !dots.length;
    const f = length === undefined || !plan.total ? 1 : length / plan.total;
    const order = stops.flatMap((s, i) =>
      [...s.dots]
        .sort((a, b) => (dots[a]!.color ?? "").localeCompare(dots[b]!.color ?? "") || a - b)
        .map((d, k) => ({ d, start: (plan.at[i]! + k * plan.stagger[i]!) * f })),
    );

    // The frame: every dot, grown to the minimum span; the whole world when they span most of it.
    const lon0 = middleLon(dots.map((d) => d.lon));
    const unit = geoEqualEarth().rotate([-lon0, 0]).scale(1).translate([0, 0]).precision(0.5);
    const sphere = geoPath(unit).bounds({ type: "Sphere" });
    const sphereBox: Box = [sphere[0][0], sphere[0][1], sphere[1][0], sphere[1][1]];
    const pts = dots.map((d) => unit([d.lon, d.lat]) ?? ([0, 0] as Pt));
    const raw: Box = pts.length ? pts.reduce<Box>((b, [x, y]) => [Math.min(b[0], x), Math.min(b[1], y), Math.max(b[2], x), Math.max(b[3], y)], [Infinity, Infinity, -Infinity, -Infinity]) : sphereBox;
    const minSpan = (placeCount(stops, plan.km) > 1 ? MIN_SPAN_TRIP_KM : MIN_SPAN_KM) / EARTH_KM; // unit ≈ radians near the middle
    const cx = (raw[0] + raw[2]) / 2;
    const cy = (raw[1] + raw[3]) / 2;
    const bw = Math.max(minSpan, raw[2] - raw[0]);
    const bh = Math.max(minSpan, raw[3] - raw[1]);
    const placesBox: Box = [cx - bw / 2, cy - bh / 2, cx + bw / 2, cy + bh / 2];
    const wide = !dots.length || placesBox[2] - placesBox[0] > (sphereBox[2] - sphereBox[0]) * WORLD_FRACTION;

    let W = 0;
    let H = 0;
    let dpr = 1;
    let proj: GeoProjection | null = null;
    let km = 0; // the view's width at its narrower side
    /** The land, drawn once per size and coast: each frame of the popping in only puts it back and adds the dots. */
    let base: { key: string; img: HTMLCanvasElement | OffscreenCanvas } | null = null;
    /** Where each dot sits on screen (in `order`), and its radius. */
    let at: Pt[] = [];
    let r = 0;
    /** Each group of dots on screen, [x, y, r], in the order they come in: the places, named first. */
    let groups: [number, number, number][] = [];

    const size = () => {
      // Its laid-out size, not its size on screen: the same unless something scales it, as a video's preview does.
      const rect = layoutSize(canvas);
      dpr = pixelRatio(clock);
      const w = Math.round(rect.width * dpr);
      const h = Math.round(rect.height * dpr);
      if (canvas.width !== w || canvas.height !== h) {
        canvas.width = w;
        canvas.height = h;
      }
      if (!w || !h || (w === W && h === H && proj)) return;
      W = w;
      H = h;
      const b = wide && W >= H ? sphereBox : placesBox;
      const p = Math.min(W, H) * 0.1;
      const k = Math.min((W - 2 * p) / (b[2] - b[0]), (H - 2 * p) / (b[3] - b[1]));
      // Never show blank beyond the world's edge when the world is bigger than the screen.
      const fit = (lo: number, hi: number, slo: number, shi: number, size: number) => {
        const t = size / 2 - (k * (lo + hi)) / 2;
        const a = k * slo + t;
        const z = k * shi + t;
        if (z - a <= size) return size / 2 - (k * (slo + shi)) / 2;
        if (a > 0) return t - a;
        if (z < size) return t + (size - z);
        return t;
      };
      proj = geoEqualEarth()
        .rotate([-lon0, 0])
        .scale(k)
        .translate([fit(b[0], b[2], sphereBox[0], sphereBox[2], W), fit(b[1], b[3], sphereBox[1], sphereBox[3], H)])
        .precision(0.5);
      km = (Math.min(W, H) / k) * EARTH_KM;
      // Dots: big enough to tell colours apart across a room; near ones fan out in a sunflower, in the order they come in.
      r = Math.max(5.5 * dpr, Math.min(W, H) * 0.011, (dotPx ?? 0) * dpr);
      const step = r * 2.3; // centre to centre, a hair of gap between rings
      const clusters: { x: number; y: number; n: number }[] = [];
      const own = order.map(({ d }) => {
        const xy = proj!([dots[d]!.lon, dots[d]!.lat]) ?? [NaN, NaN];
        let c = clusters.find((c) => Math.hypot(c.x - xy[0], c.y - xy[1]) < r * 2.6);
        if (!c) clusters.push((c = { x: xy[0], y: xy[1], n: 0 }));
        return { c, k: c.n++ };
      });
      groups = clusters.map((c) => [c.x, c.y, c.n === 1 ? r * 1.1 : step * 0.62 * Math.sqrt(c.n - 0.5) + r * 1.1]);
      at = own.map(({ c, k }) => {
        if (c.n === 1) return [c.x, c.y];
        const rad = step * 0.62 * Math.sqrt(k + 0.5);
        const a = k * 2.39996;
        return [c.x + rad * Math.cos(a), c.y + rad * Math.sin(a)];
      });
    };

    const fine = () => !wide && !!proj && proj.scale() > W / 2.5;
    const finest = () => km < FINEST_KM;
    const graticule = geoGraticule10();
    const land = () => {
      const quality = finest() && landCache.finestV ? 3 : fine() && landCache.fineV ? 2 : landCache.coarseV ? 1 : 0;
      const key = `${W}x${H}:${quality}:${bordersCache.fineV ? "f" : ""}${bordersCache.coarseV ? "c" : ""}`;
      if (base?.key === key) return base.img;
      const img = typeof OffscreenCanvas !== "undefined" ? new OffscreenCanvas(W, H) : Object.assign(document.createElement("canvas"), { width: W, height: H });
      const c = img.getContext("2d") as CanvasRenderingContext2D;
      const colors = mapColors(canvas);
      const path = geoPath(proj!, c);
      const lw = dpr;
      c.beginPath();
      path({ type: "Sphere" });
      c.fillStyle = colors.sea;
      c.fill();
      c.beginPath();
      path(graticule);
      c.strokeStyle = colors.line;
      c.lineWidth = lw;
      c.stroke();
      const shape = quality === 3 ? viewFinest() : quality === 2 ? landCache.fineV : landCache.coarseV;
      if (shape) {
        c.beginPath();
        path(shape);
        c.fillStyle = colors.land;
        c.fill();
        c.strokeStyle = colors.coast;
        c.lineWidth = 1.6 * lw;
        c.lineJoin = "round";
        c.stroke();
        drawBorders(c, path, quality >= 2, Math.min(W, H), lw, colors.border);
      }
      c.beginPath();
      path({ type: "Sphere" });
      c.strokeStyle = colors.coast;
      c.lineWidth = 2 * lw;
      c.stroke();
      base = { key, img };
      return img;
    };
    /** The 1:10m land around what the view shows. */
    const viewFinest = () => {
      const corners = [[0, 0], [W, 0], [0, H], [W, H], [W / 2, 0], [W / 2, H]].map((p) => proj!.invert!(p as Pt)).filter((p): p is Pt => !!p);
      if (corners.length < 4) return landCache.fineV;
      const xs = corners.map((p) => p[0]);
      const ys = corners.map((p) => p[1]);
      const m = 0.5; // degrees of margin, so a coast just outside still closes its shape
      return finestIn(Math.min(...xs) - m, Math.min(...ys) - m, Math.max(...xs) + m, Math.max(...ys) + m);
    };

    let t0 = -1;
    let raf = 0;
    let cancelled = false;
    let finished = false;
    /** Draw the frame at `t` ms into the popping in; true once every dot has landed. */
    const draw = (t: number) => {
      size();
      if (!W || !H) return false;
      const colors = mapColors(canvas);
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, W, H);
      ctx.drawImage(land() as CanvasImageSource, 0, 0);
      let landed = true;
      ctx.lineWidth = Math.max(1.5 * dpr, r * 0.22);
      ctx.strokeStyle = colors.ring;
      order.forEach(({ d, start }, i) => {
        const p = (t - start) / POP_MS;
        if (p < 1) landed = false;
        const s = popScale(p);
        const [x, y] = at[i]!;
        if (s <= 0 || !Number.isFinite(x)) return;
        ctx.globalAlpha = popAlpha(p);
        ctx.fillStyle = dots[d]!.color ?? colors.quiet;
        const lw = ctx.lineWidth;
        const sp = splotDot(ctx, x, y!, r * s * 1.1, dots[d]!.color ?? "");
        sp.stroke(lw);
        sp.fill();
        sp.done();
        ctx.globalAlpha = 1;
      });
      return landed;
    };

    // The names, once every dot is in; laid out again only when the size changes.
    let shown: { key: string; labels: Label[] } | null = null;
    let stopFade = () => {};
    let run = 0;
    const names = () => {
      if (cancelled || !proj) return;
      const key = `${W}x${H}`;
      stopFade();
      if (shown?.key === key) return drawLabels(ctx, shown.labels, W, H, labelColors(canvas), dpr);
      const mine = ++run;
      const avoid = at.filter((p) => Number.isFinite(p[0])).map(([x, y]): [number, number, number] => [x, y, r * 1.6]);
      clock.hold(
        layoutLabels({ proj, w: W, h: H, avoid, dpr, ...(namePx ? { townPx: Math.round(namePx * dpr), maxTowns: MAX_TOWNS, places: groups.filter((g) => Number.isFinite(g[0])) } : {}) }).then((labels) => {
          if (cancelled || mine !== run || `${W}x${H}` !== key) return;
          shown = { key, labels };
          stopFade = fadeInLabels(canvas, labels, undefined, clock);
        }, () => {}),
      );
    };
    /** The finished picture again: a new size, or finer land or borders arriving after the dots. */
    const rest = () => {
      if (cancelled || !finished) return;
      draw(Infinity);
      names();
    };

    const loop = (now: number) => {
      if (cancelled) return;
      if (t0 < 0) t0 = now;
      if (!draw(instant ? Infinity : now - t0)) {
        raf = clock.frame(loop);
        return;
      }
      finished = true;
      done.current?.();
      names();
    };
    let begun = false;
    const begin = () => {
      if (cancelled || begun) return;
      begun = true;
      clock.cancelFrame(raf);
      raf = clock.frame(loop);
    };

    size();
    draw(-1); // the sea at once
    const close = !wide && bw < FINE_FRAME;
    const coarse = Promise.all([loadLand(false), loadBorders(false).catch(() => undefined)]);
    const fineLand = wide ? Promise.resolve(undefined) : Promise.all([loadLand(true), loadBorders(true).catch(() => undefined)]).catch(() => undefined);
    // The finest coast only for a close finished picture (2.9 MB).
    const finestLand = !wide && bw * EARTH_KM < FINEST_KM * 1.2 ? loadFinestLand().catch(() => undefined) : Promise.resolve(undefined);
    // The dots wait for the land the finished picture is drawn with, so they don't pop onto a coast that then
    // changes; live, a close frame's finer coast at most LAND_WAIT_MS (a video waits for it: no one is watching).
    const needed = coarse.then(() => (close ? Promise.all([fineLand, finestLand]) : undefined));
    const wait = clock.virtual ? needed : Promise.race([needed, new Promise((ok) => clock.setTimeout(() => ok(undefined), LAND_WAIT_MS))]);
    clock.hold(wait.then(begin, begin));
    // Whatever comes later makes the finished picture sharper.
    const better = () => (finished ? rest() : undefined);
    clock.hold(fineLand.then(better));
    clock.hold(finestLand.then(better));

    const ro = new ResizeObserver(() => {
      if (cancelled) return;
      if (finished) rest();
      else if (!begun) draw(-1);
    });
    ro.observe(canvas);
    return () => {
      cancelled = true;
      clock.cancelFrame(raf);
      stopFade();
      ro.disconnect();
    };
  }, [dots, ms, clock, namePx, dotPx]);

  return <canvas ref={canvasRef} className={className} style={{ display: "block", width: "100%", height: "100%" }} aria-hidden="true" />;
}

export default WorldMap;
