"""HTTP service of the graph assistant, run with `biograph serve-agent`.

The web application posts a question to a conversation and reads the answer as server-sent
events while it is being written: each tool call when the model makes it, the subgraph the
call returned, the text of the answer as it streams, then a final event.

Conversations are kept by a LangGraph checkpointer, one thread per person and conversation:
the thread id starts with the subject of the caller's token, so nobody can read or continue
another person's conversation. With AGENT_CONVERSATIONS_PATH set, which is how the container
runs, they are written to a SQLite file and outlive a restart; without it they live in memory.
A turn that ends without an answer is removed, so a conversation only holds complete exchanges.
"""

import json
import logging
import sqlite3
import time
from collections.abc import AsyncIterator, Callable, Iterator
from contextlib import asynccontextmanager
from typing import Annotated, Any
from uuid import UUID

from fastapi import APIRouter, Depends, FastAPI, HTTPException, Response
from fastapi.responses import StreamingResponse
from langchain.agents.middleware.model_call_limit import ModelCallLimitExceededError
from langchain_core.messages import (
    AIMessage,
    AIMessageChunk,
    BaseMessage,
    HumanMessage,
    RemoveMessage,
    ToolMessage,
)
from langchain_core.runnables import Runnable, RunnableConfig
from langchain_core.tracers.langchain import LangChainTracer
from langgraph.checkpoint.base import BaseCheckpointSaver
from langgraph.checkpoint.memory import InMemorySaver
from langgraph.checkpoint.sqlite import SqliteSaver
from langgraph.graph import END
from pydantic import BaseModel, Field

from biograph.agent.assistant import build_assistant
from biograph.agent.insight import (
    CommunityFacts,
    CommunityNames,
    Facts,
    Insight,
    InsightWriter,
)
from biograph.agent.text_to_cypher import (
    CypherNotWritten,
    GeneratedQuery,
    Language,
    TextToCypher,
)
from biograph.api.auth import Role, TokenVerifier, require_role
from biograph.api.models import Principal
from biograph.config import Settings, get_settings
from biograph.llm.tracing import create_client

logger = logging.getLogger("biograph.agent")

AssistantBuilder = Callable[[BaseCheckpointSaver], Runnable]
CypherBuilder = Callable[[], TextToCypher]
InsightBuilder = Callable[[], InsightWriter]
Caller = Annotated[Principal, Depends(require_role(Role.VIEWER))]
# Proxies must pass each event on at once instead of buffering the response.
STREAM_HEADERS = {"Cache-Control": "no-cache", "X-Accel-Buffering": "no"}


class Question(BaseModel):
    text: str = Field(min_length=1, max_length=2000)


class CypherQuestion(BaseModel):
    question: str = Field(min_length=3, max_length=500)
    language: Language = Field("en", description="Language of the explanation")


class InsightRequest(BaseModel):
    """The facts a view displays, and the language to read them in."""

    facts: Facts
    language: Language = Field("en", description="Language of the reading")


class CommunityRequest(BaseModel):
    """The communities the insights page shows, largest first."""

    facts: CommunityFacts
    language: Language = Field("en", description="Language of the names")


class GraphNode(BaseModel):
    label: str
    id: str
    name: str | None


class GraphEdge(BaseModel):
    source: str = Field(description="Label:id of the start node")
    target: str = Field(description="Label:id of the end node")
    type: str
    directed: bool = Field(description="False for symmetric types such as INTERACTS")


class Subgraph(BaseModel):
    nodes: list[GraphNode]
    edges: list[GraphEdge]


class Turn(BaseModel):
    """A question, its answer and the entities and relationships its tool calls returned."""

    question: str
    answer: str | None
    graph: Subgraph


def open_conversations(settings: Settings) -> BaseCheckpointSaver:
    """Where the conversations live: a file that outlives a restart, or memory.

    Endpoints are synchronous, so FastAPI runs them in a thread pool and the connection is
    shared between threads; SqliteSaver serialises its own access behind a lock.
    """
    path = settings.agent_conversations_path
    if path is None:
        return InMemorySaver()
    path.parent.mkdir(parents=True, exist_ok=True)
    saver = SqliteSaver(sqlite3.connect(path, check_same_thread=False))
    saver.setup()
    logger.info("Conversations kept in %s", path)
    return saver


