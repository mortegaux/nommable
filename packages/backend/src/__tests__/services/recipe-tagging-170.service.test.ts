/**
 * RecipeService write paths under the #170 tagging architecture:
 * cuisine persistence/normalization on create + update, tag cap and
 * cuisine-junk removal, and bulk-update merge semantics.
 */
import { RecipeService } from '../../services/recipe/recipe.service';
import { AppDataSource } from '../../db/data-source';
import { User } from '../../db/entities';
import { UserRole } from '@nommable/shared';
import { buildRecipeDto } from '../helpers/fixtures';
import { MAX_TAGS_PER_RECIPE } from '../../services/recipe/tag-normalization.service';

const TEST_USER_ID = 'dddddddd-0000-0000-0000-000000000170';

async function createTestUser(id: string): Promise<void> {
  const userRepo = AppDataSource.getRepository(User);
  await userRepo
    .createQueryBuilder()
    .insert()
    .into(User)
    .values({
      id,
      email: `tagging-170-${id.slice(0, 8)}@test.com`,
      username: `tagging-170-user-${id.slice(0, 8)}`,
      role: UserRole.USER,
    })
    .orIgnore()
    .execute();
}

describe('RecipeService tagging rules (issue #170)', () => {
  let service: RecipeService;

  beforeAll(() => {
    service = new RecipeService();
  });

  beforeEach(async () => {
    await createTestUser(TEST_USER_ID);
  });

  describe('create', () => {
    it('persists a curated cuisine', async () => {
      const recipe = await service.create(TEST_USER_ID, buildRecipeDto({ cuisine: 'Italian' }));
      expect(recipe.cuisine).toBe('Italian');
    });

    it('normalizes cuisine case-insensitively', async () => {
      const recipe = await service.create(TEST_USER_ID, {
        ...buildRecipeDto(),
        cuisine: 'italian' as never,
      });
      expect(recipe.cuisine).toBe('Italian');
    });

    it('drops cuisines outside the curated enum instead of persisting them', async () => {
      const recipe = await service.create(TEST_USER_ID, {
        ...buildRecipeDto(),
        cuisine: 'Fusion' as never,
      });
      expect(recipe.cuisine).toBeNull();
    });

    it('caps tags at 12, preserving order', async () => {
      const many = Array.from({ length: 15 }, (_, i) => `tag-${i}`);
      const recipe = await service.create(TEST_USER_ID, buildRecipeDto({ tags: many }));
      expect(recipe.tags).toHaveLength(MAX_TAGS_PER_RECIPE);
      expect(recipe.tags![0]).toBe('tag-0');
      expect(recipe.tags![11]).toBe('tag-11');
    });

    it('drops "<X> Cuisine" junk and case-duplicate tags on create', async () => {
      const recipe = await service.create(
        TEST_USER_ID,
        buildRecipeDto({
          tags: ['Olive Oil Cuisine', 'vegetarian', 'Vegetarian', 'quick'],
        })
      );
      expect(recipe.tags).toEqual(['vegetarian', 'quick']);
    });
  });

  describe('update', () => {
    it('sets and clears cuisine', async () => {
      const created = await service.create(TEST_USER_ID, buildRecipeDto());
      const withCuisine = await service.update(created.id, TEST_USER_ID, { cuisine: 'Thai' });
      expect(withCuisine.cuisine).toBe('Thai');

      const cleared = await service.update(created.id, TEST_USER_ID, { cuisine: null });
      expect(cleared.cuisine).toBeNull();

      const emptyString = await service.update(created.id, TEST_USER_ID, { cuisine: '' });
      expect(emptyString.cuisine).toBeNull();
    });

    it('normalizes tags on update (cap + junk)', async () => {
      const created = await service.create(TEST_USER_ID, buildRecipeDto());
      const updated = await service.update(created.id, TEST_USER_ID, {
        tags: ['Italian Cuisine', ...Array.from({ length: 13 }, (_, i) => `t${i}`)],
      });
      expect(updated.tags).toHaveLength(MAX_TAGS_PER_RECIPE);
      expect(updated.tags!.some((t) => /\bcuisine$/i.test(t))).toBe(false);
    });

    it('leaves cuisine untouched when the DTO omits it', async () => {
      const created = await service.create(TEST_USER_ID, buildRecipeDto({ cuisine: 'Greek' }));
      const updated = await service.update(created.id, TEST_USER_ID, { title: 'Renamed' });
      expect(updated.cuisine).toBe('Greek');
      expect(updated.title).toBe('Renamed');
    });
  });

  describe('bulkUpdate', () => {
    it('merges tags with existing ones, deduped and capped', async () => {
      const a = await service.create(TEST_USER_ID, buildRecipeDto({ title: 'A', tags: ['quick', 'vegetarian'] }));
      const b = await service.create(TEST_USER_ID, buildRecipeDto({ title: 'B', tags: ['vegetarian'] }));

      const count = await service.bulkUpdate([a.id, b.id], TEST_USER_ID, { tags: ['quick', 'vegan'] });
      expect(count).toBe(2);

      const updatedA = await service.findById(a.id, TEST_USER_ID);
      // 'quick' already existed → not duplicated; 'vegan' added
      expect(updatedA.tags).toEqual(['quick', 'vegetarian', 'vegan']);

      const updatedB = await service.findById(b.id, TEST_USER_ID);
      // B had no 'quick', so it gains both incoming tags after its own
      expect(updatedB.tags).toEqual(['vegetarian', 'quick', 'vegan']);
    });
  });
});