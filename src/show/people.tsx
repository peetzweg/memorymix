import { useEffect, useId, useState, type CSSProperties } from "react";
import { inkOn } from "../core/mix";
import { splotShape, W } from "../app/splot";
import type { ShowProps } from "./types";

/**
 * A person in the show: their own splot (src/app/splot.ts, cut from their id, the same shape as on their phone)
 * in their colour. With a picture, the picture is cut to their shape and laid on their colour turned a little, so
 * an uneven rim of colour shows (docs/mockups/round-2.css, `.face`). Without, their name sits inside.
 */

export type Face = NonNullable<ShowProps["faces"]>[number];
export const seedOf = (f: { id?: string; shape?: string; name: string }) => f.shape ?? f.id ?? `name:${f.name}`;

/** Their picture's address, fetched once per person and decoded before it is shown. */
const pictures = new WeakMap<Face, Promise<string>>();
export function loadPicture(face: Face): Promise<string> | undefined {
  if (!face.picture) return undefined;
  let p = pictures.get(face);
  if (!p) {
    p = face.picture().then(
      (src) =>
        new Promise<string>((resolve) => {
          const img = new Image();
          img.src = src;
          img.decode().then(() => resolve(src), () => resolve(src));
        }),
      () => {
        pictures.delete(face);
        return "";
      },
    );
    pictures.set(face, p);
  }
  return p;
}
export function usePicture(face: Face | undefined): string | undefined {
  const [src, setSrc] = useState<string>();
  useEffect(() => {
    setSrc(undefined);
    if (!face) return;
    let live = true;
    loadPicture(face)?.then((s) => live && s && setSrc(s));
    return () => void (live = false);
  }, [face]);
  return src;
}

/**
 * Cooper SemiBold's letter widths in em, measured in the browser (`measureText` at weight 600). An average per letter
 * is not enough: "Grandma" is a wide capital and an m, 4.12 em where seven average letters are 3.92, and it broke
 * as "Grandm / a" in its splot on the TV.
 */
const EM: Record<string, number> = {
  a: 0.46, b: 0.56, c: 0.48, d: 0.56, e: 0.48, f: 0.37, g: 0.49, h: 0.57, i: 0.31, j: 0.32, k: 0.59, l: 0.31, m: 0.87,
  n: 0.57, o: 0.54, p: 0.56, q: 0.56, r: 0.41, s: 0.42, t: 0.34, u: 0.56, v: 0.5, w: 0.77, x: 0.54, y: 0.47, z: 0.44,
  A: 0.81, B: 0.71, C: 0.74, D: 0.81, E: 0.65, F: 0.63, G: 0.8, H: 0.79, I: 0.38, J: 0.39, K: 0.8, L: 0.62, M: 0.96,
  N: 0.81, O: 0.8, P: 0.66, Q: 0.8, R: 0.76, S: 0.6, T: 0.67, U: 0.81, V: 0.78, W: 1.08, X: 0.79, Y: 0.77, Z: 0.68,
  "0": 0.54, "1": 0.46, "2": 0.54, "3": 0.54, "4": 0.54, "5": 0.5, "6": 0.54, "7": 0.54, "8": 0.54, "9": 0.54,
  " ": 0.23, "-": 0.3, ".": 0.3, ",": 0.3, "'": 0.29, "’": 0.3, "&": 0.81, ß: 0.71,
};
/** How wide a piece of a name is, in em. A letter with an accent counts as its letter; other scripts are a guess. */
export function nameEm(text: string) {
  let w = 0;
  for (const ch of text) {
    const base = ch.normalize("NFD")[0] ?? ch;
    w += EM[ch] ?? EM[base] ?? ((ch.codePointAt(0) ?? 0) >= 0x2e80 ? 1 : ch !== ch.toLowerCase() ? 0.8 : 0.58);
  }
  return w;
}

/** How a name fits in a width: the type size for at most `lines` lines, never above `max`. */
export function nameSize(name: string, width: number, max: number, lines = 2) {
  const words = name.trim().split(/\s+/);
  const longest = Math.max(...words.map(nameEm), 0.5);
  const all = Math.max(nameEm(name.trim()), 0.5);
  // A little air: the fallback face before Cooper arrives is not letter for letter as wide, and lines never fill.
  return Math.min(max, width / (longest * 1.04), (width * lines) / (all * 1.1));
}

/** The colour shape alone, in a box `size` wide (height from the shape). */
export function Blob({ seed, color, className = "", style }: { seed: string; color: string; className?: string; style?: CSSProperties }) {
  const shape = splotShape(seed);
  return (
    <svg className={`show-blob ${className}`} viewBox={`0 0 ${W} ${shape.h.toFixed(2)}`} preserveAspectRatio="none" aria-hidden focusable="false" style={style}>
      <path d={shape.d} fill={color} />
    </svg>
  );
}

/** A picture cut to the person's shape. Small things only: it is an SVG clip. */
export function Cut({ seed, src, className = "", style }: { seed: string; src: string; className?: string; style?: CSSProperties }) {
  const shape = splotShape(seed);
  const id = useId();
  return (
    <svg className={`show-cut ${className}`} viewBox={`0 0 ${W} ${shape.h.toFixed(2)}`} preserveAspectRatio="none" aria-hidden focusable="false" style={style}>
      <clipPath id={id}>
        <path d={shape.d} />
      </clipPath>
      <image href={src} x={0} y={0} width={W} height={shape.h} preserveAspectRatio="xMidYMid slice" clipPath={`url(#${id})`} />
    </svg>
  );
}

/**
 * A person, `size` px wide: their picture on their colour (an uneven rim), or their splot with their name in it.
 * `src` is their picture once it has loaded.
 */
export function Person({ face, size, src, className = "", style, label }: { face: { name: string; color: string; id?: string; shape?: string }; size: number; src?: string; className?: string; style?: CSSProperties; label?: boolean }) {
  const seed = seedOf(face);
  const shape = splotShape(seed);
  const h = (size * shape.h) / W;
  return (
    <span className={`show-person ${className}`} style={{ width: size, height: h, color: inkOn(face.color), ...style }} aria-label={label ? face.name : undefined} aria-hidden={label ? undefined : true}>
      <Blob seed={seed} color={face.color} className={src ? "show-rim" : ""} />
      {src ? (
        <Cut seed={seed} src={src} />
      ) : (
        <span className="show-person-name" style={{ fontSize: nameSize(face.name, size * 0.74, size * 0.22, 3) }}>
          <bdi>{face.name}</bdi>
        </span>
      )}
    </span>
  );
}
