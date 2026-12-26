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
        <h2 id="directory-heading" className="font-display text-lg font-semibold">Public exhibitor directory</h2>
        <p className="text-sm text-muted-foreground">
          Be found by organizers and visitors. We show only your business name, logo, website, business type, what you exhibit, the line and city below, and the upcoming public events you are exhibiting at. Visitors also see your line and website on your stall on the hall map. Your address, GST, PAN and bank details are never shown.
        </p>
      </div>
      <div className="flex items-center gap-3">
        <Switch id="directory-listed" aria-labelledby="directory-listed-label" checked={listed} onCheckedChange={setListed} disabled={!canManage} />
        <Label id="directory-listed-label" htmlFor="directory-listed">List my business in the directory</Label>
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
            onSuccess: () => toast.success(listed ? "Directory listing saved." : "You are not listed in the directory."),
            onError: (err) => toast.error(err instanceof Error ? err.message : "Could not save."),
          })}
        >
          {update.isPending ? "Saving..." : "Save directory listing"}
        </Button>
      )}
    </section>
  );
}
