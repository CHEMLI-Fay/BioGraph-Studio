import { DecimalPipe, KeyValuePipe } from '@angular/common';
import { Component, computed, effect, inject, input, linkedSignal, signal } from '@angular/core';
import { rxResource } from '@angular/core/rxjs-interop';
import { MatButtonModule } from '@angular/material/button';
import { MatCardModule } from '@angular/material/card';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatPaginatorModule, PageEvent } from '@angular/material/paginator';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { MatSelectModule } from '@angular/material/select';
import { MatTableModule } from '@angular/material/table';
import { RouterLink } from '@angular/router';
import { NgIcon } from '@ng-icons/core';

import { describeError } from '../../core/errors';
import { GraphApi } from '../../core/graph-api';
import { labelStyle } from '../../core/labels';
import { Direction, RelationshipSummary } from '../../core/models';
import { Workspace } from '../../core/workspace';
import { EntityAvatar } from '../../shared/entity-avatar';
import {
  DIRECTION_ARROWS,
  DIRECTION_NAMES,
  formatProperties,
  formatValue,
  isLink,
} from '../../shared/format';
import { nodeId } from '../../shared/graph/graph-elements';
import { LabelBadge } from '../../shared/label-badge';

/** Properties already shown in the page header. */
const HEADER_PROPERTIES = new Set(['id', 'name']);

@Component({
  selector: 'app-entity-page',
  imports: [
    DecimalPipe,
    EntityAvatar,
    KeyValuePipe,
    LabelBadge,
    MatButtonModule,
    MatCardModule,
    MatFormFieldModule,
    MatPaginatorModule,
    MatProgressBarModule,
    MatSelectModule,
    MatTableModule,
    NgIcon,
    RouterLink,
  ],
  templateUrl: './entity-page.html',
  styleUrl: './entity-page.scss',
})
export class EntityPage {
  private readonly api = inject(GraphApi);
  private readonly workspace = inject(Workspace);
  private readonly tabId = this.workspace.activeId();

  /** Route parameters, bound by the router. */
  readonly label = input.required<string>();
  readonly id = input.required<string>();

  protected readonly describeError = describeError;
  protected readonly formatValue = formatValue;
  protected readonly formatProperties = formatProperties;
  protected readonly isLink = isLink;
  protected readonly directionNames = DIRECTION_NAMES;
  protected readonly directions: Direction[] = ['both', 'out', 'in'];

  protected readonly entity = rxResource({
    params: () => ({ label: this.label(), id: this.id() }),
    stream: ({ params }) => this.api.entity(params.label, params.id),
  });

  protected readonly style = computed(() => labelStyle(this.label()));
  /** Opens the path finder with this entity as the source. */
  protected readonly pathsQuery = computed(() => ({
    from: nodeId({ label: this.label(), id: this.id() }),
  }));
  protected readonly properties = computed(() =>
    Object.fromEntries(
      Object.entries(this.entity.value()?.properties ?? {}).filter(
        ([name]) => !HEADER_PROPERTIES.has(name),
      ),
    ),
  );
  protected readonly summary = computed(() =>
    [...(this.entity.value()?.relationships ?? [])].sort((a, b) => b.count - a.count),
  );
  protected readonly relTypes = computed(() => unique(this.summary().map((row) => row.type)));
  protected readonly neighborLabels = computed(() =>
    unique(this.summary().map((row) => row.neighbor_label)),
  );

  // Neighbour filters. They reset when another entity is opened.
  protected readonly direction = linkedSignal<string, Direction>({
    source: this.id,
    computation: () => 'both',
  });
  protected readonly relType = linkedSignal({ source: this.id, computation: () => '' });
  protected readonly neighborLabel = linkedSignal({ source: this.id, computation: () => '' });
  protected readonly pageSize = signal(25);
  /** Back to the first page whenever the entity or a filter changes. */
  protected readonly pageIndex = linkedSignal({
    source: () => [this.id(), this.direction(), this.relType(), this.neighborLabel()],
    computation: () => 0,
  });

  protected readonly neighbors = rxResource({
    params: () => ({
      label: this.label(),
      id: this.id(),
      direction: this.direction(),
      rel_type: this.relType() || undefined,
      neighbor_label: this.neighborLabel() || undefined,
      limit: this.pageSize(),
      offset: this.pageIndex() * this.pageSize(),
    }),
    stream: ({ params: { label, id, ...query } }) => this.api.neighbors(label, id, query),
  });
  protected readonly neighborColumns = ['relationship', 'neighbor', 'label', 'properties'];

  constructor() {
    // The tab is named after the entity once it is loaded.
    effect(() => {
      const item = this.entity.value();
      if (item) {
        this.workspace.describe(this.tabId, { title: item.name, label: item.label });
      }
    });
  }

  protected labelTitle(label: string): string {
    return labelStyle(label).title;
  }

  protected arrow(direction: Direction): string {
    return DIRECTION_ARROWS[direction];
  }

  protected directionName(direction: Direction): string {
    return DIRECTION_NAMES[direction];
  }

  protected applySummaryRow(row: RelationshipSummary): void {
    this.relType.set(row.type);
    this.neighborLabel.set(row.neighbor_label);
    this.direction.set(row.direction);
  }

  protected clearFilters(): void {
    this.relType.set('');
    this.neighborLabel.set('');
    this.direction.set('both');
  }

  protected page(event: PageEvent): void {
    this.pageSize.set(event.pageSize);
    this.pageIndex.set(event.pageIndex);
  }
}

function unique(values: string[]): string[] {
  return [...new Set(values)].sort();
}
