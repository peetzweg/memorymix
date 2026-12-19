import assert from "node:assert/strict";
import { test } from "node:test";
import type { Member, Op } from "spaces-kit/protocol";
import { AVATAR_COLORS, shapeOf, freeColors, GREETING_MAX, inkOn, personColors, personOf, canApply, canSee, checkMixInfo, colorOf, inShowOrder, isOpen, mixedOrder, mixReducer, newMixInfo, PER_PERSON_MAX, readMixInfo, ttlMs, type MixState, type RuleContext } from "./mix";

const op = (kind: string, body: unknown, extra: Partial<Op> = {}): Op => ({ id: crypto.randomUUID(), kind, body, at: 1000, author: "a", v: 1, ...extra }) as Op;
const member = (id: string, role: Member["role"] = "editor") => ({ id, role, name: id, status: "active" }) as Member;

function ctx(over: Partial<RuleContext> = {}): RuleContext {
  return { photoOwner: () => undefined, photoCount: () => 0, hasFiles: () => true, hasClip: () => true, clipCount: () => 0, perPerson: 12, hasFace: () => false, ...over };
}

test("reducer: add, edit (null clears), remove; duplicates and unknown versions/kinds are skipped", () => {
  let s: MixState = mixReducer.initial;
  const add = op("photo.add", { title: "  Beach  ", place: "Lisbon", w: 10, h: 20 }, { id: "p1" });
  s = mixReducer.apply(s, add);
  s = mixReducer.apply(s, add);
  assert.equal(s.photos.length, 1);
  assert.deepEqual(s.photos[0], { id: "p1", by: "a", w: 10, h: 20, addedAt: 1000, title: "Beach", place: "Lisbon" });
  s = mixReducer.apply(s, op("photo.edit", { id: "p1", title: "Sunset", place: null }));
  assert.equal(s.photos[0]!.title, "Sunset");
  assert.equal(s.photos[0]!.place, undefined);
  assert.equal(mixReducer.apply(s, op("photo.remove", { id: "p1" }, { v: 2 })), s);
  assert.equal(mixReducer.apply(s, op("photo.zoom", {})), s);
  s = mixReducer.apply(s, op("photo.remove", { id: "p1" }));
  assert.equal(s.photos.length, 0);
});

test("rules: viewers can't, files and size are needed, the quota holds", () => {
  const add = op("photo.add", { w: 1, h: 1 });
  assert.equal(canApply(add, member("a", "viewer"), ctx()), false);
  assert.equal(canApply(add, member("a"), ctx()), true);
  assert.match(String(canApply(op("photo.add", {}), member("a"), ctx())), /size/);
  assert.match(String(canApply(add, member("a"), ctx({ hasFiles: () => false }))), /uploading/);
  assert.match(String(canApply(add, member("a"), ctx({ photoCount: () => 12 }))), /all 12/);
  assert.match(String(canApply(op("photo.add", { w: 1, h: 1, lat: 100 }), member("a"), ctx())), /map/);
  assert.match(String(canApply(op("photo.add", { w: 1, h: 1 }, { v: 2 }), member("a"), ctx())), /version/);
});

test("rules: only the uploader edits; the uploader or an admin removes", () => {
  const c = ctx({ photoOwner: (id) => (id === "p1" ? "a" : undefined) });
  assert.equal(canApply(op("photo.edit", { id: "p1", title: "x" }), member("a"), c), true);
  assert.match(String(canApply(op("photo.edit", { id: "p1", title: "x" }), member("b"), c)), /your own/);
  assert.match(String(canApply(op("photo.edit", { id: "p2" }), member("a"), c)), /gone/);
  assert.match(String(canApply(op("photo.remove", { id: "p1" }), member("b"), c)), /your own/);
  assert.equal(canApply(op("photo.remove", { id: "p1" }), member("b", "admin"), c), true);
  assert.equal(canApply(op("photo.remove", { id: "p1" }), member("a"), c), true);
});

test("info: new, read and checked", () => {
  const now = 1_000_000;
  const i = newMixInfo(7, 12, now);
  assert.equal(i.expiresAt, now + ttlMs(7));
  assert.equal(checkMixInfo(i, now), true);
  assert.notEqual(checkMixInfo({ ...i, perPerson: PER_PERSON_MAX + 1 }, now), true);
  assert.notEqual(checkMixInfo({ ...i, expiresAt: now + ttlMs(200) }, now), true);
  assert.notEqual(checkMixInfo({ v: 2 }, now), true);
  assert.deepEqual(readMixInfo(null), { perPerson: 12 });
});

