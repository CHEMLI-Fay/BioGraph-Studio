/** An entity to draw in space, as the explorer reads it from the canvas. */
export interface SceneNode {
  id: string;
  label: string;
  name: string;
  /** Relationships away from the entity the exploration started from. */
  depth: number;
  /** PageRank, when the page that brought the entity carried one. */
  importance?: number;
}

/** What the scene draws: entities, and the relationships between them as index pairs. */
export interface SceneGraph {
  nodes: SceneNode[];
  edges: [number, number][];
}

/** The visible part of the canvas, as plain data the scene can be built from. */
export interface SceneSource {
  root: string;
  nodes: { id: string; label: string; name: string; importance?: number }[];
  edges: [string, string][];
}

/** Relationships away from the root, for every entity reachable from it. */
function depthsFrom(source: SceneSource): Map<string, number> {
  const neighbours = new Map<string, string[]>();
  const link = (from: string, to: string) => {
    const held = neighbours.get(from);
    if (held) {
      held.push(to);
    } else {
      neighbours.set(from, [to]);
    }
  };
  for (const [from, to] of source.edges) {
    link(from, to);
    link(to, from);
  }
  const depths = new Map([[source.root, 0]]);
  let front = [source.root];
  for (let depth = 1; front.length; depth++) {
    const next: string[] = [];
    for (const id of front) {
      for (const neighbour of neighbours.get(id) ?? []) {
        if (!depths.has(neighbour)) {
          depths.set(neighbour, depth);
          next.push(neighbour);
        }
      }
    }
    front = next;
  }
  return depths;
}

/**
 * The scene for what the canvas shows, holding at most `max` entities: the starting one, then
 * the nearest, and among those at the same distance the most important. Keeping the nearest
 * first matters because the scene places entities on shells by distance, and a shell with a
 * handful of entities left on it no longer reads as a distance. Entities no relationship
 * reaches from the start are left out, and so are the relationships to anything dropped.
 */
export function sceneFrom(
  source: SceneSource,
  max: number,
): { graph: SceneGraph; leftOut: number } {
  const depths = depthsFrom(source);
  const reachable = source.nodes.filter((node) => depths.has(node.id));
  const ranked = [...reachable].sort(
    (a, b) =>
      Number(b.id === source.root) - Number(a.id === source.root) ||
      (depths.get(a.id) ?? 0) - (depths.get(b.id) ?? 0) ||
      (b.importance ?? 0) - (a.importance ?? 0) ||
      a.name.localeCompare(b.name),
  );
  const kept = ranked.slice(0, max);
  const places = new Map(kept.map((node, index) => [node.id, index]));
  return {
    graph: {
      nodes: kept.map((node) => ({ ...node, depth: depths.get(node.id) ?? 0 })),
      edges: source.edges
        .filter(([from, to]) => places.has(from) && places.has(to))
        .map(([from, to]) => [places.get(from)!, places.get(to)!] as [number, number]),
    },
    leftOut: source.nodes.length - kept.length,
  };
}
