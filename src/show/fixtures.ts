import type { ShowPrefs } from "../core/mix";

/**
 * Worst-case data for the show demo (`/demo/show?data=worst`), inside the real limits of src/core/mix.ts and the
 * kit: a mix name as long as the form takes (60), titles and places up to 80, names up to 40, up to 30 people
 * with 30 photos each. It enters through the same boundary as the demo data (`ShowSlide[]`), so it tests the
 * show, not an edit to it. Keep it: it is the regression test for the next change to the show.
 */

export type DataSet = "demo" | "worst" | "empty" | "one" | "huge" | MapSet;
/** The maps' hard cases (docs/mockups/map-place.html): reachable by `?data=`, not in the toggle. */
export type MapSet = "places" | "trip-lisbon" | "trip-portugal" | "trip-europe" | "trip-pacific" | "trip-one";
export const MAP_SETS: MapSet[] = ["places", "trip-lisbon", "trip-portugal", "trip-europe", "trip-pacific", "trip-one"];
export const DATA_SETS: { id: DataSet; label: string }[] = [
  { id: "demo", label: "Demo" },
  { id: "worst", label: "Worst case" },
  { id: "empty", label: "Empty" },
  { id: "one", label: "One" },
  { id: "huge", label: "900 photos" },
];

export interface FixtureSlide {
  title?: string;
  place?: string;
  lat?: number;
  lon?: number;
  /** ms since the epoch; undefined: the photo has no date. */
  takenAt?: number;
  /** Index into the fixture's people. */
  by: number;
  w: number;
  h: number;
  video?: "tone" | "silent";
  secs?: number;
  show?: ShowPrefs;
}

export interface Fixture {
  title: string;
  people: string[];
  /** One per person; the app has eight colours, so with more than eight people two share one. */
  colors: string[];
  /** What each person wrote for everyone (up to 140 characters); missing or empty: nothing. */
  hellos?: string[];
  slides: FixtureSlide[];
}

const AVATAR = ["#BB3102", "#4B72B0", "#F5CC47", "#1C9063", "#E2702F", "#2B9A98", "#8C3A6B", "#EFA3B5"];
const D = (y: number, m: number, d: number, h = 12) => Date.UTC(y, m - 1, d, h);

const LIS = { lat: 38.71, lon: -9.14 };
const BELEM = { lat: 38.7, lon: -9.21 };
const CASCAIS = { lat: 38.7, lon: -9.42 };
const SINTRA = { lat: 38.8, lon: -9.38 };
const LLAN = { lat: 53.22, lon: -4.2 };
const KRK = { lat: 50.06, lon: 19.94 };

