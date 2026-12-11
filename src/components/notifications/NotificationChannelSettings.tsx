import { toast } from "sonner";
import { StackTable } from "@/components/ui/stack-table";
import { Switch } from "@/components/ui/switch";
import { LoadingState } from "@/components/ui/loading-state";
import { ErrorState } from "@/components/ui/error-state";
import {
  useNotificationChannelPreferences,
  useUpdateNotificationChannelPreference,
  type NotificationAudience,
  type NotificationChannel,
} from "@/hooks/useNotifications";
import { channelPreferenceGroups } from "@/lib/notificationChannelGroups";

const CHANNELS: { key: NotificationChannel; label: string }[] = [
  { key: "IN_APP", label: "In-app" },
  { key: "EMAIL", label: "Email" },
  { key: "PUSH", label: "Push" },
  { key: "WHATSAPP", label: "WhatsApp" },
];

/**
 * One switch per notification and channel it can really be sent on, for the
 * notifications that can reach this person. The server says which those are,
 * so a switch is never shown for something that is not sent.
 */
export function NotificationChannelSettings({ first }: { first?: NotificationAudience }) {
  const { data, isLoading, isError, refetch } = useNotificationChannelPreferences();
  const update = useUpdateNotificationChannelPreference();

  if (isLoading) return <LoadingState label="Loading notification preferences..." />;
  if (isError || !data) return <ErrorState description="Couldn't load notification preferences." onRetry={() => refetch()} />;

  const enabled = (eventType: string, channel: NotificationChannel) =>
    data.preferences.find((item) => item.eventType === eventType && item.channel === channel)?.enabled ?? true;
  const groups = channelPreferenceGroups(data.catalog, first);

  const toggle = (eventType: string, channel: NotificationChannel, next: boolean) =>
    update.mutate({ eventType, channel, enabled: next }, { onError: (error) => toast.error(error instanceof Error && error.message ? error.message : "Could not update notification preference") });

  return (
    <div className="space-y-6">
      {groups.map((group) => (
        <section key={group.audience} aria-labelledby={`notification-group-${group.audience}`} className="space-y-2">
          <h3 id={`notification-group-${group.audience}`} className="text-sm font-semibold">{group.title}</h3>
          <div className="overflow-x-auto rounded-md border">
            <StackTable className="w-full table-fixed text-sm sm:min-w-[640px]">
              <thead className="border-b bg-muted/40">
                <tr>
                  <th className="px-4 py-3 text-left font-medium">Notification</th>
                  {CHANNELS.map((channel) => (
                    <th key={channel.key} className="w-24 px-4 py-3 text-center font-medium">{channel.label}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {group.items.map((item) => (
                  <tr key={item.eventType} className="border-b last:border-0">
                    <td className="px-4 py-3">
                      <p className="font-medium">{item.label}</p>
                      <p className="text-xs text-muted-foreground">{item.description}</p>
                    </td>
                    {CHANNELS.map((channel) => (
                      <td key={channel.key} className="px-4 py-3 text-center">
                        {item.channels.includes(channel.key) ? (
                          <div className="flex justify-center">
                            <Switch
                              checked={enabled(item.eventType, channel.key)}
                              disabled={update.isPending}
                              onCheckedChange={(next) => toggle(item.eventType, channel.key, next)}
                              aria-label={`${item.label}: ${channel.label}`}
                            />
                          </div>
                        ) : (
                          <span className="text-muted-foreground" title={`Not sent by ${channel.label}`}>
                            <span aria-hidden="true">—</span>
                            <span className="sr-only">Not sent by {channel.label}</span>
                          </span>
                        )}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </StackTable>
          </div>
        </section>
      ))}
    </div>
  );
}
