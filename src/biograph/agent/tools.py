"""Tools of the graph assistant, one per read endpoint of the API.

A tool answers the model with compact text that writes each entity as `name [[Label:id]]`.
The model cites entities in that form, and passes them to the next tool call as `Label:id`:
copying one reference is less error-prone than filling a label and an id separately.

The subgraph a call returned, its entities and the relationships between them, travels with
the text as the artifact of the tool message: the model does not see it, the interface draws it.
"""

import logging
from collections.abc import Callable, Iterable
from typing import Annotated, Any, Literal

from langchain_core.tools import BaseTool, tool
from pydantic import Field

from biograph.agent.graph_api import GraphApi, GraphApiError
from biograph.api.models import Label, RelationshipType

logger = logging.getLogger(__name__)

SEARCH_LIMIT = 10
PASSAGE_LIMIT = 5
# Characters of a passage the model reads: the opening of an abstract states its finding.
PASSAGE_CHARACTERS = 900
PATH_LIMIT = 10
ARROWS = {"out": ("-[", "]->"), "in": ("<-[", "]-"), "both": ("-[", "]-")}
# Identifiers, licences, provenance and analysis ids: they cost tokens and answer nothing.
HIDDEN_ENTITY_PROPERTIES = frozenset({"id", "name", "license", "inchi", "component", "community"})
HIDDEN_RELATIONSHIP_PROPERTIES = frozenset(
    {"license", "sources", "unbiased", "url", "urls", "pubmed_ids"}
)


def key(entity: dict[str, Any]) -> str:
    return f"{entity['label']}:{entity['id']}"


def cite(entity: dict[str, Any]) -> str:
    return f"{entity['name']} [[{key(entity)}]]"


def split_reference(reference: str) -> tuple[str, str]:
    """The label and the id of an entity written Label:id, with or without brackets."""
    label, _, entity_id = reference.strip().strip("[]").partition(":")
    if not label or not entity_id:
        raise GraphApiError(f"Write an entity as Label:id, such as Compound:DB00331: {reference!r}")
    return label, entity_id


def arrow(rel_type: str, direction: str) -> str:
    start, end = ARROWS[direction]
    return f"{start}{rel_type}{end}"


def relationship(
    start: dict[str, Any], rel_type: str, direction: str, end: dict[str, Any]
) -> dict[str, Any]:
    """A relationship read from start, stored the other way round when direction is in.

    Symmetric types such as INTERACTS come with direction both: they have no direction.
    """
    source, target = (end, start) if direction == "in" else (start, end)
    return {
        "source": key(source),
        "target": key(target),
        "type": rel_type,
        "directed": direction != "both",
    }


def subgraph(
    entities: Iterable[dict[str, Any]], relationships: Iterable[dict[str, Any]] = ()
) -> dict[str, list]:
    """The artifact of a tool call: entities and relationships, each listed once."""
    nodes = {
        key(entity): {"label": entity["label"], "id": entity["id"], "name": entity["name"]}
        for entity in entities
    }
    edges = {(edge["source"], edge["type"], edge["target"]): edge for edge in relationships}
    return {"nodes": list(nodes.values()), "edges": list(edges.values())}


def render_properties(properties: dict[str, Any], hidden: frozenset[str]) -> str:
    def render(value: Any) -> str:
        if isinstance(value, float):
            return f"{value:.3g}"
        if isinstance(value, list):
            return ", ".join(map(str, value))
        return str(value)

    return "; ".join(
        f"{name} {render(value)}"
        for name, value in sorted(properties.items())
        if name not in hidden
    )


def describe_schema(schema: dict[str, Any]) -> str:
    """The labels and relationship patterns of the graph, for the system prompt."""
    labels = ", ".join(f"{row['label']} ({row['count']})" for row in schema["labels"])
    patterns = "\n".join(
        f"(:{row['source']})-[:{row['type']}]->(:{row['target']}) {row['count']}"
        for row in schema["metaedges"]
    )
    return f"Labels and node counts: {labels}\nRelationship patterns and counts:\n{patterns}"


def shorten(text: str, limit: int = PASSAGE_CHARACTERS) -> str:
    return text if len(text) <= limit else text[:limit].rsplit(" ", 1)[0] + " ..."


