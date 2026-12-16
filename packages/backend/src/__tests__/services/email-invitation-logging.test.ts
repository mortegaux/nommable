import { EmailService } from '../../services/email/email.service';
import { UserInvitation } from '../../db/entities';

/**
 * Audit L-4: when SMTP is unconfigured, the invitation URL (which carries
 * the registration token) used to be printed to stdout. Log shippers and
 * container platforms collect stdout, so that leaked live registration
 * tokens. The console notice must never contain the token; the full link
 * is only returned via the API response.
 */
describe('Invitation link logging (L-4)', () => {
  const TOKEN = 'abc12345-1111-4abc-8def-0123456789ab';

  beforeEach(async () => {
    await EmailService.initialize();
  });

  it('does not log the invitation token when SMTP is unconfigured', async () => {
    // Test env has no SMTP_HOST and the smtp_settings table is truncated,
    // so the effective config is unconfigured and the console branch runs.
    const logged: string[] = [];
    const logSpy = jest
      .spyOn(console, 'log')
      .mockImplementation((...args: unknown[]) => {
        logged.push(args.map(String).join(' '));
      });

    const invitation = {
      id: 'inv-1',
      email: 'invitee@example.com',
      role: 'user',
      token: TOKEN,
      expiresAt: new Date(Date.now() + 86_400_000),
    } as UserInvitation;

    const result = await EmailService.sendInvitation(
      invitation,
      `http://localhost:5173/register?token=${TOKEN}`
    );

    logSpy.mockRestore();

    expect(result.success).toBe(false);
    const allOutput = logged.join('\n');
    expect(allOutput).not.toContain(TOKEN);
    expect(allOutput).not.toContain('register?token=');
    // The notice still surfaces the non-secret metadata.
    expect(allOutput).toContain('invitee@example.com');
  });
});