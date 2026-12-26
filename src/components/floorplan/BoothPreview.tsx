import { Suspense, useMemo, useState } from "react";
import { LoadBoundary } from "@/components/LoadBoundary";
import { Skeleton } from "@/components/ui/skeleton";
import { BoothPreview3D, canUseWebGL } from "@/components/floorplan/hallView3dSupport";
import { stallFits } from "@/components/floorplan/three/oneStallPlan";
import type { PublicBoothDesign } from "@/hooks/usePublicExhibitions";
import { describeDesign } from "@/lib/boothDesign";
import { cn, resolveAssetUrl } from "@/lib/utils";

export interface PreviewStall {
  code: string | null;
  stallType?: string | null;
  size?: string | null;
  features?: string[];
}

/** A stall in its booth design: turned and zoomed in 3D, and always in words too. */
export function BoothPreview({ design, name, logoUrl, stall, className, pictureClassName }: {
  design: PublicBoothDesign;
  name: string;
  logoUrl: string | null;
  stall: PreviewStall;
  className?: string;
  pictureClassName: string;
}) {
  const [noPicture, setNoPicture] = useState(() => !canUseWebGL());
  const words = useMemo(() => describeDesign(design, { ...stallFits(stall), name }), [design, stall, name]);
  return (
    <div className={cn("space-y-3", className)}>
      {!noPicture && (
        <div className={cn("relative overflow-hidden rounded-xl border border-border bg-muted", pictureClassName)}>
          <LoadBoundary fallback={null} onError={() => setNoPicture(true)}>
            <Suspense fallback={<Skeleton className="h-full w-full rounded-xl" />}>
              <BoothPreview3D design={design} name={name} logoUrl={resolveAssetUrl(logoUrl) ?? null} stall={stall} onLost={() => setNoPicture(true)} />
            </Suspense>
          </LoadBoundary>
        </div>
      )}
      {noPicture && <p className="text-sm text-muted-foreground">The 3D picture cannot be shown on this device. The stall has:</p>}
      <ul aria-label="What the stall has" className={cn("space-y-1 text-sm text-muted-foreground", !noPicture && "max-lg:sr-only")}>
        {words.map((line) => <li key={line}>{line}</li>)}
      </ul>
    </div>
  );
}
