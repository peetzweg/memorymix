# Memory Mix on Cloudflare's Workers Free plan

Notes, 2026-12-12. Memory Mix runs on Workers Free for now. This page lists each limit of that plan the app can meet, where Cloudflare documents it, when a real evening meets it, and what the app does then. The numbers in the code follow from one constant, `PLAN_BYTES_PER_MIX` in `src/core/mix.ts` ("Room").

How to read the marks:
- **[doc]**: Cloudflare's documentation, read on 2026-12-12; the date after it is the page's own `dateModified`.
- **[measured]**: measured in the tests (`worker/cap.test.ts`), whose in-memory SQLite counts pages the way a Durable Object's database does.
- **[counted]**: worked out from the code, statement by statement. Cloudflare counts a row written for every row and every index entry a statement touches; nothing local counts rows, so these are not measured.
- **[assumed]**: an estimate of real photos and videos, not measured.

## The limits

| Limit (Free) | Paid | Source | When a mix meets it | What happens, what the app does |
| --- | --- | --- | --- | --- |
| **1 GB storage per Durable Object** (one mix is one object) | 10 GB | [doc] DO limits, FAQ "exceeds its storage limit" (2026-11-13); "What are Durable Objects", footnote: "currently 1 GB" (2026-11-21). The limits table itself says 10 GB without a Free note: the pages disagree, the app takes the lower. | Never: the mix stops itself at 950 MB (below) | Cloudflare: writes fail with `database or disk is full: SQLITE_FULL`; reads and deletes still work. The app refuses uploads first, in its own words. If Cloudflare refuses anyway, the person reads "This mix has no room for more photos." |
| **5 GB storage per account**, all mixes together | unlimited (billed per GB-month) | [doc] DO limits table and footnote 3 (2026-11-13); DO pricing "SQL Stored data 5 GB (total)" (2026-12-11) | 5 full mixes, or about 10 to 20 typical ones, alive at the same time (below) | Not documented what fails. Taken to be the same `SQLITE_FULL` on writes. Every mix on the account stops taking photos, joins and names until mixes end. The app can't see the account's use without an API token, so it can't warn first. The server answers 503 `server-full`; the person reads "Memory Mix is out of room right now. Try again in a few days." Nothing is left half written (below). |
| **100,000 rows written a day**, account-wide | 50 million a month included | [doc] DO pricing (2026-12-11). Index entries, deletes and `setAlarm()` count. | Far for real mixes; one person spamming edits can take 30% of it (below) | "further operations on your Durable Objects may fail with an error", until 00:00 UTC. The error text isn't documented. Any error whose text says exceeded, limit, quota, free tier or daily becomes 503 `today`: "Memory Mix has done all it can for today. Try again tomorrow." |
| **5 million rows read a day**, account-wide | 25 billion a month included | [doc] DO pricing (2026-12-11). A full table scan counts every row. | Far for typical mixes; a 30-person mix's busiest day may use 20 to 40% (below) | As rows written. Reads fail in the show too. What the show draws for a photo it can't fetch was not checked. |
| **100,000 Durable Object requests a day** | 1 million a month included | [doc] DO pricing (2026-12-11). HTTP requests, socket upgrades and alarms count; incoming WebSocket messages count 1 per 20. | About 25 typical evenings or 4 big shows a day (below) | As rows. A failed call to an object becomes 503 `today` in the Worker. |
| **13,000 GB-s of Durable Object duration a day** | 400,000 GB-s a month included | [doc] DO pricing (2026-12-11). 128 MB per object while awake; a hibernating WebSocket costs nothing. | About 30 evenings a day (below) | As rows. |
| **100,000 Worker requests a day** | 10 million a month included | [doc] Workers limits and pricing (2026-11-25, 2026-12-08). Only `/api/*` runs the Worker (`run_worker_first`); the app's files are free and unlimited. | Same count as DO requests: every API call goes through the Worker | Cloudflare answers 429 with a page of its own (Error 1027), until 00:00 UTC. The app's files still load. The app reads a 429 that isn't its own JSON as "Memory Mix has done all it can for today. Try again tomorrow." |
| **10 ms CPU per Worker request** | 30 s default | [doc] Workers limits (2026-11-25) | Not expected: the Worker only routes; videos stream through without being read. The Durable Object has its own 30 s | Error 1102. Not measured locally. Check `cpuTime` in the logs after the first deploy. |
| **100 MB request body** (by the zone's plan, workers.dev is Free) | 100 MB (Pro), 200 MB (Business) | [doc] Workers limits (2026-11-25) | Never: a video is at most 20 MB | 413 |
| **WebSocket message 32 MiB** (received) | same | [doc] DO limits (2026-11-13) | Never: an op is at most 4 KB and the kit sends at most 100 at once | n/a |
| **8 MB per row or BLOB, 100 KB per statement** | same | [doc] DO limits (2026-11-13) | Never: a photo is one row of at most 1.9 MB; a video is kept in 1 MiB pieces | n/a |
| **Static assets: 20,000 files, 25 MiB each** | 100,000 files | [doc] Workers limits (2026-11-25) | Never: the build is 36 files, none over 5 MB | n/a |
| **SQLite-backed Durable Objects only** | both kinds | [doc] DO migrations (2026-09-28), DO overview (2026-07-15) | Both classes (`MemoryMix`, `TvSlot`) are `new_sqlite_classes` | n/a |
| **100 Durable Object classes** | 500 | [doc] DO limits (2026-11-13) | 2 used | n/a |
| **Rate limit bindings** (`SPACES_ANON_LIMIT`, `TV_LIMIT`) | | [doc] rate-limit binding page (2026-11-12) says nothing about plans | Unknown on Free. `wrangler deploy` will say. Both are optional: the kit and `worker/pair.ts` run without them | |
| **Workers Logs: 0.5 GB a day, 7 days** (`observability.enabled`) | more, billed | [doc] Observability pricing (2026-11-11) | Unlikely; the app logs little | "Cloudflare stops ingesting new data" until 00:00 UTC. The app is unaffected. |

## What one mix may hold, and why

All in `src/core/mix.ts`, "Room". Change `PLAN_BYTES_PER_MIX` and the rest follows.

| | Free | How |
| --- | --- | --- |
| `PLAN_BYTES_PER_MIX` | 1,000,000,000 | The plan's storage for one Durable Object (Cloudflare's GB is 10⁹ bytes) |
| `MIX_MAX_BYTES`, the kit's `maxBytes` | 950,000,000 | 95%: SQLite's own pages, the kit's 1 MiB reserve above its cap, and uploads racing each other stay under Cloudflare's limit |
| `MIX_MAX_OPS`, the kit's `maxOps` | 10,000 | Was the kit's 100,000. A busy 30-person mix writes a few thousand ops: a photo is one `photo.add` and a few `photo.edit`s, a person a dozen more. A full log stops photos and names, never the show |
| `MIX_MAX_OP_BYTES`, the kit's `maxOpBytes` | 4,096 | Was 16 KB. The largest op the app sends is under 1 KB; the kit's own `space.info` can be 2 KB |
| `ROOM_FOR_THE_REST` | 50,080,000 | The longest log, 10,000 × (4,096 + 512) = 46 MB, plus 4 MB for people, keys and links. [measured] an op padded to 3.9 KB takes 4,164 bytes, under the 4,608 counted |
| `MEDIA_MAX_BYTES` | 899,920,000 | What photos, videos and pictures of people may take together. Uploads stop here |
| `PER_PERSON_MAX` | 14 (the app offers 12, no choice) | As many as fit for 30 people at the largest size: (899.92 − 30 × 0.15) / (30 × 2.1) = 14.2. Was 30, which can't fit 1 GB: 30 × 30 × 2.1 MB = 1.9 GB |
| `CLIP_MAX_BYTES` | 20 MB | Was 30. The phone makes a video smaller before sending it (`src/photos/shrink-plan.ts`): 1080p H.264 at 4 Mbit/s and its sound. 30 seconds of 4K from a phone came to 15.8 MB, made in Chrome on a Mac. 30.5 seconds with the loudest sound a phone records is 16.6 MB, and 20% on top for phone encoders that go over the bitrate they are asked for. A phone that can't make a video smaller sends the original only if it is under this too |
| `CLIPS_PER_PERSON` | 2 | Was 3 |
| Photo, thumbnail, picture of yourself | 1.9 MB, 200 KB, 150 KB | Unchanged. A photo not yet added is held at 2.1 MB |

