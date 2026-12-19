import { useEffect, useRef } from "react";
import { geoDistance, geoGraticule10, geoInterpolate, geoOrthographic, geoPath, type GeoProjection } from "d3-geo";
import { drawBorders, drawLabels, fadeInLabels, labelColors, layoutLabels, loadBorders, type Label } from "./detail";
import { landCache, lineWidth, loadLand, mapColors } from "./land";
import type { GlobeProps, LatLon } from "./types";

/**
 * The map: a globe drawn on a canvas from Natural Earth data shipped with the app (world-atlas).
 * Nothing is fetched from anywhere but the app's own origin. Colours come from CSS custom properties on the
 * canvas: --globe-land, --globe-coast, --globe-line, --globe-dot.
 *
 * Motion: a bespoke journey (not a token): rotate along the great circle while the zoom pulls back in
 * proportion to the distance, eased in-out over `ms`. Any prop change takes over from where it is drawn.
 */

const EARTH_KM = 6371;
const REST_KM = 2000; // the region shown across the globe's box at rest
const PULSE_MS = 900;

const easeInOut = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2);
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const distanceKm = (a: LatLon, b: LatLon) => {
  const rad = Math.PI / 180;
  const h = Math.sin(((b.lat - a.lat) * rad) / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(((b.lon - a.lon) * rad) / 2) ** 2;
  return 2 * EARTH_KM * Math.asin(Math.sqrt(h));
};
/** Scale (px per radian) that shows `km` across a box of `size` px, never smaller than the whole globe. */
const scaleFor = (km: number, size: number) => Math.max(size * 0.46, size / (km / EARTH_KM));

interface View {
  center: LatLon;
  km: number; // span across the box
}

export function Globe({ to, from, ms = 2200, dots, onArrive, className }: GlobeProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const view = useRef<View | null>(null); // what is drawn right now
  const draw = useRef<(v: View, extra: { trail?: [LatLon, LatLon, number]; pulse?: number; moving: boolean }) => void>(() => {});
  const last = useRef<{ v: View; extra: Parameters<typeof draw.current>[1] } | null>(null);
  const names = useRef<{ show(): void; hide(): void }>({ show() {}, hide() {} });
  const props = useRef({ to, dots, onArrive });
  props.current = { to, dots, onArrive };

  // Drawing and resizing.
  useEffect(() => {
    const canvas = canvasRef.current!;
    const ctx = canvas.getContext("2d")!;
    const graticule = geoGraticule10();
    let size = 0;
    // Names at rest: laid out once the globe is still, then faded in; kept for redraws of the same view.
    let rest: { key: string; proj: GeoProjection; avoid: [number, number, number][] } | null = null;
    let shown: { key: string; labels: Label[] } | null = null;
    let stopFade = () => {};
    let run = 0;

    draw.current = (v, extra) => {
      last.current = { v, extra };
      const rect = canvas.getBoundingClientRect();
      const dpr = Math.min(window.devicePixelRatio || 1, 3);
      const w = Math.round(rect.width * dpr);
      const h = Math.round(rect.height * dpr);
      if (canvas.width !== w || canvas.height !== h) {
        canvas.width = w;
        canvas.height = h;
      }
      size = Math.min(w, h);
      if (!size) return;
      const proj = geoOrthographic()
        .translate([w / 2, h / 2])
        .scale(scaleFor(v.km, size))
        .rotate([-v.center.lon, -v.center.lat])
        .clipAngle(90)
        .precision(0.5);
      const path = geoPath(proj, ctx);
      const colors = mapColors(canvas);
      const { land, coast, line } = colors;
      const dot = colors.accent;
      ctx.clearRect(0, 0, w, h);

      // Sea: a barely-there disc and a thin rim.
      ctx.beginPath();
      path({ type: "Sphere" });
      ctx.fillStyle = colors.sea;
      ctx.fill();

      ctx.beginPath();
      path(graticule);
      ctx.strokeStyle = line;
      ctx.lineWidth = dpr;
      ctx.stroke();

      const shape = (!extra.moving && landCache.fineV) || landCache.coarseV || landCache.fineV;
      if (shape) {
        ctx.beginPath();
        path(shape);
        ctx.fillStyle = land;
        ctx.fill();
        ctx.strokeStyle = coast;
        ctx.lineWidth = lineWidth(size, dpr);
        ctx.lineJoin = "round";
        ctx.stroke();
        drawBorders(ctx, path, !extra.moving, size, dpr, colors.border);
      }

      ctx.beginPath();
      path({ type: "Sphere" });
      ctx.strokeStyle = coast;
      ctx.lineWidth = 1.4 * lineWidth(size, dpr);
      ctx.stroke();

      // The journey's path, growing with it.
      if (extra.trail) {
        const [a, b, t] = extra.trail;
        const ip = geoInterpolate([a.lon, a.lat], [b.lon, b.lat]);
        const n = 64;
        const coords: [number, number][] = [];
        for (let i = 0; i <= n; i++) coords.push(ip((i / n) * t));
        ctx.beginPath();
        path({ type: "LineString", coordinates: coords });
        ctx.strokeStyle = colors.route;
        ctx.lineWidth = 1.6 * lineWidth(size, dpr);
        ctx.lineCap = "round";
        ctx.setLineDash([3 * ctx.lineWidth, 2.5 * ctx.lineWidth]);
        ctx.stroke();
        ctx.setLineDash([]);
        // The head leads the eye: a small bright point at the path's tip, while it travels.
        const tip = t < 1 && proj(ip(t) as [number, number]);
        // (at the destination the arriving dot takes over)
        if (tip) {
          ctx.beginPath();
          ctx.arc(tip[0], tip[1], 7 * dpr, 0, Math.PI * 2);
          ctx.fillStyle = dot;
          ctx.globalAlpha = 0.3;
          ctx.fill();
          ctx.globalAlpha = 1;
          ctx.beginPath();
          ctx.arc(tip[0], tip[1], 3.5 * dpr, 0, Math.PI * 2);
          ctx.fillStyle = colors.route;
          ctx.fill();
        }
      }

      const at = (p: LatLon) => {
        // Hidden when on the far side.
        const r = Math.PI / 180;
        const c = Math.sin(v.center.lat * r) * Math.sin(p.lat * r) + Math.cos(v.center.lat * r) * Math.cos(p.lat * r) * Math.cos((p.lon - v.center.lon) * r);
        return c > 0 ? proj([p.lon, p.lat]) : null;
      };

      // The mix's other places, each in its person's colour, ringed dark so it reads on land and on sea.
      const small = Math.max(4 * dpr, size * 0.006);
      const avoid: [number, number, number][] = [];
      ctx.lineWidth = 1.5 * dpr;
      ctx.strokeStyle = colors.ring;
      for (const d of props.current.dots ?? []) {
        const xy = at(d);
        if (!xy) continue;
        avoid.push([xy[0], xy[1], small * 2]);
        ctx.beginPath();
        ctx.arc(xy[0], xy[1], small, 0, Math.PI * 2);
        ctx.fillStyle = d.color ?? colors.quiet;
        ctx.fill();
        ctx.stroke();
      }

      const xy = at(props.current.to);
      if (xy) {
        const r = Math.max(7 * dpr, size * 0.011);
        avoid.push([xy[0], xy[1], r * 3.2]); // the show names this place itself: keep its own label out
        if (extra.pulse !== undefined && extra.pulse < 1) {
          const p = 1 - (1 - extra.pulse) ** 3;
          ctx.beginPath();
          ctx.arc(xy[0], xy[1], r * (1 + p * 4), 0, Math.PI * 2);
          ctx.strokeStyle = dot;
          ctx.globalAlpha = 0.8 * (1 - extra.pulse);
          ctx.lineWidth = 3 * dpr;
          ctx.stroke();
          ctx.globalAlpha = 1;
        }
        ctx.beginPath();
        ctx.arc(xy[0], xy[1], r * 2.2, 0, Math.PI * 2);
        ctx.fillStyle = dot;
        ctx.globalAlpha = 0.18;
        ctx.fill();
        ctx.globalAlpha = 1;
        ctx.beginPath();
        ctx.arc(xy[0], xy[1], r, 0, Math.PI * 2);
        ctx.fill();
        ctx.lineWidth = Math.max(2 * dpr, r * 0.25);
        ctx.strokeStyle = colors.ring;
        ctx.stroke();
      }

      const key = `${w}x${h}:${v.center.lat},${v.center.lon},${v.km}`;
      rest = extra.moving ? null : { key, proj, avoid };
      if (!extra.moving && shown?.key === key) drawLabels(ctx, shown.labels, w, h, labelColors(canvas));
    };

    names.current = {
      show() {
        const r = rest;
        if (!r || shown?.key === r.key) return;
        const id = ++run;
        const c = props.current.to;
        layoutLabels({
          proj: r.proj,
          w: canvas.width,
          h: canvas.height,
          avoid: r.avoid,
          visible: (lon, lat) => geoDistance([lon, lat], [c.lon, c.lat]) < 1.3,
        }).then((labels) => {
          if (id !== run || rest?.key !== r.key) return;
          shown = { key: r.key, labels };
          stopFade = fadeInLabels(canvas, labels);
        }, () => {});
      },
      hide() {
        run++;
        stopFade();
        shown = null;
      },
    };

    const ro = new ResizeObserver(() => last.current && draw.current(last.current.v, last.current.extra));
    ro.observe(canvas);
    // Land arrives: redraw whatever is on screen.
    const redraw = () => last.current && draw.current(last.current.v, last.current.extra);
    loadLand(false).then(redraw, () => {});
    loadBorders(false).then(redraw, () => {});
    return () => {
      names.current.hide();
      ro.disconnect();
    };
  }, []);

  // Redraw when the small dots change.
  useEffect(() => {
    if (last.current) draw.current(last.current.v, last.current.extra);
  }, [dots]);

  // The journey.
  useEffect(() => {
    let raf = 0;
    let cancelled = false;
    let arrived = false;
    const arrive = () => {
      if (arrived || cancelled) return;
      arrived = true;
      props.current.onArrive?.();
      // The finer coast and borders once it rests, then the names.
      const redrawRest = () => !cancelled && last.current && !last.current.extra.moving && draw.current(last.current.v, last.current.extra);
      Promise.all([loadLand(true).then(redrawRest, () => {}), loadBorders(true).then(redrawRest, () => {}), new Promise((r) => setTimeout(r, reduced ? 0 : PULSE_MS))]).then(() => {
        if (!cancelled && last.current && !last.current.extra.moving) names.current.show();
      });
    };
    names.current.hide();
    const rest: View = { center: to, km: REST_KM };
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (reduced) {
      view.current = rest;
      draw.current(rest, { moving: false });
      arrive();
      return () => {
        cancelled = true;
      };
    }

    const start: View = view.current ?? (from ? { center: from, km: REST_KM } : { center: to, km: REST_KM * 2.2 });
    const d = distanceKm(start.center, to);
    // Pull back in proportion to the distance: 50 km barely, an ocean until the whole globe shows.
    const peakKm = Math.max(start.km, REST_KM) + d * 1.4;
    const ip = geoInterpolate([start.center.lon, start.center.lat], [to.lon, to.lat]);
    const trailFrom = from ?? (view.current ? start.center : undefined);
    const dur = d < 1 && Math.abs(start.km - REST_KM) < 1 ? 0 : ms;
    const t0 = performance.now();
    const step = (now: number) => {
      if (cancelled) return;
      const t = dur ? Math.min(1, (now - t0) / dur) : 1;
      const e = easeInOut(t);
      const [lon, lat] = ip(e);
      // Zoom in log space: the start-to-rest line plus a bump that peaks mid-journey.
      const base = Math.exp(lerp(Math.log(start.km), Math.log(REST_KM), easeInOut(t)));
      const bump = Math.log(peakKm / Math.max(start.km, REST_KM)) * Math.sin(Math.PI * e);
      const v: View = { center: { lat, lon }, km: base * Math.exp(bump) };
      view.current = v;
      // The head runs a little ahead of the camera and lands first, so it leads the eye; the view follows it in.
      const lead = d > 500 ? 1.18 : 1;
      const trail: [LatLon, LatLon, number] | undefined = trailFrom && d > 1 ? [trailFrom, to, easeInOut(Math.min(1, t * lead))] : undefined;
      if (t < 1) {
        draw.current(v, { trail, moving: true });
        raf = requestAnimationFrame(step);
        return;
      }
      // Arrived: pulse once, then stop drawing.
      view.current = rest;
      arrive();
      const p0 = now;
      const pulse = (n: number) => {
        if (cancelled) return;
        const p = Math.min(1, (n - p0) / PULSE_MS);
        draw.current(rest, { pulse: p, moving: false });
        if (p < 1) raf = requestAnimationFrame(pulse);
      };
      pulse(now);
    };
    raf = requestAnimationFrame(step);
    return () => {
      cancelled = true;
      cancelAnimationFrame(raf);
    };
  }, [to.lat, to.lon, from?.lat, from?.lon, ms]); // eslint-disable-line react-hooks/exhaustive-deps

  return <canvas ref={canvasRef} className={className} style={{ display: "block", width: "100%", height: "100%" }} aria-hidden="true" />;
}

export default Globe;
