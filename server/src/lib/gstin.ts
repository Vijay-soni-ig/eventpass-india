// GSTIN offline validation. This verifies *structure*, not that the registration
// is active — live verification needs the GSTN/GSP API (external credentials).
//
// Layout (15 chars): 2 state code · 10 PAN · 1 entity number · "Z" · 1 check char.
const CHARSET = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ";
export const GSTIN_PATTERN = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/;

/** Expected 15th character for the first 14 characters of a GSTIN (mod-36 weighted checksum). */
export function gstinCheckChar(first14: string): string {
  let sum = 0;
  for (let i = 0; i < 14; i++) {
    const value = CHARSET.indexOf(first14[i]);
    if (value < 0) return "?";
    const product = value * (i % 2 === 0 ? 1 : 2);
    sum += Math.floor(product / 36) + (product % 36);
  }
  return CHARSET[(36 - (sum % 36)) % 36];
}

/** True when the GSTIN has a valid format AND a correct check character. */
export function isValidGstin(value: string): boolean {
  const gstin = value.trim().toUpperCase();
  return GSTIN_PATTERN.test(gstin) && gstinCheckChar(gstin.slice(0, 14)) === gstin[14];
}

/** The PAN embedded in a GSTIN (characters 3–12). */
export function panFromGstin(value: string): string {
  return value.trim().toUpperCase().slice(2, 12);
}
