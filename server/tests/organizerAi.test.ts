import assert from "node:assert/strict";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { after, before, beforeEach, test } from "node:test";
import { prisma } from "../src/lib/prisma";
import { aiCostPaise, monthStart } from "../src/lib/ai/gateway";
import { checkedDraft, numbersIn, type ExpoAnswer, type ExpoDraft } from "../src/lib/ai/expoDraft";
import { bootstrapOrganizer, cleanupOrganizers, setSubscription } from "./helpers/entitlementFixtures";
import { startTestServer } from "./helpers/testServer";

/** AI help: reading a brochure into a draft, and never spending more than the monthly limit. The AI service is a local stand-in. */

const ts = Date.now();
const YEAR = new Date().getFullYear() + 1;
const BROCHURE = `Surat Textile Expo ${YEAR}
10th to 12th February ${YEAR}, SIECC Convention Centre, Sarsana, Surat
Hall A and Hall B. Standard stall 3m x 3m: Rs 25,000 (40 stalls). Corner stalls 3m x 3m.
Raw space 6m x 6m at Rs 8,000 per sq m. Visitor entry free. Timings 10 am to 7 pm.`;

const t = (value: string | null, quote: string | null, sure = true) => ({ value, quote, sure });
const good = (): ExpoAnswer => ({
  isAboutAnEvent: true,
  name: t(`Surat Textile Expo ${YEAR}`, `Surat Textile Expo ${YEAR}`),
  category: t("Textile", null),
  description: "A textile expo in Surat.",
  venue: t("SIECC Convention Centre, Sarsana", "SIECC Convention Centre, Sarsana"),
  city: t("Surat", "Surat"),
  startDate: t(`${YEAR}-02-10`, `10th to 12th February ${YEAR}`),
  endDate: t(`${YEAR}-02-12`, `10th to 12th February ${YEAR}`),
  tickets: [{ name: "Visitor entry", price: 0, quantity: null, quote: "Visitor entry free", sure: true }],
  halls: [{ name: "Hall A", quote: "Hall A and Hall B" }, { name: "Hall B", quote: "Hall A and Hall B" }, { name: "Hall Z", quote: "Hall Z" }],
  stalls: [
    { type: "standard", hall: null, widthMetres: 3, depthMetres: 3, price: 25000, pricePerSquareMetre: null, quantity: 40, quote: "Standard stall 3m x 3m: Rs 25,000 (40 stalls)", sure: true },
    { type: "corner", hall: null, widthMetres: 3, depthMetres: 3, price: 32000, pricePerSquareMetre: null, quantity: 12, quote: "Corner stalls 3m x 3m", sure: true },
    { type: "island", hall: null, widthMetres: 6, depthMetres: 6, price: null, pricePerSquareMetre: 8000, quantity: null, quote: "Raw space 6m x 6m at Rs 8,000 per sq m", sure: true },
  ],
  faqs: [
    { question: "What are the timings?", answer: "10 am to 7 pm", quote: "Timings 10 am to 7 pm" },
    { question: "Is there parking?", answer: "Yes, 500 cars", quote: "Parking for 500 cars" },
  ],
});
const TODAY = `${YEAR - 1}-06-01`;

test("the draft keeps what the brochure says and drops what it does not", () => {
  const draft = checkedDraft(good(), BROCHURE, ["Textile", "Food"], TODAY);
  assert.deepEqual([draft.name.status, draft.venue.status, draft.city.status, draft.startDate.status, draft.endDate.status], Array(5).fill("found"));
  assert.equal(draft.startDate.value, `${YEAR}-02-10`);
  assert.equal(draft.category.status, "found");
  assert.equal(draft.description.status, "check", "words written for the organizer are always read once");
  assert.deepEqual(draft.halls, ["Hall A", "Hall B"]);
  assert.equal(draft.tickets[0].price.value, 0);
  assert.equal(draft.tickets[0].quantity.status, "missing");
  const [standard, corner, raw] = draft.stalls;
  assert.deepEqual([standard.price.value, standard.price.status, standard.quantity.value, standard.size.value], [25000, "found", 40, "3x3m"]);
  assert.deepEqual([corner.price.value, corner.price.status, corner.quantity.status], [null, "missing", "check"], "a made-up price never reaches the form, and the 12 of 12th February is not taken for stalls");
  assert.equal(raw.price.value, 288000);
  assert.equal(raw.price.status, "check");
  assert.match(raw.price.why!, /8,000/);
  assert.deepEqual(draft.faqs.map((f) => f.question), ["What are the timings?"]);
});

