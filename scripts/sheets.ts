/** Contact sheets of the show at its telling moments, its animations paused and set: `pnpm exec tsx scripts/sheets.ts <folder> [case...]` (needs `vite dev` on 5180). */
import { chromium, type Page } from "playwright-core";
import sharp from "sharp";
import { mkdirSync } from "node:fs";
const OUT = process.argv[2]!;
const ONLY = process.argv.slice(3);
mkdirSync(OUT, { recursive: true });
const BASE = "http://localhost:5180/demo/show";
const b = await chromium.launch({ channel: "chrome", headless: true });
const errors: string[] = [];
async function open(q: string, w = 1920, h = 1080, scale = 1, extra: { reducedMotion?: "reduce" } = {}) {
  const c = await b.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: scale, ...extra });
  const p = await c.newPage();
  p.on("pageerror", (e) => errors.push(`${q}: ${e.message}`));
  p.on("console", (m) => m.type() === "error" && errors.push(`${q}: ${m.text()}`));
  await p.goto(`${BASE}${q}`);
  await p.addStyleTag({ content: `[aria-label="Data"]{display:none!important}` });
  await p.evaluate(() => document.querySelectorAll("button").forEach((x) => x.textContent === "Fake Anna" && ((x as HTMLElement).style.display = "none")));
  await p.waitForFunction(() => !!(window as any).__show);
  return p;
}
const freeze = (p: Page) => p.evaluate(() => new Promise<void>((r) => requestAnimationFrame(() => { for (const a of document.getAnimations()) a.pause(); r(); })));
const seek = (p: Page, t: number) => p.evaluate((t) => { for (const a of document.getAnimations()) { a.pause(); a.currentTime = t; } }, t);
const step = (p: Page, js: string) => p.evaluate(`window.__show.${js}`);
async function frames(p: Page, name: string, ts: number[]) {
  const files: string[] = [];
  for (const t of ts) {
    await seek(p, t);
    await p.waitForTimeout(120);
    const f = `${OUT}/${name}-${String(t).padStart(5, "0")}.png`;
    await p.screenshot({ path: f });
    files.push(f);
  }
  return files;
}
async function sheet(name: string, files: string[], cols = 4, w = 480) {
  const m = await sharp(files[0]!).metadata();
  const h = Math.round((w * m.height!) / m.width!);
  const comps = await Promise.all(files.map(async (f, i) => ({ input: await sharp(f).resize(w, h).toBuffer(), left: (i % cols) * (w + 10), top: Math.floor(i / cols) * (h + 10) })));
  await sharp({ create: { width: cols * (w + 10) - 10, height: Math.ceil(files.length / cols) * (h + 10) - 10, channels: 3, background: "#7f7f7f" } }).composite(comps).png().toFile(`${OUT}/sheet-${name}.png`);
}
const want = (n: string) => !ONLY.length || ONLY.includes(n);
/** Step to slide i from the one before it (so it is preloaded, as in the show), then freeze as it starts. */
async function slide(p: Page, i: number) {
  await step(p, `goTo(${i - 1})`);
  await p.waitForTimeout(1800);
  await step(p, `goTo(${i})`);
  await freeze(p);
}

