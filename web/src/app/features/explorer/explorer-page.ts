import { CdkDrag, CdkDragEnd, CdkDragHandle } from '@angular/cdk/drag-drop';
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
import { MatDividerModule } from '@angular/material/divider';
import { MatMenuModule, MatMenuTrigger } from '@angular/material/menu';
import { MatTooltip } from '@angular/material/tooltip';
import { Router } from '@angular/router';
import { TranslocoDirective, TranslocoService } from '@jsverse/transloco';
import { NgIcon } from '@ng-icons/core';
import cytoscape, { Core, EventObject, Layouts, LayoutOptions, NodeSingular } from 'cytoscape';
import { Observable, Subscription, forkJoin } from 'rxjs';

import { GraphApi } from '../../core/graph-api';
import { LABELS, LABEL_STYLES } from '../../core/labels';
import { Direction, EntityRef, NeighborQuery } from '../../core/models';
import { ExpansionSize, Preferences } from '../../core/preferences';
import { Workspace } from '../../core/workspace';
import { EntityAvatar } from '../../shared/entity-avatar';
import {
  EdgeData,
  GraphElements,
  NodeData,
  Position,
  missingElements,
  neighborElements,
  nodeId,
  toNode,
} from '../../shared/graph/graph-elements';
import { canvasColors, graphStylesheet } from '../../shared/graph/graph-style';
import { CountPipe } from '../../shared/numbers';
import { Term } from '../glossary/term';
import { GraphScene } from './graph-scene';
import { ExpandFilter, Inspector } from './inspector';
import { SceneGraph, SceneSource, sceneFrom } from './scene-graph';

/** Beyond this, layout and rendering slow down noticeably in the browser. */
const MAX_NODES = 400;
/** Entities the scene draws at most: beyond this, depth stops reading as depth. */
const MAX_IN_SPACE = 150;
const SAVE_DELAY_MS = 400;
const NOTICE_MS = 2800;
/** Spacing of the dot grid at zoom 1, in pixels. */
const GRID = 24;

export type LayoutName = 'organic' | 'radial' | 'grouped';

interface Progress {
  loaded: number;
  total: number;
}

/** The set with `value` added, or without it when it was already there. */
function toggled(values: ReadonlySet<string>, value: string): ReadonlySet<string> {
  const next = new Set(values);
  if (!next.delete(value)) {
    next.add(value);
  }
  return next;
}

/** An entity of a saved canvas: its reference, plus the importance the filters rank it by. */
interface SavedNode extends EntityRef {
  importance?: number;
}

/** What a tab keeps of an exploration to restore it exactly, saved with the workspace. */
interface ExplorerState {
  root: string;
  nodes: SavedNode[];
  edges: EdgeData[];
  positions: Record<string, Position>;
  loaded: [string, Progress][];
  hidden: string[];
  hiddenTypes?: string[];
  keep?: number;
  direction?: Direction;
  expandLabel?: string;
  filtersFolded?: boolean;
  inSpace?: boolean;
  layout: LayoutName;
  viewport: { zoom: number; pan: Position };
  selected: string | null;
  legend: Position;
}

/**
 * The graph as a workspace: a canvas filling the tab, with floating widgets around it.
 * Double-click expands a node, right-click opens its actions, the inspector shows the
 * selection, and the toolbar zooms, lays out and switches to space. The filters panel stays
 * open beside the canvas: it says what is drawn, hides a kind of entity, a kind of link or
 * the entities below the importance kept, and sets what the next expansion asks for. The
 * whole view is saved with its tab, so it comes back as it was left.
 */
@Component({
  selector: 'app-explorer-page',
  imports: [
    CdkDrag,
    CdkDragHandle,
    CountPipe,
    EntityAvatar,
    GraphScene,
    Inspector,
    MatDividerModule,
    MatMenuModule,
    MatTooltip,
    NgIcon,
    Term,
    TranslocoDirective,
  ],
  templateUrl: './explorer-page.html',
  styleUrl: './explorer-page.scss',
  host: { '(keydown)': 'onKeydown($event)' },
})
export class ExplorerPage {
  private readonly api = inject(GraphApi);
  private readonly router = inject(Router);
  private readonly preferences = inject(Preferences);
  private readonly workspace = inject(Workspace);
  private readonly transloco = inject(TranslocoService);
  /** The tab this view belongs to, fixed at creation. */
  private readonly tabId = this.workspace.activeId();

