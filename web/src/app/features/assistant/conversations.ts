import { HttpClient, HttpEventType } from '@angular/common/http';
import { Injectable, computed, inject, signal } from '@angular/core';

import { nodeId } from '../../shared/graph/graph-elements';

const AGENT_URL = '/agent/conversations';

/** An entity a tool call returned. A page of neighbours does not name its own entity. */
export interface GraphNode {
  label: string;
  id: string;
  name: string | null;
}

/** A relationship between two entities written Label:id. Symmetric types are not directed. */
export interface GraphEdge {
  source: string;
  target: string;
  type: string;
  directed: boolean;
}

export interface Subgraph {
  nodes: GraphNode[];
  edges: GraphEdge[];
}

/** A tool call of the assistant: a search, the neighbours of an entity, paths... */
export interface Step {
  id: string;
  tool: string;
  args: Record<string, unknown>;
  status: 'running' | 'success' | 'error';
}

/** A turn is answering while its answer streams, and ends answered or with an error. */
export type TurnStatus = 'answering' | 'answered' | 'limit' | 'unavailable';

export interface Turn {
  question: string;
  /** The answer as far as it has streamed, then the whole answer. */
  answer: string;
  /** Tool calls of the answer. The service does not keep them: earlier turns have none. */
  steps: Step[];
  /** Entities and relationships the tool calls returned. */
  graph: Subgraph;
  status: TurnStatus;
}

/** A turn as the service keeps it: it keeps answered questions only. */
interface SavedTurn {
  question: string;
  answer: string;
  graph: Subgraph;
}

/** The events of an answer stream, as the assistant service sends them. */
export type AnswerEvent =
  | { kind: 'tool'; data: { id: string; name: string; args: Record<string, unknown> } }
  | { kind: 'result'; data: { id: string; status: Step['status']; graph: Subgraph | null } }
  | { kind: 'token'; data: { text: string } }
  | { kind: 'done'; data: { answer: string } }
  | { kind: 'error'; data: { code: 'limit' | 'unavailable' } };

const EMPTY_GRAPH: Subgraph = { nodes: [], edges: [] };

/**
 * The complete server-sent events in a stream's text from `offset` on, and the offset past
 * the last of them: the text received so far can end in the middle of an event.
 */
export function readEvents(
  text: string,
  offset: number,
): { events: AnswerEvent[]; offset: number } {
  const events: AnswerEvent[] = [];
  for (let end = text.indexOf('\n\n', offset); end >= 0; end = text.indexOf('\n\n', offset)) {
    const block = text.slice(offset, end);
    offset = end + 2;
    const kind = /^event: (.+)$/m.exec(block)?.[1];
    const data = /^data: (.+)$/m.exec(block)?.[1];
    if (kind && data) {
      events.push({ kind, data: JSON.parse(data) } as AnswerEvent);
    }
  }
  return { events, offset };
}

/** The entities and relationships of two graphs, each once. */
export function mergeGraphs(graph: Subgraph, other: Subgraph): Subgraph {
  const nodes = new Map(graph.nodes.map((node) => [nodeId(node), node]));
  for (const node of other.nodes) {
    // A page of neighbours does not name its own entity: a name another call gave is kept.
    if (node.name !== null || !nodes.has(nodeId(node))) {
      nodes.set(nodeId(node), node);
    }
  }
  const edges = new Map(
    [...graph.edges, ...other.edges].map((edge) => [
      `${edge.source}|${edge.type}|${edge.target}`,
      edge,
    ]),
  );
  return { nodes: [...nodes.values()], edges: [...edges.values()] };
}

/** A turn once one more event of its stream has arrived. */
export function applyEvent(turn: Turn, event: AnswerEvent): Turn {
  switch (event.kind) {
    case 'tool': {
      const { id, name, args } = event.data;
      // Text written before a tool call announces the call rather than answers: it goes.
      return {
        ...turn,
        answer: '',
        steps: [...turn.steps, { id, tool: name, args, status: 'running' }],
      };
    }
    case 'result': {
      const { id, status, graph } = event.data;
      return {
        ...turn,
        steps: turn.steps.map((step) => (step.id === id ? { ...step, status } : step)),
        graph: graph ? mergeGraphs(turn.graph, graph) : turn.graph,
      };
    }
    case 'token':
      return { ...turn, answer: turn.answer + event.data.text };
    case 'done':
      return { ...turn, answer: event.data.answer, status: 'answered' };
    case 'error':
      return { ...turn, status: event.data.code };
  }
}

/** One conversation with the assistant: its turns, and the requests that fill them. */
export class Conversation {
  readonly turns = signal<Turn[]>([]);
  readonly answering = computed(() => this.turns().at(-1)?.status === 'answering');
  /** Set when the questions answered earlier could not be loaded. */
  readonly restoreFailed = signal(false);
  private restoring = false;

  constructor(
    readonly id: string,
    private readonly http: HttpClient,
  ) {}

  /** Loads the questions answered earlier, once: after a reload only the service has them. */
  restore(): void {
    if (this.restoring) {
      return;
    }
    this.restoring = true;
    this.http.get<SavedTurn[]>(`${AGENT_URL}/${this.id}`).subscribe({
      next: (saved) =>
        this.turns.update((turns) => [
          ...saved.map((turn): Turn => ({ ...turn, steps: [], status: 'answered' })),
          ...turns,
        ]),
      error: () => this.restoreFailed.set(true),
    });
  }

  ask(question: string): void {
    if (this.answering()) {
      return;
    }
    const turn: Turn = { question, answer: '', steps: [], graph: EMPTY_GRAPH, status: 'answering' };
    this.turns.update((turns) => [...turns, turn]);
    let offset = 0;
    const read = (text: string | null | undefined) => {
      const received = readEvents(text ?? '', offset);
      offset = received.offset;
      if (received.events.length) {
        this.updateLast((last) => received.events.reduce(applyEvent, last));
      }
    };
    this.http
      .post(
        `${AGENT_URL}/${this.id}/messages`,
        { text: question },
        { observe: 'events', reportProgress: true, responseType: 'text' },
      )
      .subscribe({
        next: (event) => {
          if (event.type === HttpEventType.DownloadProgress) {
            read(event.partialText);
          } else if (event.type === HttpEventType.Response) {
            read(event.body);
          }
        },
        // Refused or cut off before its last event: the turn ends without an answer.
        error: () => this.endUnanswered(),
        complete: () => this.endUnanswered(),
      });
  }

  /** Asks the last question again after it got no answer. */
  retry(): void {
    const last = this.turns().at(-1);
    if (last?.status === 'limit' || last?.status === 'unavailable') {
      this.turns.update((turns) => turns.slice(0, -1));
      this.ask(last.question);
    }
  }

  private endUnanswered(): void {
    if (this.answering()) {
      this.updateLast((last) => ({ ...last, status: 'unavailable' }));
    }
  }

  private updateLast(change: (turn: Turn) => Turn): void {
    this.turns.update((turns) => [...turns.slice(0, -1), change(turns[turns.length - 1])]);
  }
}

/**
 * The conversations opened in this session, by id. They live here rather than in a view, so
 * an answer keeps streaming while the person looks at another tab.
 */
@Injectable({ providedIn: 'root' })
export class Conversations {
  private readonly http = inject(HttpClient);
  private readonly opened = new Map<string, Conversation>();

  get(id: string): Conversation {
    let conversation = this.opened.get(id);
    if (!conversation) {
      conversation = new Conversation(id, this.http);
      this.opened.set(id, conversation);
    }
    return conversation;
  }
}
