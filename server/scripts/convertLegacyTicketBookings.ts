import "dotenv/config";
import { convertLegacyTicketBookings, undoLegacyTicketConversion } from "../src/lib/legacyTicketConversion";
import { prisma } from "../src/lib/prisma";

// Converts old exhibition bookings into Event ticket orders. See docs/product/TICKET_TABLE_MERGE_PLAN.md.
//   npm run tickets:convert-legacy -- --dry-run     report what would change, change nothing
//   npm run tickets:convert-legacy                  convert (safe to run again)
//   npm run tickets:convert-legacy -- --undo        remove every converted order, keep the old bookings
//   --exhibition <id>                               limit to one exhibition
async function main() {
  const args = process.argv.slice(2);
  const at = args.indexOf("--exhibition");
  const exhibitionId = at >= 0 ? args[at + 1] : undefined;
  if (at >= 0 && !exhibitionId) throw new Error("--exhibition needs an id");

  if (args.includes("--undo")) {
    console.log(JSON.stringify(await undoLegacyTicketConversion({ exhibitionId }), null, 2));
    return;
  }
  const report = await convertLegacyTicketBookings({ dryRun: args.includes("--dry-run"), exhibitionId });
  console.log(JSON.stringify(report, null, 2));
  if (report.skipped.length) process.exitCode = 2;
}

main()
  .catch((error) => {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
