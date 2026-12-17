import { Repository, In } from 'typeorm';
import { AppDataSource } from '../../db/data-source';
import { Recipe, Ingredient, FailedImport } from '../../db/entities';
import {
  Recipe as RecipeInterface,
  RecipeCreateDto,
  RecipeUpdateDto,
  RecipeRepairDto,
  RecipeSearchQuery,
  PaginatedResponse,
  PAGINATION_DEFAULTS,
  RecipeImportStatus,
  DuplicateCheckRequest,
  DuplicateCheckResult,
  FailedImportSourceType,
} from '@nommable/shared';
import { AppError } from '../../api/middleware';
import { GamificationService } from '../gamification/gamification.service';
import { SystemSettingsService } from '../settings/system-settings.service';
import { assertSafeExternalLink } from '../../utils/ssrf-guard';
import { importConfidenceService } from './import-confidence.service';
import {
  normalizeTagsForUser,
  normalizeCuisine,
  dedupeTags,
  ensureTaxonomyEntries,
  MAX_TAGS_PER_RECIPE,
} from './tag-normalization.service';

/**
 * sourceUrl is rendered as a clickable link on the recipe detail page, so it
 * must be http(s) only: a stored `javascript:` URL would be clickable XSS.
 * Applies to manual creates/updates; imports are covered by the scraper's
 * SSRF guard (which also restricts to http/https).
 */
function assertSafeSourceUrl(sourceUrl: unknown): void {
  if (sourceUrl === undefined || sourceUrl === null || sourceUrl === '') return;
  if (typeof sourceUrl !== 'string') {
    throw new AppError(400, 'sourceUrl must be a string');
  }
  try {
    assertSafeExternalLink(sourceUrl);
  } catch {
    throw new AppError(400, 'sourceUrl must be an http or https URL');
  }
}

export class RecipeService {
  private recipeRepo: Repository<Recipe>;
  private ingredientRepo: Repository<Ingredient>;
  private failedImportRepo: Repository<FailedImport>;
  private gamificationService: GamificationService;

  constructor() {
    this.recipeRepo = AppDataSource.getRepository(Recipe);
    this.ingredientRepo = AppDataSource.getRepository(Ingredient);
    this.failedImportRepo = AppDataSource.getRepository(FailedImport);
    this.gamificationService = new GamificationService();
  }

  async create(userId: string, dto: RecipeCreateDto, isAiGenerated = false): Promise<RecipeInterface> {
    assertSafeSourceUrl(dto.sourceUrl);
    // Tag/cuisine normalization choke point — issue #170. Dedupe, drop
    // "<X> Cuisine" junk, cap at MAX_TAGS_PER_RECIPE, and resolve cuisine
    // against the curated enum (unknown values are dropped, not persisted).
    const { tags } = await normalizeTagsForUser(userId, dto.tags);
    const cuisine = dto.cuisine !== undefined ? normalizeCuisine(dto.cuisine) : null;
    const recipe = this.recipeRepo.create({
      userId,
      title: dto.title,
      description: dto.description,
      servings: dto.servings,
      prepTime: dto.prepTime,
      cookTime: dto.cookTime,
      totalTime: (dto.prepTime || 0) + (dto.cookTime || 0),
      difficulty: dto.difficulty,
      imageUrl: dto.imageUrl,
      sourceUrl: dto.sourceUrl,
      notes: dto.notes,
      instructions: dto.instructions,
      categories: dto.categories,
      tags,
      cuisine,
      nutrition: dto.nutrition,
      isAiGenerated,
      // Raw source captured at import time for the side-by-side review view
      // and the failed-import retry queue — issue #20. For URL imports the
      // URL itself is the source snapshot when no explicit text was given.
      sourceSnapshot: dto.sourceSnapshot ?? dto.sourceUrl ?? null,
    });

    await this.recipeRepo.save(recipe);

    // Create ingredients
    const ingredients: Ingredient[] = [];
    if (dto.ingredients?.length) {
      const ingredientEntities = dto.ingredients.map((ing) =>
        this.ingredientRepo.create({
          recipeId: recipe.id,
          quantity: ing.quantity,
          unit: ing.unit,
          name: ing.name,
          notes: ing.notes,
          section: ing.section,
          originalText: ing.originalText,
          order: ing.order,
        })
      );
      await this.ingredientRepo.save(ingredientEntities);
      // Load them back for confidence check
      const saved = await this.ingredientRepo.find({ where: { recipeId: recipe.id } });
      ingredients.push(...saved);
    }

    // Evaluate import confidence if AI generated
    if (isAiGenerated) {
      const report = importConfidenceService.evaluate(recipe, ingredients);
      recipe.importStatus = report.status;
      // Persist the report so the review UI can show per-field indicators
      // without re-running the evaluator — issue #20.
      recipe.importConfidence = report;
      await this.recipeRepo.save(recipe);
    }

    // Track recipe creation for achievements (includes manual, AI-generated, and imported recipes)
    await this.gamificationService.recordRecipeCreated(userId);

    return this.findById(recipe.id, userId);
  }

