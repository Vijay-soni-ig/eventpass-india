import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { api } from "@/lib/apiClient";
import { smallerPhoto } from "@/lib/seatingPlanFile";

export interface ExpoRecordStall {
  businessId: string;
  companyName: string;
  stallCodes: string[];
  products: string | null;
  logoUrl: string | null;
  website: string | null;
  brochureUrl: string | null;
  hasPage: boolean;
  stamped: boolean;
  scanned: boolean;
  orders: Array<{ id: string; number: number; total: number }>;
  note: string | null;
  photos: string[];
  at: string;
}
export interface ExpoRecord {
  event: { id: string; title: string; startDate: string | null; endDate: string | null; city: string | null; venue: string | null };
  stalls: ExpoRecordStall[];
  others: Array<{ businessId: string; companyName: string; stallCodes: string[] }>;
  maxPhotos: number;
}

const path = (eventId: string, businessId?: string) => `/api/my-expo/${encodeURIComponent(eventId)}${businessId ? `/stalls/${encodeURIComponent(businessId)}` : ""}`;

export const useMyExpo = (eventId: string | undefined) => useQuery({ queryKey: ["my-expo", eventId], queryFn: () => api.get<ExpoRecord>(path(eventId!)), enabled: !!eventId, retry: 1 });

function useChange<T>(eventId: string, run: (input: T) => Promise<unknown>) {
  const queryClient = useQueryClient();
  return useMutation({ mutationFn: run, onSettled: () => queryClient.invalidateQueries({ queryKey: ["my-expo", eventId] }) });
}
/** Without a note this only adds the stall. */
export const useSaveStall = (eventId: string) => useChange(eventId, ({ businessId, note }: { businessId: string; note?: string }) => api.put(path(eventId, businessId), { note }));
export const useRemoveStall = (eventId: string) => useChange(eventId, (businessId: string) => api.delete(path(eventId, businessId)));
export const useDeleteRecord = (eventId: string) => useChange<void>(eventId, () => api.delete(path(eventId)));
export const useDeletePhoto = (eventId: string) => useChange(eventId, (photoId: string) => api.delete(`/api/my-expo/photos/${photoId}`));
export const useAddPhotos = (eventId: string) => useChange(eventId, async ({ businessId, files }: { businessId: string; files: File[] }) => {
  for (const file of files) {
    const form = new FormData();
    form.append("photo", await smallerPhoto(file));
    await api.post(`${path(eventId, businessId)}/photos`, form);
  }
});

export const loadPhoto = (photoId: string) => api.download(`/api/my-expo/photos/${photoId}`);

/** A private photo as an address the page can show. It needs the login, so a plain link to it does not work. */
export function usePhotoUrl(photoId: string) {
  const { data, isError } = useQuery({ queryKey: ["my-expo-photo", photoId], queryFn: () => loadPhoto(photoId), staleTime: Infinity });
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    if (!data) return;
    const made = URL.createObjectURL(data);
    setUrl(made);
    return () => URL.revokeObjectURL(made);
  }, [data]);
  return { url, isError };
}
