import { Building2, CheckCircle2 } from "lucide-react";
import { Link } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import type { ExhibitorApplication } from "@/hooks/exhibitor/useExhibitorApplication";
import { BusinessNameField } from "@/components/exhibitor/BusinessNameField";
import { businessDisplayName } from "@/lib/exhibitorBusinessName";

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
  const { user, memberships, membershipsError, selectedBusinessId, selectBusiness, apply, applying, applied, applyBlocked, askForName, businessName, setBusinessName, nameError } = application;
  if (applied) {
    return (
      <Card id={id} className={`scroll-mt-24 border-success/30 bg-success/10 p-4 ${className ?? ""}`} role="status">
        <Heading className="mb-2 flex items-center gap-2 font-semibold"><CheckCircle2 className="h-4 w-4 text-success-ink" aria-hidden="true" />Application sent</Heading>
        <p className="mb-3 text-sm text-muted-foreground">The organizer will review it. Once approved, you pick your stall from My bookings.</p>
        <Link to="/exhibitor-dashboard/participations" className="text-sm font-medium text-primary hover:underline">Go to My bookings</Link>
      </Card>
    );
  }
  return (
    <Card id={id} className={`scroll-mt-24 border-primary/20 bg-primary/5 p-4 ${className ?? ""}`}>
      <Heading className="mb-2 font-semibold">{title}</Heading>
      <p className="mb-3 text-sm text-muted-foreground">Apply to exhibit. The organizer will review your application, and you'll pick a stall once approved.</p>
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
      <Button variant="outline" className="w-full gap-2" onClick={() => void apply()} disabled={applyBlocked}>
        <Building2 className="h-4 w-4" aria-hidden="true" />
        {applying ? "Applying..." : "Apply to Exhibit"}
      </Button>
    </Card>
  );
}
