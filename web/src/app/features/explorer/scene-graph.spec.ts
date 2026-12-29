import { SceneSource, sceneFrom } from './scene-graph';

/** A chain of entities: the root, then one neighbour per hop, each less important than the last. */
function chain(length: number): SceneSource {
  const nodes = Array.from({ length }, (_, index) => ({
    id: `Gene:${index}`,
    label: 'Gene',
    name: `GENE${index}`,
    importance: length - index,
  }));
  return {
    root: 'Gene:0',
    nodes,
    edges: nodes.slice(1).map((node, index) => [`Gene:${index}`, node.id] as [string, string]),
  };
}

describe('sceneFrom', () => {
  it('measures every entity by its relationships away from the starting one', () => {
    const { graph, leftOut } = sceneFrom(chain(4), 10);
    expect(graph.nodes.map((node) => [node.id, node.depth])).toEqual([
      ['Gene:0', 0],
      ['Gene:1', 1],
      ['Gene:2', 2],
      ['Gene:3', 3],
    ]);
    expect(leftOut).toBe(0);
  });

  it('keeps the relationships as pairs of places in the entities it kept', () => {
    const { graph } = sceneFrom(chain(3), 10);
    expect(graph.edges).toEqual([
      [0, 1],
      [1, 2],
    ]);
  });

  it('keeps the starting entity, the nearest ones, and the most important of a distance', () => {
    const source: SceneSource = {
      root: 'Gene:0',
      nodes: [
        { id: 'Gene:0', label: 'Gene', name: 'ROOT' },
        { id: 'Gene:1', label: 'Gene', name: 'WEAK', importance: 0.2 },
        { id: 'Gene:2', label: 'Gene', name: 'STRONG', importance: 9 },
        { id: 'Gene:3', label: 'Gene', name: 'FAR', importance: 40 },
      ],
      // The far entity is the most important of all, but it is two relationships away.
      edges: [
        ['Gene:0', 'Gene:1'],
        ['Gene:0', 'Gene:2'],
        ['Gene:2', 'Gene:3'],
      ],
    };
    const { graph, leftOut } = sceneFrom(source, 3);
    expect(graph.nodes.map((node) => node.name)).toEqual(['ROOT', 'STRONG', 'WEAK']);
    expect(graph.edges).toEqual([
      [0, 2],
      [0, 1],
    ]);
    expect(leftOut).toBe(1);
  });

  it('leaves out what no relationship reaches, since no shell would hold it', () => {
    const source = chain(2);
    source.nodes.push({ id: 'Compound:1', label: 'Compound', name: 'Alphamycin', importance: 99 });
    const { graph, leftOut } = sceneFrom(source, 10);
    expect(graph.nodes.map((node) => node.id)).toEqual(['Gene:0', 'Gene:1']);
    expect(leftOut).toBe(1);
  });
});
