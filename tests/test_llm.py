"""Language model foundation, offline: a fake chat model, local prompt files, no API key."""

from types import SimpleNamespace
from uuid import uuid4

import httpx
import pytest
from langchain_core.language_models.fake_chat_models import GenericFakeChatModel
from langchain_core.messages import AIMessage
from langchain_core.tracers.context import collect_runs
from langchain_google_genai import ChatGoogleGenerativeAI
from langchain_ollama import ChatOllama
from langsmith import NotFoundError
from langsmith.utils import LangSmithNotFoundError

from biograph.config import Settings
from biograph.llm.check import check_model, find_trace
from biograph.llm.models import ModelNotConfigured, create_chat_model
from biograph.llm.prompts import PROMPT_DIR, PromptError, load_prompt
from biograph.llm.tracing import create_client

PROMPT_FILES = sorted(path.name for path in PROMPT_DIR.iterdir() if path.name.endswith(".toml"))


@pytest.fixture(autouse=True)
def no_keys_in_environment(monkeypatch):
    for name in ("GEMINI_API_KEY", "LANGSMITH_API_KEY", "LLM_PROVIDER", "LLM_MODEL"):
        monkeypatch.delenv(name, raising=False)


def settings(**values) -> Settings:
    # The real .env holds real keys: these tests never read it.
    return Settings(_env_file=None, neo4j_password="unused", **values)


def fake_model(answer: str) -> GenericFakeChatModel:
    usage = {"input_tokens": 40, "output_tokens": 2, "total_tokens": 42}
    return GenericFakeChatModel(messages=iter([AIMessage(answer, usage_metadata=usage)]))


@pytest.mark.parametrize("file_name", PROMPT_FILES)
def test_every_packaged_prompt_loads(file_name):
    prompt = load_prompt(file_name.removesuffix(".toml"))
    assert prompt.version >= 1
    assert prompt.description


def test_prompt_renders_its_variables_and_carries_its_version(tmp_path):
    (tmp_path / "explain.toml").write_text(
        'version = 3\ndescription = "Explains an entity."\n'
        'system = "Answer in {style}."\nhuman = "Explain {entity} as {{name: value}} pairs."\n',
        encoding="utf-8",
    )
    prompt = load_prompt("explain", tmp_path)
    system, human = prompt.template.format_messages(style="plain words", entity="BRCA1")
    assert system.content == "Answer in plain words."
    assert human.content == "Explain BRCA1 as {name: value} pairs."
    assert prompt.metadata == {"prompt": "explain", "prompt_version": 3}


def test_agent_prompt_needs_no_human_message(tmp_path):
    # An agent's human messages are the user's questions.
    (tmp_path / "agent.toml").write_text(
        'version = 1\ndescription = "An agent."\nsystem = "Graph schema: {schema}"\n',
        encoding="utf-8",
    )
    prompt = load_prompt("agent", tmp_path)
    assert len(prompt.template.messages) == 1
    assert prompt.system_text(schema="(:Compound)-[:TREATS]->(:Disease)") == (
        "Graph schema: (:Compound)-[:TREATS]->(:Disease)"
    )


def test_unknown_prompt_is_reported(tmp_path):
    with pytest.raises(PromptError, match="'missing'"):
        load_prompt("missing", tmp_path)


@pytest.mark.parametrize(
    ("content", "message"),
    [
        ('description = "d"\nsystem = "s"\nhuman = "h"\n', "lacks version"),
        ('version = 0\ndescription = "d"\nsystem = "s"\nhuman = "h"\n', "positive whole number"),
        ("version = \n", "not valid TOML"),
    ],
)
def test_malformed_prompt_is_reported(tmp_path, content, message):
    (tmp_path / "broken.toml").write_text(content, encoding="utf-8")
    with pytest.raises(PromptError, match=message):
        load_prompt("broken", tmp_path)


def test_gemini_model_follows_the_settings():
    model = create_chat_model(settings(gemini_api_key="test-key", llm_max_tokens=512))
    assert isinstance(model, ChatGoogleGenerativeAI)
    assert (model.model, model.max_output_tokens) == ("gemini-3.5-flash-lite", 512)
    # Recent Gemini models use a fixed sampling: no temperature is sent.
    assert model.temperature is None


def test_another_model_of_the_provider_can_be_named():
    model = create_chat_model(settings(gemini_api_key="test-key"), "gemini-3.1-flash-lite")
    assert model.model == "gemini-3.1-flash-lite"


def test_gemini_needs_a_key():
    with pytest.raises(ModelNotConfigured, match="GEMINI_API_KEY"):
        create_chat_model(settings())


def test_ollama_model_needs_no_key():
    model = create_chat_model(
        settings(llm_provider="ollama", llm_model="qwen3:8b", ollama_base_url="http://ollama.test")
    )
    assert isinstance(model, ChatOllama)
    assert (model.model, model.base_url) == ("qwen3:8b", "http://ollama.test")


def test_tracing_is_on_only_with_a_key(tmp_path):
    env_file = tmp_path / ".env"
    env_file.write_text("NEO4J_PASSWORD=unused\nLANGSMITH_API_KEY=\n", encoding="utf-8")
    # An empty value in .env counts as unset.
    assert create_client(Settings(_env_file=env_file)) is None
    client = create_client(settings(langsmith_api_key="test-key"))
    assert client.api_url == "https://api.smith.langchain.com"


@pytest.mark.parametrize(
    ("answer", "passed"), [("ready", True), ("Ready.", True), ("Hello", False)]
)
def test_check_sends_the_versioned_prompt(answer, passed):
    with collect_runs() as runs:
        result = check_model(fake_model(answer), client=None, project="unused")
    assert result.passed is passed
    assert (result.input_tokens, result.output_tokens) == (40, 2)
    run = runs.traced_runs[0]
    assert (run.id, run.name) == (result.run_id, "connection_check")
    assert run.metadata == {"prompt": "connection_check", "prompt_version": 1}


class FakeLangSmith:
    """A project created by its first run, and a run found after the server indexes it."""

    def __init__(self, project_misses: int, run_misses: int):
        self.project_misses, self.run_misses = project_misses, run_misses
        self.flushed = False
        self.runs = self  # stands for client.runs.retrieve and client.runs.get_url

    def flush(self):
        self.flushed = True

    async def aread_project(self, project_name):
        if self.project_misses:
            self.project_misses -= 1
            raise LangSmithNotFoundError(f"No project named {project_name}")
        return SimpleNamespace(id="project-1")

    async def retrieve(self, run_id, project_id, selects):
        if self.run_misses:
            self.run_misses -= 1
            response = httpx.Response(404, request=httpx.Request("GET", "https://smith.test"))
            raise NotFoundError("Run not found", response=response, body=None)
        return SimpleNamespace(id=run_id)

    async def get_url(self, run_id, project_id, trace_id):
        return SimpleNamespace(url=f"https://smith.test/{project_id}/{trace_id}/{run_id}")


@pytest.mark.parametrize(("project_misses", "run_misses", "found"), [(1, 1, True), (0, 3, False)])
def test_find_trace_waits_a_bounded_time_for_the_run(project_misses, run_misses, found):
    client, run_id = FakeLangSmith(project_misses, run_misses), uuid4()
    url = find_trace(client, "biograph-studio", run_id, attempts=3, delay=0)
    assert client.flushed
    assert url == (f"https://smith.test/project-1/{run_id}/{run_id}" if found else None)
