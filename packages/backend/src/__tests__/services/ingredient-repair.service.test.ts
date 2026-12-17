import { AppDataSource } from '../../db/data-source';
import { Ingredient, Recipe, User } from '../../db/entities';
import { UserRole } from '@nommable/shared';
import {
  IngredientRepairService,
  findLegacyCorruptions,
} from '../../services/admin/ingredient-repair.service';

const USER_ID = 'dddddddd-9999-9999-9999-000000000174';
const RECIPE_ID = 'cccccccc-8888-8888-8888-000000000174';

/** Rows as the pre-fix scraper parser would have stored them, plus clean rows. */
const FIXTURES: Array<Partial<Ingredient>> = [
  // --- corrupted by the legacy parser (issue #171 reproductions) ---
  {
    id: '11111111-0000-0000-0000-000000000001',
    quantity: 5,
    unit: 'l',
    name: 'arge russet potatoes',
    originalText: '5 large russet potatoes, peeled, halved and sliced 1/4 inch thick',
  },
  {
    id: '11111111-0000-0000-0000-000000000002',
    quantity: 2,
    unit: 'clove',
    name: 's garlic',
    originalText: '2 cloves garlic, minced',
  },
  {
    id: '11111111-0000-0000-0000-000000000003',
    quantity: 3,
    unit: 'g',
    name: 'arlic cloves',
    originalText: '3 garlic cloves',
  },
  {
    id: '11111111-0000-0000-0000-000000000004',
    quantity: 2,
    unit: 'l',
    name: 'g onions',
    originalText: '2 lg onions, diced',
  },
  {
    // plural split: "cups" matched as "cup" + "s ..."
    id: '11111111-0000-0000-0000-000000000005',
    quantity: 2,
    unit: 'cup',
    name: 's flour',
    originalText: '2 cups flour',
  },
  // --- correctly parsed rows that must never be flagged ---
  {
    id: '22222222-0000-0000-0000-000000000001',
    quantity: 2,
    unit: 'cups',
    name: 'flour',
    originalText: '2 cups flour',
  },
  {
    id: '22222222-0000-0000-0000-000000000002',
    quantity: 1,
    unit: 'tbsp',
    name: 'olive oil',
    originalText: '1 tbsp olive oil',
  },
  {
    // legitimate single-letter unit (liter)
    id: '22222222-0000-0000-0000-000000000003',
    quantity: 2,
    unit: 'l',
    name: 'water',
    originalText: '2 l water',
  },
  {
    // legitimate whole-word unit followed by an ingredient starting with the same letters
    id: '22222222-0000-0000-0000-000000000004',
    quantity: 1,
    unit: 'can',
    name: 'chickpeas',
    originalText: '1 can chickpeas',
  },
  {
    // manual entry: no originalText, must be skipped entirely
    id: '22222222-0000-0000-0000-000000000005',
    quantity: 1,
    unit: 'tsp',
    name: 'salt to taste',
    originalText: undefined,
  },
];

async function seedFixtures(): Promise<void> {
  const userRepo = AppDataSource.getRepository(User);
  await userRepo.save(
    userRepo.create({
      id: USER_ID,
      email: `repair-test-${USER_ID.slice(0, 8)}@test.com`,
      username: 'repair-test-user',
      role: UserRole.USER,
    })
  );

  const recipeRepo = AppDataSource.getRepository(Recipe);
  await recipeRepo.save(
    recipeRepo.create({ id: RECIPE_ID, userId: USER_ID, title: 'Repair Fixture Recipe' })
  );

  const ingredientRepo = AppDataSource.getRepository(Ingredient);
  for (const fixture of FIXTURES) {
    await ingredientRepo.save(
      ingredientRepo.create({ ...fixture, recipeId: RECIPE_ID, order: 0 })
    );
  }
}

