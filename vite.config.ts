import { cloudflare } from "@cloudflare/vite-plugin";
import react from "@vitejs/plugin-react";
import { execSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { defineConfig, type CSSOptions, type Plugin } from "vite";
import { VitePWA } from "vite-plugin-pwa";
import { APP_DESCRIPTION, APP_NAME, OG_IMAGE, SITE_URL, THEME } from "./app.config";
import { webManifest } from "./manifest.config";

// After opencostsplit/vite.config.ts, trimmed: one icon, no launch screens, no handoff or move.

/** Short commit of the build, so you can tell which version a phone runs. */
const commit = (() => {
  try {
    return execSync("git rev-parse --short HEAD").toString().trim() + (execSync("git status --porcelain -- .").toString().trim() ? "+" : "");
  } catch {
    return "dev";
  }
})();

/** The link preview picture's hash, in its address: a messenger that kept the old one fetches the new one. */
const ogHash = () => {
  try {
    return createHash("sha256").update(readFileSync(new URL(`./public${OG_IMAGE.file}`, import.meta.url))).digest("hex").slice(0, 10);
  } catch {
    return "0";
  }
};

/** The %NAME% placeholders in index.html's head, from app.config.ts. */
function appHead(): Plugin {
  return {
    name: "app-head",
    transformIndexHtml: {
      order: "pre",
      handler: (html) =>
        html
          .replaceAll("%APP_NAME%", APP_NAME)
          .replaceAll("%APP_DESCRIPTION%", APP_DESCRIPTION)
          .replaceAll("%THEME_LIGHT%", THEME.light)
          .replaceAll("%THEME_DARK%", THEME.dark)
          .replaceAll("%SITE_URL%", SITE_URL)
          .replaceAll("%OG_IMAGE%", `${SITE_URL}${OG_IMAGE.file}?v=${ogHash()}`)
          .replaceAll("%OG_IMAGE_TYPE%", OG_IMAGE.type)
          .replaceAll("%OG_IMAGE_WIDTH%", String(OG_IMAGE.width))
          .replaceAll("%OG_IMAGE_HEIGHT%", String(OG_IMAGE.height))
          .replaceAll("%OG_IMAGE_ALT%", OG_IMAGE.alt),
    },
  };
}

/**
 * Fetch the typeface's two upright files (Cooper Regular and SemiBold, src/styles/font.css) alongside the script,
 * not after the first paint: on a first visit over a slow line they are then usually in before anything is
 * drawn, and nothing swaps. (When they aren't, the matched fallback in src/styles/font.css keeps the layout still.)
 * The italic is only for asides and comes when asked. Build only: in dev the files' addresses differ.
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

/**
 * The manifest, written by us rather than by VitePWA: the plugin adds a default `theme_color` of its own,
 * and the manifest must have none (manifest.config.ts). Served in dev, emitted in the build.
 */
function manifest(): Plugin {
  const body = JSON.stringify(webManifest());
  return {
    name: "manifest",
    configureServer(server) {
      server.middlewares.use("/manifest.webmanifest", (_req, res) => {
        res.setHeader("Content-Type", "application/manifest+json");
        res.end(body);
      });
    },
    generateBundle() {
      this.emitFile({ type: "asset", fileName: "manifest.webmanifest", source: body });
    },
  };
}

/**
 * The show's sizes follow the box it is drawn in. src/show/show.css sizes type and space in `vh`, which on a phone
 * is the screen with Safari's bars hidden, while the show is the box with them shown (100dvh): sideways in Safari
 * the title card's title was half as big again as meant and Play fell off the bottom; upright, the remote's square
 * was squashed. Every `vh` length in that file is followed by the same declaration in `dvh`: a browser that knows
 * `dvh` (every phone since 2022) takes it, an older TV browser keeps the `vh` line. On a TV and in Chrome's tests
 * the two are the same, so nothing there changes.
 */
const VH = /(\d)vh\b/;
type PostcssPlugin = NonNullable<Exclude<CSSOptions["postcss"], string | undefined>["plugins"]>[number];
const showDvh: PostcssPlugin = {
  postcssPlugin: "show-dvh",
  // Not a second declaration in the same rule: the minifier keeps only the last of two, and the `vh` line for an
  // older TV browser was gone. An `@supports` block right after the rule, in the same place in the cascade.
  Rule(rule, { AtRule }) {
    if (!rule.source?.input.file?.endsWith("/src/show/show.css")) return;
    for (let up = rule.parent; up && up.type === "atrule"; up = up.parent as typeof up) if ("name" in up && (up.name === "supports" || String(up.name).endsWith("keyframes"))) return;
    const copy = rule.clone({ nodes: [] });
    rule.each((n) => {
      if (n.type === "decl" && VH.test(n.value)) copy.append(n.clone({ value: n.value.replace(new RegExp(VH, "g"), "$1dvh") }));
    });
    if (!copy.nodes.length) return;
    rule.after(new AtRule({ name: "supports", params: "(height: 1dvh)" }).append(copy));
  },
};

export default defineConfig({
  css: { postcss: { plugins: [showDvh] } },
  define: {
    __COMMIT__: JSON.stringify(commit),
    __BUILT_AT__: JSON.stringify(new Date().toISOString()),
  },
  plugins: [
    react(),
    appHead(),
    preloadFont(),
    manifest(),
    // `cloudflare()` runs the Worker and its Durable Objects inside `vite dev`, the same as in production.
    cloudflare(),
    VitePWA({
      // Never reload under someone's finger: src/pwa.ts decides when a new version is swapped in.
      registerType: "prompt",
      // src/pwa.ts registers it itself.
      injectRegister: false,
      // Our own (manifest() above), linked from index.html.
      manifest: false,
      workbox: {
        // Everything the app shows, the icons and the display face included, so it opens with no network.
        // `json`: the map's land (src/map), so the show's journeys draw offline too.
        globPatterns: ["**/*.{js,css,html,svg,png,ico,webp,woff2,webmanifest,json}"],
        // The link preview picture is for messengers, never shown in the app. The finest coastline (3 MB) is
        // only drawn when a mix sits around one town: it is fetched when first needed and kept (below), and
        // the map falls back to the coarser coast, which IS precached, when there is no network.
        globIgnores: ["**/og.*", "**/land-10m-*.json"],
        runtimeCaching: [
          {
            urlPattern: /\/assets\/land-10m-.*\.json$/,
            handler: "CacheFirst",
            options: { cacheName: "map-fine-coast", expiration: { maxEntries: 2 } },
          },
        ],
        // The first time the app is opened, the service worker takes the page over at once. A later
        // version still waits until src/pwa.ts lets it in.
        clientsClaim: true,
        // The API (and the photos it serves) must always reach the Worker.
        navigateFallbackDenylist: [/^\/api\//],
      },
    }),
  ],
  // One copy of React even when the kit is a `link:` to a checkout with its own node_modules.
  resolve: { dedupe: ["react", "react-dom"] },
});
