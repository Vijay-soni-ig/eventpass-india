import { useState, type ReactNode } from "react";
import { Link, useLocation, useNavigate, useParams } from "react-router-dom";
import { ArrowLeft, KeyRound, LogOut, MoreHorizontal, ShieldAlert, ShieldCheck, Users } from "lucide-react";
import { toast } from "sonner";
import {
  AlertDialog, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { EmptyState } from "@/components/ui/empty-state";
import { ErrorState } from "@/components/ui/error-state";
import { Label } from "@/components/ui/label";
import { LoadingState } from "@/components/ui/loading-state";
import { StatusBadge } from "@/components/ui/status-badge";
import { Textarea } from "@/components/ui/textarea";
import { PlatformBreadcrumb } from "@/components/platform/PlatformBreadcrumb";
import { USER_STATUS, USER_TYPE_LABEL, useChangePlatformUser, usePlatformUser, useUsersAccess, type UserChange } from "@/hooks/platform/usePlatformUsers";
import { auditActionLabel } from "@/lib/auditActionLabel";
import { formatDateTime, formatShortDate } from "@/lib/dateFormat";
import { formatCurrency } from "@/lib/utils";

type Ask = UserChange["action"];

const Fact = ({ label, children }: { label: string; children: ReactNode }) => (
  <div className="min-w-0">
    <dt className="text-xs text-muted-foreground">{label}</dt>
    <dd className="break-words">{children}</dd>
  </div>
);

export default function PlatformUserDetail() {
  const { id } = useParams();
  const navigate = useNavigate();
  const location = useLocation();
  const { data: user, isLoading, isError, refetch } = usePlatformUser(id);
  const { canChange } = useUsersAccess();
  const change = useChangePlatformUser(id);
  const [ask, setAsk] = useState<Ask | null>(null);
  const [reason, setReason] = useState("");

  if (isLoading) return <LoadingState label="Loading user..." />;
  if (isError || !user) return <ErrorState title="User not found" onRetry={() => refetch()} />;

  const name = user.fullName || "No name given";
  const status = USER_STATUS[user.status];
  const suspended = user.status === "suspended";
  const ownedOrganizer = user.workspaces.some((w) => w.kind === "organizer" && w.owner);

  const ASK: Record<Ask, { title: string; text: string; button: string; done: string }> = {
    suspend: {
      title: `Suspend ${name}?`,
      text: `They are logged out now and can't log in again until you reactivate them. Their tickets stay valid.${ownedOrganizer ? " Their organizer's events stay online: to stop those, suspend the organizer." : ""}`,
      button: "Suspend", done: "Account suspended",
    },
    reactivate: { title: `Reactivate ${name}?`, text: "They can log in again straight away.", button: "Reactivate", done: "Account reactivated" },
    "log-out": { title: `Log ${name} out everywhere?`, text: "Every phone and computer they are logged in on is logged out. They can log in again with their password.", button: "Log out everywhere", done: "Logged out everywhere" },
    "password-link": { title: `Email ${name} a password link?`, text: `We send a link to ${user.email}. It works once, for 1 hour. Their current password keeps working until they choose a new one.`, button: "Send link", done: `Link sent to ${user.email}` },
  };
  const close = () => { setAsk(null); setReason(""); };
  const confirm = () => {
    if (!ask) return;
    const done = ASK[ask].done;
    change.mutate(ask === "suspend" ? { action: ask, reason: reason.trim() } : { action: ask }, {
      onSuccess: () => { toast.success(done); close(); },
      onError: (error) => toast.error(error instanceof Error ? error.message : "That didn't work. Please try again."),
    });
  };
  // Back to the list as it was left, with its search and page; straight to the list for someone who opened a link.
  const back = () => (location.key === "default" ? navigate("/platform/users") : navigate(-1));

  return (
    <div className="space-y-6">
      <PlatformBreadcrumb page={name} />
      <div className="flex items-start gap-2 sm:gap-4">
        <Button variant="ghost" size="icon" className="shrink-0" aria-label="Back to all users" onClick={back}><ArrowLeft className="w-5 h-5" aria-hidden="true" /></Button>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <h1 className="min-w-0 break-words font-display text-page-title">{name}</h1>
            <StatusBadge status={status.badge} label={status.label} />
          </div>
          <p className="break-all text-muted-foreground">{user.email}</p>
        </div>
        {canChange(user.type) && (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="outline" size="icon" className="shrink-0" aria-label="More actions" disabled={change.isPending}><MoreHorizontal className="h-4 w-4" aria-hidden="true" /></Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-60">
              {suspended ? (
                <DropdownMenuItem onSelect={() => setAsk("reactivate")}><ShieldCheck className="mr-2 h-4 w-4" aria-hidden="true" />Reactivate…</DropdownMenuItem>
              ) : (
                <>
                  <DropdownMenuItem onSelect={() => setAsk("password-link")}><KeyRound className="mr-2 h-4 w-4" aria-hidden="true" />Email a password link…</DropdownMenuItem>
                  {user.status !== "guest" && <DropdownMenuItem onSelect={() => setAsk("log-out")}><LogOut className="mr-2 h-4 w-4" aria-hidden="true" />Log out everywhere…</DropdownMenuItem>}
                  {user.type !== "team" && (
                    <>
                      <DropdownMenuSeparator />
                      <DropdownMenuItem className="text-destructive-ink focus:text-destructive-ink" onSelect={() => setAsk("suspend")}><ShieldAlert className="mr-2 h-4 w-4" aria-hidden="true" />Suspend…</DropdownMenuItem>
                    </>
                  )}
                </>
              )}
            </DropdownMenuContent>
          </DropdownMenu>
        )}
      </div>

      {suspended && (
        <div className="bg-destructive/10 border border-destructive/20 rounded-lg p-4 text-sm">
          <p className="font-medium">Suspended{user.suspendedAt ? ` on ${formatShortDate(user.suspendedAt)}` : ""}</p>
          {user.suspendedReason && <p className="text-muted-foreground mt-1">{user.suspendedReason}</p>}
        </div>
      )}
      {user.status === "guest" && (
        <p className="rounded-lg border border-border bg-muted/50 p-4 text-sm text-muted-foreground">An organizer sold or gave this person a ticket. They haven't opened their account yet.</p>
      )}

      <section className="bg-card border border-border rounded-xl p-5" aria-label="Account">
        <dl className="grid grid-cols-2 gap-4 text-sm lg:grid-cols-4">
          <Fact label="Role">{USER_TYPE_LABEL[user.type]}</Fact>
          <Fact label="Phone">{user.phone || "Not given"}</Fact>
          <Fact label="Joined">{formatDateTime(user.createdAt)}</Fact>
          <Fact label="Last login">{user.lastLoginAt ? formatDateTime(user.lastLoginAt) : "Never"}</Fact>
          {user.signupMethod && <Fact label="Signed up with">{user.signupMethod}</Fact>}
          <Fact label="Email confirmed">{user.emailVerifiedAt ? formatShortDate(user.emailVerifiedAt) : "No"}</Fact>
          <Fact label="Terms accepted">{user.termsAcceptedAt ? formatShortDate(user.termsAcceptedAt) : "No"}</Fact>
          <Fact label="Two-step login">{user.twoStepOn ? "On" : "Off"}</Fact>
          <Fact label="Tickets">
            {user.ticketsCount}{user.totalSpent > 0 && `, ${formatCurrency(user.totalSpent)} spent`}
            {user.hasOrders && <Link to={`/platform/visitors/${user.id}`} className="ml-2 text-primary hover:underline">See orders</Link>}
          </Fact>
          {user.workspaces.map((w) => (
            <Fact key={`${w.kind}-${w.id}`} label={w.kind === "organizer" ? (w.owner ? "Organizer" : "On the team of organizer") : (w.owner ? "Exhibitor business" : "On the team of exhibitor")}>
              <Link to={w.kind === "organizer" ? `/platform/organizers/${w.id}` : `/platform/exhibitors/${w.id}`} className="text-primary hover:underline">{w.name || "No name yet"}</Link>
            </Fact>
          ))}
        </dl>
      </section>

      <section className="space-y-3" aria-labelledby="user-activity">
        <h2 id="user-activity" className="text-base font-semibold">Logins and activity</h2>
        {user.activity.length === 0 ? (
          <EmptyState icon={Users} title="No activity yet" />
        ) : (
          <ul className="bg-card border border-border rounded-xl divide-y divide-border overflow-hidden">
            {user.activity.map((entry) => {
              const about = [entry.method, entry.ip && `IP ${entry.ip}`, entry.by && `by ${entry.by}`].filter(Boolean).join(" · ");
              return (
                <li key={entry.id} className="p-4 flex flex-col gap-1 sm:flex-row sm:items-center sm:justify-between sm:gap-4">
                  <div className="min-w-0">
                    <p className="font-medium text-sm">{auditActionLabel(entry.action)}</p>
                    {about && <p className="break-words text-xs text-muted-foreground">{about}</p>}
                  </div>
                  <span className="shrink-0 text-xs text-muted-foreground">{formatDateTime(entry.createdAt)}</span>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      <AlertDialog open={ask !== null} onOpenChange={(open) => { if (!open) close(); }}>
        {ask && (
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>{ASK[ask].title}</AlertDialogTitle>
              <AlertDialogDescription>{ASK[ask].text}</AlertDialogDescription>
            </AlertDialogHeader>
            {ask === "suspend" && (
              <div className="space-y-2">
                <Label htmlFor="suspend-reason">Reason (kept in the audit log)</Label>
                <Textarea id="suspend-reason" value={reason} maxLength={500} onChange={(e) => setReason(e.target.value)} rows={3} placeholder="Fake account, several complaints" />
              </div>
            )}
            <AlertDialogFooter>
              <AlertDialogCancel>Cancel</AlertDialogCancel>
              {/* A plain button: the box stays open until the server has answered. */}
              <Button variant={ask === "suspend" ? "destructive" : "default"} disabled={change.isPending || (ask === "suspend" && reason.trim().length < 3)} onClick={confirm}>{ASK[ask].button}</Button>
            </AlertDialogFooter>
          </AlertDialogContent>
        )}
      </AlertDialog>
    </div>
  );
}
