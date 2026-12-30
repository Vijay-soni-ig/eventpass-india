import { useEffect, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { toast } from "sonner";
import { useAuth } from "@/hooks/useAuth";
import { useApplyToExhibition, useParticipations } from "@/hooks/exhibitor/useParticipations";
import { useMyExhibitorBusinesses } from "@/hooks/exhibitor/useExhibitorMembers";
import { getActiveExhibitorBusinessId, setActiveExhibitorBusinessId } from "@/lib/apiClient";
import { useUpdateBusiness } from "@/hooks/exhibitor/useBusiness";
import { businessNameError, isBusinessNameRequiredError, needsBusinessName } from "@/lib/exhibitorBusinessName";

/**
 * Applying to exhibit at an exhibition from its public page: who may apply, which of their businesses applies, and
 * the application itself. The server is the real permission boundary; this only decides what to offer.
 */
export function useExhibitorApplication(exhibitionId: string | undefined) {
  const navigate = useNavigate();
  const location = useLocation();
  const { user } = useAuth();
  const applyToExhibition = useApplyToExhibition();
  const updateBusiness = useUpdateBusiness();
  const [businessName, setBusinessNameValue] = useState("");
  const [nameError, setNameError] = useState<string | null>(null);
  const [serverAskedForName, setServerAskedForName] = useState(false);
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

  // Someone who already applied sees where that stands, also after coming back later. A cancelled one may apply again.
  const earlier = useParticipations({ enabled: !!exhibitionId && !!selectedBusinessId && memberships.length > 0, businessId: selectedBusinessId || undefined });
  const existing = earlier.data?.find((p) => p.exhibitionId === exhibitionId && p.status !== "cancelled") ?? null;

  // Anyone signed up on the exhibitor side may apply; a brand-new account with no business yet gets one on submit.
  const canApply = !user || user.userType === "exhibitor" || (user.roles?.exhibitor.length ?? 0) > 0;

  // A business applies under its name. A new account (no business yet) or an unnamed business is asked for it first.
  const selectedMembership = memberships.find((m) => m.exhibitorBusinessId === selectedBusinessId);
  const askForName =
    !!user &&
    membershipsQuery.isSuccess &&
    (serverAskedForName || memberships.length === 0 || (!!selectedMembership && needsBusinessName(selectedMembership.business.companyName)));
  const setBusinessName = (value: string) => {
    setBusinessNameValue(value);
    if (nameError) setNameError(null);
  };

  const selectBusiness = (businessId: string) => {
    setActiveExhibitorBusinessId(businessId);
    setSelectedBusinessId(businessId);
  };

  const apply = async () => {
    if (!user) {
      // Back to this exhibition afterwards, with "Exhibitor" already chosen for someone new.
      navigate(`/auth?tab=signup&as=exhibitor&redirect=${encodeURIComponent(location.pathname + location.search)}`);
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
    if (askForName) {
      const problem = businessNameError(businessName);
      setNameError(problem);
      if (problem) {
        // Apply can also be pressed from a stall on the floor plan, away from the name field.
        toast.error("Add your business name in the “Are you an exhibitor?” box first.");
        return;
      }
      try {
        await updateBusiness.mutateAsync({ companyName: businessName.trim() });
      } catch (err) {
        toast.error(err instanceof Error ? err.message : "Could not save your business name.");
        return;
      }
      setServerAskedForName(false);
    }
    applyToExhibition.mutate(exhibitionId, {
      onSuccess: () => toast.success("Application submitted. Track its status from My bookings."),
      onError: (err) => {
        if (isBusinessNameRequiredError(err)) {
          setServerAskedForName(true);
          toast.error("Add your business name, then apply again.");
          return;
        }
        toast.error(err instanceof Error ? err.message : "Failed to apply");
      },
    });
  };

  return {
    user,
    canApply,
    apply,
    applying: applyToExhibition.isPending || updateBusiness.isPending,
    /** The business has no name yet: the box asks for it, and applying saves it first. */
    askForName,
    businessName,
    setBusinessName,
    nameError,
    /** This business's application here, if any: the box shows where it stands instead of asking again. */
    applicationStatus: existing?.status ?? (applyToExhibition.isSuccess ? ("applied" as const) : null),
    memberships,
    membershipsLoading: membershipsQuery.isLoading,
    membershipsError: membershipsQuery.isError,
    selectedBusinessId,
    selectBusiness,
    /** The apply button must wait for the business list and a choice when there are several. */
    applyBlocked:
      applyToExhibition.isPending ||
      updateBusiness.isPending ||
      (!!user && membershipsQuery.isLoading) ||
      earlier.isLoading ||
      (!!user && membershipsQuery.isError) ||
      (memberships.length > 1 && !selectedBusinessId),
  };
}

export type ExhibitorApplication = ReturnType<typeof useExhibitorApplication>;
