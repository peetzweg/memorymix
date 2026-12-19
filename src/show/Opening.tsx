import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { inkOn } from "../core/mix";
import { splotShape, W as SW } from "../app/splot";
import { Blob, Cut, loadPicture, nameSize, seedOf, type Face } from "./people";
import { useClock } from "./clock";
import { GATHER_MS, openingLayout, openingTimes, PUSH_EASE, STEP_MS, type OpeningLayout, type Stage } from "./plan";

/**
 * The opening (docs/mockups/round-2.html, R2a and R2c; hello in R3a, R3b and R3e).
 *
 * White, the mix's name fades in, everyone drifts in from off the screen to a place at its edge, big and cut off,
 * then they gather in rows under the name. Then each person who wrote a greeting steps forward: their splot grows
 * out of its place into a big one on the left with the greeting in it, their name and picture on the right, while
 * everything else fades; then back into the row.
 *
 * Every piece is one absolutely placed element that only ever changes its transform and opacity. The arrival is
 * one set of animations made when it mounts (so pausing them and setting their time shows any moment); a step
 * forward or back animates from wherever things are, so any step can interrupt any other.
 */

/** The big splot's box, in design px: everything else is drawn at a size and scaled down to where it is. */
/** One empty list for a preview without people, so its identity holds between renders. */
const NOBODY: Face[] = [];
const BIG = 1180;
const PIC = 390;
const ease = PUSH_EASE;

type Look = { transform?: string; opacity?: number };
/** Move an element to a look, from wherever it is now. */
function to(el: HTMLElement | null, look: Look, ms: number, delay = 0, easing = ease) {
  if (!el) return;
  const cs = getComputedStyle(el);
  const from: Keyframe = { transform: cs.transform === "none" ? "none" : cs.transform, opacity: cs.opacity };
  for (const a of el.getAnimations()) a.cancel();
  const target: Keyframe = { transform: look.transform ?? (from.transform as string), opacity: String(look.opacity ?? from.opacity) };
  el.style.transform = target.transform as string;
  el.style.opacity = target.opacity as string;
  if (ms > 0) el.animate([from, target], { duration: ms, delay, easing, fill: "backwards" });
}
/** A box of `w` x `h` (origin top left) scaled by `s` and centred on (cx, cy). */
const at = (cx: number, cy: number, s: number, w: number, h: number) => `translate(${(cx - (s * w) / 2).toFixed(2)}px, ${(cy - (s * h) / 2).toFixed(2)}px) scale(${s.toFixed(5)})`;

interface Hello {
  /** The big splot: centre and width. */
  blob: { x: number; y: number; size: number };
  pic: { x: number; y: number; size: number };
  greeting: { left: number; width: number; cy: number; height: number };
  right: { left: number; top: number; width: number; height: number };
}
function helloLayout(st: Stage, hasPic: boolean, aspect: number): Hello {
  const { w: W, h: H, u } = st;
  if (st.portrait) {
    const size = BIG * u;
    const bh = size * aspect;
    const blob = { x: W / 2, y: bh / 2 - 150 * u, size };
    const visible = blob.y + bh / 2;
    const below = visible + 60 * u;
    const ps = 300 * u;
    return {
      blob,
      greeting: { left: 110 * u, width: W - 220 * u, cy: visible / 2 + 40 * u, height: visible - 160 * u },
      pic: { x: 64 * u + ps / 2, y: below + ps / 2, size: ps },
      right: hasPic ? { left: 64 * u + ps + 48 * u, top: below, width: W - ps - 176 * u, height: H - below - 64 * u } : { left: 64 * u, top: below, width: W - 128 * u, height: H - below - 64 * u },
    };
  }
  const size = BIG * u;
  const blob = { x: size / 2 - 170 * u, y: H / 2 + 20 * u, size };
  const left = Math.max(1060 * u, W - 820 * u);
  return {
    blob,
    greeting: { left: 120 * u, width: 760 * u, cy: blob.y, height: Math.min(H - 160 * u, size * aspect - 220 * u) },
    pic: { x: left + (380 * u) / 2, y: 80 * u + (380 * u * aspect) / 2, size: 380 * u },
    right: hasPic ? { left: left + 6 * u, top: 500 * u, width: W - left - 64 * u, height: H - 500 * u - 64 * u } : { left: left + 6 * u, top: 64 * u, width: W - left - 64 * u, height: H - 128 * u },
  };
}

