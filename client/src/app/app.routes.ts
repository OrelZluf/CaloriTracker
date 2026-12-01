import { Routes } from '@angular/router';
import { authGuard } from './core/guards/auth.guard';
import { adminGuard } from './core/guards/admin.guard';

export const routes: Routes = [
  {
    path: 'login',
    loadComponent: () => import('./features/auth/login/login').then(m => m.LoginComponent),
  },
  {
    path: 'dashboard',
    loadComponent: () => import('./features/dashboard/dashboard').then(m => m.Dashboard),
    canActivate: [authGuard],
  },
  {
    path: 'add-meal',
    loadComponent: () => import('./features/meal-logger/meal-logger').then(m => m.MealLogger),
    canActivate: [authGuard],
  },
  {
    path: 'add-activity',
    loadComponent: () => import('./features/activity-logger/activity-logger').then(m => m.ActivityLogger),
    canActivate: [authGuard],
  },
  {
    path: 'history',
    loadComponent: () => import('./features/meal-history/meal-history').then(m => m.MealHistory),
    canActivate: [authGuard],
  },
  {
    path: 'profile',
    loadComponent: () => import('./features/profile/profile').then(m => m.Profile),
    canActivate: [authGuard],
  },
  {
    path: 'admin',
    loadComponent: () => import('./features/admin-panel/admin-panel').then(m => m.AdminPanel),
    canActivate: [authGuard, adminGuard],
  },
  {
    path: '',
    redirectTo: 'dashboard',
    pathMatch: 'full',
  },
  {
    path: '**',
    redirectTo: 'dashboard',
  },
];
