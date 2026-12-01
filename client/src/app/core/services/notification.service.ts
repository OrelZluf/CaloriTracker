import { Injectable, inject, signal, computed } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { firstValueFrom } from 'rxjs';
import { API_URL } from '../config/api.config';
import {
  AppNotification,
  NotificationsPayload,
  ReminderSettings
} from '../../shared/models/notification.model';

interface ApiResponse<T> {
  success: boolean;
  data: T;
  message?: string;
}

export function urlBase64ToUint8Array(base64String: string): Uint8Array {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const rawData = window.atob(base64);
  const outputArray = new Uint8Array(rawData.length);
  for (let i = 0; i < rawData.length; ++i) {
    outputArray[i] = rawData.charCodeAt(i);
  }
  return outputArray;
}

@Injectable({ providedIn: 'root' })
export class NotificationService {
  private readonly http = inject(HttpClient);
  private readonly baseUrl = `${API_URL}/notifications`;

  readonly notifications = signal<AppNotification[]>([]);
  readonly unreadCount = signal(0);
  readonly settings = signal<ReminderSettings>({
    reminder_enabled: true,
    reminder_time: '20:00',
    reminder_timezone_offset: -120,
    push_subscribed_count: 0,
    vapid_configured: false
  });
  readonly isLoading = signal(false);
  readonly isPushBusy = signal(false);
  readonly isPushSubscribed = signal(false);
  readonly pushStatusMessage = signal<string | null>(null);
  readonly pushErrorMessage = signal<string | null>(null);

  readonly latestUnread = computed(() =>
    this.notifications().find(n => !n.is_read) ?? null
  );

  readonly isPushSupported = computed(() => {
    if (typeof window === 'undefined') return false;
    return (
      'Notification' in window &&
      'serviceWorker' in navigator &&
      'PushManager' in window
    );
  });

  readonly pushPermission = signal<NotificationPermission>(
    typeof window !== 'undefined' && 'Notification' in window
      ? window.Notification.permission
      : 'default'
  );

  loadNotifications(): void {
    this.isLoading.set(true);
    this.http.get<ApiResponse<NotificationsPayload>>(this.baseUrl).subscribe({
      next: res => {
        this.isLoading.set(false);
        if (res?.success && res.data) {
          this.notifications.set(res.data.notifications || []);
          this.unreadCount.set(res.data.unread_count || 0);
          if (res.data.settings) {
            this.settings.set(res.data.settings);
            if (res.data.settings.push_subscribed_count > 0) {
              this.isPushSubscribed.set(true);
            }
          }
          this.syncBrowserSubscriptionState();
        }
      },
      error: () => {
        this.isLoading.set(false);
      }
    });
  }

  private async syncBrowserSubscriptionState(): Promise<void> {
    if (!this.isPushSupported()) return;
    try {
      this.pushPermission.set(window.Notification.permission);
      const reg = await navigator.serviceWorker.getRegistration('/sw.js') ||
        await navigator.serviceWorker.getRegistration();
      if (!reg) return;
      const sub = await reg.pushManager.getSubscription();
      this.isPushSubscribed.set(!!sub);
    } catch {
      // Ignore browser SW errors in headless/test environments
    }
  }

  markAsRead(notificationId: string): void {
    const target = this.notifications().find(n => n.id === notificationId);
    if (!target || target.is_read) return;

    // Optimistic update
    this.notifications.update(list =>
      list.map(n => (n.id === notificationId ? { ...n, is_read: true } : n))
    );
    this.unreadCount.update(c => Math.max(0, c - 1));

    this.http
      .patch<ApiResponse<AppNotification>>(
        `${this.baseUrl}/${encodeURIComponent(notificationId)}/read`,
        {}
      )
      .subscribe({ error: () => {} });
  }

