import { BadgeCheck, Globe, Store } from "lucide-react";
import { Link } from "react-router-dom";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import type { PublicStallExhibitor } from "@/hooks/usePublicExhibitions";
import { resolveAssetUrl } from "@/lib/utils";
import { boothWords } from "@/lib/boothDesign";

/** Who is on a stall, for visitors: logo, name, what they exhibit, and where to read more when they are in the exhibitor directory. */
export function StallExhibitorDetails({ exhibitor }: { exhibitor: PublicStallExhibitor }) {
  const { directory } = exhibitor;
  // Written on their screen or banner in the 3D hall, such as "Free demo at 3 pm": said here too, for everyone else.
  const words = boothWords(exhibitor.booth);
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
        {words.length > 0 && <p className="break-words text-sm text-foreground">At the stall: {words.map((text) => `“${text}”`).join(" · ")}</p>}
        {directory?.tagline && <p className="break-words text-sm text-muted-foreground">{directory.tagline}</p>}
        {directory && (
          <p className="flex flex-wrap items-center gap-x-4 text-sm text-muted-foreground">
            <Link to={`/exhibitor-directory/${directory.id}`} className="flex min-h-11 items-center gap-1 underline-offset-4 hover:text-primary hover:underline md:min-h-8"><Store className="h-4 w-4" aria-hidden="true" />Exhibitor profile</Link>
            {directory.website && <a href={directory.website} target="_blank" rel="noopener noreferrer nofollow" className="flex min-h-11 items-center gap-1 underline-offset-4 hover:text-primary hover:underline md:min-h-8"><Globe className="h-4 w-4" aria-hidden="true" />Website</a>}
          </p>
        )}
      </div>
    </div>
  );
}
