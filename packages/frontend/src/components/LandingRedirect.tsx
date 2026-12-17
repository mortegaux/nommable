import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { preferencesApi } from '@/services/api';
import { LANDING_PAGES } from '@nommable/shared';

/**
 * Index-route redirect (issue #178): sends the user to their configured
 * landing page, falling back to /dashboard when unset, invalid (stale
 * value from an older build), or unreachable. The fetch runs on every
 * visit to `/` — cheap, and it means a preference change takes effect
 * without a reload.
 */
export function LandingRedirect() {
  const navigate = useNavigate();
  const [resolved, setResolved] = useState(false);

  useEffect(() => {
    let cancelled = false;
    preferencesApi
      .getPreferences()
      .then((response) => {
        if (cancelled) return;
        const page = response.data?.defaultLandingPage;
        const target =
          page && (LANDING_PAGES as readonly string[]).includes(page)
            ? `/${page}`
            : '/dashboard';
        navigate(target, { replace: true });
        setResolved(true);
      })
      .catch(() => {
        if (cancelled) return;
        navigate('/dashboard', { replace: true });
        setResolved(true);
      });
    return () => {
      cancelled = true;
    };
  }, [navigate]);

  if (!resolved) {
    return <div className="flex h-screen items-center justify-center">Loading...</div>;
  }
  return null;
}