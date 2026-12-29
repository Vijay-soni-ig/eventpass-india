import { useQuery, useQueryClient, useMutation } from "@tanstack/react-query";
import { api, ApiError } from "@/lib/apiClient";
import { useAuth } from "@/hooks/useAuth";
import type { Notification, NotificationPreferences } from "@/types/notification";

const LIST_KEY = ["notifications"];
const UNREAD_KEY = ["notifications-unread-count"];
const PREFS_KEY = ["notification-preferences"];
const CHANNEL_PREFS_KEY = ["notification-channel-preferences"];
const PUSH_CONFIG_KEY = ["notification-push-config"];
const PUSH_SUBSCRIPTIONS_KEY = ["notification-push-subscriptions"];

export type NotificationFilter = "all" | "unread" | "read";
export type NotificationChannel = "IN_APP" | "EMAIL" | "PUSH" | "WHATSAPP";
export interface NotificationChannelPreference {
  id: string | null;
  eventType: string;
  channel: NotificationChannel;
  enabled: boolean;
  isOverride: boolean;
  createdAt: string | null;
  updatedAt: string | null;
}

export type NotificationAudience = "attendee" | "organizer" | "exhibitor" | "support";

/** A notification this person can be sent, and the channels it really goes out on. */
export interface NotificationCatalogItem {
  eventType: string;
  audience: NotificationAudience;
  label: string;
  description: string;
  channels: NotificationChannel[];
  /** One of the few most people want: shown first, the rest are folded away. */
  main: boolean;
}

export interface NotificationChannelSettings {
  preferences: NotificationChannelPreference[];
  catalog: NotificationCatalogItem[];
  whatsapp: { available: boolean; on: boolean; phoneEnding: string | null };
}

export function useNotifications(filter: NotificationFilter, page: number, limit = 20) {
  const { user } = useAuth();
  return useQuery({
    queryKey: [...LIST_KEY, filter, page, limit],
    queryFn: () =>
      api.get<{ items: Notification[]; total: number; page: number; pageSize: number }>(
        `/api/notifications?filter=${filter}&page=${page}&limit=${limit}`
      ),
    enabled: !!user,
  });
}

const UNREAD_POLL_MS = 30_000;

export function useUnreadNotificationCount() {
  const { user } = useAuth();
  return useQuery({
    queryKey: UNREAD_KEY,
    queryFn: () => api.get<{ unreadCount: number }>("/api/notifications/unread-count").then((r) => r.unreadCount),
    enabled: !!user,
    refetchInterval: UNREAD_POLL_MS,
  });
}

export function useMarkNotificationRead() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api.patch<{ notification: Notification }>(`/api/notifications/${id}/read`),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: LIST_KEY });
      queryClient.invalidateQueries({ queryKey: UNREAD_KEY });
    },
  });
}

export function useMarkAllNotificationsRead() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () => api.patch<{ unreadCount: number }>("/api/notifications/read-all"),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: LIST_KEY });
      queryClient.invalidateQueries({ queryKey: UNREAD_KEY });
    },
  });
}

export function useNotificationPreferences() {
  const { user } = useAuth();
  return useQuery({
    queryKey: PREFS_KEY,
    queryFn: () => api.get<{ preferences: NotificationPreferences }>("/api/notifications/preferences").then((r) => r.preferences),
    enabled: !!user,
  });
}

export function useUpdateNotificationPreferences() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (data: Partial<Omit<NotificationPreferences, "userId">>) =>
      api.patch<{ preferences: NotificationPreferences }>("/api/notifications/preferences", data),
    onSuccess: (data) => queryClient.setQueryData(PREFS_KEY, data.preferences),
  });
}

export function useNotificationChannelPreferences() {
  const { user } = useAuth();
  return useQuery({
    queryKey: CHANNEL_PREFS_KEY,
    queryFn: () => api.get<NotificationChannelSettings>("/api/notifications/channel-preferences"),
    enabled: !!user,
  });
}

export function useUpdateNotificationChannelPreference() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (data: { eventType: string; channel: NotificationChannel; enabled: boolean }) =>
      api.put<{ preference: NotificationChannelPreference }>("/api/notifications/channel-preferences", data),
    onSuccess: (data) => {
      queryClient.setQueryData<NotificationChannelSettings>(CHANNEL_PREFS_KEY, (current) =>
        current && {
          ...current,
          preferences: current.preferences.map((item) =>
            item.eventType === data.preference.eventType && item.channel === data.preference.channel
              ? { ...item, ...data.preference, isOverride: true }
              : item,
          ),
        },
      );
    },
  });
}

