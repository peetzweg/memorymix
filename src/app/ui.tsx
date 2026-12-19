import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type ButtonHTMLAttributes, type HTMLAttributes, type ReactNode } from "react";
import { renderSVG } from "uqr";
import type { ApiError } from "spaces-kit/client";
import { AVATAR_COLORS, inkOn, type PhotoSize } from "../core/mix";
import { faceUrl, photoUrl } from "../photos/remote";
import { link } from "./router";
import { Pebble, splotShape, W } from "./splot";

/**
 * Why a link (an invite, a TV's, another device's) wasn't made, in one plain line. Since spaces-kit 1.1.0 a mix
 * refuses links for room (409: one person has 20 that still work, a mix 200), when it's full (403) and when
 * they come too fast (429). No status: the server wasn't reached.
 */
export function linkRefusal(e: unknown) {
  const { status, message = "" } = (e ?? {}) as ApiError;
  if (!status) return "Can't make a link right now. Are you online?";
  if (status === 403) return "Only whoever made the mix can do that.";
  if (status === 429) return "That was a lot of links at once. Try again in a moment.";
  if (status === 409) return /this space has/.test(message) ? "This mix has as many links as it can have. Try again tomorrow." : "You've made too many links. Ask someone else in the mix to make one.";
  if (/space is full/.test(message)) return "This mix is full.";
  return "That didn't work. Try again.";
}

/**
 * A tray: a bottom sheet on a phone, a dialog from 700 px (trimmed from opencostsplit src/ui/tray.tsx). `action`: a
 * word beside Close, in the head, so it is seen the moment the tray opens, however long the tray is.
 */
