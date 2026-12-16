# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project Overview

Nommable is a self-hosted recipe management system with optional multi-provider AI features. TypeScript monorepo with three npm workspace packages: `@nommable/shared`, `@nommable/backend`, `@nommable/frontend`. AI providers: OpenAI, Anthropic, Google AI, OpenRouter, Ollama (BYOK), plus a hosted "Coordinator" gateway used for managed instances (credits + proxied chat).

## Common Commands

```bash
npm install                # Install all workspace dependencies
npm run dev                # Run backend + frontend concurrently
npm run dev:backend        # Backend dev server on :3001 (tsx watch)
npm run dev:frontend       # Frontend dev server on :5173 (Vite)
npm run build              # Build all packages (shared must build first)
npm run build:shared       # Build only @nommable/shared
npm run lint               # ESLint 9 flat config (eslint.config.mjs)
npm run format             # Prettier across all packages
npm test                   # All workspaces (backend: jest --runInBand, frontend: vitest)

# Tests (per package)
npm run test -w packages/backend    # Jest + supertest
npm run test -w packages/frontend   # Vitest + Testing Library

# Database
npm run migration:generate -w packages/backend -- -n Name
npm run migration:run -w packages/backend
npm run migration:revert -w packages/backend

# Docker
docker-compose up -d       # Single-container stack (Express + SQLite + bundled SPA on :8992)
```

## Architecture

**Monorepo layout:** `packages/shared` (types) → `packages/backend` (Express API) → `packages/frontend` (React SPA). Shared types must be built before backend or frontend typecheck.

### Backend (`packages/backend`)

Express.js + TypeORM + SQLite (`better-sqlite3`, WAL mode) + Better Auth. Layered architecture:

- **Routes** (`src/api/routes/`) define endpoints and wire middleware; `routes/index.ts` mounts all routers under `/api`
- **Controllers** (`src/api/controllers/`) are thin request handlers that delegate to services
- **Services** (`src/services/`) contain all business logic, organized by domain (`ai`, `recipe`, `meal-plan`, `pantry`, `shopping-list`, `webhook`, `coordinator`, `auth`, `backup`, `scraper`, `settings`, ...)
- **Entities** (`src/db/entities/`) are TypeORM models mapping to SQLite tables
- **Auth** (`src/lib/auth.ts`) configures Better Auth; `src/api/middleware/auth.ts` verifies Better Auth sessions, `Authorization: Bearer` session tokens, and personal API tokens (`nom_` prefix)
- **Middleware** (`src/api/middleware/`): auth, validation (Zod), file upload (Multer), backup-upload, branding-upload, role checks, error handling

**AI service pattern:** `IAIProvider` interface in `src/services/ai/types.ts`. Implementations in `src/services/ai/providers/`: openai, anthropic, google, openrouter (extends OpenAI), ollama, plus `coordinator.provider.ts` which proxies every text call through the external Coordinator gateway (image methods unsupported there). `AIService` (`src/services/ai/ai.service.ts`) is a static class acting as factory + resolver:

