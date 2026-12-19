# The pages.dev addresses

Two Cloudflare Pages projects, held for their names until the app has a domain of its own. The app itself stays the `memory-mix` Worker (`../wrangler.jsonc`): Pages can't hold Durable Objects. The layout is the one planned for a custom domain: the landing page at the top, the app at `app.`.

| Address | What it is | From |
| --- | --- | --- |
| **memorymix.pages.dev** | The landing page (`site/`), the address to share. Its "Start a mix" goes to the app. Production of the `memorymix` project | `site/dist` + `memorymix/landing/` |
| **app.memorymix.pages.dev** | The app. `_worker.js` hands every request, unchanged, to the Worker over a service binding, so the address bar, invite links and the TV's QR code all say app.memorymix.pages.dev (they come from `location.origin`). The `app` branch of the same project | `memorymix/app/` |
| **momentmix.pages.dev** | A name kept for later. Sends everyone to memorymix.pages.dev (302, so it can change) | `momentmix/public/` |

`pnpm run deploy:pages` builds the landing page and deploys all three. A new version of the app is only `pnpm run deploy`: app.memorymix.pages.dev serves it at once.

- **memorymix.pages.dev served the app itself for its first hour** (2026-12-13), before the landing page. `memorymix/landing/_redirects` sends the app's own paths (`/join/…`, `/m/…`, `/tv`, `/pair`, `/transfer`, `/demo/…`) on to app.memorymix.pages.dev, so links made then still work; the part after `#` survives. `memorymix/landing/sw.js` replaces the app's service worker in a browser that installed it then, and removes itself; without it, that browser would keep showing the app shell there. Tested: a browser with the app's worker installed gets the landing page on its next visit, with no worker left.
- **One address per mix.** A browser keeps a mix's key per address, so someone who joined at the Worker's own `*.workers.dev` address isn't in that mix at app.memorymix.pages.dev. The old address keeps working.
- **Requests:** the landing page is static and costs nothing. Every request to app.memorymix.pages.dev runs the pass-through, the app's files too. `docs/cloudflare-free-plan.md` has what that costs.
- **The app is a branch, not production.** That is how Pages gives one project a second address. The `app` alias always points at the branch's latest deployment; delete that deployment and the app is gone from this address (the Worker's own address stays).
- **Made with `--force`** (2026-12-13). Wrangler 4.171 turns `pages project create` into a Worker deploy unless given `--force`, and run in the repo root it deployed a copy of the whole app under the new name (deleted again two minutes later). Both projects exist now, so later commands go to Pages without it. `deploy.sh` deploys from a copy outside the repo, because the app's build leaves `.wrangler/deploy/config.json` at the root, which wrangler finds first, and Pages takes no `--config`.
