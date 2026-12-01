import { Component, signal, computed, inject } from '@angular/core';
import { CommonModule } from '@angular/common';
import { RouterLink, RouterLinkActive, Router } from '@angular/router';
import { ActionSheet, ActionSheetOption } from '../action-sheet/action-sheet';
import { ViewDateService } from '../../../core/services/view-date.service';
import { AuthService } from '../../../core/services/auth.service';

interface BottomNavItem {
  path?: string;
  action?: string;
  label: string;
  icon: string;
  isAdd?: boolean;
}

@Component({
  selector: 'app-bottom-nav',
  imports: [CommonModule, RouterLink, RouterLinkActive, ActionSheet],
  templateUrl: './bottom-nav.html',
  styleUrl: './bottom-nav.css',
})
export class BottomNav {
  private readonly router = inject(Router);
  private readonly viewDate = inject(ViewDateService);
  private readonly authService = inject(AuthService);

  readonly navItems = computed<BottomNavItem[]>(() => {
    const base: BottomNavItem[] = [
      { path: '/dashboard', label: 'דשבורד', icon: '🏠' },
      { action: 'openActionSheet', label: 'הוסף', icon: '➕', isAdd: true },
      { path: '/history', label: 'היסטוריה', icon: '📋' },
      { path: '/profile', label: 'פרופיל', icon: '👤' },
    ];
    if (this.authService.isAdmin()) {
      base.push({ path: '/admin', label: 'ניהול', icon: '🛡️' });
    }
    return base;
  });

  readonly isActionSheetOpen = signal(false);
  readonly actionOptions: ActionSheetOption[] = [
    { id: 'meal', label: 'הוסף ארוחה', icon: '🍽️', color: '#10b981' },
    { id: 'activity', label: 'הוסף פעילות גופנית', icon: '🏃', color: '#3b82f6' }
  ];

  handleNavClick(item: any, event: Event) {
    if (item.action === 'openActionSheet') {
      event.preventDefault();
      this.isActionSheetOpen.set(true);
    } else if (item.path) {
      this.router.navigate([item.path]);
    }
  }

  handleActionSelect(actionId: string): void {
    this.isActionSheetOpen.set(false);
    const queryParams = this.viewDate.addQueryParams();
    if (actionId === 'meal') {
      this.router.navigate(['/add-meal'], { queryParams });
    } else if (actionId === 'activity') {
      this.router.navigate(['/add-activity'], { queryParams });
    }
  }
}
