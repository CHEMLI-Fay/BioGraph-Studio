"""Insight readings: how facts become the lines the model reads, and the service route.

A scripted model stands in for the provider, so nothing here needs a key, a network or a
database. What is checked is the part that can silently go wrong: the figures and names
put in front of the model, the refusal of facts that do not match a task, and the answers
the route gives when the provider fails.
"""

import pytest
from fastapi.testclient import TestClient
from langchain_core.runnables import RunnableLambda
from pydantic import ValidationError

from biograph.agent.insight import (
    MAX_COMMUNITIES,
    NAMES_PROMPT,
    TASKS,
    BriefingFacts,
    CommunityFacts,
    CommunityName,
    CommunityNames,
    HypothesisFacts,
    Insight,
    InsightWriter,
    OverviewFacts,
    PathFacts,
    describe,
    describe_communities,
)
from biograph.agent.service import CommunityRequest, InsightRequest, create_app
from biograph.config import Settings
from biograph.llm.prompts import load_prompt

ENTITY = {
    "label": "Compound",
    "id": "DB00331",
    "name": "Metformin",
    "labels": ["Compound"],
    "properties": {"name": "Metformin", "inchikey": "XZWYZXLIPXDOLR", "source": "DrugBank"},
    "degree": 140,
    "relationships": [
        {"type": "BINDS", "direction": "out", "neighbor_label": "Gene", "count": 12},
        {"type": "TREATS", "direction": "out", "neighbor_label": "Disease", "count": 3},
        {"type": "CAUSES", "direction": "out", "neighbor_label": "SideEffect", "count": 125},
    ],
}

PATH = {
    "length": 2,
    "nodes": [
        {"label": "Compound", "id": "DB00331", "name": "Metformin"},
        {"label": "Gene", "id": "5563", "name": "PRKAA2"},
        {"label": "Disease", "id": "DOID:9351", "name": "diabetes mellitus"},
    ],
    "relationships": [
        {"type": "BINDS", "direction": "out"},
        {"type": "ASSOCIATES", "direction": "in"},
    ],
}

CANDIDATE = {
    "compound": {"label": "Compound", "id": "DB00564", "name": "Carbamazepine"},
    "score": 1.25,
    "evidence": [
        {
            "metapath": "CbGaD",
            "description": "binds a gene associated with the disease",
            "paths": 42,
            "score": 0.9,
            "examples": ["SCN1A", "SCN2A"],
        },
        {
            "metapath": "CrCtD",
            "description": "resembles a compound that treats the disease",
            "paths": 3,
            "score": 0.35,
            "examples": ["Phenytoin"],
        },
    ],
}

OVERVIEW = {
    "scope": "Gene",
    "graph": {
        "labels": [{"label": "Gene", "count": 20945}, {"label": "Compound", "count": 1552}],
        "metaedges": [
            {"source": "Gene", "type": "INTERACTS", "target": "Gene", "count": 147164},
            {"source": "Compound", "type": "CAUSES", "target": "SideEffect", "count": 138944},
        ],
    },
    "degrees": {
        "nodes": 20945,
        "isolated": 7,
        "median": 31,
        "mean": 95.6,
        "max": 7456,
        "bins": [{"min": 0, "max": 0, "count": 7}],
    },
    "components": {"components": 2, "largest": 46000, "nodes": 20945, "in_largest": 20938},
    "communities": {
        "communities": [
            {"id": 1, "size": 4212, "labels": [{"label": "Gene", "count": 4212}]},
            {"id": 2, "size": 900, "labels": [{"label": "Compound", "count": 900}]},
        ],
        "singletons": 11,
    },
    "top": [{"label": "Gene", "id": "7157", "name": "TP53", "score": 0.004}],
}

READING = Insight(
    headline="Metformin is wired to side effects more than to treatments",
    points=["It causes 125 recorded side effects.", "It binds 12 genes."],
    caution="These counts reflect what was reported, not what was measured.",
)


def scripted(answer: Insight = READING):
    """A model returning this reading, keeping the messages it was sent."""
    sent: list[list] = []

    def answer_with(messages):
        sent.append(messages)
        return answer

    return RunnableLambda(answer_with), sent


def writer(model, namer=None) -> InsightWriter:
    prompts = {task: load_prompt(f"insight_{task}") for task in TASKS}
    prompts[NAMES_PROMPT] = load_prompt(NAMES_PROMPT)
    return InsightWriter(model, namer or model, prompts)


def facts(payload: dict):
    return InsightRequest.model_validate({"facts": payload}).facts


# What the model is given to read.


