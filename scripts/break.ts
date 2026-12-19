/**
 * The show under worst-case data (src/show/fixtures.ts), screenshotted: `pnpm exec tsx scripts/break.ts <folder> [data...]`.
 * Walks the title card, every slide with its interlude, the closing screens and the end card, as a big screen at
 * 1920 x 1080 and 1280 x 720, as a phone upright and sideways, and as the phone's remote.
 */
import { chromium, type Page } from "playwright-core";
import { mkdirSync } from "node:fs";

const OUT = process.argv[2]!;
const SETS = process.argv.slice(3).length ? process.argv.slice(3) : ["worst", "one", "empty", "huge"];
const BASE = (process.env.BASE ?? "http://localhost:5180") + "/demo/show";
mkdirSync(OUT, { recursive: true });
const browser = await chromium.launch({ channel: "chrome", headless: true });
const errors: string[] = [];

const VIEWS = [
  { name: "tv1080", w: 1920, h: 1080, q: "tv", scale: 1 },
  { name: "tv720", w: 1280, h: 720, q: "tv", scale: 1 },
  { name: "phone", w: 390, h: 844, q: "", scale: 2 },
  { name: "side", w: 844, h: 390, q: "", scale: 2 },
  { name: "remote", w: 390, h: 844, q: "remote", scale: 2 },
] as const;

async function page(w: number, h: number, scale: number): Promise<Page> {
  const c = await browser.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: scale, reducedMotion: "reduce", hasTouch: false });
  const p = await c.newPage();
  p.on("pageerror", (e) => errors.push(`${p.url()} pageerror: ${e.message}`));
  p.on("console", (m) => m.type() === "error" && errors.push(`${p.url()} console: ${m.text()}`));
  return p;
}

/**
 * Overflow: any text element wider than the screen or than its box. Only what can be seen counts: text inside a faded
 * (opacity 0) or hidden ancestor is waiting off stage, and text cut by an ancestor's overflow (an ellipsis) is cut.
 */
const overflow = (p: Page) =>
  p.evaluate(() => {
    const out: string[] = [];
    // No named helpers in here: tsx would wrap them in its __name(), which the page does not have.
    for (const el of document.querySelectorAll<HTMLElement>(".show-root *")) {
      if (!el.textContent?.trim() || el.children.length > 3) continue;
      let r: DOMRect | null = el.getBoundingClientRect();
      for (let a: HTMLElement | null = el; a && r; a = a.parentElement) {
        const cs = getComputedStyle(a);
        if (cs.visibility === "hidden" || cs.display === "none" || Number(cs.opacity) === 0) r = null;
        else if (a !== el && cs.overflow !== "visible") {
          const b = a.getBoundingClientRect();
          const left = Math.max(r.left, b.left), right = Math.min(r.right, b.right), top = Math.max(r.top, b.top), bottom = Math.min(r.bottom, b.bottom);
          r = right <= left || bottom <= top ? null : new DOMRect(left, top, right - left, bottom - top);
        }
      }
      if (!r?.width) continue;
      if (r.right > innerWidth + 1 || r.left < -1 || r.bottom > innerHeight + 1) out.push(`${el.className || el.tagName}: off screen (${Math.round(r.left)},${Math.round(r.top)} ${Math.round(r.width)}x${Math.round(r.height)}) "${el.textContent.trim().slice(0, 40)}"`);
      else if (el.scrollWidth > el.clientWidth + 1 && getComputedStyle(el).overflow === "visible") out.push(`${el.className || el.tagName}: wider than its box by ${el.scrollWidth - el.clientWidth}px "${el.textContent.trim().slice(0, 40)}"`);
    }
    return out;
  });

for (const set of SETS) {
  for (const v of VIEWS) {
    const p = await page(v.w, v.h, v.scale);
    const q = new URLSearchParams({ data: set });
    if (v.q) q.set(v.q, "");
    await p.goto(`${BASE}?${q}`);
    // The big screen only follows: it is stepped from a remote tab in the same browser (a BroadcastChannel).
    let driver = p;
    if (v.q === "tv") {
      driver = await p.context().newPage();
      await driver.goto(`${BASE}?${new URLSearchParams({ data: set, remote: "" })}`);
    }
    await p.waitForTimeout(800);
    const shoot = async (name: string) => {
      await p.screenshot({ path: `${OUT}/${name}.png` });
      for (const o of await overflow(p)) errors.push(`${name}: ${o}`);
    };
    // The worst case opens with 30 people (about 17 steps of the opening) before its photos.
    const steps = set === "huge" ? 3 : set === "worst" ? 44 : 5;
    for (let i = 0; i < steps; i++) {
      await shoot(`${set}-${v.name}-${String(i).padStart(2, "0")}`);
      await driver.keyboard.press("ArrowRight");
      await p.waitForTimeout(set === "huge" ? 1500 : 700);
    }
    // The closing screens and the end card.
    await driver.keyboard.press("End");
    for (let k = 2; k >= 0; k--) {
      await p.waitForTimeout(set === "huge" ? 2500 : 1400);
      await shoot(`${set}-${v.name}-closing-${k}`);
      await driver.keyboard.press("ArrowLeft");
    }
    await p.context().close();
  }
}
console.log(JSON.stringify([...new Set(errors)], null, 1));
await browser.close();
