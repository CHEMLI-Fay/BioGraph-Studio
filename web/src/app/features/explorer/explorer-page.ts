import { DecimalPipe } from '@angular/common';
import {
  Component,
  DestroyRef,
  ElementRef,
  afterNextRender,
  computed,
  effect,
  inject,
  input,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatButtonToggleModule } from '@angular/material/button-toggle';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { MatSelectModule } from '@angular/material/select';
import { MatTooltipModule } from '@angular/material/tooltip';
import { RouterLink } from '@angular/router';
import cytoscape, { Core, NodeSingular, StylesheetJson } from 'cytoscape';
import { Observable, Subscription, forkJoin } from 'rxjs';

import { describeError } from '../../core/errors';
import { GraphApi } from '../../core/graph-api';
import { LABELS, LABEL_STYLES, LabelStyle } from '../../core/labels';
import { EntityRef } from '../../core/models';
import { Theme } from '../../core/theme';
import { LabelBadge } from '../../shared/label-badge';
import { NodeData, missingElements, neighborElements, toNode } from './graph-elements';
import { ShapeIcon } from './shape-icon';

/** Beyond this, layout and rendering slow down noticeably in the browser. */
const MAX_NODES = 400;

interface Selection {
  node: NodeData;
  loaded: number;
  total: number | null;
}

/** Theme colours resolved for the canvas, which cannot read CSS variables. */
interface CanvasColors {
  dark: boolean;
  surface: string;
  text: string;
  accent: string;
  edge: string;
}

function stylesheet(colors: CanvasColors): StylesheetJson {
  return [
    {
      selector: 'node',
      style: {
        shape: 'data(shape)' as never,
        width: 24,
        height: 24,
        label: 'data(name)',
        'font-size': 10,
        color: colors.text,
        'text-valign': 'bottom',
        'text-margin-y': 4,
        'text-max-width': '120px',
        'text-wrap': 'ellipsis',
        'text-outline-color': colors.surface,
        'text-outline-width': 2,
        // A surface-coloured ring keeps overlapping nodes distinct.
        'border-width': 2,
        'border-color': colors.surface,
      },
    },
    // Node colours by label, in the step that suits the current surface.
    ...Object.entries(LABEL_STYLES).map(([label, style]) => ({
      selector: `node[label = "${label}"]`,
      style: { 'background-color': style.hex[colors.dark ? 1 : 0] },
    })),
    {
      selector: 'node.root',
      style: { width: 36, height: 36, 'font-size': 12, 'font-weight': 'bold' },
    },
    { selector: 'node:selected', style: { 'border-color': colors.accent, 'border-width': 4 } },
    {
      selector: 'edge',
      style: {
        width: 1.5,
        'line-color': colors.edge,
        'curve-style': 'bezier',
        'target-arrow-color': colors.edge,
        'arrow-scale': 0.8,
      },
    },
    { selector: 'edge[?directed]', style: { 'target-arrow-shape': 'triangle' } },
    {
      selector: 'edge.highlighted',
      style: { 'line-color': colors.accent, 'target-arrow-color': colors.accent, width: 2 },
    },
    {
      // Relationship names appear on hover only: dozens of labels at once are unreadable.
      selector: 'edge.hovered',
      style: {
        'line-color': colors.accent,
        'target-arrow-color': colors.accent,
        width: 3,
        label: 'data(type)',
        'font-size': 9,
        color: colors.accent,
        'text-rotation': 'autorotate',
        'text-outline-color': colors.surface,
        'text-outline-width': 2,
      },
    },
  ];
}

@Component({
  selector: 'app-explorer-page',
  imports: [
    DecimalPipe,
    LabelBadge,
    MatButtonModule,
    MatButtonToggleModule,
    MatFormFieldModule,
    MatIconModule,
    MatProgressBarModule,
    MatSelectModule,
    MatTooltipModule,
    RouterLink,
    ShapeIcon,
  ],
  templateUrl: './explorer-page.html',
  styleUrl: './explorer-page.scss',
})
export class ExplorerPage {
  private readonly api = inject(GraphApi);
  private readonly theme = inject(Theme);

  /** Route parameters: the entity the exploration starts from. */
  readonly label = input.required<string>();
  readonly id = input.required<string>();

  protected readonly labels = LABELS;
  protected readonly labelStyles = LABEL_STYLES;
  protected readonly maxNodes = MAX_NODES;

