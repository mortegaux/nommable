import { Response, NextFunction } from 'express';
import { AuthRequest, AppError } from '../middleware';
import { RecipeService } from '../../services/recipe';
import { ScraperService } from '../../services/scraper';
import { logger } from '../../utils/logger';
import { WebhookService } from '../../services/webhook/webhook.service';
import {
  AIService,
  sendAIUnavailable,
  AI_KEY_REQUIRED_CODE,
  AI_OUT_OF_CREDITS_CODE,
  AI_OUT_OF_CREDITS_MESSAGE,
  providerError,
} from '../../services/ai';
import { RecipeCategorizerService } from '../../services/recipe/recipe-categorizer.service';
import { RatingService } from '../../services/rating/rating.service';
import { processImage } from '../../utils/image-processor';
import { parseFraction } from '../../utils/fraction-parser';
import { ImageInput } from '../../services/ai/types';
import { RecipeView } from '../../db/entities/RecipeView';
import { AppDataSource } from '../../db/data-source';
import { SuggestionService } from '../../services/suggestion/suggestion.service';
import { CollectionService } from '../../services/collection/collection.service';
import { ImageStorageService } from '../../services/image-storage.service';
import { SystemSettingsService } from '../../services/settings/system-settings.service';
import { Recipe as RecipeInterface, RecipeCreateDto } from '@nommable/shared';

/** Valid values for the `source` list filter on GET /recipes. */
const RECIPE_SOURCES = ['manual', 'imported', 'ai-generated'] as const;
type RecipeSource = (typeof RECIPE_SOURCES)[number];

/** Error message that works for any thrown value (catch variables are `unknown`). */
function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

/** Ingredient shape arriving in a request body (quantities may be fraction strings). */
interface IncomingIngredient {
  quantity?: number | string | null;
  [key: string]: unknown;
}

/** Error shape carried by AI/provider failures (AppError or a plain object). */
type StatusCodedError = Error & { statusCode?: number; code?: string };

export class RecipeController {
  private recipeService = new RecipeService();
  private scraperService = new ScraperService();
  private ratingService = new RatingService();
  private suggestionService = new SuggestionService();
  private collectionService = new CollectionService();
  private viewRepo = AppDataSource.getRepository(RecipeView);

  private async recordView(userId: string, recipeId: string): Promise<void> {
    const existing = await this.viewRepo.findOne({ where: { userId, recipeId } });
    if (existing) {
      await this.viewRepo.save(existing); // @UpdateDateColumn auto-updates viewedAt
    } else {
      await this.viewRepo.save(this.viewRepo.create({ userId, recipeId }));
    }
  }

  async create(req: AuthRequest, res: Response, next: NextFunction) {
    try {
      const recipeData = req.body;

      // Parse ingredient quantities (handles fractions like \"1/3\", \"2 1/2\")
      if (recipeData.ingredients) {
        recipeData.ingredients = (recipeData.ingredients as IncomingIngredient[]).map(
          (ing) => ({
            ...ing,
            quantity: parseFraction(ing.quantity),
          })
        );
      }

      // Auto-categorize if not already categorized
      if (!recipeData.categories || recipeData.categories.length === 0 || !recipeData.tags || recipeData.tags.length === 0) {
        const { categories, tags } = RecipeCategorizerService.autoCategorizRecipe(recipeData);
        if (!recipeData.categories || recipeData.categories.length === 0) {
          recipeData.categories = categories;
        }
        if (!recipeData.tags || recipeData.tags.length === 0) {
          recipeData.tags = tags;
        }
      }

      const recipe = await this.recipeService.create(req.userId!, recipeData);
      void WebhookService.emit(req.userId!, 'recipe.created', {
        id: recipe.id,
        title: recipe.title,
      });
      res.status(201).json(recipe);
    } catch (error) {
      next(error);
    }
  }

