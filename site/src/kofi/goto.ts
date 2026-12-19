// Copied unchanged from Open Cost Split (opencostsplit/site/src/kofi/goto.ts), itself ported from
// opendisplay.app. This is now the third copy (opendisplay.app in React, Open Cost Split, Memory Mix): fix a bug in
// all three, or lift them into the shared package Open Cost Split's site/README.md has in mind.

/**
 * A quick trip to a section, the same length from anywhere on the page (as on opendisplay.app, src/lib/goTo.ts
 * there). A plain #link jumps without a word of where it went; the browser's smooth scroll glides through every
 * section in between, so a tap deep in the page takes ages. Here: an instant jump to half a screen short of the
 * section, then a short ease-out settle onto it. Any wheel, touch, press or key stops it where it is. Less motion:
 * just the jump.
 *
 * The address becomes the section's hash (pushState never scrolls), and focus moves to the section's heading
 * (tabindex="-1" in the markup), so keyboard and screen-reader users land there too.
 */

const SETTLE_MS = 420;
/** Of a screen, at most 480 px. */
const LEAD = 0.5;
const STOPS = ["wheel", "touchstart", "pointerdown", "keydown"] as const;

let stop: (() => void) | null = null;

const easeOut = (t: number) => 1 - Math.pow(1 - t, 3);
const to = (top: number) => window.scrollTo({ top, behavior: "instant" });

/** Takes the visitor to #id; false if there's no such section (then the link does it). */
export function goTo(id: string): boolean {
  const section = document.getElementById(id);
  if (!section) return false;
  stop?.();
  const root = document.documentElement;
  const pad = parseFloat(getComputedStyle(root).scrollPaddingTop) || 0;
  const max = root.scrollHeight - window.innerHeight;
  const dest = Math.round(Math.min(max, Math.max(0, section.getBoundingClientRect().top + window.scrollY - pad)));

  if (location.hash === `#${id}`) history.replaceState(history.state, "", `#${id}`);
  else history.pushState(null, "", `#${id}`);
  const heading = section.querySelector<HTMLElement>("[tabindex='-1']") ?? section;
  heading.focus({ preventScroll: true });

  const from = window.scrollY;
  const lead = Math.min(Math.abs(dest - from), window.innerHeight * LEAD, 480);
  if (matchMedia("(prefers-reduced-motion: reduce)").matches || lead < 2) {
    to(dest);
    return true;
  }
  const start = dest - Math.sign(dest - from) * lead;
  to(start);
  const t0 = performance.now();
  let raf = 0;
  const halt = () => {
    cancelAnimationFrame(raf);
    for (const t of STOPS) window.removeEventListener(t, halt, true);
    if (stop === halt) stop = null;
  };
  const step = (now: number) => {
    const k = Math.min(1, (now - t0) / SETTLE_MS);
    to(start + (dest - start) * easeOut(k));
    if (k < 1) raf = requestAnimationFrame(step);
    else halt();
  };
  for (const t of STOPS) window.addEventListener(t, halt, { capture: true, passive: true });
  stop = halt;
  raf = requestAnimationFrame(step);
  return true;
}

/** A link to #id that takes the quick trip on a plain click; a modifier or middle click is left to the browser. */
export function quickLink(link: HTMLAnchorElement) {
  const id = link.hash.slice(1);
  link.addEventListener("click", (e) => {
    if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    if (goTo(id)) e.preventDefault();
  });
}
