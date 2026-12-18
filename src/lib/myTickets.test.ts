import { describe, expect, it } from "vitest";
import { isForToday, mergeMyTickets, ticketShowsQr, type EventTicketRow } from "./myTickets";
import type { TicketBooking } from "@/types/exhibitor";

const today = "2026-12-02";
const eventTicket = (over: Partial<EventTicketRow>): EventTicketRow => ({
  id: "t1", eventId: "e1", orderId: "o1", eventTitle: "Conf", eventStartDate: "2026-12-10T00:00:00.000Z", eventEndDate: "2026-12-11T00:00:00.000Z",
  visitDate: null, venue: "Hall", city: "Pune", coverImageUrl: null, ticketTypeName: "GA", ticketCode: "ABC", status: "ACTIVE", attendeeName: "A", ...over,
});
const booking = (over: Partial<TicketBooking>): TicketBooking => ({
  id: "b1aaaaaa-0000", exhibitionId: "x1", ticketTypeId: null, buyerUserId: null, attendeeName: null, attendeeEmail: null, attendeePhone: null,
  quantity: 2, unitPrice: 0, amountPaid: 0, paymentStatus: "paid", qrCode: "q", checkInStatus: false, checkInTime: null, visitDate: "2026-12-05", createdAt: "",
  ...over,
} as TicketBooking);

describe("mergeMyTickets", () => {
  it("puts both ticket sources into one list, next event first", () => {
    const list = mergeMyTickets([eventTicket({})], [booking({})], today);
    expect(list.map((t) => [t.source, t.bucket])).toEqual([["exhibition", "upcoming"], ["event", "upcoming"]]);
    expect(list[0].href).toBe("/my-tickets/b1aaaaaa-0000");
    expect(list[1].href).toBe("/my-tickets/event/t1");
  });

  it("files checked-in, date-passed, cancelled and refunded tickets correctly", () => {
    const list = mergeMyTickets(
      [
        eventTicket({ id: "used", status: "USED" }),
        eventTicket({ id: "usedOld", status: "USED", eventStartDate: "2026-11-01T00:00:00.000Z", eventEndDate: "2026-11-02T00:00:00.000Z" }),
        eventTicket({ id: "old", eventStartDate: "2026-11-01T00:00:00.000Z", eventEndDate: "2026-11-02T00:00:00.000Z" }),
        eventTicket({ id: "refunded", status: "REFUNDED" }),
      ],
      [booking({ id: "cancelled", paymentStatus: "cancelled" }), booking({ id: "checked", checkInStatus: true }), booking({ id: "pending", paymentStatus: "pending" })],
      today,
    );
    const bucket = Object.fromEntries(list.map((t) => [t.id, `${t.bucket}/${t.status}`]));
    expect(bucket).toEqual({
      used: "upcoming/used",
      usedOld: "past/used",
      old: "past/active",
      refunded: "cancelled/refunded",
      cancelled: "cancelled/cancelled",
      checked: "upcoming/used",
      pending: "upcoming/pending",
    });
  });

  it("keeps a multi-day event upcoming until its last day has passed", () => {
    const [t] = mergeMyTickets([eventTicket({ eventStartDate: "2026-12-01T00:00:00.000Z", eventEndDate: "2026-12-02T00:00:00.000Z" })], [], today);
    expect(t.bucket).toBe("upcoming");
  });
});

describe("isForToday", () => {
  it("is true only for a valid or checked-in ticket whose dates include today", () => {
    expect(isForToday({ status: "active", date: "2026-12-01", lastDay: "2026-12-03" }, today)).toBe(true);
    expect(isForToday({ status: "active", date: "2026-12-02", lastDay: null }, today)).toBe(true);
    expect(isForToday({ status: "active", date: "2026-12-03", lastDay: "2026-12-04" }, today)).toBe(false);
    expect(isForToday({ status: "active", date: "2026-11-30", lastDay: "2026-12-01" }, today)).toBe(false);
    expect(isForToday({ status: "used", date: "2026-12-02", lastDay: "2026-12-02" }, today)).toBe(true);
    expect(isForToday({ status: "cancelled", date: "2026-12-02", lastDay: "2026-12-02" }, today)).toBe(false);
    expect(isForToday({ status: "active", date: null, lastDay: null }, today)).toBe(false);
  });
});

describe("ticketShowsQr", () => {
  it("keeps a checked-in ticket's code until its event is over", () => {
    const [running, over] = mergeMyTickets(
      [
        eventTicket({ id: "running", status: "USED", eventStartDate: "2026-12-01T00:00:00.000Z", eventEndDate: "2026-12-03T00:00:00.000Z" }),
        eventTicket({ id: "over", status: "USED", eventStartDate: "2026-11-01T00:00:00.000Z", eventEndDate: "2026-11-02T00:00:00.000Z" }),
      ],
      [],
      today,
    );
    expect(ticketShowsQr(running)).toBe(true);
    expect(ticketShowsQr(over)).toBe(false);
    expect(ticketShowsQr({ status: "active", bucket: "upcoming" })).toBe(true);
    expect(ticketShowsQr({ status: "refunded", bucket: "cancelled" })).toBe(false);
  });
});
