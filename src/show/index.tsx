import "../styles/font.css";
import "./show.css";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { Dot } from "../map/types";
import { WorldMap } from "../map/WorldMap";
import { warmSpotMap } from "../map/SpotMap";
import { placeCount, stopKm, stopsOf } from "../map/stops";
import { useBarColor } from "../bars";
import { CloseIcon, Go } from "../app/ui";
import { load, loadClip, useThumb } from "./media";
import { Opening } from "./Opening";
import { PhotoSlide } from "./Photo";
import { Person, usePicture, type Face } from "./people";
import { CLOSING_DOT_PX, CLOSING_MS, CLOSING_TOWN_PX, FILM_END_MS, helloMs, MAP_NAME_MIN_PX, MAP_REST_MS, openingTimes, PUSH_EASE, PUSH_MS, REDUCED_MS, stageOf, STEP_MS, timelineOf, wordsOf, type Stage, type Words } from "./plan";
import type { ShowProps, ShowSlide } from "./types";
import type { ShowOrder } from "../core/mix";
import { useClock } from "./clock";

const INK = "#201D1D";
const TILE_GAP = 4;
const CONTROLS_MS = 2500;
/** On touch, holding a finger still this long brings the controls (a tap only ever steps). */
const HOLD_MS = 550;
/** The mouse has to move this far, px, to bring the controls and the pointer back: a click, or a hand on the table, doesn't. */
const MOVE_PX = 6;
/** A rested opening older than this plays again when the show starts: the room should see it. */
const OPENING_STALE_MS = 15_000;

const reducedMotion = () => typeof matchMedia !== "undefined" && matchMedia("(prefers-reduced-motion: reduce)").matches;

const pref = {
  get(k: string) {
    try {
      return localStorage.getItem(`show-${k}`);
    } catch {
      return null;
    }
  },
  set(k: string, v: string) {
    try {
      localStorage.setItem(`show-${k}`, v);
    } catch {
      /* private mode */
    }
  },
};

/** The screen the show is on, as a design stage (src/show/plan.ts). */
function useStage(ref: React.RefObject<HTMLElement | null>, on = true, size?: { w: number; h: number }): Stage {
  // A video's frame is known from the start: laying it out again once measured would skip the opening's arrival.
  const [st, setSt] = useState(() => (size ? stageOf(size.w, size.h) : stageOf(typeof innerWidth === "number" ? innerWidth : 1920, typeof innerHeight === "number" ? innerHeight : 1080)));
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const measure = () => {
      const w = el.clientWidth;
      const h = el.clientHeight;
      if (w && h) setSt((s) => (s.w === w && s.h === h ? s : stageOf(w, h)));
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
    // `on`: the element is there (a remote has none, and a phone can stop being one while its show goes on).
  }, [ref, on]);
  return st;
}

interface LayerEntry {
  index: number;
  key: number;
  /** 1: it came in from the right (forward); -1: from the left (back). */
  dir: number;
  /** How it comes in: pushed in, or there at once (the first, or the screen changed size). */
  enter: "push" | "none";
  /** It was come back to (or the screen changed size): a photo fills at once, the opening starts in the row. */
  settled: boolean;
  /** The opening's step, frozen when it starts to leave. */
  sub?: number;
  /** It came in from a swipe that let go here, px: it starts beside the finger's picture, not a whole screen away. */
  carry?: number;
  /** The photo's words as they were when it came in: the order changed under it, and it carries on as it was. */
  words?: Words | null;
}

/** The rest of the way after a swipe: the finger has already moved it, so it carries on fast and settles. */
const SWIPE_MS = 450;
const SWIPE_EASE = "cubic-bezier(0.23, 1, 0.32, 1)";

