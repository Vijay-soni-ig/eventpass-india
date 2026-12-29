import { useEffect, useState } from "react";
import { PageHeader } from "@/components/ui/page-header";
import { Settings2, ShieldAlert, ShieldCheck, SlidersHorizontal, Sparkles, Wrench } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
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
import { AdminTwoFactorCard } from "@/components/platform/AdminTwoFactorCard";
import { cn } from "@/lib/utils";
import { toast } from "sonner";
import { useAiSpending, usePlatformSettings, useUpdatePlatformSettings, type PlatformSettingsData } from "@/hooks/platform/usePlatformAdmin";
import { ApiError } from "@/lib/apiClient";

type FormState = Omit<PlatformSettingsData, "id" | "updatedAt" | "updatedByUserId">;

const SECTIONS = [
  { key: "general", label: "General", icon: SlidersHorizontal },
  { key: "platform", label: "Platform", icon: Settings2 },
  { key: "ai", label: "AI help", icon: Sparkles },
  { key: "maintenance", label: "Maintenance", icon: Wrench },
  { key: "security", label: "Sign-in security", icon: ShieldCheck },
] as const;

/** The monthly limit is the switch: without one, AI help is off everywhere. */
function AiHelpSettings({ limit, onLimit }: { limit: number | null; onLimit: (limit: number | null) => void }) {
  const { data: ai } = useAiSpending();
  return (
    <div className="space-y-4 rounded-xl border border-border bg-card p-5">
      <div className="space-y-1">
        <Label htmlFor="platform-ai-limit">Most to spend on AI help in a month (₹)</Label>
        <Input
          id="platform-ai-limit"
          inputMode="numeric"
          className="max-w-xs"
          placeholder="e.g. 2000"
          value={limit === null ? "" : String(limit)}
          onChange={(e) => {
            const digits = e.target.value.replace(/\D/g, "").slice(0, 7);
            onLimit(digits === "" ? null : Math.min(1_000_000, Number(digits)));
          }}
        />
        <p className="text-xs text-muted-foreground">Leave it empty to keep AI help off. When the limit is reached, AI help stops until the 1st of next month and every form still works.</p>
      </div>
      {ai && <p className="text-sm">Spent this month: ₹{ai.spentThisMonthInr.toLocaleString("en-IN")}{limit ? ` of ₹${limit.toLocaleString("en-IN")}` : ""}</p>}
      {ai && !ai.keyReady && <p className="text-sm text-warning-ink">AI help also needs an Anthropic API key on the server (ANTHROPIC_API_KEY). Until then it stays off.</p>}
    </div>
  );
}

