import axios from 'axios';
import OpenAI from 'openai';
import { AIProvider, AIModelInfo, AIGeneratedRecipe, AIMode } from '@nommable/shared';
import { logger } from '../../utils/logger';
import type { Response } from 'express';
import { AppDataSource } from '../../db/data-source';
import { AppError } from '../../api/middleware/error-handler';
import { AIConfig, User } from '../../db/entities';
import { Recipe } from '../../db/entities/Recipe';
import { config } from '../../config';
import { safeDecrypt } from '../../utils/crypto';
import { assertSafeAiBaseUrl } from '../../utils/ssrf-guard';
import { parseRecipeFromTextHeuristic, normalizeRawRecipeJson } from '../../utils/recipe-text-parser';
import { ImageStorageService } from '../image-storage.service';
import { OpenAIProvider } from './providers/openai.provider';
import { AnthropicProvider } from './providers/anthropic.provider';
import { GoogleProvider } from './providers/google.provider';
import { OllamaProvider } from './providers/ollama.provider';
import { CoordinatorAIProvider } from './providers/coordinator.provider';
import { coordinatorClient } from '../coordinator/coordinator.client';
import {
  OpenRouterProvider,
  OPENROUTER_BASE_URL,
  OPENROUTER_DEFAULT_TEXT_MODEL,
  OPENROUTER_DEFAULT_IMAGE_MODEL,
} from './providers/openrouter.provider';
import { IAIProvider } from './types';
import {
  managedGoogleFlashChain,
  managedGoogleFlashImageChain,
  resolveManagedGoogleImageModel,
  resolveManagedGoogleModel,
} from './managed-google-model';

/**
 * Key distribution mode for this instance (stored on the global ai_configs row).
 * - 'shared': every user uses the admin-configured global key (default, legacy behavior).
 * - 'per-user': each user supplies their own key via Settings -> AI Key. There is NO
 *   fallback to the global key; users without a key get a friendly 403 on AI endpoints.
 */
export const AI_KEY_REQUIRED_CODE = 'AI_KEY_REQUIRED';
export const AI_KEY_REQUIRED_MESSAGE =
  'AI is not configured for your account. Add your API key in Settings to enable AI features.';
export const AI_OUT_OF_CREDITS_CODE = 'OUT_OF_CREDITS';
export const AI_OUT_OF_CREDITS_MESSAGE =
  'Out of AI credits. Add your own API key in Settings for unlimited use, or contact your admin for more credits.';

export interface AIResolutionFailure {
  mode: AIMode;
  reason: 'no-user-key' | 'not-configured' | 'out-of-credits';
}

/** Where a resolved provider draws its key from — drives credit metering. */
export type AIProviderSource = 'personal' | 'instance' | 'managed';

export type AIProviderResolution =
  | { ok: true; provider: IAIProvider; mode: AIMode; source: AIProviderSource }
  | ({ ok: false } & AIResolutionFailure);

/**
 * Send the standard "AI unavailable" response for an endpoint.
 * Per-user mode without a personal key -> 403 with a machine-readable code so the
 * frontend can render an inline "add your API key" prompt instead of a raw error.
 */
export const AI_PROVIDER_ERROR_CODE = 'AI_PROVIDER_ERROR';

/**
 * Shape of the error objects thrown by AI provider SDKs / axios (HTTP errors
 * carry `response.data`, plain Errors carry `message`). Used to narrow
 * `unknown` catch values without `any`.
 */
interface ProviderErrorShape {
  response?: {
    data?: {
      error?: { message?: unknown };
      message?: unknown;
    };
  };
  message?: unknown;
}

/** Best-effort human-readable message from an unknown thrown value. */
function errMessage(e: unknown): string {
  if (e instanceof Error) return e.message;
  if (typeof e === 'string') return e;
  const shaped = e as ProviderErrorShape | null | undefined;
  const candidates = [
    shaped?.response?.data?.error?.message,
    shaped?.response?.data?.message,
    shaped?.message,
  ];
  const found = candidates.find((c): c is string => typeof c === 'string' && c.length > 0);
  return typeof found === 'string' ? found : '';
}

/** Minimal shapes for external model-catalog payloads parsed in this file. */
interface OpenAIModelEntry {
  id: string;
}

interface AnthropicModelEntry {
  id: string;
  display_name?: string;
}

interface GoogleModelEntry {
  name: string;
  displayName?: string;
  description?: string;
  supportedGenerationMethods?: string[];
}

interface OllamaModelEntry {
  name: string;
  size?: number;
}

interface OpenRouterModelEntry {
  id?: string;
  name?: string;
  description?: string;
  architecture?: { output_modalities?: unknown; input_modalities?: unknown };
}

interface OpenRouterImageModelEntry {
  id?: string;
  name?: string;
  description?: string;
}

/**
 * Convert an error thrown by an AI provider call into a 502 AppError that
 * carries the provider's own message — so the user sees "Incorrect API key
 * provided" or "model not found" instead of a generic 500. AppErrors (our
 * own operational errors) pass through untouched.
 */
export function providerError(error: unknown): AppError {
  if (error instanceof AppError) return error;
  const shaped = error as ProviderErrorShape | null | undefined;
  const candidates = [
    shaped?.response?.data?.error?.message,
    shaped?.response?.data?.message,
    shaped?.message,
  ];
  const providerMessage =
    candidates.find((c): c is string => typeof c === 'string' && c.length > 0) ??
    'Unknown provider error';
  const trimmed =
    providerMessage.length > 300 ? `${providerMessage.slice(0, 300)}…` : providerMessage;
  const err = new AppError(502, `AI provider error: ${trimmed}`);
  err.code = AI_PROVIDER_ERROR_CODE;
  return err;
}

export function sendAIUnavailable(res: Response, failure: AIResolutionFailure): Response {
  if (failure.reason === 'no-user-key') {
    return res.status(403).json({ error: AI_KEY_REQUIRED_MESSAGE, code: AI_KEY_REQUIRED_CODE });
  }
  if (failure.reason === 'out-of-credits') {
    return res.status(402).json({ error: AI_OUT_OF_CREDITS_MESSAGE, code: AI_OUT_OF_CREDITS_CODE });
  }
  return res.status(400).json({ error: 'AI provider not configured', code: 'AI_NOT_CONFIGURED' });
}

export class AIService {
  private static providerCache: Map<string, IAIProvider> = new Map();
  private static modelCache: Map<string, { timestamp: number; models: AIModelInfo[] }> = new Map();
  private static readonly MODEL_CACHE_TTL = 60 * 60 * 1000; // 1 hour

