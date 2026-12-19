import { createContext, useContext } from "react";
import type { ShowSlide } from "./types";

/**
 * Where the show takes its time from (docs/video-export.md, step 0). The live show runs on the wall clock: timers,
 * `requestAnimationFrame` and `performance.now`, exactly as before. Making a video, the show runs on a virtual clock
 * that the maker moves on one frame at a time, as fast as frames can be drawn: everything that would wait for a timer
 * or a frame waits for the maker instead, so the same show plays the same way at any speed.
 *
 * What the show animates with the Web Animations API (nearly everything) is not driven from here: the maker pauses
 * every animation and sets its time itself (src/export/film.ts). This clock is for what is not an animation: the
 * steps of the show, the moment a photo has the screen, a video's place, the maps' drawing.
 */
export interface Clock {
  /** ms, like `performance.now()`. */
  now(): number;
  setTimeout(fn: () => void, ms: number): number;
  clearTimeout(id: number | undefined): void;
  /** The next frame, like `requestAnimationFrame`; `now` is this clock's. */
  frame(fn: (now: number) => void): number;
  cancelFrame(id: number): void;
  /**
   * Something the next picture depends on is still coming (a photo, the land of a map, a video's frame): the maker
   * waits for it before it draws. The wall clock doesn't wait for anything.
   */
  hold(p: Promise<unknown>): void;
  /** True when a video is being made: no one is watching live, nothing plays in real time. */
  readonly virtual: boolean;
  /** A video in the show has the screen and starts at `at` (this clock's ms), from `from` to `to` (its own seconds). */
  cue?(c: Cue): void;
}
export interface Cue {
  slide: ShowSlide;
  at: number;
  from: number;
  to: number;
}

export const wallClock: Clock = {
  now: () => performance.now(),
  setTimeout: (fn, ms) => window.setTimeout(fn, ms),
  clearTimeout: (id) => window.clearTimeout(id),
  frame: (fn) => requestAnimationFrame(fn),
  cancelFrame: (id) => cancelAnimationFrame(id),
  hold: () => {},
  virtual: false,
};

interface Timer {
  id: number;
  at: number;
  fn: () => void;
}

/**
 * A clock that only moves when it is told to. `advance(to)` runs every timer that falls due on the way, in order, each
 * at its own time (so `now()` inside it is the time it was due), through `run`, which the maker uses to let the show
 * render what the timer changed before the next one runs. Then `frame` callbacks get `to`.
 */
export class VirtualClock implements Clock {
  readonly virtual = true;
  private t = 0;
  private seq = 0;
  private timers: Timer[] = [];
  private frames = new Map<number, (now: number) => void>();
  private holds: Promise<unknown>[] = [];
  readonly cues: Cue[] = [];
  cue = (c: Cue) => void this.cues.push(c);

  now = () => this.t;
  setTimeout = (fn: () => void, ms: number) => {
    const id = ++this.seq;
    this.timers.push({ id, at: this.t + Math.max(0, ms || 0), fn });
    return id;
  };
  clearTimeout = (id: number | undefined) => {
    if (id == null) return;
    this.timers = this.timers.filter((x) => x.id !== id);
  };
  frame = (fn: (now: number) => void) => {
    const id = ++this.seq;
    this.frames.set(id, fn);
    return id;
  };
  cancelFrame = (id: number) => void this.frames.delete(id);
  hold = (p: Promise<unknown>) => {
    this.holds.push(p.catch(() => undefined));
  };

  /** Move to `to`, running due timers (and the frame callbacks at `to`) through `run`, before which `at(t)` is called. */
  advance(to: number, run: (fn: () => void) => void, at: (t: number) => void) {
    for (let guard = 0; guard < 10_000; guard++) {
      let next: Timer | undefined;
      for (const x of this.timers) if (x.at <= to && (!next || x.at < next.at || (x.at === next.at && x.id < next.id))) next = x;
      if (!next) break;
      this.timers = this.timers.filter((x) => x !== next);
      this.t = Math.max(this.t, next.at);
      at(this.t);
      run(next.fn);
    }
    this.t = Math.max(this.t, to);
    at(this.t);
    const due = [...this.frames.values()];
    this.frames.clear();
    run(() => due.forEach((fn) => fn(this.t)));
  }

  /** Something is still held. */
  get pending() {
    return this.holds.length > 0;
  }

  /** Wait for everything held so far (and anything held while waiting). */
  async settle() {
    while (this.holds.length) {
      const h = this.holds;
      this.holds = [];
      await Promise.all(h);
    }
  }
}

export const ClockContext = createContext<Clock>(wallClock);
export const useClock = () => useContext(ClockContext);
