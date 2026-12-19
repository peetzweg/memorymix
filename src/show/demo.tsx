import { useEffect, useMemo, useRef, useState } from "react";
import { mixedOrder, type LiveState, type ShowOrder } from "../core/mix";
import { Show } from "./index";
import type { ShowLive, ShowSlide } from "./types";
import { DATA_SETS, DEMO_PICTURES, fixture, MAP_SETS, type DataSet } from "./fixtures";

const DAY = 86_400_000;
/** A profile picture, drawn in the page: their colour and a big grin. */
function drawFace(color: string, mark: string): string {
  const c = document.createElement("canvas");
  c.width = c.height = 400;
  const g = c.getContext("2d")!;
  const grad = g.createLinearGradient(0, 0, 400, 400);
  grad.addColorStop(0, color);
  grad.addColorStop(1, "#ffd6a0");
  g.fillStyle = grad;
  g.fillRect(0, 0, 400, 400);
  g.font = "230px system-ui, 'Apple Color Emoji', 'Noto Color Emoji'";
  g.textAlign = "center";
  g.textBaseline = "middle";
  g.fillText(mark, 200, 215);
  return c.toDataURL("image/png");
}
const QS = typeof location !== "undefined" ? new URLSearchParams(location.search) : new URLSearchParams();
const PREVIEW = QS.has("preview");
/** `?tv`: this tab is the big screen. `?remote`: this tab is its remote. Two tabs of one browser talk over a
 * BroadcastChannel, standing in for the server's live follow. */
const TV = QS.has("tv");
const REMOTE = QS.has("remote");
const COUCH = TV || REMOTE;
/** A few seconds of a canvas animation, recorded in the page; `tone` adds a beep track. */
function recordClip(i: number, secs: number, tone: boolean): Promise<string> {
  return new Promise((resolve, reject) => {
    const c = document.createElement("canvas");
    c.width = 640;
    c.height = 360;
    const g = c.getContext("2d")!;
    const stream = c.captureStream(30);
    let ac: AudioContext | undefined;
    if (tone) {
      ac = new AudioContext();
      const osc = ac.createOscillator();
      const gain = ac.createGain();
      gain.gain.value = 0.15;
      osc.frequency.value = 440;
      const dest = ac.createMediaStreamDestination();
      osc.connect(gain).connect(dest);
      osc.start();
      setInterval(() => (osc.frequency.value = osc.frequency.value === 440 ? 660 : 440), 500);
      for (const t of dest.stream.getAudioTracks()) stream.addTrack(t);
    }
    const type = ["video/webm;codecs=vp9,opus", "video/webm", "video/mp4"].find((t) => MediaRecorder.isTypeSupported(t));
    const rec = new MediaRecorder(stream, type ? { mimeType: type } : undefined);
    const parts: Blob[] = [];
    rec.ondataavailable = (e) => parts.push(e.data);
    rec.onstop = () => {
      void ac?.close();
      resolve(URL.createObjectURL(new Blob(parts, { type: rec.mimeType })));
    };
    rec.onerror = () => reject(new Error("record failed"));
    const t0 = performance.now();
    const frame = () => {
      const t = (performance.now() - t0) / 1000;
      const hue = (i * 47 + t * 60) % 360;
      g.fillStyle = `hsl(${hue} 70% 40%)`;
      g.fillRect(0, 0, 640, 360);
      g.fillStyle = "#fff";
      g.beginPath();
      g.arc(320 + Math.cos(t * 3) * 200, 180 + Math.sin(t * 3) * 100, 40, 0, Math.PI * 2);
      g.fill();
      g.font = "800 48px system-ui";
      g.textAlign = "center";
      g.fillText(`${tone ? "♪ " : ""}${t.toFixed(1)} s`, 320, 340);
      if (t < secs) requestAnimationFrame(frame);
      else rec.stop();
    };
    rec.start();
    frame();
  });
}

