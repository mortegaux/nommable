import { useState, useEffect, useCallback } from 'react';
import api, { recipeApi } from '@/services/api';
import { Recipe, FailedImport, ImportConfidenceReport } from '@nommable/shared';
import {
  Loader2,
  CheckCircle,
  AlertCircle,
  AlertTriangle,
  Trash2,
  RotateCcw,
  X,
  FileText,
  Link2,
  Camera,
} from 'lucide-react';
import { useToastStore } from '@/store/toast.store';

interface EditableIngredient {
  quantity?: number | null;
  unit?: string;
  name: string;
  originalText?: string;
}

/** Per-field confidence lookup from the persisted report. */
function fieldIssues(report: ImportConfidenceReport | null | undefined, field: string) {
  if (!report?.issues) return [];
  return report.issues.filter((i) => i.field === field || i.field.startsWith(`${field}[`));
}

function ConfidenceBadge({ issues }: { issues: { severity: 'warning' | 'critical'; reason: string }[] }) {
  if (!issues.length) {
    return (
      <span className="inline-flex items-center gap-1 rounded-full bg-green-100 px-2 py-0.5 text-xs font-medium text-green-700">
        <CheckCircle className="h-3 w-3" /> OK
      </span>
    );
  }
  const critical = issues.some((i) => i.severity === 'critical');
  return (
    <span
      className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-medium ${
        critical ? 'bg-red-100 text-red-700' : 'bg-amber-100 text-amber-700'
      }`}
      title={issues.map((i) => i.reason).join('\n')}
    >
      {critical ? <AlertCircle className="h-3 w-3" /> : <AlertTriangle className="h-3 w-3" />}
      {critical ? 'Check' : 'Review'}
    </span>
  );
}

const SOURCE_TYPE_ICONS = {
  url: Link2,
  text: FileText,
  image: Camera,
} as const;

const FailedImportsQueue = ({ onChanged }: { onChanged: () => void }) => {
  const toast = useToastStore();
  const [entries, setEntries] = useState<FailedImport[]>([]);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const { data } = await recipeApi.getFailedImports();
      setEntries(data);
    } catch {
      // Queue load failure should not block the page.
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  if (loading || entries.length === 0) return null;

  const handleRetry = async (entry: FailedImport) => {
    setBusyId(entry.id);
    try {
      const { data } = await recipeApi.retryFailedImport(entry.id);
      toast.success(`Imported "${data.title}"`);
      await load();
      onChanged();
    } catch (err: any) {
      toast.error(err.response?.data?.error || 'Retry failed. The source could not be read again.');
      await load();
    } finally {
      setBusyId(null);
    }
  };

  const handleDismiss = async (entry: FailedImport) => {
    try {
      await recipeApi.deleteFailedImport(entry.id);
      toast.success('Removed from retry queue');
      await load();
    } catch {
      toast.error('Failed to remove entry');
    }
  };

  return (
    <div className="rounded-xl border border-red-200 bg-red-50/40 p-4 space-y-3">
      <h2 className="text-lg font-semibold flex items-center gap-2 text-red-800">
        <AlertTriangle className="h-4 w-4" />
        Failed imports ({entries.length})
      </h2>
      <p className="text-sm text-red-700/80">
        These imports could not be read. Retry them or dismiss them.
      </p>
      <ul className="space-y-2">
        {entries.map((entry) => {
          const Icon = SOURCE_TYPE_ICONS[entry.sourceType] ?? FileText;
          const retryable = entry.sourceType !== 'image' && !!entry.sourceRef;
          return (
            <li
              key={entry.id}
              className="flex flex-col gap-2 rounded-lg border border-red-200 bg-background p-3 sm:flex-row sm:items-center sm:justify-between"
            >
              <div className="min-w-0 space-y-1">
                <div className="flex items-center gap-2 text-sm font-medium">
                  <Icon className="h-4 w-4 shrink-0 text-muted-foreground" />
                  <span className="capitalize">{entry.sourceType} import</span>
                  {entry.retryCount > 0 && (
                    <span className="rounded-full bg-muted px-2 py-0.5 text-xs text-muted-foreground">
                      {entry.retryCount} retries
                    </span>
                  )}
                </div>
                {entry.sourceRef && (
                  <p className="truncate text-xs text-muted-foreground" title={entry.sourceRef}>
                    {entry.sourceRef}
                  </p>
                )}
                <p className="text-xs text-red-600">{entry.errorMessage}</p>
              </div>
              <div className="flex shrink-0 gap-2">
                <button
                  onClick={() => handleRetry(entry)}
                  disabled={!retryable || busyId === entry.id}
                  title={retryable ? 'Retry this import' : 'Image imports require re-uploading the file'}
                  className="inline-flex items-center gap-1.5 rounded-md bg-primary px-3 py-1.5 text-sm font-medium text-primary-foreground hover:bg-primary/90 disabled:opacity-50"
                >
                  {busyId === entry.id ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <RotateCcw className="h-3.5 w-3.5" />
                  )}
                  Retry
                </button>
                <button
                  onClick={() => handleDismiss(entry)}
                  className="inline-flex items-center gap-1.5 rounded-md border border-input bg-background px-3 py-1.5 text-sm font-medium hover:bg-accent"
                >
                  <X className="h-3.5 w-3.5" /> Dismiss
                </button>
              </div>
            </li>
          );
        })}
      </ul>
    </div>
  );
};

interface ReviewCardProps {
  recipe: Recipe;
  onConfirm: (id: string) => Promise<void>;
  onDelete: (id: string) => Promise<void>;
  onRepaired: () => Promise<void>;
  busyId: string | null;
}

const ReviewCard = ({ recipe, onConfirm, onDelete, onRepaired, busyId }: ReviewCardProps) => {
  const toast = useToastStore();
  const report = recipe.importConfidence ?? null;

  const [editing, setEditing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [showSource, setShowSource] = useState(false);
  const [title, setTitle] = useState(recipe.title || '');
  const [servings, setServings] = useState<string>(recipe.servings ? String(recipe.servings) : '');
  const [ingredients, setIngredients] = useState<EditableIngredient[]>(
    (recipe.ingredients || []).map((ing) => ({
      quantity: ing.quantity,
      unit: ing.unit,
      name: ing.name,
      originalText: ing.originalText,
    }))
  );
  const [instructionsText, setInstructionsText] = useState((recipe.instructions || []).join('\n'));

  const issues = (field: string) => fieldIssues(report, field);

  const handleSave = async () => {
    if (!title.trim()) {
      toast.error('Title cannot be empty');
      return;
    }
    setSaving(true);
    try {
      await recipeApi.repairImport(recipe.id, {
        title: title.trim(),
        servings: servings ? Number(servings) : undefined,
        ingredients: ingredients
          .filter((i) => i.name.trim())
          .map((i, idx) => ({
            quantity: i.quantity ?? undefined,
            unit: i.unit || undefined,
            name: i.name.trim(),
            originalText: i.originalText,
            order: idx,
          })),
        instructions: instructionsText
          .split('\n')
          .map((s) => s.trim())
          .filter(Boolean),
      });
      toast.success('Repairs saved');
      setEditing(false);
      await onRepaired();
    } catch (err: any) {
      toast.error(err.response?.data?.error || 'Failed to save repairs');
    } finally {
      setSaving(false);
    }
  };

  const startEditing = () => {
    setTitle(recipe.title || '');
    setServings(recipe.servings ? String(recipe.servings) : '');
    setIngredients(
      (recipe.ingredients || []).map((ing) => ({
        quantity: ing.quantity,
        unit: ing.unit,
        name: ing.name,
        originalText: ing.originalText,
      }))
    );
    setInstructionsText((recipe.instructions || []).join('\n'));
    setEditing(true);
  };

  return (
    <div className="overflow-hidden rounded-xl border border-amber-200 bg-amber-50/30 shadow-sm">
      <div className="p-6 space-y-4">
        <div className="flex items-start justify-between gap-4">
          <div className="space-y-1">
            <h3 className="text-xl font-bold flex items-center gap-2">
              {recipe.title}
              <ConfidenceBadge issues={issues('title')} />
            </h3>
            <div className="flex items-center gap-3 text-sm text-muted-foreground">
              <span>
                Imported from{' '}
                {recipe.sourceUrl ? new URL(recipe.sourceUrl).hostname : 'AI Generation'}
              </span>
              {report && (
                <span className="rounded-full bg-muted px-2 py-0.5 text-xs">
                  Confidence {Math.round(report.confidenceScore * 100)}%
                </span>
              )}
            </div>
          </div>
          <div className="flex flex-wrap gap-2">
            {recipe.sourceSnapshot && (
              <button
                onClick={() => setShowSource((s) => !s)}
                className="inline-flex items-center gap-2 rounded-md border border-input bg-background px-3 py-1.5 text-sm font-medium hover:bg-accent transition-colors"
              >
                <FileText className="h-4 w-4" /> {showSource ? 'Hide source' : 'View source'}
              </button>
            )}
            {editing ? (
              <>
                <button
                  onClick={() => setEditing(false)}
                  className="inline-flex items-center gap-2 rounded-md border border-input bg-background px-3 py-1.5 text-sm font-medium hover:bg-accent transition-colors"
                >
                  Cancel
                </button>
                <button
                  onClick={handleSave}
                  disabled={saving}
                  className="inline-flex items-center gap-2 rounded-md bg-primary px-3 py-1.5 text-sm font-medium text-primary-foreground hover:bg-primary/90 transition-colors disabled:opacity-50"
                >
                  {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
                  Save repairs
                </button>
              </>
            ) : (
              <>
                <button
                  onClick={startEditing}
                  className="inline-flex items-center gap-2 rounded-md border border-input bg-background px-3 py-1.5 text-sm font-medium hover:bg-accent transition-colors"
                >
                  Repair fields
                </button>
                <button
                  onClick={() => onDelete(recipe.id)}
                  className="inline-flex items-center gap-2 rounded-md border border-input bg-background px-3 py-1.5 text-sm font-medium text-foreground hover:bg-accent transition-colors"
                >
                  <Trash2 className="h-4 w-4" /> Discard
                </button>
                <button
                  onClick={() => onConfirm(recipe.id)}
                  disabled={busyId === recipe.id}
                  className="inline-flex items-center gap-2 rounded-md bg-primary px-3 py-1.5 text-sm font-medium text-primary-foreground hover:bg-primary/90 transition-colors disabled:opacity-50"
                >
                  {busyId === recipe.id ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
                  Confirm & Add
                </button>
              </>
            )}
          </div>
        </div>

        {/* Side-by-side source vs captured fields */}
        {showSource && recipe.sourceSnapshot && (
          <div className="grid grid-cols-1 gap-4 rounded-lg border border-amber-200 bg-background p-3 md:grid-cols-2">
            <div className="space-y-1">
              <p className="text-xs font-medium uppercase text-muted-foreground">Source</p>
              <pre className="max-h-64 overflow-auto whitespace-pre-wrap rounded-md bg-muted p-2 text-xs">
                {recipe.sourceSnapshot}
              </pre>
            </div>
            <div className="space-y-1">
              <p className="text-xs font-medium uppercase text-muted-foreground">Captured</p>
              <div className="max-h-64 space-y-1 overflow-auto rounded-md bg-muted p-2 text-xs">
                <p>
                  <span className="font-medium">Title:</span> {recipe.title || '—'}
                </p>
                <p>
                  <span className="font-medium">Servings:</span> {recipe.servings ?? '—'}
                </p>
                <p className="font-medium">Ingredients:</p>
                <ul className="list-inside list-disc">
                  {(recipe.ingredients || []).map((ing, idx) => (
                    <li key={idx}>
                      {ing.quantity ?? ''} {ing.unit ?? ''} {ing.name}
                      {ing.originalText && (
                        <span className="text-muted-foreground"> (from "{ing.originalText}")</span>
                      )}
                    </li>
                  ))}
                </ul>
                <p className="font-medium">Instructions:</p>
                <p className="whitespace-pre-wrap">{(recipe.instructions || []).join('\n') || '—'}</p>
              </div>
            </div>
          </div>
        )}

        {editing ? (
          <div className="space-y-4">
            <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
              <div className="space-y-2">
                <label className="flex items-center gap-2 text-xs font-medium uppercase text-muted-foreground">
                  Title <ConfidenceBadge issues={issues('title')} />
                </label>
                <input
                  className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                />
              </div>
              <div className="space-y-2">
                <label className="flex items-center gap-2 text-xs font-medium uppercase text-muted-foreground">
                  Servings <ConfidenceBadge issues={issues('servings')} />
                </label>
                <input
                  type="number"
                  min={1}
                  className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
                  value={servings}
                  onChange={(e) => setServings(e.target.value)}
                />
              </div>
            </div>

            <div className="space-y-2">
              <label className="flex items-center gap-2 text-xs font-medium uppercase text-muted-foreground">
                Ingredients <ConfidenceBadge issues={issues('ingredients')} />
              </label>
              <div className="space-y-2 rounded-md border border-border bg-background p-3">
                {ingredients.map((ing, idx) => (
                  <div key={idx} className="flex flex-col gap-1 sm:flex-row sm:items-center sm:gap-2">
                    <input
                      type="number"
                      step="any"
                      placeholder="Qty"
                      className="w-20 rounded-md border border-input bg-background px-2 py-1.5 text-sm"
                      value={ing.quantity ?? ''}
                      onChange={(e) => {
                        const next = [...ingredients];
                        next[idx] = { ...next[idx], quantity: e.target.value === '' ? null : Number(e.target.value) };
                        setIngredients(next);
                      }}
                    />
                    <input
                      placeholder="Unit"
                      className="w-20 rounded-md border border-input bg-background px-2 py-1.5 text-sm"
                      value={ing.unit ?? ''}
                      onChange={(e) => {
                        const next = [...ingredients];
                        next[idx] = { ...next[idx], unit: e.target.value };
                        setIngredients(next);
                      }}
                    />
                    <input
                      placeholder="Ingredient"
                      className="min-w-0 flex-1 rounded-md border border-input bg-background px-2 py-1.5 text-sm"
                      value={ing.name}
                      onChange={(e) => {
                        const next = [...ingredients];
                        next[idx] = { ...next[idx], name: e.target.value };
                        setIngredients(next);
                      }}
                    />
                    <button
                      onClick={() => setIngredients(ingredients.filter((_, i) => i !== idx))}
                      className="rounded-md p-1.5 text-muted-foreground hover:bg-accent hover:text-foreground"
                      title="Remove ingredient"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>
                ))}
                <button
                  onClick={() => setIngredients([...ingredients, { name: '' }])}
                  className="text-sm font-medium text-primary hover:underline"
                >
                  + Add ingredient
                </button>
              </div>
            </div>

            <div className="space-y-2">
              <label className="flex items-center gap-2 text-xs font-medium uppercase text-muted-foreground">
                Instructions <ConfidenceBadge issues={issues('instructions')} />
              </label>
              <textarea
                rows={6}
                className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
                value={instructionsText}
                onChange={(e) => setInstructionsText(e.target.value)}
                placeholder="One step per line"
              />
            </div>
          </div>
        ) : (
          <>
            <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
              <div className="space-y-2">
                <label className="flex items-center gap-2 text-xs font-medium uppercase text-muted-foreground">
                  Title <ConfidenceBadge issues={issues('title')} />
                </label>
                <input className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm" value={recipe.title} readOnly />
              </div>
              <div className="space-y-2">
                <label className="flex items-center gap-2 text-xs font-medium uppercase text-muted-foreground">
                  Servings <ConfidenceBadge issues={issues('servings')} />
                </label>
                <input type="number" className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm" value={recipe.servings || ''} readOnly />
              </div>
            </div>

            <div className="space-y-2">
              <label className="flex items-center gap-2 text-xs font-medium uppercase text-muted-foreground">
                Ingredients <ConfidenceBadge issues={issues('ingredients')} />
              </label>
              <div className="rounded-md border border-border bg-background p-3 space-y-2">
                {(recipe.ingredients || []).map((ing, idx) => (
                  <div key={ing.id} className="flex items-center gap-2 text-sm">
                    <span className="text-muted-foreground w-4">{idx + 1}.</span>
                    <span className="font-medium">
                      {ing.quantity} {ing.unit} {ing.name}
                    </span>
                    {ing.originalText && (
                      <span className="truncate text-xs text-muted-foreground" title={ing.originalText}>
                        from "{ing.originalText}"
                      </span>
                    )}
                  </div>
                )) || <p className="text-sm text-muted-foreground">No ingredients found</p>}
              </div>
            </div>

            <div className="space-y-2">
              <label className="flex items-center gap-2 text-xs font-medium uppercase text-muted-foreground">
                Instructions <ConfidenceBadge issues={issues('instructions')} />
              </label>
              <div className="rounded-md border border-border bg-background p-3 space-y-2">
                {(recipe.instructions || []).map((step, idx) => (
                  <div key={idx} className="flex gap-2 text-sm">
                    <span className="text-muted-foreground font-bold">{idx + 1}.</span>
                    <span>{step}</span>
                  </div>
                )) || <p className="text-sm text-muted-foreground">No instructions found</p>}
              </div>
            </div>
          </>
        )}
      </div>
    </div>
  );
};

export const ImportReviewPage = () => {
  const toast = useToastStore();
  const [recipes, setRecipes] = useState<Recipe[]>([]);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);

  const fetchQueue = async () => {
    try {
      const response = await api.get('/recipes/review-queue');
      setRecipes(response.data);
    } catch (err) {
      toast.error('Failed to load import queue');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchQueue();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleConfirm = async (id: string) => {
    try {
      setBusyId(id);
      await api.post(`/recipes/${id}/confirm-import`);
      toast.success('Recipe confirmed and added to library');
      await fetchQueue();
    } catch (err) {
      toast.error('Failed to confirm import');
    } finally {
      setBusyId(null);
    }
  };

  const handleDelete = async (id: string) => {
    if (!confirm('Are you sure you want to discard this import?')) return;
    try {
      await api.delete(`/recipes/${id}`);
      toast.success('Import discarded');
      await fetchQueue();
    } catch (err) {
      toast.error('Failed to delete import');
    }
  };

  if (loading) {
    return (
      <div className="flex items-center justify-center h-full">
        <Loader2 className="w-8 h-8 animate-spin text-muted-foreground" />
      </div>
    );
  }

  return (
    <div className="space-y-6 p-4 max-w-4xl mx-auto">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-3xl font-bold">Import Review</h1>
          <p className="text-muted-foreground">
            Review and repair AI-imported recipes before adding them to your library.
          </p>
        </div>
        {recipes.length > 0 && (
          <div className="bg-amber-100 text-amber-700 px-3 py-1 rounded-full text-sm font-medium">
            {recipes.length} pending
          </div>
        )}
      </div>

      <FailedImportsQueue onChanged={fetchQueue} />

      {recipes.length === 0 ? (
        <div className="flex flex-col items-center justify-center text-center p-8">
          <CheckCircle className="w-12 h-12 text-green-500 mb-4" />
          <h2 className="text-2xl font-bold">Queue Clear!</h2>
          <p className="text-muted-foreground max-w-md mt-2">
            All your imported recipes have been verified. Your library is up to date.
          </p>
        </div>
      ) : (
        <div className="grid gap-6">
          {recipes.map((recipe) => (
            <ReviewCard
              key={recipe.id}
              recipe={recipe}
              busyId={busyId}
              onConfirm={handleConfirm}
              onDelete={handleDelete}
              onRepaired={fetchQueue}
            />
          ))}
        </div>
      )}
    </div>
  );
};