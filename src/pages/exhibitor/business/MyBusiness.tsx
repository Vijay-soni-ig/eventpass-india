import { Link } from "react-router-dom";
import { PageHeader } from "@/components/ui/page-header";
import {
  Building2,
  CreditCard,
  Users,
  ChevronRight,
  Check,
  ShieldCheck,
  AlertCircle,
  Clock,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { LoadingState } from "@/components/ui/loading-state";
import { ErrorState } from "@/components/ui/error-state";
import { ProgressRing } from "@/components/ui/progress-ring";
import { StatusBadge } from "@/components/ui/status-badge";
import { cn } from "@/lib/utils";
import { useBusiness } from "@/hooks/exhibitor/useBusiness";
import { useAuth } from "@/hooks/useAuth";
import { hasExhibitorPermissionForBusiness } from "@/lib/permissions";
import { useExhibitorMembers } from "@/hooks/exhibitor/useExhibitorMembers";
import { getExhibitorProfileCompletion } from "@/lib/exhibitorProfile";
import { getKycMeta } from "@/lib/exhibitorKyc";
import { businessSetupProgress } from "@/lib/exhibitorBusinessSetup";

export default function MyBusiness() {
  const { user } = useAuth();
  const businessQuery = useBusiness();
  const business = businessQuery.data;
  const canViewMembers = hasExhibitorPermissionForBusiness(user?.roles, business?.id, "exhibitorMember:view");
  const canManageBusiness = hasExhibitorPermissionForBusiness(user?.roles, business?.id, "exhibitorBusiness:manage");
  const membersQuery = useExhibitorMembers(business?.id, canViewMembers);
  const members = membersQuery.data ?? [];

  const profileItems = [
    { label: "Company name", done: !!business?.companyName?.trim() },
    { label: "Business type", done: !!business?.businessType?.trim() },
    { label: "Address", done: !!business?.address?.trim() },
    { label: "Logo & branding", done: !!business?.logoUrl },
  ];
  const profileCompletion = getExhibitorProfileCompletion(business);

  const bankDetailsProvided = !!business?.bankAccountNumber && !!business?.bankIfsc;
  const bankVerified = business?.bankVerified === true;
  // A business an admin marked as verified counts as done even if no details are stored on it.
  const bankDone = bankVerified || bankDetailsProvided;
  const kycStatus = business?.kycWorkflowStatus ?? "pending";
  const setup = businessSetupProgress({ profileCompletion, kycStatus, bankDetailsProvided: bankDone, includeBank: canManageBusiness });

  const activeMembers = members.filter((m) => m.status === "active").length;
  const invitedMembers = members.filter((m) => m.status === "invited").length;

  const businessSections = [
    {
      title: "Company profile",
      description: "Company name, business type, address and logo",
      icon: Building2,
      path: "/exhibitor-dashboard/business/profile",
      status: profileCompletion === 100 ? "complete" : "incomplete",
      items: profileItems,
    },
    {
      title: "KYC verification",
      description: "PAN, business registration and GST, checked by our team before you can book stalls",
      icon: ShieldCheck,
      path: "/exhibitor-dashboard/kyc",
      status: kycStatus === "verified" ? "complete" : "kyc",
    },
    {
      title: "Bank details",
      description: bankDone
        ? "Bank details saved. Verification and payouts are not available yet."
        : "Add bank account details. Verification and payouts are not available yet.",
      icon: CreditCard,
      path: "/exhibitor-dashboard/business/bank",
      status: bankDone ? "complete" : "incomplete",
    },
    {
      title: "Team and roles",
      description: "Manage team members and their access permissions",
      icon: Users,
      path: "/exhibitor-dashboard/business/team",
      status: "active" as const,
      stats: { total: members.length, active: activeMembers, invited: invitedMembers },
    },
  ].filter((section) =>
    (section.title !== "Team and roles" || canViewMembers) &&
    (section.title !== "Bank details" || canManageBusiness)
  );

  const overallCompletion = setup.percent;

  if (businessQuery.isLoading || membersQuery.isLoading) return <LoadingState label="Loading business workspace..." />;
  if (businessQuery.isError || membersQuery.isError) {
    return (
      <ErrorState
        description="Couldn't load your business workspace."
        onRetry={() => {
          void Promise.all([businessQuery.refetch(), membersQuery.refetch()]);
        }}
      />
    );
  }
  if (businessQuery.isSelectionRequired) return <div className="rounded-xl border border-border bg-muted/40 p-6 text-sm text-muted-foreground">Choose an active business from the selector above to manage its profile and team.</div>;

  return (
    <div className="space-y-6">
      <PageHeader title="My business" description="Manage your company profile, banking, and team" />

      {/* Overall Progress Card */}
      <div className="bg-card border border-border rounded-xl p-6">
        <div className="flex flex-col md:flex-row items-center gap-6">
          <ProgressRing value={overallCompletion} size={120} />
          <div className="flex-1 text-center md:text-left">
            <h2 className="text-xl font-semibold mb-2">Business setup progress</h2>
            <p className="text-muted-foreground mb-4">
              {overallCompletion === 100
                ? "Your business is set up: profile complete and KYC verified."
                : `Still to do: ${setup.remaining.join(", ")}.`}
            </p>
            <div className="flex flex-wrap gap-4 justify-center md:justify-start">
              <div className="flex items-center gap-2 text-sm">
                <div className={cn("w-2 h-2 rounded-full", profileCompletion === 100 ? "bg-success" : "bg-warning")} />
                <span>Profile: {profileCompletion === 100 ? "complete" : "incomplete"}</span>
              </div>
              {canManageBusiness && (
                <div className="flex items-center gap-2 text-sm">
                  <div className={cn("w-2 h-2 rounded-full", bankDone ? "bg-success" : "bg-warning")} />
                  <span>Bank: {bankVerified ? "Verified" : bankDetailsProvided ? "Details saved" : "Not provided"}</span>
                </div>
              )}
              <div className="flex items-center gap-2 text-sm">
                <div
                  className={cn(
                    "w-2 h-2 rounded-full",
                    business?.kycWorkflowStatus === "verified"
                      ? "bg-success"
                      : business?.kycWorkflowStatus === "resubmission_required"
                        ? "bg-destructive"
                        : "bg-warning"
                  )}
                />
                <span>KYC: {getKycMeta(business?.kycWorkflowStatus).label}</span>
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Bank details Warning */}
      {canManageBusiness && !bankDone && (
        <div className="bg-warning/10 border border-warning/30 rounded-xl p-4 flex items-start gap-3">
          <AlertCircle className="w-5 h-5 text-warning-ink flex-shrink-0 mt-0.5" />
          <div>
            <p className="font-medium text-foreground">Bank details not provided</p>
            <p className="text-sm text-muted-foreground">
              Payout processing and bank verification are not available yet. Saving bank details does not verify the account or initiate a payout.
            </p>
            <Button asChild variant="outline" size="sm" className="mt-3">
              <Link to="/exhibitor-dashboard/business/bank">Review bank details</Link>
            </Button>
          </div>
        </div>
      )}

      {/* Business Sections */}
      <div className="grid gap-4">
        {businessSections.map((section) => (
          <Link
            key={section.path}
            to={section.path}
            className="bg-card border border-border rounded-xl p-6 hover:border-primary/50 transition-all group"
          >
            <div className="flex items-start gap-4">
              <div className="w-12 h-12 rounded-xl bg-primary/10 flex items-center justify-center flex-shrink-0">
                <section.icon className="w-6 h-6 text-primary" />
              </div>

              <div className="flex-1 min-w-0">
                <div className="flex items-center justify-between mb-1">
                  <h3 className="font-semibold text-lg">{section.title}</h3>
                  <div className="flex items-center gap-2">
                    {section.status === "complete" && <StatusBadge status="verified" />}
                    {section.status === "incomplete" && <StatusBadge status="pending" />}
                    {section.status === "kyc" && <StatusBadge status={getKycMeta(kycStatus).badge} label={getKycMeta(kycStatus).label} />}
                    {section.status === "active" && section.stats && (
                      <span className="text-sm text-muted-foreground">{section.stats.total} members</span>
                    )}
                    <ChevronRight className="w-5 h-5 text-muted-foreground group-hover:text-primary transition-colors" />
                  </div>
                </div>
                <p className="text-muted-foreground text-sm mb-4">{section.description}</p>

                {section.items && (
                  <div className="flex flex-wrap gap-3">
                    {section.items.map((item) => (
                      <div
                        key={item.label}
                        className={cn(
                          "flex items-center gap-1.5 text-sm",
                          item.done ? "text-success-ink" : "text-muted-foreground"
                        )}
                      >
                        {item.done ? <Check className="w-4 h-4" /> : <Clock className="w-4 h-4" />}
                        {item.label}
                      </div>
                    ))}
                  </div>
                )}

                {section.stats && (
                  <div className="flex gap-4">
                    <div className="text-sm">
                      <span className="text-success-ink font-medium">{section.stats.active}</span>
                      <span className="text-muted-foreground"> active</span>
                    </div>
                    {section.stats.invited > 0 && (
                      <div className="text-sm">
                        <span className="text-warning-ink font-medium">{section.stats.invited}</span>
                        <span className="text-muted-foreground"> pending invite</span>
                      </div>
                    )}
                  </div>
                )}
              </div>
            </div>
          </Link>
        ))}
      </div>
    </div>
  );
}
