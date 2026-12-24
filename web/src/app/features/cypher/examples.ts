/** Queries to start from, each showing one idea of Cypher on the real graph. */
export interface CypherExample {
  /** Translation key under cypher.examples. */
  key: string;
  query: string;
}

export const EXAMPLES: CypherExample[] = [
  {
    key: 'treats',
    query: `MATCH (c:Compound)-[r:TREATS]->(d:Disease {name: 'multiple sclerosis'})
RETURN c, r, d`,
  },
  {
    key: 'central',
    query: `MATCH (g:Gene)
RETURN g.name AS gene, round(g.pagerank, 2) AS pagerank
ORDER BY g.pagerank DESC
LIMIT 10`,
  },
  {
    key: 'associated',
    query: `MATCH (d:Disease)-[:ASSOCIATES]->(g:Gene)
RETURN d.name AS disease, count(g) AS genes
ORDER BY genes DESC
LIMIT 10`,
  },
  {
    key: 'path',
    query: `MATCH p = shortestPath(
  (:Compound {name: 'Metformin'})-[*..4]-(:Disease {name: "Alzheimer's disease"})
)
RETURN p`,
  },
  {
    key: 'shared',
    query: `MATCH (:Compound {name: 'Metformin'})-[:CAUSES]->(s:SideEffect)
      <-[:CAUSES]-(:Compound {name: 'Sitagliptin'})
RETURN s.name AS side_effect
ORDER BY side_effect`,
  },
];
