import { Keyboard } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";

interface ShortcutsDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Whether stalls can be created here, which is what copy and paste do. */
  canCopy: boolean;
}

const MOD = typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform) ? "Cmd" : "Ctrl";

const GROUPS: Array<{ title: string; items: Array<{ keys: string; what: string; needsCopy?: boolean }> }> = [
  {
    title: "Selecting",
    items: [
      { keys: "Click", what: "Select a stall" },
      { keys: "Shift / Ctrl + click", what: "Add or remove a stall from the selection" },
      { keys: "Drag on empty space", what: "Select everything inside the box" },
      { keys: "Esc", what: "Clear the selection" },
    ],
  },
  {
    title: "Moving",
    items: [
      { keys: "Drag", what: "Move the selected stalls (guides show when edges line up)" },
      { keys: "Arrow keys", what: "Nudge by a small step" },
      { keys: "Shift + arrow keys", what: "Nudge by a large step" },
    ],
  },
  {
    title: "Editing",
    items: [
      { keys: `${MOD} + Z`, what: "Undo" },
      { keys: `${MOD} + Shift + Z  or  ${MOD} + Y`, what: "Redo" },
      { keys: `${MOD} + C`, what: "Copy the selected stalls", needsCopy: true },
      { keys: `${MOD} + V`, what: "Paste them as new stalls (works in another hall too)", needsCopy: true },
      { keys: "?", what: "Show this list" },
    ],
  },
];

/** A cheat sheet of the editor's mouse and keyboard shortcuts. */
export function ShortcutsDialog({ open, onOpenChange, canCopy }: ShortcutsDialogProps) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogTrigger asChild>
        <Button type="button" size="icon" variant="outline" aria-label="Keyboard shortcuts" title="Keyboard shortcuts (?)">
          <Keyboard className="w-4 h-4" />
        </Button>
      </DialogTrigger>
      <DialogContent className="max-h-[85vh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Keyboard shortcuts</DialogTitle>
          <DialogDescription>Work faster on the plan. Shortcuts are off while you type in a field.</DialogDescription>
        </DialogHeader>
        <div className="space-y-4">
          {GROUPS.map((group) => (
            <section key={group.title} aria-label={group.title}>
              <h4 className="mb-1 text-sm font-semibold">{group.title}</h4>
              <dl className="divide-y divide-border rounded-lg border border-border">
                {group.items
                  .filter((item) => !item.needsCopy || canCopy)
                  .map((item) => (
                    <div key={item.keys} className="flex items-start justify-between gap-3 p-2 text-sm">
                      <dt>
                        <kbd className="rounded border border-border bg-muted px-1.5 py-0.5 font-mono text-xs">{item.keys}</kbd>
                      </dt>
                      <dd className="text-right text-muted-foreground">{item.what}</dd>
                    </div>
                  ))}
              </dl>
            </section>
          ))}
        </div>
      </DialogContent>
    </Dialog>
  );
}
