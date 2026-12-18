import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { prisma } from "../src/lib/prisma";
import { startTestServer } from "./helpers/testServer";

let baseUrl: string;
let stop: () => Promise<void>;

before(async () => {
  ({ baseUrl, stop } = await startTestServer());
});

after(async () => {
  await stop();
  await prisma.$disconnect();
});

const get = (path: string) => fetch(`${baseUrl}/api/public/locations${path}`);

test("locations: every country, alphabetical, with ISO codes", async () => {
  const res = await get("/countries");
  assert.equal(res.status, 200);
  assert.match(res.headers.get("cache-control") ?? "", /max-age=86400/);
  const { countries } = (await res.json()) as { countries: Array<{ code: string; name: string }> };
  assert.ok(countries.length >= 240, `expected the whole world, got ${countries.length}`);
  assert.ok(countries.every((c) => /^[A-Z]{2}$/.test(c.code) && c.name.length > 0));
  assert.deepEqual(countries.map((c) => c.name), [...countries.map((c) => c.name)].sort((a, b) => a.localeCompare(b)));
  assert.ok(countries.some((c) => c.code === "IN" && c.name === "India"));
  assert.ok(countries.some((c) => c.code === "US"));
  assert.equal(new Set(countries.map((c) => c.code)).size, countries.length, "no duplicate codes");
});

test("locations: states of a country and cities of a state", async () => {
  const states = ((await (await get("/countries/in/states")).json()) as { states: Array<{ code: string; name: string }> }).states;
  assert.ok(states.length >= 28, `India has at least 28 states, got ${states.length}`);
  const gujarat = states.find((s) => s.name === "Gujarat");
  assert.ok(gujarat, "Gujarat is listed");

  const cities = ((await (await get(`/countries/IN/cities?state=${gujarat!.code}`)).json()) as { cities: string[] }).cities;
  assert.ok(cities.includes("Ahmedabad"), "the cities of Gujarat include Ahmedabad");
  assert.ok(!cities.includes("Mumbai"), "and not cities of other states");
  assert.equal(new Set(cities.map((c) => c.toLowerCase())).size, cities.length, "one entry per city name");
  assert.deepEqual(cities, [...cities].sort((a, b) => a.localeCompare(b)));

  const maharashtra = states.find((s) => s.name === "Maharashtra")!;
  const mh = ((await (await get(`/countries/IN/cities?state=${maharashtra.code}`)).json()) as { cities: string[] }).cities;
  assert.ok(mh.includes("Mumbai") && mh.includes("Pune"));

  // Other countries work the same way.
  const us = ((await (await get("/countries/US/states")).json()) as { states: Array<{ code: string; name: string }> }).states;
  assert.ok(us.some((s) => s.name === "California"));
});

test("locations: a country with no states lists its cities directly", async () => {
  const states = ((await (await get("/countries/SG/states")).json()) as { states: unknown[] }).states;
  assert.equal(Array.isArray(states), true);
  const cities = ((await (await get("/countries/SG/cities")).json()) as { cities: string[] }).cities;
  assert.ok(Array.isArray(cities));
});

test("locations: bad codes are refused and unknown ones are simply empty", async () => {
  assert.equal((await get("/countries/INDIA/states")).status, 400);
  assert.equal((await get("/countries/1/states")).status, 400);
  assert.equal((await get("/countries/IN/cities?state=GJ%20DROP")).status, 400);
  assert.equal((await get("/countries/IN/cities?state=../../etc")).status, 400);
  const unknown = await get("/countries/ZZ/states");
  assert.equal(unknown.status, 200);
  assert.deepEqual(((await unknown.json()) as { states: unknown[] }).states, []);
});

test("locations: a saved city is traced back to its state", async () => {
  const find = async (city: string) => ((await (await get(`/countries/IN/city-state?city=${encodeURIComponent(city)}`)).json()) as { states: string[] }).states;
  assert.ok((await find("Ahmedabad")).includes("Gujarat"));
  assert.ok((await find("pune")).includes("Maharashtra"), "case does not matter");
  assert.deepEqual(await find("Nowhereville"), []);
  assert.equal((await get("/countries/IN/city-state")).status, 400);
  assert.equal((await get("/countries/INDIA/city-state?city=Pune")).status, 400);
});
