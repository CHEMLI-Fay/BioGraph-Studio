import { HttpErrorResponse } from '@angular/common/http';
import {
  Component,
  DestroyRef,
  ElementRef,
  afterRenderEffect,
  computed,
  effect,
  inject,
  input,
  linkedSignal,
  untracked,
  viewChild,
} from '@angular/core';
import { rxResource } from '@angular/core/rxjs-interop';
import { MatTooltipModule } from '@angular/material/tooltip';
import { Router } from '@angular/router';
import { TranslocoDirective } from '@jsverse/transloco';
import { NgIcon } from '@ng-icons/core';
import cytoscape, { Core, NodeSingular } from 'cytoscape';
import { Observable, catchError, forkJoin, map, of } from 'rxjs';

import { GraphApi } from '../../core/graph-api';
import { labelStyle } from '../../core/labels';
import { EntityKey, EntityRef, Path, PathStep } from '../../core/models';
import { Preferences } from '../../core/preferences';
import { Workspace } from '../../core/workspace';
import { PathFacts } from '../../shared/ai/insight';
import { InsightCard } from '../../shared/ai/insight-card';
import { EntityPicker } from '../../shared/entity-picker';
import { DIRECTION_ARROWS } from '../../shared/format';
import {
  NodeData,
  layeredPositions,
  nodeId,
  parseNodeId,
  pathElements,
} from '../../shared/graph/graph-elements';
import { GraphLegend } from '../../shared/graph/graph-legend';
import { canvasColors, graphStylesheet } from '../../shared/graph/graph-style';
import { LabelBadge } from '../../shared/label-badge';
import { Blank } from '../../shared/state/blank';
import { Working } from '../../shared/state/working';

/** Paths drawn at most: beyond this their union is too dense to read. */
const PATH_LIMIT = 25;
const HOP_CHOICES = [1, 2, 3, 4];
const DEFAULT_HOPS = 3;

interface Example {
  /** Translation key of the question. */
  question: string;
  source: EntityRef;
  target: EntityRef;
}

/** Pairs joined by a handful of two-hop paths in Hetionet, each a typical question. */
const EXAMPLES: Example[] = [
  {
    question: 'paths.examples.metformin',
    source: { label: 'Compound', id: 'DB00331', name: 'Metformin' },
    target: { label: 'Disease', id: 'DOID:1612', name: 'breast cancer' },
  },
  {
    question: 'paths.examples.aspirin',
    source: { label: 'Compound', id: 'DB00945', name: 'Acetylsalicylic acid' },
    target: { label: 'Disease', id: 'DOID:10652', name: "Alzheimer's disease" },
  },
  {
    question: 'paths.examples.imatinib',
    source: { label: 'Compound', id: 'DB00619', name: 'Imatinib' },
    target: { label: 'Disease', id: 'DOID:1612', name: 'breast cancer' },
  },
];

/** What the view focuses on: one path, or every path through a node. */
type Focus = { path: number } | { node: NodeData };

/** A field shows the URL's entity once known, and keeps what it shows until then. */
function keepUntilKnown(
  end: EntityRef | null | undefined,
  previous?: { value: EntityRef | null },
): EntityRef | null {
  return end === undefined ? (previous?.value ?? null) : end;
}

function parseHops(value: string | undefined): number {
  const hops = Number(value);
  return HOP_CHOICES.includes(hops) ? hops : DEFAULT_HOPS;
}

/** The API returns paths in traversal order; sorting by the names along them keeps lists stable. */
function compareByNames(a: Path, b: Path): number {
  for (let index = 0; index < Math.min(a.nodes.length, b.nodes.length); index++) {
    const order = a.nodes[index].name.localeCompare(b.nodes[index].name);
    if (order) {
      return order;
    }
  }
  return a.nodes.length - b.nodes.length;
}

/**
 * Shortest paths between two entities, drawn as a graph with one column per hop and listed
 * step by step. The search lives in the URL, so a result can be bookmarked or shared.
 */
@Component({
  selector: 'app-paths-page',
  imports: [
    Blank,
    EntityPicker,
    GraphLegend,
    InsightCard,
    LabelBadge,
    MatTooltipModule,
    NgIcon,
    TranslocoDirective,
    Working,
  ],
  templateUrl: './paths-page.html',
  styleUrl: './paths-page.scss',
})
export class PathsPage {
  private readonly api = inject(GraphApi);
  private readonly router = inject(Router);
  private readonly preferences = inject(Preferences);
  private readonly workspace = inject(Workspace);
  private readonly tabId = this.workspace.activeId();

  /** Query parameters: node ids of both ends and the longest path considered. */
  readonly from = input<string>();
  readonly to = input<string>();
  readonly hops = input<string>();

  protected readonly examples = EXAMPLES;
  protected readonly hopChoices = HOP_CHOICES;
  protected readonly longestSearch = Math.max(...HOP_CHOICES);
  protected readonly pathLimit = PATH_LIMIT;

