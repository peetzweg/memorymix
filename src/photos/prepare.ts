import exifr from "exifr";
import { CLIP_MAX_SECONDS, CLIP_TYPES, FACE_EDGE, FACE_MAX_BYTES, FULL_EDGE, FULL_MAX_BYTES, THUMB_EDGE, THUMB_MAX_BYTES, type Clip } from "../core/mix";
import { PICK_MAX_BYTES, sendAsIs, TOO_BIG, TOO_BIG_TO_SEND, TOO_LONG, type CantShrink } from "./shrink-plan";

/**
 * A picked file made ready to send: its date and position read first (the only metadata that may be
 * shared, and only if the person keeps it), then redrawn on a canvas, which drops everything else the
 * file carried.
 */
export interface Prepared {
  full: Blob;
  thumb: Blob;
  w: number;
  h: number;
  takenAt?: number;
  lat?: number;
  lon?: number;
}

export async function readMeta(file: File): Promise<Pick<Prepared, "takenAt" | "lat" | "lon">> {
  try {
    const data = (await exifr.parse(file, { gps: true, pick: ["DateTimeOriginal", "CreateDate", "GPSLatitude", "GPSLatitudeRef", "GPSLongitude", "GPSLongitudeRef"] })) as
      | { DateTimeOriginal?: Date; CreateDate?: Date; latitude?: number; longitude?: number }
      | undefined;
    if (!data) return {};
    const date = data.DateTimeOriginal ?? data.CreateDate;
    const out: Pick<Prepared, "takenAt" | "lat" | "lon"> = {};
    if (date instanceof Date && Number.isFinite(date.getTime())) out.takenAt = date.getTime();
    if (Number.isFinite(data.latitude) && Number.isFinite(data.longitude)) {
      out.lat = data.latitude;
      out.lon = data.longitude;
    }
    return out;
  } catch {
    return {};
  }
}

async function decode(file: File): Promise<ImageBitmap | HTMLImageElement> {
  try {
    return await createImageBitmap(file, { imageOrientation: "from-image" });
  } catch {
    const url = URL.createObjectURL(file);
    try {
      const img = new Image();
      img.src = url;
      await img.decode();
      return img;
    } finally {
      URL.revokeObjectURL(url);
    }
  }
}

async function encode(src: CanvasImageSource, edge: number, maxBytes: number, size?: { w: number; h: number }): Promise<{ blob: Blob; w: number; h: number }> {
  const s = src as { width: number; height: number };
  const sw = size?.w ?? s.width, sh = size?.h ?? s.height;
  const scale = Math.min(1, edge / Math.max(sw, sh));
  const w = Math.max(1, Math.round(sw * scale)), h = Math.max(1, Math.round(sh * scale));
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  canvas.getContext("2d")!.drawImage(src, 0, 0, w, h);
  for (let q = 0.86; q >= 0.4; q -= 0.08) {
    const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, "image/jpeg", q));
    if (blob && blob.size <= maxBytes) return { blob, w, h };
  }
  throw new Error("this photo is too big to send, even shrunk");
}

export async function preparePhoto(file: File): Promise<Prepared> {
  const meta = await readMeta(file);
  let img: ImageBitmap | HTMLImageElement;
  try {
    img = await decode(file);
  } catch {
    throw new Error("this file can't be opened as a photo");
  }
  const full = await encode(img, FULL_EDGE, FULL_MAX_BYTES);
  const thumb = await encode(img, THUMB_EDGE, THUMB_MAX_BYTES);
  if ("close" in img) img.close();
  return { full: full.blob, thumb: thumb.blob, w: full.w, h: full.h, ...meta };
}

export const isVideo = (file: File) => file.type.startsWith("video/") || /\.(mp4|mov|m4v|webm)$/i.test(file.name);

const typeOf = (file: File) => file.type || (/\.mov$/i.test(file.name) ? "video/quicktime" : /\.webm$/i.test(file.name) ? "video/webm" : "video/mp4");

export interface PreparedClip extends Prepared {
  clip: Clip;
  video: Blob;
  /** Made smaller on this phone (src/photos/shrink.ts); false when the original goes as it is. */
  shrunk: boolean;
}

