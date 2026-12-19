import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { SpaceView } from "spaces-kit/client";
import { isPresent } from "spaces-kit/protocol";
import type { MixState } from "../core/mix";
import { canMakeFilm } from "../export/can";
import { filmPlan } from "../export/plan";
import { canPickFile, fileTarget, pickVideoFile, storageTarget, type VideoTarget } from "../export/target";
import type { ShowProps } from "../show/types";
import { showFaces, showSlides } from "./showData";
import { Go, Tray } from "./ui";
import "../styles/save.css";
import "../styles/film.css";

/**
 * "Save as a video", next to "Save the photos" once the show has started: the whole show, as it plays by itself,
 * made into an mp4 to keep after the mix is gone (docs/video-export.md). Wide (1920 x 1080) or upright
 * (1080 x 1920). It is made on this computer, in Chrome, while the person watches it being made in the tray; on
 * any other browser the word is still there and the tray says where it works.
 *
 * The maker (src/export/film.ts, with Mediabunny) is only loaded when the person asks for a video.
 */
export function SaveVideo({ view }: { view: SpaceView<MixState> }) {
  const [open, setOpen] = useState(false);
  if (!view.space) return null;
  return (
    <>
      <button className="word" onClick={() => setOpen(true)}>
        Save as a video
      </button>
      {open && createPortal(<VideoTray view={view} onClose={() => setOpen(false)} />, document.body)}
    </>
  );
}

type Shape = "wide" | "upright";
const SIZE: Record<Shape, { w: number; h: number }> = { wide: { w: 1920, h: 1080 }, upright: { w: 1080, h: 1920 } };
/** The preview in the tray: the video as it is being made, this many px across. */
const PREVIEW: Record<Shape, number> = { wide: 320, upright: 150 };

type Stage =
  | { at: "choose" }
  | { at: "making"; ms: number; total: number }
  | { at: "done"; name: string; how: "file" | "download" }
  | { at: "stopped" }
  | { at: "failed"; message: string };

