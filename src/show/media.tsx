import { useEffect, useRef, useState, type CSSProperties } from "react";
import type { PhotoSize } from "../core/mix";
import type { ShowSlide } from "./types";
import { useClock } from "./clock";

/** One load per slide and size, shared by every layer that asks, decoded before it resolves. */
const cache = new WeakMap<ShowSlide, Partial<Record<PhotoSize, Promise<string>>>>();
export function load(slide: ShowSlide, size: PhotoSize): Promise<string> {
  let c = cache.get(slide);
  if (!c) cache.set(slide, (c = {}));
  if (!c[size]) {
    const entry = c;
    c[size] = slide.load(size).then(
      (src) =>
        new Promise<string>((resolve) => {
          const img = new Image();
          img.src = src;
          img.decode().then(() => resolve(src), () => resolve(src));
        }),
      // Offline, or the mix just ended: no picture, and the next ask tries again.
      () => {
        delete entry[size];
        return "";
      },
    );
  }
  return c[size]!;
}

/** The video's address, one fetch per slide, started a slide ahead. */
const clipCache = new WeakMap<ShowSlide, Promise<string>>();
export function loadClip(slide: ShowSlide): Promise<string> | undefined {
  if (!slide.clip) return undefined;
  let c = clipCache.get(slide);
  if (!c)
    clipCache.set(
      slide,
      (c = slide.clip.load().catch(() => {
        // The still stays on screen; the next ask tries again.
        clipCache.delete(slide);
        return "";
      })),
    );
  return c;
}

/** The picture: the small one while the full one comes (it usually is ready: the show loads two ahead). */
export function useSrc(slide: ShowSlide) {
  const clock = useClock();
  const [src, setSrc] = useState<{ thumb?: string; full?: string }>({});
  useEffect(() => {
    let live = true;
    setSrc({});
    // A video waits for the full picture (it never shows the small one in the meantime).
    const full = load(slide, "full").then((full) => live && full && setSrc((s) => ({ ...s, full })));
    if (clock.virtual) clock.hold(full);
    else load(slide, "thumb").then((thumb) => live && thumb && setSrc((s) => (s.full ? s : { ...s, thumb })));
    return () => void (live = false);
  }, [slide, clock]);
  return src;
}

export function useThumb(slide: ShowSlide) {
  const clock = useClock();
  const [src, setSrc] = useState<string>();
  useEffect(() => {
    let live = true;
    setSrc(undefined);
    clock.hold(load(slide, "thumb").then((s) => live && s && setSrc(s)));
    return () => void (live = false);
  }, [slide, clock]);
  return src;
}

export interface VideoCtl {
  /** This slide is the one on screen and its photo has the screen: it plays, once. */
  active: boolean;
  /** Raised by one to play it again from the start (it never loops by itself). */
  round: number;
  /** Sound wanted on this device right now. */
  sound: boolean;
  onEnd(): void;
  /** The browser refused to start it with sound; it plays silent. */
  onBlocked(): void;
}

export function Clip({ slide, ctl, style }: { slide: ShowSlide; ctl: VideoCtl; style?: CSSProperties }) {
  const clock = useClock();
  if (clock.virtual) return <FilmClip slide={slide} ctl={ctl} style={style} />;
  return <LiveClip slide={slide} ctl={ctl} style={style} />;
}