  /** Route parameters: the entity the exploration starts from. */
  readonly label = input.required<string>();
  readonly id = input.required<string>();
  /** Query parameter limiting the first expansion to one label. */
  readonly withLabel = input<string | undefined>(undefined, { alias: 'with' });

  protected readonly labels = LABELS;
  protected readonly labelStyles = LABEL_STYLES;
  protected readonly sizes: ExpansionSize[] = [10, 25, 50];
  protected readonly layouts: LayoutName[] = ['organic', 'radial', 'grouped'];
  protected readonly expansion = this.preferences.expansion;

  protected readonly loading = signal(false);
  protected readonly error = signal<string | null>(null);
  protected readonly notice = signal<string | null>(null);
  protected readonly root = signal<EntityRef | null>(null);
  protected readonly rootId = computed(() => {
    const root = this.root();
    return root ? nodeId(root) : null;
  });
  protected readonly selected = signal<NodeData | null>(null);
  protected readonly selectedInView = signal(0);
  /** Kinds of entity on the canvas and how many of each, for the filters. */
  protected readonly legend = signal<{ label: string; count: number }[]>([]);
  /** Kinds of link on the canvas and how many of each, for the filters. */
  protected readonly linkLegend = signal<{ type: string; count: number }[]>([]);
  protected readonly counts = signal({ nodes: 0, edges: 0 });
  /** What the filters leave on screen, which is what the panel reports. */
  protected readonly visible = signal({ nodes: 0, edges: 0 });
  protected readonly hiddenLabels = signal<ReadonlySet<string>>(new Set());
  protected readonly hiddenTypes = signal<ReadonlySet<string>>(new Set());
  /** Share of the entities to keep, most important first; 100 keeps every one. */
  protected readonly keep = signal(100);
  /** Which way the next expansion follows relationships. */
  protected readonly direction = signal<Direction>('both');
  protected readonly directions: Direction[] = ['both', 'out', 'in'];
  protected readonly filtersFolded = signal(false);
  /** True while the graph is shown in space instead of on the canvas. */
  protected readonly inSpace = signal(false);
  /** The entities and relationships the scene draws, rebuilt whenever the canvas changes. */
  protected readonly scene = signal<SceneGraph>({ nodes: [], edges: [] });
  /** Entities the scene left out because the canvas holds more than it draws. */
  protected readonly sceneLeftOut = signal(0);
  protected readonly dark = computed(() => this.preferences.mode() === 'dark');
  protected readonly reducedMotion = this.preferences.reducedMotion;
  protected readonly layoutName = signal<LayoutName>('organic');
  /** Label expansions are limited to, or empty for every label. */
  protected readonly expandLabel = signal('');

  /** True once anything is filtered, so the panel can offer to undo it in one click. */
  protected readonly filtered = computed(
    () =>
      this.hiddenLabels().size > 0 ||
      this.hiddenTypes().size > 0 ||
      this.keep() < 100 ||
      this.direction() !== 'both' ||
      this.expandLabel() !== '',
  );
  protected readonly zoom = signal(1);
  protected readonly zoomPercent = computed(() => Math.round(this.zoom() * 100));
  protected readonly full = signal(false);
  protected readonly legendPosition = signal<Position>({ x: 0, y: 0 });
  protected readonly menuNode = signal<NodeData | null>(null);
  protected readonly menuAt = signal<Position>({ x: 0, y: 0 });

