import { Routes } from '@angular/router';

export const routes: Routes = [
  {
    path: '',
    title: 'Overview - BioGraph Studio',
    loadComponent: () => import('./features/home/home-page').then((m) => m.HomePage),
  },
  {
    path: 'entities/:label/:id',
    title: 'Entity - BioGraph Studio',
    loadComponent: () => import('./features/entity/entity-page').then((m) => m.EntityPage),
  },
  {
    path: 'explore',
    title: 'Explorer - BioGraph Studio',
    loadComponent: () => import('./features/explorer/explorer-start').then((m) => m.ExplorerStart),
  },
  {
    path: 'explore/:label/:id',
    title: 'Explorer - BioGraph Studio',
    loadComponent: () => import('./features/explorer/explorer-page').then((m) => m.ExplorerPage),
  },
  {
    path: 'paths',
    title: 'Path finder - BioGraph Studio',
    loadComponent: () => import('./features/paths/paths-page').then((m) => m.PathsPage),
  },
  { path: '**', redirectTo: '' },
];
