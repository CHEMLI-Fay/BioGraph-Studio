import { Component, inject } from '@angular/core';
import { rxResource } from '@angular/core/rxjs-interop';
import { MatButtonModule } from '@angular/material/button';
import { MatDividerModule } from '@angular/material/divider';
import { MatIconModule } from '@angular/material/icon';
import { MatMenuModule } from '@angular/material/menu';
import { MatToolbarModule } from '@angular/material/toolbar';
import { RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';
import Keycloak from 'keycloak-js';

import { GraphApi } from './core/graph-api';
import { SearchBox } from './features/search/search-box';

@Component({
  selector: 'app-root',
  imports: [
    MatButtonModule,
    MatDividerModule,
    MatIconModule,
    MatMenuModule,
    MatToolbarModule,
    RouterLink,
    RouterLinkActive,
    RouterOutlet,
    SearchBox,
  ],
  templateUrl: './app.html',
  styleUrl: './app.scss',
})
export class App {
  private readonly keycloak = inject(Keycloak);
  private readonly api = inject(GraphApi);

  /** Identity as the API sees it: the roles shown are the ones it enforces. */
  protected readonly user = rxResource({ stream: () => this.api.me() });

  protected signOut(): void {
    void this.keycloak.logout({ redirectUri: window.location.origin });
  }
}