  static formatRecipeWithAuthor(recipe: Recipe, showAuthor: boolean): RecipeInterface {
    if (!recipe) return recipe;
    // The entity's `user` relation must never leak into API responses; the
    // whitelisted `author` summary below is the only user data exposed.
    const { user, ...rest } = recipe;
    const result = rest as RecipeInterface;
    if (user) {
      if (showAuthor) {
        result.author = {
          id: user.id,
          username: user.username,
          firstName: user.firstName || undefined,
          lastName: user.lastName || undefined,
          profilePhotoUrl: user.profilePhotoUrl || undefined,
        };
      }
    }
    return result;
  }

  async findAll(userId: string, query: RecipeSearchQuery = {}): Promise<PaginatedResponse<RecipeInterface>> {
    const page = Math.max(1, query.page ?? PAGINATION_DEFAULTS.page);
    const pageSize = Math.min(
      query.pageSize ?? PAGINATION_DEFAULTS.pageSize,
      PAGINATION_DEFAULTS.maxPageSize
    );
    const skip = (page - 1) * pageSize;
    const settings = await SystemSettingsService.getSettings();
    const sharedRecipes = settings.sharedRecipes;
    const showAuthor = settings.sharedRecipes && settings.showRecipeAuthor;

    const qb = this.recipeRepo
      .createQueryBuilder('recipe')
      .leftJoinAndSelect('recipe.ingredients', 'ingredients')
      .orderBy('recipe.createdAt', 'DESC');

    if (showAuthor) {
      qb.leftJoinAndSelect('recipe.user', 'authorUser');
    }

    if (!sharedRecipes) {
      qb.where('recipe.userId = :userId', { userId });
    }

    if (query.query) {
      qb.andWhere(
        "(LOWER(recipe.title) LIKE LOWER(:search) OR LOWER(COALESCE(recipe.description, '')) LIKE LOWER(:search) OR LOWER(COALESCE(recipe.tags, '')) LIKE LOWER(:search))",
        { search: `%${query.query}%` }
      );
    }

    if (query.difficulty) {
      qb.andWhere('recipe.difficulty = :difficulty', { difficulty: query.difficulty });
    }

    if (query.maxPrepTime) {
      qb.andWhere('recipe.prepTime <= :maxPrepTime', { maxPrepTime: query.maxPrepTime });
    }

    if (query.maxCookTime) {
      qb.andWhere('recipe.cookTime <= :maxCookTime', { maxCookTime: query.maxCookTime });
    }

    const expandFilterTerms = (terms: string[]): string[] => {
      const expanded = new Set<string>();
      for (const raw of terms) {
        const lower = raw.trim().toLowerCase();
        if (!lower) continue;
        expanded.add(lower);
        if (lower.endsWith('s') && lower.length > 3) {
          expanded.add(lower.slice(0, -1));
        } else if (!lower.endsWith('s')) {
          expanded.add(`${lower}s`);
        }
      }
      return Array.from(expanded);
    };

    if (query.categories?.length) {
      const categories = expandFilterTerms(query.categories);
      if (categories.length > 0) {
        qb.andWhere(
          `(\n            (recipe.categories IS NOT NULL AND json_valid(recipe.categories) AND json_type(recipe.categories) = 'array' AND EXISTS (\n              SELECT 1 FROM json_each(recipe.categories) AS cat WHERE LOWER(cat.value) IN (:...categories)\n            ))\n            OR\n            (recipe.tags IS NOT NULL AND json_valid(recipe.tags) AND json_type(recipe.tags) = 'array' AND EXISTS (\n              SELECT 1 FROM json_each(recipe.tags) AS tag WHERE LOWER(tag.value) IN (:...categories)\n            ))\n          )`,
          { categories }
        );
      }
    }

    if (query.tags?.length) {
      const tags = expandFilterTerms(query.tags);
      if (tags.length > 0) {
        qb.andWhere(
          `(\n            (recipe.tags IS NOT NULL AND json_valid(recipe.tags) AND json_type(recipe.tags) = 'array' AND EXISTS (\n              SELECT 1 FROM json_each(recipe.tags) AS tag WHERE LOWER(tag.value) IN (:...tags)\n            ))\n            OR\n            (recipe.categories IS NOT NULL AND json_valid(recipe.categories) AND json_type(recipe.categories) = 'array' AND EXISTS (\n              SELECT 1 FROM json_each(recipe.categories) AS cat WHERE LOWER(cat.value) IN (:...tags)\n            ))\n          )`,
          { tags }
        );
      }
    }

    // Ingredient include filter
    if (query.includeIngredients?.length) {
      for (let i = 0; i < query.includeIngredients.length; i++) {
        const paramName = `includeIng${i}`;
        qb.andWhere(
          `EXISTS (SELECT 1 FROM ingredients ing WHERE ing."recipe_id" = recipe.id AND LOWER(ing.name) LIKE LOWER(:${paramName}))`,
          { [paramName]: `%${query.includeIngredients[i]}%` }
        );
      }
    }

    // Ingredient exclude filter
    if (query.excludeIngredients?.length) {
      for (let i = 0; i < query.excludeIngredients.length; i++) {
        const paramName = `excludeIng${i}`;
        qb.andWhere(
          `NOT EXISTS (SELECT 1 FROM ingredients ing WHERE ing."recipe_id" = recipe.id AND LOWER(ing.name) LIKE LOWER(:${paramName}))`,
          { [paramName]: `%${query.excludeIngredients[i]}%` }
        );
      }
    }

    // Nutritional filters
    const nutritionFilters = [
      { field: 'calories', min: query.minCalories, max: query.maxCalories },
      { field: 'protein', min: query.minProtein, max: query.maxProtein },
      { field: 'carbohydrates', min: query.minCarbohydrates, max: query.maxCarbohydrates },
      { field: 'fat', min: query.minFat, max: query.maxFat },
    ];

    for (const { field, min, max } of nutritionFilters) {
      if (min !== undefined) {
        qb.andWhere(
          `(recipe.nutrition IS NOT NULL AND json_valid(recipe.nutrition) AND CAST(json_extract(recipe.nutrition, '$.${field}') AS REAL) >= :min${field})`,
          { [`min${field}`]: min }
        );
      }
      if (max !== undefined) {
        qb.andWhere(
          `(recipe.nutrition IS NOT NULL AND json_valid(recipe.nutrition) AND CAST(json_extract(recipe.nutrition, '$.${field}') AS REAL) <= :max${field})`,
          { [`max${field}`]: max }
        );
      }
    }

    // Source filter
    if (query.source?.length) {
      const conditions: string[] = [];
      if (query.source.includes('ai-generated')) conditions.push('recipe."is_ai_generated" = 1');
      if (query.source.includes('imported'))
        conditions.push('(recipe."is_ai_generated" = 0 AND recipe."source_url" IS NOT NULL)');
      if (query.source.includes('manual'))
        conditions.push('(recipe."is_ai_generated" = 0 AND recipe."source_url" IS NULL)');
      if (conditions.length) qb.andWhere(`(${conditions.join(' OR ')})`);
    }

    const [data, total] = await qb.skip(skip).take(pageSize).getManyAndCount();
    const formattedData = data.map((r) => RecipeService.formatRecipeWithAuthor(r, showAuthor));

    return {
      data: formattedData,
      total,
      page,
      pageSize,
      totalPages: Math.ceil(total / pageSize),
    };
  }