function draw(i: number, w: number, h: number, scale: number): string {
  const c = document.createElement("canvas");
  c.width = Math.round(w * scale);
  c.height = Math.round(h * scale);
  const g = c.getContext("2d")!;
  g.scale(scale, scale);
  const hue = (i * 47) % 360;
  const grad = g.createLinearGradient(0, 0, w, h);
  grad.addColorStop(0, `hsl(${hue} 80% 55%)`);
  grad.addColorStop(1, `hsl(${(hue + 70) % 360} 70% 25%)`);
  g.fillStyle = grad;
  g.fillRect(0, 0, w, h);
  for (let k = 0; k < 6; k++) {
    g.fillStyle = `hsl(${(hue + k * 40) % 360} 90% ${50 + k * 5}% / 0.35)`;
    g.beginPath();
    g.arc(((k * 373 + i * 97) % w), ((k * 211 + i * 53) % h), Math.min(w, h) * (0.1 + k * 0.04), 0, Math.PI * 2);
    g.fill();
  }
  g.fillStyle = "#fff";
  g.font = `800 ${Math.min(w, h) * 0.45}px system-ui, sans-serif`;
  g.textAlign = "center";
  g.textBaseline = "middle";
  g.fillText(String(i + 1), w / 2, h / 2);
  g.font = `600 ${Math.min(w, h) * 0.05}px system-ui, sans-serif`;
  g.fillText(`${w} × ${h}`, w / 2, h / 2 + Math.min(w, h) * 0.3);
  return c.toDataURL("image/jpeg", 0.85);
}

/** The dataset in the URL (`?data=worst`): only in development. */
const DATA: DataSet = import.meta.env.DEV ? (([...DATA_SETS.map((d) => d.id), ...MAP_SETS].find((d) => d === QS.get("data")) ?? "demo") as DataSet) : "demo";

export function fixtureShow(set: DataSet) {
  const f = fixture(set);
  // In show order, as the app hands them over (inShowOrder): undated ones by when they were added.
  const added = Date.UTC(2026, 5, 2);
  const ordered = f.slides.map((s, i) => ({ s, t: s.takenAt ?? added + i })).sort((a, b) => a.t - b.t).map((x) => x.s);
  const slides: ShowSlide[] = ordered.map(({ by, video, secs, ...m }, i) => {
    let clip: Promise<string> | undefined;
    const { w, h } = m;
    return {
      id: `${set}${i}`,
      ...m,
      by: f.people[by]!,
      byId: `${set}-person-${by}`,
      color: f.colors[by],
      // Recording runs in real time: a few seconds stand in for a long video.
      clip: video ? { secs: secs ?? 4, type: "video/webm", load: () => (clip ??= recordClip(i, Math.min(secs ?? 4, 6), video === "tone")) } : undefined,
      // The demo has a slow "network" for the full picture, as a phone on a train would.
      load: (size) =>
        size === "thumb" || set !== "demo"
          ? Promise.resolve(draw(i, w, h, size === "thumb" ? 0.08 : 0.6))
          : new Promise((r) => setTimeout(() => r(draw(i, w, h, 0.6)), 300 + Math.random() * 500)),
    };
  });
  // `count` by person, as the app gives it: two people here are both called Anna.
  return { title: f.title, slides, people: f.people, faces: f.people.map((name, i) => ({
      name,
      color: f.colors[i]!,
      count: f.slides.filter((s) => s.by === i).length,
      hello: f.hellos?.[i] || undefined,
      id: `${set}-person-${i}`,
      // The demo: who has one is chosen; otherwise every other person. The rest show their splot with their name.
      picture: (set === "demo" ? !DEMO_PICTURES.includes(i) : i % 2) ? undefined : () => Promise.resolve(drawFace(f.colors[i]!, ["😎", "🎅", "🦊", "🌻", "🤓"][i % 5]!)),
    })),
  };
}

/** Dev only: flip the data under the show. Plain chrome, not part of the design under test. */
function DataToggle({ value, onChange }: { value: DataSet; onChange(d: DataSet): void }) {
  return (
    <div
      role="radiogroup"
      aria-label="Data"
      onPointerDown={(e) => e.stopPropagation()}
      onPointerUp={(e) => e.stopPropagation()}
      style={{ position: "fixed", zIndex: 3000, left: "50%", bottom: "calc(env(safe-area-inset-bottom) + 6px)", transform: "translateX(-50%)", display: "flex", gap: 2, padding: 2, borderRadius: 999, background: "#ddd", font: "12px system-ui", cursor: "default", maxWidth: "calc(100vw - 16px)", overflowX: "auto" }}
    >
      {DATA_SETS.map((d) => (
        <button
          key={d.id}
          role="radio"
          aria-checked={d.id === value}
          onClick={() => onChange(d.id)}
          style={{ border: 0, borderRadius: 999, padding: "4px 10px", whiteSpace: "nowrap", background: d.id === value ? "#fff" : "transparent", color: "#000", font: "inherit", cursor: "pointer" }}
        >
          {d.label}
        </button>
      ))}
    </div>
  );
}

