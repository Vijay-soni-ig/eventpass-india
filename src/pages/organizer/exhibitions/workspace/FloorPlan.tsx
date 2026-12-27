import { useOutletContext, useSearchParams } from "react-router-dom";
import { LiveStallMap } from "@/components/organizer/floorplan/LiveStallMap";
import { useMemo, useState } from "react";
import { floorPlanView, type FloorPlanView } from "@/lib/floorPlanPage";
import { ImagePlus, Square } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { LoadingState } from "@/components/ui/loading-state";
import { ErrorState } from "@/components/ui/error-state";
import { EmptyState } from "@/components/ui/empty-state";
import { toast } from "sonner";
import { FloorPlanEditor, type ReplaceBackground } from "@/components/organizer/floorplan/FloorPlanEditor";
import { HallBar } from "@/components/organizer/floorplan/HallBar";
import PublishedFloorPlan from "@/components/PublishedFloorPlan";
import { useUploadFloorPlan } from "@/hooks/exhibitor/useExhibitions";
import { useLiveStalls } from "@/hooks/organizer/useLiveStalls";
import {
  useHalls,
  useFloorPlans,
  useFloorPlan,
  useCreateFloorPlan,
  useUpdateFloorPlan,
} from "@/hooks/organizer/useFloorPlanLayout";
import type { PublicFloorPlan } from "@/hooks/usePublicExhibitions";
import type { Stall } from "@/types/exhibitor";
import type { EventWorkspaceContext } from "@/components/organizer/exhibitions/EventWorkspaceLayout";
import { resolveAssetUrl } from "@/lib/utils";
import { PdfConversionError, isPdfFile, pdfFirstPageToImage } from "@/lib/pdfToImage";

