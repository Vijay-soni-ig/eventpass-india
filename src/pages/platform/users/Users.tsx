import { useEffect, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { ArrowRight, Download, Search, Users } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { ErrorState } from "@/components/ui/error-state";
import { Input } from "@/components/ui/input";
import { LoadingState } from "@/components/ui/loading-state";
import { PageHeader } from "@/components/ui/page-header";
import { PhoneFilters } from "@/components/ui/phone-filters";
import { PhoneList } from "@/components/ui/phone-list";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { StackTable } from "@/components/ui/stack-table";
import { StatusBadge } from "@/components/ui/status-badge";
import { useIsMobile } from "@/hooks/use-mobile";
import { USER_STATUS, USER_TYPE_LABEL, usePlatformUsers, useUsersAccess, type UserStatus, type UserType } from "@/hooks/platform/usePlatformUsers";
import { api } from "@/lib/apiClient";
import { formatShortDate } from "@/lib/dateFormat";
import { cn } from "@/lib/utils";

const TYPES: { value: "all" | UserType; label: string }[] = [
  { value: "all", label: "Everyone" },
  { value: "visitor", label: "Visitors" },
  { value: "exhibitor", label: "Exhibitors" },
  { value: "organizer", label: "Organizers" },
  { value: "team", label: "Admin team" },
];

const FILTERS: { key: string; label: string; options: [string, string][] }[] = [
  { key: "status", label: "Filter by status", options: [["all", "All status"], ...(Object.entries(USER_STATUS) as [UserStatus, { label: string }][]).map(([value, { label }]): [string, string] => [value, label])] },
  { key: "joined", label: "Filter by joining date", options: [["all", "Joined any time"], ["1", "Last 24 hours"], ["7", "Last 7 days"], ["30", "Last 30 days"]] },
  { key: "tickets", label: "Filter by tickets", options: [["all", "With or without tickets"], ["none", "No tickets yet"], ["some", "Has tickets"]] },
];
const KEYS = ["search", "type", "status", "joined", "tickets"];
const TH = "text-left p-3 text-xs font-medium text-muted-foreground";

export default function PlatformUsers() {
  const phone = useIsMobile();
  const { canExport } = useUsersAccess();
  // The filters live in the address, so Back from a person returns to the same list.
  const [params, setParams] = useSearchParams();
  const search = params.get("search") ?? "";
  const [searchInput, setSearchInput] = useState(search);
  const [exporting, setExporting] = useState(false);

  const change = (key: string, value: string) => setParams((current) => {
    const next = new URLSearchParams(current);
    if (value && value !== "all") next.set(key, value);
    else next.delete(key);
    if (key !== "page") next.delete("page");
    return next;
  }, { replace: true });
  // Search after a short pause in typing, not on every key. The timer uses the newest filters, never the ones from when it started.
  const latestChange = useRef(change);
  const typing = useRef<number>();
  useEffect(() => { latestChange.current = change; });
  useEffect(() => () => window.clearTimeout(typing.current), []);
  const searchFor = (text: string) => {
    setSearchInput(text);
    window.clearTimeout(typing.current);
    typing.current = window.setTimeout(() => { typing.current = undefined; latestChange.current("search", text.trim()); }, 300);
  };
  // The address can change without typing, such as by pressing "All users" in the menu: the box follows it.
  useEffect(() => { if (typing.current === undefined) setSearchInput((text) => (text.trim() === search ? text : search)); }, [search]);

  const filters = new URLSearchParams();
  for (const key of KEYS) if (params.get(key)) filters.set(key, params.get(key)!);
  const filtered = filters.toString() !== "";
  const query = new URLSearchParams(filters);
  if (params.get("page")) query.set("page", params.get("page")!);

  const { data, isLoading, isError, refetch } = usePlatformUsers(query);
  const users = data?.users ?? [];
  const total = data?.total ?? 0;
  const page = data?.page ?? 1;
  const pageSize = data?.pageSize ?? 25;
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const type = params.get("type") ?? "all";

  const clear = () => {
    window.clearTimeout(typing.current);
    typing.current = undefined;
    setSearchInput("");
    setParams({}, { replace: true });
  };
  const exportCsv = async () => {
    setExporting(true);
    try {
      const url = URL.createObjectURL(await api.download(`/api/platform/users/export?${filters.toString()}`));
      const link = document.createElement("a");
      link.href = url;
      link.download = `users-${new Date().toISOString().slice(0, 10)}.csv`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      URL.revokeObjectURL(url);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Couldn't export users");
    } finally {
      setExporting(false);
    }
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="All users"
        description={data ? `Everyone with an account. ${data.newThisWeek.toLocaleString("en-IN")} signed up in the last 7 days.` : "Everyone with an account"}
        actions={canExport && (
          <Button variant="outline" onClick={exportCsv} disabled={exporting || total === 0}>
            <Download className="mr-2 h-4 w-4" aria-hidden="true" />{exporting ? "Exporting..." : "Export CSV"}
          </Button>
        )}
      />

      {data && (
        <div role="group" aria-label="Filter by role" className="count-row grid grid-cols-2 gap-3 lg:grid-cols-5">
          {TYPES.map((tile) => (
            <button
              key={tile.value}
              type="button"
              aria-pressed={type === tile.value}
              onClick={() => change("type", tile.value)}
              className={cn(
                "rounded-xl border bg-card px-4 py-3 text-left transition-colors hover:border-primary/50",
                type === tile.value ? "border-primary ring-1 ring-inset ring-primary" : "border-border",
              )}
            >
              <span className="block text-xl font-bold">{data.counts[tile.value].toLocaleString("en-IN")}</span>
              <span className="block text-sm text-muted-foreground">{tile.label}</span>
            </button>
          ))}
        </div>
      )}

      <div className="flex flex-wrap gap-2">
        <div className="relative flex-1 min-w-[200px] max-w-md">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" aria-hidden="true" />
          <Input aria-label="Search users by name, email or phone" placeholder="Search by name, email or phone" className="pl-9" maxLength={120} value={searchInput} onChange={(e) => searchFor(e.target.value)} />
        </div>
        <PhoneFilters active={FILTERS.some(({ key }) => params.has(key))}>
          {FILTERS.map(({ key, label, options }) => (
            <Select key={key} value={params.get(key) ?? "all"} onValueChange={(value) => change(key, value)}>
              <SelectTrigger aria-label={label} className="w-full sm:w-48"><SelectValue /></SelectTrigger>
              <SelectContent>
                {options.map(([value, text]) => <SelectItem key={value} value={value}>{text}</SelectItem>)}
              </SelectContent>
            </Select>
          ))}
        </PhoneFilters>
      </div>

      {isLoading ? (
        <LoadingState label="Loading users..." />
      ) : isError ? (
        <ErrorState description="Couldn't load users." onRetry={() => refetch()} />
      ) : users.length === 0 ? (
        <EmptyState
          icon={Users}
          title={filtered ? "Nobody matches" : "No users yet"}
          action={filtered && <Button variant="outline" onClick={clear}>Clear search and filters</Button>}
        />
      ) : (
        <div className="bg-card border border-border rounded-xl overflow-hidden overflow-x-auto">
          {phone ? (
            <PhoneList label="Users" items={users.map((u) => ({
              key: u.id,
              to: `/platform/users/${u.id}`,
              title: u.fullName || "No name given",
              aside: u.status !== "active" ? <StatusBadge status={USER_STATUS[u.status].badge} label={USER_STATUS[u.status].label} /> : undefined,
              about: u.email,
              facts: [USER_TYPE_LABEL[u.type], `joined ${formatShortDate(u.createdAt)}`, u.ticketsCount > 0 && `${u.ticketsCount} ${u.ticketsCount === 1 ? "ticket" : "tickets"}`],
            }))} />
          ) : (
            <StackTable className="w-full">
              <thead className="bg-secondary/50">
                <tr>
                  {["Name", "Phone", "Role", "Status", "Tickets", "Joined", "Last login", "Actions"].map((heading) => <th key={heading} className={TH}>{heading}</th>)}
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {users.map((u) => (
                  <tr key={u.id} className="hover:bg-secondary/30 transition-colors">
                    <td className="p-3">
                      <Link to={`/platform/users/${u.id}`} className="font-medium hover:text-primary">{u.fullName || "No name given"}</Link>
                      <p className="break-all text-sm text-muted-foreground">{u.email}</p>
                    </td>
                    <td className="p-3 whitespace-nowrap text-muted-foreground">{u.phone || "—"}</td>
                    <td className="p-3 whitespace-nowrap text-muted-foreground">{USER_TYPE_LABEL[u.type]}</td>
                    <td className="p-3 whitespace-nowrap"><StatusBadge status={USER_STATUS[u.status].badge} label={USER_STATUS[u.status].label} /></td>
                    <td className="p-3 text-muted-foreground">{u.ticketsCount}</td>
                    <td className="p-3 whitespace-nowrap text-muted-foreground">{formatShortDate(u.createdAt)}</td>
                    <td className="p-3 whitespace-nowrap text-muted-foreground">{u.lastLoginAt ? formatShortDate(u.lastLoginAt) : "—"}</td>
                    <td className="p-3">
                      <Button asChild size="sm" variant="outline">
                        <Link to={`/platform/users/${u.id}`} aria-label={`View ${u.fullName || u.email}`}>View <ArrowRight className="w-3 h-3 ml-1" aria-hidden="true" /></Link>
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </StackTable>
          )}
          <div className="flex flex-col gap-3 border-t border-border p-4 sm:flex-row sm:items-center sm:justify-between">
            <span className="text-sm text-muted-foreground" aria-live="polite">
              Showing {(page - 1) * pageSize + 1}–{Math.min(page * pageSize, total)} of {total.toLocaleString("en-IN")} {total === 1 ? "person" : "people"}
            </span>
            {totalPages > 1 && (
              <div className="flex items-center gap-2">
                <Button variant="outline" size="sm" disabled={page <= 1} onClick={() => change("page", String(page - 1))}>Previous</Button>
                <span className="text-sm text-muted-foreground">Page {page} of {totalPages}</span>
                <Button variant="outline" size="sm" disabled={page >= totalPages} onClick={() => change("page", String(page + 1))}>Next</Button>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
