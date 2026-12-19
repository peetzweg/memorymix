/**
 * The landing page's one script: Ko-fi's pieces, as on Open Cost Split's page (its site/src/main.ts) and
 * opendisplay.app. Everything it touches is already on the page as plain HTML, so without it nothing is missing:
 * the pill is a plain link to #donate, the Donate button and the footer plain links to Ko-fi. It only adds
 *
 * - the quick trip down to Donate (kofi/goto.ts): from the pill or the toast, the same short length from anywhere,
 *   landing on the section's heading; less motion, one jump;
 * - the toast (kofi/toast.ts): the pill again from the bottom once it has scrolled away, away over Donate, the last
 *   "Start a mix" and the footer; swipe it down or press Escape to hide it for this page view, nothing stored;
 * - Ko-fi's cup waking (kofi/wake.ts): it notices a mouse and leans, boops on hover; on a phone it wakes once as it
 *   scrolls into view. Never for less motion.
 *
 * Loaded async (index.html), so it never holds back the first paint or DOMContentLoaded (when the browser scrolls to
 * a #link). It may arrive before the page is parsed, so it waits for that. It moves nothing in the layout: the toast
 * is fixed, and the cup's parts move by SVG transforms.
 */
import { quickLink } from "./kofi/goto";
import { mountToast } from "./kofi/toast";
import { register as wake } from "./kofi/wake";

if (document.readyState === "loading") await new Promise((r) => document.addEventListener("DOMContentLoaded", r, { once: true }));

if (matchMedia("(prefers-reduced-motion: reduce)").matches) {
  const v = document.querySelector<HTMLVideoElement>(".intro-video");
  if (v) {
    v.removeAttribute("autoplay");
    v.pause();
  }
}

document.querySelectorAll<HTMLAnchorElement>('a[href="#donate"]').forEach(quickLink);
document.querySelectorAll<HTMLElement>(".support-nudge, .support-button").forEach((el) => wake(el));
const nudge = document.querySelector<HTMLAnchorElement>(".support-nudge");
if (nudge) {
  mountToast({
    nudge,
    away: [document.querySelector("#donate"), document.querySelector(".again"), document.querySelector("footer")],
    label: nudge.dataset.toast ?? "",
    wire: (link) => {
      quickLink(link);
      wake(link);
    },
  });
}
