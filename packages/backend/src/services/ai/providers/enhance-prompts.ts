/** The subset of a recipe the enhance prompts interpolate into the prompt text. */
export interface EnhanceRecipeInput {
  title?: string;
  instructions?: (string | null)[] | null;
  ingredients?: { quantity?: number | string | null; unit?: string | null; name?: string }[] | null;
}

export function buildEnhancePrompts(
  recipe: unknown,
  enhancementType: string
): { systemPrompt: string; userPrompt: string } {
  const data = (recipe ?? {}) as EnhanceRecipeInput;
  const systemPrompt =
    'You are a professional chef helping to improve recipes. Always respond with valid JSON only, no markdown or extra text.';

  let userPrompt = '';
  if (enhancementType === 'improve_instructions') {
    userPrompt = `Improve the following recipe instructions to be clearer and more detailed.

Title: ${data.title}
Instructions: ${(data.instructions || []).join('\n')}

Respond with JSON: {"improvedInstructions": ["step 1", "step 2", ...]}`;
  } else if (enhancementType === 'add_tips') {
    userPrompt = `Provide 3-5 helpful cooking tips for this recipe.

Title: ${data.title}
Ingredients: ${(data.ingredients || []).map((i) => i.name).join(', ')}

Respond with JSON: {"tips": ["tip 1", "tip 2", ...]}`;
  } else if (enhancementType === 'optimize_ingredients') {
    userPrompt = `Suggest optimizations or substitutions for these ingredients.

${(data.ingredients || []).map((i) => `${i.quantity || ''} ${i.unit || ''} ${i.name}`).join('\n')}

Respond with JSON: {"optimizations": [{"original": "ingredient name", "suggestion": "suggested replacement", "reason": "why this is better"}, ...]}`;
  }

  return { systemPrompt, userPrompt };
}
