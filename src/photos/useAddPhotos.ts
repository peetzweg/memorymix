import { useCallback, useState } from "react";
import { uid, type SpaceClient } from "spaces-kit/client";
import { roundPosition, type MixState } from "../core/mix";
import { nearestPlace } from "../places/index";
import { isVideo, prepareClip, preparePhoto, type Prepared, type PreparedClip } from "./prepare";
import { discardUpload, rememberClip, rememberPhoto, uploadClip, uploadPhoto } from "./remote";

export interface Upload {
  id: string;
  name: string;
  /** "shrinking": a video being made smaller on the phone (src/photos/shrink.ts), which takes a while. */
  stage: "preparing" | "shrinking" | "sending" | "done" | "failed";
  /** 0 to 1, how far a video has got: making it smaller, then sending it. */
  progress?: number;
  error?: string;
}

/** Of a video's way, the part spent making it smaller: on a phone it takes longer than sending it. */
const SHRINK_SHARE = 0.7;

export interface AddOptions {
  /** The person said yes to putting photos on the map: send the rounded position, never the exact one. */
  onMap?: boolean;
}

/** Add one picked file to a mix: prepare, upload, then the op with the same id. Returns the photo's id. */
export async function addPhoto(client: SpaceClient<MixState>, file: File, id = uid(), onStage?: (s: Upload["stage"], progress?: number) => void, opts: AddOptions = {}): Promise<string> {
  onStage?.("preparing");
  const video = isVideo(file);
  const c: PreparedClip | undefined = video ? await prepareClip(file, (p) => onStage?.("shrinking", p * SHRINK_SHARE)) : undefined;
  const p: Prepared = c ?? (await preparePhoto(file));
  const before = c?.shrunk ? SHRINK_SHARE : 0;
  onStage?.("sending", video ? before : undefined);
  try {
    await uploadPhoto(client.id, id, "full", p.full);
    await uploadPhoto(client.id, id, "thumb", p.thumb);
    if (c) await uploadClip(client.id, id, c.video, (d) => onStage?.("sending", before + d * (1 - before)));
  } catch (e) {
    void discardUpload(client.id, id);
    throw e;
  }
  rememberPhoto(client.id, id, "full", p.full);
  rememberPhoto(client.id, id, "thumb", p.thumb);
  if (c) rememberClip(client.id, id, c.video);
  const body: Record<string, unknown> = { w: p.w, h: p.h };
  if (p.takenAt !== undefined) body.takenAt = p.takenAt;
  if (c) body.clip = c.clip;
  // The exact position never leaves the device; only on a yes, and only rounded to about a kilometre.
  if (opts.onMap && p.lat !== undefined && p.lon !== undefined) {
    Object.assign(body, roundPosition(p.lat, p.lon));
    const town = await nearestPlace({ lat: p.lat, lon: p.lon }).catch(() => undefined);
    if (town) body.place = town.name;
  }
  await client.dispatch("photo.add", body, { id });
  onStage?.("done");
  return id;
}

/** Files one after the other, each with its own progress line; one that fails doesn't stop the rest. */
export function useAddPhotos(client: SpaceClient<MixState>, onAdded?: (ids: string[]) => void) {
  const [uploads, setUploads] = useState<Upload[]>([]);
  const add = useCallback(
    async (files: File[], opts: AddOptions = {}) => {
      const items = files.map((f) => ({ id: uid(), name: f.name, stage: "preparing" as const }));
      setUploads((u) => [...u.filter((x) => x.stage !== "done"), ...items]);
      const set = (id: string, patch: Partial<Upload>) => setUploads((u) => u.map((x) => (x.id === id ? { ...x, ...patch } : x)));
      const added: string[] = [];
      for (const [i, file] of files.entries()) {
        const item = items[i]!;
        try {
          await addPhoto(client, file, item.id, (stage, progress) => set(item.id, { stage, progress }), opts);
          added.push(item.id);
        } catch (e) {
          set(item.id, { stage: "failed", error: (e as Error).message });
        }
      }
      setUploads((u) => u.filter((x) => x.stage !== "done"));
      if (added.length) onAdded?.(added);
    },
    [client, onAdded],
  );
  const dismiss = (id: string) => setUploads((u) => u.filter((x) => x.id !== id));
  return { uploads, add, dismiss };
}
