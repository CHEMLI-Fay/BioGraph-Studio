"""Read queries behind the API, and the only place they run. The repurposing metapath
queries are built in `repurposing`, which keeps the scoring testable without a database.

Labels, relationship types and path lengths cannot be Cypher parameters, so they
are interpolated into query text. Every such value reaching this module has
already been validated against an enumeration or a bounded integer by FastAPI.
"""

import re
from typing import Any

from neo4j import Driver, Query, RoutingControl
from neo4j.exceptions import ClientError

from biograph.analytics import embeddings
from biograph.api.models import Direction, Label, Metric, RelationshipType
from biograph.api.repurposing import (
    CANDIDATES_PER_METAPATH,
    EXAMPLES_PER_METAPATH,
    KNOWN_TREATMENT_TYPES,
    METAPATHS,
    metapath_query,
    rank_candidates,
)
from biograph.ingest.hetionet import LABELS, SYMMETRIC_TYPES

KNOWN_LABELS = sorted(LABELS.values())

# A node can carry several labels (a Gene may also be a DrugTarget): the primary
# label is the one that comes from the dataset.
PRIMARY_LABEL = "[l IN labels({var}) WHERE l IN $known][0]"

# The map behind an EntityRef response model.
ENTITY_REF = "{{label: " + PRIMARY_LABEL + ", id: {var}.id, name: {var}.name}}"

# Members returned per community: enough to recognise what it gathers, few enough to read.
COMMUNITY_MEMBERS = 6

# Properties an entity carries that no reader can use. The structural embedding is 128
# numbers describing a neighbourhood: it has nothing to say in a list of facts, and
# leaving it in would put a kilobyte of it in every response that names an entity.
UNREADABLE_PROPERTIES = frozenset({embeddings.EMBEDDING_PROPERTY})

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

PASSAGE = "p {.id, .source, .title, .text, .url, .year, .journal, .mentions} AS passage"
# Reciprocal rank fusion constant: the usual 60 keeps one search's top ranks from dominating.
RRF_K = 60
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


def passage_words(text: str) -> str:
    """A Lucene query matching any word of three letters or more: words only, so no
    character of the question can break the query syntax."""
    return " ".join(re.findall(r"[^\W_]{3,}", text.lower()))


def fuse(rankings: list[list[str]], k: int = RRF_K) -> list[str]:
    """Reciprocal rank fusion: an item ranked r-th by a search scores 1 / (k + r), and its
    scores add up across searches. Ranks are comparable where the raw scores are not."""
    scores: dict[str, float] = {}
    for ranking in rankings:
        for rank, item in enumerate(ranking, start=1):
            scores[item] = scores.get(item, 0.0) + 1 / (k + rank)
    return sorted(scores, key=lambda item: (-scores[item], item))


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


def degree_distribution(rows: list[dict[str, Any]]) -> dict[str, Any]:
    """Summary and logarithmic bins of a degree histogram given as (degree, nodes) rows.

    Bin 0 holds isolated nodes and bin k holds degrees from 2**(k-1) to 2**k - 1, which is
    the bit length of the degree: each bin is twice as wide as the previous one, so a
    heavy-tailed distribution fits on one readable axis. The median is the lower one.
    """
    rows = sorted(rows, key=lambda row: row["degree"])
    total = sum(row["nodes"] for row in rows)
    if not total:
        return {"nodes": 0, "isolated": 0, "median": 0, "mean": 0.0, "max": 0, "bins": []}
    counts: dict[int, int] = {}
    for row in rows:
        k = row["degree"].bit_length()
        counts[k] = counts.get(k, 0) + row["nodes"]
    bins = [
        {"min": 2 ** (k - 1) if k else 0, "max": 2**k - 1, "count": counts.get(k, 0)}
        for k in range(max(counts) + 1)
    ]
    seen, median = 0, 0
    for row in rows:
        seen += row["nodes"]
        if seen >= (total + 1) // 2:
            median = row["degree"]
            break
    return {
        "nodes": total,
        "isolated": counts.get(0, 0),
        "median": median,
        "mean": sum(row["degree"] * row["nodes"] for row in rows) / total,
        "max": rows[-1]["degree"],
        "bins": bins,
    }


def component_summary(rows: list[dict[str, Any]], label: str | None) -> dict[str, Any]:
    """Component counts from (component, label, count) rows, scoped to one label or all.

    The largest component is chosen over every label, so the share of one label inside
    it compares with the share of the whole graph.
    """
    sizes: dict[int, int] = {}
    for row in rows:
        sizes[row["component"]] = sizes.get(row["component"], 0) + row["count"]
    if not sizes:
        return {"components": 0, "largest": 0, "nodes": 0, "in_largest": 0}
    largest = max(sizes, key=lambda component: (sizes[component], -component))
    scoped = [row for row in rows if label is None or row["label"] == label]
    return {
        "components": len(sizes),
        "largest": sizes[largest],
        "nodes": sum(row["count"] for row in scoped),
        "in_largest": sum(row["count"] for row in scoped if row["component"] == largest),
    }


