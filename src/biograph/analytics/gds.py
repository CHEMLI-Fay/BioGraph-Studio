"""Projections and algorithms from the Graph Data Science library.

GDS does not compute on the stored graph. It loads a compact in-memory copy,
called a projection, where nodes are consecutive integers and relationships are
compressed adjacency lists. That copy is a named server-side resource holding
heap until it is dropped, so every projection here is scoped to a context
manager and dropped in a `finally` block.
"""

import logging
from collections.abc import Collection, Iterator, Sequence
from contextlib import contextmanager
from typing import Any

from neo4j import Driver

from biograph.ingest.hetionet import LABELS, RELATIONSHIP_TYPES

logger = logging.getLogger(__name__)

# Hetionet declares every relationship pattern as readable in both directions
# except `regulates`, where the arrow carries the meaning. Centrality and
# community algorithms follow direction, so projecting a symmetric relationship
# as directed would hide half of every node's neighbourhood.
DIRECTED_TYPES = frozenset({"REGULATES"})


def relationship_projection(
    rel_types: Collection[str] | None = None,
) -> dict[str, dict[str, str]]:
    """Build the relationship projection, one entry per type with its orientation."""
    selected = sorted(rel_types) if rel_types is not None else sorted(RELATIONSHIP_TYPES.values())
    unknown = set(selected) - set(RELATIONSHIP_TYPES.values())
    if unknown:
        raise ValueError(f"Unknown relationship types: {sorted(unknown)}")
    return {
        rel_type: {
            "type": rel_type,
            "orientation": "NATURAL" if rel_type in DIRECTED_TYPES else "UNDIRECTED",
        }
        for rel_type in selected
    }


@contextmanager
def projection(
    driver: Driver,
    name: str,
    database: str,
    labels: Collection[str] | None = None,
    rel_types: Collection[str] | None = None,
) -> Iterator[str]:
    """Create a named in-memory projection and drop it on the way out."""
    drop(driver, name, database)  # a leftover from an interrupted run blocks creation
    nodes = sorted(labels) if labels is not None else sorted(LABELS.values())
    relationships = relationship_projection(rel_types)
    record = _call(
        driver,
        "CALL gds.graph.project($name, $nodes, $relationships) "
        "YIELD nodeCount, relationshipCount, projectMillis",
        database,
        name=name,
        nodes=nodes,
        relationships=relationships,
    )
    logger.info(
        "Projected %s: %d nodes, %d relationships in %.1fs",
        name,
        record["nodeCount"],
        record["relationshipCount"],
        record["projectMillis"] / 1000,
    )
    try:
        yield name
    finally:
        drop(driver, name, database)
        logger.info("Dropped projection %s", name)


def drop(driver: Driver, name: str, database: str) -> None:
    """Release a projection. The `false` argument makes a missing graph a no-op.

    Naming the yielded field avoids a driver warning about the deprecated
    `schema` column the procedure returns by default.
    """
    driver.execute_query(
        "CALL gds.graph.drop($name, false) YIELD graphName RETURN graphName",
        name=name,
        database_=database,
    )


def write_pagerank(
    driver: Driver, graph: str, database: str, write_property: str, max_iterations: int = 100
) -> dict[str, Any]:
    """Score nodes by recursive importance: a node matters if important nodes point at it.

    The library default of 20 iterations is not enough on this graph: the scores
    are still moving when the limit is reached, so the run stops before the
    ranking has settled.
    """
    record = _call(
        driver,
        "CALL gds.pageRank.write($graph, {writeProperty: $property, maxIterations: $iterations}) "
        "YIELD nodePropertiesWritten, ranIterations, didConverge, computeMillis",
        database,
        graph=graph,
        property=write_property,
        iterations=max_iterations,
    )
    logger.info(
        "PageRank -> %s: %d nodes, %d iterations, converged=%s, %.1fs",
        write_property,
        record["nodePropertiesWritten"],
        record["ranIterations"],
        record["didConverge"],
        record["computeMillis"] / 1000,
    )
    if not record["didConverge"]:
        logger.warning(
            "PageRank hit the %d-iteration limit without converging; the scores "
            "still rank nodes but are not settled",
            max_iterations,
        )
    return record


def write_components(
    driver: Driver, graph: str, database: str, write_property: str
) -> dict[str, Any]:
    """Label each weakly connected component: the islands of the graph."""
    record = _call(
        driver,
        "CALL gds.wcc.write($graph, {writeProperty: $property}) "
        "YIELD nodePropertiesWritten, componentCount, computeMillis",
        database,
        graph=graph,
        property=write_property,
    )
    logger.info(
        "Connected components -> %s: %d components over %d nodes, %.1fs",
        write_property,
        record["componentCount"],
        record["nodePropertiesWritten"],
        record["computeMillis"] / 1000,
    )
    return record


