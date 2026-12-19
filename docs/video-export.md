# Exporting the show as a video, on the device

Research notes, 2026-12-06. Question: can Memory Mix turn its own slideshow into an mp4 (1920 x 1080 and 1080 x 1920) on the person's device, with no rendering server?

How to read the source marks:
- **[probed]**: I ran it on this machine (macOS, Google Chrome 158.0.8127.108 and Playwright's WebKit build, which reports itself as Safari 27.2, both driven by playwright-core from the project). The probe scripts are throwaway files in the session scratchpad.
- **[primary]**: specs, MDN or browser-compat-data (BCD, main branch at the 2026-12-04 commit), browser release notes, bug trackers, a library's own docs or npm entry.
- **[write-up]**: someone else's article.
- **couldn't confirm**: I found no current, trustworthy answer.

## Built: steps 0 and 1 (2026-12-11)

Steps 0 and 1 are built; step 2 and the stopgap are not. Where the notes below were wrong, they are corrected in place and marked *(corrected 2026-12-11)*.

What building it showed, in Google Chrome 159.0.8154.59 on this Mac, with no flags and no trial token:
- **The real show draws.** Cooper, the splots (SVG `clipPath` pictures), the SpotMap canvas with its `clip-path: path()`, the WorldMap canvas while it tells the route *(2026-12-11: the closing map no longer draws a route; it stands still and its dots pop in, about 1 to 3.5 s, see `closingMapMs` in `src/map/stops.ts`)*, drifting photos, upright photos, a playing `<video>`, the opening with its greetings, the tiles and the end card all came through.
- **Child `<canvas>` elements, `<video>` and web fonts are captured.** The earlier failure with a child canvas was the probe's timing.
- **A child `<canvas>` lands in the wrong place unless it has a transform of its own.** *(corrected 2026-12-11)* Chrome 159 draws it at the corner of its nearest transformed (or `contain: paint`) box, or of the drawn element when there is none, and drops its own offset inside that box; it is still clipped to where it should be. The closing map came out 64 px left and 160 px up, cut off at the bottom and right, and a photo's place map shifted by half its zoom once the zoom had ended (while it zooms it has a transform and is right). `src/export/film.css` gives every canvas in the video `translate: 0 0`, which fixes both and changes nothing else. `<img>` and `<video>` are placed correctly. An earlier video also had the closing map's dots and names four times too large, drawn for its on-screen size in the small preview; `layoutSize` (`src/map/land.ts`) had already fixed that.
- **The same file on any screen.** *(2026-12-11)* Everything but the maps is drawn at one pixel per CSS px whatever the display, but the maps sized their bitmaps by `devicePixelRatio`, so a video made on a MacBook (2x) differed from one made at 1x on every map screen (same picture, different anti-aliasing). In a video the maps now draw at 1x (`pixelRatio` in `src/map/land.ts`); made at 1x and 2x, the two files decode to the same frames and the same sound, and differ only in their creation time.
- **The maps' lengths.** *(2026-12-11)* A photo with a place map now keeps its white part 7.6 s (`WHITE_MAP_MS`; it was 5.4 s): the zoom is longer and the names need time to be read. The closing map takes `closingMapMs` (about 1 to 3.5 s, it was 6 to 14 s) and then `MAP_REST_MS`. The video takes both from `src/show/plan.ts` and `src/map/stops.ts`, like the show. The demo video came out 196.53 s against a plan of 196.42 s. The place map's extra pictures (its closer zoom levels and its names) are canvases too, and `translate: 0 0` places them right. Frames pulled from the video match the live show.
- **Scaling is fine; hiding is not.** The canvas can sit inside a `transform: scale()` wrapper, in a 1 px box with `overflow: hidden`, at `opacity: 0` or behind the page (`z-index: -1`). It draws nothing when it is moved off screen (`left: -30000px`, drawn transparent) or has `visibility: hidden` (no paint event, then "No cached paint record"). The app shows it as a small live preview in the tray.
- **Animations** are both Web Animations (`el.animate`, most of the show) and CSS keyframes. `host.getAnimations({ subtree: true })` finds both, and they are paused and given `currentTime` each frame.
- **Speed:** limited by the 60 Hz paint, about 1.9x real time at 30 fps: the 185 s demo took about 96 s, at either size.
- **Size:** at Mediabunny's `QUALITY_HIGH`, the show comes out near 0.7 Mbit/s (16 MB for the 185 s demo at 1920 x 1080), not 8 Mbit/s: it is mostly still pictures.
- **Mediabunny** is pinned at 1.66.5 (MPL-2.0). Only the parts used are bundled, in a chunk loaded when making starts: 246 KB, 64 KB gzipped, together with the frame loop. The app's first load grew by 3.7 KB gzipped (the tray and the clock). The service worker still precaches that chunk after install, in the background.
- **Ten minutes:** a 595 s show at 1920 x 1080 took 304 s to make on this Mac, peaked at about 104 MB of JS heap, and came out at 42 MB. Sound and picture were still in step to within one frame at the last clip, 8.5 minutes in.
- **The Globe map isn't part of the show**; only SpotMap (a photo's place) and WorldMap (the closing map) are.

