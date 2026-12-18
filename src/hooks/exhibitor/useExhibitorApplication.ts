import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { toast } from "sonner";
import { useAuth } from "@/hooks/useAuth";
import { useApplyToExhibition } from "@/hooks/exhibitor/useParticipations";
import { useMyExhibitorBusinesses } from "@/hooks/exhibitor/useExhibitorMembers";
import { getActiveExhibitorBusinessId, setActiveExhibitorBusinessId } from "@/lib/apiClient";

/**
 * Applying to exhibit at an exhibition from its public page: who may apply, which of their businesses applies, and
 * the application itself. The server is the real permission boundary; this only decides what to offer.
 */
export function useExhibitorApplication(exhibitionId: string | undefined) {
  const navigate = useNavigate();
  const { user } = useAuth();
  const applyToExhibition = useApplyToExhibition();
  const membershipsQuery = useMyExhibitorBusinesses({
    enabled: !!user && (user.userType === "exhibitor" || (user.roles?.exhibitor.length ?? 0) > 0),
  });
  const memberships = membershipsQuery.data ?? [];
  const [selectedBusinessId, setSelectedBusinessId] = useState(() => getActiveExhibitorBusinessId() ?? "");

  // One business is chosen for them; a stale choice (they left that business) is cleared.
  useEffect(() => {
    if (!membershipsQuery.isSuccess) return;
    if (memberships.length === 1) {
      const onlyBusinessId = memberships[0].exhibitorBusinessId;
      if (selectedBusinessId !== onlyBusinessId) {
        setActiveExhibitorBusinessId(onlyBusinessId);
        setSelectedBusinessId(onlyBusinessId);
      }
      return;
    }
    if (selectedBusinessId && !memberships.some((m) => m.exhibitorBusinessId === selectedBusinessId)) {
      setActiveExhibitorBusinessId(null);
      setSelectedBusinessId("");
    }
  }, [membershipsQuery.isSuccess, memberships, selectedBusinessId]);

  // Anyone signed up on the exhibitor side may apply; a brand-new account with no business yet gets one on submit.
  const canApply = !user || user.userType === "exhibitor" || (user.roles?.exhibitor.length ?? 0) > 0;

  const selectBusiness = (businessId: string) => {
    setActiveExhibitorBusinessId(businessId);
    setSelectedBusinessId(businessId);
  };

  const apply = () => {
    if (!user) {
      toast.error("Please sign in as an exhibitor to apply");
      navigate("/auth");
      return;
    }
    if (!exhibitionId) return;
    if (memberships.length > 1 && !selectedBusinessId) {
      toast.error("Choose which business should submit this application");
      return;
    }
    if (membershipsQuery.isError) {
      toast.error("Your exhibitor businesses could not be loaded. Please try again.");
      return;
    }
    applyToExhibition.mutate(exhibitionId, {
      onSuccess: () => toast.success("Application submitted. Track its status from My bookings."),
      onError: (err) => toast.error(err instanceof Error ? err.message : "Failed to apply"),
    });
  };

  return {
    user,
    canApply,
    apply,
    applying: applyToExhibition.isPending,
    /** Applied from this page just now: the box shows that instead of asking again. */
    applied: applyToExhibition.isSuccess,
    memberships,
    membershipsLoading: membershipsQuery.isLoading,
    membershipsError: membershipsQuery.isError,
    selectedBusinessId,
    selectBusiness,
    /** The apply button must wait for the business list and a choice when there are several. */
    applyBlocked:
      applyToExhibition.isPending ||
      (!!user && membershipsQuery.isLoading) ||
      (!!user && membershipsQuery.isError) ||
      (memberships.length > 1 && !selectedBusinessId),
  };
}

export type ExhibitorApplication = ReturnType<typeof useExhibitorApplication>;
