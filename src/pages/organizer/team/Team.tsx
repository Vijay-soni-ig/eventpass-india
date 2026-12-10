import { useState } from "react";
import { PageHeader } from "@/components/ui/page-header";
import { Users, Plus, Mail, MoreHorizontal, Trash2, Edit } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { StatusBadge } from "@/components/ui/status-badge";
import { LoadingState } from "@/components/ui/loading-state";
import { ErrorState } from "@/components/ui/error-state";
import { EmptyState } from "@/components/ui/empty-state";
import { toast } from "sonner";
import { useAuth } from "@/hooks/useAuth";
import { hasOrganizerPermission } from "@/lib/permissions";
import {
  useOrganizerMembers,
  useInviteOrganizerMember,
  useUpdateOrganizerMember,
  useRemoveOrganizerMember,
  type OrganizerMembership,
  type OrganizerRole,
} from "@/hooks/organizer/useOrganizerMembers";

/** The member's email: the one invited, or the joined user's own (the owner was never invited). */
const memberEmail = (member: OrganizerMembership) => member.invitedEmail ?? member.user?.email ?? null;

const roleLabels: Record<OrganizerRole, string> = {
  owner: "Owner",
  admin: "Admin",
  operations: "Operations",
  finance: "Finance",
  marketing: "Marketing",
  scanner: "Scanner",
};

const roleColors: Record<OrganizerRole, string> = {
  owner: "bg-primary text-primary-foreground",
  admin: "bg-primary/10 text-primary",
  operations: "bg-warning/20 text-warning-ink",
  finance: "bg-success/20 text-success-ink",
  marketing: "bg-accent text-accent-foreground",
  scanner: "bg-secondary text-secondary-foreground",
};

const invitableRoles: OrganizerRole[] = ["admin", "operations", "finance", "marketing", "scanner"];

// What each role can do, matching the permission table on the server (server/src/lib/permissions.ts).
const roleDescriptions: Record<OrganizerRole, string> = {
  owner: "Everything, including payouts, the plan and billing.",
  admin: "Everything except payouts, the plan and billing.",
  operations: "Events, exhibitions, tickets, stalls, exhibitors, registrations and check-in. No money.",
  finance: "Payments and refunds, and bookings to check them against. Changes no event setup.",
  marketing: "WhatsApp campaigns, registrations and leads. No money, changes no event setup.",
  scanner: "Checks tickets in at the entrance, nothing else.",
};

const statusLabel = (status: string) => (status === "invited" ? "Invitation sent" : status === "active" ? "Active" : status.replace(/_/g, " "));

