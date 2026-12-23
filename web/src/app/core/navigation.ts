import { START_URL, TabKind } from './workspace';

/** The icon of each kind of view, in tabs, the side rail, the palette and the start page. */
export const KIND_ICONS: Record<TabKind, string> = {
  start: 'lucideHouse',
  explore: 'lucideWaypoints',
  paths: 'lucideRoute',
  entity: 'lucideFocus',
  assistant: 'lucideSparkles',
  insights: 'lucideChartColumn',
  atlas: 'lucidePersonStanding',
};

/** Destinations of the side rail and the command palette. */
export interface NavItem {
  kind: TabKind;
  icon: string;
  /** Translation key of the name. */
  title: string;
  url: string;
}

export const NAV_ITEMS: NavItem[] = [
  { kind: 'start', icon: KIND_ICONS.start, title: 'nav.start', url: START_URL },
  { kind: 'explore', icon: KIND_ICONS.explore, title: 'nav.explore', url: START_URL },
  { kind: 'paths', icon: KIND_ICONS.paths, title: 'nav.paths', url: '/paths' },
  { kind: 'insights', icon: KIND_ICONS.insights, title: 'nav.insights', url: '/insights' },
  { kind: 'atlas', icon: KIND_ICONS.atlas, title: 'nav.atlas', url: '/atlas' },
  { kind: 'assistant', icon: KIND_ICONS.assistant, title: 'nav.assistant', url: '/assistant' },
];