- Three modes via `getAIMode()`: `shared` (single global `AIConfig` row), `per-user` (BYOK — each user's own key; the default), `managed` (no global row: user key → Coordinator → instance env key)
- `createProvider()` decrypts the stored key (AES-256-GCM), fails closed on an SSRF check of any stored `baseUrl`, and constructs the provider. Instances cached per user in `providerCache`; model lists cached 1h in `modelCache`. Call `AIService.clearCache(userId?)` when AI config changes
- Per-user and global AI config share the `AIConfig` entity/table (`isGlobal` discriminates; `ai_mode` only meaningful on the global row; separate `image_model` / `image_api_key`)

**Key details:**

- Single SQLite database (`DB_PATH`, defaults to `/data/nommable.db` in Docker when `/data` exists, else `./nommable.db`) with WAL mode and `foreign_keys = ON`
- TypeORM `synchronize: false` (schema is built/upgraded by migrations on startup, `migrationsRun: true`). Migrations are **frozen history** — never edit an applied migration, add a new one. They are exempt from `no-useless-escape` linting because db-upgrade fixtures replay them over old baselines
- Admin account is created via the first-run onboarding wizard (`GET /api/setup/status`, `POST /api/setup/complete`) — no auto-seeded admin unless `SEED_ADMIN_ON_BOOT=true`
- Swagger docs at `/api/docs`, gated by `config.swagger.enabled`
- All queries enforce user ownership via `userId` field. Shared library toggles in `SystemSettingsService` (`sharedRecipes`, `sharedMealPlans`, `sharedCollections`, ...) are **read relaxations only**: when enabled, all users may view that content, but mutations (update/delete/bulk) must always stay owner-scoped (`{ id, userId }`) regardless of the toggle — wiring toggles into mutation queries was a cross-user write vulnerability. Recipe references in meal plans are also owner-validated (`assertRecipesOwnedBy`), so shared mode never lets one user read another's recipe through a meal plan

### Subsystems beyond the core CRUD

- **Credits / billing** (`features/billing`, `services/coordinator/`): `User.creditsRemaining` (default 10) meters AI usage on managed instances. With a Coordinator configured (`COORDINATOR_URL` / `COORDINATOR_API_KEY`), chat and billing (plans, checkout, portal, ledger) proxy to the external service via `CoordinatorClient`; without it, `AIService.consumeManagedCredit()` decrements the local counter. Routes: `/api/billing`
- **API tokens** (`services/auth/api-token.service.ts`): personal access tokens (`nom_` + 32 hex bytes), only SHA-256 hashes stored, optional expiry, soft revoke, and a scope (`full` = general API, `feed` = read-only iCal feeds). `authMiddleware` accepts only `full` tokens; the iCal feed routes accept `?token=` of `feed` scope only (`feedAuthMiddleware` rejects full-scope tokens with 403). Routes: `/api/tokens`
- **Webhooks** (`services/webhook/`): users register endpoints with subscribed events (`WEBHOOK_EVENTS`: recipe.created, meal_plan.*, shopping_list.*, pantry.low_stock, batch_cook.*); payloads HMAC-SHA256 signed (`X-Nommable-Signature`), secrets encrypted at rest; SSRF-guarded delivery with opt-in `WEBHOOK_ALLOW_PRIVATE_NETWORKS` for LAN targets; 3 attempts; delivery history pruned to 50 per webhook. Routes: `/api/webhooks`
- **Recipe share links** (`services/recipe/recipe-share.service.ts`): public read-only links with 256-bit tokens, optional `maxAccesses` view limit (race-safe conditional UPDATE) and expiration, soft revoke. Guest view `GET /api/recipes/share/:token` is registered **before** `authMiddleware` and returns a whitelisted `PublicRecipeView` (never userId, notes, tags, or internal ids); all failure modes return the same 404. Owner endpoints live in `recipe.routes.ts` — there is no recipe-share.routes.ts
- **Import review** (`services/recipe/import-confidence.service.ts`): URL/text/image captures are scored 0–1; missing title/instructions/ingredients or score < 0.7 ⇒ `importStatus = review_required` with a persisted confidence report and `sourceSnapshot` for side-by-side review. Captures that fail outright land in the `failed_imports` retry queue. Routes under `/api/recipes`: `/import`, `/check-duplicate`, `/review-queue`, `/:id/confirm-import`, `/:id/repair`, `/failed-imports*`

### Frontend (`packages/frontend`)

React 18 + Vite + Tailwind CSS (class-based dark mode) + Radix UI primitives with hand-rolled components in `src/components/` (no shadcn/ui directory, no TanStack Query — direct Axios calls + local state). React Router 7.

- **Feature-based structure** in `src/features/`: ai, analytics, auth, batch-cooking, billing, collections, errors (404 page only — no ErrorBoundary), feedback (admin inbox), gamification, kitchen-today (dashboard derivation rules + tests), layout (DashboardLayout shell + sidebar nav), meal-plans, pantry, preferences, recipes, settings, setup, shopping-lists
- **State:** six Zustand stores in `src/store/` — auth, branding, confirm, recipeCreate, theme (light/dark/system, persisted to localStorage), toast. Most have co-located tests
- **API client:** `src/services/api.ts` — Axios instance (baseURL `/api`), Bearer interceptor from `localStorage['token']`; 402 → `nommable:out-of-credits` window event (consumed by OutOfCreditsModal); 401 → clear token and redirect to /login. Namespaced exports per domain (`recipeApi`, `aiApi`, `billingApi`, `tokenApi`, `webhookApi`, ...)
- **Routing:** `App.tsx` with `ProtectedRoute` / `PublicAuthRoute` / `AdminRoute` guards. Public routes: `/setup`, `/login`, `/register`, `/recipes/share/:token`; everything else under `DashboardLayout`. Global components after `<Routes>`: ToastHost, ConfirmHost, OutOfCreditsModal, PWA install/update prompts, OfflineIndicator
- **Feedback widget:** `src/components/FeedbackWidget.tsx`, mounted once in DashboardLayout; admin triage inbox at `/admin/feedback`
- Dev server proxies `/api/*` and `/uploads/*` to backend on :3001 (see `vite.config.ts`)

### Shared (`packages/shared`)

Pure TypeScript types in `src/types/` (ai, recipe, meal-plan, meal-plan-generation, meal-plan-template, shopping-list, pantry, collection, import, feedback, rating, taxonomy, system, backup, user, pagination). No runtime code beyond type exports.

## Adding Features

**New API endpoint:** Define types in `packages/shared/src/types/` → entity in `db/entities/` + migration → service in `services/` → controller in `api/controllers/` → route in `api/routes/` (mount in `routes/index.ts`) → frontend API namespace in `services/api.ts` → use in components.

**New AI provider:** Implement `IAIProvider` in `services/ai/providers/` → add a case to `AIService.createProviderInstance()` → add the option to frontend AI settings (`features/ai/` and `features/settings/UserAIKeySettings.tsx`).

**New frontend feature:** Create folder in `src/features/` → add routes in `App.tsx` → add nav link in `features/layout/DashboardLayout.tsx`.

## Code Style

- TypeScript strict mode, ES2022 target (root `tsconfig.json`, composite projects)
- ESLint 9 flat config (`eslint.config.mjs`): recommended sets + `no-unused-vars` error (`_`-prefixed ignored), `no-explicit-any` warning
- Prettier: single quotes, semicolons, 100 char width, es5 trailing commas, 2-space indent
- Functional React components with hooks
- Tests: backend uses Jest (`src/__tests__/`, supertest for routes); frontend uses Vitest + Testing Library (co-located `*.test.tsx`). `scripts/ci/` has `verify-migrations.mjs` and `smoke-test.sh` used by CI

## Docs

`DEPLOYMENT.md` is the authoritative production install/upgrade guide. `docs/` contains design tokens, a security threat checklist, an upgrade/rollback runbook, and release notes.