/** The show with sample pictures, no server and no network. */
export function ShowDemo() {
  const [data, setData] = useState<DataSet>(DATA);
  const pickData = (d: DataSet) => {
    const q = new URLSearchParams(location.search);
    if (d === "demo") q.delete("data");
    else q.set("data", d);
    history.replaceState(null, "", `${location.pathname}${q.size ? `?${q}` : ""}`);
    setData(d);
  };
  // The order is the mix's, shared by every device: here, by every tab of this browser (`?order=mixed` to start mixed).
  const [order, setOrder] = useState<ShowOrder>(() => {
    try {
      return (QS.get("order") ?? localStorage.getItem("demo-order")) === "mixed" ? "mixed" : "date";
    } catch {
      return "date";
    }
  });
  const pickOrder = (o: ShowOrder) => {
    setOrder(o);
    try {
      localStorage.setItem("demo-order", o);
    } catch {
      /* private mode */
    }
  };
  useEffect(() => {
    const on = (e: StorageEvent) => e.key === "demo-order" && setOrder(e.newValue === "mixed" ? "mixed" : "date");
    addEventListener("storage", on);
    return () => removeEventListener("storage", on);
  }, []);
  const set = useMemo(() => {
    const s = fixtureShow(data);
    return PREVIEW ? { ...s, slides: s.slides.filter((x) => x.by === s.people[0]) } : s;
  }, [data]);
  const slides = useMemo(
    () => (order === "mixed" ? mixedOrder(set.slides.map((s) => ({ id: s.id, by: s.byId ?? s.by, s })), `demo-${data}`).map((x) => x.s) : set.slides),
    [set, order, data],
  );
  const [open, setOpen] = useState(true);
  const [withLive, setWithLive] = useState(true);
  const subs = useRef(new Set<(s: LiveState & { by: string }) => void>());
  const last = useRef<LiveState>({ slide: -1, playing: false });
  const live: ShowLive = useMemo(() => {
    if (COUCH && typeof BroadcastChannel !== "undefined") {
      const ch = new BroadcastChannel("memory-mix-demo-couch");
      return {
        send: (s) => {
          last.current = s;
          ch.postMessage({ ...s, by: REMOTE ? "Anna's phone" : "TV" });
        },
        subscribe: (fn) => {
          const on = (e: MessageEvent) => fn(e.data as LiveState & { by: string });
          ch.addEventListener("message", on);
          return () => ch.removeEventListener("message", on);
        },
      };
    }
    return {
      send: (s) => {
        last.current = s;
        console.info("[show demo] live.send", s);
      },
      subscribe: (fn) => {
        subs.current.add(fn);
        return () => void subs.current.delete(fn);
      },
    };
  }, []);
  const [here, setHere] = useState(false);
  const fakeRemote = () => {
    const slide = Math.min(slides.length - 1, Math.max(0, last.current.slide + 3));
    last.current = { slide, photoId: slides[slide]?.id, playing: false };
    for (const fn of subs.current) fn({ ...last.current, by: "Anna" });
  };

  if (!open)
    return (
      <div style={{ padding: 24, fontFamily: "system-ui" }}>
        <button onClick={() => setOpen(true)}>Open the show</button>{" "}
        <label>
          <input type="checkbox" checked={withLive} onChange={(e) => setWithLive(e.target.checked)} /> Watching together
        </label>
      </div>
    );
  return (
    <>
      <Show
        key={data}
        title={set.title}
        slides={slides}
        order={order}
        onOrder={pickOrder}
        people={set.people}
        faces={set.faces}
        preview={PREVIEW}
        bigScreen={TV}
        remote={REMOTE && !here}
        onWatchHere={() => setHere(true)}
        expiresAt={Date.now() + 30 * DAY}
        onExit={() => setOpen(false)}
        live={withLive ? live : undefined}
      />
      {withLive && !PREVIEW && !COUCH && (
        <button
          onClick={fakeRemote}
          onPointerDown={(e) => e.stopPropagation()}
          style={{ position: "fixed", zIndex: 2000, right: 8, bottom: "calc(env(safe-area-inset-bottom) + 8px)", minHeight: 44, padding: "0 14px", borderRadius: 999, border: 0, font: "600 14px system-ui", opacity: 0.55 }}
        >
          Fake Anna
        </button>
      )}
      {import.meta.env.DEV && <DataToggle value={data} onChange={pickData} />}
    </>
  );
}

export default ShowDemo;
