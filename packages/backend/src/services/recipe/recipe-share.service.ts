import crypto from 'crypto';
import { AppDataSource } from '../../db/data-source';
import { Recipe, RecipeShare } from '../../db/entities';
import { AppError } from '../../api/middleware';
import { RecipeShareLink, PublicRecipeView } from '@nommable/shared';

export interface CreateShareOptions {
  /** Optional view limit; unlimited when omitted */
  maxAccesses?: number;
  /** Optional expiration; never expires when omitted */
  expiresAt?: Date;
}

/** Map a share row to the public list DTO (dates as ISO strings). */
function toShareLink(share: RecipeShare): RecipeShareLink {
  return {
    id: share.id,
    token: share.token,
    recipeId: share.recipeId,
    maxAccesses: share.maxAccesses ?? null,
    accessCount: share.accessCount,
    expiresAt: share.expiresAt ? share.expiresAt.toISOString() : null,
    revokedAt: share.revokedAt ? share.revokedAt.toISOString() : null,
    createdAt: share.createdAt.toISOString(),
  };
}

/**
 * Whitelist projection for the public guest view - issue #29.
 *
 * Only recipe content fields are exposed: never userId, sourceUrl, notes,
 * categories/tags, isAiGenerated, import status/confidence, source snapshot,
 * or ingredient originalText (import traceability data that can carry
 * scraped content). Internal ingredient ids are dropped as well.
 */
function toPublicRecipeView(recipe: Recipe): PublicRecipeView {
  const ingredients = [...(recipe.ingredients ?? [])]
    .sort((a, b) => a.order - b.order)
    .map((i) => ({
      // decimal columns hydrate as strings on SQLite; normalize to numbers
      quantity: i.quantity != null ? Number(i.quantity) : undefined,
      unit: i.unit,
      name: i.name,
      notes: i.notes,
      section: i.section,
      order: i.order,
    }));

  return {
    title: recipe.title,
    description: recipe.description,
    servings: recipe.servings,
    prepTime: recipe.prepTime,
    cookTime: recipe.cookTime,
    totalTime: recipe.totalTime,
    difficulty: recipe.difficulty,
    imageUrl: recipe.imageUrl,
    instructions: recipe.instructions ?? [],
    ingredients,
    nutrition: recipe.nutrition ?? undefined,
  };
}

export class RecipeShareService {
  private shareRepo = AppDataSource.getRepository(RecipeShare);
  private recipeRepo = AppDataSource.getRepository(Recipe);

  /**
   * Create a public share link for a recipe. The recipe must exist and
   * belong to the requesting user (ownership check prevents IDOR).
   */
  async createShareLink(
    recipeId: string,
    userId: string,
    options: CreateShareOptions
  ): Promise<RecipeShare> {
    const recipe = await this.recipeRepo.findOne({ where: { id: recipeId, userId } });
    if (!recipe) {
      throw new AppError(404, 'Recipe not found');
    }

    if (options.maxAccesses !== undefined) {
      if (!Number.isInteger(options.maxAccesses) || options.maxAccesses < 1) {
        throw new AppError(400, 'maxAccesses must be a positive integer');
      }
    }
    if (options.expiresAt && Number.isNaN(options.expiresAt.getTime())) {
      throw new AppError(400, 'expiresAt must be a valid date');
    }

    const share = this.shareRepo.create({
      token: crypto.randomBytes(32).toString('hex'),
      recipeId,
      userId,
      accessLevel: 'public',
      maxAccesses: options.maxAccesses,
      expiresAt: options.expiresAt,
      accessCount: 0,
    });
    return this.shareRepo.save(share);
  }

  /**
   * List share links for a recipe the user owns, with view counts.
   */
  async listSharesForRecipe(recipeId: string, userId: string): Promise<RecipeShareLink[]> {
    const recipe = await this.recipeRepo.findOne({ where: { id: recipeId, userId } });
    if (!recipe) {
      throw new AppError(404, 'Recipe not found');
    }

    const shares = await this.shareRepo.find({
      where: { recipeId },
      order: { createdAt: 'DESC' },
    });
    return shares.map(toShareLink);
  }

  /**
   * Soft-revoke a share link. Scoped to the owning user (404 otherwise).
   * Idempotent: revoking an already-revoked link is a no-op. View counts
   * are preserved so the owner keeps the history.
   */
  async revokeShare(shareId: string, userId: string): Promise<void> {
    const share = await this.shareRepo.findOne({ where: { id: shareId, userId } });
    if (!share) {
      throw new AppError(404, 'Share link not found');
    }
    if (!share.revokedAt) {
      share.revokedAt = new Date();
      await this.shareRepo.save(share);
    }
  }

  /**
   * Redeem a share token for one guest view. Returns the whitelisted public
   * view, or null when the link is invalid, expired, revoked, or exhausted.
   *
   * The limit check and counter increment happen in a single conditional
   * UPDATE so concurrent viewers cannot race past maxAccesses (the JS
   * pre-checks below are not race-safe on their own).
   */
  async redeemShare(token: string): Promise<PublicRecipeView | null> {
    const share = await this.shareRepo.findOne({ where: { token } });
    if (!share) return null;
    if (share.revokedAt) return null;
    if (share.expiresAt && share.expiresAt.getTime() <= Date.now()) return null;
    if (share.maxAccesses != null && share.accessCount >= share.maxAccesses) return null;

    const builder = this.shareRepo
      .createQueryBuilder()
      .update(RecipeShare)
      .set({ accessCount: () => 'accessCount + 1' })
      .where('token = :token', { token });
    if (share.maxAccesses != null) {
      builder.andWhere('(maxAccesses IS NULL OR accessCount < :max)', {
        max: share.maxAccesses,
      });
    }
    const result = await builder.execute();
    if (!result.affected) return null;

    const recipe = await this.recipeRepo.findOne({
      where: { id: share.recipeId },
      relations: ['ingredients'],
    });
    return recipe ? toPublicRecipeView(recipe) : null;
  }
}