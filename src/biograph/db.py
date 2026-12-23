"""Neo4j driver setup shared by the command line entry points."""

import logging

from neo4j import Driver, GraphDatabase
from neo4j.exceptions import AuthError, ServiceUnavailable

from biograph.config import Settings


def connect(settings: Settings) -> Driver:
    """Open a verified driver, or raise with an actionable message.

    The driver is returned already connected so a caller can use it as a context
    manager and fail early, rather than on the first query.
    """
    if settings.neo4j_password is None:
        raise RuntimeError("Set NEO4J_PASSWORD in .env")
    driver = GraphDatabase.driver(
        settings.neo4j_uri,
        auth=(settings.neo4j_user, settings.neo4j_password.get_secret_value()),
    )
    try:
        driver.verify_connectivity()
    except ServiceUnavailable as error:
        driver.close()
        raise RuntimeError(
            f"Cannot reach Neo4j at {settings.neo4j_uri}. Start it with: docker compose up -d"
        ) from error
    except AuthError as error:
        driver.close()
        raise RuntimeError(
            "Neo4j rejected the credentials. Check NEO4J_PASSWORD in .env"
        ) from error
    return driver


def configure_logging() -> None:
    """Log progress at INFO, minus the per-statement and per-request notices of libraries."""
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")
    for library in ("neo4j", "httpx", "httpx2", "google_genai"):
        logging.getLogger(library).setLevel(logging.WARNING)
