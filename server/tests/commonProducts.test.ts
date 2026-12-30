import { test } from "node:test";
import assert from "node:assert/strict";
import { commonProducts } from "../src/lib/commonProducts";

test("products named by two or more exhibitors, most common first, however they are typed", () => {
  assert.deepEqual(commonProducts(["Solar panels, LED lighting", "solar  panels; Pumps", "LED lighting\nSolar Panels", null, ""]), ["Solar panels", "LED lighting"]);
});

test("a product one exhibitor typed twice still counts once, and long text is not a product", () => {
  const story = "We make all kinds of machines for all kinds of factories in India";
  assert.deepEqual(commonProducts(["Pumps, pumps", story, story]), []);
});

test("no more than eight, in alphabetical order when they are as common", () => {
  const all = "J, Ab, Bb, Cb, Db, Eb, Fb, Gb, Hb, Ib";
  assert.deepEqual(commonProducts([all, all]), ["Ab", "Bb", "Cb", "Db", "Eb", "Fb", "Gb", "Hb"]);
});
