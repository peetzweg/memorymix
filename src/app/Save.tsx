import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { SpaceView } from "spaces-kit/client";
import { isPresent } from "spaces-kit/protocol";
import { inShowOrder, type MixState, type Photo } from "../core/mix";
import { fetchFile } from "../photos/remote";
import {
  canWriteFile,
  download,
  fileSink,
  memorySink,
  pickZipFile,
  planSave,
  ShareBatches,
  shareIsTheWay,
  writeZip,
  zipName,
  type Batch,
  type GetFile,
  type SaveItem,
  type WritableFile,
} from "../photos/save";
import { Check, Fold, Go, Splot, Thumb, Tray } from "./ui";
import "../styles/save.css";

/**
 * "Save the photos", once the show has started: a word that opens a tray. All of them is the default and takes
 * one press; narrowing it down (by person, then single photos) is there below for whoever wants it. A computer
 * gets one zip file (src/photos/save.ts); a phone gets its share sheet, ten at a time, which on an iPhone saves
 * into Photos. Closing the tray stops it.
 *
 * Mounted where the mix screen's words are, after the show has started and not on a screen that only watches.
 * The tray goes to the end of the page (a portal), so where the word sits doesn't matter to it.
 */
export function SavePhotos({ view, colorFor, shapeFor }: { view: SpaceView<MixState>; colorFor(memberId: string): string; shapeFor(memberId: string): string }) {
  const [open, setOpen] = useState(false);
  if (!view.space) return null;
  return (
    <>
      <button className="word" onClick={() => setOpen(true)}>
        Save the photos
      </button>
      {open && createPortal(<SaveTray view={view} colorFor={colorFor} shapeFor={shapeFor} onClose={() => setOpen(false)} />, document.body)}
    </>
  );
}

type Stage =
  | { at: "choose" }
  | { at: "zipping"; done: number; total: number }
  | { at: "getting"; done: number; total: number; saved: number }
  | { at: "ready"; batch: Batch; total: number; saved: number }
  | { at: "done"; saved: number; missed: SaveItem[]; how: "file" | "download" | "share"; files?: { name: string; blob: Blob }[]; fileName?: string; unshareable?: File[] }
  | { at: "stopped"; saved: number; how: "zip" | "share" }
  | { at: "failed"; message: string };

const stopped = (e: unknown) => (e as Error)?.name === "AbortError";
const plural = (n: number, one: string, many: string) => `${n === 1 ? "1" : n} ${n === 1 ? one : many}`;
/** "12 photos and 3 videos", "1 photo", "2 videos". */
function whatsIn(photos: readonly Pick<Photo, "clip">[]) {
  const videos = photos.filter((p) => p.clip).length;
  const pics = photos.length - videos;
  return [pics && plural(pics, "photo", "photos"), videos && plural(videos, "video", "videos")].filter(Boolean).join(" and ") || "nothing";
}