/** Every row of the catalog that applies, spread across the first slides as real data would be. */
const WORST: Fixture = {
  // 60 characters: the most "New mix" lets you type.
  title: "Wiśniewska-Kowalczyk family reunion in Kraków & Lisbon, 2026",
  people: [
    "Aleksandra Wiśniewska-Kowalczyk",
    "Christopher Alexander Montgomery III",
    "Jo",
    "Đặng Thị Ngọc Hân",
    "王秀英",
    "نور الهدى عبد الرحمن",
    "🦊 Fox",
    "Anna",
    "Anna",
    "Konstantin Oberhauser-Wettstein",
    "María José de la Cruz y Fernández",
    "Seán O'Brien-Ó Súilleabháin",
  ],
  colors: [],
  slides: [
    // 80 characters, wrapping on a phone and on a TV.
    { title: "Sunset from the Miradouro da Senhora do Monte after the longest uphill walk ever", place: "Lisbon", ...LIS, takenAt: D(2026, 6, 1, 19), by: 0, w: 2048, h: 1536 },
    // No title, no place, no date.
    { by: 2, w: 2048, h: 1536 },
    // One long word as a place (a real one, 58 letters), no title.
    { place: "Llanfairpwllgwyngyllgogerychwyndrobwllllantysiliogogogoch", ...LLAN, takenAt: D(2026, 6, 3), by: 1, w: 1536, h: 2048 },
    // A long title and a long place on an upright photo: the caption beside it on a TV.
    { title: "Grandma's 90th: everyone finally in one place, even the cousins from Melbourne", place: "Mosteiro dos Jerónimos, Praça do Império, Belém, Lisbon, Portugal", ...BELEM, takenAt: D(2026, 6, 3, 15), by: 3, w: 1152, h: 2048 },
    // A panorama and a tall screenshot.
    { title: "Panorama from the castle", place: "Sintra", ...SINTRA, takenAt: D(2026, 6, 4), by: 4, w: 2048, h: 256 },
    { title: "Screenshot of the group chat", takenAt: D(2026, 6, 4, 20), by: 5, w: 946, h: 2048 },
    // RTL text, an emoji-only title.
    { title: "عيد ميلاد سعيد يا جدتي", place: "Cascais", ...CASCAIS, takenAt: D(2026, 6, 5), by: 5, w: 2048, h: 1536 },
    { title: "🎂🎉🥳", takenAt: D(2026, 6, 5, 21), by: 6, w: 2048, h: 2048 },
    // Two people with the same name.
    { title: "Anna's", place: "Lisbon", ...LIS, takenAt: D(2026, 6, 6), by: 7, w: 2048, h: 1536 },
    { title: "The other Anna's", place: "Lisbon", ...LIS, takenAt: D(2026, 6, 6, 13), by: 8, w: 2048, h: 1536 },
    // A full-length video with sound, a long German word.
    { title: "Donaudampfschifffahrtsgesellschaftskapitänsmütze", place: "Kraków", ...KRK, takenAt: D(2026, 6, 7), by: 9, w: 640, h: 360, video: "tone", secs: 30, show: { sound: true } },
    // A scanned photo from 1998: the show now spans years.
    { title: "Where it all started", place: "Kraków", ...KRK, takenAt: D(1998, 6, 7), by: 10, w: 2048, h: 1365 },
    // Escaping.
    { title: "<b>bold</b> & **not bold** &amp;", by: 11, takenAt: D(2026, 6, 8), w: 2048, h: 1536 },
  ],
};
// 30 people in all: the most a mix takes, so the opening has to fit a crowd in about 40 seconds.
WORST.people.push(...Array.from({ length: 18 }, (_, i) => `${["Bartholomew-Maximilian", "Zoë", "Friedrich Wilhelm", "Ana Lúcia", "Ngozi", "Ola"][i % 6]} ${["Vanderbilt-Lindqvist", "K.", "von Hohenzollern-Sigmaringen", "Bragança", "Okonjo-Iweala", "N"][(i * 5) % 6]}`));
const LONG = "Merry Christmas everyone!! So sad I could not make it this year, but I am watching from Melbourne with a glass of wine. Love you all xx";
WORST.hellos = WORST.people.map((_, i) =>
  i === 1 ? LONG.slice(0, 140) : i === 3 ? "Frohe Weihnachten! Ich vermisse euch alle so sehr, nächstes Jahr bin ich wieder dabei, versprochen. Donaudampfschifffahrtsgesellschaft!" : i === 6 ? "🎄🎄🎄🎄🎄🎄🎄🎄🎄🎄🎄🎄🎄🎄🎄🎄🎄🎄🎄🎄" : i % 4 === 0 ? LONG.slice(0, 140) : "",
);
WORST.colors = WORST.people.map((_, i) => AVATAR[i % AVATAR.length]!);

const EVORA = { lat: 38.57, lon: -7.91 };
const ROCA = { lat: 38.78, lon: -9.5 };
const POR = { lat: 41.15, lon: -8.61 };
const MAD = { lat: 40.42, lon: -3.7 };
/** People with a picture, by index; the rest show their splot with their name in it. */
export const DEMO_PICTURES = [0, 2, 4];

/**
 * The demo (`/demo/show`): every case of the show once, in a sensible order. Five people: two rows in the opening;
 * with and without a picture, with and without a greeting (Chiara and Mum are skipped in the hellos), and the
 * longest name and greeting the app takes.
 */
