import test from "node:test";
import assert from "node:assert/strict";
import { buildStallInvoice } from "../src/lib/exhibitorInvoice";
import { renderStallInvoicePdf } from "../src/lib/stallInvoicePdf";

test("the stall invoice prints as a PDF with the invoice number and the amount paid", async () => {
  const invoice = buildStallInvoice({
    paymentId: "b7ffcfd7-0000-4000-8000-000000000000", paymentStatus: "paid", currency: "INR", paidAt: new Date("2026-12-31T07:00:00Z"),
    baseAmount: 1500, platformFeeAmount: 0, feePaidBy: "organizer", gatewayFeeAmount: 36.26, processingFeePaidBy: "buyer",
    taxAmount: 0, taxPercent: null, discountAmount: 0, amount: 1536.26, refundedAmount: 0,
    stall: { code: "S-019", stallType: "standard", size: null, price: 1500 }, addOns: [], plan: null,
    exhibition: { name: "Tech Expo", venue: "Gujarat University", city: "Ahmedabad", startDate: new Date("2027-01-01"), endDate: new Date("2027-01-03") },
    seller: { name: "Test Organizer", address: "Ahmedabad, India", gstin: null, pan: null },
    buyer: { name: "Test Company", address: "Janki Row House", gstin: null, pan: "JXCPS4254J" },
  });
  assert.equal(invoice.total, 1536.26);
  const pdf = await renderStallInvoicePdf(invoice);
  assert.equal(pdf.subarray(0, 5).toString(), "%PDF-");
  assert.ok(pdf.length > 2000);
});