describe('IngredientRepairService (issue #174)', () => {
  beforeEach(seedFixtures);

  it('flags exactly the legacy-parser corruptions and leaves clean rows alone', async () => {
    const report = await IngredientRepairService.scan();
    expect(report.scanned).toBe(FIXTURES.length - 1); // manual entry has no originalText
    expect(report.corrupted).toBe(5);
    const flaggedIds = report.candidates.map((c) => c.id).sort();
    expect(flaggedIds).toEqual([
      '11111111-0000-0000-0000-000000000001',
      '11111111-0000-0000-0000-000000000002',
      '11111111-0000-0000-0000-000000000003',
      '11111111-0000-0000-0000-000000000004',
      '11111111-0000-0000-0000-000000000005',
    ]);
  });

  it('proposes the fixed parse for each reproduction case', async () => {
    const report = await IngredientRepairService.scan();
    const byId = new Map(report.candidates.map((c) => [c.id, c.proposed]));

    expect(byId.get('11111111-0000-0000-0000-000000000001')).toMatchObject({
      quantity: 5,
      unit: 'large',
      name: 'russet potatoes',
    });
    expect(byId.get('11111111-0000-0000-0000-000000000002')).toMatchObject({
      quantity: 2,
      unit: 'cloves',
      name: 'garlic',
      notes: 'minced',
    });
    expect(byId.get('11111111-0000-0000-0000-000000000003')).toMatchObject({
      quantity: 3,
      name: 'garlic cloves',
    });
    expect(byId.get('11111111-0000-0000-0000-000000000003')!.unit).toBeUndefined();
    expect(byId.get('11111111-0000-0000-0000-000000000004')).toMatchObject({
      quantity: 2,
      name: 'lg onions',
    });
    expect(byId.get('11111111-0000-0000-0000-000000000004')!.unit).toBeUndefined();
    expect(byId.get('11111111-0000-0000-0000-000000000005')).toMatchObject({
      quantity: 2,
      unit: 'cups',
      name: 'flour',
    });
  });

  it('repair applies the fixed parse and clears fake units', async () => {
    const report = await IngredientRepairService.repair();
    expect(report.repaired).toBe(5);

    const ingredientRepo = AppDataSource.getRepository(Ingredient);
    const fixed = await ingredientRepo.findOneByOrFail({
      id: '11111111-0000-0000-0000-000000000001',
    });
    expect(fixed.unit).toBe('large');
    expect(fixed.name).toBe('russet potatoes');
    expect(Number(fixed.quantity)).toBe(5);

    // fake unit must be cleared to NULL, not left in place
    const garlic = await ingredientRepo.findOneByOrFail({
      id: '11111111-0000-0000-0000-000000000003',
    });
    expect(garlic.unit).toBeNull();
    expect(garlic.name).toBe('garlic cloves');

    // originalText and order are preserved
    expect(garlic.originalText).toBe('3 garlic cloves');
    expect(garlic.order).toBe(0);

    // clean rows untouched
    const clean = await ingredientRepo.findOneByOrFail({
      id: '22222222-0000-0000-0000-000000000003',
    });
    expect(clean.unit).toBe('l');
    expect(clean.name).toBe('water');
  });

  it('is idempotent: a second scan finds nothing and a second repair is a no-op', async () => {
    await IngredientRepairService.repair();
    const secondScan = await IngredientRepairService.scan();
    expect(secondScan.corrupted).toBe(0);

    const secondRepair = await IngredientRepairService.repair();
    expect(secondRepair.repaired).toBe(0);
  });

  it('findLegacyCorruptions works on plain rows without a database', () => {
    const candidates = findLegacyCorruptions([
      {
        id: 'x1',
        recipeId: 'r1',
        unit: 'clove',
        name: 's garlic',
        originalText: '2 cloves garlic, minced',
      },
      {
        id: 'x2',
        recipeId: 'r1',
        unit: 'cloves',
        name: 'garlic',
        originalText: '2 cloves garlic, minced',
      },
    ]);
    expect(candidates).toHaveLength(1);
    expect(candidates[0].id).toBe('x1');
  });
});