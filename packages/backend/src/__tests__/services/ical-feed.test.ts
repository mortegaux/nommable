import request from 'supertest';
import { createApp } from '../../app';
import { AppDataSource } from '../../db/data-source';
import { MealPlan, MealPlanRecipe, Recipe, User } from '../../db/entities';
import { ApiTokenService } from '../../services/auth/api-token.service';
import { CalendarExportService } from '../../services/calendar/calendar-export.service';
import { UserRole } from '@nommable/shared';

describe('Meal plan iCal feed (#81)', () => {
  const app = createApp();

  async function seedUserWithMealPlan() {
    const userRepo = AppDataSource.getRepository(User);
    const recipeRepo = AppDataSource.getRepository(Recipe);
    const planRepo = AppDataSource.getRepository(MealPlan);
    const mprRepo = AppDataSource.getRepository(MealPlanRecipe);

    const user = await userRepo.save(
      userRepo.create({
        email: `ical-${Date.now()}@example.com`,
        username: `ical_${Date.now().toString(36)}`,
        role: UserRole.USER,
      })
    );

    const recipe = await recipeRepo.save(
      recipeRepo.create({
        userId: user.id,
        title: 'Garlic Butter Salmon',
        description: 'Quick pan-seared salmon',
        prepTime: 10,
        cookTime: 15,
        servings: 2,
        instructions: ['Sear salmon'],
        tags: ['dinner'],
      })
    );

    const plan = await planRepo.save(
      planRepo.create({
        userId: user.id,
        name: 'Week 1',
        startDate: new Date('2026-12-01'),
        endDate: new Date('2026-12-07'),
      })
    );

    await mprRepo.save(
      mprRepo.create({
        mealPlanId: plan.id,
        recipeId: recipe.id,
        date: new Date('2026-12-03'),
        mealType: 'dinner' as any,
        servings: 2,
      })
    );

    return { user, recipe, plan };
  }

  it('exports valid VCALENDAR with UID and recipe URL', async () => {
    const { user, recipe } = await seedUserWithMealPlan();
    const ics = await CalendarExportService.exportUserFeedToICS(user.id, {
      baseUrl: 'https://nommable.example.com',
    });

    const unfolded = ics.replace(/\r?\n[ \t]/g, '');
    expect(unfolded).toContain('BEGIN:VCALENDAR');
    expect(unfolded).toContain('BEGIN:VEVENT');
    expect(unfolded).toContain('Dinner: Garlic Butter Salmon');
    expect(unfolded).toContain(`https://nommable.example.com/recipes/${recipe.id}`);
    expect(unfolded).toContain('UID:nommable-meal-');
  });

  it('serves /api/meal-plans/feed.ics with ?token=nom_... and rejects revoked tokens', async () => {
    const { user } = await seedUserWithMealPlan();
    const { token, record } = await ApiTokenService.createToken(user.id, 'Apple Calendar');

    const res = await request(app)
      .get(`/api/meal-plans/feed.ics?token=${encodeURIComponent(token)}`)
      .expect(200);

    expect(res.headers['content-type']).toContain('text/calendar');
    expect(res.text).toContain('Dinner: Garlic Butter Salmon');

    await ApiTokenService.revokeToken(user.id, record.id);

    await request(app)
      .get(`/api/meal-plans/feed.ics?token=${encodeURIComponent(token)}`)
      .expect(401);
  });
});