test("show order: by taken date, undated by added date, ties keep add order", () => {
  const p = (id: string, addedAt: number, takenAt?: number) => ({ id, by: "a", w: 1, h: 1, addedAt, ...(takenAt ? { takenAt } : {}) });
  assert.deepEqual(inShowOrder([p("a", 50), p("b", 10, 40), p("c", 5, 40)]).map((x) => x.id), ["b", "c", "a"]);
});

test("show order: mixed is the same every time, keeps everyone, and never puts one person twice in a row when it can help it", () => {
  const items = (counts: number[]) => counts.flatMap((n, k) => Array.from({ length: n }, (_, j) => ({ id: `${k}-${j}`, by: `p${k}` })));
  const runs = (xs: { by: string }[]) => xs.filter((x, i) => i > 0 && xs[i - 1]!.by === x.by).length;
  for (const counts of [[3, 3], [5, 2, 2], [4, 4, 4, 1], [12, 11], [7, 1, 1, 1, 1, 1, 1], [1], [12, 12, 12, 12, 12]]) {
    const all = items(counts);
    for (const seed of ["mix-a", "mix-b", "x"]) {
      const out = mixedOrder(all, seed);
      assert.deepEqual(out.map((x) => x.id).sort(), all.map((x) => x.id).sort());
      assert.deepEqual(mixedOrder([...all].reverse(), seed).map((x) => x.id), out.map((x) => x.id), "the order the photos came in doesn't matter");
      assert.equal(runs(out), 0, `${counts} ${seed}`);
    }
  }
  // Another mix, another order.
  const many = items([6, 6, 6]);
  assert.notDeepEqual(mixedOrder(many, "one").map((x) => x.id), mixedOrder(many, "two").map((x) => x.id));
  // One person brought most: the others are spread through it, not bunched at either end.
  const out = mixedOrder(items([10, 2]), "s");
  const at = out.map((x, i) => (x.by === "p1" ? i : -1)).filter((i) => i >= 0);
  assert.equal(at.length, 2);
  assert.ok(at[1]! - at[0]! >= 5 && at[1]! - at[0]! <= 7, `spread: ${at}`);
  // Through inShowOrder, from the mix's state.
  const p = (id: string, by: string, takenAt: number) => ({ id, by, w: 1, h: 1, addedAt: 0, takenAt });
  const photos = [p("a1", "a", 1), p("a2", "a", 2), p("a3", "a", 3), p("b1", "b", 4), p("b2", "b", 5), p("b3", "b", 6)];
  assert.deepEqual(inShowOrder(photos).map((x) => x.id), ["a1", "a2", "a3", "b1", "b2", "b3"]);
  assert.equal(runs(inShowOrder(photos, "mixed", "mix")), 0);
});

test("show.order: whoever may start the show sets it, before or during the show; date is the default", () => {
  let s: MixState = mixReducer.initial;
  assert.equal(s.order, undefined);
  s = mixReducer.apply(s, op("show.order", { order: "mixed" }));
  assert.equal(s.order, "mixed");
  assert.equal(mixReducer.apply(s, op("show.order", { order: "person" })), s);
  s = mixReducer.apply(s, op("show.open", {}));
  s = mixReducer.apply(s, op("show.order", { order: "date" }));
  assert.equal(s.order, undefined);
  assert.equal("order" in s, false);
  assert.equal(canApply(op("show.order", { order: "mixed" }), member("a", "admin"), ctx()), true);
  assert.equal(canApply(op("show.order", { order: "date" }), member("a", "owner"), ctx()), true);
  assert.match(String(canApply(op("show.order", { order: "mixed" }), member("a"), ctx())), /start the show/);
  assert.match(String(canApply(op("show.order", { order: "sideways" }), member("a", "owner"), ctx())), /order/);
});

