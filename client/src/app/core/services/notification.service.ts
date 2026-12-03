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

const PUSH_PROMPT_DISMISSED_KEY = 'ct_push_prompt_dismissed_v1';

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
    vapid_configured: false,
    vapid_public_key: null
  });
  readonly isLoading = signal(false);
  readonly isPushBusy = signal(false);
  readonly isTestingPush = signal(false);
  readonly isPushSubscribed = signal(false);
  readonly hasCheckedSubscription = signal(false);
  readonly pushStatusMessage = signal<string | null>(null);
  readonly pushErrorMessage = signal<string | null>(null);
  readonly pushPromptDismissed = signal<boolean>(this.readPromptDismissed());

  readonly latestUnread = computed(() =>
    this.notifications().find(n => !n.is_read) ?? null
  );

  readonly isIosDevice = computed(() => {
    if (typeof navigator === 'undefined') return false;
    const ua = navigator.userAgent || '';
    return /iPhone|iPad|iPod/i.test(ua);
  });

  readonly isStandalonePwa = computed(() => {
    if (typeof window === 'undefined') return false;
    const mqStandalone =
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(display-mode: standalone)').matches;
    const navStandalone = Boolean((window.navigator as any)?.standalone);
    return mqStandalone || navStandalone;
  });

  readonly isIosNeedsHomeScreen = computed(
    () => this.isIosDevice() && !this.isStandalonePwa()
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

  /**
   * Show the 1-tap Push opt-in banner on Dashboard when the server has VAPID keys configured,
   * the user hasn't subscribed on this device yet, hasn't permanently denied permission,
   * and hasn't dismissed the banner.
   */
  readonly shouldPromptPushOptIn = computed(() => {
    if (this.pushPromptDismissed()) return false;
    if (!this.settings().vapid_configured) return false;
    if (this.isPushSubscribed()) return false;
    if (this.pushPermission() === 'denied') return false;
    // Show on supported browsers OR on iOS Safari (to explain Add to Home Screen)
    return this.isPushSupported() || this.isIosNeedsHomeScreen();
  });

  private readPromptDismissed(): boolean {
    try {
      return localStorage.getItem(PUSH_PROMPT_DISMISSED_KEY) === '1';
    } catch {
      return false;
    }
  }

  dismissPushPrompt(): void {
    this.pushPromptDismissed.set(true);
    try {
      localStorage.setItem(PUSH_PROMPT_DISMISSED_KEY, '1');
    } catch {
      // Ignore storage errors
    }
  }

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
    if (!this.isPushSupported()) {
      this.hasCheckedSubscription.set(true);
      return;
    }
    try {
      this.pushPermission.set(window.Notification.permission);
      const reg =
        (await navigator.serviceWorker.getRegistration('/')) ||
        (await navigator.serviceWorker.getRegistration());
      if (reg) {
        // Trigger background SW check so older v1/v2 SW upgrades to push-enabled v3
        reg.update().catch(() => {});
        const sub = await reg.pushManager.getSubscription();
        this.isPushSubscribed.set(!!sub);
        // If browser already has a valid subscription & server has 0 stored, sync it silently
        if (sub && this.settings().push_subscribed_count === 0) {
          const subJson = sub.toJSON();
          this.http.post(`${this.baseUrl}/subscribe`, { subscription: subJson }).subscribe({
            error: () => {}
          });
        }
      } else {
        this.isPushSubscribed.set(false);
      }
    } catch {
      // Ignore browser SW errors in headless/test environments
    } finally {
      this.hasCheckedSubscription.set(true);
    }
  }

  markAsRead(notificationId: string): void {
    const target = this.notifications().find(n => n.id === notificationId);
    if (!target || target.is_read) return;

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

  /**
   * CRITICAL FOR iOS SAFARI & MOBILE CHROME:
   * `window.Notification.requestPermission()` MUST be invoked synchronously
   * before any `await` (such as an HTTP call), otherwise Safari drops the
   * user-gesture token and silently refuses to show the OS Allow dialog.
   */
  async enableWebPush(): Promise<boolean> {
    this.pushErrorMessage.set(null);
    this.pushStatusMessage.set(null);

    if (this.isIosNeedsHomeScreen()) {
      this.pushErrorMessage.set(
        'באייפון התראות Push זמינות רק לאחר הוספת האפליקציה למסך הבית: לחץ על שיתוף ⬆️ ← "הוסף למסך הבית", פתח מהאייקון ואז לחץ כאן שוב.'
      );
      return false;
    }

    if (!this.isPushSupported()) {
      this.pushErrorMessage.set(
        'הדפדפן אינו תומך בהתראות Push. נסה לפתוח ב-Chrome באנדרואיד או להוסיף למסך הבית באייפון.'
      );
      return false;
    }

    if (window.Notification.permission === 'denied') {
      this.pushPermission.set('denied');
      this.pushErrorMessage.set(
        'התראות חסומות בהגדרות הדפדפן/המכשיר. יש לאפשר התראות ל-CaloriTrack בהגדרות ואז לנסות שוב.'
      );
      return false;
    }

    this.isPushBusy.set(true);

    try {
      // 1. Trigger OS permission dialog IMMEDIATELY (synchronously inside user tap!)
      const permission =
        window.Notification.permission === 'granted'
          ? 'granted'
          : await window.Notification.requestPermission();
      this.pushPermission.set(permission);

      if (permission !== 'granted') {
        this.pushErrorMessage.set('לא ניתנה הרשאה להתראות במכשיר. יש ללחוץ "אפשר" (Allow) בחלון ההרשאה.');
        return false;
      }

      // 2. Use preloaded VAPID public key (or fetch now that permission is already granted)
      let vapidPublicKey = this.settings().vapid_public_key || null;
      if (!vapidPublicKey) {
        const keyRes = await firstValueFrom(
          this.http.get<ApiResponse<{ configured: boolean; public_key: string | null }>>(
            `${this.baseUrl}/vapid-public-key`
          )
        );
        vapidPublicKey = keyRes?.data?.configured ? keyRes.data.public_key : null;
      }

      if (!vapidPublicKey) {
        this.pushErrorMessage.set(
          'התראות Push טרם הוגדרו בשרת (VAPID keys חסרים). תזכורות באפליקציה עדיין פעילות!'
        );
        return false;
      }

      // 3. Ensure active, up-to-date Service Worker registration
      let reg = await navigator.serviceWorker.register('/sw.js', { scope: '/' });
      reg.update().catch(() => {});
      reg = await navigator.serviceWorker.ready;

      // 4. Subscribe (re-creating subscription cleanly if an old VAPID key conflicts)
      const appServerKey = urlBase64ToUint8Array(vapidPublicKey) as BufferSource;
      let subscription = await reg.pushManager.getSubscription();
      if (subscription) {
        // Re-subscribe if existing key differs or just keep valid subscription
        try {
          const existingKey = subscription.options?.applicationServerKey;
          if (existingKey) {
            const existingBytes = new Uint8Array(existingKey);
            const targetBytes = urlBase64ToUint8Array(vapidPublicKey);
            const sameKey =
              existingBytes.length === targetBytes.length &&
              existingBytes.every((b, idx) => b === targetBytes[idx]);
            if (!sameKey) {
              await subscription.unsubscribe();
              subscription = null;
            }
          }
        } catch {
          // Keep existing subscription if options check isn't supported
        }
      }

      if (!subscription) {
        subscription = await reg.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: appServerKey
        });
      }

      const subJson = subscription.toJSON();
      await firstValueFrom(
        this.http.post(`${this.baseUrl}/subscribe`, { subscription: subJson })
      );

      this.isPushSubscribed.set(true);
      this.settings.update(curr => ({
        ...curr,
        push_subscribed_count: Math.max(1, curr.push_subscribed_count)
      }));
      this.pushStatusMessage.set('✅ התראות Push הופעלו בהצלחה במכשיר זה!');
      return true;
    } catch (err: any) {
      const detail = err?.error?.message || err?.message || '';
      this.pushErrorMessage.set(
        detail
          ? `לא ניתן היה להפעיל התראות Push: ${detail}`
          : 'לא ניתן היה להפעיל התראות Push במכשיר זה.'
      );
      return false;
    } finally {
      this.isPushBusy.set(false);
    }
  }

  async sendTestPush(): Promise<void> {
    this.pushErrorMessage.set(null);
    this.pushStatusMessage.set(null);
    this.isTestingPush.set(true);
    try {
      const res = await firstValueFrom(
        this.http.post<ApiResponse<{ push_sent: number; push_failed: number }>>(
          `${this.baseUrl}/test-push`,
          {}
        )
      );
      if (res?.success) {
        this.pushStatusMessage.set(
          res.data?.push_sent > 0
            ? '📲 התראת בדיקה נשלחה לנייד שלך! היא אמורה לקפוץ תוך שניות.'
            : '⚠️ לא נמצא מנוי Push פעיל בשרת — לחץ "כבה" ואז "הפעל התראות Push" מחדש.'
        );
        this.loadNotifications();
      }
    } catch (err: any) {
      this.pushErrorMessage.set(err?.error?.message || 'שגיאה בשליחת התראת בדיקה.');
    } finally {
      this.isTestingPush.set(false);
    }
  }

  async disableWebPush(): Promise<void> {
    this.pushErrorMessage.set(null);
    this.pushStatusMessage.set(null);
    this.isPushBusy.set(true);
    try {
      let endpoint: string | null = null;
      if (this.isPushSupported()) {
        const reg =
          (await navigator.serviceWorker.getRegistration('/')) ||
          (await navigator.serviceWorker.getRegistration());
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
