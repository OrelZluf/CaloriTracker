import { Meal } from './meal.model';

export type AiRequestType =
  | 'meal_image'
  | 'meal_text'
  | 'nutrition_label'
  | 'nutrition_advisor'
  | 'activity_text'
  | 'daily_insight';

export type AdminSortOption =
  | 'last_login'
  | 'ai_requests'
  | 'streak'
  | 'meals_count'
  | 'created_at'
  | 'name';

export const AI_REQUEST_TYPE_META: Record<
  AiRequestType,
  { label: string; icon: string; color: string }
> = {
  meal_image: { label: 'ניתוח תמונת ארוחה', icon: '📷', color: '#10b981' },
  meal_text: { label: 'ניתוח טקסט ארוחה', icon: '✍️', color: '#3b82f6' },
  nutrition_advisor: { label: 'התייעצות מה לאכול', icon: '🤖', color: '#8b5cf6' },
  nutrition_label: { label: 'ניתוח תווית מזון', icon: '🏷️', color: '#06b6d4' },
  activity_text: { label: 'ניתוח פעילות גופנית', icon: '🏃', color: '#f59e0b' },
  daily_insight: { label: 'תובנה יומית', icon: '💡', color: '#ec4899' }
};

export const AI_REQUEST_TYPE_ORDER: AiRequestType[] = [
  'meal_image',
  'meal_text',
  'nutrition_advisor',
  'nutrition_label',
  'activity_text',
  'daily_insight'
];

export type AiBreakdown = Record<AiRequestType, number>;

export interface AdminOverview {
  total_users: number;
  active_last_7_days: number;
  total_meals: number;
  total_ai_requests: number;
  ai_requests_last_30_days: number;
}

export interface AdminUserSummary {
  id: string;
  name: string;
  email: string;
  avatar_url: string | null;
  daily_calorie_goal: number;
  height_cm: number | null;
  weight_kg: number | null;
  age: number | null;
  gender: 'male' | 'female' | null;
  created_at: string;
  last_login_at: string | null;
  last_active_at: string | null;
  last_seen_at: string | null;
  last_meal_at: string | null;
  meals_count: number;
  activities_count: number;
  insights_count: number;
  current_streak: number;
  longest_streak: number;
  ai_requests_total: number;
  ai_requests_by_type: AiBreakdown;
  last_ai_request_at: string | null;
  estimated_historical_ai_calls: number;
}

export interface PaginationMeta {
  page: number;
  limit: number;
  total: number;
  total_pages: number;
}

export interface AdminUsersData {
  overview: AdminOverview;
  users: AdminUserSummary[];
  pagination: PaginationMeta;
}

export interface AiRequestLogEntry {
  id: string;
  user_id: string;
  request_type: AiRequestType;
  model: string;
  status: 'success' | 'fallback' | 'error';
  created_at: string;
}

export interface AdminUserDetailData {
  user: {
    id: string;
    name: string;
    email: string;
    avatar_url: string | null;
    daily_calorie_goal: number;
    height_cm: number | null;
    weight_kg: number | null;
    age: number | null;
    gender: 'male' | 'female' | null;
    macro_protein_g: number | null;
    macro_carbs_g: number | null;
    macro_fat_g: number | null;
    water_glass_ml: number;
    water_bottle_ml: number;
    apple_watch_connected: boolean;
    created_at: string;
    updated_at: string;
    last_login_at: string | null;
    last_active_at: string | null;
    last_seen_at: string | null;
  };
  stats: {
    current_streak: number;
    longest_streak: number;
    total_meals: number;
    meals_last_7_days: number;
    meals_last_30_days: number;
    avg_daily_calories_7d: number;
    meals_by_input_method: {
      image: number;
      text: number;
      label: number;
      barcode: number;
      manual: number;
      other: number;
    };
    total_activities: number;
    total_calories_burned: number;
    total_insights: number;
    last_meal_at: string | null;
  };
  ai_usage: {
    total_requests: number;
    last_7_days: number;
    last_30_days: number;
    by_type: AiBreakdown;
    by_status: {
      success: number;
      fallback: number;
      error: number;
    };
    last_request_at: string | null;
    estimated_historical_ai_calls: number;
    recent_requests: AiRequestLogEntry[];
  };
  meals: Meal[];
  meals_pagination: PaginationMeta;
}

export interface AdminUserMealsData {
  meals: Meal[];
  pagination: PaginationMeta;
}
