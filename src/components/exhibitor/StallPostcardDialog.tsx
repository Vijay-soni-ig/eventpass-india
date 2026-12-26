import { useEffect, useState, type RefObject } from "react";
import { Copy, Download, Share2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { drawPostcard, POSTCARD_HEIGHT, POSTCARD_WIDTH, postcardFile, type PostcardText } from "@/components/floorplan/postcard";
import { downloadBlob } from "@/components/floorplan/recordReplay";

type Capture = (ctx: CanvasRenderingContext2D, width: number, height: number) => void;

/** The walk-in view takes about 1.6 s to fly to the stall; wait a little longer so labels and logos have drawn too. */
const SETTLE_MS = 2_400;

/**
 * "Share my stall": the exhibitor's stall in the 3D hall, wearing their brand, as a 1080 × 1350 picture with where
 * to find them, to download or share. The caller opens the 3D walk-in view behind it and hands over `capture`.
 */
export function StallPostcardDialog({
  open,
  onOpenChange,
  returnFocusRef,
  capture,
  text,
  link,
  qrUrl,
  logoUrl,
  accent,
  fileName,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** The button that opened it, which gets the keyboard back. */
  returnFocusRef: RefObject<HTMLElement>;
  capture: Capture | null;
  text: PostcardText;
  /** The public link that opens the hall map on this stall; null when that would show nothing yet. */
  link: string | null;
  /** The same link as a QR code picture. */
  qrUrl: string | null;
  logoUrl: string | null;
  accent: string | null;
  fileName: string;
}) {
  const [state, setState] = useState<"drawing" | "ready" | "failed">("drawing");
  const [file, setFile] = useState<File | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setState("drawing");
    setFile(null);
    if (!capture) return;
    let cancelled = false;
    const timer = window.setTimeout(() => {
      drawPostcard(capture, text, logoUrl, accent, qrUrl)
        .then((canvas) => postcardFile(canvas, fileName))
        .then((made) => {
          if (cancelled) return;
          setFile(made);
          setState("ready");
        })
        .catch(() => {
          if (!cancelled) setState("failed");
        });
    }, SETTLE_MS);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
    // Drawn once per opening, when the 3D view is ready.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, capture]);

  useEffect(() => {
    if (!file) {
      setPreviewUrl(null);
      return;
    }
    const url = URL.createObjectURL(file);
    setPreviewUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [file]);

  const canShareFile = !!file && typeof navigator.canShare === "function" && navigator.canShare({ files: [file] });
  const share = async () => {
    if (!file) return;
    try {
      await navigator.share({ files: [file], title: text.name, text: [`${text.where} · ${text.when}`, link].filter(Boolean).join("\n") });
    } catch {
      // The person closed the share sheet; nothing to do.
    }
  };
  const copyLink = async () => {
    if (!link) return;
    try {
      await navigator.clipboard.writeText(link);
      toast.success("Stall link copied");
    } catch {
      toast.error("Could not copy the link");
    }
  };
  const download = () => {
    if (!file) return;
    downloadBlob(file, fileName);
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        className="max-h-[92vh] overflow-y-auto sm:max-w-lg"
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          returnFocusRef.current?.focus({ preventScroll: true });
        }}
      >
        <DialogHeader>
          <DialogTitle>Share my stall</DialogTitle>
          <DialogDescription>A picture of your stall in the hall with where to find you. Download it, or share it straight from your phone.</DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          <p className="text-xs text-muted-foreground">Portrait, for feeds and stories · {POSTCARD_WIDTH} × {POSTCARD_HEIGHT}</p>
          {state !== "failed" && (
            <div className="flex justify-center rounded-lg border bg-muted/30 p-3">
              {previewUrl ? (
                <img src={previewUrl} alt={`${text.name}: ${text.where}`} width={POSTCARD_WIDTH} height={POSTCARD_HEIGHT} className="h-auto max-h-[52vh] w-auto max-w-full rounded-md" />
              ) : (
                <p className="py-24 text-sm text-muted-foreground">Drawing your stall…</p>
              )}
            </div>
          )}
          {state === "failed" && <p role="alert" className="text-sm text-destructive">The picture could not be drawn in this browser.</p>}
          <div className="flex flex-wrap gap-2">
            <Button className="flex-1 gap-2" onClick={download} disabled={state !== "ready"}>
              <Download className="h-4 w-4" aria-hidden="true" />
              {state === "drawing" ? "Drawing…" : "Download picture"}
            </Button>
            {canShareFile && (
              <Button variant="outline" className="gap-2" onClick={() => void share()}>
                <Share2 className="h-4 w-4" aria-hidden="true" />
                Share
              </Button>
            )}
            {link && (
              <Button variant="outline" className="gap-2" onClick={() => void copyLink()}>
                <Copy className="h-4 w-4" aria-hidden="true" />
                Copy stall link
              </Button>
            )}
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
