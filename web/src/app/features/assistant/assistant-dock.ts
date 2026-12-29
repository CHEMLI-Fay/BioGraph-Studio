import { Injectable, computed, effect, inject, signal } from '@angular/core';

import { Session } from '../../core/session';
import { Conversations } from './conversations';

interface SavedDock {
  conversationId?: string;
}

/**
 * The state of the assistant widget, outside the widget itself so the command palette, a
 * shortcut and any view can open it and put a question to it.
 *
 * The conversation it shows is kept per person: after a reload the widget asks the service
 * for the questions it already answered, instead of starting an empty thread. The panel
 * itself always starts closed, since nobody asked for it yet.
 */
@Injectable({ providedIn: 'root' })
export class AssistantDock {
  private readonly conversations = inject(Conversations);
  private readonly session = inject(Session);

  readonly open = signal(false);
  /** The panel covers most of the window, for a long answer or a graph. */
  readonly expanded = signal(false);
  readonly conversationId = signal<string>(crypto.randomUUID());

  readonly conversation = computed(() => this.conversations.get(this.conversationId()));
  /** True while an answer is being written and the panel is closed: the bubble says so. */
  readonly working = computed(() => this.conversation().answering());

  constructor() {
    const saved = this.session.read<SavedDock>('assistant');
    if (saved?.conversationId) {
      this.conversationId.set(saved.conversationId);
    }
    effect(() =>
      this.session.write('assistant', {
        conversationId: this.conversationId(),
      } satisfies SavedDock),
    );
  }

  show(): void {
    this.open.set(true);
  }

  hide(): void {
    this.open.set(false);
  }

  toggle(): void {
    this.open.update((open) => !open);
  }

  /** Starts an empty conversation. The previous one stays in the service until it restarts. */
  startOver(): void {
    this.conversationId.set(crypto.randomUUID());
    this.expanded.set(false);
  }

  /** Opens the widget on a question, from a view or the command palette. */
  askFromView(question: string): void {
    this.show();
    this.conversation().ask(question);
  }
}