function LiveClip({ slide, ctl, style }: { slide: ShowSlide; ctl: VideoCtl; style?: CSSProperties }) {
  const [src, setSrc] = useState<string>();
  const [ready, setReady] = useState(false);
  const ref = useRef<HTMLVideoElement>(null);
  const ctlRef = useRef(ctl);
  ctlRef.current = ctl;
  const from = slide.show?.from ?? 0;
  const to = slide.show?.to ?? slide.clip!.secs;
  /** It reached its end in this round: it stays on its last picture until it is played again. */
  const done = useRef(false);
  const end = (v: HTMLVideoElement) => {
    v.pause();
    if (done.current) return;
    done.current = true;
    ctlRef.current.onEnd();
  };
  useEffect(() => {
    if (!ctl.active) return;
    let live = true;
    loadClip(slide)?.then((s) => live && s && setSrc(s));
    return () => void (live = false);
  }, [slide, ctl.active]);
  // Play once it has the screen, with or without sound; stepping away stops it at once. A new round starts it over.
  const playedRound = useRef(ctl.round);
  useEffect(() => {
    const v = ref.current;
    if (!v || !ready) return;
    if (!ctl.active) {
      v.pause();
      v.muted = true;
      return;
    }
    v.muted = !ctl.sound;
    if (ctl.round !== playedRound.current) {
      playedRound.current = ctl.round;
      done.current = false;
      v.currentTime = from;
    }
    if (done.current) return;
    v.play().catch(() => {
      if (!v.muted) {
        v.muted = true;
        ctlRef.current.onBlocked();
        void v.play().catch(() => {});
      }
    });
  }, [ready, ctl.active, ctl.sound, ctl.round, from]);
  useEffect(() => () => ref.current?.pause(), []);
  return src ? (
    <video
      ref={ref}
      className={`show-media show-video${ready && ctl.active ? " show-ready" : ""}`}
      src={src}
      style={style}
      playsInline
      muted
      preload="auto"
      onLoadedMetadata={(e) => {
        e.currentTarget.currentTime = from;
      }}
      onCanPlay={() => setReady(true)}
      onTimeUpdate={(e) => {
        if (e.currentTarget.currentTime >= to - 0.05) end(e.currentTarget);
      }}
      onEnded={(e) => end(e.currentTarget)}
    />
  ) : null;
}

/**
 * A video in a video being made: it never plays. From the moment it has the screen, every frame of the clock sets
 * it to its place in its chosen part and waits for that picture; at the end of the part it stays on the last
 * picture and says so, as a playing one does. Its sound is not played here: the maker adds it (src/export/film.ts),
 * told where through the clock's `cue`.
 */
function FilmClip({ slide, ctl, style }: { slide: ShowSlide; ctl: VideoCtl; style?: CSSProperties }) {
  const clock = useClock();
  const [src, setSrc] = useState<string>();
  const [ready, setReady] = useState(false);
  const ref = useRef<HTMLVideoElement>(null);
  const ctlRef = useRef(ctl);
  ctlRef.current = ctl;
  const from = slide.show?.from ?? 0;
  const to = slide.show?.to ?? slide.clip!.secs;
  const readyRef = useRef<() => void>(() => {});
  useEffect(() => {
    if (!ctl.active) return;
    let live = true;
    const p = loadClip(slide)?.then((s) => {
      if (!live || !s) return;
      setSrc(s);
      // Wait for the first picture too.
      return new Promise<void>((resolve) => {
        readyRef.current = resolve;
        setTimeout(resolve, 20_000);
      });
    });
    if (p) clock.hold(p);
    return () => void (live = false);
  }, [slide, ctl.active, clock]);
  useEffect(() => {
    if (!ctl.active) return;
    const since = clock.now();
    const length = Math.max(0.5, to - from) * 1000;
    clock.cue?.({ slide, at: since, from, to: from + length / 1000 });
    let ended = false;
    let id = 0;
    const step = (now: number) => {
      const v = ref.current;
      const t = now - since;
      if (v && v.readyState >= 1) {
        const want = from + Math.min(t, length - 1) / 1000;
        if (Math.abs(v.currentTime - want) > 0.001) {
          clock.hold(new Promise<void>((resolve) => {
            const done = () => resolve();
            v.addEventListener("seeked", done, { once: true });
            setTimeout(done, 5000);
            v.currentTime = want;
          }));
        }
      }
      if (t >= length && !ended) {
        ended = true;
        ctlRef.current.onEnd();
      }
      id = clock.frame(step);
    };
    id = clock.frame(step);
    return () => clock.cancelFrame(id);
  }, [ctl.active, clock, from, to, slide]);
  return src ? (
    <video
      ref={ref}
      className={`show-media show-video${ready && ctl.active ? " show-ready" : ""}`}
      src={src}
      style={style}
      playsInline
      muted
      preload="auto"
      onLoadedMetadata={(e) => {
        e.currentTarget.currentTime = from;
      }}
      onLoadedData={() => {
        setReady(true);
        readyRef.current();
      }}
      onError={() => readyRef.current()}
    />
  ) : null;
}
