import { describe, expect, it } from "vitest";
import { zodResolver } from "@hookform/resolvers/zod";
import { forgotPasswordSchema, loginSchema, resetPasswordSchema, signupSchema } from "./accountSchemas";

// The account forms validate with zodResolver. With zod 4 and @hookform/resolvers 3 the resolver threw the ZodError
// instead of returning field errors, so invalid forms did nothing and showed no message. This guards that pairing too.
type Schema = Parameters<typeof zodResolver>[0];
async function check(schema: unknown, values: object) {
  const result = await zodResolver(schema as Schema)(values as never, undefined, { fields: {}, shouldUseNativeValidation: false });
  const errors = Object.fromEntries(Object.entries(result.errors as Record<string, { message?: string }>).map(([field, error]) => [field, error.message]));
  return { values: result.values, errors };
}

const PASSWORD = "Passw0rd!Passw0rd!";
const visitor = { fullName: " Asha Rao ", email: " asha@example.com ", password: PASSWORD, confirmPassword: PASSWORD, userType: "visitor", companyName: "", phone: "", acceptedTerms: true };

describe("account forms", () => {
  it("sign in: an email address and a password, spaces around the address don't matter", async () => {
    expect(await check(loginSchema, { email: " asha@example.com ", password: "x" })).toEqual({ values: { email: "asha@example.com", password: "x" }, errors: {} });
    expect((await check(loginSchema, { email: "asha@", password: "" })).errors).toEqual({ email: "Please enter a valid email address", password: "Password is required" });
    expect((await check(loginSchema, { email: "a@b.co", password: "x".repeat(129) })).errors).toEqual({ password: "Password must be at most 128 characters" });
  });

  it("forgot and new password", async () => {
    expect((await check(forgotPasswordSchema, { email: "nobody" })).errors).toEqual({ email: "Please enter a valid email address" });
    expect((await check(resetPasswordSchema, { password: PASSWORD, confirmPassword: "other" })).errors).toEqual({ confirmPassword: "Passwords don't match" });
    expect((await check(resetPasswordSchema, { password: "short", confirmPassword: "short" })).errors.password).toBeTruthy();
    expect((await check(resetPasswordSchema, { password: PASSWORD, confirmPassword: PASSWORD })).errors).toEqual({});
  });

  it("sign up: every rule has its own words, and only exhibitors need a business", async () => {
    expect(await check(signupSchema, visitor)).toMatchObject({ values: { fullName: "Asha Rao", email: "asha@example.com" }, errors: {} });
    expect((await check(signupSchema, { ...visitor, fullName: "x".repeat(101), acceptedTerms: false })).errors).toEqual({
      fullName: "Name must be at most 100 characters", acceptedTerms: "You must accept the Terms of Service and Privacy Policy",
    });
    expect((await check(signupSchema, { ...visitor, userType: "exhibitor" })).errors).toEqual({ companyName: "Enter your business name", phone: "Enter a valid phone number (at least 10 digits)" });
    expect((await check(signupSchema, { ...visitor, userType: "exhibitor", companyName: "Acme", phone: "+91 98765 43210" })).errors).toEqual({});
    expect((await check(signupSchema, { ...visitor, phone: "call me" })).errors).toEqual({ phone: "Phone number contains invalid characters" });
  });
});
