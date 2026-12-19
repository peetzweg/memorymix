// The room a mix has on the plan (src/core/mix.ts, "Room"), at real size: the harness keeps the database in memory,
// so a mix filled to its cap (950 MB on Workers Free) fits in a test. The sums the limits rest on are checked here
// too. Its own file: `serve` takes one class per process, and this one needs a gigabyte of memory.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { FULL_RESERVE_BYTES } from "spaces-kit/server";
import { BASE, Sock, join, key, newAuth, req, serve, type Auth } from "spaces-kit/testing";
import {
  CLIP_MAX_BYTES,
  CLIPS_PER_PERSON,
  FACE_MAX_BYTES,
  FULL_MAX_BYTES,
  MAX_PEOPLE,
  MEDIA_MAX_BYTES,
  MIX_MAX_BYTES,
  MIX_MAX_OP_BYTES,
  MIX_MAX_OPS,
  newMixInfo,
  PER_PERSON_DEFAULT,
  PER_PERSON_MAX,
  PHOTO_MAX_BYTES,
  PLAN_BYTES_PER_MIX,
  ROOM_FOR_THE_REST,
  THUMB_MAX_BYTES,
} from "../src/core/mix";
import { MemoryMix } from "./index";

const ns = serve(MemoryMix as never);
const auth = (a: Auth) => `Bearer ${a.memberId}.${a.key}`;
type Answer = { status: number; data: { error?: string; code?: string } | null };
const answer = async (res: Response): Promise<Answer> => ({ status: res.status, data: (await res.json().catch(() => null)) as Answer["data"] });
const put = async (id: string, a: Auth, path: string, body: Uint8Array<ArrayBuffer>, type = "image/jpeg") =>
  answer(await fetch(`${BASE}/api/spaces/${id}/app${path}`, { method: "PUT", headers: { authorization: auth(a), "content-type": type, "content-length": String(body.byteLength) }, body }));
const dbSize = (id: string) => Number(ns.db(id).prepare("PRAGMA page_count").get()!.page_count) * Number(ns.db(id).prepare("PRAGMA page_size").get()!.page_size);
const full = new Uint8Array(FULL_MAX_BYTES).fill(7);
const thumb = new Uint8Array(THUMB_MAX_BYTES).fill(8);
const face = new Uint8Array(FACE_MAX_BYTES).fill(5);
const clip = new Uint8Array(CLIP_MAX_BYTES).fill(9);
const MB = 1_000_000;

test("the sums: the cap fits the plan, and the photos everyone may add fit what's left once the log has its room", () => {
  // The kit lets a full mix go FULL_RESERVE_BYTES over its cap for an admin's settings; still under the plan.
  assert.ok(MIX_MAX_BYTES + FULL_RESERVE_BYTES < PLAN_BYTES_PER_MIX);
  assert.equal(MIX_MAX_BYTES, 950 * MB);
  assert.equal(ROOM_FOR_THE_REST, MIX_MAX_OPS * (MIX_MAX_OP_BYTES + 512) + 4 * MB); // 50.08 MB
  assert.ok(MEDIA_MAX_BYTES > 899 * MB, String(MEDIA_MAX_BYTES));
  // Workers Free: 14 a person, so the app offers 12 (and no choice).
  assert.equal(PER_PERSON_MAX, 14);
  // PHOTOS FIRST holds for a full mix: 30 people, every photo they may add, at the largest size, with their pictures.
  assert.ok(MAX_PEOPLE * (PER_PERSON_MAX * PHOTO_MAX_BYTES + FACE_MAX_BYTES) <= MEDIA_MAX_BYTES);
  // A typical evening at the largest sizes: ten people, each with all 12, two of them videos.
  const person = (PER_PERSON_DEFAULT - CLIPS_PER_PERSON) * PHOTO_MAX_BYTES + CLIPS_PER_PERSON * (CLIP_MAX_BYTES + PHOTO_MAX_BYTES) + FACE_MAX_BYTES;
  assert.ok(10 * person <= MEDIA_MAX_BYTES, `${10 * person}`);
});

test("one op of the largest size takes no more room in the log than ROOM_FOR_THE_REST counts on", async () => {
  const id = randomUUID();
  const owner = newAuth();
  assert.equal((await req("PUT", `/api/spaces/${id}`, { title: "Lisbon", name: "Olivia", info: newMixInfo(), ...owner })).status, 200);
  const o = (await Sock.open(id, key(owner)))!;
  const photoId = randomUUID();
  assert.equal((await put(id, owner, `/photos/${photoId}/full`, new Uint8Array(100))).status, 200);
  assert.equal((await put(id, owner, `/photos/${photoId}/thumb`, new Uint8Array(100))).status, 200);
  assert.ok((await o.push("photo.add", { w: 1, h: 1 }, { id: photoId })).ok);
  // An edit padded to just under the largest body the kit takes: the reducer ignores the padding, the log keeps it.
  const pad = "x".repeat(MIX_MAX_OP_BYTES - 200);
  const before = dbSize(id);
  const N = 300;
  for (let i = 0; i < N; i++) {
    const r = await o.push("photo.edit", { id: photoId, title: `t${i}`, pad });
    assert.ok(r.ok, r.reason);
  }
  const perOp = (dbSize(id) - before) / N;
  assert.ok(perOp <= MIX_MAX_OP_BYTES + 512, String(perOp));
  // And one over the largest is refused by the kit.
  assert.equal((await o.push("photo.edit", { id: photoId, pad: "x".repeat(MIX_MAX_OP_BYTES + 1) })).ok, false);
});

