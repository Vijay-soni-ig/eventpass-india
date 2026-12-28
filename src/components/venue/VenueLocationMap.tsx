import { useEffect, useRef, useState } from "react";
import type { Map as LeafletMap, Marker } from "leaflet";
import { MapPin } from "lucide-react";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";

interface VenueLocationMapProps {
  latitude: number;
  longitude: number;
  /** Accessible name for the map region, e.g. the venue name. */
  label: string;
  /** When set the pin can be moved by clicking the map or dragging the marker (organizer venue form). */
  onPick?: (latitude: number, longitude: number) => void;
  /** Initial zoom; the organizer picker uses a country-wide view until a pin exists. */
  zoom?: number;
  className?: string;
}

/** OpenStreetMap tiles through Leaflet. Leaflet and its CSS are imported on demand so pages that never show a
 *  map do not pay for them. The marker is a CSS pin, which avoids Leaflet's bundler-hostile default icon paths. */
export function VenueLocationMap({ latitude, longitude, label, onPick, zoom = 15, className }: VenueLocationMapProps) {
  const host = useRef<HTMLDivElement>(null);
  const map = useRef<LeafletMap | null>(null);
  const marker = useRef<Marker | null>(null);
  const pick = useRef(onPick);
  pick.current = onPick;
  const [state, setState] = useState<"loading" | "ready" | "error">("loading");

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const [{ default: L }] = await Promise.all([import("leaflet"), import("leaflet/dist/leaflet.css")]);
        if (cancelled || !host.current) return;
        const instance = L.map(host.current, { scrollWheelZoom: false, attributionControl: true }).setView([latitude, longitude], zoom);
        L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
          maxZoom: 19,
          // The site sends no referrer by default, and OpenStreetMap answers such requests with an "Access blocked" picture.
          referrerPolicy: "strict-origin-when-cross-origin",
          attribution: '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">OpenStreetMap</a> contributors',
        }).addTo(instance);
        const icon = L.divIcon({
          className: "",
          html: '<span style="display:block;width:22px;height:22px;border-radius:50% 50% 50% 0;background:hsl(var(--primary));border:3px solid hsl(var(--background));box-shadow:0 1px 4px hsl(var(--foreground) / .4);transform:rotate(-45deg)"></span>',
          iconSize: [22, 22],
          iconAnchor: [11, 22],
        });
        const pin = L.marker([latitude, longitude], { icon, draggable: Boolean(pick.current), keyboard: Boolean(pick.current), alt: label }).addTo(instance);
        if (pick.current) {
          instance.on("click", (event) => { pin.setLatLng(event.latlng); pick.current?.(event.latlng.lat, event.latlng.lng); });
          pin.on("dragend", () => { const p = pin.getLatLng(); pick.current?.(p.lat, p.lng); });
        }
        map.current = instance;
        marker.current = pin;
        setState("ready");
      } catch {
        if (!cancelled) setState("error");
      }
    })();
    return () => {
      cancelled = true;
      map.current?.remove();
      map.current = null;
      marker.current = null;
    };
    // The map is created once; position changes are applied by the effect below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!map.current || !marker.current) return;
    marker.current.setLatLng([latitude, longitude]);
    map.current.panTo([latitude, longitude]);
  }, [latitude, longitude]);

  return (
    <div className={cn("relative overflow-hidden rounded-xl border border-border bg-muted", className ?? "h-64")}>
      <div ref={host} role="region" aria-label={`Map showing ${label}`} className="h-full w-full" />
      {state === "loading" && <Skeleton className="absolute inset-0 rounded-none" />}
      {state === "error" && (
        <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 p-4 text-center text-sm text-muted-foreground">
          <MapPin className="h-6 w-6" aria-hidden="true" />
          The map could not be loaded. Use the directions link instead.
        </div>
      )}
    </div>
  );
}
