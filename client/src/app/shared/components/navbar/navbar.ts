import { Component, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { Router, RouterLink, RouterLinkActive } from '@angular/router';
import { AuthService } from '../../../core/services/auth.service';
import { ThemeService } from '../../../core/services/theme.service';
import { ActionSheet, ActionSheetOption } from '../action-sheet/action-sheet';
import { ProUpgradeModal } from '../pro-upgrade-modal/pro-upgrade-modal';
import { NotificationBell } from '../notification-bell/notification-bell';
import { ViewDateService } from '../../../core/services/view-date.service';

@Component({
  selector: 'app-navbar',
  standalone: true,
  imports: [CommonModule, RouterLink, RouterLinkActive, ActionSheet, ProUpgradeModal, NotificationBell],
  templateUrl: './navbar.html',
  styleUrl: './navbar.css',
})
export class Navbar {
  readonly authService = inject(AuthService);
  readonly themeService = inject(ThemeService);
  readonly router = inject(Router);
  private readonly viewDate = inject(ViewDateService);
  readonly user = this.authService.user;

  readonly isActionSheetOpen = signal(false);
  readonly isProModalOpen = signal(false);
  
  readonly actionOptions: ActionSheetOption[] = [
    { id: 'meal', label: 'הוסף ארוחה', icon: '🍽️', color: '#10b981' },
    { id: 'activity', label: 'הוסף פעילות גופנית', icon: '🏃', color: '#3b82f6' }
  ];

  readonly navLinks = [
    { path: '/dashboard', label: 'דשבורד', icon: '🏠' },
    { action: 'add', label: 'הוספה', icon: '➕' },
    { path: '/history', label: 'היסטוריה', icon: '📋' },
    { path: '/profile', label: 'פרופיל', icon: '👤' },
  ];

  handleNavClick(link: any, event: Event) {
    if (link.action === 'add') {
      this.openActionSheet(event);
    }
  }

  openActionSheet(event: Event) {
    event.preventDefault();
    this.isActionSheetOpen.set(true);
  }

  handleActionSelect(actionId: string): void {
    this.isActionSheetOpen.set(false);
    if (actionId === 'meal') {
      this.router.navigate(['/add-meal'], { queryParams: this.viewDate.addQueryParams() });
    } else if (actionId === 'activity') {
      this.router.navigate(['/add-activity'], { queryParams: this.viewDate.addQueryParams() });
    }
  }

  logout() {
    this.authService.logout();
  }
}
