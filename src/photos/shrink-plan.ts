import { CLIP_MAX_BYTES, CLIP_MAX_SECONDS, CLIP_TYPES } from "../core/mix";

/**
 * How a picked video is made smaller on the phone before it is sent: the numbers and the choices, as plain functions
 * a test can check without a browser. src/photos/shrink.ts does the work, with Mediabunny.
 *
 * Every video is made again as H.264 picture and AAC sound in an MP4: every TV, stick and laptop plays that, while
 * the HEVC in an iPhone's .mov doesn't play in Chrome on many of them. It is at most 1080p and 30 frames a second,
 * at a bitrate that still looks good on a TV from the couch: 30 seconds come to about 16 MB, where the phone's own
 * file can be 150 MB. Made again, it also carries nothing the phone wrote into the file (where it was taken, which
 * phone), the way a photo redrawn on a canvas doesn't (src/photos/prepare.ts).
 */

/** The picture fits inside 1920 × 1080 lying down or 1080 × 1920 standing up. A smaller one stays its size. */
export const SHRINK_LONG_EDGE = 1920;
export const SHRINK_SHORT_EDGE = 1080;
/** Faster footage is halved (60 becomes 30, 50 becomes 25): a TV shows it as well, for half the bits. */
export const SHRINK_MAX_FPS = 30;
/**
 * The picture's bitrate at 1080p, constant. Measured in Chrome on a Mac on 30 s of real 4K footage, shaken and
 * grained like a phone's (VMAF, the 1080p TV model): 3.5 Mbit/s scored 85, 4 scored 87, 4.5 scored 89, 6 scored 92.
 * Steady, detailed footage scored 81 at 3.5 and 83 at 4; 1080p60 from a phone scored 94 at 4. 4 Mbit/s is the step
 * before the gains flatten, and it keeps 30 seconds near 15 MB. Constant, not variable: the encoders here made the same file either way, and phone encoders keep
 * closer to a constant one.
 */
export const SHRINK_VIDEO_BPS = 4_000_000;
/** Sound that has to be made again (not AAC, or more than two channels) becomes AAC stereo at this rate. */
export const SHRINK_AUDIO_BPS = 128_000;
/** AAC sound is kept as it is (phones record 96 to 256 kbit/s). Counted up to this much in CLIP_MAX_BYTES. */
export const KEPT_AUDIO_MAX_BPS = 320_000;
/** Phone encoders may go over the bitrate they were asked for. CLIP_MAX_BYTES leaves this much on top. */
export const OVERSHOOT = 1.2;
/** The MP4 around the picture and the sound, measured: 0.1%. */
const CONTAINER = 1.01;

/**
 * A picked file bigger than this isn't tried. 30 seconds from a phone is at most about 220 MB (4K at 60 frames,
 * H.264); only ProRes or RAW footage is bigger, and browsers can't read those.
 */
export const PICK_MAX_BYTES = 1_000_000_000;

/** The most a shrunk video of `secs` seconds may weigh, before any overshoot. */
export const shrunkBytes = (secs: number) => Math.ceil(((secs * (SHRINK_VIDEO_BPS + KEPT_AUDIO_MAX_BPS)) / 8) * CONTAINER);

/** The sentences a person reads. App.tsx (`plainError`) knows them. */
export const TOO_LONG = `Videos can be ${CLIP_MAX_SECONDS} seconds at most. Trim it in your photos app, then add it again.`;
export const TOO_BIG_TO_SEND = "This video is too big to send from this phone. Try a shorter one.";
export const TOO_BIG = "That video is too big. Try a shorter one.";
export const STOPPED = "The video stopped while it was getting ready. Keep Memory Mix open and add it again.";

/**
 * This phone can't make the video smaller: no WebCodecs, a picture it can't read (HEVC on some Android phones), no
 * H.264 encoder, sound it would have to drop, or the work failed while the page was in front. The original may be
 * sent instead (`sendAsIs`).
 */
export class CantShrink extends Error {
  readonly cantShrink = true;
}

/** The size a picture of `w` × `h` is made at: inside the box, never larger, even (encoders want that). */
export function shrinkSize(w: number, h: number): { w: number; h: number } {
  const scale = Math.min(1, SHRINK_LONG_EDGE / Math.max(w, h), SHRINK_SHORT_EDGE / Math.min(w, h));
  const even = (n: number) => Math.max(2, 2 * Math.floor(n / 2 + 1e-6));
  return { w: even(w * scale), h: even(h * scale) };
}

/** The frame rate to make, or undefined to keep the footage's own (it may vary from frame to frame). */
export function shrinkFrameRate(fps: number): number | undefined {
  if (!(fps > SHRINK_MAX_FPS + 1)) return undefined;
  return fps / 2 <= SHRINK_MAX_FPS + 1 ? fps / 2 : SHRINK_MAX_FPS;
}

/**
 * The picture's bitrate at `w` × `h`: SHRINK_VIDEO_BPS at 1080p, less for fewer pixels. Never far above what the
 * footage had: a small file made again at a higher rate only grows. H.264 needs about twice what HEVC, VP9 or AV1
 * need for the same picture.
 */
export function videoBitrate(w: number, h: number, source?: { bps: number; codec: string | null }): number {
  let bps = SHRINK_VIDEO_BPS * Math.min(1, (w * h) / (SHRINK_LONG_EDGE * SHRINK_SHORT_EDGE));
  if (source && source.bps > 0) bps = Math.min(bps, source.bps * (source.codec === "avc" ? 1.2 : 2));
  return Math.round(Math.max(500_000, bps));
}

/** A video came out `got` bytes, over CLIP_MAX_BYTES: the bitrate for the one more try, with room to spare. */
export const retryBitrate = (bitrate: number, got: number) => Math.floor((bitrate * CLIP_MAX_BYTES * 0.85) / got);

/** The phone couldn't shrink it: the file goes as it is if the mix takes it as it is (its type and size). */
export const sendAsIs = (type: string, bytes: number) => (CLIP_TYPES as readonly string[]).includes(type) && bytes > 0 && bytes <= CLIP_MAX_BYTES;
