/**
 * Tag & cuisine normalization rules (issue #170): dedupe, "<X> Cuisine"
 * junk removal, the 12-tag cap, curated cuisine resolution, and the
 * one-time cleanup report (scan dry-run / repair apply).
 */
import { AppDataSource } from '../../db/data-source';
import { Recipe, Taxonomy, User } from '../../db/entities';
import { UserRole } from '@nommable/shared';
import {
  dedupeTags,
  isAutoCuisineTag,
  normalizeCuisine,
  normalizeTagsForUser,
  ensureTaxonomyEntries,
  TagCleanupService,
  MAX_TAGS_PER_RECIPE,
} from '../../services/recipe/tag-normalization.service';

const USER_ID = 'eeeeeeee-5555-5555-5555-000000000170';

async function createTestUser(id: string = USER_ID): Promise<void> {
  const userRepo = AppDataSource.getRepository(User);
  await userRepo
    .createQueryBuilder()
    .insert()
    .into(User)
    .values({
      id,
      email: `tag-norm-${id.slice(0, 8)}@test.com`,
      username: `tag-norm-user-${id.slice(0, 8)}`,
      role: UserRole.USER,
    })
    .orIgnore()
    .execute();
}

describe('tag normalization helpers (issue #170)', () => {
  it('isAutoCuisineTag matches only trailing "Cuisine" words', () => {
    expect(isAutoCuisineTag('Italian Cuisine')).toBe(true);
    expect(isAutoCuisineTag('olive oil cuisine')).toBe(true);
    expect(isAutoCuisineTag('cuisine')).toBe(true);
    expect(isAutoCuisineTag('Cuisines')).toBe(false); // plural is a real word
    expect(isAutoCuisineTag('Italian')).toBe(false);
  });

  it('dedupeTags collapses case/whitespace duplicates, drops junk and empties', () => {
    expect(
      dedupeTags([
        'Vegetarian',
        'vegetarian',
        '  quick  ',
        'quick',
        'Gluten-Free',
        'Italian Cuisine',
        '',
        '   ',
        'vegan',
      ])
    ).toEqual(['Vegetarian', 'quick', 'Gluten-Free', 'vegan']);
  });

  it('dedupeTags keeps the first-seen spelling (case-insensitive collapse)', () => {
    expect(dedupeTags(['quick', 'Quick', 'QUICK  '])).toEqual(['quick']);
    expect(dedupeTags(['Gluten-Free', 'gluten-free'])).toEqual(['Gluten-Free']);
  });

  it('normalizeCuisine resolves enum values case-insensitively and drops the rest', () => {
    expect(normalizeCuisine('italian')).toBe('Italian');
    expect(normalizeCuisine(' Italian ')).toBe('Italian');
    expect(normalizeCuisine('Other')).toBe('Other');
    expect(normalizeCuisine('Fusion')).toBeNull();
    expect(normalizeCuisine('')).toBeNull();
    expect(normalizeCuisine(undefined)).toBeNull();
    expect(normalizeCuisine(42)).toBeNull();
  });
});