  async findById(id: string, userId: string): Promise<RecipeInterface> {
    const recipe = await this.findRecipeById(id, userId);
    const settings = await SystemSettingsService.getSettings();
    const showAuthor = settings.sharedRecipes && settings.showRecipeAuthor;
    return RecipeService.formatRecipeWithAuthor(recipe, showAuthor);
  }

  private async findRecipeById(id: string, userId: string): Promise<Recipe> {
    const settings = await SystemSettingsService.getSettings();
    const sharedRecipes = settings.sharedRecipes;
    const showAuthor = settings.sharedRecipes && settings.showRecipeAuthor;
    const recipe = await this.recipeRepo.findOne({
      where: sharedRecipes ? { id } : { id, userId },
      relations: showAuthor ? ['ingredients', 'user'] : ['ingredients'],
      order: { ingredients: { order: 'ASC' } },
    });

    if (!recipe) {
      throw new AppError(404, 'Recipe not found');
    }
    return recipe;
  }

  /**
   * Owner-scoped lookup for mutations. The shared-recipe setting is a read
   * relaxation only: update/delete/bulk operations must never reach another
   * user's recipe, even when sharing is enabled.
   */
  private async findOwnedRecipeById(id: string, userId: string): Promise<Recipe> {
    const recipe = await this.recipeRepo.findOne({
      where: { id, userId },
      relations: ['ingredients'],
      order: { ingredients: { order: 'ASC' } },
    });

    if (!recipe) {
      throw new AppError(404, 'Recipe not found');
    }
    return recipe;
  }

