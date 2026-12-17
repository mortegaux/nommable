import { Link, useNavigate } from 'react-router-dom';

/**
 * Panels can be taller than the viewport, so switching sections should not
 * leave the reader scrolled down into the new panel. Both nav components
 * scroll the window back to the top on navigation (mobile browsers honor
 * this on <select> changes too).
 */
export function scrollSettingsToTop() {
  window.scrollTo({ top: 0, behavior: 'instant' as ScrollBehavior });
}

export interface SettingsNavSection {
  id: string;
  label: string;
}

export interface SettingsNavGroup {
  id: string;
  label: string;
  sections: SettingsNavSection[];
}

/**
 * Hybrid nav, part 1 — top-level groups ("Account", "Preferences", ...).
 * A single horizontal row of underline links (house style, same visual
 * language as the RecipeForm tab bars). Links are whitespace-nowrap with a
 * hard cap on width, so the bar can never overflow into a scrollbar — it
 * simply truncates at the cap. The row is a plain flow element (no
 * `overflow-x-auto`), so on narrow screens the items wrap to a second row
 * instead of scrolling sideways.
 */
interface SettingsGroupTabsProps {
  groups: SettingsNavGroup[];
  activeGroup: string;
}

export function SettingsGroupTabs({ groups, activeGroup }: SettingsGroupTabsProps) {
  return (
    <nav aria-label="Settings groups" className="border-b border-border">
      <div className="-mb-px flex flex-wrap gap-x-6 gap-y-1">
        {groups.map((group) => {
          const active = group.id === activeGroup;
          return (
            <Link
              key={group.id}
              to={`/settings?tab=${group.id}`}
              aria-current={active ? 'page' : undefined}
              onClick={scrollSettingsToTop}
              className={`max-w-40 truncate whitespace-nowrap border-b-2 pb-3 text-sm font-medium transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-primary ${
                active
                  ? 'border-primary text-foreground'
                  : 'border-transparent text-muted-foreground hover:border-border hover:text-foreground'
              }`}
            >
              {group.label}
            </Link>
          );
        })}
      </div>
    </nav>
  );
}

/**
 * Hybrid nav, part 2 — sections within the active group. A short vertical
 * list (the group only has a handful of sections, so nothing is hidden
 * behind a second bar): every sub-section of the current group is visible
 * at once, styled like the app sidebar's links. No horizontal scrolling.
 */
interface SettingsSectionNavProps {
  group: SettingsNavGroup;
  activeSection: string;
}

export function SettingsSectionNav({ group, activeSection }: SettingsSectionNavProps) {
  return (
    <nav aria-label="Settings sections" className="space-y-1">
      {group.sections.map((section) => {
        const active = section.id === activeSection;
        return (
          <Link
            key={section.id}
            to={`/settings?tab=${group.id}&section=${section.id}`}
            aria-current={active ? 'page' : undefined}
            onClick={scrollSettingsToTop}
            className={`block rounded-lg px-3 py-2 text-sm font-medium transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-primary ${
              active
                ? 'bg-muted font-semibold text-primary'
                : 'text-muted-foreground hover:bg-muted hover:text-foreground'
            }`}
          >
            {section.label}
          </Link>
        );
      })}
    </nav>
  );
}

/**
 * Mobile (<lg) section picker: the top group bar already handles groups, so
 * this is a flat native select of the active group's sections — the OS
 * picker on touch devices, mirroring the app's other mobile nav patterns.
 */
interface SettingsSectionSelectProps {
  group: SettingsNavGroup;
  activeSection: string;
}

export function SettingsSectionSelect({ group, activeSection }: SettingsSectionSelectProps) {
  const navigate = useNavigate();

  const handleChange = (e: React.ChangeEvent<HTMLSelectElement>) => {
    navigate(`/settings?tab=${group.id}&section=${e.target.value}`);
    scrollSettingsToTop();
  };

  return (
    <div className="mb-4 lg:hidden">
      <label htmlFor="settings-section-select" className="sr-only">
        Settings section
      </label>
      <select
        id="settings-section-select"
        value={activeSection}
        onChange={handleChange}
        className="w-full rounded-lg border border-input bg-background px-4 py-2 text-foreground focus:outline-none focus:ring-2 focus:ring-primary"
      >
        {group.sections.map((section) => (
          <option key={section.id} value={section.id}>
            {section.label}
          </option>
        ))}
      </select>
    </div>
  );
}