import { Injectable, computed, effect, inject, signal } from '@angular/core';
import { TranslocoService } from '@jsverse/transloco';

import { Session } from '../../core/session';
import { TabKind, Workspace } from '../../core/workspace';
import { AssistantDock } from '../assistant/assistant-dock';

/**
 * One step of a tour. It opens a view already filled in, or puts a question to the assistant.
 * `key` names the texts under `tours.<tour>.steps.<key>`: a title, what to look at, and what
 * the view does not prove.
 */
export interface TourStep {
  key: string;
  /** The view to open. Absent on the step that asks the assistant. */
  url?: string;
  /** The kind of view, for its icon. Absent on the step that asks the assistant. */
  kind?: TabKind;
}

export interface Tour {
  key: string;
  /** Picture of the card on the start page. */
  image: string;
  /** Which part of the picture to keep when the card crops it. */
  focus: string;
  steps: TourStep[];
}

/**
 * The guided tours. Every identifier below was read from the loaded graph, and the texts say
 * what that entity actually holds: the figures in a step ("twenty-two compounds", "122nd by
 * PageRank") come from the graph, not from the literature at large.
 *
 * The tours answer the question people asked in front of the application: what do I do with
 * it. Each one is three steps, each step a different space, so walking one teaches the
 * application as well as the graph.
 */
export const TOURS: Tour[] = [
  {
    key: 'metformin',
    image: '/images/types/compound.webp',
    focus: '50% 50%',
    steps: [
      { key: 'drug', kind: 'explore', url: '/explore/Compound/DB00331?with=Disease' },
      { key: 'record', kind: 'entity', url: '/entities/Compound/DB00331' },
      { key: 'disease', kind: 'explore', url: '/explore/Disease/DOID:9352?with=Compound' },
    ],
  },
  {
    key: 'sharedGene',
    image: '/images/scenes/cells.webp',
    focus: '50% 50%',
    steps: [
      {
        key: 'chains',
        kind: 'paths',
        url: '/paths?from=Disease:DOID:10652&to=Disease:DOID:9352&hops=2',
      },
      { key: 'gene', kind: 'explore', url: '/explore/Gene/348?with=Disease' },
      { key: 'record', kind: 'entity', url: '/entities/Gene/348' },
    ],
  },
  {
    key: 'centralGene',
    image: '/images/types/gene.webp',
    focus: '40% 50%',
    steps: [
      { key: 'neighbours', kind: 'explore', url: '/explore/Gene/672?with=Gene' },
      { key: 'record', kind: 'entity', url: '/entities/Gene/672' },
      { key: 'ranking', kind: 'insights', url: '/insights?label=Gene' },
    ],
  },
  {
    key: 'repurposing',
    image: '/images/scenes/cancer-cell.webp',
    focus: '50% 45%',
    steps: [
      { key: 'disease', kind: 'explore', url: '/explore/Disease/DOID:2377?with=Gene' },
      { key: 'ranking', kind: 'hypotheses', url: '/hypotheses?disease=DOID:2377' },
      {
        key: 'chains',
        kind: 'paths',
        url: '/paths?from=Compound:DB00146&to=Disease:DOID:2377&hops=2',
      },
    ],
  },
  {
    key: 'organ',
    image: '/images/types/anatomy.webp',
    focus: '50% 35%',
    steps: [
      { key: 'body', kind: 'atlas', url: '/atlas?organ=liver' },
      {
        key: 'diseases',
        kind: 'explore',
        url: '/explore/Anatomy/UBERON:0002107?with=Disease',
      },
      { key: 'record', kind: 'entity', url: '/entities/Anatomy/UBERON:0002107' },
    ],
  },
  {
    key: 'literature',
    image: '/images/types/disease.webp',
    focus: '50% 45%',
    steps: [
      { key: 'passages', kind: 'entity', url: '/entities/Disease/DOID:10652' },
      { key: 'ask' },
      { key: 'check', kind: 'explore', url: '/explore/Disease/DOID:10652?with=Compound' },
    ],
  },
];

interface SavedTour {
  key?: string | null;
  index?: number;
}

/**
 * The tour being walked, if any. It lives here rather than in a view because every step opens
 * a different view: the band in the frame reads this service, so the tour survives each
 * navigation, and the person finds it where they left it after signing in again.
 */
@Injectable({ providedIn: 'root' })
export class Tours {
  private readonly workspace = inject(Workspace);
  private readonly assistant = inject(AssistantDock);
  private readonly session = inject(Session);
  private readonly transloco = inject(TranslocoService);

  readonly catalogue = TOURS;
  readonly tour = signal<Tour | null>(null);
  readonly index = signal(0);
  /** Folded, the band keeps its first line only, for a view that needs the height. */
  readonly folded = signal(false);

  readonly step = computed(() => this.tour()?.steps[this.index()] ?? null);
  readonly total = computed(() => this.tour()?.steps.length ?? 0);
  readonly onLastStep = computed(() => this.index() >= this.total() - 1);

  constructor() {
    const saved = this.session.read<SavedTour>('tour');
    const tour = TOURS.find((candidate) => candidate.key === saved?.key);
    if (tour) {
      // Restored without navigating: the workspace brings back the tab it had saved.
      this.tour.set(tour);
      this.index.set(Math.min(Math.max(saved?.index ?? 0, 0), tour.steps.length - 1));
    }
    effect(() =>
      this.session.write('tour', {
        key: this.tour()?.key ?? null,
        index: this.index(),
      } satisfies SavedTour),
    );
  }

  /** Starts a tour from its first step, or returns to the step reached if it is running. */
  start(tour: Tour): void {
    this.folded.set(false);
    if (this.tour()?.key === tour.key) {
      this.go(this.index());
      return;
    }
    this.tour.set(tour);
    this.go(0);
  }

  startByKey(key: string): void {
    const tour = TOURS.find((candidate) => candidate.key === key);
    if (tour) {
      this.start(tour);
    }
  }

  go(index: number): void {
    const tour = this.tour();
    const step = tour?.steps[index];
    if (!tour || !step) {
      return;
    }
    this.index.set(index);
    if (step.url) {
      this.workspace.open(step.url);
    } else {
      this.assistant.askFromView(this.text(tour, step, 'question'));
    }
  }

  next(): void {
    this.go(this.index() + 1);
  }

  back(): void {
    this.go(this.index() - 1);
  }

  stop(): void {
    this.tour.set(null);
    this.index.set(0);
  }

  toggleFold(): void {
    this.folded.update((folded) => !folded);
  }

  /** One of a step's texts: `title`, `look`, `limit`, or the `question` of the asking step. */
  text(tour: Tour, step: TourStep, part: 'title' | 'look' | 'limit' | 'question'): string {
    return this.transloco.translate(`tours.${tour.key}.steps.${step.key}.${part}`);
  }
}
