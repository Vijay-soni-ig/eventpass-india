import { useState } from "react";
import { PageHeader } from "@/components/ui/page-header";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Checkbox } from "@/components/ui/checkbox";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { StatusBadge } from "@/components/ui/status-badge";
import { LoadingState } from "@/components/ui/loading-state";
import { ErrorState } from "@/components/ui/error-state";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { toast } from "sonner";
import { formatCurrency } from "@/lib/utils";
import { formatDateTime } from "@/lib/dateFormat";
import { useCanManage } from "@/hooks/platform/useCanManage";
import { ApiError } from "@/lib/apiClient";
import {
  usePricingVersions,
  usePublishPricingVersion,
  type PricingVersionData,
  type PricingVersionInput,
} from "@/hooks/platform/usePlatformAdmin";

const FEE_TYPES: Record<PricingVersionData["platformFeeType"], string> = {
  none: "No platform fee",
  fixed: "Fixed amount per order",
  percentage: "Percentage of the order",
  percentage_plus_fixed: "Percentage plus fixed amount",
};

function describeRules(v: PricingVersionData): string[] {
  const lines: string[] = [];
  const pct = v.platformFeePercent ?? 0;
  const fixed = v.platformFeeFixedAmount ?? 0;
  if (v.platformFeeType === "none") lines.push("No platform fee");
  else {
    const parts = [
      v.platformFeeType !== "fixed" ? `${pct}%` : null,
      v.platformFeeType !== "percentage" ? formatCurrency(fixed) : null,
    ].filter(Boolean);
    lines.push(`Platform fee: ${parts.join(" + ")}, paid by the ${v.feePaidBy === "attendee" ? "buyer (added at checkout)" : "organizer (deducted from payout)"}`);
  }
  lines.push(
    v.taxMode === "configured"
      ? `Tax: ${v.taxPercent}% on ${v.taxBasis === "base_plus_fee" ? "price + platform fee" : "price"}`
      : "No tax added",
  );
  if (v.processingFeePercent != null) lines.push(`Payment gateway charge counted in reports: ${v.processingFeePercent}%`);
  return lines;
}

/** The first rows carry notes for developers, not for whoever reads the history. */
const WRITTEN_AT_SETUP = new Set(["legacy-unversioned", "launch-2026", "launch-2026-12"]);

const num = (s: string) => (s.trim() === "" ? undefined : Number(s));