  /**
   * The instance's effective AI mode:
   * - a saved global config row decides 'shared' vs 'per-user';
   * - no global row + at least one provider key in the server environment is
   *   'managed' (the operator's env key serves everyone, metered by credits);
   * - no global row and no env key falls back to 'per-user' — Nommable ships
   *   BYOK-first: every user brings their own key (or Ollama) under
   *   Settings → AI. The managed/credits path above is untouched, so an
   *   instance whose operator sets env keys or a coordinator still meters
   *   credits — switching back from BYOK-first is an operator action, not a
   *   code change.
   */
  static async getAIMode(): Promise<AIMode> {
    const globalConfig = await this.getGlobalConfig();
    if (globalConfig) {
      return globalConfig.aiMode === 'per-user' ? 'per-user' : 'shared';
    }
    return this.getManagedEnvProviders().length > 0 || coordinatorClient.isConfigured()
      ? 'managed'
      : 'per-user';
  }

  /** The single admin-managed, instance-wide AI config (isGlobal = true). */
  static async getGlobalConfig(): Promise<AIConfig | null> {
    const aiConfigRepo = AppDataSource.getRepository(AIConfig);
    return aiConfigRepo.findOne({ where: { isGlobal: true } });
  }

  /**
   * Providers whose keys are configured in the server environment. Those
   * keys belong to whoever operates the server (the "managed" key on a
   * hosted instance), never to instance settings stored in the database.
   */
  static getManagedEnvProviders(): AIProvider[] {
    const providers: AIProvider[] = [];
    if (config.ai.openai.apiKey) providers.push('openai');
    if (config.ai.anthropic.apiKey) providers.push('anthropic');
    if (config.ai.google.apiKey) providers.push('google');
    if (config.ai.openrouter.apiKey) providers.push('openrouter');
    return providers;
  }

  /**
   * A managed instance runs on operator-provided env keys and has no
   * admin-saved global config — the setup wizard's Managed AI choice
   * deliberately leaves the global row absent so resolution falls back
   * to the environment. On such an instance the shared/per-user key
   * settings do not apply: AI is already provided, and usage is metered
   * by user credits instead.
   */
  static async isManagedInstance(): Promise<boolean> {
    if (this.getManagedEnvProviders().length === 0 && !coordinatorClient.isConfigured()) {
      return false;
    }
    const globalConfig = await this.getGlobalConfig();
    return !globalConfig;
  }

  /** A user's own BYOK config row (isGlobal = false), if they saved one. */
  static async getUserConfig(userId: string): Promise<AIConfig | null> {
    const aiConfigRepo = AppDataSource.getRepository(AIConfig);
    return aiConfigRepo.findOne({ where: { userId, isGlobal: false } });
  }

  /** Priority order when several provider keys exist in the server environment. */
  private static readonly ENV_PROVIDER_PRIORITY: AIProvider[] = [
    'openai',
    'google',
    'anthropic',
    'openrouter',
  ];

  /**
   * Default text model per provider for environment-key (managed) resolution.
   * Google is the exception: getProvider resolves it dynamically from
   * Google's live model list (see managed-google-model.ts) because a
   * hardcoded Gemini id rots — `gemini-2.0-flash` was shut down 2026-06-01
   * and hard-failed every managed Google query. The google entry below is
   * kept only as documentation of the fallback chain's head; managed Google
   * resolution never reads it.
   */
  private static readonly ENV_DEFAULT_MODELS: Record<string, string> = {
    openai: 'gpt-6-luna',
    google: 'gemini-3.8-flash',
    anthropic: 'claude-haiku-5-5',
    openrouter: 'openai/gpt-6-luna',
  };

  /** The env-key provider a managed/shared fallback should use, if any. */
  static pickEnvProvider(): { provider: AIProvider; model: string } | null {
    const available = this.getManagedEnvProviders();
    for (const provider of this.ENV_PROVIDER_PRIORITY) {
      if (available.includes(provider)) {
        return { provider, model: this.ENV_DEFAULT_MODELS[provider] };
      }
    }
    return null;
  }

  /**
   * Credit-metering state for a caller. Usage is metered only on managed
   * instances, and never when the caller uses their own enabled personal key.
   */
  static async getManagedCreditState(
    userId?: string
  ): Promise<{ metered: boolean; balance: number }> {
    if (!userId) return { metered: false, balance: 0 };
    if (!(await this.isManagedInstance())) return { metered: false, balance: 0 };
    const userConfig = await this.getUserConfig(userId);
    if (userConfig?.enabled) return { metered: false, balance: 0 };

    if (coordinatorClient.isConfigured()) {
      try {
        const account = await coordinatorClient.getAccount(userId);
        return { metered: true, balance: account.creditBalance };
      } catch (err) {
        logger.warn({ err, userId }, 'Failed to fetch credit balance from Coordinator');
        return { metered: true, balance: 0 };
      }
    }

    const userRepo = AppDataSource.getRepository(User);
    const user = await userRepo.findOne({ where: { id: userId } });
    return { metered: true, balance: user?.creditsRemaining ?? 0 };
  }

  /**
   * Charge one credit for a successful managed AI generation. Call only after
   * the generation succeeded; a no-op whenever the caller is not metered.
   */
  static async consumeManagedCredit(userId?: string): Promise<void> {
    if (coordinatorClient.isConfigured()) {
      // Coordinator /api/v1/proxy/chat atomically deducts credits on the central ledger.
      return;
    }
    const state = await this.getManagedCreditState(userId);
    if (!state.metered || state.balance <= 0) return;
    const userRepo = AppDataSource.getRepository(User);
    await userRepo.decrement({ id: userId! }, 'creditsRemaining', 1);
  }

