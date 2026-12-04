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
