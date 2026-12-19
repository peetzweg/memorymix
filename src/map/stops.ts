import type { Dot, LatLon } from "./types";

/**
 * Pure helpers for the places of a mix: which places (stops), in what order of date, how far apart, and when the
 * closing map pops each one in. No drawing, no DOM. Used by the closing map (src/map/WorldMap.tsx), the show's
 * line under it ("9 places") and the length of a video (src/export/plan.ts).
 */

export const EARTH_KM = 6371;
const RAD = Math.PI / 180;

export function distanceKm(a: LatLon, b: LatLon) {
  const h = Math.sin(((b.lat - a.lat) * RAD) / 2) ** 2 + Math.cos(a.lat * RAD) * Math.cos(b.lat * RAD) * Math.sin(((b.lon - a.lon) * RAD) / 2) ** 2;
  return 2 * EARTH_KM * Math.asin(Math.min(1, Math.sqrt(h)));
}

export interface Stop extends LatLon {
  /** The earliest `at` of its dots (ms since the epoch). */
  at: number;
  /** Indexes into the dots given. */
  dots: number[];
}

/** True when most dots (more than half) carry a time, so the mix can be told in order. */
export const hasTimes = (dots: Dot[]) => dots.length > 0 && dots.filter((d) => typeof d.at === "number").length * 2 > dots.length;

/**
 * The stops of a set of dots, in time order: the visits. A dot joins the stop before it when within `km`
 * (default 30) of that stop's place (its first dot); otherwise it starts a new stop, even at a place visited
 * before, so a year that ends at home again ends with a stop at home. A stop's time is its earliest dot's.
 * Dots without `at` come last.
 */
export function stopsOf(dots: Dot[], km = 30): Stop[] {
  const order = dots.map((d, i) => i).sort((a, b) => (dots[a]!.at ?? Infinity) - (dots[b]!.at ?? Infinity) || a - b);
  const stops: Stop[] = [];
  for (const i of order) {
    const d = dots[i]!;
    const s = stops[stops.length - 1];
    if (s && distanceKm(s, d) <= km) s.dots.push(i);
    else stops.push({ lat: d.lat, lon: d.lon, at: d.at ?? Infinity, dots: [i] });
  }
  return stops;
}

/** For each stop, the first stop at the same place (within `km`): visits to one place share it. */
export const placeOf = (stops: LatLon[], km = 30) => stops.map((s) => stops.findIndex((o) => distanceKm(o, s) <= km));

/** How many different places the stops are ("9 places"). */
export const placeCount = (stops: LatLon[], km = 30) => new Set(placeOf(stops, km)).size;

/**
 * The longitude to put in the middle of a world map so the places are not cut by the map's edge:
 * the edge goes in the widest empty band of longitudes. `lons`: the places' longitudes.
 */
export function middleLon(lons: number[]): number {
  if (!lons.length) return 0;
  const s = lons.map((l) => ((((l + 180) % 360) + 360) % 360) - 180).sort((a, b) => a - b);
  let gap = s[0]! + 360 - s[s.length - 1]!;
  let edge = s[s.length - 1]! + gap / 2; // the middle of the widest gap
  for (let i = 1; i < s.length; i++) {
    const g = s[i]! - s[i - 1]!;
    if (g > gap) {
      gap = g;
      edge = s[i - 1]! + g / 2;
    }
  }
  return ((((edge + 180 + 180) % 360) + 360) % 360) - 180; // opposite the edge
}

/**
 * How close two dots must be to share a stop on the map. Usually 30 km (a town); when the whole mix sits
 * inside about 150 km (a trip around one city), 3 km, so Lisbon, Belém, Cascais and Sintra stay apart.
 */
export const stopKm = (dots: LatLon[]) => {
  let far = 0;
  for (const d of dots) far = Math.max(far, distanceKm(dots[0]!, d));
  return dots.length && far < 75 ? 3 : 30;
};

/** A dot's pop: in at half its size, fading in, a little past, settled. */
export const POP_MS = 380;
/** Between the dots of one place. */
const STAGGER_MS = 35;
/** The finished frame stands this long before the first dots come in. */
const LEAD_MS = 400;
/** Between one place and the next, at most; all the places together within SPREAD_MS. */
const GAP_MS = 450;
const SPREAD_MS = 2600;

/**
 * When the closing map pops each place's dots in, ms from when its land is there: place by place in order of date
 * (as given when there are no times), each place's dots a little apart. A few seconds whatever the number of places.
 * `total`: when the last dot has landed.
 */
export function popPlan(dots: Dot[]) {
  const km = stopKm(dots);
  const stops = stopsOf(dots, km);
  const gap = stops.length > 1 ? Math.min(GAP_MS, SPREAD_MS / (stops.length - 1)) : 0;
  const at = stops.map((_, s) => LEAD_MS + s * gap);
  const stagger = stops.map((s) => Math.min(STAGGER_MS, 300 / s.dots.length));
  const total = stops.reduce((end, s, i) => Math.max(end, at[i]! + (s.dots.length - 1) * stagger[i]! + POP_MS), 0);
  return { km, stops, at, stagger, total };
}

/** How long the closing map takes to stand finished, ms from when its land is there. For the length of a video. */
export const closingMapMs = (dots: Dot[]) => popPlan(dots).total;
