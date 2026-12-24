import { Injectable, Injector, computed, effect, inject, signal, untracked } from '@angular/core';
import {
  ActivatedRouteSnapshot,
  BaseRouteReuseStrategy,
  NavigationCancel,
  NavigationEnd,
  NavigationError,
  ResolveEnd,
  Router,
} from '@angular/router';

import { Session } from './session';

export type TabKind =
  | 'start'
  | 'explore'
  | 'paths'
  | 'entity'
  | 'assistant'
  | 'insights'
  | 'hypotheses'
  | 'atlas'
  | 'cypher'
  | 'learn'
  | 'curation'
  | 'people';

export interface WorkspaceTab {
  id: string;
  kind: TabKind;
  url: string;
  /** What the tab shows, once its view knows; empty until then. */
  title: string;
  /** Label of the entity the tab is about, for its picture. */
  label?: string;
  /** Whatever the tab's view saves to come back exactly as it was left. */
  state?: unknown;
}

/** An entity, path search or view visited lately, for the start page. */
export interface RecentItem {
  url: string;
  kind: TabKind;
  title: string;
  label?: string;
  visitedAt: number;
}

interface SavedWorkspace {
  tabs?: WorkspaceTab[];
  activeId?: string | null;
  recent?: RecentItem[];
}

export const START_URL = '/start';
const MAX_TABS = 12;
const MAX_RECENT = 8;

