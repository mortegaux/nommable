import { useEffect } from 'react';
import { useLocation, useSearchParams } from 'react-router-dom';
import { useAuthStore } from '@/store/auth.store';
import {
  SettingsGroupTabs,
  SettingsSectionNav,
  SettingsSectionSelect,
  type SettingsNavGroup,
} from './SettingsNav';
import { AccountSettings } from './AccountSettings';
import { UserManagement } from './UserManagement';
import { EmailSettings } from './EmailSettings';
import { DataManagement } from './DataManagement';
import { BackupRestoreSection } from './BackupRestoreSection';
import { SystemStatusPage } from './SystemStatus';
import BrandingSettingsPage from './BrandingSettingsPage';
import PreferencesPage, { type PreferencesSection } from '@/features/preferences/PreferencesPage';
import AISettingsPage from '@/features/ai/AISettingsPage';
import UserAIKeySettings from './UserAIKeySettings';
import { BillingSettingsSection } from '@/features/billing/BillingSettingsSection';
import { ApiTokensSection } from './ApiTokensSection';
import { WebhooksSection } from './WebhooksSection';

type GroupId = 'account' | 'preferences' | 'ai' | 'integrations' | 'admin';

interface SectionDef {
  id: string;
  label: string;
  /** Only rendered for admins; non-admins resolve away from it. */
  adminOnly?: boolean;
  /** Resolvable via deep link but never shown in the nav (BYOK-first billing). */
  hidden?: boolean;
}

interface GroupDef {
  id: GroupId;
  label: string;
  adminOnly?: boolean;
  sections: SectionDef[];
}

const GROUPS: GroupDef[] = [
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
      { id: 'ingredients', label: 'Ingredients' },
      { id: 'cooking', label: 'Cooking' },
      { id: 'app', label: 'App' },
    ],
  },
  {
    id: 'ai',
    label: 'AI',
    sections: [
      { id: 'key', label: 'My AI key' },
      { id: 'instance', label: 'Instance AI', adminOnly: true },
      // BYOK-first: hidden from the nav but resolvable via deep link
      // (e.g. OutOfCreditsModal → /settings?tab=ai&section=billing).
      { id: 'billing', label: 'Billing & credits', hidden: true },
    ],
  },
  {
    id: 'integrations',
    label: 'Integrations',
    sections: [
      { id: 'tokens', label: 'API tokens' },
      { id: 'webhooks', label: 'Webhooks' },
    ],
  },
  {
    id: 'admin',
    label: 'Administration',
    adminOnly: true,
    sections: [
      { id: 'users', label: 'Users' },
      { id: 'email', label: 'Email / SMTP' },
      { id: 'data', label: 'Data' },
      { id: 'backup', label: 'Backup & restore' },
      { id: 'system', label: 'System' },
      { id: 'branding', label: 'Branding' },
    ],
  },
];

const GROUP_IDS: string[] = GROUPS.map((g) => g.id);

/**
 * Legacy ?tab= values from the old flat tab bar → new group + section.
 * ('account', 'preferences', and 'ai' are also valid new group ids and are
 * handled by the group branch of the resolver; 'aikey' was the pre-merge
 * alias for the AI tab.)
 */
const LEGACY_TABS: Record<string, { group: GroupId; section?: string }> = {
  aikey: { group: 'ai', section: 'key' },
  billing: { group: 'ai', section: 'billing' },
  tokens: { group: 'integrations', section: 'tokens' },
  webhooks: { group: 'integrations', section: 'webhooks' },
  users: { group: 'admin', section: 'users' },
  email: { group: 'admin', section: 'email' },
  data: { group: 'admin', section: 'data' },
  system: { group: 'admin', section: 'system' },
};

const FALLBACK_GROUP = GROUPS[0];
const FALLBACK_SECTION = FALLBACK_GROUP.sections[0];

/**
 * Resolve ?tab=/&section= (plus the legacy #backup hash) to a concrete
 * group + section. Unknown values, admin-only sections requested by
 * non-admins, and legacy tabs all normalize here; the caller mirrors the
 * result back into the URL so it stays the single source of truth.
 */
