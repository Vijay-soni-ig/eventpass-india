import assert from "node:assert/strict";
import { test } from "node:test";
import { escapeCsvCell } from "../src/lib/csv";

test("CSV cells quote values and escape embedded quotes", () => {
  assert.equal(escapeCsvCell('Visitor "One"'), '"Visitor ""One"""');
});

test("CSV cells neutralize spreadsheet formula prefixes", () => {
  const formulaValues = [
    "=1+1",
    "+SUM(A1:A2)",
    "-2+3",
    "@SUM(A1)",
    '  =HYPERLINK("https://attacker.example")',
    "\t=1+1",
  ];
  for (const value of formulaValues) {
    assert.equal(escapeCsvCell(value).startsWith(String.fromCharCode(34, 39)), true, value);
  }
});

test("CSV cells preserve ordinary values and empty values", () => {
  assert.equal(escapeCsvCell("Vijay Soni"), '"Vijay Soni"');
  assert.equal(escapeCsvCell("visitor@example.com"), '"visitor@example.com"');
  assert.equal(escapeCsvCell(null), '""');
});

test("a plain negative number stays a number, so a money column adds up in a spreadsheet", () => {
  assert.equal(escapeCsvCell("-23.60"), '"-23.60"');
  assert.equal(escapeCsvCell(-1000), '"-1000"');
  assert.equal(escapeCsvCell("-2+3"), `"'-2+3"`);
});
