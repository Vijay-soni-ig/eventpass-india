import { useState } from "react";
import { ShieldCheck, ShieldAlert } from "lucide-react";
import { toast } from "sonner";
import { PageHeader } from "@/components/ui/page-header";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { LoadingState } from "@/components/ui/loading-state";
import { ErrorState } from "@/components/ui/error-state";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { PlatformBreadcrumb } from "@/components/platform/PlatformBreadcrumb";
import { ApiError } from "@/lib/apiClient";
import { formatShortDate } from "@/lib/dateFormat";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { ROLE_HELP, ROLE_LABEL, useChangeAdmin, useGrantAdmin, usePlatformAdminList, type AdminRole, type PlatformAdminRow } from "@/hooks/platform/usePlatformAdmins";

type Action = { kind: "grant" } | { kind: "remove" | "reset-2fa" | "role"; admin: PlatformAdminRow };

function ActionDialog({ action, onClose }: { action: Action; onClose: () => void }) {
  const grant = useGrantAdmin();
  const change = useChangeAdmin();
  const [email, setEmail] = useState("");
  const [role, setRole] = useState<AdminRole>(action.kind === "role" ? (action.admin.role === "super_admin" ? "support" : "super_admin") : "support");
  const [password, setPassword] = useState("");
  const [reason, setReason] = useState("");
  const pending = grant.isPending || change.isPending;

  const copy = {
    grant: { title: "Add a team member", body: "They must already have an account with a confirmed email, and will be asked to turn on two-factor sign-in. Pick how much they can do.", cta: "Add team member" },
    role: { title: "Change access level", body: "They are signed out at once and sign in again with the new access.", cta: "Change access" },
    remove: { title: "Remove administrator access?", body: "They are signed out at once and lose all admin access. Their normal account stays.", cta: "Remove access" },
    "reset-2fa": { title: "Reset two-factor sign-in?", body: "Use this when they lost their phone and recovery codes. They are signed out, sign in with their password, and set up two-factor again.", cta: "Reset two-factor" },
  }[action.kind];

  const submit = () => {
    const done = (message: string) => ({ onSuccess: () => { toast.success(message); onClose(); }, onError: (err: unknown) => toast.error(err instanceof ApiError ? err.message : "That didn't work") });
    if (action.kind === "grant") grant.mutate({ email: email.trim(), password, reason: reason.trim(), role }, done("Team member added"));
    else change.mutate({ id: action.admin.id, action: action.kind, password, reason: reason.trim(), ...(action.kind === "role" ? { role } : {}) }, done(action.kind === "remove" ? "Access removed" : action.kind === "role" ? "Access level changed" : "Two-factor reset"));
  };

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>{copy.title}</DialogTitle>
          <DialogDescription>{action.kind !== "grant" ? `${action.admin.fullName ?? action.admin.email}. ` : ""}{copy.body}</DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          {action.kind === "grant" && (
            <div className="space-y-1.5">
              <Label htmlFor="admin-email">Their account email</Label>
              <Input id="admin-email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="off" />
            </div>
          )}
          {(action.kind === "grant" || action.kind === "role") && (
            <div className="space-y-1.5">
              <Label htmlFor="admin-role">Access level</Label>
              <Select value={role} onValueChange={(v) => setRole(v as AdminRole)}>
                <SelectTrigger id="admin-role"><SelectValue /></SelectTrigger>
                <SelectContent>
                  {(Object.keys(ROLE_LABEL) as AdminRole[]).map((r) => <SelectItem key={r} value={r}>{ROLE_LABEL[r]}</SelectItem>)}
                </SelectContent>
              </Select>
              <p className="text-xs text-muted-foreground">{ROLE_HELP[role]}</p>
            </div>
          )}
          <div className="space-y-1.5">
            <Label htmlFor="admin-reason">Reason (recorded in the audit log)</Label>
            <Textarea id="admin-reason" value={reason} onChange={(e) => setReason(e.target.value)} rows={2} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="admin-password">Your password, to confirm it's you</Label>
            <Input id="admin-password" type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" />
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>Cancel</Button>
          <Button variant={action.kind === "grant" || action.kind === "role" ? "default" : "destructive"} onClick={submit} disabled={pending || reason.trim().length < 5 || password.length === 0 || (action.kind === "grant" && email.trim().length === 0)}>{copy.cta}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** Super Admin: who can run the platform, with safe ways to add, remove and recover admins. */
export default function PlatformAdministrators() {
  const { data: admins, isLoading, isError, refetch } = usePlatformAdminList();
  const [action, setAction] = useState<Action | null>(null);

  return (
    <div className="space-y-6">
      <PlatformBreadcrumb page="Administrators" />
      <PageHeader title="Team and administrators" description="Everyone who can work in the admin area, and what each person can do. Every change here asks for your password and is recorded in the audit log." actions={<Button onClick={() => setAction({ kind: "grant" })}>Add team member</Button>} />
      {isLoading ? (
        <LoadingState label="Loading administrators..." />
      ) : isError || !admins ? (
        <ErrorState description="Couldn't load administrators." onRetry={() => refetch()} />
      ) : (
        <ul className="bg-card border border-border rounded-xl divide-y divide-border">
          {admins.map((a) => (
            <li key={a.id} className="p-4 flex flex-col sm:flex-row sm:items-center gap-3">
              <div className="flex-1 min-w-0 space-y-0.5">
                <p className="text-sm font-medium">{a.fullName ?? a.email}<span className="ml-2 text-xs rounded-full bg-secondary px-2 py-0.5 font-normal">{ROLE_LABEL[a.role]}</span>{a.isYou && <span className="ml-2 text-xs text-muted-foreground">(you)</span>}{a.suspended && <span className="ml-2 text-xs text-destructive">Suspended</span>}</p>
                <p className="text-xs text-muted-foreground break-all">{a.email} · added {formatShortDate(a.createdAt)}</p>
                <p className={a.twoFactorEnabled ? "text-xs text-success-ink flex items-center gap-1" : "text-xs text-warning-ink flex items-center gap-1"}>
                  {a.twoFactorEnabled ? <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" /> : <ShieldAlert className="h-3.5 w-3.5" aria-hidden="true" />}
                  {a.twoFactorEnabled ? "Two-factor sign-in is on" : "Two-factor sign-in is not set up"}
                </p>
              </div>
              {!a.isYou && (
                <div className="flex gap-2">
                  <Button size="sm" variant="outline" onClick={() => setAction({ kind: "role", admin: a })}>Change access</Button>
                  <Button size="sm" variant="outline" onClick={() => setAction({ kind: "reset-2fa", admin: a })}>Reset two-factor</Button>
                  <Button size="sm" variant="outline" className="text-destructive" onClick={() => setAction({ kind: "remove", admin: a })}>Remove access</Button>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
      {action && <ActionDialog key={action.kind} action={action} onClose={() => setAction(null)} />}
    </div>
  );
}
