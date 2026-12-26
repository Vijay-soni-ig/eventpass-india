import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/apiClient";

export type FloorPlanStatus = "draft" | "published" | "archived";

export interface ExhibitionHall {
  id: string;
  exhibitionId: string;
  name: string;
  sortOrder: number;
  publishedPlanId: string | null;
  draftPlanId: string | null;
  /** Stalls placed on this hall's draft or published plan; a stall can be in only one hall. */
  stallIds: string[];
  createdAt: string;
  updatedAt: string;
}

export type BackgroundFit = "contain" | "cover" | "stretch";

export interface FloorPlan {
  id: string;
  exhibitionId: string;
  hallId: string;
  name: string;
  status: FloorPlanStatus;
  version: number;
  backgroundUrl: string | null;
  /** How the background is shown: opacity 5-100 %, brightness 40-160 % (100 = unchanged), fit mode. */
  backgroundOpacity?: number;
  backgroundBrightness?: number;
  backgroundFit?: BackgroundFit;
  /** Real length of one canvas unit in metres (decimal string from the API), or null when not calibrated. */
  scaleMetresPerUnit?: string | number | null;
  canvasWidth: string | number;
  canvasHeight: string | number;
  publishedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

/** How often the hall's published map was looked at, and how often of those in 3D. */
export interface MapViews {
  total: number;
  in3d: number;
}

export interface FloorPlanObject {
  id: string;
  floorPlanId: string;
  stallId: string;
  x: string | number;
  y: string | number;
  width: string | number;
  height: string | number;
  rotation: string | number;
  zIndex: number;
  labelVisible: boolean;
  createdAt: string;
  updatedAt: string;
}

export type FloorPlanElementType = "aisle" | "entrance" | "exit" | "stage" | "restroom" | "food" | "info" | "pillar" | "label";

export interface FloorPlanElement {
  id: string;
  floorPlanId: string;
  type: FloorPlanElementType;
  label: string | null;
  x: string | number;
  y: string | number;
  width: string | number;
  height: string | number;
  rotation: string | number;
  zIndex: number;
  createdAt: string;
  updatedAt: string;
}

export interface ElementInput {
  /** Supplying an id lets an undo put a removed element back under its old id. */
  id?: string;
  type: FloorPlanElementType;
  label?: string | null;
  x: number;
  y: number;
  width: number;
  height: number;
  rotation?: number;
  zIndex?: number;
}

export interface ElementUpdate {
  elementId: string;
  type?: FloorPlanElementType;
  label?: string | null;
  x?: number;
  y?: number;
  width?: number;
  height?: number;
  rotation?: number;
  zIndex?: number;
}

export interface CreateFloorPlanInput {
  /** Omit for the exhibition's first hall (created on demand as "Main Hall"). */
  hallId?: string;
  name: string;
  canvasWidth: number;
  canvasHeight: number;
  backgroundUrl?: string | null;
  backgroundOpacity?: number;
  backgroundBrightness?: number;
  backgroundFit?: BackgroundFit;
  scaleMetresPerUnit?: number | null;
}

export interface UpdateFloorPlanInput {
  expectedVersion: number;
  name?: string;
  canvasWidth?: number;
  canvasHeight?: number;
  backgroundUrl?: string | null;
  backgroundOpacity?: number;
  backgroundBrightness?: number;
  backgroundFit?: BackgroundFit;
  scaleMetresPerUnit?: number | null;
}

export interface FloorPlanObjectInput {
  expectedVersion: number;
  stallId: string;
  x: number;
  y: number;
  width: number;
  height: number;
  rotation?: number;
  zIndex?: number;
  labelVisible?: boolean;
}

export type UpdateFloorPlanObjectInput = Partial<Omit<FloorPlanObjectInput, "expectedVersion">>;

function listKey(exhibitionId: string) {
  return ["floor-plan-layouts", exhibitionId] as const;
}

function detailKey(exhibitionId: string, floorPlanId: string) {
  return ["floor-plan-layouts", exhibitionId, floorPlanId] as const;
}

export function floorPlanDetailKey(exhibitionId: string, floorPlanId: string) {
  return detailKey(exhibitionId, floorPlanId);
}

// Halls share the plans' query-key prefix, so every plan mutation (create, place,
// publish, clone...) also refreshes the hall list's live/draft markers.
function hallsKey(exhibitionId: string) {
  return ["floor-plan-layouts", exhibitionId, "halls"] as const;
}

export function useHalls(exhibitionId: string | undefined) {
  return useQuery({
    queryKey: hallsKey(exhibitionId ?? ""),
    queryFn: () => api.get<{ halls: ExhibitionHall[] }>(`/api/exhibitions/${exhibitionId}/halls`).then((r) => r.halls),
    enabled: !!exhibitionId,
  });
}

export function useCreateHall(exhibitionId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (name: string) =>
      api.post<{ hall: { id: string; name: string } }>(`/api/exhibitions/${exhibitionId}/halls`, { name }).then((r) => r.hall),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: hallsKey(exhibitionId) }),
  });
}