export default function PlatformPricing() {
  const { data, isLoading, isError, refetch } = usePricingVersions();
  const publish = usePublishPricingVersion();
  const canManage = useCanManage("pricing");

  const [feeType, setFeeType] = useState<PricingVersionData["platformFeeType"]>("none");
  const [feePercent, setFeePercent] = useState("");
  const [feeFixed, setFeeFixed] = useState("");
  const [paidBy, setPaidBy] = useState<"organizer" | "attendee">("organizer");
  const [processing, setProcessing] = useState("");
  const [taxMode, setTaxMode] = useState<"none" | "configured">("none");
  const [taxPercent, setTaxPercent] = useState("");
  const [taxBasis, setTaxBasis] = useState<"base_amount" | "base_plus_fee">("base_amount");
  const [description, setDescription] = useState("");
  const [seeded, setSeeded] = useState(false);
  const [editing, setEditing] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [legalUpdated, setLegalUpdated] = useState(false);

  if (isLoading) return <LoadingState label="Loading fees..." />;
  if (isError || !data) return <ErrorState description="Couldn't load fees." onRetry={() => refetch()} />;

  const current = data.versions.find((v) => v.id === data.currentId) ?? null;

  // Start the form from the rules in effect, so a change is an edit, not a retype.
  if (current && !seeded) {
    setSeeded(true);
    setFeeType(current.platformFeeType);
    setFeePercent(current.platformFeePercent?.toString() ?? "");
    setFeeFixed(current.platformFeeFixedAmount?.toString() ?? "");
    setPaidBy(current.feePaidBy);
    setProcessing(current.processingFeePercent?.toString() ?? "");
    setTaxMode(current.taxMode);
    setTaxPercent(current.taxPercent?.toString() ?? "");
    setTaxBasis(current.taxBasis ?? "base_amount");
  }

  const needsPercent = feeType === "percentage" || feeType === "percentage_plus_fixed";
  const needsFixed = feeType === "fixed" || feeType === "percentage_plus_fixed";

  const validation = (() => {
    const pctOk = (s: string) => s.trim() !== "" && Number(s) >= 0 && Number(s) <= 100;
    if (needsPercent && !pctOk(feePercent)) return "Enter a platform fee percentage between 0 and 100.";
    if (needsFixed && (feeFixed.trim() === "" || Number(feeFixed) < 0)) return "Enter the fixed platform fee amount.";
    if (processing.trim() !== "" && !pctOk(processing)) return "Gateway cost must be between 0 and 100%.";
    if (taxMode === "configured" && !pctOk(taxPercent)) return "Enter a tax percentage between 0 and 100.";
    return null;
  })();

  // Charging a fee makes the written "0% commission" promises (Terms, Refund policy) untrue, so starting to charge needs a confirmation.
  const startsCharging = feeType !== "none" && (!current || current.platformFeeType === "none");

  const handlePublish = () => {
    const payload: PricingVersionInput = {
      acknowledgedPublicTerms: startsCharging ? legalUpdated : undefined,
      platformFeeType: feeType,
      feePaidBy: paidBy,
      taxMode,
      description: description.trim() || undefined,
      platformFeePercent: needsPercent ? num(feePercent) : undefined,
      platformFeeFixedAmount: needsFixed ? num(feeFixed) : undefined,
      processingFeePercent: num(processing),
      taxPercent: taxMode === "configured" ? num(taxPercent) : undefined,
      taxBasis: taxMode === "configured" ? taxBasis : undefined,
    };
    publish.mutate(payload, {
      onSuccess: () => {
        setConfirm(false);
        setEditing(false);
        setLegalUpdated(false);
        setDescription("");
        toast.success("New fees are now in effect for new payments.");
      },
      onError: (err) => {
        setConfirm(false);
        toast.error(err instanceof ApiError ? err.message : "Couldn't publish the new fees.");
      },
    });
  };

  return (
    <div className="space-y-6">
      <PageHeader title="Fees" description="What ExhibitTix takes from ticket, stall and plan payments." />

      <div className="bg-card border border-border rounded-xl p-5 space-y-2">
        <div className="flex items-center gap-2">
          <h2 className="text-sm font-semibold">What is charged now</h2>
        </div>
        {current ? (
          <>
            <ul className="text-sm space-y-1">
              {describeRules(current).map((line) => (
                <li key={line}>{line}</li>
              ))}
            </ul>
            <p className="text-xs text-muted-foreground">Since {formatDateTime(current.effectiveFrom)}</p>
          </>
        ) : (
          <p className="text-sm text-destructive">No fee rules are active. New payments will fail until you set some.</p>
        )}
        {canManage && !editing && <div className="pt-2"><Button onClick={() => setEditing(true)}>Change fees</Button></div>}
      </div>

      {editing && <div className="bg-card border border-border rounded-xl p-5 space-y-4">
        <div>
          <h2 className="text-sm font-semibold">Change fees</h2>
          <p className="text-xs text-muted-foreground">
            Changes apply to new payments only. Payments already made keep the fees they were charged under.
          </p>
        </div>

        <div className="grid sm:grid-cols-2 gap-4">
          <div>
            <Label className="text-xs">Platform fee</Label>
            <Select value={feeType} onValueChange={(v) => setFeeType(v as typeof feeType)}>
              <SelectTrigger aria-label="Platform fee type"><SelectValue /></SelectTrigger>
              <SelectContent>
                {Object.entries(FEE_TYPES).map(([k, label]) => (
                  <SelectItem key={k} value={k}>{label}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div>
            <Label className="text-xs">Who pays the fee</Label>
            <Select value={paidBy} onValueChange={(v) => setPaidBy(v as typeof paidBy)} disabled={feeType === "none"}>
              <SelectTrigger aria-label="Who pays the platform fee"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="organizer">Organizer (deducted from payout)</SelectItem>
                <SelectItem value="attendee">Buyer (added at checkout)</SelectItem>
              </SelectContent>
            </Select>
          </div>
          {needsPercent && (
            <div>
              <Label htmlFor="fee-percent" className="text-xs">Fee percentage (%)</Label>
              <Input id="fee-percent" type="number" min={0} max={100} step="0.01" value={feePercent} onChange={(e) => setFeePercent(e.target.value)} />
            </div>
          )}
          {needsFixed && (
            <div>
              <Label htmlFor="fee-fixed" className="text-xs">Fixed fee (₹)</Label>
              <Input id="fee-fixed" type="number" min={0} step="0.01" value={feeFixed} onChange={(e) => setFeeFixed(e.target.value)} />
            </div>
          )}
          <div>
            <Label className="text-xs">Tax</Label>
            <Select value={taxMode} onValueChange={(v) => setTaxMode(v as typeof taxMode)}>
              <SelectTrigger aria-label="Tax"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="none">No tax added</SelectItem>
                <SelectItem value="configured">Add tax</SelectItem>
              </SelectContent>
            </Select>
          </div>
          {taxMode === "configured" && (
            <>
              <div>
                <Label htmlFor="tax-percent" className="text-xs">Tax percentage (%)</Label>
                <Input id="tax-percent" type="number" min={0} max={100} step="0.01" value={taxPercent} onChange={(e) => setTaxPercent(e.target.value)} />
              </div>
              <div>
                <Label className="text-xs">Tax applies to</Label>
                <Select value={taxBasis} onValueChange={(v) => setTaxBasis(v as typeof taxBasis)}>
                  <SelectTrigger aria-label="Tax applies to"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="base_amount">Ticket / stall price</SelectItem>
                    <SelectItem value="base_plus_fee">Price plus platform fee</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </>
          )}
          <div>
            <Label htmlFor="processing" className="text-xs">Payment gateway cost (%) <span className="text-muted-foreground">(optional)</span></Label>
            <Input id="processing" type="number" min={0} max={100} step="0.01" value={processing} onChange={(e) => setProcessing(e.target.value)} placeholder="2.36" />
            <p className="mt-1 text-xs text-muted-foreground">For your own reports only. Razorpay's 2% plus 18% GST is 2.36.</p>
          </div>
          <div>
            <Label htmlFor="pricing-note" className="text-xs">Note <span className="text-muted-foreground">(optional)</span></Label>
            <Input id="pricing-note" value={description} onChange={(e) => setDescription(e.target.value)} maxLength={200} placeholder="Why the fees are changing" />
          </div>
        </div>

        {validation && <p className="text-xs text-destructive">{validation}</p>}
        <div className="flex justify-end gap-2">
          <Button variant="outline" onClick={() => { setEditing(false); setSeeded(false); }}>Cancel</Button>
          <Button onClick={() => { setLegalUpdated(false); setConfirm(true); }} disabled={!!validation || publish.isPending}>
            Publish new fees
          </Button>
        </div>
      </div>}

      <div className="bg-card border border-border rounded-xl p-5 space-y-3">
        <h2 className="text-sm font-semibold">History</h2>
        <ul className="divide-y divide-border">
          {data.versions.map((v) => (
            <li key={v.id} className="py-3 space-y-1">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-sm font-medium">{formatDateTime(v.effectiveFrom)}</span>
                {v.id === data.currentId && <StatusBadge status="active" />}
                <span className="text-xs text-muted-foreground">{v.paymentCount} payment{v.paymentCount === 1 ? "" : "s"}</span>
              </div>
              <p className="text-xs text-muted-foreground">{describeRules(v).join(" · ")}</p>
              {v.description && !WRITTEN_AT_SETUP.has(v.code) && <p className="text-xs">{v.description}</p>}
            </li>
          ))}
        </ul>
      </div>

      <AlertDialog open={confirm} onOpenChange={setConfirm}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Publish new fees?</AlertDialogTitle>
            <AlertDialogDescription>
              Every new ticket, stall and plan payment will use these fees straight away. Payments already made are not changed.
            </AlertDialogDescription>
            {startsCharging && (
              <div role="alert" className="rounded-lg border border-warning/40 bg-warning/10 p-3 text-left text-xs text-warning-ink space-y-2">
                <p className="font-semibold">This starts charging a platform fee. The site promises 0% commission today.</p>
                <p>These update by themselves: the Pricing page, plan purchase panel, About, How exhibitions work and the payment account card.</p>
                <p>These are written text and do not: the Terms of Service ("0% commission" clause) and the Refund policy ("no ExhibitTix fee"). Update them first.</p>
                <div className="flex items-start gap-2 pt-1">
                  <Checkbox id="legal-updated" checked={legalUpdated} onCheckedChange={(v) => setLegalUpdated(v === true)} />
                  <Label htmlFor="legal-updated" className="text-xs font-medium leading-snug">I have updated the Terms of Service and Refund policy</Label>
                </div>
              </div>
            )}
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={handlePublish} disabled={publish.isPending || (startsCharging && !legalUpdated)}>
              {publish.isPending ? "Publishing..." : "Publish new fees"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