  private readonly canvas = viewChild.required<ElementRef<HTMLDivElement>>('canvas');
  private readonly menuTrigger = viewChild.required<MatMenuTrigger>('menuTrigger');
  private cy: Core | null = null;
  private layout: Layouts | null = null;
  /** Neighbours already loaded per node and filter, so each expansion fetches the next page. */
  private readonly loaded = new Map<string, Progress>();
  private request: Subscription | null = null;
  private saveTimer?: ReturnType<typeof setTimeout>;
  private noticeTimer?: ReturnType<typeof setTimeout>;
  private viewportFrame = 0;

  constructor() {
    afterNextRender(() => {
      const cy = cytoscape({
        container: this.canvas().nativeElement,
        style: this.stylesheet(),
        minZoom: 0.15,
        maxZoom: 3,
      });
      this.cy = cy;
      this.bindEvents(cy);
      const saved = this.workspace.stateOf<ExplorerState>(this.tabId);
      const key = nodeId({ label: untracked(this.label), id: untracked(this.id) });
      if (saved?.root === key && saved.nodes?.length) {
        this.restore(saved);
      } else {
        this.start();
      }
    });

    // Theme and display preferences change the colours and labels the canvas draws.
    effect(() => {
      this.preferences.mode();
      this.preferences.edgeLabels();
      this.cy?.style(this.stylesheet());
    });

    // Another entity shown in the same tab starts a new exploration, and so does the same
    // entity asked for with another label: a guided tour opens both that way.
    effect(() => {
      const key = nodeId({ label: this.label(), id: this.id() });
      const only = this.withLabel() ?? '';
      if (this.cy && (untracked(this.rootId) !== key || untracked(this.expandLabel) !== only)) {
        untracked(() => this.start());
      }
    });

    inject(DestroyRef).onDestroy(() => {
      this.request?.unsubscribe();
      this.layout?.stop();
      clearTimeout(this.saveTimer);
      clearTimeout(this.noticeTimer);
      cancelAnimationFrame(this.viewportFrame);
      this.saveNow();
      this.cy?.destroy();
    });
  }

  /** The name of a type, translated: the filters and the menus list entities by type. */
  protected typeTitle(label: string): string {
    return label in LABEL_STYLES ? this.transloco.translate(`types.${label}.title`) : label;
  }

  // ---- Commands from the toolbar, the inspector, the menu and the keyboard ----

  protected fit(): void {
    this.cy?.animate(
      { fit: { eles: this.cy.elements(':visible'), padding: 64 } },
      { duration: this.duration(300) },
    );
  }

  protected zoomBy(factor: number): void {
    const cy = this.cy;
    if (!cy) {
      return;
    }
    const level = Math.min(cy.maxZoom(), Math.max(cy.minZoom(), cy.zoom() * factor));
    const { width, height } = this.canvas().nativeElement.getBoundingClientRect();
    cy.animate(
      { zoom: { level, renderedPosition: { x: width / 2, y: height / 2 } } },
      { duration: this.duration(180) },
    );
  }

  protected resetZoom(): void {
    this.zoomBy(1 / (this.cy?.zoom() ?? 1));
  }

  protected setLayout(name: LayoutName): void {
    this.layoutName.set(name);
    this.runLayout();
  }

  protected setExpansion(size: ExpansionSize): void {
    this.preferences.set('expansion', size);
  }

  protected restart(): void {
    this.start();
  }

  protected retry(): void {
    if (this.root()) {
      this.error.set(null);
    } else {
      this.start();
    }
  }

  /** Neighbours of a node: the next page for the filter, everything by default. */
  protected expand(id: string, filter: ExpandFilter = this.toolbarFilter()): void {
    const cy = this.cy;
    if (!cy || this.loading()) {
      return;
    }
    if (this.full()) {
      this.show('explorer.fullNotice', { max: MAX_NODES });
      return;
    }
    const node = cy.getElementById(id);
    if (node.empty()) {
      return;
    }
    const data = node.data() as NodeData;
    const key = this.loadKey(id, filter);
    const progress = this.loaded.get(key);
    if (progress && progress.loaded >= progress.total) {
      this.show('explorer.allLoaded');
      return;
    }
    const center = { label: data.label, id: data.entityId, name: data.name };
    this.load(
      this.api.neighbors(data.label, data.entityId, this.query(filter, progress?.loaded ?? 0)),
      (page) => {
        this.loaded.set(key, {
          loaded: (progress?.loaded ?? 0) + page.items.length,
          total: page.total,
        });
        const added = this.add(neighborElements(center, page.items), node.position());
        if (!added) {
          this.show('explorer.nothingNew');
        }
        this.select(cy.getElementById(id));
      },
    );
  }