def create_app(
    settings: Settings | None = None,
    verifier: TokenVerifier | None = None,
    builder: AssistantBuilder | None = None,
    cypher_builder: CypherBuilder | None = None,
    insight_builder: InsightBuilder | None = None,
) -> FastAPI:
    settings = settings or get_settings()
    verifier = verifier or TokenVerifier.from_jwks(
        settings.auth_issuer, settings.auth_audience, settings.jwks_url
    )
    builder = builder or (lambda checkpointer: build_assistant(settings, checkpointer))
    cypher_builder = cypher_builder or (lambda: TextToCypher.from_settings(settings))
    insight_builder = insight_builder or (lambda: InsightWriter.from_settings(settings))
    checkpointer = open_conversations(settings)
    client = create_client(settings)

    @asynccontextmanager
    async def lifespan(app: FastAPI) -> AsyncIterator[None]:
        try:
            yield
        finally:
            # The file-backed checkpointer holds an open connection; memory holds none.
            connection = getattr(checkpointer, "conn", None)
            if connection is not None:
                connection.close()

    app = FastAPI(
        title="BioGraph Studio assistant",
        version="0.1.0",
        summary="Questions about the knowledge graph, answered by an agent with graph tools.",
        lifespan=lifespan,
    )
    app.state.verifier = verifier
    # Built on first use, not at startup: building reads the schema from the API.
    app.state.assistant = None
    app.state.text_to_cypher = None
    app.state.insight_writer = None

    def assistant() -> Runnable:
        if app.state.assistant is None:
            app.state.assistant = builder(checkpointer)
        return app.state.assistant

    def text_to_cypher() -> TextToCypher:
        if app.state.text_to_cypher is None:
            app.state.text_to_cypher = cypher_builder()
        return app.state.text_to_cypher

    def insight_writer() -> InsightWriter:
        if app.state.insight_writer is None:
            app.state.insight_writer = insight_builder()
        return app.state.insight_writer

    def traced(config: RunnableConfig) -> RunnableConfig:
        # The tracer goes in the run configuration rather than through tracing_context,
        # whose context variables do not follow a generator iterated from a thread pool.
        if client is not None:
            config["callbacks"] = [
                LangChainTracer(client=client, project_name=settings.langsmith_project)
            ]
        return config

    def thread(caller: Principal, conversation_id: UUID) -> RunnableConfig:
        thread_id = f"{caller.subject}:{conversation_id}"
        return traced({"configurable": {"thread_id": thread_id}})

    router = APIRouter(prefix="/agent")

    @router.post(
        "/conversations/{conversation_id}/messages",
        summary="Ask a question; the answer streams as server-sent events",
        response_class=StreamingResponse,
    )
    def ask(conversation_id: UUID, question: Question, caller: Caller) -> StreamingResponse:
        events = stream_answer(assistant, thread(caller, conversation_id), question.text)
        return StreamingResponse(events, media_type="text/event-stream", headers=STREAM_HEADERS)

    @router.get(
        "/conversations/{conversation_id}",
        response_model=list[Turn],
        summary="The answered questions of a conversation",
    )
    def conversation(conversation_id: UUID, caller: Caller) -> list[Turn]:
        saved = checkpointer.get_tuple(thread(caller, conversation_id))
        return turns(saved.checkpoint["channel_values"].get("messages", []) if saved else [])

    @router.delete(
        "/conversations/{conversation_id}", status_code=204, summary="Forget a conversation"
    )
    def forget_conversation(conversation_id: UUID, caller: Caller) -> Response:
        checkpointer.delete_thread(thread(caller, conversation_id)["configurable"]["thread_id"])
        return Response(status_code=204)

    @router.post(
        "/cypher",
        response_model=GeneratedQuery,
        summary="Write a read-only Cypher query that answers a question",
        description="The query is checked by the API, corrected when needed, and not run.",
    )
    def write_cypher(body: CypherQuestion, caller: Caller) -> GeneratedQuery:
        try:
            return text_to_cypher().generate(body.question, body.language, traced({}))
        except CypherNotWritten as error:
            attempts = [attempt.model_dump() for attempt in error.attempts]
            raise HTTPException(
                status_code=422, detail={"reason": "unwritten", "attempts": attempts}
            ) from error
        except Exception as error:  # the provider's own errors: quota, network, refusal
            logger.warning("Text-to-Cypher failed: %s: %s", type(error).__name__, error)
            raise HTTPException(status_code=503, detail={"reason": "unavailable"}) from error

    @router.post(
        "/insight",
        response_model=Insight,
        summary="Read the facts a view displays: an entity, a path, a hypothesis, the graph",
        description="The facts are sent by the caller; the model adds nothing to them.",
    )
    def insight(body: InsightRequest, caller: Caller) -> Insight:
        try:
            return insight_writer().write(body.facts, body.language, traced({}))
        except Exception as error:  # the provider's own errors: quota, network, refusal
            logger.warning("Insight failed: %s: %s", type(error).__name__, error)
            raise HTTPException(status_code=503, detail={"reason": "unavailable"}) from error

    @router.post(
        "/communities",
        response_model=CommunityNames,
        summary="Name the communities the Louvain method found",
        description="Named from their composition and their most central members, nothing else.",
    )
    def name_communities(body: CommunityRequest, caller: Caller) -> CommunityNames:
        try:
            return insight_writer().name_communities(body.facts, body.language, traced({}))
        except Exception as error:  # the provider's own errors: quota, network, refusal
            logger.warning("Naming communities failed: %s: %s", type(error).__name__, error)
            raise HTTPException(status_code=503, detail={"reason": "unavailable"}) from error

    app.include_router(router)

    @app.get("/health", tags=["health"])
    def health() -> dict[str, str]:
        return {"status": "ok"}

    return app


