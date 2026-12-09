import { useState } from 'react';
import { Check, Loader2, ShoppingCart } from 'lucide-react';
import { mealPlanApi } from '@/services/api';
import { useNavigate } from 'react-router-dom';
import { useToastStore } from '@/store/toast.store';
import type { MissingIngredient, ShoppingPantryMode } from '@nommable/shared';

interface MealPlanShoppingListIntegrationProps {
  mealPlanId: string;
}

export function MealPlanShoppingListIntegration({
  mealPlanId,
}: MealPlanShoppingListIntegrationProps) {
  const toast = useToastStore();
  const navigate = useNavigate();
  const [loading, setLoading] = useState(false);
  const [missingIngredients, setMissingIngredients] = useState<MissingIngredient[]>([]);
  const [showIngredients, setShowIngredients] = useState(false);
  const [adding, setAdding] = useState(false);
  const [pantryMode, setPantryMode] = useState<ShoppingPantryMode>('mark');

  const loadMissingIngredients = async () => {
    setLoading(true);
    try {
      const response = await mealPlanApi.getMissingIngredients(mealPlanId);
      setMissingIngredients(response.data.missingIngredients);
      setShowIngredients(true);
    } catch (error) {
      console.error('Failed to load missing ingredients:', error);
      toast.error('Failed to check ingredients. Please try again.');
    } finally {
      setLoading(false);
    }
  };

  const handleAddToShoppingList = async () => {
    setAdding(true);
    try {
      const response = await mealPlanApi.addToShoppingList(mealPlanId, { pantryMode });
      toast.success(response.data.message);
      setShowIngredients(false);
      // Optionally navigate to shopping list
      if (response.data.shoppingList?.id) {
        navigate(`/shopping-lists/${response.data.shoppingList.id}`);
      }
    } catch (error) {
      console.error('Failed to add to shopping list:', error);
      toast.error('Failed to add ingredients. Please try again.');
    } finally {
      setAdding(false);
    }
  };

  // Group ingredients by recipe
  const ingredientsByRecipe = missingIngredients.reduce((acc, ingredient) => {
    if (!acc[ingredient.recipeTitle]) {
      acc[ingredient.recipeTitle] = [];
    }
    acc[ingredient.recipeTitle].push(ingredient);
    return acc;
  }, {} as Record<string, MissingIngredient[]>);

  return (
    <div className="border-t border-border pt-4 mt-4">
      <div className="flex items-center justify-between mb-3">
        <h3 className="text-base font-medium text-foreground">Shopping list</h3>
        <button
          onClick={loadMissingIngredients}
          disabled={loading}
          className="px-4 py-2 rounded-lg bg-secondary text-secondary-foreground text-sm font-medium hover:bg-secondary/90 disabled:opacity-50 disabled:cursor-not-allowed transition-colors flex items-center gap-2"
        >
          {loading ? (
            <>
              <Loader2 className="h-4 w-4 animate-spin" strokeWidth={1.5} aria-hidden="true" />
              Checking
            </>
          ) : (
            <>
              <ShoppingCart className="h-4 w-4" strokeWidth={1.5} aria-hidden="true" />
              Check missing ingredients
            </>
          )}
        </button>
      </div>

      {showIngredients && (
        <div className="bg-muted rounded-lg p-4 space-y-4">
          {missingIngredients.length === 0 ? (
            <div className="text-center py-4">
              <p className="inline-flex items-center gap-1.5 text-muted-foreground">
                <Check className="h-4 w-4" strokeWidth={1.5} aria-hidden="true" />
                You have all ingredients in your pantry.
              </p>
            </div>
          ) : (
            <>
              <div className="flex items-start justify-between gap-4">
                <div>
                  <p className="text-sm text-muted-foreground mb-3">
                    Found {missingIngredients.length} ingredients you need to buy:
                  </p>
                  <div className="space-y-3">
                    {Object.entries(ingredientsByRecipe).map(([recipeTitle, ingredients]) => (
                      <div key={recipeTitle} className="text-sm">
                        <p className="font-medium text-foreground mb-1">
                          {recipeTitle}:
                        </p>
                        <ul className="list-disc list-inside text-muted-foreground space-y-1 ml-2">
                          {ingredients.map((ing, idx) => (
                            <li key={idx}>
                              {ing.quantity && ing.unit
                                ? `${ing.quantity} ${ing.unit} `
                                : ''}
                              {ing.name}
                              {ing.inPantry && (
                                <span
                                  className="ml-2 inline-flex items-center gap-1 rounded-full bg-secondary px-2 py-0.5 text-xs font-medium text-secondary-foreground"
                                  data-testid={`in-pantry-${idx}`}
                                >
                                  <Check className="h-3 w-3" strokeWidth={2} aria-hidden="true" />
                                  in pantry
                                </span>
                              )}
                            </li>
                          ))}
                        </ul>
                      </div>
                    ))}
                  </div>
                </div>
              </div>

              <div
                className="flex items-center gap-2 text-sm"
                role="radiogroup"
                aria-label="Pantry handling"
              >
                <span className="text-muted-foreground">Pantry items:</span>
                {(
                  [
                    ['mark', 'Mark as in pantry'],
                    ['exclude', 'Exclude from list'],
                  ] as Array<[ShoppingPantryMode, string]>
                ).map(([mode, label]) => (
                  <button
                    key={mode}
                    type="button"
                    role="radio"
                    aria-checked={pantryMode === mode}
                    onClick={() => setPantryMode(mode)}
                    className={`px-3 py-1 rounded-lg border text-sm font-medium transition-colors ${
                      pantryMode === mode
                        ? 'border-primary bg-primary/10 text-foreground'
                        : 'border-border bg-background text-muted-foreground hover:bg-accent'
                    }`}
                    data-testid={`pantry-mode-${mode}`}
                  >
                    {label}
                  </button>
                ))}
              </div>

              <div className="flex items-center gap-2 pt-3 border-t border-border">
                <button
                  onClick={handleAddToShoppingList}
                  disabled={adding}
                  className="px-4 py-2 rounded-lg bg-primary text-primary-foreground font-medium hover:bg-primary/90 disabled:opacity-50 disabled:cursor-not-allowed transition-colors flex items-center gap-2"
                >
                  {adding ? (
                    <>
                      <Loader2 className="h-4 w-4 animate-spin" strokeWidth={1.5} aria-hidden="true" />
                      Adding
                    </>
                  ) : (
                    <>
                      Add to shopping list
                    </>
                  )}
                </button>
                <button
                  onClick={() => setShowIngredients(false)}
                  className="px-4 py-2 rounded-lg border border-border bg-background text-foreground hover:bg-accent transition-colors"
                >
                  Close
                </button>
              </div>
            </>
          )}
        </div>
      )}
    </div>
  );
}