  /** The search the URL describes, or null until both ends are set. */
  protected readonly query = computed(() => {
    const [source, target] = [parseNodeId(this.from()), parseNodeId(this.to())];
    return source && target
      ? { source, target, maxHops: parseHops(this.hops()), limit: PATH_LIMIT }
      : null;
  });

  protected readonly result = rxResource({
    params: () => this.query() ?? undefined,
    stream: ({ params }) => this.api.paths(params).pipe(map((paths) => paths.sort(compareByNames))),
  });

  /** The paths found; undefined while loading or after an error. */
  protected readonly paths = computed(() =>
    this.result.hasValue() ? this.result.value() : undefined,
  );
  protected readonly labels = computed(() => [
    ...new Set((this.paths() ?? []).flatMap((path) => path.nodes.map((node) => node.label))),
  ]);

  /** Names of entities already seen, so opening a search needs no lookup for them. */
  private readonly names = new Map<string, EntityRef>();

  /** The ends of the paths found, which carry the names of the URL's ends. */
  private readonly foundEnds = computed(() => {
    const nodes = this.paths()?.[0]?.nodes;
    return nodes ? [nodes[0], nodes[nodes.length - 1]] : undefined;
  });

  /** Names of the URL's ends when no path brings them, looked up unless already known. */
  private readonly lookedUp = rxResource({
    params: () =>
      this.result.isLoading() || this.foundEnds()
        ? undefined
        : { source: parseNodeId(this.from()), target: parseNodeId(this.to()) },
    stream: ({ params }) => forkJoin([this.resolve(params.source), this.resolve(params.target)]),
  });

  /** The URL's two ends with their names, undefined until known. */
  private readonly ends = computed(
    () => this.foundEnds() ?? (this.lookedUp.hasValue() ? this.lookedUp.value() : undefined),
  );

  /** Form fields: they follow the URL and are edited freely until the next search. */
  protected readonly source = linkedSignal({
    source: () => this.ends()?.[0],
    computation: keepUntilKnown,
  });
  protected readonly target = linkedSignal({
    source: () => this.ends()?.[1],
    computation: keepUntilKnown,
  });
  protected readonly maxHops = linkedSignal(() => parseHops(this.hops()));

  protected readonly canSearch = computed(() => {
    const [source, target] = [this.source(), this.target()];
    return !!source && !!target && nodeId(source) !== nodeId(target);
  });

  /** Reset with every new result. */
  private readonly focus = linkedSignal<Path[] | undefined, Focus | null>({
    source: this.paths,
    computation: () => null,
  });
  protected readonly focusedPath = computed(() => {
    const focus = this.focus();
    return focus && 'path' in focus ? focus.path : null;
  });
  protected readonly focusedNode = computed(() => {
    const focus = this.focus();
    return focus && 'node' in focus ? focus.node : null;
  });
  /** The focused path, for the assistant to read; a node in focus holds several. */
  protected readonly focusedFacts = computed<PathFacts | undefined>(() => {
    const index = this.focusedPath();
    const path = index === null ? undefined : this.paths()?.[index];
    return path ? { task: 'path', path } : undefined;
  });
  /** Indexes of the paths in focus, or null when nothing is focused. */
  protected readonly focusedPaths = computed(() => {
    const focus = this.focus();
    if (!focus) {
      return null;
    }
    if ('path' in focus) {
      return new Set([focus.path]);
    }
    const indexes = (this.paths() ?? []).flatMap((path, index) =>
      path.nodes.some((node) => nodeId(node) === focus.node.id) ? [index] : [],
    );
    return new Set(indexes);
  });

  private readonly container = viewChild<ElementRef<HTMLDivElement>>('canvas');
  private cy: Core | null = null;

  constructor() {
    // The canvas exists only while there are paths to show: draw when either appears or changes.
    afterRenderEffect(() => {
      const element = this.container()?.nativeElement;
      const paths = this.paths();
      if (element && paths?.length) {
        untracked(() => this.draw(element, paths));
      }
    });
    afterRenderEffect(() => {
      const focused = this.focusedPaths();
      untracked(() => this.applyFocus(focused));
    });
    // Switching theme changes the CSS colours the canvas was drawn with.
    afterRenderEffect(() => {
      this.preferences.mode();
      untracked(() => this.restyle());
    });
    // The tab is named after the two ends once their names are known.
    effect(() => {
      const [source, target] = this.ends() ?? [];
      if (source && target) {
        this.workspace.describe(this.tabId, { title: `${source.name} → ${target.name}` });
      }
    });
    inject(DestroyRef).onDestroy(() => this.cy?.destroy());
  }

  protected submit(event: Event): void {
    event.preventDefault();
    const [source, target] = [this.source(), this.target()];
    if (source && target && this.canSearch()) {
      this.open(source, target, this.maxHops());
    }
  }

  protected runExample(example: Example): void {
    this.source.set(example.source);
    this.target.set(example.target);
    this.open(example.source, example.target, DEFAULT_HOPS);
  }

  protected searchFurther(): void {
    const query = this.query();
    if (query) {
      void this.router.navigate([], {
        queryParams: { hops: query.maxHops + 1 },
        queryParamsHandling: 'merge',
      });
    }
  }

