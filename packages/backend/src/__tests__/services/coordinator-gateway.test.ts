import { AIService } from '../../services/ai/ai.service';
import { coordinatorClient } from '../../services/coordinator/coordinator.client';
import { CoordinatorAIProvider } from '../../services/ai/providers/coordinator.provider';

describe('Central Managed-AI Gateway (#101)', () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('uses CoordinatorAIProvider and central credit balance in managed mode when configured', async () => {
    jest.spyOn(AIService, 'getGlobalConfig').mockResolvedValue(null);
    jest.spyOn(AIService, 'getUserConfig').mockResolvedValue(null);
    jest.spyOn(coordinatorClient, 'isConfigured').mockReturnValue(true);
    jest.spyOn(coordinatorClient, 'getAccount').mockResolvedValue({
      externalUserId: 'user-1',
      creditBalance: 25,
      subscriptionStatus: 'active',
      subscriptionTier: 'pro',
      createdAt: '2026-12-03',
      updatedAt: '2026-12-03',
    });

    const resolution = await AIService.resolveProvider('user-1');
    expect(resolution.ok).toBe(true);
    if (resolution.ok) {
      expect(resolution.source).toBe('managed');
      expect(resolution.provider).toBeInstanceOf(CoordinatorAIProvider);
    }
  });

  it('returns out-of-credits when Coordinator balance is 0', async () => {
    jest.spyOn(AIService, 'getGlobalConfig').mockResolvedValue(null);
    jest.spyOn(AIService, 'getUserConfig').mockResolvedValue(null);
    jest.spyOn(coordinatorClient, 'isConfigured').mockReturnValue(true);
    jest.spyOn(coordinatorClient, 'getAccount').mockResolvedValue({
      externalUserId: 'user-1',
      creditBalance: 0,
      subscriptionStatus: 'free_trial',
      subscriptionTier: null,
      createdAt: '2026-12-03',
      updatedAt: '2026-12-03',
    });

    const resolution = await AIService.resolveProvider('user-1');
    expect(resolution).toEqual({ ok: false, mode: 'managed', reason: 'out-of-credits' });
  });

  it('routes CoordinatorAIProvider.generateRecipe through coordinatorClient.proxyChat', async () => {
    const proxySpy = jest.spyOn(coordinatorClient, 'proxyChat').mockResolvedValue({
      requestId: 'req-1',
      provider: 'google',
      model: 'gemini-2.5-flash',
      content: JSON.stringify({
        title: 'Garlic Noodles',
        description: 'Quick noodles',
        servings: 2,
        prepTime: 5,
        cookTime: 10,
        ingredients: [{ name: 'Noodles', amount: '200', unit: 'g' }],
        instructions: ['Boil', 'Toss'],
        tags: ['quick'],
      }),
      creditsCharged: 1,
      creditsRemaining: 24,
    });

    const provider = new CoordinatorAIProvider('user-1', coordinatorClient);
    const recipe = await provider.generateRecipe('Garlic noodles');

    expect(recipe.title).toBe('Garlic Noodles');
    expect(proxySpy).toHaveBeenCalledTimes(1);
    expect(proxySpy.mock.calls[0]?.[0].externalUserId).toBe('user-1');
  });
});
