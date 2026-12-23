"""The graph assistant: a LangGraph agent that answers a question with the graph tools.

The model decides which tools to call, reads their results and calls again until it can
answer. Middleware bounds the loop: a fixed number of model calls per question, a fallback
model when the first one fails, and the API's refusals sent back to the model.
"""

from langchain.agents import create_agent
from langchain.agents.middleware import (
    AgentMiddleware,
    ModelCallLimitMiddleware,
    ModelFallbackMiddleware,
    ToolCallRequest,
    ToolErrorMiddleware,
)
from langchain_core.language_models import BaseChatModel
from langchain_core.runnables import Runnable

from biograph.agent.graph_api import GraphApi, GraphApiError
from biograph.agent.tools import create_tools, describe_schema
from biograph.llm.prompts import load_prompt

PROMPT_NAME = "graph_assistant"


def create_assistant(
    api: GraphApi,
    model: BaseChatModel,
    fallback: BaseChatModel | None = None,
    max_model_calls: int = 6,
) -> Runnable:
    """Build the agent. Reads the graph schema from the API once, for the system prompt."""
    prompt = load_prompt(PROMPT_NAME)
    middleware: list[AgentMiddleware] = [
        ModelCallLimitMiddleware(run_limit=max_model_calls, exit_behavior="error"),
        ToolErrorMiddleware(on_error=report_rejection),
    ]
    if fallback is not None:
        middleware.append(ModelFallbackMiddleware(fallback))
    agent = create_agent(
        model,
        create_tools(api),
        system_prompt=prompt.system_text(schema=describe_schema(api.schema())),
        middleware=middleware,
        name=PROMPT_NAME,
    )
    return agent.with_config(metadata=prompt.metadata)


def report_rejection(error: Exception, request: ToolCallRequest) -> str | None:
    """A request the API cannot serve goes back to the model, which can correct its call.

    Any other error, such as an unreachable API, propagates and ends the run.
    """
    if isinstance(error, GraphApiError):
        return f"This call failed: {error}"
    return None
