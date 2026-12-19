/**
 * The screenshots on the landing page (site/shots/), taken from the running app, so they can be taken again
 * whenever the app changes. It goes through the app as people would: Anna starts a mix and sends the link, three
 * more join on their phones and add a few photos each (some with a few words), a TV shows a
 * code, Anna puts the mix on it and starts the show. Needs Google Chrome and the app running (`pnpm dev`).
 *
 *   pnpm exec tsx scripts/site-shots.ts            the app on http://localhost:5180
 *   BASE=https://… pnpm exec tsx scripts/site-shots.ts
 *
 * The photos are docs/mockups/photos, from Lorem Picsum, which serves photos from Unsplash: they are under the
 * Unsplash licence (https://unsplash.com/license). The landing page's footer says so.
 */
import { mkdirSync, mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium, type Page } from "playwright-core";
import sharp from "sharp";
import { PUT_ON_TV } from "../app.config";

// The TV pictures are taken through "Put it on the TV", which is on hold (app.config.ts).
if (!PUT_ON_TV) {
  console.error("site-shots needs PUT_ON_TV on in app.config.ts (and the app served with it on): the TV pictures go through the pairing.");
  process.exit(1);
}

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const BASE = process.env.BASE ?? "http://localhost:5180";
const OUT = join(ROOT, "site", "shots");
const RAW = mkdtempSync(join(tmpdir(), "site-shots-"));
mkdirSync(OUT, { recursive: true });
const log = (...a: unknown[]) => console.log(...a);

// ---- The photos: real ones, each with the day it was taken and, for some, where ----
type Spot = { lat: number; lon: number };
interface Shot {
  file: string;
  day: string;
  at?: Spot;
  title?: string;
}
const PEOPLE: { name: string; photos: Shot[] }[] = [
  {
    name: "Anna",
    photos: [
      { file: "tram.jpg", day: "2026:03:21", at: { lat: 38.7139, lon: -9.1334 }, title: "The 28 up to the castle" },
      { file: "t-cafe.jpg", day: "2026:03:22", at: { lat: 38.7105, lon: -9.1427 } },
      { file: "beach.jpg", day: "2026:08:09", at: { lat: 37.0891, lon: -8.2503 }, title: "Last swim of the summer" },
      { file: "t-sparkler.jpg", day: "2026:12:31", title: "Happy New Year from the balcony" },
    ],
  },
  {
    name: "Ben",
    photos: [
      { file: "canal.jpg", day: "2026:05:23", at: { lat: 51.2093, lon: 3.2247 }, title: "Bruges, finally" },
      { file: "jump.jpg", day: "2026:07:04", title: "Leo, every single evening" },
      { file: "t-gondola.jpg", day: "2026:11:28", at: { lat: 47.0707, lon: 11.3843 } },
    ],
  },
  {
    name: "Mum",
    photos: [
      { file: "f-flowers.jpg", day: "2026:06:02", title: "The first ones this year" },
      { file: "t-cow.jpg", day: "2026:09:12", at: { lat: 57.2736, lon: -6.2155 }, title: "She followed us for an hour" },
    ],
  },
  {
    name: "Leo",
    photos: [
      { file: "f-girl.jpg", day: "2026:07:20" },
      { file: "f-man.jpg", day: "2026:10:03" },
    ],
  },
];

const dms = (v: number) => {
  const a = Math.abs(v);
  const d = Math.floor(a);
  const m = Math.floor((a - d) * 60);
  const s = Math.round(((a - d) * 60 - m) * 60 * 100);
  return `${d}/1 ${m}/1 ${s}/100`;
};
async function prepare(s: Shot) {
  const out = join(RAW, s.file);
  const exif: Record<string, Record<string, string>> = { IFD0: { DateTime: `${s.day} 12:00:00` }, IFD2: { DateTimeOriginal: `${s.day} 12:00:00` } };
  if (s.at)
    exif.IFD3 = { GPSLatitudeRef: s.at.lat >= 0 ? "N" : "S", GPSLatitude: dms(s.at.lat), GPSLongitudeRef: s.at.lon >= 0 ? "E" : "W", GPSLongitude: dms(s.at.lon) };
  await sharp(readFileSync(join(ROOT, "docs", "mockups", "photos", s.file))).withExif(exif).jpeg({ quality: 92 }).toFile(out);
  return out;
}

