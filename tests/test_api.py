"""Integration tests: the API against a throwaway Neo4j holding a small known graph.

The graph is loaded with the project's own import code, so these tests also cover
the schema and the loader. Test graph:

    Alphamycin -BINDS-> GENEA <-BINDS- Betamycin -BINDS-> GENEB
    Alphamycin -TREATS-> test disease -ASSOCIATES-> GENEA
    Alphamycin -RESEMBLES- Betamycin          (symmetric)
    GENEA -INTERACTS- GENEB                  (symmetric)
    GENEB -REGULATES-> GENEC                 (directed)
    GENED                                     (isolated)

Component, community, family and vector properties stand in for the output of
`biograph analyze`: communities {Alphamycin, Betamycin} and {GENEA, GENEB, GENEC, test
disease}, and GENED alone; families cutting across them, {Alphamycin, GENEA, test
disease} and {Betamycin, GENEB, GENEC}, GENED alone again. The vectors are three
numbers rather than the 128 of a real run, so what is nearest to what can be read off
them: GENEB nearly points the same way as GENEA, GENEC stands square to both, and the
entity without relationships carries no vector at all.
"""

import pytest
from fastapi.testclient import TestClient

from biograph.analytics import embeddings
from biograph.api.app import create_app
from biograph.api.cypher import CypherRefused
from biograph.config import Settings
from biograph.ingest import loader
from biograph.ingest.hetionet import Metaedge

pytestmark = pytest.mark.integration

# Same image as docker-compose.yml, without plugins: the API needs neither.
NEO4J_IMAGE = "neo4j:5.26.35-community"
PASSWORD = "integration-test"


def node(node_id: str, name: str, pagerank: float | None = None, **analysis) -> dict:
    properties = {"id": node_id, "name": name, **analysis}
    if pagerank is not None:
        properties["pagerank"] = pagerank
    return {"id": node_id, "properties": properties}


def edge(source: str, target: str, **properties) -> dict:
    return {"source": source, "target": target, "properties": properties}


def vector(*numbers: float) -> dict:
    """The structural embedding, under the name the repository reads it by."""
    return {embeddings.EMBEDDING_PROPERTY: [float(number) for number in numbers]}


# Short enough to read, and the index is created for this many dimensions.
VECTOR_DIMENSIONS = 3

NODES = [
    (
        "Compound",
        node("DB01", "Alphamycin", 1.0, component=0, community=10, family=100, **vector(1, 1, 0)),
    ),
    (
        "Compound",
        node("DB02", "Betamycin", 1.5, component=0, community=10, family=200, **vector(0, 1, 1)),
    ),
    ("Gene", node("1", "GENEA", 3.0, component=0, community=20, family=100, **vector(1, 0, 0))),
    ("Gene", node("2", "GENEB", 2.0, component=0, community=20, family=200, **vector(0.9, 0.1, 0))),
    ("Gene", node("3", "GENEC", 0.5, component=0, community=20, family=200, **vector(0, 1, 0))),
    # No vector: an entity without relationships has no neighbourhood to compare.
    ("Gene", node("4", "GENED", component=1, community=30, family=300)),
    (
        "Disease",
        node(
            "DOID:1", "test disease", 0.8, component=0, community=20, family=100, **vector(1, 0, 1)
        ),
    ),
]

EDGES = [
    (Metaedge("Compound", "BINDS", "Gene"), edge("DB01", "1", actions=["inhibitor"])),
    (Metaedge("Compound", "BINDS", "Gene"), edge("DB02", "1")),
    (Metaedge("Compound", "BINDS", "Gene"), edge("DB02", "2")),
    (Metaedge("Disease", "ASSOCIATES", "Gene"), edge("DOID:1", "1")),
    (Metaedge("Compound", "TREATS", "Disease"), edge("DB01", "DOID:1")),
    (Metaedge("Compound", "RESEMBLES", "Compound"), edge("DB01", "DB02", similarity=0.8)),
    (Metaedge("Gene", "INTERACTS", "Gene"), edge("1", "2")),
    (Metaedge("Gene", "REGULATES", "Gene"), edge("2", "3")),
]


