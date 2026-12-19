// The mix's room checks (worker/index.ts, `noRoomFor` and PHOTOS FIRST), with the kit's size cap made small enough
// to reach in a test: uploads are refused in the mix's own words while there's still room under the cap, so the
// show, links, joins and names go on; and a video is refused while it would take room someone's photos need. Its
// own file: `serve` takes one class per process.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import type { SpaceConfig } from "spaces-kit/server";
import { BASE, Sock, join, key, newAuth, req, serve, type Auth } from "spaces-kit/testing";
import { FACE_MAX_BYTES, FULL_MAX_BYTES, newMixInfo, PHOTO_MAX_BYTES, ROOM_FOR_THE_REST, THUMB_MAX_BYTES } from "../src/core/mix";
import { MemoryMix } from "./index";

/** Room for photos and videos above ROOM_FOR_THE_REST, for the next mix a test makes (read when its object starts). */
let media = 20_000_000;
class SmallMix extends MemoryMix {
  protected override readonly config: SpaceConfig = { ...(this as unknown as { config: SpaceConfig }).config, maxBytes: ROOM_FOR_THE_REST + media };
}
const ns = serve(SmallMix as never);
const auth = (a: Auth) => `Bearer ${a.memberId}.${a.key}`;
type Answer = { status: number; data: { error?: string; code?: string } | null };
const answer = async (res: Response): Promise<Answer> => ({ status: res.status, data: (await res.json().catch(() => null)) as Answer["data"] });
const put = async (id: string, a: Auth, photoId: string, size: string, body: Uint8Array<ArrayBuffer>, type = "image/jpeg") =>
  answer(await fetch(`${BASE}/api/spaces/${id}/app/photos/${photoId}/${size}`, { method: "PUT", headers: { authorization: auth(a), "content-type": type }, body }));
/** With its length, as a phone's upload says it (without one the mix counts on the largest a video may be). */
const putClip = async (id: string, a: Auth, photoId: string, body: Uint8Array<ArrayBuffer>) =>
  answer(
    await fetch(`${BASE}/api/spaces/${id}/app/photos/${photoId}/clip`, {
      method: "PUT",
      headers: { authorization: auth(a), "content-type": "video/mp4", "content-length": String(body.byteLength) },
      body,
    }),
  );
const putFace = async (id: string, a: Auth) =>
  answer(await fetch(`${BASE}/api/spaces/${id}/app/people/me/face`, { method: "PUT", headers: { authorization: auth(a), "content-type": "image/jpeg" }, body: new Uint8Array(FACE_MAX_BYTES).fill(5) }));
const dbSize = (id: string) => Number(ns.db(id).prepare("PRAGMA page_count").get()!.page_count) * Number(ns.db(id).prepare("PRAGMA page_size").get()!.page_size);
const full = new Uint8Array(FULL_MAX_BYTES).fill(7);
const thumb = new Uint8Array(THUMB_MAX_BYTES).fill(8);

/** A photo at the largest size each file may have, as the app sends it: both files, then the op. */
async function addPhoto(s: Sock, id: string, a: Auth, photoId = randomUUID()) {
  assert.equal((await put(id, a, photoId, "full", full)).status, 200);
  assert.equal((await put(id, a, photoId, "thumb", thumb)).status, 200);
  const r = await s.push("photo.add", { w: 2048, h: 1536 }, { id: photoId });
  assert.ok(r.ok, r.reason);
}

