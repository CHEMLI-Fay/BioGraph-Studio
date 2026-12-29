"""Graph assistant, offline: Keycloak and the API are simulated, the model is scripted."""

import json
from urllib.parse import parse_qs

import httpx2
import pytest
from fastapi.testclient import TestClient
from langchain.agents.middleware.model_call_limit import ModelCallLimitExceededError
from langchain_core.language_models.fake_chat_models import GenericFakeChatModel
from langchain_core.messages import AIMessage, AIMessageChunk, ToolMessage
from langchain_core.messages.tool import tool_call_chunk
from langchain_core.outputs import ChatGenerationChunk
from langchain_core.tracers.context import collect_runs
from langgraph.checkpoint.memory import InMemorySaver
from pydantic import Field

from biograph.agent.assistant import create_assistant
from biograph.agent.evaluation import Case, check_answer, load_cases, run_case, summarise
from biograph.agent.graph_api import (
    GraphApi,
    GraphApiError,
    ServiceAccountAuth,
    ServiceAccountError,
)
from biograph.agent.service import create_app, open_conversations, stream_answer
from biograph.agent.tools import create_tools, relationship, split_reference
from biograph.config import Settings

TOKEN_URL = "http://keycloak.test/realms/biograph/protocol/openid-connect/token"
METFORMIN = {"label": "Compound", "id": "DB00331", "name": "Metformin"}
DIABETES = {"label": "Disease", "id": "DOID:9352", "name": "type 2 diabetes mellitus"}
NEIGHBORS = "/api/entities/Compound/DB00331/neighbors"
TREATS = {
    "source": "Compound:DB00331",
    "target": "Disease:DOID:9352",
    "type": "TREATS",
    "directed": True,
}
# A neighbour page does not name its own entity.
NEIGHBORS_SUBGRAPH = {
    "nodes": [{"label": "Compound", "id": "DB00331", "name": None}, DIABETES],
    "edges": [TREATS],
}
ROUTES = {
    "/api/schema": {
        "labels": [{"label": "Compound", "count": 1552}, {"label": "Disease", "count": 137}],
        "metaedges": [{"source": "Compound", "type": "TREATS", "target": "Disease", "count": 755}],
    },
    "/api/search": [METFORMIN | {"score": 1.0}],
    "/api/entities/Compound/DB00331": METFORMIN
    | {
        "labels": ["Compound"],
        "properties": {
            "id": "DB00331",
            "name": "Metformin",
            "license": "CC BY-NC 4.0",
            "sources": ["DrugBank"],
            "pagerank": 3.70612,
        },
        "degree": 229,
        "relationships": [
            {"type": "TREATS", "direction": "out", "neighbor_label": "Disease", "count": 3}
        ],
    },
    "/api/entities/Disease/DOID:9352": DIABETES
    | {"labels": ["Disease"], "properties": {}, "degree": 0, "relationships": []},
    NEIGHBORS: {
        "total": 3,
        "limit": 25,
        "offset": 0,
        "items": [
            {
                "relationship_type": "TREATS",
                "direction": "out",
                "relationship_properties": {"license": "CC0 1.0", "unbiased": False},
                "entity": DIABETES,
            }
        ],
    },
    "/api/paths": [
        {
            "length": 1,
            "nodes": [METFORMIN, DIABETES],
            "relationships": [{"type": "TREATS", "direction": "out"}],
        }
    ],
    "/api/rankings": [{"label": "Gene", "id": "7316", "name": "UBC", "score": 83.0314}],
}


