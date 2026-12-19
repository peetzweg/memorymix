import assert from "node:assert/strict";
import { test } from "node:test";
import { photoEdit, stillPicked } from "./edit";

const photo = { id: "p1", title: "Snow", lat: 38.71, show: { secs: 3 } };

test("nothing changed: no op at all", () => {
  assert.equal(photoEdit(photo, { title: "Snow", onMap: true, show: { secs: 3 } }), undefined);
  assert.equal(photoEdit({ id: "p2" }, { title: "  ", onMap: false, show: {} }), undefined);
});

test("only the words: never a place or a date", () => {
  const body = photoEdit(photo, { title: "  Our   first\nsnow ", onMap: true, show: { secs: 3 } });
  assert.deepEqual(body, { id: "p1", title: "Our first snow" });
  for (const k of ["place", "takenAt"]) assert.ok(!(k in body!), `${k} isn't sent`);
});

test("emptied words clear them", () => {
  assert.deepEqual(photoEdit(photo, { title: "", onMap: true, show: { secs: 3 } }), { id: "p1", title: null });
});

test("taken off the map, and the show's settings", () => {
  assert.deepEqual(photoEdit(photo, { title: "Snow", onMap: false, show: {} }), { id: "p1", lat: null, lon: null, place: null, show: null });
  assert.deepEqual(photoEdit({ id: "p2" }, { title: "", onMap: false, show: { fit: "fill" } }), { id: "p2", show: { fit: "fill" } });
});

test("ticked ones that are gone drop out, in the grid's order", () => {
  assert.deepEqual(stillPicked(new Set(["c", "a", "gone"]), [{ id: "a" }, { id: "b" }, { id: "c" }]), ["a", "c"]);
});