Where it lives:
- `src/show/clock.ts`: the clock the show runs on. Live, it is the wall clock; for the video, a virtual clock steps through time, runs due timers, and waits (`hold`) for pictures, map land and video seeks.
- `src/export/plan.ts`: how long each part of the show lasts when it plays by itself.
- `src/export/film.ts`: the frame loop, sound and mp4. `src/export/target.ts`: where the file goes. `src/app/Film.tsx`: the word and the tray.

## Recommendation

**Answer:** yes. On Chromium today, and on Safari and Firefox with more work.

Two findings shaped the plan:
- **HTML-in-canvas works in stock Chrome 158 on this Mac.** [probed]
  - I drew a live DOM subtree into a canvas with `drawElementImage` and it worked, with no flag and no trial token.
  - It kept CSS `filter: blur()`, and it kept a CSS animation that I had paused and moved to a set time through the Web Animations API.
  - I passed the canvas to WebCodecs and got 60 frames at 1920 x 1080 in about 1 s, including the H.264 encode.
  - So on Chromium the existing DOM show can be rendered frame by frame without drawing it a second time.
- **Safari already has the encoder; it lacks HTML-in-canvas.** [probed + primary]
  - On Safari 26 and later, including iOS, `VideoEncoder` and `AudioEncoder` both exist, and H.264 at 1080 x 1920 and AAC both report as supported.
  - HTML-in-canvas is the missing piece there. WebKit's standards position has leaned towards "support" since 2026-08 but hadn't been filed as of 2026-12-05, and Mozilla has said it is opposed.

### Step 0: make the show a function of time (about 3 to 5 days)

Every option except screen recording needs this step.

**Today the show is driven by the clock on the wall:**
- `setTimeout` advances slides (in `src/show/index.tsx`).
- Web Animations (`el.animate` in `Photo.tsx` and `Opening.tsx`) and a few CSS keyframes do the drift, the fades and the caption entrance. *(corrected 2026-12-11: the note said CSS keyframes only; the line numbers here were stale and are left out.)*
- The two maps in the show, SpotMap and WorldMap, animate themselves with `requestAnimationFrame` from `performance.now()`. *(corrected 2026-12-11: the Globe is not in the show.)*
- Videos play in real time.

**The change:**
1. Build a plain `timeline(slides)` that lists each segment with its start time and length, using the existing `slideMs`, `interludeMs` and `CLOSING_MS`.
2. Give the show a `clock` prop. The live player keeps the wall clock; the exporter steps a virtual one.
3. Let the maps take a time `t` and draw that frame. Their draw code stays the same; only the rAF loop moves out.

The live show gets better for it too: seeking and pausing become one code path.

### Step 1, ship first: "Save as video" in Chromium, rendered from the DOM (about 1.5 to 2.5 weeks after step 0)

**How it works:**
- Mount the show inside `<canvas content="drawable">` at exactly 1920 x 1080 or 1080 x 1920 CSS px.
- For each frame:
  1. Set the clock to `t`.
  2. Set `currentTime` on each running CSS animation (`document.getAnimations()`).
  3. Seek each `<video>`.
  4. Wait for the canvas `paint` event.
  5. Call `drawElementImage`.
  6. Make a `VideoFrame` and encode it.
- Mix the sound from the clips in an `OfflineAudioContext`, encode it to AAC, and mux everything to mp4 with Mediabunny.

**Where it runs:** desktop Chrome, Edge and other Chromium browsers. Android Chrome and GrapheneOS Vanadium are likely but unprobed.

**Be honest in the UI:** "Works in Chrome on a computer. Keep this tab open."