  protected expandSelected(filter?: ExpandFilter): void {
    const selected = this.selected();
    if (selected) {
      this.expand(selected.id, filter);
    }
  }

  protected removeNode(id: string): void {
    const cy = this.cy;
    if (!cy || id === this.rootId()) {
      return;
    }
    cy.getElementById(id).remove();
    // Nodes left without any edge go too, except the root.
    cy.nodes()
      .filter((node) => node.degree(false) === 0 && node.id() !== this.rootId())
      .remove();
    if (this.selected()?.id === id) {
      this.clearSelection();
    }
    this.refreshStats();
    this.scheduleSave();
  }

  protected toggleLabel(label: string): void {
    this.hiddenLabels.update((hidden) => toggled(hidden, label));
    this.applyFilters();
    this.scheduleSave();
  }

  protected toggleType(type: string): void {
    this.hiddenTypes.update((hidden) => toggled(hidden, type));
    this.applyFilters();
    this.scheduleSave();
  }

  protected setKeep(value: string): void {
    this.keep.set(Number(value));
    this.applyFilters();
    this.scheduleSave();
  }

  protected setDirection(direction: Direction): void {
    this.direction.set(direction);
    this.scheduleSave();
  }

  protected setExpandLabel(label: string): void {
    this.expandLabel.set(label);
    this.scheduleSave();
  }

  /** Puts every filter back, so a crowded canvas is one click from whole again. */
  protected resetFilters(): void {
    this.hiddenLabels.set(new Set());
    this.hiddenTypes.set(new Set());
    this.keep.set(100);
    this.direction.set('both');
    this.expandLabel.set('');
    this.applyFilters();
    this.scheduleSave();
  }

  protected toggleFilters(): void {
    this.filtersFolded.update((folded) => !folded);
    this.scheduleSave();
  }

  /** Switches between the canvas and the scene; the graph shown is the same either way. */
  protected setInSpace(inSpace: boolean): void {
    this.inSpace.set(inSpace);
    if (inSpace) {
      this.refreshScene();
    } else {
      // The canvas was not measured while it was away; it fits the tab again on return.
      requestAnimationFrame(() => {
        this.cy?.resize();
        this.fit();
      });
    }
    this.scheduleSave();
  }

  /** WebGL refused to start: the canvas takes over, and says why. */
  protected sceneUnavailable(): void {
    this.inSpace.set(false);
    this.show('explorer.scene.unavailable');
    this.scheduleSave();
  }

  protected selectById(id: string): void {
    const node = this.cy?.getElementById(id);
    if (node?.nonempty()) {
      this.select(node as NodeSingular);
    }
  }

  protected exploreFrom(node: NodeData): void {
    this.openUrl(['/explore', node.label, node.entityId]);
  }

  protected findPaths(node: NodeData): void {
    this.openUrl(['/paths'], { from: node.id });
  }

  protected findPathsFromRoot(): void {
    const root = this.rootId();
    if (root) {
      this.openUrl(['/paths'], { from: root });
    }
  }

  protected openDetails(node: NodeData): void {
    this.openUrl(['/entities', node.label, node.entityId]);
  }

  protected clearSelection(): void {
    this.cy?.elements().unselect();
    this.cy?.edges().removeClass('highlighted');
    this.selected.set(null);
    this.scheduleSave();
  }

  protected legendMoved(event: CdkDragEnd): void {
    this.legendPosition.set(event.source.getFreeDragPosition());
    this.scheduleSave();
  }

