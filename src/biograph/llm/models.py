"""Chat model of the configured provider: Gemini, or a model served by a local Ollama."""

from langchain_core.language_models import BaseChatModel
from langchain_google_genai import ChatGoogleGenerativeAI
from langchain_ollama import ChatOllama

from biograph.config import Settings


class ModelNotConfigured(RuntimeError):
    """The settings lack what the provider needs."""


def create_chat_model(settings: Settings, model: str | None = None) -> BaseChatModel:
    """Build the configured chat model, or another model of the same provider.

    Nothing is sent until the model is invoked.
    """
    model = model or settings.llm_model
    if settings.llm_provider == "ollama":
        return ChatOllama(
            model=model,
            base_url=settings.ollama_base_url,
            num_predict=settings.llm_max_tokens,
            client_kwargs={"timeout": settings.llm_timeout_seconds},
        )
    if settings.gemini_api_key is None:
        raise ModelNotConfigured("Set GEMINI_API_KEY in .env to use the Gemini API")
    # No temperature: recent Gemini models use a fixed sampling. Few retries: on the
    # free tier a 429 often means the daily quota is spent, which waiting cannot fix.
    return ChatGoogleGenerativeAI(
        model=model,
        api_key=settings.gemini_api_key,
        max_tokens=settings.llm_max_tokens,
        timeout=settings.llm_timeout_seconds,
        max_retries=2,
    )
