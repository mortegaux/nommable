import { useState, useEffect } from 'react';
import { aiErrorMessage } from '@/utils/aiValidation';
import { useAuthStore } from '@/store/auth.store';
import { recipeApi } from '@/services/api';
import { RefreshCw, Check, Image as ImageIcon, Loader2 } from 'lucide-react';
import { Dialog } from '@/components/Dialog';

interface AIGenerateImageModalProps {
  isOpen: boolean;
  onClose: () => void;
  recipeId?: string;
  recipeTitle: string;
  recipeDescription?: string;
  recipeCuisine?: string;
  onImageGenerated: (imageUrl: string) => void;
}

const STYLE_PRESETS = [
  { label: 'Restaurant Plating', prompt: 'Gourmet restaurant plating, fine dining tableware, elegant garnish, delicate sauce drizzle' },
  { label: 'Rustic Home-cooked', prompt: 'Rustic wooden table, warm ambient lighting, cozy home-cooked aesthetic, cast iron cookware' },
  { label: 'Bright & Airy', prompt: 'Bright natural daylight, crisp clean kitchen background, fresh herbs, modern minimalist setting' },
  { label: 'Dark & Moody', prompt: 'Moody dark ceramic surface, dramatic side lighting, rich shadows, artisanal chef presentation' },
];