test("uploads stop in the mix's own words before the kit's cap, and before the room held for someone else's photos; the show, links, joins and names still work", async () => {
  // Olivia's 14 photos and her picture have 29.55 MB held for them; Bob gets the 20 MB above that.
  media = 50_000_000;
  const id = randomUUID();
  const owner = newAuth();
  assert.equal((await req("PUT", `/api/spaces/${id}`, { title: "Lisbon", name: "Olivia", info: newMixInfo(7, 30), ...owner })).status, 200);
  const o = (await Sock.open(id, key(owner)))!;
  const bob = await join(id, owner, "Bob");
  const b = (await Sock.open(id, key(bob)))!;
  let added = 0;
  let refused: Answer | undefined;
  for (let i = 0; i < 30 && !refused; i++) {
    const photoId = randomUUID();
    const r = await put(id, bob, photoId, "full", full);
    if (r.status !== 200) refused = r;
    else {
      assert.equal((await put(id, bob, photoId, "thumb", new Uint8Array(1000).fill(1))).status, 200);
      assert.ok((await b.push("photo.add", { w: 2048, h: 1536 }, { id: photoId })).ok);
      added++;
    }
  }
  assert.ok(added >= 5 && added < 15, `added ${added}`);
  assert.equal(refused?.status, 403);
  assert.equal(refused?.data?.error, "this mix has no room for more photos");
  assert.equal(refused?.data?.code, "full");
  assert.ok(dbSize(id) < ROOM_FOR_THE_REST + 20_000_000, `${dbSize(id)}`);
  // Bob, who came later, couldn't crowd Olivia out: every photo she may add, at the largest size, still fits.
  for (let i = 0; i < 14; i++) await addPhoto(o, id, owner);
  assert.match((await put(id, owner, randomUUID(), "full", full)).data?.error ?? "", /you've added all 14 of your photos/);
  const show = await o.push("show.open", {});
  assert.ok(show.ok, show.reason);
  assert.equal((await req("POST", `/api/spaces/${id}/invites`, { kind: "group", role: "editor" }, owner)).status, 200);
  assert.equal((await req("POST", `/api/spaces/${id}/invites`, { kind: "view", role: "viewer" }, owner)).status, 200);
  // Bob, a friend, invites nobody, but moving his mix to a new phone still works in a full mix.
  assert.equal((await req("POST", `/api/spaces/${id}/invites`, { kind: "device", role: "viewer" }, bob)).status, 200);
  await join(id, owner, "Carol");
  const n = await b.push("member.name", { name: "Bobby" });
  assert.ok(n.ok, n.reason);
});

test("photos first: a video is refused while it would take room someone's photos need; then everyone adds every photo", async () => {
  // Three people, 12 photos each: 75.6 MB held back for their photos at the largest size, and their pictures.
  media = 100_000_000;
  const id = randomUUID();
  const owner = newAuth();
  assert.equal((await req("PUT", `/api/spaces/${id}`, { title: "Lisbon", name: "Olivia", info: newMixInfo(7, 12), ...owner })).status, 200);
  const bob = await join(id, owner, "Bob");
  const carol = await join(id, owner, "Carol");
  const people = [owner, bob, carol];
  const socks = await Promise.all(people.map(async (a) => (await Sock.open(id, key(a)))!));
  const status = async () => (await req("GET", `/api/spaces/${id}/app/status`, undefined, owner)).data as { videoRoom: number };
  const room = (await status()).videoRoom;
  assert.ok(room > 15_000_000 && room < 100_000_000 - 3 * 12 * PHOTO_MAX_BYTES, String(room));

  // Bob's video fits: its still first (as the app sends it), then the video.
  const v1 = randomUUID();
  assert.equal((await put(id, bob, v1, "full", full)).status, 200);
  assert.equal((await put(id, bob, v1, "thumb", thumb)).status, 200);
  const c1 = await putClip(id, bob, v1, new Uint8Array(15_000_000).fill(9));
  assert.equal(c1.status, 200, JSON.stringify(c1.data));
  const r1 = await socks[1]!.push("photo.add", { w: 1920, h: 1080, clip: { secs: 20, type: "video/mp4" } }, { id: v1 });
  assert.ok(r1.ok, r1.reason);

  // Carol's doesn't: the room left is what the three still need for their photos. The status said so first.
  const left = (await status()).videoRoom;
  assert.ok(left < 15_000_000, String(left));
  const v2 = randomUUID();
  assert.equal((await put(id, carol, v2, "full", full)).status, 200);
  const refused = await putClip(id, carol, v2, new Uint8Array(15_000_000).fill(9));
  assert.equal(refused.status, 403);
  assert.equal(refused.data?.error, "there's no more room for videos in this mix; photos still fit");
  assert.equal(refused.data?.code, "no-video-room");
  assert.equal(ns.db(id).prepare("SELECT COUNT(*) AS n FROM mix_clip_pieces WHERE photo_id = ?").get(v2)!.n, 0);

  // Everyone adds every photo they may, at the largest size, and their picture: all of it fits.
  for (const [i, a] of people.entries()) {
    assert.equal((await putFace(id, a)).status, 200);
    const s = socks[i]!;
    const have = a === bob ? 1 : 0;
    // Carol's still from the refused video becomes one of her photos.
    if (a === carol) await addPhoto(s, id, a, v2);
    for (let n = have + (a === carol ? 1 : 0); n < 12; n++) await addPhoto(s, id, a);
    const over = await put(id, a, randomUUID(), "full", full);
    assert.match(over.data?.error ?? "", /you've added all 12 of your photos/);
  }
  assert.ok(dbSize(id) <= ROOM_FOR_THE_REST + media, String(dbSize(id)));
  assert.equal((await status()).videoRoom >= 0, true);
});

test("photos first, in order: someone who leaves keeps their photos in the mix; a newcomer then finds it full, never someone who was there first", async () => {
  // Two people, 5 photos each: 10.65 MB held for each, at the largest size, with their pictures.
  media = 30_000_000;
  const id = randomUUID();
  const owner = newAuth();
  assert.equal((await req("PUT", `/api/spaces/${id}`, { title: "Lisbon", name: "Olivia", info: newMixInfo(7, 5), ...owner })).status, 200);
  const o = (await Sock.open(id, key(owner)))!;
  const bob = await join(id, owner, "Bob");
  const b = (await Sock.open(id, key(bob)))!;
  for (let i = 0; i < 5; i++) await addPhoto(b, id, bob);
  await b.push("member.remove", { memberId: bob.memberId });
  b.close();
  const carol = await join(id, owner, "Carol");
  const c = (await Sock.open(id, key(carol)))!;
  let added = 0;
  let refused: Answer | undefined;
  while (!refused && added < 5) {
    const photoId = randomUUID();
    const r = await put(id, carol, photoId, "full", full);
    if (r.status !== 200) refused = r;
    else {
      assert.equal((await put(id, carol, photoId, "thumb", thumb)).status, 200);
      assert.ok((await c.push("photo.add", { w: 2048, h: 1536 }, { id: photoId })).ok);
      added++;
    }
  }
  assert.ok(added < 5, `Carol added ${added}`);
  assert.equal(refused?.data?.code, "full");
  // The status tells each of them before they pick anything.
  const fits = async (a: Auth) => ((await req("GET", `/api/spaces/${id}/app/status`, undefined, a)).data as { photosFit?: boolean }).photosFit;
  assert.equal(await fits(carol), false);
  assert.equal(await fits(owner), true);
  // Olivia was there first: all her photos and her picture still fit.
  assert.equal((await putFace(id, owner)).status, 200);
  for (let i = 0; i < 5; i++) await addPhoto(o, id, owner);
});
