"""Read queries behind the API. The only module that writes Cypher for HTTP requests.

Labels, relationship types and path lengths cannot be Cypher parameters, so they
are interpolated into query text. Every such value reaching this module has
already been validated against an enumeration or a bounded integer by FastAPI.
"""

import re
from typing import Any

from neo4j import Driver, Query, RoutingControl
from neo4j.exceptions import ClientError

from biograph.api.models import Direction, Label, Metric, RelationshipType
from biograph.ingest.hetionet import LABELS, SYMMETRIC_TYPES

KNOWN_LABELS = sorted(LABELS.values())

# A node can carry several labels (a Gene may also be a DrugTarget): the primary
# label is the one that comes from the dataset.
PRIMARY_LABEL = "[l IN labels({var}) WHERE l IN $known][0]"

# The map behind an EntityRef response model.
ENTITY_REF = "{{label: " + PRIMARY_LABEL + ", id: {var}.id, name: {var}.name}}"

# Direction as a reader should see it: symmetric types have no meaningful arrow.
DIRECTION = (
    "CASE WHEN type({rel}) IN $symmetric THEN 'both' "
    "WHEN startNode({rel}) = {node} THEN 'out' ELSE 'in' END"
)

PATTERNS = {
    Direction.OUTGOING: "(n)-[r{type}]->(m)",
    Direction.INCOMING: "(n)<-[r{type}]-(m)",
    Direction.BOTH: "(n)-[r{type}]-(m)",
}

LUCENE_SPECIAL = re.compile(r'([+\-&|!(){}\[\]^"~*?:\\/])')


class QueryTimeout(Exception):
    """A query ran past the configured timeout and was stopped by the server."""


def fulltext_query(text: str) -> str:
    """Turn free text into a Lucene query matching every word as a prefix.

    "Breast canc" becomes "+breast* +canc*". Special characters are escaped so a
    stray parenthesis cannot raise a parse error, and terms are lowercased
    because wildcard terms skip the analyzer that lowercased the index.
    """
    terms = [LUCENE_SPECIAL.sub(r"\\\1", term.lower()) for term in text.split()]
    return " ".join(f"+{term}*" for term in terms)


def metaedge_counts(
    relationships: list[dict[str, Any]], known: set[str]
) -> tuple[list[dict[str, Any]], list[str]]:
    """Derive (source, type, target) counts from count store rows.

    The count store holds counts for a type with only its start or only its end
    labelled. When every relationship of a type starts from one label (Gene
    PARTICIPATES in four kinds of node), the per-target counts are the metaedge
    counts, and symmetrically when they all end on one label. Types with several
    labels on both ends are returned separately for an exact count.
    """
    starts: dict[str, dict[str, int]] = {}
    ends: dict[str, dict[str, int]] = {}
    for row in relationships:
        rel_type = row.get("relationshipType")
        if rel_type is None:
            continue
        if row.get("startLabel") in known:
            starts.setdefault(rel_type, {})[row["startLabel"]] = row["count"]
        elif row.get("endLabel") in known:
            ends.setdefault(rel_type, {})[row["endLabel"]] = row["count"]

    metaedges: list[dict[str, Any]] = []
    ambiguous: list[str] = []
    for rel_type in sorted(starts.keys() | ends.keys()):
        sources, targets = starts.get(rel_type, {}), ends.get(rel_type, {})
        if len(sources) == 1:
            (source,) = sources
            pairs = [(source, target, count) for target, count in targets.items()]
        elif len(targets) == 1:
            (target,) = targets
            pairs = [(source, target, count) for source, count in sources.items()]
        else:
            ambiguous.append(rel_type)
            continue
        metaedges += [
            {"source": source, "type": rel_type, "target": target, "count": count}
            for source, target, count in pairs
        ]
    return metaedges, ambiguous


