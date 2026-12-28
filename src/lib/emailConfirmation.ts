export const CONFIRM_EMAIL_EVENT = "exhibittix:confirm-email";

/** Brings the "Confirm your email" bar at the top back, also when it was dismissed, and sends the code. */
export function startEmailConfirmation(): void {
  window.dispatchEvent(new Event(CONFIRM_EMAIL_EVENT));
}
