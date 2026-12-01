import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { provideRouter, Router } from '@angular/router';
import { NotificationService } from '../../../core/services/notification.service';
import { NotificationBell } from './notification-bell';
import { AdminPanel } from '../../../features/admin-panel/admin-panel';

describe('Meal Reminders & Admin Notifications (Client)', () => {
  let httpMock: HttpTestingController;

  beforeEach(() => {
    localStorage.clear();
  });

  afterEach(() => {
    localStorage.clear();
  });

  it('loads notifications, updates unread count, and marks notifications read from NotificationBell', async () => {
    await TestBed.configureTestingModule({
      imports: [NotificationBell],
      providers: [provideHttpClient(), provideHttpClientTesting(), provideRouter([])]
    }).compileComponents();

    httpMock = TestBed.inject(HttpTestingController);
    const service = TestBed.inject(NotificationService);
    const router = TestBed.inject(Router);
    let navigatedUrl: string | null = null;
    router.navigateByUrl = (url: any) => {
      navigatedUrl = String(url);
      return Promise.resolve(true);
    };

    const fixture = TestBed.createComponent(NotificationBell);
    fixture.detectChanges();

    service.loadNotifications();
    const getReq = httpMock.expectOne(req => req.url.endsWith('/notifications') && req.method === 'GET');
    getReq.flush({
      success: true,
      data: {
        notifications: [
          {
            id: 'n1',
            user_id: 'u1',
            type: 'meal_reminder',
            title: '🍽️ תזכורת ארוחה',
            body: 'אל תשכח לתעד את הארוחות של היום!',
            action_url: '/add-meal',
            is_read: false,
            created_at: new Date().toISOString()
          }
        ],
        unread_count: 1,
        settings: {
          reminder_enabled: true,
          reminder_time: '20:00',
          reminder_timezone_offset: -120,
          push_subscribed_count: 0,
          vapid_configured: false
        }
      }
    });

    fixture.detectChanges();
    expect(service.unreadCount()).toBe(1);
    expect(fixture.nativeElement.querySelector('#notification-unread-badge')?.textContent?.trim()).toBe('1');

    // Clicking notification marks it read and navigates to /add-meal
    fixture.componentInstance.openNotification(service.notifications()[0]);
    const patchReq = httpMock.expectOne(req => req.url.endsWith('/notifications/n1/read') && req.method === 'PATCH');
    patchReq.flush({ success: true, data: { id: 'n1', is_read: true } });

    expect(service.unreadCount()).toBe(0);
    expect(navigatedUrl).toBe('/add-meal');
    httpMock.verify();
  });

  it('allows admin to send broadcast notifications and trigger smart daily meal reminders from AdminPanel', async () => {
    localStorage.setItem('ct_token', 'fake-admin-token');
    localStorage.setItem(
      'ct_user',
      JSON.stringify({
        id: 'admin-1',
        email: 'orelz16@gmail.com',
        name: 'Orel Zluf',
        avatar_url: null,
        daily_calorie_goal: 2000,
        created_at: '2026-01-01T00:00:00.000Z'
      })
    );

    await TestBed.configureTestingModule({
      imports: [AdminPanel],
      providers: [provideHttpClient(), provideHttpClientTesting(), provideRouter([])]
    }).compileComponents();

    httpMock = TestBed.inject(HttpTestingController);
    const fixture = TestBed.createComponent(AdminPanel);
    const component = fixture.componentInstance;
    fixture.detectChanges();

    // Flush initial users request
    const usersReq = httpMock.expectOne(req => req.url.includes('/admin/users') && req.method === 'GET');
    usersReq.flush({
      success: true,
      data: {
        overview: { total_users: 5, active_last_7_days: 4, total_meals: 40, total_ai_requests: 20, ai_requests_last_30_days: 15 },
        users: [],
        pagination: { page: 1, limit: 50, total: 0, total_pages: 1 }
      }
    });

    // Switch to notifications tab
    component.switchTab('notifications');
    const histReq = httpMock.expectOne(req => req.url.includes('/admin/notifications/history'));
    histReq.flush({ success: true, data: { history: [], push_configured: false } });

    // Apply preset and send broadcast to all users
    component.applyNotifPreset(component.notifPresets[0]);
    component.sendAdminNotification();

    const sendReq = httpMock.expectOne(req => req.url.endsWith('/admin/notifications/send') && req.method === 'POST');
    expect(sendReq.request.body.audience).toBe('all');
    expect(sendReq.request.body.action_url).toBe('/add-meal');
    sendReq.flush({
      success: true,
      data: {
        batch_id: 'b-1',
        recipients_count: 5,
        in_app_created: 5,
        push_attempted: 0,
        push_sent: 0,
        push_failed: 0,
        push_configured: false
      }
    });

    // Reload history after send
    const histReq2 = httpMock.expectOne(req => req.url.includes('/admin/notifications/history'));
    histReq2.flush({ success: true, data: { history: [], push_configured: false } });

    expect(component.notifFeedback()).toContain('5 משתמשים');

    // Trigger smart daily meal reminders
    component.triggerSmartReminders();
    const triggerReq = httpMock.expectOne(
      req => req.url.endsWith('/admin/notifications/trigger-reminders') && req.method === 'POST'
    );
    triggerReq.flush({
      success: true,
      data: {
        evaluated_users: 5,
        reminded_users: 3,
        skipped_already_logged: 2,
        push_sent: 1,
        push_failed: 0,
        push_configured: true
      }
    });

    const histReq3 = httpMock.expectOne(req => req.url.includes('/admin/notifications/history'));
    histReq3.flush({ success: true, data: { history: [], push_configured: true } });

    expect(component.notifFeedback()).toContain('3 תזכורות');
    httpMock.verify();
  });
});