const DEMO: Fixture = {
  title: "Lisbon 2026",
  people: ["Anna", "Ben", "Chiara", "Mum", "Christopher Alexander Montgomery-Whitby"],
  colors: [AVATAR[0]!, AVATAR[1]!, AVATAR[2]!, AVATAR[3]!, AVATAR[7]!],
  hellos: [
    "Merry Christmas everyone, sad I could not make it!",
    "Frohe Weihnachten! 🎄",
    "",
    "",
    // 140 characters, the most a greeting takes.
    "Merry Christmas, my dears! I am so proud of every one of you. Sorry for the blurry ones, I never know which button is the right one, Chris",
  ],
  slides: [
    // Fills (4:3), a title, a place and a position: the white part with a map. The uploader's point to drift to.
    { title: "First pastéis", place: "Lisbon", ...LIS, takenAt: D(2026, 5, 14, 10), by: 0, w: 2048, h: 1536, show: { fx: 0.5, fy: 0.8 } },
    // The same place, nothing written: straight in, drifting.
    { ...LIS, takenAt: D(2026, 5, 14, 11), by: 1, w: 2048, h: 1536 },
    // A new place and no title (16:9, fills without cutting): the map, the place, no title.
    { place: "Évora", ...EVORA, takenAt: D(2026, 5, 15, 10), by: 2, w: 2048, h: 1152 },
    // Upright with words, same place: whole on white, then black. No map (not new).
    { title: "The Roman temple", place: "Évora", ...EVORA, takenAt: D(2026, 5, 15, 12), by: 3, w: 1152, h: 2048 },
    // Upright, nothing to say: whole on black.
    { ...EVORA, takenAt: D(2026, 5, 15, 13), by: 4, w: 1536, h: 2048 },
    // A panorama at a new place: whole, on white, with a map; the white beside it.
    { title: "Panorama from the cape", place: "Cabo da Roca", ...ROCA, takenAt: D(2026, 5, 15, 17), by: 0, w: 2048, h: 512 },
    // A video with sound, fills, a new place and a title.
    { title: "The yellow tram", place: "Lisbon", ...LIS, takenAt: D(2026, 5, 16, 9), by: 1, w: 640, h: 360, video: "tone", secs: 4, show: { sound: true } },
    // The longest title and place (80 each), from the longest name, at a new place: everything shrinks to fit.
    {
      title: "The afternoon we rented the little white boat and nobody knew how to steer it ok",
      place: "Cais da Ribeira, Porto, Portugal, on the one sunny day of the whole trip in June",
      ...POR,
      takenAt: D(2026, 6, 23, 15),
      by: 4,
      w: 2048,
      h: 1365,
    },
    // Square, nothing new: whole on black (filling would cut off 44%).
    { ...POR, takenAt: D(2026, 6, 23, 18), by: 2, w: 2048, h: 2048 },
    // Asked to fill, with a point (it would be shown whole otherwise): a title, a new place.
    { title: "Prado", place: "Madrid", ...MAD, takenAt: D(2026, 7, 2, 11), by: 0, w: 1536, h: 2048, show: { fit: "fill", fx: 0.5, fy: 0.3 } },
    // Asked to be whole though it could fill: whole on black.
    { ...MAD, takenAt: D(2026, 7, 2, 12), by: 1, w: 2048, h: 1152, show: { fit: "whole" } },
    // Back home: upright, a title, a new place: whole on white with a map.
    { title: "Last dinner", place: "Lisbon", ...LIS, takenAt: D(2026, 7, 20, 21), by: 3, w: 1536, h: 2048 },
  ],
};

const ONE: Fixture = {
  title: "Jo",
  people: ["Jo"],
  colors: [AVATAR[0]!],
  slides: [{ by: 0, w: 2048, h: 1536 }],
};

const EMPTY: Fixture = { title: "Lisbon 2026", people: ["Anna", "Ben"], colors: [AVATAR[0]!, AVATAR[4]!], slides: [] };

/** The upper bound: 30 people, 30 photos each, over a year, all over the place. */
function huge(): Fixture {
  const people = Array.from({ length: 30 }, (_, i) => `${["Aleksandra", "Christopher", "Jo", "Hân", "Konstantin", "María José"][i % 6]} ${i + 1}`);
  const slides: FixtureSlide[] = [];
  for (let p = 0; p < 30; p++)
    for (let k = 0; k < 30; k++) {
      const n = p * 30 + k;
      slides.push({
        title: n % 3 ? `Photo ${n + 1} from a long and very busy year with everyone` : undefined,
        place: n % 4 ? `Town ${n % 40}` : undefined,
        lat: n % 4 ? 35 + ((n * 7) % 25) : undefined,
        lon: n % 4 ? -10 + ((n * 13) % 40) : undefined,
        takenAt: D(2026, 1, 1) + ((n * 37) % 365) * 86_400_000,
        by: p,
        w: [2048, 1536, 2048][n % 3]!,
        h: [1536, 2048, 2048][n % 3]!,
      });
    }
  return { title: "Our year, all thirty of us", people, colors: people.map((_, i) => AVATAR[i % AVATAR.length]!), slides };
}

