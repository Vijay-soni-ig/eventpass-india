import { describe, expect, it } from "vitest";
import { auditActionLabel } from "./auditActionLabel";

describe("auditActionLabel", () => {
  it("reads as words", () => {
    expect(auditActionLabel("auth.login")).toBe("Logged in");
    expect(auditActionLabel("platform.organizer_suspended")).toBe("Organizer suspended");
    expect(auditActionLabel("event.event_published")).toBe("Event published");
    expect(auditActionLabel("eventTicket.checkedIn")).toBe("Event ticket checked in");
  });
  it("never shows nothing", () => expect(auditActionLabel("platform.")).toBe("platform."));
});
