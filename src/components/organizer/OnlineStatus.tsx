import { useEffect, useState } from "react";
import { Wifi, WifiOff } from "lucide-react";

/** Whether this device can reach the network: check-in works online only, so the door staff should see it at a glance. */
export function OnlineStatus() {
  const [online, setOnline] = useState(() => navigator.onLine);
  useEffect(() => {
    const up = () => setOnline(true);
    const down = () => setOnline(false);
    window.addEventListener("online", up);
    window.addEventListener("offline", down);
    return () => {
      window.removeEventListener("online", up);
      window.removeEventListener("offline", down);
    };
  }, []);

  return (
    <div
      role="status"
      className={`flex items-center gap-2 rounded-lg px-4 py-2 text-sm font-medium transition-colors ${
        online ? "bg-success/10 text-success-ink" : "bg-warning/10 text-warning-ink"
      }`}
    >
      {online ? <Wifi className="h-4 w-4" aria-hidden="true" /> : <WifiOff className="h-4 w-4" aria-hidden="true" />}
      {online ? "Online" : "Offline: scans won't go through"}
    </div>
  );
}