  async findAll(req: AuthRequest, res: Response, next: NextFunction) {
    try {
      const rawQuery = req.query as Record<string, unknown>;
      const {
        page,
        pageSize,
        sortBy,
        sortOrder,
        query,
        difficulty,
        maxPrepTime,
        maxCookTime,
        minCalories,
        maxCalories,
        minProtein,
        maxProtein,
        minCarbohydrates,
        maxCarbohydrates,
        minFat,
        maxFat,
      } = rawQuery as Record<string, string | undefined>;

      const parseArrayParam = (key: string): string[] | undefined => {
        const val = rawQuery[key] !== undefined ? rawQuery[key] : rawQuery[`${key}[]`];
        if (!val) return undefined;
        const items = (Array.isArray(val) ? val : [val])
          .flatMap((v) => String(v).split(','))
          .map((s) => s.trim())
          .filter(Boolean);
        return items.length > 0 ? items : undefined;
      };

      const searchQuery = {
        page: page ? parseInt(page, 10) : undefined,
        pageSize: pageSize ? parseInt(pageSize, 10) : undefined,
        sortBy,
        sortOrder: sortOrder as 'asc' | 'desc' | undefined,
        query,
        categories: parseArrayParam('categories'),
        tags: parseArrayParam('tags'),
        difficulty: difficulty as 'easy' | 'medium' | 'hard' | undefined,
        maxPrepTime: maxPrepTime ? parseInt(maxPrepTime, 10) : undefined,
        maxCookTime: maxCookTime ? parseInt(maxCookTime, 10) : undefined,
        includeIngredients: parseArrayParam('includeIngredients'),
        excludeIngredients: parseArrayParam('excludeIngredients'),
        minCalories: minCalories ? parseFloat(minCalories) : undefined,
        maxCalories: maxCalories ? parseFloat(maxCalories) : undefined,
        minProtein: minProtein ? parseFloat(minProtein) : undefined,
        maxProtein: maxProtein ? parseFloat(maxProtein) : undefined,
        minCarbohydrates: minCarbohydrates ? parseFloat(minCarbohydrates) : undefined,
        maxCarbohydrates: maxCarbohydrates ? parseFloat(maxCarbohydrates) : undefined,
        minFat: minFat ? parseFloat(minFat) : undefined,
        maxFat: maxFat ? parseFloat(maxFat) : undefined,
        source: parseArrayParam('source')?.filter(
          (s): s is RecipeSource => (RECIPE_SOURCES as readonly string[]).includes(s)
        ),
      };

      const result = await this.recipeService.findAll(req.userId!, searchQuery);
      res.json(result);
    } catch (error) {
      next(error);
    }
  }

  async getCategories(req: AuthRequest, res: Response, next: NextFunction) {
    try {
      const categories = await this.recipeService.getDistinctCategories(req.userId!);
      res.json(categories);
    } catch (error) {
      next(error);
    }
  }

  async findById(req: AuthRequest, res: Response, next: NextFunction) {
    try {
      const recipe = await this.recipeService.findById(req.params.id, req.userId!);
      const userRating = await this.ratingService.getUserRating(req.userId!, req.params.id);
      const isFavorite = await this.collectionService.isFavorite(req.userId!, req.params.id);
      this.recordView(req.userId!, req.params.id).catch(() => {});
      res.json({ ...recipe, userRating, isFavorite });
    } catch (error) {
      next(error);
    }
  }

  async getRecentlyViewed(req: AuthRequest, res: Response, next: NextFunction) {
    try {
      const limit = parseInt(req.query.limit as string) || 10;
      const showAuthor = await SystemSettingsService.isShowRecipeAuthorEnabled();
      const views = await this.viewRepo.find({
        where: { userId: req.userId! },
        relations: { recipe: { ingredients: true, ...(showAuthor ? { user: true } : {}) } },
        order: { viewedAt: 'DESC' },
        take: Math.min(limit, 20),
      });
      const recipes = views
        .map((v) => v.recipe)
        .filter(Boolean)
        .map((r) => RecipeService.formatRecipeWithAuthor(r, showAuthor));
      res.json(recipes);
    } catch (error) {
      next(error);
    }
  }

  async getSuggestions(req: AuthRequest, res: Response, next: NextFunction) {
    try {
      const limit = parseInt(req.query.limit as string) || 6;
      const suggestions = await this.suggestionService.getSuggestions(req.userId!, limit);
      res.json(suggestions);
    } catch (error) {
      next(error);
    }
  }