  protected onKeydown(event: KeyboardEvent): void {
    const target = event.target as HTMLElement;
    if (
      event.ctrlKey ||
      event.metaKey ||
      event.altKey ||
      target.closest('input, textarea, [role="menu"]')
    ) {
      return;
    }
    const selected = this.selected();
    const actions: Record<string, () => void> = {
      f: () => this.fit(),
      l: () => this.runLayout(),
      e: () => this.expandSelected(),
      '+': () => this.zoomBy(1.25),
      '=': () => this.zoomBy(1.25),
      '-': () => this.zoomBy(0.8),
      Escape: () => this.clearSelection(),
      Delete: () => selected && this.removeNode(selected.id),
      Backspace: () => selected && this.removeNode(selected.id),
    };
    const action = actions[event.key];
    if (action) {
      event.preventDefault();
      action();
    }
  }

  // ---- Graph state ----

  private start(): void {
    const [label, id, only] = [this.label(), this.id(), this.withLabel()];
    this.cy?.elements().remove();
    this.loaded.clear();
    this.selected.set(null);
    this.root.set(null);
    this.hiddenLabels.set(new Set());
    this.hiddenTypes.set(new Set());
    this.keep.set(100);
    this.full.set(false);
    this.expandLabel.set(only && only in LABEL_STYLES ? only : '');
    const filter = this.toolbarFilter();
    this.load(
      forkJoin([this.api.entity(label, id), this.api.neighbors(label, id, this.query(filter, 0))]),
      ([entity, page]) => {
        const ref = { label: entity.label, id: entity.id, name: entity.name };
        this.root.set(ref);
        this.workspace.describe(this.tabId, { title: entity.name, label: entity.label });
        const key = nodeId(ref);
        this.loaded.set(this.loadKey(key, filter), {
          loaded: page.items.length,
          total: page.total,
        });
        this.add(neighborElements(ref, page.items));
        const node = this.cy!.getElementById(key);
        node.addClass('root');
        this.select(node);
      },
    );
  }

