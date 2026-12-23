"""Prompt templates kept as TOML files in `biograph/prompts`, one file per prompt.

A file holds a version, a description and the text of the system and human messages,
where `{name}` marks a variable and a literal brace is doubled. The version is recorded
on every traced run, so a change of behaviour seen in LangSmith can be tied to the
prompt edit that caused it: increment it with every change to the text.
"""

import tomllib
from dataclasses import dataclass
from importlib.resources import files
from importlib.resources.abc import Traversable

from langchain_core.prompts import ChatPromptTemplate

PROMPT_DIR = files("biograph") / "prompts"
FIELDS = ("version", "description", "system", "human")


class PromptError(ValueError):
    """A prompt file is missing or malformed."""


@dataclass(frozen=True)
class Prompt:
    name: str
    version: int
    description: str
    template: ChatPromptTemplate

    @property
    def metadata(self) -> dict[str, str | int]:
        """Identifies the prompt on traced runs."""
        return {"prompt": self.name, "prompt_version": self.version}


def load_prompt(name: str, directory: Traversable = PROMPT_DIR) -> Prompt:
    path = directory / f"{name}.toml"
    if not path.is_file():
        raise PromptError(f"No prompt named {name!r}")
    try:
        data = tomllib.loads(path.read_text(encoding="utf-8"))
    except tomllib.TOMLDecodeError as error:
        raise PromptError(f"Prompt {name!r} is not valid TOML: {error}") from error
    if missing := [field for field in FIELDS if field not in data]:
        raise PromptError(f"Prompt {name!r} lacks {', '.join(missing)}")
    if not isinstance(data["version"], int) or data["version"] < 1:
        raise PromptError(f"Prompt {name!r} needs a positive whole number as version")
    template = ChatPromptTemplate.from_messages(
        [("system", data["system"].strip()), ("human", data["human"].strip())]
    )
    return Prompt(name, data["version"], data["description"], template)