/** One screen of the show, pushed in and out as one piece. */
function Layer({ leaving, dir, enter, reduced, width, carry, children }: { leaving: boolean; dir: number; enter: "push" | "none"; reduced: boolean; width: number; carry?: number; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  // A step a swipe let go of continues the finger's movement; a step from a key, a tap or the show itself is the push.
  const ms = reduced ? REDUCED_MS : carry != null ? SWIPE_MS : PUSH_MS;
  const easing = reduced ? "ease-in-out" : carry != null ? SWIPE_EASE : PUSH_EASE;
  useLayoutEffect(() => {
    const el = ref.current!;
    if (!leaving) {
      if (enter === "none") return;
      el.animate(reduced ? [{ opacity: 0 }, { opacity: 1 }] : [{ transform: `translate3d(${dir * width + (carry ?? 0)}px, 0, 0)` }, { transform: "none" }], { duration: ms, easing });
      return;
    }
    // Out, from wherever it is (it may still be on its way in).
    const cs = getComputedStyle(el);
    const from: Keyframe = { transform: cs.transform === "none" ? "none" : cs.transform, opacity: cs.opacity };
    for (const a of el.getAnimations()) a.cancel();
    const target: Keyframe = reduced ? { transform: from.transform, opacity: 0 } : { transform: `translate3d(${-dir * width}px, 0, 0)`, opacity: 1 };
    el.style.transform = target.transform as string;
    el.style.opacity = String(target.opacity);
    el.animate([from, target], { duration: ms, easing });
  }, [leaving]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <div ref={ref} className={`show-layer${leaving ? " show-leaving" : ""}`} aria-hidden={leaving || undefined}>
      {children}
    </div>
  );
}

const ICON = { width: 28, height: 28, viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", strokeWidth: 2.5, strokeLinecap: "round", strokeLinejoin: "round", "aria-hidden": true } as const;
const PlayIcon = () => (
  <svg {...ICON}>
    <path d="M7 5.5v13l11-6.5Z" fill="currentColor" />
  </svg>
);
const PauseIcon = () => (
  <svg {...ICON}>
    <path d="M8 5.5v13M16 5.5v13" />
  </svg>
);
const GridIcon = () => (
  <svg {...ICON}>
    <path d="M4.5 4.5h6v6h-6zM13.5 4.5h6v6h-6zM4.5 13.5h6v6h-6zM13.5 13.5h6v6h-6z" />
  </svg>
);
const FsIcon = () => (
  <svg {...ICON}>
    <path d="M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5" />
  </svg>
);
const AgainIcon = () => (
  <svg {...ICON}>
    <path d="M4.5 12a7.5 7.5 0 1 0 2.2-5.3" />
    <path d="M4.5 4.5v4h4" />
  </svg>
);
const SoundIcon = ({ on }: { on: boolean }) => (
  <svg {...ICON}>
    <path d="M4 9.5v5h3.5L12 18.5v-13L7.5 9.5Z" fill="currentColor" />
    {on ? <path d="M15.5 9a4 4 0 0 1 0 6M18 6.5a7.5 7.5 0 0 1 0 11" /> : <path d="m16 9.5 5 5M21 9.5l-5 5" />}
  </svg>
);

export function Show({ title, slides: given, people, faces, preview, expiresAt, onExit, live: givenLive, bigScreen: big = false, remote = false, onWatchHere, order = "date", onOrder, film, onFilmEnd }: ShowProps) {
  const clock = useClock();
  /** A preview is private: nothing goes through `live`. Neither does a video being made. */
  const live = preview || film ? undefined : givenLive;
  // True white, whatever the phone's theme: the browser's bars too.
  useBarColor("#ffffff");
  const slides = given;
  const mixed = order === "mixed";
  const n = slides.length;
  const words = useMemo(() => wordsOf(slides, undefined, mixed), [slides, mixed]);
  const [soundOn, setSoundOn] = useState(() => pref.get("sound") !== "off");
  const [soundBlocked, setSoundBlocked] = useState(false);
  const soundBlockedRef = useRef(false);
  /** This device is showing someone else's show: its copy stays silent. */
  const [following, setFollowing] = useState(false);
  // The closing map's places come in by date whatever the order.
  const dots = useMemo<Dot[]>(
    () =>
      slides
        .filter((s) => s.lat != null && s.lon != null)
        .map((s) => ({ lat: s.lat!, lon: s.lon!, color: s.color, at: s.takenAt }))
        .sort((a, b) => (a.at ?? Infinity) - (b.at ?? Infinity)),
    [slides],
  );
  /** The closing map's one line: "9 places"; nothing for one place. No distance: the places are not a route. */
  const placesLine = useMemo(() => {
    const km = stopKm(dots);
    const places = placeCount(stopsOf(dots, km), km);
    return places < 2 ? "" : `${new Intl.NumberFormat().format(places)} places`;
  }, [dots]);
  const [mapDone, setMapDone] = useState(false);
  const closings = useMemo<("tiles" | "map")[]>(() => (preview || !n ? [] : dots.length ? ["tiles", "map"] : ["tiles"]), [preview, n, dots.length]);
  /** The end card's index. */
  const last = n + closings.length;
  const who = useMemo<(Face & { count: number })[]>(() => {
    const list: Face[] = faces?.length ? faces : people.map((name) => ({ name, color: INK }));
    // Two people can share a name: the app's own count (by member) wins over counting by name.
    return list.map((f) => ({ ...f, count: f.count ?? given.filter((s) => s.by === f.name).length }));
  }, [faces, people, given]);
  /** Who of the opening has a greeting, in row order. */
  const greeters = useMemo(() => (preview ? [] : who.map((f, i) => (f.hello?.trim() ? i : -1)).filter((i) => i >= 0)), [who, preview]);
  const greetersRef = useRef(greeters);
  greetersRef.current = greeters;
  const faceFor = useCallback(
    (s: ShowSlide): Face =>
      who.find((f) => s.byId != null && f.id === s.byId) ??
      who.find((f) => f.name === s.by && (!s.color || f.color === s.color)) ?? { name: s.by, color: s.color ?? INK, id: s.byId },
    [who],
  );

  const rootRef = useRef<HTMLDivElement>(null);
  const stage = useStage(rootRef, !remote, film);
  const [index, setIndex] = useState(-1);
  /** Whose greeting is on in the opening (an index into `greeters`); undefined: everyone in the row. */
  const [sub, setSub] = useState<number | undefined>(undefined);
  const subRef = useRef<number | undefined>(undefined);
  /**
   * The show waits for a press for every step (the default), or plays by itself, with the old timing, over and over
   * (`auto`, remembered on this device). Either way, everything inside a step runs by itself.
   */
  const [auto, setAuto] = useState(() => !!film || pref.get("auto") === "on");
  /** The first press has been made: the opening no longer waits. A video starts at once. */
  const [started, setStarted] = useState(!!film);
  /** The show moves on by itself right now. */
  const playing = auto && started;
  /** How many times the video on screen was played again, and whether it has reached its end. */
  const [round, setRound] = useState(0);
  const [ended, setEnded] = useState(false);
  const [controls, setControls] = useState(false);
  const [grid, setGrid] = useState(false);
  const [withWhom, setWithWhom] = useState<string | null>(null);
  const [isFs, setIsFs] = useState(false);
  /** Bumped on every step so timers restart. */
  const [tick, setTick] = useState(0);
  const keyRef = useRef(0);
  /** A swipe let go past the threshold: how far the finger had moved the screen, for the step it starts. */
  const carryRef = useRef<number | undefined>(undefined);
  const [layers, setLayers] = useState<LayerEntry[]>([{ index: -1, key: 0, dir: 1, enter: "none", settled: false }]);
  /** When the screen on now started (its timeline's zero). */
  const stepAt = useRef(clock.now());
  /** The opening's step before this one, to time the hand-over between two greetings. */
  const fromHello = useRef(false);
  // A video always moves: it is watched later, somewhere else.
  const reduced = useMemo(() => !film && reducedMotion(), [film]);
  const canFs = typeof document !== "undefined" && !!document.fullscreenEnabled;

  const stateRef = useRef({ index, auto, started, round });
  stateRef.current = { index, auto, started, round };

  useEffect(() => {
    if (words.some((w) => w?.map)) warmSpotMap();
    for (const f of who) if (f.picture) void f.picture().catch(() => undefined);
  }, [words, who]);

  /** Tell the others where the show is now (from `stateRef`, which every change updates at once). */
  const broadcast = useCallback(
    (i: number, sb?: number) => {
      if (big || !live) return;
      const { auto: a, started: st, round: r } = stateRef.current;
      live.send({ slide: i, photoId: i >= 0 && i < n ? slides[i]!.id : undefined, playing: a && st, auto: a, started: st, ...(i === -1 && sb != null ? { sub: sb } : {}), ...(r ? { round: r } : {}) });
    },
    [live, n, slides, big],
  );

  const goTo = useCallback(
    (to: number, opts: { send?: boolean; started?: boolean; sub?: number; replay?: boolean; dir?: number } = {}) => {
      const i = Math.max(-1, Math.min(last, to));
      const g = greetersRef.current;
      const sb = i === -1 && opts.sub != null && opts.sub >= 0 && opts.sub < g.length ? opts.sub : undefined;
      // Anywhere but the opening, the show has started.
      const st = opts.started ?? (i !== -1 || stateRef.current.started);
      const was = stateRef.current.index;
      // Read now: the layers are set in an updater that runs later.
      const carry = carryRef.current;
      carryRef.current = undefined;
      if (i !== was || opts.replay) {
        setMapDone(false);
        const key = ++keyRef.current;
        const dir = opts.dir ?? (i >= was ? 1 : -1);
        const frozen = subRef.current;
        // Played again: the same screen from its start, nothing pushed out.
        if (i === was) setLayers([{ index: i, key, dir, enter: "none", settled: false }]);
        else
          setLayers((ls) => [
            ...ls.slice(-2).map((l, k, a) => (k === a.length - 1 ? { ...l, sub: frozen } : l)),
            { index: i, key, dir, enter: "push", settled: was - i === 1, ...(carry != null ? { carry } : {}) },
          ]);
        clock.setTimeout(() => setLayers((ls) => (ls.length > 1 && ls[ls.length - 1]!.key === key ? ls.slice(-1) : ls)), (reduced ? REDUCED_MS : PUSH_MS) + 50);
        stepAt.current = clock.now();
      }
      fromHello.current = false;
      setSub(sb);
      subRef.current = sb;
      setSoundBlocked(false);
      setIndex(i);
      setStarted(st);
      if (i !== was || opts.replay) {
        setRound(0);
        setEnded(false);
        stateRef.current.round = 0;
      }
      setTick((t) => t + 1);
      stateRef.current.index = i;
      stateRef.current.started = st;
      if (opts.send !== false) broadcast(i, sb);
    },
    [last, reduced, broadcast, clock],
  );

  /** Inside the opening: the next or previous greeting (undefined: the row). */
  const toStage = useCallback(
    (sb: number | undefined, send = true) => {
      fromHello.current = subRef.current != null && sb != null;
      setSub(sb);
      subRef.current = sb;
      stepAt.current = clock.now();
      setTick((t) => t + 1);
      if (send) broadcast(-1, sb);
    },
    [broadcast, clock],
  );
  /**
   * The first press. The opening has been waiting: if it gathered long ago it plays again, for the room to see (and
   * then waits again, or goes on by itself); otherwise the show is simply under way. True: it played again.
   */
  const begin = useCallback(() => {
    stateRef.current.started = true;
    setStarted(true);
    if (stateRef.current.index === -1 && subRef.current == null && clock.now() - stepAt.current > OPENING_STALE_MS) {
      goTo(-1, { replay: true, started: true });
      return true;
    }
    return false;
  }, [goTo, clock]);
  const next = useCallback(() => {
    setFollowing(false);
    if (!stateRef.current.started && begin()) return;
    const { index: i } = stateRef.current;
    const k = greetersRef.current.length;
    if (i === -1 && k) {
      const sb = subRef.current == null ? 0 : subRef.current + 1;
      if (sb < k) return toStage(sb);
    }
    goTo(i + 1);
  }, [goTo, toStage]);
  const prev = useCallback(() => {
    setFollowing(false);
    const { index: i } = stateRef.current;
    const k = greetersRef.current.length;
    if (i === -1 && subRef.current != null) return toStage(subRef.current > 0 ? subRef.current - 1 : undefined);
    if (i === 0 && k) return goTo(-1, { sub: k - 1 });
    goTo(i - 1);
  }, [goTo, toStage]);
  const toggleSound = useCallback(() => {
    setSoundBlocked(false);
    setSoundOn((on) => {
      pref.set("sound", on ? "off" : "on");
      return !on;
    });
  }, []);
  /** Playing by itself, on or off; remembered on this device. Switched on before the show has started, it starts it. */
  const toggleAuto = useCallback(() => {
    setFollowing(false);
    const on = !stateRef.current.auto;
    pref.set("auto", on ? "on" : "off");
    setAuto(on);
    stateRef.current.auto = on;
    const { index: i, started: st } = stateRef.current;
    // From the end card it starts over, as "Watch again" does.
    if (on && i >= last && n > 0) return goTo(-1, { dir: 1, started: true });
    if (on && !st && begin()) return;
    setTick((t) => t + 1);
    broadcast(stateRef.current.index, i === -1 ? subRef.current : undefined);
  }, [goTo, begin, last, n, broadcast]);
  /** The video on screen, from its start again. */
  const playAgain = useCallback(() => {
    const { index: i } = stateRef.current;
    if (!(i >= 0 && i < n && slides[i]!.clip)) return;
    setFollowing(false);
    const r = stateRef.current.round + 1;
    stateRef.current.round = r;
    setRound(r);
    setEnded(false);
    stepAt.current = clock.now();
    setTick((t) => t + 1);
    broadcast(i);
  }, [n, slides, broadcast, clock]);
  /**
   * Playing by itself: on, the way `next` goes, but after the last photo and the closing screens, the first photo
   * again. A video goes on to the end card instead, and ends there.
   */
  const advance = useCallback(() => {
    const { index: i } = stateRef.current;
    if (!film && n > 0 && i >= 0 && i + 1 >= last) goTo(0, { dir: 1 });
    else next();
  }, [n, last, goTo, next, film]);

  const toggleFs = useCallback(() => {
    if (!canFs) return;
    if (document.fullscreenElement) void document.exitFullscreen();
    else void rootRef.current?.requestFullscreen().catch(() => {});
  }, [canFs]);
  useEffect(() => {
    const on = () => setIsFs(!!document.fullscreenElement);
    document.addEventListener("fullscreenchange", on);
    return () => document.removeEventListener("fullscreenchange", on);
  }, []);

  // Development only: a script can step the show (scripts/sheets.ts).
  useEffect(() => {
    if (!import.meta.env.DEV) return;
    const w = window as unknown as { __show?: unknown };
    w.__show = { goTo, next, prev, toggleAuto, playAgain, state: () => ({ ...stateRef.current, sub: subRef.current, n, last, ids: slides.map((x) => x.id), by: slides.map((x) => x.byId ?? x.by) }) };
    return () => void delete w.__show;
  }, [goTo, next, prev, toggleAuto, playAgain, n, last, slides]);

  // The screen changed size: what is on stays, laid out again, without coming in again.
  const laidOut = useRef(stage);
  useEffect(() => {
    if (laidOut.current === stage) return;
    laidOut.current = stage;
    setLayers((ls) => {
      const cur = ls[ls.length - 1]!;
      return [{ ...cur, key: ++keyRef.current, enter: "none", settled: true }];
    });
  }, [stage]);

  // The controls and the mouse pointer come with real mouse movement (or a finger held still on touch) and go after a
  // short rest. A press of any kind (click, tap, swipe, key) never brings them: it puts them away. While the opening
  // waits for its first press they stay, so it is clear how to start.
  const restTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const wake = useCallback((ms = CONTROLS_MS) => {
    delete rootRef.current?.dataset.snap;
    setControls(true);
    clearTimeout(restTimer.current);
    restTimer.current = setTimeout(() => setControls(false), ms);
  }, []);
  const rest = useCallback(() => {
    clearTimeout(restTimer.current);
    if (rootRef.current) rootRef.current.dataset.snap = "";
    setControls(false);
  }, []);
  useEffect(() => () => clearTimeout(restTimer.current), []);
  const waiting = index === -1 && sub == null && !started && !following;
  const shownRef = useRef(false);

  // Keyboard, and presentation clickers (they send PageDown and PageUp).
  useEffect(() => {
    if (film) return;
    const onKey = (e: KeyboardEvent) => {
      if (rootRef.current) rootRef.current.dataset.input = "key";
      // The big screen only shows: a key is only ever the gesture that lets sound play.
      if (big) {
        if (soundBlockedRef.current) toggleSoundUnblock();
        return;
      }
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      // Space and Enter on a control that is on screen work that control; otherwise they step, like a clicker.
      const onControl = (e.target as HTMLElement | null)?.closest?.("button");
      if ((e.key === " " || e.key === "Enter") && onControl && shownRef.current) return;
      switch (e.key) {
        case "ArrowRight": case "PageDown": case " ": case "Enter":
          if (soundBlockedRef.current) toggleSoundUnblock();
          else next();
          break;
        case "ArrowLeft": case "PageUp": prev(); break;
        case "r": case "R": playAgain(); break;
        case "Escape":
          if (grid) setGrid(false);
          else if (!document.fullscreenElement) onExit();
          break;
        case "f": case "F": toggleFs(); break;
        case "g": case "G": setGrid((g) => !g); break;
        case "m": case "M": toggleSound(); break;
        case "Home": goTo(-1); break;
        case "End": goTo(last); break;
        default: return;
      }
      e.preventDefault();
      if (onControl) onControl.blur();
      rest();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [next, prev, playAgain, toggleFs, onExit, grid, goTo, last, rest, toggleSound, big, film]);

  const top = layers[layers.length - 1]!;
  const cur = index >= 0 && index < n ? slides[index] : undefined;
  const wordsFor = (l: LayerEntry) => (l.settled ? null : l.words !== undefined ? l.words : (words[l.index] ?? null));
  const curWords = cur ? wordsFor(top) : null;

  // The order changed under the show (by date, mixed): the photo on screen stays, and carries on as it was. Worked
  // out while rendering, not after: one frame of the old place in the new order would start another photo.
  const [shown, setShown] = useState({ slides, words });
  if (shown.slides !== slides) {
    const was = shown;
    setShown({ slides, words });
    const map = (i: number) => {
      if (i < 0) return i;
      if (i >= was.slides.length) return i - was.slides.length + slides.length;
      const k = slides.findIndex((s) => s.id === was.slides[i]!.id);
      return k >= 0 ? k : Math.min(i, slides.length - 1);
    };
    const to = map(index);
    if (to !== index) {
      stateRef.current.index = to;
      setIndex(to);
    }
    setLayers((ls) =>
      ls.map((l) => {
        const kept = l.index >= 0 && l.index < was.slides.length && l.words === undefined ? { words: l.settled ? null : (was.words[l.index] ?? null) } : {};
        return { ...l, index: map(l.index), ...kept };
      }),
    );
  }

  // Playing by itself, the show moves on: the opening's row, each greeting, each photo, each closing screen; and
  // after the last of them it goes round again. Stepped, nothing here runs: every step waits for a press.
  // The big screen keeps no clock of its own: it follows the device that leads, so it can be neither ahead nor behind.
  useEffect(() => {
    if (!playing || grid || big) return;
    let ms: number | undefined;
    // A video ends on its end card.
    if (film && index >= last) {
      const t = clock.setTimeout(() => onFilmEnd?.(), FILM_END_MS);
      return () => clock.clearTimeout(t);
    }
    if (index === -1) {
      if (sub == null) ms = top.settled ? 1500 : openingTimes(people.length && !preview ? who.length : 0, reduced).rested;
      else {
        const f = who[greeters[sub]!];
        ms = helloMs(f?.hello ?? "") + (fromHello.current ? STEP_MS + 400 : 0);
      }
    } else if (cur) {
      // A video moves on when it ends, with a long fallback in case it never plays. A remote never plays it: it
      // goes by the video's length.
      ms = timelineOf(cur, curWords, reduced).end + (cur.clip ? (remote ? 3000 : 15_000) : 0);
    } else if (index < last) {
      const isMap = closings[index - n] === "map";
      if (isMap && !mapDone) return;
      ms = isMap ? MAP_REST_MS : CLOSING_MS;
      const t = clock.setTimeout(advance, ms);
      return () => clock.clearTimeout(t);
    }
    if (ms == null) return;
    const left = Math.max(800, ms - (clock.now() - stepAt.current));
    const t = clock.setTimeout(advance, left);
    return () => clock.clearTimeout(t);
  }, [playing, tick, grid, index, sub, cur, curWords, who, greeters, reduced, n, last, closings, mapDone, advance, remote, people.length, preview, big, film, onFilmEnd, clock]);

  // Load the next video a slide ahead, and the next pictures two ahead (decoded before they come in).
  useEffect(() => {
    if (remote) return;
    for (const i of [index, index + 1]) if (i >= 0 && i < n) void loadClip(slides[i]!);
  }, [index, n, slides, remote]);
  useEffect(() => {
    const size = remote ? "thumb" : "full";
    for (const i of [index + 1, index + 2, index - 1]) if (i >= 0 && i < n) void load(slides[i]!, size);
  }, [index, n, slides, remote]);
  // The screen stays awake the whole time the show is open: a stepped show may rest on one photo for a long while.
  useEffect(() => {
    if (film || !("wakeLock" in navigator)) return;
    let lock: WakeLockSentinel | null = null;
    let gone = false;
    const take = () => {
      if (document.visibilityState !== "visible") return;
      navigator.wakeLock.request("screen").then((l) => (gone ? void l.release() : (lock = l)), () => {});
    };
    take();
    document.addEventListener("visibilitychange", take);
    return () => {
      gone = true;
      document.removeEventListener("visibilitychange", take);
      void lock?.release();
    };
  }, [film]);

  // A big screen came (or came back, after a reload): it starts at the opening, so the device that leads says where
  // the show is. Twice: the screen may not be listening yet the first time.
  useEffect(() => {
    if (big || !live?.onScreen) return;
    const timers: ReturnType<typeof setTimeout>[] = [];
    const off = live.onScreen(() => {
      const { index: i, started: st } = stateRef.current;
      if (i === -1 && !st && subRef.current == null) return;
      for (const ms of [400, 2500]) timers.push(setTimeout(() => broadcast(stateRef.current.index, stateRef.current.index === -1 ? subRef.current : undefined), ms));
    });
    return () => {
      off();
      timers.forEach(clearTimeout);
    };
  }, [live, big, broadcast]);

  // Watching together.
  const withTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => {
    if (!live) return;
    return live.subscribe((s) => {
      let i = s.photoId ? slides.findIndex((x) => x.id === s.photoId) : -1;
      if (i < 0) i = s.slide;
      const { index: was, started: wasStarted } = stateRef.current;
      // An older presenter sends only `playing`.
      const a = s.auto ?? s.playing;
      const st = s.started ?? (s.playing || s.slide !== -1 || s.sub != null);
      if (a !== stateRef.current.auto) {
        setAuto(a);
        stateRef.current.auto = a;
      }
      if (i === -1 && was === -1) {
        // Inside the opening: the next greeting, or the show starting (a stale opening plays again for the room).
        if (s.sub !== subRef.current) toStage(s.sub != null && s.sub < greetersRef.current.length ? s.sub : undefined, false);
        if (st !== wasStarted) {
          if (st && s.sub == null && clock.now() - stepAt.current > OPENING_STALE_MS) goTo(-1, { send: false, started: true, replay: true });
          else {
            setStarted(st);
            stateRef.current.started = st;
          }
        }
        setTick((t) => t + 1);
      } else goTo(i, { send: false, started: st, sub: s.sub });
      // The video on screen was played again.
      const r = s.round ?? 0;
      if (r !== stateRef.current.round) {
        stateRef.current.round = r;
        setRound(r);
        setEnded(false);
      }
      setFollowing(true);
      setWithWhom(s.by);
      clearTimeout(withTimer.current);
      withTimer.current = setTimeout(() => setWithWhom(null), 4000);
    });
  }, [live, slides, goTo, toStage, clock]);

  // Touch: a swipe follows the finger; a tap steps.
  const stageRef = useRef<HTMLDivElement>(null);
  // px/pt: where the finger was one move ago, so a release is judged by how fast it was going at the end, not on average.
  type Drag = { x: number; y: number; t: number; id: number; moved: boolean; px: number; pt: number; held?: boolean };
  const drag = useRef<Drag | null>(null);
  const holdTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  /** Where the mouse was when it last brought the controls, or when a press put them away. */
  const mouseAt = useRef<{ x: number; y: number } | null>(null);
  /** The last press was a finger: its long press (the browser's menu) is ours. */
  const touchRef = useRef(false);
  const setDx = (dx: number, animate: boolean) => {
    const el = stageRef.current;
    if (!el) return;
    el.style.transition = animate ? "transform 320ms cubic-bezier(0.23, 1, 0.32, 1)" : "none";
    el.style.transform = dx ? `translate3d(${dx}px,0,0)` : "";
  };
  const onPointerDown = (e: React.PointerEvent) => {
    if (big || grid || (e.target as HTMLElement).closest("button")) return;
    // A second finger doesn't take over the swipe the first one started.
    // (Only once it is a swipe: then the pointer is captured, so its up or cancel always clears it.)
    if (drag.current?.moved && drag.current.id !== e.pointerId) return;
    const el = stageRef.current;
    let from = 0;
    if (el) {
      const t = getComputedStyle(el).transform;
      from = t && t !== "none" ? new DOMMatrixReadOnly(t).m41 : 0;
      setDx(from, false);
    }
    const now = performance.now();
    const d: Drag = (drag.current = { x: e.clientX - from, y: e.clientY, t: now, id: e.pointerId, moved: from !== 0, px: e.clientX, pt: now });
    touchRef.current = e.pointerType !== "mouse";
    if (e.pointerType === "mouse") mouseAt.current = { x: e.clientX, y: e.clientY };
    else {
      // A finger held still: the controls (the touch way to them, since a tap steps).
      clearTimeout(holdTimer.current);
      holdTimer.current = setTimeout(() => {
        if (drag.current !== d || d.moved) return;
        d.held = true;
        wake(CONTROLS_MS * 2);
      }, HOLD_MS);
    }
  };
  const onPointerMove = (e: React.PointerEvent) => {
    if (big) return;
    if (e.pointerType === "mouse") {
      // Only the mouse really moving brings the controls and the pointer: not a click, not a key, not the page
      // moving under a mouse that stays put.
      const at = mouseAt.current;
      if (!at) mouseAt.current = { x: e.clientX, y: e.clientY };
      else if (Math.hypot(e.clientX - at.x, e.clientY - at.y) >= MOVE_PX || shownRef.current) {
        mouseAt.current = { x: e.clientX, y: e.clientY };
        wake();
      }
      return;
    }
    const d = drag.current;
    if (!d || d.id !== e.pointerId || d.held) return;
    const dx = e.clientX - d.x;
    if (!d.moved && Math.abs(dx) < 8) {
      if (Math.abs(e.clientY - d.y) >= 8) clearTimeout(holdTimer.current);
      return;
    }
    clearTimeout(holdTimer.current);
    if (!d.moved) {
      try {
        (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
      } catch {
        /* not an active pointer */
      }
    }
    d.moved = true;
    const now = performance.now();
    if (now - d.pt > 16) {
      d.px = e.clientX;
      d.pt = now;
    }
    const atEdge = (dx > 0 && stateRef.current.index <= -1 && subRef.current == null) || (dx < 0 && stateRef.current.index >= last);
    setDx(atEdge ? dx / 4 : dx, false);
  };
  const onPointerUp = (e: React.PointerEvent) => {
    if (big) {
      if (soundBlocked) toggleSoundUnblock();
      return;
    }
    const d = drag.current;
    drag.current = null;
    clearTimeout(holdTimer.current);
    if (!d || d.id !== e.pointerId) return;
    // A finger held still brought the controls: letting go doesn't step.
    if (d.held) return;
    const dx = e.clientX - d.x;
    if (d.moved) {
      rest();
      const v = (e.clientX - d.px) / Math.max(16, performance.now() - d.pt);
      const w = window.innerWidth;
      const go = Math.abs(dx) > w * 0.2 || (Math.abs(dx) > 24 && Math.abs(v) > 0.11);
      const { index: i } = stateRef.current;
      const k = greetersRef.current.length;
      const sb = subRef.current;
      const fwd = go && dx < 0 && i < last;
      const back = go && dx > 0 && (i > -1 || sb != null);
      // Inside the opening a swipe steps to a greeting: the opening moves itself, the screen goes back to its place.
      const inside = i === -1 && (fwd ? k > 0 && (sb == null ? 0 : sb + 1) < k : sb != null);
      if ((fwd || back) && !inside) {
        // The screen under the finger leaves from where the finger left it, and the next one comes in beside it,
        // so letting go never jumps the picture back before it moves on.
        const top = stageRef.current?.lastElementChild as HTMLElement | null;
        const x = (el: Element) => {
          const t = getComputedStyle(el).transform;
          return t && t !== "none" ? new DOMMatrixReadOnly(t).m41 : 0;
        };
        if (top && !reduced) {
          // Where it is on screen: the finger's offset, plus its own push if it was still coming in.
          const at = x(stageRef.current!) + x(top);
          for (const a of top.getAnimations()) a.cancel();
          top.style.transform = `translate3d(${at}px, 0, 0)`;
          carryRef.current = at;
        }
        setDx(0, false);
      } else setDx(0, true);
      if (fwd) next();
      else if (back) prev();
      carryRef.current = undefined;
      return;
    }
    // A click or a tap steps at once (the left third goes back), and puts the controls and the pointer away.
    rest();
    if (e.pointerType === "mouse") mouseAt.current = { x: e.clientX, y: e.clientY };
    if (soundBlocked) {
      toggleSoundUnblock();
      return;
    }
    if (e.clientX < window.innerWidth / 3) prev();
    else next();
  };

  soundBlockedRef.current = soundBlocked;
  function toggleSoundUnblock() {
    setSoundBlocked(false);
    // Re-trigger the sound effect from a user gesture.
    setSoundOn(false);
    setTimeout(() => setSoundOn(true), 0);
  }

  const dayFmt = useMemo(() => new Intl.DateTimeFormat(undefined, { dateStyle: "long" }), []);
  const u = stage.u;

  const content = (l: LayerEntry, leaving: boolean) => {
    const i = l.index;
    if (i < 0)
      return (
        <Opening
          title={title}
          faces={who}
          greeters={greeters}
          sub={leaving ? l.sub : sub}
          stage={stage}
          reduced={reduced}
          settled={l.settled}
          people={!preview && who.length > 0}
          safe={big || film ? 0 : 60}
        />
      );
    if (i >= n && i < last) {
      if (closings[i - n] === "tiles")
        return (
          <div className="show-closing">
            <Tiles
              slides={slides}
              reduced={reduced}
              onPick={(k) => {
                setFollowing(false);
                goTo(k);
              }}
            />
          </div>
        );
      return (
        <div className={`show-closing show-where${who.length > 16 ? " show-where-crowd" : who.length > 8 ? " show-where-many" : ""}`}>
          <h2 className="show-where-title">Where it happened</h2>
          <WorldMap className="show-worldmap" dots={dots} ms={reduced ? 0 : undefined} namePx={Math.max(MAP_NAME_MIN_PX, CLOSING_TOWN_PX * u)} dotPx={CLOSING_DOT_PX * u} onDone={leaving ? undefined : () => setMapDone(true)} />
          {placesLine && <p className="show-where-route">{placesLine}</p>}
          <ul className="show-where-faces">
            {who
              .filter((f) => f.count > 0)
              .map((f, k) => (
                <li key={k}>
                  <WhoSplot face={f} size={who.length > 16 ? 30 * u : 44 * u} />
                  <bdi>{f.name}</bdi> <span className="show-where-n">{f.count}</span>
                </li>
              ))}
          </ul>
        </div>
      );
    }
    if (i >= n)
      return (
        <div className="show-card">
          <h1 className="show-card-title">{preview ? "That's yours so far" : <>That was <bdi>{title}</bdi></>}</h1>
          {!preview && !film && expiresAt && <p className="show-card-line">This mix disappears on {dayFmt.format(expiresAt)}.</p>}
          {!big && !film && (
            <div className="show-card-actions">
              {preview ? (
                <Go onClick={onExit}>Back</Go>
              ) : (
                <>
                  <Go onClick={() => goTo(-1, { started: true, dir: 1 })}>Watch again</Go>
                  <button className="word" onClick={onExit}>
                    Close
                  </button>
                </>
              )}
            </div>
          )}
        </div>
      );
    const s = slides[i]!;
    return (
      <PhotoSlide
        slide={s}
        words={wordsFor(l)}
        face={faceFor(s)}
        stage={stage}
        reduced={reduced}
        video={
          leaving
            ? undefined
            : {
                current: i === index,
                round,
                // The big screen is where the room hears a video; a remote never plays one.
                sound: !remote && !film && soundOn && (big || !following) && !!s.show?.sound,
                // It plays once. Playing by itself, the show then moves on; stepped, it waits on the last picture. The big
                // screen waits there too, for the device that leads.
                onEnd: () => {
                  if (stateRef.current.index !== i) return;
                  if (stateRef.current.auto && stateRef.current.started && !big) advance();
                  else setEnded(true);
                },
                onBlocked: () => setSoundBlocked(true),
              }
        }
      />
    );
  };

  if (remote)
    return (
      <RemoteView
        title={title}
        slides={slides}
        index={index}
        onStage={index === -1 ? (sub != null ? [who[greeters[sub]!]!] : who) : undefined}
        ahead={index === -1 ? greeters.length - (sub == null ? 0 : sub + 1) : 0}
        closing={index >= n && index < last ? closings[index - n]! : index >= last ? "end" : null}
        faceFor={faceFor}
        auto={auto}
        started={started}
        ended={ended}
        order={order}
        onOrder={preview || n < 2 ? undefined : onOrder}
        onAuto={toggleAuto}
        onAgain={playAgain}
        onRestart={() => {
          setFollowing(false);
          goTo(-1, { started: true, dir: 1 });
        }}
        onNext={next}
        onPrev={prev}
        onPick={(i) => {
          setFollowing(false);
          goTo(i);
        }}
        onWatchHere={onWatchHere}
        onExit={onExit}
      />
    );
  const showControls = !big && !film && (controls || waiting || grid);
  shownRef.current = showControls;
  return (
    <div
      ref={rootRef}
      className={`show-root${showControls ? "" : " show-rest"}${big ? " show-big" : ""}`}
      style={{ ["--u" as string]: `${u}px` }}
      onPointerDownCapture={(e) => {
        e.currentTarget.dataset.input = "pointer";
      }}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={() => {
        drag.current = null;
        clearTimeout(holdTimer.current);
        setDx(0, true);
      }}
      onContextMenu={(e) => {
        // A finger held still brings the controls, not the browser's menu.
        if (touchRef.current) e.preventDefault();
      }}
      role="region"
      aria-label={title}
      aria-roledescription="slideshow"
    >
      <div ref={stageRef} className="show-stage">
        {layers.map((l, k) => (
          <Layer key={l.key} leaving={k < layers.length - 1} dir={layers[layers.length - 1]!.dir} enter={l.enter} reduced={reduced} width={stage.w} carry={layers[layers.length - 1]!.carry}>
            {content(l, k < layers.length - 1)}
          </Layer>
        ))}
      </div>

      {!big && !film && (
        <div className="show-controls" aria-hidden={!showControls || undefined}>
          <button className="show-icon show-close" onClick={onExit} aria-label="Close">
            <CloseIcon />
          </button>
          <div className="show-controls-right">
            {cur?.clip && (
              <button className="show-icon" onClick={playAgain} aria-label="Play again">
                <AgainIcon />
              </button>
            )}
            {cur?.clip && cur.show?.sound && !following && (
              <button className="show-icon" onClick={toggleSound} aria-label={soundOn ? "Sound off" : "Sound on"}>
                <SoundIcon on={soundOn} />
              </button>
            )}
            {n > 0 && (
              <button className="show-icon" onClick={() => setGrid((g) => !g)} aria-label="All photos">
                <GridIcon />
              </button>
            )}
            {canFs && (
              <button className="show-icon" onClick={toggleFs} aria-label={isFs ? "Leave full screen" : "Full screen"}>
                <FsIcon />
              </button>
            )}
            {n > 0 && (
              <button className="show-icon" onClick={toggleAuto} aria-label={auto ? "Stop playing by itself" : "Play by itself"} aria-pressed={auto}>
                {auto ? <PauseIcon /> : <PlayIcon />}
              </button>
            )}
          </div>
          {onOrder && !preview && n > 1 && <OrderChoice order={order} onOrder={onOrder} />}
          {preview && <p className="show-note">Only you see this</p>}
        </div>
      )}
      {withWhom && !big && <p className="show-note show-with">With {withWhom}</p>}
      {soundBlocked && <p className="show-note show-tap-sound">{big ? "Press any key or click once on this screen for sound" : "Tap for sound"}</p>}

      {grid && (
        <div className="show-grid" onPointerDown={(e) => e.stopPropagation()} onPointerUp={(e) => e.stopPropagation()}>
          {slides.map((s, i) => (
            <GridItem
              key={s.id}
              slide={s}
              current={i === index}
              onPick={() => {
                setGrid(false);
                setFollowing(false);
                goTo(i);
              }}
            />
          ))}
        </div>
      )}
    </div>
  );
}

/** A small person: their picture on their colour, or their splot. */
function WhoSplot({ face, size }: { face: Face; size: number }) {
  const src = usePicture(face);
  return <Person face={face} size={size} src={src} className="show-who-splot" />;
}

/** The phone in someone's hand on the couch: what's on the big screen, what's next, and Next. */
function RemoteView(p: {
  title: string;
  slides: ShowSlide[];
  index: number;
  /** In the opening: who is on (the one greeting, or everyone). */
  onStage?: Face[];
  /** In the opening: how many greetings still come before the photos. */
  ahead: number;
  closing: "tiles" | "map" | "end" | null;
  faceFor(s: ShowSlide): Face;
  /** Playing by itself; the show has started; the video on screen has reached its end. */
  auto: boolean;
  started: boolean;
  ended: boolean;
  order: ShowOrder;
  /** Given: this person may change the order. */
  onOrder?(o: ShowOrder): void;
  onAuto(): void;
  onAgain(): void;
  onRestart(): void;
  onNext(): void;
  onPrev(): void;
  onPick(i: number): void;
  onWatchHere?(): void;
  onExit(): void;
}) {
  const [grid, setGrid] = useState(false);
  const { slides, index } = p;
  const cur = index >= 0 && index < slides.length ? slides[index] : undefined;
  const nxt = index >= 0 ? slides[index + 1] : slides[0];
  // Nothing written on it: its date, or where it is in the show, so the remote still says which one it is.
  const dayFmt = useMemo(() => new Intl.DateTimeFormat(undefined, { day: "numeric", month: "long" }), []);
  const label = (s: ShowSlide, i: number) => s.title ?? s.place ?? `${s.clip ? "Video" : "Photo"} ${s.takenAt ? `from ${dayFmt.format(s.takenAt)}` : `${i + 1} of ${slides.length}`}`;
  const greeting = p.onStage?.length === 1 && index === -1 && p.onStage[0]!.hello ? p.onStage[0] : undefined;
  const nowLabel = greeting
    ? `${greeting.name} says hello`
    : cur
      ? label(cur, index)
      : index < 0
        ? p.title
        : p.closing === "tiles"
          ? "Every photo"
          : p.closing === "map"
            ? "Where it happened"
            : `That was ${p.title}`;
  const start = index < 0 && !p.started && !greeting;
  const many = (p.onStage?.length ?? 0) > 1;
  return (
    <div className="show-root show-remote" role="region" aria-label={`Remote for ${p.title}`}>
      <div className="show-remote-top">
        <button className="show-icon" onClick={p.onExit} aria-label="Close">
          <CloseIcon />
        </button>
        <p className="show-remote-on">On the big screen</p>
        {p.onWatchHere ? (
          <button className="word" onClick={p.onWatchHere}>
            Watch here too
          </button>
        ) : (
          <span />
        )}
      </div>
      <div className="show-remote-now">
        <div className={`show-remote-pic${p.onStage ? " show-remote-people" : ""}${many ? " show-remote-many" : ""}`}>
          {p.onStage ? p.onStage.slice(0, 12).map((f, k) => <WhoSplot key={k} face={f} size={many ? 64 : 180} />) : cur && <Still slide={cur} />}
        </div>
        <p className="show-remote-title">
          <bdi>{nowLabel}</bdi>
        </p>
        <p className="show-remote-meta">
          {cur ? (
            <>
              <WhoSplot face={p.faceFor(cur)} size={26} />
              <bdi>{cur.by}</bdi>
            </>
          ) : index < 0 ? (
            p.ahead > 0 ? (
              `${p.ahead} ${p.ahead === 1 ? "greeting" : "greetings"}, then the photos`
            ) : slides.length === 0 ? (
              "No photos in it yet"
            ) : (
              `${slides.length} ${slides.length === 1 ? "memory" : "memories"}`
            )
          ) : (
            " "
          )}
        </p>
      </div>
      <p className="show-remote-next">
        {nxt && index < slides.length - 1 ? (
          <>
            Next: <bdi>{label(nxt, index + 1)}</bdi>, <bdi>{nxt.by}</bdi>
          </>
        ) : (
          " "
        )}
      </p>
      <div className="show-remote-words">
        <button className="word" onClick={p.onPrev} disabled={index < 0 && !greeting}>
          Back
        </button>
        {cur?.clip && (
          <button className="word" onClick={p.onAgain}>
            Play again
          </button>
        )}
        <button className="word" onClick={() => setGrid(true)} disabled={!slides.length}>
          All photos
        </button>
      </div>
      <Go onClick={p.closing === "end" ? p.onRestart : p.onNext} disabled={!slides.length}>
        {start ? "Start" : p.closing === "end" ? "Watch again" : "Next"}
      </Go>
      <div className="show-remote-settings">
        {p.onOrder ? <OrderChoice order={p.order} onOrder={p.onOrder} /> : <span />}
        <button className="word" role="switch" aria-checked={p.auto} onClick={p.onAuto}>
          {p.auto ? "Stop playing by itself" : "Play by itself"}
        </button>
      </div>
      {grid && (
        <div className="show-grid">
          <button className="show-icon show-grid-close" onClick={() => setGrid(false)} aria-label="Close">
            <CloseIcon />
          </button>
          {slides.map((s, i) => (
            <GridItem
              key={s.id}
              slide={s}
              current={i === index}
              onPick={() => {
                setGrid(false);
                p.onPick(i);
              }}
            />
          ))}
        </div>
      )}
    </div>
  );
}
/** By date or mixed: two words, the one in use plain, the other underlined to pick it. */
function OrderChoice({ order, onOrder }: { order: ShowOrder; onOrder(o: ShowOrder): void }) {
  return (
    <div className="show-order" role="radiogroup" aria-label="Order">
      {(["date", "mixed"] as const).map((o) => (
        <button key={o} role="radio" aria-checked={order === o} className={`show-order-opt${order === o ? " show-on" : ""}`} onClick={() => order !== o && onOrder(o)}>
          {o === "date" ? "By date" : "Mixed"}
        </button>
      ))}
    </div>
  );
}

function Still({ slide }: { slide: ShowSlide }) {
  const src = useThumb(slide);
  return src ? <img src={src} alt="" draggable={false} style={{ aspectRatio: `${slide.w} / ${slide.h}` }} /> : <span className="show-remote-wait" style={{ aspectRatio: `${slide.w} / ${slide.h}` }} />;
}

interface Tile { i: number; x: number; y: number; w: number; h: number }

/** Rows of pictures at their own shapes, as big as they can be with every one on screen. */
function justify(ars: number[], W: number, H: number, gap: number): Tile[] {
  const pack = (target: number, stretch: boolean) => {
    const out: Tile[] = [];
    let y = 0;
    let row: number[] = [];
    let sum = 0;
    const flush = (lastRow: boolean) => {
      if (!row.length) return;
      let h = stretch ? (W - gap * (row.length - 1)) / sum : target;
      if (lastRow) h = Math.min(h, target * 2);
      let x = 0;
      for (const i of row) {
        const w = ars[i]! * h;
        out.push({ i, x, y, w, h });
        x += w + gap;
      }
      y += h + gap;
      row = [];
      sum = 0;
    };
    ars.forEach((a, i) => {
      const now = sum * target + gap * (row.length - 1);
      const more = (sum + a) * target + gap * row.length;
      if (row.length && more > W && (!stretch || Math.abs(more - W) > Math.abs(W - now))) flush(false);
      row.push(i);
      sum += a;
    });
    flush(true);
    return { out, height: y - gap, area: out.reduce((n, t) => n + t.w * t.h, 0) };
  };
  let best = pack(2, false);
  for (const stretch of [true, false])
    for (let k = 1; k <= 160; k++) {
      const r = pack(Math.min(H, 2 * Math.pow(H / 2, k / 160)), stretch);
      if (r.height <= H && r.area > best.area && r.out.every((t) => t.w <= W + 0.5)) best = r;
    }
  if (best.height > H) {
    const f = H / best.height;
    for (const t of best.out) Object.assign(t, { x: t.x * f, y: t.y * f, w: t.w * f, h: t.h * f });
    best.height = H;
  }
  const { out, height } = best;
  const dy = Math.max(0, (H - height) / 2);
  const rows = new Map<number, Tile[]>();
  for (const t of out) rows.set(t.y, [...(rows.get(t.y) ?? []), t]);
  for (const r of rows.values()) {
    const end = r[r.length - 1]!;
    const dx = Math.max(0, (W - (end.x + end.w)) / 2);
    for (const t of r) {
      t.x += dx;
      t.y += dy;
    }
  }
  return out;
}

function Tiles({ slides, reduced, onPick }: { slides: ShowSlide[]; reduced: boolean; onPick(i: number): void }) {
  const ref = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState<{ w: number; h: number }>();
  // Measured before the first paint (a video's frame can't wait for the observer), and again on every resize.
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    setSize({ w: el.clientWidth, h: el.clientHeight });
    const ro = new ResizeObserver(() => setSize((s) => (s && s.w === el.clientWidth && s.h === el.clientHeight ? s : { w: el.clientWidth, h: el.clientHeight })));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const tiles = useMemo(() => (size ? justify(slides.map((s) => s.w / s.h), size.w, size.h, TILE_GAP) : []), [slides, size]);
  // They arrive in show order, quickly at first and closer together towards the end, all inside about a second.
  const count = Math.max(1, slides.length);
  const total = reduced ? 0 : Math.min(1200, 45 * count);
  const delayOf = (i: number) => Math.round(total * (1 - (1 - i / count) ** 1.6));
  return (
    <div ref={ref} className="show-tiles">
      {tiles.map((t) => (
        <TileItem key={slides[t.i]!.id} slide={slides[t.i]!} t={t} delay={delayOf(t.i)} onPick={() => onPick(t.i)} />
      ))}
    </div>
  );
}

function TileItem({ slide, t, delay, onPick }: { slide: ShowSlide; t: Tile; delay: number; onPick(): void }) {
  const src = useThumb(slide);
  return (
    <button className="show-tile" style={{ left: t.x, top: t.y, width: t.w, height: t.h, animationDelay: `${delay}ms` }} onClick={onPick} aria-label={slide.title ?? `Photo by ${slide.by}`}>
      {src && <img src={src} alt="" draggable={false} />}
    </button>
  );
}

function GridItem({ slide, current, onPick }: { slide: ShowSlide; current: boolean; onPick(): void }) {
  const src = useThumb(slide);
  return (
    <button className={`show-grid-item${current ? " show-current" : ""}`} onClick={onPick} aria-label={slide.title ?? `Photo by ${slide.by}`} aria-current={current || undefined}>
      {src && <img src={src} alt="" draggable={false} />}
    </button>
  );
}

export default Show;
