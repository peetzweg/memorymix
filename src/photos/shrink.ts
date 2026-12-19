import { ALL_FORMATS, BlobSource, BufferTarget, Conversion, Input, Mp4OutputFormat, Output, Quality, type InputAudioTrack, type InputVideoTrack } from "mediabunny";
import { CLIP_MAX_BYTES, CLIP_MAX_SECONDS } from "../core/mix";
import { CantShrink, retryBitrate, SHRINK_AUDIO_BPS, shrinkFrameRate, shrinkSize, STOPPED, TOO_LONG, videoBitrate } from "./shrink-plan";

/**
 * A picked video made smaller on the phone, with Mediabunny and the browser's own encoders (WebCodecs): the
 * numbers and why are in src/photos/shrink-plan.ts. Loaded only when a video is picked, like the film maker.
 *
 * It runs on the page, not in a worker: the encoding itself happens off the page in the browser's codecs, and the
 * page is only busy for a moment while a file is opened (about 0.2 s on a Mac).
 *
 * A phone that puts the page away (another app, the screen going off) may stop the browser's codecs or freeze them.
 * The screen is kept on while it works where the browser lets it, and the work starts over once the page is back,
 * twice at most; then the person is asked to keep the app open. A failure while the page stayed in front means this
 * phone can't do it (`CantShrink`): the original may be sent instead.
 */

export interface Shrunk {
  video: Blob;
  /** When it was recorded, if the file says so (ms since the epoch). */
  takenAt?: number;
}

/** No progress for this long while the page is in front: the codecs are stuck. */
const STALL_MS = 20_000;
/** Tries after the page was put away or got stuck, before the person is asked to keep it open. */
const TRIES = 3;

/** This go failed in a way another go may not: the page was put away, the codecs got stuck, or frames went missing. */
class Again extends Error {
  constructor(
    message: string,
    readonly away: boolean,
  ) {
    super(message);
  }
}

const hidden = () => typeof document !== "undefined" && document.hidden;
const whenVisible = () =>
  new Promise<void>((resolve) => {
    if (!hidden()) return resolve();
    const seen = () => {
      if (hidden()) return;
      document.removeEventListener("visibilitychange", seen);
      resolve();
    };
    document.addEventListener("visibilitychange", seen);
  });

/** Keep the screen on while the video is made; the browser drops the lock when the page is away, so take it again on return. */
function stayAwake(): () => void {
  const wake = (navigator as Navigator & { wakeLock?: WakeLock }).wakeLock;
  if (!wake) return () => {};
  let lock: WakeLockSentinel | undefined;
  let done = false;
  const take = () => {
    if (done || hidden() || (lock && !lock.released)) return;
    wake.request("screen").then(
      (l) => (done ? void l.release().catch(() => {}) : (lock = l)),
      () => {},
    );
  };
  document.addEventListener("visibilitychange", take);
  take();
  return () => {
    done = true;
    document.removeEventListener("visibilitychange", take);
    void lock?.release().catch(() => {});
  };
}

/** When the file says it was recorded: the phone's own tag first, then the file's creation time. */
async function recordedAt(input: Input): Promise<number | undefined> {
  const tags = await input.getMetadataTags().catch(() => undefined);
  const t = (tags?.date ?? tags?.creationTime ?? undefined)?.getTime();
  // Some phones write 0, 1904 or 1970 when they don't know.
  return t !== undefined && t > Date.UTC(2000, 0, 1) && t < Date.now() + 86_400_000 ? t : undefined;
}

/** The sound to keep: AAC as it is if there is some (an iPhone may add a second, spatial track no browser reads), else the first sound this browser can read. */
async function pickSound(tracks: InputAudioTrack[]): Promise<{ track: InputAudioTrack; copy: boolean } | undefined> {
  for (const t of tracks) if ((await t.getCodec()) === "aac" && (await t.getNumberOfChannels()) <= 2) return { track: t, copy: true };
  for (const t of tracks) if (await t.canDecode().catch(() => false)) return { track: t, copy: false };
  return undefined;
}