  async update(id: string, userId: string, dto: RecipeUpdateDto): Promise<RecipeInterface> {
    // Mutations are strictly owner-scoped: shared-recipe read settings must
    // never allow updating another user's recipe.
    const recipe = await this.findOwnedRecipeById(id, userId);

    // Update recipe fields
    if (dto.title !== undefined) recipe.title = dto.title;
    if (dto.description !== undefined) recipe.description = dto.description;
    if (dto.servings !== undefined) recipe.servings = dto.servings;
    if (dto.prepTime !== undefined) recipe.prepTime = dto.prepTime;
    if (dto.cookTime !== undefined) recipe.cookTime = dto.cookTime;
    if (dto.difficulty !== undefined) recipe.difficulty = dto.difficulty;
    if (dto.imageUrl !== undefined) recipe.imageUrl = dto.imageUrl;
    if (dto.sourceUrl !== undefined) {
      assertSafeSourceUrl(dto.sourceUrl);
      recipe.sourceUrl = dto.sourceUrl;
    }
    if (dto.notes !== undefined) recipe.notes = dto.notes;
    if (dto.instructions !== undefined) recipe.instructions = dto.instructions;
    if (dto.categories !== undefined) recipe.categories = dto.categories;
    if (dto.tags !== undefined) {
      // Same normalization choke point as create — issue #170.
      const { tags } = await normalizeTagsForUser(userId, dto.tags);
      recipe.tags = tags;
    }
    if (dto.cuisine !== undefined) {
      // '' / null clears the field; unknown values normalize to null (dropped).
      recipe.cuisine = dto.cuisine ? normalizeCuisine(dto.cuisine) : null;
    }
    if (dto.nutrition !== undefined) recipe.nutrition = dto.nutrition;

    if (dto.prepTime !== undefined || dto.cookTime !== undefined) {
      recipe.totalTime = (recipe.prepTime || 0) + (recipe.cookTime || 0);
    }

    await this.recipeRepo.save(recipe);

    // Update ingredients if provided
    if (dto.ingredients !== undefined) {
      // Delete old ingredients
      await this.ingredientRepo.delete({ recipeId: id });

      // Create new ingredients
      if (dto.ingredients.length) {
        const ingredients = dto.ingredients.map((ing) =>
          this.ingredientRepo.create({
            recipeId: id,
            quantity: ing.quantity,
            unit: ing.unit,
            name: ing.name,
            notes: ing.notes,
            section: ing.section,
            originalText: ing.originalText,
            order: ing.order,
          })
        );
        await this.ingredientRepo.save(ingredients);
      }
    }

    return this.findById(id, userId);
  }

  async delete(id: string, userId: string): Promise<void> {
    // Owner-scoped: shared-recipe read settings must never allow deleting
    // another user's recipe.
    const recipe = await this.findOwnedRecipeById(id, userId);
    await this.recipeRepo.remove(recipe);
  }

