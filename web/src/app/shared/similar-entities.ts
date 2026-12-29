import { Component, computed, inject, input, output } from '@angular/core';
import { rxResource } from '@angular/core/rxjs-interop';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { MatTooltip } from '@angular/material/tooltip';
import { TranslocoDirective } from '@jsverse/transloco';

import { GraphApi } from '../core/graph-api';
import { EntityKey, EntityRef, SimilarEntity } from '../core/models';
import { Term } from '../features/glossary/term';
import { EntityAvatar } from './entity-avatar';

/**
 * Where a score stops meaning anything. 0.5 is an unrelated neighbourhood and 1 is the
 * same one, so the bar runs over that half of the scale: anything at or below 0.5 is
 * drawn empty rather than half full.
 */
const UNRELATED = 0.5;

/**
 * The narrowest spread across a page that still orders it. Below this the ten entities
 * are not told apart from each other and their order is arbitrary, however high the
 * scores. Measured by `biograph eval-similarity` and kept the same on both sides:
 * 0.003 for the forty busiest anatomy terms, which each touch a third of the graph and
 * so all look alike, against 0.03 to 0.22 everywhere else.
 */
const MEANINGFUL_SPREAD = 0.02;

/**
 * The entities of the same type whose neighbourhood most resembles this one's, read from
 * the structural embeddings the analysis wrote.
 *
 * Two of them answer the question this is here for. The score, because a reader has to
 * see that the fifth is further away than the first. And whether anything connects the
 * two directly, because the interesting answer is usually that nothing does: these are
 * entities wired to the same kinds of thing, which is not the same as entities wired to
 * each other, and without saying so the list looks like a list of neighbours.
 */
@Component({
  selector: 'app-similar-entities',
  imports: [EntityAvatar, MatProgressBarModule, MatTooltip, Term, TranslocoDirective],
  template: `
    <section class="card" *transloco="let t" aria-labelledby="similar-title">
      <h2 id="similar-title">
        <app-term key="embedding">{{ t('similar.title') }}</app-term>
      </h2>
      <p class="hint">{{ t('similar.hint') }}</p>

      @if (resource.isLoading()) {
        <mat-progress-bar mode="indeterminate" [attr.aria-label]="t('similar.loading')" />
      } @else if (resource.error()) {
        <p class="muted" role="alert">{{ t('similar.unavailable') }}</p>
      } @else if (resource.hasValue()) {
        @if (!resource.value().comparable) {
          <p class="muted">{{ t('similar.notComparable') }}</p>
        } @else {
          <ul class="similar">
            @for (row of rows(); track row.entity.label + ':' + row.entity.id) {
              <li>
                <button
                  type="button"
                  [matTooltip]="t('similar.score', { score: row.score.toFixed(3) })"
                  (click)="picked.emit(row.entity)"
                >
                  <app-entity-avatar [label]="row.entity.label" [size]="26" [decorative]="true" />
                  <span class="similar-text">
                    <span class="similar-name">{{ row.entity.name }}</span>
                    <span class="faint">
                      @if (row.connections.length) {
                        {{ t('similar.connectedBy', { types: row.connections.join(', ') }) }}
                      } @else {
                        {{ t('similar.unconnected') }}
                      }
                    </span>
                  </span>
                  <span class="bar" aria-hidden="true">
                    <span [style.width.%]="100 * row.share"></span>
                  </span>
                  <span class="count">{{ row.percent }}</span>
                </button>
              </li>
            } @empty {
              <li class="muted">{{ t('similar.none') }}</li>
            }
          </ul>
          @if (crowded()) {
            <p class="caution">{{ t('similar.crowded') }}</p>
          }
        }
      }
    </section>
  `,
  styles: `
    :host {
      display: block;
      min-width: 0;
    }

    // Repeated rather than inherited: a shared component cannot reach the card styles of
    // the page it sits on, and it has to look the same on each of them.
    .card {
      display: grid;
      gap: 8px;
      min-width: 0;
      padding: 18px 20px;
      border: 1px solid var(--border);
      border-radius: var(--radius-lg);
      background: var(--surface-raised);
    }

    h2 {
      margin: 0;
      font-size: 15px;
    }

    .hint {
      margin: 0;
      color: var(--text-3);
      font-size: 12.5px;
    }

    .similar {
      display: grid;
      gap: 2px;
      margin: 4px -8px 0;
      padding: 0;
      list-style: none;

      button {
        display: grid;
        grid-template-columns: auto minmax(0, 1fr) minmax(60px, 120px) auto;
        gap: 10px;
        align-items: center;
        width: 100%;
        padding: 7px 8px;
        border: 1px solid transparent;
        border-radius: var(--radius);
        background: transparent;
        color: inherit;
        font: inherit;
        text-align: left;
        cursor: pointer;

        &:hover,
        &:focus-visible {
          background: var(--surface-hover);
        }
      }
    }

    .similar-text {
      display: grid;
      min-width: 0;

      > * {
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
      }
    }

    .faint {
      color: var(--text-3);
      font-size: 12px;
    }

    .bar {
      height: 6px;
      overflow: hidden;
      border-radius: 999px;
      background: var(--surface-sunken);

      span {
        display: block;
        height: 100%;
        border-radius: inherit;
        // Grows to its score as the page arrives, nearest first.
        animation: grow var(--duration-slow) var(--ease-out) backwards;
        background: var(--accent);
        transform-origin: left center;
      }
    }

    @keyframes grow {
      from {
        transform: scaleX(0);
      }
    }

    .count {
      min-width: 48px;
      color: var(--text-2);
      font-size: 12.5px;
      font-variant-numeric: tabular-nums;
      text-align: right;
    }

    .caution,
    .muted {
      margin: 8px 0 0;
      color: var(--text-3);
      font-size: 12.5px;
    }
  `,
})
export class SimilarEntities {
  private readonly api = inject(GraphApi);

  readonly entity = input.required<EntityKey>();
  readonly limit = input(8);

  /** The reader chose one: the host decides whether to open it or select it. */
  readonly picked = output<EntityRef>();

  protected readonly resource = rxResource({
    params: () => ({ ...this.entity(), limit: this.limit() }),
    stream: ({ params }) => this.api.similar(params.label, params.id, params.limit),
  });

  /** Public: a host that writes a report of the entity needs what this card shows. */
  readonly rows = computed(() =>
    (this.resource.hasValue() ? this.resource.value().items : []).map((item: SimilarEntity) => ({
      ...item,
      share: Math.max(0, (item.score - UNRELATED) / (1 - UNRELATED)),
      percent: `${Math.round(100 * item.score)}%`,
    })),
  );

  /** True when the page is not ordered by anything a reader should trust. */
  readonly crowded = computed(() => {
    const items = this.resource.hasValue() ? this.resource.value().items : [];
    return items.length > 2 && items[0].score - items[items.length - 1].score < MEANINGFUL_SPREAD;
  });
}
