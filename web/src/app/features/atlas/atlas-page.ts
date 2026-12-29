import { Component, computed, inject, input, signal } from '@angular/core';
import { rxResource } from '@angular/core/rxjs-interop';
import { Router, RouterLink } from '@angular/router';
import { TranslocoDirective } from '@jsverse/transloco';
import { NgIcon } from '@ng-icons/core';
import { forkJoin } from 'rxjs';

import { GraphApi } from '../../core/graph-api';
import { EntityAvatar } from '../../shared/entity-avatar';
import { CountPipe } from '../../shared/numbers';
import { Blank } from '../../shared/state/blank';
import { Working } from '../../shared/state/working';
import { BodyScene } from './body-scene';
import { ORGANS } from './organs';

/** Entities listed per organ; the totals come with them. */
const LISTED = 8;

/**
 * Hetionet's anatomy on a stylised body: choosing an organ, on the body or in the list,
 * shows the diseases that localise to it and the genes it expresses, ranked by PageRank.
 */
@Component({
  selector: 'app-atlas-page',
  imports: [
    Blank,
    BodyScene,
    CountPipe,
    EntityAvatar,
    NgIcon,
    RouterLink,
    TranslocoDirective,
    Working,
  ],
  templateUrl: './atlas-page.html',
  styleUrl: './atlas-page.scss',
})
export class AtlasPage {
  /** The organ shown, by key, kept in the URL. */
  readonly organ = input<string>();

  private readonly api = inject(GraphApi);
  private readonly router = inject(Router);

  protected readonly organs = ORGANS;
  protected readonly webgl = signal(true);
  protected readonly current = computed(
    () => ORGANS.find((organ) => organ.key === this.organ()) ?? null,
  );

  protected readonly details = rxResource({
    params: () => this.current()?.id,
    stream: ({ params: id }) =>
      forkJoin({
        diseases: this.api.neighbors('Anatomy', id, {
          rel_type: 'LOCALIZES',
          neighbor_label: 'Disease',
          limit: LISTED,
        }),
        genes: this.api.neighbors('Anatomy', id, {
          rel_type: 'EXPRESSES',
          neighbor_label: 'Gene',
          limit: LISTED,
        }),
      }),
  });

  /** Shows an organ, or hides it when it is already shown. */
  protected select(key: string): void {
    void this.router.navigate([], {
      queryParams: { organ: key === this.organ() ? null : key },
      queryParamsHandling: 'merge',
    });
  }
}
