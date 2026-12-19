import type { LiveState, PhotoSize, ShowOrder, ShowPrefs } from "../core/mix";

/**
 * What the slideshow needs, and nothing about spaces: the app hands it slides and a way to load each
 * picture, so the show can be built and tried with sample pictures and no server (src/show/demo.tsx).
 *
 * THE CONTRACT between src/app (which mounts `<Show>` from src/show/index.tsx) and src/show.
 */

export interface ShowSlide {
  /** The photo's id. */
  id: string;
  title?: string;
  /** Where it was taken, as the person wrote it. */
  place?: string;
  lat?: number;
  lon?: number;
  /** ms since the epoch. */
  takenAt?: number;
  /** Display name of whoever added it. */
  by: string;
  /** Who added it, as a stable id (their member id): their splot's shape is cut from it. Left out: from `by`. */
  byId?: string;
  /** Their colour (a CSS colour), for the dot by their name and their places on the map. */
  color?: string;
  /** The picture's size in px, known before it loads. */
  w: number;
  h: number;
  /** An address for `<img src>`. `thumb` is small and fast (a placeholder, a filmstrip); `full` is the picture. For a video: a still from it. */
  load(size: PhotoSize): Promise<string>;
  /** Set when it's a video. `load` gives an address for `<video src>`; it may take a while (the whole file is fetched first). */
  clip?: { secs: number; type: string; load(): Promise<string> };
  /** How its uploader wants it presented (src/core/mix.ts). Every field is optional; the show has a default for each. */
  show?: ShowPrefs;
}

/** Following or leading the show across devices. Left out: the show is on this device only. */
export interface ShowLive {
  /** Tell everyone else where this show is. Call it when this device changes the slide or play state. */
  send(state: LiveState): void;
  /** Where someone else's show went. `by` is their display name. Returns the unsubscribe. */
  subscribe(fn: (state: LiveState & { by: string }) => void): () => void;
  /** A big screen came or went. Given, a device that leads tells a screen that just came where the show is. Returns the unsubscribe. */
  onScreen?(fn: () => void): () => void;
}

export interface ShowProps {
  /** The mix's name, for the title card. */
  title: string;
  /** In show order already: `order`. */
  slides: ShowSlide[];
  /**
   * The order `slides` are in (left out: by date). Mixed: no chapters and no maps before a photo, since a new day
   * or a new place would be nearly every one. A change while the show is on keeps the photo that is on screen.
   */
  order?: ShowOrder;
  /** Given: this device may change the order (whoever may start the show); it offers the choice in its controls and on the remote. */
  onOrder?(order: ShowOrder): void;
  /** Display names of everyone in the mix, for the title card. */
  people: string[];
  /**
   * The same people with their colours, in the same order. Given: the show opens with them (they gather under
   * the title, then each who wrote a greeting steps forward with it), and the closing map shows them.
   * `picture`: an address for `<img src>` of their own picture; left out, their initials on their colour.
   * `hello`: what they wrote for everyone. `count`: how many memories they brought. `id`: a stable id (their
   * member id); `shape`: the seed their splot is cut from (src/core/mix.ts, shapeOf); left out, the id, then their name.
   */
  faces?: { name: string; color: string; picture?(): Promise<string>; hello?: string; count?: number; id?: string; shape?: string }[];
  /** A preview of one person's own photos before the show: no title card fanfare, no closing screens, never `live`. */
  preview?: boolean;
  /**
   * This device IS the big screen (a TV's browser, a laptop on the TV, opened through a watch link): it only
   * shows. No controls and no cursor, ever; type and margins for a room; it follows `live` and never sends.
   */
  bigScreen?: boolean;
  /**
   * This device is the remote for a big screen that is showing the mix. It leads the show (it keeps the
   * time and sends `live`), and instead of the full-screen pictures it shows the controls, what is on the
   * screen now and what comes next. `onWatchHere`: the person would rather watch the show on this device too.
   */
  remote?: boolean;
  onWatchHere?(): void;
  /** When the mix is deleted, for the end card. */
  expiresAt?: number;
  /** Close the show (Escape, the close button, the end card's button). */
  onExit(): void;
  live?: ShowLive;
  /**
   * The show is being made into a video of this size (src/export): it plays by itself from the opening to the end
   * card, once, on the clock it is given (src/show/clock.ts), with no controls, no sound of its own and nothing
   * through `live`. The end card has only the title; `onFilmEnd` is called when it has stood long enough.
   */
  film?: { w: number; h: number };
  onFilmEnd?(): void;
}
