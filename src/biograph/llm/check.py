"""One request to the configured model, traced when LangSmith is on: `biograph check-llm`."""

import asyncio
import time
from dataclasses import dataclass
from uuid import UUID, uuid4

from langchain_core.language_models import BaseChatModel
from langsmith import Client, NotFoundError, tracing_context
from langsmith.utils import LangSmithNotFoundError

from biograph.llm.prompts import load_prompt

EXPECTED_ANSWER = "ready"


@dataclass(frozen=True)
class CheckResult:
    answer: str
    finish_reason: str | None
    seconds: float
    input_tokens: int | None
    output_tokens: int | None
    run_id: UUID

    @property
    def passed(self) -> bool:
        return self.answer.strip().rstrip(".").lower() == EXPECTED_ANSWER


def check_model(model: BaseChatModel, client: Client | None, project: str) -> CheckResult:
    """Send the connection_check prompt, traced to the project when a client is given."""
    prompt = load_prompt("connection_check")
    run_id = uuid4()
    config = {"run_id": run_id, "run_name": prompt.name, "metadata": prompt.metadata}
    start = time.perf_counter()
    with tracing_context(enabled=client is not None, client=client, project_name=project):
        message = (prompt.template | model).invoke({}, config=config)
    usage = message.usage_metadata or {}
    metadata = message.response_metadata
    return CheckResult(
        answer=message.text,
        # Named finish_reason by Gemini and done_reason by Ollama.
        finish_reason=metadata.get("finish_reason") or metadata.get("done_reason"),
        seconds=time.perf_counter() - start,
        input_tokens=usage.get("input_tokens"),
        output_tokens=usage.get("output_tokens"),
        run_id=run_id,
    )


def find_trace(
    client: Client, project: str, run_id: UUID, attempts: int = 10, delay: float = 1.0
) -> str | None:
    """Address of the run in LangSmith once it is stored there, or None if it never is."""
    # Runs leave from a background thread: wait for it, then for the server to index them.
    client.flush()
    # The run queries of the LangSmith client are asynchronous: one event loop for all.
    return asyncio.run(_poll_trace(client, project, str(run_id), attempts, delay))


async def _poll_trace(
    client: Client, project: str, run_id: str, attempts: int, delay: float
) -> str | None:
    for _ in range(attempts):
        try:
            project_id = str((await client.aread_project(project_name=project)).id)
            await client.runs.retrieve(run_id, project_id=project_id, selects=["ID"])
        # The project is created with its first run, and a run is found once indexed.
        except (LangSmithNotFoundError, NotFoundError):
            await asyncio.sleep(delay)
            continue
        # A root run is its own trace.
        response = await client.runs.get_url(run_id, project_id=project_id, trace_id=run_id)
        return response.url
    return None
