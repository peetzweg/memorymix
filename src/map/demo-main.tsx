import { useState } from "react";
import { createRoot } from "react-dom/client";
import { Globe } from "./Globe";
import { WorldMap } from "./WorldMap";
import { SpotMap } from "./SpotMap";
import { MAP_FROM_KM, MAP_TO_KM, MAP_WAIT_MS, MAP_ZOOM_MS } from "../show/plan";
import type { Dot, LatLon } from "./types";
import { nearestPlace } from "../places";

const CITIES: Record<string, LatLon> = {
  Lisbon: { lat: 38.7223, lon: -9.1393 },
  Porto: { lat: 41.1579, lon: -8.6291 },
  Berlin: { lat: 52.52, lon: 13.405 },
  "New York": { lat: 40.7128, lon: -74.006 },
  Tokyo: { lat: 35.6895, lon: 139.6917 },
  Sintra: { lat: 38.7979, lon: -9.3881 }, // ~22 km from Lisbon
  Vancouver: { lat: 49.2827, lon: -123.1207 },
};

import { AVATAR_COLORS } from "../core/mix";
// The app's own people colours: a set uses the first few, "Ten people" uses all ten.
const COLORS: readonly string[] = AVATAR_COLORS;
// A stable pseudo-random, so the sets are the same every load.
const rnd = (seed: number) => () => ((seed = (seed * 16807) % 2147483647) - 1) / 2147483646;
const around = (c: LatLon, n: number, km: number, r: () => number, color: (i: number) => string): Dot[] =>
  Array.from({ length: n }, (_, i) => ({ lat: c.lat + ((r() - 0.5) * km) / 111, lon: c.lon + ((r() - 0.5) * km) / 87, color: color(i) }));
const r1 = rnd(7);
const Y = Date.UTC(2026, 0, 1);
const DAY = 86400000;
/** A year as a list of places: each gets 1–4 dots from three or four people, at its day of the year. */
const year = (places: [number, number, number][], people = 4, seed = 3): Dot[] => {
  const r = rnd(seed);
  return places.flatMap(([lat, lon, day], i) =>
    Array.from({ length: 1 + Math.floor(r() * 4) }, (_, k) => ({
      lat: lat + (r() - 0.5) * 0.05,
      lon: lon + (r() - 0.5) * 0.05,
      color: COLORS[(i + k) % people],
      at: Y + day * DAY + k * 3600000,
    })));
};
const r40 = rnd(11);
const SETS: Record<string, Dot[]> = {
  // forty dots, four people, one day in town: most in Lisbon, some at Sintra, a few at the very same café
  Town: [
    ...around(CITIES.Lisbon!, 22, 6, r1, (i) => COLORS[i % 4]!),
    ...Array.from({ length: 8 }, (_, i) => ({ lat: 38.7139, lon: -9.1334, color: COLORS[i % 4] })),
    ...around(CITIES.Sintra!, 10, 3, r1, (i) => COLORS[(i + 1) % 4]!),
  ].map((d, i) => ({ ...d, at: Y + i * 600000 })),
  // a summer trip around Portugal
  Country: year([[38.72, -9.14, 180], [38.8, -9.39, 181], [39.6, -8.41, 183], [41.16, -8.63, 184], [41.55, -8.43, 186], [40.21, -8.43, 188], [38.57, -7.91, 190], [37.1, -8.67, 192], [37.02, -7.93, 194]], 3),
  // a year inside Europe, from Berlin: 12 stops
  Europe: year([[52.52, 13.4, 5], [50.08, 14.44, 40], [48.86, 2.35, 70], [38.72, -9.14, 100], [41.39, 2.17, 130], [43.3, 5.37, 160], [41.9, 12.5, 190], [37.98, 23.73, 210], [47.5, 19.04, 240], [59.33, 18.07, 270], [53.35, -6.26, 300], [52.52, 13.4, 350]]),
  // a year around the world, from Berlin, across the Pacific and home: 9 stops
  World: year([[52.52, 13.4, 10], [38.72, -9.14, 95], [64.15, -21.94, 140], [35.69, 139.69, 190], [35.01, 135.77, 196], [49.28, -123.12, 270], [37.77, -122.42, 280], [40.71, -74.0, 300], [52.52, 13.4, 350]], 4, 5),
  // forty stops: a restless year
  Forty: year(Array.from({ length: 40 }, (_, i): [number, number, number] => {
    const lat = 30 + r40() * 30;
    const lon = -10 + r40() * 40 + (i > 26 ? 100 : 0);
    return [lat, lon, i * 9];
  }), 4, 9),
  // ten people, one colour each, every colour of the app on one map
  "Ten people": year([[52.52, 13.4, 10], [48.14, 11.58, 30], [50.94, 6.96, 60], [53.55, 9.99, 90], [51.34, 12.37, 120], [47.37, 8.54, 150], [48.21, 16.37, 180], [50.08, 14.44, 210], [52.23, 21.01, 240], [55.68, 12.57, 270]], 10, 4),
  // a trip around one city: Lisbon, Belém, Cascais, Sintra, Setúbal
  Lisbon: year([[38.7223, -9.1393, 200], [38.6970, -9.2063, 201], [38.6979, -9.4215, 202], [38.7979, -9.3881, 203], [38.5244, -8.8882, 205]], 4, 6),
  // one place: three people's photos at the same spot in Lisbon
  "One place": [0, 1, 2, 0].map((p, i) => ({ ...CITIES.Lisbon!, color: COLORS[p], at: Y + 200 * DAY + i * 3600000 })),
  // the same world, no times: the places come in as given
  "World, no times": year([[52.52, 13.4, 10], [38.72, -9.14, 95], [64.15, -21.94, 140], [35.69, 139.69, 190], [49.28, -123.12, 270], [40.71, -74.0, 300]], 4, 5).map(({ at: _at, ...d }) => d),
};

