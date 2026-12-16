import { useState, useEffect } from 'react';
import { Check, RefreshCw, X } from 'lucide-react';
import { Callout } from '@/components/Callout';
import { aiApi } from '@/services/api';
import { invalidateAIStatus } from '@/hooks/useAIStatus';
import { apiErrorMessage } from '@/utils/apiErrorMessage';
import type { AIProvider, AIModelInfo, AIMode } from '@nommable/shared';

/** Minimal shape of the axios errors this page inspects. */
type ApiRequestError = Error & {
  response?: { status?: number; data?: { message?: string; error?: string } };
};

/** Display names for providers an operator may configure via env keys. */
const ENV_PROVIDER_LABELS: Record<string, string> = {
  openai: 'OpenAI',
  anthropic: 'Anthropic',
  google: 'Google AI',
  openrouter: 'OpenRouter',
};

/** What a single key from each provider actually unlocks in Nommable. */
const PROVIDER_COVERAGE: Record<string, string> = {
  openai: 'This key covers: recipe text, photo features (vision), and image generation.',
  anthropic: 'This key covers: recipe text and photo features (vision). Image generation is not supported — choose an image model below with a separate key if you need it.',
  google: 'This key covers: recipe text, photo features (vision), and image generation.',
  openrouter: 'This key covers: recipe text, photo features (vision), and image generation — all from this one key. Billing stays on your OpenRouter account.',
  ollama: 'This key covers: recipe text only. Image generation is not supported, and photo features depend on the local model.',
};

