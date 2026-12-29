import { LABEL_STYLES, labelStyle } from '../../core/labels';
import { Direction, EntityKey, EntityRef, Neighbor, Path } from '../../core/models';
import { nodeIcon } from './node-glyph';

export interface NodeData {
  id: string;
  label: string;
  entityId: string;
  name: string;
  /** Pictogram of the label, drawn white inside the node. */
  icon: string;
  /** Photograph of the label, drawn inside the node an exploration starts from. */
  image: string;
  /** PageRank, where the view knows it. A node without one is never filtered out. */
  importance?: number;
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

export interface Position {
  x: number;
  y: number;
}

/** Ids are unique per label only (a gene and a compound may share one), so the label is part of the key. */
export function nodeId(entity: EntityKey): string {
  return `${entity.label}:${entity.id}`;
}

/** Reads a node id back ("Disease:DOID:9352"): labels never contain a colon, ids may. */
export function parseNodeId(value: string | null | undefined): EntityKey | null {
  const separator = value?.indexOf(':') ?? -1;
  if (!value || separator < 1 || separator === value.length - 1) {
    return null;
  }
  const label = value.slice(0, separator);
  return label in LABEL_STYLES ? { label, id: value.slice(separator + 1) } : null;
}

export function toNode(entity: EntityRef, importance?: number): NodeData {
  const data: NodeData = {
    id: nodeId(entity),
    label: entity.label,
    entityId: entity.id,
    name: entity.name,
    icon: nodeIcon(entity.label),
    image: labelStyle(entity.label).image,
  };
  return importance === undefined ? data : { ...data, importance };
}

/**
 * The edge between two nodes, `direction` being read from `from`.
 *
 * A symmetric relationship (direction "both") is stored once with an arbitrary arrow, so its
 * endpoints are put in a canonical order: reaching it from either end yields the same edge id.
 */
function edge(from: string, type: string, to: string, direction: Direction): EdgeData {
  const [source, target] =
    direction === 'out' ? [from, to] : direction === 'in' ? [to, from] : [from, to].sort();
  return {
    id: `${source}|${type}|${target}`,
    source,
    target,
    type,
    directed: direction !== 'both',
  };
}

/** Nodes and edges between an entity and a page of its neighbours. */
export function neighborElements(center: EntityRef, neighbors: Neighbor[]): GraphElements {
  const centerId = nodeId(center);
  return {
    nodes: [
      toNode(center),
      ...neighbors.map((neighbor) => toNode(neighbor.entity, neighbor.importance)),
    ],
    edges: neighbors.map((neighbor) =>
      edge(centerId, neighbor.relationship_type, nodeId(neighbor.entity), neighbor.direction),
    ),
  };
}

/** The union of several paths, each node and edge once. */
export function pathElements(paths: Path[]): GraphElements {
  const elements: GraphElements = { nodes: [], edges: [] };
  for (const path of paths) {
    elements.nodes.push(...path.nodes.map(toNode));
    path.relationships.forEach((step, index) => {
      const [from, to] = [path.nodes[index], path.nodes[index + 1]];
      elements.edges.push(edge(nodeId(from), step.type, nodeId(to), step.direction));
    });
  }
  return missingElements(new Set(), elements);
}

/**
 * Positions for the union of shortest paths: one column per hop, each column centred.
 *
 * On a shortest path a node's index is its distance from the source, so a node belongs to the
 * same column on every path it appears on. Nodes keep the order of the paths they first appear on.
 */
export function layeredPositions(
  paths: Path[],
  spacing = { x: 200, y: 64 },
): Map<string, Position> {
  const columns: string[][] = [];
  const seen = new Set<string>();
  for (const path of paths) {
    path.nodes.forEach((node, index) => {
      const id = nodeId(node);
      if (!seen.has(id)) {
        seen.add(id);
        (columns[index] ??= []).push(id);
      }
    });
  }
  const positions = new Map<string, Position>();
  columns.forEach((column, x) =>
    column.forEach((id, row) =>
      positions.set(id, { x: x * spacing.x, y: (row - (column.length - 1) / 2) * spacing.y }),
    ),
  );
  return positions;
}

/** Elements whose id is not in the graph yet, each once. */
export function missingElements(existing: Set<string>, elements: GraphElements): GraphElements {
  const seen = new Set(existing);
  const keep = <T extends { id: string }>(items: T[]) =>
    items.filter((item) => !seen.has(item.id) && seen.add(item.id));
  return { nodes: keep(elements.nodes), edges: keep(elements.edges) };
}