test("reducer: show.open opens once (first opener kept); person.color takes only the list, for its author", () => {
  let s: MixState = mixReducer.initial;
  const photo = { by: "a" };
  assert.equal(isOpen(s), false);
  assert.equal(canSee(s, photo, "a"), true);
  assert.equal(canSee(s, photo, "b"), false);
  assert.equal(canSee(s, photo, undefined), false);
  s = mixReducer.apply(s, op("show.open", {}, { at: 5, author: "o" }));
  assert.deepEqual([s.openedAt, s.openedBy], [5, "o"]);
  assert.equal(mixReducer.apply(s, op("show.open", {}, { at: 9, author: "x" })), s);
  assert.equal(canSee(s, photo, "b"), true);
  assert.equal(canSee(s, photo, undefined), true);

  s = mixReducer.apply(s, op("person.color", { color: AVATAR_COLORS[3] }, { author: "b" }));
  assert.equal(colorOf(s, "b"), AVATAR_COLORS[3]);
  assert.equal(mixReducer.apply(s, op("person.color", { color: "#000" }, { author: "b" })), s);
  assert.ok((AVATAR_COLORS as readonly string[]).includes(colorOf(s, "someone")));
});

test("colours: the new list, old ones count as not picked, light ones carry ink", () => {
  assert.deepEqual([...AVATAR_COLORS], ["#BB3102", "#4B72B0", "#F5CC47", "#1C9063", "#E2702F", "#2B9A98", "#8C3A6B", "#EFA3B5"]);
  let s: MixState = mixReducer.initial;
  s = mixReducer.apply(s, op("person.color", { color: "#3a86ff" }, { author: "a" }));
  assert.equal(s.colors, undefined);
  assert.equal(personColors({ colors: { a: "#3a86ff" } }, [{ id: "a", joinedAt: 1 }]).get("a"), AVATAR_COLORS[0]);
  assert.equal(inkOn("#F5CC47"), "#201D1D");
  assert.equal(inkOn("#EFA3B5"), "#201D1D");
  assert.equal(inkOn("#BB3102"), "#FFFFFF");
});

test("colours: everyone unique, clashes resolved by join order, nine people repeat the least held", () => {
  const ms = (n: number) => Array.from({ length: n }, (_, i) => ({ id: `m${i}`, joinedAt: 100 + i }));
  // Nobody picked: the list in order.
  assert.deepEqual([...personColors({}, ms(3)).values()], AVATAR_COLORS.slice(0, 3));
  // Two joined at once and both took blue: the earlier keeps it, the later gets the first free one.
  const both = { colors: { m1: AVATAR_COLORS[1], m2: AVATAR_COLORS[1] } };
  const r = personColors(both, ms(3));
  assert.equal(r.get("m1"), AVATAR_COLORS[1]);
  assert.equal(r.get("m0"), AVATAR_COLORS[0]);
  assert.equal(r.get("m2"), AVATAR_COLORS[2]);
  // Same join time: by id, and the same whatever order the list comes in.
  const tie = [{ id: "b", joinedAt: 5 }, { id: "a", joinedAt: 5 }];
  const tc = { colors: { a: AVATAR_COLORS[4], b: AVATAR_COLORS[4] } };
  assert.equal(personColors(tc, tie).get("a"), AVATAR_COLORS[4]);
  assert.deepEqual([...personColors(tc, tie)].sort(), [...personColors(tc, [...tie].reverse())].sort());
  // A picked colour wins over someone who never picked: they move to a free one.
  const p = personColors({ colors: { m2: AVATAR_COLORS[0] } }, ms(3));
  assert.equal(p.get("m2"), AVATAR_COLORS[0]);
  assert.equal(new Set(p.values()).size, 3);
  // Nine people: all eight, then the first again.
  const nine = personColors({}, ms(9));
  assert.equal(new Set(nine.values()).size, 8);
  assert.equal(nine.get("m8"), AVATAR_COLORS[0]);
  // What one may change to: nobody else's.
  assert.deepEqual(freeColors({}, ms(3), "m0"), [AVATAR_COLORS[0], ...AVATAR_COLORS.slice(3)]);
  assert.deepEqual(freeColors({}, ms(9), "m8"), []);
  assert.equal(colorOf(both, "m2", ms(3)), AVATAR_COLORS[2]);
});

test("rules: only admins and up open the show; anyone (editor+) picks a colour from the list", () => {
  assert.match(String(canApply(op("show.open", {}), member("a"), ctx())), /only whoever made the mix/);
  assert.equal(canApply(op("show.open", {}), member("a", "admin"), ctx()), true);
  assert.equal(canApply(op("show.open", {}), member("a", "owner"), ctx()), true);
  assert.equal(canApply(op("show.open", {}), member("a", "viewer"), ctx()), false);
  assert.equal(canApply(op("person.color", { color: AVATAR_COLORS[0] }), member("a"), ctx()), true);
  assert.match(String(canApply(op("person.color", { color: "red" }), member("a"), ctx())), /pick one/);
  assert.match(String(canApply(op("person.color", null), member("a"), ctx())), /pick one/);
});

