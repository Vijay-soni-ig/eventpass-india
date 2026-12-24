import { Link } from "react-router-dom";
import { PageHeader } from "@/components/ui/page-header";
import { useState } from "react";
import { Users, Plus, Mail, MoreHorizontal, Trash2, Edit, RotateCcw, SlidersHorizontal } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { StatusBadge } from "@/components/ui/status-badge";
import { LoadingState } from "@/components/ui/loading-state";
import { ErrorState } from "@/components/ui/error-state";
import { EmptyState } from "@/components/ui/empty-state";
import { toast } from "sonner";
import { EditAccessDialog } from "@/components/team/EditAccessDialog";
import { PermissionPicker, usePermissionOptions } from "@/components/team/PermissionPicker";
import { EXHIBITOR_PERMISSION_GROUPS } from "@/components/team/permissionCatalogue";
import type { Permission } from "@/lib/permissions";
import { useAuth } from "@/hooks/useAuth";
import { hasExhibitorPermissionForBusiness } from "@/lib/permissions";
import { useBusiness } from "@/hooks/exhibitor/useBusiness";
import { formatShortDate } from "@/lib/dateFormat";
import {
  useExhibitorMembers,
  useInviteExhibitorMember,
  useResendExhibitorInvitation,
  useUpdateExhibitorMember,
  useRemoveExhibitorMember,
  type ExhibitorMembership,
  type ExhibitorRole,
} from "@/hooks/exhibitor/useExhibitorMembers";

/** The member's email: the one invited, or the joined user's own (the owner was never invited). */
const memberEmail = (member: ExhibitorMembership) => member.invitedEmail ?? member.user?.email ?? null;

// Phase 21D fix: this page previously used the legacy V1
// `/api/team-members` system (hooks/exhibitor/useTeamMembers.ts) — a
// completely different model from the real, tenant-isolated
// ExhibitorMembership system (verified correctly scoped in Phase 21A). Its
// roles didn't even match real exhibitor roles (it showed
// owner/finance/operations/marketing/scanner — the ORGANIZER role set —
// instead of the real owner/admin/staff exhibitor roles), and its invite
// path silently created a brand-new, second ExhibitorBusiness for any
// non-owner caller with none of their own (server/src/routes/teamMembers.ts
// getOwnBusinessId + fallback create) — an accidental-duplicate-business
// bootstrap risk, the same class of defect Phase 21B/21C removed for
// organizer bootstrap. Now wired to the real /api/exhibitor-members API.
const roleLabels: Record<ExhibitorRole, string> = {
  owner: "Owner",
  admin: "Admin",
  staff: "Staff",
};

const roleColors: Record<ExhibitorRole, string> = {
  owner: "bg-primary text-primary-foreground",
  admin: "bg-primary/10 text-primary",
  staff: "bg-secondary text-secondary-foreground",
};

const roleDescriptions: Record<ExhibitorRole, string> = {
  owner: "Full access",
  admin: "Manage business, team, and documents",
  staff: "Capture and view leads, view-only elsewhere",
};

const invitableRoles: ExhibitorRole[] = ["admin", "staff"];

