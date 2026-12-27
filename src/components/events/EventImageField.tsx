import { useRef, useState } from "react";
import { ImageOff, Link2, Loader2, Replace, Trash2, Upload } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { api } from "@/lib/apiClient";

const ACCEPT = "image/jpeg,image/png,image/webp";
const MAX_BYTES = 5 * 1024 * 1024;

interface Props {
  id: string;
  label: string;
  /** One line under the label saying what the image is used for. */
  hint?: string;
  /** The saved image address, or "" when there is none. */
  value: string;
  onChange: (url: string) => void;
  disabled?: boolean;
  /** True while the page is saving the change this field just made (disables the controls). */
  saving?: boolean;
  /** Shown after an upload; pass a different one when the page saves the image straight away. */
  uploadedMessage?: string;
}

const isHttpUrl = (text: string) => {
  try {
    const url = new URL(text);
    return url.protocol === "https:" || url.protocol === "http:";
  } catch {
    return false;
  }
};

/**
 * Add, see, replace and remove an event image. An image comes from an upload (stored by the platform) or a link; either way the
 * form keeps just the address, and the page's own Save button stores it. Removing only unlinks it from the event.
 */
export function EventImageField({ id, label, hint, value, onChange, disabled: disabledProp, saving, uploadedMessage = "Image uploaded. Save the event to keep it." }: Props) {
  const disabled = disabledProp || saving;
  const fileRef = useRef<HTMLInputElement>(null);
  const [mode, setMode] = useState<"upload" | "link">("upload");
  const [link, setLink] = useState("");
  const [linkError, setLinkError] = useState("");
  const [uploading, setUploading] = useState(false);
  const [broken, setBroken] = useState(false);

  const setImage = (url: string) => { setBroken(false); onChange(url); };

  const upload = async (file: File | undefined) => {
    if (!file) return;
    if (!ACCEPT.split(",").includes(file.type)) { toast.error("Use a JPG, PNG or WebP image"); return; }
    if (file.size > MAX_BYTES) { toast.error("The image is larger than 5 MB. Choose a smaller one."); return; }
    setUploading(true);
    try {
      const body = new FormData();
      body.append("cover", file);
      const { url } = await api.post<{ url: string }>("/api/events/cover", body);
      setImage(url);
      toast.success(uploadedMessage);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not upload the image");
    } finally {
      setUploading(false);
      if (fileRef.current) fileRef.current.value = "";
    }
  };

  const applyLink = () => {
    const text = link.trim();
    if (!isHttpUrl(text)) { setLinkError("Enter a full link that starts with https://"); return; }
    setLinkError("");
    setLink("");
    setImage(text);
  };

  return (
    <div className="space-y-3">
      <div>
        <Label htmlFor={`${id}-file`}>{label}</Label>
        {hint && <p className="text-xs text-muted-foreground">{hint}</p>}
      </div>

      {value && (
        <div className="flex flex-col gap-3 rounded-lg border bg-muted/20 p-3 sm:flex-row sm:items-center">
          <div className="flex h-32 w-full shrink-0 items-center justify-center overflow-hidden rounded-md border bg-background sm:w-56">
            {broken
              ? <span className="flex flex-col items-center gap-1 px-2 text-center text-xs text-muted-foreground"><ImageOff className="h-5 w-5" aria-hidden="true" />This image could not be loaded</span>
              : <img src={value} alt={`${label} preview`} className="h-full w-full object-cover" onError={() => setBroken(true)} />}
          </div>
          <div className="min-w-0 flex-1 space-y-2">
            <p className="truncate text-xs text-muted-foreground" title={value}>{value}</p>
            <div className="flex flex-wrap gap-2">
              <Button type="button" variant="outline" size="sm" disabled={disabled || uploading} onClick={() => fileRef.current?.click()}><Replace className="mr-1.5 h-4 w-4" />Replace</Button>
              <Button type="button" variant="outline" size="sm" disabled={disabled || uploading} onClick={() => setImage("")}><Trash2 className="mr-1.5 h-4 w-4" />Remove</Button>
            </div>
          </div>
        </div>
      )}

      {(!value || mode === "link") && (
        <div className="space-y-3">
          <Tabs value={mode} onValueChange={(v) => setMode(v as "upload" | "link")}>
            <TabsList>
              <TabsTrigger value="upload" aria-controls={undefined}><Upload className="mr-1.5 h-4 w-4" />Upload</TabsTrigger>
              <TabsTrigger value="link" aria-controls={undefined}><Link2 className="mr-1.5 h-4 w-4" />From a link</TabsTrigger>
            </TabsList>
          </Tabs>
          {mode === "upload" ? (
            <button
              type="button"
              disabled={disabled || uploading}
              onClick={() => fileRef.current?.click()}
              className="flex w-full flex-col items-center gap-1 rounded-lg border border-dashed px-4 py-6 text-center text-sm text-muted-foreground transition-colors hover:border-primary/50 hover:bg-muted/30 disabled:cursor-not-allowed disabled:opacity-60"
            >
              {uploading ? <Loader2 className="h-5 w-5 animate-spin" aria-hidden="true" /> : <Upload className="h-5 w-5" aria-hidden="true" />}
              <span className="font-medium text-foreground">{uploading ? "Uploading..." : "Choose an image to upload"}</span>
              <span className="text-xs">JPG, PNG or WebP, up to 5 MB</span>
            </button>
          ) : (
            <div className="space-y-1.5">
              <div className="flex gap-2">
                <Input id={`${id}-link`} aria-label={`${label} link`} value={link} disabled={disabled} placeholder="https://example.com/image.jpg" aria-invalid={!!linkError} onChange={(e) => { setLink(e.target.value); setLinkError(""); }} onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); applyLink(); } }} />
                <Button type="button" variant="outline" disabled={disabled || !link.trim()} onClick={applyLink}>Use this image</Button>
              </div>
              {linkError && <p className="text-xs text-destructive">{linkError}</p>}
            </div>
          )}
        </div>
      )}
      {value && mode !== "link" && (
        <button type="button" className="text-xs font-medium text-primary hover:underline" disabled={disabled} onClick={() => setMode("link")}>Use a link instead</button>
      )}
      <input ref={fileRef} id={`${id}-file`} type="file" accept={ACCEPT} className="sr-only" tabIndex={-1} disabled={disabled} onChange={(e) => void upload(e.target.files?.[0])} />
    </div>
  );
}