describe('normalizeTagsForUser (issue #170)', () => {
  beforeEach(async () => {
    await createTestUser();
  });

  it('caps tags at MAX_TAGS_PER_RECIPE and reports truncation', async () => {
    const many = Array.from({ length: 15 }, (_, i) => `tag-${i}`);
    const { tags, truncated } = await normalizeTagsForUser(USER_ID, many);
    expect(truncated).toBe(true);
    expect(tags).toHaveLength(MAX_TAGS_PER_RECIPE);
    expect(tags).toEqual(many.slice(0, MAX_TAGS_PER_RECIPE));
  });

  it('exactly-cap lists are not truncated', async () => {
    const exactly = Array.from({ length: MAX_TAGS_PER_RECIPE }, (_, i) => `t${i}`);
    const { tags, truncated } = await normalizeTagsForUser(USER_ID, exactly);
    expect(truncated).toBe(false);
    expect(tags).toHaveLength(MAX_TAGS_PER_RECIPE);
  });

  it('adds unknown-but-valid tags to the user taxonomy (escape hatch)', async () => {
    await normalizeTagsForUser(USER_ID, ['Sous Vide', 'quick']);
    const repo = AppDataSource.getRepository(Taxonomy);
    const names = (await repo.find({ where: { userId: USER_ID, type: 'tag' } })).map((t) => t.name);
    expect(names).toEqual(expect.arrayContaining(['Sous Vide', 'quick']));
  });

  it('is idempotent: re-normalizing does not duplicate taxonomy rows', async () => {
    await normalizeTagsForUser(USER_ID, ['Sous Vide']);
    await normalizeTagsForUser(USER_ID, ['Sous Vide']);
    const repo = AppDataSource.getRepository(Taxonomy);
    const count = await repo.count({ where: { userId: USER_ID, type: 'tag' } });
    expect(count).toBe(1);
  });

  it('ensureTaxonomyEntries skips values already present (case-insensitive)', async () => {
    await ensureTaxonomyEntries(USER_ID, ['Quick', 'vegan'], 'tag');
    await ensureTaxonomyEntries(USER_ID, ['quick', 'VEGAN', 'new one'], 'tag');
    const repo = AppDataSource.getRepository(Taxonomy);
    const names = (await repo.find({ where: { userId: USER_ID, type: 'tag' } })).map((t) => t.name);
    expect(names.sort()).toEqual(['Quick', 'new one', 'vegan']);
  });
});

describe('TagCleanupService (issue #170)', () => {
  const DIRTY_ID = 'ffffffff-6666-6666-6666-000000000170';
  const CLEAN_ID = '99999999-7777-7777-7777-000000000170';

  async function seed(): Promise<void> {
    await createTestUser();
    const repo = AppDataSource.getRepository(Recipe);
    await repo.save(
      repo.create({
        id: DIRTY_ID,
        userId: USER_ID,
        title: 'Dirty Tags',
        // junk + duplicates + over cap
        tags: [
          'Olive Oil Cuisine',
          'vegetarian',
          'Vegetarian',
          'quick',
          'Alternative Medicine Cuisine',
          ...Array.from({ length: 10 }, (_, i) => `extra-${i}`),
        ],
      })
    );
    await repo.save(
      repo.create({
        id: CLEAN_ID,
        userId: USER_ID,
        title: 'Clean Tags',
        tags: ['vegetarian', 'quick'],
      })
    );
  }

  it('scan reports dirty recipes without modifying rows', async () => {
    await seed();
    const report = await TagCleanupService.scan();
    const dirty = report.candidates.find((c) => c.recipeId === DIRTY_ID);
    expect(dirty).toBeDefined();
    // 15 in, 12 out: 3 removed (1 junk "Olive Oil Cuisine", 1 junk
    // "Alternative Medicine Cuisine", 1 case-duplicate "Vegetarian")
    expect(dirty!.after).toHaveLength(MAX_TAGS_PER_RECIPE);
    expect(dirty!.after.some(isAutoCuisineTag)).toBe(false);
    expect(report.recipesChanged).toBe(1);
    expect(report.tagsRemoved).toBe(3);

    // scan must not write
    const still = await AppDataSource.getRepository(Recipe).findOneByOrFail({ id: DIRTY_ID });
    expect(still.tags).toHaveLength(15);
  });

  it('repair applies the cleanup in place', async () => {
    await seed();
    const report = await TagCleanupService.repair();
    expect(report.repaired).toBe(1);

    const fixed = await AppDataSource.getRepository(Recipe).findOneByOrFail({ id: DIRTY_ID });
    expect(fixed.tags).toHaveLength(MAX_TAGS_PER_RECIPE);
    expect(fixed.tags!.some(isAutoCuisineTag)).toBe(false);
    const lowercase = fixed.tags!.map((t) => t.toLowerCase());
    expect(new Set(lowercase).size).toBe(lowercase.length);

    // clean recipe untouched
    const clean = await AppDataSource.getRepository(Recipe).findOneByOrFail({ id: CLEAN_ID });
    expect(clean.tags).toEqual(['vegetarian', 'quick']);
  });

  it('is idempotent: a second scan finds nothing', async () => {
    await seed();
    await TagCleanupService.repair();
    const second = await TagCleanupService.scan();
    expect(second.recipesChanged).toBe(0);
  });
});