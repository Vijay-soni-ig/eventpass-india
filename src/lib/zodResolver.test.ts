import { describe, expect, it } from "vitest";
import { z } from "zod";
import { zodResolver } from "@hookform/resolvers/zod";

// The sign-up, forgot-password and reset-password forms validate with
// zodResolver. With zod 4 and @hookform/resolvers 3 the resolver threw the
// ZodError instead of returning field errors, so invalid forms did nothing
// and showed no message. This guards the zod/resolver pairing.
describe("zodResolver with the installed zod", () => {
  it("returns field errors instead of throwing", async () => {
    const schema = z.object({ companyName: z.string().min(2, "Enter your business name") });
    const resolver = zodResolver(schema);
    const result = await resolver({ companyName: "" }, undefined, { fields: {}, shouldUseNativeValidation: false });
    expect(result.values).toEqual({});
    expect((result.errors as Record<string, { message?: string }>).companyName?.message).toBe("Enter your business name");
  });
});
