/** Field definitions for the Venues screen. Every list here mirrors an enum or limit in server/src/routes/venue*.ts. */

export type FieldKind = "text" | "textarea" | "number" | "select" | "checkbox" | "datetime";
export interface Option { value: string; label: string }
export interface Field {
  key: string;
  label: string;
  kind: FieldKind;
  options?: Option[];
  required?: boolean;
  min?: number;
  max?: number;
  /** An empty value on edit is sent as null (the server clears it); otherwise an empty value is left out. */
  clearable?: boolean;
  /** Only shown while editing (for example a status that is always "scheduled" on create). */
  editOnly?: boolean;
  full?: boolean;
  placeholder?: string;
  defaultValue?: string | boolean;
}
export type Values = Record<string, string | boolean>;

const opts = (list: string[]): Option[] => list.map((value) => ({ value, label: value.charAt(0).toUpperCase() + value.slice(1).replace(/_/g, " ") }));

export const zoneTypes = opts(["public_area", "exhibition_area", "registration", "lobby", "meeting", "food_beverage", "service", "restricted", "other"]);
export const spaceTypes = opts(["room", "meeting_room", "conference_room", "auditorium", "hall", "office", "storage", "service_room", "other"]);
const entranceTypes = opts(["main", "secondary", "emergency", "service", "staff", "other"]);
const facilityTypes = opts(["restroom", "accessible_restroom", "first_aid", "medical_room", "information_desk", "cloakroom", "food_beverage", "atm", "wifi", "charging_station", "prayer_room", "security", "lost_found", "baby_care", "drinking_water", "elevator", "escalator", "other"]);
const parkingTypes = opts(["surface", "covered", "basement", "multilevel", "valet", "other"]);
const seatingTypes = opts(["fixed", "movable", "bleacher", "auditorium", "classroom", "theater", "banquet", "cabaret", "other"]);
const availabilityTypes = opts(["closed", "reserved", "unavailable", "other"]);
const maintenanceTypes = opts(["inspection", "cleaning", "repair", "upgrade", "safety", "other"]);
const maintenanceStatuses = opts(["scheduled", "in_progress", "completed", "cancelled"]);

const code: Field = { key: "code", label: "Code", kind: "text", clearable: true, placeholder: "Optional short code" };
const num = (key: string, label: string, extra: Partial<Field> = {}): Field => ({ key, label, kind: "number", min: 0, ...extra });

export const buildingFields: Field[] = [
  { key: "name", label: "Building name", kind: "text", required: true },
  { ...code, clearable: false },
  { key: "description", label: "Description", kind: "textarea", full: true },
];
export const floorFields: Field[] = [
  { key: "name", label: "Floor name", kind: "text", required: true, placeholder: "e.g. Ground floor" },
  num("level", "Level", { required: true, min: -100, max: 1000, placeholder: "0 = ground, -1 = basement" }),
  { ...code, clearable: false },
];
export const zoneFields: Field[] = [
  { key: "name", label: "Zone name", kind: "text", required: true },
  { key: "type", label: "Zone type", kind: "select", options: zoneTypes, defaultValue: "other" },
  { ...code, clearable: false },
];
export const spaceFields: Field[] = [
  { key: "name", label: "Space name", kind: "text", required: true },
  { key: "type", label: "Space type", kind: "select", options: spaceTypes, defaultValue: "room" },
  { ...code, clearable: false },
];
export const capacityFields: Field[] = [
  { key: "name", label: "Rule name", kind: "text", required: true, placeholder: "e.g. Theatre layout" },
  num("maxOccupancy", "Maximum occupancy", { required: true, min: 1 }),
  num("seatedCapacity", "Seated", { clearable: true }),
  num("standingCapacity", "Standing", { clearable: true }),
  num("wheelchairCapacity", "Wheelchair spaces", { clearable: true }),
];

export interface FlatConfig {
  title: string;
  singular: string;
  /** API paths: list/create for a venue, and the base for one item (PATCH, DELETE, POST …/restore). */
  collection: (venueId: string) => string;
  item: (id: string) => string;
  listKey: string;
  fields: Field[];
  empty: string;
}

