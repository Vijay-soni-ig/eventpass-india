import * as React from "react";
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

/**
 * The design-system replacement for window.confirm. Native confirm boxes can't be styled,
 * can't say what will happen, and are auto-dismissed in browser tests, so the design system
 * bans them. Call `const confirm = useConfirm()` and then `if (!(await confirm({...}))) return;`.
 */
export interface ConfirmOptions {
  title: string;
  /** One or two sentences on what happens. Name the people and money affected. */
  description?: React.ReactNode;
  /** Extra content such as a list of consequences. */
  details?: React.ReactNode;
  confirmLabel: string;
  cancelLabel?: string;
  /** Destructive actions get a red confirm button. */
  destructive?: boolean;
  /** When set, the confirm button stays disabled until this exact text is typed. */
  typeToConfirm?: string;
}

type ConfirmFn = (options: ConfirmOptions) => Promise<boolean>;

const ConfirmContext = React.createContext<ConfirmFn | null>(null);

interface PendingConfirm {
  options: ConfirmOptions;
  resolve: (value: boolean) => void;
}

export function ConfirmProvider({ children }: { children: React.ReactNode }) {
  const [pending, setPending] = React.useState<PendingConfirm | null>(null);
  const [typed, setTyped] = React.useState("");
  const inputId = React.useId();

  const confirm = React.useCallback<ConfirmFn>((options) => {
    return new Promise<boolean>((resolve) => {
      setTyped("");
      setPending((previous) => {
        // A second request replaces the first; the first one counts as cancelled.
        previous?.resolve(false);
        return { options, resolve };
      });
    });
  }, []);

  const settle = (value: boolean) => {
    pending?.resolve(value);
    setPending(null);
  };

  const options = pending?.options;
  const typedOk = !options?.typeToConfirm || typed.trim() === options.typeToConfirm.trim();

  return (
    <ConfirmContext.Provider value={confirm}>
      {children}
      <AlertDialog open={pending !== null} onOpenChange={(open) => { if (!open) settle(false); }}>
        {options && (
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>{options.title}</AlertDialogTitle>
              {options.description && <AlertDialogDescription>{options.description}</AlertDialogDescription>}
            </AlertDialogHeader>
            {options.details && <div className="text-sm text-foreground">{options.details}</div>}
            {options.typeToConfirm && (
              <div className="space-y-2">
                <Label htmlFor={inputId}>
                  Type <span className="font-semibold">{options.typeToConfirm}</span> to confirm
                </Label>
                <Input
                  id={inputId}
                  value={typed}
                  onChange={(event) => setTyped(event.target.value)}
                  autoComplete="off"
                  autoFocus
                />
              </div>
            )}
            <AlertDialogFooter>
              <AlertDialogCancel>{options.cancelLabel ?? "Keep as is"}</AlertDialogCancel>
              <Button
                variant={options.destructive ? "destructive" : "default"}
                disabled={!typedOk}
                onClick={() => settle(true)}
              >
                {options.confirmLabel}
              </Button>
            </AlertDialogFooter>
          </AlertDialogContent>
        )}
      </AlertDialog>
    </ConfirmContext.Provider>
  );
}

export function useConfirm(): ConfirmFn {
  const confirm = React.useContext(ConfirmContext);
  if (!confirm) throw new Error("useConfirm must be used inside <ConfirmProvider>");
  return confirm;
}