class FakeServer:
    """Keycloak's token endpoint and the API's read endpoints, recording each request."""

    def __init__(self, token_lifetime: int = 300, rejected_tokens: tuple[str, ...] = ()):
        self.token_lifetime = token_lifetime
        self.rejected_tokens = rejected_tokens
        self.requests: list[httpx2.Request] = []
        self.tokens = 0

    def __call__(self, request: httpx2.Request) -> httpx2.Response:
        self.requests.append(request)
        if str(request.url) == TOKEN_URL:
            self.tokens += 1
            token = {"access_token": f"token-{self.tokens}", "expires_in": self.token_lifetime}
            return httpx2.Response(200, json=token)
        if request.headers["Authorization"].removeprefix("Bearer ") in self.rejected_tokens:
            return httpx2.Response(401, json={"detail": "Not authenticated"})
        if request.url.path not in ROUTES:
            return httpx2.Response(404, json={"detail": f"Nothing at {request.url.path}"})
        return httpx2.Response(200, json=ROUTES[request.url.path])

    def api(self) -> GraphApi:
        return GraphApi(
            "http://api.test",
            ServiceAccountAuth(TOKEN_URL, "biograph-agent", "test-secret"),
            httpx2.MockTransport(self),
        )

    @property
    def api_requests(self) -> list[httpx2.Request]:
        return [request for request in self.requests if str(request.url) != TOKEN_URL]


def api_answering(status: int, **response) -> GraphApi:
    """An API that answers every request with the same response, after a valid token."""

    def answer(request: httpx2.Request) -> httpx2.Response:
        if str(request.url) == TOKEN_URL:
            return httpx2.Response(200, json={"access_token": "token", "expires_in": 300})
        return httpx2.Response(status, **response)

    return GraphApi(
        "http://api.test",
        ServiceAccountAuth(TOKEN_URL, "biograph-agent", "test-secret"),
        httpx2.MockTransport(answer),
    )


class ScriptedModel(GenericFakeChatModel):
    """Replays scripted messages, accepts any tools, and records the messages it receives."""

    received: list = Field(default_factory=list)

    def bind_tools(self, tools, **kwargs):
        return self

    def _generate(self, messages, *args, **kwargs):
        self.received.append(messages)
        return super()._generate(messages, *args, **kwargs)

    def _stream(self, messages, stop=None, run_manager=None, **kwargs):
        # As a provider streams: the text word by word, the tool calls with the last chunk.
        message = self._generate(messages, stop, **kwargs).generations[0].message
        calls = [
            tool_call_chunk(
                name=call["name"], args=json.dumps(call["args"]), id=call["id"], index=i
            )
            for i, call in enumerate(message.tool_calls)
        ]
        words = message.text.split(" ")
        for i, word in enumerate(words):
            last = i == len(words) - 1
            text = word if last else f"{word} "
            chunk = ChatGenerationChunk(
                message=AIMessageChunk(content=text, tool_call_chunks=calls if last else [])
            )
            if run_manager:
                run_manager.on_llm_new_token(text, chunk=chunk)
            yield chunk


class FailingModel(ScriptedModel):
    """Fails on every call, or only on the calls numbered in fail_on, from 1."""

    fail_on: frozenset[int] | None = None
    calls: int = 0

    def _generate(self, messages, *args, **kwargs):
        self.calls += 1
        if self.fail_on is None or self.calls in self.fail_on:
            raise RuntimeError("503 The model is overloaded")
        return super()._generate(messages, *args, **kwargs)


def scripted(*messages: AIMessage) -> ScriptedModel:
    return ScriptedModel(messages=iter(messages))


def call(name: str, **args) -> AIMessage:
    return AIMessage("", tool_calls=[{"name": name, "args": args, "id": f"call-{name}"}])


def question(text: str) -> dict:
    return {"messages": [("user", text)]}


def run_tool(api: GraphApi, name: str, **args) -> ToolMessage:
    tools = {tool.name: tool for tool in create_tools(api)}
    return tools[name].invoke({"type": "tool_call", "id": "call-1", "name": name, "args": args})


def test_token_url_defaults_to_the_issuer_endpoint(monkeypatch):
    for name in ("AUTH_ISSUER", "AUTH_TOKEN_URL"):
        monkeypatch.delenv(name, raising=False)
    settings = Settings(_env_file=None, neo4j_password="unused")
    assert settings.token_url == (
        "http://localhost:8080/realms/biograph/protocol/openid-connect/token"
    )


