import { Mail, Phone } from "lucide-react";
import { Card } from "@/components/ui/card";
import { AccountPageHeading, VisitorAccountLayout } from "@/components/account/VisitorAccountLayout";
import { telHref, useSiteContact } from "@/hooks/useSiteContact";

/** Help and contact details, inside the same account frame as the other visitor pages. */
export default function AccountSupport() {
  const contact = useSiteContact();
  return (
    <VisitorAccountLayout>
      <AccountPageHeading title="Help & support" description="We're here to help with any questions or issues" />
      <div className={contact.supportPhone ? "grid gap-6 sm:grid-cols-2" : "grid gap-6"}>
        {contact.supportPhone && (
          <Card className="p-6">
            <div className="flex items-start gap-4">
              <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-primary/10"><Phone className="h-6 w-6 text-primary" aria-hidden="true" /></div>
              <div>
                <h2 className="mb-1 font-semibold">Call us</h2>
                {contact.supportHours && <p className="mb-3 text-sm text-muted-foreground">{contact.supportHours}</p>}
                <a href={telHref(contact.supportPhone)} className="font-semibold text-primary hover:underline">{contact.supportPhone}</a>
              </div>
            </div>
          </Card>
        )}
        <Card className="p-6">
          <div className="flex items-start gap-4">
            <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-primary/10"><Mail className="h-6 w-6 text-primary" aria-hidden="true" /></div>
            <div>
              <h2 className="mb-1 font-semibold">Email us</h2>
              <p className="mb-3 text-sm text-muted-foreground">We'll respond within 24 hours</p>
              <a href={`mailto:${contact.supportEmail}`} className="font-semibold text-primary hover:underline">{contact.supportEmail}</a>
            </div>
          </div>
        </Card>
      </div>
    </VisitorAccountLayout>
  );
}