export function Tray({ title, onClose, children, action }: { title: string; onClose(): void; children: ReactNode; action?: ReactNode }) {
  // Escape closes at once: nothing a key does is animated.
  useEffect(() => {
    const on = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    addEventListener("keydown", on);
    return () => removeEventListener("keydown", on);
  }, [onClose]);
  // A tap on Close or beside the tray plays the way out first (app.css, `.scrim.leaving`): the page under it
  // takes taps at once, and the tray is gone when its animation ends (or after a moment, where none runs).
  const [leaving, setLeaving] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  const trayRef = useRef<HTMLDivElement>(null);
  // Focus goes into the tray as it opens (unless something in it took it, a field with autoFocus), so a screen
  // reader reads it and Tab starts in it; and back to what opened it once it's gone, if that's still there. What
  // opened it is read as it's first drawn, before a field in it may take the focus.
  const [opener] = useState(() => (typeof document !== "undefined" && document.activeElement instanceof HTMLElement && document.activeElement !== document.body ? document.activeElement : undefined));
  useEffect(() => {
    const el = trayRef.current;
    if (el && !el.contains(document.activeElement)) el.focus({ preventScroll: true });
    return () => {
      const now = document.activeElement;
      if (opener?.isConnected && !el?.contains(opener) && (!now || now === document.body || el?.contains(now))) opener.focus({ preventScroll: true });
    };
  }, [opener]);
  const leave = useCallback(() => {
    if (timer.current) return;
    // Closed while it is still coming up (a quick second tap): it goes down from where it is, not from the top.
    // The way out in app.css starts from the tray's resting place, so it would jump up first.
    const el = trayRef.current;
    const rising = el?.getAnimations().find((a) => a.playState === "running" && (a as CSSAnimation).animationName === "sheet-in");
    if (el && rising) {
      const from = getComputedStyle(el).transform;
      rising.cancel();
      el.animate([{ transform: from }, { transform: "translateY(100%)" }], { duration: 220, easing: "cubic-bezier(0.23, 1, 0.32, 1)", fill: "forwards" });
    }
    setLeaving(true);
    timer.current = setTimeout(onClose, 240);
  }, [onClose]);
  return (
    <div className={`scrim${leaving ? " leaving" : ""}`} onClick={leave}>
      <div
        ref={trayRef}
        className="tray"
        role="dialog"
        aria-modal="true"
        aria-label={title}
        tabIndex={-1}
        onClick={(e) => e.stopPropagation()}
        onAnimationEnd={(e) => {
          if (!leaving || e.target !== e.currentTarget) return;
          clearTimeout(timer.current);
          onClose();
        }}
      >
        <div className="tray-head">
          <h2>{title}</h2>
          {action}
          <button className="icon" aria-label="Close" onClick={leave}>
            <CloseIcon />
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}

export function Thumb({ spaceId, photoId, size = "thumb", alt = "" }: { spaceId: string; photoId: string; size?: PhotoSize; alt?: string }) {
  const [src, setSrc] = useState<string>();
  useEffect(() => {
    let live = true;
    photoUrl(spaceId, photoId, size).then((u) => live && setSrc(u), () => undefined);
    return () => {
      live = false;
    };
  }, [spaceId, photoId, size]);
  return src ? <img src={src} alt={alt} loading="lazy" /> : <span className="img-wait" />;
}

export function Qr({ value }: { value: string }) {
  return <img className="qr" alt="The link as a QR code" src={`data:image/svg+xml,${encodeURIComponent(renderSVG(value, { border: 2 }))}`} />;
}

/** A link to pass on: the address, Copy and Share, and a QR. While `url` is still being made, the same box at the same size, waiting. */
export function LinkBox({ url, title }: { url?: string; title: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="stack">
      <input readOnly value={url ?? ""} placeholder="Making a link…" aria-label="The link" onFocus={(e) => e.target.select()} />
      <div className="words">
        <button className="word" disabled={!url} onClick={() =>
            url &&
            void navigator.clipboard?.writeText(url).then(() => {
              setCopied(true);
              setTimeout(() => setCopied(false), 2000);
            })
          }
        >
          {/* Both words take the same place, so "Share" beside it doesn't move. */}
          <span className="swap">
            <span aria-hidden={copied}>Copy link</span>
            <span aria-hidden={!copied}>Copied</span>
          </span>
        </button>
        {"share" in navigator && (
          <button className="word" disabled={!url} onClick={() => url && void navigator.share({ title, url }).catch(() => undefined)}>
            Share
          </button>
        )}
      </div>
      {url ? <Qr value={url} /> : <span className="qr qr-wait" aria-hidden />}
    </div>
  );
}

const DAY = 86_400_000;
export function disappears(expiresAt?: number, now = Date.now()) {
  if (!expiresAt) return "";
  const left = expiresAt - now;
  if (left <= 0) return "Disappears any minute";
  if (left < DAY) {
    const h = Math.max(1, Math.round(left / 3_600_000));
    return `Disappears in ${h} ${h === 1 ? "hour" : "hours"}`;
  }
  const d = Math.round(left / DAY);
  return `Disappears in ${d} ${d === 1 ? "day" : "days"}`;
}

const clipLength = (secs: number) => `${Math.floor(secs / 60)}:${String(Math.round(secs % 60)).padStart(2, "0")}`;

/**
 * A photo or video in a grid; a video carries a small play mark and its length. `picked` (picking several to
 * remove): a box to tick, said as a checkbox, the tick drawn over the picture (`tick`, its maker's splot) so the
 * tile keeps its size.
 */
export function Tile({ spaceId, photo, label, onClick, hold = false, picked, tick }: { spaceId: string; photo: { id: string; clip?: { secs: number } }; label: string; onClick(): void; hold?: boolean; picked?: boolean; tick?: ReactNode }) {
  const picking = picked !== undefined;
  return (
    <button className={`tile${picking ? " picking" : ""}${picked ? " picked" : ""}`} onClick={onClick} aria-label={label} role={picking ? "checkbox" : undefined} aria-checked={picking ? picked : undefined}>
      {/* `hold`: its place only, the picture not fetched or drawn (yet). */}
      {hold ? <span className="img-wait" /> : <Thumb spaceId={spaceId} photoId={photo.id} />}
      {photo.clip && (
        <span className="clip-mark" aria-hidden>
          ▶ {clipLength(photo.clip.secs)}
        </span>
      )}
      {picking && (
        <span className="tick" aria-hidden>
          {picked && tick}
        </span>
      )}
    </button>
  );
}

const graphemes = (s: string) => ("Segmenter" in Intl ? [...new Intl.Segmenter(undefined, { granularity: "grapheme" }).segment(s)].map((g) => g.segment) : [...s]);
/** How long a name is to the eye: graphemes, so an emoji or an accented letter counts as one. */
export const nameLength = (name: string) => graphemes(name.trim()).length;
/** Two initials, counted by grapheme (handbook, "Avatars show two initials"): "Phil Czek" → "PC", "Phil" → "Ph". */
export function initials(name: string) {
  // "Christopher Montgomery III" is CM, not CI; "dana" is Da.
  const all = name.trim().split(/\s+/).filter(Boolean);
  const words = all.length > 1 ? all.filter((w, i) => i === 0 || !SUFFIX.test(w)) : all;
  if (!words.length) return "?";
  const up = (s: string) => s.toLocaleUpperCase();
  if (words.length === 1) {
    const g = graphemes(words[0]!);
    return up(g[0] ?? "") + (g[1] ?? "");
  }
  return up(graphemes(words[0]!)[0] ?? "") + up(graphemes(words[words.length - 1]!)[0] ?? "");
}
const SUFFIX = /^(jr|sr|ii|iii|iv)\.?,?$/i;

/** Where a picture sits in a splot: an address, and optionally the point (0 to 1) that stays in view when it's cut. */
export interface SplotPicture {
  src: string;
  x?: number;
  y?: number;
}

/**
 * The one shape for a person, everywhere a circle would have been: a flat splot in their colour, cut from their
 * member id (src/app/splot.ts), holding what's given (their name, a tick, a number), or their picture cut to their
 * own shape. `size` is its width in px; its height follows the shape (a few percent either way). `face` fetches
 * their picture as the old avatar did: spaceId, memberId and `personOf(...).face`. Text on it is ink on the light
 * colours, white on the others.
 */
export function Splot({
  seed,
  color,
  size,
  face,
  picture,
  className = "",
  children,
  style,
  ...rest
}: { seed: string; color: string; size: number | string; face?: { spaceId: string; memberId: string; at?: number }; picture?: SplotPicture; className?: string; children?: ReactNode } & Omit<HTMLAttributes<HTMLSpanElement>, "color">) {
  const shape = splotShape(seed);
  const clip = useId();
  const [faceSrc, setFaceSrc] = useState<string>();
  const at = face?.at;
  useEffect(() => {
    setFaceSrc(undefined);
    if (!face || !at) return;
    let live = true;
    faceUrl(face.spaceId, face.memberId, at).then((u) => live && setFaceSrc(u), () => undefined);
    return () => {
      live = false;
    };
  }, [face?.spaceId, face?.memberId, at]); // eslint-disable-line react-hooks/exhaustive-deps
  const pic = picture ?? (faceSrc ? { src: faceSrc } : undefined);
  const width = typeof size === "number" ? `${size}px` : size;
  return (
    <span className={`splot ${className}`} style={{ width, aspectRatio: `1 / ${shape.aspect}`, color: inkOn(color), ["--who" as string]: color, ...style }} {...rest}>
      <svg viewBox={`0 0 ${W} ${shape.h}`} aria-hidden focusable="false">
        <path d={shape.d} fill={color} />
        {pic && (
          <>
            <clipPath id={clip}>
              <path d={shape.d} />
            </clipPath>
            <SplotImage key={pic.src} pic={pic} h={shape.h} clip={clip} />
          </>
        )}
      </svg>
      {children !== undefined && !pic && <span className="splot-in">{children}</span>}
    </span>
  );
}

/** A picture filling the splot's box like `object-fit: cover`, around its point, cut to the shape. It fades in. */
function SplotImage({ pic, h, clip }: { pic: SplotPicture; h: number; clip: string }) {
  const aimed = pic.x !== undefined || pic.y !== undefined;
  const [natural, setNatural] = useState<{ w: number; h: number }>();
  useEffect(() => {
    if (!aimed) return;
    const img = new Image();
    img.onload = () => setNatural({ w: img.naturalWidth, h: img.naturalHeight });
    img.src = pic.src;
  }, [pic.src, aimed]);
  if (!aimed) return <image className="splot-pic" href={pic.src} x={0} y={0} width={W} height={h} preserveAspectRatio="xMidYMid slice" clipPath={`url(#${clip})`} />;
  if (!natural) return null;
  const s = Math.max(W / natural.w, h / natural.h);
  const [dw, dh] = [natural.w * s, natural.h * s];
  return <image className="splot-pic" href={pic.src} x={(W - dw) * (pic.x ?? 0.5)} y={(h - dh) * (pic.y ?? 0.5)} width={dw} height={dh} preserveAspectRatio="none" clipPath={`url(#${clip})`} />;
}

/**
 * The one main action of a screen: an ink pebble with a word in it, as wide as the word, its edge cut like a
 * person's splot (src/app/splot.ts, Pebble; docs/mockups/buttons.html, A6 B1 P2 F2). Everything else is a plain
 * underlined word. Keeps the class `primary`, so "the main button" is one selector everywhere. Its size comes from
 * app.css and the word; the drawing follows the box. A word that changes while it's busy ("Join", "Joining…")
 * goes in a `.swap`, so the button keeps the width of the longer one.
 */
export function Go({ seed = "go", className = "", children, ...rest }: { seed?: string; className?: string; children: ReactNode } & ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button className={`primary go ${className}`} {...rest}>
      <GoInk seed={seed} />
      <span className="go-in">{children}</span>
    </button>
  );
}
/** The same, as a link to another page of the app. */
export function GoLink({ seed = "go", href, children }: { seed?: string; href: string; children: ReactNode }) {
  return (
    <a className="primary go" {...link(href)}>
      <GoInk seed={seed} />
      <span className="go-in">{children}</span>
    </a>
  );
}

