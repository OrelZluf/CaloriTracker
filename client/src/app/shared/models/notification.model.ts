export type NotificationType = 'meal_reminder' | 'admin_broadcast' | 'admin_direct';

export type AdminNotificationAudience = 'all' | 'no_meals_today' | 'single';

export interface AppNotification {
  id: string;
  user_id: string;
  type: NotificationType;
  title: string;
  body: string;
  action_url: string;
  is_read: boolean;
  read_at?: string | null;
  created_at: string;
}

export interface ReminderSettings {
  reminder_enabled: boolean;
  reminder_time: string;
  reminder_timezone_offset: number;
  push_subscribed_count: number;
  vapid_configured: boolean;
  vapid_public_key?: string | null;
}

export interface NotificationsPayload {
  notifications: AppNotification[];
  unread_count: number;
  settings: ReminderSettings;
}

export interface AdminNotificationSendPayload {
  audience: AdminNotificationAudience;
  target_user_id?: string | null;
  title: string;
  body: string;
  action_url?: string;
}

export interface AdminNotificationSendResult {
  batch_id?: string;
  recipients_count: number;
  in_app_created: number;
  push_attempted: number;
  push_sent: number;
  push_failed: number;
  push_configured: boolean;
}

export interface AdminReminderTriggerResult {
  batch_id?: string;
  evaluated_users: number;
  reminded_users: number;
  skipped_already_logged: number;
  push_sent: number;
  push_failed: number;
  push_configured: boolean;
}

export interface AdminNotificationHistoryItem {
  batch_id: string;
  type: NotificationType;
  title: string;
  body: string;
  action_url: string;
  created_at: string;
  recipients_count: number;
  read_count: number;
}
