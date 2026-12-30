import { describe, expect, it } from "vitest";
import { bookingNextActions } from "./exhibitorBookings";

const now = new Date("2026-12-10T10:00:00Z");
const exhibition = (name: string, endDate = "2027-01-20") => ({ name, startDate: "2027-01-18", endDate }) as never;

describe("bookingNextActions", () => {
  it("orders payments first, then reserved stalls by hold expiry, then approvals", () => {
    const { actions } = bookingNextActions(
      [
        { id: "a", status: "approved", exhibition: exhibition("Agri Expo") },
        { id: "r2", status: "stall_reserved", holdExpiresAt: "2026-12-10T12:00:00Z", exhibition: exhibition("Late Hold") },
        { id: "p", status: "payment_pending", exhibition: exhibition("Pay Expo") },
        { id: "r1", status: "stall_reserved", holdExpiresAt: "2026-12-10T11:00:00Z", exhibition: exhibition("Soon Hold") },
      ],
      now
    );
    expect(actions.map((item) => item.participation.id)).toEqual(["p", "r1", "r2", "a"]);
    expect(actions[0].action).toBe("Finish payment");
    expect(actions[3].title).toBe("Choose your stall at Agri Expo");
  });

  it("skips finished, closed and waiting bookings, and counts the waiting ones", () => {
    const result = bookingNextActions(
      [
        { id: "x", status: "approved", exhibition: exhibition("Over", "2026-11-01") },
        { id: "c", status: "confirmed", exhibition: exhibition("Done") },
        { id: "j", status: "rejected", exhibition: exhibition("No") },
        { id: "w1", status: "applied", exhibition: exhibition("Wait 1") },
        { id: "w2", status: "applied", exhibition: exhibition("Wait 2") },
      ],
      now
    );
    expect(result.actions).toEqual([]);
    expect(result.awaitingReview).toBe(2);
  });

  it("puts the business verification before the stall, and says when it is being checked", () => {
    const approved = [{ id: "a", status: "approved", exhibition: exhibition("Agri Expo") }] as never[];
    const toDo = bookingNextActions(approved, now, "pending").actions[0];
    expect(toDo.to).toBe("/exhibitor-dashboard/kyc");
    expect(toDo.action).toBe("Verify now");
    const checking = bookingNextActions(approved, now, "submitted").actions[0];
    expect(checking.to).toBeUndefined();
    expect(checking.detail).toContain("24–48 hours");
    expect(bookingNextActions(approved, now, "verified").actions[0].title).toBe("Choose your stall at Agri Expo");
  });
});
