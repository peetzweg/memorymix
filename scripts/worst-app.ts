/**
 * The app's screens under worst-case data, through the real server: `pnpm exec tsx scripts/worst-app.ts <folder>`.
 * A 60-character mix name (the most "New mix" takes), names up to 40, an 80-character title,
 * two people called Anna, then home, the mix before and after the show, the trays and the big screen's
 * waiting screen at 1920 x 1080 and 1280 x 720. Then the states the mix screen has had since: all twelve places
 * filled, finished (folded), on a laptop, after the show with someone who left (an Arabic name, right to left),
 * and "Save the photos" with its picker open, on a phone at 320 and on a laptop. `BASE=…` for another server.
 * The show itself has its own worst case: scripts/break.ts.
 */
import { chromium, type Page } from "playwright-core";
import sharp from "sharp";
import { mkdirSync } from "node:fs";
import { PUT_ON_TV } from "../app.config";

const OUT = process.argv[2]!;
const BASE = process.env.BASE ?? "http://localhost:5180";
mkdirSync(OUT, { recursive: true });
const TITLE = "Wiśniewska-Kowalczyk family reunion in Kraków & Lisbon, 2026";
const MAKER = "Aleksandra Wiśniewska-Kowalczyk";
// Eleven people in all: more than the eight colours, so some repeat and their shapes tell them apart. A one-letter name and an emoji name too.
const GUESTS = ["Christopher Alexander Montgomery III", "Anna", "Anna", "نور الهدى عبد الرحمن", "A", "😀", "Inge", "Mum", "Opa", "Lena"];
const PHOTO_TITLE = "Sunset from the Miradouro da Senhora do Monte after the longest uphill walk ever";

const jpg = async (name: string, w: number, h: number, a: string) => {
  const file = `${OUT}/${name}.jpg`;
  await sharp({ create: { width: w, height: h, channels: 3, background: a } }).jpeg().toFile(file);
  return file;
};
const browser = await chromium.launch({ channel: "chrome", headless: true });
const errors: string[] = [];
const ctx = async (w: number, h: number, scheme: "light" | "dark" = "light") => {
  const c = await browser.newContext({ viewport: { width: w, height: h }, colorScheme: scheme, deviceScaleFactor: w > 1000 ? 1 : 2, serviceWorkers: "block" });
  const p = await c.newPage();
  p.on("pageerror", (e) => errors.push(`pageerror: ${e.message}`));
  return p;
};
const shot = (p: Page, name: string, fullPage = false) => p.screenshot({ path: `${OUT}/${name}.png`, fullPage });
const DETAILS = ".tray .say-field textarea";
// Adding opens no tray: wait for the confirmation, then tap the first photo to write something.
const addAndOpen = async (p: Page) => {
  await p.waitForFunction(() => document.querySelectorAll("button.tile:not(.empty)").length > 0 && !document.querySelector(".adding"), null, { timeout: 30000 });
  await p.locator("button.tile:not(.empty)").first().click();
  await p.waitForSelector(DETAILS, { timeout: 15000 });
};
const closeTrays = async (p: Page) => {
  for (let i = 0; i < 4 && (await p.locator(".tray").count()); i++) {
    const primary = p.locator(".tray button.primary");
    if (await primary.count()) await primary.first().click();
    else await p.keyboard.press("Escape");
    await p.waitForTimeout(400);
  }
};

