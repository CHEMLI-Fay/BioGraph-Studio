import { Component, inject, input, linkedSignal } from '@angular/core';
import { rxResource, toSignal } from '@angular/core/rxjs-interop';
import { TranslocoDirective, TranslocoService } from '@jsverse/transloco';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { NgIcon } from '@ng-icons/core';

import { Facts, InsightReader } from './insight';

/**
 * A reading of the view, asked for rather than loaded.
 *
 * Nothing is sent until the button is pressed: a model call costs quota and seconds, and
 * most visits do not need one. The facts of the view travel with the request, so what
 * comes back can only describe what is on screen. Changing the view puts the card back to
 * its button, since the reading no longer matches the figures beside it.
 */
@Component({
  selector: 'app-insight-card',
  imports: [MatProgressBarModule, NgIcon, TranslocoDirective],
  template: `
    <section class="card" *transloco="let t">
      @if (!asked()) {
        <button type="button" class="ask" (click)="ask()">
          <ng-icon name="lucideSparkles" aria-hidden="true" />
          <span class="ask-text">
            <strong>{{ t('insight.ask') }}</strong>
            <small>{{ t('insight.about.' + facts().task) }}</small>
          </span>
        </button>
      } @else {
        <header>
          <ng-icon name="lucideSparkles" aria-hidden="true" />
          <h3>{{ t('insight.title') }}</h3>
          @if (!reading.isLoading()) {
            <button type="button" class="again" (click)="reading.reload()">
              <ng-icon name="lucideRotateCcw" aria-hidden="true" />
              {{ t('insight.again') }}
            </button>
          }
        </header>

        @if (reading.isLoading()) {
          <p class="status" aria-live="polite">{{ t('insight.writing') }}</p>
          <mat-progress-bar mode="indeterminate" [attr.aria-label]="t('insight.writing')" />
        } @else if (reading.hasValue()) {
          @let insight = reading.value()!;
          <p class="headline reveal">{{ insight.headline }}</p>
          <ul>
            @for (point of insight.points; track point; let index = $index) {
              <li class="reveal" [style.--step]="index + 1">{{ point }}</li>
            }
          </ul>
          <p class="caution reveal" [style.--step]="insight.points.length + 1">
            {{ insight.caution }}
          </p>
          <footer>{{ t('insight.written') }}</footer>
        } @else {
          <p class="failed" role="alert">{{ t('insight.failed') }}</p>
        }
      }
    </section>
  `,
  styles: `
    :host {
      display: block;
    }

    .card {
      padding: 14px 16px;
      background: var(--accent-soft);
      border: 1px solid transparent;
      border-radius: var(--radius-md);
    }

    .ask {
      display: flex;
      gap: 10px;
      align-items: center;
      inline-size: 100%;
      padding: 0;
      font: inherit;
      color: inherit;
      text-align: start;
      cursor: pointer;
      background: none;
      border: 0;
    }

    .ask:hover strong {
      color: var(--accent-hover);
    }

    .ask-text {
      display: grid;
      gap: 2px;
    }

    .ask strong {
      font-weight: 600;
      color: var(--accent-text);
      transition: color var(--duration-fast) var(--ease-out);
    }

    .ask small,
    footer {
      font-size: 12.5px;
      color: var(--text-3);
    }

    header {
      display: flex;
      gap: 8px;
      align-items: center;
      margin-block-end: 10px;
    }

    h3 {
      flex: 1;
      margin: 0;
      font-size: 13px;
      font-weight: 650;
      color: var(--accent-text);
      text-transform: uppercase;
      letter-spacing: 0.04em;
    }

    ng-icon {
      flex: none;
      font-size: 18px;
      color: var(--accent);
    }

    .again {
      display: flex;
      gap: 5px;
      align-items: center;
      padding: 3px 8px;
      font-size: 12.5px;
      color: var(--text-2);
      cursor: pointer;
      background: none;
      border: 1px solid var(--border);
      border-radius: var(--radius-sm);
      transition: background var(--duration-fast) var(--ease-out);
    }

    .again:hover {
      background: var(--surface-hover);
    }

    .again ng-icon {
      font-size: 13px;
      color: inherit;
    }

    .status {
      margin: 0 0 8px;
      font-size: 13px;
      color: var(--text-2);
    }

    .headline {
      margin: 0 0 8px;
      font-size: 15px;
      font-weight: 600;
      line-height: 1.4;
    }

    ul {
      display: grid;
      gap: 6px;
      margin: 0;
      padding-inline-start: 18px;
      font-size: 13.5px;
      line-height: 1.55;
      color: var(--text-2);
    }

    .caution {
      margin: 10px 0 0;
      padding-inline-start: 10px;
      font-size: 13px;
      color: var(--text-3);
      border-inline-start: 2px solid var(--border-strong);
    }

    footer {
      margin-block-start: 10px;
    }

    .failed {
      margin: 0;
      font-size: 13.5px;
      color: var(--danger);
    }

    /* Each line arrives just after the one above it, in the order they are read. */
    .reveal {
      animation: rise var(--duration-slow) var(--ease-out) backwards;
      animation-delay: calc(var(--step, 0) * 70ms);
    }

    @keyframes rise {
      from {
        opacity: 0;
        translate: 0 6px;
      }
    }
  `,
})
export class InsightCard {
  /** The figures the view displays, sent as they are to the service. */
  readonly facts = input.required<Facts>();

  private readonly reader = inject(InsightReader);
  private readonly transloco = inject(TranslocoService);
  private readonly lang = toSignal(this.transloco.langChanges$, {
    initialValue: this.transloco.getActiveLang(),
  });

  /** False again whenever the view changes: a reading belongs to the figures it was given. */
  protected readonly asked = linkedSignal<Facts, boolean>({
    source: this.facts,
    computation: () => false,
  });

  protected readonly reading = rxResource({
    params: () => (this.asked() ? { facts: this.facts(), language: this.lang() } : undefined),
    stream: ({ params }) => this.reader.read(params.facts, params.language),
  });

  protected ask(): void {
    this.asked.set(true);
  }
}
