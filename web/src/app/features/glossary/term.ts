import { Component, inject, input } from '@angular/core';
import { MatTooltip } from '@angular/material/tooltip';
import { TranslocoDirective } from '@jsverse/transloco';

import { Glossary } from './glossary';

/**
 * A word of the interface with its glossary definition: shown on hover or focus, and the
 * whole glossary opened at that word on a click, for touch screens and further reading.
 */
@Component({
  selector: 'app-term',
  imports: [MatTooltip, TranslocoDirective],
  template: `
    <button
      *transloco="let t"
      class="term"
      type="button"
      [matTooltip]="t('glossary.terms.' + key() + '.definition')"
      matTooltipClass="term-tooltip"
      (click)="glossary.show(key())"
    >
      <ng-content />
    </button>
  `,
  styles: `
    .term {
      padding: 0;
      border: 0;
      background: none;
      color: inherit;
      font: inherit;
      letter-spacing: inherit;
      text-transform: inherit;
      text-decoration: underline dotted;
      text-decoration-color: var(--text-3);
      text-underline-offset: 3px;
      cursor: help;

      &:hover,
      &:focus-visible {
        text-decoration-color: currentcolor;
      }
    }
  `,
})
export class Term {
  /** The term under glossary.terms. */
  readonly key = input.required<string>();
  protected readonly glossary = inject(Glossary);
}