/**
 * Whether what is in a box is taller or wider than the box. By its children's boxes, not `scrollHeight`: Cooper's
 * letters reach above and below a tight line, and that would count as overflow. Without children, `maxH` is the limit.
 */
export function overflows(el: HTMLElement, maxH?: number) {
  if (el.scrollWidth > el.clientWidth + 1) return true;
  if (maxH != null) return el.offsetHeight > maxH + 1;
  const kids = [...el.children] as HTMLElement[];
  if (!kids.length) return false;
  const top = Math.min(...kids.map((k) => k.offsetTop));
  const bottom = Math.max(...kids.map((k) => k.offsetTop + k.offsetHeight));
  return bottom - top > el.clientHeight + 1;
}
/** Shrink an element's type (its `--fit`) until it fits its box. */
function fit(el: HTMLElement | null, minK = 0.3, maxH?: number) {
  if (!el) return;
  let k = 1;
  el.style.setProperty("--fit", "1");
  // While fitting, a word may not break: "Christopher" has to get smaller until it fits whole, not be cut into
  // "Christoph / er" in a box that is tall enough. Breaking anywhere is only the last resort, at `minK`.
  const all = [el, ...el.querySelectorAll<HTMLElement>("*")];
  for (const e of all) e.style.overflowWrap = "normal";
  for (let i = 0; i < 24 && overflows(el, maxH) && k > minK; i++) {
    k *= 0.93;
    el.style.setProperty("--fit", k.toFixed(3));
  }
  for (const e of all) e.style.overflowWrap = "";
}

