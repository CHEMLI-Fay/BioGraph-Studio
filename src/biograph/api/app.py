"""FastAPI application factory.

Run with `biograph serve`, or `uvicorn biograph.api.app:create_app --factory`.
A factory rather than a module-level app lets tests inject their own settings
and keeps importing this module free of side effects such as reading .env.
"""

from collections.abc import AsyncIterator
from contextlib import asynccontextmanager

from fastapi import FastAPI, Request
from fastapi.responses import JSONResponse
from neo4j.exceptions import ServiceUnavailable

from biograph.api.auth import IdentityProviderUnavailable, TokenVerifier
from biograph.api.cypher import CypherRefused, CypherRunner
from biograph.api.models import Health
from biograph.api.repository import GraphRepository, QueryTimeout
from biograph.api.routes import router
from biograph.api.users import KeycloakUsers, UserAdminError
from biograph.api.users import router as users_router
from biograph.config import Settings, get_settings
from biograph.db import connect
from biograph.service_account import ServiceAccountError


def create_app(
    settings: Settings | None = None,
    verifier: TokenVerifier | None = None,
    users: KeycloakUsers | None = None,
) -> FastAPI:
    settings = settings or get_settings()
    verifier = verifier or TokenVerifier.from_jwks(
        settings.auth_issuer, settings.auth_audience, settings.jwks_url
    )

    @asynccontextmanager
    async def lifespan(app: FastAPI) -> AsyncIterator[None]:
        # One driver per process: it holds a connection pool shared by all requests.
        driver = connect(settings)
        app.state.repository = GraphRepository(
            driver, settings.neo4j_database, settings.api_query_timeout_seconds
        )
        app.state.cypher = CypherRunner(
            driver,
            settings.neo4j_database,
            settings.api_query_timeout_seconds,
            settings.api_cypher_max_rows,
        )
        try:
            yield
        finally:
            driver.close()

    app = FastAPI(
        title="BioGraph Studio API",
        version="0.1.0",
        summary="Read access to a biomedical knowledge graph stored in Neo4j.",
        lifespan=lifespan,
    )
    app.state.verifier = verifier
    app.state.embedding_dimensions = settings.embedding_dimensions
    app.state.users = users or KeycloakUsers.from_settings(settings)
    app.include_router(router)
    app.include_router(users_router)

    @app.get("/health", response_model=Health, tags=["health"])
    def health(request: Request) -> Health | JSONResponse:
        try:
            request.app.state.repository.ping()
        except ServiceUnavailable:
            return JSONResponse(status_code=503, content={"status": "error", "neo4j": "down"})
        return Health(status="ok", neo4j="up")

    @app.exception_handler(QueryTimeout)
    def query_timeout(request: Request, error: QueryTimeout) -> JSONResponse:
        return JSONResponse(status_code=504, content={"detail": str(error)})

    @app.exception_handler(CypherRefused)
    def cypher_refused(request: Request, error: CypherRefused) -> JSONResponse:
        detail = {"reason": error.reason, "message": str(error)}
        return JSONResponse(status_code=400, content={"detail": detail})

    @app.exception_handler(UserAdminError)
    def user_admin_error(request: Request, error: UserAdminError) -> JSONResponse:
        return JSONResponse(status_code=error.status, content={"detail": str(error)})

    @app.exception_handler(ServiceAccountError)
    def service_account_error(request: Request, error: ServiceAccountError) -> JSONResponse:
        return JSONResponse(
            status_code=503, content={"detail": "Keycloak refused the API's service account"}
        )

    @app.exception_handler(ServiceUnavailable)
    def database_unavailable(request: Request, error: ServiceUnavailable) -> JSONResponse:
        return JSONResponse(
            status_code=503, content={"detail": "The graph database is unavailable"}
        )

    @app.exception_handler(IdentityProviderUnavailable)
    def identity_provider_unavailable(
        request: Request, error: IdentityProviderUnavailable
    ) -> JSONResponse:
        # The token may be valid: the keys to check it are out of reach, a 503 not a 401.
        return JSONResponse(status_code=503, content={"detail": str(error)})

    return app
