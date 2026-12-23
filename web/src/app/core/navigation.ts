/** Top-level pages, shared by the side navigation and the command palette. */
export interface NavItem {
  path: string;
  icon: string;
  title: string;
  /** Active only on this exact URL, not on the pages below it. */
  exact?: boolean;
}

export const NAV_ITEMS: NavItem[] = [
  { path: '/', icon: 'space_dashboard', title: 'Overview', exact: true },
  { path: '/explore', icon: 'hub', title: 'Graph explorer' },
  { path: '/paths', icon: 'route', title: 'Path finder' },
];
