import { useState, type FormEvent } from "react";
import { CalendarClock } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { useConfirm } from "@/components/ui/confirm-dialog";
import { useMoveInstalment, useOrganizerStallPlan, useSaveStallPlan, type OrganizerStallPlan } from "@/hooks/organizer/useStallPaymentPlan";
import { formatMoney } from "@/lib/money";
import { evenShares, nextPart, planDay, planPartName, scheduleSummary, suggestDates, type StallPlanMissedRule, type StallPlanSettings } from "@/lib/stallPlan";
import { cn } from "@/lib/utils";

const EXAMPLE = 50_000;
const errorText = (err: unknown) => (err instanceof Error ? err.message : "We couldn't save that. Please try again.");

/** A few choices as buttons. A saved value that is not one of them is offered too. */
function Choice({ label, options, value, onChange, suffix = "" }: { label: string; options: number[]; value: number; onChange: (value: number) => void; suffix?: string }) {
  const all = options.includes(value) ? options : [...options, value].sort((a, b) => a - b);
  return (
    <div className="space-y-2">
      <p className="text-sm font-medium">{label}</p>
      <div className="flex flex-wrap gap-2" role="group" aria-label={label}>
        {all.map((option) => (
          <Button key={option} type="button" variant="outline" aria-pressed={option === value} className={cn("h-11 min-w-14", option === value && "border-primary bg-primary/10 text-primary hover:bg-primary/10")} onClick={() => onChange(option)}>{option}{suffix}</Button>
        ))}
      </div>
    </div>
  );
}

const RULES: Array<{ value: StallPlanMissedRule; title: string; text: string }> = [
  { value: "KEEP", title: "Keep the stall for them", text: "You get a notice and talk to them yourself." },
  { value: "RELEASE_KEEP_DEPOSIT", title: "Release the stall, keep the deposit", text: "Anything they paid after the deposit is refunded." },
  { value: "RELEASE_REFUND_ALL", title: "Release the stall, refund everything", text: "The deposit is refunded too." },
];

