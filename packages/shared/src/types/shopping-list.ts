import { PaginatedRequest } from './pagination';

export interface ShoppingList {
  id: string;
  userId: string;
  name: string;
  mealPlanId?: string;
  items: ShoppingListItem[];
  createdAt: Date;
  updatedAt: Date;
}

/**
 * Provenance entry for a shopping list item (issue #22). Tracks which recipe
 * contributed to an item so merged lines can show all source recipes.
 */
export interface ShoppingItemSource {
  recipeId: string;
  name?: string;
}

export interface ShoppingListItem {
  id: string;
  shoppingListId: string;
  name: string;
  quantity?: number;
  unit?: string;
  category?: string;
  checked: boolean;
  notes?: string;
  recipeId?: string;
  order: number;
  sources?: ShoppingItemSource[];
  /**
   * True when pantry stock already covers this item's quantity (issue #22).
   * Set during meal-plan generation in `mark` pantry mode; the UI shows an
   * "in pantry" badge so the household can see what they already have.
   */
  inPantry?: boolean;
}

/**
 * How generated shopping lists treat ingredients the pantry already covers
 * (issue #22):
 * - `mark`: keep the item on the list, flagged `inPantry`, at full quantity.
 * - `exclude`: drop fully covered items; partially covered items are reduced
 *   to the amount still needed.
 */
export type ShoppingPantryMode = 'mark' | 'exclude';

export interface ShoppingListCreateDto {
  name: string;
  mealPlanId?: string;
  items?: ShoppingListItemCreateDto[];
}

export interface ShoppingListItemCreateDto {
  name: string;
  quantity?: number;
  unit?: string;
  category?: string;
  checked?: boolean;
  notes?: string;
  recipeId?: string;
  order: number;
  /** Preserved through PUT-replace round-trips; set server-side on generation. */
  inPantry?: boolean;
}

export interface ShoppingListUpdateDto extends Partial<ShoppingListCreateDto> {
  id: string;
}

export interface ShoppingListItemUpdateDto extends Partial<ShoppingListItemCreateDto> {
  id: string;
}

export interface ShoppingListSearchQuery extends PaginatedRequest {
  query?: string;
}

/**
 * One ingredient row in the meal-plan "missing ingredients" preview
 * (issue #22). `inPantry` marks rows the pantry already covers at the
 * required quantity; `coveredBy` reports the on-hand amount when present.
 */
export interface MissingIngredient {
  name: string;
  quantity?: number;
  unit?: string;
  recipeTitle: string;
  recipeId: string;
  /** True when pantry stock covers the full needed quantity. */
  inPantry?: boolean;
  /** On-hand quantity in the ingredient's unit family, when matched. */
  coveredBy?: number;
  /** Category hint from the ingredient's recipe section, when present. */
  category?: string;
}