"""Short written readings of what a view already shows, in four places of the application.

An entity and its relationship counts, a path between two entities, a repurposing
candidate with its metapath evidence, the shape of the graph: each of these is correct but
dense, and each asks the model for the same three things. What does this say, in two or
three points, and what does it not establish.

The facts come from the view, not from a query the model writes: the service is given
exactly what the person is looking at, so the reading costs one model call, cannot wander
off to another entity, and cannot contradict the figures next to it. Facts arrive as the
API's own models, so a caller cannot send free text in their place, and the rendering
below is the only thing the model reads.
"""

import logging
from typing import Annotated, Any, Literal

from langchain_core.language_models import BaseChatModel
from langchain_core.runnables import Runnable, RunnableConfig
from pydantic import BaseModel, Field, field_validator

from biograph.api.models import (
    Community,
    CommunityComposition,
    ComponentSummary,
    DegreeDistribution,
    Direction,
    Entity,
    Path,
    RankedEntity,
    RepurposingCandidate,
    Schema,
)
from biograph.config import Settings
from biograph.llm.models import create_chat_model
from biograph.llm.prompts import Prompt, load_prompt

logger = logging.getLogger(__name__)

Task = Literal["briefing", "path", "hypothesis", "overview"]
TASKS: tuple[Task, ...] = ("briefing", "path", "hypothesis", "overview")
NAMES_PROMPT = "community_names"
# The reading is written in the language of the interface that asks for it.
Language = Literal["en", "fr"]
LANGUAGE_NAMES: dict[str, str] = {"en": "English", "fr": "French"}
# Enough to recognise a pattern, few enough to keep one model call short.
TOP_RELATIONSHIPS = 12
TOP_METAEDGES = 8
TOP_COMMUNITIES = 5
# Communities named in one request: the page shows the largest ones, and naming more
# would stretch a single answer past what one model call handles reliably.
MAX_COMMUNITIES = 12


class Insight(BaseModel):
    """What the model writes, in the language asked for."""

    headline: str = Field(description="One sentence naming what these facts show")
    points: list[str] = Field(
        description="Two to four points, each reading one figure or pattern of the facts"
    )
    caution: str = Field(description="One sentence on what the facts do not establish")


class BriefingFacts(BaseModel):
    """The entity page: an entity, its properties and how it is connected."""

    task: Literal["briefing"]
    entity: Entity


class PathFacts(BaseModel):
    """The paths page and the explorer: one chain of relationships between two entities."""

    task: Literal["path"]
    path: Path

    @field_validator("path")
    @classmethod
    def check_steps(cls, path: Path) -> Path:
        """A path the view can draw: at least one step, and a relationship between each pair."""
        if len(path.nodes) < 2 or len(path.relationships) != len(path.nodes) - 1:
            raise ValueError("A path needs n nodes and n - 1 relationships")
        return path


class HypothesisFacts(BaseModel):
    """The hypotheses page: one repurposing candidate and the paths that rank it."""

    task: Literal["hypothesis"]
    disease: str = Field(min_length=1, max_length=200, description="Name of the disease")
    known_treatments: int = Field(ge=0, description="Compounds already treating it")
    rank: int = Field(ge=1, description="Place of the candidate in the ranking")
    candidate: RepurposingCandidate


class OverviewFacts(BaseModel):
    """The insights page: the structure of the graph, scoped to a type or to all of it."""

    task: Literal["overview"]
    scope: str | None = Field(None, max_length=60, description="The type in scope, or null")
    graph: Schema
    degrees: DegreeDistribution
    components: ComponentSummary
    communities: CommunityComposition
    top: list[RankedEntity] = Field(default_factory=list, description="Most central entities")


Facts = Annotated[
    BriefingFacts | PathFacts | HypothesisFacts | OverviewFacts, Field(discriminator="task")
]


class CommunityFacts(BaseModel):
    """The communities to name, largest first, as the insights page ranks them."""

    communities: list[Community] = Field(min_length=1, max_length=MAX_COMMUNITIES)


class CommunityName(BaseModel):
    """What the model writes for one community."""

    rank: int = Field(description="The community's place in the list, counting from 1")
    name: str = Field(description="Three to five words naming what it gathers")
    summary: str = Field(description="One sentence on what its members have in common")


