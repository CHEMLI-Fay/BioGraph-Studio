"""Cypher written by people in the console, or by the Text-to-Cypher assistant, run read-only.

Three barriers, from the cheapest:

1. The text is screened for what reaches outside the graph or administers the server:
   LOAD CSV, procedures (APOC can fetch URLs and read files), USE and admin commands.
   Unicode escapes are refused before that, since Neo4j decodes them while parsing: the
   screening has to read the same query the parser will.
2. Neo4j plans the query with EXPLAIN, which reports syntax errors and unknown labels,
   relationship types or properties, and must classify the query as read-only.
3. The query runs in a read transaction, which the server itself forbids to write, under
   the API's time limit; only the first rows are fetched.

Neo4j Community has no role-based access control, so a read-only database user is not an
option: these barriers stand in for it.
"""

import re
import time
from itertools import islice
from math import isfinite
from typing import Any

from neo4j import READ_ACCESS, Driver, RoutingControl
from neo4j.exceptions import ClientError
from neo4j.graph import Node, Path, Relationship

from biograph.api.repository import KNOWN_LABELS, QueryTimeout
from biograph.ingest.hetionet import SYMMETRIC_TYPES

# Neo4j decodes \uXXXX escapes as it parses, so the text as typed is not the query the parser
# reads: LO\u0041D CSV reads as LOAD CSV, and an escaped quote moves the boundaries of the
# literals blanked below. Reproducing Neo4j's decoder would have to match it exactly to be
# worth anything, so the escape itself is refused instead; a person can type the character.
ESCAPE = re.compile(r"\\u", re.I)

# Comments and strings are blanked before screening, so a word inside them never counts;
# quoted identifiers lose their backticks, so `apoc`.load still reads as apoc.load.
LITERALS = re.compile(r"//[^\n]*|/\*.*?\*/|'(?:\\.|[^'\\])*'|\"(?:\\.|[^\"\\])*\"|`[^`]*`", re.S)

# Procedures that only list what the graph contains.
LISTINGS = r"(?:labels|relationshipTypes|propertyKeys)\b"

SCREENS: list[tuple[str, re.Pattern[str]]] = [
    ("load", re.compile(r"\bLOAD\s+CSV\b", re.I)),
    ("procedure", re.compile(r"\b(?:apoc|gds|dbms|genai)\s*\.", re.I)),
    ("procedure", re.compile(rf"\bdb\s*\.\s*(?!{LISTINGS})", re.I)),
    ("procedure", re.compile(r"\bCALL\s+(?![{(]|db\s*\.)", re.I)),
    ("admin", re.compile(r"(?<![.$\w])USE\s+\w", re.I)),
    (
        "admin",
        re.compile(r"^\s*(?:SHOW|TERMINATE|GRANT|DENY|REVOKE|ALTER|START|STOP)\b", re.I | re.M),
    ),
]

MESSAGES = {
    "escape": "Unicode escapes such as \\u0041 are not allowed here; type the character itself",
    "load": "LOAD CSV reads outside the graph and is not allowed here",
    "procedure": "Procedures are not allowed here, except db.labels, db.relationshipTypes "
    "and db.propertyKeys",
    "admin": "Database administration commands are not allowed here",
    "write": "This query would change the graph; only queries that read are allowed",
}


class CypherRefused(ValueError):
    """The query was not run: `reason` is a key of MESSAGES, or "rejected" by Neo4j itself."""

    def __init__(self, reason: str, message: str | None = None):
        super().__init__(message or MESSAGES[reason])
        self.reason = reason


def screen(query: str) -> None:
    # First, since an escape anywhere, literals included, changes what the parser reads.
    if ESCAPE.search(query):
        raise CypherRefused("escape")

    def blank(match: re.Match[str]) -> str:
        literal = match.group(0)
        return literal[1:-1] if literal.startswith("`") else " "

    text = LITERALS.sub(blank, query)
    for reason, pattern in SCREENS:
        if pattern.search(text):
            raise CypherRefused(reason)


EXPLAIN = "EXPLAIN "
POSITION = re.compile(r"\(line (\d+), column (\d+) \(offset: (\d+)\)\)")