def test_a_briefing_names_the_entity_and_its_heaviest_relationships():
    text = describe(facts({"task": "briefing", "entity": ENTITY}))
    assert "Entity: Metformin" in text
    assert "Type: Compound" in text
    assert "Relationships: 140 in total" in text
    # Heaviest first, whatever the order they arrived in, and the arrow shows the direction.
    assert text.index("CAUSES") < text.index("BINDS") < text.index("TREATS")
    assert "-> CAUSES SideEffect: 125" in text
    # The name is already a line of its own; the identifier is not repeated as a property.
    assert "inchikey: XZWYZXLIPXDOLR" in text
    assert "Properties: name" not in text


def test_a_briefing_keeps_the_lines_short_when_an_entity_has_many_kinds_of_relationship():
    many = dict(ENTITY, relationships=ENTITY["relationships"] * 7)  # 21 kinds
    text = describe(facts({"task": "briefing", "entity": many}))
    assert "and 9 other kinds of relationship" in text


def test_a_path_is_written_step_by_step_with_the_stored_direction():
    text = describe(facts({"task": "path", "path": PATH}))
    assert "Path of 2 steps, from Metformin (Compound) to diabetes mellitus (Disease)" in text
    assert "1. Metformin (Compound) -[BINDS]-> PRKAA2 (Gene)" in text
    assert "2. PRKAA2 (Gene) <-[ASSOCIATES]- diabetes mellitus (Disease)" in text


def test_a_hypothesis_states_its_rank_its_score_and_every_metapath():
    text = describe(
        facts(
            {
                "task": "hypothesis",
                "disease": "epilepsy syndrome",
                "known_treatments": 24,
                "rank": 2,
                "candidate": CANDIDATE,
            }
        )
    )
    assert "Disease: epilepsy syndrome" in text
    assert "Compounds already treating it in the graph: 24" in text
    assert "Candidate: Carbamazepine, ranked 2, score 1.250" in text
    assert "CbGaD (binds a gene associated with the disease): 42 paths" in text
    assert "through SCN1A, SCN2A" in text
    assert "CrCtD" in text


def test_an_overview_reads_the_figures_of_the_view():
    text = describe(facts({"task": "overview", **OVERVIEW}))
    assert "Scope: Gene" in text
    assert "22\u202f497 entities of 2 types, 286\u202f108 relationships of 2 patterns" in text
    assert "median 31, mean 95.6" in text
    # The share in the largest component is computed, not asked of the model.
    assert "100.0% of the 20\u202f945 entities in scope" in text
    assert "2 of more than one entity, 11 of a single entity" in text
    assert "community of 4\u202f212 entities: 4\u202f212 Gene" in text
    assert "Gene INTERACTS Gene: 147\u202f164" in text
    assert "Most central entities in scope: TP53" in text


def test_an_overview_of_the_whole_graph_says_so():
    whole = dict(OVERVIEW, scope=None, top=[])
    text = describe(facts({"task": "overview", **whole}))
    assert "Scope: the whole graph" in text
    assert "Most central" not in text


# Facts that do not match a task are refused before any model call.


@pytest.mark.parametrize(
    "payload",
    [
        {"task": "briefing", "path": PATH},
        {"task": "path", "entity": ENTITY},
        {"task": "wonder", "entity": ENTITY},
        {"task": "hypothesis", "disease": "x", "known_treatments": -1, "rank": 1},
    ],
)
def test_facts_that_do_not_match_their_task_are_refused(payload):
    with pytest.raises(ValidationError):
        facts(payload)


# The writer: one prompt per task, filled with the facts and the language.


def test_the_writer_sends_the_facts_and_the_language_of_the_interface():
    model, sent = scripted()
    reading = writer(model).write(facts({"task": "briefing", "entity": ENTITY}), "fr")
    assert reading == READING
    system, human = sent[0]
    assert "Write in French" in system.text
    assert "Entity: Metformin" in human.text
    # The facts are the only thing the model is told; no question is appended.
    assert human.text.strip().startswith("Facts:")


def test_the_writer_uses_the_prompt_of_the_task():
    model, sent = scripted()
    hypothesis = {
        "task": "hypothesis",
        "disease": "epilepsy syndrome",
        "known_treatments": 24,
        "rank": 1,
        "candidate": CANDIDATE,
    }
    writer(model).write(facts(hypothesis), "en")
    assert "repurposing candidate" in sent[0][0].text


def test_the_writer_accepts_a_provider_that_returns_a_dictionary():
    model, _ = scripted(READING.model_dump())
    assert writer(model).write(facts({"task": "path", "path": PATH})) == READING


def test_every_task_has_a_prompt_that_takes_the_facts_and_the_language():
    for task in TASKS:
        prompt = load_prompt(f"insight_{task}")
        assert set(prompt.template.input_variables) == {"facts", "language"}
        assert prompt.version >= 1


# The service route.


