import { Component, input } from '@angular/core';
import { NgIcon } from '@ng-icons/core';

/**
 * The one way the application says there is nothing to show, and what to do about it.
 *
 * Seven views each had their own grey paragraph, which told the reader that a list was
 * empty but never why or what to try. A blank state now always carries a mark, a sentence
 * in the voice of the view, and the action that fills it, passed in as content so each view
 * offers its own.
 *
 * `tone` is `bad` when the emptiness is a failure rather than a starting point: the mark
 * turns to the danger colour, and the action beneath it is usually to try again.
 */
@Component({
  selector: 'app-blank',
  imports: [NgIcon],
  template: `
    <div
      class="blank"
      [class.bad]="tone() === 'bad'"
      [attr.role]="tone() === 'bad' ? 'alert' : null"
    >
      <span class="mark" aria-hidden="true"><ng-icon [name]="icon()" size="24" /></span>
      <p class="title">{{ title() }}</p>
      @if (message()) {
        <p class="message">{{ message() }}</p>
      }
      <div class="action"><ng-content /></div>
    </div>
  `,
  styles: `
    :host {
      display: block;
    }
    .blank {
      display: grid;
      justify-items: center;
      gap: 10px;
      padding: 44px 24px;
      text-align: center;
    }
    .mark {
      display: grid;
      place-items: center;
      width: 52px;
      height: 52px;
      margin-bottom: 2px;
      border: 1px solid var(--border);
      border-radius: 50%;
      background: var(--surface-sunken);
      color: var(--text-3);
      animation: settle var(--duration-slow) var(--ease-out) both;
    }
    .bad .mark {
      border-color: light-dark(#fecdca, #5c2b2b);
      background: light-dark(#fef3f2, #2c1f22);
      color: var(--danger);
    }
    .title {
      max-width: 44ch;
      margin: 0;
      color: var(--text);
      font-size: var(--text-lg);
      font-weight: 600;
      letter-spacing: -0.01em;
    }
    .message {
      max-width: 52ch;
      margin: 0;
      color: var(--text-2);
      font-size: var(--text-base);
      line-height: 1.5;
    }
    .action {
      display: flex;
      flex-wrap: wrap;
      justify-content: center;
      gap: 8px;
      margin-top: 4px;
    }
    .action:empty {
      display: none;
    }
    @keyframes settle {
      from {
        opacity: 0;
        transform: scale(0.9);
      }
    }
  `,
})
export class Blank {
  /** A registered lucide name, the mark of what is missing. */
  readonly icon = input.required<string>();
  readonly title = input.required<string>();
  readonly message = input('');
  readonly tone = input<'plain' | 'bad'>('plain');
}
