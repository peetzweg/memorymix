import { CLOSING_MS, FILM_END_MS, helloMs, MAP_REST_MS, openingTimes, STEP_MS, timelineOf, wordsOf } from "../show/plan";
import { closingMapMs } from "../map/stops";
import type { ShowProps } from "../show/types";

/**
 * The show as it plays by itself, laid out in time before anything is drawn: the opening and each greeting, every
 * photo, the closing screens and the title it ends on. The video's length, and what the maker's progress is
 * measured against. The show itself keeps the time while the video is made (src/show/index.tsx, on the clock the
 * maker moves); this is the same arithmetic, so the two agree, to within a frame for the closing map.
 */
export interface FilmPart {
  what: "opening" | "hello" | "photo" | "video" | "tiles" | "map" | "end";
  /** ms from the start of the video. */
  at: number;
  ms: number;
  /** A photo or video: its index in the show. */
  i?: number;
}

export function filmPlan(p: Pick<ShowProps, "slides" | "people" | "faces" | "order">): { parts: FilmPart[]; total: number } {
  const who = p.faces?.length ? p.faces : p.people.map((name) => ({ name, hello: undefined as string | undefined }));
  const greetings = who.map((f) => f.hello?.trim()).filter((h): h is string => !!h);
  const words = wordsOf(p.slides, undefined, p.order === "mixed");
  const parts: FilmPart[] = [];
  let t = 0;
  const add = (what: FilmPart["what"], ms: number, i?: number) => {
    parts.push({ what, at: t, ms, ...(i != null ? { i } : {}) });
    t += ms;
  };
  add("opening", openingTimes(p.people.length ? who.length : 0, false).rested);
  greetings.forEach((g, k) => add("hello", helloMs(g) + (k > 0 ? STEP_MS + 400 : 0)));
  p.slides.forEach((s, i) => add(s.clip ? "video" : "photo", timelineOf(s, words[i] ?? null, false).end, i));
  if (p.slides.length) {
    add("tiles", CLOSING_MS);
    const dots = p.slides.filter((s) => s.lat != null && s.lon != null).map((s) => ({ lat: s.lat!, lon: s.lon!, color: s.color, at: s.takenAt }))
      .sort((a, b) => (a.at ?? Infinity) - (b.at ?? Infinity));
    if (dots.length) add("map", closingMapMs(dots) + MAP_REST_MS);
  }
  add("end", FILM_END_MS);
  return { parts, total: t };
}
