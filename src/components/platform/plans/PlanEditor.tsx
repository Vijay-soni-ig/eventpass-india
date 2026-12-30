import { useState } from "react";
import { toast } from "sonner";
import { PlanCard } from "@/components/pricing/PlanCard";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { useUpdateCataloguePlan, type CataloguePlan, type CataloguePlanPatch } from "@/hooks/platform/usePlatformAdmin";
import { ApiError } from "@/lib/apiClient";
import { limitText, LIMITS, planChanges, previewPlan } from "./planChanges";

const Field = ({ id, label, hint, children }: { id: string; label: string; hint?: string; children: React.ReactNode }) => (
  <div>
    <Label htmlFor={id} className="text-sm">{label}</Label>
    {children}
    {hint && <p className="mt-1 text-xs text-muted-foreground">{hint}</p>}
  </div>
);

/** Everything about one plan: what it costs and includes, and what the website says. Says what will change before saving. */
export function PlanEditor({ plan, recommendedNow, onClose }: { plan: CataloguePlan; recommendedNow: string | null; onClose: () => void }) {
  const update = useUpdateCataloguePlan();
  const [price, setPrice] = useState(String(plan.price));
  // An empty box means unlimited.
  const [limits, setLimits] = useState(() => Object.fromEntries(LIMITS.map((l) => [l.key, plan[l.key] === null ? "" : String(plan[l.key])])));
  const [name, setName] = useState(plan.name);
  const [tagline, setTagline] = useState(plan.websiteTagline ?? "");
  const [points, setPoints] = useState(plan.websitePoints.join("\n"));
  const [support, setSupport] = useState(plan.websiteSupport ?? "");
  const [recommended, setRecommended] = useState(plan.recommended);

  const pointList = points.split("\n").map((line) => line.trim()).filter(Boolean);
  const error = (() => {
    if (price.trim() === "" || !(Number(price) >= 0)) return "Enter a price of 0 or more.";
    for (const l of LIMITS) {
      const v = limits[l.key].trim();
      if (v !== "" && !(Number.isInteger(Number(v)) && Number(v) >= 0)) return `${l.label} must be a whole number, or empty for unlimited.`;
    }
    if (!name.trim()) return "Enter a plan name.";
    if (!tagline.trim() && plan.websiteTagline) return "Enter a short line for the website.";
    if (!support.trim() && plan.websiteSupport) return "Enter what support this plan gets.";
    if (pointList.length > 6 || pointList.some((p) => p.length > 80)) return "Write at most 6 points, each up to 80 letters.";
    return null;
  })();

  const next: CataloguePlanPatch = {
    price: Number(price),
    ...Object.fromEntries(LIMITS.map((l) => [l.key, limits[l.key].trim() === "" ? null : Number(limits[l.key])])),
    name: name.trim(),
    ...(tagline.trim() ? { websiteTagline: tagline.trim() } : {}),
    websitePoints: pointList,
    ...(support.trim() ? { websiteSupport: support.trim() } : {}),
    recommended,
  };
  const { patch, sentences } = planChanges(plan, next, recommendedNow);
  const preview = previewPlan(plan, next);

  const save = () =>
    update.mutate(
      { id: plan.id, ...patch },
      {
        onSuccess: () => {
          toast.success(`${name.trim()} saved.`);
          onClose();
        },
        onError: (err) => toast.error(err instanceof ApiError ? err.message : "Couldn't save the plan."),
      },
    );

  return (
    <div className="mt-6 space-y-8">
      <section className="space-y-4" aria-labelledby="edit-limits">
        <h3 id="edit-limits" className="font-semibold">Price and limits</h3>
        <Field id="plan-price" label="Price (₹)" hint={plan.code === "enterprise" ? "0 shows as “From ₹3,00,000” on the website." : undefined}>
          <Input id="plan-price" type="number" min={0} step="0.01" value={price} onChange={(e) => setPrice(e.target.value)} />
        </Field>
        <div className="grid grid-cols-2 items-end gap-3">
          {LIMITS.map((l) => (
            <Field key={l.key} id={`limit-${l.key}`} label={l.label}>
              <Input id={`limit-${l.key}`} type="number" min={0} step={1} placeholder="Unlimited" value={limits[l.key]} onChange={(e) => setLimits((prev) => ({ ...prev, [l.key]: e.target.value }))} />
            </Field>
          ))}
        </div>
        <p className="text-xs text-muted-foreground">
          Empty means unlimited. {plan.aiHelp ? `AI help each month: ${limitText(plan.aiHelp.expo_draft)} brochure fills and ${limitText(plan.aiHelp.ask_event)} questions (fixed).` : "AI help has no monthly limit on this plan."}
        </p>
      </section>

      <section className="space-y-4" aria-labelledby="edit-website">
        <h3 id="edit-website" className="font-semibold">Website text</h3>
        <Field id="plan-name" label="Plan name"><Input id="plan-name" value={name} onChange={(e) => setName(e.target.value)} maxLength={80} /></Field>
        <Field id="plan-tagline" label="Short line"><Input id="plan-tagline" value={tagline} onChange={(e) => setTagline(e.target.value)} maxLength={80} /></Field>
        <Field id="plan-points" label="Extra points" hint="One on each line. The limits above are listed by themselves.">
          <Textarea id="plan-points" rows={3} value={points} onChange={(e) => setPoints(e.target.value)} />
        </Field>
        <Field id="plan-support" label="Support"><Input id="plan-support" value={support} onChange={(e) => setSupport(e.target.value)} maxLength={60} /></Field>
        <div className="flex items-center justify-between gap-4">
          <Label htmlFor="plan-recommended" className="text-sm">Mark as “Recommended”</Label>
          <Switch id="plan-recommended" checked={recommended} onCheckedChange={setRecommended} />
        </div>
      </section>

      <section className="space-y-3" aria-labelledby="edit-preview">
        <h3 id="edit-preview" className="font-semibold">How it will look on the website</h3>
        <PlanCard plan={preview} recommended={recommended} compact={false} action={<div aria-hidden="true" className="rounded-md border border-input py-2 text-center text-sm font-medium">{plan.code === "free" ? "Start free" : plan.code === "enterprise" ? "Talk to us" : `Choose ${preview.name}`}</div>} />
      </section>

      <div className="sticky bottom-0 -mx-6 -mb-6 space-y-3 border-t border-border bg-background px-6 py-4">
        {error ? (
          <p role="alert" className="text-sm text-destructive">{error}</p>
        ) : (
          sentences.length > 0 && (
            <ul aria-label="What will change" className="max-h-40 space-y-1 overflow-y-auto text-sm">
              {sentences.map((line) => <li key={line}>{line}</li>)}
            </ul>
          )
        )}
        <div className="flex justify-end gap-2">
          <Button variant="outline" onClick={onClose}>Cancel</Button>
          <Button onClick={save} disabled={!!error || sentences.length === 0 || update.isPending}>{update.isPending ? "Saving..." : "Save"}</Button>
        </div>
      </div>
    </div>
  );
}
