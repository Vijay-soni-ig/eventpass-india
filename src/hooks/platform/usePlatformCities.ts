import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/apiClient";

export interface PlatformCity {
  id: string;
  name: string;
  slug: string;
  state: string | null;
  aliases: string[];
  imageUrl: string | null;
  imageSmallUrl: string | null;
  imageAlt: string | null;
  imageCredit: string | null;
  imageSourceUrl: string | null;
  imageLicence: string | null;
  active: boolean;
  featured: boolean;
  sortOrder: number;
}

export type PlatformCityInput = Partial<Pick<PlatformCity, "name" | "slug" | "state" | "aliases" | "imageAlt" | "imageCredit" | "imageSourceUrl" | "imageLicence" | "active" | "featured" | "sortOrder">>;

export function usePlatformCities(filters: { search?: string; showArchived?: boolean }) {
  const params = new URLSearchParams({ active: filters.showArchived ? "all" : "true", limit: "100" });
  if (filters.search?.trim()) params.set("search", filters.search.trim());
  return useQuery({
    queryKey: ["platform-cities", filters],
    queryFn: () => api.get<{ cities: PlatformCity[]; total: number }>(`/api/platform/cities?${params.toString()}`),
  });
}

function useInvalidate() {
  const qc = useQueryClient();
  return () => {
    void qc.invalidateQueries({ queryKey: ["platform-cities"] });
    void qc.invalidateQueries({ queryKey: ["public-cities"] });
  };
}

export function useCreateCity() {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: (data: PlatformCityInput) => api.post<{ city: PlatformCity }>("/api/platform/cities", data).then((r) => r.city),
    onSuccess: invalidate,
  });
}

export function useUpdateCity() {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: ({ id, ...data }: PlatformCityInput & { id: string }) => api.patch<{ city: PlatformCity }>(`/api/platform/cities/${id}`, data).then((r) => r.city),
    onSuccess: invalidate,
  });
}

export function useArchiveCity() {
  const invalidate = useInvalidate();
  return useMutation({ mutationFn: (id: string) => api.delete(`/api/platform/cities/${id}`), onSuccess: invalidate });
}

export function useUploadCityImage() {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: ({ id, file, imageAlt, imageCredit, imageSourceUrl, imageLicence }: { id: string; file: File; imageAlt: string; imageCredit?: string; imageSourceUrl?: string; imageLicence?: string }) => {
      const body = new FormData();
      body.append("image", file);
      body.append("imageAlt", imageAlt);
      if (imageCredit) body.append("imageCredit", imageCredit);
      if (imageSourceUrl) body.append("imageSourceUrl", imageSourceUrl);
      if (imageLicence) body.append("imageLicence", imageLicence);
      return api.post<{ city: PlatformCity }>(`/api/platform/cities/${id}/image`, body).then((r) => r.city);
    },
    onSuccess: invalidate,
  });
}