  async rate(req: AuthRequest, res: Response, next: NextFunction) {
    try {
      const { rating } = req.body;

      if (typeof rating !== 'number' || rating < 1 || rating > 5 || !Number.isInteger(rating)) {
        return res.status(400).json({ error: 'Rating must be an integer between 1 and 5' });
      }

      const result = await this.ratingService.rate(req.userId!, req.params.id, rating);
      res.json(result);
    } catch (error) {
      next(error);
    }
  }

  async unrate(req: AuthRequest, res: Response, next: NextFunction) {
    try {
      await this.ratingService.unrate(req.userId!, req.params.id);
      res.status(204).send();
    } catch (error) {
      next(error);
    }
  }

  async update(req: AuthRequest, res: Response, next: NextFunction) {
    try {
      const recipeData = req.body;

      // Parse ingredient quantities (handles fractions like \"1/3\", \"2 1/2\")
      if (recipeData.ingredients) {
        recipeData.ingredients = (recipeData.ingredients as IncomingIngredient[]).map(
          (ing) => ({
            ...ing,
            quantity: parseFraction(ing.quantity),
          })
        );
      }

      const recipe = await this.recipeService.update(req.params.id, req.userId!, recipeData);
      res.json(recipe);
    } catch (error) {
      next(error);
    }
  }

  async delete(req: AuthRequest, res: Response, next: NextFunction) {
    try {
      await this.recipeService.delete(req.params.id, req.userId!);
      res.status(204).send();
    } catch (error) {
      next(error);
    }
  }

  async importFromUrl(req: AuthRequest, res: Response, next: NextFunction) {
    try {
      const { url } = req.body;
      if (!url || typeof url !== 'string' || !url.trim().startsWith('http')) {
        throw new AppError(400, 'A valid recipe URL (http/https) is required');
      }

      const scrapedData = await this.scraperService.scrapeRecipe(url.trim());

      // Download and store scraped recipe image locally in unified recipe image storage
      if (scrapedData.imageUrl) {
        scrapedData.imageUrl = await ImageStorageService.localizeExternalImage(scrapedData.imageUrl);
      }

      const recipe = await this.recipeService.create(req.userId!, {
        ...scrapedData,
        sourceUrl: url.trim(),
      } as RecipeCreateDto);
      res.status(201).json(recipe);
    } catch (error: unknown) {
      const message = errorMessage(error);
      // Failed URL imports land in the retry queue — issue #20.
      await this.recipeService
        .recordFailedImport(req.userId!, 'url', typeof req.body?.url === 'string' ? req.body.url.trim() : null, message || 'Failed to import recipe from URL')
        .catch(() => undefined);
      if (error instanceof AppError) {
        next(error);
      } else {
        next(new AppError(422, message || 'Failed to import recipe from URL'));
      }
    }
  }

  async generateWithAI(req: AuthRequest, res: Response, next: NextFunction) {
    try {
      const resolution = await AIService.resolveProvider(req.userId);

      if (!resolution.ok) {
        return sendAIUnavailable(res, resolution);
      }

      const provider = resolution.provider;

      const { prompt, ingredients, dietary, cuisine, servings } = req.body;

      const generatedRecipe = await provider
        .generateRecipe(prompt, {
          ingredients,
          dietary,
          cuisine,
          servings,
        })
        .catch((err) => {
          throw providerError(err);
        });

      // Auto-categorize the AI-generated recipe if needed
      const { categories, tags } = RecipeCategorizerService.autoCategorizRecipe(generatedRecipe);

      const recipe = await this.recipeService.create(
        req.userId!,
        {
          // AIGeneratedRecipe.cuisine is free text from the model;
          // RecipeService.create normalizes it against the curated enum
          // (unknown values are dropped) — issue #170.
          ...generatedRecipe,
          categories: generatedRecipe.categories || categories,
          tags: generatedRecipe.tags || tags,
          ingredients: generatedRecipe.ingredients.map((ing, index) => ({
            ...ing,
            quantity: parseFraction(ing.quantity),
            order: index,
          })),
        } as RecipeCreateDto,
        true
      );

      // Auto-generate recipe image with AI if requested
      if (req.body.generateImage) {
        try {
          const { imageUrl } = await AIService.generateAndSaveRecipeImage({
            recipeId: recipe.id,
            title: recipe.title,
            description: recipe.description,
            cuisine,
            userId: req.userId,
          });
          recipe.imageUrl = imageUrl;
        } catch (imgErr: unknown) {
          console.warn('Failed to auto-generate image for AI recipe:', imgErr);
          const message = String(errorMessage(imgErr) || 'Failed to generate recipe image');
          (recipe as RecipeInterface & { imageError?: string }).imageError =
            message.length > 300 ? `${message.slice(0, 300)}…` : message;
        }
      }

      await AIService.consumeManagedCredit(req.userId);
      res.status(201).json(recipe);
    } catch (error) {
      next(error);
    }
  }

