import * as entities from '../../db/entities';
import { AppDataSource } from '../../db/data-source';
import { UserService } from '../../services/user/user.service';
import { UserRole } from '@nommable/shared';

/**
 * Audit L-5: the admin password reset used to accept 6-character passwords
 * while Better Auth (lib/auth.ts) requires 8 everywhere else. The minimums
 * are now aligned; these tests pin the reset gate.
 */
describe('UserService.resetPassword policy (L-5)', () => {
  async function createTestUser(): Promise<string> {
    const userRepo = AppDataSource.getRepository(entities.User);
    const saved = await userRepo.save(
      userRepo.create({
        email: `pw-${Date.now()}-${Math.random()}@example.com`,
        username: `pwuser_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
        role: UserRole.USER,
      })
    );
    return saved.id;
  }

  it('rejects a manual password shorter than 8 characters', async () => {
    const userId = await createTestUser();
    await expect(UserService.resetPassword(userId, 'short1')).rejects.toThrow(
      /at least 8 characters/i
    );
  });

  it('accepts an 8-character manual password and generates strong defaults', async () => {
    const userId = await createTestUser();
    const { temporaryPassword } = await UserService.resetPassword(userId, 'longenough');
    expect(temporaryPassword).toBe('longenough');

    const other = await createTestUser();
    const generated = await UserService.resetPassword(other);
    expect(generated.temporaryPassword.length).toBeGreaterThanOrEqual(8);
  });
});