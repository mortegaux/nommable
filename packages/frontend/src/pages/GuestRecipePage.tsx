import { useState, useEffect } from 'react';
import { useParams, Link } from 'react-router-dom';
import { Clock, Users, ChefHat } from 'lucide-react';
import { recipeShareApi } from '@/services/api';
import { formatQuantity } from '@/utils/fractions';
import type { PublicRecipeView } from '@nommable/shared';

/**
 * Public read-only recipe view for share links - issue #29.
 *
 * No authentication required. Invalid, expired, revoked, and exhausted
 * links all show the same friendly message (the API returns one 404 for
 * every failure mode so the route reveals nothing about which links exist).
 */
export default function GuestRecipePage() {
  const { token } = useParams<{ token: string }>();
  const [recipe, setRecipe] = useState<PublicRecipeView | null>(null);
  const [loading, setLoading] = useState(true);
  const [unavailable, setUnavailable] = useState(false);

  useEffect(() => {
    if (!token) return;
    let cancelled = false;
    setLoading(true);
    setUnavailable(false);
    recipeShareApi
      .getShared(token)
      .then((res) => {
        if (cancelled) return;
        setRecipe(res.data);
        setLoading(false);
      })
      .catch(() => {
        if (cancelled) return;
        setRecipe(null);
        setUnavailable(true);
        setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [token]);

  if (loading) {
    return (
      <div className="flex items-center justify-center h-64">
        <div className="text-muted-foreground">Loading recipe...</div>
      </div>
    );
  }

  if (unavailable || !recipe) {
    return (
      <div className="max-w-2xl mx-auto text-center py-16 px-4">
        <ChefHat className="h-12 w-12 mx-auto text-muted-foreground mb-4" strokeWidth={1.5} aria-hidden="true" />
        <h1 className="text-xl font-semibold mb-2">This recipe link is no longer available</h1>
        <p className="text-muted-foreground mb-6">
          The link may have expired, been revoked, or reached its view limit. Ask the
          recipe owner for a new one.
        </p>
        <Link to="/" className="text-primary hover:underline">
          Go to Nommable
        </Link>
      </div>
    );
  }

  // Group ingredients by section, preserving order within each section.
  const sections = new Map<string, typeof recipe.ingredients>();
  for (const ingredient of recipe.ingredients) {
    const key = ingredient.section || '';
    if (!sections.has(key)) sections.set(key, []);
    sections.get(key)!.push(ingredient);
  }

  return (
    <div className="max-w-3xl mx-auto pb-12 px-4">
      <header className="py-8 text-center">
        {recipe.imageUrl && (
          <img
            src={recipe.imageUrl}
            alt=""
            className="w-full max-h-72 object-cover rounded-xl mb-6"
          />
        )}
        <h1 className="text-3xl font-bold mb-2">{recipe.title}</h1>
        {recipe.description && (
          <p className="text-muted-foreground">{recipe.description}</p>
        )}
        <div className="flex items-center justify-center gap-6 mt-4 text-sm text-muted-foreground">
          {(recipe.prepTime != null || recipe.cookTime != null) && (
            <span className="flex items-center gap-1.5">
              <Clock className="h-4 w-4" strokeWidth={1.5} aria-hidden="true" />
              {recipe.prepTime != null && recipe.cookTime != null
                ? `Prep ${recipe.prepTime} min / Cook ${recipe.cookTime} min`
                : recipe.prepTime != null
                  ? `Prep ${recipe.prepTime} min`
                  : `Cook ${recipe.cookTime} min`}
            </span>
          )}
          {recipe.servings != null && (
            <span className="flex items-center gap-1.5">
              <Users className="h-4 w-4" strokeWidth={1.5} aria-hidden="true" />
              Serves {recipe.servings}
            </span>
          )}
          {recipe.difficulty && (
            <span className="capitalize">{recipe.difficulty}</span>
          )}
        </div>
      </header>

      <div className="grid md:grid-cols-3 gap-8">
        <section className="md:col-span-1">
          <h2 className="font-semibold mb-3">Ingredients</h2>
          {[...sections.entries()].map(([section, ingredients]) => (
            <div key={section} className="mb-4">
              {section && (
                <h3 className="text-sm font-medium text-muted-foreground mb-1">{section}</h3>
              )}
              <ul className="space-y-1.5">
                {ingredients.map((ingredient, index) => (
                  <li key={`${ingredient.name}-${index}`} className="text-sm">
                    <span className="font-medium">
                      {formatQuantity(ingredient.quantity, ingredient.unit)}
                    </span>{' '}
                    {ingredient.name}
                    {ingredient.notes && (
                      <span className="text-muted-foreground"> ({ingredient.notes})</span>
                    )}
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </section>

        <section className="md:col-span-2">
          <h2 className="font-semibold mb-3">Instructions</h2>
          <ol className="space-y-3 list-decimal list-inside">
            {recipe.instructions.map((step, index) => (
              <li key={index} className="text-sm leading-relaxed">
                {step}
              </li>
            ))}
          </ol>

          {recipe.nutrition && (
            <div className="mt-8">
              <h2 className="font-semibold mb-3">Nutrition</h2>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-sm">
                {recipe.nutrition.calories != null && (
                  <div className="rounded-lg border border-border p-3 text-center">
                    <div className="font-semibold">{recipe.nutrition.calories}</div>
                    <div className="text-muted-foreground text-xs">Calories</div>
                  </div>
                )}
                {recipe.nutrition.protein != null && (
                  <div className="rounded-lg border border-border p-3 text-center">
                    <div className="font-semibold">{recipe.nutrition.protein}g</div>
                    <div className="text-muted-foreground text-xs">Protein</div>
                  </div>
                )}
                {recipe.nutrition.carbohydrates != null && (
                  <div className="rounded-lg border border-border p-3 text-center">
                    <div className="font-semibold">{recipe.nutrition.carbohydrates}g</div>
                    <div className="text-muted-foreground text-xs">Carbs</div>
                  </div>
                )}
                {recipe.nutrition.fat != null && (
                  <div className="rounded-lg border border-border p-3 text-center">
                    <div className="font-semibold">{recipe.nutrition.fat}g</div>
                    <div className="text-muted-foreground text-xs">Fat</div>
                  </div>
                )}
              </div>
            </div>
          )}
        </section>
      </div>

      <footer className="mt-12 pt-6 border-t border-border text-center text-xs text-muted-foreground">
        Shared via Nommable
      </footer>
    </div>
  );
}