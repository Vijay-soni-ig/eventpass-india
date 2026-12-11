/** Lead totals as both lead APIs return them: exhibition leads and standalone-event leads. */
export interface LeadTotals {
  totalLeads: number;
  newLeads: number;
  contactedLeads: number;
  convertedLeads: number;
  lostLeads: number;
  conversionRate: number;
  followUpsDue: number;
  visitorsInteractedWith: number;
}

/**
 * An exhibitor's leads across exhibitions and standalone events. Counts add up; the conversion rate is worked out again
 * from the combined counts (averaging two rates would weigh a handful of event leads like hundreds of exhibition ones).
 * Undefined while neither has loaded.
 */
export function combineLeadAnalytics(...parts: Array<LeadTotals | undefined | null>): LeadTotals | undefined {
  const loaded = parts.filter((part): part is LeadTotals => !!part);
  if (loaded.length === 0) return undefined;
  const sum = (key: Exclude<keyof LeadTotals, "conversionRate">) => loaded.reduce((total, part) => total + (part[key] ?? 0), 0);
  const totalLeads = sum("totalLeads");
  const convertedLeads = sum("convertedLeads");
  return {
    totalLeads,
    newLeads: sum("newLeads"),
    contactedLeads: sum("contactedLeads"),
    convertedLeads,
    lostLeads: sum("lostLeads"),
    conversionRate: totalLeads > 0 ? convertedLeads / totalLeads : 0,
    followUpsDue: sum("followUpsDue"),
    visitorsInteractedWith: sum("visitorsInteractedWith"),
  };
}