class CommunityNames(BaseModel):
    communities: list[CommunityName]


def _count(value: float) -> str:
    """Thin spaces between thousands, as the interface writes its figures."""
    return f"{value:,.0f}".replace(",", "\u202f")


def _ref(entity: Any) -> str:
    return f"{entity.name} ({entity.label})"


def describe_briefing(facts: BriefingFacts) -> str:
    entity = facts.entity
    lines = [
        f"Entity: {entity.name}",
        f"Type: {entity.label}",
        f"Identifier: {entity.id}",
        f"Relationships: {_count(entity.degree)} in total",
    ]
    properties = {
        key: value
        for key, value in entity.properties.items()
        if key not in {"name", "identifier"} and value not in (None, "", [])
    }
    if properties:
        written = ", ".join(f"{key}: {value}" for key, value in list(properties.items())[:8])
        lines.append(f"Properties: {written}")
    ordered = sorted(entity.relationships, key=lambda summary: -summary.count)
    for summary in ordered[:TOP_RELATIONSHIPS]:
        arrow = {Direction.OUTGOING: "->", Direction.INCOMING: "<-", Direction.BOTH: "--"}[
            summary.direction
        ]
        lines.append(f"  {arrow} {summary.type} {summary.neighbor_label}: {_count(summary.count)}")
    if len(ordered) > TOP_RELATIONSHIPS:
        lines.append(f"  and {len(ordered) - TOP_RELATIONSHIPS} other kinds of relationship")
    return "\n".join(lines)


def describe_path(facts: PathFacts) -> str:
    path = facts.path
    lines = [f"Path of {path.length} steps, from {_ref(path.nodes[0])} to {_ref(path.nodes[-1])}:"]
    for index, step in enumerate(path.relationships):
        start, end = path.nodes[index], path.nodes[index + 1]
        link = {
            Direction.OUTGOING: f"-[{step.type}]->",
            Direction.INCOMING: f"<-[{step.type}]-",
            Direction.BOTH: f"-[{step.type}]-",
        }[step.direction]
        lines.append(f"  {index + 1}. {_ref(start)} {link} {_ref(end)}")
    return "\n".join(lines)


def describe_hypothesis(facts: HypothesisFacts) -> str:
    candidate = facts.candidate
    lines = [
        f"Disease: {facts.disease}",
        f"Compounds already treating it in the graph: {facts.known_treatments}",
        f"Candidate: {candidate.compound.name}, ranked {facts.rank}, "
        f"score {candidate.score:.3f} (the sum of the metapath scores below)",
        "Evidence, one line per path shape:",
    ]
    for evidence in candidate.evidence:
        examples = ", ".join(evidence.examples[:5]) or "none returned"
        lines.append(
            f"  {evidence.metapath} ({evidence.description}): {_count(evidence.paths)} paths, "
            f"score {evidence.score:.3f}, through {examples}"
        )
    return "\n".join(lines)


def describe_overview(facts: OverviewFacts) -> str:
    degrees, components, graph = facts.degrees, facts.components, facts.graph
    nodes = sum(label.count for label in graph.labels)
    relationships = sum(metaedge.count for metaedge in graph.metaedges)
    share = components.in_largest / components.nodes if components.nodes else 0.0
    lines = [
        f"Scope: {facts.scope or 'the whole graph'}",
        f"Graph: {_count(nodes)} entities of {len(graph.labels)} types, "
        f"{_count(relationships)} relationships of {len(graph.metaedges)} patterns",
        f"Relationships per entity in scope: median {_count(degrees.median)}, "
        f"mean {degrees.mean:.1f}, most connected {_count(degrees.max)}, "
        f"{_count(degrees.isolated)} with none",
        f"Connectedness: {_count(components.components)} separate components in the graph; "
        f"{share:.1%} of the {_count(components.nodes)} entities in scope "
        "belong to the largest one",
        f"Communities found by the Louvain method: {_count(len(facts.communities.communities))} "
        f"of more than one entity, {_count(facts.communities.singletons)} of a single entity",
    ]
    for community in facts.communities.communities[:TOP_COMMUNITIES]:
        mix = ", ".join(f"{_count(item.count)} {item.label}" for item in community.labels[:4])
        lines.append(f"  community of {_count(community.size)} entities: {mix}")
    heaviest = sorted(graph.metaedges, key=lambda metaedge: -metaedge.count)[:TOP_METAEDGES]
    for metaedge in heaviest:
        lines.append(
            f"  {metaedge.source} {metaedge.type} {metaedge.target}: {_count(metaedge.count)}"
        )
    if facts.top:
        names = ", ".join(entity.name for entity in facts.top[:8])
        lines.append(f"Most central entities in scope: {names}")
    return "\n".join(lines)


