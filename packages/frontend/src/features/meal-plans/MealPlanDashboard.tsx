import { useState, useEffect } from 'react';
import { useParams, useNavigate, Link } from 'react-router-dom';
import { mealPlanApi } from '@/services/api';
import { Bookmark, Calendar, Clock, Flame, Recycle, UtensilsCrossed } from 'lucide-react';
import { MealPlanShoppingListIntegration } from './MealPlanShoppingListIntegration';
import { SaveAsTemplateModal } from './SaveAsTemplateModal';
import type { MealPlan, MealPlanRecipe } from '@nommable/shared';
import { compareEntries, decodeEntryNotes, formatTimeForDisplay, parseLocalDate, resolveMealType } from './mealPlanEntry';
import { useToastStore } from '@/store/toast.store';
import { PageHeader, PageShell } from '@/components/PageHeader';
import { apiErrorMessage } from '@/utils/apiErrorMessage';

const MEAL_TYPE_CONFIG = {
  breakfast: { dot: 'bg-amber-500', label: 'Breakfast' },
  lunch: { dot: 'bg-green-500', label: 'Lunch' },
  dinner: { dot: 'bg-blue-500', label: 'Dinner' },
  snack: { dot: 'bg-purple-500', label: 'Snack' },
};

export default function MealPlanDashboard() {
  const toast = useToastStore();
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const [mealPlan, setMealPlan] = useState<MealPlan | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [showSaveAsTemplate, setShowSaveAsTemplate] = useState(false);

  useEffect(() => {
    if (id) {
      loadMealPlan(id);
    }
  }, [id]);

  const loadMealPlan = async (planId: string) => {
    try {
      const response = await mealPlanApi.getById(planId);
      setMealPlan(response.data);
    } catch (err) {
      setError(apiErrorMessage(err, 'Failed to load meal plan'));
    } finally {
      setLoading(false);
    }
  };

  const handleExport = async () => {
    if (!id) return;
    try {
      await mealPlanApi.exportToCalendar(id);
    } catch {
      toast.error('Failed to export calendar. Please try again.');
    }
  };

  const handleTemplateSaved = () => {
    toast.success('Template saved.');
  };

  // Group meals by date
  const groupMealsByDate = () => {
    if (!mealPlan) return {};

    const grouped: { [key: string]: MealPlanRecipe[] } = {};

    mealPlan.meals.forEach(meal => {
      const dateKey = new Date(meal.date).toISOString().split('T')[0];
      if (!grouped[dateKey]) {
        grouped[dateKey] = [];
      }
      grouped[dateKey].push(meal);
    });

    return grouped;
  };

  const calculateNutritionSummary = () => {
    if (!mealPlan) return null;
    const totalMeals = mealPlan.meals.length;
    if (totalMeals === 0) return null;

    let totalCalories = 0,
      totalProtein = 0,
      totalCarbs = 0,
      totalFat = 0;
    let mealsWithNutrition = 0;

    for (const meal of mealPlan.meals) {
      const nutrition = meal.recipe?.nutrition;
      if (nutrition) {
        mealsWithNutrition++;
        totalCalories += nutrition.calories || 0;
        totalProtein += nutrition.protein || 0;
        totalCarbs += nutrition.carbohydrates || 0;
        totalFat += nutrition.fat || 0;
      }
    }

    if (mealsWithNutrition === 0) return null;

    return {
      avgCalories: Math.round(totalCalories / mealsWithNutrition),
      avgProtein: Math.round(totalProtein / mealsWithNutrition),
      avgCarbs: Math.round(totalCarbs / mealsWithNutrition),
      avgFat: Math.round(totalFat / mealsWithNutrition),
    };
  };

  // Calculate prep timeline
  const calculatePrepTimeline = () => {
    if (!mealPlan) return { totalPrepTime: 0, totalCookTime: 0 };

    const totalPrepTime = mealPlan.meals.reduce((sum, meal) => {
      return sum + (meal.recipe?.prepTime || 0);
    }, 0);

    const totalCookTime = mealPlan.meals.reduce((sum, meal) => {
      return sum + (meal.recipe?.cookTime || 0);
    }, 0);

    return { totalPrepTime, totalCookTime };
  };

  // Find leftover indicators (same recipe appearing multiple times)
  const findLeftovers = () => {
    if (!mealPlan) return {};

    const recipeCount: { [key: string]: number } = {};

    mealPlan.meals.forEach(meal => {
      if (meal.recipe) {
        recipeCount[meal.recipe.id] = (recipeCount[meal.recipe.id] || 0) + 1;
      }
    });

    return Object.fromEntries(
      Object.entries(recipeCount).filter(([_, count]) => count > 1)
    );
  };

  if (loading) {
    return (
      <div className="flex items-center justify-center h-64">
        <div className="text-muted-foreground">Loading meal plan</div>
      </div>
    );
  }

  if (error || !mealPlan) {
    return (
      <div className="rounded-lg border border-destructive bg-destructive/10 p-6 text-center">
        <p className="text-destructive mb-4">{error || 'Meal plan not found'}</p>
        <button
          onClick={() => navigate('/meal-plans')}
          className="text-sm text-primary hover:underline"
        >
          Back to meal plans
        </button>
      </div>
    );
  }

  const groupedMeals = groupMealsByDate();

  // Build continuous day columns from startDate..endDate (falling back to meal dates)
  const buildWeekDays = (): string[] => {
    const start = parseLocalDate(mealPlan.startDate);
    const end = parseLocalDate(mealPlan.endDate);
    if (!Number.isNaN(start.getTime()) && !Number.isNaN(end.getTime()) && end >= start) {
      const days: string[] = [];
      const cursor = new Date(start);
      // Cap at 28 days so an unusually long plan still renders cleanly in 7-col week rows
      while (cursor <= end && days.length < 28) {
        const y = cursor.getFullYear();
        const m = String(cursor.getMonth() + 1).padStart(2, '0');
        const d = String(cursor.getDate()).padStart(2, '0');
        days.push(`${y}-${m}-${d}`);
        cursor.setDate(cursor.getDate() + 1);
      }
      // Ensure any out-of-range meal dates are also included
      for (const key of Object.keys(groupedMeals)) {
        if (!days.includes(key)) days.push(key);
      }
      return days.sort((a, b) => a.localeCompare(b));
    }
    return Object.keys(groupedMeals).sort((a, b) => a.localeCompare(b));
  };

  const weekDays = buildWeekDays();
  const nutrition = calculateNutritionSummary();
  const timeline = calculatePrepTimeline();
  const leftovers = findLeftovers();

  return (
    <PageShell>
      {/* Breadcrumb */}
      <div className="flex items-center gap-2 text-sm text-muted-foreground mb-2">
        <Link to="/meal-plans" className="hover:text-foreground transition-colors">
          Meal Plans
        </Link>
        <span>/</span>
        <span>{mealPlan.name}</span>
      </div>
      <PageHeader
        title={mealPlan.name}
        subtitle={
          <>
            {mealPlan.description && <p>{mealPlan.description}</p>}
            <p className="mt-2 text-sm font-mono tabular-nums">
              {parseLocalDate(mealPlan.startDate).toLocaleDateString()} -{' '}
              {parseLocalDate(mealPlan.endDate).toLocaleDateString()}
            </p>
          </>
        }
        secondaryActions={
          <>
            <button
              onClick={() => setShowSaveAsTemplate(true)}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-lg border border-border bg-background text-foreground font-medium hover:bg-accent transition-colors focus:outline-none focus:ring-2 focus:ring-primary"
              aria-label="Save as template"
            >
              <Bookmark className="h-5 w-5" strokeWidth={1.5} aria-hidden="true" />
              Save as template
            </button>
            <button
              onClick={handleExport}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-lg border border-border bg-background text-foreground font-medium hover:bg-accent transition-colors focus:outline-none focus:ring-2 focus:ring-primary"
              aria-label="Export to calendar"
            >
              <Calendar className="h-5 w-5" strokeWidth={1.5} aria-hidden="true" />
              Export
            </button>
          </>
        }
      />

      {/* Compact Summary + Inline Nutrition Strip */}
      <div className="grid gap-3 grid-cols-2 lg:grid-cols-4 mb-4">
        <div className="bg-card rounded-lg border border-border p-3.5 shadow-sm flex items-center justify-between">
          <div>
            <p className="text-xs text-muted-foreground">Total meals</p>
            <p className="text-xl font-medium tabular-nums text-foreground">{mealPlan.meals.length}</p>
          </div>
          <UtensilsCrossed className="h-5 w-5 text-muted-foreground" strokeWidth={1.5} aria-hidden="true" />
        </div>

        <div className="bg-card rounded-lg border border-border p-3.5 shadow-sm flex items-center justify-between">
          <div>
            <p className="text-xs text-muted-foreground">Total prep time</p>
            <p className="text-xl font-medium font-mono tabular-nums text-foreground">{timeline.totalPrepTime}m</p>
          </div>
          <Clock className="h-5 w-5 text-muted-foreground" strokeWidth={1.5} aria-hidden="true" />
        </div>

        <div className="bg-card rounded-lg border border-border p-3.5 shadow-sm flex items-center justify-between">
          <div>
            <p className="text-xs text-muted-foreground">Total cook time</p>
            <p className="text-xl font-medium font-mono tabular-nums text-foreground">{timeline.totalCookTime}m</p>
          </div>
          <Flame className="h-5 w-5 text-muted-foreground" strokeWidth={1.5} aria-hidden="true" />
        </div>

        {nutrition && (
          <div className="bg-card rounded-lg border border-border p-3.5 shadow-sm flex items-center justify-between">
            <div>
              <p className="text-xs text-muted-foreground">Avg daily calories</p>
              <p className="text-xl font-medium tabular-nums text-foreground">{nutrition.avgCalories}</p>
            </div>
            <Flame className="h-5 w-5 text-muted-foreground" strokeWidth={1.5} aria-hidden="true" />
          </div>
        )}
      </div>

      {nutrition && (
        <div className="bg-card rounded-lg border border-border px-4 py-2.5 shadow-sm mb-5 flex flex-wrap items-center justify-between gap-3 text-sm">
          <span className="font-medium text-foreground">Nutrition overview (avg/day)</span>
          <div className="flex flex-wrap items-center gap-5 tabular-nums">
            <span>
              <span className="text-muted-foreground">Protein:</span>{' '}
              <strong className="font-medium text-foreground">{nutrition.avgProtein}g</strong>
            </span>
            <span>
              <span className="text-muted-foreground">Carbs:</span>{' '}
              <strong className="font-medium text-foreground">{nutrition.avgCarbs}g</strong>
            </span>
            <span>
              <span className="text-muted-foreground">Fat:</span>{' '}
              <strong className="font-medium text-foreground">{nutrition.avgFat}g</strong>
            </span>
          </div>
        </div>
      )}

      {/* Weekly Calendar Grid (7 columns on desktop, stacked/2-col on mobile/tablet) */}
      <div className="bg-card rounded-lg border border-border p-4 sm:p-5 shadow-sm">
        <div className="flex items-center justify-between mb-4">
          <h2 className="text-lg font-medium text-foreground">Weekly schedule</h2>
          <span className="text-xs text-muted-foreground tabular-nums">
            {weekDays.length} {weekDays.length === 1 ? 'day' : 'days'}
          </span>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-7 gap-3">
          {weekDays.map(dateKey => {
            const dayDate = new Date(dateKey + 'T00:00:00');
            const meals = (groupedMeals[dateKey] || [])
              .map((meal) => ({ meal, ...decodeEntryNotes(meal.notes) }))
              .sort((a, b) =>
                compareEntries(
                  { mealType: a.meal.mealType, time: a.time },
                  { mealType: b.meal.mealType, time: b.time }
                )
              );

            return (
              <div
                key={dateKey}
                data-testid={`day-column-${dateKey}`}
                className="flex flex-col rounded-lg border border-border bg-muted/20 p-2.5 min-h-[140px]"
              >
                <div className="flex items-center justify-between pb-2 mb-2 border-b border-border">
                  <div>
                    <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
                      {dayDate.toLocaleDateString(undefined, { weekday: 'short' })}
                    </p>
                    <p className="text-sm font-medium tabular-nums text-foreground">
                      {dayDate.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}
                    </p>
                  </div>
                  {meals.length > 0 && (
                    <span className="text-xs tabular-nums rounded-full bg-background border border-border px-2 py-0.5 text-muted-foreground">
                      {meals.length}
                    </span>
                  )}
                </div>

                {meals.length === 0 ? (
                  <p className="text-xs text-muted-foreground/70 italic py-4 text-center my-auto">
                    No meals
                  </p>
                ) : (
                  <div className="space-y-2">
                    {meals.map(({ meal, time, notes }) => {
                      const config = MEAL_TYPE_CONFIG[resolveMealType(meal.mealType)];
                      const isLeftover = meal.recipe && leftovers[meal.recipe.id] > 1;

                      return (
                        <Link
                          key={meal.id}
                          to={meal.recipe ? `/recipes/${meal.recipe.id}` : '#'}
                          className="block rounded-md border border-border bg-card p-2.5 hover:border-primary/50 transition-colors focus:outline-none focus:ring-2 focus:ring-primary"
                        >
                          <div className="flex items-center gap-1.5 mb-1.5">
                            <span className={`h-2 w-2 rounded-full shrink-0 ${config.dot}`} aria-hidden="true" />
                            <span className="text-xs font-medium text-muted-foreground truncate">
                              {config.label}
                            </span>
                            {isLeftover && (
                              <span
                                className="ml-auto text-xs bg-accent/20 text-accent-foreground px-1 py-0.5 rounded flex items-center"
                                title="Recipe appears multiple times this week"
                              >
                                <Recycle className="h-3 w-3" strokeWidth={1.5} aria-hidden="true" />
                              </span>
                            )}
                          </div>

                          {time && (
                            <p className="inline-flex items-center gap-1 font-mono text-xs tabular-nums text-muted-foreground mb-1">
                              <Clock className="h-3 w-3" strokeWidth={1.5} aria-hidden="true" />
                              {formatTimeForDisplay(time)}
                            </p>
                          )}

                          {meal.recipe?.imageUrl && (
                            <img
                              src={meal.recipe.imageUrl}
                              alt={meal.recipe.title}
                              className="w-full h-16 object-cover rounded mb-1.5"
                            />
                          )}

                          {meal.recipe && (
                            <p className="font-medium text-foreground text-xs leading-snug line-clamp-2 mb-1">
                              {meal.recipe.title}
                            </p>
                          )}

                          <div className="flex items-center justify-between text-xs text-muted-foreground tabular-nums">
                            <span>{meal.servings} srv</span>
                            {meal.recipe && (meal.recipe.prepTime || meal.recipe.cookTime) && (
                              <span>
                                {(meal.recipe.prepTime || 0) + (meal.recipe.cookTime || 0)}m
                              </span>
                            )}
                          </div>

                          {notes && (
                            <p className="text-xs text-muted-foreground mt-1.5 line-clamp-2">
                              {notes}
                            </p>
                          )}
                        </Link>
                      );
                    })}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>

      {/* Leftover Optimization Info */}
      {Object.keys(leftovers).length > 0 && (
        <div className="mt-6 bg-muted border border-border rounded-lg p-4">
          <div>
            <h3 className="font-medium text-foreground mb-1">Meal prep opportunity</h3>
            <p className="text-sm text-muted-foreground">
              {Object.keys(leftovers).length} recipe{Object.keys(leftovers).length !== 1 ? 's' : ''} appear{Object.keys(leftovers).length === 1 ? 's' : ''} multiple times this week. Consider batch
              cooking to save time.
            </p>
          </div>
        </div>
      )}

      {/* Shopping List Integration */}
      <MealPlanShoppingListIntegration mealPlanId={id!} />

      {/* Save as Template Modal */}
      {showSaveAsTemplate && (
        <SaveAsTemplateModal
          mealPlanId={id!}
          mealPlanName={mealPlan.name}
          onClose={() => setShowSaveAsTemplate(false)}
          onSuccess={handleTemplateSaved}
        />
      )}
    </PageShell>
  );
}