/** Turns WhatsApp alerts on for a number, or off (no number). */
export function useWhatsAppAlerts() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ phoneE164, consentText }: { phoneE164?: string; consentText?: string }) =>
      phoneE164
        ? api.post<unknown>("/api/whatsapp/consent/opt-in", { phoneE164, consentText, source: "notification_settings" })
        : api.post<unknown>("/api/whatsapp/consent/opt-out", {}),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: CHANNEL_PREFS_KEY }),
  });
}

export interface PushNotificationConfig {
  enabled: boolean;
  publicKey?: string;
}

export interface PushSubscriptionSummary {
  id: string;
  endpoint: string;
  userAgent: string | null;
  createdAt: string;
  updatedAt: string;
  lastUsedAt: string | null;
}

function base64UrlToUint8Array(value: string): Uint8Array {
  const padding = "=".repeat((4 - (value.length % 4)) % 4);
  const base64 = (value + padding).replace(/-/g, "+").replace(/_/g, "/");
  const raw = window.atob(base64);
  return Uint8Array.from(raw, (char) => char.charCodeAt(0));
}

export function usePushNotificationConfig() {
  const { user } = useAuth();
  return useQuery({
    queryKey: PUSH_CONFIG_KEY,
    // The server answers 503 when push is not set up for this environment. That is an answer, not a failure to retry.
    queryFn: () =>
      api.get<PushNotificationConfig>("/api/notifications/push").catch((error: unknown) => {
        if (error instanceof ApiError && error.status === 503) return { enabled: false } as PushNotificationConfig;
        throw error;
      }),
    enabled: !!user,
    staleTime: 5 * 60_000,
    retry: false,
  });
}

export function usePushSubscriptions() {
  const { user } = useAuth();
  return useQuery({
    queryKey: PUSH_SUBSCRIPTIONS_KEY,
    queryFn: () => api.get<{ enabled: boolean; subscriptions: PushSubscriptionSummary[] }>("/api/notifications/push/subscriptions"),
    enabled: !!user,
  });
}

export function useCurrentBrowserPushEndpoint() {
  const { data: config } = usePushNotificationConfig();
  const { user } = useAuth();
  return useQuery({
    queryKey: ["notification-push-current-browser"],
    queryFn: async () => {
      if (!config?.enabled || !("serviceWorker" in navigator)) return null;
      const registration = await navigator.serviceWorker.getRegistration("/service-worker.js");
      const subscription = await registration?.pushManager.getSubscription();
      return subscription?.endpoint ?? null;
    },
    enabled: !!user && !!config?.enabled,
    staleTime: 30_000,
  });
}

export function useEnablePushNotifications() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (publicKey: string) => {
      if (!("Notification" in window) || !("serviceWorker" in navigator) || !("PushManager" in window)) {
        throw new Error("This browser does not support push notifications");
      }
      const permission = Notification.permission === "default"
        ? await Notification.requestPermission()
        : Notification.permission;
      if (permission !== "granted") throw new Error("Browser notification permission was not granted");

      const registration = await navigator.serviceWorker.register("/service-worker.js");
      const existing = await registration.pushManager.getSubscription();
      const subscription = existing ?? await registration.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: base64UrlToUint8Array(publicKey),
      });
      const json = subscription.toJSON();
      if (!json.endpoint || !json.keys?.p256dh || !json.keys?.auth) {
        throw new Error("Browser returned an incomplete push subscription");
      }
      return api.post<{ subscription: PushSubscriptionSummary }>("/api/notifications/push/subscriptions", {
        endpoint: json.endpoint,
        keys: { p256dh: json.keys.p256dh, auth: json.keys.auth },
      });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: PUSH_SUBSCRIPTIONS_KEY });
      queryClient.invalidateQueries({ queryKey: ["notification-push-current-browser"] });
    },
  });
}

export function useDisablePushNotifications() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (subscriptionId: string) => {
      if ("serviceWorker" in navigator) {
        const registration = await navigator.serviceWorker.getRegistration("/service-worker.js");
        const subscription = await registration?.pushManager.getSubscription();
        if (subscription) await subscription.unsubscribe();
      }
      await api.delete<void>(`/api/notifications/push/subscriptions/${encodeURIComponent(subscriptionId)}`);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: PUSH_SUBSCRIPTIONS_KEY });
      queryClient.invalidateQueries({ queryKey: ["notification-push-current-browser"] });
    },
  });
}
