"""Structural embeddings of the entities, and the indexes that make them searchable.

PageRank says how important an entity is, Louvain says who it sits with. Neither
answers the question a reader in front of a gene actually asks: which other genes are
wired like this one. An embedding answers it. FastRP gives every node a short vector
built by averaging the vectors of its neighbours, so two nodes land close together
when their neighbourhoods look alike, whether or not they are connected to each other.

The vectors are written on the nodes and indexed per label, one approximate
nearest-neighbour index each. Searching inside a label is the question worth asking --
genes like this gene -- and eleven small indexes answer it faster than one large one
holding every kind of entity at once.
"""

import logging
import re
from collections.abc import Iterator

from neo4j import Driver

from biograph.ingest.hetionet import LABELS

logger = logging.getLogger(__name__)

# Passage nodes already carry `embedding`: a vector of the text of a publication, of a
# different length and a different meaning. A second name avoids one word standing for
# two things, and avoids a run of `biograph analyze` overwriting the literature index.
EMBEDDING_PROPERTY = "structural_embedding"

# 128 dimensions for 47,000 nodes. Below 64 the neighbourhoods of a graph this wide
# start to collide; above 256 the vectors cost more to store and index than the extra
# separation is worth, on a dataset where the densest label holds 21,000 nodes.
DIMENSIONS = 128

# FastRP averages the vectors of a node's neighbours, and two settings decide whether
# the result separates anything at all on a graph this dense. The library defaults do
# not: measured on this graph with them, the nearest disease to Alzheimer's scored 0.979
# against a field where nothing scored below 0.977, which is a ranking of noise.
#
# normalizationStrength divides a neighbour's contribution by its degree raised to this
# power. At -0.5 a gene wired to half the graph counts for little and a gene with few
# neighbours makes the link specific: the same 1 / sqrt(degree) reasoning the
# repurposing scoring already uses. It is what separates the entities.
NORMALIZATION_STRENGTH = -0.5

# One weight per round of averaging. Dropping the random starting vector, keeping the
# direct neighbourhood whole and keeping the two-hop view at under a third of its weight
# is far enough to see a shared context without washing the node's own neighbourhood out
# of it: averaged over two hops of a dense graph, every node drifts towards the average
# of the whole graph. With these weights Alzheimer's nearest diseases are Parkinson's,
# schizophrenia and Creutzfeldt-Jakob, and BRCA1's nearest genes are EP300, DAXX and
# PARP1.
ITERATION_WEIGHTS = (0.0, 1.0, 0.3)

# FastRP draws its starting vectors at random. GDS reproduces a run only when the seed
# is fixed AND the work runs on a single thread: with several threads the vectors differ
# between runs of the same settings, so the entities said to resemble one another would
# change under a reader without anything in the data changing.
RANDOM_SEED = 42
CONCURRENCY = 1

# Families are read next to the eleven types the dataset declares. Asking for twelve
# makes a family that merely recovers a type visible as such: if the method found
# nothing but the types, each family would hold a single one.
FAMILY_PROPERTY = "family"
FAMILIES = 12

# A score of 0.99 means nothing on its own. What says whether a page of nearest entities
# is ordered by anything is the spread across it: the first score minus the last. Below
# this the ten are not told apart and their order is arbitrary, however high the scores.
# On the scale Neo4j reports, (1 + cosine) / 2, where 0.5 is unrelated. Measured per type
# by `biograph eval-similarity`: 0.003 for the forty busiest anatomy terms, which touch a
# third of the graph each and so all look alike, against 0.03 to 0.22 everywhere else.
MEANINGFUL_SPREAD = 0.02


def index_name(label: str) -> str:
    """The index over one label's vectors, named as the constraints are: gene_id, gene_structure."""
    return f"{re.sub(r'(?<!^)(?=[A-Z])', '_', label).lower()}_structure"


def _statements(dimensions: int) -> Iterator[tuple[str, str]]:
    """Yield (index name, creation statement) for every label."""
    for label in sorted(LABELS.values()):
        yield (
            index_name(label),
            f"CREATE VECTOR INDEX {index_name(label)} IF NOT EXISTS "
            f"FOR (n:{label}) ON n.{EMBEDDING_PROPERTY} "
            f"OPTIONS {{indexConfig: {{`vector.dimensions`: {int(dimensions)}, "
            f"`vector.similarity_function`: 'cosine'}}}}",
        )


def drop_indexes(driver: Driver, database: str) -> None:
    """Remove the vector indexes before the vectors are rewritten.

    Two reasons, both practical: writing 47,000 vectors into eleven live indexes makes
    the write maintain them row by row, and an index created for one number of
    dimensions silently rejects vectors of another, so a change to DIMENSIONS would
    leave indexes that answer nothing.
    """
    for name, _ in _statements(DIMENSIONS):
        driver.execute_query(f"DROP INDEX {name} IF EXISTS", database_=database)
    logger.info("Dropped the vector indexes over %s", EMBEDDING_PROPERTY)


def create_indexes(driver: Driver, database: str, dimensions: int = DIMENSIONS) -> None:
    """Create one approximate nearest-neighbour index per label and wait for them.

    Cosine similarity is the usual choice for FastRP: the direction of a vector carries
    the neighbourhood it was built from, while its length mostly follows the degree of
    the node, which PageRank already reports.
    """
    for _, statement in _statements(dimensions):
        driver.execute_query(statement, database_=database)
    driver.execute_query("CALL db.awaitIndexes(600)", database_=database)
    logger.info("Vector indexes online: %d labels, %d dimensions", len(LABELS), dimensions)


def drop_zero_vectors(driver: Driver, database: str) -> int:
    """Remove the vectors of entities without relationships, and report how many.

    FastRP weights the random starting vector at zero by default and builds the rest
    from neighbours, so a node with no relationship ends with a vector of zeros. Cosine
    similarity is undefined for it, and a vector index built for cosine refuses it.
    Removing it makes `structural_embedding IS NOT NULL` mean what it says: this entity
    has a neighbourhood to compare.
    """
    records, _, _ = driver.execute_query(
        f"MATCH (n) WHERE n.{EMBEDDING_PROPERTY} IS NOT NULL "
        f"  AND reduce(total = 0.0, x IN n.{EMBEDDING_PROPERTY} | total + abs(x)) = 0.0 "
        f"REMOVE n.{EMBEDDING_PROPERTY} "
        f"RETURN count(*) AS removed",
        database_=database,
    )
    removed = records[0]["removed"] if records else 0
    if removed:
        logger.info("Removed %d empty vectors: entities without any relationship", removed)
    return removed
