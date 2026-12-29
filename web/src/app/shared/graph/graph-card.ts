import {
  Component,
  DestroyRef,
  ElementRef,
  afterRenderEffect,
  inject,
  input,
  untracked,
  viewChild,
} from '@angular/core';
import { Router } from '@angular/router';
import cytoscape, { Core, LayoutOptions, NodeSingular } from 'cytoscape';

import { Preferences } from '../../core/preferences';
import { Workspace } from '../../core/workspace';
import { GraphElements, NodeData } from './graph-elements';
import { canvasColors, graphStylesheet } from './graph-style';

/** Up to this many relationships, each shows its name; beyond, names show on hover. */
const NAMED_EDGES = 12;

/**
 * A small graph in a card, under an answer or a query result. Selecting an entity opens its
 * page in a new tab.
 */
@Component({
  selector: 'app-graph-card',
  template: `
    <figure>
      <div
        #canvas
        class="graph-canvas"
        role="img"
        [style.height.px]="height()"
        [attr.aria-label]="caption()"
      ></div>
      <figcaption>{{ caption() }}</figcaption>
    </figure>
  `,
  styles: `
    :host {
      display: block;
    }
    figure {
      margin: 0;
      overflow: hidden;
      border: 1px solid var(--border);
      border-radius: var(--radius-lg);
    }
    figcaption {
      padding: 8px 12px;
      border-top: 1px solid var(--border);
      background: var(--surface-sunken);
      color: var(--text-3);
      font-size: var(--text-sm);
    }
  `,
})
export class GraphCard {
  private readonly preferences = inject(Preferences);
  private readonly workspace = inject(Workspace);
  private readonly router = inject(Router);

  readonly elements = input.required<GraphElements>();
  readonly caption = input.required<string>();
  readonly height = input(240);

  private readonly container = viewChild.required<ElementRef<HTMLDivElement>>('canvas');
  private cy: Core | null = null;

  constructor() {
    afterRenderEffect(() => {
      const element = this.container().nativeElement;
      const elements = this.elements();
      untracked(() => this.draw(element, elements));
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
