"""How database failures surface over HTTP, without a database."""

import pytest
from fastapi.testclient import TestClient
from neo4j.exceptions import ServiceUnavailable

from biograph.api.app import create_app
from biograph.api.repository import QueryTimeout
from biograph.config import Settings


class FailingRepository:
    def search(self, *args):
        raise QueryTimeout("Query stopped after 10s")

    def entity(self, *args):
        raise ServiceUnavailable("connection refused")

    def ping(self):
        raise ServiceUnavailable("connection refused")


@pytest.fixture
def client(verifier, auth_headers) -> TestClient:
    app = create_app(Settings(neo4j_password="unused"), verifier)
    app.state.repository = FailingRepository()
    # Not entered as a context manager: the lifespan, which connects to Neo4j, does not run.
    return TestClient(app, headers=auth_headers)


def test_query_timeout_returns_504(client):
    response = client.get("/api/search", params={"q": "metformin"})
    assert response.status_code == 504
    assert response.json() == {"detail": "Query stopped after 10s"}


def test_unreachable_database_returns_503(client):
    response = client.get("/api/entities/Gene/1")
    assert response.status_code == 503
    assert response.json() == {"detail": "The graph database is unavailable"}


def test_health_reports_database_down(client):
    response = client.get("/health")
    assert response.status_code == 503
    assert response.json() == {"status": "error", "neo4j": "down"}