// ---- The browser ----
const browser = await chromium.launch({ channel: "chrome", headless: true });
const errors: string[] = [];
async function open(w: number, h: number, scale = 2) {
  const c = await browser.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: scale, colorScheme: "light", serviceWorkers: "block" });
  const p = await c.newPage();
  p.on("pageerror", (e) => errors.push(`pageerror ${p.url()}: ${e.message}`));
  p.on("console", (m) => m.type() === "error" && errors.push(`console: ${m.text()}`));
  return p;
}
/** A screenshot, saved raw, then as the page uses it: webp, about twice the size it is shown at. */
async function save(p: Page, name: string, width: number, fold = false) {
  const raw = join(RAW, `${name}.png`);
  // A phone screen is cut where the phone ends. Nothing may be sliced there: what crosses the lower edge is left out.
  if (fold)
    await p.evaluate(() => {
      const h = innerHeight;
      for (const el of document.querySelectorAll<HTMLElement>("main p, main li, main button, main a, main h2, main h3")) {
        const r = el.getBoundingClientRect();
        if (r.top < h && r.bottom > h - 10 && r.height < 200) el.style.visibility = "hidden";
      }
    });
  await p.screenshot({ path: raw });
  const info = await sharp(raw).resize({ width }).webp({ quality: 82 }).toFile(join(OUT, `${name}.webp`));
  log(`  ${name}.webp ${info.width} x ${info.height}, ${Math.round(info.size / 1024)} kB`);
}
const PHONE_W = 600;
const TV_W = 1600;

const TILE = "button.tile:not(.empty)";
const tiles = (p: Page) => p.locator(TILE).count();
const settled = (p: Page, n: number) =>
  p.waitForFunction(([sel, n]) => document.querySelectorAll(sel as string).length >= (n as number) && !document.querySelector(".adding"), [TILE, n] as const, { timeout: 60000 });
const tileKeys = (p: Page) => p.locator(TILE).evaluateAll((els) => els.map((e) => e.querySelector("img")?.getAttribute("src") ?? e.outerHTML));

/** Adds one person's photos one at a time, and writes what they say about each in its details. */
async function addPhotos(p: Page, shots: Shot[]) {
  for (const s of shots) {
    const before = await tileKeys(p);
    await p.setInputFiles('main input[type="file"]', await prepare(s));
    const asked = await p.waitForSelector("button:has-text('Yes, show the town')", { timeout: s.at ? 4000 : 800 }).catch(() => null);
    if (asked) await asked.click();
    await settled(p, before.length + 1);
    await p.waitForTimeout(400);
    if (!s.title) continue;
    const after = await tileKeys(p);
    const i = after.findIndex((k) => !before.includes(k));
    await p.locator(TILE).nth(i < 0 ? after.length - 1 : i).click();
    await p.waitForSelector(".tray .say-field textarea");
    await p.fill(".tray .say-field textarea", s.title);
    await p.click(".tray button.primary:has-text('Done')");
    await p.waitForSelector(".tray", { state: "detached", timeout: 10000 }).catch(() => undefined);
    await p.waitForTimeout(300);
  }
}

/** Retries a step that can fail while the app is being changed under us (another session works on the join flow). */
async function retry<T>(what: string, f: () => Promise<T>, times = 4): Promise<T> {
  for (let i = 1; ; i++) {
    try {
      return await f();
    } catch (e) {
      if (i >= times) throw e;
      log(`  ${what} failed (${(e as Error).message.split("\n")[0]}), trying again in 20 s`);
      await new Promise((r) => setTimeout(r, 20000));
    }
  }
}