export function useUpdateHall(exhibitionId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ hallId, ...data }: { hallId: string; name?: string; sortOrder?: number }) =>
      api.patch<{ ok: true }>(`/api/exhibitions/${exhibitionId}/halls/${hallId}`, data),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: hallsKey(exhibitionId) }),
  });
}

export function useDeleteHall(exhibitionId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (hallId: string) => api.delete(`/api/exhibitions/${exhibitionId}/halls/${hallId}`),
    // Deleting a hall removes its plans too, so refresh everything under this exhibition.
    onSuccess: () => queryClient.invalidateQueries({ queryKey: listKey(exhibitionId) }),
  });
}

export function useFloorPlans(exhibitionId: string | undefined) {
  return useQuery({
    queryKey: listKey(exhibitionId ?? ""),
    queryFn: () =>
      api
        .get<{ floorPlans: FloorPlan[] }>(`/api/exhibitions/${exhibitionId}/floor-plan-layouts`)
        .then((r) => r.floorPlans),
    enabled: !!exhibitionId,
  });
}

export function useFloorPlan(exhibitionId: string | undefined, floorPlanId: string | undefined) {
  return useQuery({
    queryKey: detailKey(exhibitionId ?? "", floorPlanId ?? ""),
    queryFn: () =>
      api.get<{ floorPlan: FloorPlan; objects: FloorPlanObject[]; elements: FloorPlanElement[]; mapViews?: MapViews }>(
        `/api/exhibitions/${exhibitionId}/floor-plan-layouts/${floorPlanId}`
      ),
    enabled: !!exhibitionId && !!floorPlanId,
  });
}

function invalidateBoth(
  queryClient: ReturnType<typeof useQueryClient>,
  exhibitionId: string,
  floorPlanId?: string
) {
  queryClient.invalidateQueries({ queryKey: listKey(exhibitionId) });
  if (floorPlanId) {
    queryClient.invalidateQueries({ queryKey: detailKey(exhibitionId, floorPlanId) });
  }
}

export function useCreateFloorPlan(exhibitionId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (data: CreateFloorPlanInput) =>
      api
        .post<{ floorPlan: FloorPlan }>(`/api/exhibitions/${exhibitionId}/floor-plan-layouts`, data)
        .then((r) => r.floorPlan),
    onSuccess: () => invalidateBoth(queryClient, exhibitionId),
  });
}

// Note: the server's PATCH handler currently replies with `{ ok: true }`
// rather than echoing the updated floor plan, so callers should rely on the
// query invalidation below (not the mutation's return value) to see fresh
// data.
export function useUpdateFloorPlan(exhibitionId: string, floorPlanId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (data: UpdateFloorPlanInput) =>
      api.patch<{ ok: true; version: number }>(`/api/exhibitions/${exhibitionId}/floor-plan-layouts/${floorPlanId}`, data),
    onSuccess: () => invalidateBoth(queryClient, exhibitionId, floorPlanId),
    onError: () => invalidateBoth(queryClient, exhibitionId, floorPlanId),
  });
}

// Draft writes carry the plan version they expect. Two quick edits (for example leaving one
// form field and then another) would otherwise send the second with the version from before
// the first finished, and the server would reject it as a conflict. So writes to one plan go
// out one at a time, and each uses at least the version the previous one produced.
const writeQueues = new Map<string, Promise<unknown>>();
const knownVersions = new Map<string, number>();

