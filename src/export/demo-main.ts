import { fixtureShow } from "../show/demo";
import { mixedOrder } from "../core/mix";
import { DATA_SETS, type DataSet } from "../show/fixtures";
import { storageTarget } from "./target";
import { filmPlan } from "./plan";

/**
 * Development: the demo show (src/show/demo.tsx) made into a video, with no server. `?up` for upright,
 * `?data=one` for another data set, `?order=mixed`. Writes into the browser's storage and downloads it.
 * Scripts drive it through `window.__film` (scripts/film.ts).
 */
const QS = new URLSearchParams(location.search);
const data = (DATA_SETS.find((d) => d.id === QS.get("data"))?.id ?? "demo") as DataSet;
const base = fixtureShow(data);
// `?long=4`: the demo's photos four times over, for a long video (a ten-minute show).
const times = Math.max(1, Number(QS.get("long") ?? 1));
const set = {
  ...base,
  slides: Array.from({ length: times }, (_, k) => base.slides.map((s) => ({ ...s, id: `${s.id}-${k}`, takenAt: s.takenAt != null ? s.takenAt + k * 86_400_000 * 90 : undefined }))).flat(),
  faces: base.faces.map((f) => ({ ...f, count: (f.count ?? 0) * times })),
};
/** A script can hand over a real video for every video in the show (`__film.useClip`): one with a known picture and sound. */
let clip: { url: string; secs: number } | undefined;
for (const s of set.slides) if (s.clip) s.clip = { ...s.clip, load: () => (clip ? Promise.resolve(clip.url) : base.slides.find((b) => s.id.startsWith(b.id + "-"))!.clip!.load()) };
const order = QS.get("order") === "mixed" ? "mixed" : "date";
const slides = order === "mixed" ? mixedOrder(set.slides.map((s) => ({ id: s.id, by: s.byId ?? s.by, s })), `demo-${data}`).map((x) => x.s) : set.slides;
const show = { title: set.title, slides, people: set.people, faces: set.faces, order } as const;
const size = QS.has("up") ? { w: 1080, h: 1920 } : { w: 1920, h: 1080 };
const root = document.getElementById("root")!;
const box = document.createElement("div");
box.style.cssText = `width:${size.w * 0.25}px;height:${size.h * 0.25}px;overflow:hidden`;
const scale = document.createElement("div");
scale.style.cssText = "transform:scale(0.25);transform-origin:0 0";
box.appendChild(scale);
const out = document.createElement("pre");
out.id = "out";
root.appendChild(box);
root.appendChild(out);
const log = (s: string) => (out.textContent += s + "\n");
log(`plan: ${JSON.stringify(filmPlan(show).total)} ms`);
(window as unknown as { __film: unknown }).__film = {
  plan: () => filmPlan(show),
  useClip(url: string, secs: number) {
    clip = { url, secs };
    for (const s of set.slides) if (s.clip) s.clip.secs = secs;
  },
  async make(fps?: number) {
    const { makeFilm } = await import("./film");
    const target = await storageTarget();
    const ac = new AbortController();
    (window as unknown as { __stop: () => void }).__stop = () => ac.abort(new DOMException("Stopped", "AbortError"));
    let peak = 0;
    const mem = setInterval(() => (peak = Math.max(peak, (performance as unknown as { memory?: { usedJSHeapSize: number } }).memory?.usedJSHeapSize ?? 0)), 500);
    try {
      const r = await makeFilm({ show, size, into: scale, target: target.writable, signal: ac.signal, fps, onProgress: (p) => (document.title = `${Math.round((p.ms / p.total) * 100)}%`) });
      log(JSON.stringify({ ...r, cues: r.cues.map((c) => ({ id: c.slide.id, at: c.at, from: c.from, to: c.to })) }));
      await target.done(`${set.title} ${size.w}x${size.h}.mp4`);
      return { ...r, cues: r.cues.map((c) => ({ id: c.slide.id, at: c.at, from: c.from, to: c.to })), heap: peak };
    } catch (e) {
      await target.discard();
      throw e;
    } finally {
      clearInterval(mem);
    }
  },
};
