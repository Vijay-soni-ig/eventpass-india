import type { ReactNode } from "react";
import { ChevronDown } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { WhatsAppAlerts } from "@/components/notifications/WhatsAppAlerts";
import { StackTable } from "@/components/ui/stack-table";
import { Switch } from "@/components/ui/switch";
import { LoadingState } from "@/components/ui/loading-state";
import { ErrorState } from "@/components/ui/error-state";
import {
  useNotificationChannelPreferences,
  useUpdateNotificationChannelPreference,
  type NotificationAudience,
  type NotificationCatalogItem,
  type NotificationChannel,
} from "@/hooks/useNotifications";
import { channelPreferenceGroups } from "@/lib/notificationChannelGroups";

const CHANNELS: { key: NotificationChannel; label: string }[] = [
  { key: "IN_APP", label: "App" },
  { key: "EMAIL", label: "Email" },
  { key: "PUSH", label: "Pop-up" },
  { key: "WHATSAPP", label: "WhatsApp" },
];

function Fold({ label, children }: { label: string; children: ReactNode }) {
  return (
    <Collapsible>
      <CollapsibleTrigger asChild>
        <Button variant="ghost" size="sm" className="group gap-1">
          {label} <ChevronDown className="h-4 w-4 transition-transform group-data-[state=open]:rotate-180" aria-hidden="true" />
        </Button>
      </CollapsibleTrigger>
      <CollapsibleContent className="pt-2">{children}</CollapsibleContent>
    </Collapsible>
  );
}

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

  // A column nobody here can use (WhatsApp before it is set up) is left out.
  const channels = CHANNELS.filter((channel) => data.catalog.some((item) => item.channels.includes(channel.key)));

  const table = (items: NotificationCatalogItem[]) => (
    <div className="overflow-x-auto rounded-md border">
      <StackTable className="w-full table-fixed text-sm sm:min-w-[560px]">
        <thead className="border-b bg-muted/40">
          <tr>
            <th className="px-4 py-3 text-left font-medium">Tell me about</th>
            {channels.map((channel) => (
              <th key={channel.key} className="w-24 px-4 py-3 text-center font-medium">{channel.label}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {items.map((item) => (
            <tr key={item.eventType} className="border-b last:border-0">
              <td className="px-4 py-3">
                <p className="font-medium">{item.label}</p>
                <p className="text-xs text-muted-foreground">{item.description}</p>
              </td>
              {channels.map((channel) =>
                item.channels.includes(channel.key) ? (
                  <td key={channel.key} className="px-4 py-3 text-center">
                    <div className="flex sm:justify-center">
                      <Switch
                        checked={enabled(item.eventType, channel.key)}
                        disabled={update.isPending}
                        onCheckedChange={(next) => toggle(item.eventType, channel.key, next)}
                        aria-label={`${item.label}: ${channel.label}`}
                      />
                    </div>
                  </td>
                ) : (
                  <td key={channel.key} className="px-4 py-3 text-center text-muted-foreground max-sm:!hidden" title={`Not sent by ${channel.label}`}>
                    <span aria-hidden="true">—</span>
                    <span className="sr-only">Not sent by {channel.label}</span>
                  </td>
                ),
              )}
            </tr>
          ))}
        </tbody>
      </StackTable>
    </div>
  );

  return (
    <div className="space-y-6">
      {data.whatsapp.available && <WhatsAppAlerts whatsapp={data.whatsapp} />}
      {groups.map((group) =>
        // On a portal's own settings page the other parts of the account stay folded.
        first && group.audience !== first ? (
          <Fold key={group.audience} label={group.title}>{table([...group.items, ...group.more])}</Fold>
        ) : (
          <section key={group.audience} aria-labelledby={`notification-group-${group.audience}`} className="space-y-2">
            <h3 id={`notification-group-${group.audience}`} className="text-sm font-semibold">{group.title}</h3>
            {table(group.items)}
            {group.more.length > 0 && <Fold label={`${group.more.length} more`}>{table(group.more)}</Fold>}
          </section>
        ),
      )}
    </div>
  );
}
