import { Component, computed, input } from '@angular/core';
import { MatTooltipModule } from '@angular/material/tooltip';

import { formatCompact, niceTicks } from './chart-format';

export interface ColumnItem {
  key: string;
  /** Text under the column. */
  label: string;
  value: number;
  /** Exact figures, shown on hover and keyboard focus. */
  tooltip: string;
}

/**
 * Columns of one series on a zero-based axis with round ticks. Only the tallest column is
 * labelled; every value is in the tooltips and in the table view of the card. Beyond ten
 * columns, every other column is named on the axis, so the names never collide.
 */
@Component({
  selector: 'app-column-chart',
  imports: [MatTooltipModule],
  template: `
    <div class="chart">
      <div class="y-axis" aria-hidden="true">
        @for (tick of ticks(); track tick) {
          <span [style.bottom.%]="(100 * tick) / top()">{{ compact(tick) }}</span>
        }
      </div>
      <div class="plot">
        <div class="grid" aria-hidden="true">
          @for (tick of ticks(); track tick) {
            <span [class.baseline]="tick === 0" [style.bottom.%]="(100 * tick) / top()"></span>
          }
        </div>
        <ol>
          @for (column of columns(); track column.key) {
            <li tabindex="0" [matTooltip]="column.tooltip">
              <span class="slot">
                @if (column.key === peak()) {
                  <span class="peak">{{ compact(column.value) }}</span>
                }
                <span class="bar" [style.height.%]="(100 * column.value) / top()"></span>
              </span>
              <span class="x-label">{{ $index % labelStep() ? '' : column.label }}</span>
            </li>
          }
        </ol>
      </div>
    </div>
    <p class="x-title">{{ xTitle() }}</p>
  `,
  styles: `
    :host {
      display: block;
      --plot-height: 240px;
    }
    .chart {
      display: grid;
      grid-template-columns: auto minmax(0, 1fr);
      gap: 8px;
    }
    .y-axis {
      position: relative;
      min-width: 28px;
      height: var(--plot-height);
      margin-top: 16px;
    }
    .y-axis span,
    .x-label,
    .x-title,
    .peak {
      color: var(--text-3);
      font-size: var(--text-xs);
    }
    .y-axis span {
      position: absolute;
      right: 0;
      font-variant-numeric: tabular-nums;
      transform: translateY(50%);
    }
    .plot {
      position: relative;
      padding-top: 16px;
    }
    .grid {
      position: absolute;
      top: 16px;
      right: 0;
      left: 0;
      height: var(--plot-height);
    }
    .grid span {
      position: absolute;
      right: 0;
      left: 0;
      border-top: 1px solid var(--border);
    }
    .grid span.baseline {
      border-top-color: var(--border-strong);
    }
    ol {
      position: relative;
      display: grid;
      grid-auto-columns: minmax(0, 1fr);
      grid-auto-flow: column;
      margin: 0;
      padding: 0;
      list-style: none;
    }
    li {
      display: flex;
      flex-direction: column;
      align-items: center;
      border-radius: 4px;
    }
    li:hover,
    li:focus-visible {
      background: var(--surface-hover);
    }
    li:focus-visible {
      outline: 2px solid var(--accent);
    }
    .slot {
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: flex-end;
      width: 100%;
      height: var(--plot-height);
    }
    .bar {
      width: min(24px, 70%);
      border-radius: 4px 4px 0 0;
      background: var(--accent);
    }
    .peak {
      margin-bottom: 4px;
      color: var(--text);
    }
    .x-label {
      margin-top: 6px;
      white-space: nowrap;
    }
    .x-title {
      margin: 8px 0 0;
      text-align: center;
    }
  `,
})
export class ColumnChart {
  readonly columns = input.required<ColumnItem[]>();
  readonly xTitle = input.required<string>();

  protected readonly ticks = computed(() =>
    niceTicks(Math.max(0, ...this.columns().map((column) => column.value))),
  );
  protected readonly top = computed(() => this.ticks()[this.ticks().length - 1]);
  protected readonly labelStep = computed(() => (this.columns().length > 10 ? 2 : 1));
  /** The tallest column, the only one labelled. */
  protected readonly peak = computed(
    () =>
      this.columns().reduce<ColumnItem | null>(
        (best, column) => (!best || column.value > best.value ? column : best),
        null,
      )?.key,
  );
  protected readonly compact = formatCompact;
}
