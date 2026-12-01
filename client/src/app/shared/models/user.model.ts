export interface User {
  id: number;
  google_id: string;
  email: string;
  name: string;
  avatar_url: string;
  daily_calorie_goal: number;
  height_cm?: number | null;
  weight_kg?: number | null;
  gender?: 'male' | 'female' | null;
  age?: number | null;
  macro_protein_g?: number | null;
  macro_carbs_g?: number | null;
  macro_fat_g?: number | null;
  water_glass_ml?: number | null;
  water_bottle_ml?: number | null;
  apple_watch_token?: string | null;
  last_login_at?: string | null;
  last_active_at?: string | null;
  created_at: string;
}