test("unsure, impossible and past dates are marked, and a category we do not have is left empty", () => {
  const answer = good();
  const noYear = BROCHURE.replaceAll(String(YEAR), "");
  answer.startDate = t(`${YEAR}-02-10`, "10th to 12th February");
  assert.match(checkedDraft(answer, noYear, [], TODAY).startDate.why!, /year/);
  assert.equal(checkedDraft(good(), BROCHURE, ["Food"], TODAY).category.status, "missing");
  assert.match(checkedDraft(good(), BROCHURE, [], `${YEAR + 1}-01-01`).startDate.why!, /passed/);
  const swapped = { ...good(), startDate: good().endDate, endDate: good().startDate };
  assert.match(checkedDraft(swapped, BROCHURE, [], TODAY).endDate.why!, /before the start/);
  assert.equal(checkedDraft({ ...good(), startDate: t(`${YEAR}-02-31`, `10th to 12th February ${YEAR}`) }, BROCHURE, [], TODAY).startDate.status, "missing");
  assert.equal(checkedDraft({ ...good(), startDate: t(`${YEAR}-02-27`, `10th to 12th February ${YEAR}`) }, BROCHURE, [], TODAY).startDate.status, "missing");
  assert.equal(checkedDraft({ ...good(), city: t("Mumbai", "Mumbai") }, BROCHURE, [], TODAY).city.status, "missing");
});

test("a picture cannot be compared, so every detail from one is for the organizer to check", () => {
  const draft = checkedDraft(good(), null, ["Textile"], TODAY);
  assert.deepEqual([draft.name.status, draft.startDate.status, draft.stalls[0].price.status], ["check", "check", "check"]);
  assert.equal(draft.faqs.every((f) => f.check), true);
});

test("Indian ways to write a number are read as that number", () => {
  const numbers = numbersIn("₹1,25,000 or 25k, 1.5 lakh, ૩૦,૦૦૦ and ₹४५,०००");
  for (const n of [125000, 25000, 150000, 30000, 45000]) assert.equal(numbers.has(n), true, String(n));
});

test("the month starts at midnight in India", () => {
  assert.equal(monthStart(new Date("2027-01-31T18:29:00Z")).toISOString(), "2026-12-31T18:30:00.000Z");
  assert.equal(monthStart(new Date("2027-01-31T18:31:00Z")).toISOString(), "2027-01-31T18:30:00.000Z");
});

let baseUrl = "";
let stop: () => Promise<void>;
let owner: Awaited<ReturnType<typeof bootstrapOrganizer>>;
let second: Awaited<ReturnType<typeof bootstrapOrganizer>>;
let third: Awaited<ReturnType<typeof bootstrapOrganizer>>;
let service: http.Server;
type Sent = { messages: Array<{ content: Array<{ type: string }> }> };
let requests: { url: string; body: Sent }[] = [];
let reply: (body: Sent) => { status: number; json: unknown };
const env = { key: process.env.ANTHROPIC_API_KEY, url: process.env.ANTHROPIC_BASE_URL };
let settingsBefore: number | null = null;

const answered = (answer: unknown, over: object = {}) => ({
  status: 200,
  json: {
    id: "msg_test", type: "message", role: "assistant", model: "claude-opus-5-6", stop_reason: "end_turn", stop_sequence: null,
    content: [{ type: "text", text: JSON.stringify(answer) }], usage: { input_tokens: 2000, output_tokens: 1000 }, ...over,
  },
});
const limit = (rupees: number | null) => prisma.platformSettings.upsert({ where: { id: "singleton" }, update: { aiMonthlyLimitInr: rupees }, create: { id: "singleton", aiMonthlyLimitInr: rupees } });
async function read(fields: { text?: string; pictures?: Buffer[] }, token = owner.token) {
  const form = new FormData();
  if (fields.text !== undefined) form.set("text", fields.text);
  for (const picture of fields.pictures ?? []) form.append("pictures", new Blob([new Uint8Array(picture)], { type: "image/png" }), "page.png");
  const res = await fetch(`${baseUrl}/api/organizer/ai/expo-draft`, { method: "POST", headers: { Authorization: `Bearer ${token}` }, body: form });
  return { status: res.status, body: (await res.json()) as { draft: ExpoDraft; error: string; code: string } };
}
const offered = async () => ((await (await fetch(`${baseUrl}/api/organizer/ai`, { headers: { Authorization: `Bearer ${owner.token}` } })).json()) as { expoDraft: boolean }).expoDraft;

