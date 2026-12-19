/*
 * The phone's screen as the page can see it (handbook pwa/ios-standalone.md, "Height" and "The keyboard"), after
 * opencostsplit/src/platform/viewport.ts, trimmed: nothing in React needs to know, only CSS.
 *
 * - `html.standalone`: opened from the Home Screen.
 * - `html.keyboard-up`, `--overlay-top`, `--overlay-height`: while the software keyboard is up, the part of the
 *   page that can still be seen. A tray (src/styles/platform.css) sits in exactly that, so its field and its
 *   button stay above the keyboard instead of under it.
 * - `--app-height`: installed on an iPhone and edge to edge, the screen's own height (iOS sometimes reports a
 *   shorter viewport and leaves a strip at the bottom, WebKit bug 301108). Never on Android, where the screen
 *   counts Chrome's bars too.
 */

const root = document.documentElement;
const vv = window.visualViewport;

export const standalone = matchMedia("(display-mode: standalone)").matches || (navigator as Navigator & { standalone?: boolean }).standalone === true;

/** The inset at the top, only there when the page reaches under the status bar. */
const inset = document.createElement("div");
inset.style.cssText = "position:fixed;top:0;left:0;width:0;height:env(safe-area-inset-top,0px);visibility:hidden;pointer-events:none";
root.appendChild(inset);

let up = false;

function fit() {
  // With the keyboard up iOS reports a shorter page; what's behind the tray keeps the height it had.
  if (up) return;
  const portrait = matchMedia("(orientation: portrait)").matches;
  const [short, long] = [Math.min(screen.width, screen.height), Math.max(screen.width, screen.height)];
  const whole = portrait ? long : short;
  // Only with the whole screen (an iPad in split view is narrower) and only edge to edge (under the status bar,
  // or as tall as the screen): with the system's own bar the page starts below it, and the screen's height
  // would push the bottom of the app off the screen.
  const fullWidth = Math.abs(innerWidth - (portrait ? short : long)) <= 2;
  const edgeToEdge = inset.offsetHeight > 0 || innerHeight >= whole - 2;
  const ios = (navigator as Navigator & { standalone?: boolean }).standalone === true;
  if (!standalone || !ios || !fullWidth || !edgeToEdge) return root.style.removeProperty("--app-height");
  root.style.setProperty("--app-height", `${Math.max(innerHeight, whole)}px`);
}

/** A field that brings up the software keyboard has the caret. */
const typing = () => {
  const el = document.activeElement;
  return el instanceof HTMLElement && (el.isContentEditable || el instanceof HTMLTextAreaElement || (el instanceof HTMLInputElement && !["date", "checkbox", "radio", "button", "submit", "range", "file", "color"].includes(el.type)));
};

/** The visible height with no keyboard, and the width it was measured at (a turned phone starts over). */
let clear = vv?.height ?? innerHeight;
let width = innerWidth;
/** The visible height the trays were last laid out in while the keyboard was up (0: it wasn't). */
let shown = 0;

/**
 * The keyboard is up when a field has the caret and the visible area is clearly shorter than it was without one.
 * Not "the page's height minus the visible height": installed, iOS shrinks the page's own height as well and
 * scrolls it, and that sum comes to nothing with the keyboard plainly there. Once up, it's up until the
 * visible area is back.
 */
function keyboard() {
  if (!vv) return;
  const was = up;
  const focused = typing();
  if (innerWidth !== width) [width, clear] = [innerWidth, vv.height];
  else if (!focused && !was) clear = vv.height;
  else clear = Math.max(clear, vv.height);
  up = navigator.maxTouchPoints > 0 && vv.height < clear - 80 && (focused || was);
  root.classList.toggle("keyboard-up", up);
  if (up) {
    // Exactly the part that can be seen: above the keyboard, the bar over it, and Safari's own. iOS may also
    // pan the page to bring the field into view; the top follows that.
    root.style.setProperty("--overlay-top", `${Math.round(vv.offsetTop)}px`);
    root.style.setProperty("--overlay-height", `${Math.round(vv.height)}px`);
  } else {
    root.style.removeProperty("--overlay-top");
    root.style.removeProperty("--overlay-height");
  }
  // When the keyboard arrives, and whenever the room it leaves changes (the suggestions bar comes or goes, the
  // keyboard drops and comes back): the tray's height changed under the field.
  const h = up ? Math.round(vv.height) : 0;
  if (up && h !== shown) reveal();
  shown = h;
  fit();
}

/**
 * Keep the field with the caret in the part of the tray that can be seen, above its pinned button (the tray's
 * scroll-padding, src/styles/platform.css): when the keyboard arrives and the tray gets shorter, and when the
 * caret moves to another field with the keyboard already up. A frame later, once the tray has its new height.
 */
function reveal() {
  const el = document.activeElement;
  if (up && el instanceof HTMLElement && typing() && el.closest(".tray")) requestAnimationFrame(() => el.scrollIntoView({ block: "nearest" }));
}

/** Start following the screen. Call once, at startup. */
export function startViewport() {
  root.classList.toggle("standalone", standalone);
  keyboard();
  fit();
  addEventListener("resize", keyboard);
  vv?.addEventListener("resize", keyboard);
  vv?.addEventListener("scroll", keyboard);
  screen.orientation?.addEventListener("change", keyboard);
  addEventListener("focusin", () => {
    const was = up;
    keyboard();
    if (was) reveal();
  });
  // The field let go: the keyboard is on its way down, and the visible area says so in a moment. If it never
  // does (it has been known to come back a few points short), the keyboard is taken to be gone.
  let gone: ReturnType<typeof setTimeout> | undefined;
  addEventListener("focusout", () => {
    clearTimeout(gone);
    gone = setTimeout(() => {
      if (typing() || !vv) return;
      clear = vv.height;
      keyboard();
    }, 1000);
  });
}

