import { useCallback, useEffect, useId, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { AVATAR_COLORS, inkOn } from "../core/mix";
import { splotShape, tileShape, W } from "./splot";
import { PUT_ON_TV } from "../../app.config";
import "../styles/story.css";

/**
 * What you've been invited to, told before you're asked for your name: a few full-screen cards that move on by
 * themselves, the way a story does on Instagram, then the join screen.
 *
 * Each card is one sentence and a picture drawn from the app's own things: people are splots in their colours,
 * photos are hand-cut tiles, the TV is an ink frame. A picture tells its point once and comes to rest; it reads as
 * a still, which is all it is under reduced motion.
 *
 * Time is kept by CSS: the current segment fills with a linear animation, and its end moves the story on. Holding
 * pauses every animation in the story at once (`.paused`), so the picture and the segment always agree.
 */

/** Whether this device has seen the story. Set when it ends or is skipped, so a story cut off by a closed tab plays again. */
const SEEN = "mm:story";
export function storySeen() {
  try {
    return localStorage.getItem(SEEN) === "1";
  } catch {
    return false;
  }
}
export function markStorySeen() {
  try {
    localStorage.setItem(SEEN, "1");
  } catch {
    // Private window: it plays again next time.
  }
}

export interface StoryProps {
  /** Who sent the link, as the invite says; may be missing. */
  inviter?: string;
  /** The mix's name. */
  title: string;
  /** Your colour and the seed of your splot, the same ones the join screen shows. */
  you: { color: string; seed: string };
  /** The story is over: it ended, was skipped, or Escape. */
  onDone(): void;
  /** Remember on this device that it has been seen (not in the demo). */
  remember?: boolean;
}

/** A full stop after the mix's name, unless it ends in its own. */
const stop = (s: string) => (/[.!?…。！？]$/.test(s.trim()) ? "" : ".");

/** How long a card stays: long enough to read slowly and look at the picture. */
const msFor = (words: number) => Math.max(5000, Math.min(7500, 2600 + 330 * words));
const wordCount = (s: string) => s.trim().split(/\s+/).filter(Boolean).length;

/** A tap is shorter than this and moves less than `SLOP`; anything longer is a hold, which only pauses. */
const TAP_MS = 250;
const SLOP = 12;

const reducedQuery = () => typeof matchMedia === "function" && !matchMedia("(prefers-reduced-motion: no-preference)").matches;
function useReduced() {
  const [reduced, setReduced] = useState(reducedQuery);
  useEffect(() => {
    const m = matchMedia("(prefers-reduced-motion: no-preference)");
    const on = () => setReduced(!m.matches);
    m.addEventListener("change", on);
    return () => m.removeEventListener("change", on);
  }, []);
  return reduced;
}
function useHidden() {
  const [hidden, setHidden] = useState(() => typeof document !== "undefined" && document.hidden);
  useEffect(() => {
    const on = () => setHidden(document.hidden);
    document.addEventListener("visibilitychange", on);
    return () => document.removeEventListener("visibilitychange", on);
  }, []);
  return hidden;
}

interface Card {
  key: string;
  /** What a screen reader reads, and what the card says. */
  say: ReactNode;
  words: number;
  /** Height over width of the picture. */
  ar: number;
  pic: ReactNode;
}

export function Story({ inviter, title, you, onDone, remember = true }: StoryProps) {
  const reduced = useReduced();
  const hidden = useHidden();
  const [at, setAt] = useState(0);
  /** Bumped to play a card again from its start (back on the first card). */
  const [run, setRun] = useState(0);
  const [held, setHeld] = useState(false);
  /** The chrome steps aside once a press is clearly a hold, as on Instagram. */
  const [holding, setHolding] = useState(false);
  const name = inviter?.trim() || undefined;

  // The people in the pictures: whoever is in already in the colours they most likely have, then you, then the
  // next to come. The first in a mix (red) most likely sent the link.
  const mine = AVATAR_COLORS.indexOf(you.color as (typeof AVATAR_COLORS)[number]);
  const others = AVATAR_COLORS.filter((_, i) => i !== mine);
  const host = others[0]!;

  const cards: Card[] = [
    {
      key: "invite",
      say: name ? (
        <>
          <b>
            <bdi>{name}</bdi>
          </b>{" "}
          invites you to{" "}
          <b>
            <bdi>{title}</bdi>
          </b>
          {stop(title)}
        </>
      ) : (
        <>
          You're invited to{" "}
          <b>
            <bdi>{title}</bdi>
          </b>
          {stop(title)}
        </>
      ),
      words: wordCount(`${name ?? "You're"} invites you to ${title}`),
      ar: 1,
      pic: <Invite name={name} host={host} you={you} />,
    },
    {
      key: "add",
      say: "Everyone adds their favourite photos and short videos. Up to 12 each.",
      words: 12,
      ar: 1.12,
      pic: <Add you={you} />,
    },
    {
      key: "secret",
      say: "Nobody sees the others' photos until the show.",
      words: 8,
      ar: 0.64,
      pic: <Secret you={you} left={others[0]!} right={others[1]!} />,
    },
    {
      key: "watch",
      // The picture is any screen people watch on. Which TV, only while "Put it on the TV" is on (app.config.ts).
      say: PUT_ON_TV ? "Then you all watch them together on the TV." : "Then you all watch them together.",
      words: PUT_ON_TV ? 9 : 6,
      ar: TV_AR,
      pic: <Tv title={title} people={[others[0]!, you.color, others[1]!, others[2]!]} youSeed={you.seed} mode="gather" />,
    },
    {
      key: "gone",
      say: "Afterwards, it all disappears.",
      words: 4,
      ar: TV_AR,
      pic: <Tv title={title} people={[others[0]!, you.color, others[1]!, others[2]!]} youSeed={you.seed} mode="gone" />,
    },
  ];
  const card = cards[at]!;
  const ms = msFor(card.words);
  const last = cards.length - 1;

  const done = useRef(false);
  const finish = useCallback(() => {
    if (done.current) return;
    done.current = true;
    if (remember) markStorySeen();
    onDone();
  }, [onDone, remember]);
  const next = useCallback(() => {
    if (at >= last) return finish();
    setAt(at + 1);
  }, [at, last, finish]);
  const back = useCallback(() => {
    if (at === 0) setRun((r) => r + 1);
    else setAt(at - 1);
  }, [at]);

  // Keys: right or space on, left back, Escape skips. A focused button keeps its own Space and Enter.
  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const onButton = (e.target as HTMLElement | null)?.closest?.("button");
      if (e.key === "ArrowRight" || (e.key === " " && !onButton)) {
        e.preventDefault();
        next();
      } else if (e.key === "ArrowLeft") {
        e.preventDefault();
        back();
      } else if (e.key === "Escape") {
        e.preventDefault();
        finish();
      }
    };
    addEventListener("keydown", on);
    return () => removeEventListener("keydown", on);
  }, [next, back, finish]);

  // A tap on the left part goes back, anywhere else on; a press held longer only pauses.
  const col = useRef<HTMLDivElement>(null);
  const press = useRef<{ id: number; x: number; y: number; t: number; moved: boolean; timer?: ReturnType<typeof setTimeout> }>(undefined);
  const release = (tap: boolean, x?: number) => {
    const p = press.current;
    if (!p) return;
    clearTimeout(p.timer);
    press.current = undefined;
    setHeld(false);
    setHolding(false);
    if (!tap || p.moved || performance.now() - p.t >= TAP_MS || x === undefined) return;
    const r = col.current?.getBoundingClientRect();
    const left = r ? x < r.left + r.width * 0.3 : x < innerWidth * 0.3;
    if (left) back();
    else next();
  };
  useEffect(() => () => clearTimeout(press.current?.timer), []);

  const paused = held || hidden || reduced;
  return (
    <div
      className={`story${paused ? " paused" : ""}${holding ? " holding" : ""}${reduced ? " still" : ""}`}
      onPointerDown={(e) => {
        if (e.button !== 0 || (e.target as HTMLElement).closest("button")) return;
        e.currentTarget.setPointerCapture?.(e.pointerId);
        press.current = { id: e.pointerId, x: e.clientX, y: e.clientY, t: performance.now(), moved: false, timer: setTimeout(() => setHolding(true), TAP_MS) };
        setHeld(true);
      }}
      onPointerMove={(e) => {
        const p = press.current;
        if (p && p.id === e.pointerId && Math.hypot(e.clientX - p.x, e.clientY - p.y) > SLOP) p.moved = true;
      }}
      onPointerUp={(e) => press.current?.id === e.pointerId && release(true, e.clientX)}
      onPointerCancel={(e) => press.current?.id === e.pointerId && release(false)}
      onLostPointerCapture={(e) => press.current?.id === e.pointerId && release(false)}
      onContextMenu={(e) => e.preventDefault()}
    >
      <div className="story-col" ref={col}>
        <div className="story-top">
          <div className="story-segs" aria-hidden>
            {cards.map((c, i) => (
              <span key={c.key} className={`story-seg${i < at ? " past" : i === at ? " on" : ""}`}>
                <i
                  key={i === at ? `${at}:${run}` : undefined}
                  style={i === at ? ({ ["--ms" as string]: `${ms}ms` } as CSSProperties) : undefined}
                  onAnimationEnd={i === at ? (e) => e.target === e.currentTarget && next() : undefined}
                />
              </span>
            ))}
          </div>
          <div className="story-bar">
            <button type="button" className="word story-skip" onClick={finish}>
              Skip
            </button>
          </div>
        </div>
        <div className="story-card" key={`${card.key}:${run}`}>
          {/* Only this is read: each card's sentence, once, as it comes. */}
          <p className="story-say" aria-live="polite">
            {card.say}
          </p>
          <div className="story-pic" aria-hidden>
            <div className="story-stage" style={{ ["--ar" as string]: card.ar } as CSSProperties}>
              {card.pic}
            </div>
          </div>
        </div>
        <div className="story-foot">
          {/* Nothing moves on by itself under reduced motion, so the card says how to go on. */}
          {reduced ? (
            <button type="button" className="word" onClick={next}>
              {at === last ? "Join" : "Next"}
            </button>
          ) : (
            <button type="button" className="word story-sr" onClick={next}>
              Next
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

// ---- The pictures ----
// Each is laid out on a stage `100cqw` wide (src/styles/story.css): every length is a share of its width.

/** A shape from a seed, filling its box. `tile`: a hand-cut tile instead of a splot. */
function Shape({ seed, color, tile, className = "", style, children }: { seed: string; color: string; tile?: boolean; className?: string; style?: CSSProperties; children?: ReactNode }) {
  const s = tile ? tileShape(seed) : splotShape(seed);
  return (
    <span className={`st-shape ${className}`} style={{ aspectRatio: `1 / ${s.aspect}`, color: inkOn(color), ...style }}>
      <svg viewBox={`0 0 ${W} ${s.h}`} preserveAspectRatio="none" focusable="false">
        <path d={s.d} fill={color} />
      </svg>
      {children !== undefined && <span className="st-in">{children}</span>}
    </span>
  );
}

/** A name's size in a splot `w` wide, in the stage's units: whole words when it can, broken anywhere when it can't. */
function nameFit(name: string, w: number, max: number) {
  const letters = [...name].length;
  const longest = Math.max(...name.split(/\s+/).map((x) => [...x].length), 1);
  const whole = w / (longest * 0.58);
  const broken = (w * 4) / (letters * 0.62);
  return Math.min(max, Math.max(whole, broken));
}

const pos = (left: number, top: number, width: number, extra?: CSSProperties): CSSProperties => ({ left: `${left}cqw`, top: `${top}cqw`, width: `${width}cqw`, ...extra });

/** 1. Who invited you: their splot, and yours coming to join it. */
function Invite({ name, host, you }: { name?: string; host: string; you: StoryProps["you"] }) {
  const big = 64;
  return (
    <>
      <Shape seed={`story:host:${name ?? ""}`} color={host} className="st-host" style={pos(4, 6, big)}>
        {name && (
          <bdi className="st-name" style={{ fontSize: `${nameFit(name, big * 0.72, 15).toFixed(2)}cqw` }}>
            {name}
          </bdi>
        )}
      </Shape>
      <Shape seed={you.seed} color={you.color} className="st-you-in" style={pos(62, 60, 34)}>
        <span className="st-name" style={{ fontSize: "8.5cqw" }}>
          You
        </span>
      </Shape>
    </>
  );
}

/** Twelve places, three rows of four, as on your own mix screen. */
const COLS = 4;
const TILE = 21;
const GAP = (100 - 8 - COLS * TILE) / (COLS - 1);
const FILLED = 5;

/** 2. You add a few: tiles fly from your splot into your twelve places. Your splot lies over them, so each comes out from behind it. */
function Add({ you }: { you: StoryProps["you"] }) {
  const top = 40;
  const from = { x: 50, y: 15 };
  return (
    <>
      <Shape seed={you.seed} color={you.color} style={pos(34, 0, 32, { zIndex: 1 })}>
        <span className="st-name" style={{ fontSize: "8cqw" }}>
          You
        </span>
      </Shape>
      {Array.from({ length: 12 }, (_, i) => {
        const x = 4 + (i % COLS) * (TILE + GAP);
        const y = top + Math.floor(i / COLS) * (TILE + GAP);
        const filled = i < FILLED;
        const vars = { ["--dx" as string]: `${(from.x - (x + TILE / 2)).toFixed(2)}cqw`, ["--dy" as string]: `${(from.y - (y + TILE / 2)).toFixed(2)}cqw`, animationDelay: `${700 + i * 420}ms` };
        return (
          <span key={i} className="st-place" style={pos(x, y, TILE)}>
            <Shape seed={`story:place:${i}`} color="var(--st-empty)" tile />
            {filled && <Shape seed={`story:photo:${i}`} color={you.color} tile className="st-drop" style={vars} />}
          </span>
        );
      })}
    </>
  );
}

/** 3. Three people with their photos: yours stay face up; the others' turn face down. */
function Secret({ you, left, right }: { you: StoryProps["you"]; left: string; right: string }) {
  const people = [
    { color: left, seed: "story:a", mine: false },
    { color: you.color, seed: you.seed, mine: true },
    { color: right, seed: "story:b", mine: false },
  ];
  const size = 27;
  const t = 13;
  const g = 2;
  return (
    <>
      {people.map((p, k) => {
        const cx = 17 + k * 33;
        return (
          <span key={k}>
            <Shape seed={p.seed} color={p.color} style={pos(cx - size / 2, 2, size)}>
              {p.mine ? (
                <span className="st-name" style={{ fontSize: "6.4cqw" }}>
                  You
                </span>
              ) : undefined}
            </Shape>
            {Array.from({ length: 4 }, (_, i) => {
              const x = cx - t - g / 2 + (i % 2) * (t + g);
              const y = 35 + Math.floor(i / 2) * (t + g);
              return (
                <span key={i} className={`st-card${p.mine ? "" : " st-flip"}`} style={pos(x, y, t, { animationDelay: `${1100 + (k === 2 ? 4 : 0) * 80 + i * 80}ms` })}>
                  <Shape seed={`story:back:${k}:${i}`} color="var(--st-back)" tile />
                  <Shape seed={`story:face:${k}:${i}`} color={p.color} tile className="st-face" style={{ animationDelay: `${1100 + (k === 2 ? 4 : 0) * 80 + i * 80}ms` }} />
                </span>
              );
            })}
          </span>
        );
      })}
    </>
  );
}

/** The TV: a 16:9 ink frame on a small foot. */
const TV_H = 56.25;
/** The ink around the screen, in the stage's units. */
const BEZEL = 2.6;
const TV_AR = 0.64;
/** Where the people stand on the TV, as shares of the stage: centre x, centre y, width. */
const ROW = [
  { x: 23, y: 35, s: 16 },
  { x: 41, y: 36, s: 16 },
  { x: 59, y: 35, s: 16 },
  { x: 77, y: 36, s: 16 },
];
/** Where each comes in from: off the screen's edges, as in the show's opening. */
const FAR = [
  { x: -14, y: 52 },
  { x: 30, y: 74 },
  { x: 82, y: -14 },
  { x: 112, y: 40 },
];

/** 4 and 5. Everyone gathers under the mix's name on the TV, as the show opens; then it empties. */
function Tv({ title, people, youSeed, mode }: { title: string; people: string[]; youSeed: string; mode: "gather" | "gone" }) {
  const frame = tileShape("story:tv");
  const foot = tileShape("story:tv:foot");
  const mask = useId();
  return (
    <>
      <span className="st-tv" style={pos(0, 0, 100, { height: `${TV_H}cqw` })}>
        <span className={`st-screen st-${mode}`}>
          <span className="st-tv-title">
            <bdi>{title}</bdi>
          </span>
          {people.map((c, i) => {
            const r = ROW[i]!;
            const f = FAR[i]!;
            // The screen's box is the hole in the bezel: inset by BEZEL on every side.
            const sw = 100 - 2 * BEZEL;
            const sh = TV_H - 2 * BEZEL;
            const style: CSSProperties = {
              left: `${((r.x - r.s / 2 - BEZEL) / sw) * 100}%`,
              top: `${((r.y - r.s / 2 - BEZEL) / sh) * 100}%`,
              width: `${(r.s / sw) * 100}%`,
              ["--fx" as string]: `${(((f.x - r.x) / r.s) * 100).toFixed(1)}%`,
              ["--fy" as string]: `${(((f.y - r.y) / r.s) * 100).toFixed(1)}%`,
              animationDelay: mode === "gather" ? `${300 + i * 160}ms` : `${900 + i * 140}ms`,
            };
            return (
              <span key={i} className="st-tv-person" style={style}>
                <Shape seed={i === 1 ? youSeed : `story:tv:${i}`} color={c} className="st-sway" style={{ animationDelay: `${-i * 1.3}s`, animationDuration: `${4.4 + i * 0.5}s` }} />
              </span>
            );
          })}
        </span>
        {/* The frame lies over the screen, so whoever drifts in comes from behind it. */}
        <svg viewBox={`0 0 100 ${TV_H}`} className="st-tv-frame" focusable="false">
          <mask id={mask} maskUnits="userSpaceOnUse" x="-1" y="-1" width="102" height={TV_H + 2}>
            <path d={frame.d} fill="#fff" transform={`scale(1 ${(TV_H / frame.h).toFixed(4)})`} />
            <path d={frame.d} fill="#000" transform={`translate(${BEZEL} ${BEZEL}) scale(${((100 - 2 * BEZEL) / 100).toFixed(4)} ${((TV_H - 2 * BEZEL) / frame.h).toFixed(4)})`} />
          </mask>
          <rect x="-1" y="-1" width="102" height={TV_H + 2} mask={`url(#${mask})`} />
        </svg>
      </span>
      <svg viewBox={`0 0 ${W} ${foot.h}`} preserveAspectRatio="none" className="st-tv-foot" style={pos(39, TV_H + 1.6, 22, { height: "2.6cqw" })} focusable="false">
        <path d={foot.d} />
      </svg>
    </>
  );
}
