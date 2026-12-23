import { DIALOG_DATA, DialogRef } from '@angular/cdk/dialog';
import { Component, computed, inject } from '@angular/core';
import { rxResource } from '@angular/core/rxjs-interop';
import { Router } from '@angular/router';
import { TranslocoDirective } from '@jsverse/transloco';
import { NgIcon } from '@ng-icons/core';

import { DATA_SOURCES } from '../../core/credits';
import { GraphApi } from '../../core/graph-api';
import { labelStyle } from '../../core/labels';
import { EntityRef, MetaedgeCount } from '../../core/models';
import { Workspace } from '../../core/workspace';
import { CountPipe } from '../../shared/numbers';
import { dismiss } from '../../shared/overlay';
import { Term } from '../glossary/term';

export interface TypeSheetData {
  label: string;
  count: number | null;
  metaedges: MetaedgeCount[];
}

/**
 * A side sheet about one label: what it is, where its data comes from, its most central
 * entities and the relationships it takes part in. Opened from the start page.
 */
@Component({
  selector: 'app-type-sheet',
  imports: [CountPipe, NgIcon, Term, TranslocoDirective],
  templateUrl: './type-sheet.html',
  styleUrl: './type-sheet.scss',
})
export class TypeSheet {
  protected readonly data = inject<TypeSheetData>(DIALOG_DATA);
  private readonly ref = inject(DialogRef);
  private readonly api = inject(GraphApi);
  private readonly router = inject(Router);
  private readonly workspace = inject(Workspace);

  protected readonly style = labelStyle(this.data.label);
  protected readonly sources = DATA_SOURCES[this.data.label] ?? [];
  protected readonly labelStyle = labelStyle;

  protected readonly ranking = rxResource({
    stream: () => this.api.rankings(this.data.label, 8),
  });
  protected readonly topScore = computed(() => this.ranking.value()?.[0]?.score ?? 1);

  /** Relationships with this label at either end, largest first. */
  protected readonly connections = computed(() =>
    this.data.metaedges
      .filter((edge) => edge.source === this.data.label || edge.target === this.data.label)
      .sort((a, b) => b.count - a.count)
      .slice(0, 8)
      .map((edge) => ({
        type: edge.type,
        outgoing: edge.source === this.data.label,
        other: edge.source === this.data.label ? edge.target : edge.source,
        count: edge.count,
      })),
  );

  protected close(): void {
    dismiss(this.ref);
  }

  protected explore(entity: EntityRef): void {
    this.go(['/explore', entity.label, entity.id]);
  }

  private go(commands: string[]): void {
    dismiss(this.ref);
    this.workspace.open(this.router.serializeUrl(this.router.createUrlTree(commands)));
  }
}
