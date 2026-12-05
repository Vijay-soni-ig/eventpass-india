import { useState } from "react";
import { Link } from "react-router-dom";
import { Bell, Check, Settings2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Switch } from "@/components/ui/switch";
import { Label } from "@/components/ui/label";
import { EmptyState } from "@/components/ui/empty-state";
import { LoadingState } from "@/components/ui/loading-state";
import { ErrorState } from "@/components/ui/error-state";
import { Pagination, PaginationContent, PaginationItem, PaginationPrevious, PaginationNext } from "@/components/ui/pagination";
import Header from "@/components/layout/Header";
import Footer from "@/components/layout/Footer";
import {
  useNotifications,
  useMarkNotificationRead,
  useMarkAllNotificationsRead,
  useNotificationPreferences,
  useUpdateNotificationPreferences,
  useNotificationChannelPreferences,
  useUpdateNotificationChannelPreference,
  usePushNotificationConfig,
  usePushSubscriptions,
  useCurrentBrowserPushEndpoint,
  useEnablePushNotifications,
  useDisablePushNotifications,
  type NotificationChannel,
  type NotificationFilter,
} from "@/hooks/useNotifications";
import { NOTIFICATION_TYPE_ICON, NOTIFICATION_TYPE_LABEL, formatRelativeTime } from "@/components/notifications/notificationDisplay";
import type { Notification, NotificationPreferences } from "@/types/notification";

const PAGE_SIZE = 20;

const PREFERENCE_ROWS: { key: keyof Omit<NotificationPreferences, "userId">; label: string; description: string }[] = [
  { key: "eventPublished", label: "New events", description: "When an organizer you follow publishes a new event" },
  { key: "eventUpdated", label: "Event updates", description: "When event details change" },
  { key: "eventDateChanged", label: "Date changes", description: "When an event's date or time changes" },
  { key: "ticketsAvailable", label: "Ticket availability", description: "When tickets become available" },
  { key: "organizerProfileUpdated", label: "Organizer updates", description: "When an organizer updates their public profile" },
];

const CHANNELS: { key: NotificationChannel; label: string }[] = [
  { key: "IN_APP", label: "In-app" },
  { key: "EMAIL", label: "Email" },
  { key: "PUSH", label: "Push" },
  { key: "WHATSAPP", label: "WhatsApp" },
];

const CHANNEL_EVENT_ROWS = [
  { eventType: "EVENT_PUBLISHED", label: "New events" },
  { eventType: "EVENT_UPDATED", label: "Event updates" },
  { eventType: "EVENT_DATE_CHANGED", label: "Date changes" },
  { eventType: "EVENT_TICKETS_AVAILABLE", label: "Ticket availability" },
  { eventType: "ORGANIZER_PROFILE_UPDATED", label: "Organizer updates" },
  { eventType: "STALL_RESERVATION_EXPIRED", label: "Stall reservation expiry" },
];

function PushNotificationsPanel() {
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

  return (
    <div className="bg-card border border-border rounded-xl p-4 space-y-3">
      <div>
        <h3 className="font-semibold text-sm">Browser push notifications</h3>
        <p className="text-xs text-muted-foreground mt-1">
          Receive important ExhibitTix updates even when this tab is closed.
        </p>
      </div>

      {configLoading ? (
        <p className="text-xs text-muted-foreground">Checking push availability...</p>
      ) : !config?.enabled ? (
        <p className="text-xs text-muted-foreground">
          Push is not configured for this environment. Email and in-app notifications remain available.
        </p>
      ) : !browserSupported ? (
        <p className="text-xs text-muted-foreground">This browser does not support web push notifications.</p>
      ) : permission === "denied" ? (
        <p className="text-xs text-destructive">Browser notifications are blocked. Allow notifications in your browser settings to enable push.</p>
      ) : current ? (
        <div className="flex items-center justify-between gap-3">
          <div>
            <p className="text-sm font-medium">Push is enabled on this device</p>
            <p className="text-xs text-muted-foreground">You can disable it here without affecting other devices.</p>
          </div>
          <Button
            variant="outline"
            size="sm"
            onClick={() => disablePush.mutate(current.id)}
            disabled={disablePush.isPending}
          >
            {disablePush.isPending ? "Disabling..." : "Disable"}
          </Button>
        </div>
      ) : (
        <div className="flex items-center justify-between gap-3">
          <div>
            <p className="text-sm font-medium">Push is off on this device</p>
            <p className="text-xs text-muted-foreground">Your browser will ask for notification permission.</p>
          </div>
          <Button
            size="sm"
            onClick={() => config.publicKey && enablePush.mutate(config.publicKey)}
            disabled={enablePush.isPending || !config.publicKey}
          >
            {enablePush.isPending ? "Enabling..." : "Enable push"}
          </Button>
        </div>
      )}

      {error && <p role="alert" className="text-xs text-destructive">{error}</p>}
    </div>
  );
}

