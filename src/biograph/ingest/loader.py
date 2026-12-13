"""Write streamed rows to Neo4j in idempotent batches."""

import logging
import re
import time
from collections import Counter, defaultdict
from collections.abc import Callable, Hashable, Iterable
from importlib.resources import files

from neo4j import Driver

from biograph.ingest.hetionet import Metaedge, Row

logger = logging.getLogger(__name__)

PROGRESS_EVERY = 250_000


def apply_schema(driver: Driver, database: str) -> None:
    """Create constraints and indexes, then wait until they are online."""
    script = files("biograph.ingest").joinpath("schema.cypher").read_text(encoding="utf-8")
    script = re.sub(r"^\s*//.*$", "", script, flags=re.MULTILINE)
    for statement in filter(None, (part.strip() for part in script.split(";"))):
        driver.execute_query(statement, database_=database)
    driver.execute_query("CALL db.awaitIndexes(300)", database_=database)


def node_query(label: str) -> str:
    return f"UNWIND $rows AS row MERGE (n:{label} {{id: row.id}}) SET n += row.properties"


def edge_query(metaedge: Metaedge) -> str:
    return (
        f"UNWIND $rows AS row "
        f"MATCH (s:{metaedge.source_label} {{id: row.source}}) "
        f"MATCH (t:{metaedge.target_label} {{id: row.target}}) "
        f"MERGE (s)-[r:{metaedge.rel_type}]->(t) "
        f"SET r += row.properties"
    )


def load[K: Hashable](
    driver: Driver,
    items: Iterable[tuple[K, Row]],
    make_query: Callable[[K], str],
    database: str,
    batch_size: int,
) -> Counter[K]:
    """Buffer rows per key (label or metaedge) and flush each buffer when full.

    Rows of different keys need different queries, because labels and
    relationship types cannot be passed as Cypher parameters. Memory stays
    bounded by (number of keys x batch size) whatever the input size.
    Returns the number of rows read per key, used later to verify the import.
    """
    buffers: dict[K, list[Row]] = defaultdict(list)
    counts: Counter[K] = Counter()
    start = time.perf_counter()

    for key, row in items:
        buffers[key].append(row)
        counts[key] += 1
        if len(buffers[key]) >= batch_size:
            driver.execute_query(make_query(key), rows=buffers.pop(key), database_=database)
        total = counts.total()
        if total % PROGRESS_EVERY == 0:
            rate = total / (time.perf_counter() - start)
            logger.info("%9d rows written (%.0f rows/s)", total, rate)

    for key, rows in buffers.items():
        driver.execute_query(make_query(key), rows=rows, database_=database)
    logger.info("%9d rows in %.0fs", counts.total(), time.perf_counter() - start)
    return counts


def add_derived_labels(driver: Driver, database: str) -> None:
    """Materialize the DrugTarget label on genes bound by at least one compound."""
    driver.execute_query("MATCH (g:DrugTarget) REMOVE g:DrugTarget", database_=database)
    records, _, _ = driver.execute_query(
        "MATCH (g:Gene) WHERE EXISTS { (:Compound)-[:BINDS]->(g) } "
        "SET g:DrugTarget RETURN count(g) AS count",
        database_=database,
    )
    logger.info("Labelled %d genes as DrugTarget", records[0]["count"])


def verify_counts(
    driver: Driver,
    node_counts: Counter[str],
    edge_counts: Counter[Metaedge],
    database: str,
) -> list[str]:
    """Compare stored counts with the rows read. Returns readable mismatches.

    An edge whose endpoint is missing is silently skipped by MATCH, and a
    duplicate in the source is collapsed by MERGE: both show up here.
    """
    mismatches = []
    for label, expected in sorted(node_counts.items()):
        stored = _count(driver, f"MATCH (n:{label}) RETURN count(n) AS count", database)
        if stored != expected:
            mismatches.append(f"{label}: expected {expected} nodes, found {stored}")
    for metaedge, expected in sorted(edge_counts.items(), key=lambda item: str(item[0])):
        query = (
            f"MATCH (:{metaedge.source_label})-[r:{metaedge.rel_type}]->"
            f"(:{metaedge.target_label}) RETURN count(r) AS count"
        )
        stored = _count(driver, query, database)
        if stored != expected:
            mismatches.append(f"{metaedge}: expected {expected} relationships, found {stored}")
    return mismatches


def _count(driver: Driver, query: str, database: str) -> int:
    records, _, _ = driver.execute_query(query, database_=database)
    return records[0]["count"]
