import { DIALOG_DATA, DialogRef } from '@angular/cdk/dialog';
import { Component, inject, signal } from '@angular/core';
import { NonNullableFormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { TranslocoDirective } from '@jsverse/transloco';
import { NgIcon } from '@ng-icons/core';

import { GraphApi } from '../../core/graph-api';
import { AppRole } from '../../core/models';
import { dismiss } from '../../shared/overlay';
import { APP_ROLES, displayName, problemOf } from './people';

export interface PersonDialogData {
  /** A password just set for someone, shown at once instead of the form. */
  reveal?: { name: string; password: string };
}

/** The same rule as the API: lower case, digits, dot, dash or underscore, 3 to 32 long. */
const USERNAME = /^[a-z0-9][a-z0-9._-]{2,31}$/;

/** "Hélène Dupont" becomes "helene.dupont", the username suggested until one is typed. */
export function suggestUsername(first: string, last: string): string {
  return [first, last]
    .map((part) =>
      part
        .normalize('NFD')
        .replace(/\p{M}/gu, '')
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, ''),
    )
    .filter(Boolean)
    .join('.')
    .slice(0, 32);
}

/**
 * Adds an account, then shows its temporary password once, for the administrator to pass
 * on; Keycloak asks for a new one at the first sign-in. Also shows a password just reset.
 */
@Component({
  selector: 'app-person-dialog',
  imports: [NgIcon, ReactiveFormsModule, TranslocoDirective],
  template: `
    <div class="dialog" *transloco="let t">
      @if (reveal(); as shown) {
        <header class="head">
          <span class="head-icon done"><ng-icon name="lucideCheck" size="18" /></span>
          <h1>{{ t(data.reveal ? 'people.newPassword' : 'people.created') }}</h1>
        </header>
        <p class="muted">{{ t('people.giveIt', { name: shown.name }) }}</p>
        <div class="secret">
          <code class="mono">{{ shown.password }}</code>
          <button class="btn" type="button" (click)="copy(shown.password)">
            <ng-icon [name]="copied() ? 'lucideCheck' : 'lucideCopy'" />
            {{ t(copied() ? 'people.copied' : 'people.copy') }}
          </button>
        </div>
        <p class="faint small">{{ t('people.onlyOnce') }}</p>
        <footer class="foot">
          <button class="btn primary" type="button" (click)="close()">
            {{ t('people.done') }}
          </button>
        </footer>
      } @else {
        <header class="head">
          <span class="head-icon"><ng-icon name="lucideUserPlus" size="18" /></span>
          <h1>{{ t('people.add') }}</h1>
          <button
            class="icon-btn"
            type="button"
            [attr.aria-label]="t('people.cancel')"
            (click)="close()"
          >
            <ng-icon name="lucideX" />
          </button>
        </header>
        <form class="form" [formGroup]="form" (ngSubmit)="create()">
          <div class="pair">
            <label>
              <span>{{ t('people.fields.firstName') }}</span>
              <input
                class="field"
                formControlName="first_name"
                autocomplete="off"
                (input)="suggest()"
              />
            </label>
            <label>
              <span>{{ t('people.fields.lastName') }}</span>
              <input
                class="field"
                formControlName="last_name"
                autocomplete="off"
                (input)="suggest()"
              />
            </label>
          </div>
          <label>
            <span>{{ t('people.fields.email') }}</span>
            <input class="field" type="email" formControlName="email" autocomplete="off" />
          </label>
          <label>
            <span>{{ t('people.fields.username') }}</span>
            <input class="field mono" formControlName="username" autocomplete="off" />
            @if (form.controls.username.invalid && form.controls.username.dirty) {
              <small class="hint bad">{{ t('people.fields.usernameRule') }}</small>
            } @else {
              <small class="hint faint">{{ t('people.fields.usernameHint') }}</small>
            }
          </label>
          <fieldset>
            <legend>{{ t('people.fields.role') }}</legend>
            <div class="roles">
              @for (role of roles; track role) {
                <label class="role" [class.chosen]="form.controls.role.value === role">
                  <input type="radio" formControlName="role" [value]="role" />
                  <strong>{{ t('roles.' + role) }}</strong>
                  <span class="faint">{{ t('people.roleHints.' + role) }}</span>
                </label>
              }
            </div>
          </fieldset>
          @if (problem(); as key) {
            <p class="problem" role="alert">{{ t(key) }}</p>
          }
          <footer class="foot">
            <button class="btn ghost" type="button" (click)="close()">
              {{ t('people.cancel') }}
            </button>
            <button class="btn primary" type="submit" [disabled]="form.invalid || saving()">
              {{ t(saving() ? 'people.creating' : 'people.create') }}
            </button>
          </footer>
        </form>
      }
    </div>
  `,
  styles: `
    .dialog {
      display: grid;
      gap: 14px;
      padding: 18px 22px 20px;
    }

    .head {
      display: flex;
      align-items: center;
      gap: 12px;

      h1 {
        flex: 1;
        font-size: var(--text-lg);
        font-weight: 650;
      }
    }

    .head-icon {
      display: grid;
      place-items: center;
      width: 34px;
      height: 34px;
      border-radius: var(--radius);
      background: var(--accent-soft);
      color: var(--accent-text);

      &.done {
        background: light-dark(#dcfce7, rgb(22 101 52 / 35%));
        color: light-dark(#166534, #bbf7d0);
      }
    }

    .form {
      display: grid;
      gap: 14px;
    }

    .pair {
      display: grid;
      grid-template-columns: 1fr 1fr;
      gap: 12px;
    }

    label,
    fieldset {
      display: grid;
      gap: 6px;
      margin: 0;
      padding: 0;
      border: 0;
      font-size: var(--text-base);
      font-weight: 550;
    }

    legend {
      margin-bottom: 6px;
      padding: 0;
    }

    .hint {
      font-size: var(--text-sm);
      font-weight: 400;

      &.bad {
        color: light-dark(#b91c1c, #fca5a5);
      }
    }

    .roles {
      display: grid;
      grid-template-columns: repeat(3, 1fr);
      gap: 8px;
    }

    .role {
      position: relative;
      align-content: start;
      gap: 2px;
      padding: 10px 12px;
      border: 1px solid var(--border-strong);
      border-radius: var(--radius);
      cursor: pointer;
      transition:
        border-color var(--duration-fast) ease,
        background-color var(--duration-fast) ease;

      &.chosen {
        border-color: var(--accent);
        background: var(--accent-soft);
      }

      &:has(input:focus-visible) {
        outline: 2px solid var(--accent);
        outline-offset: 2px;
      }

      input {
        position: absolute;
        opacity: 0;
        pointer-events: none;
      }

      span {
        font-size: var(--text-sm);
        font-weight: 400;
        line-height: 1.4;
      }
    }

    .problem {
      color: light-dark(#b91c1c, #fca5a5);
      font-size: var(--text-base);
    }

    .secret {
      display: flex;
      align-items: center;
      gap: 10px;
      padding: 10px 10px 10px 14px;
      border: 1px solid var(--border-strong);
      border-radius: var(--radius);
      background: var(--surface-sunken, var(--surface));

      code {
        flex: 1;
        font-size: var(--text-lg);
        letter-spacing: 0.02em;
        user-select: all;
      }
    }

    .small {
      font-size: var(--text-sm);
    }

    .foot {
      display: flex;
      justify-content: flex-end;
      gap: 8px;
      margin-top: 4px;
    }
  `,
})
export class PersonDialog {
  private readonly api = inject(GraphApi);
  private readonly ref = inject<DialogRef<void>>(DialogRef);
  protected readonly data = inject<PersonDialogData>(DIALOG_DATA);
  protected readonly roles = APP_ROLES;

