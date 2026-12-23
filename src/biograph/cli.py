"""Command line entry point: `biograph ingest`, `biograph analyze` and `biograph serve`."""

import argparse
import logging
import time
from pathlib import Path

from biograph.analytics import gds
from biograph.config import PROJECT_ROOT, get_settings
from biograph.db import configure_logging, connect
from biograph.ingest import hetionet, loader

logger = logging.getLogger("biograph")

PROJECTION_NAME = "biograph"


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(prog="biograph", description=__doc__)
    commands = parser.add_subparsers(dest="command", required=True)

    ingest = commands.add_parser("ingest", help="import Hetionet into Neo4j")
    ingest.add_argument(
        "--data-dir",
        type=Path,
        default=PROJECT_ROOT / "data" / "raw",
        help="where the dataset is downloaded (default: data/raw)",
    )
    ingest.add_argument(
        "--batch-size", type=int, default=10_000, help="rows per transaction (default: 10000)"
    )
    ingest.set_defaults(run=run_ingest)

    analyze = commands.add_parser("analyze", help="run graph algorithms and store the results")
    analyze.set_defaults(run=run_analyze)

    serve = commands.add_parser("serve", help="run the HTTP API")
    serve.add_argument("--host", default="127.0.0.1", help="interface (default: 127.0.0.1)")
    serve.add_argument("--port", type=int, default=8000, help="port (default: 8000)")
    serve.add_argument("--reload", action="store_true", help="restart on code changes")

    args = parser.parse_args(argv)
    if args.command == "ingest" and args.batch_size < 1:
        parser.error("--batch-size must be a positive integer")
    if args.command == "serve":
        return run_serve(args)

    configure_logging()
    start = time.perf_counter()
    try:
        with connect(get_settings()) as driver:
            status = args.run(driver, args)
    except RuntimeError as error:
        logger.error("%s", error)
        return 1
    logger.info("Finished in %.0fs", time.perf_counter() - start)
    return status


def run_serve(args: argparse.Namespace) -> int:
    # Imported here so the ingest and analyze commands do not load the web stack.
    import uvicorn

    uvicorn.run(
        "biograph.api.app:create_app",
        factory=True,
        host=args.host,
        port=args.port,
        reload=args.reload,
    )
    return 0


def run_ingest(driver, args: argparse.Namespace) -> int:
    settings = get_settings()
    database = settings.neo4j_database
    path = hetionet.download(args.data_dir / hetionet.FILE_NAME)

    loader.apply_schema(driver, database)
    # Two passes over the file: every endpoint must exist before its edges are written.
    logger.info("Loading nodes from %s", path.name)
    node_counts = loader.load(
        driver, hetionet.iter_nodes(path), loader.node_query, database, args.batch_size
    )
    logger.info("Loading relationships from %s", path.name)
    edge_counts = loader.load(
        driver, hetionet.iter_edges(path), loader.edge_query, database, args.batch_size
    )
    loader.add_derived_labels(driver, database)

    mismatches = loader.verify_counts(driver, node_counts, edge_counts, database)
    for mismatch in mismatches:
        logger.error(mismatch)
    return 1 if mismatches else 0


def run_analyze(driver, args: argparse.Namespace) -> int:
    database = get_settings().neo4j_database
    with gds.projection(driver, PROJECTION_NAME, database) as graph:
        logger.info(
            "Estimated heap: PageRank %s, components %s, Louvain %s",
            gds.estimate(driver, "gds.pageRank.write", graph, database, writeProperty="pagerank"),
            gds.estimate(driver, "gds.wcc.write", graph, database, writeProperty="component"),
            gds.estimate(driver, "gds.louvain.write", graph, database, writeProperty="community"),
        )
        gds.write_pagerank(driver, graph, database, "pagerank")
        gds.write_components(driver, graph, database, "component")
        gds.write_communities(driver, graph, database, "community")
    return 0
