import { useState } from "react";
import { eventCoverPhotoSources, pickEventCoverPhoto } from "@/lib/eventCoverPhoto";
import { resolveAssetUrl } from "@/lib/utils";

/** An event's own picture, or the stock photo for its category. Decorative: the name is always beside it. */
export function EventPhoto({ src, category, className, sizes }: { src: string | null; category?: string | null; className?: string; sizes?: string }) {
  const [failed, setFailed] = useState(false);
  const own = src && !failed;
  const stock = eventCoverPhotoSources(pickEventCoverPhoto(category));
  return (
    <img
      src={own ? resolveAssetUrl(src) : stock.src}
      srcSet={own ? undefined : stock.srcSet}
      sizes={own ? undefined : sizes ?? "(min-width: 768px) 25vw, 60vw"}
      alt=""
      loading="lazy"
      decoding="async"
      onError={() => setFailed(true)}
      className={className}
    />
  );
}