  protected readonly form = inject(NonNullableFormBuilder).group({
    first_name: ['', [Validators.required, Validators.maxLength(60)]],
    last_name: ['', [Validators.required, Validators.maxLength(60)]],
    email: ['', [Validators.required, Validators.email, Validators.maxLength(254)]],
    username: ['', [Validators.required, Validators.pattern(USERNAME)]],
    role: ['viewer' as AppRole],
  });

  protected readonly reveal = signal(this.data.reveal ?? null);
  protected readonly saving = signal(false);
  protected readonly problem = signal<string | null>(null);
  protected readonly copied = signal(false);

  protected suggest(): void {
    const { username, first_name, last_name } = this.form.controls;
    if (!username.dirty) {
      username.setValue(suggestUsername(first_name.value, last_name.value));
    }
  }

  protected create(): void {
    if (this.form.invalid || this.saving()) {
      return;
    }
    this.saving.set(true);
    this.problem.set(null);
    const value = this.form.getRawValue();
    this.api.createUser({ ...value, email: value.email.trim() }).subscribe({
      next: ({ user, temporary_password }) =>
        this.reveal.set({ name: displayName(user), password: temporary_password }),
      error: (error) => {
        this.saving.set(false);
        this.problem.set(problemOf(error));
      },
    });
  }

  protected copy(password: string): void {
    void navigator.clipboard?.writeText(password).then(() => this.copied.set(true));
  }

  protected close(): void {
    dismiss(this.ref);
  }
}