def test_service_account_needs_its_secret(monkeypatch):
    monkeypatch.delenv("BIOGRAPH_AGENT_CLIENT_SECRET", raising=False)
    with pytest.raises(ServiceAccountError, match="BIOGRAPH_AGENT_CLIENT_SECRET"):
        GraphApi.from_settings(Settings(_env_file=None, neo4j_password="unused"))


def test_token_is_fetched_once_and_sent_with_every_request():
    server = FakeServer()
    with server.api() as api:
        api.schema()
        api.search("metformin", None, 10)
    assert parse_qs(server.requests[0].content.decode()) == {
        "grant_type": ["client_credentials"],
        "client_id": ["biograph-agent"],
        "client_secret": ["test-secret"],
    }
    assert server.tokens == 1
    assert [r.headers["Authorization"] for r in server.api_requests] == ["Bearer token-1"] * 2


def test_token_is_renewed_before_it_expires():
    # A token that lives less than the renewal margin is renewed for every request.
    server = FakeServer(token_lifetime=20)
    with server.api() as api:
        api.schema()
        api.schema()
    assert [r.headers["Authorization"] for r in server.api_requests] == [
        "Bearer token-1",
        "Bearer token-2",
    ]


def test_rejected_token_is_replaced_once():
    server = FakeServer(rejected_tokens=("token-1",))
    with server.api() as api:
        assert api.schema() == ROUTES["/api/schema"]
    assert server.tokens == 2


def test_token_refused_twice_stops_the_assistant():
    server = FakeServer(rejected_tokens=("token-1", "token-2"))
    with server.api() as api, pytest.raises(ServiceAccountError, match="HTTP 401"):
        api.schema()


def test_refused_credentials_are_reported():
    keycloak = httpx2.MockTransport(lambda request: httpx2.Response(401, json={"error": "denied"}))
    api = GraphApi(
        "http://api.test", ServiceAccountAuth(TOKEN_URL, "biograph-agent", "wrong"), keycloak
    )
    with api, pytest.raises(ServiceAccountError, match="BIOGRAPH_AGENT_CLIENT_SECRET"):
        api.schema()


def test_ids_are_encoded_into_the_path():
    server = FakeServer()
    with server.api() as api:
        assert api.entity("Disease", "DOID:9352")["name"] == "type 2 diabetes mellitus"
    assert server.api_requests[0].url.raw_path == b"/api/entities/Disease/DOID%3A9352"


@pytest.mark.parametrize(
    ("status", "response", "reason"),
    [
        (404, {"json": {"detail": "No Compound with id 'X'"}}, "No Compound with id 'X'"),
        (
            422,
            {"json": {"detail": [{"loc": ["query", "q"], "msg": "Too short", "type": "x"}]}},
            "q: Too short",
        ),
        (504, {"json": {"detail": "The query took too long"}}, "The query took too long"),
        (502, {"text": "Bad gateway"}, "HTTP 502"),
    ],
)
def test_api_errors_carry_the_reason(status, response, reason):
    with api_answering(status, **response) as api, pytest.raises(GraphApiError) as error:
        api.search("metformin", None, 10)
    assert str(error.value) == reason


@pytest.mark.parametrize(
    ("reference", "parts"),
    [
        ("Disease:DOID:9352", ("Disease", "DOID:9352")),
        ("[[Compound:DB00331]]", ("Compound", "DB00331")),
    ],
)
def test_references_are_split_at_the_first_colon(reference, parts):
    assert split_reference(reference) == parts


