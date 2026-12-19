// When Cloudflare refuses a write the mix didn't expect to fail (Workers Free: the account's 5 GB of storage used
// up, "database or disk is full: SQLITE_FULL"; or the day's free rows or requests, "may fail with an error"): the
// person gets a sentence, and nothing is left half written or looking done. The refusal is made up here by
// failing the mix's own INSERTs; the local runtime enforces no plan. Its own file: `serve` takes one class per process.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { BASE, Sock, join, key, newAuth, req, serve, type Auth } from "spaces-kit/testing";
import { newMixInfo } from "../src/core/mix";
import { MemoryMix } from "./index";

/** What the next refused INSERT INTO mix_* throws, after this many have gone through; undefined: none refused. */
let refuse: { message: string; after: number } | undefined;
class RefusingMix extends MemoryMix {
  constructor(...args: ConstructorParameters<typeof MemoryMix>) {
    super(...args);
    const sql = (this as unknown as { sql: { exec(q: string, ...b: unknown[]): unknown } }).sql;
    const exec = sql.exec.bind(sql);
    sql.exec = (q: string, ...b: unknown[]) => {
      if (refuse && /^\s*INSERT (OR \w+ )?INTO mix_/.test(q) && refuse.after-- <= 0) throw new Error(refuse.message);
      return exec(q, ...b);
    };
  }
}
const ns = serve(RefusingMix as never);
const auth = (a: Auth) => `Bearer ${a.memberId}.${a.key}`;
type Answer = { status: number; data: { error?: string; code?: string } | null };
const answer = async (res: Response): Promise<Answer> => ({ status: res.status, data: (await res.json().catch(() => null)) as Answer["data"] });
const put = async (id: string, a: Auth, photoId: string, size: string, body = new Uint8Array(5000).fill(7)) =>
  answer(await fetch(`${BASE}/api/spaces/${id}/app/photos/${photoId}/${size}`, { method: "PUT", headers: { authorization: auth(a), "content-type": "image/jpeg" }, body }));
const putClip = async (id: string, a: Auth, photoId: string, body: Uint8Array<ArrayBuffer>) =>
  answer(
    await fetch(`${BASE}/api/spaces/${id}/app/photos/${photoId}/clip`, {
      method: "PUT",
      headers: { authorization: auth(a), "content-type": "video/mp4", "content-length": String(body.byteLength) },
      body,
    }),
  );
const count = (id: string, table: string) => Number(ns.db(id).prepare(`SELECT COUNT(*) AS n FROM ${table}`).get()!.n);

async function two() {
  const id = randomUUID();
  const owner = newAuth();
  assert.equal((await req("PUT", `/api/spaces/${id}`, { title: "Lisbon", name: "Olivia", info: newMixInfo(7, 12), ...owner })).status, 200);
  const bob = await join(id, owner, "Bob");
  const b = (await Sock.open(id, key(bob)))!;
  return { id, owner, bob, b };
}

test("the account's storage used up: a photo is refused in words, nothing of it is kept, and it works again after", async () => {
  const { id, bob, b } = await two();
  refuse = { message: "database or disk is full: SQLITE_FULL", after: 0 };
  const photoId = randomUUID();
  const r = await put(id, bob, photoId, "full");
  refuse = undefined;
  assert.equal(r.status, 503);
  assert.deepEqual(r.data, { error: "the server is out of room", code: "server-full" });
  assert.equal(count(id, "mix_files"), 0);
  // The app never sends the op without both files; if it did, the mix says the photo isn't whole.
  assert.match((await b.push("photo.add", { w: 1, h: 1 }, { id: photoId })).reason!, /didn't finish uploading/);
  assert.equal((await put(id, bob, photoId, "full")).status, 200);
});

test("the day's allowance used up halfway through a video: refused in words, no piece of it kept, never a photo", async () => {
  const { id, bob, b } = await two();
  const photoId = randomUUID();
  assert.equal((await put(id, bob, photoId, "full")).status, 200);
  assert.equal((await put(id, bob, photoId, "thumb")).status, 200);
  // The video's row and two of its pieces go in; the third is refused.
  refuse = { message: "Exceeded allowed rows written in Durable Objects free tier.", after: 3 };
  const r = await putClip(id, bob, photoId, new Uint8Array(5_000_000).fill(3));
  refuse = undefined;
  assert.equal(r.status, 503);
  assert.deepEqual(r.data, { error: "the server has done all it can for today", code: "today" });
  assert.equal(count(id, "mix_clip_pieces"), 0);
  assert.equal(count(id, "mix_clips"), 0);
  assert.match((await b.push("photo.add", { w: 1, h: 1, clip: { secs: 5, type: "video/mp4" } }, { id: photoId })).reason!, /video didn't finish/);
});

test("a refused write inside an op leaves no trace of the op: the photo isn't in the mix and the log doesn't have it", async () => {
  const { id, bob, b } = await two();
  const photoId = randomUUID();
  assert.equal((await put(id, bob, photoId, "full")).status, 200);
  assert.equal((await put(id, bob, photoId, "thumb")).status, 200);
  const ops = count(id, "kit_ops");
  refuse = { message: "database or disk is full: SQLITE_FULL", after: 0 };
  const r = await b.push("photo.add", { w: 1, h: 1 }, { id: photoId });
  refuse = undefined;
  // The kit's word for a write that failed inside the op; the app puts it as "That didn't save. Try again in a moment."
  assert.equal(r.ok, false);
  assert.equal(r.reason, "invalid op");
  assert.equal(count(id, "kit_ops"), ops);
  assert.equal(count(id, "mix_photos"), 0);
});