@pytest.fixture(scope="module")
def client(verifier, auth_headers):
    docker = pytest.importorskip("docker")
    try:
        docker.from_env().ping()
    except docker.errors.DockerException as error:
        pytest.skip(f"Docker is not reachable: {error}")

    from testcontainers.community.neo4j import Neo4jContainer

    container = (
        Neo4jContainer(NEO4J_IMAGE, password=PASSWORD)
        .with_env("NEO4J_server_memory_heap_max__size", "512M")
        .with_env("NEO4J_server_memory_pagecache_size", "128M")
    )
    with container:
        settings = Settings(
            neo4j_uri=container.get_connection_url(),
            neo4j_user="neo4j",
            neo4j_password=PASSWORD,
            neo4j_database="neo4j",
            api_query_timeout_seconds=5,
            api_cypher_max_rows=3,
        )
        with container.get_driver() as driver:
            loader.apply_schema(driver, "neo4j")
            loader.load(driver, NODES, loader.node_query, "neo4j", batch_size=100)
            loader.load(driver, EDGES, loader.edge_query, "neo4j", batch_size=100)
            loader.add_derived_labels(driver, "neo4j")
            # Created after the vectors are written, as `biograph analyze` does.
            embeddings.create_indexes(driver, "neo4j", VECTOR_DIMENSIONS)
            # The full-text index is populated asynchronously after writes.
            driver.execute_query("CALL db.awaitIndexes(60)")
        app = create_app(settings, verifier)
        with TestClient(app, headers=auth_headers) as test_client:
            yield test_client


def names(items: list[dict]) -> list[str]:
    return [item["name"] for item in items]


def steps(path: dict) -> tuple:
    """A path's relationships as (type, direction) pairs, easy to compare."""
    return tuple((step["type"], step["direction"]) for step in path["relationships"])


def test_health(client):
    assert client.get("/health").json() == {"status": "ok", "neo4j": "up"}


def test_schema_counts_labels_and_metaedges(client):
    schema = client.get("/api/schema").json()
    labels = {row["label"]: row["count"] for row in schema["labels"]}
    assert labels["Gene"] == 4 and labels["Compound"] == 2 and labels["Symptom"] == 0
    assert {"source": "Compound", "type": "BINDS", "target": "Gene", "count": 3} in schema[
        "metaedges"
    ]


def test_search_matches_word_prefixes(client):
    hits = client.get("/api/search", params={"q": "alpha"}).json()
    assert names(hits) == ["Alphamycin"]
    assert hits[0]["label"] == "Compound" and hits[0]["id"] == "DB01"


def test_search_filters_by_label_and_escapes_special_characters(client):
    genes = client.get("/api/search", params={"q": "gene", "label": "Gene"}).json()
    assert sorted(names(genes)) == ["GENEA", "GENEB", "GENEC", "GENED"]
    response = client.get("/api/search", params={"q": "gene( [a"})
    assert response.status_code == 200


@pytest.mark.parametrize(
    "params", [{"q": "a"}, {"q": "  "}, {"q": "gene", "label": "Protein"}, {"q": "x", "limit": 0}]
)
def test_search_rejects_invalid_input(client, params):
    assert client.get("/api/search", params=params).status_code == 422


def test_entity_summarizes_relationships(client):
    gene = client.get("/api/entities/Gene/1").json()
    assert gene["name"] == "GENEA"
    assert gene["label"] == "Gene" and "DrugTarget" in gene["labels"]
    assert gene["degree"] == 4
    summary = {
        (r["type"], r["direction"], r["neighbor_label"]): r["count"] for r in gene["relationships"]
    }
    assert summary == {
        ("BINDS", "in", "Compound"): 2,
        ("ASSOCIATES", "in", "Disease"): 1,
        ("INTERACTS", "both", "Gene"): 1,
    }


def test_entity_errors(client):
    assert client.get("/api/entities/Gene/999").status_code == 404
    assert client.get("/api/entities/Protein/1").status_code == 422


def test_neighbors_are_paginated_by_importance(client):
    page = client.get("/api/entities/Gene/2/neighbors").json()
    assert page["total"] == 3
    assert names([item["entity"] for item in page["items"]]) == ["GENEA", "Betamycin", "GENEC"]

    first = client.get("/api/entities/Gene/2/neighbors", params={"limit": 1}).json()
    second = client.get("/api/entities/Gene/2/neighbors", params={"limit": 1, "offset": 1}).json()
    assert first["items"][0]["entity"]["name"] == "GENEA"
    assert second["items"][0]["entity"]["name"] == "Betamycin"


def test_neighbors_respect_direction_semantics(client):
    outgoing = client.get("/api/entities/Gene/2/neighbors", params={"direction": "out"}).json()
    assert [(i["relationship_type"], i["entity"]["name"]) for i in outgoing["items"]] == [
        ("REGULATES", "GENEC")
    ]
    interacts = client.get(
        "/api/entities/Gene/2/neighbors", params={"rel_type": "INTERACTS"}
    ).json()
    assert interacts["items"][0]["direction"] == "both"


