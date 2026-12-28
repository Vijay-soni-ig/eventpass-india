import { useEffect, useMemo, useState } from "react";
import { Check, Copy, Download, ImageIcon, MessageCircle } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { apiUrl } from "@/lib/apiClient";
import { renderPoster } from "@/lib/posterRenderer";
import { POSTER_FORMATS, SOCIAL_PLATFORMS, buildCaption, posterFileName, xLength, type PosterFormat, type SocialEvent, type SocialPlatform } from "@/lib/socialKit";
import { tagLink } from "@/lib/trafficSource";

/**
 * A ready-made post for one event: a poster image (square, story or wide) with a QR code to the
 * event page, and a caption written for the platform it goes on, each tagged so the sales it
 * brings show up under that platform.
 */
export default function SocialShareKit({ event }: { event: SocialEvent }) {
  const [open, setOpen] = useState(false);
  const [format, setFormat] = useState<PosterFormat>("square");
  const [platform, setPlatform] = useState<SocialPlatform>("instagram");
  const origin = typeof window !== "undefined" ? window.location.origin : "";
  const eventUrl = `${origin}/event/${event.id}`;
  const generated = useMemo(() => buildCaption(platform, event, eventUrl), [platform, event, eventUrl]);
  const [caption, setCaption] = useState(generated);
  const [copied, setCopied] = useState(false);
  const [rendered, setRendered] = useState<"loading" | "ready" | "failed">("loading");
  // The dialog body mounts a moment after it opens, so the canvas is held in state: the poster is drawn once it exists.
  const [canvas, setCanvas] = useState<HTMLCanvasElement | null>(null);

  // Choosing another platform writes a fresh caption for it.
  useEffect(() => { setCaption(generated); }, [generated]);

  const spec = POSTER_FORMATS.find((item) => item.value === format) ?? POSTER_FORMATS[0];

  useEffect(() => {
    if (!open || !canvas) return;
    let cancelled = false;
    setRendered("loading");
    renderPoster(canvas, {
      event,
      format,
      qrUrl: apiUrl(`/api/public/events/${encodeURIComponent(event.id)}/qr.png?source=poster`),
      displayUrl: eventUrl.replace(/^https?:\/\//, ""),
    }).then((ok) => { if (!cancelled) setRendered(ok ? "ready" : "failed"); }).catch(() => { if (!cancelled) setRendered("failed"); });
    return () => { cancelled = true; };
  }, [open, canvas, event, format, eventUrl]);

  const downloadPoster = () => {
    if (!canvas) return;
    canvas.toBlob((blob) => {
      if (!blob) { toast.error("Could not make the poster"); return; }
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = posterFileName(event.title, format);
      document.body.appendChild(link);
      link.click();
      link.remove();
      URL.revokeObjectURL(url);
    }, "image/png");
  };

  const copyCaption = async () => {
    try {
      await navigator.clipboard.writeText(caption);
      setCopied(true);
      toast.success("Caption copied");
      window.setTimeout(() => setCopied(false), 1600);
    } catch {
      toast.error("Could not copy the caption");
    }
  };

  const length = platform === "x" ? xLength(caption) : caption.length;

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button variant="outline" className="gap-2"><ImageIcon className="h-4 w-4" aria-hidden="true" />Social post</Button>
      </DialogTrigger>
      <DialogContent className="max-h-[92vh] overflow-y-auto sm:max-w-4xl">
        <DialogHeader>
          <DialogTitle>Social post</DialogTitle>
          <DialogDescription>Download a poster and copy a caption for the place you are posting. The link in the caption and the QR code on the poster are tagged, so the sales they bring show up in your reports.</DialogDescription>
        </DialogHeader>
        <div className="grid gap-6 md:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
          <section aria-labelledby="kit-poster-heading" className="space-y-3">
            <h3 id="kit-poster-heading" className="font-medium">Poster</h3>
            <div role="radiogroup" aria-label="Poster size" className="flex flex-wrap gap-2">
              {POSTER_FORMATS.map((item) => (
                <button
                  key={item.value}
                  type="button"
                  role="radio"
                  aria-checked={format === item.value}
                  onClick={() => setFormat(item.value)}
                  className={`min-h-10 rounded-md border px-3 text-sm ${format === item.value ? "border-primary bg-primary/10 font-medium" : "hover:bg-muted"}`}
                >
                  {item.label}
                </button>
              ))}
            </div>
            <p className="text-xs text-muted-foreground">{spec.hint} · {spec.width} × {spec.height}</p>
            <div className="flex justify-center rounded-lg border bg-muted/30 p-3">
              <canvas
                ref={setCanvas}
                role="img"
                aria-label={`Poster preview for ${event.title}`}
                className="h-auto max-h-[52vh] w-auto max-w-full rounded-md"
              />
            </div>
            {rendered === "failed" && <p role="alert" className="text-sm text-destructive">The poster could not be drawn in this browser.</p>}
            <Button className="w-full gap-2" onClick={downloadPoster} disabled={rendered !== "ready"}><Download className="h-4 w-4" aria-hidden="true" />{rendered === "loading" ? "Drawing…" : "Download poster"}</Button>
          </section>

          <section aria-labelledby="kit-caption-heading" className="space-y-3">
            <h3 id="kit-caption-heading" className="font-medium">Caption</h3>
            <div role="radiogroup" aria-label="Post on" className="flex flex-wrap gap-2">
              {SOCIAL_PLATFORMS.map((item) => (
                <button
                  key={item.value}
                  type="button"
                  role="radio"
                  aria-checked={platform === item.value}
                  onClick={() => setPlatform(item.value)}
                  className={`min-h-10 rounded-md border px-3 text-sm ${platform === item.value ? "border-primary bg-primary/10 font-medium" : "hover:bg-muted"}`}
                >
                  {item.label}
                </button>
              ))}
            </div>
            <div>
              <Label htmlFor="kit-caption">Caption for {SOCIAL_PLATFORMS.find((item) => item.value === platform)?.label}</Label>
              <Textarea id="kit-caption" className="mt-2 min-h-56" value={caption} onChange={(e) => setCaption(e.target.value)} />
              <p className={`mt-1 text-xs ${platform === "x" && length > 280 ? "text-destructive" : "text-muted-foreground"}`}>{length}{platform === "x" ? " of 280" : ""} characters. Edit it freely; choosing another platform writes a new one.</p>
            </div>
            <div className="flex flex-wrap gap-2">
              <Button className="flex-1 gap-2" onClick={copyCaption}>{copied ? <Check className="h-4 w-4" aria-hidden="true" /> : <Copy className="h-4 w-4" aria-hidden="true" />}{copied ? "Copied" : "Copy caption"}</Button>
              {platform === "whatsapp" && (
                <Button asChild variant="outline">
                  <a href={`https://wa.me/?text=${encodeURIComponent(caption)}`} target="_blank" rel="noopener noreferrer"><MessageCircle className="mr-1.5 h-4 w-4" aria-hidden="true" />Open WhatsApp</a>
                </Button>
              )}
            </div>
            <p className="break-all text-xs text-muted-foreground">Link used: {tagLink(eventUrl, platform)}</p>
          </section>
        </div>
      </DialogContent>
    </Dialog>
  );
}