def service(verifier, model) -> TestClient:
    settings = Settings(_env_file=None, langsmith_api_key=None)
    return TestClient(create_app(settings, verifier, insight_builder=lambda: writer(model)))


def test_the_service_reads_a_view_for_viewers(verifier, auth_headers, make_token):
    model, _ = scripted()
    with service(verifier, model) as client:
        body = {"facts": {"task": "briefing", "entity": ENTITY}, "language": "fr"}
        response = client.post("/agent/insight", json=body, headers=auth_headers)
        assert response.status_code == 200
        assert response.json() == READING.model_dump()
        nobody = {"Authorization": f"Bearer {make_token(roles=[])}"}
        assert client.post("/agent/insight", json=body, headers=nobody).status_code == 403


def test_the_service_refuses_facts_it_cannot_read(verifier, auth_headers):
    model, sent = scripted()
    with service(verifier, model) as client:
        body = {"facts": {"task": "path", "path": {"length": 0, "nodes": [], "relationships": []}}}
        # A path without steps is rejected by the body, so the model is never called.
        assert client.post("/agent/insight", json=body, headers=auth_headers).status_code == 422
    assert sent == []


def test_the_service_reports_a_provider_that_failed(verifier, auth_headers):
    def refuse(_messages):
        raise RuntimeError("quota exhausted")

    with service(verifier, RunnableLambda(refuse)) as client:
        body = {"facts": {"task": "path", "path": PATH}}
        response = client.post("/agent/insight", json=body, headers=auth_headers)
    assert response.status_code == 503
    assert response.json()["detail"]["reason"] == "unavailable"


# Naming the communities the Louvain method found.

COMMUNITIES = {
    "communities": [
        {
            "id": 31,
            "size": 4212,
            "labels": [{"label": "Gene", "count": 3000}, {"label": "Pathway", "count": 1212}],
            "members": [
                {"label": "Gene", "id": "7157", "name": "TP53"},
                {"label": "Pathway", "id": "PC7_1", "name": "Cell cycle"},
            ],
        },
        {
            "id": 7,
            "size": 900,
            "labels": [{"label": "Compound", "count": 900}],
            "members": [],
        },
    ]
}

NAMED = CommunityNames(
    communities=[
        CommunityName(rank=1, name="Cell cycle control", summary="Genes driving division."),
        CommunityName(rank=2, name="Small molecules", summary="Compounds without a theme."),
    ]
)


def communities(payload: dict = COMMUNITIES) -> CommunityFacts:
    return CommunityRequest.model_validate({"facts": payload}).facts


def test_communities_are_written_with_their_mix_and_their_central_members():
    text = describe_communities(communities())
    assert "Community 1: 4\u202f212 entities (3\u202f000 Gene, 1\u202f212 Pathway)" in text
    assert "most central: TP53 (Gene), Cell cycle (Pathway)" in text
    # A community whose members are unknown is still named, from its mix alone.
    assert "Community 2: 900 entities (900 Compound)" in text
    assert text.count("most central") == 1


def test_naming_refuses_an_empty_list_and_more_than_one_answer_can_hold():
    with pytest.raises(ValidationError):
        communities({"communities": []})
    with pytest.raises(ValidationError):
        communities({"communities": COMMUNITIES["communities"] * MAX_COMMUNITIES})


def test_names_come_back_in_order_and_a_name_for_an_unsent_community_is_dropped():
    answer = CommunityNames(
        communities=[
            CommunityName(rank=2, name="Small molecules", summary="Compounds."),
            CommunityName(rank=9, name="Invented", summary="A community never sent."),
            CommunityName(rank=1, name="Cell cycle control", summary="Genes."),
        ]
    )
    model, sent = scripted(answer)
    named = writer(model, model).name_communities(communities(), "fr")
    assert [name.rank for name in named.communities] == [1, 2]
    assert named.communities[0].name == "Cell cycle control"
    assert "Write the names and the sentences in French" in sent[0][0].text


def test_the_service_names_communities_for_viewers(verifier, auth_headers, make_token):
    model, _ = scripted(NAMED)
    with service(verifier, model) as client:
        body = {"facts": COMMUNITIES}
        response = client.post("/agent/communities", json=body, headers=auth_headers)
        assert response.status_code == 200
        assert response.json() == NAMED.model_dump()
        nobody = {"Authorization": f"Bearer {make_token(roles=[])}"}
        assert client.post("/agent/communities", json=body, headers=nobody).status_code == 403


def test_a_reading_holds_what_the_interface_shows_and_every_task_is_reachable():
    assert set(Insight.model_fields) == {"headline", "points", "caution"}
    tasks = {BriefingFacts, PathFacts, HypothesisFacts, OverviewFacts}
    assert {model.model_fields["task"].annotation.__args__[0] for model in tasks} == set(TASKS)
