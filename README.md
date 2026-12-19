<img src="assets/icon.svg" width="64" height="64" alt="">

# Memory Mix

A few photos per friend, made into a slideshow you watch together. Then it's gone: a mix has an end date, and on that date the server deletes it and every photo.

An offline-first PWA on [spaces-kit](https://github.com/peetzweg/spaces-kit) 1.1.0, from npm (Cloudflare Durable Objects). No accounts: people join through an invite link and pick a name. It follows the [handbook](https://github.com/peetzweg/handbook); Open Cost Split is its older sibling.

**Status: a first MVP, built in one sprint on 2026-12-06.** Live on Cloudflare's Workers Free plan: the landing page at **https://memorymix.pages.dev**, the app at **https://app.memorymix.pages.dev**. The app's address hands every request to the Cloudflare Worker; [pages/README.md](pages/README.md) says why.

## Run it

```sh
pnpm install
pnpm dev          # the app, with the Worker and its Durable Objects inside Vite
pnpm test         # the rules and the server, in one Node process (no Cloudflare)
pnpm build        # typecheck, then the production build
pnpm site:dev     # the landing page
pnpm run deploy   # build, then deploy the Worker (the app, at both addresses). `run`: pnpm has a deploy of its own
pnpm run deploy:pages  # the landing page, and the pages.dev addresses when pages/ changes
```

`/demo/show` plays the slideshow with sample pictures and no server.

## How it's put together

| | |
| --- | --- |
| `src/core/mix.ts` | **The contract**: the ops (`photo.add`, `photo.edit`, `photo.remove`), the reducer, the rules, the limits, the app's routes. The Worker and the app both import it |
| `worker/index.ts` | `MemoryMix`, one Durable Object per mix: members, the log of ops, and the photos as rows in its own SQLite. Deletes itself on the mix's end date |
| `src/photos/` | Shrinking a photo or a video on the device, reading its date and position, sending it, showing it |
| `src/app/` | The screens: your mixes, a mix, adding photos, inviting, joining |
| `src/show/` | The slideshow. It knows nothing about spaces: it gets slides and a way to load each picture (`src/show/types.ts`) |
| `site/` | The landing page, its own build |
| `pages/` | The pages.dev addresses: the landing page at memorymix.pages.dev, the app at app.memorymix.pages.dev (handed on to the Worker), momentmix.pages.dev sending people to the landing page |

A photo is at most 2048 px on its long edge and 1.9 MB (one row of a Durable Object's SQLite holds 2 MB). The device shrinks it before sending, which also drops the data embedded in the file: where a photo was taken is shared only when the person says yes to showing it, and nobody types a place or a date. A video is at most 30 seconds, two a person. The phone makes it smaller first, the same way: H.264 and AAC in an MP4 (every TV and laptop plays that), at most 1080p and 30 frames a second, about 16 MB for 30 seconds and never over 20 MB. A phone that can't sends the original if it is under 20 MB.

**Sized for Cloudflare's Workers Free plan**, where one Durable Object (one mix) holds 1 GB and the whole account 5 GB. One constant says so, `PLAN_BYTES_PER_MIX` in `src/core/mix.ts`, and the rest follows from it: the kit's size cap for a mix (`MIX_MAX_BYTES`, 950 MB), the room kept for its log, where uploads stop (about 900 MB of photos and videos), and how many photos a person may add (12; up to 30 on Workers Paid). Photos come first: a video is taken only while everyone in the mix still has room for all their photos. Moving to Workers Paid is that one number, 10 GB. [docs/cloudflare-free-plan.md](docs/cloudflare-free-plan.md) has every free-plan limit the app can meet, when an evening meets it and what the app does then.
