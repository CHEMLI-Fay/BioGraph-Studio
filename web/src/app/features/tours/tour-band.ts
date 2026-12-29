import { Component, computed, inject, input } from '@angular/core';
import { MatTooltip } from '@angular/material/tooltip';
import { TranslocoDirective } from '@jsverse/transloco';
import { NgIcon } from '@ng-icons/core';

import { KIND_ICONS } from '../../core/navigation';
import { Tour, TourStep, Tours } from './tours';

/**
 * The band a tour shows above the workspace: where the walk has got to, what to look at in
 * the view below, and what that view does not prove. It is part of the frame rather than a
 * floating panel, so it never covers the graph, the inspector or a view's own widgets.
 */
@Component({
  selector: 'app-tour-band',
  imports: [MatTooltip, NgIcon, TranslocoDirective],
  templateUrl: './tour-band.html',
  styleUrl: './tour-band.scss',
})
export class TourBand {
  protected readonly tours = inject(Tours);

  readonly tour = input.required<Tour>();

  protected readonly kindIcons = KIND_ICONS;
  /** The step shown; the first one while the service has not caught up. */
  protected readonly step = computed(() => this.tours.step() ?? this.tour().steps[0]);
  /** Prefix of the step's texts, so the template reads them with one key each. */
  protected readonly texts = computed(() => `tours.${this.tour().key}.steps.${this.step().key}`);

  protected titleKey(step: TourStep): string {
    return `tours.${this.tour().key}.steps.${step.key}.title`;
  }
}
