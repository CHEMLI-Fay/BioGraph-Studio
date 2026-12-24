"""The graph assistant: a LangGraph agent that answers a question with the graph tools.

The model decides which tools to call, reads their results and calls again until it can
answer. Middleware bounds the loop: a fixed number of model calls per question, a fallback
model when the first one fails, the API's refusals sent back to the model, and old tool
results cleared from long conversations.
"""

from collections.abc import Callable

from langchain.agents import create_agent
from langchain.agents.middleware import (
    AgentMiddleware,
    ClearToolUsesEdit,
    ContextEditingMiddleware,
    ModelCallLimitMiddleware,
    ModelFallbackMiddleware,
    ToolCallRequest,
    ToolErrorMiddleware,
)
from langchain_core.language_models import BaseChatModel
from langchain_core.runnables import Runnable
from langgraph.checkpoint.base import BaseCheckpointSaver

from biograph.agent.graph_api import GraphApi, GraphApiError
from biograph.agent.tools import create_tools, describe_schema
from biograph.config import Settings
from biograph.llm.models import TextEmbedder, create_chat_model
from biograph.llm.prompts import load_prompt

PROMPT_NAME = "graph_assistant"
# Past this estimated size, the results of older tool calls are replaced by a placeholder;
# the answers that cited them stay. A question rarely needs more than five tool results.
CONTEXT_TOKENS = 12_000
KEPT_TOOL_RESULTS = 5


def create_assistant(
    api: GraphApi,
    model: BaseChatModel,
    fallback: BaseChatModel | None = None,
    max_model_calls: int = 6,
    checkpointer: BaseCheckpointSaver | None = None,
    embed_query: Callable[[str], list[float]] | None = None,
) -> Runnable:
    """Build the agent. Reads the graph schema from the API once, for the system prompt.

    With a checkpointer, each thread id of the run configuration holds a conversation.
    """
    prompt = load_prompt(PROMPT_NAME)
    middleware: list[AgentMiddleware] = [
        ModelCallLimitMiddleware(run_limit=max_model_calls, exit_behavior="error"),
        ContextEditingMiddleware(
            edits=[ClearToolUsesEdit(trigger=CONTEXT_TOKENS, keep=KEPT_TOOL_RESULTS)]
        ),
        ToolErrorMiddleware(on_error=report_rejection),
    ]
    if fallback is not None:
        middleware.append(ModelFallbackMiddleware(fallback))
    agent = create_agent(
        model,
        create_tools(api, embed_query),
        system_prompt=prompt.system_text(schema=describe_schema(api.schema())),
        middleware=middleware,
        checkpointer=checkpointer,
        name=PROMPT_NAME,
    )
    return agent.with_config(metadata=prompt.metadata)


def build_assistant(
    settings: Settings, checkpointer: BaseCheckpointSaver | None = None
) -> Runnable:
    """The assistant as the settings describe it: models, fallback, API and limits."""
    model = create_chat_model(settings)
    fallback = None
    if settings.llm_fallback_model:
        fallback = create_chat_model(settings, settings.llm_fallback_model)
    api = GraphApi.from_settings(settings)
    embedder = TextEmbedder(settings)
    return create_assistant(
        api, model, fallback, settings.agent_max_model_calls, checkpointer, embedder.query
    )


def report_rejection(error: Exception, request: ToolCallRequest) -> str | None:
    """A request the API cannot serve goes back to the model, which can correct its call.

    Any other error, such as an unreachable API, propagates and ends the run.
    """
    if isinstance(error, GraphApiError):
        return f"This call failed: {error}"
    return None
