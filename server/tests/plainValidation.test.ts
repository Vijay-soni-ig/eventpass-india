// Routes send the first validation message to the person as it is, so none may read like it was written for a programmer.
import { test } from "node:test";
import assert from "node:assert/strict";
import { z } from "zod";
import "../src/lib/plainValidation";
import { optionalPhone } from "../src/lib/phone";

const first = (schema: z.ZodType, value: unknown) => schema.safeParse(value).error?.issues[0].message;

test("a check without its own words gets plain ones that name the field", () => {
  assert.equal(first(z.object({ fullName: z.string().min(2) }), { fullName: "a" }), "Full name needs at least 2 characters");
  assert.equal(first(z.object({ fullName: z.string() }), {}), "Full name is missing");
  assert.equal(first(z.object({ note: z.string().max(3) }), { note: "abcd" }), "Note can have at most 3 characters");
  assert.equal(first(z.object({ price: z.number().min(1) }), { price: 0 }), "Price must be at least 1");
  assert.equal(first(z.object({ publicEmail: z.string().email().optional().or(z.literal("")) }), { publicEmail: "abc" }), "Enter a valid email address");
  assert.equal(first(z.object({ email: z.string().email() }), { email: "abc" }), "Enter a valid email address");
  assert.equal(first(z.object({ eventId: z.string().uuid() }), { eventId: "x" }), "This link is not valid. Go back and open it again");
});

test("a schema's own words still win", () => {
  assert.equal(first(z.string().min(2, "Type your name"), "a"), "Type your name");
});

test("an optional phone may be empty, but not two digits", () => {
  for (const ok of [undefined, "", "9876543210", "+91 98765 43210", "(079) 2658-1234"]) assert.equal(optionalPhone.safeParse(ok).success, true, String(ok));
  for (const bad of ["12", "call me"]) assert.equal(first(optionalPhone, bad), "Enter a valid phone number");
});
