import { useMemo, useState } from "react";
import { Link, useOutletContext } from "react-router-dom";
import { Building2, Check, ExternalLink, Search, ShieldCheck, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { StatusBadge } from "@/components/ui/status-badge";
import { LoadingState } from "@/components/ui/loading-state";
import { ErrorState } from "@/components/ui/error-state";
import { EmptyState } from "@/components/ui/empty-state";
import { RejectApplicationDialog } from "@/components/organizer/exhibitions/RejectApplicationDialog";
import { toast } from "sonner";
import { useExhibitionExhibitors, useReviewApplication, useSetAutoApproval, type ExhibitionExhibitor } from "@/hooks/organizer/useExhibitionExhibitors";
import { formatShortDate } from "@/lib/dateFormat";
import { cn, resolveAssetUrl } from "@/lib/utils";
import {
  STAGE_TILES,
  STATUS_LABEL,
  STATUS_TONE,
  countExhibitorStages,
  matchesExhibitorFilters,
  sortExhibitorRows,
  stallCodes,
  type ExhibitorStage,
} from "@/lib/exhibitorList";
import type { EventWorkspaceContext } from "@/components/organizer/exhibitions/EventWorkspaceLayout";
import { businessDisplayName } from "@/lib/exhibitorBusinessName";

type Row = ExhibitionExhibitor & { stalls: NonNullable<ExhibitionExhibitor["stalls"]> };

/** A website as a link that always leaves the app, even when typed without https://. */
function websiteHref(website: string): string {
  return /^https?:\/\//i.test(website) ? website : `https://${website}`;
}

export default function Applications() {
  const { exhibition, canManageApplications } = useOutletContext<EventWorkspaceContext>();
  const { data, isLoading, isError, refetch } = useExhibitionExhibitors(exhibition.id);
  const reviewApplication = useReviewApplication(exhibition.id);
  const setAutoApproval = useSetAutoApproval(exhibition.id);
  const [stage, setStage] = useState<ExhibitorStage>("all");
  const [search, setSearch] = useState("");
  const [rejecting, setRejecting] = useState<{ id: string; name: string } | null>(null);

  const rows: Row[] = useMemo(() => sortExhibitorRows((data ?? []).map((row) => ({ ...row, stalls: row.stalls ?? [] }))), [data]);
  const counts = useMemo(() => countExhibitorStages(rows), [rows]);
  const shown = rows.filter((row) => matchesExhibitorFilters(row, search, stage));

  const handleReview = (participantId: string, status: "approved" | "rejected", reviewNote?: string) => {
    reviewApplication.mutate(
      { participantId, status, reviewNote },
      {
        onSuccess: () => {
          setRejecting(null);
          toast.success(status === "approved" ? "Approved. They can now pick a stall." : "Application rejected");
        },
        onError: (err) => toast.error(err instanceof Error ? err.message : "Couldn't update the application"),
      }
    );
  };

  if (isLoading) return <LoadingState label="Loading exhibitor applications..." />;
  if (isError) return <ErrorState title="Couldn't load exhibitor applications" description="Check your connection and try again." onRetry={() => refetch()} />;

  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <p className="text-sm text-muted-foreground">
          {counts.review > 0
            ? `${counts.review} ${counts.review === 1 ? "application needs" : "applications need"} a decision. Oldest first.`
            : "Businesses that apply to exhibit appear here."}
        </p>
        <Button asChild variant="outline" size="sm">
          <Link to={`/organizer/exhibitors?event=${encodeURIComponent(`exhibition:${exhibition.id}`)}`}>
            <ExternalLink className="mr-2 h-4 w-4" />
            Open in Exhibitors
          </Link>
        </Button>
      </div>

      {canManageApplications && (
        <div className="flex items-start justify-between gap-4 rounded-xl border border-border bg-card p-4">
          <div className="min-w-0">
            <Label htmlFor="auto-approve-verified" className="text-sm font-medium">Approve verified exhibitors automatically</Label>
            <p className="mt-1 text-sm text-muted-foreground">
              Companies with verified KYC are approved the moment they apply and can pick a stall straight away. Everyone else still waits for your decision.
            </p>
          </div>
          <Switch
            id="auto-approve-verified"
            checked={!!exhibition.autoApproveVerifiedExhibitors}
            disabled={setAutoApproval.isPending}
            onCheckedChange={(checked) =>
              setAutoApproval.mutate(checked, {
                onSuccess: () => toast.success(checked ? "Verified exhibitors will be approved automatically" : "You will review every application"),
                onError: (err) => toast.error(err instanceof Error ? err.message : "Couldn't change this setting"),
              })
            }
          />
        </div>
      )}

      <div role="group" aria-label="Filter by status" className="count-row grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
        {STAGE_TILES.map((tile) => (
          <button
            key={tile.value}
            type="button"
            aria-pressed={stage === tile.value}
            onClick={() => setStage(tile.value)}
            className={cn(
              "rounded-xl border bg-card px-4 py-3 text-left transition-colors hover:border-primary/50",
              stage === tile.value ? "border-primary ring-1 ring-primary" : "border-border"
            )}
          >
            <span className={cn("block text-xl font-bold", tile.tone)}>{counts[tile.value]}</span>
            <span className="block text-sm text-muted-foreground">{tile.label}</span>
          </button>
        ))}
      </div>

      {rows.length > 0 && (
        <div className="relative max-w-md">
          <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input className="pl-9" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search by business or stall" aria-label="Search applications" />
        </div>
      )}

      {shown.length === 0 ? (
        <EmptyState
          icon={Building2}
          title={rows.length === 0 ? "No exhibitor applications yet" : "No applications match"}
          description={rows.length === 0 ? "Once the exhibition is live, businesses can apply from its page." : "Try another search or status."}
        />
      ) : (
        <ul className="space-y-3">
          {shown.map((row) => {
            const name = businessDisplayName(row.business?.companyName);
            const logo = row.business?.logoUrl ? resolveAssetUrl(row.business.logoUrl) : null;
            return (
              <li key={row.id} className="rounded-xl border border-border bg-card p-4">
                <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                  <div className="flex min-w-0 gap-3">
                    {logo ? (
                      <img src={logo} alt="" className="h-12 w-12 shrink-0 rounded-lg border border-border object-contain" />
                    ) : (
                      <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-lg bg-muted">
                        <Building2 className="h-5 w-5 text-muted-foreground" aria-hidden />
                      </div>
                    )}
                    <div className="min-w-0 space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <h3 className="font-semibold">{name}</h3>
                        <StatusBadge status={STATUS_TONE[row.status]} label={STATUS_LABEL[row.status]} />
                      </div>
                      <p className="text-xs text-muted-foreground">
                        {[row.business?.businessType, `Applied ${formatShortDate(row.createdAt)}`].filter(Boolean).join(" · ")}
                      </p>
                      <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
                        <span className={cn("inline-flex items-center gap-1", row.business?.kycStatus === "verified" ? "text-success-ink" : "text-muted-foreground")}>
                          <ShieldCheck className="h-3.5 w-3.5" aria-hidden />
                          {row.business?.kycStatus === "verified" ? "KYC verified" : "KYC not verified yet"}
                        </span>
                        {row.business?.website && (
                          <a href={websiteHref(row.business.website)} target="_blank" rel="noopener noreferrer" className="text-primary hover:underline break-all">
                            {row.business.website}
                          </a>
                        )}
                        {row.stalls.length > 0 && <span className="text-muted-foreground">Stall {stallCodes(row)}</span>}
                      </p>
                      {row.reviewNote && <p className="text-sm text-muted-foreground">Your note: {row.reviewNote}</p>}
                    </div>
                  </div>
                  {canManageApplications && row.status === "applied" && (
                    <div className="flex shrink-0 gap-2">
                      <Button size="sm" variant="outline" onClick={() => handleReview(row.id, "approved")} disabled={reviewApplication.isPending}>
                        <Check className="w-4 h-4 mr-1" />
                        Approve
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        disabled={reviewApplication.isPending}
                        className="text-destructive"
                        onClick={() => setRejecting({ id: row.id, name })}
                      >
                        <X className="w-4 h-4 mr-1" />
                        Reject
                      </Button>
                    </div>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      )}

      <RejectApplicationDialog
        businessName={rejecting?.name ?? null}
        pending={reviewApplication.isPending}
        onCancel={() => setRejecting(null)}
        onConfirm={(note) => { if (rejecting) handleReview(rejecting.id, "rejected", note); }}
      />
    </div>
  );
}