  protected readonly loading = signal(false);
  protected readonly error = signal<string | null>(null);
  protected readonly root = signal<EntityRef | null>(null);
  protected readonly rootId = computed(() => {
    const root = this.root();
    return root ? toNode(root).id : null;
  });
  protected readonly selection = signal<Selection | null>(null);
  protected readonly counts = signal({ nodes: 0, edges: 0 });
  protected readonly legend = signal<[string, LabelStyle][]>([]);
  protected readonly full = signal(false);

  /** Expansion settings: neighbours added per expansion, optionally of a single label. */
  protected readonly pageSize = signal(25);
  protected readonly expandLabel = signal('');

  private readonly container = viewChild.required<ElementRef<HTMLDivElement>>('canvas');
  private cy: Core | null = null;
  /** Neighbours already loaded per node and filter, so each expansion fetches the next page. */
  private readonly loaded = new Map<string, { loaded: number; total: number }>();
  private request: Subscription | null = null;

  constructor() {
    afterNextRender(() => {
      this.cy = cytoscape({
        container: this.container().nativeElement,
        style: stylesheet(this.canvasColors()),
        minZoom: 0.2,
        maxZoom: 3,
      });
      this.cy.on('tap', 'node', (event) => this.select(event.target as NodeSingular));
      this.cy.on('dbltap', 'node', (event) => this.expand(event.target as NodeSingular));
      this.cy.on('mouseover', 'edge', (event) => event.target.addClass('hovered'));
      this.cy.on('mouseout', 'edge', (event) => event.target.removeClass('hovered'));
      this.cy.on('tap', (event) => {
        if (event.target === this.cy) {
          this.clearSelection();
        }
      });
      this.start(untracked(this.label), untracked(this.id));
    });

    // Switching theme changes the CSS colours the canvas was drawn with.
    effect(() => {
      this.theme.mode();
      this.cy?.style(stylesheet(this.canvasColors()));
    });

    // Opening another entity from the panel restarts the exploration there.
    effect(() => {
      const [label, id] = [this.label(), this.id()];
      if (this.cy) {
        untracked(() => this.start(label, id));
      }
    });

    inject(DestroyRef).onDestroy(() => {
      this.request?.unsubscribe();
      this.cy?.destroy();
    });
  }

  /** The canvas element's own CSS colours (see .canvas), as computed for the current theme. */
  private canvasColors(): CanvasColors {
    const style = getComputedStyle(this.container().nativeElement);
    return {
      dark: this.theme.mode() === 'dark',
      surface: style.backgroundColor,
      text: style.color,
      accent: style.accentColor,
      edge: style.borderTopColor,
    };
  }

  protected restart(): void {
    this.start(this.label(), this.id());
  }

  protected fit(): void {
    this.cy?.animate({ fit: { eles: this.cy.elements(), padding: 40 } }, { duration: 300 });
  }

  protected relayout(): void {
    this.runLayout();
  }

  protected expandSelected(): void {
    const selected = this.selection();
    if (selected && this.cy) {
      this.expand(this.cy.getElementById(selected.node.id) as NodeSingular);
    }
  }

  protected removeSelected(): void {
    const selected = this.selection();
    if (!selected || !this.cy || selected.node.id === this.rootId()) {
      return;
    }
    this.cy.getElementById(selected.node.id).remove();
    // Drop nodes left without any edge, except the root.
    this.cy
      .nodes()
      .filter((node) => node.degree(false) === 0 && node.id() !== this.rootId())
      .remove();
    this.clearSelection();
    this.refreshStats();
  }

  private start(label: string, id: string): void {
    this.cy?.elements().remove();
    this.loaded.clear();
    this.clearSelection();
    this.root.set(null);
    this.load(
      forkJoin([
        this.api.entity(label, id),
        this.api.neighbors(label, id, {
          limit: this.pageSize(),
          neighbor_label: this.expandLabel() || undefined,
        }),
      ]),
      ([entity, page]) => {
        const ref = { label: entity.label, id: entity.id, name: entity.name };
        this.root.set(ref);
        this.loaded.set(this.loadKey(toNode(ref).id), {
          loaded: page.items.length,
          total: page.total,
        });
        this.add(neighborElements(ref, page.items));
        this.cy?.getElementById(toNode(ref).id).addClass('root');
        this.select(this.cy!.getElementById(toNode(ref).id) as NodeSingular);
      },
    );
  }

