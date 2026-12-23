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

from biograph.api.models import Health
from biograph.api.repository import GraphRepository, QueryTimeout
from biograph.api.routes import router
from biograph.config import Settings, get_settings
from biograph.db import connect


def create_app(settings: Settings | None = None) -> FastAPI:
    settings = settings or get_settings()

    @asynccontextmanager
    async def lifespan(app: FastAPI) -> AsyncIterator[None]:
        # One driver per process: it holds a connection pool shared by all requests.
        driver = connect(settings)
        app.state.repository = GraphRepository(
            driver, settings.neo4j_database, settings.api_query_timeout_seconds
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
    app.include_router(router)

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

    @app.exception_handler(ServiceUnavailable)
    def database_unavailable(request: Request, error: ServiceUnavailable) -> JSONResponse:
        return JSONResponse(
            status_code=503, content={"detail": "The graph database is unavailable"}
        )

    return app
