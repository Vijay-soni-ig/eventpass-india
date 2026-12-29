import { describe, expect, it } from "vitest";
import { dateInputPlaceholder, formatDateInputValue } from "./dateInputText";

describe("date box text", () => {
  it("writes the day, month and year out", () => {
    expect(formatDateInputValue("date", "2027-03-08")).toBe("8 Mar 2027");
    expect(formatDateInputValue("date", "2026-12-31")).toBe("31 Dec 2026");
  });
  it("writes times on a 12-hour clock, midnight and noon included", () => {
    expect(formatDateInputValue("time", "00:05")).toBe("12:05 am");
    expect(formatDateInputValue("time", "12:00")).toBe("12:00 pm");
    expect(formatDateInputValue("time", "17:30:00")).toBe("5:30 pm");
  });
  it("puts date and time together", () => {
    expect(formatDateInputValue("datetime-local", "2027-03-08T09:15")).toBe("8 Mar 2027, 9:15 am");
  });
  it("shows text it does not understand as it is", () => {
    expect(formatDateInputValue("date", "soon")).toBe("soon");
    expect(formatDateInputValue("date", "2027-13-01")).toBe("2027-13-01");
  });
  it("says what to choose when empty", () => {
    expect(dateInputPlaceholder("time")).toBe("Choose a time");
    expect(dateInputPlaceholder(undefined)).toBe("Choose a date");
  });
});