@pytest.mark.parametrize(
    ("rel_type", "direction", "source", "directed"),
    [
        ("TREATS", "out", "Compound:DB00331", True),
        ("TREATS", "in", "Disease:DOID:9352", True),
        ("RESEMBLES", "both", "Compound:DB00331", False),
    ],
)
def test_relationships_keep_their_direction(rel_type, direction, source, directed):
    edge = relationship(METFORMIN, rel_type, direction, DIABETES)
    assert (edge["source"], edge["directed"]) == (source, directed)


def test_tools_cite_entities_and_return_their_subgraph():
    server = FakeServer()
    with server.api() as api:
        search = run_tool(api, "search_entities", query="metformin")
        entity = run_tool(api, "get_entity", entity="Compound:DB00331")
        neighbors = run_tool(
            api,
            "get_neighbors",
            entity="Compound:DB00331",
            relationship_type="TREATS",
            direction="out",
        )
        paths = run_tool(api, "find_paths", source="Compound:DB00331", target="Disease:DOID:9352")
        ranking = run_tool(api, "rank_entities", label="Gene", limit=1)

    assert search.content == "Metformin [[Compound:DB00331]]"
    # Identifiers, licences and analysis ids are left out.
    assert entity.content.splitlines() == [
        "Metformin [[Compound:DB00331]]",
        "Labels: Compound",
        "Properties: pagerank 3.71; sources DrugBank",
        "Relationships, 229 in total:",
        "-[TREATS]-> Disease: 3",
    ]
    assert entity.artifact == {"nodes": [METFORMIN], "edges": []}
    assert neighbors.content == (
        "[[Compound:DB00331]] has 3 matching neighbours; the first 1:\n"
        "-[TREATS]-> type 2 diabetes mellitus [[Disease:DOID:9352]]"
    )
    assert neighbors.artifact == NEIGHBORS_SUBGRAPH
    assert dict(server.api_requests[2].url.params) == {
        "direction": "out",
        "rel_type": "TREATS",
        "limit": "25",
    }
    assert paths.content.splitlines()[1] == (
        "Metformin [[Compound:DB00331]] -[TREATS]-> type 2 diabetes mellitus [[Disease:DOID:9352]]"
    )
    assert paths.artifact == {"nodes": [METFORMIN, DIABETES], "edges": [TREATS]}
    assert ranking.content == "UBC [[Gene:7316]] PageRank 83"
    assert ranking.artifact == {
        "nodes": [{"label": "Gene", "id": "7316", "name": "UBC"}],
        "edges": [],
    }


def test_assistant_answers_from_the_tool_results():
    model = scripted(
        call("search_entities", query="metformin"),
        call("get_neighbors", entity="Compound:DB00331", relationship_type="TREATS"),
        AIMessage("Metformin [[Compound:DB00331]] treats type 2 diabetes mellitus."),
    )
    with FakeServer().api() as api, collect_runs() as runs:
        result = create_assistant(api, model).invoke(question("What does metformin treat?"))

    messages = result["messages"]
    assert [message.type for message in messages] == ["human", "ai", "tool", "ai", "tool", "ai"]
    assert messages[2].content == "Metformin [[Compound:DB00331]]"
    assert messages[4].artifact == NEIGHBORS_SUBGRAPH
    assert messages[-1].text.startswith("Metformin [[Compound:DB00331]]")
    # The system prompt carries the schema the API returned.
    system = model.received[0][0]
    assert system.type == "system"
    assert "(:Compound)-[:TREATS]->(:Disease) 755" in system.text
    # Every step of the run is traced with the prompt version, the agent run included.
    assert {run.name for run in runs.traced_runs} == {
        "graph_assistant",
        "ScriptedModel",
        "search_entities",
        "get_neighbors",
    }
    for run in runs.traced_runs:
        assert (run.metadata["prompt"], run.metadata["prompt_version"]) == ("graph_assistant", 3)


