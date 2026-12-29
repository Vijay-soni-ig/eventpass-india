import { Button } from "@/components/ui/button";
import {
  useCurrentBrowserPushEndpoint,
  useDisablePushNotifications,
  useEnablePushNotifications,
  usePushNotificationConfig,
  usePushSubscriptions,
} from "@/hooks/useNotifications";

export function PushNotificationsPanel() {
  const { data: config, isLoading: configLoading } = usePushNotificationConfig();
  const { data: subscriptions } = usePushSubscriptions();
  const { data: currentEndpoint } = useCurrentBrowserPushEndpoint();
  const enablePush = useEnablePushNotifications();
  const disablePush = useDisablePushNotifications();

  const current = subscriptions?.subscriptions.find((item) => item.endpoint === currentEndpoint);
  const browserSupported =
    typeof window !== "undefined" &&
    "Notification" in window &&
    "serviceWorker" in navigator &&
    "PushManager" in window;
  const permission = browserSupported ? Notification.permission : "unsupported";
  const error = enablePush.error instanceof Error
    ? enablePush.error.message
    : disablePush.error instanceof Error
      ? disablePush.error.message
      : null;

  // Not set up on this server: nothing to switch, so nothing to show.
  if (!configLoading && !config?.enabled) return null;

  return (
    <div className="bg-card border border-border rounded-xl p-4 space-y-3">
      <div>
        <h3 className="font-semibold text-sm">Alerts on this phone or computer</h3>
        <p className="text-xs text-muted-foreground mt-1">
          They arrive even when ExhibitTix is closed.
        </p>
      </div>

      {configLoading ? (
        <p className="text-xs text-muted-foreground">Checking...</p>
      ) : !browserSupported ? (
        <p className="text-xs text-muted-foreground">This browser cannot show alerts. On an iPhone, first add ExhibitTix to the Home Screen.</p>
      ) : permission === "denied" ? (
        <p className="text-xs text-destructive">Alerts are blocked. Allow notifications for this site in your browser settings.</p>
      ) : current ? (
        <div className="flex items-center justify-between gap-3">
          <div>
            <p className="text-sm font-medium">On for this device</p>
            <p className="text-xs text-muted-foreground">Your other devices stay as they are.</p>
          </div>
          <Button
            variant="outline"
            size="sm"
            onClick={() => disablePush.mutate(current.id)}
            disabled={disablePush.isPending}
          >
            {disablePush.isPending ? "Turning off..." : "Turn off"}
          </Button>
        </div>
      ) : (
        <div className="flex items-center justify-between gap-3">
          <div>
            <p className="text-sm font-medium">Off for this device</p>
            <p className="text-xs text-muted-foreground">Your browser will ask you to allow it.</p>
          </div>
          <Button
            variant="outline"
            size="sm"
            onClick={() => config.publicKey && enablePush.mutate(config.publicKey)}
            disabled={enablePush.isPending || !config.publicKey}
          >
            {enablePush.isPending ? "Turning on..." : "Turn on"}
          </Button>
        </div>
      )}

      {error && <p role="alert" className="text-xs text-destructive">{error}</p>}
    </div>
  );
}