  private restore(state: ExplorerState): void {
    const cy = this.cy!;
    const root = state.nodes.find((node) => nodeId(node) === state.root);
    if (!root) {
      this.start();
      return;
    }
    this.root.set(root);
    this.workspace.describe(this.tabId, { title: root.name, label: root.label });
    state.loaded.forEach(([key, progress]) => this.loaded.set(key, progress));
    this.hiddenLabels.set(new Set(state.hidden));
    this.hiddenTypes.set(new Set(state.hiddenTypes ?? []));
    this.keep.set(state.keep ?? 100);
    this.direction.set(state.direction ?? 'both');
    this.expandLabel.set(state.expandLabel ?? '');
    this.filtersFolded.set(state.filtersFolded ?? false);
    this.inSpace.set(state.inSpace ?? false);
    this.layoutName.set(state.layout);
    this.legendPosition.set(state.legend ?? { x: 0, y: 0 });
    cy.add([
      ...state.nodes.map((ref) => {
        const data = toNode(ref, ref.importance);
        return {
          group: 'nodes' as const,
          data,
          position: state.positions[data.id] ?? { x: 0, y: 0 },
        };
      }),
      ...state.edges.map((data) => ({ group: 'edges' as const, data })),
    ]);
    cy.getElementById(state.root).addClass('root');
    this.applyFilters();
    cy.viewport({ zoom: state.viewport.zoom, pan: state.viewport.pan });
    const selected = state.selected ? cy.getElementById(state.selected) : null;
    if (selected?.nonempty()) {
      this.select(selected);
    }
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
        this.error.set('explorer.loadFailed');
        this.loading.set(false);
      },
    });
  }

  /**
   * Adds the elements not drawn yet; new nodes start on a ring around `origin` (the node
   * expanded), fade in, and the layout refines their places. Returns how many nodes were new.
   */
  private add(elements: GraphElements, origin: Position = { x: 0, y: 0 }): number {
    const cy = this.cy;
    if (!cy) {
      return 0;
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
    const ring = Math.max(nodes.length - centred, 1);
    const added = cy.add([
      ...nodes.map((data, index) => {
        const angle = (2 * Math.PI * (index - centred)) / ring;
        const radius = index < centred ? 0 : 140;
        return {
          group: 'nodes' as const,
          data,
          position: {
            x: origin.x + radius * Math.cos(angle),
            y: origin.y + radius * Math.sin(angle),
          },
        };
      }),
      ...edges.map((data) => ({ group: 'edges' as const, data })),
    ]);
    if (!this.preferences.reducedMotion()) {
      added.style('opacity', 0);
      added.animate(
        { style: { opacity: 1 } },
        { duration: 420, complete: () => added.removeStyle('opacity') },
      );
    }
    this.applyFilters();
    this.runLayout();
    return nodes.length;
  }

  private runLayout(): void {
    const cy = this.cy;
    if (!cy || cy.nodes().empty()) {
      return;
    }
    this.layout?.stop();
    this.layout = cy.elements().not('.hidden').layout(this.layoutOptions());
    this.layout.one('layoutstop', () => this.scheduleSave());
    this.layout.run();
  }

  private layoutOptions(): LayoutOptions {
    const animate = !this.preferences.reducedMotion();
    const common = { animate, animationDuration: 520, fit: true, padding: 64 };
    switch (this.layoutName()) {
      case 'radial': {
        // Rings by distance from the root: its neighbours first, then theirs.
        const depths = this.depths();
        const deepest = Math.max(1, ...depths.values());
        return {
          name: 'concentric',
          ...common,
          minNodeSpacing: 22,
          concentric: (node: NodeSingular) => deepest - (depths.get(node.id()) ?? deepest),
          levelWidth: () => 1,
        } as LayoutOptions;
      }
      case 'grouped':
        return {
          name: 'grid',
          ...common,
          avoidOverlap: true,
          avoidOverlapPadding: 24,
          sort: (a: NodeSingular, b: NodeSingular) =>
            String(a.data('label')).localeCompare(b.data('label')) ||
            String(a.data('name')).localeCompare(b.data('name')),
        } as LayoutOptions;
      default:
        return {
          name: 'cose',
          ...common,
          randomize: false,
          nodeDimensionsIncludeLabels: true,
          idealEdgeLength: () => 96,
          nodeRepulsion: () => 16_000,
          gravity: 0.3,
          numIter: 1200,
        } as LayoutOptions;
    }
  }

  private depths(): Map<string, number> {
    const depths = new Map<string, number>();
    const cy = this.cy!;
    const root = cy.getElementById(this.rootId() ?? '');
    if (root.nonempty()) {
      cy.elements().bfs({
        root,
        directed: false,
        visit: (node, _edge, _previous, _index, depth) => {
          depths.set(node.id(), depth);
        },
      });
    }
    return depths;
  }

  private select(node: NodeSingular): void {
    const cy = this.cy;
    if (!cy || node.empty()) {
      return;
    }
    cy.batch(() => {
      cy.elements().unselect();
      cy.edges().removeClass('highlighted');
      node.select();
      node.connectedEdges().addClass('highlighted');
    });
    this.selected.set(node.data() as NodeData);
    this.selectedInView.set(node.connectedEdges().length);
    this.scheduleSave();
  }

  /**
   * Hides what the filters exclude: a kind of entity, a kind of link, or an entity below the
   * importance kept. The entity the exploration started from always stays, so the canvas is
   * never empty and the filters can always be undone from what is on screen.
   */
  private applyFilters(): void {
    const cy = this.cy;
    if (!cy) {
      return;
    }
    const labels = this.hiddenLabels();
    const types = this.hiddenTypes();
    const floor = this.importanceFloor();
    cy.batch(() => {
      cy.nodes().forEach((node) => {
        const data = node.data() as NodeData;
        // An entity whose importance the view never learned is never hidden by the slider.
        const weak = floor !== null && (data.importance ?? Infinity) < floor;
        node.toggleClass('hidden', !node.hasClass('root') && (labels.has(data.label) || weak));
      });
      cy.edges().forEach((edge) => {
        edge.toggleClass('hidden', types.has(edge.data('type') as string));
      });
    });
    const selected = this.selected();
    if (selected && cy.getElementById(selected.id).hasClass('hidden')) {
      this.clearSelection();
    }
    this.refreshStats();
  }

  /** The importance an entity needs to stay on the canvas, or null while all are kept. */
  private importanceFloor(): number | null {
    const cy = this.cy;
    const keep = this.keep();
    if (!cy || keep >= 100) {
      return null;
    }
    const scores = cy
      .nodes()
      .map((node) => (node.data() as NodeData).importance)
      .filter((value): value is number => value !== undefined)
      .sort((a, b) => b - a);
    if (!scores.length) {
      return null;
    }
    return scores[Math.max(1, Math.round((keep / 100) * scores.length)) - 1];
  }

  private refreshStats(): void {
    const cy = this.cy;
    if (!cy) {
      return;
    }
    const perLabel = new Map<string, number>();
    cy.nodes().forEach((node) => {
      const label = node.data('label') as string;
      perLabel.set(label, (perLabel.get(label) ?? 0) + 1);
    });
    this.legend.set(
      [...perLabel].map(([label, count]) => ({ label, count })).sort((a, b) => b.count - a.count),
    );
    const perType = new Map<string, number>();
    cy.edges().forEach((edge) => {
      const type = edge.data('type') as string;
      perType.set(type, (perType.get(type) ?? 0) + 1);
    });
    this.linkLegend.set(
      [...perType]
        .map(([type, count]) => ({ type, count }))
        .sort((a, b) => b.count - a.count || a.type.localeCompare(b.type)),
    );
    this.counts.set({ nodes: cy.nodes().length, edges: cy.edges().length });
    // An edge is drawn only when both of its entities are: the filters report what is seen.
    const shown = cy.nodes().not('.hidden');
    this.visible.set({
      nodes: shown.length,
      edges: shown.edgesWith(shown).not('.hidden').length,
    });
    this.full.set(cy.nodes().length >= MAX_NODES);
    const selected = this.selected();
    if (selected) {
      this.selectedInView.set(cy.getElementById(selected.id).connectedEdges().length);
    }
    if (this.inSpace()) {
      this.refreshScene();
    }
  }

  /** The scene draws what the canvas shows: the same entities, through the same filters. */
  private refreshScene(): void {
    const cy = this.cy;
    const root = this.rootId();
    if (!cy || !root) {
      return;
    }
    const shown = cy.nodes().not('.hidden');
    const source: SceneSource = {
      root,
      nodes: shown.map((node) => {
        const data = node.data() as NodeData;
        return { id: data.id, label: data.label, name: data.name, importance: data.importance };
      }),
      edges: shown
        .edgesWith(shown)
        .not('.hidden')
        .map((edge) => {
          const data = edge.data() as EdgeData;
          return [data.source, data.target] as [string, string];
        }),
    };
    const { graph, leftOut } = sceneFrom(source, MAX_IN_SPACE);
    this.scene.set(graph);
    this.sceneLeftOut.set(leftOut);
  }

  private bindEvents(cy: Core): void {
    cy.on('tap', 'node', (event) => this.select(event.target as NodeSingular));
    cy.on('dbltap', 'node', (event) => this.expand((event.target as NodeSingular).id()));
    cy.on('tap', (event) => {
      if (event.target === cy) {
        this.clearSelection();
      }
    });
    cy.on('cxttap', 'node', (event) => this.openMenu(event));
    cy.on('mouseover', 'node', (event) => {
      const neighbourhood = (event.target as NodeSingular).closedNeighborhood();
      cy.batch(() => {
        cy.elements().not(neighbourhood).addClass('faded');
      });
    });
    cy.on('mouseout', 'node', () => cy.elements().removeClass('faded'));
    cy.on('mouseover', 'edge', (event) => event.target.addClass('hovered'));
    cy.on('mouseout', 'edge', (event) => event.target.removeClass('hovered'));
    cy.on('dragfree', 'node', () => this.scheduleSave());
    cy.on('viewport', () => {
      cancelAnimationFrame(this.viewportFrame);
      this.viewportFrame = requestAnimationFrame(() => this.onViewport());
    });
  }

  /** Moves the dot grid with the graph, like a sheet under the nodes. */
  private onViewport(): void {
    const cy = this.cy;
    if (!cy || cy.destroyed()) {
      return;
    }
    const zoom = cy.zoom();
    const pan = cy.pan();
    let size = GRID * zoom;
    while (size < 12) {
      size *= 2;
    }
    const style = this.canvas().nativeElement.style;
    style.setProperty('--grid-size', `${size}px`);
    style.setProperty('--grid-x', `${pan.x}px`);
    style.setProperty('--grid-y', `${pan.y}px`);
    this.zoom.set(zoom);
    this.scheduleSave();
  }

  private openMenu(event: EventObject): void {
    const node = event.target as NodeSingular;
    this.select(node);
    this.menuNode.set(node.data() as NodeData);
    this.menuAt.set(event.renderedPosition);
    // The anchor moves on the next render; the menu opens there.
    requestAnimationFrame(() => this.menuTrigger().openMenu());
  }

  private stylesheet() {
    return graphStylesheet(
      canvasColors(this.canvas().nativeElement, this.preferences.mode() === 'dark'),
      { edgeLabels: this.preferences.edgeLabels() },
    );
  }

  /** What the filters panel asks the next expansion for. */
  private toolbarFilter(): ExpandFilter {
    return {
      label: this.expandLabel() || undefined,
      direction: this.direction() === 'both' ? undefined : this.direction(),
    };
  }

  private query(filter: ExpandFilter, offset: number): NeighborQuery {
    return {
      limit: this.preferences.expansion(),
      offset,
      rel_type: filter.type,
      neighbor_label: filter.label,
      direction: filter.direction,
    };
  }

  /** Progress is tracked per node and per filter: each filter pages independently. */
  private loadKey(id: string, filter: ExpandFilter): string {
    return [id, filter.type ?? '', filter.label ?? '', filter.direction ?? ''].join('|');
  }

  private openUrl(commands: string[], queryParams?: Record<string, string>): void {
    const url = this.router.serializeUrl(this.router.createUrlTree(commands, { queryParams }));
    this.workspace.open(url, { newTab: true });
  }

  private show(key: string, params?: Record<string, unknown>): void {
    clearTimeout(this.noticeTimer);
    this.notice.set(this.transloco.translate(key, params));
    this.noticeTimer = setTimeout(() => this.notice.set(null), NOTICE_MS);
  }

  private duration(ms: number): number {
    return this.preferences.reducedMotion() ? 0 : ms;
  }

  private scheduleSave(): void {
    clearTimeout(this.saveTimer);
    this.saveTimer = setTimeout(() => this.saveNow(), SAVE_DELAY_MS);
  }

  private saveNow(): void {
    const cy = this.cy;
    const root = this.rootId();
    if (!cy || cy.destroyed() || !root) {
      return;
    }
    const positions: Record<string, Position> = {};
    cy.nodes().forEach((node) => {
      const { x, y } = node.position();
      positions[node.id()] = { x: Math.round(x), y: Math.round(y) };
    });
    const state: ExplorerState = {
      root,
      nodes: cy.nodes().map((node) => {
        const data = node.data() as NodeData;
        return {
          label: data.label,
          id: data.entityId,
          name: data.name,
          importance: data.importance,
        };
      }),
      edges: cy.edges().map((edge) => edge.data() as EdgeData),
      positions,
      loaded: [...this.loaded],
      hidden: [...this.hiddenLabels()],
      hiddenTypes: [...this.hiddenTypes()],
      keep: this.keep(),
      direction: this.direction(),
      expandLabel: this.expandLabel(),
      filtersFolded: this.filtersFolded(),
      inSpace: this.inSpace(),
      layout: this.layoutName(),
      viewport: { zoom: cy.zoom(), pan: cy.pan() },
      selected: this.selected()?.id ?? null,
      legend: this.legendPosition(),
    };
    this.workspace.saveState(this.tabId, state);
  }
}
