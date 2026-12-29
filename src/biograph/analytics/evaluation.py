"""Measurements of what the analysis claims, run offline against the real graph.

Two questions are asked here, and both can come back badly.

Does the repurposing ranking find a treatment it was not shown? A known treatment is
hidden, the ranking is recomputed without it, and the place the treatment comes back at
is recorded. The same candidates are then reordered by how many diseases each compound
already treats, which is what the ranking has to beat to be worth anything: suggesting
the most prescribed drug needs no graph at all.

Do the structural embeddings separate the entities of a type, or return a list whose
order means nothing? The nearest entity is compared with the middle of its own type. A
nearest neighbour barely above the median is a ranking of noise, whatever its score.

Nothing here writes to the graph. The hidden relationships are deleted inside a
transaction that is rolled back, so the queries in that transaction see a graph where
the treatment was never recorded, and the graph on disk is never touched.
"""

import logging
import random
import statistics
from collections.abc import Sequence
from dataclasses import dataclass
from typing import Any

from neo4j import Driver, Transaction

from biograph.analytics.embeddings import EMBEDDING_PROPERTY, index_name
from biograph.api.repurposing import (
    CANDIDATES_PER_METAPATH,
    EXAMPLES_PER_METAPATH,
    METAPATHS,
    metapath_query,
    rank_candidates,
)

logger = logging.getLogger(__name__)

# Deep enough to see where a treatment lands rather than only whether it is in the top
# few. The five metapaths return at most 50 candidates each, so this never truncates.
RANKING_DEPTH = 250

# Places reported as a hit. Ten is a list someone reads; fifty is a list someone filters.
HIT_AT = (10, 50)

# The page of nearest entities whose order is being judged: the same ten a reader is
# shown beside an entity.
PAGE = 10


@dataclass(frozen=True)
class Holdout:
    """One known treatment to hide, and the disease it is hidden from."""

    disease_id: str
    disease_name: str
    compound_id: str
    compound_name: str


@dataclass(frozen=True)
class Placement:
    """Where a hidden treatment came back, by the ranking and by the baseline."""

    holdout: Holdout
    candidates: int
    ranked: int | None
    baseline: int | None


def read_holdouts(driver: Driver, database: str, minimum_treatments: int = 2) -> list[Holdout]:
    """Every (disease, treatment) pair of a disease that has several known treatments.

    A disease with a single treatment is left out. Hiding it would leave the ranking
    nothing to argue from, and the question worth asking is the realistic one: some
    treatments are known, can the ranking find the one that is not?
    """
    records, _, _ = driver.execute_query(
        "MATCH (c:Compound)-[:TREATS]->(d:Disease) "
        "WITH d, collect(c) AS treatments "
        "WHERE size(treatments) >= $minimum "
        "UNWIND treatments AS c "
        "RETURN d.id AS disease_id, d.name AS disease_name, "
        "       c.id AS compound_id, c.name AS compound_name "
        "ORDER BY disease_id, compound_id",
        minimum=minimum_treatments,
        database_=database,
    )
    return [Holdout(**record.data()) for record in records]


def read_popularity(driver: Driver, database: str) -> dict[str, int]:
    """How many diseases each compound is already recorded as treating."""
    records, _, _ = driver.execute_query(
        "MATCH (c:Compound)-[:TREATS]->(:Disease) RETURN c.id AS id, count(*) AS treats",
        database_=database,
    )
    return {record["id"]: record["treats"] for record in records}


def place_in(ranking: Sequence[dict[str, Any]], compound_id: str) -> int | None:
    """The 1-based place of a compound in a ranking, or None when it is absent."""
    for place, candidate in enumerate(ranking, start=1):
        if candidate["compound"]["id"] == compound_id:
            return place
    return None


def rank_without(
    tx: Transaction, holdout: Holdout, popularity: dict[str, int]
) -> tuple[int, list[dict[str, Any]], list[dict[str, Any]]]:
    """Rank the candidates for a disease as if one of its treatments were unknown.

    The relationship is deleted in the caller's transaction, which the caller rolls back.
    Every query below therefore reads a graph without it, including the degree weights:
    hiding an edge has to hide it from the whole computation, not only from the final
    exclusion of compounds already known to treat the disease.
    """
    tx.run(
        "MATCH (c:Compound {id: $compound})-[r:TREATS]->(d:Disease {id: $disease}) DELETE r",
        compound=holdout.compound_id,
        disease=holdout.disease_id,
    ).consume()
    results = {
        metapath.key: [
            record.data()
            for record in tx.run(
                metapath_query(metapath),
                disease=holdout.disease_id,
                examples=EXAMPLES_PER_METAPATH,
                candidates=CANDIDATES_PER_METAPATH,
            )
        ]
        for metapath in METAPATHS
    }
    ranked = rank_candidates(results, RANKING_DEPTH)
    # The baseline reorders the same candidates, so the comparison is of the ordering
    # alone. The hidden treatment loses the edge that was hidden, like everything else.
    treats = dict(popularity)
    treats[holdout.compound_id] = max(0, treats.get(holdout.compound_id, 0) - 1)
    baseline = sorted(
        ranked,
        key=lambda candidate: (
            -treats.get(candidate["compound"]["id"], 0),
            candidate["compound"]["name"],
        ),
    )
    return len(ranked), ranked, baseline


