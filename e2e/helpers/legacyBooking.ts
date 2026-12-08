import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

/**
 * Seeds a legacy ticket booking (the kind made before tickets moved to the Event checkout) for a visitor, by running
 * the server's own test helper against the e2e database. The API no longer has an endpoint that creates one, but
 * bookings like this still exist and must stay scannable, check-in-able and reportable.
 */
export function seedLegacyBooking(input: {
  buyerUserId: string;
  exhibitionId: string;
  ticketTypeId: string;
  attendeeName: string;
  attendeeEmail: string;
  quantity?: number;
}) {
  const serverDir = fileURLToPath(new URL("../../server", import.meta.url));
  const tsx = join(serverDir, "node_modules", "tsx", "dist", "cli.mjs");
  const output = execFileSync(process.execPath, [tsx, "tests/helpers/legacyTicketBookingCli.ts", JSON.stringify(input)], {
    cwd: serverDir,
    env: { ...process.env, NODE_ENV: "test", PAYMENT_PROVIDER: process.env.PAYMENT_PROVIDER ?? "mock" },
    encoding: "utf8",
  });
  const line = output.split(/\r?\n/).find((l) => l.startsWith("RESULT:"));
  if (!line) throw new Error(`Seeding a legacy booking printed no result:\n${output}`);
  return JSON.parse(line.slice("RESULT:".length)) as {
    booking: { id: string; exhibitionId: string; paymentStatus: string; checkInStatus: boolean; attendeeEmail: string };
    payment: { id: string };
    order: unknown;
  };
}