  async enhanceWithAI(req: AuthRequest, res: Response, next: NextFunction) {
    try {
      const resolution = await AIService.resolveProvider(req.userId);

      if (!resolution.ok) {
        return sendAIUnavailable(res, resolution);
      }

      const provider = resolution.provider;

      const recipe = await this.recipeService.findById(req.params.id, req.userId!);
      const { enhancementType } = req.body;

      const enhancement = await provider
        .enhanceRecipe(recipe, enhancementType)
        .catch((err) => {
          throw providerError(err);
        });

      await AIService.consumeManagedCredit(req.userId);

      // Strip markdown code fences if the AI wrapped the JSON in them
      const cleaned = enhancement.replace(/^```(?:json)?\\s*\\n?/i, '').replace(/\\n?```\\s*$/, '').trim();

      // Parse the AI response into the structured format the frontend expects
      try {
        const parsed = JSON.parse(cleaned);
        res.json(parsed);
      } catch {
        // Fallback: if the AI didn't return valid JSON, structure it ourselves
        if (enhancementType === 'improve_instructions') {
          const lines = enhancement.split('\\n').map((l: string) => l.replace(/^\\d+[.)]\\s*/, '').trim()).filter(Boolean);
          res.json({ improvedInstructions: lines });
        } else if (enhancementType === 'add_tips') {
          const lines = enhancement.split('\\n').map((l: string) => l.replace(/^[-•*]\\s*/, '').trim()).filter(Boolean);
          res.json({ tips: lines });
        } else if (enhancementType === 'optimize_ingredients') {
          const lines = enhancement.split('\\n').filter((l: string) => l.trim());
          const optimizations = lines.map((line: string) => ({
            original: '',
            suggestion: line.replace(/^[-•*]\\s*/, '').trim(),
            reason: '',
          }));
          res.json({ optimizations });
        } else {
          res.json({ enhancement });
        }
      }
    } catch (error) {
      next(error);
    }
  }

  async uploadImage(req: AuthRequest, res: Response, next: NextFunction) {
    try {
      if (!req.file) {
        return res.status(400).json({ error: 'No image file provided' });
      }

      // Persist uploaded file in unified ImageStorageService (disk + PostgreSQL backup)
      const imageUrl = await ImageStorageService.persistUploadedDiskFile(
        'recipes',
        req.file.path,
        req.file.filename,
        req.file.mimetype
      );

      // If recipe ID is provided, update the recipe with the image
      if (req.params.id) {
        const recipe = await this.recipeService.update(req.params.id as string, req.userId!, {
          imageUrl,
        });
        return res.json({ imageUrl, recipe });
      }

      // Otherwise, just return the image URL for use during recipe creation
      res.json({ imageUrl });
    } catch (error) {
      next(error);
    }
  }

  async generateImage(req: AuthRequest, res: Response, _next: NextFunction) {
    try {
      // Image generation doesn't go through resolveProvider, so apply the
      // managed credit gate explicitly.
      const creditState = await AIService.getManagedCreditState(req.userId);
      if (creditState.metered && creditState.balance <= 0) {
        return res
          .status(402)
          .json({ error: AI_OUT_OF_CREDITS_MESSAGE, code: AI_OUT_OF_CREDITS_CODE });
      }

      const { prompt, title, description, cuisine, model } = req.body || {};
      const recipeId = req.params.id ? (req.params.id as string) : undefined;

      const result = await AIService.generateAndSaveRecipeImage({
        recipeId,
        title,
        description,
        cuisine,
        customPrompt: prompt,
        model,
        userId: req.userId,
      });

      await AIService.consumeManagedCredit(req.userId);
      res.json(result);
    } catch (err: unknown) {
      logger.error({ err }, 'Recipe image generation error');
      const e = err instanceof Error ? (err as StatusCodedError) : undefined;
      const status = e?.statusCode || 500;
      res.status(status).json({
        error: e?.message || 'Failed to generate recipe image with AI',
        ...(e?.code
          ? { code: e.code }
          : status === 403
            ? { code: AI_KEY_REQUIRED_CODE }
            : {}),
      });
    }
  }

  async extractFromImages(req: AuthRequest, res: Response, next: NextFunction) {
    try {
      const resolution = await AIService.resolveProvider(req.userId);

      if (!resolution.ok) {
        return sendAIUnavailable(res, resolution);
      }

      const provider = resolution.provider;

      if (!req.files || (req.files as Express.Multer.File[]).length === 0) {
        return res.status(400).json({ error: 'No files provided' });
      }

      const files = req.files as Express.Multer.File[];

      // Validate file count (max 5)
      if (files.length > 5) {
        return res.status(400).json({ error: 'Maximum 5 files allowed' });
      }

      const images: ImageInput[] = [];

      // Process each file
      for (const file of files) {
        const mimeType = file.mimetype;

        // Handle image files only
        if (mimeType.startsWith('image/')) {
          // Skip canvas validation for HEIC/HEIF files as canvas doesn't support them
          // AI providers (Google, OpenAI, Anthropic) can handle HEIC directly
          if (mimeType === 'image/heic' || mimeType === 'image/heif' ||
              mimeType === 'image/heic-sequence' || mimeType === 'image/heif-sequence') {
            images.push({
              data: file.buffer,
              mimeType: 'image/jpeg', // Tell AI provider to treat as JPEG for best compatibility
            });
          } else {
            const processedImage = await processImage(file.buffer, mimeType);
            images.push({
              data: processedImage.data,
              mimeType: processedImage.mimeType,
            });
          }
        } else {
          return res.status(400).json({
            error: `Unsupported file type: ${mimeType}. Only image files are supported.`
          });
        }
      }

      // Extract recipe using AI vision
      const generatedRecipe = await provider
        .extractRecipeFromImages(images)
        .catch((err) => {
          throw providerError(err);
        });

      // Auto-categorize the extracted recipe if needed
      const { categories, tags } = RecipeCategorizerService.autoCategorizRecipe(generatedRecipe);

      // Return the extracted recipe data for preview/editing
      // Don't save it yet - let the user review and edit first
      await AIService.consumeManagedCredit(req.userId);
      res.json({
        ...generatedRecipe,
        categories: generatedRecipe.categories || categories,
        tags: generatedRecipe.tags || tags,
        ingredients: generatedRecipe.ingredients?.map((ing, index) => ({
          ...ing,
          order: index,
        })) || [],
      });
    } catch (error: unknown) {
      const message = errorMessage(error);
      // Failed image imports land in the retry queue (no source ref: binary
      // payloads are not stored) — issue #20.
      await this.recipeService
        .recordFailedImport(req.userId!, 'image', null, message || 'Failed to extract recipe from image')
        .catch(() => undefined);
      // Check if it's an Ollama unsupported error
      if (message.includes('not supported with Ollama')) {
        return res.status(400).json({
          error: 'Image-based recipe extraction requires OpenAI (GPT-4 Vision), Anthropic (Claude 3+), or Google (Gemini). Ollama does not support vision capabilities.',
        });
      }
      next(error);
    }
  }

  async extractFromText(req: AuthRequest, res: Response, next: NextFunction) {
    try {
      const { text } = req.body || {};

      if (!text || typeof text !== 'string' || !text.trim()) {
        return res.status(400).json({ error: 'Please paste recipe text to extract' });
      }

      // Per-user callers without a key get the standard 403 rather than a
      // silent downgrade to the heuristic parser, and metered callers out of
      // credits get the standard 402. Only a genuinely unconfigured instance
      // falls through to the heuristic parser inside the service.
      const resolution = await AIService.resolveProvider(req.userId);
      if (!resolution.ok && resolution.reason !== 'not-configured') {
        return sendAIUnavailable(res, resolution);
      }

      const generatedRecipe = await AIService.extractRecipeFromText(text.trim(), req.userId);

      // Auto-categorize the extracted recipe if needed
      const { categories, tags } = RecipeCategorizerService.autoCategorizRecipe(generatedRecipe);

      res.json({
        ...generatedRecipe,
        // Carry the raw pasted text through so the saved recipe keeps a
        // source snapshot for side-by-side import review — issue #20.
        sourceSnapshot: text.trim(),
        categories: generatedRecipe.categories?.length ? generatedRecipe.categories : categories,
        tags: generatedRecipe.tags?.length ? generatedRecipe.tags : tags,
        ingredients:
          generatedRecipe.ingredients?.map((ing, index) => ({
            ...ing,
            quantity: typeof ing.quantity === 'number' ? ing.quantity : parseFraction(ing.quantity),
            order: index,
          })) || [],
      });
    } catch (error: unknown) {
      // Failed text imports land in the retry queue — issue #20.
      await this.recipeService
        .recordFailedImport(req.userId!, 'text', (req.body?.text || '').trim() || null, errorMessage(error) || 'Failed to extract recipe from text')
        .catch(() => undefined);
      next(error);
    }
  }

  async detectIngredientsFromImage(req: AuthRequest, res: Response, next: NextFunction) {
    try {
      const resolution = await AIService.resolveProvider(req.userId);

      if (!resolution.ok) {
        return sendAIUnavailable(res, resolution);
      }

      const provider = resolution.provider;

      if (!req.file) {
        return res.status(400).json({ error: 'No image file provided' });
      }

      const file = req.file;
      const mimeType = file.mimetype;

      // Handle image files only
      if (!mimeType.startsWith('image/')) {
        return res.status(400).json({
          error: `Unsupported file type: ${mimeType}. Only image files are supported.`
        });
      }

      // For HEIC/HEIF files, tell AI provider to treat as JPEG for best compatibility
      const effectiveMimeType = (mimeType === 'image/heic' || mimeType === 'image/heif' ||
                                  mimeType === 'image/heic-sequence' || mimeType === 'image/heif-sequence')
        ? 'image/jpeg'
        : mimeType;

      // Use the buffer directly from multer memory storage
      const ingredients = await provider
        .extractIngredientsFromImage({
          data: file.buffer,
          mimeType: effectiveMimeType,
        })
        .catch((err) => {
          throw providerError(err);
        });

      await AIService.consumeManagedCredit(req.userId);
      res.json({ ingredients });
    } catch (error: unknown) {
      const message = errorMessage(error);
      // Check if it's an Ollama unsupported error
      if (message.includes('vision AI') || message.includes('vision capabilities')) {
        return res.status(400).json({
          error: 'Ingredient detection requires vision AI (OpenAI, Anthropic, or Google). Ollama does not support vision capabilities.',
        });
      }
      next(error);
    }
  }

  async bulkDelete(req: AuthRequest, res: Response, next: NextFunction) {
    try {
      const { ids } = req.body;

      if (!Array.isArray(ids) || ids.length === 0) {
        return res.status(400).json({ error: 'No recipe IDs provided' });
      }

      const deletedCount = await this.recipeService.bulkDelete(ids, req.userId!);
      res.json({ deletedCount, message: `${deletedCount} recipe(s) deleted successfully` });
    } catch (error) {
      next(error);
    }
  }

  async bulkUpdate(req: AuthRequest, res: Response, next: NextFunction) {
    try {
      const { ids, tags, categories } = req.body;

      if (!Array.isArray(ids) || ids.length === 0) {
        return res.status(400).json({ error: 'No recipe IDs provided' });
      }

      if (!tags && !categories) {
        return res.status(400).json({ error: 'No updates provided (tags or categories)' });
      }

      const updatedCount = await this.recipeService.bulkUpdate(ids, req.userId!, { tags, categories });
      res.json({ updatedCount, message: `${updatedCount} recipe(s) updated successfully` });
    } catch (error) {
      next(error);
    }
  }

  async getReviewQueue(req: AuthRequest, res: Response, next: NextFunction) {
    try {
      const queue = await this.recipeService.getReviewQueue(req.userId!);
      res.json(queue);
    } catch (error) {
      next(error);
    }
  }

  async confirmImport(req: AuthRequest, res: Response, next: NextFunction) {
    try {
      const recipe = await this.recipeService.confirmImport(req.params.id, req.userId!);
      res.json(recipe);
    } catch (error) {
      next(error);
    }
  }

  /** In-place repair of an imported recipe — issue #20. */
  async repairImport(req: AuthRequest, res: Response, next: NextFunction) {
    try {
      const recipe = await this.recipeService.repairImport(req.params.id, req.userId!, req.body || {});
      res.json(recipe);
    } catch (error) {
      next(error);
    }
  }

  /** Pre-import duplicate detection — issue #20. */
  async checkDuplicate(req: AuthRequest, res: Response, next: NextFunction) {
    try {
      const result = await this.recipeService.checkDuplicate(req.userId!, req.body || {});
      res.json(result);
    } catch (error) {
      next(error);
    }
  }

  /** Failed-import retry queue — issue #20. */
  async getFailedImports(req: AuthRequest, res: Response, next: NextFunction) {
    try {
      const entries = await this.recipeService.getFailedImports(req.userId!);
      res.json(entries);
    } catch (error) {
      next(error);
    }
  }

  async deleteFailedImport(req: AuthRequest, res: Response, next: NextFunction) {
    try {
      await this.recipeService.deleteFailedImport(req.params.id, req.userId!);
      res.status(204).end();
    } catch (error) {
      next(error);
    }
  }

  /**
   * Retry a failed import — issue #20.
   *
   * Re-runs the original capture based on the stored source ref:
   * - url: re-scrape and create the recipe
   * - text: re-run AI/heuristic extraction and create the recipe
   * - image: not retryable server-side (binary payloads are not stored);
   *   the user must re-upload
   */
  async retryFailedImport(req: AuthRequest, res: Response, next: NextFunction) {
    try {
      const entry = await this.recipeService.findFailedImport(req.params.id, req.userId!);

      if (entry.sourceType === 'image') {
        throw new AppError(400, 'Image imports cannot be retried automatically. Please re-upload the image.');
      }
      if (!entry.sourceRef) {
        throw new AppError(400, 'This failed import has no stored source to retry from.');
      }

      await this.recipeService.incrementRetryCount(entry.id);

      try {
        let recipe;
        if (entry.sourceType === 'url') {
          const scrapedData = await this.scraperService.scrapeRecipe(entry.sourceRef);
          if (scrapedData.imageUrl) {
            scrapedData.imageUrl = await ImageStorageService.localizeExternalImage(scrapedData.imageUrl);
          }
          recipe = await this.recipeService.create(
            req.userId!,
            { ...scrapedData, sourceUrl: entry.sourceRef } as RecipeCreateDto
          );
        } else {
          // text
          const generatedRecipe = await AIService.extractRecipeFromText(entry.sourceRef, req.userId!);
          const { categories, tags } = RecipeCategorizerService.autoCategorizRecipe(generatedRecipe);
          recipe = await this.recipeService.create(
            req.userId!,
            {
              // Free-text cuisine from extraction is normalized by the
              // service against the curated enum (issue #170).
              ...generatedRecipe,
              categories: generatedRecipe.categories?.length ? generatedRecipe.categories : categories,
              tags: generatedRecipe.tags?.length ? generatedRecipe.tags : tags,
              ingredients: generatedRecipe.ingredients.map((ing, index) => ({
                ...ing,
                order: index,
              })),
            } as RecipeCreateDto,
            true
          );
        }

        // Success: drop the queue entry and return the new recipe.
        await this.recipeService.deleteFailedImport(entry.id, req.userId!);
        res.status(201).json(recipe);
      } catch (retryError: unknown) {
        // Failure again: refresh the error message so the queue says what
        // could not be read this time.
        const message = errorMessage(retryError) || 'Import failed again';
        await this.recipeService.deleteFailedImport(entry.id, req.userId!).catch(() => undefined);
        await this.recipeService.recordFailedImport(req.userId!, entry.sourceType, entry.sourceRef, message);
        throw new AppError(422, message);
      }
    } catch (error) {
      next(error);
    }
  }
}
