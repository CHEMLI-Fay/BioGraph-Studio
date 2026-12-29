import { Role } from './session';
import { START_URL, TabKind } from './workspace';

/** The icon of each kind of view, in tabs, the side rail, the palette and the start page. */
export const KIND_ICONS: Record<TabKind, string> = {
  start: 'lucideHouse',
  explore: 'lucideWaypoints',
  paths: 'lucideRoute',
  entity: 'lucideFocus',
  insights: 'lucideChartColumn',
  hypotheses: 'lucideFlaskConical',
  atlas: 'lucidePersonStanding',
  people: 'lucideUsers',
};

export interface NavItem {
  kind: TabKind;
  icon: string;
  /** Translation key of the name. */
  title: string;
  url: string;
  /** Shown only to administrators; the API refuses the others anyway. */
  adminOnly?: boolean;
}

/**
 * The four spaces of the side rail. Everything the application does belongs to one of them:
 * a rail of nine entries asked people to choose a technique before they had a question.
 * The views they gather (an entity, a path search, the body) open from inside their space.
 */
export const RAIL_ITEMS: NavItem[] = [
  { kind: 'start', icon: KIND_ICONS.start, title: 'nav.start', url: START_URL },
  { kind: 'explore', icon: KIND_ICONS.explore, title: 'nav.explore', url: START_URL },
  { kind: 'insights', icon: KIND_ICONS.insights, title: 'nav.insights', url: '/insights' },
  {
    kind: 'hypotheses',
    icon: KIND_ICONS.hypotheses,
    title: 'nav.hypotheses',
    url: '/hypotheses',
  },
];

/**
 * The three ways the Explore space looks at the graph, offered together above it: the
 * network around an entity, the chains between two of them, and the body they sit in. They
 * are views of one subject, so they belong to one space rather than to three rail entries.
 */
export const EXPLORE_MODES: NavItem[] = [
  { kind: 'explore', icon: KIND_ICONS.explore, title: 'nav.modes.network', url: START_URL },
  { kind: 'paths', icon: KIND_ICONS.paths, title: 'nav.modes.chains', url: '/paths' },
  { kind: 'atlas', icon: KIND_ICONS.atlas, title: 'nav.modes.body', url: '/atlas' },
];

/** True for the views the Explore space gathers; an entity's record is one of them. */
export function inExploreSpace(kind: TabKind | undefined): boolean {
  return kind === 'explore' || kind === 'paths' || kind === 'atlas' || kind === 'entity';
}

/**
 * Every destination, for the command palette: the four spaces plus the views that do not
 * hold a rail entry of their own, so the keyboard still reaches them directly.
 */
export const NAV_ITEMS: NavItem[] = [
  ...RAIL_ITEMS,
  { kind: 'paths', icon: KIND_ICONS.paths, title: 'nav.paths', url: '/paths' },
  { kind: 'atlas', icon: KIND_ICONS.atlas, title: 'nav.atlas', url: '/atlas' },
  { kind: 'people', icon: KIND_ICONS.people, title: 'nav.people', url: '/people', adminOnly: true },
];

/** The destinations open to someone with this role. */
export function navFor(role: Role | null): NavItem[] {
  return NAV_ITEMS.filter((item) => !item.adminOnly || role === 'admin');
}

/** The rail entries open to someone with this role. */
export function railFor(role: Role | null): NavItem[] {
  return RAIL_ITEMS.filter((item) => !item.adminOnly || role === 'admin');
}
