import { useEffect } from "react";

/**
 * While a page of a fixed colour is open (the show and the TV pages stay light whatever the phone's theme), the
 * browser's bars take that colour too, in both schemes: Chrome on Android colours its toolbar (in a tab) and the
 * status bar (installed) from the theme-color meta, so in dark mode a black bar sat over the bright show.
 * (Safari tints from the page's background: src/styles/platform.css sets that for these pages.)
 */
export function useBarColor(color: string, on = true) {
  useEffect(() => {
    if (!on) return;
    const metas = [...document.querySelectorAll<HTMLMetaElement>('meta[name="theme-color"]')];
    const before = metas.map((m) => m.content);
    for (const m of metas) m.content = color;
    return () => metas.forEach((m, i) => (m.content = before[i]!));
  }, [color, on]);
}
