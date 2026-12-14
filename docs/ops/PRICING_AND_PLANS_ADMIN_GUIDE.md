# ExhibitTix — changing prices, plans, fees and offers

For the platform admin. Everything here is done in the Platform dashboard, with no code change and no deploy.
Every change is written to the audit log (Platform → Audit logs).

Last checked against the code: 2026-12-15.

---

## 1. Where each thing lives

| You want to change | Screen | Address |
|---|---|---|
| A plan's price, limits, name, or whether it is on sale | **Plans** | `/platform/plans` |
| What an add-on pack costs, how big it is, its caps | **Plans** → Add-on packs | `/platform/plans` |
| The founding offer or the Growth Annual launch price | **Plans** → Launch offers | `/platform/plans` |
| The platform fee, tax, or gateway cost on payments | **Fees & pricing** | `/platform/pricing` |
| See or refund what organizers bought (plans and add-ons) | **Plan purchases** | `/platform/purchases` |

The Pricing page, the organizer's **Plan & billing** panel and the About / How exhibitions work pages read these
same values, so one edit shows everywhere. There is nothing to publish or clear.

---

## 2. Plans

You can edit: name, description, price, the limits, and **Available to buy**. You cannot create or delete a plan.

- **Price** applies to new purchases only. Past purchases keep the price they were sold at.
- **Limits** apply to current subscribers straight away. Lowering a limit never removes what an organizer already has; it only
  stops them adding more. An empty limit means unlimited. The edit window warns you when a plan has current subscribers.
- **Free and Starter cannot be switched off.** Every new organizer starts on one of them.
- **Turning a plan off** stops it being sold. People already on it keep it.
- **Enterprise** shows "Custom quote". Its price is agreed per customer and is not shown on the Pricing page.
- **Per-event plans (Basic, Starter, Growth)** read "1 event" on the public Pricing page whatever their event limit is.
  The Growth row currently allows 5 events while it is sold per event. If Growth should be exactly one event, set its Events limit to 1.

What the Pricing page says in words (plan descriptions, the "Includes" bullet points) is written text in
`src/lib/planCatalogue.ts`. Changing that wording needs a code change. Prices, limits and add-on prices do not.

---

## 3. Add-on packs

One row per plan and kind: extra attendees (for one event), extra stalls, extra team seat, extra Growth Annual event.

| Field | Meaning |
|---|---|
| Pack size | What one pack adds (for example +500 attendees) |
| Price per pack | What the organizer pays for one pack |
| Most it can reach | The plan limit plus packs can never go above this. Empty: no cap |
| Most packs | How many packs of this kind (per event for attendees). Empty: no cap |

Changes apply to new add-on purchases only. What an organizer paid for an add-on in the last 14 days counts toward a plan upgrade.

---

## 4. Launch offers

| Field | Effect |
|---|---|
| Founding organizers on/off | Off: no new founding organizers. Existing ones keep their discount |
| Founding spots | How many organizers can become founding organizers. The form shows how many are taken |
| Discount (%) | Taken off Basic, Starter and Growth for every founding organizer, from their next purchase |
| Lasts (months) | How long a **new** founding organizer keeps the discount. Organizers already in keep what they were given |
| First Growth event free | A founding organizer's first Growth event costs nothing |
| Growth Annual launch price and last day | Empty price: no launch price. After the last day the normal price applies |

The Pricing page FAQ and the organizer's plan panel quote these numbers. **The Terms of Service wording of the offer is written text.
If you change the offer, update that paragraph by hand** (`src/pages/TermsOfService.tsx`, "Founding offer").

---

## 5. Fees & pricing (platform fee, tax, gateway cost)

ExhibitTix charges **0% commission** today. This screen decides what is charged on new ticket, stall and plan payments.

- You never edit a fee in place. **Publishing** creates a new version and retires the one before it. Payments already made keep the fees they were charged under.
- There is no undo. To go back, publish a version with the old values.
- *Gateway cost* is only for your own reports (Razorpay 2% plus 18% GST is 2.36%).

### Before you start charging a platform fee

Publishing a fee when none is in effect asks you to confirm first, and the API refuses without that confirmation.

These **change by themselves** when a fee is published: the Pricing page (highlight chip, hero line, plan cards, comparison table,
FAQ, the two "what you pay / keep" examples), the plan purchase panel, About, How exhibitions work, and the payment account card.
They then say, for example, "2.5% platform fee" instead of "0% commission".

These are **written text and do not change**. Update them first:

- [ ] Terms of Service: the "0% commission" clause (`src/pages/TermsOfService.tsx`)
- [ ] Refund policy: "no booking fee or commission, so there is no ExhibitTix fee to refund" (`src/pages/RefundPolicy.tsx`)
- [ ] Any email, social post or sales material that says "0% commission"
- [ ] The Razorpay and checkout flow: tell organizers who pays the fee (organizer, deducted from payout; or buyer, added at checkout)

---

## 6. Plan purchases and refunds

**Plan purchases** lists every plan and add-on pack, newest first, with type and status filters and a link to the organizer.
**Refund** returns the full amount through the gateway. The plan or add-on is taken back only once the gateway confirms the refund.
A purchase that cost nothing (free offer or referral credits) has nothing to refund.

---

## 7. Audit log actions

| Action | When |
|---|---|
| `platform.plan_updated` | A plan was edited |
| `platform.add_on_rate_updated` | An add-on pack was edited |
| `platform.launch_offers_updated` | The launch offers were edited |
| `platform.pricing_version_published` | New fees were published |

Each entry records who made the change and the values before and after.

---

## 8. For developers

- Public read: `GET /api/pricing/plans` (active plans, add-on rates, launch offers, commission). No login. The Pricing page falls back to the
  written list in `planCatalogue.ts` if it cannot load.
- Tables: `plans`, `add_on_rates`, `launch_offer_settings`, `pricing_versions`. A new local database needs `npx prisma migrate deploy` before these screens work.
- Prices are always charged from the server's rows. The browser never sets an amount.