function PlanDialog({ exhibitionId, data, onClose }: { exhibitionId: string; data: OrganizerStallPlan; onClose: () => void }) {
  const save = useSaveStallPlan(exhibitionId);
  const [plan, setPlan] = useState<StallPlanSettings>(() => data.plan ?? {
    enabled: true, depositPercent: 30, missedRule: "RELEASE_KEEP_DEPOSIT", graceDays: 7,
    instalments: evenShares(30, 2).map((percent, index) => ({ percent, dueOn: suggestDates(data.today, data.startsOn, 2, 7)[index] })),
  });
  const [error, setError] = useState("");
  const change = (next: Partial<StallPlanSettings>) => { setPlan((current) => ({ ...current, ...next })); setError(""); };
  const setPart = (index: number, part: Partial<StallPlanSettings["instalments"][number]>) =>
    change({ instalments: plan.instalments.map((row, at) => (at === index ? { ...row, ...part } : row)) });
  const setShape = (depositPercent: number, count: number) => {
    const dates = count === plan.instalments.length ? plan.instalments.map((part) => part.dueOn) : suggestDates(data.today, data.startsOn, count, plan.graceDays);
    change({ depositPercent, instalments: evenShares(depositPercent, count).map((percent, index) => ({ percent, dueOn: dates[index] })) });
  };
  const total = plan.depositPercent + plan.instalments.reduce((sum, part) => sum + (part.percent || 0), 0);

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (total !== 100) { setError(`The deposit and the later payments add up to ${total}%. They must add up to 100%.`); return; }
    if (plan.instalments.some((part) => !part.dueOn)) { setError("Choose a date for every payment."); return; }
    save.mutate({ ...plan, enabled: true }, {
      onSuccess: () => { toast.success("Exhibitors can now pay in parts."); onClose(); },
      onError: (err) => setError(errorText(err)),
    });
  };

  return (
    <Dialog open onOpenChange={(open) => !open && !save.isPending && onClose()}>
      <DialogContent className="max-h-[100dvh] max-w-lg overflow-y-auto sm:max-h-[90vh]">
        <DialogHeader>
          <DialogTitle>Payment plan for stalls</DialogTitle>
          <DialogDescription>Exhibitors choose between paying everything now and this plan. It is their stall as soon as the deposit is paid.</DialogDescription>
        </DialogHeader>
        <form onSubmit={submit} className="space-y-5" noValidate>
          <Choice label="Deposit" options={[20, 30, 50]} suffix="%" value={plan.depositPercent} onChange={(value) => setShape(value, plan.instalments.length)} />
          <Choice label="Payments after the deposit" options={[1, 2, 3, 4]} value={plan.instalments.length} onChange={(value) => setShape(plan.depositPercent, value)} />
          <ul className="space-y-3">
            {plan.instalments.map((part, index) => (
              <li key={index} className="grid grid-cols-[5.5rem_1fr] items-end gap-3">
                <div className="space-y-1">
                  <Label htmlFor={`plan-share-${index}`} className="text-xs">{planPartName(index + 1)}, %</Label>
                  <Input id={`plan-share-${index}`} type="number" inputMode="numeric" min={1} max={95} value={part.percent || ""} onChange={(event) => setPart(index, { percent: Math.trunc(Number(event.target.value)) || 0 })} />
                </div>
                <div className="space-y-1">
                  <Label htmlFor={`plan-date-${index}`} className="text-xs">Pay by</Label>
                  <Input id={`plan-date-${index}`} type="date" min={data.today} max={data.startsOn ?? undefined} value={part.dueOn} onChange={(event) => setPart(index, { dueOn: event.target.value })} />
                </div>
              </li>
            ))}
          </ul>
          {total === 100 && (
            <p className="rounded-lg bg-muted/50 p-3 text-sm text-muted-foreground">
              Example, a stall of {formatMoney(EXAMPLE)}: {formatMoney((EXAMPLE * plan.depositPercent) / 100)} now, then {plan.instalments.map((part) => `${formatMoney((EXAMPLE * part.percent) / 100)}${part.dueOn ? ` by ${planDay(part.dueOn)}` : ""}`).join(", ")}.
            </p>
          )}
          <div className="space-y-2">
            <p id="plan-missed" className="text-sm font-medium">If a payment is missed</p>
            <RadioGroup aria-labelledby="plan-missed" value={plan.missedRule} onValueChange={(value) => change({ missedRule: value as StallPlanMissedRule })}>
              {RULES.map((rule) => (
                <label key={rule.value} className="flex min-h-11 cursor-pointer items-start gap-3 rounded-lg border border-border p-3 has-[[data-state=checked]]:border-primary has-[[data-state=checked]]:bg-primary/5">
                  <RadioGroupItem value={rule.value} className="mt-0.5" />
                  <span className="text-sm"><span className="block font-medium">{rule.title}</span><span className="block text-xs text-muted-foreground">{rule.text}</span></span>
                </label>
              ))}
            </RadioGroup>
          </div>
          {plan.missedRule !== "KEEP" && <Choice label="Days late before the stall is released" options={[3, 7, 14]} value={plan.graceDays} onChange={(graceDays) => change({ graceDays })} />}
          <p className="text-xs text-muted-foreground">Exhibitors who already started a plan keep the dates and rule they agreed to.</p>
          {error && <p role="alert" className="text-sm text-destructive-ink">{error}</p>}
          <DialogFooter className="gap-2">
            <Button type="button" variant="outline" onClick={onClose} disabled={save.isPending}>Cancel</Button>
            <Button type="submit" disabled={save.isPending}>{save.isPending ? "Saving..." : "Save and offer it"}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

type Row = OrganizerStallPlan["schedules"][number];

function MoveDateDialog({ exhibitionId, row, today, startsOn, onClose }: { exhibitionId: string; row: Row; today: string; startsOn: string | null; onClose: () => void }) {
  const move = useMoveInstalment(exhibitionId);
  const part = nextPart(row);
  const [dueOn, setDueOn] = useState(part?.missed ? "" : part?.dueOn ?? "");
  const [error, setError] = useState("");
  if (!part) return null;
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!dueOn) { setError("Choose a date."); return; }
    move.mutate({ scheduleId: row.id, instalmentId: part.id, dueOn }, {
      onSuccess: () => { toast.success(`${row.companyName} can now pay until ${planDay(dueOn)}.`); onClose(); },
      onError: (err) => setError(errorText(err)),
    });
  };
  return (
    <Dialog open onOpenChange={(open) => !open && !move.isPending && onClose()}>
      <DialogContent className="max-w-sm">
        <DialogHeader>
          <DialogTitle>Give another date</DialogTitle>
          <DialogDescription>{row.companyName} still has to pay {formatMoney(part.amount)}, due {planDay(part.dueOn)}.</DialogDescription>
        </DialogHeader>
        <form onSubmit={submit} className="space-y-4" noValidate>
          <div className="space-y-1">
            <Label htmlFor="move-date">New date</Label>
            <Input id="move-date" type="date" min={today} max={startsOn ?? undefined} value={dueOn} onChange={(event) => { setDueOn(event.target.value); setError(""); }} aria-invalid={Boolean(error)} aria-describedby={error ? "move-date-error" : undefined} />
            {error && <p id="move-date-error" role="alert" className="text-sm text-destructive-ink">{error}</p>}
          </div>
          <DialogFooter className="gap-2">
            <Button type="button" variant="outline" onClick={onClose} disabled={move.isPending}>Cancel</Button>
            <Button type="submit" disabled={move.isPending}>{move.isPending ? "Saving..." : "Save date"}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

const ORDER = { late: 0, ok: 1, done: 2, ended: 3 } as const;

/** Lets exhibitors pay for a stall in parts, and shows who still owes what. Hidden while plans are off for everybody. */
export function StallPaymentPlanCard({ exhibitionId, canMoveDates }: { exhibitionId: string; canMoveDates: boolean }) {
  const { data } = useOrganizerStallPlan(exhibitionId);
  const save = useSaveStallPlan(exhibitionId);
  const confirm = useConfirm();
  const [editing, setEditing] = useState(false);
  // Open by itself while somebody is late, and it stays open when that is settled.
  const [listOpen, setListOpen] = useState<boolean | null>(null);
  const [moving, setMoving] = useState<Row | null>(null);
  if (!data || (!data.available && data.schedules.length === 0)) return null;

  const { plan, schedules } = data;
  const on = data.available && plan?.enabled === true;
  const rows = schedules.map((row) => ({ row, summary: scheduleSummary(row) })).sort((a, b) => ORDER[a.summary.tone] - ORDER[b.summary.tone]);
  const late = rows.filter(({ summary }) => summary.tone === "late").length;

  const turnOff = async () => {
    if (!plan) return;
    const sure = await confirm({ title: "Stop offering the payment plan?", description: "New exhibitors pay for the whole stall at once. Plans that already started carry on.", confirmLabel: "Stop offering it", cancelLabel: "Keep it" });
    if (!sure) return;
    save.mutate({ ...plan, enabled: false }, { onSuccess: () => toast.success("The payment plan is off."), onError: (err) => toast.error(errorText(err)) });
  };

  return (
    <div id="field-payment-plan" className="space-y-4 rounded-xl border border-border bg-card p-4">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="space-y-1">
          <h3 className="flex items-center gap-2 font-semibold"><CalendarClock className="h-5 w-5 text-primary" aria-hidden="true" />Payment plan</h3>
          <p className="text-sm text-muted-foreground">
            {on && plan
              ? `On: ${plan.depositPercent}% deposit, then ${plan.instalments.map((part) => `${part.percent}% by ${planDay(part.dueOn)}`).join(", ")}.`
              : "Let exhibitors pay a deposit now and the rest on dates you choose."}
          </p>
          {on && data.problem && <p role="status" className="text-sm text-destructive-ink">Not offered right now. {data.problem}</p>}
        </div>
        {data.available && (
          <div className="flex shrink-0 gap-2">
            {on && <Button variant="ghost" disabled={save.isPending} onClick={() => void turnOff()}>Turn off</Button>}
            <Button variant="outline" onClick={() => setEditing(true)}>{on ? "Change plan" : "Set up"}</Button>
          </div>
        )}
      </div>

      {rows.length > 0 && (
        <details open={listOpen ?? late > 0} onToggle={(event) => setListOpen(event.currentTarget.open)} className="border-t border-border pt-3 text-sm">
          <summary className="cursor-pointer font-medium">
            {rows.length} {rows.length === 1 ? "exhibitor pays" : "exhibitors pay"} in parts{late > 0 && <span className="text-destructive-ink">, {late} late</span>}
          </summary>
          <ul className="mt-2 divide-y divide-border">
            {rows.map(({ row, summary }) => (
              <li key={row.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 py-3">
                <div className="min-w-0 flex-1 basis-48">
                  <p className="truncate font-medium">{row.companyName}</p>
                  <p className="text-xs text-muted-foreground">{row.stallCode ? `Stall ${row.stallCode} · ` : ""}{formatMoney(row.paid)} of {formatMoney(row.total)} paid</p>
                </div>
                <p className={cn(summary.tone === "late" ? "text-destructive-ink" : "text-muted-foreground")}>{summary.text}</p>
                {canMoveDates && nextPart(row) && <Button size="sm" variant="outline" className="h-11 sm:h-9" aria-label={`Give ${row.companyName} another date`} onClick={() => setMoving(row)}>Give another date</Button>}
              </li>
            ))}
          </ul>
        </details>
      )}

      {editing && <PlanDialog exhibitionId={exhibitionId} data={data} onClose={() => setEditing(false)} />}
      {moving && <MoveDateDialog exhibitionId={exhibitionId} row={moving} today={data.today} startsOn={data.startsOn} onClose={() => setMoving(null)} />}
    </div>
  );
}
