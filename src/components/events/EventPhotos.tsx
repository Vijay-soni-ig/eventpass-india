import { useEffect, useState } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { cn } from "@/lib/utils";

interface MediaItem {
  id: string;
  imageUrl: string;
  altText: string | null;
  caption: string | null;
}

/**
 * The organizer's photos: the first three in a row, the rest behind "+3". Each opens full screen, where the arrow keys,
 * the buttons or a swipe go through all of them. The dialog closes on Escape and gives the focus back.
 */
export function EventPhotos({ media, exhibitionName }: { media: MediaItem[]; exhibitionName: string }) {
  const items = media;
  const [lightboxOpen, setLightboxOpen] = useState(false);
  const [lightboxIndex, setLightboxIndex] = useState(0);
  const [touchStartX, setTouchStartX] = useState<number | null>(null);

  useEffect(() => {
    if (!lightboxOpen) return;
    const handler = (e: KeyboardEvent) => {
      if (e.key === "ArrowRight") setLightboxIndex((i) => (i + 1) % items.length);
      if (e.key === "ArrowLeft") setLightboxIndex((i) => (i - 1 + items.length) % items.length);
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, [lightboxOpen, items.length]);

  if (items.length === 0) return null;

  const altFor = (item: MediaItem) => item.altText || `${exhibitionName}, photo`;

  const openLightbox = (idx: number) => {
    setLightboxIndex(idx);
    setLightboxOpen(true);
  };

  const shown = items.slice(0, 3);
  const hidden = items.length - shown.length;
  return (
    <div>
      <ul className={cn("grid gap-2", shown.length === 1 ? "grid-cols-1" : shown.length === 2 ? "grid-cols-2" : "grid-cols-[2fr_1fr_1fr]")}>
        {shown.map((item, idx) => {
          const more = idx === shown.length - 1 && hidden > 0;
          return (
            <li key={item.id} className={cn("relative overflow-hidden rounded-xl bg-muted", shown.length === 1 ? "aspect-video" : "h-32 sm:h-52")}>
              <button
                type="button"
                onClick={() => openLightbox(idx)}
                aria-label={more ? `See all ${items.length} photos` : `View ${altFor(item)} full size`}
                className="block h-full w-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
              >
                <img src={item.imageUrl} alt="" className="h-full w-full object-cover" loading="lazy" />
                {more && <span className="absolute inset-0 flex items-center justify-center bg-brand-navy-deep/60 text-lg font-semibold text-on-brand" aria-hidden="true">+{hidden}</span>}
              </button>
            </li>
          );
        })}
      </ul>

      <Dialog open={lightboxOpen} onOpenChange={setLightboxOpen}>
        <DialogContent
          className="max-w-4xl w-[95vw] p-0 bg-background border-none [&>button]:text-background [&>button]:z-10"
          onTouchStart={(e) => setTouchStartX(e.touches[0].clientX)}
          onTouchEnd={(e) => {
            if (touchStartX === null) return;
            const delta = e.changedTouches[0].clientX - touchStartX;
            if (delta > 50) setLightboxIndex((i) => (i - 1 + items.length) % items.length);
            else if (delta < -50) setLightboxIndex((i) => (i + 1) % items.length);
            setTouchStartX(null);
          }}
        >
          <DialogTitle className="sr-only">Photos of {exhibitionName}</DialogTitle>
          <DialogDescription className="sr-only">Photo {lightboxIndex + 1} of {items.length}</DialogDescription>
          <div className="relative">
            <img
              src={items[lightboxIndex].imageUrl}
              alt={altFor(items[lightboxIndex])}
              className="w-full max-h-[80vh] object-contain bg-black"
            />
            {items.length > 1 && <>
            <button
              type="button"
              onClick={() => setLightboxIndex((i) => (i - 1 + items.length) % items.length)}
              aria-label="Previous photo"
              className="absolute left-2 top-1/2 -translate-y-1/2 w-10 h-10 rounded-full bg-card/80 flex items-center justify-center hover:bg-card focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <ChevronLeft className="w-5 h-5" aria-hidden="true" />
            </button>
            <button
              type="button"
              onClick={() => setLightboxIndex((i) => (i + 1) % items.length)}
              aria-label="Next photo"
              className="absolute right-2 top-1/2 -translate-y-1/2 w-10 h-10 rounded-full bg-card/80 flex items-center justify-center hover:bg-card focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <ChevronRight className="w-5 h-5" aria-hidden="true" />
            </button>
            <p className="absolute bottom-2 left-1/2 -translate-x-1/2 text-xs text-background bg-foreground/60 px-2 py-1 rounded-full">
              {lightboxIndex + 1} / {items.length}
            </p>
            </>}
          </div>
          {items[lightboxIndex].caption && (
            <p className="text-sm text-muted-foreground p-3 text-center">{items[lightboxIndex].caption}</p>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}