  private expand(node: NodeSingular): void {
    if (this.loading() || this.full()) {
      return;
    }
    const data = node.data() as NodeData;
    const key = this.loadKey(data.id);
    const progress = this.loaded.get(key);
    if (progress && progress.loaded >= progress.total) {
      return;
    }
    const center = { label: data.label, id: data.entityId, name: data.name };
    this.load(
      this.api.neighbors(data.label, data.entityId, {
        limit: this.pageSize(),
        offset: progress?.loaded ?? 0,
        neighbor_label: this.expandLabel() || undefined,
      }),
      (page) => {
        this.loaded.set(key, {
          loaded: (progress?.loaded ?? 0) + page.items.length,
          total: page.total,
        });
        this.add(neighborElements(center, page.items), node.position());
        this.select(node);
      },
    );
  }

  private load<T>(request: Observable<T>, onLoad: (value: T) => void): void {
    this.request?.unsubscribe();
    this.loading.set(true);
    this.error.set(null);
    this.request = request.subscribe({
      next: (value) => {
        onLoad(value);
        this.loading.set(false);
      },
      error: (error: unknown) => {
        this.error.set(describeError(error));
        this.loading.set(false);
      },
    });
  }

  /** New nodes start on a ring around `origin` (the expanded node), so the layout only refines. */
  private add(elements: ReturnType<typeof neighborElements>, origin = { x: 0, y: 0 }): void {
    const cy = this.cy;
    if (!cy) {
      return;
    }
    const existing = new Set(cy.elements().map((element) => element.id()));
    const fresh = missingElements(existing, elements);
    const room = MAX_NODES - cy.nodes().length;
    const nodes = fresh.nodes.slice(0, Math.max(room, 0));
    const allowed = new Set([...existing, ...nodes.map((node) => node.id)]);
    const edges = fresh.edges.filter(
      (edge) => allowed.has(edge.source) && allowed.has(edge.target),
    );
    // On the first load the root comes first and takes the centre.
    const centred = existing.size === 0 ? 1 : 0;
    const ringSize = Math.max(nodes.length - centred, 1);
    cy.add([
      ...nodes.map((data, index) => {
        const angle = (2 * Math.PI * (index - centred)) / ringSize;
        const radius = index < centred ? 0 : 120;
        const position = {
          x: origin.x + radius * Math.cos(angle),
          y: origin.y + radius * Math.sin(angle),
        };
        return { group: 'nodes' as const, data, position };
      }),
      ...edges.map((data) => ({ group: 'edges' as const, data })),
    ]);
    this.full.set(cy.nodes().length >= MAX_NODES);
    this.refreshStats();
    this.runLayout();
  }

  private runLayout(): void {
    this.cy
      ?.layout({
        name: 'cose',
        animate: true,
        animationDuration: 400,
        randomize: false,
        fit: true,
        padding: 40,
        nodeDimensionsIncludeLabels: true,
        idealEdgeLength: () => 90,
        nodeRepulsion: () => 12_000,
      })
      .run();
  }

  private select(node: NodeSingular): void {
    const cy = this.cy;
    if (!cy || node.empty()) {
      return;
    }
    cy.elements().unselect();
    cy.edges().removeClass('highlighted');
    node.select();
    node.connectedEdges().addClass('highlighted');
    const data = node.data() as NodeData;
    const progress = this.loaded.get(this.loadKey(data.id));
    this.selection.set({
      node: data,
      loaded: progress?.loaded ?? 0,
      total: progress?.total ?? null,
    });
  }

  private clearSelection(): void {
    this.cy?.elements().unselect();
    this.cy?.edges().removeClass('highlighted');
    this.selection.set(null);
  }

  private refreshStats(): void {
    const cy = this.cy;
    if (!cy) {
      return;
    }
    this.counts.set({ nodes: cy.nodes().length, edges: cy.edges().length });
    const present = new Set(cy.nodes().map((node) => node.data('label') as string));
    this.legend.set(Object.entries(LABEL_STYLES).filter(([label]) => present.has(label)));
  }

  /** Progress is tracked per node and per label filter: each filter pages independently. */
  private loadKey(nodeId: string): string {
    return `${nodeId}|${this.expandLabel()}`;
  }
}
