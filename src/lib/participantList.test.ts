import { describe, expect, it } from "vitest";
import { PARTICIPANT_TYPES } from "@/hooks/organizer/useEventParticipants";
import { firstEnabledTab, hiddenFromEventPage, participantTypeLabel } from "./participantList";

describe("firstEnabledTab", () => {
  it("opens the first tab whose module is on", () => {
    expect(firstEnabledTab(PARTICIPANT_TYPES, new Set(["PARTICIPANTS", "SPEAKERS"]))).toBe("PARTICIPANT");
    expect(firstEnabledTab(PARTICIPANT_TYPES, new Set(["SPONSORS"]))).toBe("SPONSOR");
  });

  it("falls back to the first tab when nothing is on", () => {
    expect(firstEnabledTab(PARTICIPANT_TYPES, new Set())).toBe("PARTICIPANT");
  });
});

describe("participantTypeLabel", () => {
  it("names the kind, using a custom type's own name", () => {
    expect(participantTypeLabel({ participantType: "SPEAKER", customType: null })).toBe("Speaker");
    expect(participantTypeLabel({ participantType: "CUSTOM", customType: "Judge" })).toBe("Judge");
    expect(participantTypeLabel({ participantType: "CUSTOM", customType: null })).toBe("Participant");
  });
});

describe("hiddenFromEventPage", () => {
  const on = new Set(["PARTICIPANTS", "SPEAKERS"]);
  const speaker = { participantType: "SPEAKER" as const, isPublic: true, status: "ACTIVE" as const };

  it("is null for an active, public participant whose module is on", () => {
    expect(hiddenFromEventPage(speaker, on)).toBeNull();
  });

  it("says why a participant is not shown", () => {
    expect(hiddenFromEventPage({ ...speaker, isPublic: false }, on)).toBe("Not on the event page");
    expect(hiddenFromEventPage({ ...speaker, status: "INACTIVE" }, on)).toBe("Inactive, so not on the event page");
    expect(hiddenFromEventPage({ ...speaker, participantType: "STAFF", isPublic: false }, on)).toBe("Staff are never shown on the event page");
    expect(hiddenFromEventPage({ ...speaker, participantType: "SPONSOR" }, on)).toBe("Not on the event page while Sponsors is off");
  });

  it("says nothing for archived rows (the Archived filter already says it)", () => {
    expect(hiddenFromEventPage({ ...speaker, status: "ARCHIVED" }, on)).toBeNull();
  });
});
