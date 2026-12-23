import { Component, effect } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';

import { provideTestSession } from '../../testing';
import { Session } from './session';
import { Workspace, WorkspaceTab } from './workspace';

@Component({ template: '' })
class Blank {}

const ROUTES = [
  { path: 'start', component: Blank },
  { path: 'explore/:label/:id', component: Blank },
  { path: 'paths', component: Blank },
];

describe('Workspace', () => {
  async function setUp(saved: Record<string, unknown> = {}) {
    TestBed.configureTestingModule({
      providers: [provideRouter(ROUTES), provideTestSession(saved)],
    });
    // Created before the first navigation, as in the application.
    const workspace = TestBed.inject(Workspace);
    const router = TestBed.inject(Router);
    // Lets a navigation started without awaiting it run to its end.
    const settle = () => new Promise((resolve) => setTimeout(resolve, 10));
    const urls = () => workspace.tabs().map((tab) => tab.url);
    return { workspace, router, settle, urls };
  }

  it('opens the first page in a tab and follows navigation inside it', async () => {
    const { workspace, router, urls } = await setUp();
    await router.navigateByUrl('/start');
    expect(urls()).toEqual(['/start']);

    await router.navigateByUrl('/explore/Gene/672');
    expect(urls()).toEqual(['/explore/Gene/672']);
    expect(workspace.active()?.kind).toBe('explore');
  });

  it('moves the active tab to a URL that only changes the query', async () => {
    const { workspace, router, urls } = await setUp();
    await router.navigateByUrl('/paths');
    const tab = workspace.activeId();

    await router.navigate([], { queryParams: { from: 'Gene:672' } });
    expect(urls()).toEqual(['/paths?from=Gene:672']);
    expect(workspace.activeId()).toBe(tab);
  });

  it('opens a new tab on request and returns to an open URL instead of duplicating it', async () => {
    const { workspace, router, settle, urls } = await setUp();
    await router.navigateByUrl('/explore/Gene/672');
    const first = workspace.activeId();

    workspace.open('/paths?from=Gene:672', { newTab: true });
    await settle();
    expect(urls()).toEqual(['/explore/Gene/672', '/paths?from=Gene:672']);
    expect(workspace.activeId()).not.toBe(first);

    workspace.open('/explore/Gene/672');
    await settle();
    expect(urls()).toHaveLength(2);
    expect(workspace.activeId()).toBe(first);
  });

  it('activates the neighbour of a closed tab, and the start page after the last one', async () => {
    const { workspace, router, settle, urls } = await setUp();
    await router.navigateByUrl('/explore/Gene/672');
    workspace.open('/paths', { newTab: true });
    await settle();

    workspace.close(workspace.activeId()!);
    await settle();
    expect(urls()).toEqual(['/explore/Gene/672']);
    expect(router.url).toBe('/explore/Gene/672');

    workspace.close(workspace.activeId()!);
    await settle();
    expect(urls()).toEqual(['/start']);
  });

  it("restores the person's tabs and leads the root URL to the active one", async () => {
    const tabs: WorkspaceTab[] = [
      { id: 'a', kind: 'start', url: '/start', title: '' },
      { id: 'b', kind: 'explore', url: '/explore/Gene/672', title: 'BRCA1', label: 'Gene' },
    ];
    const { workspace } = await setUp({ workspace: { tabs, activeId: 'b', recent: [] } });
    expect(workspace.tabs()).toEqual(tabs);
    expect(workspace.restoreUrl()).toBe('/explore/Gene/672');
  });

  it('names a tab and lists it first among recent items, once', async () => {
    const { workspace, router, settle } = await setUp();
    await router.navigateByUrl('/explore/Gene/672');
    const id = workspace.activeId();
    workspace.describe(id, { title: 'BRCA1', label: 'Gene' });
    workspace.open('/paths', { newTab: true });
    await settle();
    workspace.describe(workspace.activeId(), { title: 'BRCA1 → breast cancer' });
    workspace.describe(id, { title: 'BRCA1', label: 'Gene' });

    expect(workspace.tabs()[0].title).toBe('BRCA1');
    expect(workspace.recent().map((item) => item.title)).toEqual([
      'BRCA1',
      'BRCA1 → breast cancer',
    ]);
    TestBed.tick();
    expect(TestBed.inject(Session).read<{ recent: unknown[] }>('workspace')?.recent).toHaveLength(
      2,
    );
  });

  it('can be described from an effect without running the effect again', async () => {
    const { workspace, router } = await setUp();
    await router.navigateByUrl('/explore/Gene/672');
    const id = workspace.activeId();
    let runs = 0;
    TestBed.runInInjectionContext(() =>
      effect(() => {
        runs++;
        // Bounded, so that a regression fails the test instead of hanging the run.
        if (runs < 5) {
          workspace.describe(id, { title: 'BRCA1', label: 'Gene' });
        }
      }),
    );
    TestBed.tick();
    TestBed.tick();
    expect(runs).toBe(1);
    expect(workspace.active()?.title).toBe('BRCA1');
  });
});