  async bulkDelete(ids: string[], userId: string): Promise<number> {
    // Owner-scoped: shared-recipe read settings must never allow deleting
    // another user's recipes.
    const recipes = await this.recipeRepo.find({
      where: { id: In(ids), userId },
    });

    if (recipes.length === 0) {
      return 0;
    }

    await this.recipeRepo.remove(recipes);
    return recipes.length;
  }

  async getDistinctCategories(userId: string): Promise<string[]> {
    const sharedRecipes = await SystemSettingsService.isSharedRecipesEnabled();
    const recipes = await this.recipeRepo.find({
      where: sharedRecipes ? undefined : { userId },
      select: ['categories'],
    });

    const categories = new Set<string>();
    for (const r of recipes) {
      if (Array.isArray(r.categories)) {
        for (const cat of r.categories) {
          if (cat) categories.add(cat);
        }
      }
    }
    return Array.from(categories).sort();
  }

  async bulkUpdate(
    ids: string[],
    userId: string,
    updates: { tags?: string[]; categories?: string[] }
  ): Promise<number> {
    // Owner-scoped: shared-recipe read settings must never allow updating
    // another user's recipes.
    const recipes = await this.recipeRepo.find({
      where: { id: In(ids), userId },
    });

    if (recipes.length === 0) {
      return 0;
    }

    // Merge tags across every touched recipe first (one normalization pass
    // per user), then apply — issue #170. dedupeTags keeps the first-seen
    // spelling, so existing tags win over incoming duplicates; the cap is
    // enforced afterwards on the merged list.
    if (updates.tags !== undefined) {
      for (const recipe of recipes) {
        const merged = dedupeTags([...(recipe.tags || []), ...updates.tags]);
        recipe.tags = merged.slice(0, MAX_TAGS_PER_RECIPE);
      }
      // Bulk tag adds go through the taxonomy escape hatch too.
      await ensureTaxonomyEntries(userId, updates.tags, 'tag').catch(() => undefined);
    }
    if (updates.categories !== undefined) {
      for (const recipe of recipes) {
        // Merge categories (add new ones, keep existing)
        const existingCategories = recipe.categories || [];
        recipe.categories = Array.from(new Set([...existingCategories, ...updates.categories]));
      }
    }

    await this.recipeRepo.save(recipes);
    return recipes.length;
  }

  async getReviewQueue(userId: string): Promise<RecipeInterface[]> {
    const recipes = await this.recipeRepo.find({
      where: { userId, importStatus: RecipeImportStatus.REVIEW_REQUIRED },
      relations: ['ingredients'],
      order: { createdAt: 'DESC' },
    });
    return recipes.map(r => RecipeService.formatRecipeWithAuthor(r, false));
  }

  async confirmImport(id: string, userId: string): Promise<RecipeInterface> {
    // Owner-scoped: shared-recipe read settings must never allow confirming
    // another user's pending import.
    const recipe = await this.findOwnedRecipeById(id, userId);
    recipe.importStatus = RecipeImportStatus.CONFIRMED;
    await this.recipeRepo.save(recipe);
    return this.findById(id, userId);
  }

