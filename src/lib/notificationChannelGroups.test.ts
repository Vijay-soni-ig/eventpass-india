import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { channelPreferenceGroups, whatsAppNumber } from "./notificationChannelGroups";
import { notificationIcon, notificationLabel } from "@/components/notifications/notificationDisplay";
import type { NotificationCatalogItem } from "@/hooks/useNotifications";

const item = (eventType: string, audience: NotificationCatalogItem["audience"], main = false): NotificationCatalogItem => ({ eventType, audience, main, label: eventType, description: "", channels: ["IN_APP"] });

describe("alert settings", () => {
  it("shows the few that matter and folds the rest; a group without any shows everything", () => {
    const groups = channelPreferenceGroups([item("a", "attendee"), item("b", "organizer"), item("c", "organizer", true)], "organizer");
    expect(groups.map((g) => [g.audience, g.items.map((i) => i.eventType), g.more.map((i) => i.eventType)])).toEqual([["organizer", ["c"], ["b"]], ["attendee", ["a"], []]]);
  });

  it("reads Indian and international numbers, and refuses anything else", () => {
    for (const text of ["98765 43210", "+91 98765-43210", "098765 43210", "919876543210", "0091 9876543210"]) expect(whatsAppNumber(text)).toBe("+919876543210");
    expect(whatsAppNumber("+44 7911 123456")).toBe("+447911123456");
    for (const text of ["", "12345", "1234567890", "abc", "+0123456789"]) expect(whatsAppNumber(text)).toBeNull();
  });
});

describe("notification list", () => {
  it("has a name and a picture for every type the server can save, and copes with one it does not know", () => {
    const schema = readFileSync("server/prisma/schema.prisma", "utf8");
    const types = schema.match(/enum NotificationType \{([\s\S]*?)\n\}/)![1].split("\n").map((line) => line.trim()).filter((line) => /^[A-Z_]+$/.test(line));
    expect(types.length).toBeGreaterThan(50);
    expect(types.filter((type) => notificationLabel(type) === "Update")).toEqual([]);
    expect(notificationIcon("SOMETHING_NEW")).toBeTruthy();
  });
});
