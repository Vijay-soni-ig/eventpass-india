import { cameraErrorMessage } from "@/lib/cameraError";
import { useEffect, useRef, useState, useCallback } from "react";
import { Html5Qrcode, Html5QrcodeResult } from "html5-qrcode";
import { Camera, CameraOff, RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { createScanGate } from "@/lib/scanRepeat";

interface QRCodeScannerProps {
  onScan: (result: string) => void;
  /** Whether the camera may run. It stays on between scans: use `busy` while one is being checked. */
  isActive?: boolean;
  /** The last code is still being checked. The camera keeps running and the next code waits until this is false. */
  busy?: boolean;
  /** A screen that visitors stand in front of: the camera on their side, and no button to switch it off. */
  desk?: boolean;
}

export function QRCodeScanner({ onScan, isActive = false, busy = false, desk = false }: QRCodeScannerProps) {
  const [isScanning, setIsScanning] = useState(false);
  const [isStarting, setIsStarting] = useState(false);
  const [hasPermission, setHasPermission] = useState<boolean | null>(null);
  const [error, setError] = useState<string | null>(null);
  const scannerRef = useRef<Html5Qrcode | null>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const gateRef = useRef(createScanGate());
  // The camera keeps the callback it was started with, so it reads the newest one from here: after a change of event
  // the next ticket must go to the event on the screen.
  const latest = useRef({ onScan, busy });
  latest.current = { onScan, busy };
  const startInProgressRef = useRef(false);
  const mountedRef = useRef(true);

  const handleScanSuccess = useCallback((decodedText: string, _result: Html5QrcodeResult) => {
    const now = Date.now();
    if (!gateRef.current.isNew(decodedText, now) || latest.current.busy) return;
    gateRef.current.taken(decodedText, now);

    // Vibrate on successful scan if available
    if (navigator.vibrate) navigator.vibrate(100);

    latest.current.onScan(decodedText);
  }, []);

  const startScanner = useCallback(async () => {
    if (!containerRef.current || startInProgressRef.current || scannerRef.current?.isScanning) return;

    startInProgressRef.current = true;
    setIsStarting(true);
    setError(null);
    setHasPermission(null);

    try {
      if (!window.isSecureContext) {
        throw new Error("Camera access requires a secure HTTPS connection.");
      }
      if (!navigator.mediaDevices?.getUserMedia) {
        throw new Error("Camera is unavailable in this browser or preview environment.");
      }

      if (!scannerRef.current) {
        scannerRef.current = new Html5Qrcode("qr-scanner-container");
      }

      await scannerRef.current.start(
        { facingMode: desk ? "user" : "environment" },
        {
          fps: 10,
          qrbox: { width: 250, height: 250 },
          aspectRatio: 1,
        },
        handleScanSuccess,
        () => {} // Ignore scan failures (no QR in frame)
      );

      if (!mountedRef.current) {
        await scannerRef.current.stop().catch(() => {});
        return;
      }

      setIsScanning(true);
      setHasPermission(true);
    } catch (err) {
      const errorMessage = err instanceof Error ? err.message : String(err || "Failed to start camera");
      const errorName = err && typeof err === "object" && "name" in err ? String((err as { name?: unknown }).name ?? "") : "";
      const permissionDenied = /permission|denied|notallowed/i.test(`${errorName} ${errorMessage}`);

      const friendly = cameraErrorMessage(errorName, errorMessage, !desk);
      if (mountedRef.current) {
        setError(friendly);
        setHasPermission(permissionDenied ? false : null);
      }
    } finally {
      startInProgressRef.current = false;
      if (mountedRef.current) setIsStarting(false);
    }
  }, [desk, handleScanSuccess]);

  const stopScanner = useCallback(async () => {
    if (scannerRef.current?.isScanning) {
      try {
        await scannerRef.current.stop();
        setIsScanning(false);
      } catch (err) {
        console.error("Error stopping scanner:", err);
      }
    }
  }, []);

  // Auto-start/stop based on isActive prop
  useEffect(() => {
    if (isActive && !isScanning) {
      startScanner();
    } else if (!isActive && isScanning) {
      stopScanner();
    }
  }, [isActive, isScanning, startScanner, stopScanner]);

  // Cleanup on unmount. A pending start checks mountedRef before keeping its stream.
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (scannerRef.current?.isScanning) {
        scannerRef.current.stop().catch(console.error);
      }
    };
  }, []);

  const toggleScanner = () => {
    if (isStarting) return;
    if (isScanning) {
      void stopScanner();
    } else {
      void startScanner();
    }
  };

  return (
    <div className="space-y-4">
      <div ref={containerRef} className="relative aspect-square bg-secondary rounded-lg overflow-hidden">
        {/* Scanner container */}
        <div id="qr-scanner-container" className="w-full h-full" />

        {/* Overlay when not scanning */}
        {!isScanning && (
          <div className="absolute inset-0 flex flex-col items-center justify-center bg-secondary">
            <div className="w-48 h-48 border-2 border-dashed border-muted-foreground/30 rounded-lg flex items-center justify-center mb-4">
              <Camera className="w-16 h-16 text-muted-foreground/50" />
            </div>
            <p className="px-6 text-center text-sm text-muted-foreground">
              {error ? <span role="alert" className="text-foreground">{hasPermission === false ? "The camera is blocked. Allow it in your browser settings, then try again." : error}</span> : "Start the camera to scan tickets"}
            </p>
          </div>
        )}

        {/* Scanning overlay with corner markers */}
        {isScanning && (
          <div className="absolute inset-0 pointer-events-none flex items-center justify-center">
            <div className="w-64 h-64 relative">
              <div className="absolute -top-1 -left-1 w-8 h-8 border-t-4 border-l-4 border-primary rounded-tl-lg" />
              <div className="absolute -top-1 -right-1 w-8 h-8 border-t-4 border-r-4 border-primary rounded-tr-lg" />
              <div className="absolute -bottom-1 -left-1 w-8 h-8 border-b-4 border-l-4 border-primary rounded-bl-lg" />
              <div className="absolute -bottom-1 -right-1 w-8 h-8 border-b-4 border-r-4 border-primary rounded-br-lg" />
              {/* Scanning line animation */}
              <div className="absolute inset-x-4 top-0 h-0.5 bg-gradient-to-r from-transparent via-primary to-transparent animate-pulse" />
            </div>
          </div>
        )}

      </div>

      {!(desk && isScanning) && <div className="flex gap-2">
        <Button onClick={toggleScanner} className="flex-1" disabled={isStarting} variant={isScanning ? "destructive" : "default"}>
          {isStarting ? (
            <>
              <RefreshCw className="w-4 h-4 mr-2 animate-spin" />
              Starting camera...
            </>
          ) : isScanning ? (
            <>
              <CameraOff className="w-4 h-4 mr-2" />
              Stop camera
            </>
          ) : (
            <>
              <Camera className="w-4 h-4 mr-2" />
              {error ? "Try again" : "Start camera"}
            </>
          )}
        </Button>
      </div>}
    </div>
  );
}
