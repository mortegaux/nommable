/**
 * Tests for the default-landing-page preference (issue #178): allowlist
 * validation, persistence, and null-clearing.
 */
import { AppDataSource } from '../../db/data-source';
import { User } from '../../db/entities';
import { UserRole } from '@nommable/shared';
import {
  PreferencesService,
  InvalidLandingPageError,
} from '../../services/preferences/preferences.service';

const USER_ID = 'aaaaaaaa-1111-1111-1111-000000000178';

async function seedUser(): Promise<void> {
  const userRepo = AppDataSource.getRepository(User);
  await userRepo
    .createQueryBuilder()
    .insert()
    .into(User)
    .values({
      id: USER_ID,
      email: 'landing-test@test.com',
      username: 'landing-test-user',
      role: UserRole.USER,
    })
    .orIgnore()
    .execute();
}

describe('PreferencesService default landing page (issue #178)', () => {
  const service = new PreferencesService();

  beforeEach(seedUser);

  it('persists a valid landing page and returns it on read', async () => {
    await service.updatePreferences(USER_ID, { defaultLandingPage: 'recipes' });
    const prefs = await service.getPreferences(USER_ID);
    expect(prefs?.defaultLandingPage).toBe('recipes');
  });

  it('rejects values outside the route allowlist', async () => {
    await expect(
      service.updatePreferences(USER_ID, { defaultLandingPage: 'recipes/../admin' })
    ).rejects.toThrow(InvalidLandingPageError);
    await expect(
      service.updatePreferences(USER_ID, { defaultLandingPage: 'dashboard' })
    ).resolves.toBeDefined();
    const prefs = await service.getPreferences(USER_ID);
    expect(prefs?.defaultLandingPage).toBe('dashboard');
  });

  it('clears the preference with null', async () => {
    await service.updatePreferences(USER_ID, { defaultLandingPage: 'pantry' });
    await service.updatePreferences(USER_ID, { defaultLandingPage: null });
    const prefs = await service.getPreferences(USER_ID);
    expect(prefs?.defaultLandingPage).toBeNull();
  });

  it('leaves the preference untouched when the field is absent from the update', async () => {
    await service.updatePreferences(USER_ID, { defaultLandingPage: 'analytics' });
    await service.updatePreferences(USER_ID, { householdSize: 4 });
    const prefs = await service.getPreferences(USER_ID);
    expect(prefs?.defaultLandingPage).toBe('analytics');
  });
});