const KNOWN: Record<string, string> = {
  "auth.login": "Logged in",
  "auth.logout": "Logged out",
  "auth.signup": "Created an account",
  "auth.login_failed": "Wrong password",
  "auth.google_signup": "Created an account with Google",
  "auth.google_link": "Logged in with Google for the first time",
  "auth.email_code_login": "Logged in with an email code",
  "auth.email_code_signup": "Created an account with an email code",
  "platform.user_password_link_sent": "Password link emailed",
};

/** "platform.organizer_suspended" reads as "Organizer suspended". The stored code stays under Details. */
export function auditActionLabel(action: string): string {
  if (KNOWN[action]) return KNOWN[action];
  const words = action.replace(/^platform\./, "").replace(/([a-z])([A-Z])/g, "$1 $2").replace(/[._-]+/g, " ").trim().toLowerCase();
  // "event.event_published" would otherwise say the same word twice.
  const text = words.replace(/\b(\w+) \1\b/g, "$1");
  return text ? text[0].toUpperCase() + text.slice(1) : action;
}
