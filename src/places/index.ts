import type { LatLon } from "../map/types";

/**
 * THE CONTRACT for place names. Everything here runs on the device from data shipped with the app
 * (src/places/data.ts, built by scripts/places.ts from GeoNames): no lookup service is asked.
 */

export interface Place {
  /** The town or city, in English or its own spelling: "Lisbon". */
  name: string;
  /** The country's name in English: "Portugal". */
  country: string;
  /** How far the position is from it, in km. */
  km: number;
}

interface Table {
  names: string[];
  cc: string;
  lat: Float32Array;
  lon: Float32Array;
  pop: Float32Array;
  countries: Record<string, string>;
}

let table: Promise<Table> | undefined;
let tableV: Table | undefined;
const load = () =>
  (table ??= import("./data").then((d) => {
    const nums = (s: string, k: number) => Float32Array.from(s.split(","), (v) => +v * k);
    return (tableV = { names: d.names.split("|"), cc: d.cc, lat: nums(d.lat, 0.01), lon: nums(d.lon, 0.01), pop: nums(d.pop, 1000), countries: d.countries });
  }));

const MAX_KM = 80;

/**
 * The nearest town or city to a position, or undefined when none is within 80 km (open sea, wilderness).
 * Loads its data on first use.
 *
 * The rule for "the town a person would name": each town within 80 km scores distance / population^0.25,
 * and the lowest score wins. So a town 10x larger may be ~1.8x further away and still win: a point in a
 * suburb 8 km from Lisbon's centre says Lisbon, while a real town of its own (Sintra, 20 km out) keeps its name
 * when you stand in it.
 */
export async function nearestPlace(at: LatLon): Promise<Place | undefined> {
  const t = await load();
  let best = -1;
  let bestScore = Infinity;
  let bestKm = 0;
  const dLat = MAX_KM / 111;
  for (let i = 0; i < t.names.length; i++) {
    if (Math.abs(t.lat[i]! - at.lat) > dLat) continue;
    const km = distanceKm(at, { lat: t.lat[i]!, lon: t.lon[i]! });
    if (km > MAX_KM) continue;
    const score = Math.max(km, 1) / Math.pow(Math.max(t.pop[i]!, 1000), 0.25);
    if (score < bestScore) {
      bestScore = score;
      best = i;
      bestKm = km;
    }
  }
  if (best < 0) return undefined;
  const code = t.cc.slice(best * 2, best * 2 + 2);
  return { name: t.names[best]!, country: t.countries[code] ?? code, km: Math.round(bestKm * 10) / 10 };
}

/** Great-circle distance in km. */
export function distanceKm(a: LatLon, b: LatLon): number {
  const rad = Math.PI / 180;
  const h = Math.sin(((b.lat - a.lat) * rad) / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(((b.lon - a.lon) * rad) / 2) ** 2;
  return 12742 * Math.asin(Math.sqrt(h));
}

/** A town to show on the map. */
export interface Town extends LatLon {
  name: string;
  pop: number;
}

/**
 * The biggest towns for which `keep(lat, lon)` holds, largest first, at most `max`. The map passes "is it in view"
 * and does its own spacing on screen. Loads its data on first use; the table is sorted by population, so this stops
 * as soon as it has `max`.
 */
export async function biggestTowns(keep: (lat: number, lon: number) => boolean, max = 200): Promise<Town[]> {
  return biggestIn(await load(), keep, max);
}

/** `biggestTowns` at once, or undefined while its data has not loaded yet (start it with `biggestTowns`). */
export function biggestTownsNow(keep: (lat: number, lon: number) => boolean, max = 200): Town[] | undefined {
  return tableV && biggestIn(tableV, keep, max);
}

function biggestIn(t: Table, keep: (lat: number, lon: number) => boolean, max: number): Town[] {
  const out: Town[] = [];
  for (let i = 0; i < t.names.length && out.length < max; i++) {
    if (keep(t.lat[i]!, t.lon[i]!)) out.push({ name: t.names[i]!, lat: t.lat[i]!, lon: t.lon[i]!, pop: t.pop[i]! });
  }
  return out;
}