  /**
   * Resolve the AI provider for a requesting user.
   * - per-user mode: the user's own enabled key only. No fallback to the global
   *   key; users without a key get null (callers should 403 via resolveProvider()).
   * - managed mode: the user's own enabled key when they have one, otherwise
   *   the operator's environment key (any supported provider, not just OpenAI).
   * - shared mode: the admin-configured global key for everyone; when no global
   *   row exists, the same environment-key fallback applies.
   */
  static async getProvider(userId?: string): Promise<IAIProvider | null> {
    const mode = await this.getAIMode();
    const aiConfigRepo = AppDataSource.getRepository(AIConfig);

    if (mode === 'per-user') {
      if (!userId) {
        return null;
      }
      // Check cache first
      const cacheKey = `user:${userId}`;
      if (this.providerCache.has(cacheKey)) {
        return this.providerCache.get(cacheKey)!;
      }

      const aiConfig = await aiConfigRepo.findOne({
        where: { userId, isGlobal: false, enabled: true },
      });

      if (!aiConfig) {
        return null;
      }

      const provider = await this.createProvider(aiConfig, mode);
      if (provider) {
        this.providerCache.set(cacheKey, provider);
      }

      return provider;
    }

    // Managed mode: a user's own enabled key wins over the operator's key.
    if (mode === 'managed' && userId) {
      const cacheKey = `user:${userId}`;
      if (this.providerCache.has(cacheKey)) {
        return this.providerCache.get(cacheKey)!;
      }
      const userConfig = await this.getUserConfig(userId);
      if (userConfig?.enabled) {
        const provider = await this.createProvider(userConfig, 'per-user');
        if (provider) {
          this.providerCache.set(cacheKey, provider);
          return provider;
        }
      }
      // No usable personal key — route through central Coordinator if configured.
      if (coordinatorClient.isConfigured()) {
        return new CoordinatorAIProvider(userId, coordinatorClient);
      }
      // Otherwise fall through to the operator's env key.
    }

    // Shared/managed: the admin-configured global key, or the env-key fallback.
    const cacheKey = 'shared';
    if (this.providerCache.has(cacheKey)) {
      return this.providerCache.get(cacheKey)!;
    }

    const aiConfig = await aiConfigRepo.findOne({
      where: { isGlobal: true, enabled: true },
    });

    if (!aiConfig) {
      const envPick = this.pickEnvProvider();
      if (!envPick) {
        return null;
      }
      if (envPick.provider === 'google') {
        // Managed Google: never trust a stored or hardcoded model id. Resolve
        // the newest stable Flash from Google's live model list (cached
        // ~1h), with a request-time fallback down the Flash chain if the
        // resolved model disappears mid-flight. The provider is deliberately
        // NOT stored in providerCache: caching it would pin the resolved
        // model for the process lifetime and defeat the live-list refresh
        // (model-change awareness is the resolution path itself, not a
        // scheduler). Resolution is cached, so this costs one lookup per
        // request, not one Google API call.
        const googleKey = config.ai.google.apiKey;
        if (!googleKey) {
          return null;
        }
        const model = await resolveManagedGoogleModel(googleKey);
        // Managed image generation resolves its own model the same way:
        // the text resolution never applied to images, and the provider's
        // hardcoded image chain started with the dead `gemini-2.0-flash`.
        // Resolving here (same cached live list) makes recipe+image work.
        const imageModel = await resolveManagedGoogleImageModel(googleKey);
        return this.createProviderInstance('google', googleKey, model, undefined, {
          managedFallbackChain: managedGoogleFlashChain(model),
          managedImageChain: managedGoogleFlashImageChain(imageModel),
        });
      }
      const provider = this.createProviderInstance(envPick.provider, undefined, envPick.model);
      if (provider) {
        this.providerCache.set(cacheKey, provider);
      }
      return provider;
    }

    const provider = await this.createProvider(aiConfig, mode);
    if (provider) {
      this.providerCache.set(cacheKey, provider);
    }

    return provider;
  }

  /**
   * Resolve a provider for an endpoint, distinguishing "user needs to add a key"
   * from "nothing configured". Pair with sendAIUnavailable() in controllers.
   */
  static async resolveProvider(userId?: string): Promise<AIProviderResolution> {
    const mode = await this.getAIMode();
    const provider = await this.getProvider(userId);
    if (!provider) {
      if (mode === 'per-user') {
        return { ok: false, mode, reason: 'no-user-key' };
      }
      return { ok: false, mode, reason: 'not-configured' };
    }

    let source: AIProviderSource = mode === 'per-user' ? 'personal' : 'instance';
    if (mode === 'managed') {
      const userConfig = userId ? await this.getUserConfig(userId) : null;
      source = userConfig?.enabled ? 'personal' : 'managed';
      if (source === 'managed') {
        // Metered usage: no balance, no generation (402 via sendAIUnavailable).
        const { balance } = await this.getManagedCreditState(userId);
        if (balance <= 0) {
          return { ok: false, mode, reason: 'out-of-credits' };
        }
      }
    }
    return { ok: true, provider, mode, source };
  }

  static createProviderInstance(
    provider: AIProvider,
    apiKey?: string,
    model?: string,
    baseUrl?: string,
    options?: { managedFallbackChain?: string[]; managedImageChain?: string[] }
  ): IAIProvider | null {
    switch (provider) {
      case 'openai': {
        const openaiKey = apiKey || config.ai.openai.apiKey;
        if (!openaiKey) return null;
        return new OpenAIProvider(openaiKey, model || undefined);
      }

      case 'anthropic': {
        const anthropicKey = apiKey || config.ai.anthropic.apiKey;
        if (!anthropicKey) return null;
        return new AnthropicProvider(anthropicKey, model || undefined);
      }

      case 'google': {
        const googleKey = apiKey || config.ai.google.apiKey;
        if (!googleKey) return null;
        return new GoogleProvider(
          googleKey,
          model || undefined,
          options?.managedFallbackChain || options?.managedImageChain
            ? {
                managedFallbackChain: options.managedFallbackChain,
                managedImageChain: options.managedImageChain,
              }
            : undefined
        );
      }

      case 'ollama': {
        const ollamaUrl = baseUrl || config.ai.ollama.baseUrl || 'http://localhost:11434';
        return new OllamaProvider(ollamaUrl, model || undefined);
      }

      case 'openrouter': {
        const openrouterKey = apiKey || config.ai.openrouter.apiKey;
        if (!openrouterKey) return null;
        return new OpenRouterProvider(openrouterKey, model || undefined);
      }

      default:
        return null;
    }
  }

  private static async createProvider(aiConfig: AIConfig, mode: AIMode): Promise<IAIProvider | null> {
    const provider = aiConfig.provider as AIProvider;
    const apiKey = safeDecrypt(aiConfig.apiKey);
    if (mode === 'per-user' && provider !== 'ollama' && !apiKey) {
      // In per-user mode never fall back to instance-level env keys.
      return null;
    }
    // SSRF guard (issue #125): a stored base URL is user/admin-supplied, so
    // re-validate it before every provider construction. This fails closed
    // for rows saved before the guard existed. Operator env config
    // (config.ai.ollama.baseUrl) is merged inside createProviderInstance and
    // is deliberately NOT validated here.
    if (aiConfig.baseUrl) {
      try {
        await assertSafeAiBaseUrl(aiConfig.baseUrl);
      } catch (err) {
        logger.warn(
          { err, configId: aiConfig.id, userId: aiConfig.userId },
          'Stored AI base URL rejected by SSRF policy; provider unavailable'
        );
        return null;
      }
    }
    return this.createProviderInstance(
      provider,
      apiKey,
      aiConfig.model || undefined,
      aiConfig.baseUrl || undefined
    );
  }