/**
 * The pebble before its button is measured: drawn at a usual size and stretched to the box, so the first frame is
 * never empty. The rings are drawn in px whatever the stretch.
 */
const GO_W = 136;
const GO_H = 84;
const firstShapes = new Map<string, string>();
function firstShape(seed: string) {
  let d = firstShapes.get(seed);
  if (!d) firstShapes.set(seed, (d = new Pebble(seed, GO_W, GO_H).restD));
  return d;
}

/**
 * The ink, and the keyboard's ring as the same outline twice behind it (app.css: 3 px of white, then 3 px of ink).
 * Cut again whenever the box changes size (a new word, Cooper arriving); it breathes under a resting mouse.
 */
function GoInk({ seed }: { seed: string }) {
  const ref = useRef<SVGSVGElement>(null);
  const art = useRef<GoArt>(undefined);
  useLayoutEffect(() => {
    const a = new GoArt(ref.current!, seed);
    art.current = a;
    return () => a.stop();
  }, [seed]);
  // After every render, before it's painted: a new word is measured, so the button never shows the old size.
  useLayoutEffect(() => art.current?.refit());
  const d = firstShape(seed);
  return (
    <svg ref={ref} viewBox={`0 0 ${GO_W} ${GO_H}`} preserveAspectRatio="none" aria-hidden focusable="false">
      <path className="go-ring-out" d={d} vectorEffect="non-scaling-stroke" />
      <path className="go-ring-gap" d={d} vectorEffect="non-scaling-stroke" />
      <path className="go-ink" d={d} />
    </svg>
  );
}

