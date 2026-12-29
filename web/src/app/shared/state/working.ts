import { Component, computed, input } from '@angular/core';

/**
 * How the application says it is working, wherever a view or a card waits on a request.
 *
 * The same moment was drawn four different ways: a bare progress bar with no words (the path
 * finder), a bar under two sentences (the hypotheses), shimmering shapes alone (five views)
 * and nothing at all. A wait now always names the step it is on, so the reader knows what is
 * being fetched rather than only that something is. The shapes stay where the layout of the
 * answer is known, under the step rather than instead of it. Two surfaces keep their own
 * language for good reason: a chip floats over the graph canvas, which a bar would cover,
 * and the assistant writes under the three dots of a conversation.
 *
 * The bar fills for real when the caller knows how many parts it is waiting for, and the
 * count is written beside the step. A single request cannot be measured, so nothing pretends
 * to: the bar then runs as a band and the sentence carries the meaning. That band is motion
 * for its own sake once animations are off, so under a reduced-motion setting it settles into
 * a quiet full-width track and the sentence stays.
 */
@Component({
  selector: 'app-working',
  template: `
    <div class="working" role="status">
      <p class="step">
        <span>{{ step() }}</span>
        @if (total() > 1) {
          <span class="count numeric">{{ done() }}&nbsp;/&nbsp;{{ total() }}</span>
        }
      </p>
      <div
        class="track"
        [class.measured]="measured()"
        [attr.role]="measured() ? 'progressbar' : null"
        [attr.aria-valuemin]="measured() ? 0 : null"
        [attr.aria-valuemax]="measured() ? total() : null"
        [attr.aria-valuenow]="measured() ? done() : null"
      >
        <!-- Only a measured bar sets its own width: an inline width would beat the width
             the sweeping band is drawn with, and cover the whole track instead of crossing it. -->
        <span class="fill" [style.width.%]="measured() ? percent() : null"></span>
      </div>
      @if (hint()) {
        <p class="hint">{{ hint() }}</p>
      }
    </div>
  `,
  styles: `
    :host {
      display: block;
    }
    .working {
      display: grid;
      gap: 8px;
      padding: 4px 0;
    }
    .step {
      display: flex;
      align-items: baseline;
      justify-content: space-between;
      gap: 12px;
      margin: 0;
      color: var(--text-2);
      font-size: var(--text-base);
      font-weight: 550;
    }
    .count {
      flex: none;
      color: var(--text-3);
      font-size: var(--text-sm);
      font-weight: 500;
    }
    .track {
      position: relative;
      height: 4px;
      overflow: hidden;
      border-radius: 999px;
      background: var(--accent-soft);
    }
    .fill {
      display: block;
      height: 100%;
      border-radius: inherit;
      background: var(--accent);
    }
    .track.measured .fill {
      transition: width var(--duration) var(--ease-out);
    }
    /* Nothing to measure: a band crosses the track while the single request is open. */
    .track:not(.measured) .fill {
      position: absolute;
      inset: 0 auto 0 0;
      width: 38%;
      animation: sweep 1.4s var(--ease-in-out) infinite;
    }
    @keyframes sweep {
      from {
        transform: translateX(-110%);
      }
      to {
        transform: translateX(300%);
      }
    }
    .hint {
      margin: 0;
      color: var(--text-3);
      font-size: var(--text-sm);
    }
    /* Animations off: a band that jumps every millisecond reads as a fault, so the track
       simply shows that something is open and the step above it says what. */
    :host-context(html.reduce-motion) .track:not(.measured) .fill {
      position: static;
      width: 100%;
      animation: none;
      opacity: 0.45;
    }
  `,
})
export class Working {
  /** What is being fetched, as a sentence: "Reading the relationships". */
  readonly step = input.required<string>();
  /** What the reader may want to know while waiting, such as why it takes time. */
  readonly hint = input('');
  /** Parts already in, when the caller knows how many it is waiting for. */
  readonly done = input(0);
  readonly total = input(0);

  /** A bar only fills for real when there is more than one part to count. */
  protected readonly measured = computed(() => this.total() > 1);
  protected readonly percent = computed(() =>
    Math.min(100, Math.round((this.done() / Math.max(1, this.total())) * 100)),
  );
}
