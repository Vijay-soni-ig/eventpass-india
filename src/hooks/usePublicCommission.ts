import { usePublicPlans } from "@/hooks/usePublicPlans";
import type { LiveCommission } from "@/lib/commission";

/** The live commission (null while loading, if it can't load, or when ExhibitTix takes none: the 0% promise). */
export function usePublicCommission(): LiveCommission | null {
  const { data } = usePublicPlans();
  return data?.commission ?? null;
}