export const flatSections: Record<"entrances" | "parking" | "seating" | "facilities" | "availability" | "maintenance", FlatConfig> = {
  entrances: {
    title: "Entrances", singular: "entrance", listKey: "entrances", empty: "No entrances yet.",
    collection: (v) => `/api/venue-entrances/venues/${v}/entrances`, item: (id) => `/api/venue-entrances/entrances/${id}`,
    fields: [
      { key: "name", label: "Entrance name", kind: "text", required: true, placeholder: "e.g. Gate 1" },
      { key: "type", label: "Type", kind: "select", options: entranceTypes, defaultValue: "main" },
      code,
      { key: "isPublic", label: "Open to the public", kind: "checkbox", defaultValue: true },
      { key: "isAccessible", label: "Wheelchair accessible", kind: "checkbox", defaultValue: false },
      { key: "isEmergencyExit", label: "Emergency exit", kind: "checkbox", defaultValue: false },
    ],
  },
  parking: {
    title: "Parking", singular: "parking area", listKey: "parkingAreas", empty: "No parking areas yet.",
    collection: (v) => `/api/venue-parking/venues/${v}/parking`, item: (id) => `/api/venue-parking/parking/${id}`,
    fields: [
      { key: "name", label: "Parking area name", kind: "text", required: true },
      { key: "type", label: "Type", kind: "select", options: parkingTypes, defaultValue: "surface" },
      code,
      num("totalSpaces", "Total spaces", { required: true, min: 1 }),
      num("accessibleSpaces", "Accessible spaces", { defaultValue: "0" }),
      num("evChargingSpaces", "EV charging spaces", { defaultValue: "0" }),
    ],
  },
  seating: {
    title: "Seating", singular: "seating area", listKey: "seatingAreas", empty: "No seating areas yet.",
    collection: (v) => `/api/venue-seating/venues/${v}/seating`, item: (id) => `/api/venue-seating/seating/${id}`,
    fields: [
      { key: "name", label: "Seating area name", kind: "text", required: true },
      { key: "type", label: "Layout", kind: "select", options: seatingTypes, defaultValue: "fixed" },
      code,
      num("capacity", "Capacity (seats)", { required: true, min: 1 }),
      num("accessibleSeats", "Accessible seats", { defaultValue: "0" }),
      num("rowCount", "Rows", { min: 1, clearable: true }),
      num("seatsPerRow", "Seats per row", { min: 1, clearable: true }),
    ],
  },
  facilities: {
    title: "Facilities", singular: "facility", listKey: "facilities", empty: "No facilities yet.",
    collection: (v) => `/api/venue-facilities/venues/${v}/facilities`, item: (id) => `/api/venue-facilities/facilities/${id}`,
    fields: [
      { key: "name", label: "Facility name", kind: "text", required: true },
      { key: "type", label: "Type", kind: "select", options: facilityTypes, defaultValue: "other" },
      code,
      num("quantity", "Quantity", { required: true, min: 1, defaultValue: "1" }),
      { key: "isPublic", label: "Open to the public", kind: "checkbox", defaultValue: true },
      { key: "isAccessible", label: "Wheelchair accessible", kind: "checkbox", defaultValue: false },
    ],
  },
  availability: {
    title: "Availability", singular: "availability block", listKey: "blocks", empty: "No availability blocks.",
    collection: (v) => `/api/venue-availability-maintenance/availability/venues/${v}`, item: (id) => `/api/venue-availability-maintenance/availability/${id}`,
    fields: [
      { key: "name", label: "Reason", kind: "text", required: true, placeholder: "e.g. Closed for a private function" },
      { key: "type", label: "Type", kind: "select", options: availabilityTypes, defaultValue: "closed" },
      { key: "startsAt", label: "From", kind: "datetime", required: true },
      { key: "endsAt", label: "Until", kind: "datetime", required: true },
    ],
  },
  maintenance: {
    title: "Maintenance", singular: "maintenance job", listKey: "blocks", empty: "No maintenance scheduled.",
    collection: (v) => `/api/venue-availability-maintenance/maintenance/venues/${v}`, item: (id) => `/api/venue-availability-maintenance/maintenance/${id}`,
    fields: [
      { key: "title", label: "Title", kind: "text", required: true },
      { key: "type", label: "Type", kind: "select", options: maintenanceTypes, defaultValue: "inspection" },
      { key: "status", label: "Status", kind: "select", options: maintenanceStatuses, defaultValue: "scheduled", editOnly: true },
      { key: "startsAt", label: "From", kind: "datetime", required: true },
      { key: "endsAt", label: "Until", kind: "datetime", required: true },
    ],
  },
};

