import { Component, computed, input } from '@angular/core';

import { LABEL_STYLES } from '../../core/labels';
import { ShapeIcon } from './shape-icon';

/** Shapes and colours of the labels present in a graph view, and what the arrows mean. */
@Component({
  selector: 'app-graph-legend',
  imports: [ShapeIcon],
  template: `
    <h3>Legend</h3>
    <ul>
      @for (style of styles(); track style.title) {
        <li>
          <app-shape-icon [shape]="style.shape" [color]="style.color" />
          {{ style.title }}
        </li>
      }
      <li><span class="arrow" aria-hidden="true">→</span> directed relationship</li>
      <li><span class="arrow" aria-hidden="true">—</span> symmetric relationship</li>
    </ul>
  `,
  styles: `
    :host {
      display: block;
    }
    ul {
      display: grid;
      gap: 6px;
      margin: 0;
      padding: 0;
      list-style: none;
      font: var(--mat-sys-body-small);
    }
    li {
      display: flex;
      align-items: center;
      gap: 8px;
    }
    .arrow {
      width: 14px;
      text-align: center;
      color: var(--mat-sys-on-surface-variant);
    }
  `,
})
export class GraphLegend {
  /** Labels present in the view, in any order. */
  readonly labels = input.required<readonly string[]>();

  protected readonly styles = computed(() => {
    const present = new Set(this.labels());
    return Object.entries(LABEL_STYLES)
      .filter(([label]) => present.has(label))
      .map(([, style]) => style);
  });
}
