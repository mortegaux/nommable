import { useRef, useState, useEffect } from 'react';
import { RefreshCw, X } from 'lucide-react';

const DISMISS_KEY = 'nommable-pwa-update-dismissed';

export function PWAUpdatePrompt() {
  const [showPrompt, setShowPrompt] = useState(false);
  const updateRequested = useRef(false);

  useEffect(() => {
    // Dismissing the prompt suppresses it for the rest of the session;
    // it comes back after a reload or a new tab (a genuinely new version).
    if (sessionStorage.getItem(DISMISS_KEY)) return;

    if ('serviceWorker' in navigator) {
      // We look for the waiting service worker
      navigator.serviceWorker.getRegistrations().then((registrations) => {
        for (const registration of registrations) {
          if (registration.waiting) {
            setShowPrompt(true);
          }
        }
      });

      // Reload once the new worker actually takes over, but only when the
      // user asked for the update. controllerchange also fires on the very
      // first registration (skipWaiting + clients.claim), so an
      // unconditional reload here would loop.
      navigator.serviceWorker.addEventListener('controllerchange', () => {
        if (updateRequested.current) {
          window.location.reload();
        }
      });
    }
  }, []);

  const handleUpdate = () => {
    updateRequested.current = true;
    navigator.serviceWorker.getRegistrations().then((registrations) => {
      for (const registration of registrations) {
        if (registration.waiting) {
          // This tells the waiting SW to take over immediately
          registration.waiting.postMessage({ type: 'SKIP_WAITING' });
        }
      }
    });
  };

  const handleLater = () => {
    sessionStorage.setItem(DISMISS_KEY, '1');
    setShowPrompt(false);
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
            <p className="text-xs text-muted-foreground">
              A new version of Nommable is ready. Updating reloads the page; your place in the app will be lost.
            </p>
          </div>
          <button
            onClick={handleLater}
            aria-label="Dismiss update prompt"
            className="rounded-md p-1 text-muted-foreground hover:bg-accent hover:text-foreground"
          >
            <X className="h-4 w-4" />
          </button>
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
