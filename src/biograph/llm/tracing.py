"""LangSmith tracing, on when LANGSMITH_API_KEY is set.

The client is built from the settings rather than left to read environment
variables, so tracing follows the same .env file as the rest of the configuration.
Runs are traced inside `langsmith.tracing_context(enabled=..., client=...)`.
"""

from langsmith import Client

from biograph.config import Settings


def create_client(settings: Settings) -> Client | None:
    """A LangSmith client, or None when no key is set and tracing stays off."""
    if settings.langsmith_api_key is None:
        return None
    return Client(
        api_url=settings.langsmith_endpoint,
        api_key=settings.langsmith_api_key.get_secret_value(),
    )
