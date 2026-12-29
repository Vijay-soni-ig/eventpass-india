import { test } from "node:test";
import assert from "node:assert/strict";
import { matchStall, suggestStalls } from "../src/lib/stallSuggestions";

const stall = (products: string | null, businessType: string | null = null) => ({ companyName: "X", products, businessType });

test("a product that holds every word matches, plural or not, and gives itself as the reason", () => {
  assert.deepEqual(matchStall(["packing machine"], stall("Labels, Packing Machines")), { score: 10, matched: "Packing Machines" });
  assert.equal(matchStall(["batteries"], stall("Lithium battery packs"))?.score, 10);
});

test("one distinctive word counts a little, a common word alone does not count", () => {
  assert.equal(matchStall(["solar panels"], stall("Solar water heaters"))?.score, 3);
  assert.equal(matchStall(["packing machines"], stall("Sewing machines")), null);
  assert.equal(matchStall(["led"], stall("Ledger books")), null, "part of a word is not a match");
});

test("the business type counts too, empty stalls never match, and Hindi and Gujarati words work", () => {
  assert.equal(matchStall(["textile"], stall(null, "Textiles"))?.matched, "Textiles");
  assert.equal(matchStall(["textile"], stall(null)), null);
  assert.equal(matchStall(["મશીન"], stall("મશીન, કાપડ"))?.matched, "મશીન");
});

test("best first, equal ones in the order given, up to the limit", () => {
  const list = [{ id: 1, ...stall("Solar lamps") }, { id: 2, ...stall("Solar panels, Inverters") }, { id: 3, ...stall("Toys") }, { id: 4, ...stall("Solar panels") }];
  assert.deepEqual(suggestStalls(["solar panels", "inverter"], list, 2).map((s) => s.id), [2, 4]);
});
