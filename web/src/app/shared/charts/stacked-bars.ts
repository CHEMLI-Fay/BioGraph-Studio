import { Component, input } from '@angular/core';
import { MatTooltipModule } from '@angular/material/tooltip';
import { TranslocoPipe } from '@jsverse/transloco';

export interface LegendEntry {
  key: string;
  title: string;
  color: string;
}

export interface StackRow {
  key: string;
  label: string;
  /** Short text after the bar, such as the size of the row. */
  detail: string;
  /** In legend order; a segment at zero draws nothing. */
  segments: { key: string; value: number; color: string }[];
  /** Every segment of the row, one per line: shown on hover and keyboard focus. */
  tooltip: string;
}

/**
 * Horizontal bars split into parts, each bar scaled to 100% so compositions compare across
 * rows of very different sizes. Parts are separated by a 2px gap of the surface colour.
 * Rows share the columns of one grid (subgrid): names, bars and details line up whatever
 * their length, and nothing is cut.
 */
@Component({
  selector: 'app-stacked-bars',
  imports: [MatTooltipModule, TranslocoPipe],
  template: `
    <ul class="legend" [attr.aria-label]="'charts.legend' | transloco">
      @for (entry of legend(); track entry.key) {
        <li><span class="swatch" [style.background]="entry.color"></span>{{ entry.title }}</li>
      }
    </ul>
    <ul class="rows">
      @for (row of rows(); track row.key) {
        <li class="row" tabindex="0" [matTooltip]="row.tooltip" matTooltipClass="chart-tooltip">
          <span class="label">{{ row.label }}</span>
          <span class="stack" aria-hidden="true">
            @for (segment of row.segments; track segment.key) {
              @if (segment.value > 0) {
                <span
                  class="segment"
                  [style.flex-grow]="segment.value"
                  [style.background]="segment.color"
                ></span>
              }
            }
          </span>
          <span class="detail">{{ row.detail }}</span>
        </li>
      }
      <li class="axis" aria-hidden="true">
        <span class="ticks"><span>0%</span><span>50%</span><span>100%</span></span>
      </li>
    </ul>
  `,
  styles: `
    :host {
      display: block;
    }
    ul {
      margin: 0;
      padding: 0;
      list-style: none;
    }
    .legend {
      display: flex;
      flex-wrap: wrap;
      gap: 6px 16px;
      margin-bottom: 16px;
      color: var(--text-2);
      font-size: var(--text-sm);
    }
    .legend li {
      display: flex;
      align-items: center;
      gap: 6px;
    }
    .swatch {
      width: 12px;
      height: 12px;
      border-radius: 2px;
    }
    .rows {
      display: grid;
      grid-template-columns: max-content minmax(0, 1fr) max-content;
      gap: 2px 12px;
    }
    .rows li {
      display: grid;
      grid-column: 1 / -1;
      grid-template-columns: subgrid;
      align-items: center;
      padding: 4px 6px;
      border-radius: var(--radius-sm);
    }
    .row:hover,
    .row:focus-visible {
      background: var(--surface-hover);
    }
    .row:focus-visible {
      outline: 2px solid var(--accent);
    }
    .label {
      font-size: var(--text-sm);
      white-space: nowrap;
    }
    .detail {
      color: var(--text-3);
      font-size: var(--text-xs);
      font-variant-numeric: tabular-nums;
      text-align: right;
      white-space: nowrap;
    }
    .stack {
      display: flex;
      gap: 2px;
    }
    .segment {
      flex: 1 1 0;
      min-width: 0;
      height: 20px;
    }
    .segment:last-child {
      border-radius: 0 4px 4px 0;
    }
    .rows .axis {
      padding-bottom: 0;
    }
    .ticks {
      grid-column: 2;
      display: flex;
      justify-content: space-between;
      color: var(--text-3);
      font-size: var(--text-xs);
    }
  `,
})
export class StackedBars {
  readonly legend = input.required<LegendEntry[]>();
  readonly rows = input.required<StackRow[]>();
}
