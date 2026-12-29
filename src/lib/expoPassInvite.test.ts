import { beforeEach, describe, expect, it, vi } from "vitest";
import { inviteFromLocation, inviteLink, rememberInvite, takeInvite } from "./expoPassInvite";

const EVENT = "0f0e0d0c-1111-4222-8333-444455556666";

describe("expo pass invite", () => {
  beforeEach(() => {
    const store = new Map<string, string>();
    vi.stubGlobal("localStorage", { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => store.set(k, v), removeItem: (k: string) => store.delete(k) });
  });

  it("reads the link it makes, and nothing else", () => {
    const url = new URL(inviteLink("https://x.test", EVENT, "abcd-_12"));
    expect(inviteFromLocation(url.pathname, url.search)).toEqual({ eventId: EVENT, code: "abcd-_12" });
    expect(inviteFromLocation(`/event/${EVENT}`, "?pass=<script>")).toBeNull();
    expect(inviteFromLocation(`/event/${EVENT}`, "")).toBeNull();
    expect(inviteFromLocation("/events", "?pass=abcd-_12")).toBeNull();
  });

  it("keeps the invite for its own event, once, for two weeks", () => {
    rememberInvite(`/event/${EVENT}`, "?pass=abcd1234", 0);
    expect(takeInvite("another", 1)).toBeNull();
    expect(takeInvite(EVENT, 1)).toBe("abcd1234");
    expect(takeInvite(EVENT, 2)).toBeNull();
    rememberInvite(`/event/${EVENT}`, "?pass=abcd1234", 0);
    expect(takeInvite(EVENT, 15 * 86_400_000)).toBeNull();
  });
});