/** Places of every kind for the place map: a big city, a coastal village far from towns, a small island, the mountains, an empty country. */
const SPOTS: Record<string, LatLon> = {
  Lisbon: CITIES.Lisbon!,
  Tofino: { lat: 49.153, lon: -125.906 },
  Lampedusa: { lat: 35.508, lon: 12.597 },
  Zermatt: { lat: 46.0207, lon: 7.7491 },
  Yulara: { lat: -25.24, lon: 130.99 },
};

function Demo() {
  const qs = new URLSearchParams(location.search);
  const set = qs.get("map");
  if (qs.has("spot")) return <SpotDemo qs={qs} />;
  return set ? <MapDemo initial={set} /> : <GlobeDemo />;
}

/**
 * The place map of a photo's white part, as the show uses it: `?spot=Lisbon` (or `lat,lon`), `&km=` its rest width,
 * `&size=` its window, `&ms=0` at rest from the start. Scripts pause its animations and set their time.
 */
function SpotDemo({ qs }: { qs: URLSearchParams }) {
  const name = qs.get("spot")!;
  const at = SPOTS[name] ?? (([lat, lon]) => ({ lat: lat!, lon: lon! }))(name.split(",").map(Number));
  const size = Number(qs.get("size") ?? 440);
  const ms = Number(qs.get("ms") ?? MAP_ZOOM_MS);
  return (
    <div style={{ background: "#fff", flex: 1, display: "grid", placeItems: "center" }}>
      <SpotMap at={at} seed={`map:${name}`} size={size} fromKm={MAP_FROM_KM} toKm={Number(qs.get("km") ?? MAP_TO_KM)} ms={ms} delay={ms ? MAP_WAIT_MS : 0} />
    </div>
  );
}

function MapDemo({ initial }: { initial: string }) {
  const [k, setK] = useState(SETS[initial] ? initial : "Town");
  const [done, setDone] = useState(0);
  return (
    <>
      <div className="g">
        <WorldMap key={k} dots={SETS[k]!} onDone={() => setDone((n) => n + 1)} />
      </div>
      <div className="bar">
        {Object.keys(SETS).map((s) => (
          <button key={s} onClick={() => { setK(s); history.replaceState(null, "", `?map=${s}`); }}>{s} ({SETS[s]!.length})</button>
        ))}
        <span data-done>{done}</span>
        <a href="?" style={{ color: "#2b2118", alignSelf: "center" }}>globe</a>
      </div>
    </>
  );
}

function GlobeDemo() {
  const [to, setTo] = useState(CITIES.Lisbon!);
  const [from, setFrom] = useState<LatLon | undefined>();
  const [label, setLabel] = useState("");
  const [arrivals, setArrivals] = useState(0);
  return (
    <>
      <h1 data-label>{label}</h1>
      <div className="g">
        <Globe to={to} from={from} dots={Object.values(CITIES).map((c, i) => ({ ...c, color: COLORS[i % 4] }))} onArrive={() => { setArrivals((n) => n + 1); void nearestPlace(to).then((p) => setLabel(p ? `${p.name}, ${p.country}` : "")); }} />
      </div>
      <div className="bar">
        {Object.entries(CITIES).map(([k, v]) => (
          <button key={k} onClick={() => { setLabel(""); setFrom(to); setTo(v); }}>{k}</button>
        ))}
        <span data-arrivals>{arrivals}</span>
        <a href="?map=Town" style={{ color: "#2b2118", alignSelf: "center" }}>closing map</a>
      </div>
    </>
  );
}
createRoot(document.getElementById("root")!).render(<Demo />);