@pytest.mark.parametrize(
    ("entity", "reason"),
    [
        ("Compound:DB99999", "Nothing at /api/entities/Compound/DB99999"),
        ("DB00331", "Write an entity as Label:id"),
    ],
)
def test_failed_call_goes_back_to_the_model(entity, reason):
    model = scripted(call("get_entity", entity=entity), AIMessage("The graph has no such entity."))
    with FakeServer().api() as api:
        result = create_assistant(api, model).invoke(question("Tell me about DB99999"))
    error = result["messages"][2]
    assert error.status == "error"
    assert error.content.startswith(f"This call failed: {reason}")
    assert result["messages"][-1].text == "The graph has no such entity."


def test_model_calls_are_bounded():
    model = scripted(*[call("search_entities", query="metformin")] * 5)
    with FakeServer().api() as api, pytest.raises(ModelCallLimitExceededError):
        create_assistant(api, model, max_model_calls=2).invoke(question("Loop"))


def test_fallback_model_answers_when_the_first_one_fails():
    model, fallback = FailingModel(messages=iter([])), scripted(AIMessage("From the fallback."))
    with FakeServer().api() as api:
        result = create_assistant(api, model, fallback).invoke(question("Anything"))
    assert result["messages"][-1].text == "From the fallback."


# The evaluation of the assistant: one case, what it checks and what a failure reports.

TREATMENT_CASE = Case(
    question="What does metformin treat?",
    tools=("search_entities", "get_neighbors"),
    contains=("type 2 diabetes",),
    cites=("Compound:DB00331",),
)


def answering(answer: str) -> ScriptedModel:
    return scripted(
        call("search_entities", query="metformin"),
        call("get_neighbors", entity="Compound:DB00331", relationship_type="TREATS"),
        AIMessage(answer),
    )


def test_a_case_passes_when_the_answer_keeps_every_property():
    model = answering("Metformin [[Compound:DB00331]] treats type 2 diabetes mellitus.")
    with FakeServer().api() as api:
        outcome = run_case(create_assistant(api, model), TREATMENT_CASE)
    assert (outcome.passed, outcome.problem) == (True, None)
    assert outcome.tools == ("search_entities", "get_neighbors")
    assert outcome.model_calls == 3
    assert summarise([outcome])["passed"] == 1


@pytest.mark.parametrize(
    ("answer", "problem"),
    [
        # The interface turns a citation into a chip: an answer without them reads the same.
        ("Metformin treats type 2 diabetes mellitus.", "never cited Compound:DB00331"),
        ("Metformin [[Compound:DB00331]] treats diabetes.", "missing type 2 diabetes"),
        ("", "no answer"),
    ],
)
def test_a_case_fails_on_what_the_answer_dropped(answer, problem):
    with FakeServer().api() as api:
        outcome = run_case(create_assistant(api, answering(answer)), TREATMENT_CASE)
    assert outcome.problem == problem


def test_a_tool_the_question_needs_is_checked_whatever_the_answer_says():
    assert check_answer(TREATMENT_CASE, "Anything", ["search_entities"]) == (
        "never called get_neighbors"
    )


def test_a_failed_run_is_a_failed_case_and_not_a_stopped_evaluation():
    """A provider error has to be measured, not raised: the next case still runs."""
    with FakeServer().api() as api:
        outcome = run_case(create_assistant(api, FailingModel(messages=iter([]))), TREATMENT_CASE)
    assert outcome.problem == "RuntimeError: 503 The model is overloaded"
    assert outcome.answer == ""


def test_cases_are_read_from_their_file_with_only_a_question_required(tmp_path):
    path = tmp_path / "cases.toml"
    path.write_text('[[case]]\nquestion = "Anything?"\n', encoding="utf-8")
    assert load_cases(path) == [Case(question="Anything?")]


# The assistant service: answers streamed as server-sent events, one thread per person.

CONVERSATION = "/agent/conversations/5b0e6a4e-3f0c-4f8e-9a51-7f4c2d8e1a10"


