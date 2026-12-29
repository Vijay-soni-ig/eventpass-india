import { describe, expect, it } from "vitest";
import { applyDraft, notesAfterRemoving, type Detail, type DraftForm, type ExpoDraft } from "./brochure";

const found = <T,>(value: T): Detail<T> => ({ value, status: "found", from: String(value), why: null });
const none = { value: null, status: "missing" as const, from: null, why: null };
const form: DraftForm = {
  name: "", category: "", description: "", venue: "", city: "Surat", startDate: "", endDate: "",
  tickets: [{ name: "General Entry", price: "", quantity: "", tax: "0" }],
  stallTypes: [{ name: "standard", size: "4x4m", price: "", quantity: "" }], halls: [], faqs: [],
};
const draft: ExpoDraft = {
  name: found("Textile Expo"), category: none, description: none, venue: none, city: none,
  startDate: { value: "2027-02-10", status: "check", from: "10 February", why: "Your brochure does not say the year." }, endDate: none,
  tickets: [], halls: ["Hall A"],
  stalls: [{ type: none, hall: null, size: found("3x3m"), price: found(0), quantity: none }],
  faqs: [{ question: "Parking?", answer: "Yes", check: true }],
};

describe("applyDraft", () => {
  const result = applyDraft(form, draft);
  it("fills what was found and keeps what was already there", () => {
    expect(result.form.name).toBe("Textile Expo");
    expect(result.form.city).toBe("Surat");
    expect(result.form.tickets).toEqual(form.tickets);
    expect(result.form.stallTypes).toEqual([{ name: "standard", size: "3x3m", price: "0", quantity: "" }]);
    expect(result.form.halls).toEqual(["Hall A"]);
  });
  it("marks every unsure or missing detail, and none that is already filled in", () => {
    expect(result.notes.map((n) => [n.key, n.status])).toEqual([
      ["exhibition-category", "missing"], ["exhibition-venue", "missing"], ["exhibition-start-date", "check"], ["exhibition-end-date", "missing"],
      ["stall-type-0", "missing"], ["stall-quantity-0", "missing"], ["faq-answer-0", "check"],
    ]);
  });
});

it("notes follow their row when one above it is taken out", () => {
  const notes = applyDraft(form, { ...draft, faqs: [draft.faqs[0], draft.faqs[0], draft.faqs[0]] }).notes;
  expect(notesAfterRemoving(notes, "faq", 1).filter((n) => n.key.startsWith("faq")).map((n) => n.key)).toEqual(["faq-answer-0", "faq-answer-1"]);
});