const clock = (ms: number) => {
  const s = Math.max(0, Math.round(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
};
const minutes = (ms: number) => {
  const m = Math.round(ms / 60_000);
  return m < 1 ? "less than a minute" : m === 1 ? "about a minute" : `about ${m} minutes`;
};
/** A name a computer takes for a file. */
const fileName = (title: string, shape: Shape) => `${title.replace(/[\\/:*?"<>|]+/g, " ").trim() || "Memory Mix"}${shape === "upright" ? " (upright)" : ""}.mp4`;

function VideoTray({ view, onClose }: { view: SpaceView<MixState>; onClose(): void }) {
  const space = view.space!;
  const { state, members } = view;
  const can = useMemo(canMakeFilm, []);
  const [shape, setShape] = useState<Shape>("wide");
  const [stage, setStage] = useState<Stage>({ at: "choose" });
  const stop = useRef<AbortController>(undefined);
  const box = useRef<HTMLDivElement>(null);
  // Closing the tray stops it.
  useEffect(() => () => stop.current?.abort(new DOMException("Closed", "AbortError")), []);

  // The show as the mix has it now: its order, everyone in it, their greetings.
  const show = useMemo<Pick<ShowProps, "title" | "slides" | "people" | "faces" | "order">>(
    () => ({
      title: space.title,
      slides: showSlides(space.id, state, members),
      people: members.filter(isPresent).map((m) => m.name),
      faces: showFaces(space.id, state, members, true, space.me),
      order: state.order ?? "date",
    }),
    // Made once, when the tray opens: a video in the making doesn't change under it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );
  const total = useMemo(() => filmPlan(show).total, [show]);
  const sound = show.slides.some((s) => s.clip && s.show?.sound);

  async function make() {
    const name = fileName(space.title, shape);
    let target: VideoTarget;
    try {
      // Straight from the press: the browser asks where, then the video goes into that file as it is made.
      if (canPickFile()) {
        const handle = await pickVideoFile(name);
        if (!handle) return;
        target = await fileTarget(handle);
      } else target = await storageTarget();
    } catch (e) {
      console.error(e);
      return setStage({ at: "failed", message: "The computer didn't let it save there. Try again, somewhere else." });
    }
    const ac = new AbortController();
    stop.current = ac;
    setStage({ at: "making", ms: 0, total });
    // The screen must stay on: the browser only draws a page that is on screen.
    let lock: WakeLockSentinel | undefined;
    navigator.wakeLock?.request("screen").then((l) => (ac.signal.aborted ? void l.release() : (lock = l)), () => undefined);
    try {
      const [{ makeFilm }] = await Promise.all([import("../export/film"), new Promise((r) => requestAnimationFrame(r))]);
      if (!box.current) throw new DOMException("Closed", "AbortError");
      await makeFilm({
        show,
        size: SIZE[shape],
        into: box.current,
        target: target.writable,
        signal: ac.signal,
        onProgress: (p) => setStage((s) => (s.at === "making" ? { at: "making", ms: p.ms, total: p.total } : s)),
      });
      await target.done(name);
      setStage({ at: "done", name: target.chosen ?? name, how: target.chosen ? "file" : "download" });
    } catch (e) {
      await target.discard();
      if (ac.signal.aborted) return setStage({ at: "stopped" });
      console.error(e);
      setStage({ at: "failed", message: "The video couldn't be made. Is there room on the computer? Try again." });
    } finally {
      void lock?.release();
      stop.current = undefined;
    }
  }

  return (
    <Tray title="Save as a video" onClose={onClose}>
      {!can && (
        <div className="stack save">
          <p>
            <b>This works in Chrome on a computer.</b> Open this mix there to make the video.
          </p>
          <p className="aside">It is the whole show, as it plays by itself, to keep after the mix is gone.</p>
          <div className="words center">
            <button className="word" onClick={onClose}>
              Close
            </button>
          </div>
        </div>
      )}

      {can && stage.at === "choose" && (
        <div className="stack save">
          <p>The whole show as it plays by itself, {minutes(total)}{sound ? ", with the videos' sound" : ""}.</p>
          <div className="film-shapes" role="radiogroup" aria-label="Shape">
            {(["wide", "upright"] as const).map((s) => (
              <button key={s} role="radio" aria-checked={shape === s} className={`film-shape${shape === s ? " on" : ""}`} onClick={() => setShape(s)}>
                <span className={`film-frame film-${s}`} aria-hidden />
                <span>{s === "wide" ? "Wide, for a TV" : "Upright, for a phone"}</span>
              </button>
            ))}
          </div>
          <Go seed="go:film" onClick={() => void make()}>
            Make the video
          </Go>
          <p className="aside">Works in Chrome on a computer. Keep this tab open.</p>
        </div>
      )}

      {stage.at === "making" && (
        <div className="stack save" role="status">
          <div className="film-preview" style={{ width: PREVIEW[shape], height: (PREVIEW[shape] * SIZE[shape].h) / SIZE[shape].w }}>
            <div ref={box} style={{ transform: `scale(${PREVIEW[shape] / SIZE[shape].w})` }} />
          </div>
          <div className="save-going">
            <p className="tnum">
              <b>
                Making the video… {clock(stage.ms)} of {clock(stage.total)}
              </b>
            </p>
            <div className="save-bar">
              <span style={{ transform: `scaleX(${stage.total ? Math.min(1, Math.round((stage.ms / stage.total) * 100) / 100) : 0})` }} />
            </div>
          </div>
          <p className="aside">Keep this tab open and in front until it's done.</p>
          <button className="word save-stop" onClick={() => stop.current?.abort(new DOMException("Stopped", "AbortError"))}>
            Stop
          </button>
        </div>
      )}

      {stage.at === "done" && (
        <div className="stack save">
          <p>
            <b>Done.</b> {stage.how === "file" ? `The video is in “${stage.name}”.` : `The video is in your downloads, “${stage.name}”.`}
          </p>
          <Go seed="go:film-done" onClick={onClose}>
            Done
          </Go>
        </div>
      )}

      {stage.at === "stopped" && (
        <div className="stack save">
          <p>
            <b>Stopped.</b> Nothing was saved.
          </p>
          <div className="words center">
            <button className="word" onClick={() => setStage({ at: "choose" })}>
              Start again
            </button>
            <button className="word" onClick={onClose}>
              Close
            </button>
          </div>
        </div>
      )}

      {stage.at === "failed" && (
        <div className="stack save">
          <p className="warn">{stage.message}</p>
          <div className="words center">
            <button className="word" onClick={() => setStage({ at: "choose" })}>
              Try again
            </button>
          </div>
        </div>
      )}
    </Tray>
  );
}
