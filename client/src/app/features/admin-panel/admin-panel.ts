import { Component, OnDestroy, OnInit, computed, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { AdminService } from '../../core/services/admin.service';
import {
  AI_REQUEST_TYPE_META,
  AI_REQUEST_TYPE_ORDER,
  AdminOverview,
  AdminSortOption,
  AdminUserDetailData,
  AdminUserSummary,
  AiRequestType,
  PaginationMeta
} from '../../shared/models/admin.model';
import { MEAL_TYPE_LABELS, Meal, MealType } from '../../shared/models/meal.model';
import {
  AdminNotificationAudience,
  AdminNotificationHistoryItem
} from '../../shared/models/notification.model';

type AdminTab = 'users' | 'notifications';

@Component({
  selector: 'app-admin-panel',
  standalone: true,
  imports: [CommonModule, FormsModule],
  templateUrl: './admin-panel.html',
  styleUrl: './admin-panel.css'
})
export class AdminPanel implements OnInit, OnDestroy {
  private readonly adminService = inject(AdminService);
  private searchDebounceTimer: ReturnType<typeof setTimeout> | null = null;

  readonly activeTab = signal<AdminTab>('users');

  // Users directory state
  readonly overview = signal<AdminOverview | null>(null);
  readonly users = signal<AdminUserSummary[]>([]);
  readonly pagination = signal<PaginationMeta>({
    page: 1,
    limit: 50,
    total: 0,
    total_pages: 1
  });
  readonly isLoadingList = signal(false);
  readonly listError = signal<string | null>(null);

  // Filters & sorting
  readonly searchQuery = signal('');
  readonly sortBy = signal<AdminSortOption>('last_login');
  readonly currentPage = signal(1);

  // Selected user detail state
  readonly selectedUserId = signal<string | null>(null);
  readonly userDetail = signal<AdminUserDetailData | null>(null);
  readonly isLoadingDetail = signal(false);
  readonly detailError = signal<string | null>(null);

  // User meals filter & expansion inside detail view
  readonly mealsDateFilter = signal('');
  readonly isLoadingMoreMeals = signal(false);
  readonly expandedMealIds = signal<Set<string>>(new Set());
  readonly showRecentAiLogs = signal(false);

  // Admin Notifications & Meal Reminders state
  readonly notifAudience = signal<AdminNotificationAudience>('all');
  readonly notifTargetUserId = signal<string>('');
  readonly notifTargetUserName = signal<string>('');
  readonly notifTitle = signal('');
  readonly notifBody = signal('');
  readonly notifActionUrl = signal('/add-meal');
  readonly isSendingNotif = signal(false);
  readonly isTriggeringReminders = signal(false);
  readonly notifFeedback = signal<string | null>(null);
  readonly notifError = signal<string | null>(null);
  readonly notifHistory = signal<AdminNotificationHistoryItem[]>([]);
  readonly isLoadingNotifHistory = signal(false);
  readonly serverPushConfigured = signal<boolean | null>(null);

  readonly notifActionOptions = [
    { value: '/add-meal', label: '🍽️ הוספת ארוחה (/add-meal)' },
    { value: '/dashboard', label: '🏠 דשבורד (/dashboard)' },
    { value: '/history', label: '📋 היסטוריה (/history)' },
    { value: '/profile', label: '👤 פרופיל (/profile)' }
  ];

  readonly notifPresets = [
    {
      label: '🍽️ תזכורת תיעוד ארוחות',
      title: '🍽️ אל תשכח לתעד את הארוחות שלך היום!',
      body: 'שמירה על יומן מעודכן עוזרת להגיע ליעד שלך. קח 10 שניות להוסיף את הארוחה האחרונה!',
      action_url: '/add-meal'
    },
    {
      label: '🔥 שמירה על רצף',
      title: '🔥 אל תשבור את הרצף שלך!',
      body: 'הוסף ארוחה אחת היום ב-CaloriTrack כדי לשמור על הרצף היומי שלך פעיל.',
      action_url: '/add-meal'
    },
    {
      label: '✨ עדכון חדש באפליקציה',
      title: '✨ שדרוג חדש ב-CaloriTrack!',
      body: 'הוספנו שיפורים חדשים באפליקציה. היכנס לדשבורד וגלה מה חדש!',
      action_url: '/dashboard'
    }
  ];

  // Constants for templates
  readonly aiTypeOrder = AI_REQUEST_TYPE_ORDER;
  readonly aiTypeMeta = AI_REQUEST_TYPE_META;
  readonly mealTypeLabels = MEAL_TYPE_LABELS;

  readonly sortOptions: { value: AdminSortOption; label: string }[] = [
    { value: 'last_login', label: 'התחברות אחרונה' },
    { value: 'ai_requests', label: 'בקשות AI' },
    { value: 'streak', label: 'רצף ימים (Streak)' },
    { value: 'meals_count', label: 'מספר ארוחות' },
    { value: 'created_at', label: 'תאריך הרשמה' },
    { value: 'name', label: 'שם (א-ת)' }
  ];

  readonly aiBreakdownRows = computed(() => {
    const detail = this.userDetail();
    if (!detail) return [];
    const byType = detail.ai_usage.by_type;
    const maxVal = Math.max(
      1,
      ...AI_REQUEST_TYPE_ORDER.map(type => byType[type] || 0)
    );
    return AI_REQUEST_TYPE_ORDER.map(type => {
      const count = byType[type] || 0;
      const meta = AI_REQUEST_TYPE_META[type];
      return {
        type,
        label: meta.label,
        icon: meta.icon,
        color: meta.color,
        count,
        percent: count > 0 ? Math.max(8, Math.round((count / maxVal) * 100)) : 0
      };
    });
  });

  ngOnInit(): void {
    this.loadUsers();
  }

  ngOnDestroy(): void {
    if (this.searchDebounceTimer) {
      clearTimeout(this.searchDebounceTimer);
    }
  }

  loadUsers(page = this.currentPage()): void {
    this.isLoadingList.set(true);
    this.listError.set(null);

    this.adminService
      .getUsers({
        search: this.searchQuery(),
        sort: this.sortBy(),
        page,
        limit: 50
      })
      .subscribe({
        next: res => {
          this.isLoadingList.set(false);
          if (res?.success && res.data) {
            this.overview.set(res.data.overview);
            this.users.set(res.data.users);
            this.pagination.set(res.data.pagination);
            this.currentPage.set(res.data.pagination.page);
          } else {
            this.listError.set(res?.message || 'שגיאה בטעינת המשתמשים.');
          }
        },
        error: err => {
          this.isLoadingList.set(false);
          this.listError.set(
            err?.error?.message || 'לא ניתן לטעון את רשימת המשתמשים. ודא שהשרת פועל.'
          );
        }
      });
  }

  onSearchChange(value: string): void {
    this.searchQuery.set(value);
    if (this.searchDebounceTimer) {
      clearTimeout(this.searchDebounceTimer);
    }
    this.searchDebounceTimer = setTimeout(() => {
      this.currentPage.set(1);
      this.loadUsers(1);
    }, 250);
  }

  clearSearch(): void {
    this.searchQuery.set('');
    this.currentPage.set(1);
    this.loadUsers(1);
  }

  onSortChange(sort: AdminSortOption): void {
    this.sortBy.set(sort);
    this.currentPage.set(1);
    this.loadUsers(1);
  }

  goToPage(page: number): void {
    const totalPages = this.pagination().total_pages;
    if (page < 1 || page > totalPages || page === this.currentPage()) return;
    this.currentPage.set(page);
    this.loadUsers(page);
  }

  selectUser(user: AdminUserSummary): void {
    this.selectedUserId.set(user.id);
    this.mealsDateFilter.set('');
    this.expandedMealIds.set(new Set());
    this.showRecentAiLogs.set(false);
    this.loadUserDetail(user.id);
  }

  backToList(): void {
    this.selectedUserId.set(null);
    this.userDetail.set(null);
    this.detailError.set(null);
    this.mealsDateFilter.set('');
    this.expandedMealIds.set(new Set());
  }

  loadUserDetail(userId: string, date = this.mealsDateFilter()): void {
    this.isLoadingDetail.set(true);
    this.detailError.set(null);

    this.adminService
      .getUserDetail(userId, {
        mealsPage: 1,
        mealsLimit: 20,
        date: date || undefined
      })
      .subscribe({
        next: res => {
          this.isLoadingDetail.set(false);
          if (res?.success && res.data) {
            this.userDetail.set(res.data);
          } else {
            this.detailError.set(res?.message || 'לא ניתן לטעון את פרטי המשתמש.');
          }
        },
        error: err => {
          this.isLoadingDetail.set(false);
          this.detailError.set(err?.error?.message || 'שגיאה בטעינת פרטי המשתמש.');
        }
      });
  }

  onMealsDateFilterChange(dateStr: string): void {
    this.mealsDateFilter.set(dateStr);
    const uid = this.selectedUserId();
    if (uid) {
      this.reloadUserMeals(uid, 1, dateStr, false);
    }
  }

  clearMealsDateFilter(): void {
    this.mealsDateFilter.set('');
    const uid = this.selectedUserId();
    if (uid) {
      this.reloadUserMeals(uid, 1, '', false);
    }
  }

  loadMoreMeals(): void {
    const detail = this.userDetail();
    const uid = this.selectedUserId();
    if (!detail || !uid || this.isLoadingMoreMeals()) return;

    const nextPage = detail.meals_pagination.page + 1;
    if (nextPage > detail.meals_pagination.total_pages) return;

    this.reloadUserMeals(uid, nextPage, this.mealsDateFilter(), true);
  }

  private reloadUserMeals(
    userId: string,
    page: number,
    date: string,
    append: boolean
  ): void {
    this.isLoadingMoreMeals.set(true);
    this.adminService
      .getUserMeals(userId, {
        page,
        limit: 20,
        date: date || undefined
      })
      .subscribe({
        next: res => {
          this.isLoadingMoreMeals.set(false);
          if (res?.success && res.data) {
            this.userDetail.update(current => {
              if (!current) return current;
              return {
                ...current,
                meals: append ? [...current.meals, ...res.data.meals] : res.data.meals,
                meals_pagination: res.data.pagination
              };
            });
          }
        },
        error: () => {
          this.isLoadingMoreMeals.set(false);
        }
      });
  }

  toggleMealIngredients(meal: Meal): void {
    const id = String(meal.id ?? '');
    if (!id) return;
    this.expandedMealIds.update(set => {
      const next = new Set(set);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  isMealExpanded(meal: Meal): boolean {
    const id = String(meal.id ?? '');
    return !!id && this.expandedMealIds().has(id);
  }

  getMealTypeLabel(type: string): string {
    return this.mealTypeLabels[type as MealType] || type;
  }

  getInputMethodLabel(method?: string): string {
    switch (method) {
      case 'image':
        return '📷 תמונה';
      case 'text':
        return '✍️ טקסט';
      case 'label':
        return '🏷️ תווית';
      case 'barcode':
        return '📊 ברקוד';
      case 'manual':
        return '✏️ ידני';
      default:
        return method || 'אחר';
    }
  }

  getAiTypeLabel(type: AiRequestType): string {
    const meta = this.aiTypeMeta[type];
    return meta ? `${meta.icon} ${meta.label}` : type;
  }

  getAiStatusLabel(status: 'success' | 'fallback' | 'error'): string {
    if (status === 'success') return 'הצלחה';
    if (status === 'fallback') return 'גיבוי מקומי';
    return 'שגיאה';
  }

  formatDateTime(iso?: string | null): string {
    if (!iso) return 'לא תועד';
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return 'לא תועד';
    return d.toLocaleString('he-IL', {
      day: '2-digit',
      month: '2-digit',
      year: '2-digit',
      hour: '2-digit',
      minute: '2-digit'
    });
  }

  formatDateOnly(iso?: string | null): string {
    if (!iso) return '-';
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return '-';
    return d.toLocaleDateString('he-IL', {
      day: '2-digit',
      month: '2-digit',
      year: 'numeric'
    });
  }

  switchTab(tab: AdminTab): void {
    this.activeTab.set(tab);
    this.selectedUserId.set(null);
    this.userDetail.set(null);
    if (tab === 'notifications') {
      this.loadNotificationHistory();
    }
  }

  openDirectNotificationForUser(userId: string, userName: string): void {
    this.selectedUserId.set(null);
    this.userDetail.set(null);
    this.activeTab.set('notifications');
    this.notifAudience.set('single');
    this.notifTargetUserId.set(userId);
    this.notifTargetUserName.set(userName);
    this.notifFeedback.set(null);
    this.notifError.set(null);
    this.loadNotificationHistory();
  }

  applyNotifPreset(preset: { title: string; body: string; action_url: string }): void {
    this.notifTitle.set(preset.title);
    this.notifBody.set(preset.body);
    this.notifActionUrl.set(preset.action_url);
  }

  loadNotificationHistory(): void {
    this.isLoadingNotifHistory.set(true);
    this.adminService.getNotificationHistory(20).subscribe({
      next: res => {
        this.isLoadingNotifHistory.set(false);
        if (res?.success && res.data) {
          this.notifHistory.set(res.data.history || []);
          this.serverPushConfigured.set(res.data.push_configured);
        }
      },
      error: () => {
        this.isLoadingNotifHistory.set(false);
      }
    });
  }

  sendAdminNotification(): void {
    const title = this.notifTitle().trim();
    const body = this.notifBody().trim();
    const audience = this.notifAudience();
    const targetUserId = audience === 'single' ? this.notifTargetUserId() : null;

    if (!title || !body) {
      this.notifError.set('יש למלא כותרת ותוכן להתראה.');
      return;
    }
    if (audience === 'single' && !targetUserId) {
      this.notifError.set('יש לבחור משתמש יעד.');
      return;
    }

    this.isSendingNotif.set(true);
    this.notifError.set(null);
    this.notifFeedback.set(null);

    this.adminService
      .sendNotification({
        audience,
        target_user_id: targetUserId,
        title,
        body,
        action_url: this.notifActionUrl()
      })
      .subscribe({
        next: res => {
          this.isSendingNotif.set(false);
          if (res?.success && res.data) {
            const d = res.data;
            const pushSummary = d.push_configured
              ? ` • ${d.push_sent}/${d.push_attempted} התראות Push`
              : ' (Push טרם מוגדר בשרת — נשלחו התראות בתוך האפליקציה)';
            this.notifFeedback.set(
              `✅ נשלח ל-${d.recipients_count} משתמשים${pushSummary}`
            );
            this.notifTitle.set('');
            this.notifBody.set('');
            this.loadNotificationHistory();
          } else {
            this.notifError.set(res?.message || 'שגיאה בשליחת ההתראה.');
          }
        },
        error: err => {
          this.isSendingNotif.set(false);
          this.notifError.set(err?.error?.message || 'שגיאה בשליחת ההתראה.');
        }
      });
  }

  triggerSmartReminders(): void {
    this.isTriggeringReminders.set(true);
    this.notifError.set(null);
    this.notifFeedback.set(null);

    this.adminService.triggerMealReminders(true).subscribe({
      next: res => {
        this.isTriggeringReminders.set(false);
        if (res?.success && res.data) {
          const d = res.data;
          this.notifFeedback.set(
            `✅ נשלחו ${d.reminded_users} תזכורות ארוחה חכמות (דולגו ${d.skipped_already_logged} משתמשים שכבר תיעדו היום • ${d.push_sent} Push)`
          );
          this.loadNotificationHistory();
        } else {
          this.notifError.set(res?.message || 'שגיאה בהפעלת התזכורות.');
        }
      },
      error: err => {
        this.isTriggeringReminders.set(false);
        this.notifError.set(err?.error?.message || 'שגיאה בהפעלת התזכורות.');
      }
    });
  }

  getNotifHistoryTypeLabel(type: string): string {
    if (type === 'meal_reminder') return '🍽️ תזכורת ארוחה';
    if (type === 'admin_direct') return '📩 אישית למשתמש';
    return '📢 שידור לכלל המשתמשים';
  }

  formatRelativeTime(iso?: string | null): string {
    if (!iso) return 'לא תועד';
    const d = new Date(iso);
    const ms = d.getTime();
    if (Number.isNaN(ms)) return 'לא תועד';

    const diffSec = Math.floor((Date.now() - ms) / 1000);
    if (diffSec < 60) return 'ממש עכשיו';
    const diffMin = Math.floor(diffSec / 60);
    if (diffMin < 60) return `לפני ${diffMin} דק׳`;
    const diffHours = Math.floor(diffMin / 60);
    if (diffHours < 24) return `לפני ${diffHours} שעות`;
    const diffDays = Math.floor(diffHours / 24);
    if (diffDays === 1) return 'אתמול';
    if (diffDays < 30) return `לפני ${diffDays} ימים`;
    return this.formatDateOnly(iso);
  }
}
