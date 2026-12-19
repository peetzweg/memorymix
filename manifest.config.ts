import { APP_DESCRIPTION, APP_NAME, THEME } from "./app.config";

/**
 * The web app manifest (vite.config.ts writes it as /manifest.webmanifest). After
 * opencostsplit/manifest.config.ts, with one icon.
 *
 * No `theme_color`, on purpose (handbook pwa/android-standalone.md): Chrome on Android paints an installed
 * app's navigation bar with it, baked in at install, and can't follow dark mode. Without it the bar is the
 * system's own light or dark. The status bar takes the page's theme-color meta tags instead.
 * No `orientation`: the slideshow is watched both ways, on a phone and on a big screen.
 */
export const webManifest = () => ({
  id: "/",
  start_url: "/",
  scope: "/",
  name: APP_NAME,
  short_name: APP_NAME,
  description: APP_DESCRIPTION,
  lang: "en",
  // The launch screen while Chrome starts the app: the light page's.
  background_color: THEME.light,
  display: "standalone" as const,
  categories: ["photo", "social", "lifestyle"],
  icons: [
    { src: "/icons/icon-192.png", sizes: "192x192", type: "image/png" },
    { src: "/icons/icon-512.png", sizes: "512x512", type: "image/png" },
    { src: "/icons/maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
  ],
});
