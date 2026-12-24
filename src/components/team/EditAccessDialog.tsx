import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import type { Permission } from "@/lib/permissions";
import { PermissionPicker, type PermissionOptions } from "./PermissionPicker";
import type { PermissionGroup } from "./permissionCatalogue";

export function EditAccessDialog<Role extends string>({
  name,
  initialRole,
  initialPermissions,
  roles,
  roleLabels,
  groups,
  options,
  yourPermissions,
  pending,
  onSave,
  onClose,
}: {
  name: string;
  initialRole: Role;
  initialPermissions: Permission[] | null;
  roles: Role[];
  roleLabels: Record<Role, string>;
  groups: PermissionGroup[];
  options: PermissionOptions | undefined;
  yourPermissions: Permission[] | undefined;
  pending: boolean;
  onSave: (role: Role, permissions: Permission[] | null) => void;
  onClose: () => void;
}) {
  const [role, setRole] = useState<Role>(initialRole);
  const [permissions, setPermissions] = useState<Permission[] | null>(initialPermissions);

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[90vh] max-w-lg overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Edit access</DialogTitle>
          <DialogDescription>{name}. The change applies straight away.</DialogDescription>
        </DialogHeader>
        <div className="space-y-4">
          <div className="space-y-2">
            <Label htmlFor="edit-access-role">Role</Label>
            <Select value={role} onValueChange={(v) => { setRole(v as Role); setPermissions(null); }}>
              <SelectTrigger id="edit-access-role" aria-label="Role"><SelectValue /></SelectTrigger>
              <SelectContent>
                {roles.map((item) => <SelectItem key={item} value={item}>{roleLabels[item]}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>
          {options && (
            <PermissionPicker groups={groups} roleDefaults={options.roles[role] ?? []} yourPermissions={yourPermissions} value={permissions} onChange={setPermissions} />
          )}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>Cancel</Button>
          <Button onClick={() => onSave(role, permissions)} disabled={pending || !options}>{pending ? "Saving..." : "Save access"}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
