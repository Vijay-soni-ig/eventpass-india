import { BadgeCheck, Globe, Store } from "lucide-react";
import { Link } from "react-router-dom";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import type { PublicStallExhibitor } from "@/hooks/usePublicExhibitions";
import { resolveAssetUrl } from "@/lib/utils";

/** Who is on a stall, for visitors: logo, name, what they exhibit, and where to read more when they are in the exhibitor directory. */
export function StallExhibitorDetails({ exhibitor }: { exhibitor: PublicStallExhibitor }) {
  const { directory } = exhibitor;
  return (
    <div className="mt-3 flex items-start gap-3">
      <Avatar className="h-12 w-12 shrink-0 rounded-xl border border-border">
        <AvatarImage src={exhibitor.logoUrl ? resolveAssetUrl(exhibitor.logoUrl) : undefined} alt="" className="object-contain" />
        <AvatarFallback className="rounded-xl font-display font-semibold">{exhibitor.name.charAt(0)}</AvatarFallback>
      </Avatar>
      <div className="min-w-0 space-y-1">
        <p className="flex items-start gap-1 font-semibold text-foreground">
          <span className="min-w-0 break-words">{exhibitor.name}</span>
          {exhibitor.verified && <BadgeCheck className="mt-0.5 h-4 w-4 shrink-0 text-success-ink" role="img" aria-label="Verified exhibitor" />}
        </p>
        {exhibitor.products && <p className="break-words text-sm text-foreground">{exhibitor.products}</p>}
        {directory?.tagline && <p className="break-words text-sm text-muted-foreground">{directory.tagline}</p>}
        {directory && (
          <p className="flex flex-wrap items-center gap-x-4 gap-y-1 pt-1 text-sm text-muted-foreground">
            <Link to={`/exhibitor-directory/${directory.id}`} className="flex items-center gap-1 hover:text-primary"><Store className="h-4 w-4" aria-hidden="true" />Exhibitor profile</Link>
            {directory.website && <a href={directory.website} target="_blank" rel="noopener noreferrer nofollow" className="flex items-center gap-1 hover:text-primary"><Globe className="h-4 w-4" aria-hidden="true" />Website</a>}
          </p>
        )}
      </div>
    </div>
  );
}