  static clearCache(userId?: string) {
    if (userId) {
      this.providerCache.delete(`user:${userId}`);
    } else {
      this.providerCache.clear();
    }
  }

  static async testConnection(options?: {
    provider?: AIProvider;
    apiKey?: string;
    model?: string;
    baseUrl?: string;
  }): Promise<{ success: boolean; message: string }> {
    try {
      // If testing with specific options (e.g. from the settings form)
      if (options?.provider && options.provider !== 'none') {
        const aiConfigRepo = AppDataSource.getRepository(AIConfig);
        const savedConfig = await aiConfigRepo.findOne({ where: { isGlobal: true } });

        const resolvedApiKey =
          (options.apiKey && options.apiKey.trim()) ||
          safeDecrypt(savedConfig?.apiKey) ||
          (options.provider === 'openai'
            ? config.ai.openai.apiKey
            : options.provider === 'anthropic'
            ? config.ai.anthropic.apiKey
            : options.provider === 'google'
            ? config.ai.google.apiKey
            : options.provider === 'openrouter'
            ? config.ai.openrouter.apiKey
            : undefined);

        // SSRF guard (issue #125): only the user-supplied / stored portion of
        // the resolution chain is validated; the operator env config and the
        // localhost default are trusted and skipped.
        const userSuppliedBaseUrl =
          (options.baseUrl && options.baseUrl.trim()) || savedConfig?.baseUrl || undefined;
        if (userSuppliedBaseUrl) {
          await assertSafeAiBaseUrl(userSuppliedBaseUrl);
        }

        const resolvedBaseUrl =
          (options.baseUrl && options.baseUrl.trim()) ||
          savedConfig?.baseUrl ||
          (options.provider === 'ollama' ? config.ai.ollama.baseUrl : undefined) ||
          'http://localhost:11434';

        const resolvedModel =
          (options.model && options.model.trim()) ||
          savedConfig?.model ||
          undefined;

        const provider = this.createProviderInstance(
          options.provider,
          resolvedApiKey,
          resolvedModel,
          resolvedBaseUrl
        );

        if (!provider) {
          if (options.provider === 'ollama') {
            return {
              success: false,
              message: 'Ollama base URL is missing or invalid.',
            };
          }
          return {
            success: false,
            message: `No API key provided for ${options.provider}. Please enter your API key or save your settings.`,
          };
        }

        try {
          return await provider.testConnection();
        } catch (error) {
          return {
            success: false,
            message: errMessage(error) || 'Failed to test connection',
          };
        }
      }

      // No explicit options: test the admin-configured global key (admin panel).
      const globalConfig = await this.getGlobalConfig();
      const provider =
        globalConfig && globalConfig.enabled ? await this.createProvider(globalConfig, 'shared') : null;

      if (!provider) {
        return {
          success: false,
          message: 'No AI provider configured. Please configure an AI provider in settings.',
        };
      }

      try {
        return await provider.testConnection();
      } catch (error) {
        return {
          success: false,
          message: errMessage(error) || 'Failed to test connection',
        };
      }
    } catch (err) {
      logger.error({ err }, 'AIService.testConnection top-level error');
      return {
        success: false,
        message: errMessage(err) || 'Failed to test AI connection',
      };
    }
  }

  static async listModels(
    providerOrOptions:
      | AIProvider
      | {
          provider: AIProvider;
          apiKey?: string;
          baseUrl?: string;
          refresh?: boolean;
          type?: 'text' | 'image';
        },
    maybeOptions?: {
      apiKey?: string;
      baseUrl?: string;
      refresh?: boolean;
      type?: 'text' | 'image';
    }
  ): Promise<AIModelInfo[]> {
    const provider =
      typeof providerOrOptions === 'string'
        ? providerOrOptions
        : providerOrOptions.provider;
    const options =
      typeof providerOrOptions === 'string' ? maybeOptions : providerOrOptions;

    if (provider === 'none') {
      return [];
    }

    if (options?.type === 'image') {
      if (provider === 'google') {
        // Imagen 3/4 are shut down at Google — image generation now runs on
        // the Nano Banana family (verified against ai.google.dev image docs,
        // 2026-12-11). `gemini-2.5-flash-image` still answers but Google
        // documents it as legacy, so it stays out of the picker.
        return [
          {
            id: 'gemini-3.1-flash-image',
            name: 'Gemini 3.1 Flash Image (Nano Banana 2)',
            description: 'Fast, cost-efficient image generation — Nano Banana 2 tier',
            isDefault: true,
          },
          {
            id: 'gemini-nano-banana-3',
            name: 'Nano Banana 3',
            description: "Google's latest flagship image model — highest quality, up to 8K",
          },
          {
            id: 'gemini-nano-banana-2.1',
            name: 'Nano Banana 2.1',
            description: 'Nano Banana 2 — high-quality generation up to 4K',
          },
          {
            id: 'gemini-3.1-flash-lite-image',
            name: 'Gemini 3.1 Flash Lite Image',
            description: 'Fastest and cheapest image generation',
          },
          {
            id: 'gemini-3-pro-image',
            name: 'Gemini 3 Pro Image (Nano Banana Pro)',
            description: 'Thinking image model for the most complex visual work',
          },
        ];
      }
      if (provider === 'openai') {
        // gpt-image-1/1-mini/1.5, gpt-image-2.5-sunburst, chatgpt-image-*
        // and the DALL-E line are all deprecated or shut down (verified
        // against OpenAI's deprecations page, 2026-12-11).
        return [
          {
            id: 'gpt-image-2.6-sunburst',
            name: 'GPT-Image 2.6 Sunburst',
            description: 'OpenAI flagship image model — detailed, high-quality visuals (recommended)',
            isDefault: true,
          },
          {
            id: 'gpt-image-2.6-flare',
            name: 'GPT-Image 2.6 Flare',
            description: 'Fast image generation for quick iterations',
          },
        ];
      }
      if (provider === 'openrouter') {
        return this.fetchOpenRouterImageModels(options?.apiKey, options?.refresh);
      }
      return [];
    }

    const refresh = options?.refresh ?? false;

    // Load active config if custom options not passed (admin panel -> global row)
    const aiConfigRepo = AppDataSource.getRepository(AIConfig);
    const savedConfig = await aiConfigRepo.findOne({ where: { isGlobal: true } });

    const apiKey =
      options?.apiKey ||
      safeDecrypt(savedConfig?.apiKey) ||
      (provider === 'openai'
        ? config.ai.openai.apiKey
        : provider === 'anthropic'
        ? config.ai.anthropic.apiKey
        : provider === 'google'
        ? config.ai.google.apiKey
        : provider === 'openrouter'
        ? config.ai.openrouter.apiKey
        : undefined);

    const baseUrl =
      options?.baseUrl ||
      savedConfig?.baseUrl ||
      (provider === 'ollama' ? config.ai.ollama.baseUrl : undefined) ||
      'http://localhost:11434';

    // SSRF guard (issue #125): validate the user-supplied / stored portion
    // of the resolution chain before it reaches fetchOllamaModels. The
    // operator env config and the localhost default are trusted.
    const userSuppliedBaseUrl = options?.baseUrl || savedConfig?.baseUrl || undefined;
    if (userSuppliedBaseUrl) {
      try {
        await assertSafeAiBaseUrl(userSuppliedBaseUrl);
      } catch (err) {
        throw new AppError(400, errMessage(err) || 'Invalid AI base URL');
      }
    }

    const cacheKey = `${provider}:${apiKey ? apiKey.slice(-6) : baseUrl}`;

    if (!refresh && this.modelCache.has(cacheKey)) {
      const cached = this.modelCache.get(cacheKey)!;
      if (Date.now() - cached.timestamp < this.MODEL_CACHE_TTL) {
        return cached.models;
      }
    }

    let models: AIModelInfo[] = [];

    switch (provider) {
      case 'openai':
        models = await this.fetchOpenAIModels(apiKey);
        break;
      case 'anthropic':
        models = await this.fetchAnthropicModels(apiKey);
        break;
      case 'google':
        models = await this.fetchGoogleModels(apiKey);
        break;
      case 'ollama':
        models = await this.fetchOllamaModels(baseUrl);
        break;
      case 'openrouter':
        models = await this.fetchOpenRouterModels(apiKey);
        break;
    }

    if (models.length > 0) {
      this.modelCache.set(cacheKey, { timestamp: Date.now(), models });
    }

    return models;
  }

