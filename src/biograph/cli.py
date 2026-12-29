"""Command line entry point of BioGraph Studio."""

import argparse
import logging
import sys
import time
from pathlib import Path
from uuid import uuid4

from biograph.analytics import embeddings, evaluation, gds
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
    analyze.add_argument(
        "--silhouette",
        action="store_true",
        help="measure how well the families separate; compares every pair inside a family",
    )
    analyze.set_defaults(run=run_analyze)

    repurposing = commands.add_parser(
        "eval-repurposing",
        help="hide each known treatment in turn and measure where the ranking brings it back",
    )
    repurposing.add_argument(
        "--sample",
        type=int,
        help="measure this many hidden treatments instead of every one (default: all 741)",
    )
    repurposing.add_argument(
        "--seed", type=int, default=0, help="which treatments --sample draws (default: 0)"
    )
    repurposing.set_defaults(run=run_eval_repurposing)

    similarity = commands.add_parser(
        "eval-similarity",
        help="measure how far the nearest entity of a type stands out from the middle of it",
    )
    similarity.add_argument(
        "--probes", type=int, default=40, help="entities measured per type (default: 40)"
    )
    similarity.add_argument(
        "--field",
        type=int,
        default=300,
        help="entities each probe is compared with to find the middle (default: 300)",
    )
    similarity.set_defaults(run=run_eval_similarity)

    literature = commands.add_parser(
        "ingest-literature", help="fetch, embed and store passages of the literature"
    )
    literature.add_argument(
        "--rebuild",
        action="store_true",
        help="delete the stored passages first, after a change of embedding model",
    )
    literature.set_defaults(run=run_ingest_literature)

    for name, help_text, port, factory in (
        ("serve", "run the HTTP API", 8000, "biograph.api.app:create_app"),
        ("serve-agent", "run the assistant service", 8001, "biograph.agent.service:create_app"),
    ):
        serve = commands.add_parser(name, help=help_text)
        serve.add_argument("--host", default="127.0.0.1", help="interface (default: 127.0.0.1)")
        serve.add_argument("--port", type=int, default=port, help=f"port (default: {port})")
        serve.add_argument("--reload", action="store_true", help="restart on code changes")
        serve.set_defaults(factory=factory)

    commands.add_parser(
        "check-llm", help="send one request to the language model and find its trace"
    )

    ask = commands.add_parser("ask", help="ask the graph assistant a question")
    ask.add_argument("question", help="the question, between quotes")

    evaluate = commands.add_parser(
        "eval-cypher", help="run the Text-to-Cypher reference questions against the API"
    )
    evaluate.add_argument(
        "--cases",
        type=Path,
        default=PROJECT_ROOT / "data" / "eval" / "text_to_cypher.toml",
        help="reference questions (default: data/eval/text_to_cypher.toml)",
    )
    evaluate.add_argument(
        "--pause",
        type=float,
        default=4.0,
        help="seconds between questions, for free-tier rate limits (default: 4)",
    )

    eval_agent = commands.add_parser(
        "eval-agent", help="run the assistant's reference questions and check its answers"
    )
    eval_agent.add_argument(
        "--cases",
        type=Path,
        default=PROJECT_ROOT / "data" / "eval" / "agent.toml",
        help="reference questions (default: data/eval/agent.toml)",
    )
    eval_agent.add_argument(
        "--pause",
        type=float,
        default=10.0,
        help="seconds between questions, for free-tier rate limits (default: 10)",
    )

    args = parser.parse_args(argv)
    if args.command == "ingest" and args.batch_size < 1:
        parser.error("--batch-size must be a positive integer")
    if args.command in ("serve", "serve-agent"):
        return run_serve(args)
    if args.command == "check-llm":
        configure_logging()
        return run_check_llm()
    if args.command == "ask":
        configure_logging()
        return run_ask(args.question)
    if args.command == "eval-cypher":
        configure_logging()
        return run_eval_cypher(args.cases, args.pause)
    if args.command == "eval-agent":
        configure_logging()
        return run_eval_agent(args.cases, args.pause)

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

    # Without this the root logger has no handler, and the services' own lines, such as the
    # cause of a turn that failed, are written nowhere: uvicorn configures only its loggers.
    configure_logging()
    uvicorn.run(
        args.factory,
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


def run_ask(question: str) -> int:
    # Imported here so the other commands do not load the agent libraries.
    import httpx2
    from langchain.agents.middleware.model_call_limit import ModelCallLimitExceededError
    from langchain_core.messages import AIMessage, ToolMessage
    from langsmith import tracing_context

    from biograph.agent.assistant import build_assistant
    from biograph.agent.graph_api import GraphApiError, ServiceAccountError
    from biograph.llm.check import find_trace
    from biograph.llm.models import ModelNotConfigured
    from biograph.llm.tracing import create_client

    # Answers hold Greek letters and other characters a Windows locale encoding cannot write.
    sys.stdout.reconfigure(encoding="utf-8")
    sys.stderr.reconfigure(encoding="utf-8")
    settings = get_settings()
    client = create_client(settings)
    run_id = uuid4()

    logger.info("Question for %s: %s", settings.llm_model, question)
    start = time.perf_counter()
    answer, model_calls = None, 0
    tracing = tracing_context(
        enabled=client is not None, client=client, project_name=settings.langsmith_project
    )
    try:
        assistant = build_assistant(settings)
        with tracing:
            updates = assistant.stream(
                {"messages": [("user", question)]},
                config={"run_id": run_id},
                stream_mode="updates",
            )
            for update in updates:
                for state in update.values():
                    for message in (state or {}).get("messages", []):
                        if isinstance(message, AIMessage):
                            model_calls += 1
                            answer = None if message.tool_calls else message
                            for call in message.tool_calls:
                                arguments = ", ".join(f"{k}={v!r}" for k, v in call["args"].items())
                                logger.info("Tool %s(%s)", call["name"], arguments)
                        elif isinstance(message, ToolMessage) and message.status == "error":
                            logger.warning("%s", message.text)
    except (ModelNotConfigured, ServiceAccountError, GraphApiError) as error:
        logger.error("%s", error)
        return 1
    except ModelCallLimitExceededError:
        logger.error(
            "No answer within %d model calls: ask a narrower question",
            settings.agent_max_model_calls,
        )
        return 1
    except httpx2.TransportError as error:
        logger.error("Cannot reach %s: %s", error.request.url, error)
        return 1
    except Exception as error:  # whatever the provider raised: reporting it is the point
        logger.error("The assistant failed: %s: %s", type(error).__name__, error)
        return 1
    if answer is None:
        logger.error("The model ended without an answer")
        return 1
    logger.info(
        "Answer from %s in %.1fs, after %d model calls",
        answer.response_metadata.get("model_name", settings.llm_model),
        time.perf_counter() - start,
        model_calls,
    )
    print(answer.text)

    if client is None:
        logger.info("Tracing is off: set LANGSMITH_API_KEY to send runs to LangSmith")
    elif url := find_trace(client, settings.langsmith_project, run_id):
        logger.info("Trace in project %s: %s", settings.langsmith_project, url)
    else:
        logger.error("LangSmith did not store the run: check LANGSMITH_API_KEY and its endpoint")
        return 1
    return 0


def run_eval_cypher(path: Path, pause: float) -> int:
    """Generate a query for each reference question, run it through the API and check it."""
    from langsmith import tracing_context

    from biograph.agent.graph_api import GraphApi, GraphApiError
    from biograph.agent.text_to_cypher import (
        CypherNotWritten,
        TextToCypher,
        check_case,
        load_cases,
    )
    from biograph.llm.models import create_chat_model
    from biograph.llm.tracing import create_client

    sys.stdout.reconfigure(encoding="utf-8")
    sys.stderr.reconfigure(encoding="utf-8")
    settings = get_settings()
    client = create_client(settings)
    cases = load_cases(path)
    tracing = tracing_context(
        enabled=client is not None, client=client, project_name=settings.langsmith_project
    )
    passed = corrected = 0
    try:
        api = GraphApi.from_settings(settings)
        fallback = None
        if settings.llm_fallback_model:
            fallback = create_chat_model(settings, settings.llm_fallback_model)
        writer = TextToCypher.create(
            api, create_chat_model(settings), fallback, settings.cypher_max_attempts
        )
    except Exception as error:  # missing secret, API down, model not configured
        logger.error("Cannot start: %s: %s", type(error).__name__, error)
        return 1
    logger.info("%d reference questions, model %s", len(cases), settings.llm_model)
    with tracing:
        for number, case in enumerate(cases, 1):
            if number > 1:
                time.sleep(pause)
            start, query = time.perf_counter(), None
            try:
                query = writer.generate(case["question"])
                problem = check_case(case, api.run_cypher(query.cypher)["rows"])
            except CypherNotWritten as error:
                problem = f"no valid query: {error.attempts[-1].problem}"
            except GraphApiError as error:
                problem = f"refused when run: {error}"
            except Exception as error:  # the provider's errors count as failures
                problem = f"{type(error).__name__}: {error}"
            passed += problem is None
            corrected += bool(query and query.attempts)
            logger.info(
                "%s %2d/%d %4.1fs %s",
                "PASS" if problem is None else "FAIL",
                number,
                len(cases),
                time.perf_counter() - start,
                case["question"],
            )
            if problem is not None:
                logger.info("     %s", problem)
                if query is not None:
                    logger.info("     %s", " ".join(query.cypher.split()))
    logger.info("%d of %d passed; %d needed a correction", passed, len(cases), corrected)
    return 0 if passed == len(cases) else 1


def run_eval_agent(path: Path, pause: float) -> int:
    """Ask the assistant each reference question and check what its answer keeps."""
    from langsmith import tracing_context

    from biograph.agent.assistant import build_assistant
    from biograph.agent.evaluation import (
        load_cases,
        project_id,
        record_verdict,
        run_case,
        summarise,
    )
    from biograph.llm.tracing import create_client

    sys.stdout.reconfigure(encoding="utf-8")
    sys.stderr.reconfigure(encoding="utf-8")
    settings = get_settings()
    client = create_client(settings)
    cases = load_cases(path)
    try:
        assistant = build_assistant(settings)
    except Exception as error:  # missing secret, API down, model not configured
        logger.error("Cannot start: %s: %s", type(error).__name__, error)
        return 1

    logger.info("%d reference questions, model %s", len(cases), settings.llm_model)
    outcomes = []
    project = project_id(client, settings.langsmith_project) if client else None
    with tracing_context(
        enabled=client is not None, client=client, project_name=settings.langsmith_project
    ):
        for number, case in enumerate(cases, 1):
            if number > 1:
                time.sleep(pause)
            outcome = run_case(assistant, case, settings.agent_max_model_calls)
            outcomes.append(outcome)
            if client is not None:
                record_verdict(client, outcome, project)
            logger.info(
                "%s %2d/%d %5.1fs %d calls (%s) %s",
                "PASS" if outcome.passed else "FAIL",
                number,
                len(cases),
                outcome.seconds,
                outcome.model_calls,
                ", ".join(outcome.tools) or "no tool",
                case.question,
            )
            if not outcome.passed:
                logger.info("     %s", outcome.problem)
                logger.info("     %s", " ".join(outcome.answer.split())[:300] or "(empty)")
    report = summarise(outcomes)
    logger.info(
        "%d of %d passed; median %d model calls, %.1fs per question",
        report["passed"],
        report["cases"],
        report["model_calls"],
        report["seconds"],
    )
    if client is None:
        logger.info("Tracing is off: set LANGSMITH_API_KEY to send the runs to LangSmith")
    else:
        logger.info("Runs and verdicts in LangSmith project %s", settings.langsmith_project)
    return 0 if report["passed"] == report["cases"] else 1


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


def run_ingest_literature(driver, args: argparse.Namespace) -> int:
    import httpx2

    from biograph.ingest import literature
    from biograph.llm.models import ModelNotConfigured, TextEmbedder

    settings = get_settings()
    database = settings.neo4j_database
    try:
        embedder = TextEmbedder(settings)
    except ModelNotConfigured as error:
        logger.error("%s", error)
        return 1
    if args.rebuild:
        driver.execute_query("DROP INDEX passage_embedding IF EXISTS", database_=database)
        driver.execute_query("MATCH (p:Passage) DETACH DELETE p", database_=database)
    literature.apply_schema(driver, database, settings.embedding_dimensions)
    records, _, _ = driver.execute_query(
        "MATCH (d:Disease) RETURN d.id AS id, d.name AS name ORDER BY name", database_=database
    )
    diseases = [(record["id"], record["name"]) for record in records]
    finder = literature.MentionFinder(literature.read_entities(driver, database))
    with httpx2.Client(timeout=60) as client:
        passages = literature.collect_passages(
            client, diseases, finder, settings.literature_reviews_per_disease
        )
    stored = literature.stored_ids(driver, database)
    pending = [passage for passage in passages if passage.id not in stored]
    logger.info("%d passages to embed, %d already stored", len(pending), len(stored))
    try:
        literature.store(driver, database, pending, literature.patient(embedder.documents))
    except Exception as error:  # the provider's quota: what is stored stays
        logger.error("Embedding stopped (%s). Run the command again to resume.", error)
        return 1
    return 0


def run_analyze(driver, args: argparse.Namespace) -> int:
    """Run the graph algorithms and store what they found on the nodes.

    The vector indexes are dropped first and rebuilt last: writing 47,000 vectors into
    eleven live indexes would make the write maintain each one row by row.
    """
    database = get_settings().neo4j_database
    embeddings.drop_indexes(driver, database)
    with gds.projection(driver, PROJECTION_NAME, database) as graph:
        logger.info(
            "Estimated heap: PageRank %s, components %s, Louvain %s, FastRP %s",
            gds.estimate(driver, "gds.pageRank.write", graph, database, writeProperty="pagerank"),
            gds.estimate(driver, "gds.wcc.write", graph, database, writeProperty="component"),
            gds.estimate(driver, "gds.louvain.write", graph, database, writeProperty="community"),
            gds.estimate(
                driver,
                "gds.fastRP.mutate",
                graph,
                database,
                mutateProperty=embeddings.EMBEDDING_PROPERTY,
                embeddingDimension=embeddings.DIMENSIONS,
                iterationWeights=list(embeddings.ITERATION_WEIGHTS),
                normalizationStrength=embeddings.NORMALIZATION_STRENGTH,
            ),
        )
        gds.write_pagerank(driver, graph, database, "pagerank")
        gds.write_components(driver, graph, database, "component")
        gds.write_communities(driver, graph, database, "community")
        gds.mutate_embeddings(
            driver,
            graph,
            database,
            embeddings.EMBEDDING_PROPERTY,
            embeddings.DIMENSIONS,
            embeddings.ITERATION_WEIGHTS,
            embeddings.NORMALIZATION_STRENGTH,
            embeddings.RANDOM_SEED,
            embeddings.CONCURRENCY,
        )
        gds.write_families(
            driver,
            graph,
            database,
            embeddings.EMBEDDING_PROPERTY,
            embeddings.FAMILY_PROPERTY,
            embeddings.FAMILIES,
            embeddings.RANDOM_SEED,
            embeddings.CONCURRENCY,
            silhouette=args.silhouette,
        )
        gds.persist(driver, graph, database, [embeddings.EMBEDDING_PROPERTY])
    embeddings.drop_zero_vectors(driver, database)
    embeddings.create_indexes(driver, database)
    return 0


def run_eval_repurposing(driver, args: argparse.Namespace) -> int:
    """Report where the repurposing ranking brings back treatments it was not shown."""
    report = evaluation.evaluate_repurposing(
        driver, get_settings().neo4j_database, args.sample, args.seed
    )
    if not report["holdouts"]:
        logger.error("No disease has several known treatments: nothing to hide")
        return 1
    logger.info(
        "%d treatments hidden, one at a time, over %d diseases; "
        "the ranking proposed a median of %d candidates each time",
        report["holdouts"],
        report["diseases"],
        report["candidates"],
    )
    for name in ("ranked", "baseline"):
        figures = report[name]
        hits = "  ".join(
            f"top {at}: {count} ({count / report['holdouts']:.0%})"
            for at, count in figures["hits"].items()
        )
        logger.info(
            "%-9s found %d of %d (%.0f%%)  %s  median place %s  reciprocal rank %.3f",
            "metapaths" if name == "ranked" else "by uses",
            figures["found"],
            report["holdouts"],
            100 * figures["found"] / report["holdouts"],
            hits,
            figures["median_place"],
            figures["reciprocal_rank"],
        )
    return 0


def run_eval_similarity(driver, args: argparse.Namespace) -> int:
    """Report, per type, whether the nearest entity is nearer than anything else."""
    logger.info("Comparing %d entities per type against a field of %d", args.probes, args.field)
    report = evaluation.evaluate_similarity(
        driver,
        get_settings().neo4j_database,
        sorted(hetionet.LABELS.values()),
        args.probes,
        args.field,
    )
    measured = [row for row in report if row.get("spread") is not None]
    if not measured:
        logger.error("No entity carries a vector: run `biograph analyze` first")
        return 1
    flat = [row for row in measured if row["spread"] < embeddings.MEANINGFUL_SPREAD]
    logger.info(
        "The ten nearest entities are told apart on %d of the %d bands measured",
        len(measured) - len(flat),
        len(measured),
    )
    for row in flat:
        logger.info(
            "  the page is ordered by nothing for the %s of %s: "
            "its ten nearest sit within %.3f of each other, around %.3f",
            row["band"],
            row["label"],
            row["spread"],
            row["nearest"],
        )
    return 0
