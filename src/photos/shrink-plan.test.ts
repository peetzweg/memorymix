import assert from "node:assert/strict";
import { test } from "node:test";
import { CLIP_MAX_BYTES, CLIP_MAX_SECONDS, CLIPS_PER_PERSON, FACE_MAX_BYTES, MEDIA_MAX_BYTES, PER_PERSON_DEFAULT, PHOTO_MAX_BYTES } from "../core/mix";
import { KEPT_AUDIO_MAX_BPS, OVERSHOOT, retryBitrate, sendAsIs, SHRINK_VIDEO_BPS, shrinkFrameRate, shrinkSize, shrunkBytes, videoBitrate } from "./shrink-plan";

const MB = 1_000_000;

test("size: inside 1920 × 1080 lying down or 1080 × 1920 standing up, never larger, always even", () => {
  assert.deepEqual(shrinkSize(3840, 2160), { w: 1920, h: 1080 });
  assert.deepEqual(shrinkSize(2160, 3840), { w: 1080, h: 1920 });
  assert.deepEqual(shrinkSize(1920, 1080), { w: 1920, h: 1080 });
  assert.deepEqual(shrinkSize(1280, 720), { w: 1280, h: 720 });
  // Odd sizes round down, so it never grows.
  assert.deepEqual(shrinkSize(1279, 719), { w: 1278, h: 718 });
  // 4:3 from a phone's photo-shaped video, both ways; a square one; a wide one.
  assert.deepEqual(shrinkSize(4032, 3024), { w: 1440, h: 1080 });
  assert.deepEqual(shrinkSize(3024, 4032), { w: 1080, h: 1440 });
  assert.deepEqual(shrinkSize(1440, 1440), { w: 1080, h: 1080 });
  assert.deepEqual(shrinkSize(2560, 1080), { w: 1920, h: 810 });
  // Pixels that aren't quite square (as one test file had) still fit the box.
  assert.deepEqual(shrinkSize(1080, 1922), { w: 1078, h: 1920 });
});

test("frame rate: 60 becomes 30 and 50 becomes 25; 30 and under stay as they are", () => {
  assert.equal(shrinkFrameRate(30), undefined);
  assert.equal(shrinkFrameRate(29.97), undefined);
  assert.equal(shrinkFrameRate(25), undefined);
  assert.equal(shrinkFrameRate(24), undefined);
  assert.equal(shrinkFrameRate(31), undefined);
  assert.equal(shrinkFrameRate(60), 30);
  assert.equal(shrinkFrameRate(59.94), 29.97);
  assert.equal(shrinkFrameRate(50), 25);
  assert.equal(shrinkFrameRate(120), 30);
  assert.equal(shrinkFrameRate(240), 30);
});

test("bitrate: 4 Mbit/s at 1080p either way up, less for fewer pixels, never far above the footage's own", () => {
  assert.equal(videoBitrate(1920, 1080), SHRINK_VIDEO_BPS);
  assert.equal(videoBitrate(1080, 1920), SHRINK_VIDEO_BPS);
  assert.equal(videoBitrate(1280, 720), Math.round(SHRINK_VIDEO_BPS * (1280 * 720) / (1920 * 1080)));
  // An iPhone's 4K HEVC at 40 Mbit/s: the full 4.
  assert.equal(videoBitrate(1920, 1080, { bps: 40 * MB, codec: "hevc" }), SHRINK_VIDEO_BPS);
  // A video sent on by a messenger, already small: it doesn't grow much.
  assert.equal(videoBitrate(1920, 1080, { bps: 1.5 * MB, codec: "avc" }), 1.8 * MB);
  assert.equal(videoBitrate(1920, 1080, { bps: 1.5 * MB, codec: "hevc" }), 3 * MB);
  assert.equal(videoBitrate(640, 360, { bps: 100_000, codec: "avc" }), 500_000);
});

test("the cap: 30 seconds shrunk, with the loudest kept sound and the encoder's overshoot, fit CLIP_MAX_BYTES", () => {
  assert.equal(CLIP_MAX_BYTES, 20 * MB);
  // The longest a video may be (30 s and the half second the app lets through).
  assert.ok(shrunkBytes(CLIP_MAX_SECONDS + 0.5) * OVERSHOOT <= CLIP_MAX_BYTES, String(shrunkBytes(CLIP_MAX_SECONDS + 0.5)));
  // "About 15 MB for 30 seconds": the picture and a phone's usual 192 kbit/s sound. Measured: 15.77 MB.
  const usual = (30 * (SHRINK_VIDEO_BPS + 192_000)) / 8;
  assert.ok(usual > 15 * MB && usual < 16 * MB, String(usual));
  assert.ok(KEPT_AUDIO_MAX_BPS >= 256_000);
});

test("one more try asked for less: what comes out at the new rate fits, even if the encoder overshoots again by as much", () => {
  for (const got of [20_500_000, 24 * MB, 40 * MB]) {
    const bitrate = retryBitrate(SHRINK_VIDEO_BPS, got);
    assert.ok(bitrate < SHRINK_VIDEO_BPS);
    // The same overshoot (got / what was asked), at the new rate.
    const again = ((30 * bitrate) / 8) * (got / ((30 * SHRINK_VIDEO_BPS) / 8));
    assert.ok(again <= CLIP_MAX_BYTES, `${got}: ${again}`);
  }
});

test("can't shrink here: the original goes if it is a type the mix takes and under the cap; otherwise it's refused", () => {
  assert.equal(sendAsIs("video/mp4", 8 * MB), true);
  assert.equal(sendAsIs("video/quicktime", 12 * MB), true);
  assert.equal(sendAsIs("video/webm", CLIP_MAX_BYTES), true);
  assert.equal(sendAsIs("video/mp4", CLIP_MAX_BYTES + 1), false);
  assert.equal(sendAsIs("video/quicktime", 150 * MB), false);
  assert.equal(sendAsIs("video/x-msvideo", 1 * MB), false);
  assert.equal(sendAsIs("video/mp4", 0), false);
});

test("the room: ten people, every photo and two videos each at the largest sizes, fit with 246 MB to spare", () => {
  const person = (PER_PERSON_DEFAULT - CLIPS_PER_PERSON) * PHOTO_MAX_BYTES + CLIPS_PER_PERSON * (CLIP_MAX_BYTES + PHOTO_MAX_BYTES) + FACE_MAX_BYTES;
  assert.equal(10 * person, 653_500_000);
  assert.equal(Math.floor((MEDIA_MAX_BYTES - 10 * person) / MB), 246);
  // Thirteen such people fit; with three videos each, ten still would (853.5 MB, the old guarantee).
  assert.equal(Math.floor(MEDIA_MAX_BYTES / person), 13);
  const three = (PER_PERSON_DEFAULT - 3) * PHOTO_MAX_BYTES + 3 * (CLIP_MAX_BYTES + PHOTO_MAX_BYTES) + FACE_MAX_BYTES;
  assert.ok(10 * three <= MEDIA_MAX_BYTES, String(10 * three));
});