  private static async fetchOpenAIModels(apiKey?: string): Promise<AIModelInfo[]> {
    // Fallback list for keyless/fetch-failure paths. gpt-4o/4o-mini are
    // deprecated (shut down 2027-01-14) and the o1 line is retired — the
    // GPT-6 family is what OpenAI recommends for production (verified
    // against their deprecations page + changelog, 2026-12-11).
    const defaultModels: AIModelInfo[] = [
      { id: 'gpt-6-luna', name: 'GPT-6 Luna', description: 'Fast, lightweight and cost-effective', isDefault: true },
      { id: 'gpt-6.1-terra', name: 'GPT-6.1 Terra', description: 'Fast and efficient tier for everyday tasks' },
      { id: 'gpt-6-sol', name: 'GPT-6 Sol', description: 'Balanced capability and speed' },
      { id: 'gpt-6-astra', name: 'GPT-6 Astra', description: 'Most capable GPT-6 model' },
    ];

    if (!apiKey) return defaultModels;

    try {
      const client = new OpenAI({ apiKey });
      const response = await client.models.list();
      const rawData: unknown = (response as { data?: unknown })?.data;
      const rawList: OpenAIModelEntry[] = Array.isArray(rawData)
        ? rawData.filter(
            (m): m is OpenAIModelEntry =>
              typeof m === 'object' && m !== null && typeof (m as { id?: unknown }).id === 'string'
          )
        : [];
      const chatModels: AIModelInfo[] = rawList
        .filter((m) => {
          const id = m.id.toLowerCase();
          return (
            (id.startsWith('gpt-') || id.startsWith('o1') || id.startsWith('o3') || id.startsWith('chatgpt-')) &&
            !id.includes('instruct') &&
            !id.includes('realtime') &&
            !id.includes('audio') &&
            !id.includes('transcribe') &&
            !id.includes('tts')
          );
        })
        .map((m) => ({
          id: m.id,
          name: m.id,
          isDefault: m.id === 'gpt-6-luna',
        }));

      const priority = ['gpt-6-luna', 'gpt-6.1-terra', 'gpt-6-sol', 'gpt-6-astra'];
      chatModels.sort((a, b) => {
        const aIndex = priority.indexOf(a.id);
        const bIndex = priority.indexOf(b.id);
        if (aIndex !== -1 && bIndex !== -1) return aIndex - bIndex;
        if (aIndex !== -1) return -1;
        if (bIndex !== -1) return 1;
        return a.id.localeCompare(b.id);
      });

      return chatModels.length > 0 ? chatModels : defaultModels;
    } catch (err) {
      console.warn('Failed to fetch live OpenAI models, returning defaults:', err instanceof Error ? err.message : err);
      return defaultModels;
    }
  }

  private static async fetchAnthropicModels(apiKey?: string): Promise<AIModelInfo[]> {
    // Claude 3.x snapshots are retired; the 5.5 family is current (verified
    // against platform.claude.com model overview, 2026-12-11). Anthropic's
    // current ids are hyphenated, e.g. `claude-haiku-5-5`.
    const defaultModels: AIModelInfo[] = [
      { id: 'claude-haiku-5-5', name: 'Claude Haiku 5.5', description: 'Fastest, most responsive model', isDefault: true },
      { id: 'claude-sonnet-5-5', name: 'Claude Sonnet 5.5', description: 'Balanced intelligence and speed' },
      { id: 'claude-opus-5-5', name: 'Claude Opus 5.5', description: 'Highest capability for complex analysis' },
    ];

    if (!apiKey) return defaultModels;

    try {
      const response = await axios.get('https://api.anthropic.com/v1/models', {
        headers: {
          'x-api-key': apiKey,
          'anthropic-version': '2023-06-01',
        },
        timeout: 8000,
      });

      const data = response.data?.data;
      if (data && Array.isArray(data)) {
        const models = (data as AnthropicModelEntry[])
          .filter((m) => m.id.startsWith('claude-'))
          .map((m) => ({
            id: m.id,
            name: m.display_name || m.id,
            isDefault: m.id === 'claude-haiku-5-5',
          }));
        if (models.length > 0) return models;
      }
    } catch (err) {
      console.warn('Failed to fetch live Anthropic models, returning defaults:', err instanceof Error ? err.message : err);
    }
    return defaultModels;
  }