def service(
    verifier, model, max_model_calls: int = 6, builder=None, conversations=None
) -> TestClient:
    def build(checkpointer):
        return create_assistant(FakeServer().api(), model, None, max_model_calls, checkpointer)

    settings = Settings(
        _env_file=None, langsmith_api_key=None, agent_conversations_path=conversations
    )
    return TestClient(create_app(settings, verifier, builder or build))


def events(response) -> list[tuple[str, dict]]:
    """The events of a server-sent event stream, as names and decoded data."""
    parsed = []
    for block in response.text.strip().split("\n\n"):
        name, data = block.split("\n")
        parsed.append((name.removeprefix("event: "), json.loads(data.removeprefix("data: "))))
    return parsed


def ask(client: TestClient, headers: dict, text: str) -> list[tuple[str, dict]]:
    response = client.post(f"{CONVERSATION}/messages", json={"text": text}, headers=headers)
    assert response.status_code == 200
    assert response.headers["content-type"].startswith("text/event-stream")
    return events(response)


def test_service_streams_tool_calls_results_and_the_answer(verifier, auth_headers):
    answer = "Metformin [[Compound:DB00331]] is a drug."
    model = scripted(call("search_entities", query="metformin"), AIMessage(answer))
    with service(verifier, model) as client:
        stream = ask(client, auth_headers, "What is metformin?")
        history = client.get(CONVERSATION, headers=auth_headers).json()

    assert [name for name, _ in stream] == ["tool", "result"] + ["token"] * 5 + ["done"]
    assert stream[0][1] == {
        "id": "call-search_entities",
        "name": "search_entities",
        "args": {"query": "metformin"},
    }
    assert stream[1][1] == {
        "id": "call-search_entities",
        "status": "success",
        "graph": {"nodes": [METFORMIN], "edges": []},
    }
    assert "".join(data["text"] for name, data in stream if name == "token") == answer
    assert stream[-1][1]["answer"] == answer
    assert stream[-1][1]["model_calls"] == 2
    assert history == [
        {
            "question": "What is metformin?",
            "answer": answer,
            "graph": {"nodes": [METFORMIN], "edges": []},
        }
    ]


def test_conversation_continues_and_stays_private(verifier, make_token):
    alice = {"Authorization": f"Bearer {make_token(sub='alice')}"}
    bob = {"Authorization": f"Bearer {make_token(sub='bob')}"}
    model = scripted(AIMessage("First answer."), AIMessage("Second answer."))
    with service(verifier, model) as client:
        ask(client, alice, "First question?")
        ask(client, alice, "Second question?")
        history = client.get(CONVERSATION, headers=alice).json()
        # The same conversation id is another conversation for another person.
        assert client.get(CONVERSATION, headers=bob).json() == []

    assert [(turn["question"], turn["answer"]) for turn in history] == [
        ("First question?", "First answer."),
        ("Second question?", "Second answer."),
    ]
    # The model answered the second question knowing the first exchange.
    assert [message.text for message in model.received[1][1:]] == [
        "First question?",
        "First answer.",
        "Second question?",
    ]


def test_forgotten_conversation_is_gone(verifier, auth_headers):
    with service(verifier, scripted(AIMessage("An answer."))) as client:
        ask(client, auth_headers, "A question?")
        assert client.delete(CONVERSATION, headers=auth_headers).status_code == 204
        assert client.get(CONVERSATION, headers=auth_headers).json() == []


def test_service_requires_the_viewer_role(verifier, make_token):
    with service(verifier, scripted()) as client:
        url = f"{CONVERSATION}/messages"
        assert client.post(url, json={"text": "Hello?"}).status_code == 401
        no_role = {"Authorization": f"Bearer {make_token(roles=())}"}
        assert client.post(url, json={"text": "Hello?"}, headers=no_role).status_code == 403
        assert client.get("/health").json() == {"status": "ok"}


