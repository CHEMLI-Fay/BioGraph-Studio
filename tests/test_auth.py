"""Token verification and role checks, without Keycloak or Neo4j."""

import base64
import hashlib
import hmac
import json
import time

import pytest
from cryptography.hazmat.primitives import serialization
from cryptography.hazmat.primitives.asymmetric import rsa
from fastapi.testclient import TestClient

from biograph.api.app import create_app
from biograph.api.auth import TokenVerifier
from biograph.config import Settings


class HealthyRepository:
    def ping(self):
        pass


@pytest.fixture
def client(verifier) -> TestClient:
    app = create_app(Settings(neo4j_password="unused"), verifier)
    app.state.repository = HealthyRepository()
    # Not entered as a context manager: the lifespan, which connects to Neo4j, does not run.
    return TestClient(app)


def get_me(client: TestClient, token: str | None):
    headers = {"Authorization": f"Bearer {token}"} if token else {}
    return client.get("/api/me", headers=headers)


def test_valid_token_identifies_the_caller(client, make_token):
    response = get_me(client, make_token(roles=["viewer", "curator"]))
    assert response.status_code == 200
    # Roles outside the application's own, such as offline_access, are dropped.
    assert response.json() == {
        "subject": "4f1c2a9e-user",
        "username": "demo-viewer",
        "roles": ["curator", "viewer"],
    }


def test_missing_token_is_rejected_with_a_bearer_challenge(client):
    response = get_me(client, None)
    assert response.status_code == 401
    assert response.headers["WWW-Authenticate"] == "Bearer"


@pytest.mark.parametrize(
    "claims",
    [
        {"exp": int(time.time()) - 60},
        {"aud": "another-api"},
        {"iss": "http://keycloak.test/realms/other"},
        {"sub": None},
    ],
    ids=["expired", "wrong-audience", "wrong-issuer", "no-subject"],
)
def test_invalid_claims_are_rejected(client, make_token, claims):
    response = get_me(client, make_token(**claims))
    assert response.status_code == 401
    assert response.json()["detail"].startswith("Invalid token")


def test_token_signed_by_another_key_is_rejected(client, make_token):
    other_key = rsa.generate_private_key(public_exponent=65537, key_size=2048)
    assert get_me(client, make_token(key=other_key)).status_code == 401


def test_hmac_token_keyed_with_the_public_key_is_rejected(client, make_token, signing_key):
    # Classic algorithm confusion: an attacker signs with HS256 using the public key.
    # PyJWT refuses to build such a token, so it is assembled by hand.
    public_pem = signing_key.public_key().public_bytes(
        serialization.Encoding.PEM, serialization.PublicFormat.SubjectPublicKeyInfo
    )
    header = base64.urlsafe_b64encode(json.dumps({"alg": "HS256", "typ": "JWT"}).encode())
    payload = make_token().split(".")[1]
    signing_input = header.rstrip(b"=").decode() + "." + payload
    signature = hmac.new(public_pem, signing_input.encode(), hashlib.sha256).digest()
    forged = signing_input + "." + base64.urlsafe_b64encode(signature).rstrip(b"=").decode()
    assert get_me(client, forged).status_code == 401


def test_garbage_token_is_rejected(client):
    assert get_me(client, "not-a-jwt").status_code == 401


def test_missing_role_is_forbidden(client, make_token):
    response = get_me(client, make_token(roles=[]))
    assert response.status_code == 403
    assert response.json() == {"detail": "Requires the viewer role"}


def test_unreachable_identity_provider_returns_503(verifier, make_token):
    # Nothing listens on port 9: fetching the signing keys fails.
    unreachable = TokenVerifier.from_jwks(
        verifier.issuer, verifier.audience, "http://127.0.0.1:9/certs"
    )
    client = TestClient(create_app(Settings(neo4j_password="unused"), unreachable))
    response = get_me(client, make_token())
    assert response.status_code == 503
    assert response.json() == {"detail": "The identity provider is unavailable"}


def test_health_stays_public(client):
    assert client.get("/health").json() == {"status": "ok", "neo4j": "up"}