  /**
   * In-place repair of an imported recipe — issue #20.
   *
   * Applies field edits without re-importing, then re-evaluates the import
   * confidence report. A repaired recipe that now passes evaluation is
   * automatically promoted out of the review queue.
   */
  async repairImport(id: string, userId: string, dto: RecipeRepairDto): Promise<RecipeInterface> {
    // Repairs are strictly owner-scoped: shared-recipe read settings must
    // never allow repairing another user's recipe.
    const recipe = await this.recipeRepo.findOne({ where: { id, userId } });
    if (!recipe) {
      throw new AppError(404, 'Recipe not found');
    }

    if (dto.title !== undefined) {
      if (!dto.title.trim()) {
        throw new AppError(400, 'Title cannot be empty');
      }
      recipe.title = dto.title.trim();
    }
    if (dto.description !== undefined) recipe.description = dto.description;
    if (dto.servings !== undefined) recipe.servings = dto.servings;
    if (dto.prepTime !== undefined) recipe.prepTime = dto.prepTime;
    if (dto.cookTime !== undefined) recipe.cookTime = dto.cookTime;
    if (dto.difficulty !== undefined) recipe.difficulty = dto.difficulty;
    if (dto.instructions !== undefined) recipe.instructions = dto.instructions;
    if (dto.prepTime !== undefined || dto.cookTime !== undefined) {
      recipe.totalTime = (recipe.prepTime || 0) + (recipe.cookTime || 0);
    }

    if (dto.ingredients !== undefined) {
      await this.ingredientRepo.delete({ recipeId: id });
      if (dto.ingredients.length) {
        const ingredients = dto.ingredients.map((ing, index) =>
          this.ingredientRepo.create({
            recipeId: id,
            quantity: ing.quantity,
            unit: ing.unit,
            name: ing.name,
            notes: ing.notes,
            section: ing.section,
            originalText: ing.originalText,
            order: ing.order ?? index,
          })
        );
        await this.ingredientRepo.save(ingredients);
      }
    }

    // The recipe entity was loaded without relations, so save() will not
    // cascade stale ingredient entities back into the database.
    await this.recipeRepo.save(recipe);

    // Re-evaluate confidence so the review queue reflects the repair.
    const ingredients = await this.ingredientRepo.find({ where: { recipeId: id } });
    const report = importConfidenceService.evaluate(recipe, ingredients);
    recipe.importConfidence = report;
    if (report.status === RecipeImportStatus.CONFIRMED) {
      recipe.importStatus = RecipeImportStatus.CONFIRMED;
    } else {
      recipe.importStatus = RecipeImportStatus.REVIEW_REQUIRED;
    }
    await this.recipeRepo.save(recipe);

    return this.findById(id, userId);
  }

  /**
   * Pre-import duplicate detection — issue #20.
   *
   * Matches on exact source URL first, then on normalized title
   * (case/whitespace-insensitive). Returns the matched recipe so the import
   * flow can warn the user before creating a second copy.
   */
  async checkDuplicate(userId: string, request: DuplicateCheckRequest): Promise<DuplicateCheckResult> {
    const sourceUrl = request.sourceUrl?.trim();
    if (sourceUrl) {
      const byUrl = await this.recipeRepo.findOne({
        where: { userId, sourceUrl },
        select: ['id', 'title', 'sourceUrl'],
      });
      if (byUrl) {
        return { duplicate: true, recipe: { id: byUrl.id, title: byUrl.title, sourceUrl: byUrl.sourceUrl }, matchedBy: 'sourceUrl' };
      }
    }

    const title = request.title?.trim().toLowerCase().replace(/\s+/g, ' ');
    if (title) {
      const candidates = await this.recipeRepo.find({
        where: { userId },
        select: ['id', 'title', 'sourceUrl'],
      });
      const byTitle = candidates.find(
        (r) => (r.title || '').trim().toLowerCase().replace(/\s+/g, ' ') === title
      );
      if (byTitle) {
        return { duplicate: true, recipe: { id: byTitle.id, title: byTitle.title, sourceUrl: byTitle.sourceUrl }, matchedBy: 'title' };
      }
    }

    return { duplicate: false };
  }

  // ── Failed-import retry queue — issue #20 ─────────────────────────────

  async getFailedImports(userId: string): Promise<FailedImport[]> {
    return this.failedImportRepo.find({
      where: { userId },
      order: { createdAt: 'DESC' },
    });
  }

  async recordFailedImport(
    userId: string,
    sourceType: FailedImportSourceType,
    sourceRef: string | null,
    errorMessage: string
  ): Promise<FailedImport> {
    // Truncate stored source refs so a huge paste cannot bloat the table.
    const ref = sourceRef ? sourceRef.slice(0, 2000) : null;
    const entry = this.failedImportRepo.create({
      userId,
      sourceType,
      sourceRef: ref,
      errorMessage: errorMessage.slice(0, 1000),
      retryCount: 0,
    });
    return this.failedImportRepo.save(entry);
  }

  async findFailedImport(id: string, userId: string): Promise<FailedImport> {
    const entry = await this.failedImportRepo.findOne({ where: { id, userId } });
    if (!entry) {
      throw new AppError(404, 'Failed import not found');
    }
    return entry;
  }

  async incrementRetryCount(id: string): Promise<void> {
    await this.failedImportRepo.increment({ id }, 'retryCount', 1);
  }

  async deleteFailedImport(id: string, userId: string): Promise<void> {
    const result = await this.failedImportRepo.delete({ id, userId });
    if (!result.affected) {
      throw new AppError(404, 'Failed import not found');
    }
  }
}