**Photos first.** The mix holds back room for every photo the people in it may still add, at the largest size, and for a picture of each person who has none (`heldForPhotos` in `worker/index.ts`):
- A **video** is taken only if, after it, all of that still fits. `/status` says how big a video fits (`videoRoom`). The app offers videos only when one fits. How big a video is becomes known only once the phone has made it smaller; the server refuses one that doesn't fit from the length it is sent with, before taking any of it.
- A **photo** may use its own person's room and room held for people who came later, never room held for people who were there first. So whoever was in the mix while there was room keeps it. The one who can find the mix full is a newcomer to a mix that filled up: people who leave keep their photos in the mix, so a mix can fill past what 30 people's limits add up to. `/status` tells each person whether a photo of theirs still fits (`photosFit`). When it doesn't, the app shows no empty places and no Add button, only "This mix has no room for more photos."

Why these video numbers: with 2 videos of 20 MB, ten people get all 12 of their photos and two videos each **even at the largest sizes**: 10 × (10 × 2.1 + 2 × (20 + 2.1) + 0.15) = 653.5 MB of 899.9, with 246 MB to spare [measured: 655 MB in the database]. Thirteen people fit that way. Before videos were made smaller on the phone it was 30 MB each and 853.5 MB for the ten.

Three videos a person would now fit too: ten people with every photo and three videos of 20 MB each is 853.5 MB, the same as the guarantee before. `CLIPS_PER_PERSON` stays 2 for now; raising it to 3 is a product choice the numbers allow.

