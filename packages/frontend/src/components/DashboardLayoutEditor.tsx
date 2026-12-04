import { useState } from 'react';
import { X, GripVertical } from 'lucide-react';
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
  const [layout, setLayout] = useState<DashboardSection[]>(() => {
    return DEFAULT_LAYOUT.map(section => ({
      ...section,
      visible: currentLayout.includes(section.id)
    }));
  });

  if (!isOpen) return null;

  const toggleVisibility = (id: string) => {
    setLayout(prev => prev.map(s => s.id === id ? { ...s, visible: !s.visible } : s));
  };

  const handleSave = async () => {
    const newLayout = layout.filter(s => s.visible).map(s => s.id);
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

        <div className="space-y-3 mb-8">
          {layout.map((section) => (
            <div 
              key={section.id} 
              className="flex items-center justify-between p-3 rounded-lg border border-border bg-background"
            >
              <div className="flex items-center gap-3">
                <GripVertical className="h-4 w-4 text-muted-foreground cursor-grab" />
                <span className="text-sm font-medium">{section.label}</span>
              </div>
              <input 
                type="checkbox" 
                checked={section.visible} 
                onChange={() => toggleVisibility(section.id)}
                className="h-4 w-4 rounded border-border text-primary focus:ring-primary"
              />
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
