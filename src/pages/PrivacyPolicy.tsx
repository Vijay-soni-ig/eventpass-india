import { Link } from "react-router-dom";
import { LegalPage } from "@/components/legal/LegalPage";
import { useSiteContact } from "@/hooks/useSiteContact";
import { LEGAL_ENTITY_NAME } from "@/lib/legalEntity";

/** The built-in Privacy text. Platform > Site pages loads the same component, so both always show one text. */
export const PrivacyContent = () => {
  // Contact, address and Grievance Officer come from Super Admin > Settings. Nothing is
  // invented here: an unset address or officer is simply not shown.
  const contact = useSiteContact();
  return (
    <>
      <h2>1. Who we are and what this covers</h2>
      <p>
        This policy explains what personal data {LEGAL_ENTITY_NAME ? <strong>{LEGAL_ENTITY_NAME}</strong> : "ExhibitTix"} (&quot;ExhibitTix&quot;, &quot;we&quot;)
        collects when you use the ExhibitTix website and apps, why, who sees it, how long we keep it, and what you can do about it.
        It is written to follow India&apos;s Digital Personal Data Protection Act, 2023 (DPDP Act) and the Information Technology Act, 2000.
      </p>
      <p>
        Two roles matter. For your <strong>account</strong>, we decide why and how your data is used. For an <strong>event</strong> you register for or buy a
        ticket to, the organizer decides why that event needs your data and we process it for them on the Platform.
        Organizers have their own duties as to the data they receive.
      </p>

      <h2>2. What we collect</h2>
      <ul>
        <li><strong>Account:</strong> name, email, phone (if you give it), password (stored only in hashed form), role and your organizer or company details.</li>
        <li><strong>Tickets, registrations and bookings:</strong> what you bought or booked, attendee names and contact details you enter, visit date, payment status, QR tickets, and check-in time and result.</li>
        <li><strong>Payments:</strong> the amount, status, payment and refund references from Razorpay. <strong>We never see or store the card, UPI or bank details you pay with;</strong> Razorpay collects them.</li>
        <li><strong>Organizers we pay out to:</strong> if you ask ExhibitTix to collect your sales and pay you, your bank account holder name, account number and IFSC. The account number is stored encrypted.</li>
        <li><strong>Exhibitors and organizers:</strong> company profile, representatives, documents you upload for verification (such as KYC), stall bookings, invoices and leads.</li>
        <li><strong>Leads:</strong> when you interact with an exhibitor, for example by letting them scan your ticket, they may receive your name and contact details, plus notes they add.</li>
        <li><strong>Technical:</strong> IP address, browser and device type, and security and audit logs (for example sign-ins and who changed what), needed to run and protect the Platform.</li>
        <li><strong>Messages:</strong> what you send our support, and a record of notices we send you.</li>
        <li><strong>Guides and updates by email:</strong> if you sign up for these, your email address, the page you signed up on, the wording you agreed to and when.</li>
      </ul>
      <p>We do not collect your data to sell it, and we do not run advertising trackers.</p>

      <h2>3. Why we use it, and on what basis</h2>
      <p>We use your data only for these purposes:</p>
      <ul>
        <li>to create your account and keep it secure;</li>
        <li>to sell and deliver tickets and stall bookings, take and verify payments, issue refunds and send QR tickets;</li>
        <li>to let organizers run their events: registrations, check-in, exhibitor and lead management, reports;</li>
        <li>to send you service messages: confirmations, payment and refund updates, event changes and cancellations, security codes;</li>
        <li>to email you guides and product updates, only if you ticked the box to get them;</li>
        <li>to give support, prevent fraud and abuse, and keep audit records;</li>
        <li>to meet legal, tax and accounting duties.</li>
      </ul>
      <p>
        Where the law needs your consent, we ask for it, and we record it (what you agreed to, which version of these documents, when) when you sign up.
        Where you give data to do something you asked for, such as buying a ticket, we use it for that purpose. We do not send promotional messages without your consent.
      </p>

      <h2>4. Who we share it with</h2>
      <ul>
        <li><strong>The organizer</strong> of an event you register for or buy a ticket to receives your attendee and order details so they can run the event, and may contact you about it.</li>
        <li><strong>Visitors to an event page or our home page</strong> may see a comment you left in your after-event feedback, with your first name and last initial, if the organizer chooses to show it. Changing the comment takes it off the page until the organizer picks it again.</li>
        <li><strong>Exhibitors</strong> you interact with at an event may receive your name and contact details as a lead.</li>
        <li><strong>Razorpay</strong> processes payments and refunds, and may process payouts to organizers, for which it receives the organizer&apos;s bank details.</li>
        <li><strong>Our service providers:</strong> cloud hosting and storage, our email provider (Resend) to send messages, browser push services if you turn on notifications, and OpenStreetMap, which serves the map tiles on venue maps (it can see your IP address when a map loads). They may process data on servers in or outside India, and only to provide their service to us.</li>
        <li><strong>Authorities</strong> when the law, a court order or a lawful government request requires it.</li>
        <li><strong>A buyer of our business</strong>, if ExhibitTix is merged or sold, under the same protections as this policy.</li>
      </ul>
      <p>We do not sell your personal data.</p>

      <h2>5. Cookies and storage in your browser</h2>
      <p>
        ExhibitTix does not use advertising cookies. With your permission only (the choice shown the first time you visit), we load Google Tag Manager to measure anonymous usage. It is never loaded on sign-in, password-reset, account, ticket-purchase, payment or event-feedback pages, and you can say no without losing anything. To change your mind at any time, use &ldquo;Cookie settings&rdquo; at the bottom of any page; turning analytics off removes the Google Analytics cookies and reloads the page without the tag. To keep you signed in and remember choices, the Platform stores a sign-in
        token and a few preferences (for example your display currency) in your browser&apos;s local storage. Sign-in sessions expire after 8 hours.
        When you open an event&apos;s hall map, the browser also keeps that event&apos;s public page and map, so they open again without internet; the next map you open replaces it.
        You can clear this in your browser, which signs you out. Third parties such as Razorpay&apos;s checkout may set their own cookies on their pages under their own policies.
      </p>

      <h2>6. How we protect it</h2>
      <ul>
        <li>Traffic to the Platform is encrypted with HTTPS.</li>
        <li>Access is limited by role, and each organizer can only reach its own events, orders and attendees.</li>
        <li>Passwords are stored hashed. Payment card details never reach our servers.</li>
        <li>Sensitive actions (sign-ins, payments, refunds, role changes, check-ins, erasures) are written to an audit log.</li>
        <li>We have a written process for responding to a data breach.</li>
      </ul>
      <p>
        No system is perfectly secure. If a breach of your personal data happens, we will tell you and report it to the Data Protection
        Board of India as the law requires.
      </p>

      <h2>7. How long we keep it</h2>
      <ul>
        <li>One-time login codes: deleted after they expire, within about a week.</li>
        <li>Read in-app notifications: about 1 year.</li>
        <li>Sign-in sessions: expire after 8 hours and expired ones are cleared.</li>
        <li>Orders, payments, refunds, invoices and audit records: kept for as long as tax, accounting and other laws require, even if you ask for erasure (see below), but no longer identifying you by name after erasure.</li>
        <li>Guides and updates list: until you ask us to delete it. If you unsubscribe, we stop emailing you and keep only the record of your sign-up and that you left.</li>
        <li>Everything else: while your account is active or as needed for the purposes above, then erased or anonymised.</li>
      </ul>

      <h2>8. Your rights, and how to use them</h2>
      <p>Under the DPDP Act you can:</p>
      <ul>
        <li><strong>Get a copy</strong> of your data. Sign in, open <em>Account settings</em> and choose <strong>Download my data</strong> to get a file instantly.</li>
        <li><strong>Correct</strong> your details in <em>Account settings</em>, or ask us to.</li>
        <li><strong>Ask for erasure.</strong> In <em>Account settings</em> choose <strong>Request erasure</strong>. Our team reviews it, anonymises your account, registrations, tickets and leads, and emails you when it is done. Payment, order and tax records are kept as the law requires but no longer name you.</li>
        <li><strong>Withdraw consent</strong> for anything that depends on it, and unsubscribe from non-essential messages. Guide and update emails carry an unsubscribe link. Some services need your data to work, so withdrawing may mean we cannot provide them.</li>
        <li><strong>Nominate</strong> someone to exercise these rights if you die or cannot act. Write to us to arrange it.</li>
        <li><strong>Complain.</strong> Write to our Grievance Officer (section 11). If you are not satisfied, you can approach the Data Protection Board of India.</li>
      </ul>
      <p>
        Attendee data an organizer already holds for their event is also under that organizer&apos;s control. We will pass on your request, but
        you may also need to contact them.
      </p>

      <h2>9. Children</h2>
      <p>
        ExhibitTix is for people 18 and over. We do not knowingly create accounts for, or track, children. A parent or guardian may buy a ticket for
        a child, using their own account. If you believe a child has an account, tell us and we will remove it.
      </p>

      <h2>10. Changes to this policy</h2>
      <p>
        We may update this policy. The date at the top shows when it last changed. For significant changes we will tell you by email or on the
        Platform, and ask for your consent again where the law requires.
      </p>

      <h2 id="grievance">11. Contact and Grievance Officer</h2>
      <p>For any privacy question, request or complaint:</p>
      <ul>
        {contact.grievanceOfficerName && <li>Grievance Officer: {contact.grievanceOfficerName}</li>}
        <li>
          Email:{" "}
          <a href={`mailto:${contact.grievanceOfficerEmail ?? contact.supportEmail}`}>{contact.grievanceOfficerEmail ?? contact.supportEmail}</a>
        </li>
        {contact.supportPhone && <li>Phone: {contact.supportPhone}</li>}
        {contact.supportAddress && <li>Address: {contact.supportAddress}</li>}
      </ul>
      <p>
        We acknowledge a complaint within 48 hours and aim to resolve it within one month. See the{" "}
        <Link to="/grievance">Grievance redressal page</Link> for more.
      </p>
    </>
  );
};

const PrivacyPolicy = () => (
  <LegalPage
    slug="privacy"
    title="Privacy policy"
    seoTitle="Privacy Policy | ExhibitTix"
    description="How ExhibitTix collects, uses and protects your personal information, and the rights you have."
    canonicalUrl="/privacy"
  >
    <PrivacyContent />
  </LegalPage>
);

export default PrivacyPolicy;
