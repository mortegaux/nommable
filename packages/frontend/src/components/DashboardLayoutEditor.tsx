import { useState } from 'react';
import { X, GripVertical, ChevronUp, ChevronDown } from 'lucide-react';
import { preferencesApi } from '@/services/api';
import { useToastStore } from '@/store/toast.store';

export interface DashboardSection {
  id: string;
  label: string;
  visible: boolean;
}

const DEFAULT_LAYOUT: DashboardSection[] = [
  { id: 'tonight', label: "Tonight's Plan", visible: true },
  { id: 'expiring', label: 'Expiring Soon', visible: true },
  { id: 'prep', label: 'Prep Due', visible: true },
  { id: 'leftovers', label: 'Active Leftovers', visible: true },
  { id: 'low-stock', label: 'Low Stock', visible: true },
  { id: 'upcoming', label: 'Coming Up', visible: true },
];

export function DashboardLayoutEditor({
  isOpen,
  onClose,
  currentLayout,
  onSave,
}: {
  isOpen: boolean;
  onClose: () => void;
  currentLayout: string[];
  onSave: (layout: string[]) => void;
}) {
  const toast = useToastStore();
  // The stored layout only contains visible section ids, in the user's order.
  // Rebuild the editor state from it so a saved order survives reopening,
  // then append any sections that were hidden (or added since) in default order.
  const [layout, setLayout] = useState<DashboardSection[]>(() => {
    const saved = Array.isArray(currentLayout) ? currentLayout : [];
    const ordered: DashboardSection[] = [];
    for (const id of saved) {
      const section = DEFAULT_LAYOUT.find((s) => s.id === id);
      if (section) ordered.push({ ...section, visible: true });
    }
    for (const section of DEFAULT_LAYOUT) {
      if (!saved.includes(section.id)) ordered.push({ ...section, visible: false });
    }
    return ordered;
  });
  const [dragIndex, setDragIndex] = useState<number | null>(null);
  const [overIndex, setOverIndex] = useState<number | null>(null);

  if (!isOpen) return null;

  const toggleVisibility = (id: string) => {
    setLayout((prev) => prev.map((s) => (s.id === id ? { ...s, visible: !s.visible } : s)));
  };

  const moveSection = (from: number, to: number) => {
    if (from === to || to < 0 || to >= layout.length) return;
    setLayout((prev) => {
      const next = [...prev];
      const [moved] = next.splice(from, 1);
      next.splice(to, 0, moved);
      return next;
    });
  };

  const handleSave = async () => {
    const newLayout = layout.filter((s) => s.visible).map((s) => s.id);
    try {
      await preferencesApi.updatePreferences({ dashboardLayout: newLayout });
      onSave(newLayout);
      toast.success('Dashboard layout saved');
      onClose();
    } catch (err) {
      toast.error('Failed to save layout');
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
      <div className="relative w-full max-w-md rounded-xl bg-card border border-border p-6 shadow-lg">
        <div className="flex items-center justify-between mb-6">
          <h2 className="text-xl font-medium">Customize Dashboard</h2>
          <button onClick={onClose} className="text-muted-foreground hover:text-foreground">
            <X className="h-5 w-5" />
          </button>
        </div>
        <p className="text-sm text-muted-foreground -mt-4 mb-4">
          Drag sections (or use the arrows) to reorder. Uncheck to hide.
        </p>

        <div className="space-y-3 mb-8">
          {layout.map((section, index) => (
            <div
              key={section.id}
              draggable
              onDragStart={(e) => {
                setDragIndex(index);
                e.dataTransfer.effectAllowed = 'move';
                try {
                  e.dataTransfer.setData('text/plain', section.id);
                } catch {
                  // Some browsers restrict setData during dragstart; ordering state is enough.
                }
              }}
              onDragOver={(e) => {
                e.preventDefault();
                e.dataTransfer.dropEffect = 'move';
                setOverIndex(index);
              }}
              onDrop={(e) => {
                e.preventDefault();
                if (dragIndex !== null) moveSection(dragIndex, index);
                setDragIndex(null);
                setOverIndex(null);
              }}
              onDragEnd={() => {
                setDragIndex(null);
                setOverIndex(null);
              }}
              className={`flex items-center justify-between p-3 rounded-lg border bg-background transition-colors ${
                dragIndex === index
                  ? 'opacity-50 border-primary'
                  : overIndex === index
                    ? 'border-primary border-dashed'
                    : 'border-border'
              }`}
            >
              <div className="flex items-center gap-3">
                <GripVertical className="h-4 w-4 text-muted-foreground cursor-grab" aria-hidden="true" />
                <span className="text-sm font-medium">{section.label}</span>
              </div>
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => moveSection(index, index - 1)}
                  disabled={index === 0}
                  aria-label={`Move ${section.label} up`}
                  className="p-1 rounded-md text-muted-foreground hover:bg-accent hover:text-foreground disabled:opacity-30 disabled:hover:bg-transparent transition-colors"
                >
                  <ChevronUp className="h-4 w-4" />
                </button>
                <button
                  type="button"
                  onClick={() => moveSection(index, index + 1)}
                  disabled={index === layout.length - 1}
                  aria-label={`Move ${section.label} down`}
                  className="p-1 rounded-md text-muted-foreground hover:bg-accent hover:text-foreground disabled:opacity-30 disabled:hover:bg-transparent transition-colors"
                >
                  <ChevronDown className="h-4 w-4" />
                </button>
                <input
                  type="checkbox"
                  checked={section.visible}
                  onChange={() => toggleVisibility(section.id)}
                  aria-label={`Show ${section.label} on dashboard`}
                  className="ml-2 h-4 w-4 rounded border-border text-primary focus:ring-primary"
                />
              </div>
            </div>
          ))}
        </div>

        <div className="flex gap-3 justify-end">
          <button
            onClick={onClose}
            className="px-4 py-2 text-sm font-medium text-muted-foreground hover:text-foreground transition-colors"
          >
            Cancel
          </button>
          <button
            onClick={handleSave}
            className="px-4 py-2 text-sm font-medium bg-primary text-primary-foreground rounded-lg hover:bg-primary/90 transition-colors"
          >
            Save Changes
          </button>
        </div>
      </div>
    </div>
  );
}
