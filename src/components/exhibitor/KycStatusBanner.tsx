import { Link } from "react-router-dom";
import { AlertTriangle, Clock, ShieldCheck } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import type { Business } from "@/types/exhibitor";

const DOCUMENTS_PATH = "/exhibitor-dashboard/kyc";

interface KycStatusBannerProps {
  business: Pick<Business, "kycWorkflowStatus"> | null | undefined;
  className?: string;
  /** Shown on the KYC page itself, where the button would only lead back here. */
  onKycPage?: boolean;
}

// Tells the exhibitor where their KYC stands and what to do next. Renders
// nothing once verified (or before the business has loaded) so a verified
// account's dashboard stays quiet.
export function KycStatusBanner({ business, className, onKycPage = false }: KycStatusBannerProps) {
  const status = business?.kycWorkflowStatus;
  if (!status || status === "verified") return null;

  const variants = {
    pending: {
      icon: ShieldCheck,
      tone: "bg-primary/5 border-primary/20",
      iconTone: "text-primary",
      title: "Verify your business",
      body: "You need this before you can book a stall. Upload your PAN and registration papers; we check them within 24–48 hours.",
      action: "Verify now",
    },
    submitted: {
      icon: Clock,
      tone: "bg-warning/10 border-warning/20",
      iconTone: "text-warning-ink",
      title: "KYC under review",
      body: "Your documents have been submitted. Our team will verify them within 24–48 hours. You'll receive an email once your KYC is reviewed.",
      action: "View documents",
    },
    under_review: {
      icon: Clock,
      tone: "bg-warning/10 border-warning/20",
      iconTone: "text-warning-ink",
      title: "KYC under review",
      body: "Our team is verifying your documents, usually within 24–48 hours. You'll receive an email once your KYC is reviewed.",
      action: "View documents",
    },
    resubmission_required: {
      icon: AlertTriangle,
      tone: "bg-destructive/5 border-destructive/30",
      iconTone: "text-destructive",
      title: "Action needed: resubmit KYC documents",
      body: "One or more documents were not approved. Check the reason on each document, upload a replacement and submit again.",
      action: "Fix documents",
    },
  } as const;

  const v = variants[status];
  const Icon = v.icon;

  return (
    <div
      role="status"
      className={cn("rounded-lg border p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3", v.tone, className)}
    >
      <div className="flex items-start gap-3">
        <Icon className={cn("w-4 h-4 mt-0.5 shrink-0", v.iconTone)} aria-hidden="true" />
        <div>
          <p className="text-sm font-medium text-foreground">{v.title}</p>
          <p className="text-xs text-muted-foreground">{v.body}</p>
        </div>
      </div>
      {!onKycPage && (
        <Button asChild variant="outline" size="sm" className="h-11 md:h-8 text-xs shrink-0">
          <Link to={DOCUMENTS_PATH}>{v.action}</Link>
        </Button>
      )}
    </div>
  );
}