**Risks:**
- The API was renamed in Chrome 150 and again in 155. Its shipping status (shipped, or still a trial) couldn't be confirmed from a release note.
- Some content didn't make it into the snapshot in my probe (see section 3).

### Step 2, the proper version everywhere: a canvas renderer with the same encoder (about 3 to 5 weeks)

**What it adds:** a second renderer that draws each frame with Canvas 2D: photos, the blurred fill, the drift, crossfades, captions, cards, the tiling, and the two maps (whose draw code is already canvas). It sits on the same encoder and muxer as step 1.

**Where it runs:** Safari 26+ (macOS and iOS), Firefox 130+ desktop, and Chromium as a fallback.

**What keeps it in step with the DOM show:**
- Both renderers read the same `timeline()`.
- Both read the same layout function, `layout(slide, w, h)`, which returns the boxes for the photo, fill and caption.
- That layout function has to move out of CSS (see "Upright" below).

**This is a real second renderer, and it is the main ongoing cost:** every visual change to the show has to be made twice. Step 1 avoids that on Chromium, and if WebKit ships HTML-in-canvas, step 2 may never need to cover Safari.

**What I would not do:**
- **ffmpeg.wasm:** it adds about 10 MB gzipped and a GPL core, and it does nothing that WebCodecs plus Mediabunny doesn't.
- **SVG `foreignObject` capture libraries:** too slow per frame, and they break on `<video>`, `<canvas>` and Safari.

### The quick stopgap, if something is wanted before the show night (about 2 to 3 days, thrown away later)

**How it works:** record the playing tab with `getDisplayMedia({ preferCurrentTab: true })`, restricted to the show element with Element Capture, into `MediaRecorder` as mp4.

**Where it runs:** desktop Chrome and Edge only.

**Its limits:**
- It runs in real time: 10 minutes of show takes 10 minutes.
- It asks for screen-sharing permission.
- The size is whatever the element is on screen.
- Upright doesn't really work on a laptop.

I would skip it unless the owner wants a video this year and the step 1 spike fails.

## The approaches side by side

| Approach | Platforms (2026-12) | Output | Speed, 10 min show | Sound from clips | What must be built | Main risk |
|---|---|---|---|---|---|---|
| A. Record the tab: `getDisplayMedia` + Element Capture into `MediaRecorder` | Desktop Chrome 132+ and Edge only. Not Android. iOS Safari 27 is listed in BCD, unverified | mp4 (H.264 + AAC, fragmented) in Chrome 126+. Size = on-screen element size, variable frame rate | Real time, 10 min or more | Yes, tab audio | Small: a button, the permission flow and the save step | Permission picker, tab must stay in front, dropped frames, no clean upright output |
| B. Canvas `captureStream()` into `MediaRecorder` | Wherever A's encoder exists, including iOS (MediaRecorder since iOS 14) | As A, but at the canvas size | Real time | Yes, via a Web Audio destination | The full canvas renderer, **and** real-time playback stays fragile | Real time with none of WebCodecs' gains. Dominated by D |
| C. DOM into canvas (HTML-in-canvas) + WebCodecs + Mediabunny | Chromium (works in Chrome 158 and 159 desktop, probed; built 2026-12-11). Not Safari or Firefox | mp4 H.264 + AAC, exact 1920 x 1080 or 1080 x 1920, constant frame rate | Faster than real time on this Mac (about 60 fps of 1080p rendered and encoded in a synthetic probe) | Yes, mixed offline and encoded | Step 0, an off-screen mount, a frame loop and audio mixing. No second renderer | Young API with changing names; exact gaps in what it captures |
| D. Hand-drawn canvas renderer + WebCodecs + Mediabunny | Chrome 94+, Edge, Android Chrome, Safari/iOS 26+ (audio encode needs 26), Firefox 130+ desktop. Not Firefox Android | As C. Firefox has no AAC encoder, so it needs a wasm AAC encoder or WebM/Opus | Faster than real time on a laptop (encode alone: 150 frames of 1080p in 0.9 to 1.2 s). Phones unmeasured | Yes, as C | Step 0 plus a second renderer for everything | Two renderers drifting apart; phone memory and heat |
| E. ffmpeg.wasm | Anywhere with wasm. Fast builds need cross-origin isolation | Anything ffmpeg writes | Slower than WebCodecs (software only) | Yes | Still needs C or D to make the frames | About 10 MB gzipped, GPL, 2 GB memory cap, last release 2025 |
| F. SVG `foreignObject` (html-to-image, modern-screenshot) | Patchy. Safari breaks on fonts and foreignObject | Images, to be fed to D's encoder | Tens to hundreds of ms per frame (couldn't confirm a number) | No, separately | A frame loop, plus workarounds per failure | Misses `<video>`, `<canvas>` and filters; very slow |

