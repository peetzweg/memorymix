import { distanceKm, type Town } from "../places";
import type { LatLon } from "./types";

/**
 * How close a photo's place map ends (src/map/SpotMap.tsx): as close as REST_MIN_KM across, wider (up to REST_MAX_KM)
 * until two towns that people know are in view, so a city gets the close view and a village its region. The owner
 * chose this over one width for every place (docs/mockups/map-place.html, C2, 2026-12-11). A town
 * people know: KNOWN_POP people or more. Towns closer together than SAME_KM count once (a city and its suburbs), and
 * the city the photo was taken in counts too. "In view": inside the middle of the window, where its name has room.
 * When no width up to REST_MAX_KM has two, the widest: the region is all there is to show (the outback).
 */
export const REST_MIN_KM = 200;
/** "About 400": the widest that still gets the finest coast (FINEST_KM, src/map/land.ts) in a window a little taller than wide. */
export const REST_MAX_KM = 360;
const WIDTHS = [200, 250, 300, REST_MAX_KM];
export const KNOWN_POP = 50_000;
const SAME_KM = 25;
const KNOWN = 2;
/** The part of the window's width a town must be inside, from the middle out. */
const INNER = 0.8;

/** The towns `restKm` needs: those that could be in view at the widest. */
export const restCandidates = (at: LatLon) => (lat: number, lon: number) => Math.abs(lat - at.lat) * 111 < REST_MAX_KM && distanceKm(at, { lat, lon }) < REST_MAX_KM;

/** `towns`: largest first (as `biggestTowns` gives them). */
export function restKm(at: LatLon, towns: Town[]): number {
  const known = towns.filter((t) => t.pop >= KNOWN_POP);
  const cos = Math.cos((at.lat * Math.PI) / 180);
  for (const km of WIDTHS) {
    const half = (km * INNER) / 2;
    const seen: Town[] = [];
    for (const t of known) {
      const dx = (t.lon - at.lon) * 111.32 * cos;
      const dy = (t.lat - at.lat) * 110.57;
      if (Math.abs(dx) > half || Math.abs(dy) > half) continue;
      if (seen.some((s) => distanceKm(s, t) < SAME_KM)) continue;
      seen.push(t);
    }
    if (seen.length >= KNOWN) return km;
  }
  return REST_MAX_KM;
}
