"""Command line entry point: `biograph-ingest` imports Hetionet into Neo4j."""

import argparse
import logging
import time
from pathlib import Path

from neo4j import GraphDatabase
from neo4j.exceptions import AuthError, ServiceUnavailable

from biograph.config import PROJECT_ROOT, get_settings
from biograph.ingest import hetionet, loader

logger = logging.getLogger("biograph.ingest")


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Import Hetionet v1.0 into Neo4j.")
    parser.add_argument(
        "--data-dir",
        type=Path,
        default=PROJECT_ROOT / "data" / "raw",
        help="where the dataset is downloaded (default: data/raw)",
    )
    parser.add_argument(
        "--batch-size", type=int, default=10_000, help="rows per transaction (default: 10000)"
    )
    args = parser.parse_args(argv)
    if args.batch_size < 1:
        parser.error("--batch-size must be a positive integer")

    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")
    # The driver logs every server notice ("constraint already exists") at INFO.
    logging.getLogger("neo4j").setLevel(logging.WARNING)
    settings = get_settings()
    start = time.perf_counter()

    path = hetionet.download(args.data_dir / hetionet.FILE_NAME)

    auth = (settings.neo4j_user, settings.neo4j_password.get_secret_value())
    with GraphDatabase.driver(settings.neo4j_uri, auth=auth) as driver:
        try:
            driver.verify_connectivity()
        except ServiceUnavailable:
            logger.error(
                "Cannot reach Neo4j at %s. Start it with: docker compose up -d", settings.neo4j_uri
            )
            return 1
        except AuthError:
            logger.error("Neo4j rejected the credentials. Check NEO4J_PASSWORD in .env")
            return 1

        db = settings.neo4j_database
        loader.apply_schema(driver, db)
        # Two passes over the file: every endpoint must exist before its edges are written.
        logger.info("Loading nodes from %s", path.name)
        node_counts = loader.load(
            driver, hetionet.iter_nodes(path), loader.node_query, db, args.batch_size
        )
        logger.info("Loading relationships from %s", path.name)
        edge_counts = loader.load(
            driver, hetionet.iter_edges(path), loader.edge_query, db, args.batch_size
        )
        loader.add_derived_labels(driver, db)
        mismatches = loader.verify_counts(driver, node_counts, edge_counts, db)

    for mismatch in mismatches:
        logger.error(mismatch)
    if mismatches:
        return 1
    logger.info("Import verified in %.0fs", time.perf_counter() - start)
    return 0