/** Only with a mouse, and not for someone who has asked for less motion. */
const breathes = () => typeof matchMedia === "function" && matchMedia("(hover: hover) and (pointer: fine)").matches && !matchMedia("(prefers-reduced-motion: reduce)").matches;

/** A spring by response and damping (Apple's terms), stepped in small slices so a slow frame can't upset it. */
class Spring {
  x = 0;
  v = 0;
  to = 0;
  private readonly w: number;
  constructor(response: number, private readonly damping: number) {
    this.w = (2 * Math.PI) / response;
  }
  /** Moves it on by `dt` seconds; says whether it's still moving. */
  step(dt: number) {
    const h = 1 / 240;
    for (let t = 0; t < dt; t += h) {
      const s = Math.min(h, dt - t);
      this.v += (-this.w * this.w * (this.x - this.to) - 2 * this.damping * this.w * this.v) * s;
      this.x += this.v * s;
    }
    return Math.abs(this.x - this.to) > 0.002 || Math.abs(this.v) > 0.002;
  }
}

/**
 * Breathing (B1): while a mouse rests on it, each of the four slow waves that make the shape sways its phase up to
 * 0.9 rad either way and back, at its own pace (one sway every 6 to 11 s, every other one the other way), so the
 * edge breathes round its own shape and never wanders off. The cut's grain stays put. It fades in and out on a
 * spring with no bounce, so leaving half-way glides back from wherever it is.
 */
const SWING = 0.9;
const SPEED = [1.1, -0.85, 0.7, -0.55];
const FADE = 0.45;

/**
 * What draws one button: the pebble cut to its box, the word's box fitted to its lines, and the breathing. Only
 * the paths' `d` is set, every frame of a hover (Safari doesn't animate a CSS `d`), so nothing is laid out again
 * and the word never moves. One frame loop while it breathes or settles, none at rest.
 */
class GoArt {
  private readonly host: HTMLElement;
  private readonly word: HTMLElement | null;
  private readonly paths: SVGPathElement[];
  private readonly sizes: ResizeObserver;
  private pebble?: Pebble;
  private text?: string;
  private live = true;
  private over = false;
  private readonly mix = new Spring(FADE, 1);
  private t = 0;
  private raf = 0;
  private last = 0;
  private readonly shift = [0, 0, 0, 0];
  private push = new Float64Array(0);