let answerAfterMs = 0;

before(async () => {
  service = http.createServer((req, res) => {
    let data = "";
    req.on("data", (chunk) => (data += chunk));
    req.on("end", () => {
      const body = JSON.parse(data);
      requests.push({ url: req.url!, body });
      const { status, json } = reply(body);
      setTimeout(() => res.writeHead(status, { "content-type": "application/json", "x-should-retry": "false" }).end(JSON.stringify(json)), answerAfterMs);
    });
  });
  await new Promise<void>((resolve) => service.listen(0, "127.0.0.1", resolve));
  process.env.ANTHROPIC_BASE_URL = `http://127.0.0.1:${(service.address() as AddressInfo).port}`;
  process.env.ANTHROPIC_API_KEY = "test-key";
  settingsBefore = (await prisma.platformSettings.findUnique({ where: { id: "singleton" } }))?.aiMonthlyLimitInr ?? null;
  ({ baseUrl, stop } = await startTestServer());
  owner = await bootstrapOrganizer(baseUrl, `ai-owner-${ts}`, ts);
  // One person may ask eight times in a quarter of an hour, so the longer tests each have their own.
  second = await bootstrapOrganizer(baseUrl, `ai-second-${ts}`, ts);
  third = await bootstrapOrganizer(baseUrl, `ai-third-${ts}`, ts);
  await setSubscription(owner.organizerId, "enterprise", "active");
});

beforeEach(async () => {
  requests = [];
  reply = () => answered(good());
  await prisma.aiUsage.deleteMany({});
  await limit(5000);
});

after(async () => {
  await prisma.aiUsage.deleteMany({});
  await limit(settingsBefore);
  if (env.key === undefined) delete process.env.ANTHROPIC_API_KEY; else process.env.ANTHROPIC_API_KEY = env.key;
  if (env.url === undefined) delete process.env.ANTHROPIC_BASE_URL; else process.env.ANTHROPIC_BASE_URL = env.url;
  await cleanupOrganizers([owner, second, third].map((o) => o.organizerId));
  await stop();
  await new Promise((resolve) => service.close(resolve));
  await prisma.$disconnect();
});

test("a pasted brochure comes back as a draft, nothing is saved, and the cost is counted", async () => {
  const before = await prisma.exhibition.count({ where: { organizerId: owner.organizerId } });
  const { status, body } = await read({ text: BROCHURE });
  assert.equal(status, 200, JSON.stringify(body));
  assert.equal(body.draft.stalls[0].price.value, 25000);
  assert.equal(await prisma.exhibition.count({ where: { organizerId: owner.organizerId } }), before);
  const sent = JSON.stringify(requests[0].body);
  assert.equal(sent.includes(owner.organizerId) || sent.includes(`ai-owner-${ts}`), false, "the AI service is not told who is asking");
  const [row] = await prisma.aiUsage.findMany({ where: { organizerId: owner.organizerId } });
  assert.deepEqual([row.status, row.costPaise, row.inputTokens], ["done", aiCostPaise({ input: 2000, output: 1000 }), 2000]);
});

test("off without a limit or without a key, and nothing is sent", async () => {
  await limit(null);
  assert.equal(await offered(), false);
  assert.equal((await read({ text: BROCHURE })).body.code, "AI_OFF");
  await limit(5000);
  assert.equal(await offered(), true);
  delete process.env.ANTHROPIC_API_KEY;
  assert.equal(await offered(), false);
  assert.equal((await read({ text: BROCHURE })).status, 503);
  process.env.ANTHROPIC_API_KEY = "test-key";
  assert.equal(requests.length, 0);
});

