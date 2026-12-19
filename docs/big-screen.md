# Getting the show onto the TV

Research note, written 2026-12-06. Nothing here was tested on real hardware. Each claim is tagged:

- **[docs]** read in a vendor's own documentation, a spec, or browser-compat-data
- **[bug]** read in a browser's bug tracker or a vendor engineer's mailing-list post
- **[write-up]** read in someone else's article or a forum thread
- **[reasoning]** my inference from the above; needs a hardware test
- **[memory]** known from earlier reading of vendor docs, not re-opened today

"Couldn't confirm" means exactly that.

**On hold since 2026-12-15:** the pairing code (recommendation 2, "Put it on the TV" in the app) is switched off by `PUT_ON_TV` in `app.config.ts`. It couldn't be tested properly and the mechanic felt odd. Off, the app offers no TV and no remote, and the show plays on the phone that starts it (mirroring and cables, recommendation 1). The /tv and /pair pages, `worker/pair.ts` and their tests stay; `true` brings it all back, and `scripts/walk.ts` walks it again.

## Recommendation

1. **Baseline: mirroring and cables must simply look right.** Most people will use what their phone or laptop already does: AirPlay screen mirroring from an iPhone, "Cast tab" or "Cast screen" from Chrome, or an HDMI cable from a laptop. The app builds nothing for these, but the show page must look good when it is mirrored: landscape 16:9, no browser furniture where possible, text readable from three metres, nothing important near the edges, the screen kept awake, sound on. This is most of the work and it helps every other path too.
2. **Build one thing: "Open on the TV" by pairing code.** The TV (a smart-TV browser, a laptop on HDMI, a spare tablet) opens one short address, shows a code and a QR; a phone in the mix enters the code and the TV loads the mix's watch link. From then on the live follow the app already has turns every phone into a remote. This is the only better-than-mirroring path that works from every sender (iPhone, Android, GrapheneOS, any laptop), needs no third-party script, and renders the page natively at the TV's own resolution. It costs a small pairing endpoint on the Worker and a TV layout of the show.
3. **Maybe later: the Presentation API on desktop Chrome**, as a "Show on Chromecast" button that only appears where `PresentationRequest` exists. It needs no registration and no Google script, and the laptop keeps its own screen as the remote. It is desktop Chrome and Edge only, the laptop does the rendering and streams it, and I couldn't confirm its current quality. Low priority; cheap to add once the TV layout exists.
4. **Leave alone:** the Cast Web Sender SDK with a custom receiver (Google account, $5 fee, scripts from gstatic.com on both ends, Chromium senders only), AirPlay of a generated video (Safari refuses streams and object URLs), Miracast and DLNA (not reachable from a web page), native TV apps.

What the show's design must do, for all paths:

