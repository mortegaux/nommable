import { useEffect } from 'react';
import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom';
import { ToastHost } from '@/components/ToastHost';
import { ConfirmHost } from '@/components/ConfirmHost';
import { OutOfCreditsModal } from '@/components/OutOfCreditsModal';
import { PWAUpdatePrompt } from '@/components/PWAUpdatePrompt';
import { PWAInstallPrompt } from '@/components/PWAInstallPrompt';
import { OfflineIndicator } from '@/components/OfflineIndicator';
import { LandingRedirect } from '@/components/LandingRedirect';
import { useAuthStore } from '@/store/auth.store';
import { useBrandingStore } from '@/store/branding.store';

// Features
import LoginPage from '@/features/auth/LoginPage';
import RegisterPage from '@/features/auth/RegisterPage';
import DashboardLayout from '@/features/layout/DashboardLayout';
import RecipesPage from '@/features/recipes/RecipesPage';
import RecipeDetailPage from '@/features/recipes/RecipeDetailPage';
import RecipeForm from '@/features/recipes/RecipeForm';
import RecipeEditPage from '@/features/recipes/RecipeEditPage';
import { ImportReviewPage } from '@/pages/ImportReviewPage';
import MealPlansPage from '@/features/meal-plans/MealPlansPage';
import MealPlanBuilder from '@/features/meal-plans/MealPlanBuilder';
import MealPlanDashboard from '@/features/meal-plans/MealPlanDashboard';
import ShoppingListsPage from '@/features/shopping-lists/ShoppingListsPage';
import SettingsPage from '@/features/settings/SettingsPage';
import TaxonomyManagement from '@/features/settings/TaxonomyManagement';
import PantryPage from '@/features/pantry/PantryPage';
import AnalyticsPage from '@/features/analytics/AnalyticsPage';
import BatchCookingPage from '@/features/batch-cooking/BatchCookingPage';
import GamificationPage from '@/features/gamification/GamificationPage';
import CollectionsPage from '@/features/collections/CollectionsPage';
import KitchenTodayPage from '@/features/kitchen-today/KitchenTodayPage';
import CollectionDetailPage from '@/features/collections/CollectionDetailPage';
import NotFoundPage from '@/features/errors/NotFoundPage';
import FeedbackInboxPage from '@/features/feedback/FeedbackInboxPage';
import SetupWizardPage from '@/features/setup/SetupWizardPage';
import GuestRecipePage from '@/pages/GuestRecipePage';

function TransientAuthError() {
  const checkAuth = useAuthStore((state) => state.checkAuth);
  return (
    <div className="flex h-screen items-center justify-center px-8">
      <div className="max-w-md text-center">
        <h1 className="text-lg font-medium">Connection issue</h1>
        <p className="mt-2 text-sm text-muted-foreground">
          Couldn't reach the server to verify your session. Your session is safe —
          this is a temporary connection problem, not a logout.
        </p>
        <button
          type="button"
          onClick={() => checkAuth()}
          className="mt-4 rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground"
        >
          Retry
        </button>
      </div>
    </div>
  );
}

function ProtectedRoute({ children }: { children: React.ReactNode }) {
  const { user, isLoading, needsSetup, authError } = useAuthStore();

  if (isLoading) {
    return <div className="flex h-screen items-center justify-center">Loading...</div>;
  }

  if (needsSetup) {
    return <Navigate to="/setup" replace />;
  }

  if (authError === 'transient') {
    return <TransientAuthError />;
  }

  if (!user) {
    return <Navigate to="/login" replace />;
  }

  return <>{children}</>;
}

function PublicAuthRoute({ children }: { children: React.ReactNode }) {
  const { isLoading, needsSetup } = useAuthStore();

  if (isLoading) {
    return <div className="flex h-screen items-center justify-center">Loading...</div>;
  }

  if (needsSetup) {
    return <Navigate to="/setup" replace />;
  }

  return <>{children}</>;
}

