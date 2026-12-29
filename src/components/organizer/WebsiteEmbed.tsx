import { useState, type FormEvent } from "react";
import { siteOrigin } from "@/lib/nativeApp";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, Check, Copy, X } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { ErrorState } from "@/components/ui/error-state";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { LoadingState } from "@/components/ui/loading-state";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { api } from "@/lib/apiClient";
import { EMBED_VIEW_LABEL, embedCode, embedPath, type EmbedView } from "@/lib/websiteEmbed";

type Props = { eventId: string; title?: string; hasStalls: boolean; onBack: () => void };

/** Puts an event's tickets and stall map on the organizer's own website: say which website, choose what to show, copy the code. */
export default function WebsiteEmbed({ eventId, title, hasStalls, onBack }: Props) {
  const client = useQueryClient();
  const key = ["website-embed", eventId];
  const websites = useQuery({ queryKey: key, queryFn: () => api.get<{ domains: string[] }>(`/api/organizer/website-embed?eventId=${eventId}`) });
  const [website, setWebsite] = useState("");
  const [view, setView] = useState<EmbedView>(hasStalls ? "both" : "tickets");
  const [copied, setCopied] = useState(false);
  const save = (result: { domains: string[] }) => client.setQueryData(key, result);
  const add = useMutation({
    mutationFn: () => api.post<{ domains: string[] }>("/api/organizer/website-embed/domains", { eventId, website }),
    onSuccess: (result) => { save(result); setWebsite(""); },
  });
  const remove = useMutation({
    mutationFn: (domain: string) => api.delete<{ domains: string[] }>(`/api/organizer/website-embed/domains/${encodeURIComponent(domain)}?eventId=${eventId}`),
    onSuccess: save,
    onError: (error) => toast.error(error instanceof Error ? error.message : "Could not remove the website"),
  });
  const domains = websites.data?.domains ?? [];
  const code = embedCode({ origin: siteOrigin(), eventId, view, title });

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (website.trim() && !add.isPending) add.mutate();
  };
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    } catch {
      toast.error("Could not copy the code. Select it and copy it yourself.");
    }
  };

  return (
    <div className="min-w-0 space-y-6">
      <Button type="button" variant="ghost" size="sm" className="-ml-3" onClick={onBack}><ArrowLeft className="h-4 w-4" aria-hidden="true" />Back to share links</Button>
      {websites.isLoading ? <LoadingState label="Loading your websites..." /> : websites.isError ? (
        <ErrorState title="Couldn't load your websites" description="Please try again." onRetry={() => websites.refetch()} />
      ) : <>
        <section className="space-y-2" aria-labelledby="embed-website">
          <h3 id="embed-website" className="font-semibold">1. Your website</h3>
          {domains.length > 0 && (
            <ul className="flex flex-wrap gap-2" aria-label="Your websites">
              {domains.map((domain) => (
                <li key={domain} className="flex max-w-full items-center gap-1 rounded-full border border-border pl-3 text-sm">
                  <span className="truncate">{domain}</span>
                  <Button type="button" variant="ghost" size="icon" className="h-9 w-9 shrink-0 rounded-full" aria-label={`Remove ${domain}`} disabled={remove.isPending} onClick={() => remove.mutate(domain)}><X className="h-4 w-4" aria-hidden="true" /></Button>
                </li>
              ))}
            </ul>
          )}
          <form onSubmit={submit} className="space-y-1.5">
            <Label htmlFor="embed-website-address" className={domains.length > 0 ? "text-muted-foreground" : undefined}>{domains.length > 0 ? "Add another website" : "Website address"}</Label>
            <div className="flex gap-2">
              <Input id="embed-website-address" value={website} onChange={(event) => { setWebsite(event.target.value); add.reset(); }} placeholder="myexpo.com" inputMode="url" autoComplete="url" autoCapitalize="none" spellCheck={false} aria-invalid={add.isError} aria-describedby={add.isError ? "embed-website-error" : undefined} />
              <Button type="submit" variant={domains.length > 0 ? "outline" : "default"} disabled={!website.trim() || add.isPending}>{add.isPending ? "Adding..." : "Add"}</Button>
            </div>
            {add.isError && <p id="embed-website-error" role="alert" className="text-sm text-destructive-ink">{add.error instanceof Error ? add.error.message : "Could not add the website"}</p>}
          </form>
          <p className="text-sm text-muted-foreground">Only the websites you add here can show your events. Your website needs https (the lock in the address bar).</p>
        </section>

        {domains.length > 0 && <>
          {hasStalls && (
            <section className="space-y-2" aria-labelledby="embed-view">
              <h3 id="embed-view" className="font-semibold">2. What to show</h3>
              <ToggleGroup type="single" variant="outline" className="flex-wrap justify-start" value={view} onValueChange={(next) => next && setView(next as EmbedView)} aria-labelledby="embed-view">
                {(Object.keys(EMBED_VIEW_LABEL) as EmbedView[]).map((option) => <ToggleGroupItem key={option} value={option} className="min-h-11">{EMBED_VIEW_LABEL[option]}</ToggleGroupItem>)}
              </ToggleGroup>
            </section>
          )}
          <section className="space-y-2" aria-labelledby="embed-code">
            <h3 id="embed-code" className="font-semibold">{hasStalls ? "3" : "2"}. Paste this code on your page</h3>
            <pre tabIndex={0} aria-label="Code for your website" className="max-h-32 overflow-auto whitespace-pre-wrap break-all rounded-md border border-border bg-muted/30 p-3 text-xs">{code}</pre>
            <Button type="button" onClick={copy}>{copied ? <Check className="h-4 w-4" aria-hidden="true" /> : <Copy className="h-4 w-4" aria-hidden="true" />}{copied ? "Copied" : "Copy code"}</Button>
            <p className="text-sm text-muted-foreground">In WordPress, add a “Custom HTML” block and paste it there. Buyers pay on ExhibitTix, and prices and stock stay up to date.</p>
          </section>
          <section className="space-y-2" aria-labelledby="embed-preview">
            <h3 id="embed-preview" className="font-semibold">Preview</h3>
            <iframe key={view} src={embedPath(eventId, view)} title="Preview of your website" loading="lazy" className="h-96 w-full rounded-md border border-border bg-white" />
          </section>
        </>}
      </>}
    </div>
  );
}
