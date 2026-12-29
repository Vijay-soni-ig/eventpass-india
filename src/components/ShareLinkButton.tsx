import { Share2 } from "lucide-react";
import { siteOrigin } from "@/lib/nativeApp";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";

/** Shares this page: the phone's own share sheet, or a copied link where there is none. */
export function ShareLinkButton({ title }: { title: string }) {
  const share = async () => {
    const url = `${siteOrigin()}${window.location.pathname}`;
    if (navigator.share) {
      // Closing the share sheet is not an error.
      await navigator.share({ title, url }).catch(() => undefined);
      return;
    }
    try {
      await navigator.clipboard.writeText(url);
      toast.success("Link copied");
    } catch {
      toast.error("Couldn't copy the link. Copy it from the address bar.");
    }
  };
  return <Button type="button" variant="outline" className="gap-2" onClick={() => void share()}><Share2 className="h-4 w-4" aria-hidden="true" />Share</Button>;
}
