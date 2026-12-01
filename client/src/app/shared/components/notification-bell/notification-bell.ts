import { Component, inject, signal, HostListener, ElementRef } from '@angular/core';
import { CommonModule } from '@angular/common';
import { Router } from '@angular/router';
import { NotificationService } from '../../../core/services/notification.service';
import { AppNotification } from '../../models/notification.model';

@Component({
  selector: 'app-notification-bell',
  standalone: true,
  imports: [CommonModule],
  templateUrl: './notification-bell.html',
  styleUrl: './notification-bell.css'
})
export class NotificationBell {
  readonly notificationService = inject(NotificationService);
  private readonly router = inject(Router);
  private readonly hostRef = inject(ElementRef);

  readonly isOpen = signal(false);

  readonly notifications = this.notificationService.notifications;
  readonly unreadCount = this.notificationService.unreadCount;
  readonly isLoading = this.notificationService.isLoading;

  toggleDropdown(event: Event): void {
    event.stopPropagation();
    const opening = !this.isOpen();
    this.isOpen.set(opening);
    if (opening) {
      this.notificationService.loadNotifications();
    }
  }

  close(): void {
    this.isOpen.set(false);
  }

  @HostListener('document:click', ['$event'])
  onDocumentClick(event: Event): void {
    if (this.isOpen() && !this.hostRef.nativeElement.contains(event.target)) {
      this.isOpen.set(false);
    }
  }

  openNotification(item: AppNotification): void {
    if (!item.is_read) {
      this.notificationService.markAsRead(item.id);
    }
    this.isOpen.set(false);
    if (item.action_url && item.action_url.startsWith('/')) {
      this.router.navigateByUrl(item.action_url);
    }
  }

  markAllRead(event: Event): void {
    event.stopPropagation();
    this.notificationService.markAllAsRead();
  }

  goToSettings(): void {
    this.isOpen.set(false);
    this.router.navigate(['/profile']);
  }

  getTypeIcon(type: AppNotification['type']): string {
    if (type === 'meal_reminder') return '🍽️';
    if (type === 'admin_direct') return '📩';
    return '📢';
  }

  formatRelative(iso: string): string {
    const ms = new Date(iso).getTime();
    if (Number.isNaN(ms)) return '';
    const diffMin = Math.floor((Date.now() - ms) / 60000);
    if (diffMin < 1) return 'עכשיו';
    if (diffMin < 60) return `לפני ${diffMin} דק׳`;
    const diffHr = Math.floor(diffMin / 60);
    if (diffHr < 24) return `לפני ${diffHr} שעות`;
    const diffDays = Math.floor(diffHr / 24);
    if (diffDays === 1) return 'אתמול';
    return `לפני ${diffDays} ימים`;
  }
}