function PreferencesPanel() {
  const { data: prefs, isLoading: prefsLoading } = useNotificationPreferences();
  const { data: channelPrefs, isLoading: channelsLoading, isError: channelsError, refetch: refetchChannels } = useNotificationChannelPreferences();
  const updatePrefs = useUpdateNotificationPreferences();
  const updateChannel = useUpdateNotificationChannelPreference();

  if (prefsLoading || !prefs) return <LoadingState label="Loading notification preferences..." />;

  const channelValue = (eventType: string, channel: NotificationChannel) =>
    channelPrefs?.find((item) => item.eventType === eventType && item.channel === channel)?.enabled ?? true;

  return (
    <div className="space-y-4">
      <div className="bg-card border border-border rounded-xl p-4 space-y-3">
        <h3 className="font-semibold text-sm flex items-center gap-2">
          <Settings2 className="w-4 h-4" /> Notification Preferences
        </h3>
        {PREFERENCE_ROWS.map((row) => (
          <div key={row.key} className="flex items-center justify-between gap-4">
            <div>
              <Label htmlFor={`pref-${row.key}`}>{row.label}</Label>
              <p className="text-xs text-muted-foreground">{row.description}</p>
            </div>
            <Switch
              id={`pref-${row.key}`}
              checked={prefs[row.key]}
              onCheckedChange={(checked) => updatePrefs.mutate({ [row.key]: checked })}
              disabled={updatePrefs.isPending}
            />
          </div>
        ))}
      </div>

      <PushNotificationsPanel />

      <div className="bg-card border border-border rounded-xl p-4 space-y-4">
        <div>
          <h3 className="font-semibold text-sm">Delivery channels</h3>
          <p className="text-xs text-muted-foreground mt-1">Choose where each notification type can be delivered. Changes apply before delivery and on retries.</p>
        </div>
        {channelsLoading ? (
          <LoadingState label="Loading delivery channels..." />
        ) : channelsError ? (
          <ErrorState description="Couldn't load delivery channels." onRetry={() => refetchChannels()} />
        ) : (
          <div className="space-y-4">
            {CHANNEL_EVENT_ROWS.map((event) => (
              <div key={event.eventType} className="space-y-2">
                <p className="text-sm font-medium">{event.label}</p>
                <div className="flex flex-wrap gap-2">
                  {CHANNELS.map((channel) => {
                    const id = `channel-${event.eventType}-${channel.key}`;
                    return (
                      <div key={channel.key} className="flex min-w-[6.5rem] flex-1 items-center justify-between gap-2 rounded-lg border border-border px-2.5 py-2">
                        <Label htmlFor={id} className="text-xs">{channel.label}</Label>
                        <Switch
                          id={id}
                          checked={channelValue(event.eventType, channel.key)}
                          onCheckedChange={(enabled) => updateChannel.mutate({ eventType: event.eventType, channel: channel.key, enabled })}
                          disabled={updateChannel.isPending}
                        />
                      </div>
                    );
                  })}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

function NotificationRow({ n, onRead }: { n: Notification; onRead: (id: string) => void }) {
  const Icon = NOTIFICATION_TYPE_ICON[n.type];
  return (
    <Link
      to={n.actionUrl}
      onClick={() => !n.readAt && onRead(n.id)}
      className={`flex gap-3 p-4 rounded-xl border border-border hover:bg-muted/40 transition-colors ${!n.readAt ? "bg-primary/5" : "bg-card"}`}
    >
      <div className="w-9 h-9 rounded-full bg-primary/10 flex items-center justify-center shrink-0">
        <Icon className="w-4 h-4 text-primary" />
      </div>
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-2">
          <span className="text-xs font-medium text-primary">{NOTIFICATION_TYPE_LABEL[n.type]}</span>
          {!n.readAt && <span className="w-1.5 h-1.5 rounded-full bg-primary" aria-label="Unread" />}
        </div>
        <p className="font-medium">{n.title}</p>
        <p className="text-sm text-muted-foreground">{n.message}</p>
        <p className="text-xs text-muted-foreground mt-1">{formatRelativeTime(n.createdAt)}</p>
      </div>
    </Link>
  );
}

export default function Notifications() {
  const [filter, setFilter] = useState<NotificationFilter>("all");
  const [page, setPage] = useState(1);
  const { data, isLoading, isError, refetch } = useNotifications(filter, page, PAGE_SIZE);
  const markRead = useMarkNotificationRead();
  const markAllRead = useMarkAllNotificationsRead();

  const items = data?.items ?? [];
  const total = data?.total ?? 0;
  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));

  const handleFilterChange = (v: string) => {
    setFilter(v as NotificationFilter);
    setPage(1);
  };

  return (
    <div className="min-h-screen bg-background">
      <Header />
      <main>
      <div className="container mx-auto px-4 py-8">
        <div className="flex items-center justify-between flex-wrap gap-3 mb-6">
          <div>
            <h1 className="font-display text-2xl">Notifications</h1>
            <p className="text-muted-foreground text-sm">Updates from organizers you follow</p>
          </div>
          <Button variant="outline" size="sm" className="gap-2" onClick={() => markAllRead.mutate()} disabled={markAllRead.isPending}>
            <Check className="w-4 h-4" /> Mark all read
          </Button>
        </div>

        <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_22rem]">
          <div className="space-y-4">
            <Tabs value={filter} onValueChange={handleFilterChange}>
              <TabsList>
                <TabsTrigger value="all">All</TabsTrigger>
                <TabsTrigger value="unread">Unread</TabsTrigger>
                <TabsTrigger value="read">Read</TabsTrigger>
              </TabsList>

            <TabsContent value={filter} className="mt-4">
            {isLoading ? (
              <LoadingState label="Loading notifications..." />
            ) : isError ? (
              <ErrorState description="Couldn't load notifications." onRetry={() => refetch()} />
            ) : items.length === 0 ? (
              <EmptyState
                icon={Bell}
                title="You're all caught up."
                description={filter === "unread" ? "No unread notifications right now." : "Follow organizers to get updates about new events, ticket availability, and more."}
              />
            ) : (
              <div className="space-y-2">
                {items.map((n) => <NotificationRow key={n.id} n={n} onRead={(id) => markRead.mutate(id)} />)}
              </div>
            )}
            </TabsContent>
            </Tabs>

            {totalPages > 1 && (
              <Pagination>
                <PaginationContent>
                  <PaginationItem>
                    <PaginationPrevious href="#" onClick={(e) => { e.preventDefault(); if (page > 1) setPage(page - 1); }} aria-disabled={page <= 1} className={page <= 1 ? "pointer-events-none opacity-50" : ""} />
                  </PaginationItem>
                  <PaginationItem><span className="text-sm text-muted-foreground px-3">Page {page} of {totalPages}</span></PaginationItem>
                  <PaginationItem>
                    <PaginationNext href="#" onClick={(e) => { e.preventDefault(); if (page < totalPages) setPage(page + 1); }} aria-disabled={page >= totalPages} className={page >= totalPages ? "pointer-events-none opacity-50" : ""} />
                  </PaginationItem>
                </PaginationContent>
              </Pagination>
            )}
          </div>

          <div><PreferencesPanel /></div>
        </div>
      </div>
      </main>
      <Footer />
    </div>
  );
}
