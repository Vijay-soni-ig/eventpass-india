import { useMemo, useState } from "react";
import { RotateCcw, ZoomIn, ZoomOut } from "lucide-react";
import { Button } from "@/components/ui/button";
import type { PublicBoothDesign } from "@/hooks/usePublicExhibitions";
import HallScene, { type BoothLook, type ElementLook } from "./HallScene";
import { boothDesignLook } from "./boothDesignLook";
import { peopleLook, roomLook } from "./lifeColours";
import { oneStallScene } from "./oneStallPlan";
import { prefersReducedMotion, useThemeReader } from "./useThemeReader";

const NO_ELEMENTS: ElementLook[] = [];
const ZOOM_STEP = 1.3;
const nothing = () => undefined;

export interface BoothPreview3DProps {
  design: PublicBoothDesign;
  name: string;
  logoUrl: string | null;
  stall: { code: string | null; stallType?: string | null; size?: string | null; features?: string[] };
  /** The 3D graphics are gone for good and the picture is blank. */
  onLost: () => void;
}

/** One stall in its booth design, drawn by the same code as the public hall. Loaded on demand (see hallView3dSupport). */
export function BoothPreview3D({ design, name, logoUrl, stall, onLost }: BoothPreview3DProps) {
  const theme = useThemeReader();
  const [animate] = useState(() => !prefersReducedMotion());
  const [frontToken, setFrontToken] = useState(1);
  const { code, stallType, size } = stall;
  const features = stall.features?.join(",") ?? "";
  // Stays the same object while only the design changes, so the view keeps where it was turned to.
  const scene = useMemo(() => oneStallScene({ stallType, size, features: features ? features.split(",") : [] }), [stallType, size, features]);
  // From a little to the side and at eye height, so the walls, the counter and what is written are all seen.
  const lookFrom = useMemo(() => {
    const [booth] = scene.booths;
    const away = Math.max(booth.width, booth.depth) * 0.9 + 1.6;
    return { from: { x: booth.width * 0.35, y: 1.8, z: booth.depth / 2 + away }, at: { x: 0, z: 0 }, token: frontToken };
  }, [scene, frontToken]);
  const booths: BoothLook[] = useMemo(() => {
    const card = theme.token("--card");
    const accent = theme.token("--primary");
    return [
      {
        ...boothDesignLook(design, { name, logoUrl }, theme),
        floor: theme.token("--primary", 0.4),
        raised: true,
        counter: true,
        selectable: false,
        outline: null,
        label: { title: code ?? name, subtitle: code ? name : null, logoUrl, background: card, foreground: theme.token("--foreground"), accent, aspect: 8 },
      },
    ];
  }, [design, name, logoUrl, code, theme]);
  const surfaces = useMemo(() => ({ surround: theme.token("--muted"), floor: theme.token("--card"), sky: theme.token("--card"), room: roomLook(theme), people: peopleLook(theme) }), [theme]);
  const [zoom, setZoom] = useState<{ factor: number; token: number } | null>(null);
  const zoomBy = (factor: number) => setZoom((last) => ({ factor, token: (last?.token ?? 0) + 1 }));

  return (
    <>
      <HallScene
        scene={scene}
        booths={booths}
        elements={NO_ELEMENTS}
        {...surfaces}
        fontFamily={theme.fontFamily}
        background={null}
        onSelect={nothing}
        resetToken={0}
        lookFrom={lookFrom}
        focus={null}
        animate={animate}
        zoom={zoom}
        onLost={onLost}
        label="3D picture of the stall. What it shows is written below."
      />
      <div role="group" aria-label="Look at the stall" className="absolute bottom-3 right-3 flex gap-1">
        <Button type="button" size="icon" variant="outline" className="h-11 w-11 bg-card md:h-9 md:w-9" aria-label="Zoom out" onClick={() => zoomBy(ZOOM_STEP)}>
          <ZoomOut className="h-4 w-4" aria-hidden="true" />
        </Button>
        <Button type="button" size="icon" variant="outline" className="h-11 w-11 bg-card md:h-9 md:w-9" aria-label="Zoom in" onClick={() => zoomBy(1 / ZOOM_STEP)}>
          <ZoomIn className="h-4 w-4" aria-hidden="true" />
        </Button>
        <Button type="button" size="sm" variant="outline" className="h-11 bg-card md:h-9" onClick={() => setFrontToken((token) => token + 1)}>
          <RotateCcw className="h-4 w-4 sm:mr-2" aria-hidden="true" />
          <span className="max-sm:sr-only">Front view</span>
        </Button>
      </div>
    </>
  );
}