export default function TeamRoles() {
  const { user } = useAuth();
  const businessQuery = useBusiness();
  const business = businessQuery.data;
  const canManage = hasExhibitorPermissionForBusiness(user?.roles, business?.id, "exhibitorMember:manage");

  const { data: members = [], isLoading, isError, refetch } = useExhibitorMembers(business?.id, canManage);
  const inviteMember = useInviteExhibitorMember(business?.id);
  const resendInvitation = useResendExhibitorInvitation(business?.id);
  const updateMember = useUpdateExhibitorMember(business?.id);
  const removeMember = useRemoveExhibitorMember(business?.id);

  const [isInviteOpen, setIsInviteOpen] = useState(false);
  const [inviteEmail, setInviteEmail] = useState("");
  const [inviteRole, setInviteRole] = useState<ExhibitorRole | "">("");
  const [invitePermissions, setInvitePermissions] = useState<Permission[] | null>(null);
  const [editing, setEditing] = useState<ExhibitorMembership | null>(null);
  const permissionOptions = usePermissionOptions("exhibitor").data;
  const yourPermissions = user?.roles?.exhibitor.find((membership) => membership.exhibitorBusinessId === business?.id)?.permissions;
  const [memberToRemove, setMemberToRemove] = useState<{ id: string; email: string | null } | null>(null);

  const handleInvite = () => {
    if (!inviteEmail || !inviteRole) {
      toast.error("Please enter an email and select a role");
      return;
    }
    inviteMember.mutate(
      { invitedEmail: inviteEmail, role: inviteRole, permissions: invitePermissions },
      {
        onSuccess: () => {
          toast.success("Invitation sent. It expires in 7 days.");
          setIsInviteOpen(false);
          setInviteEmail("");
          setInviteRole("");
          setInvitePermissions(null);
        },
        onError: (err) => toast.error(err instanceof Error ? err.message : "Failed to invite member"),
      }
    );
  };

  const handleRoleChange = (id: string, role: ExhibitorRole) => {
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

  if (businessQuery.isLoading) return <LoadingState label="Loading active business..." />;
  if (businessQuery.isError) {
    return <ErrorState description="Couldn't load the active business." onRetry={() => businessQuery.refetch()} />;
  }
  if (businessQuery.isSelectionRequired) {
    return <div className="space-y-4"><Link to="/exhibitor-dashboard/business" className="inline-flex items-center gap-2 rounded-md border px-3 py-2 text-sm text-muted-foreground hover:bg-muted hover:text-foreground">← Back to My Business</Link><div className="rounded-xl border border-border bg-muted/40 p-6 text-sm text-muted-foreground">Choose an active business from the selector above to manage its team.</div></div>;
  }
  if (!canManage) {
    return <div className="rounded-xl border border-border bg-muted/40 p-6 text-sm text-muted-foreground">You don't have access to manage this team. Ask a business owner or administrator.</div>;
  }

  return (
    <div className="space-y-6">
      <Link to="/exhibitor-dashboard/business" className="inline-flex items-center gap-2 rounded-md border px-3 py-2 text-sm text-muted-foreground hover:bg-muted hover:text-foreground">← Back to My Business</Link>
      <PageHeader
        title="Team" description="Manage who can access your exhibitor workspace"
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
            <DialogContent className="max-h-[90vh] max-w-lg overflow-y-auto">
              <DialogHeader>
                <DialogTitle>Invite team member</DialogTitle>
              </DialogHeader>
              <div className="space-y-4 pt-4">
                <div className="space-y-2">
                  <Label htmlFor="exhibitor-team-invite-email">Email address</Label>
                  <Input
                    id="exhibitor-team-invite-email"
                    type="email"
                    placeholder="colleague@company.com"
                    value={inviteEmail}
                    onChange={(e) => setInviteEmail(e.target.value)}
                  />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="exhibitor-team-invite-role">Role</Label>
                  <Select value={inviteRole} onValueChange={(v) => { setInviteRole(v as ExhibitorRole); setInvitePermissions(null); }}>
                    <SelectTrigger id="exhibitor-team-invite-role" aria-label="Role">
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
                </div>
                {inviteRole && permissionOptions && (
                  <PermissionPicker
                    groups={EXHIBITOR_PERMISSION_GROUPS}
                    roleDefaults={permissionOptions.roles[inviteRole] ?? []}
                    yourPermissions={yourPermissions}
                    value={invitePermissions}
                    onChange={setInvitePermissions}
                  />
                )}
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

      {/* Role Permissions Info */}
      <div className="bg-card border border-border rounded-xl p-6">
        <h3 className="font-semibold flex items-center gap-2 mb-4">
          <Users className="w-5 h-5 text-primary" />
          Role Permissions
        </h3>
        <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
          {Object.entries(roleLabels).map(([key, label]) => (
            <div key={key} className={`rounded-lg p-3 ${roleColors[key as ExhibitorRole]}`}>
              <p className="font-medium text-sm">{label}</p>
              <p className="text-xs mt-1">{roleDescriptions[key as ExhibitorRole]}</p>
            </div>
          ))}
        </div>
      </div>

      {/* Team Members List */}
      <div className="bg-card border border-border rounded-xl overflow-hidden">
        <div className="p-4 border-b border-border">
          <h3 className="font-semibold">
            Team Members ({members.filter((member) => member.status === "active").length})
            {members.some((member) => member.status === "invited") && (
              <span className="ml-2 text-sm font-normal text-muted-foreground">
                · {members.filter((member) => member.status === "invited").length} invited
              </span>
            )}
          </h3>
        </div>

        {isLoading ? (
          <LoadingState label="Loading team members..." />
        ) : isError ? (
          <ErrorState description="Couldn't load team members." onRetry={() => refetch()} />
        ) : (
          <div className="divide-y divide-border">
            {members.map((member) => {
              const invitationExpired = member.status === "invited" && !!member.invitationExpiresAt && new Date(member.invitationExpiresAt).getTime() <= Date.now();
              return (
              <div key={member.id} className="p-4 flex items-center justify-between gap-3 hover:bg-secondary/30 transition-colors">
                <div className="flex items-center gap-4">
                  <div className="w-10 h-10 rounded-full bg-primary/20 flex items-center justify-center">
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
                    {member.status === "invited" && member.invitationExpiresAt && (
                      <p className="text-xs text-muted-foreground mt-1">
                        {invitationExpired ? "Invitation expired" : `Expires ${formatShortDate(member.invitationExpiresAt)}`}
                      </p>
                    )}
                  </div>
                </div>
                <div className="flex items-center gap-3 flex-wrap justify-end">
                  <span className={`px-2.5 py-1 rounded-md text-xs font-medium ${roleColors[member.role]}`}>
                    {roleLabels[member.role]}{member.customPermissions ? " (custom)" : ""}
                  </span>
                  <StatusBadge status={invitationExpired ? "expired" : member.status} />
                  {canManage && member.status === "invited" && member.invitedEmail && (
                    <Button
                      variant="outline"
                      size="sm"
                      disabled={resendInvitation.isPending}
                      onClick={() => resendInvitation.mutate(member.id, {
                        onSuccess: () => toast.success("Invitation resent. The previous link is now invalid and the new link expires in 7 days."),
                        onError: (err) => toast.error(err instanceof Error ? err.message : "Failed to resend invitation"),
                      })}
                    >
                      <RotateCcw className="w-4 h-4 mr-2" />
                      {resendInvitation.isPending ? "Sending..." : "Resend"}
                    </Button>
                  )}
                  {canManage && member.role !== "owner" && (
                    <DropdownMenu>
                      <DropdownMenuTrigger asChild>
                        <Button variant="ghost" size="icon" aria-label={`Actions for ${memberEmail(member) ?? "team member"}`}>
                          <MoreHorizontal className="w-4 h-4" />
                        </Button>
                      </DropdownMenuTrigger>
                      <DropdownMenuContent align="end">
                        <DropdownMenuItem onClick={() => setEditing(member)}>
                          <SlidersHorizontal className="w-4 h-4 mr-2" />
                          Edit access
                        </DropdownMenuItem>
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
              );
            })}
            {members.length === 0 && <EmptyState icon={Users} title="No team members yet." />}
          </div>
        )}
      </div>

      {editing && (
        <EditAccessDialog
          key={editing.id}
          name={memberEmail(editing) ?? "Team member"}
          initialRole={editing.role}
          initialPermissions={editing.customPermissions ?? null}
          roles={invitableRoles}
          roleLabels={roleLabels}
          groups={EXHIBITOR_PERMISSION_GROUPS}
          options={permissionOptions}
          yourPermissions={yourPermissions}
          pending={updateMember.isPending}
          onClose={() => setEditing(null)}
          onSave={(role, permissions) => updateMember.mutate(
            { id: editing.id, role, permissions },
            {
              onSuccess: () => { toast.success("Access updated"); setEditing(null); },
              onError: (err) => toast.error(err instanceof Error ? err.message : "Failed to update access"),
            }
          )}
        />
      )}

      <AlertDialog open={!!memberToRemove} onOpenChange={(open) => { if (!open) setMemberToRemove(null); }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Remove team member?</AlertDialogTitle>
            <AlertDialogDescription>
              {memberToRemove?.email
                ? `Remove ${memberToRemove.email} from this business? They lose access straight away.`
                : "Remove this member from the business? They lose access straight away."}
              {" "}You can invite them again later.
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
