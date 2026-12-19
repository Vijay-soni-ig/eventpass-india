import { ApiError } from "@/lib/apiClient";

/** Shown wherever a business has not been named yet, instead of a made-up placeholder name. */
export const BUSINESS_NAME_NOT_SET = "Business name not set";

/** The business name, or a plain note that it has not been set yet. */
export function businessDisplayName(companyName: string | null | undefined): string {
  return companyName?.trim() || BUSINESS_NAME_NOT_SET;
}

/** True when the business still has no real name, so it must be named before it applies anywhere. */
export function needsBusinessName(companyName: string | null | undefined): boolean {
  return !companyName?.trim();
}

/** Same rule as the sign-up form. Returns the message to show, or null when the name is fine. */
export function businessNameError(value: string): string | null {
  const name = value.trim();
  if (!name) return "Enter your business name.";
  if (name.length < 2) return "Business name must be at least 2 characters.";
  if (name.length > 160) return "Business name must be 160 characters or fewer.";
  return null;
}

/** The server refused an application because the business has no name yet. */
export function isBusinessNameRequiredError(error: unknown): boolean {
  return error instanceof ApiError && error.body?.code === "BUSINESS_NAME_REQUIRED";
}