def without_explain(message: str) -> str:
    """Neo4j's message about the planned query, as if the person's query had been sent alone."""
    shift = len(EXPLAIN)

    def position(match: re.Match[str]) -> str:
        line, column, offset = (int(group) for group in match.groups())
        column -= shift if line == 1 else 0
        return f"(line {line}, column {column} (offset: {offset - shift}))"

    lines = []
    for line in message.splitlines():
        line = POSITION.sub(position, line)
        if line.startswith(f'"{EXPLAIN}'):
            line = '"' + line[shift + 1 :]
        elif line.strip() == "^" and line.startswith(" " * shift):
            line = line[shift:]
        lines.append(line)
    return "\n".join(lines)


class Collected:
    """The entities and relationships met in the rows, to draw them as a graph."""

    def __init__(self) -> None:
        self.nodes: dict[str, dict[str, Any]] = {}
        self.edges: dict[str, tuple[str, str, str]] = {}

    def node(self, node: Node) -> dict[str, Any]:
        label = next((label for label in KNOWN_LABELS if label in node.labels), None)
        entity = {"label": label, "id": node.get("id"), "name": node.get("name")}
        if label and entity["id"] is not None:
            self.nodes[node.element_id] = entity
        return {"kind": "node", **entity}

    def relationship(self, relationship: Relationship) -> dict[str, Any]:
        start, end = relationship.start_node, relationship.end_node
        if start is not None and end is not None:
            self.edges[relationship.element_id] = (
                relationship.type,
                start.element_id,
                end.element_id,
            )
        properties = {key: value for key, value in relationship.items()}
        return {"kind": "relationship", "type": relationship.type, "properties": properties}

    def graph(self) -> dict[str, list[dict[str, Any]]]:
        key = {element: f"{node['label']}:{node['id']}" for element, node in self.nodes.items()}
        edges = [
            {
                "source": key[start],
                "target": key[end],
                "type": rel_type,
                "directed": rel_type not in SYMMETRIC_TYPES,
            }
            for rel_type, start, end in self.edges.values()
            if start in key and end in key and start != end
        ]
        return {"nodes": list(self.nodes.values()), "edges": edges}


def to_json(value: Any, collected: Collected) -> Any:
    """A value of a row as JSON: entities and relationships as small maps, the rest as is."""
    if isinstance(value, Node):
        return collected.node(value)
    if isinstance(value, Relationship):
        return collected.relationship(value)
    if isinstance(value, Path):
        return {
            "kind": "path",
            "nodes": [collected.node(node) for node in value.nodes],
            "relationships": [collected.relationship(rel) for rel in value.relationships],
        }
    if isinstance(value, list):
        return [to_json(item, collected) for item in value]
    if isinstance(value, dict):
        return {key: to_json(item, collected) for key, item in value.items()}
    if isinstance(value, float) and not isfinite(value):
        return str(value)
    if value is None or isinstance(value, (bool, int, float, str)):
        return value
    # Dates, durations and points: their Cypher text.
    return str(value)


class CypherRunner:
    def __init__(self, driver: Driver, database: str, timeout_seconds: float, max_rows: int):
        self._driver = driver
        self._database = database
        self._timeout = timeout_seconds
        self._max_rows = max_rows

    def check(self, query: str) -> list[str]:
        """Screens and plans the query without running it; returns Neo4j's warnings."""
        screen(query)
        try:
            _, summary, _ = self._driver.execute_query(
                EXPLAIN + query, database_=self._database, routing_=RoutingControl.READ
            )
        except ClientError as error:
            message = without_explain(error.message or str(error))
            raise CypherRefused("rejected", message) from error
        if summary.query_type != "r":
            raise CypherRefused("write")
        return [
            status.status_description
            for status in summary.gql_status_objects
            if status.is_notification and status.status_description
        ]

    def run(self, query: str) -> dict[str, Any]:
        warnings = self.check(query)
        started = time.perf_counter()
        try:
            with (
                self._driver.session(
                    database=self._database, default_access_mode=READ_ACCESS
                ) as session,
                session.begin_transaction(timeout=self._timeout) as transaction,
            ):
                result = transaction.run(query)
                columns = list(result.keys())
                records = [record.values() for record in islice(result, self._max_rows + 1)]
        except ClientError as error:
            if error.code and "TransactionTimedOut" in error.code:
                raise QueryTimeout(f"Query stopped after {self._timeout:g}s") from error
            raise CypherRefused("rejected", error.message or str(error)) from error
        collected = Collected()
        rows = [to_json(values, collected) for values in records[: self._max_rows]]
        return {
            "columns": columns,
            "rows": rows,
            "truncated": len(records) > self._max_rows,
            "elapsed_ms": round((time.perf_counter() - started) * 1000),
            "graph": collected.graph(),
            "warnings": warnings,
        }
