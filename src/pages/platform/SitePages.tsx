import { useLayoutEffect, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { PageHeader } from "@/components/ui/page-header";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { LoadingState } from "@/components/ui/loading-state";
import { ErrorState } from "@/components/ui/error-state";
import { PlatformBreadcrumb } from "@/components/platform/PlatformBreadcrumb";
import { usePublicCommission } from "@/hooks/usePublicCommission";
import { useSiteContact } from "@/hooks/useSiteContact";
import { htmlToSiteMarkdown } from "@/lib/htmlToSiteMarkdown";
import { LEGAL_LAST_UPDATED } from "@/lib/legalEntity";
import { PrivacyContent } from "@/pages/PrivacyPolicy";
import { RefundContent } from "@/pages/RefundPolicy";
import { TermsContent } from "@/pages/TermsOfService";
import { api, ApiError } from "@/lib/apiClient";
import { formatDateTime } from "@/lib/dateFormat";

interface PageRow { slug: string; title: string; path: string; customUpdatedAt: string | null }
interface PageDetail { body: string | null; updatedAt: string | null; revisions: { id: string; body: string; note: string; createdAt: string }[] }

const BUILT_IN: Record<string, () => JSX.Element> = { terms: TermsContent, privacy: PrivacyContent, "refund-policy": RefundContent };

/**
 * Super Admin: replace the text of the Terms, Privacy or Refund page. Until something is saved the editor shows the
 * built-in text visitors see; resetting brings it back.
 */
export default function PlatformSitePages() {
  const queryClient = useQueryClient();
  const [slug, setSlug] = useState("terms");
  /** What the admin typed; null until they change something. */
  const [draft, setDraft] = useState<string | null>(null);
  const [builtIn, setBuiltIn] = useState("");
  const builtInRef = useRef<HTMLDivElement>(null);
  // The built-in pages read these; reading them here too re-renders this page when they arrive.
  const contact = useSiteContact();
  const commission = usePublicCommission();
  const [note, setNote] = useState("");

  const list = useQuery({ queryKey: ["platform-site-pages"], queryFn: () => api.get<{ pages: PageRow[] }>("/api/platform/site-pages") });
  const detail = useQuery({ queryKey: ["platform-site-page", slug], queryFn: () => api.get<PageDetail>(`/api/platform/site-pages/${slug}`) });
  const row = list.data?.pages.find((p) => p.slug === slug);

  const saved = detail.data?.body ?? null;
  const live = saved ?? builtIn;
  const body = draft ?? live;
  const BuiltIn = BUILT_IN[slug];
  // Saved text hides the built-in page, so an update to the built-in text does not reach visitors.
  const savedIsOlder = !!saved && !!detail.data?.updatedAt && new Date(detail.data.updatedAt) < new Date(LEGAL_LAST_UPDATED);

  useLayoutEffect(() => { if (builtInRef.current) setBuiltIn(htmlToSiteMarkdown(builtInRef.current)); }, [slug, contact, commission]);

  const choosePage = (next: string) => { setSlug(next); setDraft(null); setNote(""); };

  const refresh = () => {
    setDraft(null);
    setNote("");
    queryClient.invalidateQueries({ queryKey: ["platform-site-pages"] });
    queryClient.invalidateQueries({ queryKey: ["platform-site-page", slug] });
    queryClient.invalidateQueries({ queryKey: ["site-page", slug] });
  };
  const save = useMutation({
    mutationFn: () => api.put(`/api/platform/site-pages/${slug}`, { body, note: note.trim() }),
    onSuccess: () => { toast.success("Saved. The public page now shows this text."); refresh(); },
    onError: (e) => toast.error(e instanceof ApiError ? e.message : "Couldn't save the page"),
  });
  const reset = useMutation({
    mutationFn: () => api.post(`/api/platform/site-pages/${slug}/reset`, { note: note.trim() }),
    onSuccess: () => { toast.success("The built-in text is showing again."); refresh(); },
    onError: (e) => toast.error(e instanceof ApiError ? e.message : "Couldn't switch back"),
  });
  const noteOk = note.trim().length >= 5;

  return (
    <div className="space-y-6">
      <PlatformBreadcrumb page="Site pages" />
      <PageHeader title="Site pages" description="Replace the text of the legal pages. The editor starts with the text visitors see now." />
      <div ref={builtInRef} hidden>{BuiltIn && <BuiltIn />}</div>
      <div className="max-w-3xl space-y-4">
        <div className="space-y-1.5">
          <Label htmlFor="sp-page">Page</Label>
          <Select value={slug} onValueChange={choosePage}>
            <SelectTrigger id="sp-page" className="w-72"><SelectValue /></SelectTrigger>
            <SelectContent>{(list.data?.pages ?? []).map((p) => <SelectItem key={p.slug} value={p.slug}>{p.title}</SelectItem>)}</SelectContent>
          </Select>
          {row && <p className="text-xs text-muted-foreground">{row.customUpdatedAt ? `Showing your text, saved ${formatDateTime(row.customUpdatedAt)}.` : "Showing the built-in text."} <a className="underline" href={row.path} target="_blank" rel="noopener noreferrer">Open the public page</a></p>}
        </div>
        {detail.isLoading ? <LoadingState label="Loading page..." /> : detail.isError ? <ErrorState description="Couldn't load this page." onRetry={() => detail.refetch()} /> : (
          <>
            {savedIsOlder && (
              <p role="note" className="rounded-lg border border-warning/40 bg-warning/10 p-3 text-sm">
                The built-in text was updated on {LEGAL_LAST_UPDATED}, after yours was saved. Visitors still see your saved text. Load the built-in text to compare, or go back to it.
              </p>
            )}
            <div className="space-y-1.5">
              <Label htmlFor="sp-body">Page text</Label>
              <Textarea id="sp-body" rows={18} value={body} onChange={(e) => setDraft(e.target.value)} />
              <p className="text-xs text-muted-foreground">Use <code>## Heading</code>, <code>### Subheading</code>, <code>- bullet</code>, <code>**bold**</code> and <code>[link text](https://...)</code>. A blank line starts a new paragraph. Nothing else is shown as formatting.</p>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="sp-note">What changed and why (kept in the history)</Label>
              <Input id="sp-note" value={note} maxLength={300} onChange={(e) => setNote(e.target.value)} />
            </div>
            <p className="text-sm text-muted-foreground rounded-lg border border-border bg-muted/40 p-3">
              These pages are not reviewed by a lawyer. If people must accept a new version of the Terms or Privacy policy again, ask the developer to bump the consent version too.
            </p>
            <div className="flex flex-wrap gap-2">
              <Button onClick={() => save.mutate()} disabled={save.isPending || body.trim().length < 100 || body.trim() === live.trim() || !noteOk}>{save.isPending ? "Saving..." : "Save and publish"}</Button>
              {saved && <Button variant="outline" onClick={() => setDraft(builtIn)}>Load built-in text</Button>}
              {saved && <Button variant="outline" onClick={() => reset.mutate()} disabled={reset.isPending || !noteOk}>Go back to built-in text</Button>}
            </div>
            {detail.data && detail.data.revisions.length > 0 && (
              <section className="space-y-2">
                <h2 className="text-base font-semibold">History</h2>
                <ul className="bg-card border border-border rounded-xl divide-y divide-border">
                  {detail.data.revisions.map((r) => (
                    <li key={r.id} className="p-3 text-sm flex items-start justify-between gap-3">
                      <div><p>{r.note}</p><p className="text-xs text-muted-foreground">{formatDateTime(r.createdAt)}</p></div>
                      <Button size="sm" variant="outline" onClick={() => setDraft(r.body)}>Load into editor</Button>
                    </li>
                  ))}
                </ul>
              </section>
            )}
          </>
        )}
      </div>
    </div>
  );
}
