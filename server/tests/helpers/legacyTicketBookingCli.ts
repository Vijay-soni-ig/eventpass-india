// Command-line wrapper around createLegacyTicketBooking for the Playwright e2e specs, which run against a real API
// server and database but cannot import server code: `tsx tests/helpers/legacyTicketBookingCli.ts '<json input>'`
// prints one line, `RESULT:<json {booking, payment, order}>`.
import { prisma } from "../../src/lib/prisma";
import { createLegacyTicketBooking } from "./legacyTicketBooking";

(async () => {
  try {
    const result = await createLegacyTicketBooking(JSON.parse(process.argv[2] ?? "{}"));
    console.log("RESULT:" + JSON.stringify(result));
  } finally {
    await prisma.$disconnect();
  }
})().catch((error) => {
  console.error(error);
  process.exit(1);
});
