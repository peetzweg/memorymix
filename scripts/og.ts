/**
 * The link preview picture: public/og.jpg, 1200 × 630, what a messenger shows under a link to the app (an
 * invite link included) and to the landing page. The same for every link: nothing about a mix is in it.
 * In the app's look: true white, Cooper, the line that says what it is, and the app's mark under it, the ring of
 * eight (src/brand/marks.ts, the app icon), as on the landing page. Drawn by Chrome through
 * Playwright, so the type is Cooper itself; needs Google Chrome installed.
 *
 *   pnpm exec tsx scripts/og.ts
 */
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";
import { APP_NAME, APP_TAGLINE, OG_IMAGE } from "../app.config";
import { MIX, ring } from "../src/brand/marks";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const font = (file: string) => `url(data:font/woff2;base64,${readFileSync(join(ROOT, "src", "styles", "fonts", file)).toString("base64")}) format("woff2")`;

// The ring as the app icon draws it, cropped to the ring itself.
const mark = `<svg viewBox="120 120 784 784" width="214" height="214" aria-hidden="true">${ring(250, 262, 262, MIX)}</svg>`;

const html = `<!doctype html><meta charset="utf-8"><style>
  @font-face { font-family: Cooper; src: ${font("Cooper-Regular.woff2")}; font-weight: 400; }
  @font-face { font-family: Cooper; src: ${font("Cooper-SemiBold.woff2")}; font-weight: 600; }
  * { box-sizing: border-box; margin: 0; }
  html, body { width: ${OG_IMAGE.width}px; height: ${OG_IMAGE.height}px; background: #fff; color: #201D1D; font-family: Cooper; -webkit-font-smoothing: antialiased; }
  body { display: flex; flex-direction: column; align-items: center; justify-content: center; text-align: center; padding-top: 56px; }
  .brand { position: absolute; left: 56px; top: 44px; font-weight: 600; font-size: 34px; }
  h1 { font-weight: 600; font-size: 84px; line-height: 1.02; letter-spacing: -0.012em; }
  svg { display: block; margin-top: 40px; isolation: isolate; }
</style>
<p class="brand">${APP_NAME}</p>
<h1>${APP_TAGLINE.replace(/, /, ",<br>")}</h1>
${mark}`;

const browser = await chromium.launch({ channel: "chrome" });
const page = await browser.newPage({ viewport: { width: OG_IMAGE.width, height: OG_IMAGE.height } });
await page.setContent(html, { waitUntil: "load" });
await page.evaluate(() => document.fonts.ready);
await page.screenshot({ path: join(ROOT, "public", OG_IMAGE.file.slice(1)), type: "jpeg", quality: 88 });
await browser.close();
console.log(`public${OG_IMAGE.file}`);
