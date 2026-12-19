import { createElement } from "react";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { AudioSample, AudioSampleSource, CanvasSource, canEncodeAudio, Mp4OutputFormat, Output, QUALITY_HIGH, StreamTarget, type StreamTargetChunk } from "mediabunny";
import { Show } from "../show/index";
import { ClockContext, VirtualClock, type Cue } from "../show/clock";
import { loadClip } from "../show/media";
import type { ShowProps } from "../show/types";
import { filmPlan } from "./plan";
import "./film.css";

/**
 * The show made into a video, on this device (docs/video-export.md, step 1). The show itself is mounted inside a
 * `<canvas content="drawable">` at exactly the video's size and played on a virtual clock (src/show/clock.ts), one
 * frame at a time: the clock is moved on, every animation in it is set to that moment, everything the picture
 * needs (a photo, the land of a map, a video's frame) is waited for, then the browser's own drawing of the show is
 * copied into the canvas (`drawElementImage`), encoded with WebCodecs and written into an mp4 with Mediabunny. The
 * sound of the videos whose person switched it on is laid on the same timeline, silence elsewhere.
 *
 * Chromium only (HTML-in-canvas); see `canMakeFilm` (src/export/can.ts). The tab has to stay in front: the browser
 * only draws a page that is on screen, and the video waits while it doesn't.
 */

export interface FilmOptions {
  show: Pick<ShowProps, "title" | "slides" | "people" | "faces" | "order">;
  size: { w: number; h: number };
  /** Where the canvas goes. It is the video's size in CSS px; scale it down with a transform on this element. */
  into: HTMLElement;
  /** Where the mp4 is written, as it is made (a file the person chose, or the browser's own storage). */
  target: WritableStream<StreamTargetChunk>;
  signal?: AbortSignal;
  onProgress?(p: { ms: number; total: number }): void;
  fps?: number;
}

export interface FilmResult {
  /** The video's length, ms; the plan's length, ms. */
  ms: number;
  planned: number;
  frames: number;
  /** Where each video in the show started, as the show played it. */
  cues: Cue[];
  /** Real time it took, ms. */
  took: number;
  audio: "aac" | "opus" | "none";
}

const RATE = 48_000;
const CHANNELS = 2;

const yieldTask = () =>
  new Promise<void>((resolve) => {
    const ch = new MessageChannel();
    ch.port1.onmessage = () => resolve();
    ch.port2.postMessage(0);
  });

type DrawCanvas = HTMLCanvasElement & { requestPaint(): void };
type DrawCtx = CanvasRenderingContext2D & { drawElementImage(el: Element, x: number, y: number): void };