def test_neighbors_expose_relationship_properties(client):
    page = client.get("/api/entities/Compound/DB01/neighbors", params={"rel_type": "BINDS"}).json()
    assert page["items"][0]["relationship_properties"] == {"actions": ["inhibitor"]}


def test_neighbors_carry_the_importance_they_are_ordered_by(client):
    """A view that drew a page can rank what it drew without asking for each entity again."""
    page = client.get("/api/entities/Gene/2/neighbors").json()
    assert [(i["entity"]["name"], i["importance"]) for i in page["items"]] == [
        ("GENEA", 3.0),
        ("Betamycin", 1.5),
        ("GENEC", 0.5),
    ]


def test_paths_return_every_shortest_path(client):
    params = {
        "source_label": "Compound",
        "source_id": "DB01",
        "target_label": "Gene",
        "target_id": "2",
    }
    paths = client.get("/api/paths", params=params).json()
    assert {p["length"] for p in paths} == {2}
    assert sorted(steps(p) for p in paths) == [
        (("BINDS", "out"), ("INTERACTS", "both")),
        (("RESEMBLES", "both"), ("BINDS", "out")),
    ]
    assert client.get("/api/paths", params={**params, "max_hops": 1}).json() == []


def test_path_steps_are_read_from_the_source(client):
    params = {
        "source_label": "Gene",
        "source_id": "2",
        "target_label": "Compound",
        "target_id": "DB01",
    }
    paths = client.get("/api/paths", params=params).json()
    assert names(paths[0]["nodes"])[0] == "GENEB"
    assert sorted(steps(p) for p in paths) == [
        (("BINDS", "in"), ("RESEMBLES", "both")),
        (("INTERACTS", "both"), ("BINDS", "in")),
    ]


def test_paths_distinguish_missing_entities_from_missing_paths(client):
    base = {"source_label": "Compound", "source_id": "DB01", "target_label": "Gene"}
    assert client.get("/api/paths", params={**base, "target_id": "4"}).json() == []
    assert client.get("/api/paths", params={**base, "target_id": "999"}).status_code == 404
    same = {**base, "target_label": "Compound", "target_id": "DB01"}
    assert client.get("/api/paths", params=same).status_code == 422
    assert (
        client.get("/api/paths", params={**base, "target_id": "2", "max_hops": 5}).status_code
        == 422
    )


def test_rankings_order_by_pagerank(client):
    genes = client.get("/api/rankings", params={"label": "Gene"}).json()
    assert names(genes) == ["GENEA", "GENEB", "GENEC"]
    assert genes[0]["score"] == 3.0


def test_degrees_summarise_the_whole_graph_or_one_label(client):
    # Degrees: GENED 0, GENEC 1, test disease 2, Alphamycin, Betamycin and GENEB 3, GENEA 4.
    graph = client.get("/api/analytics/degrees").json()
    assert (graph["nodes"], graph["isolated"], graph["median"], graph["max"]) == (7, 1, 3, 4)
    assert [(b["min"], b["max"], b["count"]) for b in graph["bins"]] == [
        (0, 0, 1),
        (1, 1, 1),
        (2, 3, 4),
        (4, 7, 1),
    ]
    genes = client.get("/api/analytics/degrees", params={"label": "Gene"}).json()
    assert (genes["nodes"], genes["median"], genes["mean"]) == (4, 1, 2.0)


def test_components_compare_a_label_with_the_largest_component(client):
    assert client.get("/api/analytics/components").json() == {
        "components": 2,
        "largest": 6,
        "nodes": 7,
        "in_largest": 6,
    }
    genes = client.get("/api/analytics/components", params={"label": "Gene"}).json()
    assert (genes["nodes"], genes["in_largest"]) == (4, 3)


def test_communities_list_their_labels_largest_first(client):
    result = client.get("/api/analytics/communities").json()
    assert result["singletons"] == 1
    assert [(c["size"], c["labels"]) for c in result["communities"]] == [
        (4, [{"label": "Gene", "count": 3}, {"label": "Disease", "count": 1}]),
        (2, [{"label": "Compound", "count": 2}]),
    ]


def test_families_group_entities_across_the_communities(client):
    """Families are read from their own property, not from the communities."""
    result = client.get("/api/analytics/families").json()
    assert result["singletons"] == 1
    assert [(f["size"], names(f["members"])) for f in result["families"]] == [
        (3, ["GENEA", "Alphamycin", "test disease"]),
        (3, ["GENEB", "Betamycin", "GENEC"]),
    ]