  constructor(
    private readonly svg: SVGSVGElement,
    private readonly seed: string,
  ) {
    this.host = svg.parentElement!;
    this.word = this.host.querySelector(":scope > .go-in");
    this.paths = [...svg.querySelectorAll("path")];
    // The box's size, exactly and whatever transform is on the way (a tray rising): cut again when it changes.
    // The first answer comes before the button is first painted.
    this.sizes = new ResizeObserver(([e]) => {
      const b = e?.borderBoxSize?.[0];
      if (b) this.draw(b.inlineSize, b.blockSize);
      else this.draw(this.host.offsetWidth, this.host.offsetHeight);
    });
    this.sizes.observe(this.host);
    document.fonts?.addEventListener("loadingdone", this.fonts);
    void document.fonts?.ready.then(this.fonts);
    this.host.addEventListener("pointerenter", this.enter);
    this.host.addEventListener("pointerleave", this.leave);
    this.refit();
  }

  stop() {
    this.live = false;
    cancelAnimationFrame(this.raf);
    this.sizes.disconnect();
    document.fonts?.removeEventListener("loadingdone", this.fonts);
    this.host.removeEventListener("pointerenter", this.enter);
    this.host.removeEventListener("pointerleave", this.leave);
  }

  /** A new word, or new letters for it: fit its box again. The size observer then cuts the pebble. */
  refit(force = false) {
    const text = this.word?.textContent ?? "";
    if (!this.word || (!force && text === this.text)) return;
    this.text = text;
    fitWord(this.word);
  }

  private fonts = () => this.live && this.refit(true);

  private draw(w: number, h: number) {
    if (!w || !h) return;
    const p = this.pebble;
    if (p && Math.abs(p.w - w) < 0.25 && Math.abs(p.h - h) < 0.25) return;
    this.pebble = new Pebble(this.seed, w, h);
    this.push = new Float64Array(this.pebble.M);
    this.svg.setAttribute("viewBox", `0 0 ${w} ${h}`);
    // While it breathes, the next frame draws it.
    if (!this.raf) this.paint(this.pebble.restD);
  }

  private paint(d: string) {
    for (const p of this.paths) p.setAttribute("d", d);
  }

  private enter = (e: PointerEvent) => {
    if (e.pointerType !== "mouse" || !breathes() || this.host.matches(":disabled")) return;
    this.over = true;
    this.mix.to = 1;
    this.run();
  };

  private leave = (e: PointerEvent) => {
    if (e.pointerType !== "mouse") return;
    this.over = false;
    this.mix.to = 0;
    if (this.raf) return;
    this.settle();
  };

  private run() {
    if (this.raf) return;
    this.last = performance.now();
    this.raf = requestAnimationFrame(this.frame);
  }

  /** At rest: exactly its own shape, and no frame loop. */
  private settle() {
    cancelAnimationFrame(this.raf);
    this.raf = 0;
    this.t = 0;
    this.mix.x = this.mix.v = this.mix.to = 0;
    if (this.pebble) this.paint(this.pebble.restD);
  }

  private frame = (now: number) => {
    const dt = Math.min(0.05, (now - this.last) / 1000);
    this.last = now;
    const p = this.pebble;
    // The setting changed while it breathed (less motion asked for, a mouse put away), or it was made busy.
    if (!p || !breathes()) return this.settle();
    if (this.over && this.host.matches(":disabled")) {
      this.over = false;
      this.mix.to = 0;
    }
    const moving = this.mix.step(dt);
    if (!this.over && !moving) return this.settle();
    const m = Math.max(0, Math.min(1, this.mix.x));
    if (this.over || m > 0.002) this.t += dt;
    else this.t = 0;
    for (let i = 0; i < 4; i++) this.shift[i] = SWING * Math.sin(SPEED[i]! * this.t);
    const drift = p.wave(this.shift);
    for (let i = 0; i < p.M; i++) this.push[i] = p.rest[i]! + (drift[i]! - p.rest[i]!) * m;
    this.paint(p.path(this.push));
    this.raf = requestAnimationFrame(this.frame);
  };
}

/**
 * A word too long for one line is balanced over two (app.css, `.go-in`), but its box stays as wide as the longest
 * line could have been: here it is narrowed to the longest line it has, so the pebble is as wide as its word, not
 * its limit. Text only, a `.swap`'s hidden word included, so the box holds both.
 */