async function getFloorPlanCanvasSize(file: File): Promise<{ width: number; height: number }> {
  const objectUrl = URL.createObjectURL(file);
  try {
    const dimensions = await new Promise<{ width: number; height: number }>((resolve, reject) => {
      const image = new Image();
      image.onload = () => resolve({ width: image.naturalWidth, height: image.naturalHeight });
      image.onerror = () => reject(new Error("Unable to read the uploaded floor plan image dimensions."));
      image.src = objectUrl;
    });

    // Keep the editor responsive for very large source images while preserving
    // the uploaded plan's aspect ratio.
    const maxDimension = 1600;
    const scale = Math.min(1, maxDimension / Math.max(dimensions.width, dimensions.height));
    return {
      width: Math.max(1, Math.round(dimensions.width * scale)),
      height: Math.max(1, Math.round(dimensions.height * scale)),
    };
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

// Used when the organizer starts without a venue image: a landscape canvas
// that matches the proportions of a typical exhibition hall.
const BLANK_CANVAS = { width: 1600, height: 1000 } as const;

function nextDraftFloorPlanName(existingNames: string[]): string {
  const base = "Main Floor Plan";
  if (!existingNames.includes(base)) return base;

  let index = 2;
  while (existingNames.includes(`${base} - Draft ${index}`)) index += 1;
  return `${base} - Draft ${index}`;
}

export default function FloorPlan() {
  const { exhibition, canManageStalls, canEdit } = useOutletContext<EventWorkspaceContext>();
  const uploadFloorPlan = useUploadFloorPlan(exhibition.id);
  const createFloorPlan = useCreateFloorPlan(exhibition.id);
  const { data: halls, isLoading: hallsLoading, isError: hallsError, refetch: refetchHalls } = useHalls(exhibition.id);
  const { data: floorPlans, refetch: refetchFloorPlans } = useFloorPlans(exhibition.id);

  // The selected hall lives in the URL (?hall=) so a hall can be linked to and survives a reload.
  const [searchParams, setSearchParams] = useSearchParams();
  const selectedHall = halls?.find((hall) => hall.id === searchParams.get("hall")) ?? halls?.[0];
  const setParam = (key: string, value: string) =>
    setSearchParams(
      (previous) => {
        const next = new URLSearchParams(previous);
        next.set(key, value);
        return next;
      },
      { replace: true }
    );
  const selectHall = (hallId: string) => setParam("hall", hallId);

  // Every hall has its own draft and live plan.
  const hallPlans = useMemo(() => (floorPlans ?? []).filter((plan) => plan.hallId === selectedHall?.id), [floorPlans, selectedHall?.id]);
  const draftFloorPlanId = hallPlans.find((plan) => plan.status === "draft")?.id ?? "";
  const updateDraftFloorPlan = useUpdateFloorPlan(exhibition.id, draftFloorPlanId);
  const stalls = exhibition.stalls ?? [];

  // A stall can sit in only one hall, so stalls other halls already hold are not offered here.
  const stallsElsewhere = useMemo(() => {
    const hallOf = new Map<string, string>();
    for (const hall of halls ?? []) {
      if (hall.id !== selectedHall?.id) for (const id of hall.stallIds) hallOf.set(id, hall.name);
    }
    return hallOf;
  }, [halls, selectedHall?.id]);
  const hallStalls = stalls.filter((stall) => !stallsElsewhere.has(stall.id));
  const allStallCodes = stalls.map((stall) => stall.code).filter((code): code is string => !!code);

  // The exhibition-wide uploaded image is a legacy single-plan fallback; only the first hall may use it.
  const isFirstHall = !halls?.length || halls[0].id === selectedHall?.id;
  const noPlansAnywhere = (floorPlans?.length ?? 0) === 0;

  // The view (?view=) lives in the URL too; Live falls back to the editor in a hall with nothing published.
  const hasPublished = hallPlans.some((plan) => plan.status === "published");
  const tab = floorPlanView(searchParams.get("view"), hasPublished);
  const setTab = (view: FloorPlanView) => setParam("view", view);
  const [preparingEditor, setPreparingEditor] = useState(false);

  const handleFloorPlanUpload: ReplaceBackground = async (picked, options) => {
    setPreparingEditor(true);
    let version: number | null = null;
    try {
      // A PDF is converted to an image here; only images are ever uploaded to the server.
      let file = picked;
      if (isPdfFile(picked)) {
        const converted = await pdfFirstPageToImage(picked);
        file = converted.file;
        if (converted.pageCount > 1) toast.info(`Using page 1 of ${converted.pageCount} from the PDF.`);
      }
      const exhibitionAfterUpload = await uploadFloorPlan.mutateAsync(file);
      const uploadedBackgroundUrl = exhibitionAfterUpload.floorPlanUrl;

      if (!uploadedBackgroundUrl) {
        throw new Error("Floor plan uploaded, but no background URL was returned.");
      }

      // Uploading the image is also the entry point to the structured editor.
      // Reuse this hall's existing draft so an image replacement never destroys
      // mapped stalls. If only a published plan exists, create a new draft instead.
      const hallId = selectedHall?.id;
      const latestPlans = ((await refetchFloorPlans()).data ?? []).filter((plan) => plan.hallId === hallId);
      const existingDraft = latestPlans.find((plan) => plan.status === "draft");

      if (existingDraft) {
        const updated = await updateDraftFloorPlan.mutateAsync({
          expectedVersion: existingDraft.version,
          backgroundUrl: uploadedBackgroundUrl,
          ...(options?.fit ? { backgroundFit: options.fit } : {}),
        });
        version = updated.version;
      } else {
        const dimensions = await getFloorPlanCanvasSize(file);
        const name = nextDraftFloorPlanName(latestPlans.map((plan) => plan.name));

        await createFloorPlan.mutateAsync({
          hallId,
          name,
          canvasWidth: dimensions.width,
          canvasHeight: dimensions.height,
          backgroundUrl: uploadedBackgroundUrl,
        });
      }

      setTab("editor");
      await refetchFloorPlans();
      toast.success(existingDraft ? "Background updated." : "Floor plan created. Place your stalls next.");
    } catch (err) {
      toast.error(err instanceof PdfConversionError || err instanceof Error ? err.message : "Failed to prepare the floor plan editor");
    } finally {
      setPreparingEditor(false);
    }
    return version;
  };

  const handleStartBlank = () => {
    createFloorPlan.mutate(
      {
        hallId: selectedHall?.id,
        name: "Main Floor Plan",
        canvasWidth: BLANK_CANVAS.width,
        canvasHeight: BLANK_CANVAS.height,
        // An image uploaded earlier for this exhibition is reused rather than ignored,
        // but only when nothing has been built yet (never carried into a new hall).
        backgroundUrl: noPlansAnywhere ? exhibition.floorPlanUrl || null : null,
      },
      {
        onSuccess: () => toast.success("Floor plan created. Place your stalls next."),
        onError: (err) => toast.error(err instanceof Error ? err.message : "Failed to create the floor plan"),
      }
    );
  };

  if (hallsLoading) return <LoadingState label="Loading halls..." />;
  if (hallsError) {
    return <ErrorState title="Failed to load halls" description="The exhibition's halls could not be loaded." onRetry={() => refetchHalls()} />;
  }

  const hallBar =
    halls && halls.length > 0 ? (
      <HallBar exhibitionId={exhibition.id} halls={halls} selectedId={selectedHall?.id} onSelect={selectHall} canEdit={canEdit} />
    ) : null;

  // Nothing exists for this hall yet: show one clear starting point instead of an empty editor.
  if (floorPlans && hallPlans.length === 0) {
    return (
      <div className="space-y-4">
        {hallBar}
        {canEdit ? (
          <StartFloorPlan
            hallName={halls && halls.length > 1 ? selectedHall?.name : undefined}
            hasStalls={hallStalls.length > 0}
            hasExistingImage={!!exhibition.floorPlanUrl && noPlansAnywhere}
            canUpload={canManageStalls}
            busy={preparingEditor || uploadFloorPlan.isPending || createFloorPlan.isPending}
            uploading={preparingEditor || uploadFloorPlan.isPending}
            onUpload={handleFloorPlanUpload}
            onStartBlank={handleStartBlank}
          />
        ) : (
          <EmptyState
            title="No floor plan yet"
            description="The organizer hasn't created a floor plan for this hall yet."
          />
        )}
      </div>
    );
  }

  const hasDraft = !!draftFloorPlanId;

  return (
    <div className="space-y-4">
      {hallBar}

      <Tabs value={tab} onValueChange={(v) => setTab(v as FloorPlanView)}>
        <TabsList>
          <TabsTrigger value="editor">Editor</TabsTrigger>
          <TabsTrigger value="preview">Preview</TabsTrigger>
          {hasPublished && <TabsTrigger value="live">Live</TabsTrigger>}
        </TabsList>

        <TabsContent value={tab} className="mt-4 space-y-4">
          {tab === "editor" ? (
            <FloorPlanEditor
              exhibitionId={exhibition.id}
              eventId={exhibition.eventId}
              hallId={selectedHall?.id}
              stalls={hallStalls}
              allStallCodes={allStallCodes}
              stallsElsewhere={stalls.filter((stall) => stallsElsewhere.has(stall.id)).map((stall) => ({ code: stall.code, hall: stallsElsewhere.get(stall.id)! }))}
              canEdit={canEdit}
              canManageStalls={canManageStalls}
              onReplaceBackground={canManageStalls ? handleFloorPlanUpload : undefined}
              replacingBackground={preparingEditor || uploadFloorPlan.isPending}
            />
          ) : tab === "live" ? (
            <LiveStallMap exhibitionId={exhibition.id} hall={selectedHall} exhibitionName={exhibition.name} />
          ) : (
            <>
              {hasDraft && (
                <div className="flex flex-wrap items-center justify-between gap-2 text-sm bg-warning/10 text-warning-ink border border-warning/20 rounded-lg p-3">
                  <span>
                    {hasPublished
                      ? "This is your draft as visitors will see it once you publish. Until then they see the published plan."
                      : "This is your draft as visitors will see it once you publish. Nothing is published yet."}
                  </span>
                  <Button size="sm" variant="outline" onClick={() => setTab("editor")}>
                    Continue editing
                  </Button>
                </div>
              )}
              <FloorPlanPreview
                exhibitionId={exhibition.id}
                planId={draftFloorPlanId || hallPlans.find((plan) => plan.status === "published")?.id}
                exhibitionName={exhibition.name}
                hall={selectedHall}
                stalls={stalls}
              />
            </>
          )}
        </TabsContent>
      </Tabs>
    </div>
  );
}

function StartFloorPlan({
  hallName,
  hasStalls,
  hasExistingImage,
  canUpload,
  busy,
  uploading,
  onUpload,
  onStartBlank,
}: {
  /** Set when the exhibition has several halls, so it is clear which one this is for. */
  hallName?: string;
  hasStalls: boolean;
  hasExistingImage: boolean;
  canUpload: boolean;
  busy: boolean;
  uploading: boolean;
  onUpload: (file: File) => void;
  onStartBlank: () => void;
}) {
  return (
    <div className="bg-card border border-border rounded-xl p-6 space-y-5">
      <div>
        <h2 className="font-semibold text-lg">{hallName ? `Create the floor plan for ${hallName}` : "Create your floor plan"}</h2>
        <p className="text-sm text-muted-foreground mt-1">
          A floor plan shows exhibitors and visitors where each stall is, and lets approved exhibitors pick their stall on
          the map. It takes three steps: add a background, place your stalls, then publish.
        </p>
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        {canUpload && (
          <div className="border border-border rounded-lg p-4 space-y-3">
            <div className="flex items-center gap-2 font-medium">
              <ImagePlus className="w-4 h-4 text-primary" />
              Upload a venue plan
            </div>
            <p className="text-sm text-muted-foreground">
              Use the venue's floor plan (PNG, JPG, WebP or PDF) as the background so stalls line up with the real layout.
            </p>
            <Button asChild disabled={busy}>
              <label className="cursor-pointer">
                {uploading ? "Opening editor..." : "Upload plan"}
                <input
                  type="file"
                  accept="image/png,image/jpeg,image/webp,application/pdf"
                  className="hidden"
                  disabled={busy}
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    if (file) onUpload(file);
                    e.target.value = "";
                  }}
                />
              </label>
            </Button>
          </div>
        )}
        <div className="border border-border rounded-lg p-4 space-y-3">
          <div className="flex items-center gap-2 font-medium">
            <Square className="w-4 h-4 text-primary" />
            {hasExistingImage ? "Start from the uploaded image" : "Start with a blank canvas"}
          </div>
          <p className="text-sm text-muted-foreground">
            {hasExistingImage
              ? "Reuse the floor plan image already uploaded for this exhibition."
              : "No venue drawing yet? Lay the stalls out on an empty canvas. You can add a background later."}
          </p>
          <Button variant="outline" onClick={onStartBlank} disabled={busy}>
            {hasExistingImage ? "Use uploaded image" : "Start blank"}
          </Button>
        </div>
      </div>
      {!hasStalls && (
        <p className="text-xs text-warning-ink">
          This exhibition has no stalls yet. You can set up the plan now and place stalls once they are created.
        </p>
      )}
    </div>
  );
}

