import { Injectable, inject } from '@angular/core';
import { HttpClient, HttpParams } from '@angular/common/http';
import { Observable } from 'rxjs';
import { API_URL } from '../config/api.config';
import {
  AdminSortOption,
  AdminUserDetailData,
  AdminUserMealsData,
  AdminUsersData
} from '../../shared/models/admin.model';
import {
  AdminNotificationHistoryItem,
  AdminNotificationSendPayload,
  AdminNotificationSendResult,
  AdminReminderTriggerResult
} from '../../shared/models/notification.model';

interface ApiResponse<T> {
  success: boolean;
  data: T;
  message?: string;
}

@Injectable({ providedIn: 'root' })
export class AdminService {
  private readonly http = inject(HttpClient);
  private readonly baseUrl = `${API_URL}/admin`;

  getUsers(options?: {
    search?: string;
    sort?: AdminSortOption;
    page?: number;
    limit?: number;
  }): Observable<ApiResponse<AdminUsersData>> {
    let params = new HttpParams();
    if (options?.search?.trim()) {
      params = params.set('search', options.search.trim());
    }
    if (options?.sort) {
      params = params.set('sort', options.sort);
    }
    if (options?.page) {
      params = params.set('page', String(options.page));
    }
    if (options?.limit) {
      params = params.set('limit', String(options.limit));
    }
    return this.http.get<ApiResponse<AdminUsersData>>(`${this.baseUrl}/users`, { params });
  }

  getUserDetail(
    userId: string,
    options?: { mealsPage?: number; mealsLimit?: number; date?: string }
  ): Observable<ApiResponse<AdminUserDetailData>> {
    let params = new HttpParams();
    if (options?.mealsPage) {
      params = params.set('mealsPage', String(options.mealsPage));
    }
    if (options?.mealsLimit) {
      params = params.set('mealsLimit', String(options.mealsLimit));
    }
    if (options?.date) {
      params = params.set('date', options.date);
    }
    return this.http.get<ApiResponse<AdminUserDetailData>>(
      `${this.baseUrl}/users/${encodeURIComponent(userId)}`,
      { params }
    );
  }

  getUserMeals(
    userId: string,
    options?: { page?: number; limit?: number; date?: string }
  ): Observable<ApiResponse<AdminUserMealsData>> {
    let params = new HttpParams();
    if (options?.page) {
      params = params.set('page', String(options.page));
    }
    if (options?.limit) {
      params = params.set('limit', String(options.limit));
    }
    if (options?.date) {
      params = params.set('date', options.date);
    }
    return this.http.get<ApiResponse<AdminUserMealsData>>(
      `${this.baseUrl}/users/${encodeURIComponent(userId)}/meals`,
      { params }
    );
  }

  sendNotification(
    payload: AdminNotificationSendPayload
  ): Observable<ApiResponse<AdminNotificationSendResult>> {
    return this.http.post<ApiResponse<AdminNotificationSendResult>>(
      `${this.baseUrl}/notifications/send`,
      payload
    );
  }

  triggerMealReminders(
    force = true
  ): Observable<ApiResponse<AdminReminderTriggerResult>> {
    return this.http.post<ApiResponse<AdminReminderTriggerResult>>(
      `${this.baseUrl}/notifications/trigger-reminders`,
      { force }
    );
  }

  getNotificationHistory(
    limit = 15
  ): Observable<
    ApiResponse<{ history: AdminNotificationHistoryItem[]; push_configured: boolean }>
  > {
    const params = new HttpParams().set('limit', String(limit));
    return this.http.get<
      ApiResponse<{ history: AdminNotificationHistoryItem[]; push_configured: boolean }>
    >(`${this.baseUrl}/notifications/history`, { params });
  }
}
