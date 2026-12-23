"""Client of the BioGraph API, authenticated as the biograph-agent service account.

The assistant reads the graph only through the API, never through Neo4j: it is held to
the same validation, query time limit and viewer role as a person using the application.
"""

import time
from collections.abc import Generator
from typing import Any, Self
from urllib.parse import quote

import httpx2

from biograph.config import Settings

CLIENT_ID = "biograph-agent"
# A token is renewed this long before it expires, so that it never expires in flight.
RENEWAL_MARGIN_SECONDS = 30
# Longer than the API's own query time limit, so that a slow query is reported by the
# API, with its reason, rather than cut short by the client.
TIMEOUT_SECONDS = 30.0


class ServiceAccountError(RuntimeError):
    """The service account cannot get a token, or the API refuses it."""


class GraphApiError(RuntimeError):
    """A request the API cannot serve as written. The message gives the reason."""


class ServiceAccountAuth(httpx2.Auth):
    """Bearer tokens from the client credentials grant, reused until shortly before expiry."""

    requires_response_body = True

    def __init__(self, token_url: str, client_secret: str):
        self.token_url = token_url
        self._form = {
            "grant_type": "client_credentials",
            "client_id": CLIENT_ID,
            "client_secret": client_secret,
        }
        self._token: tuple[str, float] | None = None  # the token and when to renew it

    def auth_flow(
        self, request: httpx2.Request
    ) -> Generator[httpx2.Request, httpx2.Response, None]:
        if self._token is None or time.monotonic() >= self._token[1]:
            self._store((yield self._token_request()))
        request.headers["Authorization"] = f"Bearer {self._token[0]}"
        response = yield request
        # A token revoked, or signed with a key Keycloak has since rotated: one new try.
        if response.status_code == 401:
            self._store((yield self._token_request()))
            request.headers["Authorization"] = f"Bearer {self._token[0]}"
            yield request

    def _token_request(self) -> httpx2.Request:
        return httpx2.Request("POST", self.token_url, data=self._form)

    def _store(self, response: httpx2.Response) -> None:
        if response.is_error:
            raise ServiceAccountError(
                f"No token from {self.token_url} (HTTP {response.status_code}): "
                "check BIOGRAPH_AGENT_CLIENT_SECRET and that Keycloak is running"
            )
        body = response.json()
        renewal = time.monotonic() + body["expires_in"] - RENEWAL_MARGIN_SECONDS
        self._token = (body["access_token"], renewal)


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
        return cls(settings.api_url, ServiceAccountAuth(settings.token_url, secret))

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

    def _get(self, path: str, **params: Any) -> Any:
        response = self._client.get(
            path, params={name: value for name, value in params.items() if value is not None}
        )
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
    return str(detail)