def write_communities(
    driver: Driver, graph: str, database: str, write_property: str
) -> dict[str, Any]:
    """Group densely connected nodes with Louvain modularity optimisation."""
    record = _call(
        driver,
        "CALL gds.louvain.write($graph, {writeProperty: $property}) "
        "YIELD nodePropertiesWritten, communityCount, modularity, ranLevels, computeMillis",
        database,
        graph=graph,
        property=write_property,
    )
    logger.info(
        "Louvain -> %s: %d communities, modularity %.3f, %d levels, %.1fs",
        write_property,
        record["communityCount"],
        record["modularity"],
        record["ranLevels"],
        record["computeMillis"] / 1000,
    )
    return record


def mutate_embeddings(
    driver: Driver,
    graph: str,
    database: str,
    mutate_property: str,
    dimensions: int,
    weights: Sequence[float],
    normalization: float,
    random_seed: int,
    concurrency: int,
) -> dict[str, Any]:
    """Give every node a vector summarising its neighbourhood, with FastRP.

    The vector stays in the projection rather than being written straight to the
    database, because the clustering below reads it from there: one projection, two
    algorithms, and the vectors reach the database once at the end.

    The weights and the normalisation are not the library defaults; `embeddings`
    explains what each one does and what it was measured against.
    """
    record = _call(
        driver,
        "CALL gds.fastRP.mutate($graph, {mutateProperty: $property, "
        "embeddingDimension: $dimensions, iterationWeights: $weights, "
        "normalizationStrength: $normalization, randomSeed: $seed, concurrency: $concurrency}) "
        "YIELD nodePropertiesWritten, computeMillis",
        database,
        graph=graph,
        property=mutate_property,
        dimensions=dimensions,
        weights=list(weights),
        normalization=normalization,
        seed=random_seed,
        concurrency=concurrency,
    )
    logger.info(
        "FastRP -> %s: %d vectors of %d dimensions, %.1fs",
        mutate_property,
        record["nodePropertiesWritten"],
        dimensions,
        record["computeMillis"] / 1000,
    )
    return record


def write_families(
    driver: Driver,
    graph: str,
    database: str,
    node_property: str,
    write_property: str,
    k: int,
    random_seed: int,
    concurrency: int,
    silhouette: bool = False,
) -> dict[str, Any]:
    """Group nodes by the vectors they were given, with K-means.

    This answers a different question from Louvain. Louvain gathers nodes that are
    connected to each other; K-means gathers nodes whose neighbourhoods look alike,
    which puts two genes wired to the same kinds of thing in one family even when
    nothing connects them.

    The silhouette says how well the grouping separates, between -1 and 1, but GDS
    computes it by comparing every node with every other node of its cluster, so it is
    left off by default and asked for only when the measurement is the point.
    """
    record = _call(
        driver,
        "CALL gds.kmeans.write($graph, {nodeProperty: $node_property, "
        "writeProperty: $property, k: $k, randomSeed: $seed, concurrency: $concurrency, "
        "computeSilhouette: $silhouette}) "
        "YIELD nodePropertiesWritten, communityDistribution, averageDistanceToCentroid, "
        "averageSilhouette, computeMillis",
        database,
        graph=graph,
        node_property=node_property,
        property=write_property,
        k=k,
        seed=random_seed,
        concurrency=concurrency,
        silhouette=silhouette,
    )
    logger.info(
        "K-means -> %s: %d nodes in %d families, largest %d, smallest %d, "
        "mean distance to centre %.3f%s, %.1fs",
        write_property,
        record["nodePropertiesWritten"],
        k,
        record["communityDistribution"]["max"],
        record["communityDistribution"]["min"],
        record["averageDistanceToCentroid"],
        f", silhouette {record['averageSilhouette']:.3f}" if silhouette else "",
        record["computeMillis"] / 1000,
    )
    return record


def persist(driver: Driver, graph: str, database: str, properties: list[str]) -> dict[str, Any]:
    """Copy properties held in the projection onto the stored nodes."""
    record = _call(
        driver,
        "CALL gds.graph.nodeProperties.write($graph, $properties) "
        "YIELD propertiesWritten, writeMillis",
        database,
        graph=graph,
        properties=properties,
    )
    logger.info(
        "Wrote %s onto %d nodes, %.1fs",
        ", ".join(properties),
        record["propertiesWritten"],
        record["writeMillis"] / 1000,
    )
    return record


def estimate(driver: Driver, procedure: str, graph: str, database: str, **config: Any) -> str:
    """Report the heap an algorithm would need, without running it."""
    if procedure not in ESTIMABLE:
        raise ValueError(f"Unknown procedure: {procedure!r}")
    record = _call(
        driver,
        f"CALL {procedure}.estimate($graph, $config) YIELD requiredMemory",
        database,
        graph=graph,
        config=config,
    )
    return record["requiredMemory"]


# Allow-list: `estimate` interpolates the procedure name into the query.
ESTIMABLE = frozenset(
    {
        "gds.betweenness.write",
        "gds.fastRP.mutate",
        "gds.kmeans.write",
        "gds.louvain.write",
        "gds.nodeSimilarity.write",
        "gds.pageRank.write",
        "gds.wcc.write",
    }
)


def _call(driver: Driver, query: str, database: str, **parameters: Any) -> dict[str, Any]:
    records, _, _ = driver.execute_query(query, parameters, database_=database)
    return records[0].data()