@pytest.mark.parametrize(
    ("body", "path"),
    [
        ({"text": ""}, f"{CONVERSATION}/messages"),
        ({"text": "Hello?"}, "/agent/conversations/1/messages"),
    ],
)
def test_question_and_conversation_id_are_validated(verifier, auth_headers, body, path):
    with service(verifier, scripted()) as client:
        assert client.post(path, json=body, headers=auth_headers).status_code == 422


def test_turn_beyond_the_model_calls_ends_with_limit(verifier, auth_headers):
    model = scripted(*[call("search_entities", query="metformin")] * 3)
    with service(verifier, model, max_model_calls=1) as client:
        stream = ask(client, auth_headers, "Loop")
        history = client.get(CONVERSATION, headers=auth_headers).json()
    assert [name for name, _ in stream] == ["tool", "result", "error"]
    assert stream[-1][1] == {"code": "limit"}
    # The unanswered turn is not kept: its tool results would mislead the next one.
    assert history == []


def test_failed_turn_is_undone_and_the_conversation_goes_on(verifier, auth_headers):
    script = [
        AIMessage("First answer."),
        call("search_entities", query="metformin"),
        AIMessage("Third answer."),
    ]
    # The third model call fails, after the tool call of the second question.
    model = FailingModel(messages=iter(script), fail_on=frozenset({3}))
    with service(verifier, model) as client:
        ask(client, auth_headers, "First?")
        failed = ask(client, auth_headers, "Second?")
        ask(client, auth_headers, "Third?")
        history = client.get(CONVERSATION, headers=auth_headers).json()

    assert [name for name, _ in failed] == ["tool", "result", "error"]
    assert failed[-1][1] == {"code": "unavailable"}
    assert [turn["question"] for turn in history] == ["First?", "Third?"]
    # Nothing of the failed turn is left, not even its tool call and result.
    assert [message.text for message in model.received[-1][1:]] == [
        "First?",
        "First answer.",
        "Third?",
    ]


def test_interrupted_turn_is_dropped_before_the_next_question():
    model = scripted(call("search_entities", query="metformin"), AIMessage("Fresh answer."))
    assistant = create_assistant(FakeServer().api(), model, None, 6, InMemorySaver())
    config = {"configurable": {"thread_id": "alice:conversation"}}

    interrupted = stream_answer(lambda: assistant, config, "First?")
    assert next(interrupted).startswith("event: tool")
    # The client goes away while the tool call is pending.
    interrupted.close()
    answered = list(stream_answer(lambda: assistant, config, "Second?"))

    assert answered[-1].startswith("event: done")
    assert [message.text for message in model.received[-1][1:]] == ["Second?"]


def test_assistant_that_cannot_be_built_is_reported_in_the_stream(verifier, auth_headers):
    def builder(checkpointer):
        raise ServiceAccountError("Set BIOGRAPH_AGENT_CLIENT_SECRET in .env")

    with service(verifier, None, builder=builder) as client:
        assert ask(client, auth_headers, "Anything?") == [("error", {"code": "unavailable"})]


def test_conversations_live_in_memory_unless_a_file_is_configured():
    assert isinstance(open_conversations(Settings(_env_file=None)), InMemorySaver)


def test_conversations_outlive_a_restart_when_a_file_holds_them(verifier, auth_headers, tmp_path):
    answer = "Metformin [[Compound:DB00331]] is a drug."
    # Under a directory that does not exist yet: the service creates it, as the volume is empty.
    path = tmp_path / "state" / "conversations.sqlite"
    model = scripted(call("search_entities", query="metformin"), AIMessage(answer))

    with service(verifier, model, conversations=path) as client:
        ask(client, auth_headers, "What is metformin?")

    # A second service over the same file is the restart the container does.
    with service(verifier, scripted(AIMessage("not asked")), conversations=path) as restarted:
        history = restarted.get(CONVERSATION, headers=auth_headers).json()

    assert [turn["question"] for turn in history] == ["What is metformin?"]
    assert history[0]["answer"] == answer
    assert history[0]["graph"]["nodes"] == [METFORMIN]
