import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { useUpdateBusiness } from "@/hooks/exhibitor/useBusiness";
import type { Business } from "@/types/exhibitor";

/** Opt in to the public exhibitor directory. Only brand fields are shown; the card says exactly which. */
export function DirectoryListingCard({ business, canManage }: { business: Business; canManage: boolean }) {
  const update = useUpdateBusiness();
  const [listed, setListed] = useState(false);
  const [tagline, setTagline] = useState("");
  const [city, setCity] = useState("");
  useEffect(() => {
    setListed(business.directoryListed ?? false);
    setTagline(business.directoryTagline ?? "");
    setCity(business.directoryCity ?? "");
  }, [business.id, business.directoryListed, business.directoryTagline, business.directoryCity]);
  const verified = business.kycWorkflowStatus === "verified";

  return (
    <section className="space-y-4 rounded-lg border p-6" aria-labelledby="directory-heading">
      <div>
        <h2 id="directory-heading" className="font-display text-lg font-semibold">Your public page</h2>
        <p className="text-sm text-muted-foreground">
          Visitors and organizers find you here, and people who follow you hear when you get a place at an expo. We show your business name, logo, website, business type, what you exhibit, the line and city below, and the public expos where your place is confirmed. Your address, GST, PAN and bank details are never shown.
        </p>
        {business.directoryListed && verified && <Link to={`/exhibitor-directory/${business.id}`} className="mt-2 inline-flex min-h-11 items-center text-sm font-medium text-primary hover:underline">See my page</Link>}
      </div>
      <div className="flex items-center gap-3">
        <Switch id="directory-listed" aria-labelledby="directory-listed-label" checked={listed} onCheckedChange={setListed} disabled={!canManage} />
        <Label id="directory-listed-label" htmlFor="directory-listed">Show my page</Label>
      </div>
      {listed && !verified && (
        <p className="text-sm text-muted-foreground">
          You will appear once your business is verified. <Link to="/exhibitor-dashboard/kyc" className="underline">Complete verification</Link>
        </p>
      )}
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="space-y-2 sm:col-span-2">
          <Label htmlFor="directory-tagline">One line about your business</Label>
          <Input id="directory-tagline" value={tagline} maxLength={160} disabled={!canManage} onChange={(e) => setTagline(e.target.value)} placeholder="e.g. Handmade furniture for homes and offices" />
        </div>
        <div className="space-y-2">
          <Label htmlFor="directory-city">City</Label>
          <Input id="directory-city" value={city} maxLength={120} disabled={!canManage} onChange={(e) => setCity(e.target.value)} />
        </div>
      </div>
      {canManage && (
        <Button
          disabled={update.isPending}
          onClick={() => update.mutate({ directoryListed: listed, directoryTagline: tagline.trim(), directoryCity: city.trim() }, {
            onSuccess: () => toast.success(listed ? "Your page is saved." : "Your page is hidden."),
            onError: (err) => toast.error(err instanceof Error ? err.message : "Could not save."),
          })}
        >
          {update.isPending ? "Saving..." : "Save my page"}
        </Button>
      )}
    </section>
  );
}
