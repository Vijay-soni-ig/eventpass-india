import { describe, expect, it } from "vitest";
import { cn } from "./utils";

describe("cn with the brand type scale", () => {
  it("keeps a custom font size when a text colour follows", () => {
    expect(cn("font-display text-page-title text-foreground")).toBe("font-display text-page-title text-foreground");
    expect(cn("text-subhead text-muted-foreground")).toBe("text-subhead text-muted-foreground");
  });
  it("still lets a later size override an earlier one", () => {
    expect(cn("text-page-title", "text-sm")).toBe("text-sm");
    expect(cn("text-sm", "text-page-title")).toBe("text-page-title");
  });
});