def group_composition(
    rows: list[dict[str, Any]], members: dict[int, list[dict[str, Any]]] | None = None
) -> dict[str, Any]:
    """Groups of more than one node, largest first, from (group, label, count) rows.

    Shared by the two ways the analysis groups entities: Louvain communities, which
    gather nodes connected to each other, and K-means families, which gather nodes
    whose neighbourhoods look alike. Both are written as an integer per node, so both
    are summarised the same way.
    """
    labels: dict[int, list[dict[str, Any]]] = {}
    for row in rows:
        labels.setdefault(row["group"], []).append({"label": row["label"], "count": row["count"]})
    groups = [
        {
            "id": group,
            "size": sum(item["count"] for item in items),
            "labels": sorted(items, key=lambda item: (-item["count"], item["label"])),
            "members": (members or {}).get(group, []),
        }
        for group, items in labels.items()
    ]
    several = sorted(
        (group for group in groups if group["size"] > 1),
        key=lambda group: (-group["size"], group["id"]),
    )
    return {"groups": several, "singletons": len(groups) - len(several)}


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

    def passages_of(self, label: Label, entity_id: str, limit: int) -> list[dict[str, Any]]:
        """Passages that mention an entity: its definition first, then the latest reviews."""
        rows = self._read(
            f"MATCH (p:Passage) WHERE $reference IN p.mentions RETURN {PASSAGE} "
            f"ORDER BY p.source <> 'Disease Ontology', p.year DESC, p.id LIMIT $limit",
            reference=f"{label}:{entity_id}",
            limit=limit,
        )
        return [row["passage"] for row in rows]

    def search_passages(
        self, text: str, vector: list[float] | None, entity: str | None, limit: int
    ) -> list[dict[str, Any]]:
        """Hybrid search: full-text matches and, with a vector, nearest embeddings, fused by
        rank. With an entity, only the passages that mention it are searched."""
        candidates = limit * 4
        rankings = []
        if words := passage_words(text):
            rankings.append(
                self._ranking(
                    "CALL db.index.fulltext.queryNodes('passage_text', $words, "
                    "{limit: $candidates}) YIELD node "
                    "WHERE $entity IS NULL OR $entity IN node.mentions RETURN node.id AS id",
                    words=words,
                    candidates=candidates,
                    entity=entity,
                )
            )
        if vector is not None and entity is None:
            rankings.append(
                self._ranking(
                    "CALL db.index.vector.queryNodes('passage_embedding', $candidates, $vector) "
                    "YIELD node RETURN node.id AS id",
                    candidates=candidates,
                    vector=vector,
                )
            )
        elif vector is not None:
            # Few passages mention one entity: comparing them all is exact and fast.
            rankings.append(
                self._ranking(
                    "MATCH (p:Passage) WHERE $entity IN p.mentions AND p.embedding IS NOT NULL "
                    "RETURN p.id AS id "
                    "ORDER BY vector.similarity.cosine(p.embedding, $vector) DESC "
                    "LIMIT $candidates",
                    entity=entity,
                    vector=vector,
                    candidates=candidates,
                )
            )
        ids = fuse(rankings)[:limit]
        rows = self._read(f"MATCH (p:Passage) WHERE p.id IN $ids RETURN {PASSAGE}", ids=ids)
        found = {row["passage"]["id"]: row["passage"] for row in rows}
        return [found[passage_id] for passage_id in ids if passage_id in found]

    def _ranking(self, query: str, **parameters: Any) -> list[str]:
        try:
            return [row["id"] for row in self._read(query, **parameters)]
        except ClientError as error:
            # Before `biograph ingest-literature`, the passage indexes do not exist.
            if error.code and "ProcedureCallFailed" in error.code:
                return []
            raise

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
        properties = {
            name: value
            for name, value in rows[0]["properties"].items()
            if name not in UNREADABLE_PROPERTIES
        }
        return {**rows[0], "properties": properties, "label": str(label)}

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
            f"          importance: coalesce(m.pagerank, 0.0), "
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

    def degrees(self, label: Label | None) -> dict[str, Any]:
        """Degree distribution of one label or of every node.

        Counting `(n)--()` reads the degree stored with each node instead of following
        relationships, so the whole graph is summarised in a fraction of a second.
        """
        match = f"MATCH (n:{label})" if label else "MATCH (n)"
        rows = self._read(f"{match} RETURN COUNT {{ (n)--() }} AS degree, count(*) AS nodes")
        return degree_distribution(rows)

    def components(self, label: Label | None) -> dict[str, Any]:
        """Weakly connected components, as written by `biograph analyze`."""
        rows = self._read(
            f"MATCH (n) WHERE n.component IS NOT NULL "
            f"RETURN n.component AS component, {PRIMARY_LABEL.format(var='n')} AS label, "
            f"count(*) AS count",
            known=KNOWN_LABELS,
        )
        return component_summary(rows, str(label) if label else None)

    def communities(self) -> dict[str, Any]:
        """Louvain communities: entities connected to each other, and their most central."""
        grouped = self._grouping("community")
        return {"communities": grouped["groups"], "singletons": grouped["singletons"]}

    def families(self) -> dict[str, Any]:
        """K-means families: entities whose neighbourhoods look alike, connected or not."""
        grouped = self._grouping(embeddings.FAMILY_PROPERTY)
        return {"families": grouped["groups"], "singletons": grouped["singletons"]}

    def _grouping(self, group_property: str) -> dict[str, Any]:
        """Entities grouped by an integer `biograph analyze` wrote, with each group's most
        central members. A group whose nodes carry no PageRank comes back without members.

        The property name is interpolated into the query text, as every label and
        relationship type in this module is; the two callers pass a constant.
        """
        rows = self._read(
            f"MATCH (n) WHERE n.{group_property} IS NOT NULL "
            f"RETURN n.{group_property} AS group, {PRIMARY_LABEL.format(var='n')} AS label, "
            f"count(*) AS count",
            known=KNOWN_LABELS,
        )
        central = self._read(
            f"MATCH (n) WHERE n.{group_property} IS NOT NULL AND n.pagerank IS NOT NULL "
            f"WITH n.{group_property} AS group, n ORDER BY n.pagerank DESC, n.id "
            f"WITH group, collect({ENTITY_REF.format(var='n')})[0..$members] AS members "
            f"RETURN group, members",
            members=COMMUNITY_MEMBERS,
            known=KNOWN_LABELS,
        )
        return group_composition(rows, {row["group"]: row["members"] for row in central})

    def similar(self, label: Label, entity_id: str, limit: int) -> dict[str, Any] | None:
        """Entities of the same type whose neighbourhood resembles this one's.

        Two requests rather than one. The vector index refuses a null vector, so whether
        this entity carries one has to be known before the search is asked for, and the
        answer is worth returning: an entity without relationships has no neighbourhood
        to compare, which is a different thing from having no match.

        The search is for one neighbour more than asked, because the nearest vector to an
        entity is always its own.
        """
        found = self._read(
            f"MATCH (n:{label} {{id: $id}}) "
            f"RETURN n.{embeddings.EMBEDDING_PROPERTY} IS NOT NULL AS comparable",
            id=entity_id,
        )
        if not found:
            return None
        if not found[0]["comparable"]:
            return {"comparable": False, "items": []}
        items = self._read(
            f"MATCH (n:{label} {{id: $id}}) "
            f"CALL db.index.vector.queryNodes($index, $candidates, "
            f"     n.{embeddings.EMBEDDING_PROPERTY}) YIELD node AS m "
            f"WITH n, m WHERE m <> n "
            f"RETURN {ENTITY_REF.format(var='m')} AS entity, "
            # Recomputed from the vectors rather than yielded by the index, which hands
            # back its own ordering score. Both are Neo4j's normalised cosine, (1 + cos)
            # / 2, so a reader sees 1 for identical and 0.5 for unrelated.
            f"       vector.similarity.cosine(n.{embeddings.EMBEDDING_PROPERTY}, "
            f"           m.{embeddings.EMBEDDING_PROPERTY}) AS score, "
            f"       coalesce(m.pagerank, 0.0) AS importance, "
            # What connects the two directly, if anything. A structural embedding finds
            # entities wired to the same things, which are often not wired to each other:
            # saying which is the case is what makes the result readable.
            f"       COLLECT {{ MATCH (n)-[r]-(m) RETURN DISTINCT type(r) AS type "
            f"                  ORDER BY type }} AS connections "
            f"ORDER BY score DESC, entity.name LIMIT $limit",
            id=entity_id,
            index=embeddings.index_name(str(label)),
            candidates=limit + 1,
            limit=limit,
            known=KNOWN_LABELS,
        )
        return {"comparable": True, "items": items}

    def repurposing(self, disease_id: str, limit: int) -> dict[str, Any] | None:
        """Repurposing candidates for a disease, with the evidence behind each one.

        One query per metapath, merged in Python: each shape has its own score
        distribution, and keeping them apart is what makes the ranking explainable.
        """
        rows = self._read(
            f"MATCH (d:Disease {{id: $disease}}) "
            f"RETURN {ENTITY_REF.format(var='d')} AS disease, "
            f"COUNT {{ (d)-[:{KNOWN_TREATMENT_TYPES}]-(:Compound) }} AS known_treatments",
            disease=disease_id,
            known=KNOWN_LABELS,
        )
        if not rows:
            return None
        results = {
            metapath.key: self._read(
                metapath_query(metapath),
                disease=disease_id,
                examples=EXAMPLES_PER_METAPATH,
                candidates=CANDIDATES_PER_METAPATH,
            )
            for metapath in METAPATHS
        }
        return {
            "disease": rows[0]["disease"],
            "known_treatments": rows[0]["known_treatments"],
            "candidates": rank_candidates(results, limit),
        }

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
