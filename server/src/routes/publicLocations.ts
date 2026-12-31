import { Router } from "express";
import { getAllCitiesOfCountry, getCitiesOfState, getCountries, getStatesOfCountry } from "@countrystatecity/countries";
import { publicReadRateLimit } from "../middleware/rateLimit";

// Countries, their states and the cities of each state, for the location dropdowns. The data ships with the server
// (countries-states-cities-database, ODbL; attribution is shown at the end of the About page) and never changes while the
// process runs, so each answer is built once and then served from memory.
const router = Router();

const COUNTRY_CODE = /^[A-Za-z]{2}$/;
const STATE_CODE = /^[A-Za-z0-9-]{1,10}$/;
const DAY = 24 * 60 * 60;

interface NamedCode {
  code: string;
  name: string;
}

const cache = new Map<string, unknown>();
async function remember<T>(key: string, build: () => Promise<T>): Promise<T> {
  const hit = cache.get(key);
  if (hit) return hit as T;
  const value = await build();
  // Bounded: there are only a few thousand distinct keys, but never grow without limit.
  if (cache.size > 6000) cache.clear();
  cache.set(key, value);
  return value;
}

const byName = (a: { name: string }, b: { name: string }) => a.name.localeCompare(b.name);

/** City names only, trimmed, one per name (the dataset repeats some), alphabetical. */
function cityNames(cities: Array<{ name: string }>): string[] {
  const seen = new Map<string, string>();
  for (const city of cities) {
    const name = city.name?.trim();
    if (name && !seen.has(name.toLowerCase())) seen.set(name.toLowerCase(), name);
  }
  return Array.from(seen.values()).sort((a, b) => a.localeCompare(b));
}

router.get("/countries", publicReadRateLimit, async (_req, res) => {
  const countries = await remember<NamedCode[]>("countries", async () =>
    (await getCountries()).map((c) => ({ code: c.iso2, name: c.name })).sort(byName)
  );
  res.set("Cache-Control", `public, max-age=${DAY}`);
  res.json({ countries });
});

router.get("/countries/:code/states", publicReadRateLimit, async (req, res) => {
  if (!COUNTRY_CODE.test(req.params.code)) return res.status(400).json({ error: "Invalid country code" });
  const code = req.params.code.toUpperCase();
  const states = await remember<NamedCode[]>(`states:${code}`, async () =>
    (await getStatesOfCountry(code)).map((s) => ({ code: s.iso2, name: s.name })).sort(byName)
  );
  res.set("Cache-Control", `public, max-age=${DAY}`);
  return res.json({ states });
});

// Cities of one state; without ?state= every city of the country (for the few countries that have no states).
router.get("/countries/:code/cities", publicReadRateLimit, async (req, res) => {
  if (!COUNTRY_CODE.test(req.params.code)) return res.status(400).json({ error: "Invalid country code" });
  const code = req.params.code.toUpperCase();
  const stateParam = typeof req.query.state === "string" ? req.query.state.trim() : "";
  if (stateParam && !STATE_CODE.test(stateParam)) return res.status(400).json({ error: "Invalid state code" });
  const state = stateParam.toUpperCase();
  const cities = await remember<string[]>(`cities:${code}:${state}`, async () =>
    cityNames(state ? await getCitiesOfState(code, state) : await getAllCitiesOfCountry(code))
  );
  res.set("Cache-Control", `public, max-age=${DAY}`);
  return res.json({ cities });
});

// Which state(s) a saved city belongs to, so a form that stores only the city can show the state again.
// Built once per country from the same data, then answered from memory.
router.get("/countries/:code/city-state", publicReadRateLimit, async (req, res) => {
  if (!COUNTRY_CODE.test(req.params.code)) return res.status(400).json({ error: "Invalid country code" });
  const code = req.params.code.toUpperCase();
  const city = typeof req.query.city === "string" ? req.query.city.trim().toLowerCase().slice(0, 120) : "";
  if (!city) return res.status(400).json({ error: "city is required" });
  const index = await remember<Record<string, string[]>>(`city-index:${code}`, async () => {
    const map: Record<string, string[]> = {};
    for (const state of await getStatesOfCountry(code)) {
      for (const name of cityNames(await getCitiesOfState(code, state.iso2))) {
        const key = name.toLowerCase();
        (map[key] ??= []).push(state.name);
      }
    }
    return map;
  });
  res.set("Cache-Control", `public, max-age=${DAY}`);
  return res.json({ states: index[city] ?? [] });
});

export default router;