test("shape: the splot from the join screen comes with the colour, once, and is the same from the state alone", () => {
  let s: MixState = mixReducer.initial;
  assert.equal(shapeOf(s, "b"), "b");
  s = mixReducer.apply(s, op("person.color", { color: AVATAR_COLORS[1], shape: "k3J9x_q2-Z" }, { author: "b" }));
  assert.equal(shapeOf(s, "b"), "k3J9x_q2-Z");
  assert.equal(personOf(s, "b").shape, "k3J9x_q2-Z");
  // Later colour changes keep it, and a second shape doesn't replace it.
  s = mixReducer.apply(s, op("person.color", { color: AVATAR_COLORS[2], shape: "another-one" }, { author: "b" }));
  assert.equal(shapeOf(s, "b"), "k3J9x_q2-Z");
  assert.equal(colorOf(s, "b"), AVATAR_COLORS[2]);
  // A person's other things stay.
  s = mixReducer.apply(s, op("person.hello", { text: "Hi" }, { author: "b" }));
  assert.equal(personOf(s, "b").shape, "k3J9x_q2-Z");
  // A bad one is refused by the server and ignored by the reducer.
  assert.match(String(canApply(op("person.color", { color: AVATAR_COLORS[0], shape: "<svg>" }), member("a"), ctx())), /shape/);
  assert.equal(canApply(op("person.color", { color: AVATAR_COLORS[0], shape: "abcdef12" }), member("a"), ctx()), true);
  assert.equal(personOf(mixReducer.apply(mixReducer.initial, op("person.color", { color: AVATAR_COLORS[0], shape: "x" }, { author: "c" })), "c").shape, undefined);
});

test("isScreensMessage tells a screens message from others", async () => {
  const { isScreensMessage } = await import("./mix");
  assert.equal(isScreensMessage({ t: "screens", n: 0 }), true);
  assert.equal(isScreensMessage({ t: "screens", n: "1" }), false);
  assert.equal(isScreensMessage({ t: "live", slide: 0 }), false);
  assert.equal(isScreensMessage(null), false);
});

test("reducer: person.hello, person.done and person.face set and clear what a person says about themselves", () => {
  let s: MixState = mixReducer.initial;
  s = mixReducer.apply(s, op("person.hello", { text: "  Merry Christmas everyone  " }));
  s = mixReducer.apply(s, op("person.done", { done: true }));
  s = mixReducer.apply(s, op("person.face", { at: 5000 }));
  assert.deepEqual(personOf(s, "a"), { hello: "Merry Christmas everyone", done: true, face: 5000 });
  assert.deepEqual(personOf(s, "b"), {});
  s = mixReducer.apply(s, op("person.hello", { text: "" }));
  s = mixReducer.apply(s, op("person.done", { done: false }));
  s = mixReducer.apply(s, op("person.face", { at: 0 }));
  assert.deepEqual(personOf(s, "a"), {});
  assert.equal(mixReducer.apply(s, op("person.done", { done: true }, { author: undefined })), s);
});

test("rules: a greeting has a length, done is a boolean, a picture has to be uploaded first", () => {
  const a = member("a");
  assert.equal(canApply(op("person.hello", { text: "hi" }), a, ctx()), true);
  assert.equal(typeof canApply(op("person.hello", { text: "x".repeat(GREETING_MAX * 2 + 1) }), a, ctx()), "string");
  assert.equal(typeof canApply(op("person.hello", { text: 3 }), a, ctx()), "string");
  assert.equal(canApply(op("person.done", { done: false }), a, ctx()), true);
  assert.equal(typeof canApply(op("person.done", { done: "yes" }), a, ctx()), "string");
  assert.equal(typeof canApply(op("person.face", { at: 1 }), a, ctx()), "string");
  assert.equal(canApply(op("person.face", { at: 1 }), a, ctx({ hasFace: (m) => m === "a" })), true);
  assert.equal(canApply(op("person.face", { at: 0 }), a, ctx()), true);
  assert.equal(typeof canApply(op("person.face", { at: -1 }), a, ctx({ hasFace: () => true })), "string");
  assert.equal(typeof canApply(op("person.face", {}), a, ctx({ hasFace: () => true })), "string");
  assert.notEqual(canApply(op("person.hello", { text: "hi" }), member("v", "viewer"), ctx()), true);
});