## What a real evening holds

[assumed] A photo shrunk to 2048 px weighs about 0.75 MB with its thumbnail. A video of 15 to 20 seconds, made smaller on the phone, is about 8 to 11 MB (30 seconds of 4K came to 15.8 MB in Chrome on a Mac, 0.53 MB a second).

| Mix | At the largest sizes | Real sizes [assumed] | Fits? |
| --- | --- | --- | --- |
| 8 friends, 11 photos and 1 video each | 8 × (11 × 2.1 + 22.1) = 361.6 MB | about 150 MB | yes, with room for about 75 more videos of 10 MB |
| 10 friends, 10 photos and 2 videos each | 653.5 MB | about 275 MB | yes, always (it's the guarantee) |
| 30 people, 12 photos each, no videos | 760.5 MB | about 270 MB | yes, always. Videos get what's left, first come, first served: at least 139 MB at the start (6 videos at the cap), about 600 MB once real photos are in |
| 30 people, 12 photos and 1 or 2 videos each | | 270 MB + 30 to 60 videos | about 60 videos of 10 MB fit, or about 40 of 30 seconds (16 MB). Later ones are refused with "There's no more room for videos in this mix. Photos still fit." |

**Several mixes at once.** The account's 5 GB is shared by every mix alive: 5 mixes filled to the cap, or 10 to 20 typical ones (230 to 475 MB). A mix's storage is freed on its end date (the kit's `deleteAll()`), after 1, 7 or 30 days. During testing that is far. Once many groups use it, it is the first limit Memory Mix meets on Free.

## Rows, requests and time in a day

[counted] Rows written:
- a photo: 9. Its two files are 2 each (the row and its key). `photo.add` is 3 for the log (the row, its unique id, the sequence) and 2 for `mix_photos`.
- a 20-second video (about 10 MB, made smaller on the phone): about 30. Its 10 pieces are 2 each, plus its still and its op. One at the cap, 20 MB: about 50.
- a picture of yourself: 5. A join: about 8. Any other op (a hello, "I'm finished", an edit): 3. Starting the show: 4.

| | Rows written | Rows read | Requests (Worker and object) | Object awake |
| --- | --- | --- | --- | --- |
| Typical evening: 8 friends, 11 photos and 1 video each, a 10-minute show led from a phone on a TV | about 1,250 | about 100,000: uploads scan the mix's file table (`sweep`, `pendingCount`), each status read about 600, each picture fetched about 6 | about 3,000: 200 uploads, 9 screens × 200 files, 200 presses, socket upgrades | 30 to 60 min [assumed] ≈ 225 to 450 GB-s |
| Big mix: 30 people, 12 photos each | about 4,200 | 0.7 million for the uploads (the scans grow with the mix) + 0.15 million for the show + about 4,400 per opening of the mix by anyone (two status reads) ≈ 1 to 2 million on its busiest day | about 25,000: 31 screens × 720 files | about 1 h ≈ 450 GB-s |
| Free allowance a day | 100,000 | 5,000,000 | 100,000 each | 13,000 GB-s |

So:
- **Rows written are far away.** 70 typical evenings a day, or 20 big mixes. The exception is the log. Someone pushing edits as fast as the kit lets them (120 a minute) fills a mix's 10,000 ops in about 80 minutes, which is 30,000 rows, 30% of the account's day. That was 300,000 at the kit's default `maxOps`, three days' allowance, which is why it is lower now.
- **Rows read are fine for typical mixes, close for big ones.** Two big mixes on the same day can use most of the 5 million. The scans in `sweep()` and `pendingCount()` (the file table has no index by uploader or by time) are most of it. An index on `mix_files (by)` and `mix_photos (by)` would cut them, at one more row written per upload. Not done here.
- **Requests are the nearest daily limit for a big show:** 4 shows of 30 people in one day. Photos are cached on each device for a year, so watching again costs nothing; saving all the photos fetches them again.
- **app.memorymix.pages.dev costs more requests than the Worker's own address** (`pages/README.md`; the landing page at memorymix.pages.dev is static and costs none). Every request runs its pass-through, the app's files included, and Pages Functions draw on the same 100,000 a day. The app's files are about 40 per device and then come from its service worker, so an evening goes from about 3,000 to about 3,500. Whether the call on to the Worker counts a second time isn't documented [unverified]; even counted twice, the day holds 14 typical evenings. Once the day is used up, the app doesn't load at that address at all; at the Worker's own `*.workers.dev` address its files still do.
- **Duration is far away.** The kit's sockets hibernate and send no pings, so a mix is awake only while something happens.

## When Cloudflare refuses anyway

The app can't prevent the account-wide limits, so it makes sure a refusal is a sentence and nothing is half written (`storageTrouble` in `worker/index.ts`, tested in `worker/refused.test.ts` by failing the mix's own writes):
- **A photo's file** is one statement: stored whole or not at all.
- **A video** goes in piece by piece. If a piece is refused, the pieces already in are deleted. If even that delete is refused, they stay marked not whole: never served, never a photo, swept after an hour.
- **An op** (`photo.add`, a name, starting the show) is one transaction in the kit: if any write in it fails, none of it is stored. The kit answers "invalid op". The app shows "That didn't save. Try again in a moment." and the photo leaves the grid.
- **The Worker** turns a Durable Object that wouldn't answer into JSON (503 `today`, `server-full`, or 500 `server`), so the app always has words to show.
- **Cloudflare's own 429** (the day's Worker requests used up) is a page, not JSON. The app reads it as "done all it can for today".

