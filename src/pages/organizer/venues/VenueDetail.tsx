import { useCallback, useEffect, useState } from "react";
import { Archive } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { ErrorState } from "@/components/ui/error-state";
import { LoadingState } from "@/components/ui/loading-state";
import { api } from "@/lib/apiClient";
import { FlatSection } from "./FlatSection";
import { VenueMaps } from "./VenueMaps";
import { Hierarchy, type Building } from "./Hierarchy";
import { flatSections } from "./venueFields";

interface Props { venueId: string; canManage: boolean }

/** Everything inside one venue: buildings down to spaces, then entrances, parking, seating, facilities, availability and maintenance. */
export function VenueDetail({ venueId, canManage }: Props) {
  const [buildings, setBuildings] = useState<Building[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [showArchived, setShowArchived] = useState(false);

  const load = useCallback(async () => {
    setFailed(false);
    try {
      const data = await api.get<{ venue: { buildings: Building[] } }>(`/api/venues/${venueId}${showArchived ? "?includeArchived=1" : ""}`);
      setBuildings(data.venue.buildings);
    } catch (error) {
      setFailed(true);
      toast.error(error instanceof Error ? error.message : "Failed to load the venue");
    }
  }, [venueId, showArchived]);

  useEffect(() => { void load(); }, [load]);

  if (failed) return <ErrorState title="Could not load this venue" description="The venue details could not be loaded. Please try again." onRetry={() => void load()} />;
  if (buildings === null) return <LoadingState label="Loading venue..." />;

  return (
    <div className="mt-4 space-y-4">
      <div className="flex justify-end">
        <Button variant={showArchived ? "secondary" : "ghost"} size="sm" aria-pressed={showArchived} onClick={() => setShowArchived((v) => !v)}>
          <Archive className="mr-1.5 h-4 w-4" />{showArchived ? "Hide archived items" : "Show archived items"}
        </Button>
      </div>
      <Hierarchy venueId={venueId} buildings={buildings} canManage={canManage} showArchived={showArchived} onChanged={load} />
      <VenueMaps key={`maps-${showArchived}`} venueId={venueId} buildings={buildings} canManage={canManage} showArchived={showArchived} />
      <div className="grid gap-4 lg:grid-cols-2">
        {(Object.keys(flatSections) as Array<keyof typeof flatSections>).map((key) => (
          <FlatSection key={`${key}-${showArchived}`} venueId={venueId} config={flatSections[key]} canManage={canManage} showArchived={showArchived} />
        ))}
      </div>
    </div>
  );
}
