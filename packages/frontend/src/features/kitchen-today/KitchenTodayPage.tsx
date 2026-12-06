import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  AlertTriangle,
  ArrowRight,
  CalendarDays,
  ChefHat,
  ListTodo,
  Refrigerator,
  ShoppingBasket,
  Plus,
  Check,
  Settings,
} from 'lucide-react';
import { batchCookingApi, mealPlanApi, pantryApi, shoppingListApi, preferencesApi } from '@/services/api';
import type { MealPlan, PantryItem, ShoppingList } from '@nommable/shared';
import {
  formatDateKey,
  formatDaysUntil,
  getNextAction,
  summarizeKitchenToday,
  type KitchenTodayBatchPlan,
  type KitchenTodaySummary,
} from './kitchenToday';
import { useToastStore } from '@/store/toast.store';
import { useConfirmStore } from '@/store/confirm.store';
import { DashboardLayoutEditor } from '@/components/DashboardLayoutEditor';

const MAX_ROWS = 5;

function SectionCard({
  icon: Icon,
  title,
  count,
  viewAllHref,
  viewAllLabel,
  emptyText,
  emptyHref,
  emptyHrefLabel,
  children,
  hasRows,
  footer,
}: {
  icon: typeof ChefHat;
  title: string;
  count: number;
  viewAllHref: string;
  viewAllLabel: string;
  emptyText: string;
  emptyHref: string;
  emptyHrefLabel: string;
  children: React.ReactNode;
  hasRows: boolean;
  footer?: React.ReactNode;
}) {
  return (
    <section className="bg-card rounded-lg border border-border p-6 shadow-sm">
      <div className="flex items-center justify-between gap-2 mb-4">
        <h2 className="flex items-center gap-2 text-base font-medium text-foreground">
          <Icon
            className="h-[18px] w-[18px] text-muted-foreground"
            strokeWidth={1.5}
            aria-hidden="true"
          />
          {title}
          {count > 0 && (
            <span className="font-mono text-[13px] tabular-nums text-muted-foreground">({count})</span>
          )}
        </h2>
        <Link
          to={viewAllHref}
          className="inline-flex items-center gap-1 text-sm font-medium text-primary hover:underline"
        >
          {viewAllLabel}
          <ArrowRight className="w-4 h-4" strokeWidth={1.5} aria-hidden="true" />
        </Link>
      </div>
      {hasRows ? (
        children
      ) : (
        <p className="text-muted-foreground">
          {emptyText} <Link to={emptyHref} className="font-medium text-primary hover:underline">{emptyHrefLabel}</Link>
        </p>
      )}
      {footer}
    </section>
  );
}

