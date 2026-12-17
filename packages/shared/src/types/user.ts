export enum UserRole {
  ADMIN = 'admin',
  USER = 'user'
}

export interface User {
  id: string;
  email: string;
  username: string;
  firstName?: string;
  lastName?: string;
  profilePhotoUrl?: string;
  // Note: passwords are managed by Better Auth, never exposed here.
  role: UserRole;
  isSystemAdmin?: boolean;
  creditsRemaining?: number;
  createdAt: Date;
  updatedAt: Date;
}

export interface UserCreateDto {
  email: string;
  username: string;
  password: string;
}

export interface UserLoginDto {
  email: string;
  password: string;
}

export interface AuthResponse {
  token: string;
  user: Omit<User, 'passwordHash'>;
}

export interface UserInvitation {
  id: string;
  email: string;
  role: UserRole;
  token: string;
  expiresAt: Date;
  accepted: boolean;
  createdAt: Date;
}

export interface UserInvitationResponse {
  id: string;
  email: string;
  role: UserRole;
  token: string;
  inviteUrl: string;
  expiresAt: string | Date;
  createdAt: string | Date;
  emailSent?: boolean;
  emailStatus?: string;
  isExpired?: boolean;
}

export interface AdminResetPasswordResponse {
  message: string;
  temporaryPassword?: string;
  user: {
    id: string;
    email: string;
    username: string;
  };
}

export interface UserInvitationCreateDto {
  email: string;
  role: UserRole;
}

export interface UserRegisterWithInviteDto {
  token: string;
  username: string;
  password: string;
}

export interface UserDirectCreateDto {
  email: string;
  username: string;
  firstName: string;
  lastName: string;
  role?: UserRole;
}

export interface UserDirectCreateResponse {
  user: Omit<User, 'passwordHash'>;
  generatedPassword: string;
}

export interface UsernameSuggestionsResponse {
  suggestions: string[];
}

export interface UpdatePasswordDto {
  currentPassword: string;
  newPassword: string;
}

export interface UpdateEmailDto {
  email: string;
  password: string; // Require password for security
}

export interface UpdateProfileDto {
  firstName?: string;
  lastName?: string;
}

/**
 * Top-level app routes a user can pick as their landing page (issue #178).
 * Detail routes need an id, so they can never be landing defaults.
 */
export const LANDING_PAGES = [
  'dashboard',
  'recipes',
  'collections',
  'meal-plans',
  'shopping-lists',
  'pantry',
  'batch-cooking',
  'analytics',
  'achievements',
] as const;

export type LandingPage = (typeof LANDING_PAGES)[number];

export interface UserPreferences {
  id: string;
  userId: string;
  dietaryRestrictions?: string[];
  allergies?: string[];
  dislikes?: string[];
  favorites?: string[];
  preferredCuisines?: string[];
  skillLevel?: 'beginner' | 'intermediate' | 'advanced';
  maxCookingTime?: number;
  householdSize?: number;
  spiceTolerance?: 'none' | 'mild' | 'medium' | 'hot' | 'very-hot';
  budgetLevel?: 'budget' | 'moderate' | 'splurge';
  dashboardLayout?: string[];
  /**
   * Page to redirect to when the user visits `/` (issue #178). Unset means
   * the default (`/dashboard`). Validated server-side against LANDING_PAGES.
   */
  defaultLandingPage?: LandingPage;
  /**
   * Per-user shopping-list category order (issue #22): category names in the
   * order the household walks the store. Categories missing from this list
   * sort after it (in default aisle order); unknown/custom categories sort
   * last, preserving pre-#22 behavior.
   */
  shoppingCategoryOrder?: string[];
  createdAt: Date;
  updatedAt: Date;
}

export interface UpdateUserPreferencesDto {
  dietaryRestrictions?: string[];
  allergies?: string[];
  dislikes?: string[];
  favorites?: string[];
  preferredCuisines?: string[];
  skillLevel?: 'beginner' | 'intermediate' | 'advanced';
  maxCookingTime?: number;
  householdSize?: number;
  spiceTolerance?: 'none' | 'mild' | 'medium' | 'hot' | 'very-hot';
  budgetLevel?: 'budget' | 'moderate' | 'splurge';
  dashboardLayout?: string[];
  defaultLandingPage?: LandingPage;
  shoppingCategoryOrder?: string[];
}
