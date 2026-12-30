import { useEffect, useRef, useState } from "react";
import { PageHeader } from "@/components/ui/page-header";
import { Link } from "react-router-dom";
import { ArrowRight, Building2, CheckCircle2, Clock, CreditCard, FileText, Loader2, ShieldCheck, Trash2, Upload } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { LoadingState } from "@/components/ui/loading-state";
import { ErrorState } from "@/components/ui/error-state";
import { StatusBadge } from "@/components/ui/status-badge";
import { KycStatusBanner } from "@/components/exhibitor/KycStatusBanner";
import { useAuth } from "@/hooks/useAuth";
import { useBusiness, useUpdateBusiness } from "@/hooks/exhibitor/useBusiness";
import { useDocuments, useUploadDocument, useDeleteDocument, useSubmitExhibitorKyc, type ExhibitorDocument } from "@/hooks/exhibitor/useDocuments";
import { hasExhibitorPermissionForBusiness } from "@/lib/permissions";
import { DOCUMENT_REVIEW_LABEL, KYC_FIELDS, getKycMeta, isKycInReview, type KycFieldConfig } from "@/lib/exhibitorKyc";
import { panFromGstin } from "@/lib/gstin";
import { cn } from "@/lib/utils";

const ICONS = { gst: Building2, pan: CreditCard, registrationNumber: FileText } as const;
const MAX_FILE_BYTES = 5 * 1024 * 1024; // matches the server upload limit
const REVIEW_BADGE: Record<string, string> = {
  not_submitted: "draft",
  pending_review: "in_progress",
  approved: "verified",
  rejected: "failed",
};

type Numbers = Record<KycFieldConfig["field"], string>;
const EMPTY: Numbers = { gst: "", pan: "", registrationNumber: "" };

