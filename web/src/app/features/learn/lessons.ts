/**
 * The lessons of the learning mode, in the order they build on each other.
 *
 * Every lesson is answered with Cypher against the real graph, and checked by running
 * the reference query beside the attempt: nothing is hard-coded as an expected answer,
 * so a lesson stays true if the data is imported again.
 */
export interface Lesson {
  /** Translation key under `learn.lessons`: title, task, and the hints in order. */
  key: string;
  /** How many hints the translations hold for this lesson. */
  hints: number;
  /** What the editor opens with: enough to start, not enough to pass. */
  start: string;
  /** The query the attempt is compared against. */
  reference: string;
}

export const LESSONS: Lesson[] = [
  {
    key: 'match',
    hints: 2,
    start: `MATCH (c:Compound)
RETURN c.name AS name
LIMIT 5`,
    reference: `MATCH (c:Compound {name: 'Metformin'})
RETURN c.id AS id`,
  },
  {
    key: 'relationship',
    hints: 2,
    start: `MATCH (c:Compound {name: 'Metformin'})
RETURN c.name AS name`,
    reference: `MATCH (:Compound {name: 'Metformin'})-[:TREATS]->(d:Disease)
RETURN d.name AS disease
ORDER BY disease`,
  },
  {
    key: 'direction',
    hints: 2,
    start: `MATCH (d:Disease {name: "Alzheimer's disease"})
RETURN d.name AS disease`,
    reference: `MATCH (:Disease {name: "Alzheimer's disease"})-[:ASSOCIATES]->(g:Gene)
RETURN count(g) AS genes`,
  },
  {
    key: 'aggregate',
    hints: 2,
    start: `MATCH (d:Disease)-[:ASSOCIATES]->(g:Gene)
RETURN d.name AS disease, g.name AS gene
LIMIT 5`,
    reference: `MATCH (d:Disease)-[:ASSOCIATES]->(g:Gene)
RETURN d.name AS disease, count(g) AS genes
ORDER BY genes DESC, disease
LIMIT 5`,
  },
  {
    key: 'hops',
    hints: 2,
    start: `MATCH (:Disease {name: "Alzheimer's disease"})-[:ASSOCIATES]->(g:Gene)
RETURN g.name AS gene
LIMIT 5`,
    reference: `MATCH (:Disease {name: "Alzheimer's disease"})-[:ASSOCIATES]->(:Gene)<-[:BINDS]-(c:Compound)
RETURN DISTINCT c.name AS compound
ORDER BY compound
LIMIT 10`,
  },
  {
    key: 'shortest',
    hints: 2,
    start: `MATCH (c:Compound {name: 'Metformin'}), (d:Disease {name: "Alzheimer's disease"})
RETURN c.name AS compound, d.name AS disease`,
    reference: `MATCH p = shortestPath(
  (:Compound {name: 'Metformin'})-[*..4]-(:Disease {name: "Alzheimer's disease"})
)
RETURN length(p) AS hops`,
  },
];