export default function Team() {
  const { user } = useAuth();
  const organizerId = user?.roles?.organizer[0]?.organizerId;
  const canManage = hasOrganizerPermission(user?.roles, "organizerMember:manage");

  const { data: members = [], isLoading, isError, refetch } = useOrganizerMembers(organizerId);
  const inviteMember = useInviteOrganizerMember(organizerId);
  const updateMember = useUpdateOrganizerMember(organizerId);
  const removeMember = useRemoveOrganizerMember(organizerId);

  const [isInviteOpen, setIsInviteOpen] = useState(false);
  const [inviteEmail, setInviteEmail] = useState("");
  const [inviteRole, setInviteRole] = useState<OrganizerRole | "">("");
  const [memberToRemove, setMemberToRemove] = useState<{ id: string; email: string | null } | null>(null);

  const handleInvite = () => {
    if (!inviteEmail || !inviteRole) {
      toast.error("Please enter an email and select a role");
      return;
    }
    inviteMember.mutate(
      { invitedEmail: inviteEmail, role: inviteRole },
      {
        onSuccess: () => {
          toast.success("Invitation sent. It expires in 7 days.");
          setIsInviteOpen(false);
          setInviteEmail("");
          setInviteRole("");
        },
        onError: (err) => toast.error(err instanceof Error ? err.message : "Failed to invite member"),
      }
    );
  };

  const handleRoleChange = (id: string, role: OrganizerRole) => {
    updateMember.mutate(
      { id, role },
      {
        onSuccess: () => toast.success("Role updated"),
        onError: (err) => toast.error(err instanceof Error ? err.message : "Failed to update role"),
      }
    );
  };

  const handleRemove = (id: string) => {
    removeMember.mutate(id, {
      onSuccess: () => toast.success("Team member removed"),
      onError: (err) => toast.error(err instanceof Error ? err.message : "Failed to remove member"),
    });
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="Team" description="Manage who can access your organizer workspace"
        actions={
          <>
            {canManage && (
          <Dialog open={isInviteOpen} onOpenChange={setIsInviteOpen}>
            <DialogTrigger asChild>
              <Button>
                <Plus className="w-4 h-4 mr-2" />
                Invite member
              </Button>
            </DialogTrigger>
            <DialogContent>
              <DialogHeader>
                <DialogTitle>Invite team member</DialogTitle>
                <DialogDescription>They get an email with a link to join. The invitation expires in 7 days.</DialogDescription>
              </DialogHeader>
              <div className="space-y-4 pt-4">
                <div className="space-y-2">
                  <Label htmlFor="organizer-team-invite-email">Email address</Label>
                  <Input
                    id="organizer-team-invite-email"
                    type="email"
                    placeholder="colleague@company.com"
                    value={inviteEmail}
                    onChange={(e) => setInviteEmail(e.target.value)}
                  />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="organizer-team-invite-role">Role</Label>
                  <Select value={inviteRole} onValueChange={(v) => setInviteRole(v as OrganizerRole)}>
                    <SelectTrigger id="organizer-team-invite-role" aria-label="Role">
                      <SelectValue placeholder="Select role" />
                    </SelectTrigger>
                    <SelectContent>
                      {invitableRoles.map((role) => (
                        <SelectItem key={role} value={role}>
                          {roleLabels[role]}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  {inviteRole && <p className="text-xs text-muted-foreground" role="status">{roleDescriptions[inviteRole]}</p>}
                </div>
                <div className="flex justify-end gap-3 pt-4">
                  <Button variant="outline" onClick={() => setIsInviteOpen(false)}>
                    Cancel
                  </Button>
                  <Button onClick={handleInvite} disabled={inviteMember.isPending}>
                    {inviteMember.isPending ? "Sending..." : "Send Invite"}
                  </Button>
                </div>
              </div>
            </DialogContent>
          </Dialog>
        )}
          </>
        }
      />

      {/* What each role can do */}
      <details className="group rounded-xl border border-border bg-card p-4">
        <summary className="flex cursor-pointer items-center gap-2 font-semibold">
          <Users className="h-5 w-5 text-primary" aria-hidden="true" />
          What each role can do
        </summary>
        <dl className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {(Object.keys(roleLabels) as OrganizerRole[]).map((role) => (
            <div key={role} className="rounded-lg border border-border p-3">
              <dt><span className={`rounded-md px-2 py-0.5 text-xs font-medium ${roleColors[role]}`}>{roleLabels[role]}</span></dt>
              <dd className="mt-2 text-sm text-muted-foreground">{roleDescriptions[role]}</dd>
            </div>
          ))}
        </dl>
      </details>

      {/* Team Members List */}
      <div className="bg-card border border-border rounded-xl overflow-hidden">
        <div className="p-4 border-b border-border">
          <h3 className="font-semibold">Team members ({members.length})</h3>
        </div>

        {isLoading ? (
          <LoadingState label="Loading team members..." />
        ) : isError ? (
          <ErrorState description="Couldn't load team members." onRetry={() => refetch()} />
        ) : (
          <div className="divide-y divide-border">
            {members.map((member) => (
              <div key={member.id} className="p-4 flex flex-wrap items-center justify-between gap-3 hover:bg-secondary/30 transition-colors">
                {/* On a phone the role, status and actions drop below the email instead of being cut off. */}
                <div className="flex min-w-0 flex-1 basis-56 items-center gap-4">
                  <div className="w-10 h-10 shrink-0 rounded-full bg-primary/20 flex items-center justify-center">
                    <span className="text-primary font-medium">
                      {(member.user?.fullName || memberEmail(member) || "?").slice(0, 2).toUpperCase()}
                    </span>
                  </div>
                  <div className="min-w-0">
                    {member.user?.fullName && (
                      <p className="truncate text-sm font-semibold">
                        {member.user.fullName}
                        {member.userId === user?.id && <span className="ml-2 text-xs font-normal text-muted-foreground">(you)</span>}
                      </p>
                    )}
                    <p className="font-medium flex min-w-0 items-center gap-1">
                      <Mail className="w-3 h-3 shrink-0 text-muted-foreground" />
                      <span className="truncate">{memberEmail(member) ?? "Unknown"}</span>
                    </p>
                  </div>
                </div>
                <div className="ml-auto flex items-center gap-3">
                  <span className={`px-2.5 py-1 rounded-md text-xs font-medium ${roleColors[member.role]}`}>
                    {roleLabels[member.role]}
                  </span>
                  <StatusBadge status={member.status} label={statusLabel(member.status)} />
                  {canManage && member.role !== "owner" && (
                    <DropdownMenu>
                      <DropdownMenuTrigger asChild>
                        <Button variant="ghost" size="icon" aria-label={`Actions for ${memberEmail(member) ?? "team member"}`}>
                          <MoreHorizontal className="w-4 h-4" />
                        </Button>
                      </DropdownMenuTrigger>
                      <DropdownMenuContent align="end">
                        {invitableRoles
                          .filter((r) => r !== member.role)
                          .map((role) => (
                            <DropdownMenuItem key={role} onClick={() => handleRoleChange(member.id, role)}>
                              <Edit className="w-4 h-4 mr-2" />
                              Set as {roleLabels[role]}
                            </DropdownMenuItem>
                          ))}
                        <DropdownMenuItem className="text-destructive" onClick={() => setMemberToRemove({ id: member.id, email: memberEmail(member) })}>
                          <Trash2 className="w-4 h-4 mr-2" />
                          Remove
                        </DropdownMenuItem>
                      </DropdownMenuContent>
                    </DropdownMenu>
                  )}
                </div>
              </div>
            ))}
            {members.length === 0 && <EmptyState title="No team members yet." />}
          </div>
        )}
      </div>

      <AlertDialog open={!!memberToRemove} onOpenChange={(open) => { if (!open) setMemberToRemove(null); }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Remove team member?</AlertDialogTitle>
            <AlertDialogDescription>
              {memberToRemove?.email
                ? `Remove ${memberToRemove.email} from this organizer workspace? They will lose access to this workspace.`
                : "Remove this member from the organizer workspace? They will lose access to this workspace."}
              {" "}This action cannot be undone from this dialog.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
              onClick={() => {
                if (memberToRemove) handleRemove(memberToRemove.id);
                setMemberToRemove(null);
              }}
            >
              Remove member
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
