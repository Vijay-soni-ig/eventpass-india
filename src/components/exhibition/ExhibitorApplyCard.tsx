import { Building2, CheckCircle2 } from "lucide-react";
import { Link } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import type { ExhibitorApplication } from "@/hooks/exhibitor/useExhibitorApplication";
import type { ParticipationStatus } from "@/hooks/exhibitor/useParticipations";
import { BusinessNameField } from "@/components/exhibitor/BusinessNameField";
import { businessDisplayName } from "@/lib/exhibitorBusinessName";

const BOOKINGS = { to: "/exhibitor-dashboard/participations", action: "Go to My bookings" };
const VERIFY = { to: "/exhibitor-dashboard/kyc", action: "Verify your business" };

/** What an exhibitor who already applied reads here, and the one thing to do next. */
function applicationCard(status: ParticipationStatus, verified: boolean): { title: string; text: string; to: string; action: string } {
  if (status === "applied") {
    return verified
      ? { title: "Application sent", text: "The organizer will review it. Once approved, you pick your stall from My bookings.", ...BOOKINGS }
      : { title: "Application sent", text: "The organizer will review it. Verify your business in the meantime: you need that before you can book a stall.", ...VERIFY };
  }
  if (status === "rejected") return { title: "Your application was not approved", text: "The organizer's answer is in My bookings.", ...BOOKINGS };
  if (status === "confirmed") return { title: "You're exhibiting here", text: "Your stall is booked. Your entry pass and invoice are in My bookings.", ...BOOKINGS };
  if (status === "stall_reserved" || status === "payment_pending") return { title: "Your stall is waiting for payment", text: "It is yours once you pay.", to: BOOKINGS.to, action: "Pay for your stall" };
  return verified
    ? { title: "You're approved", text: "Pick your stall and pay to book it.", to: BOOKINGS.to, action: "Pick your stall" }
    : { title: "You're approved", text: "Verify your business, then pick your stall.", ...VERIFY };
}

/** "Are you an exhibitor?" box on an event page: pick the business (when there are several) and apply to exhibit. */
export function ExhibitorApplyCard({ application, id = "exhibitor-cta", className, title = "Are you an exhibitor?", headingLevel = "h4" }: {
  application: ExhibitorApplication;
  id?: string;
  className?: string;
  /** The box's heading; on a page that is already about exhibiting, "Apply to exhibit". */
  title?: string;
  /** The heading element, so the box fits the page's outline. */
  headingLevel?: "h2" | "h3" | "h4";
}) {
  const Heading = headingLevel;
  const { user, memberships, membershipsError, selectedBusinessId, selectBusiness, apply, applying, applicationStatus, applyBlocked, askForName, businessName, setBusinessName, nameError } = application;
  const verified = memberships.find((m) => m.exhibitorBusinessId === selectedBusinessId)?.business.kycWorkflowStatus === "verified";
  if (applicationStatus) {
    const { title: heading, text, to, action } = applicationCard(applicationStatus, verified);
    const good = applicationStatus !== "rejected";
    return (
      <Card id={id} className={`scroll-mt-24 p-4 ${good ? "border-success/30 bg-success/10" : ""} ${className ?? ""}`} role="status">
        <Heading className="mb-2 flex items-center gap-2 font-semibold">{good && <CheckCircle2 className="h-4 w-4 text-success-ink" aria-hidden="true" />}{heading}</Heading>
        <p className="mb-3 text-sm text-muted-foreground">{text}</p>
        <Button asChild className="w-full"><Link to={to}>{action}</Link></Button>
      </Card>
    );
  }
  return (
    <Card id={id} className={`scroll-mt-24 border-primary/20 bg-primary/5 p-4 ${className ?? ""}`}>
      <Heading className="mb-2 font-semibold">{title}</Heading>
      <p className="mb-3 text-sm text-muted-foreground">It's free to apply. You pick and pay for a stall once the organizer approves you.</p>
      {user && memberships.length > 1 && (
        <div className="mb-3 space-y-1.5">
          <label className="text-sm font-medium" htmlFor={`${id}-business`}>
            Apply as
          </label>
          <Select value={selectedBusinessId || undefined} onValueChange={selectBusiness}>
            <SelectTrigger id={`${id}-business`} aria-label="Choose business for exhibition application">
              <SelectValue placeholder="Choose a business" />
            </SelectTrigger>
            <SelectContent>
              {memberships.map((membership) => (
                <SelectItem key={membership.exhibitorBusinessId} value={membership.exhibitorBusinessId}>
                  {businessDisplayName(membership.business.companyName)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      )}
      {user && membershipsError && (
        <p className="mb-3 text-sm text-destructive" role="alert">
          Could not load your businesses. Refresh and try again.
        </p>
      )}
      {askForName && (
        <div className="mb-3">
          <BusinessNameField id={`${id}-business-name`} value={businessName} onChange={setBusinessName} error={nameError} />
        </div>
      )}
      <Button className="w-full gap-2" onClick={() => void apply()} disabled={applyBlocked}>
        <Building2 className="h-4 w-4" aria-hidden="true" />
        {applying ? "Applying..." : "Apply to exhibit"}
      </Button>
    </Card>
  );
}
