import { BreakpointObserver } from '@angular/cdk/layout';
import { Component, computed, inject, signal } from '@angular/core';
import { rxResource, toSignal } from '@angular/core/rxjs-interop';
import { MatButtonModule } from '@angular/material/button';
import { MatDialog } from '@angular/material/dialog';
import { MatDividerModule } from '@angular/material/divider';
import { MatIconModule } from '@angular/material/icon';
import { MatListModule } from '@angular/material/list';
import { MatMenuModule } from '@angular/material/menu';
import { MatSidenavModule } from '@angular/material/sidenav';
import { MatToolbarModule } from '@angular/material/toolbar';
import { MatTooltipModule } from '@angular/material/tooltip';
import { RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';
import Keycloak from 'keycloak-js';
import { map } from 'rxjs';

import { GraphApi } from './core/graph-api';
import { NAV_ITEMS } from './core/navigation';
import { Theme } from './core/theme';
import { CommandPalette } from './features/command-palette/command-palette';

const COLLAPSED_KEY = 'biograph.nav.collapsed';

@Component({
  selector: 'app-root',
  imports: [
    MatButtonModule,
    MatDividerModule,
    MatIconModule,
    MatListModule,
    MatMenuModule,
    MatSidenavModule,
    MatToolbarModule,
    MatTooltipModule,
    RouterLink,
    RouterLinkActive,
    RouterOutlet,
  ],
  templateUrl: './app.html',
  styleUrl: './app.scss',
  host: { '(document:keydown)': 'onKeydown($event)' },
})
export class App {
  private readonly keycloak = inject(Keycloak);
  private readonly api = inject(GraphApi);
  private readonly dialog = inject(MatDialog);
  protected readonly theme = inject(Theme);

  protected readonly nav = NAV_ITEMS;

  /** Identity as the API sees it: the roles shown are the ones it enforces. */
  protected readonly user = rxResource({ stream: () => this.api.me() });

  /** On narrow screens the navigation is a drawer over the page instead of a rail beside it. */
  protected readonly narrow = toSignal(
    inject(BreakpointObserver)
      .observe('(max-width: 959px)')
      .pipe(map((state) => state.matches)),
    { initialValue: false },
  );
  protected readonly drawerOpen = signal(false);
  protected readonly collapsed = signal(localStorage.getItem(COLLAPSED_KEY) === 'true');
  protected readonly iconsOnly = computed(() => this.collapsed() && !this.narrow());

  protected toggleNav(): void {
    if (this.narrow()) {
      this.drawerOpen.update((open) => !open);
    } else {
      this.collapsed.update((collapsed) => !collapsed);
      localStorage.setItem(COLLAPSED_KEY, String(this.collapsed()));
    }
  }

  protected onNavigate(): void {
    if (this.narrow()) {
      this.drawerOpen.set(false);
    }
  }

  protected onKeydown(event: KeyboardEvent): void {
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') {
      event.preventDefault();
      this.openPalette();
    }
  }

  protected openPalette(): void {
    if (this.dialog.openDialogs.length) {
      return;
    }
    this.dialog.open(CommandPalette, {
      width: '640px',
      maxWidth: 'calc(100vw - 32px)',
      position: { top: '12vh' },
      ariaLabel: 'Command palette',
      // The palette focuses its own input on render.
      autoFocus: false,
    });
  }

  protected signOut(): void {
    void this.keycloak.logout({ redirectUri: window.location.origin });
  }
}
