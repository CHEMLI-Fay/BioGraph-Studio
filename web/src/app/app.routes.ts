import { inject } from '@angular/core';
import { Routes } from '@angular/router';

import { Workspace } from './core/workspace';

// The browser tab title follows the active workspace tab (see App), not the route.
export const routes: Routes = [
  // Signing in again brings back the tab that was active last time.
  { path: '', pathMatch: 'full', redirectTo: () => inject(Workspace).restoreUrl() },
  {
    path: 'start',
    loadComponent: () => import('./features/start/start-page').then((m) => m.StartPage),
  },
  { path: 'explore', redirectTo: 'start' },
  {
    path: 'explore/:label/:id',
    loadComponent: () => import('./features/explorer/explorer-page').then((m) => m.ExplorerPage),
  },
  {
    path: 'paths',
    loadComponent: () => import('./features/paths/paths-page').then((m) => m.PathsPage),
  },
  // Each visit starts a conversation of its own, kept in the URL like any other view.
  { path: 'assistant', pathMatch: 'full', redirectTo: () => `/assistant/${crypto.randomUUID()}` },
  {
    path: 'assistant/:conversation',
    loadComponent: () => import('./features/assistant/assistant-page').then((m) => m.AssistantPage),
  },
  {
    path: 'insights',
    loadComponent: () => import('./features/insights/insights-page').then((m) => m.InsightsPage),
  },
  {
    path: 'atlas',
    loadComponent: () => import('./features/atlas/atlas-page').then((m) => m.AtlasPage),
  },
  {
    path: 'hypotheses',
    loadComponent: () =>
      import('./features/hypotheses/hypotheses-page').then((m) => m.HypothesesPage),
  },
  {
    path: 'curation',
    loadComponent: () => import('./features/curation/curation-page').then((m) => m.CurationPage),
  },
  {
    path: 'learn',
    loadComponent: () => import('./features/learn/learn-page').then((m) => m.LearnPage),
  },
  {
    path: 'cypher',
    loadComponent: () => import('./features/cypher/cypher-page').then((m) => m.CypherPage),
  },
  {
    path: 'people',
    loadComponent: () => import('./features/people/people-page').then((m) => m.PeoplePage),
  },
  {
    path: 'entities/:label/:id',
    loadComponent: () => import('./features/entity/entity-page').then((m) => m.EntityPage),
  },
  { path: '**', redirectTo: 'start' },
];
