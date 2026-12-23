"""Runtime settings read from environment variables and the local .env file."""

from functools import lru_cache
from pathlib import Path

from pydantic import SecretStr
from pydantic_settings import BaseSettings, SettingsConfigDict

PROJECT_ROOT = Path(__file__).resolve().parents[2]


class Settings(BaseSettings):
    """Connection settings. Environment variables take precedence over .env."""

    model_config = SettingsConfigDict(env_file=PROJECT_ROOT / ".env", extra="ignore")

    neo4j_uri: str = "bolt://localhost:7687"
    neo4j_user: str = "neo4j"
    neo4j_password: SecretStr
    neo4j_database: str = "neo4j"
    # Upper bound for any query the API runs: a path search through a hub can
    # otherwise expand millions of walks and hold the database.
    api_query_timeout_seconds: float = 10.0

    # OpenID Connect: tokens must be issued by this realm for this audience.
    auth_issuer: str = "http://localhost:8080/realms/biograph"
    auth_audience: str = "biograph-api"
    # Where signing keys are fetched. Differs from the issuer inside Docker, where
    # Keycloak is reached by its service name. Defaults to the issuer's JWKS endpoint.
    auth_jwks_url: str | None = None

    @property
    def jwks_url(self) -> str:
        return self.auth_jwks_url or f"{self.auth_issuer}/protocol/openid-connect/certs"


@lru_cache
def get_settings() -> Settings:
    return Settings()
