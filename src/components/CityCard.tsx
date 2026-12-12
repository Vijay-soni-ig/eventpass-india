import { useState } from "react";
import { Link } from "react-router-dom";
import { ArrowRight } from "lucide-react";
import type { CatalogCity } from "@/lib/cityMatch";
import { citySlugFromName, landingPath } from "@/lib/landingPaths";

interface CityCardProps {
  city: string;
  /** Real value as it appears in event data, used verbatim in the query param. */
  slug: string;
  count: number;
  /** Catalogue entry (admin-managed landmark photo); null when this city has none yet. */
  catalog: CatalogCity | null;
}

// Decorative skyline for cities without a landmark photo yet. It states nothing
// about the place, and the full city name sits on top of it.
function CityFallback() {
  return (
    <div className="gradient-hero absolute inset-0" aria-hidden="true">
      <svg viewBox="0 0 200 120" preserveAspectRatio="xMidYMax slice" className="absolute inset-x-0 bottom-0 h-3/5 w-full text-on-brand/15" fill="currentColor">
        <path d="M0 120V84h14V64h10v20h8V50h12v34h10V70h12v14h10V40h14v44h10V60h12v24h12V74h10v10h14V56h10v28h12v36z" />
      </svg>
    </div>
  );
}

export function CityCard({ city, slug, count, catalog }: CityCardProps) {
  const [imgFailed, setImgFailed] = useState(false);
  const src = catalog?.imageUrl ?? null;
  const showImage = !!src && !imgFailed;
  const small = catalog?.imageSmallUrl && catalog.imageSmallUrl !== src ? `${catalog.imageSmallUrl} 480w, ${src} 960w` : undefined;

  return (
    <Link
      to={landingPath(citySlugFromName(slug), null)}
      className="group relative block aspect-[4/5] overflow-hidden rounded-xl border border-border/50 bg-muted shadow-sm transition-shadow duration-base ease-standard hover:shadow-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
      aria-label={`Explore events in ${city}, ${count} event${count === 1 ? "" : "s"}`}
    >
      {showImage ? (
        <img
          src={src}
          srcSet={small}
          sizes="(min-width: 1280px) 16vw, (min-width: 1024px) 24vw, (min-width: 640px) 32vw, 46vw"
          alt={catalog?.imageAlt ?? `${city} landmark`}
          width={480}
          height={600}
          loading="lazy"
          decoding="async"
          onError={() => setImgFailed(true)}
          className="absolute inset-0 h-full w-full object-cover transition-transform duration-slow ease-standard motion-safe:group-hover:scale-105"
        />
      ) : (
        <CityFallback />
      )}
      <div className="absolute inset-0 bg-gradient-to-t from-brand-navy-deep/85 via-brand-navy-deep/20 to-transparent" aria-hidden="true" />
      <div className="absolute inset-x-0 bottom-0 p-3 text-on-brand">
        <p className="font-display text-lg font-semibold leading-tight">{city}</p>
        <p className="mt-0.5 flex items-center justify-between text-sm text-on-brand/85">
          <span>{count} event{count === 1 ? "" : "s"}</span>
          <ArrowRight className="h-4 w-4 transition-transform duration-base motion-safe:group-hover:translate-x-0.5" aria-hidden="true" />
        </p>
      </div>
    </Link>
  );
}