export function AIGenerateImageModal({
  isOpen,
  onClose,
  recipeId,
  recipeTitle,
  recipeDescription,
  recipeCuisine,
  onImageGenerated,
}: AIGenerateImageModalProps) {
  const [prompt, setPrompt] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [generatedImageUrl, setGeneratedImageUrl] = useState<string | null>(null);
  const [selectedModel, setSelectedModel] = useState('');
  const [isCustomModel, setIsCustomModel] = useState(false);

  useEffect(() => {
    if (isOpen) {
      setError('');
      setGeneratedImageUrl(null);
      setSelectedModel('');
      setIsCustomModel(false);
      // Generate a default descriptive prompt based on the recipe
      const parts: string[] = [];
      parts.push(`A mouthwatering, professional food photograph of ${recipeTitle}.`);
      if (recipeDescription) {
        parts.push(recipeDescription.slice(0, 100));
      }
      if (recipeCuisine) {
        parts.push(`Traditional ${recipeCuisine} style.`);
      }
      parts.push('Plated beautifully, restaurant quality, garnished, warm natural lighting, 8k food photography.');
      setPrompt(parts.join(' '));
    }
  }, [isOpen, recipeTitle, recipeDescription, recipeCuisine]);

  if (!isOpen) return null;

  const handleGenerate = async () => {
    setError('');
    setLoading(true);

    try {
      const effectiveModel = selectedModel.trim() || undefined;
      if (recipeId) {
        // Generate and automatically update existing recipe
        const res = await recipeApi.generateImage(recipeId, prompt.trim(), effectiveModel);
        setGeneratedImageUrl(res.data.imageUrl);
      } else {
        // Generate preview for recipe in creation mode
        const res = await recipeApi.generateImagePreview({
          title: recipeTitle,
          description: recipeDescription,
          cuisine: recipeCuisine,
          prompt: prompt.trim(),
          model: effectiveModel,
        });
        setGeneratedImageUrl(res.data.imageUrl);
      }

      // Image generation (saved or preview) is a metered AI generation —
      // refresh the credits badge so it stays accurate without a reload.
      await useAuthStore.getState().refreshUser();
    } catch (err) {
      console.error('Image generation error:', err);
      const msg = aiErrorMessage(
        err,
        (err instanceof Error && err.message) ||
          'Failed to generate image. Please check your AI configuration in Settings.'
      );
      setError(msg);
    } finally {
      setLoading(false);
    }
  };

  const handleApply = () => {
    if (generatedImageUrl) {
      onImageGenerated(generatedImageUrl);
      onClose();
    }
  };

  const applyPreset = (presetPrompt: string) => {
    setPrompt((prev: string) => {
      const base = prev.split('.')[0] || `A mouthwatering culinary photograph of ${recipeTitle}`;
      return `${base}. ${presetPrompt}, natural lighting, photorealistic.`;
    });
  };

  return (
    <Dialog title="Generate recipe image" onClose={onClose}>
      <div className="p-6">
        <p className="text-xs text-muted-foreground mb-4">Powered by Google Gemini image models or OpenAI GPT-Image</p>

        {/* Error Alert */}
        {error && (
          <div className="p-3 rounded-xl bg-destructive/10 border border-destructive/20 text-destructive text-sm">
            {error}
          </div>
        )}

        {/* Main Content */}
        <div className="mt-5 space-y-4">
          {/* Generated Image Preview */}
          {generatedImageUrl ? (
            <div className="relative rounded-xl overflow-hidden border border-border shadow-md bg-muted aspect-square max-h-80 w-full mx-auto">
              <img
                src={generatedImageUrl}
                alt={recipeTitle}
                className="w-full h-full object-cover"
              />
              <div className="absolute top-3 right-3 bg-black/60 backdrop-blur-md text-white text-xs px-2.5 py-1 rounded-full flex items-center gap-1.5">
                <Check className="h-3.5 w-3.5" strokeWidth={1.5} aria-hidden="true" />
                Generated with AI
              </div>
            </div>
          ) : (
            <div className="rounded-xl border border-dashed border-border p-8 text-center bg-muted/30">
              <div className="flex items-center justify-center mx-auto mb-3">
                <ImageIcon className="h-12 w-12 text-muted-foreground" strokeWidth={1.5} aria-hidden="true" />
              </div>
              <h4 className="font-medium text-foreground text-sm">AI food photography</h4>
              <p className="text-xs text-muted-foreground max-w-sm mx-auto mt-1">
                Generate a photo for &quot;{recipeTitle}&quot; using your configured AI provider.
              </p>
            </div>
          )}

          {/* Style Presets */}
          <div>
            <label className="block text-sm font-medium text-foreground mb-2">
              Style inspiration
            </label>
            <div className="flex flex-wrap gap-1.5">
              {STYLE_PRESETS.map((preset) => (
                <button
                  key={preset.label}
                  type="button"
                  onClick={() => applyPreset(preset.prompt)}
                  disabled={loading}
                  className="text-xs px-2.5 py-1 rounded-lg border border-border bg-background hover:bg-accent text-foreground transition-colors disabled:opacity-50"
                >
                  {preset.label}
                </button>
              ))}
            </div>
          </div>

          {/* Model Selection */}
          <div>
            <label htmlFor="modal-image-model" className="block text-sm font-medium text-foreground mb-1.5">
              Image generation model
            </label>
            <select
              id="modal-image-model"
              value={isCustomModel ? '__custom__' : selectedModel}
              onChange={(e) => {
                const val = e.target.value;
                if (val === '__custom__') {
                  setIsCustomModel(true);
                } else {
                  setIsCustomModel(false);
                  setSelectedModel(val);
                }
              }}
              disabled={loading}
              className="w-full text-xs rounded-xl border border-input bg-background px-3 py-2 text-foreground focus:outline-none focus:ring-2 focus:ring-primary disabled:opacity-50"
            >
              <option value="">Default (configured in AI settings)</option>
              <optgroup label="OpenAI Image Models">
                <option value="gpt-image-2.6-sunburst">GPT-Image 2.6 Sunburst (Recommended)</option>
                <option value="gpt-image-2.6-flare">GPT-Image 2.6 Flare (Fast)</option>
              </optgroup>
              <optgroup label="Google AI">
                <option value="gemini-3.1-flash-image">Gemini 3.1 Flash Image (Recommended)</option>
                <option value="gemini-nano-banana-3">Nano Banana 3 (Flagship Quality)</option>
                <option value="gemini-nano-banana-2.1">Nano Banana 2.1 (High Quality)</option>
                <option value="gemini-3.1-flash-lite-image">Gemini 3.1 Flash Lite Image (Fast)</option>
                <option value="gemini-3-pro-image">Gemini 3 Pro Image (Highest Quality)</option>
              </optgroup>
              <option value="__custom__">Custom model (enter manually)</option>
            </select>

            {isCustomModel && (
              <div className="mt-1.5">
                <input
                  type="text"
                  value={selectedModel}
                  onChange={(e) => setSelectedModel(e.target.value)}
                  placeholder="e.g. gpt-image-2.6-sunburst, gemini-3.1-flash-image, google/gemini-3.1-flash-image"
                  disabled={loading}
                  className="w-full text-xs rounded-xl border border-input bg-background px-3 py-2 text-foreground focus:outline-none focus:ring-2 focus:ring-primary disabled:opacity-50"
                  autoFocus
                />
              </div>
            )}
          </div>

          {/* Prompt customization */}
          <div>
            <label htmlFor="image-prompt" className="block text-sm font-medium text-foreground mb-1.5">
              AI prompt
            </label>
            <textarea
              id="image-prompt"
              rows={3}
              value={prompt}
              onChange={(e) => setPrompt(e.target.value)}
              disabled={loading}
              className="w-full text-sm rounded-xl border border-input bg-background px-3 py-2 text-foreground focus:outline-none focus:ring-2 focus:ring-primary disabled:opacity-50 resize-none"
              placeholder="Describe the desired presentation, lighting, and table setting"
            />
          </div>
        </div>

        {/* Action Buttons */}
        <div className="mt-6 flex gap-3 pt-4 border-t border-border">
          {generatedImageUrl ? (
            <>
              <button
                type="button"
                onClick={handleGenerate}
                disabled={loading}
                className="flex-1 inline-flex items-center justify-center gap-2 rounded-xl border border-border bg-background px-4 py-2.5 text-sm font-medium text-foreground hover:bg-accent transition-colors disabled:opacity-50"
              >
                {loading ? <Loader2 className="h-4 w-4 animate-spin" strokeWidth={1.5} aria-hidden="true" /> : <RefreshCw className="h-4 w-4" strokeWidth={1.5} aria-hidden="true" />}
                Regenerate
              </button>
              <button
                type="button"
                onClick={handleApply}
                disabled={loading}
                className="flex-1 inline-flex items-center justify-center gap-2 rounded-xl bg-primary px-4 py-2.5 text-sm font-medium text-primary-foreground hover:bg-primary/90 transition-colors shadow-sm"
              >
                <Check className="h-4 w-4" strokeWidth={1.5} aria-hidden="true" />
                Apply to recipe
              </button>
            </>
          ) : (
            <>
              <button
                type="button"
                onClick={onClose}
                disabled={loading}
                className="flex-1 rounded-xl border border-border bg-background px-4 py-2.5 text-sm font-medium text-foreground hover:bg-accent transition-colors"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleGenerate}
                disabled={loading || !prompt.trim()}
                className="flex-1 inline-flex items-center justify-center gap-2 rounded-xl bg-primary px-4 py-2.5 text-sm font-medium text-primary-foreground hover:bg-primary/90 transition-colors shadow-sm disabled:opacity-50"
              >
                {loading ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" strokeWidth={1.5} aria-hidden="true" />
                    <span>Generating image</span>
                  </>
                ) : (
                  <>
                    <span>Generate photo</span>
                  </>
                )}
              </button>
            </>
          )}
        </div>
      </div>
    </Dialog>
  );
}
