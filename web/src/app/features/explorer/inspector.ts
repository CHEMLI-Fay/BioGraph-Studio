import { Clipboard } from '@angular/cdk/clipboard';
import { Component, computed, inject, input, output, signal } from '@angular/core';
import { rxResource } from '@angular/core/rxjs-interop';
import { MatTooltip } from '@angular/material/tooltip';
import { TranslocoDirective, TranslocoService } from '@jsverse/transloco';
import { NgIcon } from '@ng-icons/core';

import { GraphApi } from '../../core/graph-api';
import { labelStyle } from '../../core/labels';
import { Direction } from '../../core/models';
import { DIRECTION_ARROWS, formatValue, isLink } from '../../shared/format';
import { NodeData } from '../../shared/graph/graph-elements';
import { CountPipe } from '../../shared/numbers';
import { Term } from '../glossary/term';

/** Neighbours to load: one relationship type towards one label, or everything when empty. */
export interface ExpandFilter {
  type?: string;
  label?: string;
  direction?: Direction;
}

/** Shown elsewhere in the panel, or analysis results rather than facts about the entity. */
const HIDDEN_PROPERTIES = new Set(['id', 'name', 'component', 'community', 'pagerank']);

/**
 * Details of the selected node, floating beside the graph: its photograph, identity,
 * connections by relationship type (each one expandable on its own) and properties.
 */
@Component({
  selector: 'app-inspector',
  imports: [CountPipe, MatTooltip, NgIcon, Term, TranslocoDirective],
  templateUrl: './inspector.html',
  styleUrl: './inspector.scss',
})
export class Inspector {
  private readonly api = inject(GraphApi);
  private readonly clipboard = inject(Clipboard);
  private readonly transloco = inject(TranslocoService);

  readonly node = input.required<NodeData>();
  /** Relationships of the node drawn in the view. */
  readonly inView = input(0);
  readonly isRoot = input(false);
  /** Expanding is unavailable while a request runs or once the view is full. */
  readonly locked = input(false);

  readonly expand = output<ExpandFilter>();
  readonly explore = output<void>();
  readonly paths = output<void>();
  readonly details = output<void>();
  readonly remove = output<void>();
  readonly closed = output<void>();

  protected readonly arrows = DIRECTION_ARROWS;
  protected readonly labelStyle = labelStyle;

  protected readonly entity = rxResource({
    params: () => ({ label: this.node().label, id: this.node().entityId }),
    stream: ({ params }) => this.api.entity(params.label, params.id),
  });

  protected readonly style = computed(() => labelStyle(this.node().label));

  /** Relationship groups, each with its share of the largest one for the bar. */
  protected readonly relations = computed(() => {
    const relationships = this.entity.value()?.relationships ?? [];
    const largest = Math.max(1, ...relationships.map((relation) => relation.count));
    return relationships.map((relation) => ({ ...relation, share: relation.count / largest }));
  });

  protected readonly facts = computed(() =>
    Object.entries(this.entity.value()?.properties ?? {})
      .filter(([key]) => !HIDDEN_PROPERTIES.has(key))
      .map(([key, value]) => ({ key, value: formatValue(value), link: isLink(value) })),
  );

  protected readonly pagerank = computed(() => {
    const value = this.entity.value()?.properties['pagerank'];
    return typeof value === 'number' ? value : null;
  });

  protected readonly copied = signal(false);

  /**
   * The name of a type. The template reads its texts under the `inspector` prefix, which a
   * key of another section cannot escape, so it is translated here instead.
   */
  protected typeTitle(label: string): string {
    return this.transloco.translate(`types.${label}.title`);
  }

  protected copyId(): void {
    this.clipboard.copy(this.node().entityId);
    this.copied.set(true);
    setTimeout(() => this.copied.set(false), 1500);
  }
}
