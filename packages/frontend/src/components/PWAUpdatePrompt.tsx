import { useState, useEffect } from 'react';
import { RefreshCw } from 'lucide-react';

export function PWAUpdatePrompt() {
  const [showPrompt, setShowPrompt] = useState(false);

  useEffect(() => {
    if ('serviceWorker' in navigator) {
      // We look for the waiting service worker
      navigator.serviceWorker.getRegistrations().then((registrations) => {
        for (const registration of registrations) {
          if (registration.waiting) {
            setShowPrompt(true);
          }
        }
      });

      // Also listen for the controller change event
      navigator.serviceWorker.addEventListener('controllerchange', () => {
        setShowPrompt(false);
      });
    }
  }, []);

  const handleUpdate = () => {
    navigator.serviceWorker.getRegistrations().then((registrations) => {
      for (const registration of registrations) {
        if (registration.waiting) {
          // This tells the waiting SW to take over immediately
          registration.waiting.postMessage({ type: 'SKIP_WAITING' });
        }
      }
    });
  };

  if (!showPrompt) return null;

  return (
    <div className="fixed bottom-6 right-6 z-50 animate-in fade-in slide-in-from-bottom-4">
      <div className="bg-card border border-border p-4 rounded-xl shadow-2xl max-w-xs flex flex-col gap-3">
        <div className="flex items-start gap-3">
          <div className="p-2 bg-primary/10 rounded-lg">
            <RefreshCw className="h-4 w-4 text-primary" />
          </div>
          <div>
            <h3 className="text-sm font-medium text-foreground">Update Available</h3>
            <p className="text-xs text-muted-foreground">A new version of Nommable is ready. Refresh to update.</p>
          </div>
        </div>
        <button
          onClick={handleUpdate}
          className="w-full py-2 text-xs font-medium bg-primary text-primary-foreground rounded-lg hover:bg-primary/90 transition-colors"
        >
          Update Now
        </button>
      </div>
    </div>
  );
}
