import { Component, computed, input } from '@angular/core';
import { TranslocoPipe } from '@jsverse/transloco';

import { LABEL_STYLES } from '../../core/labels';
import { Term } from '../../features/glossary/term';
import { NodeGlyph } from './node-glyph';

/** The glyphs and colours of the labels present in a graph view, and what the arrows mean. */
@Component({
  selector: 'app-graph-legend',
  imports: [NodeGlyph, Term, TranslocoPipe],
  template: `
    <h3>{{ 'graph.legend' | transloco }}</h3>
    <ul>
      @for (entry of styles(); track entry.label) {
        <li>
          <app-node-glyph [label]="entry.label" />
          {{ 'types.' + entry.label + '.title' | transloco }}
        </li>
      }
      <li>
        <span class="arrow" aria-hidden="true">→</span>
        <app-term key="directed">{{ 'graph.directed' | transloco }}</app-term>
      </li>
      <li>
        <span class="arrow" aria-hidden="true">—</span>
        <app-term key="directed">{{ 'graph.symmetric' | transloco }}</app-term>
      </li>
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
      font-size: var(--text-sm);
    }
    li {
      display: flex;
      align-items: center;
      gap: 8px;
    }
    .arrow {
      width: 14px;
      text-align: center;
      color: var(--text-2);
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
      .map(([label, style]) => ({ label, style }));
  });
}
