// Copied from Open Cost Split (opencostsplit/site/src/kofi/toast.ts), itself ported from
// opendisplay.app. This is now the third copy (opendisplay.app in React, Open Cost Split, Memory Mix): fix a bug in
// all three, or lift them into the shared package Open Cost Split's site/README.md has in mind.
// This page has no bar (`.bar` below finds nothing), so the pill counts as gone once it is above the screen.
// One change: appendChild, not append, which this repo's types read as Cloudflare's HTMLRewriter Element.append.

/**
 * The Ko-fi nudge's second life (as on opendisplay.app, src/components/SupportToast.tsx there): once the visitor
 * has scrolled past the inline nudge after the hero (above the screen, or tucked under the bar), a small toast
 * slides up from the bottom with the same pill: the nudge itself, copied, so the two always match. It goes away
 * while the inline nudge, the Support section or the footer is on screen, so it never covers the Support button.
 *
 * A tap follows the link at once, on release (the click): that is what lets a press turn into a drag. Only a
 * pointer that moved past the drag threshold (5 px) keeps the click from following it. touch-action: none
 * (styles.css) gives the drag the vertical axis and, like manipulation, means no double-tap-zoom wait.
 *
 * No close button: it can be swiped down and out (touch, mouse or trackpad), or dismissed with Esc while it has
 * focus. That lasts for this page view only, in memory: nothing is stored, so a reload or a new visit shows it
 * again under the same rules.
 *
 * Made here, by the script: not in the page's HTML, so without scripts there's only the nudge. Fixed, so it never
 * moves the layout. Showing and hiding run on CSS transitions (styles.css), which retarget mid-way; the drag
 * writes the transform straight to the element, and a release either springs back or carries on out at the
 * speed it was let go.
 */

const DISMISS_DISTANCE = 44; // px dragged down
const DISMISS_VELOCITY = 0.45; // px per ms, downwards

type Options = {
  /** The inline pill after the hero; the toast carries a copy of it. */
  nudge: HTMLAnchorElement;
  /** While these are on screen, the toast is away. */
  away: (Element | null)[];
  /** The toast's name for screen readers, saying how to hide it. */
  label: string;
  /** Called with the toast's own link, to give it the same presses as the nudge. */
  wire: (link: HTMLAnchorElement) => void;
};

export function mountToast({ nudge, away, label, wire }: Options) {
  const toast = document.createElement("aside");
  toast.className = "support-toast";
  toast.setAttribute("aria-label", label);
  const link = nudge.cloneNode(true) as HTMLAnchorElement;
  link.classList.remove("support-nudge");
  link.classList.add("toast-link");
  link.removeAttribute("data-toast");
  link.draggable = false;
  toast.appendChild(link);
  document.body.appendChild(toast);
  wire(link);

  let wanted = false;
  let gone = false;
  const show = () => {
    const visible = wanted && !gone;
    toast.toggleAttribute("data-visible", visible);
    toast.setAttribute("aria-hidden", String(!visible));
    toast.inert = !visible;
  };

  // Positions, read on scroll (once a frame at most): a jump or a fling past the nudge counts too, which an
  // IntersectionObserver can miss when the nudge never crosses the screen on the way.
  let raf = 0;
  const check = () => {
    raf = 0;
    const vh = innerHeight;
    const bar = document.querySelector(".bar")?.getBoundingClientRect().bottom ?? 0;
    const on = (el: Element | null) => {
      if (!el) return false;
      const r = el.getBoundingClientRect();
      return r.bottom > 0 && r.top < vh;
    };
    // Gone = above the screen or tucked under the bar; not while it's still below the fold on a phone.
    wanted = nudge.getBoundingClientRect().bottom <= bar && !away.some(on);
    show();
  };
  const later = () => {
    if (!raf) raf = requestAnimationFrame(check);
  };
  check();
  addEventListener("scroll", later, { passive: true });
  addEventListener("resize", later, { passive: true });

  const reduced = () => matchMedia("(prefers-reduced-motion: reduce)").matches;
  const set = (transform: string, transition: string, opacity?: string) => {
    toast.style.transition = transition;
    toast.style.transform = transform;
    if (opacity !== undefined) toast.style.opacity = opacity;
  };
  const release = () => {
    toast.style.transition = "";
    toast.style.transform = "";
    toast.style.opacity = "";
  };

  /** Out of the bottom, carrying on at the speed it was let go (or a fade). */
  const dismiss = (from = 0, velocity = 0) => {
    if (reduced()) {
      set(`translateY(${from}px)`, "opacity 200ms ease", "0");
    } else {
      const distance = toast.offsetHeight + 24 + parseFloat(getComputedStyle(toast).bottom) - from;
      const ms = Math.max(140, Math.min(320, distance / Math.max(velocity, 0.6)));
      set(
        `translateY(${from + distance}px)`,
        `transform ${ms}ms cubic-bezier(0.2, 0.6, 0.35, 1), opacity ${ms}ms ease`,
        "0",
      );
    }
    setTimeout(() => {
      gone = true;
      show();
      release();
    }, 330);
  };

  let drag: { id: number; y: number; t: number; dy: number; v: number; moved: boolean } | null = null;
  let dragged = false;
  const visible = () => toast.hasAttribute("data-visible");

  toast.addEventListener("pointerdown", (e) => {
    if (!visible() || (e.pointerType === "mouse" && e.button !== 0)) return;
    drag = { id: e.pointerId, y: e.clientY, t: performance.now(), dy: 0, v: 0, moved: false };
    dragged = false;
  });
  toast.addEventListener("pointermove", (e) => {
    const d = drag;
    if (!d || d.id !== e.pointerId) return;
    const raw = e.clientY - d.y;
    if (!d.moved && Math.abs(raw) < 5) return;
    if (!d.moved) {
      d.moved = true;
      dragged = true;
      toast.setPointerCapture(e.pointerId);
    }
    const now = performance.now();
    // Down follows the pointer; up resists, like a rubber band.
    const dy = raw > 0 ? raw : -Math.min(14, Math.sqrt(-raw) * 2);
    d.v = (dy - d.dy) / Math.max(1, now - d.t);
    d.dy = dy;
    d.t = now;
    set(`translateY(${dy}px)`, "none");
  });
  const up = (e: PointerEvent) => {
    const d = drag;
    drag = null;
    if (!d || d.id !== e.pointerId || !d.moved) return;
    if (d.dy > DISMISS_DISTANCE || d.v > DISMISS_VELOCITY) {
      dismiss(d.dy, Math.max(d.v, 0));
    } else {
      // Back to rest on the spring, then CSS takes over again.
      set("translateY(0)", "transform 420ms var(--spring)");
      setTimeout(release, 440);
    }
  };
  toast.addEventListener("pointerup", up);
  toast.addEventListener("pointercancel", up);
  // A drag never follows the link; a tap does.
  toast.addEventListener(
    "click",
    (e) => {
      if (!dragged) return;
      e.preventDefault();
      e.stopPropagation();
      dragged = false;
    },
    true,
  );
  toast.addEventListener("keydown", (e) => {
    if (e.key !== "Escape" || !visible()) return;
    e.preventDefault();
    dismiss();
  });
}
