// app.memorymix.pages.dev (the project's `app` branch): every request goes, unchanged, to the `memory-mix` Worker,
// the real app (../../../wrangler.jsonc). Nothing is served from here. The address stays app.memorymix.pages.dev,
// so invite links and the TV's QR code use it (they are built from location.origin).
export default {
  fetch: (request, env) => env.APP.fetch(request),
};
