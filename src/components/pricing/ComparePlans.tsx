import { useState } from "react";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import type { LivePlan } from "@/lib/planCatalogue";
import { cn } from "@/lib/utils";

const count = (n: number | null) => (n === null ? "Unlimited" : n.toLocaleString("en-IN"));
const yes = () => "Yes";
const stallsOnly = (p: LivePlan) => (p.exhibitions ? "Yes" : "No");

type Row = [label: string, value: (p: LivePlan) => string];

function rowsFor(plans: LivePlan[]): Array<{ title: string; rows: Row[] }> {
  const ai = plans.some((p) => p.aiHelp !== undefined);
  return [
    {
      title: "What you can run",
      rows: [
        ["Events", (p) => (p.billingInterval === "yearly" && p.eventLimit !== null ? `${count(p.eventLimit)} a year` : count(p.eventLimit))],
        ["Attendees per event", (p) => count(p.attendeePerEventLimit)],
        ["Stalls", (p) => (p.stallLimit === 0 ? "None" : count(p.stallLimit))],
        ["Team seats", (p) => count(p.teamMemberLimit)],
      ],
    },
    {
      title: "What you get",
      rows: [
        ["Tickets and QR check-in", yes],
        ["Floor plan and stall booking", stallsOnly],
        ["Lead capture", yes],
        ...(ai ? [["AI help each month", (p: LivePlan) => (p.aiHelp ? `${count(p.aiHelp.fills)} brochure fills, ${count(p.aiHelp.questions)} questions` : "No monthly limit")] as Row] : []),
        ["Support", (p) => p.support ?? "Email"],
      ],
    },
  ];
}

/** Every difference between the plans, always open. Four plans side by side on a computer, any two on a phone. */
export function ComparePlans({ plans, first, second }: { plans: LivePlan[]; first?: string; second?: string }) {
  const [left, setLeft] = useState(first);
  const [right, setRight] = useState(second);
  const a = plans.find((p) => p.code === left) ?? plans[0];
  const b = plans.find((p) => p.code === right && p.code !== a?.code) ?? plans.find((p) => p.code !== a?.code);
  if (!a || !b) return null;
  return (
    <>
      <div className="grid grid-cols-2 gap-2 md:hidden">
        {([[a, setLeft, "First plan to compare"], [b, setRight, "Second plan to compare"]] as const).map(([chosen, choose, label]) => (
          <Select key={label} value={chosen.code} onValueChange={choose}>
            <SelectTrigger aria-label={label}><SelectValue /></SelectTrigger>
            <SelectContent>
              {plans.map((p) => <SelectItem key={p.code} value={p.code} disabled={p.code === (chosen === a ? b : a).code}>{p.name}</SelectItem>)}
            </SelectContent>
          </Select>
        ))}
      </div>
      <Table plans={[a, b]} className="mt-3 md:hidden" />
      <Table plans={plans} className="hidden md:block" />
    </>
  );
}

function Table({ plans, className }: { plans: LivePlan[]; className?: string }) {
  return (
    <div className={cn("overflow-hidden rounded-xl border border-border bg-card", className)}>
      <table className="w-full table-fixed text-left text-sm">
        <caption className="sr-only">Plans compared</caption>
        <thead>
          <tr>
            <td className="w-[34%] px-3 py-3 md:w-[28%] md:px-5" />
            {plans.map((p) => <th key={p.code} scope="col" className="px-2 py-3 font-semibold md:px-4">{p.name}</th>)}
          </tr>
        </thead>
        {rowsFor(plans).map((group) => (
          <tbody key={group.title} className="divide-y divide-border border-t border-border">
            <tr className="bg-muted/60"><th scope="colgroup" colSpan={plans.length + 1} className="px-3 py-2 font-semibold md:px-5">{group.title}</th></tr>
            {group.rows.map(([label, value]) => (
              <tr key={label}>
                <th scope="row" className="px-3 py-2 align-top font-normal text-muted-foreground md:px-5">{label}</th>
                {plans.map((p) => <td key={p.code} className="break-words px-2 py-2 align-top md:px-4">{value(p)}</td>)}
              </tr>
            ))}
          </tbody>
        ))}
      </table>
    </div>
  );
}
