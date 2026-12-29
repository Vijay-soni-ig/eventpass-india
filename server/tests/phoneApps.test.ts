import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { startTestServer } from "./helpers/testServer";

/** What the server does only for the phone apps: the oldest version it accepts, and answering the app's own address. */

const NAMES = ["APP_MIN_VERSION_ANDROID", "APP_STORE_URL_ANDROID", "APP_MIN_VERSION_IOS", "APP_STORE_URL_IOS", "CORS_ORIGINS"];
const saved = NAMES.map((name) => [name, process.env[name]] as const);
let baseUrl: string;
let stop: () => Promise<void>;

before(async () => {
  for (const name of NAMES) delete process.env[name];
  ({ baseUrl, stop } = await startTestServer());
});
after(async () => {
  await stop();
  for (const [name, value] of saved) {
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  }
});

const version = async (platform: string) => {
  const response = await fetch(`${baseUrl}/api/app-version?platform=${platform}`);
  return { status: response.status, body: await response.json() };
};

test("every version is fine until a lowest one is set, per phone", async () => {
  assert.deepEqual(await version("android"), { status: 200, body: { minVersion: null, storeUrl: null } });
  process.env.APP_MIN_VERSION_ANDROID = "1.2.0";
  process.env.APP_STORE_URL_ANDROID = "https://play.google.com/store/apps/details?id=com.exhibittix.app";
  assert.deepEqual((await version("android")).body, { minVersion: "1.2.0", storeUrl: process.env.APP_STORE_URL_ANDROID });
  assert.deepEqual((await version("ios")).body, { minVersion: null, storeUrl: null });
});

test("a mistyped setting never locks people out of the app", async () => {
  process.env.APP_MIN_VERSION_ANDROID = "latest";
  process.env.APP_STORE_URL_ANDROID = "javascript:alert(1)";
  assert.deepEqual((await version("android")).body, { minVersion: null, storeUrl: null });
  assert.equal((await version("windows")).status, 400);
});

test("the apps may call the API next to the website; other sites may not", async () => {
  process.env.CORS_ORIGINS = "https://exhibittix.com";
  const allowed = async (origin: string) =>
    (await fetch(`${baseUrl}/api/app-version?platform=ios`, { headers: { Origin: origin } })).headers.get("access-control-allow-origin");
  assert.equal(await allowed("https://exhibittix.com"), "https://exhibittix.com");
  assert.equal(await allowed("https://localhost"), "https://localhost");
  assert.equal(await allowed("capacitor://localhost"), "capacitor://localhost");
  assert.equal(await allowed("https://example.com"), null);
});
