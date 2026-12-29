import { Component, input, signal } from '@angular/core';
import { TranslocoPipe } from '@jsverse/transloco';

import { numberFormat } from '../numbers';

export interface ChartTable {
  columns: { title: string; numeric?: boolean }[];
  rows: (string | number)[][];
}

/**
 * A chart with a table view holding the same values, for readers who cannot use the chart
 * and for anyone who wants exact figures. While new data loads, the previous render stays
 * in place, faded.
 */
@Component({
  selector: 'app-chart-card',
  imports: [TranslocoPipe],
  template: `
    <figure [class.busy]="busy()" [attr.aria-busy]="busy()">
      <div class="header">
        <figcaption>{{ caption() }}</figcaption>
        <div class="segmented" role="group" [attr.aria-label]="'charts.view' | transloco">
          <button
            type="button"
            [attr.aria-pressed]="view() === 'chart'"
            (click)="view.set('chart')"
          >
            {{ 'charts.chart' | transloco }}
          </button>
          <button
            type="button"
            [attr.aria-pressed]="view() === 'table'"
            (click)="view.set('table')"
          >
            {{ 'charts.table' | transloco }}
          </button>
        </div>
      </div>
      @if (view() === 'chart') {
        <ng-content />
      } @else {
        <div class="table">
          <table>
            <thead>
              <tr>
                @for (column of table().columns; track column.title) {
                  <th scope="col" [class.numeric]="column.numeric">{{ column.title }}</th>
                }
              </tr>
            </thead>
            <tbody>
              @for (row of table().rows; track $index) {
                <tr>
                  @for (cell of row; track $index) {
                    <td [class.numeric]="table().columns[$index]?.numeric">{{ format(cell) }}</td>
                  }
                </tr>
              }
            </tbody>
          </table>
        </div>
      }
    </figure>
  `,
  styles: `
    :host {
      display: block;
      min-width: 0;
    }
    figure {
      margin: 0;
      padding: 14px 18px 18px;
      border: 1px solid var(--border);
      border-radius: var(--radius-lg);
      background: var(--surface-raised);
      box-shadow: var(--shadow-xs);
      transition: opacity var(--duration) ease;
    }
    figure.busy {
      opacity: 0.55;
    }
    .header {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
      margin-bottom: 16px;
    }
    figcaption {
      color: var(--text-2);
      font-size: var(--text-sm);
      font-weight: 550;
    }
    .segmented {
      flex: none;
    }
    .table {
      max-height: 440px;
      overflow: auto;
    }
    table {
      width: 100%;
      border-collapse: collapse;
      font-size: var(--text-sm);
    }
    th {
      position: sticky;
      top: 0;
      background: var(--surface-raised);
      color: var(--text-3);
      font-size: var(--text-xs);
      font-weight: 600;
      text-align: left;
    }
    th,
    td {
      padding: 6px 8px;
      border-bottom: 1px solid var(--border);
    }
    th.numeric,
    td.numeric {
      text-align: right;
      font-variant-numeric: tabular-nums;
    }
  `,
})
export class ChartCard {
  /** What the chart shows, written above it. */
  readonly caption = input.required<string>();
  readonly table = input.required<ChartTable>();
  readonly busy = input(false);

  protected readonly view = signal<'chart' | 'table'>('chart');

  protected format(cell: string | number): string {
    return typeof cell === 'number'
      ? numberFormat({ maximumFractionDigits: 1 }).format(cell)
      : cell;
  }
}
