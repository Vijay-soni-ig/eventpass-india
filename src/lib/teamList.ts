import { can, type Role } from "@/lib/permissions";

/** A pending invitation whose link no longer works. */
export function inviteIsExpired(member: { status: string; invitationExpiresAt?: string | null }, now = Date.now()): boolean {
  return member.status === "invited" && !!member.invitationExpiresAt && new Date(member.invitationExpiresAt).getTime() < now;
}

type OrganizerRoleEntry = { organizerId: string; name: string; role: Role };

/**
 * Whose team the page shows: the organizer the user picked, else the first one they can manage the team of,
 * else their first organizer (read-only).
 */
export function teamOrganizerChoice(organizers: OrganizerRoleEntry[], chosenId: string | null): OrganizerRoleEntry | undefined {
  return (
    organizers.find((organizer) => organizer.organizerId === chosenId) ??
    organizers.find((organizer) => can(organizer.role, "organizerMember:manage")) ??
    organizers[0]
  );
}
