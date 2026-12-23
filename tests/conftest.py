"""Shared fixtures: tokens signed by a local RSA key, so no test needs Keycloak."""

import time
from collections.abc import Callable

import jwt
import pytest
from cryptography.hazmat.primitives.asymmetric import rsa

from biograph.api.auth import TokenVerifier

ISSUER = "http://keycloak.test/realms/biograph"
AUDIENCE = "biograph-api"


@pytest.fixture(scope="session")
def signing_key() -> rsa.RSAPrivateKey:
    return rsa.generate_private_key(public_exponent=65537, key_size=2048)


@pytest.fixture(scope="session")
def verifier(signing_key) -> TokenVerifier:
    return TokenVerifier(ISSUER, AUDIENCE, lambda token: signing_key.public_key())


@pytest.fixture(scope="session")
def make_token(signing_key) -> Callable[..., str]:
    """Build a token shaped like a Keycloak access token; keyword arguments override claims."""

    def build(roles=("viewer",), key=None, **claims) -> str:
        now = int(time.time())
        payload = {
            "iss": ISSUER,
            "aud": AUDIENCE,
            "sub": "4f1c2a9e-user",
            "preferred_username": "demo-viewer",
            "iat": now,
            "exp": now + 3600,
            "realm_access": {"roles": [*roles, "offline_access"]},
        } | claims
        return jwt.encode(
            {name: value for name, value in payload.items() if value is not None},
            key or signing_key,
            algorithm="RS256",
        )

    return build


@pytest.fixture(scope="session")
def auth_headers(make_token) -> dict[str, str]:
    return {"Authorization": f"Bearer {make_token()}"}
