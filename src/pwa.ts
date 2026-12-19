import { registerSW } from "virtual:pwa-register";

/*
 * The service worker and when a new version may take over (handbook pwa/updates.md). The simplest correct
 * form of opencostsplit/src/platform/pwa.ts and updates.ts: one tab's view, no handover fade.
 *
 * - Look for a new version at launch and every hour while open.
 * - A downloaded version takes over only at a safe moment: a fresh start (within SETTLE_MS of launch, nothing
 *   touched yet), or after AWAY_MS hidden or untouched. A quick switch away and back is not one.
 * - Never while anything on the page has `data-busy` (a form being typed in, an upload, the join screen).
 */

const CHECK_EVERY_MS = 60 * 60_000;
const AWAY_MS = 10 * 60_000;
const SETTLE_MS = 15_000;
const TICK_MS = 5_000;

const busy = () => document.querySelector("[data-busy]") !== null;

let started = false;

/** Register the service worker and keep the app up to date. Call once, at startup. */
export function startPwa() {
  if (started || !("serviceWorker" in navigator)) return;
  started = true;

  let startedAt = Date.now();
  let touched = false;
  let lastSeen = startedAt;
  let hiddenAt: number | undefined = document.visibilityState === "hidden" ? startedAt : undefined;
  let waiting = false;
  let swapping = false;

  const safe = () => {
    if (busy()) return false;
    const now = Date.now();
    if (document.visibilityState === "hidden") return hiddenAt !== undefined && now - hiddenAt >= AWAY_MS;
    if (!touched && now - startedAt < SETTLE_MS) return true;
    return now - lastSeen >= AWAY_MS;
  };

  const consider = () => {
    if (!waiting || swapping || !safe()) return;
    swapping = true;
    // Activates the waiting worker and reloads the page into it.
    void update(true);
  };

  let lastTouch = 0;
  const touch = () => {
    const now = Date.now();
    if (now - lastTouch < 1000) return;
    lastTouch = lastSeen = now;
    touched = true;
  };
  for (const type of ["pointerdown", "keydown", "wheel"]) window.addEventListener(type, touch, { capture: true, passive: true });

  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") {
      hiddenAt = Date.now();
      return;
    }
    const away = hiddenAt !== undefined && Date.now() - hiddenAt >= AWAY_MS;
    hiddenAt = undefined;
    if (away) {
      // Back after a long while: as good as a fresh start. Look again, and take a waiting version now.
      startedAt = lastSeen = Date.now();
      touched = false;
      consider();
      void registration?.update().catch(() => {});
    } else {
      lastSeen = Date.now();
    }
  });
  setInterval(consider, TICK_MS);

  let registration: ServiceWorkerRegistration | undefined;
  const update = registerSW({
    onNeedRefresh() {
      waiting = true;
      consider();
    },
    onRegisteredSW(_url, reg) {
      if (!reg) return;
      registration = reg;
      setInterval(() => navigator.onLine && reg.update().catch(() => {}), CHECK_EVERY_MS);
    },
  });
}

/** Which build this is, for a settings or about screen. */
export const BUILD = { commit: __COMMIT__, builtAt: __BUILT_AT__ };