const pad = (n: number) => String(n).padStart(2, "0");
/** An ISO timestamp as the "YYYY-MM-DDTHH:mm" a datetime-local input wants, in the browser's time zone. */
export function toLocalInput(iso: string): string {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? "" : `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function initialValues(fields: Field[], row?: Record<string, unknown>): Values {
  const values: Values = {};
  for (const f of fields) {
    const current = row?.[f.key];
    if (f.kind === "checkbox") values[f.key] = row ? Boolean(current) : Boolean(f.defaultValue);
    else if (f.kind === "datetime") values[f.key] = typeof current === "string" ? toLocalInput(current) : "";
    else if (current !== undefined && current !== null) values[f.key] = String(current);
    else values[f.key] = typeof f.defaultValue === "string" ? f.defaultValue : "";
  }
  return values;
}

/** First problem found, worded for the person filling the form; null when it is fine to send. */
export function validateValues(fields: Field[], values: Values, editing: boolean): string | null {
  for (const f of fields) {
    if (f.editOnly && !editing) continue;
    const raw = values[f.key];
    const text = typeof raw === "string" ? raw.trim() : "";
    if (f.required && !text) return `${f.label} is required`;
    if (f.kind === "number" && text) {
      const n = Number(text);
      if (!Number.isInteger(n)) return `${f.label} must be a whole number`;
      if (f.min !== undefined && n < f.min) return `${f.label} must be at least ${f.min}`;
      if (f.max !== undefined && n > f.max) return `${f.label} must be at most ${f.max}`;
    }
  }
  const start = values.startsAt, end = values.endsAt;
  if (typeof start === "string" && typeof end === "string" && start && end && new Date(end) <= new Date(start)) return "The end time must be after the start time";
  const total = Number(values.totalSpaces);
  if (values.totalSpaces !== undefined && (Number(values.accessibleSpaces) > total || Number(values.evChargingSpaces) > total)) return "Accessible and EV spaces cannot exceed the total spaces";
  const seats = Number(values.capacity);
  if (values.capacity !== undefined && Number(values.accessibleSeats) > seats) return "Accessible seats cannot exceed the seating capacity";
  if (values.capacity !== undefined && values.rowCount && values.seatsPerRow && Number(values.rowCount) * Number(values.seatsPerRow) > seats) return "Rows times seats per row cannot exceed the capacity";
  if (values.maxOccupancy !== undefined) {
    const max = Number(values.maxOccupancy), seated = Number(values.seatedCapacity || 0), standing = Number(values.standingCapacity || 0);
    if (seated + standing > max) return "Seated and standing capacity cannot exceed the maximum occupancy";
    if (Number(values.wheelchairCapacity || 0) > seated) return "Wheelchair spaces cannot exceed the seated capacity";
  }
  return null;
}

export function toPayload(fields: Field[], values: Values, editing: boolean): Record<string, unknown> {
  const body: Record<string, unknown> = {};
  for (const f of fields) {
    if (f.editOnly && !editing) continue;
    const raw = values[f.key];
    if (f.kind === "checkbox") { body[f.key] = Boolean(raw); continue; }
    const text = typeof raw === "string" ? raw.trim() : "";
    if (!text) { if (editing && f.clearable) body[f.key] = null; continue; }
    if (f.kind === "number") body[f.key] = Number(text);
    else if (f.kind === "datetime") body[f.key] = new Date(text).toISOString();
    else body[f.key] = text;
  }
  return body;
}