export function kindOf(url: string): TabKind {
  const path = url.split(/[?#]/)[0];
  if (path.startsWith('/explore/')) return 'explore';
  if (path.startsWith('/paths')) return 'paths';
  if (path.startsWith('/entities/')) return 'entity';
  if (path.startsWith('/assistant')) return 'assistant';
  if (path.startsWith('/insights')) return 'insights';
  if (path.startsWith('/hypotheses')) return 'hypotheses';
  if (path.startsWith('/atlas')) return 'atlas';
  if (path.startsWith('/cypher')) return 'cypher';
  if (path.startsWith('/learn')) return 'learn';
  if (path.startsWith('/curation')) return 'curation';
  if (path.startsWith('/people')) return 'people';
  return 'start';
}

function pathOf(url: string): string {
  return url.split(/[?#]/)[0];
}

function isTab(value: unknown): value is WorkspaceTab {
  const tab = value as WorkspaceTab;
  return typeof tab?.id === 'string' && typeof tab.url === 'string' && tab.url.startsWith('/');
}

/**
 * Open tabs, like documents in a desktop application. Each tab is a URL plus the state its
 * view saved, so switching tabs or signing in again brings every view back as it was left.
 * Tabs belong to the signed-in person (saved through Session).
 *
 * The router stays the source of truth: every navigation either moves the active tab to a
 * new URL, activates the tab already showing that URL, or opens a new tab when asked to.
 */
@Injectable({ providedIn: 'root' })
export class Workspace {
  private readonly router = inject(Router);
  private readonly session = inject(Session);

  readonly tabs = signal<WorkspaceTab[]>([]);
  readonly activeId = signal<string | null>(null);
  readonly active = computed(() => this.tabs().find((tab) => tab.id === this.activeId()) ?? null);
  readonly recent = signal<RecentItem[]>([]);

  /** True during a navigation that changes tab: views are then never reused across tabs. */
  switching = false;
  private openInNewTab = false;
  private restored = false;

  constructor() {
    const saved = this.session.read<SavedWorkspace>('workspace');
    const tabs = (saved?.tabs ?? []).filter(isTab).slice(0, MAX_TABS);
    this.tabs.set(tabs);
    this.activeId.set(tabs.some((tab) => tab.id === saved?.activeId) ? saved!.activeId! : null);
    this.recent.set((saved?.recent ?? []).filter((item) => typeof item?.url === 'string'));

    this.router.events.subscribe((event) => {
      // Synchronised before the views are created, so a new view finds its own tab active.
      if (event instanceof ResolveEnd) {
        this.sync(event.urlAfterRedirects);
      } else if (
        event instanceof NavigationEnd ||
        event instanceof NavigationCancel ||
        event instanceof NavigationError
      ) {
        this.switching = false;
        this.openInNewTab = false;
        // A navigation that only changes the query keeps its view and resolves nothing, so
        // no ResolveEnd came before: the active tab takes the new URL here.
        if (event instanceof NavigationEnd) {
          this.sync(event.urlAfterRedirects);
          this.switching = false;
        }
      }
    });

    effect(() =>
      this.session.write('workspace', {
        tabs: this.tabs(),
        activeId: this.activeId(),
        recent: this.recent(),
      } satisfies SavedWorkspace),
    );
  }

  /** Where the root URL leads: the tab active last time, or the start page. */
  restoreUrl(): string {
    return this.active()?.url ?? START_URL;
  }

  /** Shows a URL: in the tab already showing it, in a new tab, or in the active tab. */
  open(url: string, options: { newTab?: boolean } = {}): void {
    // Written as the router writes it, so the URL matches the tab already showing it.
    const normalized = this.router.serializeUrl(this.router.parseUrl(url));
    const existing = this.tabs().find((tab) => tab.url === normalized);
    if (existing) {
      this.activate(existing.id);
      return;
    }
    this.openInNewTab = !!options.newTab;
    this.switching = !!options.newTab;
    void this.router.navigateByUrl(normalized);
  }

  /** The start page, in its own tab. */
  newTab(): void {
    const start = this.tabs().find((tab) => tab.kind === 'start');
    if (start) {
      this.activate(start.id);
    } else {
      this.open(START_URL, { newTab: true });
    }
  }

  activate(id: string): void {
    const tab = this.tabs().find((candidate) => candidate.id === id);
    if (!tab || id === this.activeId()) {
      return;
    }
    this.switching = true;
    this.activeId.set(id);
    void this.router.navigateByUrl(tab.url);
  }

  /** Activates the most recent tab of a kind, or opens `url` in a new tab. */
  focusKind(kind: TabKind, url: string): void {
    const tab = [...this.tabs()].reverse().find((candidate) => candidate.kind === kind);
    if (tab) {
      this.activate(tab.id);
    } else {
      this.open(url, { newTab: this.active()?.kind !== 'start' });
    }
  }

  close(id: string): void {
    const tabs = this.tabs();
    const index = tabs.findIndex((tab) => tab.id === id);
    if (index < 0) {
      return;
    }
    const remaining = tabs.filter((tab) => tab.id !== id);
    this.tabs.set(remaining);
    if (id !== this.activeId()) {
      return;
    }
    this.activeId.set(null);
    const next = remaining[Math.min(index, remaining.length - 1)];
    if (next) {
      this.activate(next.id);
    } else {
      this.open(START_URL, { newTab: true });
    }
  }

  /** Moves a tab, for reordering by drag and drop. */
  move(from: number, to: number): void {
    this.tabs.update((tabs) => {
      const reordered = [...tabs];
      const [tab] = reordered.splice(from, 1);
      reordered.splice(to, 0, tab);
      return reordered;
    });
  }

  /**
   * Called by a view once it knows what it shows, typically from an effect. The tabs are read
   * untracked: otherwise the effect would depend on the tabs it updates and run forever.
   */
  describe(id: string | null, details: { title: string; label?: string }): void {
    const tab = untracked(this.tabs).find((candidate) => candidate.id === id);
    if (!tab) {
      return;
    }
    this.patch(tab.id, details);
    if (tab.kind !== 'start') {
      const item: RecentItem = { url: tab.url, kind: tab.kind, ...details, visitedAt: Date.now() };
      this.recent.update((recent) =>
        [item, ...recent.filter((entry) => entry.url !== tab.url)].slice(0, MAX_RECENT),
      );
    }
  }

  saveState(id: string | null, state: unknown): void {
    if (id) {
      this.patch(id, { state });
    }
  }

  stateOf<T>(id: string | null): T | undefined {
    return this.tabs().find((tab) => tab.id === id)?.state as T | undefined;
  }

  private patch(id: string, changes: Partial<WorkspaceTab>): void {
    this.tabs.update((tabs) => tabs.map((tab) => (tab.id === id ? { ...tab, ...changes } : tab)));
  }

  private sync(url: string): void {
    const active = this.active();
    const firstNavigation = !this.restored;
    this.restored = true;
    if (active?.url === url && !this.openInNewTab) {
      return;
    }
    const existing = this.tabs().find((tab) => tab.url === url);
    if (existing && !this.openInNewTab) {
      this.switching = existing.id !== this.activeId();
      this.activeId.set(existing.id);
      return;
    }
    const kind = kindOf(url);
    // A link opened from outside (a bookmark, a shared URL) gets its own tab and leaves
    // the saved ones untouched.
    if (this.openInNewTab || !active || firstNavigation) {
      const tab: WorkspaceTab = { id: crypto.randomUUID(), kind, url, title: '' };
      this.tabs.update((tabs) => {
        const at = active ? tabs.indexOf(active) + 1 : tabs.length;
        const next = [...tabs.slice(0, at), tab, ...tabs.slice(at)];
        // Over the limit, the leftmost tabs give way, never the new or the active one.
        while (next.length > MAX_TABS) {
          next.splice(
            next.findIndex((candidate) => candidate !== tab && candidate !== active),
            1,
          );
        }
        return next;
      });
      this.switching = true;
      this.activeId.set(tab.id);
      return;
    }
    // Navigating inside the active tab: a different subject starts with a blank state.
    const samePage = active.kind === kind && pathOf(active.url) === pathOf(url);
    this.patch(
      active.id,
      samePage ? { url } : { url, kind, title: '', label: undefined, state: undefined },
    );
  }
}

/**
 * Never reuses a view across tabs: two explorer tabs are two explorer instances, each
 * restoring its own state. Within a tab, views are reused as usual.
 */
@Injectable({ providedIn: 'root' })
export class TabReuseStrategy extends BaseRouteReuseStrategy {
  // Resolved lazily: the workspace depends on the router, which depends on this strategy.
  private readonly injector = inject(Injector);

  override shouldReuseRoute(
    future: ActivatedRouteSnapshot,
    current: ActivatedRouteSnapshot,
  ): boolean {
    if (future.routeConfig !== current.routeConfig) {
      return false;
    }
    return !future.routeConfig || !this.injector.get(Workspace).switching;
  }
}
