import type { IngredientCreateDto } from './recipe';

export enum RecipeImportStatus {
  CONFIRMED = 'confirmed',
  REVIEW_REQUIRED = 'review_required',
}

export interface ImportConfidenceReport {
  status: RecipeImportStatus;
  confidenceScore: number; // 0 to 1
  issues: Array<{
    field: string;
    reason: string;
    severity: 'warning' | 'critical';
  }>;
}

/** Source of a failed import — issue #20 retry queue. */
export type FailedImportSourceType = 'url' | 'text' | 'image';

export interface FailedImport {
  id: string;
  userId: string;
  sourceType: FailedImportSourceType;
  /** The URL or (truncated) pasted text the import was attempted with; null for image imports. */
  sourceRef: string | null;
  errorMessage: string;
  retryCount: number;
  createdAt: Date;
  updatedAt: Date;
}

/** Result of the pre-import duplicate check — issue #20. */
export interface DuplicateCheckResult {
  duplicate: boolean;
  /** The existing recipe that matched, when duplicate is true. */
  recipe?: {
    id: string;
    title: string;
    sourceUrl?: string | null;
  };
  /** Why it matched: same source URL or same normalized title. */
  matchedBy?: 'sourceUrl' | 'title';
}

/** Body of the pre-import duplicate check — issue #20. */
export interface DuplicateCheckRequest {
  title?: string;
  sourceUrl?: string;
}

/** In-place repair of an imported recipe — issue #20. */
export interface RecipeRepairDto {
  title?: string;
  description?: string;
  servings?: number;
  prepTime?: number;
  cookTime?: number;
  difficulty?: string;
  instructions?: string[];
  ingredients?: IngredientCreateDto[];
}