- **Landscape 16:9 first.** Portrait photos get a blurred fill or side matte, not a portrait page. On a phone that is mirroring, the page should look complete in landscape.
- **Overscan-safe margins.** Keep text and the progress indicator inside roughly 5% of each edge. TVs on HDMI often crop the edges unless set to "fit" or "just scan". [memory: broadcast "graphics safe" convention, EBU R 95]
- **Type for three metres.** Captions and names at a size that reads from the couch; as a starting point about 1/25 of the screen height (around 40 px at 1080p) and test. [reasoning]
- **No controls on the TV side.** The TV page shows photos, names and a quiet progress hint; next, back, play again and "play by itself" live on the phones. When a phone or laptop mirrors, its own controls are on the TV too, so they stay away: the show steps on a click, tap, swipe or key (a presentation clicker's PageDown too) without ever showing them, and they come only with real mouse movement or a finger held still, and go again after a few seconds. (Updated 2026-12-11: the show waits for a press at every step by default; playing by itself is a switch.)
- **Screen stays awake.** Request a Screen Wake Lock on both sides and re-request it on `visibilitychange`. On iOS this works in installed PWAs only from iOS 18.4. [docs: MDN browser-compat-data `api/WakeLock.json`; bug: https://bugs.webkit.org/show_bug.cgi?id=254545] Smart-TV browsers' wake lock and screensaver behaviour: couldn't confirm.
- **Sound** comes from whichever device renders the page: the TV in the pairing path, the phone's AirPlay or Cast stream when mirroring. Videos should start muted only where autoplay rules force it, with one clear "sound on" action from the phone.

## The two maps in the show

What the show's maps do on the big screen (updated 2026-12-11, second round, after the owner watched it several times: the names were too small for the couch, the map and the place's name were far apart, and the dot on the place map did not say what it marked):

- **Names read from the couch.** Every size is in the show's design unit `u` (one px of the 1920 x 1080 design, `src/show/plan.ts`), so a 4K TV, a laptop, an upright phone and the video get the same picture, never under 13 CSS px (a phone at arm's length). At 1080p: town names on the closing map 30 px, country names 36 px (capitals, spaced, in the quieter ink); town names on the place map 27 px; the place's own name on the place map 40 px, in the place line's italic. All in ink on a white halo, each town with a small ink mark; the halo and the mark scale with the type. Bigger names mean fewer of them, further apart (at least five times the type size between towns). Checked by looking at each map at a quarter of its size: every name can still be read there.
- **A photo's place map** (`src/map/SpotMap.tsx`, in the white beside a photo taken in a new place). The map sits at the top of the words; the title, the place line and the person are at the bottom. The place's name is also written on the map beside a plain "here" mark (an ink splot with a white rim, a bigger sibling of the towns' marks), from the first frame, so the wide view already says "Lisbon" where in the world it is. A name too long to sit on the map at couch size ("Praia da Marinha, Lagoa, Algarve, Portugal") is left off the map; the place line says it. The mark is not in the person's colour: it read as a person, and the light colours (yellow, pink) vanished on the grey land. The map rests on 4,500 km across for 1.5 s, then zooms in over 4 s to the area around the place. How close it ends is chosen per place (`src/map/rest.ts`): as close as 200 km across, wider (250, 300, at most 360 km) until two towns of 50,000 people or more are in view, so a city gets the close view and a village its region (Lisbon 200, Zermatt 250, Tofino, Lampedusa and Yulara 360). Once it has settled, up to three of the bigger towns nearby fade in: never under the mark, the place's name or the town the place is in, never cut by the window's edge (the place's name, in turn, keeps off the two biggest of them). They stay about two seconds before the photo takes the screen. The zoom is a scale on up to three pictures, each sharp over its own part of the zoom; the closest has the finest coast (Natural Earth 1:10m); the town names sit on their own picture, never scaled, and the place's name is text over it. Everything heavier than the wide view is drawn from 0.9 s after the slide arrives, one picture per task. The owner chose this on 2026-12-11 from `docs/mockups/map-place.html` (A1, B3, C2), against the then recommended A4 and C1.
- **The closing map** (`src/map/WorldMap.tsx`, "Where it happened"). No line joins the places, and the camera does not move. It stands in its finished frame from the start: a trip around one city close in with the finest coast, a country, a continent, or the whole world on a wide screen when the places span most of it. Then the dots pop in place by place, in order of date (all the places within about 2.6 s, each dot in at half size, fading in); a person's dot is about 24 px across at 1080p, clearly bigger than a town's mark. Then the names fade in: first the places themselves, each by the town a person would name (`nearestPlace`), beside its dots and without a mark of its own, in the order they came in, up to six; then, only while there are fewer than three names, the biggest towns around for where that is (none on the whole world, where the countries say enough); then up to four countries in the room left. That is about 1 to 3.5 s, then it rests 4 s when the show plays by itself. With reduced motion, the finished picture is there at once.

## The paths at a glance

| Path | Works for | Steps (first time) | What the TV shows | App must build | Third-party cost |
|---|---|---|---|---|---|
| AirPlay mirroring, iPhone/iPad | iOS to Apple TV or AirPlay TV | 4: Control Center, Screen Mirroring, pick TV, rotate phone (plus a code once) | The phone's screen, phone-shaped; landscape fills most of the TV with thin bars | Nothing; a good landscape layout | None |
| AirPlay from a Mac | macOS, any browser | 3: Control Center, Screen Mirroring, pick TV; then "mirror" or "separate display" | Mirror: the Mac screen. Separate display: whatever window you put there | Nothing; optional Window Management API | None |
| Chrome "Cast tab" | Chrome/Edge on a laptop to Chromecast, Google TV, Cast-enabled TVs | 3 to 4: menu, Cast, pick device, then full screen | The tab, streamed at 480p or 720p by default | Nothing | None at app level |
| Android "Cast screen" | Android with Google Play services to Cast devices | 3 to 4: Quick Settings, Screen Cast, pick device, Start | The phone's screen, phone-shaped | Nothing | None at app level; GrapheneOS needs sandboxed Google Play |
| Cable from a laptop | Any laptop with HDMI or USB-C video | 2: plug in, choose mirror or extend | Mirror or extended desktop at the TV's resolution | Nothing; optional Window Management API | None |
| Cable from a phone/tablet | iPhone/iPad with adapter; Pixel 8 and newer; many Samsung phones | 2: plug in, rotate | Mirroring, phone-shaped. iPad with Stage Manager can extend | Nothing | None |
| TV opens the page, phone is remote (pairing code) | Samsung, LG, Fire TV browsers; any laptop or tablet on the TV; any phone as remote | 5 first time (open TV browser, type address, see code, phone: Put on TV, enter code); 3 later with a bookmark | The page itself, rendered at TV resolution | Pairing endpoint, TV layout, "Put on TV" screen | None |
| Presentation API (desktop Chrome) | Chrome/Edge desktop to Cast devices | 2 to 3: click "Show on TV", pick device | A second page rendered by the laptop off-screen and streamed | One button, TV layout | None on the page |
| Cast SDK + custom receiver | Chromium senders to Cast devices | 2 to 3 | The receiver page rendered on the Cast device | Sender integration, receiver app, registration | Google account, $5, `gstatic.com` scripts on both sides |

## Evidence per path

### 1. AirPlay from an iPhone or iPad

- **Mirroring keeps the device's shape.** The TV shows the device's orientation and aspect ratio; current iPhones are about 19.5:9, so portrait shows large side bars and landscape shows thin bars top and bottom. Apple's own advice is to change the TV's zoom. [write-up: https://www.airbeam.tv/why-does-iphone-screen-mirroring-show-different-aspect-ratios/ and Apple Community threads such as https://discussions.apple.com/thread/251825469]
- **Safari vs installed PWA.** In Safari the address and tab bars are mirrored too; an installed PWA in standalone mode shows only the page, so it mirrors cleaner. [reasoning] Rotation lock must be off for the page to turn.
- **Full screen on iPhone.** Safari on iPhone does not put arbitrary elements into full screen; only `<video>` via `webkitEnterFullscreen()`. Works on iPad and Mac. caniuse marks iOS `requestFullscreen` as partial through 26.x. [bug: https://bugs.webkit.org/show_bug.cgi?id=240312; docs: https://caniuse.com/mdn-api_element_requestfullscreen] So on iPhone the PWA's standalone mode is the nearest thing to full screen.
- **A video going full screen during mirroring** may switch AirPlay from mirroring to sending just the video. Couldn't confirm for Safari today.
- **The phone is busy.** While mirroring, the phone is the screen; touching it shows on the TV. With the app's live follow, a second person's phone can be the remote. [reasoning from the app's design]
- **AirPlay from the page itself** (`webkitShowPlaybackTargetPicker`, Remote Playback API) works for one `<video>` with a real URL. Streams (`srcObject`, so `canvas.captureStream()`) and object URLs are not sent. [bug: https://bugs.webkit.org/show_bug.cgi?id=281693, open as of the search; write-up: https://whatpwacando.today/airplay] Remote Playback is in Safari since 13.1. [docs: MDN browser-compat-data `api/RemotePlayback.json`] A slideshow of photos with CSS effects cannot go this way unless it is pre-rendered to a hosted video file. Not worth it.

### 2. AirPlay from a Mac

- Control Center, Screen Mirroring, pick the Apple TV; then choose "Mirror Built-in Display" or "Use As Separate Display". [docs: https://support.apple.com/guide/macbook-pro/apdf1417128d/2023/mac/14]
- This is system-level, so Safari and Chrome behave the same. As a separate display, a browser window can be dragged to the TV and made full screen while the Mac keeps the remote. [reasoning]
- Chrome's Window Management API (`getScreenDetails()`, Chrome 100+, not in Safari or Firefox) could place the show full screen on the TV by itself. [docs: MDN browser-compat-data `api/Window.json`, extracted, not verbatim] Nice, not needed: dragging a window works.

### 3. Google Cast from Chrome

- **Cast tab** streams the tab. Quality presets have been 480p, 720p, and 720p high bitrate; a 2026 Sony support article still points to "Tab casting quality" in Chrome's Cast options. [write-up: https://9to5google.com/2014/09/08/chromecast-beta-extension-now-supporting-1080p-tab-casting/; https://www.sony.ca/en/electronics/support/televisions-projectors/articles/00120523] Current maximum resolution: couldn't confirm. Shape follows the tab, so the page should be full screen (F11) for a clean 16:9 picture. [reasoning]
- **Cast screen on Android** mirrors the whole phone via Google Play services. On GrapheneOS it needs sandboxed Google Play, and forum users report breakage after some updates. [write-up: https://discuss.grapheneos.org/d/2562-screen-cast-on-grapheneos, https://discuss.grapheneos.org/d/36926-cast-not-working-on-release-2026062300]
- **Presentation API.** `PresentationRequest` and `PresentationConnection`: Chrome, Edge, Samsung Internet since 47; not Firefox, not Safari, not Android WebView; marked experimental, not deprecated. [docs: MDN browser-compat-data `api/PresentationRequest.json`, `api/PresentationConnection.json`] The spec is a W3C Candidate Recommendation Draft dated 2025. [docs: https://www.w3.org/TR/presentation-api/] I found no intent to remove it; the only removal was for insecure (http) pages in 2017. [bug: https://groups.google.com/a/chromium.org/g/blink-dev/c/XybuHIG2WnU]
  - **On desktop Chrome**, any https URL can be presented to a Chromecast: Chrome renders it in a hidden "offscreen tab" and streams it with Cast Streaming ("1-UA mode"). Both pages run in the same browser, so `PresentationConnection` messaging works. JavaScript dialogs are suppressed in the presented page. [bug: https://groups.google.com/a/chromium.org/g/blink-dev/c/HZ_ZHEE9oDo; docs: https://www.w3.org/wiki/Second_Screen/Implementation_Status] These sources are 2016 to 2018; whether Chrome still offers arbitrary URLs today, and at what resolution: couldn't confirm. Needs a test.
  - **On Android Chrome**, only `cast:APPID` URLs worked (a registered receiver), and the sender could not message the Chromecast page. [docs: https://developer.chrome.com/blog/presentation-api; https://googlechrome.github.io/samples/presentation-api/cast.html] Any later change: couldn't confirm. Treat Android as unsupported for arbitrary URLs.
- **Cast SDK with a custom web receiver.** Needs a Google Cast developer account, a one-time $5 fee, an app ID, and registering test devices by serial number. [docs: https://developers.google.com/cast/docs/registration] The receiver page must load Google's receiver framework, and the sender loads `cast_sender.js`, both from `www.gstatic.com` [memory]. Senders are Chromium browsers and native apps, so iPhone Safari users get nothing. Receiver hardware is modest and memory-limited [memory]. Breaks the privacy rule on both ends; skip.

### 4. The TV opens the page itself

- **Samsung (Tizen):** the browser engine is Chromium M120 on 2025 models and M130 on 2026 models. [docs: https://developer.samsung.com/smarttv/develop/specifications/web-engine-specifications.html] Recent enough for CSS blur, canvas and `<video>`; performance with large photos on cheap models: couldn't confirm.
- **LG (webOS):** Chromium-based; LG's own table only covers old versions. Third parties put webOS 25 on Chromium 120. Couldn't confirm in LG docs. [docs: https://webostv.developer.lge.com/develop/specifications/web-api-and-web-engine]
- **Fire TV:** Silk is Chromium-based; Amazon targets 1080p for Fire TV web apps. [docs: https://docs.aws.amazon.com/silk/latest/developerguide/what-is-silk.html, https://developer.amazon.com/docs/fire-tv/getting-started-with-web-apps]
- **Google TV / Chromecast / Android TV:** no browser built in; third-party browsers from the Play Store (TV Bro and similar). [write-up: https://www.slashgear.com/1681417/does-chromecast-have-browser/] Not something to ask a guest to install.
- **Apple TV:** no browser. [memory]
- **Getting a URL in** with a remote is the pain point. Keep one short, memorable address for the TV (for example `<domain>/tv`) that never changes, so it can be bookmarked once. Then everything else comes from the phone.
- **Pairing pattern.** Party games do exactly this: the big screen shows a connect code (and a QR), phones join with it. Note AirConsole uses a native TV app on smart TVs and the website on PCs. [docs: https://airconsole.zendesk.com/hc/en-us/articles/360014511400-Connect-Code] The closest published standard is OAuth's Device Authorization Grant, RFC 8628, which covers code length, expiry, rate limits and the risk of someone being tricked into approving a code. [memory: https://www.rfc-editor.org/rfc/rfc8628]
- **Doing it safely, for this app:** [reasoning]
  - The code only ever lets a phone **push** a watch link to a waiting TV. A TV can never pull a mix by code; otherwise guessing codes would leak photos.
  - Codes are short-lived (a few minutes), single-use, and the Worker rate-limits attempts per code and per IP. A Durable Object per pending code fits.
  - The phone shows what it is about to do ("Show 'Grandma's 80th' on the TV showing code K7M2?") before sending.
  - The TV receives a watch-only link, never a join link, and drops it when the tab closes. A "Disconnect TV" on the phone ends it.
  - The QR on the TV encodes the app URL plus the code, so scanning opens the app straight to the confirm step.

### 5. A cable or a laptop

- **Laptop on HDMI** gives the TV a real display at its own resolution: mirror or extend, any browser. The best "just works" path for a family with a laptop. Overscan cropping on some TVs is the main visual risk. [reasoning]
- **iPhone/iPad by adapter** (Lightning or USB-C to HDMI) mirrors the screen; native apps can drive the external display separately, Safari pages can't. [memory] **iPad with Stage Manager** can extend instead of mirror and move a Safari window to the TV; it needs a supported iPad (M1 and later, more models on iPadOS 26) and a keyboard and mouse. [docs: https://support.apple.com/105075]
- **Pixel 8 and newer** mirror over USB-C (DisplayPort alt mode) since Android 14 QPR3, March 2024; Pixel 7 and older have no video out. [write-up: https://www.androidcentral.com/apps-software/android-14-qpr3-beta-2-pixel-8-display-out] GrapheneOS on Pixel 8 supports it too. [write-up: https://discuss.grapheneos.org/d/9775-pixel-8-desktop-mode-guide-and-personal-experience] Samsung DeX gives an extended desktop on many Galaxy phones [memory].
- A web page cannot treat a cabled phone screen as a second display. Mirroring only.

### 6. Other paths

- **Miracast / Smart View:** Samsung phones to Samsung and Miracast TVs, and Windows "Cast" (Win+K) [memory]. Mirroring only, nothing the page can drive. Stock Pixel and GrapheneOS don't offer it. [write-up: https://discuss.grapheneos.org/d/15739-do-i-understand-correctly-miracast-is-not-supported-by-gos]
- **DLNA:** media files only, no web pages. Leave alone. [memory]
- **Consoles:** Xbox has Edge (Chromium), so it can be a "TV opens the page" device; PlayStation has no general browser. [memory, not re-checked]

## Text for "Put it on the TV"

Draft copy, true as far as this research goes:

- **iPhone or iPad with an Apple TV or AirPlay TV:** "Open Control Center, tap Screen Mirroring and pick your TV. Turn your phone sideways for the full picture."
- **Laptop:** "Plug it into the TV with an HDMI cable, or in Chrome choose Cast from the menu. Then press full screen."
- **Android:** "Pull down Quick Settings and tap Screen Cast, or plug a USB-C to HDMI cable into a phone that supports it."
- **Smart TV with a browser (Samsung, LG, Fire TV), or any spare laptop or tablet by the TV:** "Open `<domain>/tv` on the TV, then tap Put on TV here and enter the code it shows. Your phone becomes the remote."

## Open questions for the owner

- Which TVs and boxes do the first families actually have? If most have an Apple TV or a Chromecast, the pairing path helps less than a perfect mirrored layout.
- Is a laptop at a get-together realistic for this audience, or is it phones only?
- Should a mirrored phone show any controls at all, or should mirroring be a "pure show" mode with control coming from other phones?
- Is "TV layout" a separate route (`/tv`) or the same watch page in a TV mode?
- Short domain for the TV address: is one available?

## What I'd test on real hardware first

1. iPhone, installed PWA, AirPlay mirroring to an Apple TV: landscape fill, home indicator and status bar on the TV, wake lock while mirroring, video sound and whether a playing video switches the stream.
2. The watch page in a 2023 to 2025 Samsung or LG TV browser: frame rate of transitions with large photos, CSS blur cost, video autoplay with sound, screensaver after how many minutes.
3. Desktop Chrome `new PresentationRequest('https://.../tv')` to a Chromecast and a Google TV Streamer: does it still accept an https URL, what resolution arrives, does `PresentationConnection` work.
4. Chrome "Cast tab" with the page in full screen: sharpness at the highest current quality setting, lag on transitions.
5. Laptop on HDMI to a TV with default picture settings: how much overscan crops.
6. Pixel 8 on GrapheneOS with a USB-C to HDMI adapter: mirrors in landscape, sound over HDMI.