// ---- Anna starts a mix ----
log("Anna starts a mix");
const anna = await open(390, 844);
await anna.goto(BASE + "/");
await anna.click("button.primary");
await anna.fill('input[placeholder="Lisbon 2026"]', "Our 2026");
await anna.fill('input[placeholder="How your friends know you"]', "Anna");
await anna.waitForTimeout(300);
await save(anna, "phone-start", PHONE_W);
await anna.click("form button.primary, .tray button.primary");
await anna.waitForURL(/\/m\//, { timeout: 15000 });
await addPhotos(anna, PEOPLE[0]!.photos);
await anna.waitForTimeout(800);
log("  Anna's tiles:", await tiles(anna));

await anna.click("button.invite, button.word:has-text('Invite')");
await anna.waitForTimeout(1500);
const text = (await anna.locator("body").innerText()) + " " + (await anna.locator("input").evaluateAll((els) => els.map((e) => (e as HTMLInputElement).value).join(" ")));
const link = /https?:\/\/\S+\/join\/\S+/.exec(text)?.[0];
if (!link) throw new Error("no invite link on the Invite screen");
await anna.keyboard.press("Escape");

// ---- The others join, on their own phones ----
for (const person of PEOPLE.slice(1)) {
  log(person.name, "joins");
  const p = await open(390, 844);
  await retry(`${person.name} joining`, async () => {
    await p.goto(link);
    // An invite may first play a short story with a "Skip" under it.
    const skip = p.getByText("Skip", { exact: true });
    const field = p.locator(".join textarea");
    await Promise.race([field.waitFor({ timeout: 20000 }), skip.waitFor({ timeout: 20000 })]);
    if (!(await field.isVisible()) && (await skip.isVisible())) await skip.click();
    await field.waitFor({ timeout: 15000 });
    await field.fill(person.name);
    await p.waitForTimeout(400);
    if (person.name === "Mum") await save(p, "phone-join", PHONE_W);
    await p.click("button.primary");
    await p.waitForURL(/\/m\//, { timeout: 15000 });
  });
  await p.waitForSelector('input[type="file"]', { state: "attached" });
  await addPhotos(p, person.photos);
  await p.click("button:has-text(\"I'm finished\")").catch(() => log("  no I'm finished"));
  await p.waitForTimeout(500);
  await p.context().close();
}

// Anna's phone once everyone is in: her photos, the empty places, and the others as their splots, not their photos.
await anna.waitForFunction((n) => document.querySelectorAll(".people li:not(.person-wait)").length >= n, PEOPLE.length, { timeout: 20000 }).catch(() => log("  the others did not show up on Anna's phone"));
await anna.evaluate(() => scrollTo(0, 0));
await anna.waitForTimeout(600);
await save(anna, "phone-mix", PHONE_W, true);

// ---- The TV ----
log("The TV");
const tv = await open(1920, 1080, 1);
await tv.goto(BASE + "/tv");
await tv.waitForFunction(() => (document.querySelector(".tv-code")?.textContent ?? "").trim().length >= 6, null, { timeout: 15000 });
const code = (await tv.locator(".tv-code").innerText()).trim();
await anna.reload();
await anna.waitForTimeout(1500);
await anna.click("button:has-text('Put it on the TV')");
await anna.fill(".code-input", code.toLowerCase());
await anna.click(".tray button.primary:has-text('Show it')");
await tv.waitForURL(/\/show/, { timeout: 20000 });
await anna.waitForTimeout(1500);
await anna.keyboard.press("Escape").catch(() => undefined);
await anna.waitForTimeout(500);
await anna.locator("button:has-text('Start the show')").first().click();
await anna.click(".tray button.primary:has-text('Start it')");
await anna.waitForURL(/\/show/, { timeout: 15000 });
// The opening: everyone's splot gathers under the title.
await tv.waitForTimeout(4500);
await save(tv, "tv-opening", TV_W);

// Anna's phone starts it; then it plays by itself. Catch a photo that comes with words and a map, first with its
// words, then once the photo has the screen.
await anna.getByRole("button", { name: /^(Start|Play)$/ }).first().click();
const mapShown = () => tv.locator(".show-map:visible").count();
let found = false;
for (let t = 0; t < 120 && !found; t++) {
  await tv.waitForTimeout(500);
  if ((await mapShown()) > 0) {
    found = true;
    await tv.waitForTimeout(3200);
    await save(tv, "tv-words", TV_W);
    await save(anna, "phone-remote", PHONE_W);
    await tv.waitForTimeout(4600);
    await save(tv, "tv-photo", TV_W);
  }
}
if (!found) log("  no photo with a map came up");

// The end: the map of where it all happened. Step there from the phone.
for (let i = 0; i < 30; i++) {
  if ((await tv.locator(".show-worldmap").count()) > 0) break;
  await anna.getByRole("button", { name: /^(Next|Start|Play)$/ }).first().click({ timeout: 3000 }).catch(() => anna.keyboard.press("ArrowRight"));
  await tv.waitForTimeout(900);
}
await tv.waitForTimeout(7000);
await save(tv, "tv-map", TV_W);

log("errors:", JSON.stringify([...new Set(errors)], null, 1));
await browser.close();
