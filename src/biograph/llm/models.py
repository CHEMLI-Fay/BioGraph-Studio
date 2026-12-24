"""Models of the configured provider: Gemini, or models served by a local Ollama."""

from langchain_core.embeddings import Embeddings
from langchain_core.language_models import BaseChatModel
from langchain_google_genai import ChatGoogleGenerativeAI, GoogleGenerativeAIEmbeddings
from langchain_ollama import ChatOllama, OllamaEmbeddings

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


class TextEmbedder:
    """Embeds passages and questions with the configured embedding model.

    Gemini embeds a passage and a question differently (task types), and gives vectors of
    the configured size; an Ollama model gives the size it was trained for.
    """

    def __init__(self, settings: Settings):
        self.dimensions = settings.embedding_dimensions
        self._gemini = settings.llm_provider == "gemini"
        if not self._gemini:
            self._model: Embeddings = OllamaEmbeddings(
                model=settings.embedding_model, base_url=settings.ollama_base_url
            )
        elif settings.gemini_api_key is None:
            raise ModelNotConfigured("Set GEMINI_API_KEY in .env to use the Gemini API")
        else:
            self._model = GoogleGenerativeAIEmbeddings(
                model=settings.embedding_model, google_api_key=settings.gemini_api_key
            )

    def documents(self, texts: list[str]) -> list[list[float]]:
        if not self._gemini:
            return self._model.embed_documents(texts)
        return self._model.embed_documents(
            texts, task_type="RETRIEVAL_DOCUMENT", output_dimensionality=self.dimensions
        )

    def query(self, text: str) -> list[float]:
        if not self._gemini:
            return self._model.embed_query(text)
        return self._model.embed_query(
            text, task_type="RETRIEVAL_QUERY", output_dimensionality=self.dimensions
        )
