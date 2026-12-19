// Memory Mix's server with the kit around it, in one Node process. Harness use copied from
// opencostsplit/worker/worker.test.ts.
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { test } from "node:test";
import { BASE, Sock, join, key, newAuth, req, serve, type Auth } from "spaces-kit/testing";
import { CLIP_MAX_BYTES, CLIPS_PER_PERSON, FACE_MAX_BYTES, FULL_MAX_BYTES, GREETING_MAX, newMixInfo } from "../src/core/mix";
import { MemoryMix } from "./index";

const ns = serve(MemoryMix as never);

async function mix(info: unknown = newMixInfo(7, 12)) {
  const id = randomUUID();
  const owner = newAuth();
  const r = await req("PUT", `/api/spaces/${id}`, { title: "Lisbon", name: "Olivia", info, ...owner });
  return { id, owner, status: r.status, data: r.data };
}

const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 1, 2, 3]);
const auth = (a: Auth | { view: string }) => ("view" in a ? `View ${a.view}` : `Bearer ${a.memberId}.${a.key}`);

async function put(id: string, a: Auth, photoId: string, size: "full" | "thumb", body: Uint8Array<ArrayBuffer> = JPEG, type = "image/jpeg") {
  const res = await fetch(`${BASE}/api/spaces/${id}/app/photos/${photoId}/${size}`, { method: "PUT", headers: { authorization: auth(a), "content-type": type }, body });
  return { status: res.status, data: (await res.json().catch(() => null)) as any };
}
async function get(id: string, a: Auth | { view: string } | undefined, photoId: string, size = "full") {
  const res = await fetch(`${BASE}/api/spaces/${id}/app/photos/${photoId}/${size}`, { headers: a ? { authorization: auth(a) } : {} });
  return { status: res.status, bytes: res.ok ? new Uint8Array(await res.arrayBuffer()) : undefined };
}
async function upload(id: string, a: Auth, photoId = randomUUID()) {
  assert.equal((await put(id, a, photoId, "full")).status, 200);
  assert.equal((await put(id, a, photoId, "thumb")).status, 200);
  return photoId;
}
async function addPhoto(s: Sock, id: string, a: Auth, title = "Beach") {
  const photoId = await upload(id, a);
  return { photoId, ...(await s.push("photo.add", { title, w: 2048, h: 1536 }, { id: photoId })) };
}

/** Whoever made the mix starts the show: from then on everyone sees every photo. */
async function openShow(o: Sock) {
  const r = await o.push("show.open", {});
  assert.ok(r.ok, r.reason);
}
const viewLink = async (id: string, owner: Auth) => {
  const link = await req("POST", `/api/spaces/${id}/invites`, { kind: "view", role: "viewer" }, owner);
  assert.equal(link.status, 200, JSON.stringify(link.data));
  return { view: link.data.token as string };
};

async function two() {
  const m = await mix();
  assert.equal(m.status, 200, JSON.stringify(m.data));
  const bob = await join(m.id, m.owner, "Bob");
  const o = (await Sock.open(m.id, key(m.owner)))!;
  const b = (await Sock.open(m.id, key(bob)))!;
  return { ...m, bob, o, b };
}

test("two devices make a mix, join, upload and add; once the show is open the other gets the photo", async () => {
  const { id, owner, bob, o, b } = await two();
  const r = await addPhoto(b, id, bob);
  assert.ok(r.ok, r.reason);
  await o.wait((m) => m.t === "ops" && m.ops.some((op: { id: string }) => op.id === r.photoId));
  await openShow(o);
  const g = await get(id, owner, r.photoId);
  assert.equal(g.status, 200);
  assert.deepEqual(g.bytes, JPEG);
  const st = await req("GET", `/api/spaces/${id}/app/status`, undefined, bob);
  assert.equal(st.data.counts[bob.memberId], 1);
  assert.equal(st.data.perPerson, 12);
});