function resolveNav(
  rawTab: string | null,
  rawSection: string | null,
  hash: string,
  isAdmin: boolean
): { group: GroupDef; section: SectionDef } {
  let group: GroupDef | undefined;
  let sectionId: string | null = rawSection;

  if (rawTab && GROUP_IDS.includes(rawTab)) {
    group = GROUPS.find((g) => g.id === rawTab);
  } else if (rawTab && LEGACY_TABS[rawTab]) {
    const legacy = LEGACY_TABS[rawTab];
    group = GROUPS.find((g) => g.id === legacy.group);
    // The old Data tab hosted Backup & Restore behind a #backup hash.
    if (rawTab === 'data' && hash === '#backup') {
      sectionId = 'backup';
    } else if (!sectionId) {
      sectionId = legacy.section ?? null;
    }
  }

  if (!group || (group.adminOnly && !isAdmin)) {
    return { group: FALLBACK_GROUP, section: FALLBACK_SECTION };
  }

  // Hidden sections (billing) stay resolvable; admin-only sections do not.
  const candidates = group.sections.filter((s) => !s.adminOnly || isAdmin);
  const section =
    candidates.find((s) => s.id === sectionId) ??
    candidates.find((s) => !s.hidden) ??
    candidates[0];

  return { group, section };
}

export default function SettingsPage() {
  const { user } = useAuthStore();
  const isAdmin = user?.role === 'admin';
  const [searchParams, setSearchParams] = useSearchParams();
  const location = useLocation();

  const { group, section } = resolveNav(
    searchParams.get('tab'),
    searchParams.get('section'),
    location.hash,
    isAdmin
  );

  // Keep the URL in sync with the resolved nav (legacy tabs, invalid values,
  // and admin gating all normalize here). Replace so back doesn't replay.
  useEffect(() => {
    if (searchParams.get('tab') !== group.id || searchParams.get('section') !== section.id) {
      setSearchParams({ tab: group.id, section: section.id }, { replace: true });
    }
  }, [searchParams, setSearchParams, group.id, section.id]);

  // Nav mirrors visibility: admin-only groups/sections and hidden ones
  // (billing) stay out of the nav even though the resolver can reach them.
  const navGroups: SettingsNavGroup[] = GROUPS.filter((g) => !g.adminOnly || isAdmin).map((g) => ({
    id: g.id,
    label: g.label,
    sections: g.sections
      .filter((s) => !s.hidden && (!s.adminOnly || isAdmin))
      .map((s) => ({ id: s.id, label: s.label })),
  }));
  const navGroup =
    navGroups.find((g) => g.id === group.id) ?? { id: group.id, label: group.label, sections: [] };

  const panel = (
    <>
      {group.id === 'account' && <AccountSettings section={section.id as 'profile' | 'security'} />}
      {group.id === 'preferences' && (
        <PreferencesPage section={section.id as PreferencesSection} />
      )}
      {group.id === 'ai' && section.id === 'key' && <UserAIKeySettings hideHeader />}
      {group.id === 'ai' && section.id === 'instance' && isAdmin && <AISettingsPage hideHeader />}
      {group.id === 'ai' && section.id === 'billing' && <BillingSettingsSection />}
      {group.id === 'integrations' && section.id === 'tokens' && <ApiTokensSection />}
      {group.id === 'integrations' && section.id === 'webhooks' && <WebhooksSection />}
      {group.id === 'admin' && isAdmin && section.id === 'users' && <UserManagement />}
      {group.id === 'admin' && isAdmin && section.id === 'email' && <EmailSettings />}
      {group.id === 'admin' && isAdmin && section.id === 'data' && <DataManagement />}
      {group.id === 'admin' && isAdmin && section.id === 'backup' && <BackupRestoreSection />}
      {group.id === 'admin' && isAdmin && section.id === 'system' && <SystemStatusPage />}
      {group.id === 'admin' && isAdmin && section.id === 'branding' && (
        <BrandingSettingsPage embedded />
      )}
    </>
  );

  return (
    <div className="mx-auto w-full max-w-7xl">
      <h1 className="text-3xl font-medium leading-tight text-balance mb-6">Settings</h1>

      {/* Hybrid nav: a top bar switches groups (short labels — truncation
          capped, wrapping instead of scrolling), and the active group's
          sections live in a vertical sidebar (all visible at once). Below
          lg the sidebar becomes a native section select. */}
      <SettingsGroupTabs groups={navGroups} activeGroup={group.id} />

      <div className="mt-6 lg:flex lg:items-start lg:gap-10">
        {navGroup.sections.length > 1 && (
          <aside className="hidden lg:block w-52 shrink-0">
            <SettingsSectionNav group={navGroup} activeSection={section.id} />
          </aside>
        )}
        <div className="min-w-0 flex-1">
          {navGroup.sections.length > 1 && (
            <SettingsSectionSelect group={navGroup} activeSection={section.id} />
          )}
          {panel}
        </div>
      </div>
    </div>
  );
}