def create_tools(
    api: GraphApi, embed_query: Callable[[str], list[float]] | None = None
) -> list[BaseTool]:
    """The graph tools, and the literature search. Without an embedding function, or when
    embedding fails, the literature is searched by words only."""

    @tool(response_format="content_and_artifact", parse_docstring=True)
    def search_entities(query: str, label: Label | None = None) -> tuple[str, dict]:
        """Find entities by name, best matches first. Use it to get the id of every entity
        a question names. Names in the graph are in English.

        Args:
            query: Words of the name, in English.
            label: Only entities with this label.
        """
        hits = api.search(query, label, SEARCH_LIMIT)
        if not hits:
            return f"No entity name matches {query!r}.", subgraph([])
        return "\n".join(cite(hit) for hit in hits), subgraph(hits)

    @tool(response_format="content_and_artifact", parse_docstring=True)
    def get_entity(entity: str) -> tuple[str, dict]:
        """Properties of one entity, and how many relationships of each type it has.

        Args:
            entity: The entity as a tool cited it, Label:id, such as Compound:DB00331.
        """
        found = api.entity(*split_reference(entity))
        lines = [cite(found), f"Labels: {', '.join(found['labels'])}"]
        if properties := render_properties(found["properties"], HIDDEN_ENTITY_PROPERTIES):
            lines.append(f"Properties: {properties}")
        lines.append(f"Relationships, {found['degree']} in total:")
        lines += [
            f"{arrow(row['type'], row['direction'])} {row['neighbor_label']}: {row['count']}"
            for row in found["relationships"]
        ]
        return "\n".join(lines), subgraph([found])

    @tool(response_format="content_and_artifact", parse_docstring=True)
    def get_neighbors(
        entity: str,
        relationship_type: RelationshipType | None = None,
        neighbor_label: Label | None = None,
        direction: Literal["out", "in", "both"] = "both",
        limit: Annotated[int, Field(ge=1, le=50)] = 25,
    ) -> tuple[str, dict]:
        """Entities directly linked to one entity, most central first. Filter by
        relationship type, neighbour label and direction to answer precisely: the
        diseases a compound treats are its TREATS neighbours with the label Disease.

        Args:
            entity: The entity as a tool cited it, Label:id, such as Compound:DB00331.
            relationship_type: Only relationships of this type.
            neighbor_label: Only neighbours with this label.
            direction: out for relationships that start at the entity, in for those
                that end at it, both for either.
            limit: How many neighbours to list.
        """
        label, entity_id = split_reference(entity)
        page = api.neighbors(
            label,
            entity_id,
            direction=direction,
            rel_type=relationship_type,
            neighbor_label=neighbor_label,
            limit=limit,
        )
        # The page does not name the entity itself: the interface knows it from other calls.
        start, items = {"label": label, "id": entity_id, "name": None}, page["items"]
        found = subgraph(
            [start, *(item["entity"] for item in items)],
            (
                relationship(start, item["relationship_type"], item["direction"], item["entity"])
                for item in items
            ),
        )
        if not items:
            return f"[[{key(start)}]] has no neighbour matching these filters.", found
        lines = [
            f"[[{key(start)}]] has {page['total']} matching neighbours; the first {len(items)}:"
        ]
        for item in items:
            line = f"{arrow(item['relationship_type'], item['direction'])} {cite(item['entity'])}"
            details = render_properties(
                item["relationship_properties"], HIDDEN_RELATIONSHIP_PROPERTIES
            )
            lines.append(f"{line} ({details})" if details else line)
        return "\n".join(lines), found

    @tool(response_format="content_and_artifact", parse_docstring=True)
    def find_paths(
        source: str, target: str, max_hops: Annotated[int, Field(ge=1, le=4)] = 3
    ) -> tuple[str, dict]:
        """Shortest paths between two entities: only the paths of the shortest length
        found are returned. Use it to explain how two entities are connected.

        Args:
            source: The first entity, Label:id, such as Compound:DB00331.
            target: The second entity, Label:id, such as Disease:DOID:9352.
            max_hops: Longest path to consider, in relationships.
        """
        (source_label, source_id), (target_label, target_id) = map(
            split_reference, (source, target)
        )
        paths = api.paths(
            source_label=source_label,
            source_id=source_id,
            target_label=target_label,
            target_id=target_id,
            max_hops=max_hops,
            limit=PATH_LIMIT,
        )
        if not paths:
            return f"No path of at most {max_hops} relationships links them.", subgraph([])
        lines = [f"Shortest paths, {paths[0]['length']} relationships long:"]
        edges = []
        for path in paths:
            nodes = path["nodes"]
            steps = [cite(nodes[0])]
            for start, step, end in zip(nodes, path["relationships"], nodes[1:], strict=False):
                steps.append(f"{arrow(step['type'], step['direction'])} {cite(end)}")
                edges.append(relationship(start, step["type"], step["direction"], end))
            lines.append(" ".join(steps))
        return "\n".join(lines), subgraph((node for path in paths for node in path["nodes"]), edges)

    @tool(response_format="content_and_artifact", parse_docstring=True)
    def rank_entities(
        label: Label | None = None, limit: Annotated[int, Field(ge=1, le=50)] = 10
    ) -> tuple[str, dict]:
        """The most central entities of the graph by PageRank, overall or for one label.

        Args:
            label: Only entities with this label.
            limit: How many entities to list.
        """
        ranked = api.rankings(label, limit)
        text = "\n".join(f"{cite(row)} PageRank {row['score']:.3g}" for row in ranked)
        return text, subgraph(ranked)

    @tool(response_format="content_and_artifact", parse_docstring=True)
    def search_literature(query: str, entity: str | None = None) -> tuple[str, dict]:
        """Passages of PubMed review abstracts and Disease Ontology definitions that
        match a question, best first. Use it to explain a mechanism or a disease, or to
        support a relationship of the graph with published text.

        Args:
            query: The question or the claim, in English.
            entity: Only passages that name this entity, Label:id as a tool cited it.
        """
        vector = None
        if embed_query is not None:
            try:
                vector = embed_query(query)
            except Exception:  # a spent quota should not cost the answer its sources
                logger.warning("Embedding the query failed; searching by words only")
        passages = api.passages(query, vector, entity, PASSAGE_LIMIT)
        if not passages:
            return "No passage of the literature matches.", subgraph([])
        lines = []
        for passage in passages:
            origin = ", ".join(
                str(part)
                for part in (passage["journal"] or passage["source"], passage["year"])
                if part
            )
            lines.append(
                f"[[Passage:{passage['id']}]] {passage['title']} ({origin}): "
                f"{shorten(passage['text'])}"
            )
        found = [
            {"label": "Passage", "id": passage["id"], "name": passage["title"]}
            for passage in passages
        ]
        return "\n".join(lines), subgraph(found)

    return [
        search_entities,
        get_entity,
        get_neighbors,
        find_paths,
        rank_entities,
        search_literature,
    ]