test("photo.add without uploaded files is refused", async () => {
  const { b } = await two();
  const r = await b.push("photo.add", { w: 10, h: 10 });
  assert.equal(r.ok, false);
  assert.match(r.reason!, /didn't finish uploading/);
});

test("the quota refuses the 13th, counting uploads that aren't photos yet", async () => {
  const { id, bob, b } = await two();
  for (let i = 0; i < 11; i++) assert.ok((await addPhoto(b, id, bob)).ok);
  await upload(id, bob); // the 12th, still on its way
  const over = await put(id, bob, randomUUID(), "full");
  assert.equal(over.status, 403);
  assert.match(over.data.error, /all 12/);
});

test("someone else's photo can't be edited, removed, or overwritten by an editor; the owner (admin) can remove it", async () => {
  const { id, owner, bob, o, b } = await two();
  const { photoId } = await addPhoto(o, id, owner);
  await b.wait((m) => m.t === "ops" && m.ops.some((op: { id: string }) => op.id === photoId));
  assert.match((await b.push("photo.edit", { id: photoId, title: "mine" })).reason!, /only change your own/);
  assert.match((await b.push("photo.remove", { id: photoId })).reason!, /only remove your own/);
  assert.equal((await put(id, bob, photoId, "full")).status, 403);
  const pending = await upload(id, owner);
  assert.equal((await put(id, bob, pending, "thumb")).status, 403);
  const del = await fetch(`${BASE}/api/spaces/${id}/app/photos/${pending}`, { method: "DELETE", headers: { authorization: auth(bob) } });
  assert.equal(del.status, 403);
  // Bob's own photo: Olivia, an admin, may remove it.
  const mine = await addPhoto(b, id, bob);
  assert.ok((await o.push("photo.remove", { id: mine.photoId })).ok);
});

test("removing a photo deletes its files", async () => {
  const { id, bob, b } = await two();
  const { photoId } = await addPhoto(b, id, bob);
  assert.ok((await b.push("photo.remove", { id: photoId })).ok);
  assert.equal((await get(id, bob, photoId)).status, 404);
  assert.equal(ns.db(id).prepare("SELECT COUNT(*) AS n FROM mix_files WHERE photo_id = ?").get(photoId)!.n, 0);
});

test("an upload that never became a photo is swept after an hour; DELETE drops one at once", async () => {
  const { id, bob } = await two();
  const old = await upload(id, bob);
  ns.db(id).prepare("UPDATE mix_files SET at = ? WHERE photo_id = ?").run(Date.now() - 2 * 3600_000, old);
  await upload(id, bob); // any upload sweeps
  assert.equal((await get(id, bob, old)).status, 404);
  const p = await upload(id, bob);
  const del = await fetch(`${BASE}/api/spaces/${id}/app/photos/${p}`, { method: "DELETE", headers: { authorization: auth(bob) } });
  assert.equal(del.status, 200);
  assert.equal((await get(id, bob, p)).status, 404);
});

test("a view-link watcher can GET a photo and /status; a stranger can't; the watcher can't upload", async () => {
  const { id, owner, o } = await two();
  const { photoId } = await addPhoto(o, id, owner);
  const view = await viewLink(id, owner);
  await openShow(o);
  assert.equal((await get(id, view, photoId)).status, 200);
  assert.equal((await req("GET", `/api/spaces/${id}/app/status`, undefined, view)).status, 200);
  assert.notEqual((await get(id, newAuth(), photoId)).status, 200);
  assert.notEqual((await get(id, undefined, photoId)).status, 200);
  const res = await fetch(`${BASE}/api/spaces/${id}/app/photos/${randomUUID()}/full`, { method: "PUT", headers: { authorization: auth(view), "content-type": "image/jpeg" }, body: JPEG });
  assert.equal(res.status, 403);
});

test("/live reaches the other device and stores nothing", async () => {
  const { id, owner, b } = await two();
  const r = await req("POST", `/api/spaces/${id}/app/live`, { slide: 2, playing: true, photoId: "p1" }, owner);
  assert.equal(r.status, 200);
  const m = await b.wait((m) => m.t === "app" && m.data?.t === "live");
  assert.equal(m.data.slide, 2);
  assert.equal(m.data.by, owner.memberId);
  assert.equal((await req("POST", `/api/spaces/${id}/app/live`, { slide: "x" }, owner)).status, 400);
});

test("an oversized or non-image upload is refused", async () => {
  const { id, bob } = await two();
  assert.equal((await put(id, bob, randomUUID(), "full", new Uint8Array(FULL_MAX_BYTES + 1))).status, 413);
  assert.equal((await put(id, bob, randomUUID(), "thumb", new Uint8Array(200_001))).status, 413);
  assert.equal((await put(id, bob, randomUUID(), "full", JPEG, "image/png")).status, 415);
});

test("a mix with bad info isn't made; its info can't be set to something invalid", async () => {
  assert.equal((await mix({ v: 1, perPerson: 12 })).status, 400);
  assert.equal((await mix({ v: 1, perPerson: 12, expiresAt: Date.now() + 365 * 864e5 })).status, 400);
  const { o } = await two();
  const r = await o.push("space.info", { info: { v: 1, perPerson: 99, expiresAt: Date.now() + 864e5 } });
  assert.equal(r.ok, false);
});

test("the alarm stays on the end date when a mix wakes and when the first friend joins", async () => {
  const info = newMixInfo(1, 12);
  const m = await mix(info);
  assert.equal(ns.alarmAt(m.id), info.expiresAt);
  // A mix nobody has joined wakes: the kit's 30 days for an unused space must not replace the end date. First by
  // someone only looking at the invite (that request never reaches the mix's own fetch), then by a request that does.
  const link = await req("POST", `/api/spaces/${m.id}/invites`, { kind: "group", role: "editor" }, m.owner);
  assert.equal(link.status, 200);
  ns.restart(m.id);
  const seen = await req("POST", `/api/spaces/${m.id}/preview`, { token: link.data.token });
  assert.equal(seen.status, 200);
  await new Promise((r) => setTimeout(r, 5));
  assert.equal(ns.alarmAt(m.id), info.expiresAt);
  ns.restart(m.id);
  await req("GET", `/api/spaces/${m.id}/app/status`, undefined, m.owner);
  assert.equal(ns.alarmAt(m.id), info.expiresAt);
  // The first friend joins: the kit drops its own alarm for an unused space; the mix's must still be there.
  const bob = await join(m.id, m.owner, "Bob");
  assert.equal(ns.alarmAt(m.id), info.expiresAt);
  // And after a wake with someone in it, and an op over the socket.
  ns.restart(m.id);
  const b = (await Sock.open(m.id, key(bob)))!;
  await b.push("member.name", { name: "Bobby" }, { id: randomUUID() }).catch(() => undefined);
  assert.equal(ns.alarmAt(m.id), info.expiresAt);
  b.close();
});

test("the mix and its photos are gone after its end date: by the alarm, and even when the alarm is late", async () => {
  // By the alarm.
  const a = await two();
  const p = await addPhoto(a.b, a.id, a.bob);
  assert.ok(p.ok);
  assert.ok(ns.alarmAt(a.id));
  const end = Date.now() + 1;
  ns.db(a.id).prepare("UPDATE kit_meta SET value = ? WHERE key = 'info'").run(JSON.stringify({ v: 1, perPerson: 12, expiresAt: end }));
  await new Promise((r) => setTimeout(r, 5));
  await ns.fireAlarm(a.id);
  assert.equal(ns.db(a.id).prepare("SELECT COUNT(*) AS n FROM sqlite_master WHERE name = 'mix_files'").get()!.n, 0);
  const gone = await get(a.id, a.bob, p.photoId);
  assert.equal(gone.status, 404);
  const why = await req("GET", `/api/spaces/${a.id}/app/status`, undefined, a.bob);
  assert.equal(why.status, 404);
  assert.match(JSON.stringify(why.data), /deleted/);

  // Late alarm: the first request after the end date deletes it and gets nothing.
  const c = await two();
  const q = await addPhoto(c.b, c.id, c.bob);
  ns.clearAlarm(c.id);
  ns.db(c.id).prepare("UPDATE kit_meta SET value = ? WHERE key = 'info'").run(JSON.stringify({ v: 1, perPerson: 12, expiresAt: Date.now() - 1 }));
  const late = await get(c.id, c.bob, q.photoId);
  assert.equal(late.status, 404);
  assert.equal(ns.db(c.id).prepare("SELECT COUNT(*) AS n FROM sqlite_master WHERE name = 'mix_files'").get()!.n, 0);
});

// ---- Videos ----

const sha = (b: Uint8Array) => createHash("sha256").update(b).digest("hex");
const madeUp = (n: number) => {
  const b = new Uint8Array(n);
  for (let i = 0; i < n; i++) b[i] = (i * 31 + (i >> 8)) & 0xff;
  return b;
};
/** A body sent in chunks, as a phone would; `breakAfter` makes it fail partway, like a dropped connection. */
function stream(bytes: Uint8Array, opts: { chunk?: number; breakAfter?: number } = {}) {
  const chunk = opts.chunk ?? 300_000;
  let at = 0;
  return new ReadableStream<Uint8Array>({
    pull(c) {
      if (opts.breakAfter !== undefined && at >= opts.breakAfter) return c.error(new Error("connection dropped"));
      if (at >= bytes.byteLength) return c.close();
      c.enqueue(bytes.slice(at, at + chunk));
      at += chunk;
    },
  });
}
async function putClip(id: string, a: Auth, photoId: string, body: BodyInit, headers: Record<string, string> = {}) {
  const res = await fetch(`${BASE}/api/spaces/${id}/app/photos/${photoId}/clip`, {
    method: "PUT",
    headers: { authorization: auth(a), "content-type": "video/mp4", ...headers },
    body,
    duplex: "half",
  } as RequestInit);
  return { status: res.status, data: (await res.json().catch(() => null)) as any };
}
async function getClip(id: string, a: Auth | { view: string } | undefined, photoId: string, headers: Record<string, string> = {}) {
  const res = await fetch(`${BASE}/api/spaces/${id}/app/photos/${photoId}/clip`, { headers: { ...(a ? { authorization: auth(a) } : {}), ...headers } });
  return { status: res.status, headers: res.headers, bytes: res.ok ? new Uint8Array(await res.arrayBuffer()) : undefined };
}
const pieces = (id: string, photoId?: string) =>
  (photoId
    ? ns.db(id).prepare("SELECT COUNT(*) AS n FROM mix_clip_pieces WHERE photo_id = ?").get(photoId)
    : ns.db(id).prepare("SELECT COUNT(*) AS n FROM mix_clip_pieces").get())!.n as number;
const VIDEO = madeUp(5_000_000);
async function addVideo(s: Sock, id: string, a: Auth, video: Uint8Array = madeUp(1000)) {
  const photoId = randomUUID();
  // The video first, then the poster: either order works.
  assert.equal((await putClip(id, a, photoId, stream(video))).status, 200);
  await upload(id, a, photoId);
  return { photoId, ...(await s.push("photo.add", { w: 1080, h: 1920, clip: { secs: 12, type: "video/mp4" } }, { id: photoId })) };
}

test("a 5 MB video goes up in pieces and comes back byte for byte; ranges work", async () => {
  const { id, owner, bob, o, b } = await two();
  const photoId = await upload(id, bob);
  const up = await putClip(id, bob, photoId, stream(VIDEO));
  assert.equal(up.status, 200, JSON.stringify(up.data));
  assert.equal(pieces(id, photoId), 5); // 1 MiB pieces
  assert.ok((await b.push("photo.add", { w: 1080, h: 1920, clip: { secs: 12, type: "video/mp4" } }, { id: photoId })).ok);
  await o.wait((m) => m.t === "ops" && m.ops.some((op: { id: string }) => op.id === photoId));
  await openShow(o);
  const g = await getClip(id, owner, photoId);
  assert.equal(g.status, 200);
  assert.equal(g.headers.get("content-type"), "video/mp4");
  assert.equal(g.headers.get("content-length"), String(VIDEO.byteLength));
  assert.match(g.headers.get("cache-control")!, /immutable/);
  assert.equal(sha(g.bytes!), sha(VIDEO));
  // A range across a piece boundary.
  const r = await getClip(id, owner, photoId, { range: "bytes=1048000-1049999" });
  assert.equal(r.status, 206);
  assert.equal(r.headers.get("content-range"), `bytes 1048000-1049999/${VIDEO.byteLength}`);
  assert.deepEqual(r.bytes, VIDEO.slice(1048000, 1050000));
  const tail = await getClip(id, owner, photoId, { range: "bytes=-10" });
  assert.deepEqual(tail.bytes, VIDEO.slice(-10));
  assert.equal((await getClip(id, owner, photoId, { range: "bytes=9999999-" })).status, 416);
  const st = await req("GET", `/api/spaces/${id}/app/status`, undefined, bob);
  assert.equal(st.data.bytes, VIDEO.byteLength + JPEG.byteLength * 2);
});

test("photo.add with clip is refused without the video, accepted with it; a video can't be replaced once in the mix", async () => {
  const { id, bob, owner, b } = await two();
  const add = (pid: string) => b.push("photo.add", { w: 1, h: 1, clip: { secs: 5, type: "video/mp4" } }, { id: pid });
  assert.match((await add(await upload(id, bob))).reason!, /video didn't finish/);
  // (A refused op's id isn't taken again by the kit, so the accepted one is a new photo.)
  const photoId = await upload(id, bob);
  assert.equal((await putClip(id, owner, photoId, stream(madeUp(10)))).status, 403); // someone else's id
  assert.equal((await putClip(id, bob, photoId, stream(madeUp(10)), { "content-type": "video/avi" })).status, 415);
  assert.equal((await putClip(id, bob, photoId, stream(madeUp(1000)))).status, 200);
  assert.ok((await add(photoId)).ok);
  assert.equal((await putClip(id, bob, photoId, stream(madeUp(10)))).status, 403);
});

test("a video over a person's number is refused while more photos are still allowed", async () => {
  const { id, bob, b } = await two();
  for (let i = 0; i < CLIPS_PER_PERSON - 1; i++) assert.ok((await addVideo(b, id, bob)).ok);
  assert.equal((await putClip(id, bob, randomUUID(), stream(madeUp(100)))).status, 200); // the last, still on its way
  const over = await putClip(id, bob, randomUUID(), stream(madeUp(100)));
  assert.equal(over.status, 403);
  assert.match(over.data.error, new RegExp(`all ${CLIPS_PER_PERSON} of your videos`));
  assert.ok((await addPhoto(b, id, bob)).ok);
});

test("an over-cap video is refused by its declared length and mid-stream, and leaves nothing behind", async () => {
  const { id, bob } = await two();
  const p1 = randomUUID();
  assert.equal((await putClip(id, bob, p1, stream(madeUp(10)), { "content-length": String(CLIP_MAX_BYTES + 1) })).status, 413);
  const p2 = randomUUID();
  const big = new ReadableStream<Uint8Array>({
    start() {},
    pull(c) {
      c.enqueue(new Uint8Array(4_000_000));
    },
  });
  assert.equal((await putClip(id, bob, p2, big)).status, 413);
  assert.equal(pieces(id), 0);
  assert.equal(ns.db(id).prepare("SELECT COUNT(*) AS n FROM mix_clips").get()!.n, 0);
});

test("a video of exactly CLIP_MAX_BYTES (20 MB: 30 shrunk seconds and the margin) is taken; one byte more is refused mid-stream", async () => {
  const { id, bob } = await two();
  assert.equal(CLIP_MAX_BYTES, 20_000_000);
  const p1 = randomUUID();
  assert.equal((await putClip(id, bob, p1, stream(madeUp(CLIP_MAX_BYTES), { chunk: 1_000_000 }))).status, 200);
  assert.equal(pieces(id, p1), Math.ceil(CLIP_MAX_BYTES / (1024 * 1024)));
  // No length given, as a stream: refused as the byte over arrives, and nothing of it is kept.
  const p2 = randomUUID();
  assert.equal((await putClip(id, bob, p2, stream(madeUp(CLIP_MAX_BYTES + 1), { chunk: 1_000_000 }))).status, 413);
  assert.equal(pieces(id, p2), 0);
});

test("a dropped upload doesn't count", async () => {
  const { id, bob, b } = await two();
  const photoId = await upload(id, bob);
  const r = await putClip(id, bob, photoId, stream(VIDEO, { breakAfter: 2_000_000 }));
  assert.notEqual(r.status, 200);
  assert.equal(pieces(id, photoId), 0);
  assert.match((await b.push("photo.add", { w: 1, h: 1, clip: { secs: 5, type: "video/mp4" } }, { id: photoId })).reason!, /video didn't finish/);
  assert.equal((await getClip(id, bob, photoId)).status, 404);
});

test("a watcher plays a video in the mix; a stranger can't; nobody else sees one that isn't in the mix yet", async () => {
  const { id, owner, bob, o } = await two();
  const { photoId } = await addVideo(o, id, owner);
  const view = await viewLink(id, owner);
  await openShow(o);
  assert.equal((await getClip(id, view, photoId)).status, 200);
  assert.notEqual((await getClip(id, newAuth(), photoId)).status, 200);
  assert.notEqual((await getClip(id, undefined, photoId)).status, 200);
  const pending = randomUUID();
  assert.equal((await putClip(id, owner, pending, stream(madeUp(10)))).status, 200);
  assert.equal((await getClip(id, bob, pending)).status, 404);
  assert.equal((await getClip(id, view, pending)).status, 404);
  assert.equal((await putClip(id, view as never, randomUUID(), stream(madeUp(10)))).status, 403);
});

test("removing, discarding or sweeping drops a video's pieces", async () => {
  const { id, bob, b } = await two();
  const { photoId } = await addVideo(b, id, bob, madeUp(2_500_000));
  assert.equal(pieces(id, photoId), 3);
  assert.ok((await b.push("photo.remove", { id: photoId })).ok);
  assert.equal(pieces(id, photoId), 0);
  assert.equal((await getClip(id, bob, photoId)).status, 404);
  // DELETE of an upload that never became a photo.
  const d = randomUUID();
  await putClip(id, bob, d, stream(madeUp(1000)));
  assert.equal((await fetch(`${BASE}/api/spaces/${id}/app/photos/${d}`, { method: "DELETE", headers: { authorization: auth(bob) } })).status, 200);
  assert.equal(pieces(id, d), 0);
  // The hourly sweep.
  const old = randomUUID();
  await putClip(id, bob, old, stream(madeUp(1000)));
  ns.db(id).prepare("UPDATE mix_clips SET at = ? WHERE photo_id = ?").run(Date.now() - 2 * 3600_000, old);
  await upload(id, bob);
  assert.equal(pieces(id, old), 0);
  assert.equal(ns.db(id).prepare("SELECT COUNT(*) AS n FROM mix_clips").get()!.n, 0);
});

test("the mix and its video pieces are gone after the end date", async () => {
  const a = await two();
  const v = await addVideo(a.b, a.id, a.bob, madeUp(3_000_000));
  assert.ok(v.ok);
  assert.ok(pieces(a.id) > 0);
  ns.db(a.id).prepare("UPDATE kit_meta SET value = ? WHERE key = 'info'").run(JSON.stringify({ v: 1, perPerson: 12, expiresAt: Date.now() + 1 }));
  await new Promise((r) => setTimeout(r, 5));
  await ns.fireAlarm(a.id);
  assert.equal(ns.db(a.id).prepare("SELECT COUNT(*) AS n FROM sqlite_master WHERE name LIKE 'mix_clip%'").get()!.n, 0);
  assert.equal((await getClip(a.id, a.bob, v.photoId)).status, 404);
});

// ---- Secret until the show ----

async function getJson(id: string, a: Auth | { view: string }, path: string, headers: Record<string, string> = {}) {
  const res = await fetch(`${BASE}/api/spaces/${id}/app${path}`, { headers: { authorization: auth(a), ...headers } });
  return { status: res.status, headers: res.headers, data: (await res.json().catch(() => null)) as any };
}

test("before the show only the uploader gets their picture and video; others get 403 not-open, uncacheable", async () => {
  const { id, owner, bob, o, b } = await two();
  const pic = await addPhoto(b, id, bob);
  const vid = await addVideo(b, id, bob, madeUp(2_000_000));
  assert.ok(pic.ok && vid.ok);
  const view = await viewLink(id, owner);
  // Bob, the uploader: his own, with the contract's cache header.
  const mine = await getClip(id, bob, vid.photoId);
  assert.equal(mine.status, 200);
  assert.match(mine.headers.get("cache-control")!, /^private/);
  assert.deepEqual((await get(id, bob, pic.photoId)).bytes, JPEG);
  assert.deepEqual((await get(id, bob, pic.photoId, "thumb")).bytes, JPEG);
  // Olivia (the owner, an admin) and the big screen: not yet. Range requests too, and nothing says the length.
  for (const who of [owner, view] as const) {
    for (const [photoId, size] of [[pic.photoId, "full"], [pic.photoId, "thumb"], [vid.photoId, "full"], [vid.photoId, "clip"]]) {
      const r = await getJson(id, who, `/photos/${photoId}/${size}`, { range: "bytes=0-9" });
      assert.equal(r.status, 403, `${size}`);
      assert.equal(r.data.code, "not-open");
      assert.match(r.data.error, /show hasn't started/);
      assert.equal(r.headers.get("cache-control"), "no-store");
      assert.equal(r.headers.get("content-range"), null);
    }
    const big = await getJson(id, who, `/photos/${vid.photoId}/clip`, { range: "bytes=99999999-" });
    assert.equal(big.status, 403); // not a 416 that would tell the video's length
  }
  // /status: counts for everyone, open false.
  const st = await getJson(id, view, "/status");
  assert.equal(st.data.open, false);
  assert.equal(st.data.counts[bob.memberId], 2);
  assert.equal(st.headers.get("cache-control"), "no-store");
  void o;
});

test("an editor can't start the show; the owner can; then everyone gets everything, including photos added after", async () => {
  const { id, owner, bob, o, b } = await two();
  const pic = await addPhoto(b, id, bob);
  const vid = await addVideo(b, id, bob, madeUp(1500));
  const view = await viewLink(id, owner);
  const no = await b.push("show.open", {});
  assert.equal(no.ok, false);
  assert.match(no.reason!, /only whoever made the mix can start the show/);
  assert.equal((await getJson(id, bob, "/status")).data.open, false);
  assert.equal((await get(id, owner, pic.photoId)).status, 403);

  await openShow(o);
  assert.equal((await getJson(id, bob, "/status")).data.open, true);
  assert.equal(ns.db(id).prepare("SELECT COUNT(*) AS n FROM mix_show").get()!.n, 1);
  for (const who of [owner, view] as const) {
    assert.deepEqual((await get(id, who, pic.photoId)).bytes, JPEG);
    assert.deepEqual((await get(id, who, vid.photoId, "thumb")).bytes, JPEG);
    assert.deepEqual((await getClip(id, who, vid.photoId)).bytes, madeUp(1500));
    assert.deepEqual((await getClip(id, who, vid.photoId, { range: "bytes=10-19" })).bytes, madeUp(1500).slice(10, 20));
  }
  // Added after the show opened: everyone at once.
  const late = await addPhoto(b, id, bob);
  assert.ok(late.ok);
  assert.deepEqual((await get(id, owner, late.photoId)).bytes, JPEG);
  assert.deepEqual((await get(id, view, late.photoId)).bytes, JPEG);
  // An upload that isn't a photo yet stays its uploader's alone, show or not.
  const pending = await upload(id, bob);
  assert.equal((await get(id, owner, pending)).status, 404);
  assert.equal((await get(id, view, pending)).status, 404);
  // A stranger still gets nothing.
  assert.notEqual((await get(id, newAuth(), pic.photoId)).status, 200);
  // Opening twice changes nothing.
  assert.ok((await o.push("show.open", {})).ok);
  assert.equal(ns.db(id).prepare("SELECT COUNT(*) AS n FROM mix_show").get()!.n, 1);
});

test("person.color: a colour outside the list is refused, one from it is accepted", async () => {
  const { b } = await two();
  assert.match((await b.push("person.color", { color: "#000000" })).reason!, /pick one of the colours/);
  assert.match((await b.push("person.color", {})).reason!, /pick one of the colours/);
  assert.ok((await b.push("person.color", { color: "#4B72B0" })).ok);
});

test("screens: /status counts view-link sockets 0, 1, 0, and members get a screens message each time", async () => {
  const { id, owner, o } = await two();
  const status = async () => (await req("GET", `/api/spaces/${id}/app/status`, undefined, owner)).data.screens;
  assert.equal(await status(), 0);
  const view = await viewLink(id, owner);
  const tv = (await Sock.open(id, `view.${view.view}`))!;
  assert.ok(tv, "the view link's socket opened");
  assert.equal(await status(), 1);
  assert.deepEqual((await o.wait((m) => m.t === "app" && m.data?.t === "screens" && m.data.n === 1)).data, { t: "screens", n: 1 });
  // A member's own socket is no screen.
  const again = (await Sock.open(id, key(owner)))!;
  assert.equal(await status(), 1);
  again.close();
  tv.close();
  await o.wait((m) => m.t === "app" && m.data?.t === "screens" && m.data.n === 0);
  assert.equal(await status(), 0);
});

// ---- Who brings people in ----

const link = (id: string, a: Auth, body: Record<string, unknown>) => req("POST", `/api/spaces/${id}/invites`, body, a);

test("only whoever made the mix and those they let start the show make invite and view links; a friend doesn't", async () => {
  const { id, owner, bob, o } = await two();
  // Bob, a friend (an editor): no invite of any kind, no view link for a TV, no list of links.
  for (const body of [{ kind: "group", role: "editor" }, { kind: "personal", role: "editor" }, { kind: "view", role: "viewer" }]) {
    const r = await link(id, bob, body);
    assert.equal(r.status, 403, `${body.kind}: ${JSON.stringify(r.data)}`);
  }
  assert.equal((await req("GET", `/api/spaces/${id}/invites`, undefined, bob)).status, 403);
  // Nobody to name ahead of time either: adding a placeholder is bringing someone in.
  assert.match((await (await Sock.open(id, key(bob)))!.push("member.add", { name: "Dora", role: "editor" }, { id: randomUUID() })).reason ?? "", /only admins/);
  // Olivia, who made it: both.
  assert.equal((await link(id, owner, { kind: "group", role: "editor" })).status, 200);
  assert.equal((await link(id, owner, { kind: "view", role: "viewer" })).status, 200);
  // Bob, once Olivia lets him start the show (an admin): both too.
  const promoted = await o.push("member.role", { memberId: bob.memberId, role: "admin" });
  assert.ok(promoted.ok, promoted.reason);
  assert.equal((await link(id, bob, { kind: "group", role: "editor" })).status, 200);
  assert.equal((await link(id, bob, { kind: "view", role: "viewer" })).status, 200);
});

test("a friend can still move their own mix to a new phone", async () => {
  const { id, bob, o } = await two();
  const made = await link(id, bob, { kind: "device", role: "viewer" });
  assert.equal(made.status, 200, JSON.stringify(made.data));
  const phone = newAuth();
  const j = await req("POST", `/api/spaces/${id}/join`, { token: made.data.token, ...phone });
  assert.equal(j.status, 200, JSON.stringify(j.data));
  assert.equal(j.data.memberId, bob.memberId);
  assert.equal(j.data.role, "editor");
  // The new phone is Bob: it adds a photo as him.
  const p = await addPhoto((await Sock.open(id, `key.${bob.memberId}.${phone.key}`))!, id, { memberId: bob.memberId, key: phone.key });
  assert.ok(p.ok, p.reason);
  await o.wait((m) => m.t === "ops" && m.ops.some((op: { id: string; author: string }) => op.id === p.photoId && op.author === bob.memberId));
});

test("links a friend made while friends could still invite stop working; the maker's go on", async () => {
  const { id, owner, bob } = await two();
  // Made by the maker, then marked as Bob's: what a mix holds from before friends stopped inviting.
  const mark = async (body: Record<string, unknown>) => {
    const r = await link(id, owner, body);
    assert.equal(r.status, 200);
    ns.db(id).prepare("UPDATE kit_invites SET created_by = ? WHERE id = ?").run(bob.memberId, r.data.invite.id);
    return r.data.token as string;
  };
  const invite = await mark({ kind: "group", role: "editor" });
  assert.equal((await req("POST", `/api/spaces/${id}/preview`, { token: invite })).data.preview.status, "revoked");
  const j = await req("POST", `/api/spaces/${id}/join`, { token: invite, name: "Carol", ...newAuth() });
  assert.equal(j.status, 410);
  assert.match(j.data.error, /revoked/);
  // A TV Bob put the mix on: it sees nothing more.
  const tv = await mark({ kind: "view", role: "viewer" });
  assert.notEqual((await req("GET", `/api/spaces/${id}/app/status`, undefined, { view: tv })).status, 200);
  // Olivia's own link still works.
  const hers = await link(id, owner, { kind: "group", role: "editor" });
  assert.equal((await req("POST", `/api/spaces/${id}/preview`, { token: hers.data.token })).data.preview.status, "ok");
});

// ---- People ----

async function putFace(id: string, a: Auth | { view: string }, body: Uint8Array<ArrayBuffer> = JPEG, type = "image/jpeg") {
  const res = await fetch(`${BASE}/api/spaces/${id}/app/people/me/face`, { method: "PUT", headers: { authorization: auth(a), "content-type": type }, body });
  return res.status;
}
async function getFace(id: string, a: Auth | { view: string }, memberId: string, headers: Record<string, string> = {}) {
  const res = await fetch(`${BASE}/api/spaces/${id}/app/people/${memberId}/face`, { headers: { authorization: auth(a), ...headers } });
  return { status: res.status, etag: res.headers.get("etag"), cache: res.headers.get("cache-control"), bytes: res.status === 200 ? new Uint8Array(await res.arrayBuffer()) : undefined };
}
const faces = (id: string) => ns.db(id).prepare("SELECT COUNT(*) AS n FROM mix_faces").get()!.n as number;

test("a picture goes up, person.face is accepted, another member and a watcher get it before the show, with an ETag and a 304", async () => {
  const { id, owner, bob, b } = await two();
  assert.equal(await putFace(id, bob), 200);
  const r = await b.push("person.face", { at: Date.now() });
  assert.ok(r.ok, r.reason);
  const got = await getFace(id, owner, bob.memberId);
  assert.equal(got.status, 200);
  assert.deepEqual(got.bytes, JPEG);
  assert.equal(got.cache, "private, no-cache");
  assert.ok(got.etag);
  const again = await getFace(id, owner, bob.memberId, { "if-none-match": got.etag! });
  assert.equal(again.status, 304);
  const view = await viewLink(id, owner);
  assert.equal((await getFace(id, view, bob.memberId)).status, 200);
  assert.notEqual((await getFace(id, newAuth(), bob.memberId)).status, 200);
  assert.equal(await putFace(id, view), 403);
});

test("an oversized or wrong-type picture is refused; person.face without one is refused", async () => {
  const { id, bob, b } = await two();
  assert.equal(await putFace(id, bob, new Uint8Array(FACE_MAX_BYTES + 1)), 413);
  assert.equal(await putFace(id, bob, JPEG, "image/png"), 415);
  assert.equal((await b.push("person.face", { at: Date.now() })).ok, false);
  assert.equal((await b.push("person.face", { at: -1 })).ok, false);
  assert.equal(faces(id), 0);
});

test("a second picture replaces the first; DELETE then person.face at 0 and it's 404; nobody writes someone else's", async () => {
  const { id, owner, bob, b } = await two();
  assert.equal(await putFace(id, bob), 200);
  const first = await getFace(id, owner, bob.memberId);
  const other = new Uint8Array([0xff, 0xd8, 0xff, 9, 9, 9, 9]);
  assert.equal(await putFace(id, bob, other, "image/webp"), 200);
  const second = await getFace(id, owner, bob.memberId, { "if-none-match": first.etag! });
  assert.equal(second.status, 200);
  assert.deepEqual(second.bytes, other);
  assert.notEqual(second.etag, first.etag);
  // The only address anyone can write is their own: /people/<someone else>/face takes no PUT or DELETE.
  for (const method of ["PUT", "DELETE"]) {
    const res = await fetch(`${BASE}/api/spaces/${id}/app/people/${bob.memberId}/face`, { method, headers: { authorization: auth(owner), "content-type": "image/jpeg" }, body: method === "PUT" ? JPEG : undefined });
    assert.equal(res.status, 404);
  }
  assert.deepEqual((await getFace(id, owner, bob.memberId)).bytes, other);
  assert.equal((await req("DELETE", `/api/spaces/${id}/app/people/me/face`, undefined, bob)).status, 200);
  assert.ok((await b.push("person.face", { at: 0 })).ok);
  assert.equal((await getFace(id, owner, bob.memberId)).status, 404);
  // person.face at 0 alone also takes the stored picture away.
  assert.equal(await putFace(id, bob), 200);
  assert.ok((await b.push("person.face", { at: 0 })).ok);
  assert.equal(faces(id), 0);
});

test("someone who leaves or is removed loses their picture", async () => {
  const { id, owner, bob, o } = await two();
  assert.equal(await putFace(id, bob), 200);
  assert.ok((await o.push("member.remove", { memberId: bob.memberId })).ok);
  await new Promise((r) => setTimeout(r, 5));
  assert.equal(faces(id), 0);
  assert.equal((await getFace(id, owner, bob.memberId)).status, 404);
  // A refused removal (the owner can't be removed) leaves the owner's picture alone.
  assert.equal(await putFace(id, owner), 200);
  const carol = await join(id, owner, "Carol");
  const c = (await Sock.open(id, key(carol)))!;
  assert.equal((await c.push("member.remove", { memberId: owner.memberId })).ok, false);
  await new Promise((r) => setTimeout(r, 5));
  assert.equal(faces(id), 1);
});

test("person.hello over the length is refused, a normal one accepted; person.done takes a boolean only", async () => {
  const { b } = await two();
  assert.equal((await b.push("person.hello", { text: "x".repeat(GREETING_MAX * 2 + 1) })).ok, false);
  assert.ok((await b.push("person.hello", { text: "Merry Christmas everyone, sad I could not make it" })).ok);
  assert.equal((await b.push("person.done", { done: "yes" })).ok, false);
  assert.ok((await b.push("person.done", { done: true })).ok);
});

test("/live passes sub on when it's a small non-negative integer, and leaves it out otherwise", async () => {
  const { id, owner, b } = await two();
  assert.equal((await req("POST", `/api/spaces/${id}/app/live`, { slide: -1, playing: true, sub: 3 }, owner)).status, 200);
  const m = await b.wait((m) => m.t === "app" && m.data?.t === "live" && m.data.sub === 3);
  assert.equal(m.data.slide, -1);
  assert.equal((await req("POST", `/api/spaces/${id}/app/live`, { slide: 4, playing: true, sub: -2 }, owner)).status, 200);
  const n = await b.wait((m) => m.t === "app" && m.data?.t === "live" && m.data.slide === 4);
  assert.equal("sub" in n.data, false);
});

test("the mix and its pictures of people are gone after the end date", async () => {
  const a = await two();
  assert.equal(await putFace(a.id, a.bob), 200);
  assert.equal(faces(a.id), 1);
  ns.db(a.id).prepare("UPDATE kit_meta SET value = ? WHERE key = 'info'").run(JSON.stringify({ v: 1, perPerson: 12, expiresAt: Date.now() + 1 }));
  await new Promise((r) => setTimeout(r, 5));
  await ns.fireAlarm(a.id);
  assert.equal(ns.db(a.id).prepare("SELECT COUNT(*) AS n FROM sqlite_master WHERE name = 'mix_faces'").get()!.n, 0);
  assert.equal((await getFace(a.id, a.owner, a.bob.memberId)).status, 404);
});