  markAllAsRead(): void {
    if (this.unreadCount() === 0) return;

    this.notifications.update(list => list.map(n => ({ ...n, is_read: true })));
    this.unreadCount.set(0);

    this.http
      .post<ApiResponse<unknown>>(`${this.baseUrl}/read-all`, {})
      .subscribe({ error: () => {} });
  }

  updateReminderSettings(payload: {
    reminder_enabled: boolean;
    reminder_time: string;
    reminder_timezone_offset?: number;
  }) {
    const body = {
      ...payload,
      reminder_timezone_offset:
        payload.reminder_timezone_offset ?? new Date().getTimezoneOffset()
    };
    return this.http.put<
      ApiResponse<{
        reminder_enabled: boolean;
        reminder_time: string;
        reminder_timezone_offset: number;
      }>
    >(`${this.baseUrl}/settings`, body);
  }

  async enableWebPush(): Promise<boolean> {
    this.pushErrorMessage.set(null);
    this.pushStatusMessage.set(null);

    if (!this.isPushSupported()) {
      this.pushErrorMessage.set(
        'הדפדפן אינו תומך בהתראות Push. באייפון, יש להוסיף את האפליקציה למסך הבית (PWA) תחילה.'
      );
      return false;
    }

    this.isPushBusy.set(true);
    try {
      const keyRes = await firstValueFrom(
        this.http.get<ApiResponse<{ configured: boolean; public_key: string | null }>>(
          `${this.baseUrl}/vapid-public-key`
        )
      );

      if (!keyRes?.data?.configured || !keyRes.data.public_key) {
        this.pushErrorMessage.set(
          'התראות Push טרם הוגדרו בשרת (VAPID keys חסרים). תזכורות והתראות באפליקציה עדיין פעילות!'
        );
        return false;
      }

      const permission = await window.Notification.requestPermission();
      this.pushPermission.set(permission);

      if (permission !== 'granted') {
        this.pushErrorMessage.set('לא ניתנה הרשאה להתראות בדפדפן. ניתן לאשר בהגדרות הדפדפן.');
        return false;
      }

      const reg =
        (await navigator.serviceWorker.getRegistration('/sw.js')) ||
        (await navigator.serviceWorker.register('/sw.js'));
      await navigator.serviceWorker.ready;

      let subscription = await reg.pushManager.getSubscription();
      if (!subscription) {
        subscription = await reg.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: urlBase64ToUint8Array(keyRes.data.public_key) as BufferSource
        });
      }

      const subJson = subscription.toJSON();
      await firstValueFrom(
        this.http.post(`${this.baseUrl}/subscribe`, { subscription: subJson })
      );

      this.isPushSubscribed.set(true);
      this.pushStatusMessage.set('התראות Push הופעלו בהצלחה במכשיר זה!');
      return true;
    } catch (err: any) {
      this.pushErrorMessage.set(
        err?.error?.message || 'לא ניתן היה להפעיל התראות Push במכשיר זה.'
      );
      return false;
    } finally {
      this.isPushBusy.set(false);
    }
  }

  async disableWebPush(): Promise<void> {
    this.pushErrorMessage.set(null);
    this.pushStatusMessage.set(null);
    this.isPushBusy.set(true);
    try {
      let endpoint: string | null = null;
      if (this.isPushSupported()) {
        const reg = await navigator.serviceWorker.getRegistration('/sw.js') ||
          await navigator.serviceWorker.getRegistration();
        const sub = await reg?.pushManager.getSubscription();
        if (sub) {
          endpoint = sub.endpoint;
          await sub.unsubscribe().catch(() => {});
        }
      }

      await firstValueFrom(
        this.http.delete(`${this.baseUrl}/subscribe`, {
          body: endpoint ? { endpoint } : {}
        })
      );

      this.isPushSubscribed.set(false);
      this.pushStatusMessage.set('התראות Push הושבתו במכשיר זה.');
    } catch {
      this.pushErrorMessage.set('שגיאה בהשבתת התראות Push.');
    } finally {
      this.isPushBusy.set(false);
    }
  }
}