function SaveTray({ view, colorFor, shapeFor, onClose }: { view: SpaceView<MixState>; colorFor(id: string): string; shapeFor(id: string): string; onClose(): void }) {
  const space = view.space!;
  const spaceId = space.id;
  const photos = view.state.photos;
  // Everyone still here as the mix lists them (you first, as on the mix screen), then those who left: their photos are in the show too.
  const people = useMemo(() => {
    const here = view.members.filter(isPresent);
    const me = here.find((m) => m.id === space.me);
    const gone = view.members.filter((m) => !isPresent(m));
    return [...(me ? [me] : []), ...here.filter((m) => m !== me), ...gone].filter((m) => photos.some((p) => p.by === m.id));
  }, [view.members, space.me, photos]);
  const theirs = useMemo(() => new Map(people.map((m) => [m.id, inShowOrder(photos.filter((p) => p.by === m.id))])), [people, photos]);

  /** Photos left out; empty means all of them. */
  const [out, setOut] = useState<ReadonlySet<string>>(new Set());
  const [picking, setPicking] = useState<string>();
  const [stage, setStage] = useState<Stage>({ at: "choose" });
  const share = useMemo(shareIsTheWay, []);
  const stop = useRef<AbortController>(undefined);
  const writable = useRef<WritableFile>(undefined);
  const batches = useRef<ShareBatches>(undefined);
  const nextBatch = useRef<Promise<Batch | undefined>>(undefined);
  // Closing the tray stops whatever is going.
  useEffect(() => () => stop.current?.abort(new DOMException("Closed", "AbortError")), []);

  const chosen = photos.filter((p) => !out.has(p.id));
  const all = out.size === 0;
  const get: GetFile = (item, signal) => fetchFile(spaceId, item.photo.id, item.file, signal);
  const plan = () =>
    planSave(
      space.title,
      photos,
      people.map((m) => ({ id: m.id, name: m.name })),
      all ? undefined : new Set(chosen.map((p) => p.id)),
    );

  const toggle = (ids: string[], on: boolean) =>
    setOut((s) => {
      const next = new Set(s);
      for (const id of ids) on ? next.delete(id) : next.add(id);
      return next;
    });

  async function saveZip() {
    const { root, items } = plan();
    const ac = new AbortController();
    let fileName: string | undefined;
    let sink;
    const files: { name: string; blob: Blob }[] = [];
    if (canWriteFile()) {
      // Straight from the press: the browser asks where, then the zip goes to that file as it's made.
      try {
        const handle = await pickZipFile(`${root}.zip`);
        if (!handle) return;
        const w = await handle.createWritable();
        writable.current = w;
        fileName = handle.name;
        sink = fileSink(w);
      } catch (e) {
        console.error(e);
        return setStage({ at: "failed", message: "The computer didn't let it save there. Try again, somewhere else." });
      }
    } else {
      sink = memorySink((i, blob, last) => {
        const name = zipName(root, i, last && i === 1 ? 1 : 2);
        files.push({ name, blob });
        download(blob, name);
      });
    }
    stop.current = ac;
    setStage({ at: "zipping", done: 0, total: items.length });
    try {
      const result = await writeZip({ root, items }, get, sink, {
        signal: ac.signal,
        maxBytes: fileName ? Infinity : MEMORY_PART_BYTES,
        onProgress: (p) => setStage({ at: "zipping", done: p.done, total: p.total }),
      });
      writable.current = undefined;
      setStage({ at: "done", saved: result.saved, missed: result.missed, how: fileName ? "file" : "download", files, fileName });
    } catch (e) {
      await writable.current?.abort().catch(() => undefined);
      writable.current = undefined;
      if (ac.signal.aborted) return setStage({ at: "stopped", saved: 0, how: "zip" });
      setStage({ at: "failed", message: stopped(e) ? "It stopped." : "It couldn't be saved. Is there room on the computer? Try again." });
    }
  }

  /** Fetch the next batch for the share sheet; its photos arrive one by one. */
  function fetchNext(saved: number) {
    const b = batches.current!;
    const signal = stop.current!.signal;
    nextBatch.current = b.next(signal, () => setStage((s) => (s.at === "getting" ? { ...s, done: b.done } : s)));
    nextBatch.current.catch(() => undefined);
    return nextBatch.current.then((batch) => ({ batch, saved }));
  }

  async function showNext(saved: number) {
    const b = batches.current!;
    setStage({ at: "getting", done: b.done, total: b.total, saved });
    try {
      const batch = await (nextBatch.current ?? fetchNext(saved).then((x) => x.batch));
      nextBatch.current = undefined;
      if (batch) return setStage({ at: "ready", batch, total: b.total, saved });
      setStage({ at: "done", saved, missed: b.missed, how: "share", unshareable: b.unshareable.map((u) => u.file) });
    } catch (e) {
      if (stop.current?.signal.aborted) return setStage({ at: "stopped", saved, how: "share" });
      setStage({ at: "failed", message: stopped(e) ? "It stopped." : "The connection dropped. Try again." });
    }
  }

  function startShare() {
    const { items } = plan();
    stop.current = new AbortController();
    batches.current = new ShareBatches(items, get);
    nextBatch.current = undefined;
    void showNext(0);
  }

  /** From the press: the share sheet must open in the same moment, so the files are fetched before. */
  async function shareBatch(batch: Batch, saved: number) {
    const sheet = navigator.share({ files: batch.files });
    // The next ones are fetched while the person chooses where these go.
    if (!nextBatch.current) void fetchNext(saved);
    try {
      await sheet;
    } catch (e) {
      // Closed without choosing: the same ones are offered again.
      if (stopped(e)) return;
      return setStage({ at: "failed", message: "Your phone didn't take them. Try again, or get a zip file instead." });
    }
    void showNext(saved + batch.files.length);
  }

  function stopNow() {
    stop.current?.abort(new DOMException("Stopped", "AbortError"));
  }

  const total = theirs.size ? chosen.length : 0;
  const busy = stage.at === "zipping" || stage.at === "getting";

  return (
    <Tray title="Save the photos" onClose={onClose}>
      {stage.at === "choose" && (
        <div className="stack save">
          <p className="tnum">{all ? `All of them: ${whatsIn(chosen)}, from ${plural(people.length, "person", "people")}.` : `${chosen.length} of ${photos.length} chosen.`}</p>
          <Go seed="go:save" disabled={total === 0} onClick={() => void (share ? startShare() : saveZip())}>
            {all ? "Save them" : total === 0 ? "None" : `Save ${total}`}
          </Go>
          <p className="aside">
            {share ? "They go to your phone ten at a time. " : "One zip file, with a folder for each person. "}
            The photos are the size the show uses, not the originals.
          </p>
          <ul className="save-people" aria-label="Whose photos">
            {people.map((m) => {
              const list = theirs.get(m.id)!;
              const ids = list.map((p) => p.id);
              const n = ids.filter((id) => !out.has(id)).length;
              return (
                <li key={m.id}>
                  <div className="save-person">
                    <label className="check">
                      <input
                        type="checkbox"
                        checked={n === ids.length}
                        ref={(el) => void (el && (el.indeterminate = n > 0 && n < ids.length))}
                        onChange={(e) => toggle(ids, e.target.checked)}
                      />
                      <Splot seed={shapeFor(m.id)} color={colorFor(m.id)} size={30} />
                      {/* The name gives way to the count, never the other way round. */}
                      <span className="save-who">
                        <bdi className="save-name" title={m.name}>
                          {m.name}
                        </bdi>
                        <small className="tnum">{n === ids.length ? ids.length : `${n} of ${ids.length}`}</small>
                      </span>
                    </label>
                    <button className="word" aria-expanded={picking === m.id} onClick={() => setPicking((p) => (p === m.id ? undefined : m.id))}>
                      {picking === m.id ? "Hide" : "Pick"}
                    </button>
                  </div>
                  <Fold open={picking === m.id}>
                    <div className="grid save-grid">
                      {list.map((p, i) => {
                        const on = !out.has(p.id);
                        return (
                          <button key={p.id} className={`tile save-tile${on ? " on" : ""}`} aria-pressed={on} aria-label={p.title ?? `${p.clip ? "Video" : "Photo"} ${i + 1}`} onClick={() => toggle([p.id], !on)}>
                            <Thumb spaceId={spaceId} photoId={p.id} />
                            <span className="save-mark" aria-hidden>
                              {on && <Check />}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  </Fold>
                </li>
              );
            })}
          </ul>
        </div>
      )}

      {busy && (
        <div className="stack save" role="status">
          <div className="save-going">
            <p className="tnum">
              <b>{stage.at === "zipping" ? `Saving ${Math.min(stage.done + 1, stage.total)} of ${stage.total}…` : `Getting ${Math.min(stage.done + 1, stage.total)} of ${stage.total} ready…`}</b>
            </p>
            <div className="save-bar">
              <span style={{ transform: `scaleX(${stage.total ? Math.round((stage.done / stage.total) * 100) / 100 : 0})` }} />
            </div>
          </div>
          <p className="aside">{stage.at === "getting" && stage.saved > 0 ? `${plural(stage.saved, "is", "are")} on your phone already. ` : ""}Keep this open until it's done.</p>
          <button className="word save-stop" onClick={stopNow}>
            Stop
          </button>
        </div>
      )}

      {stage.at === "ready" && (
        <div className="stack save">
          <p className="tnum">
            <b>{stage.saved === 0 ? `The first ${stage.batch.files.length} of ${stage.total} are ready.` : `The next ${stage.batch.files.length} are ready.`}</b>
            {stage.saved > 0 && ` ${plural(stage.saved, "is", "are")} on your phone already.`}
          </p>
          <Go seed="go:save-these" onClick={() => void shareBatch(stage.batch, stage.saved)}>
            Save these
          </Go>
          <p className="aside">Then choose “Save” in the list that opens.</p>
          <div className="words center">
            <button className="word" onClick={stopNow}>
              Stop
            </button>
            {stage.saved === 0 && (
              <button
                className="word"
                onClick={() => {
                  stop.current?.abort(new DOMException("Zip instead", "AbortError"));
                  void saveZip();
                }}
              >
                Get a zip file instead
              </button>
            )}
          </div>
        </div>
      )}

      {stage.at === "done" && (
        <div className="stack save">
          <p className="tnum">
            <b>Done.</b>{" "}
            {stage.how === "share"
              ? `${plural(stage.saved, "is", "are")} on your phone.`
              : stage.how === "file"
                ? `${allOf(stage.saved)} in “${stage.fileName}”.`
                : stage.files!.length > 1
                  ? `${allOf(stage.saved)} in ${stage.files!.length} zip files in your downloads.`
                  : `${allOf(stage.saved)} in “${stage.files![0]?.name}” in your downloads.`}
          </p>
          {stage.missed.length > 0 && <p className="warn">{plural(stage.missed.length, "didn't come", "didn't come")}: the connection dropped. Save just those again later.</p>}
          {!!stage.unshareable?.length && (
            <p>
              {plural(stage.unshareable.length, "video", "videos")} couldn't go this way.{" "}
              <button className="word inline" onClick={() => stage.unshareable!.forEach((f) => download(f, f.name))}>
                Download {stage.unshareable.length === 1 ? "it" : "them"}
              </button>
            </p>
          )}
          <Go seed="go:save-done" onClick={onClose}>
            Done
          </Go>
          {stage.how === "download" && (
            <button className="word save-stop" onClick={() => stage.files!.forEach((f) => download(f.blob, f.name))}>
              Nothing came? Save it again
            </button>
          )}
        </div>
      )}

      {stage.at === "stopped" && (
        <div className="stack save">
          <p>
            <b>Stopped.</b> {stage.how === "share" ? (stage.saved ? `${plural(stage.saved, "is", "are")} on your phone.` : "Nothing was saved.") : "Nothing was saved."}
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
            {share && (
              <button className="word" onClick={() => void saveZip()}>
                Get a zip file instead
              </button>
            )}
          </div>
        </div>
      )}
    </Tray>
  );
}

/** A zip held in memory is cut at 500 MB a file, so a browser that can't write to disk isn't asked for one huge blob. */
const MEMORY_PART_BYTES = 500_000_000;

/** "It is", "All 124 are". */
const allOf = (n: number) => (n === 1 ? "It is" : `All ${n} are`);