def evaluate_repurposing(
    driver: Driver, database: str, sample: int | None = None, seed: int = 0
) -> dict[str, Any]:
    """Hide each known treatment in turn and report where the ranking brings it back."""
    holdouts = read_holdouts(driver, database)
    if sample is not None and sample < len(holdouts):
        holdouts = random.Random(seed).sample(holdouts, sample)
        holdouts.sort(key=lambda holdout: (holdout.disease_id, holdout.compound_id))
    popularity = read_popularity(driver, database)
    logger.info(
        "Measuring %d hidden treatments over %d diseases",
        len(holdouts),
        len({holdout.disease_id for holdout in holdouts}),
    )

    placements: list[Placement] = []
    with driver.session(database=database) as session:
        for index, holdout in enumerate(holdouts, start=1):
            tx = session.begin_transaction()
            try:
                candidates, ranked, baseline = rank_without(tx, holdout, popularity)
            finally:
                tx.rollback()
            placements.append(
                Placement(
                    holdout=holdout,
                    candidates=candidates,
                    ranked=place_in(ranked, holdout.compound_id),
                    baseline=place_in(baseline, holdout.compound_id),
                )
            )
            if index % 50 == 0:
                logger.info("  %d of %d", index, len(holdouts))
    return summarise(placements)


def summarise(placements: Sequence[Placement]) -> dict[str, Any]:
    """Turn the places into the figures a reader can compare.

    A treatment the ranking never proposed counts as a miss everywhere, including in the
    reciprocal rank, rather than being dropped: leaving it out would score the method on
    the cases it happened to answer.
    """

    def figures(places: Sequence[int | None]) -> dict[str, Any]:
        found = [place for place in places if place is not None]
        return {
            "found": len(found),
            "hits": {at: sum(1 for place in found if place <= at) for at in HIT_AT},
            "reciprocal_rank": (sum(1 / place for place in found) / len(places) if places else 0.0),
            "median_place": statistics.median(found) if found else None,
        }

    return {
        "holdouts": len(placements),
        "diseases": len({placement.holdout.disease_id for placement in placements}),
        "candidates": (
            statistics.median([placement.candidates for placement in placements])
            if placements
            else 0
        ),
        "ranked": figures([placement.ranked for placement in placements]),
        "baseline": figures([placement.baseline for placement in placements]),
    }


def evaluate_similarity(
    driver: Driver,
    database: str,
    labels: Sequence[str],
    probes: int = 40,
    field: int = 300,
    seed: int = 0,
) -> list[dict[str, Any]]:
    """Report whether a page of nearest entities is ordered by anything.

    Scores are on Neo4j's normalised cosine scale, (1 + cosine) / 2, the same one the
    vector index and the API report: 1 is the same neighbourhood and 0.5 is unrelated.

    Two quantities, because they answer different questions and only the second decides
    whether the page is worth showing. The gap to the median says the nearest entity is
    nearer than a random one of its type. The spread across the page -- the first score
    minus the tenth -- says the ten are told apart from each other, which is what makes
    their order mean something.

    They come apart exactly where the method fails. An entity wired to a large share of
    the graph has a neighbourhood that looks like the graph itself, and so does every
    other such entity: the gap to a random entity stays wide while the ten nearest sit on
    top of one another. Each type is therefore measured twice, its busiest tenth apart
    from the rest.
    """
    random_state = random.Random(seed)
    report = []
    for label in labels:
        population, _, _ = driver.execute_query(
            f"MATCH (n:{label}) WHERE n.{EMBEDDING_PROPERTY} IS NOT NULL "
            f"RETURN n.id AS id ORDER BY COUNT {{ (n)--() }} DESC, n.id",
            database_=database,
        )
        ids = [record["id"] for record in population]
        if len(ids) < 10:
            report.append({"label": label, "band": "all", "entities": len(ids), "probes": 0})
            continue
        cut = max(1, len(ids) // 10)
        for band, pool in (("busiest tenth", ids[:cut]), ("the rest", ids[cut:])):
            compared = random_state.sample(ids, min(field, len(ids)))
            nearest_scores, last_scores, medians = [], [], []
            for entity_id in random_state.sample(pool, min(probes, len(pool))):
                records, _, _ = driver.execute_query(
                    f"MATCH (n:{label} {{id: $id}}) "
                    f"CALL db.index.vector.queryNodes($index, $page, n.{EMBEDDING_PROPERTY}) "
                    f"  YIELD node AS m "
                    f"WITH n, m WHERE m <> n "
                    f"WITH n, vector.similarity.cosine(n.{EMBEDDING_PROPERTY}, "
                    f"     m.{EMBEDDING_PROPERTY}) AS score ORDER BY score DESC "
                    f"WITH n, collect(score) AS page "
                    f"MATCH (o:{label}) WHERE o.id IN $compared AND o <> n "
                    f"RETURN page, collect(vector.similarity.cosine(n.{EMBEDDING_PROPERTY}, "
                    f"       o.{EMBEDDING_PROPERTY})) AS field",
                    id=entity_id,
                    index=index_name(label),
                    page=PAGE + 1,
                    compared=compared,
                    database_=database,
                )
                page = records[0]["page"] if records else []
                if len(page) < 2:
                    continue
                nearest_scores.append(page[0])
                last_scores.append(page[-1])
                medians.append(statistics.median(records[0]["field"]))
            if not nearest_scores:
                report.append({"label": label, "band": band, "entities": len(pool), "probes": 0})
                continue
            row = {
                "label": label,
                "band": band,
                "entities": len(pool),
                "probes": len(nearest_scores),
                "nearest": statistics.mean(nearest_scores),
                "median": statistics.mean(medians),
                "gap": statistics.mean(nearest_scores) - statistics.mean(medians),
                "spread": statistics.mean(
                    first - last for first, last in zip(nearest_scores, last_scores, strict=True)
                ),
            }
            report.append(row)
            logger.info(
                "  %-18s %-14s %5d entities, nearest %.3f, median %.3f, "
                "gap %.3f, spread over the page %.3f",
                label,
                band,
                row["entities"],
                row["nearest"],
                row["median"],
                row["gap"],
                row["spread"],
            )
    return report