export default function KitchenTodayPage() {
  const [summary, setSummary] = useState<KitchenTodaySummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [partialError, setPartialError] = useState(false);
  const [layout, setLayout] = useState<string[]>([]);
  const [isEditingLayout, setIsEditingLayout] = useState(false);
  const [pendingAction, setPendingAction] = useState<string | null>(null);
  // Raw batch plans, kept so prep check-offs can rebuild the full checklist
  // (the checklist endpoint replaces the array, it does not toggle one entry).
  const batchPlansRef = useRef<KitchenTodayBatchPlan[]>([]);
  const navigate = useNavigate();
  const toast = useToastStore();
  const confirm = useConfirmStore((s) => s.confirm);

  useEffect(() => {
    loadToday();
    loadLayout();
  }, []);

  const loadLayout = async () => {
    try {
      const res = await preferencesApi.getPreferences();
      if (res.data?.dashboardLayout) {
        setLayout(res.data.dashboardLayout);
      }
    } catch (err) {
      console.error('Failed to load dashboard layout:', err);
    }
  };

  const loadToday = async () => {
    setLoading(true);
    setLoadError(null);
    setPartialError(false);
    try {
      const [pantryRes, mealPlansRes, batchRes, shoppingRes] = await Promise.allSettled([
        pantryApi.getAll(),
        mealPlanApi.getAll({ page: 1, pageSize: 100 }),
        batchCookingApi.getAll(),
        shoppingListApi.getAll({ page: 1, pageSize: 100 }),
      ]);

      const pantryItems: PantryItem[] =
        pantryRes.status === 'fulfilled' ? (pantryRes.value.data ?? []) : [];
      const mealPlans: MealPlan[] =
        mealPlansRes.status === 'fulfilled' ? (mealPlansRes.value.data ?? []) : [];
      const batchPlans: KitchenTodayBatchPlan[] =
        batchRes.status === 'fulfilled' ? (batchRes.value.data ?? []) : [];
      batchPlansRef.current = batchPlans;
      const shoppingLists: ShoppingList[] =
        shoppingRes.status === 'fulfilled' ? (shoppingRes.value.data ?? []) : [];

      if (
        pantryRes.status === 'rejected' &&
        mealPlansRes.status === 'rejected' &&
        batchRes.status === 'rejected' &&
        shoppingRes.status === 'rejected'
      ) {
        setLoadError('Could not load today’s kitchen. Check your connection and try again.');
        return;
      }
      if (
        pantryRes.status === 'rejected' ||
        mealPlansRes.status === 'rejected' ||
        batchRes.status === 'rejected' ||
        shoppingRes.status === 'rejected'
      ) {
        setPartialError(true);
      }

      setSummary(summarizeKitchenToday({ pantryItems, mealPlans, batchPlans, shoppingLists }));
    } catch (error) {
      console.error('Failed to load Dashboard:', error);
      setLoadError('Could not load today’s kitchen. Check your connection and try again.');
    } finally {
      setLoading(false);
    }
  };

  // ---------------------------------------------------------------------
  // One-tap actions (#82): mutate in place, reload the board for feedback.
  // ---------------------------------------------------------------------

  const runAction = async (actionKey: string, fn: () => Promise<unknown>) => {
    if (pendingAction) return; // one action at a time; buttons stay honest
    setPendingAction(actionKey);
    try {
      await fn();
      await loadToday();
    } catch (err) {
      console.error('Dashboard action failed:', err);
      toast.error('Action failed. Please try again.');
    } finally {
      setPendingAction(null);
    }
  };

  /** Expiring soon: use up one unit; at the last unit, confirm then delete. */
  const handleUseUp = (item: PantryItem) =>
    runAction(`use-up:${item.id}`, async () => {
      if (item.quantity > 1) {
        await pantryApi.updateQuantity(item.id, -1);
        toast.success(`Used up one ${item.unit || 'unit'} of ${item.name}`);
        return;
      }
      const ok = await confirm({
        title: 'Remove from pantry?',
        message: `${item.name} is down to its last ${item.unit || 'unit'}. Remove it from your pantry?`,
        confirmLabel: 'Remove',
        danger: true,
      });
      if (!ok) return;
      await pantryApi.delete(item.id);
      toast.success(`Removed ${item.name} from your pantry`);
    });

  /** Prep due: check off a task by rebuilding the plan's checklist. */
  const handleCheckOffPrep = (prep: { planId: string; task: string; order: number }) =>
    runAction(`prep:${prep.planId}:${prep.order}`, async () => {
      const plan = batchPlansRef.current.find((p) => p.id === prep.planId);
      const checklist = (plan?.prepChecklist ?? []).map((entry) =>
        entry.task === prep.task && entry.order === prep.order
          ? { ...entry, completed: true }
          : entry
      );
      if (checklist.length === 0) return;
      await batchCookingApi.updateChecklist(prep.planId, checklist);
      toast.success(`Checked off “${prep.task}”`);
    });

  /** Low stock: add to the first active list, creating one when none exists. */
  const handleAddToShopping = (item: PantryItem) =>
    runAction(`shopping:${item.id}`, async () => {
      const payload = {
        name: item.name,
        quantity: Math.max(1, Math.ceil(item.quantity) || 1),
        unit: item.unit || 'piece',
        category: item.category,
      };
      const activeList = summary?.activeShoppingLists[0];
      if (activeList) {
        await shoppingListApi.addItem(activeList.id, payload);
        toast.success(`Added ${item.name} to “${activeList.name}”`);
        return;
      }
      await shoppingListApi.create({
        name: 'Shopping List',
        items: [{ ...payload, checked: false, order: 0 }],
      });
      toast.success(`Added ${item.name} to a new shopping list`);
    });

  if (loading) {
    return (
      <div className="flex items-center justify-center h-64">
        <div className="text-muted-foreground">Loading today’s kitchen...</div>
      </div>
    );
  }

  if (loadError || !summary) {
    return (
      <div className="max-w-7xl mx-auto">
        <h1 className="text-3xl font-medium leading-tight text-balance text-foreground">Dashboard</h1>
        <div className="mt-6 bg-card rounded-lg border border-border p-6 shadow-sm">
          <p className="text-muted-foreground">{loadError ?? 'Nothing to show yet.'}</p>
          <button
            type="button"
            onClick={loadToday}
            className="mt-4 rounded-lg bg-primary px-4 py-2 font-medium text-primary-foreground shadow-sm transition-colors hover:bg-primary/90 focus:outline-none focus:ring-2 focus:ring-primary"
          >
            Try again
          </button>
        </div>
      </div>
    );
  }

  const nextAction = getNextAction(summary);
  const todayLabel = new Date().toLocaleDateString('en-US', {
    weekday: 'long',
    month: 'long',
    day: 'numeric',
    year: 'numeric',
  });

  const sections: Record<string, React.ReactNode> = {
    tonight: (
      <SectionCard
        icon={ChefHat}
        title="Tonight's plan"
        count={summary.tonightsMeals.length}
        viewAllHref="/meal-plans"
        viewAllLabel="Meal plans"
        emptyText={
          summary.nextPlannedMeal
            ? `Nothing planned for today. Next up: ${summary.nextPlannedMeal.recipeTitle ?? 'a planned meal'} on ${formatDateKey(summary.nextPlannedMeal.dateKey)}.`
            : 'Nothing planned for today.'
        }
        emptyHref="/meal-plans/new"
        emptyHrefLabel="Plan a meal"
        hasRows={summary.tonightsMeals.length > 0}
      >
        <ul className="space-y-3">
          {summary.tonightsMeals.slice(0, MAX_ROWS).map((meal) => (
            <li key={meal.mealId}>
              <Link
                to={meal.recipeId ? `/recipes/${meal.recipeId}` : `/meal-plans/${meal.planId}`}
                className="block rounded-md border border-border p-3 transition-colors hover:bg-muted/40 focus:outline-none focus:ring-2 focus:ring-primary"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-medium text-foreground">
                    {meal.recipeTitle ?? 'Planned meal'}
                  </span>
                  <div className="flex items-center gap-2">
                    <div 
                      className="p-1.5 rounded-md bg-primary/10 text-primary hover:bg-primary/20 transition-colors cursor-pointer"
                      title="Start Cooking"
                      onClick={(e) => { e.preventDefault(); navigate(meal.recipeId ? `/recipes/${meal.recipeId}` : `/meal-plans/${meal.planId}`); }}
                    >
                      <ChefHat className="h-3.5 w-3.5" strokeWidth={2} />
                    </div>
                    <span className="text-xs font-medium capitalize text-muted-foreground">
                      {meal.mealType}
                    </span>
                  </div>
                </div>
                <div className="mt-1 text-sm text-muted-foreground">
                  {meal.time ? `${meal.time} · ` : ''}in “{meal.planName}”
                </div>
              </Link>
            </li>
          ))}
        </ul>
        {summary.tonightsMeals.length > MAX_ROWS && (
          <p className="mt-3 text-sm text-muted-foreground">
            …and {summary.tonightsMeals.length - MAX_ROWS} more in the plan.
          </p>
        )}
      </SectionCard>
    ),
    expiring: (
      <SectionCard
        icon={AlertTriangle}
        title="Expiring soon"
        count={summary.expiring.length}
        viewAllHref="/pantry"
        viewAllLabel="Pantry"
        emptyText="Nothing expiring in the next 7 days."
        emptyHref="/pantry"
        emptyHrefLabel="View pantry"
        hasRows={summary.expiring.length > 0}
      >
        <ul className="space-y-2">
          {summary.expiring.slice(0, MAX_ROWS).map(({ item, daysUntilExpiry }) => (
            <li key={item.id} className="flex items-center justify-between gap-2 text-sm">
              <span className="text-foreground">
                {item.name} — {item.quantity} {item.unit}
              </span>
              <div className="flex items-center gap-2">
                <span
                  className={
                    daysUntilExpiry <= 0
                      ? 'font-semibold tabular-nums text-red-600 dark:text-red-400'
                      : 'font-medium tabular-nums text-amber-700 dark:text-amber-300'
                  }
                >
                  {formatDaysUntil(daysUntilExpiry)}
                </span>
                <button
                  type="button"
                  onClick={() => handleUseUp(item)}
                  disabled={pendingAction !== null}
                  className="rounded-md bg-muted px-2 py-1 text-xs font-medium text-muted-foreground transition-colors hover:bg-accent hover:text-foreground disabled:opacity-50 focus:outline-none focus:ring-2 focus:ring-primary"
                  title={item.quantity > 1 ? 'Use up one' : 'Use up the last one'}
                >
                  {pendingAction === `use-up:${item.id}` ? '…' : 'Use up'}
                </button>
              </div>
            </li>
          ))}
        </ul>
        {summary.expiring.length > MAX_ROWS && (
          <p className="mt-3 text-sm text-muted-foreground">
            …and {summary.expiring.length - MAX_ROWS} more expiring soon.
          </p>
        )}
      </SectionCard>
    ),
    prep: (
      <SectionCard
        icon={ListTodo}
        title="Prep due"
        count={summary.prepDue.length}
        viewAllHref="/batch-cooking"
        viewAllLabel="Batch cooking"
        emptyText="No prep due. Nothing cooking today."
        emptyHref="/batch-cooking"
        emptyHrefLabel="View batch cooking"
        hasRows={summary.prepDue.length > 0}
      >
        <ul className="space-y-2">
          {summary.prepDue.slice(0, MAX_ROWS).map((prep) => (
            <li
              key={`${prep.planId}-${prep.task}-${prep.order}`}
              className="flex items-center justify-between gap-2 text-sm"
            >
              <span className="text-foreground">
                {prep.task}
                <span className="tabular-nums text-muted-foreground">
                  {' '}
                  — “{prep.planName}” · {formatDateKey(prep.cookingDateKey)}
                </span>
              </span>
              <button
                type="button"
                onClick={() => handleCheckOffPrep(prep)}
                disabled={pendingAction !== null}
                className="inline-flex items-center gap-1 rounded-md bg-muted px-2 py-1 text-xs font-medium text-muted-foreground transition-colors hover:bg-accent hover:text-foreground disabled:opacity-50 focus:outline-none focus:ring-2 focus:ring-primary"
                title="Check off this prep task"
              >
                <Check className="h-3 w-3" strokeWidth={2.5} aria-hidden="true" />
                {pendingAction === `prep:${prep.planId}:${prep.order}` ? '…' : 'Done'}
              </button>
            </li>
          ))}
        </ul>
        {summary.prepDue.length > MAX_ROWS && (
          <p className="mt-3 text-sm text-muted-foreground">
            …and {summary.prepDue.length - MAX_ROWS} more prep tasks.
          </p>
        )}
      </SectionCard>
    ),
    leftovers: (
      <SectionCard
        icon={Refrigerator}
        title="Active leftovers"
        count={summary.leftovers.length}
        viewAllHref="/batch-cooking"
        viewAllLabel="Batch cooking"
        emptyText="No batch-cooked leftovers still good."
        emptyHref="/batch-cooking"
        emptyHrefLabel="View batch cooking"
        hasRows={summary.leftovers.length > 0}
      >
        <ul className="space-y-2">
          {summary.leftovers.slice(0, MAX_ROWS).map((leftover) => (
            <li key={leftover.planId} className="flex items-center justify-between gap-2 text-sm">
              <Link
                to={leftover.recipeId ? `/recipes/${leftover.recipeId}` : '/batch-cooking'}
                className="text-foreground hover:underline"
              >
                {leftover.recipeTitle}
              </Link>
              <div className="flex items-center gap-2">
                <span className="tabular-nums text-muted-foreground">
                  Use by {formatDateKey(leftover.useByKey)} ({leftover.daysRemaining === 0 ? 'today' : `${leftover.daysRemaining}d left`})
                </span>
              </div>
            </li>
          ))}
        </ul>
        {summary.leftovers.length > MAX_ROWS && (
          <p className="mt-3 text-sm text-muted-foreground">
            …and {summary.leftovers.length - MAX_ROWS} more leftovers.
          </p>
        )}
      </SectionCard>
    ),
    'low-stock': (
      <SectionCard
        icon={ShoppingBasket}
        title="Low stock"
        count={summary.lowStock.length}
        viewAllHref="/pantry"
        viewAllLabel="Pantry"
        emptyText="Nothing flagged low stock."
        emptyHref="/pantry"
        emptyHrefLabel="View pantry"
        hasRows={summary.lowStock.length > 0}
        footer={
          <p className="mt-4 border-t border-border pt-3 text-sm text-muted-foreground">
            {summary.activeShoppingLists.length > 0 ? (
              <>
                {summary.activeShoppingLists.reduce((sum, list) => sum + list.uncheckedCount, 0)} items left on {summary.activeShoppingLists.length} shopping list
                {summary.activeShoppingLists.length === 1 ? '' : 's'}. 
              </>
            ) : (
              <>No active shopping lists. </>
            )}
            <Link to="/shopping-lists" className="font-medium text-primary hover:underline">
              View shopping lists
            </Link>
          </p>
        }
      >
        <ul className="space-y-2">
          {summary.lowStock.slice(0, MAX_ROWS).map((item) => (
            <li key={item.id} className="flex items-center justify-between gap-2 text-sm">
              <span className="text-foreground">
                {item.name} — {item.quantity} {item.unit} left
              </span>
              <button
                type="button"
                onClick={() => handleAddToShopping(item)}
                disabled={pendingAction !== null}
                className="rounded-md bg-primary/10 p-1 text-primary transition-colors hover:bg-primary/20 disabled:opacity-50 focus:outline-none focus:ring-2 focus:ring-primary"
                title="Add to shopping list"
              >
                <Plus className="h-3.5 w-3.5" />
              </button>
            </li>
          ))}
        </ul>
        {summary.lowStock.length > MAX_ROWS && (
          <p className="mt-3 text-sm text-muted-foreground">
            …and {summary.lowStock.length - MAX_ROWS} more low-stock items.
          </p>
        )}
      </SectionCard>
    ),
    upcoming: (
      <SectionCard
        icon={CalendarDays}
        title="Coming up"
        count={summary.nextPlannedMeal ? 1 : 0}
        viewAllHref="/meal-plans"
        viewAllLabel="Meal plans"
        emptyText="No upcoming meals planned."
        emptyHref="/meal-plans/new"
        emptyHrefLabel="Plan a meal"
        hasRows={summary.nextPlannedMeal !== null}
      >
        {summary.nextPlannedMeal && (
          <Link
            to={
              summary.nextPlannedMeal.recipeId
                ? `/recipes/${summary.nextPlannedMeal.recipeId}`
                : `/meal-plans/${summary.nextPlannedMeal.planId}`
            }
            className="block rounded-md border border-border p-3 transition-colors hover:bg-muted/40 focus:outline-none focus:ring-2 focus:ring-primary"
          >
            <div className="flex items-center justify-between gap-2">
              <span className="font-medium text-foreground">
                {summary.nextPlannedMeal.recipeTitle ?? 'Planned meal'}
              </span>
              <span className="text-xs font-medium capitalize text-muted-foreground">
                {summary.nextPlannedMeal.mealType}
              </span>
            </div>
            <div className="mt-1 text-sm tabular-nums text-muted-foreground">
              {formatDateKey(summary.nextPlannedMeal.dateKey)} · in “{summary.nextPlannedMeal.planName}”
            </div>
          </Link>
        )}
      </SectionCard>
    ),
  };

  const activeLayout = layout.length > 0 ? layout : Object.keys(sections);

  return (
    <div className="max-w-7xl mx-auto">
      <div className="mb-6 flex items-center justify-between">
        <div>
          <h1 className="text-3xl font-medium leading-tight text-balance text-foreground">Dashboard</h1>
          <p className="text-muted-foreground tabular-nums mt-1">{todayLabel}</p>
        </div>
        <button
          onClick={() => setIsEditingLayout(true)}
          className="inline-flex items-center gap-2 text-sm font-medium text-muted-foreground hover:text-foreground transition-colors"
        >
          <Settings className="h-4 w-4" />
          Customize
        </button>
      </div>

      {partialError && (
        <div className="mb-6 bg-amber-50 dark:bg-amber-900/20 border border-amber-200 dark:border-amber-800 rounded-lg p-4 text-sm text-amber-800 dark:text-amber-200">
          Some sections couldn’t load. What’s below is based on the data that did load.
        </div>
      )}

      <section
        aria-label="Next useful action"
        className="mb-6 rounded-lg bg-primary p-6 text-primary-foreground shadow"
      >
        <p className="text-sm font-medium">Next up</p>
        <h2 className="mt-1 text-2xl font-medium leading-tight text-balance">{nextAction.title}</h2>
        <p className="mt-1">{nextAction.detail}</p>
        <Link
          to={nextAction.href}
          className="mt-4 inline-flex items-center gap-1.5 rounded-lg bg-primary-foreground px-4 py-2 font-medium text-primary shadow-sm transition-colors hover:bg-primary-foreground/90 focus:outline-none focus:ring-2 focus:ring-primary-foreground"
        >
          Take action
          <ArrowRight className="w-4 h-4" strokeWidth={1.5} aria-hidden="true" />
        </Link>
      </section>

      <div className="grid gap-6 md:grid-cols-2">
        {activeLayout.map((sectionId) => (
          sections[sectionId] ? sections[sectionId] : null
        ))}
      </div>

      <p className="mt-6 text-sm text-muted-foreground">
        Quick actions update the board in place — the pantry, meal plan, and batch cooking pages hold the full editors.
      </p>

      <DashboardLayoutEditor
        isOpen={isEditingLayout}
        onClose={() => setIsEditingLayout(false)}
        currentLayout={layout}
        onSave={(newLayout) => {
          setLayout(newLayout);
          setIsEditingLayout(false);
        }}
      />
    </div>
  );
}