export async function makeFilm(o: FilmOptions): Promise<FilmResult> {
  const fps = o.fps ?? 30;
  const { w, h } = o.size;
  const started = performance.now();
  const plan = filmPlan(o.show);
  const check = () => {
    if (o.signal?.aborted) throw o.signal.reason ?? new DOMException("Stopped", "AbortError");
  };

  // The typeface first: the show measures its words to fit them.
  await Promise.all(["400 1em Cooper", "italic 400 1em Cooper", "600 1em Cooper"].map((f) => document.fonts.load(f).catch(() => undefined)));

  const canvas = document.createElement("canvas") as DrawCanvas;
  canvas.setAttribute("content", "drawable");
  canvas.width = w;
  canvas.height = h;
  canvas.className = "film-canvas";
  // The show inside is only a picture: no one should read it out or tab into it.
  canvas.setAttribute("aria-hidden", "true");
  canvas.inert = true;
  canvas.style.width = `${w}px`;
  canvas.style.height = `${h}px`;
  const host = document.createElement("div");
  host.setAttribute("drawable", "");
  host.className = "film-host";
  host.style.width = `${w}px`;
  host.style.height = `${h}px`;
  canvas.appendChild(host);
  o.into.appendChild(canvas);
  const ctx = canvas.getContext("2d") as DrawCtx;

  const clock = new VirtualClock();
  let ended = false;
  /** Every animation in the show, and the moment (on the clock) it began: it is paused and set by hand. */
  const anims = new Map<Animation, number>();
  const register = (t: number) => {
    for (const a of host.getAnimations({ subtree: true })) {
      if (anims.has(a)) continue;
      a.pause();
      a.currentTime = 0;
      anims.set(a, t);
    }
  };
  const setTimes = (t: number) => {
    for (const [a, s] of anims) {
      if (a.playState === "idle") anims.delete(a);
      else a.currentTime = Math.max(0, t - s);
    }
  };
  const run = (fn: () => void) => {
    flushSync(fn);
    register(clock.now());
  };

  const root = createRoot(host);
  let output: Output | undefined;
  try {
    const props: ShowProps = { ...o.show, film: o.size, onFilmEnd: () => void (ended = true), onExit: () => {} };
    run(() => root.render(createElement(ClockContext.Provider, { value: clock }, createElement(Show, props))));

    output = new Output({ format: new Mp4OutputFormat(), target: new StreamTarget(o.target, { chunked: true, chunkSize: 8 * 2 ** 20 }) });
    const video = new CanvasSource(canvas, { codec: "avc", quality: QUALITY_HIGH, keyFrameInterval: 2 });
    output.addVideoTrack(video, { frameRate: fps });
    const codec = (await canEncodeAudio("aac", { numberOfChannels: CHANNELS, sampleRate: RATE })) ? "aac" : (await canEncodeAudio("opus", { numberOfChannels: CHANNELS, sampleRate: RATE })) ? "opus" : undefined;
    const audio = codec ? new AudioSampleSource({ codec, quality: QUALITY_HIGH }) : undefined;
    if (audio) output.addAudioTrack(audio);
    await output.start();

    // The sound: the videos' chosen parts where their person switched it on, silence between.
    const parts: { start: number; len: number; data: Float32Array[] }[] = [];
    let written = 0;
    let seen = 0;
    const addCues = async () => {
      for (; seen < clock.cues.length; seen++) {
        const c = clock.cues[seen]!;
        if (!audio || !c.slide.show?.sound) continue;
        const data = await clipSound(c);
        if (data) parts.push({ start: Math.round((c.at / 1000) * RATE), len: Math.round((c.to - c.from) * RATE), data });
      }
    };
    const feed = async (sec: number) => {
      if (!audio) return;
      const end = Math.round(sec * RATE);
      while (written < end) {
        const at = parts.find((p) => written >= p.start && written < p.start + p.len);
        const next = parts.filter((p) => p.start > written).sort((a, b) => a.start - b.start)[0];
        let n = Math.min(end - written, RATE);
        if (at) n = Math.min(n, at.start + at.len - written);
        else if (next) n = Math.min(n, next.start - written);
        const buf = new Float32Array(n * CHANNELS);
        if (at)
          for (let ch = 0; ch < CHANNELS; ch++) {
            const src = at.data[Math.min(ch, at.data.length - 1)]!;
            const from = written - at.start;
            buf.set(src.subarray(Math.min(src.length, from), Math.min(src.length, from + n)), ch * n);
          }
        const sample = new AudioSample({ data: buf, format: "f32-planar", numberOfChannels: CHANNELS, sampleRate: RATE, timestamp: written / RATE });
        await audio.add(sample);
        sample.close();
        written += n;
      }
    };

    let k = 0;
    for (; ; k++) {
      check();
      const t = (k * 1000) / fps;
      clock.advance(t, run, setTimes);
      if (ended) break;
      // Wait for what the picture needs, and for the show to have rendered what arrived.
      for (let i = 0; i < 50; i++) {
        await clock.settle();
        await yieldTask();
        await yieldTask();
        if (!clock.pending) break;
      }
      register(t);
      setTimes(t);
      await Promise.all([...host.querySelectorAll("img")].map((img) => (img.complete ? undefined : img.decode().catch(() => undefined))));
      await addCues();
      await new Promise<void>((resolve) => {
        canvas.addEventListener(
          "paint",
          () => {
            ctx.clearRect(0, 0, w, h);
            ctx.drawElementImage(host, 0, 0);
            resolve();
          },
          { once: true },
        );
        canvas.requestPaint();
      });
      await video.add(t / 1000, 1 / fps);
      await feed((k + 1) / fps);
      if (k % 6 === 0) o.onProgress?.({ ms: t, total: plan.total });
    }
    await feed(k / fps);
    check();
    await output.finalize();
    o.onProgress?.({ ms: plan.total, total: plan.total });
    return { ms: (k * 1000) / fps, planned: plan.total, frames: k, cues: clock.cues, took: performance.now() - started, audio: codec ?? "none" };
  } catch (e) {
    await output?.cancel().catch(() => undefined);
    throw e;
  } finally {
    root.unmount();
    canvas.remove();
    anims.clear();
  }
}

/** A video's sound, its chosen part, at the video's rate; nothing when it has none or can't be read. */
async function clipSound(c: Cue): Promise<Float32Array[] | undefined> {
  try {
    const src = await loadClip(c.slide);
    if (!src) return undefined;
    const bytes = await (await fetch(src)).arrayBuffer();
    const buf = await new OfflineAudioContext(CHANNELS, 1, RATE).decodeAudioData(bytes);
    const from = Math.round(c.from * RATE);
    const to = Math.round(c.to * RATE);
    return Array.from({ length: buf.numberOfChannels }, (_, ch) => buf.getChannelData(ch).slice(from, to));
  } catch {
    return undefined;
  }
}