const maker = await ctx(320, 640);
await maker.goto(BASE + "/");
await maker.click("button.primary");
await maker.fill('input[placeholder="Lisbon 2026"]', TITLE);
await maker.fill('input[placeholder="How your friends know you"]', MAKER);
await shot(maker, "a01-new-mix-320");
await maker.click(".tray button.primary");
await maker.waitForURL(/\/m\//, { timeout: 15000 });
await maker.setInputFiles('input[type="file"]', [await jpg("p1", 1600, 1200, "#ff7a59"), await jpg("p2", 1200, 1600, "#2bb3c0")]);
await addAndOpen(maker);
await maker.fill(DETAILS, PHOTO_TITLE);
await shot(maker, "a02-details-320");
await closeTrays(maker);
const mixUrl = maker.url();
await maker.click("button.invite, button.word:has-text('Invite')");
await maker.waitForTimeout(1500);
await shot(maker, "a03-invite-320");
const link = await maker.locator(".tray input").first().inputValue();
await maker.keyboard.press("Escape");

for (const [i, name] of GUESTS.entries()) {
  const g = await ctx(320, 640, "dark");
  await g.goto(link);
  // A new device plays the story first: Escape skips it.
  await g.waitForSelector(".story, .join textarea", { timeout: 15000 });
  if (await g.locator(".story").count()) await g.keyboard.press("Escape");
  await g.waitForSelector('.join textarea', { timeout: 15000 });
  if (i === 0) await shot(g, "a04-join-320");
  const leaves = name === "نور الهدى عبد الرحمن";
  await g.fill('.join textarea', name);
  await g.click("button.primary");
  await g.waitForURL(/\/m\//, { timeout: 15000 });
  await g.waitForTimeout(1200);
  if (i === 0) {
    await g.setInputFiles('input[type="file"]', [await jpg("g1", 1600, 1200, "#74c69d")]);
    await addAndOpen(g);
    await closeTrays(g);
    await shot(g, "a05-guest-mix-320", true);
    await g.click("button:has-text(\"I'm finished\")");
    await g.click('button[aria-label="More"]');
    await g.waitForTimeout(400);
    await g.click("button:has-text('Your name, colour, picture and hello')");
    await g.waitForTimeout(400);
    await g.click("button:has-text('Change your colour')");
    await g.fill(".tray textarea", "x".repeat(140));
    await g.waitForTimeout(300);
    await shot(g, "a06-you-tray-colours-taken");
    await g.keyboard.press("Escape");
  }
  // One leaves before the show, after adding two: their photos stay in it, under the name they had.
  if (leaves) {
    await g.setInputFiles('input[type="file"]', [await jpg("l1", 1600, 1200, "#9b5de5"), await jpg("l2", 1200, 1600, "#f15bb5")]);
    await g.waitForSelector("button:has-text('No, keep it private')", { timeout: 3000 }).then((b) => b.click()).catch(() => undefined);
    await g.waitForFunction(() => document.querySelectorAll("button.tile:not(.empty)").length >= 2 && !document.querySelector(".adding"), null, { timeout: 30000 });
    await g.click('button[aria-label="More"]');
    await g.click("button:has-text('Leave this mix')");
    await g.click("button:has-text('Leave it')");
    await g.waitForURL(BASE + "/", { timeout: 15000 });
  }
  await g.context().close();
}

await maker.goto(mixUrl);
await maker.waitForTimeout(2500);
await shot(maker, "a07-maker-mix-320", true);
// All twelve places filled, at 320 and on a laptop; then finished, folded away.
await maker.setInputFiles('input[type="file"]', await Promise.all(Array.from({ length: 10 }, (_, i) => jpg(`m${i}`, 1200 + i * 40, 1200, `hsl(${i * 36} 60% 55%)`))));
await maker.waitForFunction(() => document.querySelectorAll("button.tile:not(.empty)").length >= 12 && !document.querySelector(".adding"), null, { timeout: 60000 });
await maker.waitForTimeout(800);
await shot(maker, "a07b-maker-all-12-320", true);
await maker.setViewportSize({ width: 1440, height: 900 });
await maker.waitForTimeout(500);
await shot(maker, "a07c-maker-all-12-1440", true);
await maker.click("button:has-text(\"I'm finished\")");
await maker.waitForTimeout(900);
await shot(maker, "a07d-maker-finished-1440", true);
await maker.setViewportSize({ width: 320, height: 640 });
await maker.waitForTimeout(500);
await shot(maker, "a07e-maker-finished-320", true);
// The big screen, paired by its code as in scripts/walk.ts, before the show; at 1080 and at 720.
for (const [w, h] of PUT_ON_TV ? ([[1920, 1080], [1280, 720]] as const) : []) {
  const tv = await ctx(w, h, "dark");
  await tv.goto(BASE + "/tv");
  await tv.waitForFunction(() => (document.querySelector(".tv-code")?.textContent ?? "").trim().length >= 6, null, { timeout: 15000 });
  const code = (await tv.locator(".tv-code").innerText()).trim();
  await maker.click("button:has-text('Put it on the TV')");
  await maker.fill(".code-input", code);
  await maker.click(".tray button.primary:has-text('Show it')");
  await tv.waitForSelector(".waiting", { timeout: 20000 }).catch(() => console.log("tv: no waiting screen"));
  await tv.waitForTimeout(1500);
  await shot(tv, `a08-tv-waiting-${h}`);
  await maker.keyboard.press("Escape");
  await tv.context().close();
}
await maker.locator("button:has-text('Start the show')").first().click();
await maker.click(".tray button.primary:has-text('Start it')");
await maker.waitForURL(/\/show/, { timeout: 15000 });
await maker.goto(mixUrl);
await maker.waitForTimeout(2000);
await shot(maker, "a09-maker-after-start-320", true);
// Saving: the tray, and one person's photos to pick from, on a phone at 320 and on a laptop.
for (const [w, h] of [[320, 640], [1440, 900]] as const) {
  await maker.setViewportSize({ width: w, height: h });
  await maker.waitForTimeout(400);
  if (w > 1000) await shot(maker, "a09b-maker-after-start-1440", true);
  await maker.click("button:has-text('Save the photos')");
  await maker.waitForTimeout(700);
  await shot(maker, `a09c-save-tray-${w}`);
  await maker.locator(".tray .save-person .word").last().click();
  await maker.waitForTimeout(500);
  await maker.locator(".tray .save-tile").first().click();
  await maker.waitForTimeout(300);
  await shot(maker, `a09d-save-picker-${w}`);
  await maker.locator(".tray").evaluate((t) => t.scrollTo(0, t.scrollHeight));
  await maker.waitForTimeout(300);
  await shot(maker, `a09e-save-picker-end-${w}`);
  await maker.keyboard.press("Escape");
  await maker.waitForTimeout(400);
}
await maker.setViewportSize({ width: 320, height: 640 });
await maker.locator("button.tile:not(.empty)").last().click();
await maker.waitForTimeout(800);
await shot(maker, "a10-photo-large-320");
await maker.keyboard.press("Escape");
await maker.click('button[aria-label="More"]');
await maker.waitForTimeout(400);
await shot(maker, "a11-menu-320");
await maker.keyboard.press("Escape");
await maker.goto(BASE + "/");
await maker.waitForTimeout(1500);
await shot(maker, "a12-home-320");
await maker.goto(BASE + "/pair#K7M2RP");
await maker.waitForTimeout(1200);
await shot(maker, "a13-pair-320");
console.log("errors:", JSON.stringify([...new Set(errors)], null, 1));
await browser.close();
