import { useAuth } from "@/hooks/useAuth";

/** Whether this admin may change things in an area. The API is what enforces it; this only hides buttons that would fail. */
export function useCanManage(area: string): boolean {
  const { user } = useAuth();
  if (user?.platformRole !== "support" && user?.platformRole !== "finance") return true;
  return user.platformAccess?.[area] === "manage";
}
