import { useState } from "react";
import { Link } from "react-router-dom";
import { HomeSection, SWIPE_ROW } from "@/components/home/HomeSection";
import type { HomeBrand } from "@/hooks/useHomepage";
import { tileColour } from "@/lib/homePage";
import { cn, resolveAssetUrl } from "@/lib/utils";

function initials(name: string): string {
  return name.trim().split(/\s+/).slice(0, 2).map((word) => word.charAt(0).toUpperCase()).join("") || "?";
}

function Logo({ brand, index }: { brand: HomeBrand; index: number }) {
  const [failed, setFailed] = useState(false);
  if (brand.logoUrl && !failed) {
    return <img src={resolveAssetUrl(brand.logoUrl)} alt="" loading="lazy" decoding="async" onError={() => setFailed(true)} className="mx-auto h-16 w-16 rounded-full border border-border object-cover" />;
  }
  return <span className={cn("mx-auto flex h-16 w-16 items-center justify-center rounded-full font-display text-xl font-semibold text-on-brand", tileColour(index))} aria-hidden="true">{initials(brand.name)}</span>;
}

/** Exhibitors with a stall at a coming event, and where to find them. */
export function BrandsSection({ brands }: { brands: HomeBrand[] }) {
  if (brands.length === 0) return null;
  return (
    <HomeSection id="home-brands" title="Brands you can meet" subtitle="See who is coming, and where to find them." link={{ to: "/exhibitor-directory", label: "See all exhibitors" }}>
      <ul className={cn(SWIPE_ROW, "md:grid-cols-5")}>
        {brands.map((brand, i) => (
          <li key={brand.id} className="w-44 shrink-0 snap-start md:w-auto">
            <Link to={`/exhibitor-directory/${encodeURIComponent(brand.id)}`} className="flex h-full flex-col rounded-2xl border border-border bg-card p-4 text-center transition-[transform,box-shadow] duration-fast ease-standard hover:-translate-y-1 hover:shadow-md focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary motion-reduce:transform-none">
              <Logo brand={brand} index={i} />
              <h3 className="mt-3 line-clamp-2 font-semibold leading-snug">{brand.name}</h3>
              {brand.line && <p className="mt-0.5 line-clamp-2 text-sm text-muted-foreground">{brand.line}</p>}
              <p className="mt-auto pt-3 text-xs text-muted-foreground">
                {brand.place && <span className="mb-1 inline-block rounded-full bg-muted px-2.5 py-1 font-medium text-foreground">{brand.place}</span>}
                <span className="line-clamp-2 block">{brand.event.title}</span>
              </p>
            </Link>
          </li>
        ))}
      </ul>
    </HomeSection>
  );
}
