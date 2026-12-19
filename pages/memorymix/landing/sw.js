// Added to the landing page at memorymix.pages.dev. The app itself was served here for its first hour (2026-12-13)
// and installs a service worker at /sw.js, which would keep showing the app here instead of this page. A browser
// that has it fetches this file in its place: it removes itself and reloads the page from the network.
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (event) => {
  event.waitUntil(
    self.registration
      .unregister()
      .then(() => self.clients.matchAll({ type: "window" }))
      .then((clients) => clients.forEach((client) => client.navigate(client.url))),
  );
});
