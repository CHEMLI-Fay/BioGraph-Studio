"""Command line entry point of BioGraph Studio."""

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

    commands.add_parser(
        "check-llm", help="send one request to the language model and find its trace"
    )

    args = parser.parse_args(argv)
    if args.command == "ingest" and args.batch_size < 1:
        parser.error("--batch-size must be a positive integer")
    if args.command == "serve":
        return run_serve(args)
    if args.command == "check-llm":
        configure_logging()
        return run_check_llm()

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


def run_check_llm() -> int:
    # Imported here so the other commands do not load the language model libraries.
    from biograph.llm.check import check_model, find_trace
    from biograph.llm.models import ModelNotConfigured, create_chat_model
    from biograph.llm.tracing import create_client

    settings = get_settings()
    try:
        model = create_chat_model(settings)
    except ModelNotConfigured as error:
        logger.error("%s", error)
        return 1
    client = create_client(settings)

    logger.info("Sending one request to %s (%s)", settings.llm_model, settings.llm_provider)
    try:
        result = check_model(model, client, settings.langsmith_project)
    except Exception as error:  # whatever the provider raised: reporting it is the point
        logger.error("The request failed: %s: %s", type(error).__name__, error)
        return 1
    logger.info(
        "Answer %r in %.1fs (%s input tokens, %s output tokens)",
        result.answer,
        result.seconds,
        result.input_tokens,
        result.output_tokens,
    )
    status = 0
    if not result.passed:
        logger.error("Expected the answer 'ready' (finish reason: %s)", result.finish_reason)
        status = 1

    if client is None:
        logger.info("Tracing is off: set LANGSMITH_API_KEY to send runs to LangSmith")
    elif url := find_trace(client, settings.langsmith_project, result.run_id):
        logger.info("Trace in project %s: %s", settings.langsmith_project, url)
    else:
        logger.error("LangSmith did not store the run: check LANGSMITH_API_KEY and its endpoint")
        status = 1
    return status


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
