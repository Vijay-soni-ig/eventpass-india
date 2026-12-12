import { describe, expect, it } from "vitest";
import { inviteIsExpired, teamOrganizerChoice } from "./teamList";

describe("inviteIsExpired", () => {
  const now = Date.parse("2026-12-12T00:00:00Z");
  it("is true only for a pending invitation past its expiry", () => {
    expect(inviteIsExpired({ status: "invited", invitationExpiresAt: "2026-12-11T00:00:00Z" }, now)).toBe(true);
    expect(inviteIsExpired({ status: "invited", invitationExpiresAt: "2026-12-13T00:00:00Z" }, now)).toBe(false);
    expect(inviteIsExpired({ status: "invited", invitationExpiresAt: null }, now)).toBe(false);
    expect(inviteIsExpired({ status: "active", invitationExpiresAt: "2026-12-11T00:00:00Z" }, now)).toBe(false);
  });
});

describe("teamOrganizerChoice", () => {
  const scannerAt = { organizerId: "a", name: "A", role: "ORGANIZER_SCANNER" as const };
  const ownerOf = { organizerId: "b", name: "B", role: "ORGANIZER_OWNER" as const };
  it("prefers the picked organizer, then one whose team the user manages, then the first", () => {
    expect(teamOrganizerChoice([scannerAt, ownerOf], "a")?.organizerId).toBe("a");
    expect(teamOrganizerChoice([scannerAt, ownerOf], null)?.organizerId).toBe("b");
    expect(teamOrganizerChoice([scannerAt], null)?.organizerId).toBe("a");
    expect(teamOrganizerChoice([], null)).toBeUndefined();
  });
});
