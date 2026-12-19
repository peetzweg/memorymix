import { store } from "spaces-kit/client";
import { clipPath, facePath, LIVE_PATH, MY_FACE_PATH, photoPath, STATUS_PATH, type LiveState, type MixStatus, type PhotoSize } from "../core/mix";

/**
 * The app's own routes on a mix (worker/index.ts, the contract in src/core/mix.ts), from the browser.
 * The kit's `api.app` sends JSON only; photos are raw bytes, so these calls carry the member key themselves.
 */

export type RemoteError = Error & { status?: number };

/**
 * A refusal that isn't the app's own JSON: Cloudflare's. On Workers Free, once the day's requests are used up the
 * API answers 429 with a page of its own (until 00:00 UTC); a Worker that couldn't run answers 5xx.
 */
function notOurs(status: number, statusText: string) {
  if (status === 429) return "the server has done all it can for today";
  if (status >= 500) return "the server didn't answer; try again";
  return statusText || `HTTP ${status}`;
}

async function authorization(spaceId: string) {
  const space = await store.space(spaceId);
  if (space?.me && space.key) return `Bearer ${space.me}.${space.key}`;
  if (space?.viewToken) return `View ${space.viewToken}`;
  return undefined;
}

async function request(spaceId: string, path: string, init: { method?: string; body?: BodyInit; type?: string } = {}): Promise<Response> {
  const auth = await authorization(spaceId);
  const res = await fetch(`/api/spaces/${spaceId}/app${path}`, {
    method: init.method ?? (init.body ? "POST" : "GET"),
    headers: { ...(auth ? { authorization: auth } : {}), ...(init.type ? { "content-type": init.type } : {}) },
    body: init.body,
  });
  if (res.ok) return res;
  const data = (await res.json().catch(() => ({}))) as { error?: string };
  throw Object.assign(new Error(data.error ?? notOurs(res.status, res.statusText)), { status: res.status }) as RemoteError;
}

/** Send one of a photo's two files. Both must be there before `photo.add` is dispatched with the same id. */
export async function uploadPhoto(spaceId: string, photoId: string, size: PhotoSize, blob: Blob): Promise<void> {
  await request(spaceId, photoPath(photoId, size), { method: "PUT", body: blob, type: blob.type || "image/jpeg" });
}

/** Object URLs by `space/photo/file`, for as long as the page lives: a file never changes. */
const urls = new Map<string, Promise<string>>();

/**
 * Send a video. It's big, so it goes through XMLHttpRequest: the only way a page hears how far an upload is.
 * `onProgress` gets 0 to 1. Must be there, whole, before `photo.add` is dispatched with `clip` and the same id.
 */
export async function uploadClip(spaceId: string, photoId: string, blob: Blob, onProgress?: (done: number) => void): Promise<void> {
  const auth = await authorization(spaceId);
  await new Promise<void>((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("PUT", `/api/spaces/${spaceId}/app${clipPath(photoId)}`);
    if (auth) xhr.setRequestHeader("authorization", auth);
    xhr.setRequestHeader("content-type", blob.type || "video/mp4");
    xhr.upload.onprogress = (e) => e.lengthComputable && onProgress?.(e.loaded / e.total);
    xhr.onerror = () => reject(Object.assign(new Error("The upload stopped. Are you online?"), { status: 0 }) as RemoteError);
    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) return resolve();
      let error: string | undefined;
      try {
        error = (JSON.parse(xhr.responseText) as { error?: string }).error;
      } catch {
        // Not JSON: a proxy's page, or nothing.
      }
      reject(Object.assign(new Error(error ?? notOurs(xhr.status, xhr.statusText)), { status: xhr.status }) as RemoteError);
    };
    xhr.send(blob);
  });
}

/** An address for `<video src>`: the video fetched with this device's key, kept as an object URL while the page lives. */
export function clipUrl(spaceId: string, photoId: string): Promise<string> {
  const key = `${spaceId}/${photoId}/clip`;
  let url = urls.get(key);
  if (!url) {
    url = request(spaceId, clipPath(photoId))
      .then((res) => res.blob())
      .then((blob) => URL.createObjectURL(blob));
    url.catch(() => urls.delete(key));
    urls.set(key, url);
  }
  return url;
}