/**
 * The maps' hard cases. `places`: every photo at a new place, so each has a place map: a short title and place, a
 * long title with a long place, a place and no title, an upright photo, a panorama, the outback, and the longest
 * title and place. `trip-*`: only places, for the closing map: around one city, a country, Europe, both sides of the
 * Pacific, one place.
 */
const PLACES: Fixture = {
  title: "Places",
  people: ["Anna", "Ben", "Chiara", "Mum", "Christopher Alexander Montgomery-Whitby"],
  colors: [AVATAR[0]!, AVATAR[1]!, AVATAR[2]!, AVATAR[3]!, AVATAR[7]!],
  slides: [
    { title: "First pastéis", place: "Lisbon", ...LIS, takenAt: D(2026, 5, 14, 10), by: 0, w: 2048, h: 1536 },
    { title: "The morning we finally found the cave everyone talks about", place: "Praia da Marinha, Lagoa, Algarve, Portugal", lat: 37.09, lon: -8.41, takenAt: D(2026, 5, 16, 10), by: 1, w: 2048, h: 1536 },
    { place: "Tofino", lat: 49.153, lon: -125.906, takenAt: D(2026, 6, 2, 10), by: 2, w: 2048, h: 1152 },
    { title: "Above the clouds", place: "Zermatt", lat: 46.0207, lon: 7.7491, takenAt: D(2026, 7, 2, 10), by: 3, w: 1536, h: 2048 },
    { title: "The whole island from the lighthouse", place: "Lampedusa", lat: 35.508, lon: 12.597, takenAt: D(2026, 8, 2, 10), by: 4, w: 2048, h: 512 },
    { title: "Sunrise at the rock", place: "Yulara", lat: -25.24, lon: 130.99, takenAt: D(2026, 9, 2, 10), by: 0, w: 2048, h: 1365 },
    {
      title: "The afternoon we rented the little white boat and nobody knew how to steer it ok",
      place: "Cais da Ribeira, Porto, Portugal, on the one sunny day of the whole trip in June",
      ...POR,
      takenAt: D(2026, 10, 23, 15),
      by: 4,
      w: 2048,
      h: 1365,
    },
  ],
};
const trip = (title: string, places: [number, number][], people = 3): Fixture => ({
  title,
  people: ["Anna", "Ben", "Chiara", "Mum"].slice(0, people),
  colors: [AVATAR[0]!, AVATAR[1]!, AVATAR[2]!, AVATAR[3]!].slice(0, people),
  slides: places.flatMap(([lat, lon], i) => [0, 1].map((k) => ({ lat: lat + k * 0.004, lon, takenAt: D(2026, 6, 1 + i, 10 + k), by: (i + k) % people, w: 2048, h: 1536 }))),
});
const TRIPS: Record<Exclude<MapSet, "places">, Fixture> = {
  "trip-lisbon": trip("Lisbon", [[38.7223, -9.1393], [38.697, -9.2063], [38.6979, -9.4215], [38.7979, -9.3881], [38.5244, -8.8882]]),
  "trip-portugal": trip("Portugal", [[38.72, -9.14], [38.8, -9.39], [39.6, -8.41], [41.16, -8.63], [41.55, -8.43], [40.21, -8.43], [38.57, -7.91], [37.1, -8.67], [37.02, -7.93]]),
  "trip-europe": trip("Europe", [[52.52, 13.4], [50.08, 14.44], [48.86, 2.35], [38.72, -9.14], [41.39, 2.17], [43.3, 5.37], [41.9, 12.5], [37.98, 23.73], [47.5, 19.04], [59.33, 18.07], [53.35, -6.26]], 4),
  "trip-pacific": trip("Pacific", [[35.69, 139.69], [35.01, 135.77], [-33.87, 151.21], [49.28, -123.12], [37.77, -122.42], [21.31, -157.86], [-36.85, 174.76]], 4),
  "trip-one": trip("One place", [[38.7223, -9.1393]], 3),
};

export function fixture(set: DataSet): Fixture {
  if (set === "places") return PLACES;
  if (set in TRIPS) return TRIPS[set as keyof typeof TRIPS];
  return set === "demo" ? DEMO : set === "worst" ? WORST : set === "one" ? ONE : set === "empty" ? EMPTY : huge();
}
