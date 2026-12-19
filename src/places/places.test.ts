import { test } from "node:test";
import assert from "node:assert/strict";
import { distanceKm, nearestPlace } from "./index";

const cases: [string, number, number, string | undefined, string?][] = [
  ["Lisbon", 38.7223, -9.1393, "Lisbon", "Portugal"],
  ["Sintra", 38.7979, -9.3881, "Sintra", "Portugal"],
  ["Berlin", 52.52, 13.405, "Berlin", "Germany"],
  ["Manhattan", 40.758, -73.9855, "New York City", "United States"],
  ["Tokyo", 35.6895, 139.6917, "Tokyo", "Japan"],
  ["mid-Atlantic", 30, -40, undefined],
  ["South Pole", -90, 0, undefined],
];
for (const [label, lat, lon, name, country] of cases) {
  test(label, async () => {
    const p = await nearestPlace({ lat, lon });
    if (label === "Manhattan") assert.ok(["Manhattan", "New York City"].includes(p?.name ?? ""), JSON.stringify(p));
    else assert.equal(p?.name, name, JSON.stringify(p));
    if (country) assert.equal(p?.country, country);
  });
}

test("village outside Munich (Oberschleißheim) says Munich or its own nearby town", async () => {
  const p = await nearestPlace({ lat: 48.25, lon: 11.56 });
  assert.equal(p?.country, "Germany");
  assert.ok(p && p.km < 20, JSON.stringify(p));
  console.log("  village outside Munich ->", p);
});

test("distance Lisbon-Berlin ~2310 km", () => {
  const km = distanceKm({ lat: 38.7223, lon: -9.1393 }, { lat: 52.52, lon: 13.405 });
  assert.ok(Math.abs(km - 2311) < 10, String(km));
});

test("biggestTowns: largest first, inside the box", async () => {
  const { biggestTowns } = await import("./index");
  const towns = await biggestTowns((lat, lon) => lat > 38 && lat < 39.5 && lon > -10 && lon < -8.5, 5);
  assert.equal(towns[0]?.name, "Lisbon");
  assert.ok(towns.length === 5 && towns.every((t, i) => i === 0 || t.pop <= towns[i - 1]!.pop));
});
