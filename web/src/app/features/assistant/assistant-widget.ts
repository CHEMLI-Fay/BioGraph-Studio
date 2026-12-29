import {
  Component,
  ElementRef,
  afterRenderEffect,
  computed,
  effect,
  inject,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import { TranslocoDirective, TranslocoService } from '@jsverse/transloco';
import { NgIcon } from '@ng-icons/core';
import { MatTooltipModule } from '@angular/material/tooltip';

import { EntityAvatar } from '../../shared/entity-avatar';
import { nodeId, parseNodeId } from '../../shared/graph/graph-elements';
import { AnswerGraph } from './answer-graph';
import { AnswerText } from './answer-text';
import { AssistantDock } from './assistant-dock';
import { GraphNode, Step } from './conversations';

/** Questions to start from (assistant.suggestions.<key>), each shown with a type's photo. */
const SUGGESTIONS = [
  { key: 'metformin', label: 'Compound' },
  { key: 'alzheimer', label: 'Disease' },
  { key: 'brca1', label: 'Gene' },
  { key: 'tp53', label: 'Pathway' },
];

/** A tool call in words, and the relationship type it follows, if any. */
interface StepView {
  text: string;
  relationship?: string;
}

/**
 * The assistant, as a widget docked in the corner of every view rather than a view of its own.
 *
 * A question about the graph comes up while looking at the graph, so the assistant follows the
 * person across the application instead of asking them to leave what they were reading. The
 * bubble opens a panel; the panel can grow to most of the window for a long answer or a graph.
 */
@Component({
  selector: 'app-assistant-widget',
  imports: [AnswerGraph, AnswerText, EntityAvatar, MatTooltipModule, NgIcon, TranslocoDirective],
  templateUrl: './assistant-widget.html',
  styleUrl: './assistant-widget.scss',
})
export class AssistantWidget {
  protected readonly dock = inject(AssistantDock);
  private readonly transloco = inject(TranslocoService);

  protected readonly conversation = this.dock.conversation;
  protected readonly turns = computed(() => this.conversation().turns());
  protected readonly suggestions = SUGGESTIONS;
  protected readonly draft = signal('');
  protected readonly canSend = computed(
    () => !!this.draft().trim() && !this.conversation().answering(),
  );

  /** The graphs of the turns: unchanged while an answer streams its text. */
  private readonly graphs = computed(() => this.turns().map((turn) => turn.graph), {
    equal: (a, b) => a.length === b.length && a.every((graph, index) => graph === b[index]),
  });

  /** Entities of the whole conversation by Label:id: an answer can cite an earlier one. */
  protected readonly entities = computed(() => {
    const entities = new Map<string, GraphNode>();
    for (const node of this.graphs().flatMap((graph) => graph.nodes)) {
      if (node.name !== null || !entities.has(nodeId(node))) {
        entities.set(nodeId(node), node);
      }
    }
    return entities;
  });

  private readonly thread = viewChild<ElementRef<HTMLElement>>('thread');
  private readonly field = viewChild<ElementRef<HTMLTextAreaElement>>('field');
  /** The view follows the answer as it grows, unless the reader has scrolled up. */
  private following = true;

  constructor() {
    // Only once it is opened: a widget nobody opened asks the service for nothing.
    effect(() => {
      if (this.dock.open()) {
        const conversation = this.conversation();
        untracked(() => conversation.restore());
      }
    });
    afterRenderEffect(() => {
      this.turns();
      const thread = this.thread()?.nativeElement;
      if (thread && this.following) {
        thread.scrollTop = thread.scrollHeight;
      }
    });
  }

  protected ask(question: string): void {
    const text = question.trim();
    if (text && !this.conversation().answering()) {
      this.following = true;
      this.conversation().ask(text);
    }
  }

  protected send(event?: Event): void {
    event?.preventDefault();
    if (!this.canSend()) {
      return;
    }
    this.ask(this.draft());
    this.draft.set('');
    const field = this.field()?.nativeElement;
    if (field) {
      field.value = '';
      this.fit(field);
    }
  }

  protected onEnter(event: Event): void {
    const key = event as KeyboardEvent;
    // Shift+Enter starts a new line; Enter while composing an accented letter confirms it.
    if (!key.shiftKey && !key.isComposing) {
      event.preventDefault();
      this.send();
    }
  }

  protected onInput(field: HTMLTextAreaElement): void {
    this.draft.set(field.value);
    this.fit(field);
  }

  protected retry(): void {
    this.following = true;
    this.conversation().retry();
  }

  protected startOver(): void {
    this.draft.set('');
    this.following = true;
    this.dock.startOver();
  }

  protected onScroll(thread: HTMLElement): void {
    const { scrollTop, scrollHeight, clientHeight } = thread;
    this.following = scrollHeight - scrollTop - clientHeight < 80;
  }

  protected stepView(step: Step): StepView {
    const args = step.args;
    const say = (key: string, params: Record<string, unknown> = {}) =>
      this.transloco.translate(`assistant.steps.${key}`, params);
    switch (step.tool) {
      case 'search_entities':
        return {
          text: args['label']
            ? say('searchType', {
                type: this.typeName(args['label'], 'noun'),
                query: args['query'],
              })
            : say('search', { query: args['query'] }),
        };
      case 'get_entity':
        return { text: say('entity', { name: this.nameOf(args['entity']) }) };
      case 'get_neighbors': {
        const name = this.nameOf(args['entity']);
        const text = args['neighbor_label']
          ? say('neighborsType', { type: this.typeName(args['neighbor_label'], 'plural'), name })
          : say('neighbors', { name });
        return { text, relationship: args['relationship_type'] as string | undefined };
      }
      case 'find_paths':
        return {
          text: say('paths', {
            source: this.nameOf(args['source']),
            target: this.nameOf(args['target']),
          }),
        };
      case 'rank_entities':
        return {
          text: args['label']
            ? say('rankType', { type: this.typeName(args['label'], 'noun') })
            : say('rank'),
        };
      case 'search_literature':
        return { text: say('literature', { query: args['query'] }) };
      default:
        return { text: say('other') };
    }
  }

  /** The field grows with its text, up to the height its style allows. */
  private fit(field: HTMLTextAreaElement): void {
    field.style.height = 'auto';
    field.style.height = `${field.scrollHeight}px`;
  }

  /** The name of a type in a step: its noun inside a sentence, its plural title at the start. */
  private typeName(label: unknown, form: 'noun' | 'plural'): string {
    return this.transloco.translate(`types.${label}.${form}`);
  }

  /** The name of an entity a tool call refers to as Label:id, or its id if none named it. */
  private nameOf(reference: unknown): string {
    const key = String(reference ?? '')
      .replace(/^\[\[|\]\]$/g, '')
      .trim();
    return this.entities().get(key)?.name ?? parseNodeId(key)?.id ?? key;
  }
}
