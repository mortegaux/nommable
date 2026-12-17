import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, useLocation } from 'react-router-dom';
import {
  SettingsGroupTabs,
  SettingsSectionNav,
  SettingsSectionSelect,
} from './SettingsNav';

const groups = [
  {
    id: 'account',
    label: 'Account',
    sections: [
      { id: 'profile', label: 'Profile' },
      { id: 'security', label: 'Security' },
    ],
  },
  {
    id: 'preferences',
    label: 'Preferences',
    sections: [
      { id: 'dietary', label: 'Dietary & allergies' },
      { id: 'cooking', label: 'Cooking' },
    ],
  },
];

const preferencesGroup = groups[1];

function LocationProbe() {
  const location = useLocation();
  return <div data-testid="location">{`${location.pathname}${location.search}`}</div>;
}

describe('SettingsGroupTabs', () => {
  it('renders a link per group pointing at the group without a section', () => {
    render(
      <MemoryRouter>
        <SettingsGroupTabs groups={groups} activeGroup="account" />
      </MemoryRouter>
    );
    expect(screen.getByRole('link', { name: 'Account' })).toHaveAttribute(
      'href',
      '/settings?tab=account'
    );
    expect(screen.getByRole('link', { name: 'Preferences' })).toHaveAttribute(
      'href',
      '/settings?tab=preferences'
    );
  });

  it('marks only the active group with aria-current="page"', () => {
    render(
      <MemoryRouter>
        <SettingsGroupTabs groups={groups} activeGroup="preferences" />
      </MemoryRouter>
    );
    expect(screen.getByRole('link', { name: 'Preferences' })).toHaveAttribute(
      'aria-current',
      'page'
    );
    expect(screen.getByRole('link', { name: 'Account' })).not.toHaveAttribute('aria-current');
  });

  it('scrolls the window back to the top on group click', async () => {
    const scrollTo = vi.fn();
    vi.stubGlobal('scrollTo', scrollTo);
    const user = userEvent.setup();
    render(
      <MemoryRouter>
        <SettingsGroupTabs groups={groups} activeGroup="account" />
      </MemoryRouter>
    );
    await user.click(screen.getByRole('link', { name: 'Preferences' }));
    expect(scrollTo).toHaveBeenCalledWith({ top: 0, behavior: 'instant' });
    vi.unstubAllGlobals();
  });

  it('wraps instead of scrolling sideways on narrow viewports', () => {
    const { container } = render(
      <MemoryRouter>
        <SettingsGroupTabs groups={groups} activeGroup="account" />
      </MemoryRouter>
    );
    // No overflow-x-auto anywhere (that would render a scrollbar on Windows);
    // the row wraps and each link truncates at a hard width cap instead.
    expect(container.querySelector('[class*="overflow-x"]')).toBeNull();
    expect(container.querySelector('[class*="flex-wrap"]')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Account' })).toHaveClass(
      'whitespace-nowrap',
      'truncate'
    );
  });
});

describe('SettingsSectionNav', () => {
  it('renders a link per section of the group with its group/section URL', () => {
    render(
      <MemoryRouter>
        <SettingsSectionNav group={preferencesGroup} activeSection="cooking" />
      </MemoryRouter>
    );
    expect(screen.getByRole('link', { name: 'Dietary & allergies' })).toHaveAttribute(
      'href',
      '/settings?tab=preferences&section=dietary'
    );
    expect(screen.getByRole('link', { name: 'Cooking' })).toHaveAttribute(
      'href',
      '/settings?tab=preferences&section=cooking'
    );
  });

  it('marks only the active section with aria-current="page"', () => {
    render(
      <MemoryRouter>
        <SettingsSectionNav group={preferencesGroup} activeSection="cooking" />
      </MemoryRouter>
    );
    expect(screen.getByRole('link', { name: 'Cooking' })).toHaveAttribute(
      'aria-current',
      'page'
    );
    expect(screen.getByRole('link', { name: 'Dietary & allergies' })).not.toHaveAttribute(
      'aria-current'
    );
  });

  it('exposes the nav with its aria-label', () => {
    render(
      <MemoryRouter>
        <SettingsSectionNav group={preferencesGroup} activeSection="cooking" />
      </MemoryRouter>
    );
    expect(
      screen.getByRole('navigation', { name: 'Settings sections' })
    ).toBeInTheDocument();
  });

  it('scrolls the window back to the top on section click', async () => {
    const scrollTo = vi.fn();
    vi.stubGlobal('scrollTo', scrollTo);
    const user = userEvent.setup();
    render(
      <MemoryRouter>
        <SettingsSectionNav group={preferencesGroup} activeSection="cooking" />
      </MemoryRouter>
    );
    await user.click(screen.getByRole('link', { name: 'Dietary & allergies' }));
    expect(scrollTo).toHaveBeenCalledWith({ top: 0, behavior: 'instant' });
    vi.unstubAllGlobals();
  });
});

describe('SettingsSectionSelect', () => {
  it('renders a flat option per section (the group bar handles groups)', () => {
    render(
      <MemoryRouter>
        <SettingsSectionSelect group={preferencesGroup} activeSection="cooking" />
      </MemoryRouter>
    );
    expect(screen.queryByRole('group')).not.toBeInTheDocument();
    expect(screen.getAllByRole('option')).toHaveLength(2);
    expect(screen.getByLabelText('Settings section')).toHaveValue('cooking');
  });

  it('selecting an option navigates within the active group', async () => {
    const user = userEvent.setup();
    render(
      <MemoryRouter initialEntries={['/settings?tab=preferences&section=dietary']}>
        <LocationProbe />
        <SettingsSectionSelect group={preferencesGroup} activeSection="dietary" />
      </MemoryRouter>
    );
    await user.selectOptions(screen.getByLabelText('Settings section'), 'cooking');
    expect(screen.getByTestId('location')).toHaveTextContent(
      '/settings?tab=preferences&section=cooking'
    );
  });

  it('scrolls the window back to the top when a section is picked', async () => {
    const scrollTo = vi.fn();
    vi.stubGlobal('scrollTo', scrollTo);
    const user = userEvent.setup();
    render(
      <MemoryRouter initialEntries={['/settings?tab=preferences&section=dietary']}>
        <SettingsSectionSelect group={preferencesGroup} activeSection="dietary" />
      </MemoryRouter>
    );
    await user.selectOptions(screen.getByLabelText('Settings section'), 'cooking');
    expect(scrollTo).toHaveBeenCalledWith({ top: 0, behavior: 'instant' });
    vi.unstubAllGlobals();
  });

  it('only renders below lg (mobile)', () => {
    const { container } = render(
      <MemoryRouter>
        <SettingsSectionSelect group={preferencesGroup} activeSection="cooking" />
      </MemoryRouter>
    );
    expect(container.firstElementChild).toHaveClass('lg:hidden');
  });
});