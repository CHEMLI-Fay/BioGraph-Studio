import { KeyValuePipe } from '@angular/common';
import { Component, computed, effect, inject, input, linkedSignal } from '@angular/core';
import { rxResource } from '@angular/core/rxjs-interop';
import { RouterLink } from '@angular/router';
import { TranslocoDirective } from '@jsverse/transloco';
import { NgIcon } from '@ng-icons/core';

import { GraphApi } from '../../core/graph-api';
import { labelStyle } from '../../core/labels';
import { Direction, EntityRef, RelationshipSummary } from '../../core/models';
import { Workspace } from '../../core/workspace';
import { BriefingFacts } from '../../shared/ai/insight';
import { InsightCard } from '../../shared/ai/insight-card';
import { EntityAvatar } from '../../shared/entity-avatar';
import {
  DIRECTION_ARROWS,
  NOT_A_FACT,
  formatProperties,
  formatValue,
  isLink,
} from '../../shared/format';
import { nodeId } from '../../shared/graph/graph-elements';
import { CountPipe } from '../../shared/numbers';
import { SimilarEntities } from '../../shared/similar-entities';

const PAGE_SIZE = 25;

/**
 * Everything the graph holds about one entity: its photograph and figures, its relationships
 * summed by type, direction and neighbour type, its properties, and a filtered, paginated
 * list of its neighbours. Selecting a summary row filters the list.
 */
@Component({
  selector: 'app-entity-page',
  imports: [
    CountPipe,
    EntityAvatar,
    InsightCard,
    KeyValuePipe,
    NgIcon,
    RouterLink,
    SimilarEntities,
    TranslocoDirective,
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

  protected readonly formatValue = formatValue;
  protected readonly formatProperties = formatProperties;
  protected readonly isLink = isLink;
  protected readonly arrows = DIRECTION_ARROWS;
  protected readonly directions: Direction[] = ['both', 'out', 'in'];

  protected readonly entity = rxResource({
    params: () => ({ label: this.label(), id: this.id() }),
    stream: ({ params }) => this.api.entity(params.label, params.id),
  });

  protected readonly passages = rxResource({
    params: () => ({ label: this.label(), id: this.id() }),
    stream: ({ params }) => this.api.passages(params.label, params.id),
  });

  protected readonly style = computed(() => labelStyle(this.label()));
  /** Opens the path finder with this entity as the source. */
  protected readonly pathsQuery = computed(() => ({
    from: nodeId({ label: this.label(), id: this.id() }),
  }));
  protected readonly properties = computed(() =>
    Object.fromEntries(
      Object.entries(this.entity.value()?.properties ?? {}).filter(
        ([name]) => !NOT_A_FACT.has(name),
      ),
    ),
  );
  /** The facts the assistant reads, kept stable so a reading survives a redraw. */
  protected readonly briefing = computed<BriefingFacts | undefined>(() => {
    const entity = this.entity.value();
    return entity ? { task: 'briefing', entity } : undefined;
  });
  protected readonly summary = computed(() =>
    [...(this.entity.value()?.relationships ?? [])].sort((a, b) => b.count - a.count),
  );
  /** The largest summary count, the full length of the summary bars. */
  protected readonly maxCount = computed(() =>
    Math.max(1, ...this.summary().map((row) => row.count)),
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
  protected readonly filtered = computed(
    () => !!this.relType() || !!this.neighborLabel() || this.direction() !== 'both',
  );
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
      limit: PAGE_SIZE,
      offset: this.pageIndex() * PAGE_SIZE,
    }),
    stream: ({ params: { label, id, ...query } }) => this.api.neighbors(label, id, query),
  });
  /** The rows shown and the total, for the pager: "26 to 50 of 1,234". */
  protected readonly range = computed(() => {
    const page = this.neighbors.value();
    const from = this.pageIndex() * PAGE_SIZE;
    return {
      from: page?.items.length ? from + 1 : 0,
      to: from + (page?.items.length ?? 0),
      total: page?.total ?? 0,
    };
  });

  constructor() {
    // The tab is named after the entity once it is loaded.
    effect(() => {
      const item = this.entity.value();
      if (item) {
        this.workspace.describe(this.tabId, { title: item.name, label: item.label });
      }
    });
  }

  /** Opens another entity's record in this tab, which keeps the back button meaningful. */
  protected openEntity(entity: EntityRef): void {
    this.workspace.open(`/entities/${entity.label}/${encodeURIComponent(entity.id)}`);
  }

  protected isSelected(row: RelationshipSummary): boolean {
    return (
      row.type === this.relType() &&
      row.neighbor_label === this.neighborLabel() &&
      row.direction === this.direction()
    );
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

  protected turnPage(step: number): void {
    this.pageIndex.update((index) => index + step);
  }
}

function unique(values: string[]): string[] {
  return [...new Set(values)].sort();
}