## Evidence per approach

### 1. Recording the page as it plays (A)

**Where it works:**
- `getDisplayMedia` runs on desktop Chrome 72+, Firefox 66+ and Safari 13+. It is not supported on Chrome Android or Firefox Android. [primary: BCD `api/MediaDevices.json`]
- BCD now lists iOS Safari 27. Apple's Safari 27 notes only mention a fix for low-quality starts, so couldn't confirm that it captures a tab on iOS. [primary: https://developer.apple.com/documentation/safari-release-notes/safari-27-release-notes]

**Recording only the show, not the page around it:**
- `preferCurrentTab`: Chrome 94+ desktop only. Region Capture (`CropTarget`): Chrome 104+ desktop only. Element Capture (`RestrictionTarget`): Chrome 132+ desktop only. [primary: BCD]
- On this machine, `CropTarget` and `RestrictionTarget` both exist in Chrome 158. [probed]

**Output:**
- `MediaRecorder` writes mp4 (H.264 + AAC-LC, fragmented) in Chrome 126+, shipped June 2024. [primary: https://groups.google.com/a/chromium.org/g/blink-dev/c/p1OMVj1FrMI]
- `isTypeSupported` answered true for `video/mp4;codecs=avc1,mp4a.40.2` in Chrome 158 and in WebKit 27.2. WebKit answered false for WebM with H.264 and for Matroska. [probed]
- Couldn't confirm Firefox's containers from a primary source.

**What it can't do:**
- It is real time by design.
- Resolution is the element's on-screen size times the device pixel ratio (couldn't confirm a hard upper limit). The picture can't be bigger than what is painted, so a 1080 x 1920 upright video on a 1440 x 900 laptop screen is not possible this way without scaling up.
- Frame rate follows the compositor and drops whenever the machine is busy.

**What goes wrong for a person:**
- A share picker appears, and the person can pick the wrong thing.
- "Sharing this tab" banners show.
- Switching tabs or locking the screen stops or degrades the recording.

### 2. Drawing on a canvas and encoding it (B and D)

**WebCodecs support:** [primary: BCD]
- `VideoEncoder` and `VideoDecoder`: Chrome 94, Firefox 130 desktop, Safari 16.4 (iOS 16.4).
- `AudioEncoder` and `AudioDecoder`: Chrome 94, Firefox 130, Safari 26 (iOS 26).
- Firefox for Android has none of them (Mozilla bug 1746557, "Disabled on Android for now").

**What this machine's browsers report:** [probed with `isConfigSupported`]

| Config | Chrome 158 | WebKit 27.2 |
|---|---|---|
| H.264 High (`avc1.640028`) at 1920 x 1080 and 1080 x 1920 | supported | supported |
| VP9 | supported | supported |
| AV1 | supported | supported |
| AAC (`mp4a.40.2`) at 48 kHz stereo | supported | supported |
| Opus | supported | supported |

- Playwright's bundled Chromium (no proprietary codecs) reported H.264 as software only.
- Encode speed with H.264 at 1080p and 8 Mbit/s: 150 synthetic frames took 1.2 s in Chrome and 0.86 s in WebKit. 18,000 frames (10 minutes at 30 fps) would be about 2 to 2.5 minutes of encoding on this Mac, before drawing real photos and decoding clips.
- Phones: couldn't confirm. MDN says H.264 in mp4 is "the most common choice in practice". Check every target with `isConfigSupported` at run time and fall back to 720p. [primary: https://developer.mozilla.org/en-US/docs/Web/API/WebCodecs_API/Codec_selection]

**AAC:**
- MDN says AAC encoding is "not supported in Firefox on any platform, or in any browser on desktop Linux". Safari 26+ supports it. [primary: same MDN page]
- Mediabunny's `@mediabunny/aac-encoder` fills that gap with wasm. [primary: https://mediabunny.dev/guide/supported-formats-and-codecs]

**H.264 licensing:** the app ships no codec, because the browser or OS does the encoding. Couldn't confirm any licensing duty for a web app that only calls WebCodecs; I found none.

**Muxers alive today:** [primary: npm and READMEs, read 2026-12-06]
- **Mediabunny** 1.66.5 (2026-11-26):
  - Licence: MPL-2.0. That is file-level copyleft: fine to bundle in an MIT app if Mediabunny's own files stay unmodified or their changes are shared.
  - Size: tree-shakable, "as small as 5 kB gzipped".
  - Formats: reads and writes MP4, MOV, WebM, MKV and more.
  - Converts input clips (trim, transcode, resize, rotate), and has `canEncode` helpers. That covers decoding the phone clips (mp4, mov, webm) frame by frame.
  - No mobile-specific notes. https://github.com/Vanilagy/mediabunny
- `mp4-muxer` and `webm-muxer` are deprecated in favour of Mediabunny (2025-07-02).
- `mp4box.js` 2.6.0 (2026-11-20, BSD-3) is alive but lower level.

**`captureStream()` into `MediaRecorder` (B):**
- It needs the full canvas renderer anyway, but stays real time with dropped-frame risk.
- Its one advantage is broad support (MediaRecorder exists since iOS 14). D beats it everywhere D runs. B makes sense only as a fallback for Firefox Android.

**What D can't capture for free:**
- Anything the DOM does, unless it is redrawn: text wrapping for captions, `backdrop-filter` on controls (not needed in the video), and CSS `filter` on canvas in Safari (couldn't confirm `ctx.filter` in Safari).
- The show's blurred fill is already "small thumb scaled up" (`src/show/show.css:304-314`). A canvas renderer can copy that trick with a downscale and upscale instead of a blur filter.

**Video clips in D:** decode them with Mediabunny and `VideoDecoder` frame-accurately; don't seek `<video>` elements.
- iPhone `.mov` clips are often HEVC. Decoding HEVC in Chrome depends on the OS and hardware; couldn't confirm per platform. Probe `VideoDecoder.isConfigSupported` per clip and skip or replace a clip that can't be decoded, telling the person.

### 3. Getting the DOM itself into a canvas (C and F)

**HTML-in-canvas, as of 2026-12:**

The API: [primary: https://github.com/WICG/html-in-canvas]
- `<canvas content="drawable">` with children marked `drawable`.
- `ctx.drawElementImage(el, x, y)`, `captureElementImage()` (snapshots that can go to workers), and `onpaint` / `requestPaint()`.

It changed recently: [primary: https://developer.chrome.com/blog/html-in-canvas-ot-changes]
- Chrome 150: `drawElementImage` now returns void.
- Chrome 155: `layoutsubtree` was renamed to `content="drawable"`, and children got the `drawable` attribute.

Rollout:
- Origin trial from Chrome 148, extended, and now said to run through 160. [primary: blink-dev intents, https://groups.google.com/a/chromium.org/g/blink-dev/c/BpWbzJ9P22s]
- A Chrome docs page was summarised in a search as "supported from Chrome 157". Couldn't confirm by reading it.

My probe in Chrome 158, no flags, no token: [probed]
- It needed `content="drawable"` on the canvas and `drawable` on the drawn element. Both error messages said so.
- It captured a red box with `filter: blur(40px)` with soft edges.
- It captured a CSS keyframe animation at a time I set (paused, `currentTime = 5000`) in the right place.
- It did **not** capture a child `<canvas>` that I had drawn on: only the parent's background showed. Couldn't tell whether that was my timing or a limit. *(corrected 2026-12-11: it was timing. Child canvases, including both maps, are captured.)*
- With the canvas scaled down by CSS, nothing but the background was drawn. *(corrected 2026-12-11: wrong. A canvas inside a `transform: scale()` wrapper draws at full size; only off-screen positioning and `visibility: hidden` fail. The element itself is laid out at the output size.)*
- Speed: 60 frames of "set time, wait for paint, draw, encode 1080p H.264" took about 990 ms. That looks capped by the 60 Hz paint, so about 2x real time at 30 fps.
- Not probed: `<video>` children, web fonts *(both captured, 2026-12-11)*, and a hidden or background tab (a paint event needs rendering, so the tab very likely has to stay visible).

Other browsers:
- Mozilla's standards-positions issue has no label, but a Mozilla engineer wrote "we are opposed to encouraging web authors to go down that road" (2025-12-09). [primary: https://github.com/mozilla/standards-positions/issues/1076]
- WebKit said on 2026-08-03 that they would mark it "support" pending objections. As of 2026-12-05 the label wasn't applied. [primary: https://github.com/WebKit/standards-positions/issues/630]

Remotion's client-side renderer already uses it on Chromium and falls back to its own DOM walker elsewhere. [primary: https://www.remotion.dev/docs/client-side-rendering/html-in-canvas]

**SVG `foreignObject` libraries (F):**
- dom-to-image: "Safari is not supported". [primary: README]
- Safari leaves embedded fonts blank on the first draw. [primary: https://bugs.webkit.org/show_bug.cgi?id=219770]
- html2canvas re-implements CSS and lists `filter` as unsupported. [primary: https://html2canvas.hertzen.com/features/]
- `<video>` and `<canvas>` content is not carried through foreignObject serialisation. Couldn't confirm a per-library statement, but none of their docs claim support.
- Each frame re-serialises the DOM and inlines images and fonts again, so it is far too slow for 18,000 frames. Not a path.

### 4. ffmpeg.wasm (E)

- **Versions:** `@ffmpeg/ffmpeg` 0.12.15 and `@ffmpeg/core(-mt)` 0.12.10, last published in 2025. The cores are GPL-2.0-or-later. [primary: npm]
- **Size:** the core is about 31 MB raw and about 10.2 MB gzipped. [measured by the research agent from unpkg, 2026-12-06]
- **Limits:** the FAQ puts a 2 GB cap on input and says it is "a lot slower than native". The multi-thread build is about 2x faster. [primary: https://ffmpegwasm.netlify.app/docs/faq]
- **Cross-origin isolation:** the multi-thread build uses SharedArrayBuffer, which needs it (standard Emscripten behaviour; not stated on the pages read).
  - The app would have to send `Cross-Origin-Opener-Policy: same-origin` and `Cross-Origin-Embedder-Policy: require-corp` (or `credentialless`).
  - Every cross-origin image, iframe or popup would then need CORP/CORS headers, and opener-based flows (sign-in popups) break.
- **What it adds over WebCodecs:** a software encoder where none exists, and odd input formats. Mediabunny plus its wasm AAC encoder covers the realistic gaps at a fraction of the size.

### 5. Saving, staying awake, and how others do it

**Getting the file out:**
- Desktop Chromium: `showSaveFilePicker` exists in Chrome 158 [probed], so the output can stream straight to disk.
- Elsewhere, write to the Origin Private File System (OPFS) while rendering, so 300 MB never sits in memory, then hand over the `File`.
  - Mediabunny can write to a stream.
  - Safari added `createWritable()` on OPFS files in Safari 26. [primary: https://bugs.webkit.org/show_bug.cgi?id=254726]
- Phones: `navigator.share({ files: [file] })` opens the share sheet. On iOS that offers "Save Video" into Photos (an iOS 16 report says video sharing worked). [write-up: https://developer.apple.com/forums/thread/729782]
- Chromium caps shared file bytes per platform in `share_service_impl.cc`. Couldn't confirm the Android number, and couldn't confirm any iOS limit. **A 300 MB share must be tested on real phones.**

**Keeping the screen awake:**
- Screen Wake Lock (`navigator.wakeLock`) exists in Chrome 158. [probed]
- It was broken in iOS home-screen apps from 16.4 until Safari 18.4 (2025-03-31). [primary: https://bugs.webkit.org/show_bug.cgi?id=254545]

**Keeping the render going:**
- Hidden tabs throttle timers and pause `requestAnimationFrame`. Remotion tells users to keep the tab visible. [primary: https://www.remotion.dev/docs/client-side-rendering/limitations]
- Drive the frame loop with promises, not rAF. Even so, C needs paints, so the show must stay in front.
- Couldn't confirm whether WebCodecs keeps encoding in a hidden tab.
- On iOS, leaving Safari suspends the page; tell the person to leave the phone on the charger, screen on, app open.

**How other web tools do it:**

| Tool | Approach | Source |
|---|---|---|
| Remotion `@remotion/web-renderer` | Walks the DOM and draws each element to a canvas itself (no foreignObject), or uses HTML-in-canvas on Chromium; encodes with WebCodecs through Mediabunny; needs Chrome 94+, Firefox 130+ or Safari 26+; no `backdrop-filter`, filters don't work in Safari | https://www.remotion.dev/docs/client-side-rendering/how-it-works |
| Diffusion Studio Core | Canvas 2D plus WebCodecs through Mediabunny; needs COOP/COEP | https://docs.diffusion.studio/docs/version-2/rendering |
| Clipchamp | WebCodecs with ffmpeg.wasm for muxing and fallbacks (2021 talk) | https://www.w3.org/2021/03/media-production-workshop/talks/soeren-balko-clipchamp-webcodecs.html |
| Kapwing | WebCodecs; export details not found | https://web.dev/case-studies/kapwing |
| Canva, CapCut web, Descript | Couldn't confirm from their own sources | |

Remotion is the closest model for Memory Mix: the same idea as step 1 plus step 2, in a library.

## Upright (1080 x 1920)

It is a second layout of the same show, and the show already has most of it.
- The live show runs on phones held upright. It handles portrait with viewport media queries (`@media (orientation: landscape)`, `show.css:271`, `:317`, `:355`, `:369`) and about 54 uses of `vh`, `vw` and `vmin`.
- Upright photos get side captions (`index.tsx:159`, `:241`).

What decides it: the layout must follow the **frame being rendered**, not the browser window.
- For C, switch the show's CSS from viewport queries and units to container queries and units (`@container`, `cqw`, `cqh`) on the show root. Then the same DOM renders 1920 x 1080 or 1080 x 1920 inside one page, and the live show behaves as before.
- For D, the same rules have to exist as a function, `layout(slide, w, h)`.

Content choices to settle:
- Landscape photos in an upright frame: blurred fill above and below (what the show does on a phone today), or a crop?
- Map framing.
- The closing tiling's grid.

## Who may make the video, and when (product)

- **The video outlives the promise.** The mix is deleted on a date; an exported file never is. The app should say so plainly at the button: "This video stays on your device after the mix is gone. Everyone in it agreed to a mix that disappears, so share it only with them."
- **Suggestion:** only the owner, or the host who plays the show, can export, and only from the show itself. Everyone in the mix sees that a video was made: a line in the mix, "Anna saved the show as a video on 24 Dec".
- **Export is only possible while the mix exists**, because the photos come from the mix. Offer it on the end card and in the days before the delete date ("Save it before it's gone on 6 Jan").
- **Consider a per-mix setting the owner sets at creation:** "Allow saving the show as a video". That way contributors know before they add photos.

## Open questions for the owner

1. Is "Chrome on a computer" acceptable for the first version, with phones later? That decides step 1 versus waiting for step 2.
2. Does the video need sound from the clips? Is background music wanted? If so, from where? Licensing is the person's problem, but the UI shapes it.
3. Upright: blurred fill or crop for landscape photos? Should the upright video drop the progress row and title card?
4. Who may export: owner only, the host, anyone? Should contributors be told before they add photos?
5. Frame rate and size budget: 30 fps at about 8 Mbit/s gives about 600 MB for 10 minutes; 5 Mbit/s gives about 375 MB. *(2026-12-11: the show encodes at about 0.6 to 0.7 Mbit/s at `QUALITY_HIGH`, 42 MB for 10 minutes.)* Is a smaller 720p option wanted for phones?

## Spikes to run first, on real devices

1. **HTML-in-canvas on the real show (1 to 2 days).**
   - Mount `src/show` inside `<canvas content="drawable">` at 1920 x 1080. Set animation times by hand and draw 30 frames.
   - Check: the Cooper font *(corrected 2026-12-11: the app's typeface is Cooper, not Bricolage)*, the blurred fill, the `<video>` children, the Globe and WorldMap child canvases (they failed in my synthetic probe).
   - Run it in desktop Chrome, Android Chrome and Vanadium on GrapheneOS.
   - Find in Chrome's release notes or chromestatus whether it has shipped or will stop when the trial ends.
2. **Encoder and save on an iPhone and an Android phone (1 day).**
   - A page that runs `isConfigSupported` for H.264 at 1080 x 1920 and AAC.
   - Encode 3 minutes of synthetic 1080p frames through Mediabunny into OPFS, with a wake lock held.
   - Record the time, the heat and whether the tab survives.
   - Then `navigator.share` a 300 MB file and try "Save Video".
3. **Clip decode (half a day).** Feed Mediabunny an iPhone HEVC `.mov`, an Android mp4 and a webm, and decode every frame in Chrome (Mac and Windows), Safari and Firefox. Note which fail.
