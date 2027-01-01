import type { CatalogCity } from "@/lib/cityMatch";
import { eventCoverPhotoSources, pickEventCoverPhoto } from "@/lib/eventCoverPhoto";

/** The picture of a listing page's band: the city when it is about one, otherwise a photo that suits the category. */
export function bandPhoto(city: Pick<CatalogCity, "imageUrl" | "imageSmallUrl"> | null, category?: string | null): { src: string; srcSet?: string } {
  if (!city?.imageUrl) return eventCoverPhotoSources(pickEventCoverPhoto(category));
  const small = city.imageSmallUrl && city.imageSmallUrl !== city.imageUrl ? `${city.imageSmallUrl} 480w, ${city.imageUrl} 960w` : undefined;
  return { src: city.imageUrl, srcSet: small };
}
