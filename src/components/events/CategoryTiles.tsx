import { Link } from "react-router-dom";
import { categoryIcon, tileColour } from "@/lib/homePage";
import { cn } from "@/lib/utils";

export interface CategoryTile { key: string; name: string; to: string; count?: number; selected: boolean }

/** Categories as small coloured buttons: a row of up to eight on a computer, one that swipes sideways on a phone. */
export function CategoryTiles({ tiles, className }: { tiles: CategoryTile[]; className?: string }) {
  if (tiles.length < 2) return null;
  return (
    <nav aria-label="Event categories" className={className}>
      <ul className="-mx-4 flex gap-2.5 overflow-x-auto px-4 py-1.5 [scrollbar-width:none] lg:mx-0 lg:grid lg:auto-cols-fr lg:grid-flow-col lg:gap-3 lg:overflow-visible lg:px-0 [&::-webkit-scrollbar]:hidden">
        {tiles.map((tile, i) => {
          const Icon = categoryIcon(tile.name);
          return (
            <li key={tile.key} className="w-28 shrink-0 lg:w-auto lg:min-w-0">
              <Link
                to={tile.to}
                aria-current={tile.selected ? "true" : undefined}
                className={cn(
                  "block h-full rounded-2xl p-3 text-on-brand transition-[transform,box-shadow] duration-base ease-standard hover:shadow-md focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary motion-safe:hover:-translate-y-1",
                  tileColour(i),
                  tile.selected && "ring-4 ring-sun ring-offset-2 ring-offset-background",
                )}
              >
                <Icon className="h-5 w-5" aria-hidden="true" />
                <span className="mt-2 line-clamp-2 block break-words font-display text-sm font-semibold leading-tight">{tile.name}</span>
                {tile.count !== undefined && <span className="mt-0.5 block text-xs">{tile.count} {tile.count === 1 ? "event" : "events"}</span>}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
