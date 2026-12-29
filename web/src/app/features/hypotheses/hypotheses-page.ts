import { DecimalPipe } from '@angular/common';
import { Component, computed, inject, input } from '@angular/core';
import { rxResource, toSignal } from '@angular/core/rxjs-interop';
import { Router, RouterLink } from '@angular/router';
import { TranslocoDirective, TranslocoService } from '@jsverse/transloco';

import { GraphApi } from '../../core/graph-api';
import { EntityRef } from '../../core/models';
import { HypothesisFacts } from '../../shared/ai/insight';
import { InsightCard } from '../../shared/ai/insight-card';
import { EntityPicker } from '../../shared/entity-picker';
import { DownloadReport } from '../../shared/report/download-report';
import { Report } from '../../shared/report/report';
import { Blank } from '../../shared/state/blank';
import { Working } from '../../shared/state/working';

const CANDIDATES = 10;

/**
 * Three diseases to start from, named in the interface language. A page that opens on an
 * empty picker leaves the reader to guess what the graph holds; these are diseases with
 * enough known treatments for the ranking to say something.
 */
const EXAMPLES = [
  { key: 'alzheimer', id: 'DOID:10652' },
  { key: 'sclerosis', id: 'DOID:2377' },
  { key: 'diabetes', id: 'DOID:9352' },
];

/**
 * Repurposing hypotheses for a disease: compounds the graph connects to it by paths that
 * carry a pharmacological argument, ranked by the evidence behind them.
 *
 * The chosen disease lives in the URL, so a tab comes back on the same question. The
 * ranking downloads as a document, and the print stylesheet keeps the ranking and its
 * evidence for anyone who prints the page instead.
 */
@Component({
  selector: 'app-hypotheses-page',
  imports: [
    Blank,
    DecimalPipe,
    DownloadReport,
    EntityPicker,
    InsightCard,
    RouterLink,
    TranslocoDirective,
    Working,
  ],
  templateUrl: './hypotheses-page.html',
  styleUrl: './hypotheses-page.scss',
})
export class HypothesesPage {
  /** Bound from the query parameter: the disease identifier, such as DOID:10652. */
  readonly disease = input<string>();

  private readonly api = inject(GraphApi);
  private readonly router = inject(Router);
  private readonly transloco = inject(TranslocoService);
  private readonly lang = toSignal(this.transloco.langChanges$, {
    initialValue: this.transloco.getActiveLang(),
  });

  protected readonly result = rxResource({
    params: () => this.disease(),
    stream: ({ params }) => this.api.repurposing(params as string, CANDIDATES),
  });

  /** The picker's value: the loaded disease, so a reload shows the name and not an empty field. */
  protected readonly chosen = computed<EntityRef | null>(
    () => this.result.value()?.disease ?? null,
  );
  protected readonly best = computed(() => this.result.value()?.candidates[0]?.score ?? 1);
  protected readonly examples = EXAMPLES;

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

  /**
   * The ranking as a document: the candidates, then every line of evidence behind them.
   *
   * The evidence is flattened into a second table rather than nested under each
   * candidate, because that is the shape both formats can hold: a page of a PDF and a
   * sheet of a workbook are both grids, and a reader who wants to sort by path shape or
   * sum the paths can only do it on a flat table.
   */
  protected readonly report = computed<Report | null>(() => {
    const result = this.result.value();
    const rows = this.ranked();
    if (!result || !rows.length) {
      return null;
    }
    const column = (key: string, numeric = false) => ({
      title: this.text(`hypotheses.columns.${key}`),
      numeric,
    });
    return {
      title: this.text('hypotheses.title'),
      subject: result.disease.name,
      summary: this.text('hypotheses.scope', {
        disease: result.disease.name,
        known: result.known_treatments,
      }),
      sections: [
        {
          title: this.text('hypotheses.columns.ranking'),
          lead: this.text('hypotheses.lede'),
          table: {
            columns: [
              column('rank', true),
              column('compound'),
              column('score', true),
              column('shapes'),
            ],
            rows: rows.map(({ rank, candidate }) => [
              rank,
              candidate.compound.name,
              candidate.score,
              candidate.evidence.map((evidence) => evidence.metapath).join(' '),
            ]),
          },
        },
        {
          title: this.text('hypotheses.columns.evidence'),
          lead: this.text('hypotheses.columns.evidenceLead'),
          table: {
            columns: [
              column('rank', true),
              column('compound'),
              column('shape'),
              column('argument'),
              column('through'),
              column('paths', true),
            ],
            rows: rows.flatMap(({ rank, candidate }) =>
              candidate.evidence.map((evidence) => [
                rank,
                candidate.compound.name,
                evidence.metapath,
                evidence.description,
                evidence.examples.join(', '),
                evidence.paths,
              ]),
            ),
          },
        },
      ],
      caveat: this.text('hypotheses.caveat'),
    };
  });

  /** A text in the active language; reading `lang` makes the calling signal follow it. */
  private text(key: string, params?: Record<string, unknown>): string {
    this.lang();
    return this.transloco.translate(key, params);
  }

  protected choose(entity: { id: string } | null): void {
    void this.router.navigate([], { queryParams: entity ? { disease: entity.id } : {} });
  }

  /** The share of the best candidate's score, for the bar behind each row. */
  protected share(score: number): number {
    return Math.round((score / this.best()) * 100);
  }
}
