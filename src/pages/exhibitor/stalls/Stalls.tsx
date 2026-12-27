import { PhoneFilters } from "@/components/ui/phone-filters";
import { StackTable } from "@/components/ui/stack-table";
import { PageHeader } from "@/components/ui/page-header";
import { useMemo, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { Store, Search, Filter, Download, Map as MapIcon, List } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { StatusBadge } from "@/components/ui/status-badge";
import { LoadingState } from "@/components/ui/loading-state";
import { ErrorState } from "@/components/ui/error-state";
import { EmptyState } from "@/components/ui/empty-state";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useParticipations, type Participation } from "@/hooks/exhibitor/useParticipations";
import { useAuth } from "@/hooks/useAuth";
import { useBusiness } from "@/hooks/exhibitor/useBusiness";
import { hasExhibitorPermissionForBusiness } from "@/lib/permissions";
import { formatExhibitorCurrency } from "@/lib/exhibitorProfile";
import { getBookingBlock } from "@/lib/exhibitorKyc";
import { ParticipationStallMap } from "@/components/exhibitor/ParticipationStallMap";
import type { FocusRequest } from "@/components/floorplan/focusRequest";
import { downloadCsv, toCsv } from "@/lib/csv";

// Phase 21C (P1-3 fix): this page previously read the organizer-scoped
// useExhibitions() hook — always empty for a pure exhibitor account, exactly
// the same defect class fixed for Exhibitions/Tickets/Sales/Attendees in
// Phase 21B (see docs/PHASE_21B_EXHIBITOR_WORKFLOW_REPAIR_REPORT.md §14,
// "Known Limitations"). An exhibitor's own stalls are the ones allocated to
// their own participations (Stall.exhibitionExhibitorId), never the
// exhibition's full inventory (which would leak other exhibitors' stall
// assignments and organizer-only inventory data). The "Layout Editor" CTA,
// which called organizer-only stall create/update/delete endpoints, was
// removed along with its now-orphaned page (StallEditor.tsx) for the same
// accidental-organizer-capability reason CreateExhibition/CreateTicket were
// removed in Phase 21B.
export default function Stalls() {
  const businessQuery = useBusiness();
  // The page is for the business picked in the selector: its bookings, its KYC state and the member's role in it.
  const businessId = businessQuery.data?.id;
  const businessReady = !!businessId && !businessQuery.isSelectionRequired;
  const { data: participations, isLoading, isError, refetch } = useParticipations({ enabled: businessReady, businessId });
  const [search, setSearch] = useState("");
  const [exhibitionFilter, setExhibitionFilter] = useState("all");
  const [tab, setTab] = useState<"map" | "list" | null>(null);
  const [mapParticipationId, setMapParticipationId] = useState<string | null>(null);
  // "Show on map" from the list, until the map is left again.
  const [focusStall, setFocusStall] = useState<FocusRequest | null>(null);
  const navigate = useNavigate();
  const { user } = useAuth();
  const canManage = hasExhibitorPermissionForBusiness(user?.roles, businessId, "exhibitionExhibitor:manage");
  const bookingBlock = getBookingBlock(businessQuery.data);

  const rows = useMemo(
    () =>
      (participations ?? []).flatMap((p) =>
        (p.stalls ?? []).map((stall) => ({
          ...stall,
          participationId: p.id,
          exhibitionId: p.exhibitionId,
          exhibitionName: p.exhibition?.name ?? "Exhibition",
          participationStatus: p.status,
        }))
      ),
    [participations]
  );

  // Rejected and cancelled participations have nothing left to pick from.
  const mapParticipations = useMemo(
    () => (participations ?? []).filter((p) => p.status !== "rejected" && p.status !== "cancelled"),
    [participations]
  );

  if (businessQuery.isLoading || (businessReady && isLoading)) return <LoadingState label="Loading your stalls..." />;
  if (businessQuery.isError) return <ErrorState description="Couldn't load the active business." onRetry={() => businessQuery.refetch()} />;
  if (businessQuery.isSelectionRequired) {
    return (
      <div className="space-y-4">
        <PageHeader title="Stalls" description="Browse the stall map and see the stalls allocated to your business" />
        <div className="rounded-xl border border-border bg-muted/40 p-6 text-sm text-muted-foreground">
          Choose an active business from the selector above to see its stalls. <Link to="/exhibitor-dashboard/business" className="text-primary hover:underline">My business</Link>
        </div>
      </div>
    );
  }
  if (isError) return <ErrorState description="Could not load your stalls." onRetry={() => refetch()} />;

  const exhibitionOptions = Array.from(new Map(rows.map((r) => [r.exhibitionId, r.exhibitionName])).entries());

  const filteredStalls = rows.filter((stall) => {
    if (exhibitionFilter !== "all" && stall.exhibitionId !== exhibitionFilter) return false;
    if (search && !(stall.code ?? stall.id).toLowerCase().includes(search.toLowerCase())) return false;
    return true;
  });

  const activeTab = tab ?? (mapParticipations.length > 0 ? "map" : "list");
  const mapParticipation: Participation | undefined =
    mapParticipations.find((p) => p.id === mapParticipationId) ??
    // Prefer one that is waiting on a stall pick, then any.
    mapParticipations.find((p) => p.status === "approved") ??
    mapParticipations[0];

  const formatCurrency = formatExhibitorCurrency;

  const handleExport = () => {
    const exportRows = filteredStalls.map((stall) => ({
      stall: stall.code ?? stall.id.slice(0, 6),
      exhibition: stall.exhibitionName,
      type: stall.stallType,
      size: stall.size,
      price: Number(stall.price).toFixed(2),
      participation: stall.participationStatus,
      status: stall.status,
    }));
    const csv = toCsv(exportRows, [
      { key: "stall", label: "Stall" },
      { key: "exhibition", label: "Exhibition" },
      { key: "type", label: "Type" },
      { key: "size", label: "Size" },
      { key: "price", label: "Price" },
      { key: "participation", label: "Booking" },
      { key: "status", label: "Status" },
    ]);
    downloadCsv("exhibittix-stalls.csv", csv);
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="Stalls" description="Browse the stall map and see the stalls allocated to your business"
        actions={
          activeTab === "list" && (
            <Button variant="outline" onClick={handleExport} disabled={filteredStalls.length === 0}>
              <Download className="w-4 h-4 mr-2" />
              Export
            </Button>
          )
        }
      />

      <Tabs value={activeTab} onValueChange={(v) => { setFocusStall(null); setTab(v as "map" | "list"); }} className="space-y-4">
        <TabsList>
          <TabsTrigger value="map" className="gap-2">
            <MapIcon className="w-4 h-4" aria-hidden="true" />
            Stall map
          </TabsTrigger>
          <TabsTrigger value="list" className="gap-2">
            <List className="w-4 h-4" aria-hidden="true" />
            My stalls{rows.length > 0 ? ` (${rows.length})` : ""}
          </TabsTrigger>
        </TabsList>

        <TabsContent value="map" className="space-y-4">
          {mapParticipations.length === 0 ? (
            <EmptyState
              icon={MapIcon}
              title="No stall map yet"
              description="Apply to an exhibition and the stall map for it appears here. Once you're approved you can pick your stall right from the map."
            />
          ) : (
            <>
              {mapParticipations.length > 1 && (
                <Select value={mapParticipation?.id ?? ""} onValueChange={(id) => { setFocusStall(null); setMapParticipationId(id); }}>
                  <SelectTrigger aria-label="Exhibition" className="w-full sm:w-80">
                    <SelectValue placeholder="Choose an exhibition" />
                  </SelectTrigger>
                  <SelectContent>
                    {mapParticipations.map((p) => (
                      <SelectItem key={p.id} value={p.id}>
                        {p.exhibition?.name ?? "Exhibition"}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              )}
              {mapParticipation && (
                <ParticipationStallMap
                  key={mapParticipation.id}
                  participation={mapParticipation}
                  canManage={canManage}
                  bookingBlock={bookingBlock}
                  focusStall={focusStall}
                  onReserved={(id) => navigate("/exhibitor-dashboard/participations", { state: { openBookingFor: id } })}
                  onContinue={(id) => navigate("/exhibitor-dashboard/participations", { state: { continueBooking: id } })}
                />
              )}
            </>
          )}
        </TabsContent>

        <TabsContent value="list" className="space-y-4">
        {rows.length === 0 ? (
          <EmptyState
            icon={Store}
            title="No stalls yet"
            description="Once your application is approved and you select a stall, it will appear here."
          />
        ) : (
        <>
          <div className="flex flex-col sm:flex-row gap-3">
            <div className="relative flex-1">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
              <Input
                aria-label="Search stalls" placeholder="Search stalls..."
                className="pl-9"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
            </div>
            <PhoneFilters>
              <Select value={exhibitionFilter} onValueChange={setExhibitionFilter}>
                <SelectTrigger aria-label="Filter by exhibition" className="w-full sm:w-48">
                  <Filter className="w-4 h-4 mr-2" />
                  <SelectValue placeholder="Exhibition" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All exhibitions</SelectItem>
                  {exhibitionOptions.map(([id, name]) => (
                    <SelectItem key={id} value={id}>
                      {name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </PhoneFilters>
          </div>

          <div className="bg-card border border-border rounded-xl overflow-hidden overflow-x-auto">
            <StackTable className="w-full">
              <thead className="bg-secondary/50">
                <tr>
                  <th className="text-left p-4 text-sm font-medium">Stall</th>
                  <th className="text-left p-4 text-sm font-medium">Exhibition</th>
                  <th className="text-left p-4 text-sm font-medium">Type</th>
                  <th className="text-left p-4 text-sm font-medium">Size</th>
                  <th className="text-left p-4 text-sm font-medium">Price</th>
                  <th className="text-left p-4 text-sm font-medium">Booking</th>
                  <th className="text-left p-4 text-sm font-medium">Status</th>
                  <th className="p-4 text-right text-sm font-medium">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {filteredStalls.map((stall) => (
                  <tr key={stall.id} className="hover:bg-secondary/30">
                    <td className="p-4">
                      <div className="flex items-center gap-3">
                        <div className="w-8 h-8 rounded bg-primary/10 flex items-center justify-center">
                          <Store className="w-4 h-4 text-primary" />
                        </div>
                        <span className="font-mono font-medium">{stall.code ?? stall.id.slice(0, 6)}</span>
                      </div>
                    </td>
                    <td className="p-4 text-muted-foreground">{stall.exhibitionName}</td>
                    <td className="p-4 capitalize">{stall.stallType}</td>
                    <td className="p-4">{stall.size}</td>
                    <td className="p-4 font-medium">{formatCurrency(Number(stall.price))}</td>
                    <td className="p-4 text-muted-foreground capitalize">{stall.participationStatus.replace(/_/g, " ")}</td>
                    <td className="p-4">
                      <StatusBadge status={stall.status} />
                    </td>
                    <td className="p-4 text-right">
                      {mapParticipations.some((p) => p.id === stall.participationId) && (
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          aria-label={`Show on map, stall ${stall.code ?? stall.id.slice(0, 6)}`}
                          onClick={(e) => {
                            setMapParticipationId(stall.participationId);
                            setFocusStall({ stallId: stall.id, token: Date.now(), byKeyboard: e.detail === 0 });
                            setTab("map");
                          }}
                        >
                          <MapIcon className="mr-2 h-4 w-4" aria-hidden="true" />
                          Show on map
                        </Button>
                      )}
                    </td>
                  </tr>
                ))}
                {filteredStalls.length === 0 && (
                  <tr>
                    <td colSpan={8} className="p-6 text-center text-muted-foreground">
                      No stalls match your filters.
                    </td>
                  </tr>
                )}
              </tbody>
            </StackTable>
          </div>
        </>
        )}
        </TabsContent>
      </Tabs>
    </div>
  );
}
