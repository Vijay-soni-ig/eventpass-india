/**
 * Facts the public legal pages need that only the business owner can supply.
 * Office address and Grievance Officer are NOT here: they come from
 * Super Admin > Settings (useSiteContact). Leave a value null and the pages
 * simply leave that line out; nothing is invented.
 */

/**
 * Date shown as "Last updated" on Terms, Privacy, Refund and Grievance pages. Bump on every change to their text;
 * also bump TERMS_VERSION (server/src/lib/consent.ts) only when people must accept the change again.
 */
export const LEGAL_LAST_UPDATED = "26 December 2026";

/** Registered business name (company, LLP or proprietorship) that operates ExhibitTix. Null until the owner supplies it. */
export const LEGAL_ENTITY_NAME: string | null = "ExhibitTix";

/** City whose courts handle disputes, e.g. "Ahmedabad". Null means "courts in India" without naming a city. */
export const DISPUTE_COURTS_CITY: string | null = "Ahmedabad";