function fitWord(word: HTMLElement) {
  word.style.width = "";
  const wide = word.offsetWidth;
  if (!wide) return;
  let [left, right] = [Infinity, -Infinity];
  const range = document.createRange();
  const texts = document.createTreeWalker(word, NodeFilter.SHOW_TEXT);
  for (let t = texts.nextNode(); t; t = texts.nextNode()) {
    range.selectNodeContents(t);
    for (const r of range.getClientRects()) {
      if (!r.width) continue;
      left = Math.min(left, r.left);
      right = Math.max(right, r.right);
    }
  }
  if (right < left) return;
  // In the word's own px: a press may be scaling it down just now.
  const k = wide / (word.getBoundingClientRect().width || wide);
  const need = Math.ceil((right - left) * k) + 1;
  if (need < wide) word.style.width = `${need}px`;
}

/**
 * The colours a person may change to: only those nobody else has (`freeColors`), each as a small splot in their
 * own shape, the one they have now with a tick in it. With more than eight people there may be none.
 */
export function ColorPick({ seed, colors, value, onChange }: { seed: string; colors: readonly string[]; value: string; onChange(c: string): void }) {
  const list = colors.includes(value) ? colors : [value, ...colors];
  return (
    <div className="colors" role="radiogroup" aria-label="Your colour">
      {list.map((c, i) => (
        <button type="button" key={c} role="radio" aria-checked={c === value} aria-label={COLOR_NAMES[c] ?? c} onClick={() => onChange(c)}>
          <Splot seed={`${seed}:${i}`} color={c} size={48}>
            {c === value ? <Check /> : null}
          </Splot>
        </button>
      ))}
    </div>
  );
}
/** The people colours by name, for a screen reader. */
export const COLOR_NAMES: Record<string, string> = Object.fromEntries(AVATAR_COLORS.map((c, i) => [c, ["Red", "Blue", "Yellow", "Green", "Orange", "Teal", "Plum", "Pink"][i]!]));

/** The interface's own icons, drawn on a 24 px grid with one stroke weight (handbook, "Draw your own interface icons"). */
const svg = { width: 24, height: 24, viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", strokeWidth: 2.5, strokeLinecap: "round", strokeLinejoin: "round", "aria-hidden": true } as const;
export const BackIcon = () => (
  <svg {...svg}>
    <path d="M19 12H5M11 6l-6 6 6 6" />
  </svg>
);
export const CloseIcon = () => (
  <svg {...svg}>
    <path d="M6 6l12 12M18 6 6 18" />
  </svg>
);
export const MoreIcon = () => (
  <svg {...svg} fill="currentColor" stroke="none">
    <circle cx="5" cy="12" r="2.2" />
    <circle cx="12" cy="12" r="2.2" />
    <circle cx="19" cy="12" r="2.2" />
  </svg>
);
export const Check = () => (
  <svg {...svg} strokeWidth={3.2}>
    <path d="M5 12.5l4.5 4.5L19 7.5" />
  </svg>
);
export const PlusIcon = () => (
  <svg {...svg} width={34} height={34} strokeWidth={2.6}>
    <path d="M12 5v14M5 12h14" />
  </svg>
);

const reducedMotion = () => typeof matchMedia === "function" && !matchMedia("(prefers-reduced-motion: no-preference)").matches;
/**
 * What's in it folds up out of the page and out of the document (it isn't drawn at all once folded), and unfolds
 * again; the page under it follows smoothly, not in a jump (app.css, `.fold`). Folded or open when it first
 * appears, it stays so without moving: nothing animates as a page loads. Under reduced motion it just changes.
 */
export function Fold({ open, children }: { open: boolean; children: ReactNode }) {
  const [mounted, setMounted] = useState(open);
  const [on, setOn] = useState(open);
  const first = useRef(true);
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    if (open) {
      setMounted(true);
      if (reducedMotion()) return setOn(true);
      // One frame folded first, so it has somewhere to unfold from.
      let f = requestAnimationFrame(() => (f = requestAnimationFrame(() => setOn(true))));
      return () => cancelAnimationFrame(f);
    }
    setOn(false);
    if (reducedMotion()) return setMounted(false);
    const t = setTimeout(() => setMounted(false), 320);
    return () => clearTimeout(t);
  }, [open]);
  if (!mounted) return null;
  return (
    <div className={`fold${on ? " on" : ""}`} aria-hidden={!open || undefined} inert={!open || undefined}>
      <div className="fold-in">
        <div className="fold-pad">{children}</div>
      </div>
    </div>
  );
}
