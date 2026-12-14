import { describe, expect, it } from "vitest";
import { emptyVenueForm, validateVenueForm, venuePayload } from "@/components/venue/VenueForm";
import { flatSections, initialValues, toPayload, validateValues } from "./venueFields";

describe("venue fields", () => {
  it("new facilities and entrances are not marked accessible unless the organizer says so", () => {
    for (const key of ["facilities", "entrances"] as const) {
      const values = initialValues(flatSections[key].fields);
      expect(values.isAccessible).toBe(false);
      expect(values.isPublic).toBe(true);
    }
  });

  it("sends exactly what was chosen for parking, including the type and EV spaces", () => {
    const fields = flatSections.parking.fields;
    const values = { ...initialValues(fields), name: "North lot", type: "multilevel", totalSpaces: "200", evChargingSpaces: "12" };
    expect(validateValues(fields, values, false)).toBeNull();
    expect(toPayload(fields, values, false)).toMatchObject({ name: "North lot", type: "multilevel", totalSpaces: 200, evChargingSpaces: 12, accessibleSpaces: 0 });
  });

  it("rejects counts the server would reject", () => {
    const fields = flatSections.parking.fields;
    expect(validateValues(fields, { ...initialValues(fields), name: "Lot", totalSpaces: "10", accessibleSpaces: "11" }, false)).toMatch(/cannot exceed/);
    const seating = flatSections.seating.fields;
    expect(validateValues(seating, { ...initialValues(seating), name: "Hall", capacity: "100", rowCount: "20", seatsPerRow: "10" }, false)).toMatch(/Rows times/);
    expect(validateValues(flatSections.availability.fields, { ...initialValues(flatSections.availability.fields), name: "Closed", startsAt: "2026-12-02T10:00", endsAt: "2026-12-02T09:00" }, false)).toMatch(/end time/);
  });

  it("an emptied optional field is sent as null on edit so the server clears it", () => {
    const fields = flatSections.seating.fields;
    const values = { ...initialValues(fields), name: "Hall", capacity: "50", rowCount: "" };
    expect(toPayload(fields, values, true).rowCount).toBeNull();
    expect(toPayload(fields, values, false)).not.toHaveProperty("rowCount");
  });
});

describe("venue form", () => {
  const filled = { ...emptyVenueForm(), name: "Hall", address: "1 Main Road", city: "Pune", state: "Maharashtra", postalCode: "411001" };

  it("clears the postal code, code and description on edit when they are emptied", () => {
    const payload = venuePayload({ ...filled, postalCode: "", code: "", description: "" }, true);
    expect(payload).toMatchObject({ postalCode: null, code: null, description: null, latitude: null, longitude: null });
  });

  it("leaves empty optional fields out when creating", () => {
    const payload = venuePayload({ ...filled, postalCode: "" }, false);
    expect(payload.postalCode).toBeUndefined();
    expect(payload).not.toHaveProperty("organizerId");
  });

  it("sends the organization only when the user has to choose between several", () => {
    const form = { ...filled, organizerId: "seed-organizer-1" };
    expect(venuePayload(form, false, false)).not.toHaveProperty("organizerId");
    expect(venuePayload(form, false, true)).toMatchObject({ organizerId: "seed-organizer-1" });
  });

  it("validates like the server", () => {
    expect(validateVenueForm(filled)).toEqual({});
    expect(validateVenueForm({ ...filled, postalCode: "!!" }).postalCode).toBeTruthy();
    expect(validateVenueForm({ ...filled, latitude: "12" }).pin).toBeTruthy();
  });
});
