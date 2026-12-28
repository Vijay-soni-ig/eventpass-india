import { randomBytes } from "crypto";
import bcrypt from "bcrypt";
import type { Prisma } from "@prisma/client";

type Tx = Prisma.TransactionClient;

/** ".invalid" is reserved: no such address can exist, so nothing is ever sent to it and nobody can sign up with it. */
const NO_EMAIL_DOMAIN = "no-email.invalid";

export const isUndeliverableEmail = (email: string) => email.trim().toLowerCase().endsWith(".invalid");

/** A password nobody knows. Slow to make, so make it before a transaction starts. */
export const unusablePasswordHash = () => bcrypt.hash(randomBytes(32).toString("hex"), 12);

/**
 * The account that holds tickets sold at the counter. With an email address it is that person's own account, or a guest
 * account that waits until they open it with a link sent to the address. Without one it is the organizer's "no email"
 * account, which nobody can sign in to: those tickets are printed or photographed.
 */
export async function counterTicketHolder(tx: Tx, input: { organizerId: string; email: string | null; name: string; phone: string | null; passwordHash: string }): Promise<{ id: string; guest: boolean }> {
  const email = input.email ?? `counter-${input.organizerId}@${NO_EMAIL_DOMAIN}`;
  // Locked: an account that is just changing its address must not take this person's tickets with it.
  const find = async () => (await tx.$queryRaw<Array<{ id: string; guestSince: Date | null }>>`SELECT "id", "guestSince" FROM "users" WHERE "email" = ${email} FOR KEY SHARE`)[0];
  let holder = await find();
  if (!holder) {
    // Two counters can meet the same new buyer at the same moment: the second one waits here and then finds the account.
    await tx.user.createMany({
      data: [{ email, passwordHash: input.passwordHash, fullName: input.email ? input.name : "Counter guests", phone: input.email ? input.phone : null, userType: "visitor", guestSince: new Date() }],
      skipDuplicates: true,
    });
    holder = await find();
    if (!holder) throw new Error("COUNTER_HOLDER_MISSING");
  }
  if (!input.email && !holder.guestSince) throw new Error("COUNTER_HOLDER_CLAIMED");
  return { id: holder.id, guest: holder.guestSince !== null };
}