def test_similar_entities_are_the_nearest_of_the_same_type(client):
    items = client.get("/api/entities/Gene/1/similar").json()["items"]
    # GENEB nearly points the same way as GENEA; GENEC stands square to it; GENED, with
    # no vector, is not in the index at all, and GENEA is never its own neighbour. The
    # scores are Neo4j's normalised cosine, so square to it reads 0.5 rather than 0.
    assert [(item["entity"]["name"], round(item["score"], 3)) for item in items] == [
        ("GENEB", 0.997),
        ("GENEC", 0.5),
    ]
    # The nearest one happens to be a neighbour here; the next one is not connected at
    # all, which is the case the field exists to show.
    assert [item["connections"] for item in items] == [["INTERACTS"], []]
    assert items[0]["importance"] == 2.0


def test_an_entity_without_a_vector_is_not_comparable(client):
    assert client.get("/api/entities/Gene/4/similar").json() == {"comparable": False, "items": []}
    assert client.get("/api/entities/Gene/9/similar").status_code == 404


def test_the_structural_embedding_never_reaches_a_response(client):
    """128 numbers describing a neighbourhood have nothing to say in a list of facts."""
    entity = client.get("/api/entities/Gene/1").json()
    assert embeddings.EMBEDDING_PROPERTY not in entity["properties"]
    assert entity["properties"]["community"] == 20


def cypher(client, query: str, path: str = "/api/cypher"):
    return client.post(path, json={"query": query})


def test_cypher_returns_entities_relationships_and_their_graph(client):
    response = cypher(client, "MATCH (c:Compound {id: 'DB01'})-[r:BINDS]->(g:Gene) RETURN c, r, g")
    assert response.status_code == 200
    result = response.json()
    assert result["columns"] == ["c", "r", "g"]
    compound, binds, gene = result["rows"][0]
    assert compound == {"kind": "node", "label": "Compound", "id": "DB01", "name": "Alphamycin"}
    assert binds["type"] == "BINDS" and binds["properties"] == {"actions": ["inhibitor"]}
    assert gene["name"] == "GENEA"
    assert result["graph"]["edges"] == [
        {"source": "Compound:DB01", "target": "Gene:1", "type": "BINDS", "directed": True}
    ]


def test_cypher_returns_the_first_rows_only(client):
    result = cypher(client, "MATCH (g:Gene) RETURN g.name AS name ORDER BY name").json()
    assert [row[0] for row in result["rows"]] == ["GENEA", "GENEB", "GENEC"]
    assert result["truncated"] is True


def test_cypher_paths_and_plain_values(client):
    query = (
        "MATCH p = (:Gene {id: '1'})-[:INTERACTS]-(:Gene {id: '2'}) "
        "RETURN p, length(p) AS hops, date('2026-01-02') AS day"
    )
    path, hops, day = cypher(client, query).json()["rows"][0]
    assert path["kind"] == "path" and [node["name"] for node in path["nodes"]] == ["GENEA", "GENEB"]
    assert (hops, day) == (1, "2026-01-02")


@pytest.mark.parametrize(
    "query, reason",
    [
        ("CREATE (n:Gene {id: 'x'}) RETURN n", "write"),
        ("MATCH (n) DETACH DELETE n", "write"),
        ("MATCH (n RETURN n", "rejected"),
        ("CALL dbms.components()", "procedure"),
    ],
)
def test_cypher_refuses_writes_procedures_and_broken_queries(client, query, reason):
    response = cypher(client, query)
    assert response.status_code == 400
    assert response.json()["detail"]["reason"] == reason
    assert cypher(client, "MATCH (g:Gene) RETURN count(g) AS n").json()["rows"] == [[4]]


def test_cypher_check_reports_unknown_labels_without_running(client):
    response = cypher(client, "MATCH (n:Protein) RETURN n", "/api/cypher/check")
    assert response.status_code == 200
    assert any("Protein" in warning for warning in response.json()["warnings"])


def test_the_read_transaction_refuses_writes_that_pass_the_checks(client, monkeypatch):
    runner = client.app.state.cypher
    monkeypatch.setattr(runner, "check", lambda query: [])
    with pytest.raises(CypherRefused) as refused:
        runner.run("CREATE (:Probe)")
    assert refused.value.reason == "rejected"
    assert runner.run("MATCH (p) WHERE 'Probe' IN labels(p) RETURN count(p)")["rows"] == [[0]]
