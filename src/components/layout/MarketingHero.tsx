import type { ReactNode } from "react";
import { PageBand } from "@/components/layout/PageBand";
import { eventCoverPhotoSources, type EventCoverPhoto } from "@/lib/eventCoverPhoto";
import { cn } from "@/lib/utils";

interface MarketingHeroProps {
  /** Short label above the title. */
  eyebrow?: ReactNode;
  /** The page H1, in sentence case. */
  title: ReactNode;
  description?: ReactNode;
  /** Actions, search fields or meta shown under the description. */
  children?: ReactNode;
  /** With a photo the text is always on the left. */
  align?: "center" | "left";
  size?: "default" | "large";
  photo?: EventCoverPhoto;
  className?: string;
}

/** The opening band of the marketing, help and policy pages: the same band as the events list, inside the page's own margins. */
export function MarketingHero({ photo, align = "center", className, ...band }: MarketingHeroProps) {
  return (
    <div className={cn("container mx-auto px-4 pt-5 sm:pt-6", className)}>
      <PageBand {...band} align={align} photo={photo ? eventCoverPhotoSources(photo) : null} />
    </div>
  );
}
