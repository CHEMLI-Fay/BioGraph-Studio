"""Bearer token authentication against an OpenID Connect provider (Keycloak).

The API never sees passwords. Clients obtain a signed access token from Keycloak,
either as a user (authorization code with PKCE) or as a service account (client
credentials), and send it as `Authorization: Bearer <token>`. Each request checks
the signature, issuer, audience and expiry, then the realm roles the token grants.
"""

from collections.abc import Callable
from enum import StrEnum
from typing import Annotated, Any

import jwt
from fastapi import Depends, HTTPException, Request
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer

from biograph.api.models import Principal

# Keycloak signs with RS256 by default. Pinning the algorithm rejects tokens that
# claim "none" or an HMAC algorithm keyed with the public key.
ALGORITHMS = ["RS256"]
REQUIRED_CLAIMS = ["exp", "iat", "iss", "aud", "sub"]


class Role(StrEnum):
    """Realm roles. Composite in Keycloak: admin includes curator, which includes viewer."""

    VIEWER = "viewer"
    CURATOR = "curator"
    ADMIN = "admin"


class InvalidToken(Exception):
    """The token is malformed, expired, or not issued for this API."""


class IdentityProviderUnavailable(Exception):
    """The signing keys could not be fetched from the identity provider."""


KeyResolver = Callable[[str], Any]


class TokenVerifier:
    def __init__(self, issuer: str, audience: str, key_resolver: KeyResolver):
        self.issuer = issuer
        self.audience = audience
        self._key_resolver = key_resolver

    @classmethod
    def from_jwks(cls, issuer: str, audience: str, jwks_url: str) -> "TokenVerifier":
        # Keys are cached and refetched when a token names an unknown key id, so a
        # key rotation in Keycloak needs no restart. No request is made until first use.
        client = jwt.PyJWKClient(jwks_url, cache_keys=True, timeout=5)
        return cls(issuer, audience, lambda token: client.get_signing_key_from_jwt(token).key)

    def verify(self, token: str) -> Principal:
        try:
            key = self._key_resolver(token)
            claims = jwt.decode(
                token,
                key,
                algorithms=ALGORITHMS,
                audience=self.audience,
                issuer=self.issuer,
                options={"require": REQUIRED_CLAIMS},
            )
        except jwt.PyJWKClientConnectionError as error:
            raise IdentityProviderUnavailable("The identity provider is unavailable") from error
        except jwt.PyJWTError as error:
            raise InvalidToken(str(error)) from error
        roles = claims.get("realm_access", {}).get("roles", [])
        return Principal(
            subject=claims["sub"],
            username=claims.get("preferred_username", claims["sub"]),
            roles=sorted(role for role in roles if role in Role),
        )


bearer = HTTPBearer(auto_error=False, description="Access token issued by Keycloak")


def unauthorized(detail: str) -> HTTPException:
    return HTTPException(status_code=401, detail=detail, headers={"WWW-Authenticate": "Bearer"})


def get_principal(
    request: Request,
    credentials: Annotated[HTTPAuthorizationCredentials | None, Depends(bearer)],
) -> Principal:
    if credentials is None:
        raise unauthorized("Missing bearer token")
    verifier: TokenVerifier = request.app.state.verifier
    try:
        return verifier.verify(credentials.credentials)
    except InvalidToken as error:
        raise unauthorized(f"Invalid token: {error}") from error


def require_role(role: Role) -> Callable[..., Principal]:
    def check(principal: Annotated[Principal, Depends(get_principal)]) -> Principal:
        if role not in principal.roles:
            raise HTTPException(status_code=403, detail=f"Requires the {role} role")
        return principal

    return check