export default function KycVerification() {
  const { user } = useAuth();
  const businessQuery = useBusiness();
  const business = businessQuery.data;
  const documentsQuery = useDocuments(!businessQuery.isLoading && !businessQuery.isError && !businessQuery.isSelectionRequired);
  const updateBusiness = useUpdateBusiness();
  const uploadDocument = useUploadDocument();
  const deleteDocument = useDeleteDocument();
  const submitKyc = useSubmitExhibitorKyc();

  const [numbers, setNumbers] = useState<Numbers>(EMPTY);
  const [touched, setTouched] = useState(false);
  const [uploadingCategory, setUploadingCategory] = useState<string | null>(null);
  const fileInputs = useRef<Record<string, HTMLInputElement | null>>({});

  // Pre-fill from the saved profile; re-sync only when a different business loads.
  useEffect(() => {
    if (!business) return;
    setNumbers({ gst: business.gst ?? "", pan: business.pan ?? "", registrationNumber: business.registrationNumber ?? "" });
    setTouched(false);
  }, [business?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  if (businessQuery.isLoading || documentsQuery.isLoading) return <LoadingState label="Loading KYC verification..." />;
  if (businessQuery.isSelectionRequired) {
    return <div className="bg-muted/50 border border-border rounded-lg p-3.5 text-sm text-muted-foreground">Choose an active business from the selector above to manage its KYC.</div>;
  }
  if (businessQuery.isError || documentsQuery.isError || !business) {
    return <ErrorState description="We couldn't load your KYC details." onRetry={() => { void businessQuery.refetch(); void documentsQuery.refetch(); }} />;
  }

  const noMembershipYet = user?.userType === "exhibitor" && user.roles.exhibitor.length === 0;
  const canManage =
    noMembershipYet ||
    (hasExhibitorPermissionForBusiness(user?.roles, business.id, "exhibitorBusiness:manage") &&
      hasExhibitorPermissionForBusiness(user?.roles, business.id, "document:manage"));
  if (!canManage) {
    return <div className="rounded-xl border border-border bg-muted/40 p-6 text-sm text-muted-foreground">Only business owners and administrators can submit KYC documents.</div>;
  }

  const status = business.kycWorkflowStatus ?? "pending";
  const inReview = isKycInReview(status);
  const verified = status === "verified";
  const locked = inReview || verified;
  const documents = documentsQuery.data ?? [];

  const activeDoc = (category: KycFieldConfig["category"]): ExhibitorDocument | undefined =>
    documents
      .filter((d) => !d.archivedAt && d.category === category)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0];

  const numberError = (cfg: KycFieldConfig): string | null => {
    const value = numbers[cfg.field].trim();
    if (!value) return cfg.required ? `Enter your ${cfg.numberLabel}` : null;
    if (!cfg.pattern.test(value)) return `Invalid ${cfg.numberLabel} format — ${cfg.formatHint}`;
    const extra = cfg.extraCheck?.(value) ?? null;
    if (extra) return extra;
    // A GSTIN embeds the PAN of its holder; if both are filled they must agree.
    if (cfg.field === "gst" && numbers.pan.trim().length === 10 && panFromGstin(value) !== numbers.pan.trim().toUpperCase()) {
      return "The PAN inside this GSTIN does not match the PAN entered";
    }
    return null;
  };

  // What still blocks submission, in plain words: things to add, and rejected files to replace.
  const blockers: string[] = [];
  const toReplace: string[] = [];
  for (const cfg of KYC_FIELDS) {
    if (numberError(cfg)) blockers.push(cfg.required && !numbers[cfg.field].trim() ? (/number/i.test(cfg.numberLabel) ? cfg.numberLabel : `${cfg.numberLabel} number`) : `a valid ${cfg.numberLabel}`);
    const doc = activeDoc(cfg.category);
    if (!doc && cfg.required) blockers.push(`${cfg.title} document`);
    else if (doc?.reviewStatus === "rejected") toReplace.push(`${cfg.title} document`);
  }
  const blockerText = [
    blockers.length > 0 ? `add ${Array.from(new Set(blockers)).join(", ")}` : null,
    toReplace.length > 0 ? `remove and re-upload the rejected ${toReplace.join(", ")}` : null,
  ].filter(Boolean).join("; ");
  const canSubmit = !locked && blockers.length === 0 && toReplace.length === 0 && !submitKyc.isPending && !updateBusiness.isPending;

  const saveNumbers = () =>
    updateBusiness.mutateAsync({
      gst: numbers.gst.trim().toUpperCase(),
      pan: numbers.pan.trim().toUpperCase(),
      registrationNumber: numbers.registrationNumber.trim().toUpperCase(),
    });

  const handleSaveDraft = async () => {
    setTouched(true);
    try {
      await saveNumbers();
      toast.success("Details saved");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to save details");
    }
  };

  const handleSubmit = async () => {
    setTouched(true);
    if (!canSubmit) return;
    try {
      await saveNumbers();
      await submitKyc.mutateAsync();
      toast.success("KYC submitted for verification");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "KYC submission failed");
    }
  };

  const handleFile = (cfg: KycFieldConfig, e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    if (file.size > MAX_FILE_BYTES) {
      toast.error("File is too large. Please upload a PDF or image under 5 MB.");
      return;
    }
    setUploadingCategory(cfg.category);
    uploadDocument.mutate(
      { file, name: file.name, category: cfg.category },
      {
        onSuccess: () => toast.success(`${cfg.title} uploaded`),
        onError: (err) => toast.error(err instanceof Error ? err.message : "Failed to upload document"),
        onSettled: () => setUploadingCategory(null),
      }
    );
  };

  const handleRemove = (doc: ExhibitorDocument) =>
    deleteDocument.mutate(doc.id, {
      onSuccess: () => toast.success("Document removed"),
      onError: (err) => toast.error(err instanceof Error ? err.message : "Failed to remove document"),
    });

  return (
    <div className="space-y-5">
      <PageHeader
        title="KYC verification" description="You need this before you can book a stall. We check your papers within 24–48 hours."
        actions={
          <>
            <StatusBadge status={getKycMeta(status).badge} label={`KYC: ${getKycMeta(status).label}`} />
          </>
        }
      />

      {inReview ? (
        <div className="bg-card border border-border rounded-xl p-8 text-center space-y-3">
          <div className="mx-auto flex h-16 w-16 items-center justify-center rounded-full bg-warning/10">
            <Clock className="h-8 w-8 text-warning-ink" aria-hidden="true" />
          </div>
          <h2 className="text-xl font-semibold">KYC under review</h2>
          <p className="mx-auto max-w-xl text-muted-foreground">
            Your documents have been submitted. Our team will verify them within 24–48 hours.
          </p>
          <div role="status" className="mx-auto max-w-xl rounded-lg border border-border bg-muted/40 p-3.5 text-left">
            <p className="text-sm font-medium">Verification in progress</p>
            <p className="text-xs text-muted-foreground">You'll receive an email once your KYC is reviewed. You don't need to do anything else right now.</p>
          </div>
          <Button asChild variant="outline"><Link to="/exhibitor-dashboard">Back to dashboard</Link></Button>
        </div>
      ) : verified ? (
        <div role="status" className="bg-success/10 border border-success/20 rounded-xl p-4 flex items-center gap-3">
          <ShieldCheck className="h-5 w-5 text-success-ink shrink-0" aria-hidden="true" />
          <div>
            <p className="text-sm font-medium">Your business is verified</p>
            <p className="text-xs text-muted-foreground">Thanks — your documents have been approved.</p>
          </div>
        </div>
      ) : status === "resubmission_required" ? (
        <KycStatusBanner business={business} onKycPage />
      ) : null}

      <div className="grid gap-4 lg:grid-cols-3">
        {KYC_FIELDS.map((cfg) => {
          const Icon = ICONS[cfg.field];
          const doc = activeDoc(cfg.category);
          const error = touched ? numberError(cfg) : null;
          const inputId = `kyc-${cfg.field}`;
          const canRemove = !locked && !!doc && (doc.reviewStatus === "not_submitted" || doc.reviewStatus === "rejected");
          const uploading = uploadingCategory === cfg.category;
          return (
            <section key={cfg.field} aria-labelledby={`${inputId}-title`} className="bg-card border border-border rounded-xl p-5 space-y-4">
              <div className="flex items-center gap-3">
                <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-muted"><Icon className="h-5 w-5 text-foreground" aria-hidden="true" /></div>
                <div>
                  <h2 id={`${inputId}-title`} className="font-semibold">{cfg.title}{!cfg.required && <span className="ml-2 text-xs font-normal text-muted-foreground">Optional</span>}</h2>
                  <p className="text-xs text-muted-foreground">{cfg.subtitle}</p>
                </div>
              </div>

              <div className="space-y-1.5">
                <Label htmlFor={inputId}>{cfg.numberLabel}</Label>
                <Input
                  id={inputId}
                  value={numbers[cfg.field]}
                  maxLength={cfg.maxLength}
                  disabled={locked}
                  placeholder={cfg.placeholder}
                  autoComplete="off"
                  spellCheck={false}
                  className="font-mono uppercase"
                  aria-invalid={!!error}
                  aria-describedby={`${inputId}-hint`}
                  onChange={(e) => setNumbers({ ...numbers, [cfg.field]: e.target.value.toUpperCase() })}
                  onBlur={() => setTouched(true)}
                />
                <p id={`${inputId}-hint`} className={cn("text-xs", error ? "text-destructive" : "text-muted-foreground")}>{error ?? cfg.formatHint}</p>
              </div>

              {doc ? (
                <div className="rounded-lg border border-border p-3 space-y-2">
                  <div className="flex items-start gap-2">
                    <CheckCircle2 className={cn("h-4 w-4 mt-0.5 shrink-0", doc.reviewStatus === "rejected" ? "text-destructive" : "text-success-ink")} aria-hidden="true" />
                    <p className="min-w-0 flex-1 truncate text-sm font-medium" title={doc.name}>{doc.name}</p>
                    {canRemove && (
                      <Button type="button" variant="ghost" size="icon" className="h-11 w-11 md:h-8 md:w-8 shrink-0" aria-label={`Remove ${doc.name}`} disabled={deleteDocument.isPending} onClick={() => handleRemove(doc)}>
                        <Trash2 className="h-4 w-4" />
                      </Button>
                    )}
                  </div>
                  <StatusBadge status={REVIEW_BADGE[doc.reviewStatus] ?? "pending"} label={DOCUMENT_REVIEW_LABEL[doc.reviewStatus] ?? doc.reviewStatus} />
                  {doc.rejectionReason && <p className="text-xs text-destructive">Reason: {doc.rejectionReason}</p>}
                </div>
              ) : (
                <>
                  <input
                    ref={(el) => { fileInputs.current[cfg.category] = el; }}
                    type="file"
                    accept=".pdf,.jpg,.jpeg,.png,.webp,application/pdf,image/jpeg,image/png,image/webp"
                    aria-label={cfg.uploadLabel}
                    className="hidden"
                    onChange={(e) => handleFile(cfg, e)}
                  />
                  <Button
                    type="button"
                    variant="outline"
                    className="w-full h-auto min-h-11 border-dashed py-3 gap-2"
                    disabled={locked || uploading}
                    onClick={() => fileInputs.current[cfg.category]?.click()}
                  >
                    {uploading ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : <Upload className="h-4 w-4" aria-hidden="true" />}
                    {uploading ? "Uploading..." : cfg.uploadLabel}
                  </Button>
                  <p className="text-xs text-muted-foreground">PDF, JPG, PNG or WebP, up to 5 MB.</p>
                </>
              )}
            </section>
          );
        })}
      </div>

      {!locked && (
        <div className="bg-card border border-border rounded-xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <p className="text-sm text-muted-foreground" aria-live="polite">
            {blockerText === ""
              ? "Everything is ready. Submit your documents for verification."
              : `To submit, ${blockerText}.`}
          </p>
          <div className="flex gap-2 shrink-0">
            <Button type="button" variant="outline" className="h-11 md:h-9" disabled={updateBusiness.isPending} onClick={() => void handleSaveDraft()}>
              {updateBusiness.isPending && !submitKyc.isPending ? "Saving..." : "Save details"}
            </Button>
            <Button type="button" className="h-11 md:h-9 gap-2" disabled={!canSubmit} onClick={() => void handleSubmit()}>
              {submitKyc.isPending ? "Submitting..." : "Submit for Verification"}
              <ArrowRight className="h-4 w-4" aria-hidden="true" />
            </Button>
          </div>
        </div>
      )}

      <p className="text-xs text-muted-foreground">
        Need to manage other business files? Go to <Link to="/exhibitor-dashboard/documents" className="text-primary hover:underline">Documents</Link>.
      </p>
    </div>
  );
}