  protected swap(): void {
    const source = this.source();
    this.source.set(this.target());
    this.target.set(source);
  }

  /** Opens an entity of the results in a new tab, keeping this search where it is. */
  protected openBeside(commands: string[]): void {
    this.workspace.open(this.router.serializeUrl(this.router.createUrlTree(commands)), {
      newTab: true,
    });
  }

  protected togglePath(index: number): void {
    this.focus.set(this.focusedPath() === index ? null : { path: index });
  }

  protected fit(): void {
    this.cy?.animate({ fit: { eles: this.cy.elements(), padding: 48 } }, { duration: 300 });
  }

  protected timedOut(error: unknown): boolean {
    return error instanceof HttpErrorResponse && error.status === 504;
  }

  protected color(label: string): string {
    return labelStyle(label).color;
  }

  /** A step as read along the path: the arrow shows which way the relationship points. */
  protected stepText(step: PathStep): string {
    return step.direction === 'in'
      ? `${DIRECTION_ARROWS.in} ${step.type}`
      : `${step.type} ${DIRECTION_ARROWS[step.direction]}`;
  }

  private open(source: EntityRef, target: EntityRef, maxHops: number): void {
    this.names.set(nodeId(source), source);
    this.names.set(nodeId(target), target);
    const queryParams = { from: nodeId(source), to: nodeId(target), hops: maxHops };
    const unchanged =
      queryParams.from === this.from() &&
      queryParams.to === this.to() &&
      String(maxHops) === this.hops();
    // The router ignores a navigation to the current URL: run the same search again instead.
    if (unchanged) {
      this.result.reload();
    } else {
      void this.router.navigate([], { queryParams });
    }
  }

  /** An entity's name, looked up unless already known. An unknown entity shows its id. */
  private resolve(key: EntityKey | null): Observable<EntityRef | null> {
    if (!key) {
      return of(null);
    }
    const known = this.names.get(nodeId(key));
    return known
      ? of(known)
      : this.api.entity(key.label, key.id).pipe(
          map(({ label, id, name }) => ({ label, id, name })),
          catchError(() => of({ ...key, name: key.id })),
        );
  }

  private draw(element: HTMLDivElement, paths: Path[]): void {
    if (this.cy?.container() !== element) {
      this.cy?.destroy();
      this.cy = this.createGraph(element);
    }
    const cy = this.cy;
    const { nodes, edges } = pathElements(paths);
    const positions = layeredPositions(paths);
    cy.elements().remove();
    cy.add([
      ...nodes.map((data) => ({
        group: 'nodes' as const,
        data,
        position: positions.get(data.id) ?? { x: 0, y: 0 },
      })),
      ...edges.map((data) => ({ group: 'edges' as const, data, selectable: false })),
    ]);
    const ends = [paths[0].nodes[0], paths[0].nodes[paths[0].nodes.length - 1]];
    ends.forEach((end) => cy.getElementById(nodeId(end)).addClass('emphasized'));
    cy.fit(undefined, 48);
    this.applyFocus(untracked(this.focusedPaths));
  }

  private createGraph(container: HTMLDivElement): Core {
    const cy = cytoscape({
      container,
      style: this.stylesheet(container),
      minZoom: 0.2,
      maxZoom: 3,
      boxSelectionEnabled: false,
    });
    cy.on('tap', 'node', (event) => {
      const node = (event.target as NodeSingular).data() as NodeData;
      this.focus.set(this.focusedNode()?.id === node.id ? null : { node });
    });
    cy.on('tap', (event) => {
      if (event.target === cy) {
        this.focus.set(null);
      }
    });
    cy.on('mouseover', 'edge', (event) => event.target.addClass('hovered'));
    cy.on('mouseout', 'edge', (event) => event.target.removeClass('hovered'));
    return cy;
  }

  /** Fades what is outside the focused paths and names their relationships. */
  private applyFocus(indexes: Set<number> | null): void {
    const cy = this.cy;
    const paths = untracked(this.paths) ?? [];
    if (!cy) {
      return;
    }
    cy.elements().removeClass('faded highlighted labelled').unselect();
    if (!indexes) {
      return;
    }
    const kept = pathElements([...indexes].map((index) => paths[index]).filter(Boolean));
    const ids = new Set([...kept.nodes, ...kept.edges].map((element) => element.id));
    cy.elements()
      .filter((element) => !ids.has(element.id()))
      .addClass('faded');
    cy.edges()
      .filter((edge) => ids.has(edge.id()))
      .addClass('highlighted labelled');
    const node = untracked(this.focusedNode);
    if (node) {
      cy.getElementById(node.id).select();
    }
  }

  private stylesheet(element: HTMLElement) {
    return graphStylesheet(canvasColors(element, this.preferences.mode() === 'dark'));
  }

  private restyle(): void {
    const element = this.cy?.container();
    if (this.cy && element) {
      this.cy.style(this.stylesheet(element));
    }
  }
}
