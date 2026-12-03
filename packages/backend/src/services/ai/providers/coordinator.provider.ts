import type {
  AIGeneratedRecipe,
  AISubstitutionSuggestion,
  ScannedPantryItem,
} from '@nommable/shared';
import type { CoordinatorClient } from '../../coordinator/coordinator.client';
import type {
  IAIProvider,
  ImageInput,
  MealPlanGenerationOptions,
  MealPlanSuggestion,
  RecipeGenerationOptions,
} from '../types';

function extractJson<T>(raw: string): T {
  const trimmed = raw.trim();
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenced?.[1]?.trim() ?? trimmed;
  return JSON.parse(candidate) as T;
}

export class CoordinatorAIProvider implements IAIProvider {
  constructor(
    private readonly externalUserId: string,
    private readonly client: CoordinatorClient,
    private readonly provider: 'openai' | 'anthropic' | 'google' | 'openrouter' = 'google',
    private readonly model: string = 'gemini-2.5-flash'
  ) {}

  private async chat(system: string, user: string, maxTokens = 2048): Promise<string> {
    const res = await this.client.proxyChat({
      externalUserId: this.externalUserId,
      provider: this.provider,
      model: this.model,
      messages: [
        { role: 'system', content: system },
        { role: 'user', content: user },
      ],
      maxTokens,
      temperature: 0.4,
    });
    return res.content;
  }

  async testConnection(): Promise<{ success: boolean; message: string }> {
    try {
      await this.client.getAccount(this.externalUserId);
      return { success: true, message: 'Connected to Nommable Coordinator gateway' };
    } catch (err) {
      return {
        success: false,
        message: err instanceof Error ? err.message : 'Coordinator connection failed',
      };
    }
  }

  async generateRecipe(
    prompt: string,
    options?: RecipeGenerationOptions
  ): Promise<AIGeneratedRecipe> {
    const system =
      'You are a culinary assistant. Return ONLY valid JSON matching: { "title": string, "description": string, "servings": number, "prepTime": number, "cookTime": number, "ingredients": [{ "name": string, "amount": string, "unit": string }], "instructions": string[], "tags": string[] }.';
    const user = `Create a recipe for: ${prompt}. Options: ${JSON.stringify(options ?? {})}`;
    const raw = await this.chat(system, user);
    return extractJson<AIGeneratedRecipe>(raw);
  }

  async enhanceRecipe(recipe: unknown, enhancementType: string): Promise<string> {
    const system = 'You are a culinary assistant. Provide clear, concise recipe enhancements.';
    const user = `Enhancement type: ${enhancementType}\nRecipe:\n${JSON.stringify(recipe)}`;
    return this.chat(system, user);
  }

  async substituteIngredient(
    ingredient: string,
    reason?: string,
    context?: string
  ): Promise<AISubstitutionSuggestion[]> {
    const system =
      'Return ONLY a JSON array of objects: [{ "substitute": string, "ratio": string, "notes": string }].';
    const user = `Substitute for "${ingredient}". Reason: ${reason ?? 'general'}. Context: ${context ?? 'cooking'}.`;
    const raw = await this.chat(system, user, 1024);
    return extractJson<AISubstitutionSuggestion[]>(raw);
  }

  async generateMealPlan(options: MealPlanGenerationOptions): Promise<MealPlanSuggestion> {
    const system =
      'Return ONLY valid JSON: { "days": [{ "date": string, "meals": [{ "mealType": string, "recipeTitle": string, "description": string }] }] }.';
    const user = `Generate a meal plan with options: ${JSON.stringify(options)}`;
    const raw = await this.chat(system, user, 3072);
    return extractJson<MealPlanSuggestion>(raw);
  }

  async extractRecipeFromText(text: string): Promise<AIGeneratedRecipe> {
    const system =
      'Extract the recipe into ONLY valid JSON: { "title": string, "description": string, "servings": number, "prepTime": number, "cookTime": number, "ingredients": [{ "name": string, "amount": string, "unit": string }], "instructions": string[], "tags": string[] }.';
    const raw = await this.chat(system, text);
    return extractJson<AIGeneratedRecipe>(raw);
  }

  async extractRecipeFromImages(_images: ImageInput[]): Promise<AIGeneratedRecipe> {
    throw new Error('Image recipe extraction via Coordinator proxy is not yet supported');
  }

  async extractIngredientsFromImage(_image: ImageInput): Promise<string[]> {
    throw new Error('Image ingredient extraction via Coordinator proxy is not yet supported');
  }

  async scanPantryFromImages(
    _images: ImageInput[],
    _locationHint?: string
  ): Promise<ScannedPantryItem[]> {
    throw new Error('Pantry image scanning via Coordinator proxy is not yet supported');
  }
}