export default function AISettingsPage({ hideHeader = false }: { hideHeader?: boolean }) {
  // Managed instance: AI is provided by the operator's server-side key, so
  // there is no key configuration to show — the page renders an info panel
  // instead of the form (see the `managed` branch in loadConfig/render).
  const [managed, setManaged] = useState(false);
  const [envProviders, setEnvProviders] = useState<string[]>([]);
  const [provider, setProvider] = useState<AIProvider>('openai');
  const [apiKey, setApiKey] = useState('');
  const [model, setModel] = useState('');
  const [baseUrl, setBaseUrl] = useState('');
  const [enabled, setEnabled] = useState(true);
  const [aiMode, setAiMode] = useState<AIMode>('per-user');
  const [loading, setLoading] = useState(true);
  const [hasExisting, setHasExisting] = useState(false);
  const [message, setMessage] = useState('');
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<{ success: boolean; message: string } | null>(null);
  const [saving, setSaving] = useState(false);

  // Dynamic models state
  const [availableModels, setAvailableModels] = useState<AIModelInfo[]>([]);
  const [loadingModels, setLoadingModels] = useState(false);
  const [isCustomModel, setIsCustomModel] = useState(false);

  // Image model state
  const [imageModel, setImageModel] = useState('');
  const [isCustomImageModel, setIsCustomImageModel] = useState(false);
  const [imageApiKey, setImageApiKey] = useState('');
  const [hasImageApiKey, setHasImageApiKey] = useState(false);
  // Live-discovered OpenRouter image models (dedicated Images API catalog)
  const [availableImageModels, setAvailableImageModels] = useState<AIModelInfo[]>([]);

  useEffect(() => {
    loadConfig();
  }, []);

  const loadModels = async (
    targetProvider: AIProvider,
    forceRefresh = false,
    checkModel?: string,
    targetBaseUrl?: string
  ) => {
    if (targetProvider === 'none') {
      setAvailableModels([]);
      return;
    }

    setLoadingModels(true);
    try {
      const res = await aiApi.getModels({
        provider: targetProvider,
        apiKey: apiKey || undefined,
        baseUrl: (targetBaseUrl !== undefined ? targetBaseUrl : baseUrl) || undefined,
        refresh: forceRefresh,
      });

      const models = res.data.models || [];
      setAvailableModels(models);

      const modelToCheck = checkModel !== undefined ? checkModel : model;
      if (modelToCheck) {
        const exists = models.some((m) => m.id === modelToCheck);
        setIsCustomModel(!exists);
      }

      // OpenRouter image models come from the dedicated Images API catalog
      if (targetProvider === 'openrouter') {
        try {
          const imgRes = await aiApi.getModels({
            provider: 'openrouter',
            apiKey: apiKey || undefined,
            refresh: forceRefresh,
            type: 'image',
          });
          setAvailableImageModels(imgRes.data.models || []);
        } catch (imgErr) {
          console.warn('Failed to load OpenRouter image models:', imgErr);
          setAvailableImageModels([]);
        }
      } else {
        setAvailableImageModels([]);
      }
    } catch (err) {
      console.warn('Failed to load models:', err);
    } finally {
      setLoadingModels(false);
    }
  };

  const loadConfig = async () => {
    try {
      setLoading(true);
      const response = await aiApi.getConfig();
      const config = response.data;

      // Managed instance: the backend reports the managed state with a 200
      // instead of a saved config. There are no key settings to load.
      if (config.managed) {
        setManaged(true);
        setEnvProviders(Array.isArray(config.envProviders) ? config.envProviders : []);
        setHasExisting(false);
        return;
      }

      const loadedProvider = config.provider as AIProvider;
      const loadedModel = config.model || '';
      const loadedImageModel = config.imageModel || '';
      const loadedBaseUrl = config.baseUrl || '';

      setProvider(loadedProvider);
      setModel(loadedModel);
      setImageModel(loadedImageModel);
      if (loadedImageModel) {
        const known = [
          'gemini-3.1-flash-image',
          'gemini-nano-banana-3',
          'gemini-nano-banana-2.1',
          'gemini-3.1-flash-lite-image',
          'gemini-3-pro-image',
          'gemini-2.5-flash-image',
          'gpt-image-2.6-sunburst',
          'gpt-image-2.6-flare',
          'openai/gpt-5.4-image-2',
          'google/gemini-3.1-flash-image',
        ];
        setIsCustomImageModel(!known.includes(loadedImageModel));
      } else {
        setIsCustomImageModel(false);
      }
      setBaseUrl(loadedBaseUrl);
      setEnabled(config.enabled);
      setAiMode(config.aiMode === 'per-user' ? 'per-user' : 'shared');
      setHasExisting(true);
      setApiKey(''); // Never load API key for security
      setImageApiKey('');
      setHasImageApiKey(!!config.hasImageApiKey);

      await loadModels(loadedProvider, false, loadedModel, loadedBaseUrl);
    } catch (err: unknown) {
      const error = err instanceof Error ? (err as ApiRequestError) : undefined;
      if (error?.response?.status !== 404) {
        console.error('Failed to load AI config:', error);
      }
      setHasExisting(false);
      await loadModels('openai', false, '', '');
    } finally {
      setLoading(false);
    }
  };

  // Handle provider change - clear irrelevant fields and load corresponding models
  const handleProviderChange = (newProvider: AIProvider) => {
    setProvider(newProvider);
    setMessage('');
    setTestResult(null);
    setModel('');
    setIsCustomModel(false);
    setImageModel('');
    setIsCustomImageModel(false);
    setImageApiKey('');

    let newBaseUrl = baseUrl;
    if (newProvider === 'ollama') {
      setApiKey('');
      if (!newBaseUrl) newBaseUrl = 'http://localhost:11434';
      setBaseUrl(newBaseUrl);
    } else if (newProvider === 'none') {
      setApiKey('');
      setModel('');
      setBaseUrl('');
      newBaseUrl = '';
    } else {
      setBaseUrl('');
      newBaseUrl = '';
    }

    if (newProvider !== 'none') {
      loadModels(newProvider, false, '', newBaseUrl);
    } else {
      setAvailableModels([]);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setMessage('');
    setTestResult(null);
    setSaving(true);

    try {
      const configData = {
        provider,
        apiKey: apiKey || undefined,
        imageApiKey: imageApiKey ? imageApiKey.trim() : undefined,
        model: model.trim(), // Send empty string to clear, not undefined
        imageModel: imageModel.trim(), // Send empty string to clear, not undefined
        baseUrl: baseUrl.trim(), // Send empty string to clear, not undefined
        enabled,
        aiMode,
      };

      if (hasExisting) {
        await aiApi.updateConfig(configData);
        setMessage('AI settings updated successfully');
      } else {
        await aiApi.createConfig(configData);
        setHasExisting(true);
        setMessage('AI settings created successfully');
      }

      await loadConfig();
      setApiKey(''); // Clear API key field after saving
      setImageApiKey('');
      // Bust the cached AI status so buttons update their visual state immediately.
      invalidateAIStatus();
    } catch (error: unknown) {
      setMessage(apiErrorMessage(error, 'Failed to save AI settings'));
      console.error('Failed to save AI config:', error);
    } finally {
      setSaving(false);
    }
  };

  const handleTestConnection = async () => {
    setTesting(true);
    setTestResult(null);
    setMessage('');

    try {
      const response = await aiApi.testConnection({
        provider,
        apiKey: apiKey || undefined,
        model: model ? model.trim() : undefined,
        baseUrl: baseUrl ? baseUrl.trim() : undefined,
      });
      setTestResult(response.data);
    } catch (err: unknown) {
      const error = err instanceof Error ? (err as ApiRequestError) : undefined;
      const errorMsg =
        error?.response?.data?.message ||
        error?.response?.data?.error ||
        (error?.response?.status === 502
          ? 'Backend service is starting up or temporarily unreachable (502 Bad Gateway). Please wait a few seconds and try again.'
          : error?.message) ||
        'Failed to test connection. Make sure you have entered valid credentials or saved your settings.';
      setTestResult({
        success: false,
        message: errorMsg,
      });
    } finally {
      setTesting(false);
    }
  };

  const defaultModel = availableModels.find((m) => m.isDefault);

  // Cross-provider image key: needed when the chosen image model belongs to a
  // different provider than the primary text key (e.g. OpenAI image model with
  // a Google text key, or an OpenRouter `vendor/slug` image model with any
  // other text provider).
  const needsOpenAIImageKey =
    provider !== 'openai' &&
    (imageModel.startsWith('dall-e') ||
      imageModel.startsWith('gpt-image') ||
      (isCustomImageModel && !imageModel.includes('/')));
  const needsOpenRouterImageKey = provider !== 'openrouter' && imageModel.includes('/');

  if (loading) {
    return (
      <div className="flex items-center justify-center h-64">
        <div className="text-muted-foreground">Loading AI settings</div>
      </div>
    );
  }

  if (managed) {
    return (
      <div className={hideHeader ? '' : 'mx-auto max-w-7xl'}>
        {!hideHeader && <h1 className="mb-6 text-3xl font-medium leading-tight text-balance text-foreground">AI settings</h1>}

        <div className="rounded-lg bg-card border border-border p-6 shadow-sm">
          <h2 className="mb-3 text-xl font-medium text-foreground">Managed AI</h2>
          <div className="space-y-3 text-sm text-muted-foreground">
            <p>
              This instance uses a managed AI key provided by the operator, so AI
              features are already enabled. Usage draws from each user&apos;s AI
              credits.
            </p>
            <p>
              Site-wide and per-user API keys are not available on a managed
              instance — there is no key to configure here. Provider and key
              settings are controlled by the operator through the server
              environment; to use a different key, the operator updates the
              server configuration.
            </p>
            {envProviders.length > 0 && (
              <p>
                Operator-configured provider key{envProviders.length > 1 ? 's' : ''}:{' '}
                <span className="font-medium text-foreground">
                  {envProviders.map((p) => ENV_PROVIDER_LABELS[p] ?? p).join(', ')}
                </span>
              </p>
            )}
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className={hideHeader ? '' : 'mx-auto max-w-7xl'}>
      {!hideHeader && <h1 className="mb-6 text-3xl font-medium leading-tight text-balance text-foreground">AI settings</h1>}

      <div className="rounded-lg bg-card border border-border p-6 shadow-sm">
        <p className="mb-6 text-muted-foreground">
          Configure your AI provider to enable AI-powered features like recipe generation,
          meal plan suggestions, and ingredient substitutions.
        </p>

        {message && (
          <Callout
            tone={message.toLowerCase().includes('success') ? 'success' : 'error'}
            role={message.toLowerCase().includes('success') ? undefined : 'alert'}
            className="mb-4"
          >
            {message}
          </Callout>
        )}

        {testResult && (
          <Callout
            tone={testResult.success ? 'success' : 'error'}
            role={testResult.success ? undefined : 'alert'}
            title={testResult.success ? 'Connection successful' : 'Connection failed'}
            icon={
              testResult.success ? (
                <Check className="h-5 w-5" strokeWidth={1.5} aria-hidden="true" />
              ) : (
                <X className="h-5 w-5" strokeWidth={1.5} aria-hidden="true" />
              )
            }
            className="mb-4"
          >
            {testResult.message}
          </Callout>
        )}

        <form onSubmit={handleSubmit} className="space-y-6">
          {/* Key Mode */}
          <div>
            <label className="block text-sm font-medium text-foreground mb-2">
              Key mode
            </label>
            <div className="space-y-2">
              <label className="flex items-start gap-3 rounded-lg border border-input p-3 cursor-pointer hover:bg-accent/50">
                <input
                  type="radio"
                  name="aiMode"
                  value="shared"
                  checked={aiMode === 'shared'}
                  onChange={() => setAiMode('shared')}
                  className="mt-1"
                />
                <span>
                  <span className="block text-sm font-medium text-foreground">Shared (site-wide)</span>
                  <span className="block text-xs text-muted-foreground">
                    Everyone uses the key configured below (admin-managed).
                  </span>
                </span>
              </label>
              <label className="flex items-start gap-3 rounded-lg border border-input p-3 cursor-pointer hover:bg-accent/50">
                <input
                  type="radio"
                  name="aiMode"
                  value="per-user"
                  checked={aiMode === 'per-user'}
                  onChange={() => setAiMode('per-user')}
                  className="mt-1"
                />
                <span>
                  <span className="block text-sm font-medium text-foreground">Per-user (BYOK)</span>
                  <span className="block text-xs text-muted-foreground">
                    Default. Each user adds their own API key under Settings → AI Key. The key below is
                    ignored. Users without a key can&apos;t use AI features.
                  </span>
                </span>
              </label>
            </div>
          </div>

          {/* Provider Selection */}
          <div>
            <label htmlFor="provider" className="block text-sm font-medium text-foreground mb-2">
              AI provider
            </label>
            <select
              id="provider"
              value={provider}
              onChange={(e) => handleProviderChange(e.target.value as AIProvider)}
              className="w-full rounded-lg border border-input bg-background px-4 py-2 text-foreground focus:outline-none focus:ring-2 focus:ring-primary"
            >
              <option value="openai">OpenAI (GPT-6 family)</option>
              <option value="anthropic">Anthropic (Claude)</option>
              <option value="google">Google AI (Gemini)</option>
              <option value="openrouter">OpenRouter (one key, many models)</option>
              <option value="ollama">Ollama (Local)</option>
              <option value="none">None (Disable AI)</option>
            </select>
          </div>

          {provider !== 'none' && (
            <>
              {/* API Key for cloud providers */}
              {provider !== 'ollama' && (
                <div>
                  <label htmlFor="apiKey" className="block text-sm font-medium text-foreground mb-2">
                    API key {!hasExisting && <span className="text-destructive">*</span>}
                  </label>
                  <input
                    id="apiKey"
                    type="password"
                    value={apiKey}
                    onChange={(e) => setApiKey(e.target.value)}
                    placeholder={hasExisting ? 'Leave blank to keep existing key' : 'Enter API key'}
                    className="w-full rounded-lg border border-input bg-background px-4 py-2 text-foreground focus:outline-none focus:ring-2 focus:ring-primary"
                    required={!hasExisting}
                  />
                  <p className="mt-1 text-xs text-muted-foreground">
                    {hasExisting
                      ? 'Leave blank to keep your existing API key'
                      : 'Your API key will be stored securely'}
                  </p>
                </div>
              )}

              {/* Base URL for Ollama */}
              {provider === 'ollama' && (
                <div>
                  <label htmlFor="baseUrl" className="block text-sm font-medium text-foreground mb-2">
                    Base URL <span className="text-destructive">*</span>
                  </label>
                  <input
                    id="baseUrl"
                    type="text"
                    value={baseUrl}
                    onChange={(e) => setBaseUrl(e.target.value)}
                    placeholder="http://localhost:11434"
                    className="w-full rounded-lg border border-input bg-background px-4 py-2 text-foreground focus:outline-none focus:ring-2 focus:ring-primary"
                    required
                  />
                  <p className="mt-1 text-xs text-muted-foreground">
                    Enter base URL only (e.g., http://localhost:11434). Do not include /api/generate
                  </p>
                </div>
              )}

              {/* Model */}
              <div>
                <div className="flex items-center justify-between mb-2">
                  <label htmlFor="model-select" className="block text-sm font-medium text-foreground">
                    Text & recipe generation model (optional)
                  </label>
                  <button
                    type="button"
                    onClick={() => loadModels(provider, true)}
                    disabled={loadingModels}
                    className="inline-flex items-center gap-1.5 text-xs text-primary hover:text-primary/80 disabled:opacity-50 transition-colors"
                    title="Fetch latest models from provider"
                  >
                    <RefreshCw
                      className={`h-3.5 w-3.5 ${loadingModels ? 'animate-spin' : ''}`}
                      strokeWidth={1.5}
                      aria-hidden="true"
                    />
                    <span>{loadingModels ? 'Fetching' : 'Refresh models'}</span>
                  </button>
                </div>

                <select
                  id="model-select"
                  value={isCustomModel ? '__custom__' : model}
                  onChange={(e) => {
                    const val = e.target.value;
                    if (val === '__custom__') {
                      setIsCustomModel(true);
                    } else {
                      setIsCustomModel(false);
                      setModel(val);
                    }
                  }}
                  className="w-full rounded-lg border border-input bg-background px-4 py-2 text-foreground focus:outline-none focus:ring-2 focus:ring-primary"
                >
                  <option value="">
                    {defaultModel ? `Default (${defaultModel.name})` : 'Default (recommended model)'}
                  </option>
                  {availableModels.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.name}{m.description ? ` — ${m.description}` : ''}{m.isDefault ? ' (Default)' : ''}
                    </option>
                  ))}
                  <option value="__custom__">Custom model (enter manually)</option>
                </select>

                {isCustomModel && (
                  <div className="mt-2">
                    <input
                      id="custom-model-input"
                      type="text"
                      value={model}
                      onChange={(e) => setModel(e.target.value)}
                      placeholder={
                        provider === 'openai'
                          ? 'e.g. gpt-6-luna, gpt-6.1-terra'
                          : provider === 'anthropic'
                            ? 'e.g. claude-sonnet-5-5'
                            : provider === 'google'
                              ? 'e.g. gemini-3.8-flash'
                              : provider === 'openrouter'
                                ? 'e.g. openai/gpt-6-luna, anthropic/claude-sonnet-5.5'
                                : 'e.g. llama3.2'
                      }
                      className="w-full rounded-lg border border-input bg-background px-4 py-2 text-foreground focus:outline-none focus:ring-2 focus:ring-primary"
                      autoFocus
                    />
                    <p className="mt-1 text-xs text-muted-foreground">
                      Enter any custom model identifier supported by your provider
                    </p>
                  </div>
                )}

                <p className="mt-1 text-xs text-muted-foreground">
                  Select a model or leave as default. Click &quot;Refresh models&quot; to fetch the latest available models.
                </p>
              </div>

              {/* Image Generation Model */}
              <div>
                <label htmlFor="image-model-select" className="block text-sm font-medium text-foreground mb-2">
                  Image generation model (optional)
                </label>
                <select
                  id="image-model-select"
                  value={isCustomImageModel ? '__custom__' : imageModel}
                  onChange={(e) => {
                    const val = e.target.value;
                    if (val === '__custom__') {
                      setIsCustomImageModel(true);
                    } else {
                      setIsCustomImageModel(false);
                      setImageModel(val);
                    }
                  }}
                  className="w-full rounded-lg border border-input bg-background px-4 py-2 text-foreground focus:outline-none focus:ring-2 focus:ring-primary"
                >
                  <option value="">
                    {provider === 'google'
                      ? 'Default (Gemini Flash Image / Nano Banana)'
                      : provider === 'openai'
                      ? 'Default (GPT-Image 2.6)'
                      : provider === 'openrouter'
                      ? 'Default (OpenRouter recommended image model)'
                      : 'Default (Provider standard)'}
                  </option>
                  <optgroup label="OpenAI Image Models">
                    <option value="gpt-image-2.6-sunburst">GPT-Image 2.6 Sunburst (Recommended)</option>
                    <option value="gpt-image-2.6-flare">GPT-Image 2.6 Flare (Fast)</option>
                  </optgroup>
                  <optgroup label="Google AI">
                    <option value="gemini-3.1-flash-image">
                      Gemini 3.1 Flash Image (Recommended)
                    </option>
                    <option value="gemini-nano-banana-3">
                      Nano Banana 3 (Flagship Quality, up to 8K)
                    </option>
                    <option value="gemini-nano-banana-2.1">
                      Nano Banana 2.1 (High Quality)
                    </option>
                    <option value="gemini-3.1-flash-lite-image">
                      Gemini 3.1 Flash Lite Image (Fast)
                    </option>
                    <option value="gemini-3-pro-image">
                      Gemini 3 Pro Image (Highest Quality)
                    </option>
                  </optgroup>
                  {provider === 'openrouter' && availableImageModels.length > 0 && (
                    <optgroup label="OpenRouter Image Models (live catalog)">
                      {availableImageModels.map((m) => (
                        <option key={m.id} value={m.id}>
                          {m.name}{m.description ? ` — ${m.description}` : ''}{m.isDefault ? ' (Default)' : ''}
                        </option>
                      ))}
                    </optgroup>
                  )}
                  <option value="__custom__">Custom model (enter manually)</option>
                </select>

                {isCustomImageModel && (
                  <div className="mt-2">
                    <input
                      id="custom-image-model-input"
                      type="text"
                      value={imageModel}
                      onChange={(e) => setImageModel(e.target.value)}
                      placeholder="e.g. gpt-image-2.6-sunburst, gemini-3.1-flash-image, google/gemini-3.1-flash-image"
                      className="w-full rounded-lg border border-input bg-background px-4 py-2 text-foreground focus:outline-none focus:ring-2 focus:ring-primary"
                      autoFocus
                    />
                    <p className="mt-1 text-xs text-muted-foreground">
                      Enter any image generation model identifier — Google AI, OpenAI, or an OpenRouter <code>vendor/slug</code> model
                    </p>
                  </div>
                )}

                {/* Optional Image API key for cross-provider image models (e.g. OpenAI
                    image model with a Google text key, or an OpenRouter image model
                    with any other text provider) */}
                {(needsOpenAIImageKey || needsOpenRouterImageKey) && (
                  <div className="mt-3 p-3 rounded-lg border border-border bg-muted/30">
                    <label htmlFor="image-api-key" className="block text-xs font-medium text-foreground mb-1">
                      {needsOpenRouterImageKey ? 'OpenRouter API key for images (optional)' : 'OpenAI API key for images (optional)'}
                    </label>
                    <input
                      id="image-api-key"
                      type="password"
                      value={imageApiKey}
                      onChange={(e) => setImageApiKey(e.target.value)}
                      placeholder={hasImageApiKey ? '•••••••••••••••• (API key saved)' : needsOpenRouterImageKey ? 'sk-or-... (Enter OpenRouter key)' : 'sk-... (Enter OpenAI key for DALL-E)'}
                      className="w-full rounded-lg border border-input bg-background px-3 py-1.5 text-xs text-foreground focus:outline-none focus:ring-2 focus:ring-primary"
                    />
                    <p className="mt-1 text-xs text-muted-foreground">
                      {needsOpenRouterImageKey
                        ? 'Enter your OpenRouter API key to generate images with an OpenRouter image model while using a different text provider.'
                        : 'Enter your OpenAI API key if your primary text provider is Google, Anthropic, or Ollama, but you want to generate images using DALL-E.'}
                    </p>
                  </div>
                )}

                <p className="mt-1 text-xs text-muted-foreground">
                  Select a dedicated model for recipe photo generation, independent of text generation. Note: Google Imagen requires billing enabled on your Google Cloud project.
                </p>
              </div>

              {/* Enable AI features */}
              <div className="flex items-center">
                <input
                  id="enabled"
                  type="checkbox"
                  checked={enabled}
                  onChange={(e) => setEnabled(e.target.checked)}
                  className="h-4 w-4 rounded border-input text-primary focus:ring-2 focus:ring-primary"
                />
                <label htmlFor="enabled" className="ml-2 text-sm font-medium text-foreground">
                  Enable AI features
                </label>
              </div>
            </>
          )}

          {/* Action Buttons */}
          <div className="flex gap-3">
            <button
              type="submit"
              disabled={saving}
              className="flex-1 rounded-lg bg-primary px-4 py-2 text-primary-foreground font-medium hover:bg-primary/90 disabled:bg-muted disabled:cursor-not-allowed transition-colors"
            >
              {saving ? 'Saving' : 'Save settings'}
            </button>
            {(hasExisting || apiKey || provider === 'ollama') && provider !== 'none' && (
              <button
                type="button"
                onClick={handleTestConnection}
                disabled={testing}
                className="flex-1 rounded-lg border border-border bg-background px-4 py-2 text-foreground font-medium hover:bg-accent disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
              >
                {testing ? 'Testing' : 'Test connection'}
              </button>
            )}
          </div>
        </form>

        {/* Provider-specific help text */}
        {provider !== 'none' && (
          <div className="mt-6 p-4 bg-muted border border-border rounded-lg">
            <h3 className="text-sm font-medium text-foreground mb-2">
              {provider === 'openai' && 'OpenAI setup'}
              {provider === 'anthropic' && 'Anthropic setup'}
              {provider === 'google' && 'Google AI setup'}
              {provider === 'openrouter' && 'OpenRouter setup'}
              {provider === 'ollama' && 'Ollama setup'}
            </h3>
            <div className="text-xs text-muted-foreground space-y-1">
              {PROVIDER_COVERAGE[provider] && (
                <p className="font-medium text-foreground/80">{PROVIDER_COVERAGE[provider]}</p>
              )}
              {provider === 'openai' && (
                <>
                  <p>Get your API key from: <a href="https://platform.openai.com/api-keys" target="_blank" rel="noopener noreferrer" className="text-primary hover:underline">platform.openai.com/api-keys</a></p>
                  <p>Available models are dynamically retrieved from OpenAI.</p>
                </>
              )}
              {provider === 'anthropic' && (
                <>
                  <p>Get your API key from: <a href="https://console.anthropic.com/settings/keys" target="_blank" rel="noopener noreferrer" className="text-primary hover:underline">console.anthropic.com/settings/keys</a></p>
                  <p>Available models are dynamically retrieved from the Anthropic API.</p>
                </>
              )}
              {provider === 'google' && (
                <>
                  <p>Get your API key from: <a href="https://makersuite.google.com/app/apikey" target="_blank" rel="noopener noreferrer" className="text-primary hover:underline">makersuite.google.com/app/apikey</a></p>
                  <p>Available models are dynamically retrieved from Google AI Studio.</p>
                </>
              )}
              {provider === 'openrouter' && (
                <>
                  <p>Get your API key from: <a href="https://openrouter.ai/keys" target="_blank" rel="noopener noreferrer" className="text-primary hover:underline">openrouter.ai/keys</a> (starts with <code className="bg-background px-1 py-0.5 rounded">sk-or-</code>)</p>
                  <p>One key reaches hundreds of text, vision, and image models. Text models are discovered live — entries marked [Vision] support photo features like pantry scan. Image models come from OpenRouter&apos;s dedicated image catalog.</p>
                </>
              )}
              {provider === 'ollama' && (
                <>
                  <p>Make sure Ollama is running and accessible at the Base URL.</p>
                  <p>Models are populated from your local Ollama instance (<code className="bg-background px-1 py-0.5 rounded">/api/tags</code>).</p>
                  <p>Pull a model: <code className="bg-background px-1 py-0.5 rounded">ollama pull llama3.2</code></p>
                </>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
