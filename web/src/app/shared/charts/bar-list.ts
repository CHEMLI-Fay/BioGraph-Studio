import { Component, computed, input } from '@angular/core';
import { MatTooltipModule } from '@angular/material/tooltip';

import { formatCompact } from './chart-format';

export interface BarItem {
  key: string;
  label: string;
  /** Secondary text after the label, such as the ends of a relationship type. */
  detail?: string;
  value: number;
  /** Exact figures, shown on hover and keyboard focus. */
  tooltip: string;
}

/**
 * Ranked horizontal bars of one series, largest first, each value written at the bar's end.
 * Bars share one baseline, so their lengths compare exactly. In a narrow space, each name
 * moves above its bar instead of being cut.
 */
@Component({
  selector: 'app-bar-list',
  imports: [MatTooltipModule],
  template: `
    <ul>
      @for (item of items(); track item.key) {
        <li tabindex="0" [matTooltip]="item.tooltip">
          <span class="label">
            {{ item.label }}
            @if (item.detail) {
              <span class="detail">{{ item.detail }}</span>
            }
          </span>
          <span class="track">
            <span class="bar" [style.--share]="max() ? item.value / max() : 0"></span>
            <span class="value">{{ compact(item.value) }}</span>
          </span>
        </li>
      }
    </ul>
  `,
  styles: `
    :host {
      display: block;
      container-type: inline-size;
    }
    ul {
      display: grid;
      gap: 2px;
      margin: 0;
      padding: 0;
      list-style: none;
    }
    li {
      display: grid;
      grid-template-columns: minmax(0, 6fr) minmax(0, 5fr);
      align-items: center;
      gap: 12px;
      padding: 3px 6px;
      border-radius: var(--radius-sm);
    }
    li:hover,
    li:focus-visible {
      background: var(--surface-hover);
    }
    li:focus-visible {
      outline: 2px solid var(--accent);
    }
    .label {
      overflow: hidden;
      font-size: var(--text-sm);
      text-overflow: ellipsis;
      white-space: nowrap;
    }
    .detail {
      margin-left: 6px;
      color: var(--text-3);
    }
    .track {
      display: flex;
      align-items: center;
      gap: 6px;
      min-width: 0;
    }
    /* Room is kept for the value after the longest bar. */
    .bar {
      flex: none;
      width: calc((100% - 52px) * var(--share));
      height: 16px;
      border-radius: 0 4px 4px 0;
      background: var(--accent);
    }
    .value {
      color: var(--text-3);
      font-size: var(--text-xs);
      font-variant-numeric: tabular-nums;
      white-space: nowrap;
    }
    @container (width < 480px) {
      li {
        grid-template-columns: minmax(0, 1fr);
        gap: 2px;
      }
    }
  `,
})
export class BarList {
  readonly items = input.required<BarItem[]>();

  protected readonly max = computed(() => Math.max(0, ...this.items().map((item) => item.value)));
  protected readonly compact = formatCompact;
}