def stream_answer(
    assistant: Callable[[], Runnable], config: RunnableConfig, question: str
) -> Iterator[str]:
    """Run one turn of the conversation and translate it into server-sent events.

    Events: tool (a call starts), result (its subgraph), token (a piece of the answer),
    then done (the whole answer) or error (limit: no answer within the model calls,
    unavailable: the model, the API or the configuration failed). A turn that ends
    without an answer is removed, and so is one interrupted earlier (see drop_unanswered).
    """
    start, model_calls, answer, runnable = time.perf_counter(), 0, None, None
    try:
        runnable = assistant()
        drop_unanswered(runnable, config)
        chunks = runnable.stream(
            {"messages": [("user", question)]}, config, stream_mode=["messages", "updates"]
        )
        for mode, chunk in chunks:
            if mode == "messages":
                message, _ = chunk
                if isinstance(message, AIMessageChunk) and message.text:
                    yield event("token", text=message.text)
                continue
            for update in chunk.values():
                for message in (update or {}).get("messages", []):
                    if isinstance(message, AIMessage):
                        model_calls += 1
                        answer = None if message.tool_calls else message
                        for call in message.tool_calls:
                            yield event("tool", id=call["id"], name=call["name"], args=call["args"])
                    elif isinstance(message, ToolMessage):
                        yield event(
                            "result",
                            id=message.tool_call_id,
                            status=message.status,
                            graph=message.artifact,
                        )
    except ModelCallLimitExceededError:
        drop_unanswered(runnable, config)
        yield event("error", code="limit")
        return
    except Exception:  # the model, the API or the configuration: logged here, not shown
        logger.exception("The assistant failed")
        if runnable is not None:
            drop_unanswered(runnable, config)
        yield event("error", code="unavailable")
        return
    if answer is None:
        drop_unanswered(runnable, config)
        yield event("error", code="unavailable")
        return
    seconds = time.perf_counter() - start
    model = answer.response_metadata.get("model_name")
    logger.info("Answer from %s in %.1fs, after %d model calls", model, seconds, model_calls)
    yield event("done", answer=answer.text, model=model, model_calls=model_calls)


def drop_unanswered(assistant: Runnable, config: RunnableConfig) -> None:
    """Remove the messages after the last answer of a conversation.

    A turn that failed, or that stopped when the client went away, can leave tool calls
    without results, which the model rejects in the next turn.
    """
    thread: RunnableConfig = {"configurable": config["configurable"]}
    messages = assistant.get_state(thread).values.get("messages", [])
    answers = [i for i, m in enumerate(messages) if isinstance(m, AIMessage) and not m.tool_calls]
    unanswered = messages[answers[-1] + 1 :] if answers else messages
    if unanswered:
        # The state shows the steps that finished before the turn stopped, even those not
        # saved yet: saving them first, and dropping the pending ones, makes them removable.
        assistant.update_state(thread, None, as_node=END)
        removals = [RemoveMessage(id=message.id) for message in unanswered]
        assistant.update_state(thread, {"messages": removals})


def event(kind: str, /, **data: Any) -> str:
    return f"event: {kind}\ndata: {json.dumps(data)}\n\n"


def turns(messages: list[BaseMessage]) -> list[Turn]:
    """The answered questions of a conversation, each with the subgraph of its tool calls."""
    result: list[dict[str, Any]] = []
    for message in messages:
        if isinstance(message, HumanMessage):
            result.append({"question": message.text, "answer": None, "nodes": {}, "edges": {}})
        elif not result:
            continue
        elif isinstance(message, ToolMessage) and message.artifact:
            nodes, edges = result[-1]["nodes"], result[-1]["edges"]
            for node in message.artifact["nodes"]:
                # A neighbour page does not name its own entity: keep a name another call gave.
                key = f"{node['label']}:{node['id']}"
                if node["name"] is not None or key not in nodes:
                    nodes[key] = node
            for edge in message.artifact["edges"]:
                edges[(edge["source"], edge["type"], edge["target"])] = edge
        elif isinstance(message, AIMessage) and not message.tool_calls:
            result[-1]["answer"] = message.text
    return [
        Turn(
            question=turn["question"],
            answer=turn["answer"],
            graph=Subgraph(nodes=list(turn["nodes"].values()), edges=list(turn["edges"].values())),
        )
        for turn in result
        if turn["answer"] is not None
    ]