function serialWrite<T>(planId: string, callerVersion: number, send: (version: number) => Promise<T>): Promise<T> {
  const previous = writeQueues.get(planId) ?? Promise.resolve();
  const run = previous
    .catch(() => undefined)
    .then(async () => {
      const known = knownVersions.get(planId);
      const version = known !== undefined ? Math.max(known, callerVersion) : callerVersion;
      const result = await send(version);
      const next = (result as { version?: number } | null | undefined)?.version;
      if (typeof next === "number") knownVersions.set(planId, next);
      else knownVersions.delete(planId);
      return result;
    });
  writeQueues.set(planId, run);
  void run.catch(() => undefined).then(() => {
    if (writeQueues.get(planId) === run) writeQueues.delete(planId);
  });
  return run;
}

export interface ApplyScaleInput {
  pricePerSqm?: number;
  roundTo?: number;
  setSizeLabels?: boolean;
  /** Limit to these stalls; default is every stall on the plan. */
  stallIds?: string[];
}

/** Prices stalls by floor area and/or writes size labels from the drawing, using the plan's scale. */
export function useApplyPlanScale(exhibitionId: string, floorPlanId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (data: ApplyScaleInput) =>
      api.post<{ updated: number; skipped: Array<{ id: string; code: string | null; reason: string }>; scaleMetresPerUnit: number }>(
        `/api/exhibitions/${exhibitionId}/floor-plan-layouts/${floorPlanId}/apply-scale`,
        data
      ),
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: ["exhibitions"] });
      queryClient.invalidateQueries({ queryKey: ["exhibitions", exhibitionId] });
    },
  });
}

export function useAddFloorPlanObject(exhibitionId: string, floorPlanId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (data: FloorPlanObjectInput) =>
      api
        .post<{ object: FloorPlanObject }>(
          `/api/exhibitions/${exhibitionId}/floor-plan-layouts/${floorPlanId}/objects`,
          data
        )
        .then((r) => r.object),
    onSuccess: () => invalidateBoth(queryClient, exhibitionId, floorPlanId),
    onError: () => invalidateBoth(queryClient, exhibitionId, floorPlanId),
  });
}

// Same caveat as useUpdateFloorPlan: the server replies `{ ok: true }` for
// object updates too, so consumers should read the refetched `useFloorPlan`
// data rather than this mutation's return value.
export function useUpdateFloorPlanObject(exhibitionId: string, floorPlanId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ objectId, expectedVersion, ...data }: { objectId: string; expectedVersion: number } & UpdateFloorPlanObjectInput) =>
      serialWrite(floorPlanId, expectedVersion, (version) =>
        api.patch<{ ok: true; version: number }>(
          `/api/exhibitions/${exhibitionId}/floor-plan-layouts/${floorPlanId}/objects/${objectId}`,
          { expectedVersion: version, ...data }
        )
      ),
    onSuccess: () => invalidateBoth(queryClient, exhibitionId, floorPlanId),
    onError: () => invalidateBoth(queryClient, exhibitionId, floorPlanId),
  });
}

export function useDeleteFloorPlanObject(exhibitionId: string, floorPlanId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ objectId, expectedVersion }: { objectId: string; expectedVersion: number }) =>
      serialWrite(floorPlanId, expectedVersion, (version) =>
        api.delete(`/api/exhibitions/${exhibitionId}/floor-plan-layouts/${floorPlanId}/objects/${objectId}?version=${version}`)
      ),
    onSuccess: () => invalidateBoth(queryClient, exhibitionId, floorPlanId),
    onError: () => invalidateBoth(queryClient, exhibitionId, floorPlanId),
  });
}

export interface BulkFloorPlanObjectInput {
  stallId: string;
  x: number;
  y: number;
  width: number;
  height: number;
  rotation?: number;
  zIndex?: number;
  labelVisible?: boolean;
}

// Places many stalls atomically (one request, one version bump).
export function useBulkAddFloorPlanObjects(exhibitionId: string, floorPlanId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (data: { expectedVersion: number; objects: BulkFloorPlanObjectInput[] }) =>
      serialWrite(floorPlanId, data.expectedVersion, (version) =>
        api.post<{ created: number; version: number }>(
          `/api/exhibitions/${exhibitionId}/floor-plan-layouts/${floorPlanId}/objects/bulk`,
          { ...data, expectedVersion: version }
        )
      ),
    onSuccess: () => invalidateBoth(queryClient, exhibitionId, floorPlanId),
    onError: () => invalidateBoth(queryClient, exhibitionId, floorPlanId),
  });
}

export interface GenerateStallsInput {
  expectedVersion: number;
  prefix: string;
  startNumber: number;
  padding: number;
  count: number;
  stallType: "premium" | "standard" | "basic" | "corner" | "island";
  size?: string;
  price: number;
  x: number;
  y: number;
  width: number;
  height: number;
  columns: number;
  gap: number;
}