/**
 * A picked video: made smaller on the phone (src/photos/shrink.ts), which also drops what the phone wrote into the
 * file, then a still taken a moment after its start for `full` and `thumb`, from the video that is sent. A phone
 * that can't make it smaller sends the original, if the mix takes it as it is (`sendAsIs`). `onShrink` gets 0 to 1.
 */
export async function prepareClip(file: File, onShrink?: (p: number) => void): Promise<PreparedClip> {
  const type = typeOf(file);
  if (!(CLIP_TYPES as readonly string[]).includes(type)) throw new Error("That kind of video doesn't work here. Try one from your phone's camera.");
  if (file.size > PICK_MAX_BYTES) throw new Error(TOO_BIG);
  let video: Blob;
  let takenAt: number | undefined;
  let shrunk = false;
  try {
    const { shrinkClip } = await import("./shrink");
    ({ video, takenAt } = await shrinkClip(file, onShrink));
    shrunk = true;
  } catch (e) {
    // Too long, stopped half way, or the app couldn't load: said as it is.
    if (!(e as Partial<CantShrink>).cantShrink) throw e;
    console.warn("couldn't make the video smaller on this device:", (e as Error).message);
    if (!sendAsIs(type, file.size)) throw new Error(TOO_BIG_TO_SEND);
    video = file.type ? file : new Blob([file], { type });
  }
  const url = URL.createObjectURL(video);
  try {
    const v = document.createElement("video");
    v.muted = true;
    v.playsInline = true;
    v.preload = "auto";
    v.src = url;
    await new Promise<void>((ok, fail) => {
      v.onloadedmetadata = () => ok();
      v.onerror = () => fail(new Error("This video can't be opened here."));
    });
    const secs = v.duration;
    if (!Number.isFinite(secs) || secs <= 0) throw new Error("This video can't be opened here.");
    if (secs > CLIP_MAX_SECONDS + 0.5) throw new Error(TOO_LONG);
    await new Promise<void>((ok, fail) => {
      v.onseeked = () => ok();
      v.onerror = () => fail(new Error("This video can't be opened here."));
      v.currentTime = Math.min(0.5, secs / 4);
    });
    const size = { w: v.videoWidth, h: v.videoHeight };
    if (!size.w || !size.h) throw new Error("This video can't be opened here.");
    const full = await encode(v, FULL_EDGE, FULL_MAX_BYTES, size);
    const thumb = await encode(v, THUMB_EDGE, THUMB_MAX_BYTES, size);
    return {
      full: full.blob,
      thumb: thumb.blob,
      w: size.w,
      h: size.h,
      clip: { secs: Math.round(secs * 10) / 10, type: video.type },
      video,
      shrunk,
      ...(takenAt !== undefined ? { takenAt } : {}),
    };
  } finally {
    URL.revokeObjectURL(url);
  }
}

/**
 * A picture of yourself: cut square around `fx`, `fy` (0 to 1, the middle by default), shrunk to FACE_EDGE,
 * redrawn on a canvas (which drops the file's metadata) and kept under FACE_MAX_BYTES.
 */
export async function prepareFace(file: File, fx = 0.5, fy = 0.5): Promise<Blob> {
  if (!file.type.startsWith("image/")) throw new Error("That isn't a picture. Pick a photo instead.");
  const src = await decode(file);
  const s = src as { width: number; height: number };
  const side = Math.min(s.width, s.height);
  const sx = Math.round((s.width - side) * Math.min(1, Math.max(0, fx)));
  const sy = Math.round((s.height - side) * Math.min(1, Math.max(0, fy)));
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = Math.min(FACE_EDGE, side);
  canvas.getContext("2d")!.drawImage(src, sx, sy, side, side, 0, 0, canvas.width, canvas.height);
  for (const q of [0.85, 0.75, 0.6, 0.45, 0.3]) {
    const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, "image/jpeg", q));
    if (blob && blob.size <= FACE_MAX_BYTES) return blob;
  }
  throw new Error("That picture didn't work. Try another one.");
}