interface Plan {
  /** The footage's length: what comes out must be as long. */
  secs: number;
  w: number;
  h: number;
  /** The picture as it stands (rotation applied), for the full-frame crop that sends HDR through a canvas. */
  upright: { w: number; h: number };
  /** Frames a second that come out. */
  fps: number;
  frameRate?: number;
  hdr: boolean;
  hasSound: boolean;
}

/** One go at it. Rejects with `Again` if another go may work, `CantShrink` if this phone can't do it. */
async function convertOnce(file: Blob, plan: Plan, bitrate: number, onProgress?: (p: number) => void): Promise<Blob> {
  const input = new Input({ source: new BlobSource(file), formats: ALL_FORMATS });
  try {
    const picture = await input.getPrimaryVideoTrack();
    const sound = await pickSound(await input.getAudioTracks());
    // A video never loses its sound without a word: the original goes instead, or the person is told.
    if (plan.hasSound && !sound) throw new CantShrink("can't read its sound");
    const make = async (bitrateMode: "constant" | "variable") => {
      const output = new Output({ format: new Mp4OutputFormat({ fastStart: "in-memory" }), target: new BufferTarget() });
      const conversion = await Conversion.init({
        input,
        output,
        showWarnings: false,
        // Nothing of the phone's file is written into the new one: no place, no phone, no time.
        tags: { creationTime: null },
        video: (t: InputVideoTrack) =>
          t !== picture
            ? { discard: true }
            : {
                codec: "avc",
                width: plan.w,
                height: plan.h,
                fit: "fill",
                frameRate: plan.frameRate,
                quality: new Quality({ bitrate, bitrateMode }),
                // Turned upright in the picture itself, not by a note in the file some players ignore.
                allowTransformationMetadata: false,
                forceTranscode: true,
                // HDR (an iPhone's HLG, HDR10): through a canvas, which makes it SDR the way the browser shows it. Without a
                // transform Mediabunny would hand the 10-bit frames straight to the encoder, which writes washed-out
                // 8-bit "HLG" that only some players understand. A crop of the whole picture is that transform.
                ...(plan.hdr ? { crop: { left: 0, top: 0, width: plan.upright.w, height: plan.upright.h } } : {}),
              },
        audio: (t: InputAudioTrack) =>
          t !== sound?.track ? { discard: true } : sound.copy ? {} : { codec: "aac", numberOfChannels: 2, quality: new Quality({ bitrate: SHRINK_AUDIO_BPS }) },
      });
      const lost = conversion.discardedTracks.filter((d) => d.reason !== "discarded_by_user");
      return { output, conversion, lost };
    };
    let made = await make("constant");
    // An encoder that only knows a variable bitrate.
    if (made.lost.some((d) => d.track === picture && d.reason === "no_encodable_target_codec")) made = await make("variable");
    const { output, conversion, lost } = made;
    if (lost.length) throw new CantShrink(`can't make ${lost.map((d) => `${d.track.type}: ${d.reason}`).join(", ")}`);
    if (!conversion.isValid) throw new CantShrink("nothing to make");

    // Watched while it works: put away, or no progress for STALL_MS while in front.
    let away = hidden();
    let stuck = false;
    let last = Date.now();
    const seen = () => {
      if (hidden()) away = true;
      else last = Date.now();
    };
    document.addEventListener("visibilitychange", seen);
    const watch = setInterval(() => {
      if (hidden()) return void (last = Date.now());
      if (Date.now() - last > STALL_MS) {
        stuck = true;
        void conversion.cancel();
      }
    }, 1000);
    conversion.onProgress = (p) => {
      last = Date.now();
      onProgress?.(p);
    };
    try {
      await conversion.execute();
    } catch (e) {
      if (away) throw new Again(`put away: ${String(e)}`, true);
      if (stuck) throw new Again(`no progress for ${STALL_MS / 1000} s`, false);
      throw new CantShrink(String(e));
    } finally {
      clearInterval(watch);
      document.removeEventListener("visibilitychange", seen);
    }
    const buffer = (output.target as BufferTarget).buffer;
    if (!buffer?.byteLength) throw new CantShrink("came out empty");
    const video = new Blob([buffer], { type: "video/mp4" });
    // A codec that lost frames on the way (it happens when a page is frozen) makes a shorter or jerky video without a
    // word, and the sound, copied as it is, hides it in the file's length. So the picture itself is counted.
    const check = new Input({ source: new BlobSource(video), formats: ALL_FORMATS });
    const { secs, frames } = await check
      .getPrimaryVideoTrack()
      .then(async (t) => ({ secs: (await t?.computeDuration()) ?? 0, frames: (await t?.computePacketStats())?.packetCount ?? 0 }))
      .finally(() => check.dispose());
    if (secs < plan.secs - Math.max(0.5, plan.secs * 0.05) || frames < plan.secs * plan.fps * 0.8)
      throw new Again(`came out ${secs.toFixed(1)} s and ${frames} frames of ${plan.secs.toFixed(1)} s`, away);
    return video;
  } finally {
    input.dispose();
  }
}