The error texts for the daily limits aren't documented. The app matches on exceeded, limit, quota, free tier and daily. If the real text says none of those, the person reads "Something went wrong. Add it again in a moment." Look at the Worker's logs ("storage refused", "request failed") the first time it happens and adjust the match.

## Not solved on Free

- **The account's 5 GB** is shared and can't be watched from inside the app. Many mixes full of videos will reach it. When they do, every mix stops taking photos until older mixes end.
- **The kit's own writes** (a join, a new name, a link) aren't wrapped by the app. When the account's storage or the day's rows run out, they fail in the kit's own words or as a 500 the app doesn't put into words. The join screen (`Join` in `src/app/App.tsx`) then shows the kit's message or an HTTP status as it comes, not a plain sentence.
- **A phone that can't make a video smaller** (no WebCodecs, or a picture it can't read, such as HEVC on some Android phones) sends the original, and only if it is under 20 MB: a few seconds of 4K, 15 to 20 of 1080p [assumed]. Longer ones are refused with "This video is too big to send from this phone. Try a shorter one." Not yet tried on a real phone: see `src/photos/shrink.ts`.

## What the paid plan or R2 would change

- **Workers Paid:** 10 GB per mix, so set `PLAN_BYTES_PER_MIX = 10_000_000_000`. That makes `MIX_MAX_BYTES` 9.5 GB, `MEDIA_MAX_BYTES` 9.45 GB and `PER_PERSON_MAX` 30 again (the app offers 12, 20 and 24). There are no daily caps: usage beyond the monthly allowance is billed. Storage beyond the 5 GB-months included is billed at $0.20 per GB-month [doc] DO pricing (2026-12-11). The video numbers (20 MB, 2 each) can stay or go up. That is a product choice, not needed for the plan.
- **R2 for videos:** the free allowance is 10 GB-month of storage, 1 million writes and 10 million reads a month, with free egress [doc] R2 pricing (2026-12-08). It needs an R2 subscription added to the account, from the dashboard's checkout flow, even to use the free part [doc] R2 get started (2026-11-12). Moving videos there would take them out of the 1 GB per mix and the 5 GB per account. 10 GB-month means, for example, 70 GB of videos kept 4 days on average each month. It would need: an R2 bucket binding; putting and getting the video by key in place of `mix_clip_pieces`; deleting the keys on the mix's end date and when a photo is removed (the alarm already runs then); and Range reads for playback. It would also mean a second place where a mix's media lives and must be deleted, against the app's promise that everything is gone on the end date. Worth it once mixes with many videos are common. For the first tests, the Free numbers above are enough.
