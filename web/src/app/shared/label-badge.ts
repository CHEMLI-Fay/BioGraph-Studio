import { Component, computed, input } from '@angular/core';

import { labelStyle } from '../core/labels';

/** A node label as a coloured dot followed by its readable name. */
@Component({
  selector: 'app-label-badge',
  template: `<span class="dot" [style.background]="style().color"></span>{{ style().title }}`,
  styles: `
    :host {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      color: var(--mat-sys-on-surface-variant);
      font: var(--mat-sys-label-medium);
      white-space: nowrap;
    }
    .dot {
      width: 10px;
      height: 10px;
      border-radius: 50%;
      flex: none;
    }
  `,
})
export class LabelBadge {
  readonly label = input.required<string>();
  protected readonly style = computed(() => labelStyle(this.label()));
}
