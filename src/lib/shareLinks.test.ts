import { describe, expect, it } from "vitest";
import { shareMessage, whatsappShareUrl } from "./shareLinks";

describe("share links", () => {
  it("names the event in the message when the title is known", () => {
    expect(shareMessage("visitor", "Agri Expo 2027")).toBe("Agri Expo 2027: details and tickets");
    expect(shareMessage("exhibitor", " ")).toBe("Book a stall as an exhibitor");
  });

  it("builds a WhatsApp link with the message and URL encoded", () => {
    const url = whatsappShareUrl("visitor", "https://exhibittix.com/event/abc?x=1&y=2", "Food & Wine Fest");
    expect(url.startsWith("https://wa.me/?text=")).toBe(true);
    expect(decodeURIComponent(url.slice("https://wa.me/?text=".length))).toBe("Food & Wine Fest: details and tickets\nhttps://exhibittix.com/event/abc?x=1&y=2");
  });
});
