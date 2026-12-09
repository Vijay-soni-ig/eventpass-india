import { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from "@/components/ui/accordion";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { EventImageField } from "./EventImageField";

export interface SeoValues { seoTitle: string; seoDescription: string; seoImageUrl: string }

interface Props {
  idPrefix?: string;
  values: SeoValues;
  onChange: (next: SeoValues) => void;
  /** Shown as the greyed-out example in each box, because an empty box falls back to these. */
  fallbackTitle?: string;
  fallbackDescription?: string;
  disabled?: boolean;
}

/** Optional search and sharing details, folded away so they do not crowd the form. Empty boxes fall back to the event's own title, description and cover. */
export function EventSeoSection({ idPrefix = "event", values, onChange, fallbackTitle, fallbackDescription, disabled }: Props) {
  const set = (patch: Partial<SeoValues>) => onChange({ ...values, ...patch });
  const filled = [values.seoTitle, values.seoDescription, values.seoImageUrl].filter((v) => v.trim()).length;
  return (
    <Accordion type="single" collapsible className="rounded-xl border bg-muted/30 px-4">
      <AccordionItem value="seo" className="border-b-0">
        <AccordionTrigger className="py-3 hover:no-underline">
          <span className="flex flex-col items-start gap-0.5 text-left">
            <span className="flex items-center gap-2 font-semibold">SEO settings <Badge variant="outline">Optional</Badge>{filled > 0 && <Badge variant="secondary">{filled} of 3 set</Badge>}</span>
            <span className="text-sm font-normal text-muted-foreground">How the event looks in search results and when it is shared. Leave blank to use the title, description and cover image.</span>
          </span>
        </AccordionTrigger>
        <AccordionContent className="space-y-4 pb-4">
          <div className="space-y-2">
            <Label htmlFor={`${idPrefix}-seo-title`}>SEO title</Label>
            <Input id={`${idPrefix}-seo-title`} disabled={disabled} value={values.seoTitle} onChange={(e) => set({ seoTitle: e.target.value })} maxLength={70} placeholder={fallbackTitle || "Event title"} />
            <p className="text-xs text-muted-foreground">{values.seoTitle.length}/70 characters</p>
          </div>
          <div className="space-y-2">
            <Label htmlFor={`${idPrefix}-seo-description`}>SEO description</Label>
            <Textarea id={`${idPrefix}-seo-description`} disabled={disabled} value={values.seoDescription} onChange={(e) => set({ seoDescription: e.target.value })} maxLength={160} rows={3} placeholder={fallbackDescription || "Event description"} />
            <p className="text-xs text-muted-foreground">{values.seoDescription.length}/160 characters</p>
          </div>
          <EventImageField id={`${idPrefix}-seo-image`} label="SEO image" hint="Shown when the event link is shared. Leave empty to use the cover image." value={values.seoImageUrl} onChange={(seoImageUrl) => set({ seoImageUrl })} disabled={disabled} />
        </AccordionContent>
      </AccordionItem>
    </Accordion>
  );
}
