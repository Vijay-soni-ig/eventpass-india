import { useRef } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { useConfirm } from "@/components/ui/confirm-dialog";
import { api } from "@/lib/apiClient";

/** The exhibitor's own PDF, which visitors open from the exhibitor page and from their expo record. */
export function BrochureCard({ brochureUrl, canManage }: { brochureUrl: string | null; canManage: boolean }) {
  const queryClient = useQueryClient();
  const confirm = useConfirm();
  const picker = useRef<HTMLInputElement>(null);
  const change = useMutation({
    mutationFn: (file: File | null) => {
      if (!file) return api.delete("/api/business/brochure");
      const form = new FormData();
      form.append("brochure", file);
      return api.post("/api/business/brochure", form);
    },
    onSuccess: (_result, file) => { toast.success(file ? "Visitors can open your brochure now." : "The brochure is removed."); void queryClient.invalidateQueries({ queryKey: ["business"] }); },
    onError: (err) => toast.error(err instanceof Error ? err.message : "We couldn't save that. Please try again."),
  });
  const pick = (file: File | undefined) => {
    if (picker.current) picker.current.value = "";
    if (!file) return;
    if (file.type !== "application/pdf") { toast.error("Choose a PDF file."); return; }
    if (file.size > 5 * 1024 * 1024) { toast.error("This PDF is too large. Keep it under 5 MB."); return; }
    change.mutate(file);
  };
  const remove = async () => {
    if (await confirm({ title: "Remove your brochure?", description: "Visitors can no longer open it.", confirmLabel: "Remove", destructive: true })) change.mutate(null);
  };
  if (!canManage && !brochureUrl) return null;
  return (
    <section aria-labelledby="brochure-title" className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-border bg-card p-6">
      <div className="min-w-0 flex-1 basis-60">
        <h2 id="brochure-title" className="font-semibold">Brochure</h2>
        <p className="text-sm text-muted-foreground">A PDF of up to 5 MB. Visitors open it from your page and from their own record of the expo.</p>
      </div>
      <div className="flex flex-wrap gap-2">
        {brochureUrl && <Button asChild variant="outline"><a href={brochureUrl} target="_blank" rel="noopener noreferrer">Open</a></Button>}
        {canManage && <Button variant="outline" disabled={change.isPending} onClick={() => picker.current?.click()}>{change.isPending ? "Saving..." : brochureUrl ? "Replace" : "Upload a PDF"}</Button>}
        {canManage && brochureUrl && <Button variant="ghost" disabled={change.isPending} onClick={() => void remove()}>Remove</Button>}
      </div>
      <input ref={picker} type="file" accept="application/pdf" className="hidden" aria-label="Brochure file" onChange={(event) => pick(event.target.files?.[0])} />
    </section>
  );
}
