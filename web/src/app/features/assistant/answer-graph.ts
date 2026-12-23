import {
  Component,
  DestroyRef,
  ElementRef,
  afterRenderEffect,
  computed,
  inject,
  input,
  untracked,
  viewChild,
} from '@angular/core';
import { Router } from '@angular/router';
import { TranslocoDirective } from '@jsverse/transloco';
import cytoscape, { Core, LayoutOptions, NodeSingular } from 'cytoscape';

import { Preferences } from '../../core/preferences';
import { Workspace } from '../../core/workspace';
import {
  EdgeData,
  GraphElements,
  NodeData,
  parseNodeId,
  toNode,
} from '../../shared/graph/graph-elements';
import { canvasColors, graphStylesheet } from '../../shared/graph/graph-style';
import { citedKeys } from './answer-text';
import { GraphNode, Subgraph } from './conversations';

/** Up to this many relationships, each shows its name; beyond, names show on hover. */
const NAMED_EDGES = 12;

/**
 * The entities an answer cites and the relationships between them that its tool calls
 * returned, or null when none of them are related. An entity related to no other is left
 * out: the text already shows it.
 */
export function citedGraph(
  answer: string,
  graph: Subgraph,
  entities: ReadonlyMap<string, GraphNode>,
): GraphElements | null {
  const cited = citedKeys(answer);
  const nodes = new Map<string, NodeData>();
  const edges = new Map<string, EdgeData>();
  for (const edge of graph.edges) {
    const [start, end] = [parseNodeId(edge.source), parseNodeId(edge.target)];
    if (!start || !end || edge.source === edge.target) {
      continue;
    }
    if (!cited.has(edge.source) || !cited.has(edge.target)) {
      continue;
    }
    for (const [key, entity] of [
      [edge.source, start],
      [edge.target, end],
    ] as const) {
      nodes.set(key, toNode({ ...entity, name: entities.get(key)?.name ?? entity.id }));
    }
    // A symmetric relationship reached from both of its ends is drawn once.
    const [source, target] = edge.directed
      ? [edge.source, edge.target]
      : [edge.source, edge.target].sort();
    const id = `${source}|${edge.type}|${target}`;
    edges.set(id, { id, source, target, type: edge.type, directed: edge.directed });
  }
  return edges.size ? { nodes: [...nodes.values()], edges: [...edges.values()] } : null;
}

/** The graph under an answer. Selecting an entity opens its page in a new tab. */
@Component({
  selector: 'app-answer-graph',
  imports: [TranslocoDirective],
  template: `
    @if (elements()) {
      <figure *transloco="let t">
        <div #canvas class="graph-canvas" role="img" [attr.aria-label]="t('assistant.graph')"></div>
        <figcaption>{{ t('assistant.graph') }}</figcaption>
      </figure>
    }
  `,
  styles: `
    :host {
      display: block;
    }
    figure {
      margin: 16px 0 0;
      overflow: hidden;
      border: 1px solid var(--border);
      border-radius: var(--radius-lg);
    }
    .graph-canvas {
      height: 240px;
    }
    figcaption {
      padding: 8px 12px;
      border-top: 1px solid var(--border);
      background: var(--surface-sunken);
      color: var(--text-3);
      font-size: 12px;
    }
  `,
})
export class AnswerGraph {
  private readonly preferences = inject(Preferences);
  private readonly workspace = inject(Workspace);
  private readonly router = inject(Router);

  readonly answer = input.required<string>();
  readonly graph = input.required<Subgraph>();
  readonly entities = input.required<ReadonlyMap<string, GraphNode>>();

  protected readonly elements = computed(
    () => citedGraph(this.answer(), this.graph(), this.entities()),
    // The entities of the conversation change with every answer: redraw only on a change.
    { equal: (a, b) => JSON.stringify(a) === JSON.stringify(b) },
  );

  private readonly container = viewChild<ElementRef<HTMLDivElement>>('canvas');
  private cy: Core | null = null;

  constructor() {
    afterRenderEffect(() => {
      const element = this.container()?.nativeElement;
      const elements = this.elements();
      if (element && elements) {
        untracked(() => this.draw(element, elements));
      }
    });
    // Switching theme changes the colours the canvas was drawn with.
    afterRenderEffect(() => {
      this.preferences.mode();
      untracked(() => this.restyle());
    });
    inject(DestroyRef).onDestroy(() => this.cy?.destroy());
  }

  private draw(container: HTMLDivElement, elements: GraphElements): void {
    if (this.cy?.container() !== container) {
      this.cy?.destroy();
      this.cy = this.createGraph(container);
    }
    const cy = this.cy;
    cy.elements().remove();
    cy.add([
      ...elements.nodes.map((data) => ({ group: 'nodes' as const, data })),
      ...elements.edges.map((data) => ({ group: 'edges' as const, data, selectable: false })),
    ]);
    this.restyle();
    // The card is wide and low: spreading the entities over a box of that shape, grown with
    // their number, keeps the names readable instead of shrinking a round drawing.
    const spread = Math.sqrt(elements.nodes.length);
    cy.layout({
      name: 'cose',
      animate: false,
      nodeDimensionsIncludeLabels: true,
      idealEdgeLength: () => 90,
      nodeRepulsion: () => 14_000,
      gravity: 0.4,
      padding: 28,
      boundingBox: { x1: 0, y1: 0, w: 150 * spread, h: 45 * spread },
    } as LayoutOptions).run();
  }

  private createGraph(container: HTMLDivElement): Core {
    // The card scrolls with the conversation: no zooming or panning under the wheel.
    const cy = cytoscape({
      container,
      // Two or three entities would otherwise be enlarged to fill the card.
      maxZoom: 1.25,
      userZoomingEnabled: false,
      userPanningEnabled: false,
      boxSelectionEnabled: false,
    });
    cy.on('tap', 'node', (event) => {
      const node = (event.target as NodeSingular).data() as NodeData;
      const url = this.router.serializeUrl(
        this.router.createUrlTree(['/entities', node.label, node.entityId]),
      );
      this.workspace.open(url, { newTab: true });
    });
    cy.on('mouseover', 'node', () => (container.style.cursor = 'pointer'));
    cy.on('mouseout', 'node', () => (container.style.cursor = ''));
    cy.on('mouseover', 'edge', (event) => event.target.addClass('hovered'));
    cy.on('mouseout', 'edge', (event) => event.target.removeClass('hovered'));
    return cy;
  }

  private restyle(): void {
    const container = this.cy?.container();
    if (this.cy && container) {
      const colors = canvasColors(container, this.preferences.mode() === 'dark');
      const edgeLabels = this.cy.edges().length <= NAMED_EDGES;
      this.cy.style(graphStylesheet(colors, { edgeLabels }));
    }
  }
}
