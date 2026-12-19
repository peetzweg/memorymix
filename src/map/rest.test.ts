import { test } from "node:test";
import assert from "node:assert/strict";
import { biggestTowns } from "../places";
import { REST_MAX_KM, REST_MIN_KM, restCandidates, restKm } from "./rest";

const at = (lat: number, lon: number) => ({ lat, lon });
const near = async (p: { lat: number; lon: number }) => restKm(p, await biggestTowns(restCandidates(p), 400));

test("rest: a city gets the close view", async () => {
  assert.equal(await near(at(38.7223, -9.1393)), REST_MIN_KM); // Lisbon: Lisbon and Setúbal
  assert.equal(await near(at(41.15, -8.61)), REST_MIN_KM); // Porto
});

test("rest: a village gets its region", async () => {
  assert.equal(await near(at(46.0207, 7.7491)), 250); // Zermatt: Turin, Lausanne, Bern
  assert.equal(await near(at(49.153, -125.906)), REST_MAX_KM); // Tofino
});

test("rest: nothing known nearby, the widest", async () => {
  assert.equal(await near(at(-25.24, 130.99)), REST_MAX_KM); // Yulara
  assert.equal(restKm(at(0, -150), []), REST_MAX_KM); // the open Pacific
});

test("rest: a city and its suburbs count once", () => {
  const towns = [
    { name: "A", lat: 0, lon: 0, pop: 500_000 },
    { name: "A suburb", lat: 0.1, lon: 0.1, pop: 100_000 },
  ];
  assert.equal(restKm(at(0, 0), towns), REST_MAX_KM);
  assert.equal(restKm(at(0, 0), [...towns, { name: "B", lat: 0.5, lon: 0.3, pop: 60_000 }]), REST_MIN_KM);
});
