import { DialogRef } from '@angular/cdk/dialog';
import { Component, inject } from '@angular/core';
import { TranslocoDirective } from '@jsverse/transloco';
import { NgIcon } from '@ng-icons/core';

import { dismiss } from '../shared/overlay';

interface Shortcut {
  keys: string[];
  /** Translation key under shortcuts.actions. */
  action: string;
}

interface ShortcutGroup {
  /** Translation key under shortcuts.groups. */
  title: string;
  shortcuts: Shortcut[];
}

const GROUPS: ShortcutGroup[] = [
  {
    title: 'general',
    shortcuts: [
      { keys: ['Ctrl', 'K'], action: 'search' },
      { keys: ['Alt', 'A'], action: 'assistant' },
      { keys: ['Ctrl', ','], action: 'settings' },
      { keys: ['?'], action: 'shortcuts' },
    ],
  },
  {
    title: 'tabs',
    shortcuts: [
      { keys: ['Alt', 'T'], action: 'newTab' },
      { keys: ['Alt', 'W'], action: 'closeTab' },
      { keys: ['Alt', '1 – 9'], action: 'switchTab' },
    ],
  },
  {
    title: 'explorer',
    shortcuts: [
      { keys: ['E'], action: 'expand' },
      { keys: ['F'], action: 'fit' },
      { keys: ['L'], action: 'layout' },
      { keys: ['+', '−'], action: 'zoom' },
      { keys: ['Delete'], action: 'remove' },
      { keys: ['Esc'], action: 'deselect' },
    ],
  },
];

/** Every keyboard shortcut, grouped by where it works. */
@Component({
  selector: 'app-shortcuts-dialog',
  imports: [NgIcon, TranslocoDirective],
  template: `
    <div class="shortcuts" *transloco="let t; prefix: 'shortcuts'">
      <header class="head">
        <span class="head-icon"><ng-icon name="lucideKeyboard" size="18" /></span>
        <h1>{{ t('title') }}</h1>
        <button class="icon-btn" type="button" [attr.aria-label]="t('close')" (click)="close()">
          <ng-icon name="lucideX" />
        </button>
      </header>
      <div class="groups">
        @for (group of groups; track group.title) {
          <section>
            <h2 class="eyebrow">{{ t('groups.' + group.title) }}</h2>
            <dl>
              @for (shortcut of group.shortcuts; track shortcut.action) {
                <div class="row">
                  <dt>{{ t('actions.' + shortcut.action) }}</dt>
                  <dd>
                    @for (key of shortcut.keys; track key) {
                      <kbd>{{ key }}</kbd>
                    }
                  </dd>
                </div>
              }
            </dl>
          </section>
        }
      </div>
    </div>
  `,
  styles: `
    .shortcuts {
      display: grid;
      gap: 6px;
      padding: 18px 22px 22px;
    }

    .head {
      display: flex;
      align-items: center;
      gap: 12px;
      margin-bottom: 6px;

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
    }

    .groups {
      display: grid;
      grid-template-columns: 1fr 1fr;
      gap: 18px 28px;
    }

    section:last-child {
      grid-column: 1 / -1;

      dl {
        grid-template-columns: 1fr 1fr;
        column-gap: 28px;
      }
    }

    h2 {
      margin-bottom: 6px;
    }

    dl {
      display: grid;
      margin: 0;
    }

    .row {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
      padding: 7px 0;
      border-bottom: 1px solid var(--border);
      font-size: var(--text-base);
    }

    dd {
      display: flex;
      gap: 4px;
      margin: 0;
    }
  `,
})
export class ShortcutsDialog {
  private readonly ref = inject(DialogRef);
  protected readonly groups = GROUPS;

  protected close(): void {
    dismiss(this.ref);
  }
}
