import { useState, useEffect } from 'react';
import api from '@/services/api';
import { Recipe } from '@nommable/shared';
import { Loader2, CheckCircle, AlertCircle, Trash2 } from 'lucide-react';
import { useToastStore } from '@/store/toast.store';

export const ImportReviewPage = () => {
  const toast = useToastStore();
  const [recipes, setRecipes] = useState<Recipe[]>([]);
  const [loading, setLoading] = useState(true);
  const [repairingId, setRepairingId] = useState<string | null>(null);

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
  }, []);

  const handleConfirm = async (id: string) => {
    try {
      setRepairingId(id);
      await api.post(`/recipes/${id}/confirm-import`);
      toast.success('Recipe confirmed and added to library');
      await fetchQueue();
    } catch (err) {
      toast.error('Failed to confirm import');
    } finally {
      setRepairingId(null);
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

  if (recipes.length === 0) {
    return (
      <div className="flex flex-col items-center justify-center h-full text-center p-8">
        <CheckCircle className="w-12 h-12 text-green-500 mb-4" />
        <h2 className="text-2xl font-bold">Queue Clear!</h2>
        <p className="text-muted-foreground max-w-md mt-2">
          All your imported recipes have been verified. Your library is up to date.
        </p>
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
        <div className="bg-amber-100 text-amber-700 px-3 py-1 rounded-full text-sm font-medium">
          {recipes.length} pending
        </div>
      </div>

      <div className="grid gap-6">
        {recipes.map((recipe) => (
          <div key={recipe.id} className="overflow-hidden rounded-xl border border-amber-200 bg-amber-50/30 shadow-sm">
            <div className="p-6 space-y-4">
              <div className="flex items-start justify-between gap-4">
                <div className="space-y-1">
                  <h3 className="text-xl font-bold flex items-center gap-2">
                    {recipe.title}
                    <AlertCircle className="w-4 h-4 text-amber-500" />
                  </h3>
                  <p className="text-sm text-muted-foreground">
                    Imported from {recipe.sourceUrl ? new URL(recipe.sourceUrl).hostname : 'AI Generation'}
                  </p>
                </div>
                <div className="flex gap-2">
                  <button 
                    onClick={() => handleDelete(recipe.id)}
                    className="inline-flex items-center gap-2 rounded-md border border-input bg-background px-3 py-1.5 text-sm font-medium text-foreground hover:bg-accent transition-colors"
                  >
                    <Trash2 className="w-4 h-4" /> Discard
                  </button>
                  <button 
                    onClick={() => handleConfirm(recipe.id)}
                    disabled={repairingId === recipe.id}
                    className="inline-flex items-center gap-2 rounded-md bg-primary px-3 py-1.5 text-sm font-medium text-primary-foreground hover:bg-primary/90 transition-colors disabled:opacity-50"
                  >
                    {repairingId === recipe.id ? <Loader2 className="w-4 h-4 animate-spin" /> : null}
                    Confirm & Add
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div className="space-y-2">
                  <label className="text-xs font-medium text-muted-foreground uppercase">Title</label>
                  <input className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm" value={recipe.title} readOnly />
                </div>
                <div className="space-y-2">
                  <label className="text-xs font-medium text-muted-foreground uppercase">Servings</label>
                  <input type="number" className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm" value={recipe.servings || ''} readOnly />
                </div>
              </div>

              <div className="space-y-2">
                <label className="text-xs font-medium text-muted-foreground uppercase">Ingredients</label>
                <div className="rounded-md border border-border bg-background p-3 space-y-2">
                  {recipe.ingredients?.map((ing, idx) => (
                    <div key={ing.id} className="flex items-center gap-2 text-sm">
                      <span className="text-muted-foreground w-4">{idx + 1}.</span>
                      <span className="font-medium">{ing.quantity} {ing.unit} {ing.name}</span>
                    </div>
                  )) || <p className="text-sm text-muted-foreground">No ingredients found</p>}
                </div>
              </div>

              <div className="space-y-2">
                <label className="text-xs font-medium text-muted-foreground uppercase">Instructions</label>
                <div className="rounded-md border border-border bg-background p-3 space-y-2">
                  {recipe.instructions?.map((step, idx) => (
                    <div key={idx} className="flex gap-2 text-sm">
                      <span className="text-muted-foreground font-bold">{idx + 1}.</span>
                      <span>{step}</span>
                    </div>
                  )) || <p className="text-sm text-muted-foreground">No instructions found</p>}
                </div>
              </div>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
};
