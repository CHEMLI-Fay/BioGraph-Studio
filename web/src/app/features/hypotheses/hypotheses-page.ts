import { DecimalPipe } from '@angular/common';
import { Component, computed, inject, input } from '@angular/core';
import { rxResource } from '@angular/core/rxjs-interop';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { Router, RouterLink } from '@angular/router';
import { TranslocoDirective } from '@jsverse/transloco';
import { NgIcon } from '@ng-icons/core';

import { GraphApi } from '../../core/graph-api';
import { EntityRef } from '../../core/models';
import { HypothesisFacts } from '../../shared/ai/insight';
import { InsightCard } from '../../shared/ai/insight-card';
import { EntityPicker } from '../../shared/entity-picker';

const CANDIDATES = 10;

/**
 * Repurposing hypotheses for a disease: compounds the graph connects to it by paths that
 * carry a pharmacological argument, ranked by the evidence behind them.
 *
 * The chosen disease lives in the URL, so a tab comes back on the same question, and the
 * page prints as a report (the print stylesheet keeps the ranking and the evidence only).
 */
@Component({
  selector: 'app-hypotheses-page',
  imports: [
    DecimalPipe,
    EntityPicker,
    InsightCard,
    MatProgressBarModule,
    NgIcon,
    RouterLink,
    TranslocoDirective,
  ],
  templateUrl: './hypotheses-page.html',
  styleUrl: './hypotheses-page.scss',
})
export class HypothesesPage {
  /** Bound from the query parameter: the disease identifier, such as DOID:10652. */
  readonly disease = input<string>();

  private readonly api = inject(GraphApi);
  private readonly router = inject(Router);

  protected readonly result = rxResource({
    params: () => this.disease(),
    stream: ({ params }) => this.api.repurposing(params as string, CANDIDATES),
  });

  /** The picker's value: the loaded disease, so a reload shows the name and not an empty field. */
  protected readonly chosen = computed<EntityRef | null>(
    () => this.result.value()?.disease ?? null,
  );
  protected readonly best = computed(() => this.result.value()?.candidates[0]?.score ?? 1);

  /**
   * The ranking with, for each row, the facts the assistant would read. They are built
   * once per report so that a reading stays attached to the candidate it was asked about.
   */
  protected readonly ranked = computed(() => {
    const report = this.result.value();
    return (report?.candidates ?? []).map((candidate, index) => ({
      candidate,
      rank: index + 1,
      facts: {
        task: 'hypothesis',
        disease: report!.disease.name,
        known_treatments: report!.known_treatments,
        rank: index + 1,
        candidate,
      } satisfies HypothesisFacts,
    }));
  });

  protected choose(entity: EntityRef | null): void {
    void this.router.navigate([], { queryParams: entity ? { disease: entity.id } : {} });
  }

  /** The share of the best candidate's score, for the bar behind each row. */
  protected share(score: number): number {
    return Math.round((score / this.best()) * 100);
  }

  protected print(): void {
    window.print();
  }
}
