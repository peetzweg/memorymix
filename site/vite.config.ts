/**
 * The landing page: a static folder, site/dist/. Nothing of the app's bundle, no service worker, no framework.
 * After opencostsplit/site/vite.config.ts.
 *
 *   pnpm site:dev       http://localhost:5190
 *   pnpm site:build     site/dist/
 *
 * The favicon and the link preview picture come from the app itself (../public), so the page looks like it.
 * The picture (the ring and the terrazzo, site/art.ts, `%MARK%` and `%SPECKS%` in index.html) and the ink splot
 * (`%SPLOT:seed%`) are cut at build time by the app's own src/app/splot.ts, and Ko-fi's marks (`%KOFI_CUP%`,
 * `%KOFI_WORDMARK%`, src/kofi/marks.ts) and what it costs (`%COSTS%`, site/costs.ts) are written in too, so the
 * page is whole as plain HTML and CSS. One small script runs on it, loaded async: src/main.ts, Ko-fi's toast, the
 * cup's wake and the quick trip down to Donate. Nothing waits for it, and without it every link still works.
 */
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig, type Plugin } from "vite";
import { APP_DESCRIPTION, APP_NAME, APP_TAGLINE, OG_IMAGE } from "../app.config";
import { splotShape, W } from "../src/app/splot";
import { mark, specks } from "./art";
import { COSTS } from "./costs";
import { SITE } from "./site.config";
import { kofiCup, kofiWordmark } from "./src/kofi/marks";

const HERE = dirname(fileURLToPath(import.meta.url));
const APP = join(HERE, "..");
const FILES: Record<string, string> = {
  "/og.jpg": join(APP, "public", "og.jpg"),
  "/favicon.png": join(APP, "public", "icons", "favicon-64.png"),
  "/favicon-32.png": join(APP, "public", "icons", "favicon-32.png"),
  "/apple-touch-icon.png": join(APP, "public", "icons", "apple-touch-icon.png"),
};

/** A splot as inline SVG: its width comes from CSS, its height from the shape. */
const splot = (seed: string) => {
  const s = splotShape(seed);
  return `<svg viewBox="0 0 ${W} ${s.h.toFixed(2)}" aria-hidden="true" focusable="false"><path d="${s.d}"/></svg>`;
};
const esc = (t: string) => t.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
/** What it costs (site/costs.ts): today, then a line for each cost to come, its amount first. */
const costs = () =>
  `<p>${esc(COSTS.now)}</p><ul class="costs">${COSTS.later.map(([amount, what]) => `<li><b>${esc(amount)}</b> ${esc(what)}</li>`).join("")}</ul>`;
const TYPES: Record<string, string> = { jpg: "image/jpeg", png: "image/png", svg: "image/svg+xml" };

function landing(): Plugin {
  return {
    name: "landing",
    transformIndexHtml: (html) =>
      html
        .replace("%MARK%", mark())
        .replace("%SPECKS%", specks())
        .replace(/%SPLOT:([\w-]+)%/g, (_, seed: string) => splot(seed))
        .replace("%KOFI_CUP%", kofiCup())
        .replace("%KOFI_WORDMARK%", kofiWordmark("support-wordmark"))
        .replace("%COSTS%", costs())
        .replaceAll("%KOFI_URL%", SITE.kofi)
        .replaceAll("%APP_NAME%", APP_NAME)
        .replaceAll("%APP_TAGLINE%", APP_TAGLINE)
        .replaceAll("%APP_DESCRIPTION%", APP_DESCRIPTION)
        .replaceAll("%APP_URL%", SITE.APP_URL)
        .replaceAll("%SITE_URL%", SITE.URL)
        .replaceAll("%OCS_URL%", SITE.ocs)
        .replaceAll("%OG_IMAGE_ALT%", OG_IMAGE.alt),
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const file = FILES[req.url?.split("?")[0] ?? ""];
        if (!file) return next();
        res.setHeader("Content-Type", TYPES[file.split(".").pop()!] ?? "application/octet-stream");
        res.end(readFileSync(file));
      });
    },
    generateBundle(_opts, bundle) {
      for (const [url, file] of Object.entries(FILES)) this.emitFile({ type: "asset", fileName: url.slice(1), source: readFileSync(file) });
      const sizes: Record<string, number> = {};
      for (const [fileName, item] of Object.entries(bundle)) {
        if (item.type === "asset" && fileName.endsWith(".mp4")) {
          sizes[`/${fileName}`] = typeof item.source === "string" ? Buffer.byteLength(item.source) : item.source.byteLength;
        }
      }
      if (Object.keys(sizes).length > 0) {
        this.emitFile({ type: "asset", fileName: "video-sizes.json", source: JSON.stringify(sizes) });
      }
    },
  };
}

/**
 * Fetch Cooper's two upright files with the page, not after the first paint (as the app does, ../vite.config.ts).
 * When they are late, the measured fallback in src/styles/font.css keeps every line where it is. The italic is for
 * one aside and comes when asked. Build only: in dev the files' addresses differ.
 */
function preloadFont(): Plugin {
  return {
    name: "preload-font",
    apply: "build",
    transformIndexHtml: {
      order: "post",
      handler: (_html, ctx) =>
        Object.keys(ctx.bundle ?? {})
          .filter((f) => /Cooper-(Regular|SemiBold)-[\w-]+\.woff2$/.test(f))
          .map((file) => ({ tag: "link", attrs: { rel: "preload", href: `/${file}`, as: "font", type: "font/woff2", crossorigin: "" }, injectTo: "head" as const })),
    },
  };
}

export default defineConfig({
  root: HERE,
  base: "/",
  publicDir: false,
  plugins: [landing(), preloadFont()],
  server: { port: 5190, strictPort: true, host: true, fs: { allow: [APP] } },
  preview: { port: 5191, strictPort: true },
  build: { outDir: join(HERE, "dist"), emptyOutDir: true },
});
