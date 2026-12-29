import { Neighbor, Path } from '../../core/models';
import {
  layeredPositions,
  missingElements,
  neighborElements,
  nodeId,
  parseNodeId,
  pathElements,
} from './graph-elements';

const gene = { label: 'Gene', id: '1', name: 'GENEA' };
const other = { label: 'Gene', id: '2', name: 'GENEB' };
const compound = { label: 'Compound', id: '1', name: 'Alphamycin' };
const disease = { label: 'Disease', id: 'DOID:1', name: 'Disease one' };

function neighbor(
  entity = other,
  type = 'INTERACTS',
  direction: Neighbor['direction'] = 'both',
  importance = 1,
): Neighbor {
  return { relationship_type: type, direction, relationship_properties: {}, entity, importance };
}

describe('node ids', () => {
  it('keys nodes by label and id, since ids repeat across labels', () => {
    expect(nodeId(gene)).not.toEqual(nodeId(compound));
  });

  it('reads an id back, even when the entity id holds a colon', () => {
    expect(parseNodeId(nodeId(disease))).toEqual({ label: 'Disease', id: 'DOID:1' });
  });

  it.each([undefined, '', 'Disease', 'Disease:', ':DOID:1', 'Unknown:1'])('rejects %s', (value) =>
    expect(parseNodeId(value)).toBeNull(),
  );
});

describe('neighborElements', () => {
  it('orients edges from the stored direction', () => {
    const outgoing = neighborElements(gene, [neighbor(other, 'REGULATES', 'out')]).edges[0];
    const incoming = neighborElements(gene, [neighbor(compound, 'BINDS', 'in')]).edges[0];
    expect([outgoing.source, outgoing.target, outgoing.directed]).toEqual([
      'Gene:1',
      'Gene:2',
      true,
    ]);
    expect([incoming.source, incoming.target]).toEqual(['Compound:1', 'Gene:1']);
  });

  it('gives a symmetric relationship the same id from either end', () => {
    const fromA = neighborElements(gene, [neighbor(other)]).edges[0];
    const fromB = neighborElements(other, [neighbor(gene)]).edges[0];
    expect(fromA.id).toEqual(fromB.id);
    expect(fromA.directed).toBe(false);
  });

  it('carries the importance of each neighbour, so the filters can rank what is drawn', () => {
    const { nodes } = neighborElements(gene, [neighbor(other, 'INTERACTS', 'both', 4.5)]);
    // The entity explored from is not the one the page ranked, so it keeps no score.
    expect(nodes.map((node) => [node.id, node.importance])).toEqual([
      ['Gene:1', undefined],
      ['Gene:2', 4.5],
    ]);
  });
});

describe('pathElements', () => {
  // Alphamycin binds GENEA, which interacts with GENEB; GENEB is associated with the disease.
  const viaGeneA: Path = {
    length: 3,
    nodes: [compound, gene, other, disease],
    relationships: [
      { type: 'BINDS', direction: 'out' },
      { type: 'INTERACTS', direction: 'both' },
      { type: 'ASSOCIATES', direction: 'in' },
    ],
  };
  const viaGeneB: Path = {
    length: 3,
    nodes: [compound, other, gene, disease],
    relationships: [
      { type: 'BINDS', direction: 'out' },
      { type: 'INTERACTS', direction: 'both' },
      { type: 'ASSOCIATES', direction: 'in' },
    ],
  };

  it('orients each step as read from the source', () => {
    const { edges } = pathElements([viaGeneA]);
    expect(edges.map((e) => [e.source, e.type, e.target, e.directed])).toEqual([
      ['Compound:1', 'BINDS', 'Gene:1', true],
      ['Gene:1', 'INTERACTS', 'Gene:2', false],
      ['Disease:DOID:1', 'ASSOCIATES', 'Gene:2', true],
    ]);
  });

  it('shares edge ids with the explorer', () => {
    const fromPath = pathElements([viaGeneA]).edges[0];
    const fromNeighbors = neighborElements(gene, [neighbor(compound, 'BINDS', 'in')]).edges[0];
    expect(fromPath.id).toEqual(fromNeighbors.id);
  });

  it('draws shared nodes and edges once', () => {
    const { nodes, edges } = pathElements([viaGeneA, viaGeneB]);
    expect(nodes).toHaveLength(4);
    // INTERACTS is symmetric: GENEA-GENEB and GENEB-GENEA are the same edge.
    expect(edges).toHaveLength(5);
  });
});

describe('layeredPositions', () => {
  it('places nodes in one column per hop, each column centred', () => {
    const positions = layeredPositions(
      [
        { length: 2, nodes: [compound, gene, disease], relationships: [] },
        { length: 2, nodes: [compound, other, disease], relationships: [] },
      ],
      { x: 100, y: 50 },
    );
    expect(positions.get('Compound:1')).toEqual({ x: 0, y: 0 });
    expect(positions.get('Gene:1')).toEqual({ x: 100, y: -25 });
    expect(positions.get('Gene:2')).toEqual({ x: 100, y: 25 });
    expect(positions.get('Disease:DOID:1')).toEqual({ x: 200, y: 0 });
  });
});

describe('missingElements', () => {
  it('keeps only elements not in the graph, each once', () => {
    const elements = neighborElements(gene, [neighbor(), neighbor()]);
    const fresh = missingElements(new Set(['Gene:1']), elements);
    expect(fresh.nodes.map((node) => node.id)).toEqual(['Gene:2']);
    expect(fresh.edges).toHaveLength(1);
  });
});
