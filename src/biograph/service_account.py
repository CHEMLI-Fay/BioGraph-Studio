"""Bearer tokens of a Keycloak service account, from the client credentials grant."""

import time
from collections.abc import Generator

import httpx2

# A token is renewed this long before it expires, so that it never expires in flight.
RENEWAL_MARGIN_SECONDS = 30


class ServiceAccountError(RuntimeError):
    """A service account cannot get a token, or the service it calls refuses it."""


def secret_setting(client_id: str) -> str:
    """The setting that holds a client's secret: BIOGRAPH_AGENT_CLIENT_SECRET for biograph-agent."""
    return f"{client_id.upper().replace('-', '_')}_CLIENT_SECRET"


class ServiceAccountAuth(httpx2.Auth):
    """Bearer tokens from the client credentials grant, reused until shortly before expiry."""

    requires_response_body = True

    def __init__(self, token_url: str, client_id: str, client_secret: str):
        self.token_url = token_url
        self.client_id = client_id
        self._form = {
            "grant_type": "client_credentials",
            "client_id": client_id,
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
                f"check {secret_setting(self.client_id)} and that Keycloak is running"
            )
        body = response.json()
        renewal = time.monotonic() + body["expires_in"] - RENEWAL_MARGIN_SECONDS
        self._token = (body["access_token"], renewal)