class GraphRepository:
    def __init__(self, driver: Driver, database: str, timeout_seconds: float) -> None:
        self._driver = driver
        self._database = database
        self._timeout = timeout_seconds

    def ping(self) -> None:
        self._read("RETURN 1 AS ok")

    def schema(self) -> dict[str, list[dict[str, Any]]]:
        """Label and metaedge counts, read from the count store.

        Neo4j maintains counts per label and per relationship type with one end
        labelled, so most metaedges are known in constant time (see
        metaedge_counts). Only an ambiguous type is counted by scanning its
        relationships.
        """
        data = self._read("CALL db.stats.retrieve('GRAPH COUNTS') YIELD data RETURN data")[0][
            "data"
        ]
        node_counts = {row["label"]: row["count"] for row in data["nodes"] if "label" in row}
        labels = [{"label": label, "count": node_counts.get(label, 0)} for label in KNOWN_LABELS]
        metaedges, ambiguous = metaedge_counts(data["relationships"], set(KNOWN_LABELS))
        for rel_type in ambiguous:
            metaedges += self._read(
                f"MATCH (a)-[r:{rel_type}]->(b) "
                f"RETURN {PRIMARY_LABEL.format(var='a')} AS source, type(r) AS type, "
                f"{PRIMARY_LABEL.format(var='b')} AS target, count(*) AS count",
                known=KNOWN_LABELS,
            )
        metaedges.sort(key=lambda row: row["count"], reverse=True)
        return {"labels": labels, "metaedges": metaedges}

    def search(self, text: str, label: Label | None, limit: int) -> list[dict[str, Any]]:
        return self._read(
            f"CALL db.index.fulltext.queryNodes('entity_name', $search) YIELD node, score "
            f"WITH node, score, {PRIMARY_LABEL.format(var='node')} AS label "
            f"WHERE $label IS NULL OR label = $label "
            f"RETURN label, node.id AS id, node.name AS name, score "
            f"ORDER BY score DESC, name LIMIT $limit",
            search=fulltext_query(text),
            label=str(label) if label else None,
            limit=limit,
            known=KNOWN_LABELS,
        )

    def entity(self, label: Label, entity_id: str) -> dict[str, Any] | None:
        rows = self._read(
            f"MATCH (n:{label} {{id: $id}}) "
            f"RETURN n.id AS id, n.name AS name, labels(n) AS labels, properties(n) AS properties, "
            f"COUNT {{ (n)--() }} AS degree, "
            f"COLLECT {{ "
            f"  MATCH (n)-[r]-(m) "
            f"  WITH type(r) AS type, {DIRECTION.format(rel='r', node='n')} AS direction, "
            f"       {PRIMARY_LABEL.format(var='m')} AS neighbor_label, count(*) AS count "
            f"  ORDER BY count DESC "
            f"  RETURN {{type: type, direction: direction, neighbor_label: neighbor_label, "
            f"          count: count}} "
            f"}} AS relationships",
            id=entity_id,
            known=KNOWN_LABELS,
            symmetric=sorted(SYMMETRIC_TYPES),
        )
        if not rows:
            return None
        return {**rows[0], "label": str(label)}

    def neighbors(
        self,
        label: Label,
        entity_id: str,
        direction: Direction,
        rel_type: RelationshipType | None,
        neighbor_label: Label | None,
        limit: int,
        offset: int,
    ) -> dict[str, Any] | None:
        """One page of neighbours, most important first, with the total count.

        Ordering by PageRank then id makes pages stable: the same request always
        returns the same rows, so paging never skips or repeats a neighbour.
        """
        pattern = PATTERNS[direction].format(type=f":{rel_type}" if rel_type else "")
        where = "WHERE $neighbor_label IS NULL OR $neighbor_label IN labels(m)"
        rows = self._read(
            f"MATCH (n:{label} {{id: $id}}) "
            f"RETURN COUNT {{ MATCH {pattern} {where} }} AS total, "
            f"COLLECT {{ "
            f"  MATCH {pattern} {where} "
            f"  WITH r, m ORDER BY coalesce(m.pagerank, 0.0) DESC, m.id SKIP $offset LIMIT $limit "
            f"  RETURN {{relationship_type: type(r), "
            f"          direction: {DIRECTION.format(rel='r', node='n')}, "
            f"          relationship_properties: properties(r), "
            f"          entity: {ENTITY_REF.format(var='m')}}} "
            f"}} AS items",
            id=entity_id,
            neighbor_label=str(neighbor_label) if neighbor_label else None,
            offset=offset,
            limit=limit,
            known=KNOWN_LABELS,
            symmetric=sorted(SYMMETRIC_TYPES),
        )
        if not rows:
            return None
        return {**rows[0], "limit": limit, "offset": offset}

    def paths(
        self,
        source: tuple[Label, str],
        target: tuple[Label, str],
        max_hops: int,
        limit: int,
    ) -> list[dict[str, Any]] | None:
        """All shortest paths up to `max_hops`, ignoring direction.

        Returns None when an endpoint does not exist and an empty list when both
        exist but no path of that length connects them. Each step carries the
        direction of its relationship as read from the source towards the target.
        """
        # When no path exists, OPTIONAL MATCH still returns one row with p = null:
        # it tells a missing path apart from a missing endpoint (no row at all).
        rows = self._read(
            f"MATCH (a:{source[0]} {{id: $source}}) "
            f"MATCH (b:{target[0]} {{id: $target}}) "
            f"OPTIONAL MATCH p = allShortestPaths((a)-[*..{int(max_hops)}]-(b)) "
            f"WITH p LIMIT $limit "
            f"RETURN length(p) AS length, "
            f"[x IN nodes(p) | {ENTITY_REF.format(var='x')}] AS nodes, "
            f"[i IN range(0, coalesce(length(p), 0) - 1) | {{type: type(relationships(p)[i]), "
            f"direction: {DIRECTION.format(rel='relationships(p)[i]', node='nodes(p)[i]')}}}] "
            f"AS relationships",
            source=source[1],
            target=target[1],
            limit=limit,
            known=KNOWN_LABELS,
            symmetric=sorted(SYMMETRIC_TYPES),
        )
        if not rows:
            return None
        return [row for row in rows if row["length"] is not None]

    def rankings(self, metric: Metric, label: Label | None, limit: int) -> list[dict[str, Any]]:
        match = f"MATCH (n:{label})" if label else "MATCH (n)"
        return self._read(
            f"{match} WHERE n.{metric} IS NOT NULL "
            f"RETURN {PRIMARY_LABEL.format(var='n')} AS label, n.id AS id, n.name AS name, "
            f"n.{metric} AS score "
            f"ORDER BY score DESC, id LIMIT $limit",
            limit=limit,
            known=KNOWN_LABELS,
        )

    def _read(self, query: str, **parameters: Any) -> list[dict[str, Any]]:
        try:
            records, _, _ = self._driver.execute_query(
                Query(query, timeout=self._timeout),
                parameters,
                database_=self._database,
                routing_=RoutingControl.READ,
            )
        except ClientError as error:
            if error.code and "TransactionTimedOut" in error.code:
                raise QueryTimeout(f"Query stopped after {self._timeout:g}s") from error
            raise
        return [record.data() for record in records]
