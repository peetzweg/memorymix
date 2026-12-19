// "Open on the TV" end to end: the Worker's /api/tv routes (handlePairApi) over the TvSlot object, in
// the kit's test harness. The harness's fetch only routes the kit's API, so /api/tv goes through its
// intercept hook to handlePairApi; TvSlot runs in a second harness Namespace with its own SQLite.
import assert from "node:assert/strict";
import { test } from "node:test";
import { BASE, Namespace, serve, setIntercept } from "spaces-kit/testing";
import { newPairCode, openBox, PAIR_BOX_MAX, PAIR_TTL_MS, sealLink, slotOf, slotPath } from "../src/core/pair";
import { MemoryMix } from "./index";
import { handlePairApi, SLOT_POST_TRIES, TvSlot, type PairEnv } from "./pair";

serve(MemoryMix as never);
const tv = new Namespace(TvSlot as never);
/** A rate limiter like the runtime's, per key, that can be told to say no. */
const limited = new Set<string>();
const env = { TV: tv, TV_LIMIT: { limit: async ({ key }: { key: string }) => ({ success: !limited.has(key) }) } } as unknown as PairEnv;
setIntercept((request) => (new URL(request.url).pathname.startsWith("/api/tv/") ? (handlePairApi(request, env) as unknown as Response) : undefined));

async function call(method: string, slot: string, body?: unknown, ip = "203.0.113.7") {
  const res = await fetch(`${BASE}${slotPath(slot)}`, {
    method,
    headers: { "cf-connecting-ip": ip, ...(body !== undefined ? { "content-type": "application/json" } : {}) },
    ...(body !== undefined ? { body: typeof body === "string" ? body : JSON.stringify(body) } : {}),
  });
  const text = await res.text();
  return { status: res.status, data: text ? JSON.parse(text) : undefined, headers: res.headers };
}
const tables = (slot: string) => tv.db(slot).prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all();

async function opened() {
  const code = newPairCode();
  const slot = await slotOf(code);
  const r = await call("PUT", slot);
  assert.equal(r.status, 201, JSON.stringify(r.data));
  return { code, slot, expiresAt: r.data.expiresAt as number };
}

test("a screen opens a slot, a phone posts the sealed link, the screen reads it once and opens it with its code", async () => {
  const { code, slot, expiresAt } = await opened();
  assert.ok(Math.abs(expiresAt - (Date.now() + PAIR_TTL_MS)) < 5000);
  assert.equal(tv.alarmAt(slot), expiresAt);
  assert.equal((await call("GET", slot)).status, 204);
  const link = "https://memory-mix.example/s/abc#view=token";
  const post = await call("POST", slot, { box: await sealLink(code, link) });
  assert.equal(post.status, 200);
  assert.deepEqual(post.data, { ok: true });
  assert.equal(post.headers.get("access-control-allow-origin"), "*");
  const got = await call("GET", slot);
  assert.equal(got.status, 200);
  assert.equal(await openBox(code, got.data.box), link);
  // A wrong code can't open it.
  let other = newPairCode();
  while (other === code) other = newPairCode();
  await assert.rejects(openBox(other, got.data.box));
  // Read once: gone, and nothing is left stored.
  assert.equal((await call("GET", slot)).status, 404);
  assert.deepEqual(tables(slot), []);
});

test("preflights are answered for any origin", async () => {
  const res = await fetch(`${BASE}/api/tv/${"a".repeat(32)}`, { method: "OPTIONS", headers: { origin: "https://tv.example" } });
  assert.equal(res.status, 204);
  assert.equal(res.headers.get("access-control-allow-origin"), "*");
  assert.match(res.headers.get("access-control-allow-methods")!, /POST/);
});

test("a taken slot is 409; a second post is 404", async () => {
  const { code, slot } = await opened();
  assert.equal((await call("PUT", slot)).status, 409);
  assert.equal((await call("POST", slot, { box: await sealLink(code, "one") })).status, 200);
  assert.equal((await call("POST", slot, { box: await sealLink(code, "two") })).status, 404);
  assert.equal(await openBox(code, (await call("GET", slot)).data.box), "one");
});

test("an expired slot is 404 and the alarm removes it", async () => {
  const { code, slot } = await opened();
  const now = Date.now;
  Date.now = () => now() + PAIR_TTL_MS + 1;
  try {
    assert.equal((await call("GET", slot)).status, 404);
    assert.equal((await call("POST", slot, { box: await sealLink(code, "late") })).status, 404);
  } finally {
    Date.now = now;
  }
  const second = await opened();
  assert.equal(await tv.fireAlarm(second.slot), true);
  assert.equal((await call("GET", second.slot)).status, 404);
  assert.deepEqual(tables(second.slot), []);
  // Once gone, the name can be opened again.
  assert.equal((await call("PUT", second.slot)).status, 201);
});

test("a box over PAIR_BOX_MAX is 413, a malformed one 400, an unknown slot 404", async () => {
  const { slot } = await opened();
  assert.equal((await call("POST", slot, { box: "a".repeat(PAIR_BOX_MAX + 1) })).status, 413);
  assert.equal((await call("POST", slot, "x".repeat(PAIR_BOX_MAX * 2))).status, 413);
  assert.equal((await call("POST", slot, { box: 42 })).status, 400);
  assert.equal((await call("POST", slot, "not json")).status, 400);
  assert.equal((await call("GET", "not-a-slot")).status, 404);
});

test("too many posts to one slot are 429 with Retry-After", async () => {
  const { slot } = await opened();
  // Fill it, then keep guessing at it: each try counts, filled or not.
  for (let i = 0; i < SLOT_POST_TRIES; i++) assert.equal((await call("POST", slot, { box: "abc" }, `198.51.100.${i}`)).status, i === 0 ? 200 : 404);
  const r = await call("POST", slot, { box: "abc" }, "198.51.100.99");
  assert.equal(r.status, 429);
  assert.ok(Number(r.headers.get("retry-after")) > 0);
});

test("the per-address limit says 429 for PUT and POST", async () => {
  const { slot } = await opened();
  limited.add("POST 192.0.2.1");
  limited.add("PUT 2001:db8:1:2");
  try {
    const p = await call("POST", slot, { box: "abc" }, "192.0.2.1");
    assert.equal(p.status, 429);
    assert.equal(p.headers.get("retry-after"), "60");
    // IPv6 is limited per /64.
    assert.equal((await call("PUT", await slotOf(newPairCode()), undefined, "2001:db8:1:2:aaaa::1")).status, 429);
    // The slot was never touched by the refused post.
    assert.equal((await call("POST", slot, { box: "abc" })).status, 200);
  } finally {
    limited.clear();
  }
});

test("a GET or POST on a slot nobody opened stores nothing", async () => {
  const slot = await slotOf(newPairCode());
  assert.equal((await call("GET", slot)).status, 404);
  assert.equal((await call("POST", slot, { box: "abc" })).status, 404);
  assert.deepEqual(tables(slot), []);
  assert.equal(tv.alarmAt(slot), null);
});
