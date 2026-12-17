import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, within, cleanup } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, useLocation } from 'react-router-dom';
import type { User } from '@nommable/shared';
import { UserRole } from '@nommable/shared';
import SettingsPage from './SettingsPage';
import { useAuthStore } from '@/store/auth.store';

// Every panel module is replaced with a marker div so the test only asserts
// routing/visibility wiring, not panel internals (which have their own tests).
vi.mock('./AccountSettings', () => ({
  AccountSettings: ({ section }: { section?: string }) => (
    <div data-testid="panel-account">{section ?? 'all'}</div>
  ),
}));
vi.mock('./UserManagement', () => ({
  UserManagement: () => <div data-testid="panel-users" />,
}));
vi.mock('./EmailSettings', () => ({
  EmailSettings: () => <div data-testid="panel-email" />,
}));
vi.mock('./DataManagement', () => ({
  DataManagement: () => <div data-testid="panel-data" />,
}));
vi.mock('./BackupRestoreSection', () => ({
  BackupRestoreSection: () => <div data-testid="panel-backup" />,
}));
vi.mock('./SystemStatus', () => ({
  SystemStatusPage: () => <div data-testid="panel-system" />,
}));
vi.mock('./BrandingSettingsPage', () => ({
  default: () => <div data-testid="panel-branding" />,
}));
vi.mock('@/features/preferences/PreferencesPage', () => ({
  default: ({ section }: { section?: string }) => (
    <div data-testid="panel-preferences">{section ?? 'all'}</div>
  ),
}));
vi.mock('@/features/ai/AISettingsPage', () => ({
  default: () => <div data-testid="panel-ai-instance" />,
}));
vi.mock('./UserAIKeySettings', () => ({
  default: () => <div data-testid="panel-aikey" />,
}));
vi.mock('@/features/billing/BillingSettingsSection', () => ({
  BillingSettingsSection: () => <div data-testid="panel-billing" />,
}));
vi.mock('./ApiTokensSection', () => ({
  ApiTokensSection: () => <div data-testid="panel-tokens" />,
}));
vi.mock('./WebhooksSection', () => ({
  WebhooksSection: () => <div data-testid="panel-webhooks" />,
}));

const adminUser: User = {
  id: 'u1',
  email: 'admin@example.com',
  username: 'admin',
  role: UserRole.ADMIN,
  createdAt: new Date(),
  updatedAt: new Date(),
};

const regularUser: User = { ...adminUser, id: 'u2', username: 'regular', role: UserRole.USER };

function LocationProbe() {
  const location = useLocation();
  return (
    <div data-testid="location">{`${location.pathname}${location.search}`}</div>
  );
}

function renderSettings(initialEntry: string) {
  return render(
    <MemoryRouter initialEntries={[initialEntry]}>
      <LocationProbe />
      <SettingsPage />
    </MemoryRouter>
  );
}

beforeEach(() => {
  useAuthStore.setState({ user: regularUser });
});

