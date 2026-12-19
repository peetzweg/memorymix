/**
 * THE CONTRACT between the slideshow (src/show), the app (src/app) and the map (src/map).
 * The map is ours and drawn on the device from data shipped with the app: no tiles, no map service,
 * nothing about where a photo was taken is sent anywhere.
 */

export interface LatLon {
  lat: number;
  lon: number;
}

/** A place to mark. `color`: whose it is (their colour); left out, the map's quiet default. */
export interface Dot extends LatLon {
  color?: string;
  /** When it happened, ms since the epoch. Given on the dots: the closing map brings the places in in order of date. */
  at?: number;
}

export interface GlobeProps {
  /** Where the view rests, or travels to. */
  to: LatLon;
  /** Where it starts. Given: it travels from here to `to`. Left out: it starts already at `to`, a little further out, and settles. */
  from?: LatLon;
  /** How long the journey takes, in ms. Default 2200. With reduced motion the globe shows `to` at once. */
  ms?: number;
  /** Other places to mark with a small dot (the mix's other photos), besides the big one at `to`. */
  dots?: Dot[];
  /** Called once, when it has arrived (at once with reduced motion). */
  onArrive?(): void;
  /** Sizing is the parent's: the globe fills its box and keeps itself round. */
  className?: string;
}

/**
 * The closing map: every place of the mix at once, each dot in its person's colour. Flat, not a globe,
 * so nothing is hidden behind the horizon. It frames where the memories happened: a town, a country,
 * or the whole world when they span it. `src/map/WorldMap.tsx`.
 */
export interface WorldMapProps {
  dots: Dot[];
  /**
   * How long the dots take to come in, in ms. Left out: a few seconds, by how many places there are
   * (src/map/stops.ts, popPlan). 0, or reduced motion: the finished picture at once.
   */
  ms?: number;
  /** Called once, when every dot is in and the finished picture stands (at once with reduced motion). */
  onDone?(): void;
  /**
   * The size of a town's name in CSS px (countries' are 1.2 times that), and the least radius of a person's dot:
   * the show's, read from the couch (docs/big-screen.md). Left out: sized by the map's own box.
   */
  namePx?: number;
  dotPx?: number;
  /** Sizing is the parent's: the map fills its box, keeping its shape, centred. */
  className?: string;
}
