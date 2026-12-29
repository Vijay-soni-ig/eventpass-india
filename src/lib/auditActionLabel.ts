const KNOWN: Record<string, string> = {
  "auth.login": "Signed in",
  "auth.logout": "Signed out",
  "auth.signup": "Created an account",
};

/** "platform.organizer_suspended" reads as "Organizer suspended". The stored code stays under Details. */
export function auditActionLabel(action: string): string {
  if (KNOWN[action]) return KNOWN[action];
  const words = action.replace(/^platform\./, "").replace(/([a-z])([A-Z])/g, "$1 $2").replace(/[._-]+/g, " ").trim().toLowerCase();
  // "event.event_published" would otherwise say the same word twice.
  const text = words.replace(/\b(\w+) \1\b/g, "$1");
  return text ? text[0].toUpperCase() + text.slice(1) : action;
}
