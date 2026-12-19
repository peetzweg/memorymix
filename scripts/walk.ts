import { chromium } from "playwright-core";
import sharp from "sharp";
import { mkdirSync } from "node:fs";
import { PUT_ON_TV } from "../app.config";
const OUT = process.argv[2]!;
// `BASE=https://… pnpm exec tsx scripts/walk.ts <folder>` walks a deployed app instead of the local one;
// `SITE=https://…/` photographs a deployed landing page instead of `pnpm site:dev`'s.
// The TV (a /tv page, "Put it on the TV", the phone as its remote) is walked only while PUT_ON_TV is on in
// app.config.ts; off, the show plays on the phone that starts it.
const BASE = process.env.BASE ?? "http://localhost:5180";
mkdirSync(OUT, { recursive: true });
const photo = async (name: string, w: number, h: number, a: string, b: string) => {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${a}"/><stop offset="1" stop-color="${b}"/></linearGradient></defs><rect width="100%" height="100%" fill="url(#g)"/><circle cx="${w * 0.7}" cy="${h * 0.3}" r="${Math.min(w, h) * 0.12}" fill="#fff8"/><path d="M0 ${h} L${w * 0.3} ${h * 0.55} L${w * 0.5} ${h * 0.75} L${w * 0.7} ${h * 0.5} L${w} ${h} Z" fill="#0005"/></svg>`;
  const file = `${OUT}/${name}.jpg`;
  await sharp(Buffer.from(svg)).jpeg({ quality: 88 }).toFile(file);
  return file;
};
// A photo that knows where it was taken (Lisbon), so "Put them on the map?" comes up.
const gps = async (file: string) => {
  const out = file.replace(/\.jpg$/, "-gps.jpg");
  await sharp(file).withExif({ IFD3: { GPSLatitudeRef: "N", GPSLatitude: "38/1 42/1 36/1", GPSLongitudeRef: "W", GPSLongitude: "9/1 8/1 24/1" } }).jpeg({ quality: 88 }).toFile(out);
  return out;
};
const files = [
  await photo("a1", 3000, 2000, "#ff7a59", "#5b2a86"),
  await photo("a2", 2000, 3000, "#2bb3c0", "#0b3d5c"),
  await photo("a3", 2400, 2400, "#f6c343", "#d9480f"),
  await gps(await photo("b1", 3200, 1800, "#74c69d", "#1b4332")),
  await photo("b2", 1800, 3200, "#f28482", "#6d597a"),
];
const browser = await chromium.launch({ channel: "chrome", headless: true });
const log = (...a: unknown[]) => console.log(...a);
const errors: string[] = [];
const ctx = async (w: number, h: number, scheme: "light" | "dark") => {
  const c = await browser.newContext({ viewport: { width: w, height: h }, colorScheme: scheme, deviceScaleFactor: 2, serviceWorkers: "block" });
  const p = await c.newPage();
  p.on("pageerror", (e) => errors.push(`pageerror ${p.url()}: ${e.message}\n${(e.stack ?? "").split("\n").slice(0, 12).join("\n")}`));
  p.on("console", (m) => m.type() === "error" && errors.push(`console: ${m.text()}`));
  // A console error for a failed request doesn't say which one; this does.
  p.on("response", (r) => r.status() >= 400 && errors.push(`${r.status()}: ${r.request().method()} ${r.url()}`));
  return p;
};
const shot = (p: import("playwright-core").Page, name: string) => p.screenshot({ path: `${OUT}/${name}.png` });
/** Adding opens no tray: the photos take their places in the grid and the count under it says how many. */
const PHOTO = "button.tile:not(.empty)";
const added = (p: import("playwright-core").Page, n: number) =>
  p.waitForFunction(([sel, n]) => document.querySelectorAll(sel as string).length >= (n as number) && !document.querySelector(".adding"), [PHOTO, n] as const, { timeout: 30000 });

// Anna, on a phone, light
const anna = await ctx(390, 844, "light");
await anna.goto(BASE + "/");
await anna.waitForSelector("h1");
await shot(anna, "01-home-empty");
await anna.click("button.primary");
await anna.fill('input[placeholder="Lisbon 2026"]', "Lisbon 2026");
await anna.fill('input[placeholder="How your friends know you"]', "Anna");
await anna.waitForTimeout(400);
await shot(anna, "02-new-mix");
await anna.click("form button.primary, .tray button.primary");
await anna.waitForURL(/\/m\//, { timeout: 15000 });
await anna.waitForSelector("h1");
await shot(anna, "03-mix-empty");
await anna.setInputFiles('input[type="file"]', files.slice(0, 3));
// Adding: one line and a bar, then straight back to the mix with a plain confirmation. No tray opens by itself.
await anna.waitForSelector(".adding", { timeout: 10000 }).then(() => shot(anna, "03b-adding")).catch(() => log("no progress line seen (too quick?)"));
await added(anna, 3).catch(async (e) => {
  await shot(anna, "03-fail");
  log(await anna.locator("main").innerText(), errors);
  throw e;
});
log("anna confirmation:", (await anna.locator(".count").innerText()).replace(/\s+/g, " "), "| tray open by itself:", await anna.locator(".tray").count());
await shot(anna, "04-added");
// Tap a photo to write something about it: the words are the tray's main thing, then Done.
await anna.locator("button.tile:not(.empty)").first().click();
await anna.waitForSelector('.tray .say-field textarea');
await anna.fill('.tray .say-field textarea', "Sunset at the Miradouro");
await shot(anna, "04b-details");
await anna.click(".tray button.primary:has-text('Done')");
await anna.waitForTimeout(800);
log("titled first:", await anna.locator('button.tile[aria-label="Sunset at the Miradouro"]').count());
// A short video, recorded from a canvas in the page.
const webm = await anna.evaluate(async () => {
  const c = document.createElement("canvas");
  c.width = 320; c.height = 240;
  const g = c.getContext("2d")!;
  const rec = new MediaRecorder(c.captureStream(15), { mimeType: "video/webm" });
  const parts: Blob[] = [];
  rec.ondataavailable = (e) => parts.push(e.data);
  const stop = new Promise((r) => (rec.onstop = r));
  rec.start();
  for (let i = 0; i < 20; i++) { g.fillStyle = `hsl(${i * 18} 70% 50%)`; g.fillRect(0, 0, 320, 240); await new Promise((r) => setTimeout(r, 70)); }
  rec.stop(); await stop;
  const buf = new Uint8Array(await new Blob(parts, { type: "video/webm" }).arrayBuffer());
  let bin = ""; for (const b of buf) bin += String.fromCharCode(b);
  return btoa(bin);
});
await anna.setInputFiles('input[type="file"]', { name: "clip.webm", mimeType: "video/webm", buffer: Buffer.from(webm, "base64") });
const videoDone = await Promise.race([added(anna, 4).then(() => anna.locator(".count").innerText()), anna.waitForSelector(".say.warn", { timeout: 30000 }).then((e) => e.textContent())]).catch(() => null);
log("video:", videoDone ? videoDone.replace(/\s+/g, " ") : "nothing happened");
await shot(anna, "04c-video");
await anna.waitForTimeout(800);
await shot(anna, "05-mix-with-photos");
log("anna tiles:", await anna.locator("button.tile:not(.empty)").count());
await anna.click("button.invite, button.word:has-text('Invite')");
await anna.waitForTimeout(1500);
await shot(anna, "06-invite");
const body = await anna.locator("body").innerText();
const inputs = await anna.locator("input").evaluateAll((els) => els.map((e) => (e as HTMLInputElement).value));
const find = (s: string) => /https?:\/\/\S+\/join\/\S+/.exec(s)?.[0];
const groupLink = find(body) ?? inputs.map(find).find(Boolean);
log("group link:", groupLink);
await anna.keyboard.press("Escape");

// Ben, on a phone, dark
const ben = await ctx(390, 844, "dark");
await ben.goto(groupLink!);
// The first invite on this device plays the story: watch it through, a picture of every card at rest.
await ben.waitForSelector(".story", { timeout: 15000 });
const cardCount = await ben.locator(".story-seg").count();
const storyStart = Date.now();
for (let i = 0; i < cardCount; i++) {
  await ben.waitForSelector(`.story-seg:nth-child(${i + 1}).on`, { timeout: 15000 });
  await ben.waitForTimeout(3400);
  await shot(ben, `07a-story-${i + 1}`);
  log(`story card ${i + 1}:`, (await ben.locator(".story-say").innerText()).replace(/\s+/g, " "));
}
await ben.waitForSelector(".join textarea", { timeout: 15000 });
log("story played through by itself in", Math.round((Date.now() - storyStart) / 1000), "s; cards:", cardCount);
// A second visit to an invite link goes straight to the join screen; "How it works" plays the story again.
await ben.goto(groupLink!);
await ben.waitForSelector(".join textarea", { timeout: 15000 });
const storyAgain = await ben.locator(".story").count();
log("second visit skips the story:", storyAgain === 0);
if (storyAgain) throw new Error("the story played again on a second visit");
await ben.click("button:has-text('How it works')");
await ben.waitForSelector(".story");
await ben.keyboard.press("Escape");
await ben.waitForSelector(".join textarea", { timeout: 5000 });
log("How it works replays the story, Escape skips it: true");
await shot(ben, "07z-join-empty");
await ben.fill('.join textarea', "Ben");
await shot(ben, "08-join");
await ben.click("button.primary");
await ben.waitForURL(/\/m\//, { timeout: 15000 });
await ben.waitForSelector('input[type="file"]', { state: "attached" });
await ben.waitForTimeout(1000);
await shot(ben, "08a-ben-before-adding");
log("ben sees anna's pictures before adding:", await ben.locator("main img").count(), "people:", await ben.locator(".people li").count());
// A friend brings nobody in: no Invite in the row (only whoever made the mix, and those they let start the show).
const benInvites = await ben.locator("button.invite, button:has-text('Invite')").count();
log("ben, a friend, can invite:", benInvites > 0);
if (benInvites) throw new Error("a friend sees Invite");
await ben.setInputFiles('main input[type="file"]', files.slice(3));
const asked = await ben.waitForSelector("button:has-text('Yes, show the town')", { timeout: 15000 }).catch(() => null);
log("map question:", !!asked);
await shot(ben, "08c-map-question");
if (asked) await asked.click();
await added(ben, 2);
log("ben confirmation:", (await ben.locator(".count").innerText()).replace(/\s+/g, " "), "| tray:", await ben.locator(".tray").count());
await shot(ben, "08d-ben-added");
await ben.locator("button.tile:not(.empty)").first().click();
await ben.waitForSelector('.tray .say-field textarea');
await ben.waitForTimeout(1500);
await shot(ben, "08e-details-plain");
await ben.fill('.tray .say-field textarea', "Pastel de nata, round three");
await ben.click(".tray button:has-text('More')");
await ben.click("button:has-text('Fill the screen')");
await ben.click(".tray .preview", { position: { x: 60, y: 40 } });
await shot(ben, "08b-details-dark-more");
await ben.click(".tray button.primary:has-text('Done')");
await ben.waitForTimeout(800);
// "You": a picture and a greeting. Your own splot in "Who's in" opens it.
await shot(ben, "08f-ben-people");
await ben.click("button.you");
await ben.waitForSelector(".tray h2:has-text('You')");
await shot(ben, "08g-you");
await ben.setInputFiles('.tray input[type="file"]', files[2]!);
await ben.waitForSelector(".face-crop image");
await ben.click(".face-crop", { position: { x: 150, y: 100 } });
await ben.fill(".tray textarea", "Merry Christmas everyone, sad I could not make it");
await shot(ben, "08h-you-filled");
await ben.click(".tray button.primary:has-text('Done')");
await ben.waitForSelector(".tray", { state: "detached", timeout: 15000 }).catch(async () => log("you tray stayed:", await ben.locator(".tray .warn").innerText().catch(() => "")));
await ben.keyboard.press("Escape");
await ben.waitForTimeout(800);
// Finished.
await ben.click("button:has-text(\"I'm finished\")");
await ben.waitForSelector("text=You're finished");
await shot(ben, "09-ben-mix-dark");
log("ben tiles before the show (his own only):", await ben.locator("button.tile:not(.empty)").count(), "imgs:", await ben.locator("main img").count(), "text:", (await ben.locator("main").innerText()).replace(/\s+/g, " ").slice(0, 300));
await ben.screenshot({ path: `${OUT}/09b-ben-mix-dark-full.png`, fullPage: true });

// Ben previews his own
await ben.goto(ben.url().replace(/\/$/, "") + "/preview");
await ben.waitForTimeout(2500);
await shot(ben, "09c-ben-preview");
await ben.goBack();
await ben.waitForTimeout(1000);

// The big screen: a TV's browser on /tv shows a code; Anna types it into "Put it on the TV". Only while PUT_ON_TV is on.
const tvCode = async (p: import("playwright-core").Page) => {
  await p.waitForFunction(() => (document.querySelector(".tv-code")?.textContent ?? "").trim().length >= 6, null, { timeout: 15000 });
  return (await p.locator(".tv-code").innerText()).trim();
};
const tv = PUT_ON_TV ? await ctx(1920, 1080, "dark") : undefined;
if (tv) {
await tv.goto(BASE + "/tv");
const code = await tvCode(tv).catch(() => undefined);
log("tv code:", code);
await shot(tv, "07-tv-code-1080");
{
  const small = await ctx(1280, 720, "dark");
  await small.goto(BASE + "/tv");
  await tvCode(small).catch(() => undefined);
  await shot(small, "07b-tv-code-720");
  await small.context().close();
}
await anna.click("button:has-text('Put it on the TV')");
await anna.waitForTimeout(400);
await shot(anna, "07c-put-on-tv");
if (code) {
  await anna.fill(".code-input", code.toLowerCase());
  await anna.click(".tray button.primary:has-text('Show it')");
  await anna.waitForTimeout(1500);
  await shot(anna, "07d-put-on-tv-sent");
  log("anna says:", await anna.locator(".tray .said").innerText().catch(() => ""));
}
await tv.waitForURL(/\/show/, { timeout: 20000 }).catch(() => log("tv did not move to the show route"));
await tv.waitForTimeout(3000);
log("tv url:", tv.url(), "waiting:", await tv.locator(".waiting").count(), "pictures:", await tv.locator(".waiting .splot image").count(), "ticks:", await tv.locator(".waiting .tick").count());
await shot(tv, "10a-tv-waiting");
} else {
  // On hold: nothing on the mix screen offers a TV, and nothing in Anna's or Ben's words mentions one.
  const tvWords = (await anna.locator("main").innerText()) + (await ben.locator("main").innerText());
  log("a TV offered or mentioned:", /\bTV\b|big screen|remote/i.test(tvWords));
  if (/\bTV\b|big screen|remote/i.test(tvWords)) throw new Error("the TV is offered or mentioned while PUT_ON_TV is off");
}
{
  // Anna starts the show
  await anna.keyboard.press("Escape").catch(() => {});
  await anna.waitForTimeout(500);
  await shot(anna, "10b-anna-ready");
  log("anna sees:", (await anna.locator(".people-line").allInnerTexts()).join(" | "), "| pictures on her mix screen (none, by design):", await anna.locator(".people image").count());
  // Who else may start the show is the owner's, in the menu.
  await anna.click('button[aria-label="More"]');
  await anna.click("button:has-text('Let Ben start the show too')").catch(() => log("no host toggle"));
  await anna.waitForTimeout(800);
  await anna.keyboard.press("Escape");
  await anna.waitForTimeout(400);
  await anna.screenshot({ path: `${OUT}/10b2-anna-people.png`, fullPage: true });
  await ben.waitForTimeout(500);
  log("ben, a host now, sees Start the show:", await ben.locator("button:has-text('Start the show')").count(), "| Invite:", await ben.locator("button.invite").count());
  await anna.locator("button:has-text('Start the show')").first().click();
  await anna.waitForTimeout(400);
  await shot(anna, "10c-anna-start-confirm");
  await anna.click(".tray button.primary:has-text('Start it')");
  await anna.waitForURL(/\/show/, { timeout: 15000 });
  if (!tv) {
    // No TV: the show plays on Anna's phone, the one that started it (mirrored, or on a laptop); no remote.
    await anna.waitForTimeout(2500);
    await shot(anna, "13-phone-show");
    log("anna's phone is a remote:", await anna.locator(".show-remote-settings").count() > 0);
    for (let i = 0; i < 2; i++) {
      await anna.keyboard.press("ArrowRight");
      await anna.waitForTimeout(2500);
      await shot(anna, `14-phone-show-${i + 1}`);
    }
  }
}
if (tv) {
  await tv.waitForTimeout(3000);
  log("tv after start, waiting:", await tv.locator(".waiting").count());
  await shot(tv, "10-tv-title");
  await tv.keyboard.press("ArrowRight");
  await tv.waitForTimeout(2500);
  await shot(tv, "11-tv-slide-1");
  await tv.keyboard.press("ArrowRight");
  await tv.waitForTimeout(2500);
  await shot(tv, "12-tv-slide-2");
  // Anna's phone is the remote now; a step on it moves the screen
  await anna.waitForTimeout(2000);
  await shot(anna, "13-phone-remote");
  for (let i = 0; i < 2; i++) {
    const next = anna.getByRole("button", { name: /^(Start|Next)$/ }).first();
    await next.click({ timeout: 3000 }).catch(async (e) => {
      log("remote: no Start/Next button,", (e as Error).message.split("\n")[0]);
      await anna.keyboard.press("ArrowRight");
    });
    await anna.waitForTimeout(900);
  }
  await anna.waitForTimeout(2000);
  await shot(anna, "14-phone-remote-stepped");
  await shot(tv, "15-tv-follows-phone");
  // Stepped: the big screen stays on that photo until the next press, however long people talk.
  const onTv = () => tv.locator(".show-layer:last-child .show-photo").getAttribute("aria-label").catch(() => null);
  const held = await onTv();
  await tv.waitForTimeout(12000);
  log("tv stays on its photo while nobody presses:", held, "->", await onTv());
  // The order, from the remote: mixed, kept by the mix (the same on every device), the photo on screen stays.
  await anna.click(".show-remote-settings button:has-text('Mixed')").catch((e) => log("remote: no Mixed,", (e as Error).message.split("\n")[0]));
  await anna.waitForTimeout(1500);
  log("after Mixed, the tv still shows:", await onTv(), "| remote order:", await anna.locator(".show-remote-settings [aria-checked=true]").first().innerText().catch(() => "-"));
  await anna.click(".show-remote-settings button:has-text('By date')").catch(() => undefined);
  // Playing by itself, switched on the remote: the big screen moves on by itself.
  await anna.click(".show-remote-settings button:has-text('Play by itself')").catch((e) => log("remote: no switch,", (e as Error).message.split("\n")[0]));
  const before = await onTv();
  await tv.waitForFunction((b) => document.querySelector(".show-layer:last-child .show-photo")?.getAttribute("aria-label") !== b, before, { timeout: 25000 }).catch(() => undefined);
  log("playing by itself: tv moved on from", before, "to", await onTv());
  await anna.click(".show-remote-settings button:has-text('Stop playing by itself')").catch(() => undefined);
}
// Ben now sees Anna's photos
await ben.reload();
await ben.waitForTimeout(3000);
log("ben tiles after the show started:", await ben.locator("button.tile:not(.empty)").count());
await ben.screenshot({ path: `${OUT}/15b-ben-after-start.png`, fullPage: true });
// Anna ends the mix; Ben's phone says so
// Scanning the TV's QR: /pair#CODE on a phone in one mix, and on one in none; the tray in dark on Ben's phone.
if (PUT_ON_TV) {
  const fresh = await ctx(1280, 720, "dark");
  await fresh.goto(BASE + "/tv");
  const c2 = await tvCode(fresh).catch(() => "K7M2RP");
  const mixUrl = anna.url().replace(/\/show$/, "");
  await anna.goto(BASE + "/pair#" + c2.replace(" ", ""));
  await anna.waitForTimeout(1200);
  await shot(anna, "15c-pair-one-mix");
  await anna.goto(mixUrl);
  const stranger = await ctx(390, 844, "dark");
  await stranger.goto(BASE + "/pair#" + c2.replace(" ", ""));
  await stranger.waitForTimeout(1200);
  await shot(stranger, "15d-pair-no-mix-dark");
  await ben.click("button:has-text('Put it on the TV')").catch(() => log("ben: no Put it on the TV"));
  await ben.waitForTimeout(400);
  await shot(ben, "15e-put-on-tv-dark");
  await ben.keyboard.press("Escape");
  await fresh.context().close();
  await stranger.context().close();
}
await anna.goto(anna.url().replace(/\/show$/, ""));
await anna.waitForSelector('button[aria-label="More"]');
await anna.click('button[aria-label="More"]');
await anna.waitForTimeout(600);
await shot(anna, "16-menu");
await anna.click("button:has-text('End the mix now')");
await anna.waitForTimeout(600);
await shot(anna, "17-end-confirm");
await anna.click("button:has-text('End it for everyone')");
await anna.waitForURL(BASE + "/", { timeout: 15000 });
await anna.waitForTimeout(800);
await shot(anna, "18-anna-home-after");
await ben.reload();
await ben.waitForTimeout(3000);
await shot(ben, "19-ben-ended");
log("ben sees:", (await ben.locator("h1").first().innerText()).trim());

// The landing page
for (const [name, w, h, scheme] of [["20-site-phone", 390, 844, "light"], ["21-site-desktop", 1440, 900, "dark"]] as const) {
  const site = await ctx(w, h, scheme);
  await site.goto(process.env.SITE ?? "http://localhost:5190/").catch((e) => log("site:", String(e)));
  await site.waitForTimeout(1200);
  await site.screenshot({ path: `${OUT}/${name}.png`, fullPage: true });
}
log("errors:", JSON.stringify([...new Set(errors)], null, 1));
await browser.close();
