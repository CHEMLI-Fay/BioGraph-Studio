"""Runtime settings read from environment variables and the local .env file."""

from functools import lru_cache
from pathlib import Path
from typing import Literal

from pydantic import SecretStr
from pydantic_settings import BaseSettings, SettingsConfigDict

PROJECT_ROOT = Path(__file__).resolve().parents[2]


class Settings(BaseSettings):
    """Runtime settings. Environment variables take precedence over .env."""

    # An empty value counts as unset: `LANGSMITH_API_KEY=` turns tracing off.
    model_config = SettingsConfigDict(
        env_file=PROJECT_ROOT / ".env", env_ignore_empty=True, extra="ignore"
    )

    neo4j_uri: str = "bolt://localhost:7687"
    neo4j_user: str = "neo4j"
    # Needed by the commands and services that open Neo4j, not by the assistant service.
    neo4j_password: SecretStr | None = None
    neo4j_database: str = "neo4j"
    # Upper bound for any query the API runs: a path search through a hub can
    # otherwise expand millions of walks and hold the database.
    api_query_timeout_seconds: float = 10.0
    # Rows a console query returns at most; the rest is left unread.
    api_cypher_max_rows: int = 200

    # OpenID Connect: tokens must be issued by this realm for this audience.
    auth_issuer: str = "http://localhost:8080/realms/biograph"
    auth_audience: str = "biograph-api"
    # Where signing keys are fetched. Differs from the issuer inside Docker, where
    # Keycloak is reached by its service name. Defaults to the issuer's JWKS endpoint.
    auth_jwks_url: str | None = None

    # Language model: Gemini through the Gemini API, which needs GEMINI_API_KEY and
    # has a free tier, or a model served by a local Ollama, which needs no key.
    llm_provider: Literal["gemini", "ollama"] = "gemini"
    # Answers within seconds on the free tier, where gemini-3.8-flash is often saturated.
    llm_model: str = "gemini-3.5-flash-lite"
    llm_max_tokens: int = 16_000
    llm_timeout_seconds: float = 120.0
    gemini_api_key: SecretStr | None = None
    ollama_base_url: str = "http://localhost:11434"
    # Another model of the same provider, used when the first one fails. On the free
    # tier each Gemini model has its own quota, so it also covers a spent daily quota.
    llm_fallback_model: str | None = None

    # LangSmith tracing, on when a key is set. Accounts in the EU region use
    # https://eu.api.smith.langchain.com as the endpoint.
    langsmith_api_key: SecretStr | None = None
    langsmith_project: str = "biograph-studio"
    langsmith_endpoint: str = "https://api.smith.langchain.com"

    # Graph assistant: it reads the graph through the API, authenticated as the
    # biograph-agent service account. The token endpoint defaults to the issuer's.
    api_url: str = "http://localhost:8000"
    auth_token_url: str | None = None
    biograph_agent_client_secret: SecretStr | None = None

    # User administration: the API calls the Keycloak admin API as the biograph-admin
    # service account. Off until its secret is set. The admin URL defaults to the issuer's.
    biograph_admin_client_secret: SecretStr | None = None
    auth_admin_url: str | None = None
    # Each model call counts against the provider's quota: a question gets this many.
    agent_max_model_calls: int = 6
    # Where the assistant service keeps conversations. Unset, they live in memory and a
    # restart clears them; set to a file, they outlive one. The containers use /data.
    agent_conversations_path: Path | None = None
    # Text-to-Cypher: queries written per question before giving up, corrections included.
    cypher_max_attempts: int = 3

    # Literature retrieval. Passages and questions must be embedded by the same model at the
    # same size: changing either means running `biograph ingest-literature --rebuild`. With
    # Ollama, set EMBEDDING_MODEL=nomic-embed-text, which also gives 768 dimensions.
    embedding_model: str = "gemini-embedding-001"
    embedding_dimensions: int = 768
    # PubMed reviews fetched per disease, besides its Disease Ontology definition.
    literature_reviews_per_disease: int = 3

    @property
    def jwks_url(self) -> str:
        return self.auth_jwks_url or f"{self.auth_issuer}/protocol/openid-connect/certs"

    @property
    def token_url(self) -> str:
        return self.auth_token_url or f"{self.auth_issuer}/protocol/openid-connect/token"

    @property
    def admin_url(self) -> str:
        return self.auth_admin_url or self.auth_issuer.replace("/realms/", "/admin/realms/", 1)


@lru_cache
def get_settings() -> Settings:
    return Settings()