/** Play a video this device just sent without fetching it back. */
export function rememberClip(spaceId: string, photoId: string, blob: Blob) {
  urls.set(`${spaceId}/${photoId}/clip`, Promise.resolve(URL.createObjectURL(blob)));
}

/** Drop an upload that never became a photo (the op was refused, or the person backed out). */
export async function discardUpload(spaceId: string, photoId: string): Promise<void> {
  await request(spaceId, `/photos/${photoId}`, { method: "DELETE" }).catch(() => undefined);
}

/**
 * An address for `<img src>`: the photo fetched with this device's key and kept as an object URL for as
 * long as the page lives (a photo never changes). A failed fetch is forgotten, so asking again retries.
 */
export function photoUrl(spaceId: string, photoId: string, size: PhotoSize): Promise<string> {
  const key = `${spaceId}/${photoId}/${size}`;
  let url = urls.get(key);
  if (!url) {
    url = request(spaceId, photoPath(photoId, size))
      .then((res) => res.blob())
      .then((blob) => URL.createObjectURL(blob));
    url.catch(() => urls.delete(key));
    urls.set(key, url);
  }
  return url;
}

/** Show a photo this device just made without fetching it back. */
export function rememberPhoto(spaceId: string, photoId: string, size: PhotoSize, blob: Blob) {
  urls.set(`${spaceId}/${photoId}/${size}`, Promise.resolve(URL.createObjectURL(blob)));
}

/** Send your own picture. It must be there before `person.face` is dispatched. */
export async function uploadFace(spaceId: string, blob: Blob): Promise<void> {
  await request(spaceId, MY_FACE_PATH, { method: "PUT", body: blob, type: blob.type || "image/jpeg" });
}

export async function removeFace(spaceId: string): Promise<void> {
  await request(spaceId, MY_FACE_PATH, { method: "DELETE" });
}

/**
 * An address for `<img src>` of a person's picture. `version` is `personOf(state, id).face`: a new picture
 * has a new number, so it is fetched again; the same number is kept while the page lives.
 */
export function faceUrl(spaceId: string, memberId: string, version: number): Promise<string> {
  const key = `${spaceId}/face/${memberId}/${version}`;
  let url = urls.get(key);
  if (!url) {
    url = request(spaceId, facePath(memberId))
      .then((res) => res.blob())
      .then((blob) => URL.createObjectURL(blob));
    url.catch(() => urls.delete(key));
    urls.set(key, url);
  }
  return url;
}

/** Show the picture this device just sent without fetching it back. */
export function rememberFace(spaceId: string, memberId: string, version: number, blob: Blob) {
  urls.set(`${spaceId}/face/${memberId}/${version}`, Promise.resolve(URL.createObjectURL(blob)));
}

/** Tell everyone watching which slide the show is on. */
export async function sendLive(spaceId: string, state: LiveState): Promise<void> {
  await request(spaceId, LIVE_PATH, { method: "POST", body: JSON.stringify(state), type: "application/json" });
}

export async function mixStatus(spaceId: string): Promise<MixStatus> {
  return (await request(spaceId, STATUS_PATH)).json();
}

/**
 * One photo's kept picture, or a video, as bytes, for saving it (src/photos/save.ts): fetched with this device's
 * key, not kept as an object URL (a whole mix would fill the memory), and stoppable. Rejects with `status`.
 */
export async function fetchFile(spaceId: string, photoId: string, file: PhotoSize | "clip", signal?: AbortSignal): Promise<Blob> {
  const auth = await authorization(spaceId);
  const res = await fetch(`/api/spaces/${spaceId}/app${file === "clip" ? clipPath(photoId) : photoPath(photoId, file)}`, {
    headers: auth ? { authorization: auth } : {},
    signal,
  });
  if (!res.ok) throw Object.assign(new Error(res.statusText || `HTTP ${res.status}`), { status: res.status }) as RemoteError;
  return res.blob();
}
