import { labelStyle } from '../../core/labels';
import { EntityRef, Neighbor } from '../../core/models';

export interface NodeData {
  id: string;
  label: string;
  entityId: string;
  name: string;
  color: string;
  shape: string;
}

export interface EdgeData {
  id: string;
  source: string;
  target: string;
  type: string;
  directed: boolean;
}

export interface GraphElements {
  nodes: NodeData[];
  edges: EdgeData[];
}

/** Ids are unique per label only (a gene and a compound may share one), so the label is part of the key. */
export function nodeId(entity: EntityRef): string {
  return `${entity.label}:${entity.id}`;
}

export function toNode(entity: EntityRef): NodeData {
  const style = labelStyle(entity.label);
  return {
    id: nodeId(entity),
    label: entity.label,
    entityId: entity.id,
    name: entity.name,
    color: style.color,
    shape: style.shape,
  };
}

/**
 * Nodes and edges between an entity and a page of its neighbours.
 *
 * A symmetric relationship (direction "both") is stored once with an arbitrary arrow, so its
 * endpoints are put in a canonical order: expanding either end yields the same edge id.
 */
export function neighborElements(center: EntityRef, neighbors: Neighbor[]): GraphElements {
  const centerId = nodeId(center);
  const nodes = [toNode(center)];
  const edges: EdgeData[] = [];
  for (const neighbor of neighbors) {
    const otherId = nodeId(neighbor.entity);
    nodes.push(toNode(neighbor.entity));
    const directed = neighbor.direction !== 'both';
    const [source, target] =
      neighbor.direction === 'out'
        ? [centerId, otherId]
        : neighbor.direction === 'in'
          ? [otherId, centerId]
          : [centerId, otherId].sort();
    edges.push({
      id: `${source}|${neighbor.relationship_type}|${target}`,
      source,
      target,
      type: neighbor.relationship_type,
      directed,
    });
  }
  return { nodes, edges };
}

/** Elements whose id is not in the graph yet, each once. */
export function missingElements(existing: Set<string>, elements: GraphElements): GraphElements {
  const seen = new Set(existing);
  const keep = <T extends { id: string }>(items: T[]) =>
    items.filter((item) => !seen.has(item.id) && seen.add(item.id));
  return { nodes: keep(elements.nodes), edges: keep(elements.edges) };
}
