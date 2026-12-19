/**
 * Whether this browser can make the show into a video (src/export/film.ts): it draws the page into a canvas
 * (HTML-in-canvas, Chromium) and encodes it (WebCodecs). Small, so the app can ask without loading the maker.
 */
export function canMakeFilm(): boolean {
  if (typeof window === "undefined") return false;
  const ctx = (window as { CanvasRenderingContext2D?: { prototype: object } }).CanvasRenderingContext2D;
  const canvas = (window as { HTMLCanvasElement?: { prototype: object } }).HTMLCanvasElement;
  return !!ctx && "drawElementImage" in ctx.prototype && !!canvas && "requestPaint" in canvas.prototype && typeof VideoEncoder === "function" && typeof AudioEncoder === "function";
}
