import { Link } from "react-router-dom";
import { LegalPage } from "@/components/legal/LegalPage";
import { useSiteContact } from "@/hooks/useSiteContact";

const Grievance = () => {
  // Officer name, email and office address are set in Super Admin > Settings; nothing is invented here.
  const contact = useSiteContact();
  const email = contact.grievanceOfficerEmail ?? contact.supportEmail;
  return (
    <LegalPage
      title="Grievance redressal"
      seoTitle="Grievance Redressal | ExhibitTix"
      description="How to raise a complaint with ExhibitTix about an order, a refund, content or your personal data, and how long we take."
      canonicalUrl="/grievance"
    >
      <h2>Who to contact</h2>
      <p>
        If you have a complaint about a ticket or stall order, a refund, content on the Platform, or how your personal data is handled, write to our
        Grievance Officer. This follows the Information Technology Act, 2000, the Consumer Protection (E-Commerce) Rules, 2020 and the Digital Personal Data Protection Act, 2023.
      </p>
      <ul>
        {contact.grievanceOfficerName && <li>Grievance Officer: {contact.grievanceOfficerName}</li>}
        <li>Email: <a href={`mailto:${email}`}>{email}</a></li>
        {contact.supportPhone && <li>Phone: {contact.supportPhone}{contact.supportHours ? ` (${contact.supportHours})` : ""}</li>}
        {contact.supportAddress && <li>Address: {contact.supportAddress}</li>}
      </ul>

      <h2>What to include</h2>
      <ul>
        <li>Your name and the email or phone used on ExhibitTix.</li>
        <li>The booking, order or payment reference, and the event name.</li>
        <li>What went wrong and what you want us to do, with screenshots if you have them.</li>
      </ul>

      <h2>What happens next</h2>
      <ol>
        <li>We acknowledge your complaint within 48 hours.</li>
        <li>We look into it, and may ask the organizer or Razorpay for details.</li>
        <li>We aim to resolve it within one month of receiving it, and tell you the outcome by email.</li>
      </ol>
      <p>
        Refund requests for an event ticket or stall are first decided by the organizer under the event&apos;s refund rules; if you got no answer, write to us and
        we will follow up. See the <Link to="/refund-policy">Refund and cancellation policy</Link>.
      </p>
      <p>
        For personal data complaints, if we have not resolved it, you can approach the Data Protection Board of India. For
        consumer complaints you can also contact the National Consumer Helpline (1915) or file at edaakhil.nic.in.
      </p>
    </LegalPage>
  );
};

export default Grievance;
