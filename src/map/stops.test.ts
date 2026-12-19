import { test } from "node:test";
import assert from "node:assert/strict";
import { closingMapMs, hasTimes, middleLon, placeCount, popPlan, stopsOf } from "./stops";

const berlin = { lat: 52.52, lon: 13.405 };
const potsdam = { lat: 52.39, lon: 13.06 }; // ~27 km
const lisbon = { lat: 38.72, lon: -9.14 };
const tokyo = { lat: 35.69, lon: 139.69 };
const vancouver = { lat: 49.28, lon: -123.12 };

test("stops: near dots join, in time order, a stop's time is its earliest", () => {
  const dots = [
    { ...lisbon, at: 300 },
    { ...berlin, at: 200 },
    { ...potsdam, at: 100 },
    { ...lisbon, at: 350 },
  ];
  const s = stopsOf(dots);
  assert.equal(s.length, 2);
  assert.equal(s[0]!.at, 100);
  assert.deepEqual(s[0]!.dots.sort(), [1, 2]);
  assert.equal(s[1]!.at, 300);
  assert.deepEqual(s[1]!.dots.sort(), [0, 3]);
});

test("hasTimes: most dots", () => {
  assert.equal(hasTimes([{ ...berlin, at: 1 }, { ...berlin }]), false);
  assert.equal(hasTimes([{ ...berlin, at: 1 }, { ...berlin, at: 2 }, berlin]), true);
  assert.equal(hasTimes([]), false);
});

test("middleLon: places around the Pacific centre on the Pacific", () => {
  const m = middleLon([berlin.lon, lisbon.lon, tokyo.lon, vancouver.lon]);
  // widest gap is Berlin→Tokyo (13→140, 126°) vs Vancouver→Lisbon (-123→-9, 114°) vs Tokyo→Vancouver (97°);
  // the edge goes in Europe–Asia, the middle opposite it.
  assert.ok(Math.abs(m - -103.5) < 1, String(m));
  assert.ok(Math.abs(middleLon([170, -170]) - 180) < 1 || Math.abs(middleLon([170, -170]) + 180) < 1);
  assert.ok(Math.abs(middleLon([0, 10])) < 6);
});

test("the closing map: places in order of date, a few seconds whatever their number", () => {
  const dots = [
    { ...tokyo, at: 3 },
    { ...lisbon, at: 2 },
    { ...berlin, at: 1 },
    { ...potsdam, at: 4 },
  ];
  const p = popPlan(dots);
  assert.deepEqual(p.stops.map((s) => s.at), [1, 2, 3, 4]);
  assert.ok(p.at[0]! < p.at[1]! && p.at[1]! < p.at[2]!);
  assert.ok(closingMapMs(dots) >= 1000 && closingMapMs(dots) <= 4000, String(closingMapMs(dots)));
  const many = Array.from({ length: 120 }, (_, i) => ({ lat: (i % 40) - 20, lon: i * 3 - 170, at: i }));
  assert.ok(closingMapMs(many) <= 4000, String(closingMapMs(many)));
  assert.equal(closingMapMs([berlin]), 780);
  assert.equal(closingMapMs([]), 0);
});

test("stops: home again is a new stop at the end, the same place", () => {
  const s = stopsOf([{ ...berlin, at: 1 }, { ...tokyo, at: 2 }, { ...potsdam, at: 3 }]);
  assert.equal(s.length, 3);
  assert.equal(placeCount(s), 2);
});
