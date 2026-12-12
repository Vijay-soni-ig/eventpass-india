import { describe, expect, it } from "vitest";
import type { ExhibitorDocument } from "@/hooks/exhibitor/useDocuments";
import { canArchiveDocument, kycSubmitBlocker } from "./exhibitorDocuments";

const doc = (category: ExhibitorDocument["category"], reviewStatus: ExhibitorDocument["reviewStatus"], archivedAt: string | null = null) =>
  ({ id: `${category}-${reviewStatus}`, category, reviewStatus, archivedAt }) as ExhibitorDocument;

const numbers = { pan: "ABCDE1234F", registrationNumber: "U74999DL2020PTC123456" };

describe("kycSubmitBlocker", () => {
  it("asks for the missing required documents, naming them", () => {
    expect(kycSubmitBlocker([], "pending")).toMatch(/PAN card and business registration/);
    expect(kycSubmitBlocker([doc("pan_card", "not_submitted")], "pending")).toBe("Upload your business registration certificate before submitting. A GST certificate is optional.");
    expect(kycSubmitBlocker([doc("pan_card", "not_submitted"), doc("business_registration", "not_submitted", "2026-01-01")], "pending")).toMatch(/business registration/);
  });
  it("allows submitting once PAN and registration are uploaded (GST optional)", () => {
    expect(kycSubmitBlocker([doc("pan_card", "not_submitted"), doc("business_registration", "not_submitted")], "pending", numbers)).toBeNull();
    expect(kycSubmitBlocker([doc("pan_card", "not_submitted"), doc("business_registration", "not_submitted"), doc("general", "not_required")], "resubmission_required", numbers)).toBeNull();
  });
  it("asks for the PAN and registration number the documents are checked against", () => {
    const both = [doc("pan_card", "not_submitted"), doc("business_registration", "not_submitted")];
    expect(kycSubmitBlocker(both, "pending")).toBe("Add your PAN and business registration number on the KYC verification page before submitting.");
    expect(kycSubmitBlocker(both, "pending", { pan: "ABCDE1234F" })).toMatch(/your business registration number on/);
  });
  it("blocks while under review, with rejected files left, or when nothing new was uploaded", () => {
    const both = [doc("pan_card", "pending_review"), doc("business_registration", "pending_review")];
    expect(kycSubmitBlocker(both, "submitted")).toMatch(/under review/);
    expect(kycSubmitBlocker([doc("pan_card", "rejected"), doc("business_registration", "not_submitted")], "resubmission_required", numbers)).toMatch(/Archive rejected/);
    expect(kycSubmitBlocker([doc("pan_card", "approved"), doc("business_registration", "approved")], "verified", numbers)).toMatch(/approved/);
  });
});

describe("canArchiveDocument", () => {
  it("keeps submitted and approved KYC documents, allows the rest", () => {
    expect(canArchiveDocument(doc("pan_card", "pending_review"))).toBe(false);
    expect(canArchiveDocument(doc("pan_card", "approved"))).toBe(false);
    expect(canArchiveDocument(doc("pan_card", "rejected"))).toBe(true);
    expect(canArchiveDocument(doc("pan_card", "not_submitted"))).toBe(true);
    expect(canArchiveDocument(doc("general", "not_required"))).toBe(true);
  });
});
