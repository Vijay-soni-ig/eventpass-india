/** The server's notification type. New ones arrive before this app knows them, so it is text, not a fixed list. */
export type NotificationType = string;

export interface Notification { id: string; userId: string; type: NotificationType; title: string; message: string; entityType: string; entityId: string; actionUrl: string; organizerId: string | null; readAt: string | null; createdAt: string; }
export interface NotificationPreferences { userId: string; eventPublished: boolean; eventUpdated: boolean; eventDateChanged: boolean; ticketsAvailable: boolean; organizerProfileUpdated: boolean; }