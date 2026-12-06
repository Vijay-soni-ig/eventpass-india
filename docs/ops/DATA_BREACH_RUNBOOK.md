# Personal data breach runbook (DPDP Act, India)

Status: draft for owner review. Have a lawyer confirm the legal deadlines and the Data Protection Board's reporting channel before relying on this. The DPDP Rules were notified on 14 Nov 2025 and most business duties start around May 2027.

A **personal data breach** is any unauthorised access to, disclosure, loss or change of personal data (names, emails, phones, tickets, orders, leads, KYC documents). Payment card data is never stored by us; Razorpay holds it.

## Roles (fill in before launch)

| Role | Person | Phone / contact |
|---|---|---|
| Incident lead (decides, owns the clock) | _name_ | _phone_ |
| Engineer on call | _name_ | _phone_ |
| Legal / DPO contact | _name_ | _phone_ |
| Communications (messages to people) | _name_ | _phone_ |

## Clock

Write down the time you **became aware** (T0). Everything below counts from T0.

| By | Do |
|---|---|
| T0 + 1 hour | Incident lead named, engineer on it, private incident log started (a dated document, not chat). |
| T0 + 4 hours | Breach contained (see "Contain"). Scope first estimate written down. |
| T0 + 24 hours | Decision: is this a reportable breach? Legal contacted. |
| As soon as possible | Tell each affected person (see "Notify people"). |
| T0 + 72 hours | Detailed report to the Data Protection Board sent. |

## 1. Contain (first hours)

1. Stop the leak: rotate the leaked secret, disable the account or key, block the route or IP, or take the affected feature offline. Do not delete evidence.
2. Rotate anything that may be exposed: `JWT_SECRET` (signs everyone out), database password, Razorpay keys, Resend key, VAPID keys, object-storage keys. Revoking all sessions is available in code (`revokeAllUserSessions`).
3. Preserve evidence: copy server logs, the database `audit_logs` table, and reverse-proxy logs for the period, to a separate private location.
4. If the database was changed or lost, restore using `docs/ops/BACKUP_RESTORE_DRILL.md`.

## 2. Find the scope

Answer, and record the answers with times:

- What happened, when it started, when it ended, how it was found.
- Which data: profile (name, email, phone), tickets and orders, leads, KYC documents, event data.
- Which people and how many: visitors, exhibitors, organizers; which events.
- Which accounts or admins were involved. Useful queries: `audit_logs` by actor and time window; sessions in `auth_sessions`; `data_requests` and the `privacy.*` audit actions for export activity.
- Is the data still exposed? Is it encrypted or only an identifier?

## 3. Decide if it must be reported

Report to the Board and the affected people for any breach of personal data, unless legal advice says otherwise. When unsure, report. Record the decision, who made it, and why.

## 4. Notify the people affected

Send without delay, by email (Resend) and in-app notification. Say, in plain language:

- what happened and which of their data was involved,
- what could happen to them as a result,
- what we did and are doing about it,
- what they should do (change password, watch for phishing, ignore calls asking for OTPs),
- who they can contact (the grievance contact in the privacy policy).

Do not include anything that makes the breach worse (no passwords, no full document contents). Keep a copy and the send list.

## 5. Report to the Data Protection Board

Within 72 hours of T0 (or the period the Rules set; legal to confirm): a detailed report covering the nature, extent, timing and place of the breach, the likely impact, the measures taken, findings about who caused it, and the steps taken to prevent a repeat.

## 6. Afterwards

- Write a blameless review within 7 days: timeline, root cause, what worked, what did not.
- Fix the root cause and add a test or an alert so it cannot repeat silently.
- Update this runbook, `docs/ops/MONITORING_ALERTING.md`, and the privacy policy if our practices changed.
- Keep the incident log, evidence, notifications and the Board report for at least one year (legal to confirm the exact period).

## Related in the product

- People can download their data and request erasure in Account settings; admins process requests at `/platform/data-requests`.
- Consent to the terms and privacy policy is recorded per user (`consent_records`).
- Sensitive actions, including data exports and erasures, are written to the audit log.