describe('SettingsPage', () => {
  it('defaults to Account → Profile', () => {
    renderSettings('/settings');
    expect(screen.getByTestId('panel-account')).toHaveTextContent('profile');
  });

  it('shows the non-admin groups in the top bar with no Administration tab', () => {
    renderSettings('/settings');
    const groupNav = screen.getByRole('navigation', { name: 'Settings groups' });
    expect(within(groupNav).getAllByRole('link')).toHaveLength(4);
    expect(within(groupNav).getByRole('link', { name: 'Account' })).toBeInTheDocument();
    expect(within(groupNav).getByRole('link', { name: 'Preferences' })).toBeInTheDocument();
    expect(within(groupNav).getByRole('link', { name: 'AI' })).toBeInTheDocument();
    expect(within(groupNav).getByRole('link', { name: 'Integrations' })).toBeInTheDocument();
    expect(
      within(groupNav).queryByRole('link', { name: 'Administration' })
    ).not.toBeInTheDocument();
  });

  it('lists the active group\'s sections in the sidebar, hiding hidden ones', () => {
    // Default landing: Account → Profile.
    renderSettings('/settings');
    const sectionNav = screen.getByRole('navigation', { name: 'Settings sections' });
    expect(within(sectionNav).getAllByRole('link')).toHaveLength(2);
    expect(within(sectionNav).getByRole('link', { name: 'Profile' })).toBeInTheDocument();
    expect(within(sectionNav).getByRole('link', { name: 'Security' })).toBeInTheDocument();

    // Preferences has four sections; hidden/admin-only never appear anywhere.
    cleanup();
    renderSettings('/settings?tab=preferences');
    const prefsNav = screen.getByRole('navigation', { name: 'Settings sections' });
    expect(within(prefsNav).getAllByRole('link')).toHaveLength(4);
    expect(within(prefsNav).getByRole('link', { name: 'Dietary & allergies' })).toBeInTheDocument();
    expect(within(prefsNav).getByRole('link', { name: 'Ingredients' })).toBeInTheDocument();
    expect(within(prefsNav).getByRole('link', { name: 'Cooking' })).toBeInTheDocument();
    expect(within(prefsNav).getByRole('link', { name: 'App' })).toBeInTheDocument();

    // AI for non-admins: billing is hidden, so only "My AI key" remains —
    // a single-section group renders no sidebar at all.
    cleanup();
    renderSettings('/settings?tab=ai');
    expect(screen.getByTestId('panel-aikey')).toBeInTheDocument();
    expect(
      screen.queryByRole('navigation', { name: 'Settings sections' })
    ).not.toBeInTheDocument();
  });

  it('adds the Administration group and its sections for admins', () => {
    useAuthStore.setState({ user: adminUser });
    renderSettings('/settings');
    const groupNav = screen.getByRole('navigation', { name: 'Settings groups' });
    expect(within(groupNav).getAllByRole('link')).toHaveLength(5);
    expect(within(groupNav).getByRole('link', { name: 'Administration' })).toBeInTheDocument();

    cleanup();
    renderSettings('/settings?tab=admin');
    const adminNav = screen.getByRole('navigation', { name: 'Settings sections' });
    expect(within(adminNav).getAllByRole('link')).toHaveLength(6);
    expect(within(adminNav).getByRole('link', { name: 'Users' })).toBeInTheDocument();
    expect(within(adminNav).getByRole('link', { name: 'Email / SMTP' })).toBeInTheDocument();
    expect(within(adminNav).getByRole('link', { name: 'Backup & restore' })).toBeInTheDocument();
    expect(within(adminNav).getByRole('link', { name: 'Branding' })).toBeInTheDocument();

    // Instance AI joins the AI group's sidebar for admins.
    cleanup();
    renderSettings('/settings?tab=ai');
    const aiNav = screen.getByRole('navigation', { name: 'Settings sections' });
    expect(within(aiNav).getAllByRole('link')).toHaveLength(2);
    expect(within(aiNav).getByRole('link', { name: 'Instance AI' })).toBeInTheDocument();
  });

  it('renders the requested section via ?tab=ai&section=key', async () => {
    useAuthStore.setState({ user: adminUser });
    const user = userEvent.setup();
    renderSettings('/settings?tab=ai&section=key');
    expect(screen.getByTestId('panel-aikey')).toBeInTheDocument();
    expect(screen.queryByTestId('panel-ai-instance')).not.toBeInTheDocument();

    // The section sidebar lists the admin-only Instance AI section.
    await user.click(screen.getByRole('link', { name: 'Instance AI' }));
    expect(screen.getByTestId('panel-ai-instance')).toBeInTheDocument();
    expect(screen.getByTestId('location')).toHaveTextContent('/settings?tab=ai&section=instance');
  });

  it('legacy ?tab=system lands on admin/system for admins', () => {
    useAuthStore.setState({ user: adminUser });
    renderSettings('/settings?tab=system');
    expect(screen.getByTestId('panel-system')).toBeInTheDocument();
    expect(screen.getByTestId('location')).toHaveTextContent(
      '/settings?tab=admin&section=system'
    );
  });

  it('legacy ?tab=system falls back to account/profile for non-admins', () => {
    renderSettings('/settings?tab=system');
    expect(screen.getByTestId('panel-account')).toHaveTextContent('profile');
    expect(screen.queryByTestId('panel-system')).not.toBeInTheDocument();
    expect(screen.getByTestId('location')).toHaveTextContent(
      '/settings?tab=account&section=profile'
    );
  });

  it('legacy ?tab=tokens lands on Integrations → API tokens', () => {
    renderSettings('/settings?tab=tokens');
    expect(screen.getByTestId('panel-tokens')).toBeInTheDocument();
    expect(screen.getByTestId('location')).toHaveTextContent(
      '/settings?tab=integrations&section=tokens'
    );
  });

  it('legacy ?tab=data#backup lands on Backup & restore', () => {
    useAuthStore.setState({ user: adminUser });
    renderSettings('/settings?tab=data#backup');
    expect(screen.getByTestId('panel-backup')).toBeInTheDocument();
    expect(screen.queryByTestId('panel-data')).not.toBeInTheDocument();
  });

  it('legacy ?tab=billing renders the billing panel but stays out of the nav', () => {
    renderSettings('/settings?tab=billing');
    expect(screen.getByTestId('panel-billing')).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Billing & credits' })).not.toBeInTheDocument();
  });

  it('section sidebar clicks update the URL and the panel', async () => {
    const user = userEvent.setup();
    renderSettings('/settings?tab=preferences&section=dietary');
    expect(screen.getByTestId('panel-preferences')).toHaveTextContent('dietary');

    await user.click(screen.getByRole('link', { name: 'Cooking' }));
    expect(screen.getByTestId('panel-preferences')).toHaveTextContent('cooking');
    expect(screen.getByTestId('location')).toHaveTextContent(
      '/settings?tab=preferences&section=cooking'
    );
  });

  it('group tab clicks switch the group and land on its first section', async () => {
    const user = userEvent.setup();
    renderSettings('/settings?tab=preferences&section=dietary');
    expect(screen.getByTestId('panel-preferences')).toHaveTextContent('dietary');

    await user.click(screen.getByRole('link', { name: 'Account' }));
    expect(screen.getByTestId('panel-account')).toHaveTextContent('profile');
    expect(screen.getByTestId('location')).toHaveTextContent('/settings?tab=account&section=profile');
  });

  it('the mobile select navigates within the active group', async () => {
    const user = userEvent.setup();
    renderSettings('/settings?tab=integrations&section=tokens');
    await user.selectOptions(screen.getByLabelText('Settings section'), 'webhooks');
    expect(screen.getByTestId('panel-webhooks')).toBeInTheDocument();
    expect(screen.getByTestId('location')).toHaveTextContent(
      '/settings?tab=integrations&section=webhooks'
    );
  });
});