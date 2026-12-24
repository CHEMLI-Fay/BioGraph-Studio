import { Component, computed, input } from '@angular/core';
import { TranslocoDirective } from '@jsverse/transloco';

import { GraphCard } from '../../shared/graph/graph-card';
import {
  EdgeData,
  GraphElements,
  NodeData,
  parseNodeId,
  toNode,
} from '../../shared/graph/graph-elements';
import { citedKeys } from './answer-text';
import { GraphNode, Subgraph } from './conversations';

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

/** The graph under an answer, when the entities it cites are related. */
@Component({
  selector: 'app-answer-graph',
  imports: [GraphCard, TranslocoDirective],
  template: `
    @if (elements(); as elements) {
      <app-graph-card *transloco="let t" [elements]="elements" [caption]="t('assistant.graph')" />
    }
  `,
  styles: `
    :host {
      display: block;
    }
    app-graph-card {
      margin-top: 16px;
    }
  `,
})
export class AnswerGraph {
  readonly answer = input.required<string>();
  readonly graph = input.required<Subgraph>();
  readonly entities = input.required<ReadonlyMap<string, GraphNode>>();

  protected readonly elements = computed(
    () => citedGraph(this.answer(), this.graph(), this.entities()),
    // The entities of the conversation change with every answer: redraw only on a change.
    { equal: (a, b) => JSON.stringify(a) === JSON.stringify(b) },
  );
}
