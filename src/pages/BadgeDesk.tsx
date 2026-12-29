import { useCallback, useEffect, useRef, useState } from "react";
import { useLocation } from "react-router-dom";
import { AlertCircle, CheckCircle2, Printer } from "lucide-react";
import SeoHead from "@/components/SeoHead";
import { QRCodeScanner } from "@/components/exhibitor/scanner/QRCodeScanner";
import { ErrorState } from "@/components/ui/error-state";
import { LoadingState } from "@/components/ui/loading-state";
import { api, ApiError } from "@/lib/apiClient";
import { printPdf } from "@/lib/badgePrint";
import { useBarcodeKeys } from "@/hooks/useBarcodeKeys";

type Screen =
  | { kind: "opening" }
  | { kind: "off" }
  | { kind: "offline" }
  | { kind: "ready" }
  | { kind: "printing" }
  | { kind: "done"; name: string }
  | { kind: "problem"; message: string };

/** How long the answer stays before the next person sees the camera again. */
const ANSWER_MS = 7000;
/** The same phone still held up afterwards is not a second try. */
const SAME_CODE_MS = 25_000;

const codeOf = (err: unknown) => (err instanceof ApiError ? (err.details as { code?: string } | undefined)?.code : undefined);

/** The self-service badge desk: a screen with a printer, without a login. The secret is behind the # of its address. */
export default function BadgeDesk() {
  const token = useLocation().hash.slice(1);
  const [screen, setScreen] = useState<Screen>({ kind: "opening" });
  const [eventTitle, setEventTitle] = useState("");
  const busy = useRef(false);
  const last = useRef({ code: "", at: 0 });

  const open = useCallback(async () => {
    try {
      const desk = await api.post<{ event: string }>("/api/badge-desk/open", { token });
      setEventTitle(desk.event);
      setScreen({ kind: "ready" });
    } catch (err) {
      setScreen({ kind: codeOf(err) === "DESK_OFF" ? "off" : "offline" });
    }
  }, [token]);
  useEffect(() => { void open(); }, [open]);

  // A desk without internet tries again by itself: nobody stands beside it.
  useEffect(() => {
    if (screen.kind !== "offline") return;
    const timer = window.setTimeout(() => void open(), 10_000);
    return () => window.clearTimeout(timer);
  }, [screen, open]);

  // The screen stays on. Browsers let go of this when the tab is hidden, so it is asked for again.
  useEffect(() => {
    const stayAwake = () => { if (document.visibilityState === "visible") void navigator.wakeLock?.request("screen").catch(() => undefined); };
    stayAwake();
    document.addEventListener("visibilitychange", stayAwake);
    return () => document.removeEventListener("visibilitychange", stayAwake);
  }, []);

  useEffect(() => {
    if (screen.kind !== "done" && screen.kind !== "problem") return;
    const timer = window.setTimeout(() => { busy.current = false; setScreen({ kind: "ready" }); }, ANSWER_MS);
    return () => window.clearTimeout(timer);
  }, [screen]);

  const scan = useCallback(async (code: string) => {
    const now = Date.now();
    if (busy.current || (last.current.code === code && now - last.current.at < SAME_CODE_MS)) return;
    busy.current = true;
    last.current = { code, at: now };
    setScreen({ kind: "printing" });
    try {
      const badge = await api.post<{ name: string; pdf: string }>("/api/badge-desk/print", { token, qrPayload: code });
      printPdf(new Blob([Uint8Array.from(atob(badge.pdf), (char) => char.charCodeAt(0))], { type: "application/pdf" }));
      setScreen({ kind: "done", name: badge.name });
    } catch (err) {
      const reason = codeOf(err);
      if (reason === "DESK_OFF") { setScreen({ kind: "off" }); return; }
      // Without an answer nothing is known, so the same code may be tried again at once.
      if (!reason) last.current = { code: "", at: 0 };
      setScreen({ kind: "problem", message: err instanceof ApiError && reason ? err.message : "No internet connection right now. Please try again." });
    }
  }, [token]);
  useBarcodeKeys(scan);

  const scanning = screen.kind === "ready" || screen.kind === "printing" || screen.kind === "done" || screen.kind === "problem";
  return (
    <div className="flex min-h-dvh flex-col bg-background">
      <SeoHead title="Badge desk | ExhibitTix" robots="noindex, nofollow" />
      <header className="flex items-center justify-center border-b border-border p-5">
        <img src="/brand/logo-horizontal.svg" alt="ExhibitTix" className="h-8 w-auto dark:hidden" />
        <img src="/brand/logo-horizontal-reversed.svg" alt="ExhibitTix" className="hidden h-8 w-auto dark:block" />
      </header>
      <main className="flex flex-1 items-center justify-center p-6">
        {screen.kind === "opening" && <LoadingState label="Opening the badge desk..." />}
        {screen.kind === "off" && <ErrorState centered title="This badge desk is switched off" description="The organizer can make a new link on the Check-in page." />}
        {screen.kind === "offline" && <ErrorState centered title="No internet connection" description="The desk opens by itself when the connection is back." onRetry={() => void open()} />}
        {scanning && (
          <div className="grid w-full max-w-5xl items-center gap-8 md:grid-cols-2 md:gap-12">
            <div className="text-center md:text-left" role="status">
              {screen.kind === "ready" && <>
                <p className="text-lg text-muted-foreground">{eventTitle}</p>
                <h1 className="mt-2 font-display text-4xl font-bold sm:text-5xl">Print your badge</h1>
                <p className="mt-4 text-xl text-muted-foreground">Hold the QR code of your ticket in front of the camera.</p>
              </>}
              {screen.kind === "printing" && <Answer icon={<Printer className="h-16 w-16 text-primary" aria-hidden="true" />} title="One moment..." />}
              {screen.kind === "done" && <Answer icon={<CheckCircle2 className="h-16 w-16 text-success-ink" aria-hidden="true" />} title={`Hello ${screen.name.split(" ")[0]}`} text="Your badge is printing. Take it with you to the entrance." />}
              {screen.kind === "problem" && <Answer icon={<AlertCircle className="h-16 w-16 text-warning-ink" aria-hidden="true" />} title="No badge yet" text={screen.message} />}
            </div>
            <QRCodeScanner onScan={scan} isActive desk />
          </div>
        )}
      </main>
    </div>
  );
}

function Answer({ icon, title, text }: { icon: React.ReactNode; title: string; text?: string }) {
  return (
    <div className="flex flex-col items-center gap-4 md:items-start">
      {icon}
      <h1 className="font-display text-4xl font-bold sm:text-5xl">{title}</h1>
      {text && <p className="text-xl text-muted-foreground">{text}</p>}
    </div>
  );
}
