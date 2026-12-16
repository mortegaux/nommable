import { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { mealPlanTemplateApi } from '@/services/api';
import { useConfirmStore } from '@/store/confirm.store';
import { useToastStore } from '@/store/toast.store';
import { Dialog } from '@/components/Dialog';
import { Bookmark } from 'lucide-react';
import type { TemplateMeal } from '@nommable/shared';
import { apiErrorMessage } from '@/utils/apiErrorMessage';

interface Template {
  id: string;
  name: string;
  description?: string;
  duration: number;
  tags?: string[];
  meals: TemplateMeal[];
  createdAt: Date;
  updatedAt: Date;
}

interface TemplatesModalProps {
  onClose: () => void;
}

export function TemplatesModal({ onClose }: TemplatesModalProps) {
  const navigate = useNavigate();
  const confirm = useConfirmStore((s) => s.confirm);
  const toast = useToastStore();
  const [templates, setTemplates] = useState<Template[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [applyingTemplateId, setApplyingTemplateId] = useState<string | null>(null);
  const [startDate, setStartDate] = useState('');
  const [planName, setPlanName] = useState('');

  useEffect(() => {
    loadTemplates();
  }, []);

  const loadTemplates = async () => {
    try {
      const response = await mealPlanTemplateApi.getAll();
      setTemplates(response.data);
    } catch (err: unknown) {
      console.error('Failed to load templates:', err);
      setError(apiErrorMessage(err, 'Failed to load templates'));
    } finally {
      setLoading(false);
    }
  };

  const handleDeleteTemplate = async (templateId: string) => {
    const template = templates.find((t) => t.id === templateId);
    const ok = await confirm({
      title: 'Delete template?',
      message: `Permanently delete "${template?.name ?? 'this template'}"? This cannot be undone.`,
      confirmLabel: 'Delete',
    });
    if (!ok) return;

    try {
      await mealPlanTemplateApi.delete(templateId);
      setTemplates(templates.filter((t) => t.id !== templateId));
      toast.success(`Template "${template?.name ?? 'template'}" deleted.`);
    } catch (err: unknown) {
      toast.error(apiErrorMessage(err, 'Failed to delete template. Please try again.'));
    }
  };

  const handleApplyTemplate = async () => {
    if (!applyingTemplateId || !startDate) {
      toast.error('Please select a start date.');
      return;
    }

    try {
      const response = await mealPlanTemplateApi.apply(applyingTemplateId, {
        startDate,
        name: planName.trim() || undefined,
      });

      const mealPlanId = response.data.id;
      onClose();
      navigate(`/meal-plans/${mealPlanId}`);
    } catch (err: unknown) {
      console.error('Failed to apply template:', err);
      toast.error(
        apiErrorMessage(
          err,
          'Failed to create meal plan from template. Please try again.'
        )
      );
    }
  };

  const getTodayDate = () => {
    const today = new Date();
    return today.toISOString().split('T')[0];
  };

  if (loading) {
    return (
      <Dialog title="Meal plan templates" onClose={onClose} size="wide">
        <div className="p-6 text-center">
          <div className="text-muted-foreground">Loading templates</div>
        </div>
      </Dialog>
    );
  }

  return (
    <Dialog title="Meal plan templates" onClose={onClose} size="wide">
      <div className="p-6">
        <p className="text-sm text-muted-foreground mb-4">
          Reusable meal plans you can apply to any date
        </p>

        {/* Content */}
        <div>
          {error && (
            <div className="rounded-lg bg-destructive/10 border border-destructive/20 p-4 text-destructive mb-4">
              {error}
            </div>
          )}

          {templates.length === 0 ? (
            <div className="text-center py-12">
              <Bookmark className="h-16 w-16 mx-auto text-muted-foreground mb-4" strokeWidth={1.5} aria-hidden="true" />
              <h3 className="text-base font-medium text-foreground mb-2">No templates yet</h3>
              <p className="text-muted-foreground">
                Save a meal plan as a template to reuse it later.
              </p>
            </div>
          ) : (
            <div className="grid gap-4">
              {templates.map((template) => (
                <div
                  key={template.id}
                  className="bg-muted rounded-lg border border-border p-4"
                >
                  <div className="flex items-start justify-between gap-4">
                    <div className="flex-1">
                      <h3 className="text-base font-medium text-foreground mb-1">
                        {template.name}
                      </h3>
                      {template.description && (
                        <p className="text-sm text-muted-foreground mb-2">
                          {template.description}
                        </p>
                      )}
                      <div className="flex items-center gap-4 text-sm text-muted-foreground">
                        <span>{template.duration} days</span>
                        <span>{template.meals.length} meals</span>
                        {template.tags && template.tags.length > 0 && (
                          <div className="flex gap-1">
                            {template.tags.map((tag, idx) => (
                              <span
                                key={idx}
                                className="px-2 py-0.5 rounded-full bg-primary/10 text-primary text-xs"
                              >
                                {tag}
                              </span>
                            ))}
                          </div>
                        )}
                      </div>
                    </div>
                    <div className="flex gap-2">
                      <button
                        onClick={() => {
                          setApplyingTemplateId(template.id);
                          setPlanName(template.name);
                          setStartDate(getTodayDate());
                        }}
                        className="px-4 py-2 rounded-lg bg-primary text-primary-foreground font-medium hover:bg-primary/90 transition-colors whitespace-nowrap"
                      >
                        Apply
                      </button>
                      <button
                        onClick={() => handleDeleteTemplate(template.id)}
                        className="px-4 py-2 rounded-lg border border-border bg-background text-foreground hover:bg-destructive/10 hover:border-destructive hover:text-destructive transition-colors"
                      >
                        Delete
                      </button>
                    </div>
                  </div>

                  {/* Apply Template Form */}
                  {applyingTemplateId === template.id && (
                    <div className="mt-4 pt-4 border-t border-border space-y-3">
                      <div>
                        <label htmlFor="startDate" className="block text-sm font-medium text-foreground mb-2">
                          Start date
                        </label>
                        <input
                          id="startDate"
                          type="date"
                          value={startDate}
                          onChange={(e) => setStartDate(e.target.value)}
                          min={getTodayDate()}
                          className="w-full rounded-lg border border-input bg-background px-4 py-2 text-foreground focus:outline-none focus:ring-2 focus:ring-primary"
                        />
                      </div>
                      <div>
                        <label htmlFor="planName" className="block text-sm font-medium text-foreground mb-2">
                          Meal plan name (optional)
                        </label>
                        <input
                          id="planName"
                          type="text"
                          value={planName}
                          onChange={(e) => setPlanName(e.target.value)}
                          placeholder={template.name}
                          className="w-full rounded-lg border border-input bg-background px-4 py-2 text-foreground focus:outline-none focus:ring-2 focus:ring-primary"
                        />
                      </div>
                      <div className="flex gap-2 justify-end">
                        <button
                          onClick={() => setApplyingTemplateId(null)}
                          className="px-4 py-2 rounded-lg border border-border bg-background text-foreground hover:bg-accent transition-colors"
                        >
                          Cancel
                        </button>
                        <button
                          onClick={handleApplyTemplate}
                          disabled={!startDate}
                          className="px-4 py-2 rounded-lg bg-primary text-primary-foreground font-medium hover:bg-primary/90 disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
                        >
                          Create meal plan
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </Dialog>
  );
}
