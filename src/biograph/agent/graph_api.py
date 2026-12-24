"""Client of the BioGraph API, authenticated as the biograph-agent service account.

The assistant reads the graph only through the API, never through Neo4j: it is held to
the same validation, query time limit and viewer role as a person using the application.
"""

from typing import Any, Self
from urllib.parse import quote

import httpx2

from biograph.config import Settings
from biograph.service_account import ServiceAccountAuth, ServiceAccountError

CLIENT_ID = "biograph-agent"
# Longer than the API's own query time limit, so that a slow query is reported by the
# API, with its reason, rather than cut short by the client.
TIMEOUT_SECONDS = 30.0


class GraphApiError(RuntimeError):
    """A request the API cannot serve as written. The message gives the reason."""


class GraphApi:
    """The read endpoints the assistant uses. Each method returns the API's JSON."""

    def __init__(
        self, base_url: str, auth: httpx2.Auth, transport: httpx2.BaseTransport | None = None
    ):
        self._client = httpx2.Client(
            base_url=base_url, auth=auth, timeout=TIMEOUT_SECONDS, transport=transport
        )

    @classmethod
    def from_settings(cls, settings: Settings) -> Self:
        if settings.biograph_agent_client_secret is None:
            raise ServiceAccountError("Set BIOGRAPH_AGENT_CLIENT_SECRET in .env")
        secret = settings.biograph_agent_client_secret.get_secret_value()
        return cls(settings.api_url, ServiceAccountAuth(settings.token_url, CLIENT_ID, secret))

    def __enter__(self) -> Self:
        return self

    def __exit__(self, *exc_info) -> None:
        self._client.close()

    def schema(self) -> dict[str, Any]:
        return self._get("/api/schema")

    def search(self, query: str, label: str | None, limit: int) -> list[dict[str, Any]]:
        return self._get("/api/search", q=query, label=label, limit=limit)

    def entity(self, label: str, entity_id: str) -> dict[str, Any]:
        return self._get(f"/api/entities/{label}/{quote(entity_id, safe='')}")

    def neighbors(self, label: str, entity_id: str, **filters: Any) -> dict[str, Any]:
        return self._get(f"/api/entities/{label}/{quote(entity_id, safe='')}/neighbors", **filters)

    def paths(self, **endpoints: Any) -> list[dict[str, Any]]:
        return self._get("/api/paths", **endpoints)

    def rankings(self, label: str | None, limit: int) -> list[dict[str, Any]]:
        return self._get("/api/rankings", label=label, limit=limit)

    def passages(
        self, text: str, vector: list[float] | None, entity: str | None, limit: int
    ) -> list[dict[str, Any]]:
        body = {"text": text, "vector": vector, "entity": entity, "limit": limit}
        return self._send(self._client.post("/api/passages/search", json=body))

    def check_cypher(self, query: str) -> list[str]:
        """Neo4j's warnings about a query it accepts; GraphApiError when it is refused."""
        return self._send(self._client.post("/api/cypher/check", json={"query": query}))["warnings"]

    def run_cypher(self, query: str) -> dict[str, Any]:
        return self._send(self._client.post("/api/cypher", json={"query": query}))

    def _get(self, path: str, **params: Any) -> Any:
        response = self._client.get(
            path, params={name: value for name, value in params.items() if value is not None}
        )
        return self._send(response)

    def _send(self, response: httpx2.Response) -> Any:
        if response.status_code in (401, 403):
            raise ServiceAccountError(
                f"The API refused the {CLIENT_ID} token (HTTP {response.status_code})"
            )
        if response.is_error:
            raise GraphApiError(_reason(response))
        return response.json()


def _reason(response: httpx2.Response) -> str:
    try:
        detail = response.json()["detail"]
    except (ValueError, KeyError, TypeError):
        return f"HTTP {response.status_code}"
    # A validation error lists every invalid parameter.
    if isinstance(detail, list):
        return "; ".join(f"{error['loc'][-1]}: {error['msg']}" for error in detail)
    # A refused Cypher query gives its reason and an explanation.
    if isinstance(detail, dict) and "message" in detail:
        return str(detail["message"])
    return str(detail)