  private static async fetchGoogleModels(apiKey?: string): Promise<AIModelInfo[]> {
    // Gemini 3.x Flash tier is current (verified against ai.google.dev,
    // 2026-12-11). gemini-2.5-flash still answers but auto-routes to
    // gemini-3.5-flash-lite, so the 3.x ids are what users should pick.
    const defaultModels: AIModelInfo[] = [
      { id: 'gemini-3.8-flash', name: 'Gemini 3.8 Flash', description: 'Recommended - fast, high quality, and cost-efficient', isDefault: true },
      { id: 'gemini-3.6-flash', name: 'Gemini 3.6 Flash', description: 'Previous-generation Flash model' },
      { id: 'gemini-3.5-flash-lite', name: 'Gemini 3.5 Flash Lite', description: 'Cheapest tier - where legacy 2.5 Flash requests now route' },
    ];

    if (!apiKey) return defaultModels;

    try {
      const response = await axios.get(
        `https://generativelanguage.googleapis.com/v1beta/models?key=${apiKey}`,
        { timeout: 8000 }
      );

      const modelsList = response.data?.models;
      if (modelsList && Array.isArray(modelsList)) {
        const models = (modelsList as GoogleModelEntry[])
          .filter((m) => m.supportedGenerationMethods?.includes('generateContent'))
          .map((m) => {
            const id = m.name.replace(/^models\//, '');
            return {
              id,
              name: m.displayName || id,
              description: m.description,
              isDefault: id === 'gemini-3.8-flash',
            };
          })
          .filter((m) => !m.id.includes('embedding') && !m.id.includes('aqa'));

        if (models.length > 0) {
          const priority = ['gemini-3.8-flash', 'gemini-3.6-flash', 'gemini-3.5-flash-lite'];
          models.sort((a, b) => {
            const aIdx = priority.indexOf(a.id);
            const bIdx = priority.indexOf(b.id);
            if (aIdx !== -1 && bIdx !== -1) return aIdx - bIdx;
            if (aIdx !== -1) return -1;
            if (bIdx !== -1) return 1;
            return a.id.localeCompare(b.id);
          });
          return models;
        }
      }
    } catch (err) {
      console.warn('Failed to fetch live Google models, returning defaults:', err instanceof Error ? err.message : err);
    }
    return defaultModels;
  }

  private static async fetchOllamaModels(baseUrl: string): Promise<AIModelInfo[]> {
    const defaultModels: AIModelInfo[] = [
      { id: 'llama3.2', name: 'Llama 3.2', description: 'Meta lightweight model', isDefault: true },
      { id: 'llama3.1', name: 'Llama 3.1', description: 'Meta powerful open model' },
      { id: 'mistral', name: 'Mistral 7B', description: 'Fast, efficient general purpose model' },
      { id: 'gemma2', name: 'Gemma 2', description: 'Google open weights model' },
      { id: 'phi3', name: 'Phi-3', description: 'Microsoft compact model' },
      { id: 'llama2', name: 'Llama 2', description: 'Legacy Meta model' },
    ];

    try {
      // maxRedirects: 0 (issue #125): /api/tags never legitimately
      // redirects; don't let a base URL bounce this request internally.
      const response = await axios.get(`${baseUrl}/api/tags`, { timeout: 5000, maxRedirects: 0 });
      const modelsList = response.data?.models;
      if (modelsList && Array.isArray(modelsList)) {
        const models = (modelsList as OllamaModelEntry[]).map((m) => {
          const sizeGB = m.size ? ` (${(m.size / (1024 * 1024 * 1024)).toFixed(1)} GB)` : '';
          return {
            id: m.name,
            name: m.name,
            description: `Installed locally${sizeGB}`,
            isDefault: m.name.includes('llama3') || m.name.includes('llama2'),
          };
        });
        if (models.length > 0) return models;
      }
    } catch (err) {
      console.warn(`Failed to reach Ollama at ${baseUrl}, returning defaults:`, err instanceof Error ? err.message : err);
    }
    return defaultModels;
  }

  private static openRouterHeaders(apiKey: string): Record<string, string> {
    return {
      Authorization: `Bearer ${apiKey}`,
      'HTTP-Referer': 'https://github.com/mortegaux/nommable',
      'X-Title': 'Nommable',
    };
  }

  /**
   * Discover OpenRouter text/chat models via GET /api/v1/models.
   *
   * Per issue #61 we do not hardcode the catalog: models are discovered live
   * and vision-capable ones (image input) are annotated so the UI can steer
   * users toward a model that also serves pantry scan / recipe-from-photo.
   * Without a key (or when discovery fails) we return a small documented
   * defaults list instead of an empty picker.
   */
  private static async fetchOpenRouterModels(apiKey?: string): Promise<AIModelInfo[]> {
    const defaultModels: AIModelInfo[] = [
      {
        id: OPENROUTER_DEFAULT_TEXT_MODEL,
        name: 'GPT-6 Luna (via OpenRouter)',
        description: 'Fast, affordable — recommended default',
        isDefault: true,
      },
      {
        id: 'openai/gpt-6-sol',
        name: 'GPT-6 Sol (via OpenRouter)',
        description: 'Flagship tier, strongest reasoning',
      },
      {
        id: 'google/gemini-3.8-flash',
        name: 'Gemini 3.8 Flash (via OpenRouter)',
        description: 'Fast multimodal model, vision-capable',
      },
      {
        id: 'anthropic/claude-sonnet-5.5',
        name: 'Claude Sonnet 5.5 (via OpenRouter)',
        description: 'Strong reasoning, vision-capable',
      },
    ];

    if (!apiKey) return defaultModels;

    try {
      const response = await axios.get(`${OPENROUTER_BASE_URL}/models`, {
        headers: this.openRouterHeaders(apiKey),
        timeout: 10000,
      });

      const rawData: unknown = response.data?.data;
      const rawList = (Array.isArray(rawData) ? rawData : []).filter(
        (m): m is OpenRouterModelEntry => typeof m === 'object' && m !== null
      );
      const models: AIModelInfo[] = rawList
        .filter((m) => {
          const out = m.architecture?.output_modalities;
          // Keep text-output models; entries without architecture info are kept
          // (older catalog entries) rather than dropped.
          return !Array.isArray(out) || out.includes('text');
        })
        .map((m) => {
          const id = String(m.id || '');
          const input = m.architecture?.input_modalities;
          const vision = Array.isArray(input) && input.includes('image');
          const desc = typeof m.description === 'string' ? m.description.slice(0, 140) : '';
          return {
            id,
            name: (typeof m.name === 'string' && m.name) || id,
            description: `${vision ? '[Vision] ' : ''}${desc}`.trim(),
            isDefault: id === OPENROUTER_DEFAULT_TEXT_MODEL,
          };
        })
        .filter((m: AIModelInfo) => m.id);

      if (models.length > 0) {
        // Default first, then vision-capable, then alphabetical.
        models.sort((a, b) => {
          if (a.isDefault && !b.isDefault) return -1;
          if (b.isDefault && !a.isDefault) return 1;
          const aVision = a.description?.startsWith('[Vision]') ? 0 : 1;
          const bVision = b.description?.startsWith('[Vision]') ? 0 : 1;
          if (aVision !== bVision) return aVision - bVision;
          return a.id.localeCompare(b.id);
        });
        return models;
      }
    } catch (err) {
      console.warn('Failed to fetch live OpenRouter models, returning defaults:', err instanceof Error ? err.message : err);
    }
    return defaultModels;
  }

  /**
   * Discover OpenRouter image models via GET /api/v1/images/models — the
   * dedicated Images API catalog (not the OpenAI-compatible /models list).
   * Cached for an hour like the text catalog.
   */
  private static async fetchOpenRouterImageModels(
    apiKey?: string,
    refresh = false
  ): Promise<AIModelInfo[]> {
    const defaultModels: AIModelInfo[] = [
      {
        id: OPENROUTER_DEFAULT_IMAGE_MODEL,
        name: 'Gemini 2.5 Flash Image (via OpenRouter)',
        description: 'Fast, affordable image generation — recommended default',
        isDefault: true,
      },
    ];

    if (!apiKey) return defaultModels;

    const cacheKey = `openrouter:image:${apiKey.slice(-6)}`;
    if (!refresh && this.modelCache.has(cacheKey)) {
      const cached = this.modelCache.get(cacheKey)!;
      if (Date.now() - cached.timestamp < this.MODEL_CACHE_TTL) {
        return cached.models;
      }
    }

    try {
      const response = await axios.get(`${OPENROUTER_BASE_URL}/images/models`, {
        headers: this.openRouterHeaders(apiKey),
        timeout: 10000,
      });

      const payload = response.data;
      const rawSource: unknown = Array.isArray(payload?.data)
        ? payload.data
        : Array.isArray(payload)
          ? payload
          : [];
      const rawList = (Array.isArray(rawSource) ? rawSource : []).filter(
        (m): m is OpenRouterImageModelEntry => typeof m === 'object' && m !== null
      );
      const models: AIModelInfo[] = rawList
        .map((m) => {
          const id = String(m.id || '');
          const desc = typeof m.description === 'string' ? m.description.slice(0, 140) : '';
          return {
            id,
            name: (typeof m.name === 'string' && m.name) || id,
            description: desc,
            isDefault: id === OPENROUTER_DEFAULT_IMAGE_MODEL,
          };
        })
        .filter((m: AIModelInfo) => m.id);

      if (models.length > 0) {
        models.sort((a, b) => {
          if (a.isDefault && !b.isDefault) return -1;
          if (b.isDefault && !a.isDefault) return 1;
          return a.id.localeCompare(b.id);
        });
        this.modelCache.set(cacheKey, { timestamp: Date.now(), models });
        return models;
      }
    } catch (err) {
      console.warn('Failed to fetch live OpenRouter image models, returning defaults:', err instanceof Error ? err.message : err);
    }
    return defaultModels;
  }

  static async generateImage(
    prompt: string,
    modelOverride?: string,
    userId?: string
  ): Promise<{ buffer: Buffer; mimeType: string }> {
    const mode = await this.getAIMode();
    const savedConfig =
      mode === 'per-user' && userId ? await this.getUserConfig(userId) : await this.getGlobalConfig();

    if (mode === 'per-user' && (!savedConfig || !savedConfig.enabled)) {
      throw new AppError(403, AI_KEY_REQUIRED_MESSAGE);
    }

    const effectiveImageModel =
      (modelOverride && modelOverride.trim()) ||
      (savedConfig?.imageModel && savedConfig.imageModel.trim()) ||
      undefined;

    const isExplicitOpenAI =
      effectiveImageModel?.toLowerCase().startsWith('dall-e') ||
      effectiveImageModel?.toLowerCase().startsWith('gpt-image');
    const isExplicitGoogle =
      effectiveImageModel?.toLowerCase().startsWith('imagen') ||
      effectiveImageModel?.toLowerCase().startsWith('gemini');
    // OpenRouter model ids look like `vendor/slug` (e.g. `google/gemini-2.5-flash-image`).
    const isExplicitOpenRouter =
      !!effectiveImageModel && effectiveImageModel.includes('/');

    const provider = await this.getProvider(userId);

    // 1. If active provider supports image generation and doesn't conflict with explicit model
    if (provider && typeof provider.generateImage === 'function') {
      // NB: OpenRouterProvider extends OpenAIProvider — check it first.
      const isProviderOpenRouter = provider instanceof OpenRouterProvider;
      const isProviderOpenAI = provider instanceof OpenAIProvider && !isProviderOpenRouter;
      const isProviderGoogle = provider instanceof GoogleProvider;

      if (
        (!isExplicitOpenAI && !isExplicitGoogle && !isExplicitOpenRouter) ||
        (isExplicitOpenAI && isProviderOpenAI) ||
        (isExplicitGoogle && isProviderGoogle) ||
        (isExplicitOpenRouter && isProviderOpenRouter)
      ) {
        return await provider.generateImage(prompt, effectiveImageModel);
      }
    }

    // 2. Otherwise direct to OpenAI or Google based on explicit model or saved/env config
    const savedKey = safeDecrypt(savedConfig?.apiKey);
    const imageKey = safeDecrypt(savedConfig?.imageApiKey);

    // In per-user mode only the user's own key may be used — never instance env keys.
    const instanceKeysAllowed = mode === 'shared' || mode === 'managed';

    if (isExplicitOpenAI || (!isExplicitGoogle && !isExplicitOpenRouter && savedConfig?.provider === 'openai')) {
      const openaiKey =
        imageKey ||
        (savedConfig?.provider === 'openai' ? savedKey : undefined) ||
        (instanceKeysAllowed ? config.ai.openai.apiKey : undefined);
      if (openaiKey) {
        const openaiProvider = new OpenAIProvider(openaiKey);
        return await openaiProvider.generateImage(prompt, effectiveImageModel);
      }
    }

    // OpenRouter: explicit `vendor/slug` image model, or OpenRouter is the configured provider.
    if (isExplicitOpenRouter || savedConfig?.provider === 'openrouter') {
      const openrouterKey =
        imageKey ||
        (savedConfig?.provider === 'openrouter' ? savedKey : undefined) ||
        (instanceKeysAllowed ? config.ai.openrouter.apiKey : undefined);
      if (openrouterKey) {
        const openrouterProvider = new OpenRouterProvider(openrouterKey);
        return await openrouterProvider.generateImage(prompt, effectiveImageModel);
      }
    }

    const googleKey =
      (savedConfig?.provider === 'google' ? savedKey : undefined) ||
      imageKey ||
      (instanceKeysAllowed ? config.ai.google.apiKey : undefined);
    if (googleKey && !isExplicitOpenRouter) {
      const googleProvider = new GoogleProvider(googleKey);
      return await googleProvider.generateImage(prompt, effectiveImageModel);
    }

    const openaiKeyFallback =
      imageKey ||
      (savedConfig?.provider === 'openai' ? savedKey : undefined) ||
      (instanceKeysAllowed ? config.ai.openai.apiKey : undefined);
    if (openaiKeyFallback && !isExplicitOpenRouter) {
      const openaiProvider = new OpenAIProvider(openaiKeyFallback);
      return await openaiProvider.generateImage(prompt, effectiveImageModel);
    }

    const notConfigured = new AppError(400, 'AI provider not configured');
    notConfigured.code = 'AI_NOT_CONFIGURED';
    throw notConfigured;
  }

  static buildRecipeImagePrompt(options: {
    title?: string;
    description?: string;
    cuisine?: string;
    customPrompt?: string;
  }): string {
    if (options.customPrompt && options.customPrompt.trim()) {
      return options.customPrompt.trim();
    }

    const parts: string[] = [];
    const dish = options.title || 'delicious culinary dish';
    parts.push(`A stunning, appetizing professional culinary photo of ${dish}.`);

    if (options.description) {
      parts.push(options.description.slice(0, 150));
    }

    if (options.cuisine) {
      parts.push(`Authentic ${options.cuisine} cuisine style.`);
    }

    parts.push(
      'Plated beautifully on high-end tableware, restaurant-quality presentation, garnished thoughtfully, natural warm lighting, close-up food photography, 8k resolution, photorealistic, sharp focus.'
    );

    return parts.join(' ');
  }

  static async generateAndSaveRecipeImage(options: {
    recipeId?: string;
    title?: string;
    description?: string;
    cuisine?: string;
    customPrompt?: string;
    model?: string;
    userId?: string;
  }): Promise<{ imageUrl: string; recipe?: Recipe }> {
    let recipeRecord: Recipe | null = null;
    if (options.recipeId) {
      const { SystemSettingsService } = await import('../settings/system-settings.service');
      const sharedRecipes = await SystemSettingsService.isSharedRecipesEnabled();
      const recipeRepo = AppDataSource.getRepository(Recipe);
      recipeRecord = await recipeRepo.findOne({
        where: !sharedRecipes && options.userId
          ? { id: options.recipeId, userId: options.userId }
          : { id: options.recipeId },
        relations: { ingredients: true },
      });
    }

    const effectiveTitle = options.title || recipeRecord?.title || 'delicious food dish';
    const effectiveDescription = options.description || recipeRecord?.description;
    const effectiveCuisine = options.cuisine || recipeRecord?.categories?.[0];

    const prompt = this.buildRecipeImagePrompt({
      title: effectiveTitle,
      description: effectiveDescription,
      cuisine: effectiveCuisine,
      customPrompt: options.customPrompt,
    });

    const { buffer, mimeType } = await this.generateImage(prompt, options.model, options.userId);

    // Save in the exact same storage directory (/uploads/recipes) and PostgreSQL backup
    // as all other uploaded recipe images
    const { imageUrl } = await ImageStorageService.saveImageBuffer(
      'recipes',
      buffer,
      mimeType,
      'recipe'
    );

    let updatedRecipe: Recipe | undefined = undefined;
    if (recipeRecord) {
      const recipeRepo = AppDataSource.getRepository(Recipe);
      await recipeRepo.update({ id: recipeRecord.id }, { imageUrl });
      recipeRecord.imageUrl = imageUrl;
      updatedRecipe = recipeRecord;
    }

    return { imageUrl, recipe: updatedRecipe };
  }

  static async extractRecipeFromText(rawText: string, userId?: string): Promise<AIGeneratedRecipe> {
    const trimmed = rawText.trim();

    // 1. If user pasted valid JSON, normalize it directly
    if (
      (trimmed.startsWith('{') && trimmed.endsWith('}')) ||
      (trimmed.startsWith('[') && trimmed.endsWith(']'))
    ) {
      try {
        const parsed = JSON.parse(trimmed);
        const recipeObj = Array.isArray(parsed) ? parsed[0] : parsed;
        if (recipeObj && (recipeObj.title || recipeObj.name)) {
          return normalizeRawRecipeJson(recipeObj);
        }
      } catch {
        // Not valid JSON, continue to text extraction
      }
    }

    // 2. If AI provider is configured, use AI extraction first
    // (falls back to the heuristic parser below when unavailable — no 403 here)
    try {
      const provider = await this.getProvider(userId);
      if (provider && typeof provider.extractRecipeFromText === 'function') {
        const extracted = await provider.extractRecipeFromText(trimmed);
        if (
          extracted &&
          extracted.title &&
          ((Array.isArray(extracted.ingredients) && extracted.ingredients.length > 0) ||
            (Array.isArray(extracted.instructions) && extracted.instructions.length > 0))
        ) {
          return extracted;
        }
      }
    } catch (aiErr) {
      console.warn(
        'AI recipe text extraction failed, falling back to heuristic parser:',
        aiErr instanceof Error && aiErr.message ? aiErr.message : aiErr
      );
    }

    // 3. Fallback to intelligent heuristic text parser
    return parseRecipeFromTextHeuristic(trimmed);
  }
}