test("ten people each add every photo and two videos at the largest sizes; then the mix fills to its cap and still opens the show, makes links, takes someone new and a new name", async () => {
  const id = randomUUID();
  const owner = newAuth();
  assert.equal((await req("PUT", `/api/spaces/${id}`, { title: "Lisbon", name: "Olivia", info: newMixInfo(7, PER_PERSON_DEFAULT), ...owner })).status, 200);
  const people: Auth[] = [owner];
  for (let i = 1; i < 10; i++) people.push(await join(id, owner, `Friend ${i}`));
  const socks = await Promise.all(people.map(async (a) => (await Sock.open(id, key(a)))!));

  /** A photo, or a video with its still, at the largest sizes, sent as the app sends them. */
  const add = async (s: Sock, a: Auth, video = false) => {
    const photoId = randomUUID();
    const f = await put(id, a, `/photos/${photoId}/full`, full);
    if (f.status !== 200) return f;
    assert.equal((await put(id, a, `/photos/${photoId}/thumb`, thumb)).status, 200);
    if (video) {
      const c = await put(id, a, `/photos/${photoId}/clip`, clip, "video/mp4");
      if (c.status !== 200) return c;
    }
    const r = await s.push("photo.add", { w: 2048, h: 1536, ...(video ? { clip: { secs: 30, type: "video/mp4" } } : {}) }, { id: photoId });
    assert.ok(r.ok, r.reason);
    return { status: 200, data: null };
  };

  // Videos first, the worst order for photos: every one of them still fits, and so do all the photos after.
  for (const [i, a] of people.entries()) {
    assert.equal((await put(id, a, "/people/me/face", face)).status, 200);
    for (let v = 0; v < CLIPS_PER_PERSON; v++) {
      const r = await add(socks[i]!, a, true);
      assert.equal(r.status, 200, `${i}: ${JSON.stringify(r.data)}`);
    }
  }
  for (const [i, a] of people.entries())
    for (let n = CLIPS_PER_PERSON; n < PER_PERSON_DEFAULT; n++) assert.equal((await add(socks[i]!, a)).status, 200);
  const evening = dbSize(id);
  // 653.5 MB of pictures and videos at the largest sizes (two of 20 MB each), and the database around them.
  const atLargest = 10 * ((PER_PERSON_DEFAULT - CLIPS_PER_PERSON) * PHOTO_MAX_BYTES + CLIPS_PER_PERSON * (CLIP_MAX_BYTES + PHOTO_MAX_BYTES) + FACE_MAX_BYTES);
  console.log(`ten people at the largest sizes: ${atLargest} bytes of files, ${evening} in the database`);
  assert.ok(evening > atLargest && evening < MIX_MAX_BYTES - ROOM_FOR_THE_REST, String(evening));

  // Fill it: friends who leave keep their photos in the mix, so new ones can add theirs until the mix says no.
  let refused: Answer | undefined;
  for (let k = 0; !refused && k < 20; k++) {
    const leaver = people.splice(1, 1)[0]!;
    const ls = socks.splice(1, 1)[0]!;
    // The kit closes a leaver's socket as it takes them out, so the answer that counts is the member list.
    await ls.push("member.remove", { memberId: leaver.memberId });
    ls.close();
    assert.equal(ns.db(id).prepare("SELECT status FROM kit_members WHERE id = ?").get(leaver.memberId)!.status, "left");
    const newcomer = await join(id, owner, `Newcomer ${k}`);
    const s = (await Sock.open(id, key(newcomer)))!;
    people.push(newcomer);
    socks.push(s);
    for (let n = 0; n < PER_PERSON_DEFAULT && !refused; n++) {
      const r = await add(s, newcomer);
      if (r.status !== 200) refused = r;
    }
  }
  assert.equal(refused?.status, 403, JSON.stringify(refused));
  assert.equal(refused?.data?.error, "this mix has no room for more photos");
  const filled = dbSize(id);
  assert.ok(filled > MIX_MAX_BYTES - ROOM_FOR_THE_REST - 2 * PHOTO_MAX_BYTES && filled < MIX_MAX_BYTES, String(filled));
  const status = (await req("GET", `/api/spaces/${id}/app/status`, undefined, owner)).data as { videoRoom: number };
  assert.equal(status.videoRoom, 0);

  // Full of photos, it still does everything else.
  const o = socks[0]!;
  const show = await o.push("show.open", {});
  assert.ok(show.ok, show.reason);
  assert.equal((await req("POST", `/api/spaces/${id}/invites`, { kind: "group", role: "editor" }, owner)).status, 200);
  assert.equal((await req("POST", `/api/spaces/${id}/invites`, { kind: "view", role: "viewer" }, owner)).status, 200);
  await join(id, owner, "Late Lucy");
  const renamed = await socks[1]!.push("member.name", { name: "Friend Two" });
  assert.ok(renamed.ok, renamed.reason);
});