/**
 * Read-only "what exhibitors and visitors see" view for the organizer, reusing PublishedFloorPlan (the same component
 * the public exhibition page and the exhibitor's map picker render). It shows the hall's draft when there is one, so
 * the organizer can check it before publishing, otherwise the published plan. No `onApply` is passed, so it renders
 * without an apply action.
 */
function FloorPlanPreview({
  exhibitionId,
  planId,
  exhibitionName,
  hall,
  stalls,
}: {
  exhibitionId: string;
  planId?: string;
  hall?: { id: string; name: string };
  exhibitionName: string;
  stalls: Stall[];
}) {
  const { data: detail, isLoading, isError, error, refetch } = useFloorPlan(exhibitionId, planId);
  // Who has each stall and when it was taken: names on the booths, and the sell-out replay. Optional: without it the
  // preview simply has neither.
  const { data: live } = useLiveStalls(exhibitionId, true, false);
  const liveById = useMemo(() => new Map((live?.stalls ?? []).map((stall) => [stall.id, stall])), [live]);
  const sellOut = useMemo(
    () => new Map((live?.stalls ?? []).filter((stall) => stall.status !== "available").map((stall) => [stall.id, stall.takenAt ?? null])),
    [live]
  );

  if (planId && isLoading) return <LoadingState label="Loading floor plan..." />;
  if (isError) {
    return (
      <ErrorState
        title="Failed to load floor plan"
        description={error instanceof Error ? error.message : "The floor plan could not be loaded."}
        onRetry={() => refetch()}
      />
    );
  }

  if (!planId || !detail) {
    return <EmptyState title="Nothing to preview yet" description="Place stalls in the Editor tab to see the plan as visitors will." />;
  }

  const stallsById = new Map(stalls.map((s) => [s.id, s]));

  const publicFloorPlan: PublicFloorPlan = {
    id: detail.floorPlan.id,
    exhibitionId,
    name: detail.floorPlan.name,
    ...(hall ? { hall: { id: hall.id, name: hall.name } } : {}),
    backgroundUrl: resolveAssetUrl(detail.floorPlan.backgroundUrl),
    canvasWidth: detail.floorPlan.canvasWidth,
    canvasHeight: detail.floorPlan.canvasHeight,
    publishedAt: detail.floorPlan.publishedAt,
    elements: detail.elements ?? [],
    objects: detail.objects
      .map((object) => {
        const stall = stallsById.get(object.stallId);
        if (!stall) return null;
        return {
          id: object.id,
          stallId: object.stallId,
          x: object.x,
          y: object.y,
          width: object.width,
          height: object.height,
          rotation: object.rotation,
          zIndex: object.zIndex,
          labelVisible: object.labelVisible,
          stall: {
            id: stall.id,
            code: stall.code,
            stallType: stall.stallType,
            price: stall.price,
            status: stall.status,
            ...(liveById.get(stall.id)?.exhibitorName ? { exhibitor: { name: liveById.get(stall.id)!.exhibitorName!, logoUrl: null } } : {}),
          },
        };
      })
      .filter((o): o is NonNullable<typeof o> => o !== null),
  };

  return <PublishedFloorPlan floorPlan={publicFloorPlan} exhibitionTitle={exhibitionName} sellOut={sellOut} countViews={false} />;
}