export default function PlatformSettings() {
  const { data: settings, isLoading, isError, refetch } = usePlatformSettings();
  const update = useUpdatePlatformSettings();

  const [form, setForm] = useState<FormState | null>(null);
  const [confirmMaintenance, setConfirmMaintenance] = useState(false);
  const [section, setSection] = useState<(typeof SECTIONS)[number]["key"]>("general");

  useEffect(() => {
    if (settings && !form) {
      const { id, updatedAt, updatedByUserId, ...rest } = settings;
      setForm(rest);
    }
  }, [settings, form]);

  if (isLoading) return <LoadingState label="Loading settings..." />;
  if (isError || !settings) return <ErrorState description="Couldn't load platform settings." onRetry={() => refetch()} />;
  if (!form) return <LoadingState label="Loading settings..." />;

  const baseline: FormState = (() => {
    const { id, updatedAt, updatedByUserId, ...rest } = settings;
    return rest;
  })();
  const dirty = JSON.stringify(form) !== JSON.stringify(baseline);

  const set = <K extends keyof FormState>(key: K, value: FormState[K]) => setForm((prev) => (prev ? { ...prev, [key]: value } : prev));

  const handleSave = () => {
    if (!form) return;
    update.mutate(form, {
      onSuccess: (saved) => {
        // Show exactly what was saved (the server trims text), so nothing is left marked as unsaved.
        const { id: _id, updatedAt: _updatedAt, updatedByUserId: _by, ...rest } = saved;
        setForm(rest);
        toast.success("Settings saved successfully.");
      },
      onError: (err) => toast.error(err instanceof ApiError ? err.message : "Some changes could not be saved."),
    });
  };

  const handleReset = () => setForm(baseline);

  const handleMaintenanceToggle = () => {
    if (!form) return;
    if (!form.maintenanceMode) {
      setConfirmMaintenance(true);
      return;
    }
    set("maintenanceMode", false);
  };

  return (
    <div className="space-y-6">

      <PageHeader
        title="System settings" description="Configure platform-wide preferences and operational controls."
        actions={
          <>
            <div className="flex flex-wrap items-center gap-2">
          {dirty && <span className="text-xs text-warning-ink font-medium">Unsaved changes</span>}
          <Button variant="outline" onClick={handleReset} disabled={!dirty}>
            Reset
          </Button>
          <Button onClick={handleSave} disabled={!dirty || update.isPending}>
            {update.isPending ? "Saving..." : "Save changes"}
          </Button>
        </div>
          </>
        }
      />

      <p className="text-xs text-muted-foreground bg-secondary/40 border border-border rounded-lg p-3">
        Only settings the platform actually uses are shown here: public contact details, the switches for new organizers and new events, and
        maintenance mode, and your own sign-in security. Payment and email provider credentials and third-party integrations are configured on the server, not here.
      </p>

      <div className="grid lg:grid-cols-[220px_1fr] gap-6">
        <nav className="flex lg:flex-col gap-1 overflow-x-auto lg:overflow-visible">
          {SECTIONS.map((s) => (
            <button
              key={s.key}
              onClick={() => setSection(s.key)}
              className={cn(
                "flex min-h-11 items-center gap-2 px-3 py-2 rounded-lg text-sm font-medium text-left whitespace-nowrap transition-colors md:min-h-0",
                section === s.key ? "bg-primary/10 text-primary" : "text-muted-foreground hover:bg-secondary/50"
              )}
            >
              <s.icon className="w-4 h-4" />
              {s.label}
            </button>
          ))}
        </nav>

        <div>
          {section === "general" && (
            <div className="bg-card border border-border rounded-xl p-5 space-y-4">
              <div>
                <Label htmlFor="platform-name" className="text-xs">Platform name</Label>
                <Input id="platform-name" value={form.platformName} onChange={(e) => set("platformName", e.target.value)} />
              </div>
              <div>
                <Label htmlFor="platform-support-email" className="text-xs">Support email</Label>
                <Input
                  id="platform-support-email"
                  type="email"
                  value={form.supportEmail ?? ""}
                  onChange={(e) => set("supportEmail", e.target.value || null)}
                  placeholder="support@exhibittix.com"
                />
                <p className="mt-1 text-xs text-muted-foreground">Shown in the footer, Contact page, Help Center and dashboards.</p>
              </div>
              <div>
                <Label htmlFor="platform-support-phone" className="text-xs">Support Phone <span className="text-muted-foreground">(optional)</span></Label>
                <Input
                  id="platform-support-phone"
                  type="tel"
                  value={form.supportPhone ?? ""}
                  onChange={(e) => set("supportPhone", e.target.value.trim() ? e.target.value : null)}
                  placeholder="+91 22 5555 0100"
                  maxLength={32}
                />
                <p className="mt-1 text-xs text-muted-foreground">Leave empty to show no phone number anywhere. Only publish a number you have confirmed.</p>
              </div>
              <div>
                <Label htmlFor="platform-support-hours" className="text-xs">Support Hours <span className="text-muted-foreground">(optional)</span></Label>
                <Input
                  id="platform-support-hours"
                  value={form.supportHours ?? ""}
                  onChange={(e) => set("supportHours", e.target.value.trim() ? e.target.value : null)}
                  placeholder="Mon–Sat, 9 AM–7 PM IST"
                  maxLength={120}
                />
              </div>
              <div>
                <Label htmlFor="platform-support-address" className="text-xs">Office Address <span className="text-muted-foreground">(optional)</span></Label>
                <Input
                  id="platform-support-address"
                  value={form.supportAddress ?? ""}
                  onChange={(e) => set("supportAddress", e.target.value.trim() ? e.target.value : null)}
                  placeholder="Registered office address"
                  maxLength={300}
                />
                <p className="mt-1 text-xs text-muted-foreground">Shown on the Contact page, Privacy Policy and Terms. Leave empty to hide it.</p>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <Label htmlFor="platform-grievance-name" className="text-xs">Grievance Officer Name <span className="text-muted-foreground">(optional)</span></Label>
                  <Input
                    id="platform-grievance-name"
                    value={form.grievanceOfficerName ?? ""}
                    onChange={(e) => set("grievanceOfficerName", e.target.value.trim() ? e.target.value : null)}
                    maxLength={120}
                  />
                </div>
                <div>
                  <Label htmlFor="platform-grievance-email" className="text-xs">Grievance Officer Email <span className="text-muted-foreground">(optional)</span></Label>
                  <Input
                    id="platform-grievance-email"
                    type="email"
                    value={form.grievanceOfficerEmail ?? ""}
                    onChange={(e) => set("grievanceOfficerEmail", e.target.value.trim() ? e.target.value : null)}
                    placeholder="Defaults to the support email"
                  />
                </div>
              </div>
            </div>
          )}

          {section === "platform" && (
            <div className="bg-card border border-border rounded-xl p-5 space-y-4">
              <p className="text-xs text-muted-foreground">
                These controls are enforced by the API. When switched off, new organizer sign-ups, or new events of any kind (including exhibitions
                and copies of exhibitions), are refused. Existing accounts and events stay available.
              </p>
              <div className="flex items-center justify-between">
                <div>
                  <p className="text-sm font-medium">Allow new organizer registrations</p>
                  <p className="text-xs text-muted-foreground">Currently {form.allowOrganizerRegistration ? "allowed" : "blocked"}</p>
                </div>
                <Switch checked={form.allowOrganizerRegistration} onCheckedChange={(v) => set("allowOrganizerRegistration", v)} aria-label="Allow new organizer registrations" />
              </div>
              <div className="flex items-center justify-between">
                <div>
                  <p className="text-sm font-medium">Allow new events and exhibitions</p>
                  <p className="text-xs text-muted-foreground">Currently {form.allowExhibitionCreation ? "allowed" : "blocked"}</p>
                </div>
                <Switch checked={form.allowExhibitionCreation} onCheckedChange={(v) => set("allowExhibitionCreation", v)} aria-label="Allow new events and exhibitions" />
              </div>
              <div className="flex items-center justify-between">
                <div>
                  <p className="text-sm font-medium">Review a new organizer's first event before it goes live</p>
                  <p className="text-xs text-muted-foreground">{form.requireEventReview ? "On: you approve each new organizer's first event from Event reviews. Later events skip it." : "Off: organizers publish on their own."}</p>
                </div>
                <Switch checked={form.requireEventReview} onCheckedChange={(v) => set("requireEventReview", v)} aria-label="Review first events before they go live" />
              </div>
              <div className="flex items-center justify-between gap-4">
                <div>
                  <p className="text-sm font-medium">Let organizers offer stall payment plans</p>
                  <p className="text-xs text-muted-foreground">{form.stallPaymentPlansEnabled ? "On: an organizer can take a deposit and the rest on later dates." : "Off: stalls are paid in one go. Plans that already started carry on."} Ask your CA or lawyer before you switch this on.</p>
                </div>
                <Switch checked={form.stallPaymentPlansEnabled} onCheckedChange={(v) => set("stallPaymentPlansEnabled", v)} aria-label="Let organizers offer stall payment plans" />
              </div>
              <div className="flex items-center justify-between gap-4">
                <div>
                  <p className="text-sm font-medium">Let organizers run an Expo Pass</p>
                  <p className="text-xs text-muted-foreground">{form.expoPassEnabled ? "On: visitors can collect stamps at stalls and use exhibitors' offers." : "Off: no stamps and no offers at any event."} Ask your CA or lawyer before you switch this on.</p>
                </div>
                <Switch checked={form.expoPassEnabled} onCheckedChange={(v) => set("expoPassEnabled", v)} aria-label="Let organizers run an Expo Pass" />
              </div>
            </div>
          )}

          {section === "ai" && <AiHelpSettings limit={form.aiMonthlyLimitInr} onLimit={(v) => set("aiMonthlyLimitInr", v)} />}

          {section === "security" && <AdminTwoFactorCard />}

          {section === "maintenance" && (
            <div className="bg-card border border-border rounded-xl p-5 space-y-4">
              <div className="flex items-center justify-between">
                <div>
                  <p className="text-sm font-medium">Maintenance Mode</p>
                  <p className="text-xs text-muted-foreground mt-0.5">
                    Status:{" "}
                    <span className={cn("font-medium", form.maintenanceMode ? "text-destructive" : "text-success-ink")}>
                      {form.maintenanceMode ? "Enabled" : "Disabled"}
                    </span>
                  </p>
                  <p className="text-xs text-muted-foreground mt-1">When enabled, non-admin API requests receive a maintenance response. Health checks, authentication, and protected platform-admin routes remain available.</p>
                </div>
                <Switch checked={form.maintenanceMode} onCheckedChange={handleMaintenanceToggle} aria-label="Maintenance mode" />
              </div>
              {form.maintenanceMode && (
                <div>
                  <Label htmlFor="platform-maintenance-message" className="text-xs">Maintenance message</Label>
                  <Input
                    id="platform-maintenance-message"
                    value={form.maintenanceMessage ?? ""}
                    onChange={(e) => set("maintenanceMessage", e.target.value || null)}
                    placeholder="We'll be back shortly."
                  />
                </div>
              )}
            </div>
          )}
        </div>
      </div>

      <AlertDialog open={confirmMaintenance} onOpenChange={setConfirmMaintenance}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle className="flex items-center gap-2">
              <ShieldAlert className="w-5 h-5 text-destructive" />
              Enable maintenance mode?
            </AlertDialogTitle>
            <AlertDialogDescription>
              Once you save, the whole site shows your maintenance message instead of working: visitors, organizers and exhibitors can't
              buy, book or manage anything until you switch it off again. Only sign-in and these platform admin pages keep working.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                set("maintenanceMode", true);
                setConfirmMaintenance(false);
              }}
            >
              Enable maintenance mode
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