/**
 * Make a picked video small enough to send (CLIP_MAX_BYTES), upright, SDR, H.264 and AAC in an MP4.
 * Throws a plain sentence when it is too long, `CantShrink` when this phone can't do it.
 */
export async function shrinkClip(file: Blob, onProgress?: (p: number) => void): Promise<Shrunk> {
  const input = new Input({ source: new BlobSource(file), formats: ALL_FORMATS });
  let plan: Plan;
  let bitrate: number;
  let takenAt: number | undefined;
  try {
    const picture = await input.getPrimaryVideoTrack().catch(() => null);
    if (!picture) throw new CantShrink("no picture this can read");
    const secs = await input.computeDuration();
    // Said before any work: a long video isn't made smaller to be refused after.
    if (secs > CLIP_MAX_SECONDS + 0.5) throw new Error(TOO_LONG);
    if (typeof VideoDecoder === "undefined" || typeof VideoEncoder === "undefined") throw new CantShrink("no WebCodecs");
    takenAt = await recordedAt(input);
    const rotation = await picture.getRotation();
    const [pw, ph] = [await picture.getSquarePixelWidth(), await picture.getSquarePixelHeight()];
    const upright = rotation % 180 ? { w: ph, h: pw } : { w: pw, h: ph };
    const size = shrinkSize(upright.w, upright.h);
    const fps = (await picture.computeFrameRateMetrics()).bestGuessFrameRate;
    const stats = await picture.computePacketStats(300).catch(() => undefined);
    plan = { secs, ...size, upright, fps: shrinkFrameRate(fps) ?? fps, frameRate: shrinkFrameRate(fps), hdr: await picture.hasHighDynamicRange(), hasSound: (await input.getAudioTracks()).length > 0 };
    bitrate = videoBitrate(size.w, size.h, stats ? { bps: stats.averageBitrate, codec: await picture.getCodec() } : undefined);
  } catch (e) {
    if (e instanceof CantShrink || (e as Error).message === TOO_LONG) throw e;
    // Mediabunny couldn't read the file: maybe the browser can, as it is.
    throw new CantShrink(String(e));
  } finally {
    input.dispose();
  }

  const awake = stayAwake();
  try {
    let tries = 0;
    let wentAway = false;
    let retried = false;
    for (;;) {
      let video: Blob;
      try {
        video = await convertOnce(file, plan, bitrate, onProgress);
      } catch (e) {
        if (!(e instanceof Again)) throw e;
        console.warn("making the video smaller again:", e.message);
        wentAway ||= e.away;
        // Put away every time: the person is asked to keep the app open. Stuck or short in front: this phone can't.
        if (++tries >= TRIES) throw wentAway ? new Error(STOPPED) : new CantShrink(e.message);
        // Codecs that hiccuped in front get a moment to settle before the next go.
        if (!e.away) await new Promise((r) => setTimeout(r, 2000 * tries));
        await whenVisible();
        continue;
      }
      if (video.size <= CLIP_MAX_BYTES) return { video, ...(takenAt !== undefined ? { takenAt } : {}) };
      // The encoder went well over what it was asked for: once more, asked for less.
      if (retried) throw new CantShrink(`still ${video.size} bytes`);
      retried = true;
      bitrate = retryBitrate(bitrate, video.size);
    }
  } finally {
    awake();
  }
}