if (want("opening")) {
  const p = await open("?tv");
  await p.waitForSelector(".show-op-blob");
  await freeze(p);
  await sheet("opening", await frames(p, "opening", [0, 300, 700, 1100, 1600, 2300, 3100, 3600, 4000, 4600, 5500, 8000]));
  await p.context().close();
}
if (want("hello")) {
  const p = await open("?tv");
  await p.waitForTimeout(5500);
  const files: string[] = [];
  await step(p, "next()");
  await freeze(p);
  files.push(...(await frames(p, "hello-a", [0, 300, 600, 1000, 1400, 4000])));
  await step(p, "next()");
  await freeze(p);
  files.push(...(await frames(p, "hello-b", [200, 700, 1300, 1700, 2400, 3000])));
  await step(p, "next()");
  await freeze(p);
  files.push(...(await frames(p, "hello-c", [400, 1400, 2400, 2800])));
  await sheet("hello", files, 4);
  await p.context().close();
}
const photoCases: [string, number, number[]][] = [
  ["3b-map", 0, [300, 800, 1600, 2300, 3800, 5300, 6200, 6700, 7200, 9200, 9700, 13000]],
  ["3a", 1, [300, 800, 2000, 2800, 3200, 6000]],
  ["3b-place", 2, [800, 3000, 6200, 6700, 7200, 9800]],
  ["3d", 3, [300, 800, 2500, 3200, 3700, 4200, 6200, 6700]],
  ["3c", 4, [300, 800, 2800, 3300]],
  ["3d-map", 5, [800, 2300, 5300, 6200, 6700, 7200, 9200, 9700]],
  ["3b-video", 6, [800, 4000, 6700, 8000]],
  ["3b-longest", 7, [800, 5300, 6700, 9800]],
  ["3c-square", 8, [800, 3300]],
  ["3b-forced-fill", 9, [800, 5300, 6700, 9800]],
  ["3c-forced-whole", 10, [800, 3300]],
  ["3d-last", 11, [800, 5300, 6700, 9800]],
];
for (const [name, i, ts] of photoCases) {
  if (!want(name) && !want("photos")) continue;
  const p = await open("?tv");
  await p.waitForTimeout(1500);
  await slide(p, i);
  await sheet(name, await frames(p, name, ts), 4);
  await p.context().close();
}
if (want("end")) {
  const p = await open("?tv");
  const files: string[] = [];
  await step(p, "goTo(12)");
  await p.waitForTimeout(2500);
  await p.screenshot({ path: `${OUT}/end-tiles.png` });
  files.push(`${OUT}/end-tiles.png`);
  await step(p, "goTo(13)");
  await p.waitForTimeout(9000);
  await p.screenshot({ path: `${OUT}/end-map.png` });
  files.push(`${OUT}/end-map.png`);
  await step(p, "goTo(14)");
  await p.waitForTimeout(1500);
  await p.screenshot({ path: `${OUT}/end-card.png` });
  files.push(`${OUT}/end-card.png`);
  const q = await open("");
  await step(q, "goTo(14)");
  await q.waitForTimeout(1500);
  await q.mouse.move(400, 400);
  await q.screenshot({ path: `${OUT}/end-card-phone-controls.png` });
  files.push(`${OUT}/end-card-phone-controls.png`);
  await sheet("end", files, 2, 760);
  await p.context().close();
  await q.context().close();
}
if (want("remote")) {
  const p = await open("?remote", 390, 844, 2);
  const files: string[] = [];
  const snap = async (n: string) => {
    await p.waitForTimeout(900);
    await p.screenshot({ path: `${OUT}/remote-${n}.png` });
    files.push(`${OUT}/remote-${n}.png`);
  };
  await snap("0-start");
  await p.getByRole("button", { name: "Start" }).click();
  await snap("1-started");
  await p.getByRole("button", { name: "Next" }).click();
  await snap("2-hello");
  for (let k = 0; k < 3; k++) await p.getByRole("button", { name: "Next" }).click();
  await snap("3-photo");
  await p.getByRole("button", { name: "All photos" }).click();
  await snap("4-grid");
  await sheet("remote", files, 5, 390);
  await p.context().close();
}
if (want("phone")) {
  const p = await open("", 390, 844, 2);
  const files: string[] = [];
  const snap = async (n: string, wait = 900) => {
    await p.waitForTimeout(wait);
    await p.screenshot({ path: `${OUT}/phone-${n}.png` });
    files.push(`${OUT}/phone-${n}.png`);
  };
  await snap("0-opening-arrive", 600);
  await snap("1-opening-row", 5000);
  await p.mouse.click(300, 400);
  await snap("2-hello", 2500);
  for (const [i, t] of [[0, 3000], [0, 8500], [1, 2500], [3, 3000], [3, 6500], [4, 2000]] as const) {
    if (t === 3000 || i === 1 || i === 4) await step(p, `goTo(${i})`);
    await snap(`3-slide${i}-${t}`, t === 8500 ? 5500 : t);
  }
  await p.mouse.click(200, 400);
  await snap("4-controls", 300);
  await sheet("phone", files, 6, 390);
  await p.context().close();
}
console.log(JSON.stringify([...new Set(errors)], null, 1));
await b.close();
