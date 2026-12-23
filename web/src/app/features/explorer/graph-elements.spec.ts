import { Neighbor } from '../../core/models';
import { missingElements, neighborElements, nodeId } from './graph-elements';

const gene = { label: 'Gene', id: '1', name: 'GENEA' };
const other = { label: 'Gene', id: '2', name: 'GENEB' };
const compound = { label: 'Compound', id: '1', name: 'Alphamycin' };

function neighbor(entity = other, type = 'INTERACTS', direction: Neighbor['direction'] = 'both') {
  return { relationship_type: type, direction, relationship_properties: {}, entity };
}

describe('neighborElements', () => {
  it('keys nodes by label and id, since ids repeat across labels', () => {
    expect(nodeId(gene)).not.toEqual(nodeId(compound));
  });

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
});

describe('missingElements', () => {
  it('keeps only elements not in the graph, each once', () => {
    const elements = neighborElements(gene, [neighbor(), neighbor()]);
    const fresh = missingElements(new Set(['Gene:1']), elements);
    expect(fresh.nodes.map((node) => node.id)).toEqual(['Gene:2']);
    expect(fresh.edges).toHaveLength(1);
  });
});
