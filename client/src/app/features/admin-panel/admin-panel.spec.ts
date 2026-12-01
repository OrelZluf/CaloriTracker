import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { provideRouter, Router } from '@angular/router';
import { AuthService } from '../../core/services/auth.service';
import { adminGuard } from '../../core/guards/admin.guard';
import { Navbar } from '../../shared/components/navbar/navbar';
import { BottomNav } from '../../shared/components/bottom-nav/bottom-nav';
import { AdminPanel } from './admin-panel';

function setStoredSession(email: string, name = 'Test User'): void {
  localStorage.setItem('ct_token', 'fake-jwt-token');
  localStorage.setItem(
    'ct_user',
    JSON.stringify({
      id: 'u1',
      email,
      name,
      avatar_url: null,
      daily_calorie_goal: 2000,
      created_at: '2026-01-01T00:00:00.000Z'
    })
  );
}

describe('Admin Panel Feature (restricted to orelz16@gmail.com)', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  afterEach(() => {
    localStorage.clear();
  });

  it('hides admin navigation and blocks adminGuard for non-admin users', async () => {
    setStoredSession('regular.user@gmail.com', 'Regular User');

    await TestBed.configureTestingModule({
      imports: [Navbar, BottomNav],
      providers: [provideHttpClient(), provideHttpClientTesting(), provideRouter([])]
    }).compileComponents();

    const authService = TestBed.inject(AuthService);
    const router = TestBed.inject(Router);
    expect(authService.isAdmin()).toBe(false);

    let navigatedTo: any = null;
    router.navigate = (commands: any) => {
      navigatedTo = commands;
      return Promise.resolve(true);
    };

    const allowed = TestBed.runInInjectionContext(() =>
      adminGuard({} as any, {} as any)
    );
    expect(allowed).toBe(false);
    expect(navigatedTo).toEqual(['/dashboard']);

    const navFixture = TestBed.createComponent(Navbar);
    navFixture.detectChanges();
    expect(navFixture.nativeElement.querySelector('#navbar-admin-link')).toBeNull();

    const bnavFixture = TestBed.createComponent(BottomNav);
    bnavFixture.detectChanges();
    expect(bnavFixture.componentInstance.navItems().some(i => i.path === '/admin')).toBe(false);
  });

  it('shows admin navigation and allows adminGuard exclusively for orelz16@gmail.com', async () => {
    setStoredSession('orelz16@gmail.com', 'Orel Zluf');

    await TestBed.configureTestingModule({
      imports: [Navbar, BottomNav],
      providers: [provideHttpClient(), provideHttpClientTesting(), provideRouter([])]
    }).compileComponents();

    const authService = TestBed.inject(AuthService);
    expect(authService.isAdmin()).toBe(true);

    const allowed = TestBed.runInInjectionContext(() =>
      adminGuard({} as any, {} as any)
    );
    expect(allowed).toBe(true);

    const navFixture = TestBed.createComponent(Navbar);
    navFixture.detectChanges();
    expect(navFixture.nativeElement.querySelector('#navbar-admin-link')).not.toBeNull();

    const bnavFixture = TestBed.createComponent(BottomNav);
    bnavFixture.detectChanges();
    expect(bnavFixture.componentInstance.navItems().some(i => i.path === '/admin')).toBe(true);
  });

  it('loads registered users, inspects user details, AI breakdown, and expands meals', async () => {
    setStoredSession('orelz16@gmail.com', 'Orel Zluf');

    await TestBed.configureTestingModule({
      imports: [AdminPanel],
      providers: [provideHttpClient(), provideHttpClientTesting(), provideRouter([])]
    }).compileComponents();

    const httpMock = TestBed.inject(HttpTestingController);
    const fixture = TestBed.createComponent(AdminPanel);
    const component = fixture.componentInstance;
    fixture.detectChanges();

    const listReq = httpMock.expectOne(req => req.url.includes('/admin/users') && req.method === 'GET');
    listReq.flush({
      success: true,
      data: {
        overview: {
          total_users: 2,
          active_last_7_days: 2,
          total_meals: 18,
          total_ai_requests: 12,
          ai_requests_last_30_days: 10
        },
        users: [
          {
            id: 'user-2',
            name: 'Dana Cohen',
            email: 'dana@example.com',
            avatar_url: null,
            daily_calorie_goal: 1800,
            height_cm: 168,
            weight_kg: 62,
            age: 29,
            gender: 'female',
            created_at: '2026-05-01T10:00:00.000Z',
            last_login_at: '2026-06-15T08:00:00.000Z',
            last_active_at: '2026-06-15T08:30:00.000Z',
            last_seen_at: '2026-06-15T08:30:00.000Z',
            last_meal_at: '2026-06-15T08:15:00.000Z',
            meals_count: 14,
            activities_count: 4,
            insights_count: 3,
            current_streak: 5,
            longest_streak: 9,
            ai_requests_total: 11,
            ai_requests_by_type: {
              meal_image: 4,
              meal_text: 3,
              nutrition_advisor: 2,
              nutrition_label: 1,
              activity_text: 0,
              daily_insight: 1
            },
            last_ai_request_at: '2026-06-15T08:10:00.000Z',
            estimated_historical_ai_calls: 12
          }
        ],
        pagination: { page: 1, limit: 50, total: 1, total_pages: 1 }
      }
    });

    fixture.detectChanges();
    expect(component.users().length).toBe(1);
    expect(component.overview()?.total_ai_requests).toBe(12);

    // Select user and verify detail view + AI breakdown
    component.selectUser(component.users()[0]);
    const detailReq = httpMock.expectOne(req => req.url.includes('/admin/users/user-2') && req.method === 'GET');
    detailReq.flush({
      success: true,
      data: {
        user: {
          id: 'user-2',
          name: 'Dana Cohen',
          email: 'dana@example.com',
          avatar_url: null,
          daily_calorie_goal: 1800,
          height_cm: 168,
          weight_kg: 62,
          age: 29,
          gender: 'female',
          macro_protein_g: 135,
          macro_carbs_g: 200,
          macro_fat_g: 50,
          water_glass_ml: 250,
          water_bottle_ml: 500,
          apple_watch_connected: false,
          created_at: '2026-05-01T10:00:00.000Z',
          updated_at: '2026-06-15T08:30:00.000Z',
          last_login_at: '2026-06-15T08:00:00.000Z',
          last_active_at: '2026-06-15T08:30:00.000Z',
          last_seen_at: '2026-06-15T08:30:00.000Z'
        },
        stats: {
          current_streak: 5,
          longest_streak: 9,
          total_meals: 14,
          meals_last_7_days: 7,
          meals_last_30_days: 14,
          avg_daily_calories_7d: 1720,
          meals_by_input_method: { image: 4, text: 8, label: 1, barcode: 1, manual: 0, other: 0 },
          total_activities: 4,
          total_calories_burned: 950,
          total_insights: 3,
          last_meal_at: '2026-06-15T08:15:00.000Z'
        },
        ai_usage: {
          total_requests: 11,
          last_7_days: 6,
          last_30_days: 11,
          by_type: {
            meal_image: 4,
            meal_text: 3,
            nutrition_advisor: 2,
            nutrition_label: 1,
            activity_text: 0,
            daily_insight: 1
          },
          by_status: { success: 10, fallback: 1, error: 0 },
          last_request_at: '2026-06-15T08:10:00.000Z',
          estimated_historical_ai_calls: 16,
          recent_requests: [
            {
              id: 'ai-1',
              user_id: 'user-2',
              request_type: 'nutrition_advisor',
              model: 'gemini-2.5-flash',
              status: 'success',
              created_at: '2026-06-15T08:10:00.000Z'
            }
          ]
        },
        meals: [
          {
            id: 501,
            title: 'שקשוקה עם לחם מלא',
            meal_type: 'breakfast',
            total_calories: 480,
            total_protein: 24,
            total_carbs: 38,
            total_fat: 24,
            input_method: 'image',
            created_at: '2026-06-15T08:15:00.000Z',
            ingredients: [
              {
                name: 'ביצים',
                category: 'protein',
                estimated_grams: 120,
                calories: 180,
                protein_grams: 14,
                carbs_grams: 1,
                fat_grams: 12
              }
            ]
          }
        ],
        meals_pagination: { page: 1, limit: 20, total: 1, total_pages: 1 }
      }
    });

    fixture.detectChanges();
    expect(component.userDetail()?.stats.current_streak).toBe(5);
    expect(component.aiBreakdownRows().find(r => r.type === 'meal_image')?.count).toBe(4);
    expect(component.aiBreakdownRows().find(r => r.type === 'nutrition_advisor')?.count).toBe(2);

    // Toggle meal ingredients expansion
    const firstMeal = component.userDetail()!.meals[0];
    component.toggleMealIngredients(firstMeal);
    expect(component.isMealExpanded(firstMeal)).toBe(true);

    httpMock.verify();
  });
});