test("requests at the same moment cannot pass the monthly limit together", async () => {
  // Room for one request at its most expensive, not for two.
  await limit(50);
  // Slow answers, so that all three are waiting at once even on a busy machine; a finished one gives its hold back.
  answerAfterMs = 2_000;
  const results = await Promise.all([read({ text: BROCHURE }), read({ text: BROCHURE }), read({ text: BROCHURE })]);
  answerAfterMs = 0;
  assert.equal(requests.length <= 2, true);
  const refused = results.filter((r) => r.body.code === "AI_LIMIT_REACHED");
  assert.equal(refused.length >= 1, true, JSON.stringify(results.map((r) => r.status)));
  const spent = await prisma.aiUsage.aggregate({ _sum: { costPaise: true } });
  assert.equal(spent._sum.costPaise! <= 5000, true);
});

test("an error, a refusal, a cut-off or a wrong shape never becomes a draft", async () => {
  reply = () => ({ status: 400, json: { type: "error", error: { type: "invalid_request_error", message: "no" } } });
  assert.equal((await read({ text: BROCHURE }, third.token)).body.code, "AI_FAILED");
  assert.equal((await prisma.aiUsage.findFirstOrThrow({ orderBy: { createdAt: "desc" } })).costPaise, 0);
  for (const over of [{ stop_reason: "refusal", content: [] }, { stop_reason: "max_tokens" }, { stop_reason: "schema_enforcement_failed" }, { content: [{ type: "text", text: "{\"name\":1}" }] }]) {
    reply = () => answered(good(), over);
    const { status, body } = await read({ text: BROCHURE }, third.token);
    assert.deepEqual([status, body.code], [502, "AI_FAILED"], JSON.stringify(over));
  }
});

test("what is not a brochure is refused with words the organizer can act on", async () => {
  assert.match((await read({ text: "hi" }, second.token)).body.error, /Paste more/);
  assert.match((await read({ text: "x".repeat(40_001) }, second.token)).body.error, /too long/);
  assert.match((await read({ pictures: [Buffer.from("<svg/>")] }, second.token)).body.error, /PDF, JPG/);
  assert.equal(requests.length, 0);
  reply = () => answered({ ...good(), isAboutAnEvent: false });
  assert.equal((await read({ text: BROCHURE }, second.token)).status, 422);
  reply = () => answered(good());
  const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(20)]);
  const fromPicture = await read({ pictures: [png] }, second.token);
  assert.equal(fromPicture.body.draft.name.status, "check");
  assert.equal(requests.at(-1)!.body.messages[0].content[0].type, "image");
});

test("halls and questions are saved with the exhibition, as a draft", async () => {
  const res = await fetch(`${baseUrl}/api/exhibitions`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${owner.token}` },
    body: JSON.stringify({ name: `From a brochure ${ts}`, halls: ["Hall A", "Hall B", "Hall A"], faqs: [{ question: "Parking?", answer: "Yes" }] }),
  });
  const body = (await res.json()) as { exhibition: { id: string } };
  assert.equal(res.status, 201, JSON.stringify(body));
  const saved = await prisma.exhibition.findUniqueOrThrow({ where: { id: body.exhibition.id }, include: { halls: { orderBy: { sortOrder: "asc" } }, faqs: true } });
  assert.deepEqual([saved.status, saved.halls.map((h) => h.name), saved.faqs[0].answer], ["draft", ["Hall A", "Hall B"], "Yes"]);
});

test("a Free plan can read three brochures a month, then is asked to upgrade; Enterprise has no monthly count", async () => {
  const free = await bootstrapOrganizer(baseUrl, `ai-free-${ts}`, ts);
  for (let i = 0; i < 3; i++) assert.equal((await read({ text: BROCHURE }, free.token)).status, 200);
  const fourth = await read({ text: BROCHURE }, free.token);
  assert.deepEqual([fourth.status, fourth.body.code], [429, "AI_PLAN_LIMIT"]);
  assert.match(fourth.body.error, /upgrade/);
  assert.equal(requests.length, 3, "the fourth was refused before anything was sent");
  // A failed request is not counted against the plan.
  await prisma.aiUsage.updateMany({ where: { organizerId: free.organizerId }, data: { status: "failed" } });
  assert.equal((await read({ text: BROCHURE }, free.token)).status, 200);
  const big = await bootstrapOrganizer(baseUrl, `ai-big-${ts}`, ts);
  await setSubscription(big.organizerId, "enterprise", "active");
  for (let i = 0; i < 4; i++) assert.equal((await read({ text: BROCHURE }, big.token)).status, 200);
  await cleanupOrganizers([free.organizerId, big.organizerId]);
});
