"""Non-regression evaluation of the graph assistant, over reference questions.

A question is answered by a model that chooses its own tools, so the same question can be
answered well in several ways. What is checked here is therefore not an exact answer but
the properties an answer has to keep for the application to work:

- the tools a question cannot be answered without were called, which is where a prompt or
  a tool description that stopped being clear shows up;
- the facts the graph holds are in the answer, written as the graph writes them;
- every entity named is cited as `[[Label:id]]`, the form the interface turns into a chip.
  An answer that drops the citations reads the same and breaks the interface.

Each case is one traced run. When LangSmith is on, its verdict is attached to that run as
feedback, so a failure can be read beside the tool calls that produced it rather than only
in the terminal. A case that raises counts as a failure and the next one still runs: an
evaluation that stops at the first provider error measures nothing.
"""

import logging
import statistics
import time
import tomllib
from collections.abc import Sequence
from dataclasses import dataclass
from pathlib import Path
from typing import Any
from uuid import UUID, uuid4

from langchain.agents.middleware.model_call_limit import ModelCallLimitExceededError
from langchain_core.messages import AIMessage
from langchain_core.runnables import Runnable
from langsmith import Client

logger = logging.getLogger(__name__)

FEEDBACK_KEY = "answer_correct"
TAG = "eval-agent"


@dataclass(frozen=True)
class Case:
    """A reference question and what any good answer to it has to show."""

    question: str
    #: Tools the question cannot be answered without.
    tools: tuple[str, ...] = ()
    #: Text the answer has to hold, compared without case: names, figures.
    contains: tuple[str, ...] = ()
    #: Entities the answer has to cite as `[[Label:id]]`.
    cites: tuple[str, ...] = ()


@dataclass(frozen=True)
class Outcome:
    """What one case produced, and what is wrong with it."""

    case: Case
    answer: str
    tools: tuple[str, ...]
    model_calls: int
    seconds: float
    run_id: UUID
    problem: str | None

    @property
    def passed(self) -> bool:
        return self.problem is None


def load_cases(path: Path) -> list[Case]:
    with path.open("rb") as file:
        cases = tomllib.load(file)["case"]
    return [
        Case(
            question=case["question"],
            tools=tuple(case.get("tools", ())),
            contains=tuple(case.get("contains", ())),
            cites=tuple(case.get("cites", ())),
        )
        for case in cases
    ]


def check_answer(case: Case, answer: str, tools: Sequence[str]) -> str | None:
    """What an answer gets wrong about its case, or None when it keeps every property."""
    if not answer.strip():
        return "no answer"
    if missing := [name for name in case.tools if name not in tools]:
        return f"never called {', '.join(missing)}"
    lowered = answer.lower()
    if missing := [text for text in case.contains if text.lower() not in lowered]:
        return f"missing {', '.join(missing)}"
    if missing := [entity for entity in case.cites if f"[[{entity}]]" not in answer]:
        return f"never cited {', '.join(missing)}"
    return None


def run_case(assistant: Runnable, case: Case, max_model_calls: int = 6) -> Outcome:
    """Answer one question, collecting the tool calls and the answer on the way."""
    run_id = uuid4()
    config = {
        "run_id": run_id,
        "tags": [TAG],
        "metadata": {"eval_question": case.question},
    }
    tools: list[str] = []
    answer: AIMessage | None = None
    model_calls = 0
    problem: str | None = None
    start = time.perf_counter()
    try:
        updates = assistant.stream(
            {"messages": [("user", case.question)]}, config=config, stream_mode="updates"
        )
        for update in updates:
            for state in update.values():
                for message in (state or {}).get("messages", []):
                    if isinstance(message, AIMessage):
                        model_calls += 1
                        answer = None if message.tool_calls else message
                        tools += [call["name"] for call in message.tool_calls]
    except ModelCallLimitExceededError:
        problem = f"no answer within {max_model_calls} model calls"
    except Exception as error:  # a failed run is a failed case, and the next one still runs
        problem = f"{type(error).__name__}: {error}"
    text = answer.text if answer is not None else ""
    return Outcome(
        case=case,
        answer=text,
        tools=tuple(tools),
        model_calls=model_calls,
        seconds=time.perf_counter() - start,
        run_id=run_id,
        problem=problem or check_answer(case, text, tools),
    )


def project_id(client: Client, project: str) -> UUID | None:
    """The id of the LangSmith project, which feedback is stored under. Read once."""
    try:
        return client.read_project(project_name=project).id
    except Exception as error:  # a project that holds no run yet does not exist
        logger.warning("LangSmith has no project %s yet: %s", project, type(error).__name__)
        return None


def record_verdict(client: Client, outcome: Outcome, project: UUID | None = None) -> None:
    """Attach the verdict to the run in LangSmith, beside the tool calls it came from.

    The project is passed as the session the feedback belongs to: feedback stored without
    one is on its way out of the API.
    """
    try:
        client.create_feedback(
            run_id=outcome.run_id,
            key=FEEDBACK_KEY,
            score=int(outcome.passed),
            comment=outcome.problem,
            session_id=project,
        )
    except Exception as error:  # the verdict is already in the report; this only adds to it
        logger.warning("LangSmith did not store the verdict: %s: %s", type(error).__name__, error)


def summarise(outcomes: Sequence[Outcome]) -> dict[str, Any]:
    """The figures to compare one evaluation with the next."""
    return {
        "cases": len(outcomes),
        "passed": sum(outcome.passed for outcome in outcomes),
        "model_calls": (
            statistics.median(outcome.model_calls for outcome in outcomes) if outcomes else 0
        ),
        "seconds": (
            statistics.median(outcome.seconds for outcome in outcomes) if outcomes else 0.0
        ),
    }
