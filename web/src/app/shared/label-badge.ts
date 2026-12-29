import { Component, computed, input } from '@angular/core';
import { TranslocoPipe } from '@jsverse/transloco';

import { labelStyle } from '../core/labels';

/** A node label as a coloured dot followed by its readable name. */
@Component({
  selector: 'app-label-badge',
  imports: [TranslocoPipe],
  template: `<span class="dot" [style.background]="style().color"></span
    >{{ 'types.' + label() + '.title' | transloco }}`,
  styles: `
    :host {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      color: var(--text-2);
      font-size: var(--text-sm);
      font-weight: 550;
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
