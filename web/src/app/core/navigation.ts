import { Role } from './session';
import { START_URL, TabKind } from './workspace';

/** The icon of each kind of view, in tabs, the side rail, the palette and the start page. */
export const KIND_ICONS: Record<TabKind, string> = {
  start: 'lucideHouse',
  explore: 'lucideWaypoints',
  paths: 'lucideRoute',
  entity: 'lucideFocus',
  assistant: 'lucideSparkles',
  insights: 'lucideChartColumn',
  hypotheses: 'lucideFlaskConical',
  atlas: 'lucidePersonStanding',
  cypher: 'lucideTerminal',
  learn: 'lucideLightbulb',
  curation: 'lucideCircleCheck',
  people: 'lucideUsers',
};

/** Destinations of the side rail and the command palette. */
export interface NavItem {
  kind: TabKind;
  icon: string;
  /** Translation key of the name. */
  title: string;
  url: string;
  /** Shown only to administrators; the API refuses the others anyway. */
  adminOnly?: boolean;
}

export const NAV_ITEMS: NavItem[] = [
  { kind: 'start', icon: KIND_ICONS.start, title: 'nav.start', url: START_URL },
  { kind: 'explore', icon: KIND_ICONS.explore, title: 'nav.explore', url: START_URL },
  { kind: 'paths', icon: KIND_ICONS.paths, title: 'nav.paths', url: '/paths' },
  { kind: 'insights', icon: KIND_ICONS.insights, title: 'nav.insights', url: '/insights' },
  { kind: 'atlas', icon: KIND_ICONS.atlas, title: 'nav.atlas', url: '/atlas' },
  {
    kind: 'hypotheses',
    icon: KIND_ICONS.hypotheses,
    title: 'nav.hypotheses',
    url: '/hypotheses',
  },
  { kind: 'assistant', icon: KIND_ICONS.assistant, title: 'nav.assistant', url: '/assistant' },
  { kind: 'cypher', icon: KIND_ICONS.cypher, title: 'nav.cypher', url: '/cypher' },
  { kind: 'learn', icon: KIND_ICONS.learn, title: 'nav.learn', url: '/learn' },
  { kind: 'curation', icon: KIND_ICONS.curation, title: 'nav.curation', url: '/curation' },
  { kind: 'people', icon: KIND_ICONS.people, title: 'nav.people', url: '/people', adminOnly: true },
];

/** The destinations open to someone with this role. */
export function navFor(role: Role | null): NavItem[] {
  return NAV_ITEMS.filter((item) => !item.adminOnly || role === 'admin');
}
