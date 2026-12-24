import {
  Component,
  ElementRef,
  afterRenderEffect,
  computed,
  effect,
  inject,
  input,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import { Router } from '@angular/router';
import { TranslocoDirective, TranslocoService } from '@jsverse/transloco';
import { NgIcon } from '@ng-icons/core';

import { Workspace } from '../../core/workspace';
import { EntityAvatar } from '../../shared/entity-avatar';
import { nodeId, parseNodeId } from '../../shared/graph/graph-elements';
import { AnswerGraph } from './answer-graph';
import { AnswerText } from './answer-text';
import { Conversations, GraphNode, Step } from './conversations';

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
 * A conversation with the graph assistant. The answer streams in as it is written, after
 * the lookups it needs, shown in words; the entities it cites open their page, and a graph
 * shows how they are related. The conversation id is in the URL, so each tab holds its own.
 */
@Component({
  selector: 'app-assistant-page',
  imports: [AnswerGraph, AnswerText, EntityAvatar, NgIcon, TranslocoDirective],
  templateUrl: './assistant-page.html',
  styleUrl: './assistant-page.scss',
  host: { '(scroll)': 'onScroll()' },
})
export class AssistantPage {
  private readonly conversations = inject(Conversations);
  private readonly workspace = inject(Workspace);
  private readonly router = inject(Router);
  private readonly transloco = inject(TranslocoService);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
  private readonly tabId = this.workspace.activeId();

  /** Route parameter: the id of the conversation. */
  readonly conversationId = input.required<string>({ alias: 'conversation' });

  protected readonly conversation = computed(() => this.conversations.get(this.conversationId()));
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

  private readonly title = computed(() => this.turns()[0]?.question ?? '');
  private readonly field = viewChild<ElementRef<HTMLTextAreaElement>>('field');
  /** The view follows the answer as it grows, unless the reader has scrolled up. */
  private following = true;

  constructor() {
    effect(() => {
      const conversation = this.conversation();
      untracked(() => conversation.restore());
    });
    // The tab is named after the first question.
    effect(() => {
      const title = this.title();
      if (title) {
        this.workspace.describe(this.tabId, { title });
      }
    });
    afterRenderEffect(() => {
      this.turns();
      if (this.following) {
        this.host.scrollTop = this.host.scrollHeight;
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

  /** A new conversation in this tab; this one stays among the recent items. */
  protected startOver(): void {
    this.draft.set('');
    this.following = true;
    void this.router.navigateByUrl('/assistant');
  }

  protected onScroll(): void {
    const { scrollTop, scrollHeight, clientHeight } = this.host;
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
