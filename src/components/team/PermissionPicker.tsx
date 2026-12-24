import { useQuery } from "@tanstack/react-query";
import { Checkbox } from "@/components/ui/checkbox";
import { Button } from "@/components/ui/button";
import { api } from "@/lib/apiClient";
import type { Permission } from "@/lib/permissions";
import { samePermissions, toggleOption, type PermissionGroup } from "./permissionCatalogue";

export interface PermissionOptions {
  grantable: Permission[];
  roles: Record<string, Permission[]>;
}

export function usePermissionOptions(scope: "organizer" | "exhibitor") {
  return useQuery({
    queryKey: ["permission-options", scope],
    queryFn: () => api.get<PermissionOptions>(`/api/${scope}-members/permission-options`),
    staleTime: 5 * 60_000,
  });
}

/**
 * Tick boxes for what one person can do. `value` null means "whatever the role gives". You can only tick
 * or untick what you hold yourself; the server enforces the same rule.
 */
export function PermissionPicker({
  groups,
  roleDefaults,
  yourPermissions,
  value,
  onChange,
}: {
  groups: PermissionGroup[];
  roleDefaults: Permission[];
  yourPermissions: Permission[] | undefined;
  value: Permission[] | null;
  onChange: (value: Permission[] | null) => void;
}) {
  const current = value ?? roleDefaults;
  const set = (next: Permission[]) => onChange(samePermissions(next, roleDefaults) ? null : next);

  return (
    <fieldset className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <legend className="text-sm font-medium">What this person can do</legend>
        {value && (
          <Button type="button" variant="ghost" size="sm" onClick={() => onChange(null)}>
            Reset to role
          </Button>
        )}
      </div>
      <div className="max-h-72 space-y-3 overflow-y-auto rounded-lg border border-border p-3">
        {groups.map((group) => (
          <div key={group.title}>
            <p className="text-xs font-semibold text-muted-foreground">{group.title}</p>
            <div className="mt-1 grid gap-x-4 sm:grid-cols-2">
              {group.options.map((item) => {
                const checked = item.permissions.every((permission) => current.includes(permission));
                const locked = !!yourPermissions && !item.permissions.every((permission) => yourPermissions.includes(permission));
                return (
                  <label key={item.id} className="flex min-h-11 cursor-pointer items-center gap-2 text-sm md:min-h-8">
                    <Checkbox
                      aria-label={`${group.title}: ${item.label}`}
                      checked={checked}
                      disabled={locked}
                      onCheckedChange={(on) => set(toggleOption(current, item, on === true))}
                    />
                    <span className={locked ? "text-muted-foreground" : undefined}>{item.label}</span>
                  </label>
                );
              })}
            </div>
          </div>
        ))}
      </div>
    </fieldset>
  );
}
