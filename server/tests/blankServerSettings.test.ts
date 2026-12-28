import assert from "node:assert/strict";
import { after, afterEach, before, test } from "node:test";
import { freshTicketQr } from "../src/lib/eventTicketIssuance";
import { prisma } from "../src/lib/prisma";
import { startTestServer } from "./helpers/testServer";

/** Settings left blank on the server: Docker Compose hands them to the app as an empty text, not as "not set". */

const NAMES = ["TICKET_QR_SECRET", "JWT_SECRET", "WHATSAPP_WEBHOOK_VERIFY_TOKEN"] as const;
const saved = Object.fromEntries(NAMES.map((name) => [name, process.env[name]]));
let baseUrl: string;
let stop: () => Promise<void>;

before(async () => {
  ({ baseUrl, stop } = await startTestServer());
});
afterEach(() => {
  for (const name of NAMES) {
    if (saved[name] === undefined) delete process.env[name];
    else process.env[name] = saved[name];
  }
});
after(async () => {
  await stop();
  await prisma.$disconnect();
});

test("tickets are signed with JWT_SECRET when TICKET_QR_SECRET is blank, and refused when both are", () => {
  process.env.TICKET_QR_SECRET = "";
  process.env.JWT_SECRET = "only-this-one";
  assert.match(freshTicketQr("a-ticket").qrTokenHash, /^[0-9a-f]{64}$/);
  process.env.JWT_SECRET = "";
  assert.throws(() => freshTicketQr("a-ticket"), /required for QR ticket signing/);
});

test("the WhatsApp webhook answers nobody until it has a token of its own, and only in plain text", async () => {
  const ask = (query: string) => fetch(`${baseUrl}/api/webhooks/whatsapp?hub.mode=subscribe&hub.challenge=${encodeURIComponent("<b>1</b>")}${query}`);
  delete process.env.WHATSAPP_WEBHOOK_VERIFY_TOKEN;
  assert.equal((await ask("")).status, 403);
  process.env.WHATSAPP_WEBHOOK_VERIFY_TOKEN = "";
  assert.equal((await ask("&hub.verify_token=")).status, 403);
  process.env.WHATSAPP_WEBHOOK_VERIFY_TOKEN = "our-token";
  assert.equal((await ask("&hub.verify_token=other")).status, 403);
  const answer = await ask("&hub.verify_token=our-token");
  assert.equal(answer.status, 200);
  assert.match(answer.headers.get("content-type") ?? "", /^text\/plain/);
  assert.equal(await answer.text(), "<b>1</b>");
});
