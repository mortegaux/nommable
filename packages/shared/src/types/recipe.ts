import { PaginatedRequest } from './pagination';
import type { ImportConfidenceReport } from './import';

/**
 * Curated cuisine vocabulary (issue #170). Cuisine was previously smuggled
 * through `categories` (schema.org `recipeCuisine` merged into the category
 * list, AI results inventing "<X> Cuisine" tags). It is now a first-class,
 * enum-constrained field. Values outside the list are normalized away on
 * write (automated imports) or preserved as "Other" (manual selection).
 */
export const CUISINES = [
  'American',
  'Chinese',
  'French',
  'Greek',
  'Indian',
  'Italian',
  'Japanese',
  'Korean',
  'Mediterranean',
  'Mexican',
  'Thai',
  'Vietnamese',
  'Other',
] as const;

export type Cuisine = (typeof CUISINES)[number];

export interface RecipeAuthor {
  id: string;
  username: string;
  firstName?: string;
  lastName?: string;
  profilePhotoUrl?: string;
}

export interface Recipe {
  id: string;
  userId: string;
  author?: RecipeAuthor;
  title: string;
  description?: string;
  servings?: number;
  prepTime?: number; // minutes
  cookTime?: number; // minutes
  totalTime?: number; // minutes
  difficulty?: 'easy' | 'medium' | 'hard';
  imageUrl?: string;
  sourceUrl?: string;
  notes?: string;
  ingredients: Ingredient[];
  instructions: string[];
  categories?: string[];
  tags?: string[];
  /** First-class cuisine (issue #170); constrained to the CUISINES enum on write. */
  cuisine?: Cuisine | null;
  nutrition?: NutritionInfo;
  createdAt: Date;
  updatedAt: Date;
  isAiGenerated?: boolean;
  /** Import review state — issue #20 */
  importStatus?: string;
  /** Persisted confidence report (score + per-field issues) — issue #20 */
  importConfidence?: ImportConfidenceReport | null;
  /** Raw source the import was captured from (pasted text or URL) — issue #20 */
  sourceSnapshot?: string | null;
}

export interface Ingredient {
  id: string;
  recipeId: string;
  quantity?: number;
  unit?: string;
  name: string;
  notes?: string;
  section?: string; // e.g., "For the sauce", "For the topping"
  /** Source text this ingredient was parsed from (import/scrape/AI); null for manual entry — issue #21 */
  originalText?: string;
  order: number;
}

export interface NutritionInfo {
  calories?: number;
  protein?: number;
  carbohydrates?: number;
  fat?: number;
  fiber?: number;
  sugar?: number;
  sodium?: number;
}

export interface RecipeCreateDto {
  title: string;
  description?: string;
  servings?: number;
  prepTime?: number;
  cookTime?: number;
  difficulty?: 'easy' | 'medium' | 'hard';
  imageUrl?: string;
  sourceUrl?: string;
  notes?: string;
  ingredients: IngredientCreateDto[];
  instructions: string[];
  categories?: string[];
  tags?: string[];
  /**
   * Curated cuisine (issue #170). null or '' clears the field; out-of-enum
   * strings are accepted on the wire (AI/import payloads) and normalized
   * away on write rather than rejected.
   */
  cuisine?: Cuisine | null | '';
  nutrition?: NutritionInfo;
  /** Raw source text/URL captured at import time, for side-by-side review — issue #20 */
  sourceSnapshot?: string;
}

export interface IngredientCreateDto {
  quantity?: number;
  unit?: string;
  name: string;
  notes?: string;
  section?: string;
  /** Source text preserved from import/scrape/AI for traceability — issue #21 */
  originalText?: string;
  order: number;
}

// Update DTO is just partial create DTO - id is passed separately in the route
export type RecipeUpdateDto = Partial<RecipeCreateDto>;

export interface RecipeImportDto {
  url: string;
}

export interface RecipeSearchQuery extends PaginatedRequest {
  query?: string;
  categories?: string[];
  tags?: string[];
  difficulty?: 'easy' | 'medium' | 'hard';
  maxPrepTime?: number;
  maxCookTime?: number;

  // Ingredient-based
  includeIngredients?: string[];
  excludeIngredients?: string[];

  // Nutritional
  minCalories?: number;
  maxCalories?: number;
  minProtein?: number;
  maxProtein?: number;
  minCarbohydrates?: number;
  maxCarbohydrates?: number;
  minFat?: number;
  maxFat?: number;

  // Source (derived from isAiGenerated + sourceUrl)
  source?: ('manual' | 'imported' | 'ai-generated')[];
}

// ---------------------------------------------------------------------------
// Public recipe share links - issue #29
//
// A share link is a public, read-only URL for one recipe with an optional
// view limit and expiration. The guest view exposes whitelisted recipe
// content only: never account data, private notes, source URLs, or
// AI/import metadata.
// ---------------------------------------------------------------------------

export interface RecipeShareLink {
  id: string;
  token: string;
  recipeId: string;
  recipeTitle?: string;
  /** Optional view limit; null/omitted means unlimited */
  maxAccesses?: number | null;
  /** Successful guest views so far */
  accessCount: number;
  /** Optional expiration; null/omitted means never expires */
  expiresAt?: string | null;
  /** Soft-revoke timestamp; revoked links stop working immediately */
  revokedAt?: string | null;
  createdAt: string;
}

export interface CreateRecipeShareDto {
  /** Optional positive-integer view limit; unlimited when omitted */
  maxAccesses?: number;
  /** Optional ISO 8601 expiration; never expires when omitted */
  expiresAt?: string;
}

export interface CreateRecipeShareResponse {
  id: string;
  token: string;
  /** SPA path of the public guest view; the client builds the absolute URL */
  shareUrl: string;
  maxAccesses: number | null;
  expiresAt: string | null;
  accessCount: number;
  createdAt: string;
}

/** Ingredient subset for the public guest view (no internal ids, no import source text) */
export interface PublicIngredient {
  quantity?: number;
  unit?: string;
  name: string;
  notes?: string;
  section?: string;
  order: number;
}

/** Read-only recipe payload served to unauthenticated share-link visitors - issue #29 */
export interface PublicRecipeView {
  title: string;
  description?: string;
  servings?: number;
  prepTime?: number;
  cookTime?: number;
  totalTime?: number;
  difficulty?: string;
  imageUrl?: string;
  instructions: string[];
  ingredients: PublicIngredient[];
  nutrition?: NutritionInfo;
}