export function Opening({
  title,
  faces,
  greeters,
  sub,
  stage,
  reduced,
  settled,
  people = true,
  safe = 0,
}: {
  title: string;
  faces: Face[];
  /** Who has a greeting, by index into `faces`, in row order. */
  greeters: number[];
  /** Whose greeting is on (an index into `greeters`); undefined: everyone in the row. */
  sub?: number;
  stage: Stage;
  reduced: boolean;
  /** Start in the row (or with `sub` on), without the arrival: coming back, or the screen changed size. */
  settled: boolean;
  /** A preview: the name only. */
  people?: boolean;
  /** Px kept clear at the top and bottom for the device's own controls. */
  safe?: number;
}) {
  const clock = useClock();
  const { w: W, h: H, u } = stage;
  const list = people ? faces : NOBODY;
  const n = list.length;
  const seeds = useMemo(() => list.map(seedOf), [list]);
  const [pics, setPics] = useState<Record<number, string>>({});
  useEffect(() => {
    let live = true;
    list.forEach((f, i) => {
      const p = loadPicture(f)?.then((s) => live && s && setPics((p) => ({ ...p, [i]: s })));
      if (p) clock.hold(p);
    });
    return () => void (live = false);
  }, [list]);
  const hasPic = (i: number) => !!list[i]?.picture;

  const titleRef = useRef<HTMLHeadingElement>(null);
  const blobs = useRef<(HTMLDivElement | null)[]>([]);
  const picEls = useRef<(HTMLDivElement | null)[]>([]);
  const ins = useRef<(HTMLDivElement | null)[]>([]);
  const outs = useRef<(HTMLDivElement | null)[]>([]);
  const greets = useRef<(HTMLParagraphElement | null)[]>([]);
  const rights = useRef<(HTMLDivElement | null)[]>([]);
  const [layout, setLayout] = useState<{ L: OpeningLayout; titleH: number } | null>(null);
  /** What is on screen now: the row, or whose greeting. It follows `sub`, through the row between two people. */
  const shown = useRef<number | undefined | null>(null);

  // Measure the title, then place everyone.
  useLayoutEffect(() => {
    const t = titleRef.current!;
    fit(t, 0.25, H * 0.62);
    const titleH = t.offsetHeight;
    setLayout({ L: openingLayout(n, stage, titleH, seeds, safe), titleH });
  }, [n, stage, seeds, title, safe]);

  const sizes = useMemo(() => {
    if (!layout) return null;
    const { L } = layout;
    return list.map((f, i) => {
      const row = L.row[i]!;
      const aspect = splotShape(seeds[i]!).h / SW;
      const inFs = nameSize(f.name, row.size * 0.74, row.size * 0.19, 3);
      return { aspect, inFs, inW: row.size * 0.74, hello: helloLayout(stage, hasPic(i), aspect) };
    });
  }, [layout, list, seeds, stage]); // eslint-disable-line react-hooks/exhaustive-deps

  /** Every element's look in the row, or with person `k` forward. */
  const looks = (k: number | undefined) => {
    const { L } = layout!;
    const out: { el: HTMLElement | null; look: Look; delay?: number; role: "forward" | "other" | "title" | "hello" }[] = [];
    out.push({ el: titleRef.current, look: { transform: `translateY(${(L.title.y - H / 2).toFixed(2)}px) scale(${L.title.scale})`, opacity: k == null ? 1 : 0 }, role: "title" });
    list.forEach((_, i) => {
      const s = sizes![i]!;
      const r = L.row[i]!;
      const fwd = k === i;
      const pic = hasPic(i);
      const big = BIG * u;
      const hide = k != null && !fwd;
      const role = fwd ? "forward" : "other";
      const blob = fwd ? at(s.hello.blob.x, s.hello.blob.y, s.hello.blob.size / big, big, big * s.aspect) : at(r.x, r.y, (r.size * (pic ? 1.12 : 1)) / big, big, big * s.aspect);
      out.push({ el: blobs.current[i]!, look: { transform: blob, opacity: hide ? 0 : 1 }, role });
      const P = PIC * u;
      const picT = fwd ? at(s.hello.pic.x, s.hello.pic.y, s.hello.pic.size / P, P, P * s.aspect) : at(r.x, r.y, r.size / P, P, P * s.aspect);
      out.push({ el: picEls.current[i]!, look: { transform: picT, opacity: pic && !hide ? 1 : 0 }, role });
      const inEl = ins.current[i];
      const ih = inEl?.offsetHeight ?? 0;
      out.push({ el: inEl, look: { transform: at(r.x, r.y, 1, s.inW, ih), opacity: !pic && k == null ? 1 : 0 }, role });
      out.push({ el: outs.current[i]!, look: { opacity: pic && k == null ? 1 : 0 }, role });
      if (greets.current[i]) {
        out.push({ el: greets.current[i]!, look: { opacity: fwd ? 1 : 0 }, role: "hello" });
        out.push({ el: rights.current[i]!, look: { opacity: fwd ? 1 : 0 }, role: "hello" });
      }
    });
    return out;
  };

  const apply = (k: number | undefined, animate: boolean) => {
    const prev = shown.current;
    shown.current = k;
    // Whoever was forward goes back with the step's own timing.
    const prevEls = new Set<HTMLElement>(prev != null ? ([blobs.current[prev], picEls.current[prev]].filter(Boolean) as HTMLElement[]) : []);
    for (const { el, look, role } of looks(k)) {
      if (!animate || reduced) {
        to(el, look, animate ? 300 : 0, 0, "ease-in-out");
        continue;
      }
      // Forward: the rest fades while the person grows, then the words come. Back: the words go, the person
      // shrinks back, the rest returns (docs/mockups/final.css, h12-*).
      const back = k == null && prev != null;
      if (role === "hello") to(el, look, look.opacity ? 400 : 300, look.opacity ? STEP_MS : 0, "ease-out");
      else if (role === "forward" || (back && el && prevEls.has(el))) to(el, look, STEP_MS, back ? 300 : 0);
      else to(el, look, back ? 800 : 500, back ? 800 : 0, "ease-in-out");
    }
  };

  // The arrival: one timeline from the moment this mounts.
  useLayoutEffect(() => {
    if (!layout || !sizes) return;
    const { L } = layout;
    const target = settled && sub != null ? greeters[sub] : undefined;
    apply(target, false);
    if (settled) return;
    const T = openingTimes(n, reduced);
    const anims: Animation[] = [];
    const title = titleRef.current!;
    if (reduced) {
      for (const { el, look } of looks(undefined)) if (el && look.opacity) anims.push(el.animate([{ opacity: 0 }, { opacity: look.opacity }], { duration: 400, easing: "ease-out", fill: "backwards" }));
      return () => anims.forEach((a) => a.cancel());
    }
    const end = T.gather + GATHER_MS;
    const o = (t: number) => Math.min(1, t / end);
    const rowTitle = `translateY(${(L.title.y - H / 2).toFixed(2)}px) scale(${L.title.scale})`;
    anims.push(
      title.animate(
        [
          { offset: 0, opacity: 0, transform: "none" },
          { offset: o(600), opacity: 1, transform: "none" },
          { offset: o(T.gather), opacity: 1, transform: "none", easing: ease },
          { offset: 1, opacity: 1, transform: rowTitle },
        ],
        { duration: end, fill: "backwards" },
      ),
    );
    const big = BIG * u;
    list.forEach((_, i) => {
      const s = sizes[i]!;
      const r = L.row[i]!;
      const e = L.edge[i]!;
      const far = L.far[i]!;
      const dr = L.drift[i]!;
      const pic = hasPic(i);
      const t0 = T.first + i * T.stagger;
      const bh = big * s.aspect;
      const edgeS = e.size / big;
      anims.push(
        blobs.current[i]!.animate(
          [
            { offset: 0, transform: at(far.x, far.y, edgeS, big, bh) },
            { offset: o(t0), transform: at(far.x, far.y, edgeS, big, bh), easing: "cubic-bezier(0.22, 1, 0.36, 1)" },
            { offset: o(t0 + T.arrive), transform: at(e.x, e.y, edgeS, big, bh), easing: "linear" },
            { offset: o(T.gather), transform: at(dr.x, dr.y, edgeS, big, bh), easing: ease },
            { offset: 1, transform: at(r.x, r.y, (r.size * (pic ? 1.12 : 1)) / big, big, bh) },
          ],
          { duration: end, fill: "backwards" },
        ),
      );
      // The name rides in the part of the splot that is on screen, then into the row (or away, for a picture).
      const inEl = ins.current[i]!;
      const ih = inEl.offsetHeight;
      const edgeFs = Math.max(30 * u, Math.min(e.size * 0.12, nameSize(list[i]!.name, e.size * 0.5, e.size * 0.12, 2)));
      const sIn = edgeFs / s.inFs;
      const nx = e.name.x - e.x;
      const ny = e.name.y - e.y;
      const ox = far.x - e.x;
      const oy = far.y - e.y;
      anims.push(
        inEl.animate(
          [
            { offset: 0, opacity: 1, transform: at(e.name.x + ox, e.name.y + oy, sIn, s.inW, ih) },
            { offset: o(t0), opacity: 1, transform: at(e.name.x + ox, e.name.y + oy, sIn, s.inW, ih), easing: "cubic-bezier(0.22, 1, 0.36, 1)" },
            { offset: o(t0 + T.arrive), opacity: 1, transform: at(e.name.x, e.name.y, sIn, s.inW, ih), easing: "linear" },
            { offset: o(T.gather), opacity: 1, transform: at(dr.x + nx, dr.y + ny, sIn, s.inW, ih), easing: ease },
            ...(pic ? [{ offset: o(T.gather + 500), opacity: 0 }] : []),
            { offset: 1, opacity: pic ? 0 : 1, transform: at(r.x, r.y, 1, s.inW, ih) },
          ],
          { duration: end, fill: "backwards" },
        ),
      );
      if (pic) {
        anims.push(picEls.current[i]!.animate([{ offset: 0, opacity: 0 }, { offset: o(T.gather + 700), opacity: 0 }, { offset: 1, opacity: 1 }], { duration: end, fill: "backwards" }));
        anims.push(outs.current[i]!.animate([{ offset: 0, opacity: 0 }, { offset: o(T.gather + 900), opacity: 0 }, { offset: 1, opacity: 1 }], { duration: end, fill: "backwards" }));
      }
    });
    return () => anims.forEach((a) => a.cancel());
    // Made once per mount and per screen size.
  }, [layout, sizes]); // eslint-disable-line react-hooks/exhaustive-deps

  // Someone steps forward, or back; between two people, through the row.
  useEffect(() => {
    if (!layout || !sizes) return;
    const k = sub != null ? greeters[sub] : undefined;
    if (shown.current === k) return;
    if (shown.current === null) return;
    const prev = shown.current;
    if (prev != null && k != null && !reduced) {
      apply(undefined, true);
      const t = clock.setTimeout(() => apply(k, true), STEP_MS + 400);
      return () => clock.clearTimeout(t);
    }
    apply(k, true);
  }, [sub, layout, sizes]); // eslint-disable-line react-hooks/exhaustive-deps

  const L = layout?.L;
  const big = BIG * u;
  return (
    <div className="show-opening" style={{ ["--fs" as string]: `${250 * u}px` }}>
      <h1 ref={titleRef} className="show-op-title" style={{ left: 64 * u, width: W - 128 * u, opacity: layout ? undefined : 0 }}>
        <bdi>{title}</bdi>
      </h1>
      {L &&
        sizes &&
        list.map((f, i) => {
          const s = sizes[i]!;
          const r = L.row[i]!;
          const ink = inkOn(f.color);
          const hl = s.hello;
          const greeting = f.hello?.trim();
          const len = [...(greeting ?? "")].length;
          return (
            <div key={i} className="show-op-person">
              <div ref={(el) => void (blobs.current[i] = el)} className="show-op-blob" style={{ width: big, height: big * s.aspect }}>
                <Blob seed={seeds[i]!} color={f.color} className={reduced ? "" : "show-sway"} style={{ animationDelay: `${-((i * 1.7) % 5)}s`, animationDuration: `${4.4 + ((i * 0.6) % 1.8)}s` }} />
              </div>
              <div ref={(el) => void (picEls.current[i] = el)} className="show-op-pic" style={{ width: PIC * u, height: PIC * u * s.aspect }}>
                {pics[i] && <Cut seed={seeds[i]!} src={pics[i]!} />}
              </div>
              <div ref={(el) => void (ins.current[i] = el)} className="show-op-in" style={{ width: s.inW, fontSize: s.inFs, color: ink }}>
                <bdi>{f.name}</bdi>
              </div>
              <div
                ref={(el) => void (outs.current[i] = el)}
                className="show-op-out"
                style={{ left: r.x - L.cell / 2, top: r.y + r.size / 2 + 20 * u, width: L.cell, fontSize: nameSize(f.name, L.cell, L.nameSize, 2), opacity: 0 }}
              >
                <bdi>{f.name}</bdi>
              </div>
              {greeting && (
                <>
                  <p
                    ref={(el) => void (greets.current[i] = el)}
                    className="show-op-greeting"
                    style={{
                      left: hl.greeting.left,
                      width: hl.greeting.width,
                      top: hl.greeting.cy - hl.greeting.height / 2,
                      height: hl.greeting.height,
                      color: ink,
                      fontSize: `calc(var(--fit, 1) * ${Math.max(62, Math.min(80, 80 - ((len - 50) / 90) * 18)) * u}px)`,
                      opacity: 0,
                    }}
                  >
                    <span className="show-op-greeting-in">
                      <bdi>{greeting}</bdi>
                    </span>
                  </p>
                  <div
                    ref={(el) => void (rights.current[i] = el)}
                    className={`show-op-right${hasPic(i) ? "" : " show-op-right-mid"}`}
                    style={{ left: hl.right.left, top: hl.right.top, width: hl.right.width, height: hl.right.height, opacity: 0 }}
                  >
                    <h2 className="show-op-name" style={{ fontSize: `calc(var(--fit, 1) * ${240 * u}px)` }}>
                      <bdi>{f.name}</bdi>
                    </h2>
                    {!!f.count && (
                      <p className="show-op-count" style={{ fontSize: 52 * u }}>
                        {f.count === 1 ? "1 photo" : `${f.count} photos`}
                      </p>
                    )}
                  </div>
                </>
              )}
            </div>
          );
        })}
      <FitHello greets={greets} rights={rights} deps={[layout, stage]} />
    </div>
  );
}

/** Fits every greeting and every name on the right to its box, once they are laid out. */
function FitHello({ greets, rights, deps }: { greets: React.RefObject<(HTMLElement | null)[]>; rights: React.RefObject<(HTMLElement | null)[]>; deps: unknown[] }) {
  useLayoutEffect(() => {
    for (const g of greets.current) fit(g, 0.5);
    for (const r of rights.current) fit(r, 0.3);
  }, deps); // eslint-disable-line react-hooks/exhaustive-deps
  return null;
}
