import { Link } from "react-router-dom";
import { LegalPage } from "@/components/legal/LegalPage";
import { useSiteContact } from "@/hooks/useSiteContact";
import { usePublicCommission } from "@/hooks/usePublicCommission";
import { commissionShort, feePayerText, hasCommission } from "@/lib/commission";
import { DISPUTE_COURTS_CITY, LEGAL_ENTITY_NAME } from "@/lib/legalEntity";

/** The built-in Terms text. Platform > Site pages loads the same component, so both always show one text. */
export const TermsContent = () => {
  const commission = usePublicCommission();
  const contact = useSiteContact(); // Super Admin > Settings; an unset address is not shown
  return (
    <>
      <h2>1. About these terms</h2>
      <p>
        These terms apply when you use the ExhibitTix website and apps (the &quot;Platform&quot;) as a visitor, exhibitor,
        organizer or in any other way. By creating an account, buying a ticket, booking a stall or otherwise using the
        Platform, you agree to them, together with our <Link to="/privacy">Privacy policy</Link> and{" "}
        <Link to="/refund-policy">Refund and cancellation policy</Link>. If you do not agree, please do not use the Platform.
      </p>
      <p>
        ExhibitTix is operated by {LEGAL_ENTITY_NAME ? <strong>{LEGAL_ENTITY_NAME}</strong> : "the ExhibitTix business"} (&quot;ExhibitTix&quot;,
        &quot;we&quot;, &quot;us&quot;) in India. Our contact details are in section 14.
      </p>

      <h2>2. What ExhibitTix is, and what it is not</h2>
      <p>
        ExhibitTix is software that lets organizers publish events and exhibitions, sell tickets, take stall bookings and
        check people in, and lets visitors and exhibitors take part. We are an <strong>intermediary</strong>: we provide the
        technology. We do not organize, own or run the events listed on the Platform.
      </p>
      <ul>
        <li>The <strong>organizer</strong> is responsible for the event: its description, date, venue, price, refund rules, safety, permits, taxes and for delivering what was sold.</li>
        <li>A ticket or stall booking is a contract between the buyer and the organizer. ExhibitTix is not a party to it.</li>
        <li>
          <strong>Who receives ticket and stall money.</strong> The organizer chooses how they are paid. The money goes either to the
          organizer&apos;s own Razorpay account, or directly to the organizer&apos;s UPI, and in both cases ExhibitTix never holds it. Where we offer
          it, ExhibitTix instead collects the money for the organizer and pays it out after the event
          (&quot;managed payments&quot;). New organizers start on managed payments and can change this in their settings. We then collect it on the organizer&apos;s behalf, and paying us counts as paying the organizer.
        </li>
      </ul>

      <h2>3. Accounts</h2>
      <ul>
        <li>You must be 18 or older, or use the Platform only through an adult&apos;s account, and give accurate information.</li>
        <li>You are responsible for keeping your login safe and for what happens under your account. Tell us promptly if you suspect misuse.</li>
        <li>One person should not share an account with others. Organizers can invite team members with their own logins and roles.</li>
      </ul>

      <h2>4. Visitors: tickets and entry</h2>
      <ul>
        <li>The price you see at checkout is what you pay. If the organizer passes on the payment processing fee, it is shown as its own line before you pay.</li>
        <li>Your ticket is a QR code. It admits the person and quantity stated on it, once. Do not share or post it: anyone who scans it first can use it, and a ticket already checked in will be refused.</li>
        <li>A payment is confirmed only when our server has verified it with the payment provider, not when your browser says it succeeded. If you were charged and see no ticket, contact us with the payment reference.</li>
        <li>The organizer can set entry rules (age, ID, bag checks, timings). Entry can be refused for breaking them, and that is between you and the organizer.</li>
        <li>Refunds follow the event&apos;s own refund rules and our <Link to="/refund-policy">Refund and cancellation policy</Link>.</li>
      </ul>

      <h2>5. Exhibitors: applications and stalls</h2>
      <ul>
        <li>Stall booking is between you and the organizer. We provide the booking, payment and floor-plan tools.</li>
        <li>A stall is held for a short time while you pay. If payment is not completed in that time, or fails, the stall goes back on sale. Only a confirmed, verified payment secures a stall.</li>
        <li>Your company profile, documents and claims must be accurate and lawful. The organizer may ask for verification documents.</li>
        <li>Stall refund terms are shown before you book and are set by the organizer.</li>
      </ul>

      <h2>6. Organizers</h2>
      <ul>
        <li>You are responsible for everything you publish and for running the event as described. You must have the right to hold it and to use the names, images and materials you upload.</li>
        <li>
          To sell paid tickets or stalls you connect your own Razorpay account, turn on direct UPI or, where we offer it, use managed
          payments. If you use your own Razorpay account, you are responsible for it and for its terms and fees. In every case you are
          responsible for your own tax obligations, including any GST or other tax that applies to your sales, and for issuing any tax
          invoice you owe your buyers.
        </li>
        <li>You set the refund rules for each event, and they must be shown clearly before purchase. You must honour them. You must not change them to the disadvantage of people who already bought.</li>
        <li>If you cancel an event, cancel it on the Platform. Doing so refunds every paid order automatically (see the Refund policy). Do not just stop responding and leave buyers to chase you.</li>
        <li>You are responsible for the personal data of your attendees that you receive, and for using it only for your event and as the law allows.</li>
        <li>You must not use the Platform to collect money for events that do not exist or that you do not intend to hold.</li>
      </ul>
      <h3>If you choose managed payments</h3>
      <ul>
        <li>We add your share of each sale to your balance. You can ask for a payout after your event has ended and the waiting period shown in your Settings has passed, once the balance reaches the minimum shown there.</li>
        <li>Before the first payout we must verify your organization and your bank account. Payouts go only to that account.</li>
        <li>We take off your balance any commission and processing fee you chose to pay, refunds to your buyers, the processing fee the payment gateway keeps when an order is refunded (including when you cancel an event), and card payments a bank takes back.</li>
        <li>We may hold back the amount of an open card dispute until it is decided, and pause payouts while your account is suspended or we look into suspected fraud.</li>
        <li>If your balance goes below zero, later sales cover it first. If there are none, you owe us the difference.</li>
        <li>The balance does not earn interest. You can change how you are paid for new sales in Settings; money already collected is still paid out under these rules.</li>
      </ul>

      <h2>7. Fees and plans</h2>
      <ul>
        <li>Organizers pay for the plan they choose, at the price on the <Link to="/pricing">Pricing page</Link> when they buy. {hasCommission(commission)
          ? <>ExhibitTix charges a <strong>{commissionShort(commission)} platform fee</strong> on paid ticket and stall orders, {feePayerText(commission)}.</>
          : <>ExhibitTix takes <strong>0% commission</strong> on ticket and stall sales.</>}</li>
        <li>The payment gateway charges a processing fee (about 2.36% at the time of writing) on each paid order. The organizer chooses whether to absorb it or show it to the buyer as a separate line. The gateway does not return this fee when an order is refunded; whatever part of it the buyer gets back is borne by the organizer.</li>
        <li>Plan prices are shown as charged. ExhibitTix is not currently registered for GST and does not add GST to plan prices. If that changes, GST will be shown separately on the invoice before you pay, and never applied to a plan you already paid for.</li>
        <li>A per-event plan covers that event, of up to 7 days, for 12 months from purchase. A yearly plan runs for 12 months and a monthly plan for one month; monthly and yearly Events plans can be renewed in their last 7 days, and the new period starts when the current one ends. Each plan's attendee limit applies to each event. When a paid plan ends, the account returns to the Free plan limits; your data is not deleted.</li>
        <li>
          <strong>Founding offer.</strong> The first 50 organizers to buy a plan get their first Growth event free and 50% off Basic, Starter and Growth for 24 months.
          Growth Annual is ₹99,000 for the first year if paid before 31 March 2027. The offer cannot be transferred. We can end the offer for new organizers at any time; it never changes a plan already bought.
        </li>
        <li>Paid homepage banner slots are paid only after we approve the banner. Prices are on the banner request page.</li>
        <li>Plan fees are refunded only as set out in the <Link to="/refund-policy">Refund policy</Link>. We may change prices for future purchases with notice.</li>
      </ul>

      <h2>8. Rules for everyone</h2>
      <p>You agree not to:</p>
      <ul>
        <li>break any law, or use the Platform for fraud, money laundering or illegal resale of tickets;</li>
        <li>post content that is false, misleading, defamatory, obscene, infringing, or that targets or harms others;</li>
        <li>impersonate anyone, or use someone else&apos;s payment method without permission;</li>
        <li>probe, scrape, overload or try to break into the Platform, or work around limits, roles or payments;</li>
        <li>upload malware, or files you do not have the right to share;</li>
        <li>use another person&apos;s personal data from the Platform for anything other than the event it was shared for.</li>
      </ul>

      <h2>9. Content and reporting</h2>
      <p>
        You keep ownership of what you upload, and you give us permission to host, display and process it so the Platform works
        (for example showing your event page). You promise you have the right to do so. If we receive a complaint, or an order
        from a court or authority, we may remove content or restrict access. To report content or an event, use the grievance
        process in section 14.
      </p>

      <h2>10. Suspension and ending</h2>
      <p>
        We may suspend or close an account, or unpublish an event, if these terms are broken, if we suspect fraud or a risk to
        others, or if the law requires. Where we can, we will tell you why. If an event is taken down after tickets were sold,
        buyers will be refunded as per the Refund policy. You can stop using the Platform at any time and ask us to erase your
        account (see the Privacy policy); some records are kept as the law requires.
      </p>

      <h2>11. Our ownership</h2>
      <p>
        The ExhibitTix name, logo, software and design belong to us or our licensors. You may use the Platform for its intended
        purpose but may not copy it, or reverse engineer it.
      </p>

      <h2>12. Availability and liability</h2>
      <ul>
        <li>We work to keep the Platform running and secure, but we do not promise it will always be available or error-free. Maintenance and outages can happen.</li>
        <li>We are not responsible for events, organizers, exhibitors or visitors, for events that are late, changed or cancelled, or for what happens at a venue.</li>
        <li>We are not responsible for delays or failures by banks, Razorpay, email or telecom providers outside our control.</li>
        <li>
          To the extent the law allows, we are not liable for indirect or consequential loss, or for lost profits or opportunities. Our total
          liability to you for any claim is limited to the amount you paid <em>to ExhibitTix</em> (plan fees) in the 12 months before the claim.
          This limit does not reduce money we collected for an organizer under managed payments and still owe them.
          Nothing here limits liability that cannot be limited by law, and nothing here removes your rights as a consumer under Indian law.
        </li>
        <li>You agree to cover losses we suffer because you broke these terms or the law, or infringed someone&apos;s rights, to the extent the law permits.</li>
      </ul>

      <h2>13. Changes, governing law and disputes</h2>
      <p>
        We may update these terms. For significant changes we will tell you by email or on the Platform before they apply, and
        continued use after that means you accept them. These terms are governed by the laws of India.
        Please raise any problem with us first through the grievance process; most can be solved that way. If a dispute is not solved,
        {DISPUTE_COURTS_CITY ? ` the courts at ${DISPUTE_COURTS_CITY}, India` : " the competent courts in India"} will have jurisdiction, without
        limiting any rights you have as a consumer to approach a consumer commission that has jurisdiction over you.
      </p>

      <h2>14. Contact and grievance officer</h2>
      <ul>
        <li>Email: <a href={`mailto:${contact.supportEmail}`}>{contact.supportEmail}</a></li>
        {contact.supportPhone && <li>Phone: {contact.supportPhone}</li>}
        {contact.supportAddress && <li>Address: {contact.supportAddress}</li>}
      </ul>
      <p>
        Complaints about the Platform, content or a transaction go to our Grievance Officer. See the{" "}
        <Link to="/grievance">Grievance redressal page</Link> for the officer&apos;s details and how long we take.
      </p>
    </>
  );
};

const TermsOfService = () => (
  <LegalPage
    slug="terms"
    title="Terms of service"
    seoTitle="Terms of Service | ExhibitTix"
    description="The terms that apply when you use ExhibitTix as a visitor, exhibitor or organizer."
    canonicalUrl="/terms"
  >
    <TermsContent />
  </LegalPage>
);

export default TermsOfService;
