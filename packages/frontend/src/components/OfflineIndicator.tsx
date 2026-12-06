import { useEffect, useState } from 'react';
import { WifiOff } from 'lucide-react';

/**
 * Honest offline state for the PWA: a persistent banner whenever the
 * browser reports no network. Cached data may still render (the service
 * worker serves read-only GETs), but nothing can be saved, so the banner
 * says so plainly instead of letting writes pretend to succeed.
 */
export function OfflineIndicator() {
  const [offline, setOffline] = useState(
    typeof navigator !== 'undefined' ? !navigator.onLine : false
  );

  useEffect(() => {
    const goOffline = () => setOffline(true);
    const goOnline = () => setOffline(false);
    window.addEventListener('offline', goOffline);
    window.addEventListener('online', goOnline);
    return () => {
      window.removeEventListener('offline', goOffline);
      window.removeEventListener('online', goOnline);
    };
  }, []);

  if (!offline) return null;

  return (
    <div
      role="status"
      aria-live="polite"
      className="fixed top-0 inset-x-0 z-50 flex items-center justify-center gap-2 bg-amber-500 px-4 py-2 text-xs font-medium text-amber-950 shadow"
    >
      <WifiOff className="h-3.5 w-3.5 shrink-0" />
      <span>
        You are offline. Showing cached data. Changes cannot be saved until you are back online.
      </span>
    </div>
  );
}
