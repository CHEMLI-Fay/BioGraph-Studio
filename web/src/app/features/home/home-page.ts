import { DecimalPipe } from '@angular/common';
import { Component, computed, inject, signal } from '@angular/core';
import { rxResource } from '@angular/core/rxjs-interop';
import { MatButtonToggleModule } from '@angular/material/button-toggle';
import { MatCardModule } from '@angular/material/card';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { MatTableModule } from '@angular/material/table';
import { RouterLink } from '@angular/router';

import { describeError } from '../../core/errors';
import { GraphApi } from '../../core/graph-api';
import { LABEL_STYLES } from '../../core/labels';
import { LabelBadge } from '../../shared/label-badge';

@Component({
  selector: 'app-home-page',
  imports: [
    DecimalPipe,
    LabelBadge,
    MatButtonToggleModule,
    MatCardModule,
    MatProgressBarModule,
    MatTableModule,
    RouterLink,
  ],
  templateUrl: './home-page.html',
  styleUrl: './home-page.scss',
})
export class HomePage {
  private readonly api = inject(GraphApi);
  protected readonly describeError = describeError;

  protected readonly schema = rxResource({ stream: () => this.api.schema() });

  /** Labels by node count, largest first. */
  protected readonly labelCounts = computed(() =>
    [...(this.schema.value()?.labels ?? [])].sort((a, b) => b.count - a.count),
  );
  protected readonly totals = computed(() => {
    const schema = this.schema.value();
    return {
      nodes: schema?.labels.reduce((sum, row) => sum + row.count, 0) ?? 0,
      relationships: schema?.metaedges.reduce((sum, row) => sum + row.count, 0) ?? 0,
    };
  });

  protected readonly rankingLabels = ['', 'Gene', 'Compound', 'Disease', 'Anatomy', 'Pathway'];
  protected readonly rankingLabel = signal('');
  protected readonly rankings = rxResource({
    params: () => this.rankingLabel(),
    stream: ({ params }) => this.api.rankings(params || undefined, 15),
  });
  protected readonly columns = ['rank', 'name', 'label', 'score'];

  protected title(label: string): string {
    return label ? LABEL_STYLES[label].title : 'All';
  }
}
