"""Text-to-Cypher: a question in words becomes a read-only Cypher query, checked by the API.

The model writes a query from the graph schema. The API checks it the way it checks the
console's queries (screening, EXPLAIN, read-only), without running it. When the API
refuses the query, or Neo4j warns about it (an unknown label, relationship type or
property, a cartesian product), the reason goes back to the model, which writes a
corrected query, up to a fixed number of attempts. The query is returned with its
explanation and the attempts that led to it; running it is left to the person.
"""

import tomllib
from collections.abc import Iterator
from pathlib import Path
from typing import Any, Literal

from langchain_core.language_models import BaseChatModel
from langchain_core.messages import AIMessage, BaseMessage, HumanMessage
from langchain_core.runnables import Runnable, RunnableConfig
from pydantic import BaseModel, Field

from biograph.agent.graph_api import GraphApi, GraphApiError
from biograph.agent.tools import describe_schema
from biograph.config import Settings
from biograph.llm.models import create_chat_model
from biograph.llm.prompts import Prompt, load_prompt

PROMPT_NAME = "text_to_cypher"
# The explanation is written in the language of the interface that asks.
Language = Literal["en", "fr"]
LANGUAGE_NAMES: dict[str, str] = {"en": "English", "fr": "French"}
# Properties are read from this many nodes or relationships of each kind.
PROPERTY_SAMPLE = 200


class CypherDraft(BaseModel):
    """What the model writes."""

    cypher: str = Field(description="One read-only Cypher statement, without parameters")
    explanation: str = Field(
        description="One or two sentences on what the query does, in the language asked for"
    )


class Attempt(BaseModel):
    cypher: str
    problem: str = Field(description="Why the API refused the query, or what Neo4j warned")


class GeneratedQuery(BaseModel):
    question: str
    cypher: str
    explanation: str
    warnings: list[str] = Field(description="Warnings left after the last attempt")
    attempts: list[Attempt] = Field(description="Earlier queries and what was wrong with them")


class CypherNotWritten(RuntimeError):
    """Every attempt was refused by the API."""

    def __init__(self, attempts: list[Attempt]):
        super().__init__(f"No valid query after {len(attempts)} attempts: {attempts[-1].problem}")
        self.attempts = attempts


def describe_properties(api: GraphApi, schema: dict[str, Any]) -> str:
    """The property keys of each label and relationship type, read from a sample of each."""

    def keys_of(pattern: str, variable: str, names: list[str]) -> Iterator[str]:
        parts = [
            f"MATCH {pattern.format(name=name)} WITH {variable} LIMIT {PROPERTY_SAMPLE} "
            f"UNWIND keys({variable}) AS key "
            f"RETURN '{name}' AS name, collect(DISTINCT key) AS keys"
            for name in names
        ]
        for name, keys in api.run_cypher(" UNION ALL ".join(parts))["rows"]:
            yield f"{name}: {', '.join(sorted(keys))}"

    labels = [row["label"] for row in schema["labels"]]
    types = sorted({row["type"] for row in schema["metaedges"]})
    nodes = "\n".join(keys_of("(n:{name})", "n", labels))
    relationships = "\n".join(keys_of("()-[r:{name}]->()", "r", types))
    return f"Node properties:\n{nodes}\nRelationship properties:\n{relationships}"


class TextToCypher:
    def __init__(self, api: GraphApi, model: Runnable, prompt: Prompt, schema: str, attempts: int):
        self._api = api
        self._model = model
        self._prompt = prompt
        self._schema = schema
        self._attempts = attempts

    @classmethod
    def create(
        cls,
        api: GraphApi,
        model: BaseChatModel,
        fallback: BaseChatModel | None = None,
        attempts: int = 3,
    ) -> "TextToCypher":
        """Reads the schema and the property keys from the API once."""
        schema = api.schema()
        structured: Runnable = model.with_structured_output(CypherDraft)
        if fallback is not None:
            structured = structured.with_fallbacks([fallback.with_structured_output(CypherDraft)])
        prompt = load_prompt(PROMPT_NAME)
        text = f"{describe_schema(schema)}\n{describe_properties(api, schema)}"
        return cls(api, structured, prompt, text, attempts)

    @classmethod
    def from_settings(cls, settings: Settings) -> "TextToCypher":
        fallback = None
        if settings.llm_fallback_model:
            fallback = create_chat_model(settings, settings.llm_fallback_model)
        return cls.create(
            GraphApi.from_settings(settings),
            create_chat_model(settings),
            fallback,
            settings.cypher_max_attempts,
        )

    def generate(
        self, question: str, language: Language = "en", config: RunnableConfig | None = None
    ) -> GeneratedQuery:
        config = {**(config or {}), "run_name": PROMPT_NAME, "metadata": self._prompt.metadata}
        messages: list[BaseMessage] = self._prompt.template.format_messages(
            schema=self._schema, question=question, language=LANGUAGE_NAMES[language]
        )
        attempts: list[Attempt] = []
        for number in range(1, self._attempts + 1):
            draft: CypherDraft = self._model.invoke(messages, config)
            cypher = draft.cypher.strip().rstrip(";")
            try:
                warnings = self._api.check_cypher(cypher)
            except GraphApiError as error:
                problem, refused = str(error), True
            else:
                if not warnings or number == self._attempts:
                    return GeneratedQuery(
                        question=question,
                        cypher=cypher,
                        explanation=draft.explanation,
                        warnings=warnings,
                        attempts=attempts,
                    )
                problem, refused = "; ".join(warnings), False
            attempts.append(Attempt(cypher=cypher, problem=problem))
            verdict = "The API refused this query" if refused else "Neo4j warned about this query"
            messages += [
                AIMessage(cypher),
                HumanMessage(f"{verdict}: {problem}\nWrite a corrected query."),
            ]
        raise CypherNotWritten(attempts)


def strings_in(value: Any) -> Iterator[str]:
    """Every text and number in a result value, entity names included, as text."""
    if isinstance(value, dict):
        for item in value.values():
            yield from strings_in(item)
    elif isinstance(value, list):
        for item in value:
            yield from strings_in(item)
    elif value is not None:
        yield str(value)


def check_case(case: dict[str, Any], rows: list[list[Any]]) -> str | None:
    """What a result gets wrong about a reference case, or None when it is right."""
    if "value" in case:
        found = rows[0][0] if rows and rows[0] else None
        if found != case["value"]:
            return f"expected {case['value']!r}, got {found!r}"
    if case.get("min_rows", 0) > len(rows):
        return f"expected at least {case['min_rows']} rows, got {len(rows)}"
    seen = set(strings_in(rows))
    if missing := [name for name in case.get("contains", []) if name not in seen]:
        return f"missing {', '.join(missing)}"
    return None


def load_cases(path: Path) -> list[dict[str, Any]]:
    with path.open("rb") as file:
        return tomllib.load(file)["case"]