function AdminRoute({ children }: { children: React.ReactNode }) {
  const { user, isLoading, needsSetup, authError } = useAuthStore();

  if (isLoading) {
    return <div className="flex h-screen items-center justify-center">Loading...</div>;
  }

  if (needsSetup) {
    return <Navigate to="/setup" replace />;
  }

  if (authError === 'transient') {
    return <TransientAuthError />;
  }

  if (!user || user.role !== 'admin') {
    return <Navigate to="/" replace />;
  }

  return <>{children}</>;
}

function App() {
  const checkAuth = useAuthStore((state) => state.checkAuth);
  const loadBranding = useBrandingStore((state) => state.loadBranding);

  useEffect(() => {
    checkAuth();
    loadBranding();
  }, [checkAuth, loadBranding]);

  return (
    <BrowserRouter>
      <Routes>
        <Route path="/setup" element={<SetupWizardPage />} />
        {/* Public read-only recipe view for share links - issue #29.
            Outside ProtectedRoute: share-link visitors are unauthenticated. */}
        <Route path="/recipes/share/:token" element={<GuestRecipePage />} />
        <Route
          path="/login"
          element={
            <PublicAuthRoute>
              <LoginPage />
            </PublicAuthRoute>
          }
        />
        <Route
          path="/register"
          element={
            <PublicAuthRoute>
              <RegisterPage />
            </PublicAuthRoute>
          }
        />

        <Route
          path="/"
          element={
            <ProtectedRoute>
              <DashboardLayout />
            </ProtectedRoute>
          }
        >
          {/* Issue #178: preference-driven landing page (falls back to /dashboard) */}
          <Route index element={<LandingRedirect />} />
          <Route path="dashboard" element={<KitchenTodayPage />} />
          <Route path="kitchen-today" element={<Navigate to="/dashboard" replace />} />
          <Route path="recipes" element={<RecipesPage />} />
          <Route path="recipes/new" element={<RecipeForm />} />
          <Route path="recipes/:id/edit" element={<RecipeEditPage />} />
          <Route path="recipes/:id" element={<RecipeDetailPage />} />
          <Route path="recipes/review" element={<ImportReviewPage />} />
          <Route path="collections" element={<CollectionsPage />} />
          <Route path="collections/:id" element={<CollectionDetailPage />} />
          <Route path="meal-plans" element={<MealPlansPage />} />
          <Route path="meal-plans/new" element={<MealPlanBuilder />} />
          <Route path="meal-plans/:id" element={<MealPlanDashboard />} />
          <Route path="shopping-lists" element={<ShoppingListsPage />} />
          <Route path="shopping-lists/:id" element={<ShoppingListsPage />} />
          <Route path="pantry" element={<PantryPage />} />
          <Route path="batch-cooking" element={<BatchCookingPage />} />
          <Route path="analytics" element={<AnalyticsPage />} />
          <Route path="achievements" element={<GamificationPage />} />
          <Route path="settings" element={<SettingsPage />} />
          <Route path="settings/taxonomies" element={<TaxonomyManagement />} />
          {/* Branding moved into the settings shell as an admin section. */}
          <Route
            path="settings/branding"
            element={
              <AdminRoute>
                <Navigate to="/settings?tab=admin&section=branding" replace />
              </AdminRoute>
            }
          />
          <Route
            path="admin/feedback"
            element={
              <AdminRoute>
                <FeedbackInboxPage />
              </AdminRoute>
            }
          />
          <Route path="*" element={<NotFoundPage />} />
        </Route>

        <Route path="*" element={<NotFoundPage />} />
      </Routes>
      <ToastHost />
      <ConfirmHost />
      <OutOfCreditsModal />
      <PWAUpdatePrompt />
      <PWAInstallPrompt />
      <OfflineIndicator />
    </BrowserRouter>
  );
}

export default App;