// Creates new stalls AND places them on the plan in one atomic step. The stalls
// belong to the exhibition (not just the plan), so the exhibition queries that
// carry `stalls` are refreshed as well.
export function useGenerateStalls(exhibitionId: string, floorPlanId: string) {
  const queryClient = useQueryClient();
  const refresh = () => {
    invalidateBoth(queryClient, exhibitionId, floorPlanId);
    queryClient.invalidateQueries({ queryKey: ["exhibitions"] });
    queryClient.invalidateQueries({ queryKey: ["exhibitions", exhibitionId] });
  };
  return useMutation({
    mutationFn: (data: GenerateStallsInput) =>
      serialWrite(floorPlanId, data.expectedVersion, (version) =>
        api.post<{ created: number; version: number; stallIds: string[] }>(
          `/api/exhibitions/${exhibitionId}/floor-plan-layouts/${floorPlanId}/generate-stalls`,
          { ...data, expectedVersion: version }
        )
      ),
    onSuccess: refresh,
    onError: refresh,
  });
}

export interface DrawnStallInput {
  code: string;
  stallType: GenerateStallsInput["stallType"];
  size?: string;
  price: number;
  x: number;
  y: number;
  width: number;
  height: number;
  rotation?: number;
}

/** Where an existing stall goes on the plan. */
export interface StallPlacement {
  stallId: string;
  x: number;
  y: number;
  width: number;
  height: number;
  rotation: number;
}

// Creates stalls the organizer drew on the plan, each with its own code and shape,
// and places them in one atomic step (same refresh behaviour as useGenerateStalls).
export function useDrawStalls(exhibitionId: string, floorPlanId: string) {
  const queryClient = useQueryClient();
  const refresh = () => {
    invalidateBoth(queryClient, exhibitionId, floorPlanId);
    queryClient.invalidateQueries({ queryKey: ["exhibitions"] });
    queryClient.invalidateQueries({ queryKey: ["exhibitions", exhibitionId] });
  };
  return useMutation({
    mutationFn: (data: { expectedVersion: number; stalls: DrawnStallInput[]; placeExisting?: StallPlacement[]; scaleMetresPerUnit?: number }) =>
      serialWrite(floorPlanId, data.expectedVersion, (version) =>
        api.post<{ created: number; version: number; stallIds: string[]; placedStallIds?: string[]; moved?: StallPlacement[]; scaleSet: boolean }>(
          `/api/exhibitions/${exhibitionId}/floor-plan-layouts/${floorPlanId}/draw-stalls`,
          { ...data, expectedVersion: version }
        )
      ),
    onSuccess: refresh,
    onError: refresh,
  });
}

/** Takes back a draw-stalls call (an import, a paste): deletes those stalls, only while the plan is still at the version that call produced. */
export function useUndoDrawStalls(exhibitionId: string, floorPlanId: string) {
  const queryClient = useQueryClient();
  const refresh = () => {
    invalidateBoth(queryClient, exhibitionId, floorPlanId);
    queryClient.invalidateQueries({ queryKey: ["exhibitions"] });
    queryClient.invalidateQueries({ queryKey: ["exhibitions", exhibitionId] });
  };
  return useMutation({
    mutationFn: (data: { expectedVersion: number; stallIds: string[]; unplaceStallIds?: string[]; restore?: StallPlacement[]; clearScale?: boolean }) =>
      serialWrite(floorPlanId, data.expectedVersion, () =>
        api.post<{ removed: number; unplaced: number; restored: number; version: number }>(`/api/exhibitions/${exhibitionId}/floor-plan-layouts/${floorPlanId}/undo-draw-stalls`, data)
      ),
    onSuccess: refresh,
    onError: refresh,
  });
}

export interface BulkObjectUpdate {
  objectId: string;
  x?: number;
  y?: number;
  width?: number;
  height?: number;
  rotation?: number;
  zIndex?: number;
  labelVisible?: boolean;
}

