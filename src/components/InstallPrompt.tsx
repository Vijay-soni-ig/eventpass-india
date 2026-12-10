import { useEffect, useState } from "react";
import { useLocation } from "react-router-dom";
import { Download, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { readState, recordVisit, shouldOffer, writeState } from "@/lib/installPrompt";

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
}

/** Only these public visitor pages: never over checkout, sign-in or a dashboard. */
const OFFER_PATHS = [/^\/$/, /^\/events\/?$/, /^\/event\/[^/]+\/?$/];

/**
 * "Add ExhibitTix to your home screen" for returning mobile visitors, on browsers that let a site offer it
 * (Chrome, Edge, Samsung Internet on Android). Dismissing it keeps it away for 30 days.
 */
export function InstallPrompt() {
  const { pathname } = useLocation();
  const [deferred, setDeferred] = useState<BeforeInstallPromptEvent | null>(null);
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    writeState(recordVisit(readState(), new Date().toISOString().slice(0, 10)));
    const onPrompt = (event: Event) => {
      event.preventDefault();
      setDeferred(event as BeforeInstallPromptEvent);
    };
    const onInstalled = () => {
      writeState({ ...readState(), installed: true });
      setDeferred(null);
      setVisible(false);
    };
    window.addEventListener("beforeinstallprompt", onPrompt);
    window.addEventListener("appinstalled", onInstalled);
    return () => {
      window.removeEventListener("beforeinstallprompt", onPrompt);
      window.removeEventListener("appinstalled", onInstalled);
    };
  }, []);

  useEffect(() => {
    const standalone = window.matchMedia("(display-mode: standalone)").matches;
    setVisible(!!deferred && OFFER_PATHS.some((p) => p.test(pathname)) && shouldOffer(readState(), Date.now(), standalone));
  }, [deferred, pathname]);

  if (!visible || !deferred) return null;

  const dismiss = () => {
    writeState({ ...readState(), dismissedAt: Date.now() });
    setVisible(false);
  };
  const install = async () => {
    await deferred.prompt();
    const choice = await deferred.userChoice;
    if (choice.outcome === "accepted") writeState({ ...readState(), installed: true });
    else writeState({ ...readState(), dismissedAt: Date.now() });
    setDeferred(null);
    setVisible(false);
  };

  return (
    <div role="region" aria-label="Install ExhibitTix" className="fixed inset-x-3 bottom-3 z-40 flex items-center gap-3 rounded-2xl border bg-card p-3 shadow-lg sm:left-auto sm:max-w-sm md:hidden" data-testid="install-prompt">
      <Download className="h-5 w-5 shrink-0 text-primary" aria-hidden="true" />
      <p className="min-w-0 flex-1 text-sm">Add ExhibitTix to your home screen for quick access to your tickets.</p>
      <Button size="sm" onClick={install}>Add</Button>
      <button type="button" onClick={dismiss} aria-label="Dismiss" className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-muted-foreground hover:bg-muted">
        <X className="h-4 w-4" aria-hidden="true" />
      </button>
    </div>
  );
}
