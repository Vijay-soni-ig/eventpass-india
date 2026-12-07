import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import {
  linkedExhibitionCheckoutFlagEnabled,
  linkedExhibitionCheckoutFlagsEnabled,
  linkedExhibitionReservationsFlagEnabled,
} from "../src/lib/linkedExhibitionCheckout";

const RESERVATIONS = "LINKED_EXHIBITION_EVENT_RESERVATIONS_ENABLED";
const CHECKOUT = "LINKED_EXHIBITION_EVENT_CHECKOUT_ENABLED";
const previous = { reservations: process.env[RESERVATIONS], checkout: process.env[CHECKOUT] };

afterEach(() => {
  if (previous.reservations === undefined) delete process.env[RESERVATIONS]; else process.env[RESERVATIONS] = previous.reservations;
  if (previous.checkout === undefined) delete process.env[CHECKOUT]; else process.env[CHECKOUT] = previous.checkout;
});

test("Event checkout is the only ticket checkout: both flags are on when unset", () => {
  delete process.env[RESERVATIONS];
  delete process.env[CHECKOUT];
  assert.equal(linkedExhibitionReservationsFlagEnabled(), true);
  assert.equal(linkedExhibitionCheckoutFlagEnabled(), true);
  assert.equal(linkedExhibitionCheckoutFlagsEnabled(), true);
});

test("only the exact value \"false\" switches a flag off, for an emergency rollback", () => {
  process.env[RESERVATIONS] = "false";
  process.env[CHECKOUT] = "true";
  assert.equal(linkedExhibitionCheckoutFlagsEnabled(), false);
  process.env[RESERVATIONS] = "true";
  process.env[CHECKOUT] = " FALSE ";
  assert.equal(linkedExhibitionCheckoutFlagsEnabled(), false);
  process.env[CHECKOUT] = "";
  assert.equal(linkedExhibitionCheckoutFlagsEnabled(), true);
});
