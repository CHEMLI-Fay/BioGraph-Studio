import { Component, inject, output } from '@angular/core';
import { MatDividerModule } from '@angular/material/divider';
import { MatMenuModule } from '@angular/material/menu';
import { TranslocoDirective } from '@jsverse/transloco';
import { NgIcon } from '@ng-icons/core';

import { LANGUAGES, Preferences, ThemeChoice } from '../core/preferences';
import { Session } from '../core/session';
import { Workspace } from '../core/workspace';

const THEMES: { value: ThemeChoice; icon: string }[] = [
  { value: 'light', icon: 'lucideSun' },
  { value: 'dark', icon: 'lucideMoon' },
  { value: 'system', icon: 'lucideMonitor' },
];

/** The signed-in person's menu: who they are, a quick theme switch and account actions. */
@Component({
  selector: 'app-account-menu',
  imports: [MatDividerModule, MatMenuModule, NgIcon, TranslocoDirective],
  template: `
    <ng-container *transloco="let t">
      <button
        class="avatar-btn"
        type="button"
        [matMenuTriggerFor]="menu"
        [attr.aria-label]="t('account.open', { name: profile.name })"
      >
        <span class="initials">{{ profile.initials }}</span>
      </button>

      <mat-menu #menu="matMenu" xPosition="before" class="app-menu account-panel">
        <div class="who">
          <span class="initials large">{{ profile.initials }}</span>
          <div class="who-text">
            <strong>{{ profile.name }}</strong>
            <span class="faint">{{ profile.email ?? profile.username }}</span>
          </div>
          @if (session.role(); as role) {
            <span class="chip role"
              ><ng-icon name="lucideShieldCheck" size="12" />{{ t('roles.' + role) }}</span
            >
          }
        </div>

        <div
          class="theme-row"
          (click)="$event.stopPropagation()"
          (keydown)="$event.stopPropagation()"
        >
          <span>{{ t('account.theme') }}</span>
          <div class="segmented" role="radiogroup" [attr.aria-label]="t('account.theme')">
            @for (choice of themes; track choice.value) {
              <button
                type="button"
                role="radio"
                [attr.aria-checked]="preferences.theme() === choice.value"
                [attr.aria-label]="t('settings.theme.' + choice.value)"
                (click)="preferences.set('theme', choice.value)"
              >
                <ng-icon [name]="choice.icon" size="14" />
              </button>
            }
          </div>
        </div>

        <div
          class="theme-row"
          (click)="$event.stopPropagation()"
          (keydown)="$event.stopPropagation()"
        >
          <span>{{ t('account.language') }}</span>
          <div class="segmented" role="radiogroup" [attr.aria-label]="t('account.language')">
            @for (language of languages; track language) {
              <button
                type="button"
                role="radio"
                [attr.lang]="language"
                [attr.aria-checked]="preferences.language() === language"
                [attr.aria-label]="t('languages.' + language)"
                (click)="preferences.set('language', language)"
              >
                {{ language.toUpperCase() }}
              </button>
            }
          </div>
        </div>

        <mat-divider />
        @if (session.role() === 'admin') {
          <!-- Administering accounts belongs to the account, not to a space of the rail. -->
          <button mat-menu-item type="button" (click)="openPeople()">
            <span class="menu-row"><ng-icon name="lucideUsers" />{{ t('nav.people') }}</span>
          </button>
        }
        <button mat-menu-item type="button" (click)="settings.emit()">
          <span class="menu-row"
            ><ng-icon name="lucideSettings" />{{ t('account.settings') }}<kbd>Ctrl ,</kbd></span
          >
        </button>
        <button mat-menu-item type="button" (click)="shortcuts.emit()">
          <span class="menu-row"
            ><ng-icon name="lucideKeyboard" />{{ t('account.shortcuts') }}<kbd>?</kbd></span
          >
        </button>
        <a mat-menu-item [href]="session.accountUrl" target="_blank" rel="noopener">
          <span class="menu-row">
            <ng-icon name="lucideUser" />{{ t('account.manage')
            }}<ng-icon name="lucideExternalLink" size="13" class="trail" />
          </span>
        </a>
        <mat-divider />
        <button mat-menu-item type="button" (click)="session.signOut()">
          <span class="menu-row"><ng-icon name="lucideLogOut" />{{ t('account.signOut') }}</span>
        </button>
      </mat-menu>
    </ng-container>
  `,
  styles: `
    .avatar-btn {
      display: grid;
      place-items: center;
      width: 32px;
      height: 32px;
      padding: 0;
      border: 0;
      border-radius: 50%;
      background: transparent;
      cursor: pointer;

      &:focus-visible {
        outline: 2px solid var(--accent);
        outline-offset: 2px;
      }

      &:hover .initials {
        box-shadow: 0 0 0 3px var(--accent-soft);
      }
    }

    .initials {
      display: grid;
      place-items: center;
      width: 30px;
      height: 30px;
      border-radius: 50%;
      background: var(--brand-gradient);
      color: #ffffff;
      font-size: var(--text-sm);
      font-weight: 650;
      letter-spacing: 0.02em;
      transition: box-shadow var(--duration-fast) ease;

      &.large {
        width: 40px;
        height: 40px;
        font-size: var(--text-lg);
      }
    }

    .who {
      display: grid;
      grid-template-columns: auto minmax(0, 1fr);
      align-items: center;
      gap: 4px 12px;
      padding: 10px 10px 12px;
    }

    .who-text {
      display: grid;
      min-width: 0;
      font-size: var(--text-base);

      strong {
        font-size: var(--text-md);
        font-weight: 600;
      }

      span {
        overflow: hidden;
        white-space: nowrap;
        text-overflow: ellipsis;
      }
    }

    .role {
      grid-column: 2;
      justify-self: start;
    }

    .theme-row {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
      padding: 4px 10px 10px;
      font-size: var(--text-base);
    }

    .trail {
      margin-left: auto;
    }
  `,
})
export class AccountMenu {
  protected readonly session = inject(Session);
  protected readonly preferences = inject(Preferences);
  protected readonly profile = this.session.profile;
  protected readonly themes = THEMES;
  protected readonly languages = LANGUAGES;
  private readonly workspace = inject(Workspace);

  readonly settings = output();
  readonly shortcuts = output();

  protected openPeople(): void {
    this.workspace.focusKind('people', '/people');
  }
}