DESCRIBE = {
    "briefing": describe_briefing,
    "path": describe_path,
    "hypothesis": describe_hypothesis,
    "overview": describe_overview,
}


def describe(facts: Facts) -> str:
    """The facts of a view as the lines the model reads."""
    return DESCRIBE[facts.task](facts)


def describe_communities(facts: CommunityFacts) -> str:
    """One block per community: its size, what it gathers, and its most central members."""
    lines = []
    for rank, community in enumerate(facts.communities, start=1):
        mix = ", ".join(f"{_count(item.count)} {item.label}" for item in community.labels)
        lines.append(f"Community {rank}: {_count(community.size)} entities ({mix})")
        if community.members:
            names = ", ".join(f"{member.name} ({member.label})" for member in community.members)
            lines.append(f"  most central: {names}")
    return "\n".join(lines)


class InsightWriter:
    """One model per output shape, one prompt per task, all loaded once."""

    def __init__(self, model: Runnable, namer: Runnable, prompts: dict[str, Prompt]):
        self._model = model
        self._namer = namer
        self._prompts = prompts

    @classmethod
    def create(cls, model: BaseChatModel, fallback: BaseChatModel | None = None) -> "InsightWriter":
        def structured(shape: type[BaseModel]) -> Runnable:
            runnable: Runnable = model.with_structured_output(shape)
            if fallback is None:
                return runnable
            return runnable.with_fallbacks([fallback.with_structured_output(shape)])

        prompts = {task: load_prompt(f"insight_{task}") for task in TASKS}
        prompts[NAMES_PROMPT] = load_prompt(NAMES_PROMPT)
        return cls(structured(Insight), structured(CommunityNames), prompts)

    @classmethod
    def from_settings(cls, settings: Settings) -> "InsightWriter":
        fallback = None
        if settings.llm_fallback_model:
            fallback = create_chat_model(settings, settings.llm_fallback_model)
        return cls.create(create_chat_model(settings), fallback)

    def write(
        self, facts: Facts, language: Language = "en", config: RunnableConfig | None = None
    ) -> Insight:
        answer = self._ask(self._model, facts.task, describe(facts), language, config)
        insight = answer if isinstance(answer, Insight) else Insight.model_validate(answer)
        logger.info("Wrote a %s insight in %s", facts.task, language)
        return insight

    def name_communities(
        self,
        facts: CommunityFacts,
        language: Language = "en",
        config: RunnableConfig | None = None,
    ) -> CommunityNames:
        """Name each community from what it gathers and from its most central members."""
        answer = self._ask(self._namer, NAMES_PROMPT, describe_communities(facts), language, config)
        names = (
            answer if isinstance(answer, CommunityNames) else CommunityNames.model_validate(answer)
        )
        # The model is asked for one name per community, in order; a name for a community
        # that was not sent is dropped rather than shown against the wrong row.
        kept = [name for name in names.communities if 1 <= name.rank <= len(facts.communities)]
        logger.info("Named %d of %d communities", len(kept), len(facts.communities))
        return CommunityNames(communities=sorted(kept, key=lambda name: name.rank))

    def _ask(
        self,
        model: Runnable,
        prompt_name: str,
        facts: str,
        language: Language,
        config: RunnableConfig | None,
    ) -> Any:
        prompt = self._prompts[prompt_name]
        run: RunnableConfig = {
            **(config or {}),
            "run_name": prompt.name,
            "metadata": prompt.metadata,
        }
        messages = prompt.template.format_messages(facts=facts, language=LANGUAGE_NAMES[language])
        return model.invoke(messages, run)