// Moves/aligns several placed stalls at once (one request, one version bump).
export function useBulkUpdateFloorPlanObjects(exhibitionId: string, floorPlanId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (data: { expectedVersion: number; updates: BulkObjectUpdate[] }) =>
      serialWrite(floorPlanId, data.expectedVersion, (version) =>
        api.post<{ ok: true; updated: number; version: number }>(
          `/api/exhibitions/${exhibitionId}/floor-plan-layouts/${floorPlanId}/objects/bulk-update`,
          { ...data, expectedVersion: version }
        )
      ),
    onSuccess: () => invalidateBoth(queryClient, exhibitionId, floorPlanId),
    onError: () => invalidateBoth(queryClient, exhibitionId, floorPlanId),
  });
}

// Removes several stalls from the plan at once; the stalls themselves are kept.
export function useBulkDeleteFloorPlanObjects(exhibitionId: string, floorPlanId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (data: { expectedVersion: number; objectIds: string[] }) =>
      serialWrite(floorPlanId, data.expectedVersion, (version) =>
        api.post<{ ok: true; deleted: number; version: number }>(
          `/api/exhibitions/${exhibitionId}/floor-plan-layouts/${floorPlanId}/objects/bulk-delete`,
          { ...data, expectedVersion: version }
        )
      ),
    onSuccess: () => invalidateBoth(queryClient, exhibitionId, floorPlanId),
    onError: () => invalidateBoth(queryClient, exhibitionId, floorPlanId),
  });
}

// Plan elements (aisles, entrances, stages, labels...). Same draft-only, versioned,
// one-bump-per-request contract as the stall endpoints.
export function useAddFloorPlanElements(exhibitionId: string, floorPlanId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (data: { expectedVersion: number; elements: ElementInput[] }) =>
      serialWrite(floorPlanId, data.expectedVersion, (version) =>
        api.post<{ created: number; ids: string[]; version: number }>(
          `/api/exhibitions/${exhibitionId}/floor-plan-layouts/${floorPlanId}/elements/bulk`,
          { ...data, expectedVersion: version }
        )
      ),
    onSuccess: () => invalidateBoth(queryClient, exhibitionId, floorPlanId),
    onError: () => invalidateBoth(queryClient, exhibitionId, floorPlanId),
  });
}

export function useUpdateFloorPlanElements(exhibitionId: string, floorPlanId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (data: { expectedVersion: number; updates: ElementUpdate[] }) =>
      serialWrite(floorPlanId, data.expectedVersion, (version) =>
        api.post<{ ok: true; updated: number; version: number }>(
          `/api/exhibitions/${exhibitionId}/floor-plan-layouts/${floorPlanId}/elements/bulk-update`,
          { ...data, expectedVersion: version }
        )
      ),
    onSuccess: () => invalidateBoth(queryClient, exhibitionId, floorPlanId),
    onError: () => invalidateBoth(queryClient, exhibitionId, floorPlanId),
  });
}

export function useDeleteFloorPlanElements(exhibitionId: string, floorPlanId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (data: { expectedVersion: number; elementIds: string[] }) =>
      serialWrite(floorPlanId, data.expectedVersion, (version) =>
        api.post<{ ok: true; deleted: number; version: number }>(
          `/api/exhibitions/${exhibitionId}/floor-plan-layouts/${floorPlanId}/elements/bulk-delete`,
          { ...data, expectedVersion: version }
        )
      ),
    onSuccess: () => invalidateBoth(queryClient, exhibitionId, floorPlanId),
    onError: () => invalidateBoth(queryClient, exhibitionId, floorPlanId),
  });
}

// Copies a published/archived plan into a new editable draft.
export function useCloneFloorPlan(exhibitionId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (floorPlanId: string) =>
      api
        .post<{ floorPlan: Pick<FloorPlan, "id" | "name" | "status" | "version"> }>(
          `/api/exhibitions/${exhibitionId}/floor-plan-layouts/${floorPlanId}/clone`
        )
        .then((r) => r.floorPlan),
    onSuccess: () => invalidateBoth(queryClient, exhibitionId),
    onError: () => invalidateBoth(queryClient, exhibitionId),
  });
}

export function usePublishFloorPlan(exhibitionId: string, floorPlanId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (expectedVersion: number) =>
      serialWrite(floorPlanId, expectedVersion, (version) =>
        api.post<{ ok: true; status: string; version?: number }>(
          `/api/exhibitions/${exhibitionId}/floor-plan-layouts/${floorPlanId}/publish`,
          { expectedVersion: version }
        )
      ),
    onSuccess: () => invalidateBoth(queryClient, exhibitionId, floorPlanId),
    onError: () => invalidateBoth(queryClient, exhibitionId, floorPlanId),
  });
}
