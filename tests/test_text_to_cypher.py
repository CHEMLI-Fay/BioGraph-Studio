"""Text-to-Cypher with a scripted model and a simulated API: corrections, limits, checks."""

import pytest
from fastapi.testclient import TestClient
from langchain_core.runnables import RunnableLambda

from biograph.agent.graph_api import GraphApiError
from biograph.agent.service import create_app
from biograph.agent.text_to_cypher import (
    CypherDraft,
    CypherNotWritten,
    TextToCypher,
    check_case,
    describe_properties,
    load_cases,
)
from biograph.config import PROJECT_ROOT, Settings
from biograph.llm.prompts import load_prompt

GOOD = "MATCH (d:Disease) RETURN count(d)"


class FakeApi:
    """Refuses queries listed in `refused`, warns about those in `warned`."""

    def __init__(self, refused=(), warned=()):
        self.refused, self.warned = set(refused), set(warned)
        self.checked: list[str] = []
        self.ran: list[str] = []

    def check_cypher(self, query: str) -> list[str]:
        self.checked.append(query)
        if query in self.refused:
            raise GraphApiError("This query would change the graph")
        return ["The label Illness does not exist"] if query in self.warned else []

    def run_cypher(self, query: str) -> dict:
        self.ran.append(query)
        return {"rows": [["Gene", ["id", "name"]], ["Compound", ["name", "id", "inchikey"]]]}


def scripted(*queries: str):
    """A model writing these queries in turn, keeping the messages it was sent."""
    sent: list[list] = []

    def answer(messages):
        sent.append(list(messages))
        return CypherDraft(cypher=queries[len(sent) - 1], explanation="Counts the diseases.")

    return RunnableLambda(answer), sent


def writer(api, model, attempts=3) -> TextToCypher:
    return TextToCypher(api, model, load_prompt("text_to_cypher"), "Labels: Disease", attempts)


def test_a_valid_query_is_returned_at_once():
    api, (model, sent) = FakeApi(), scripted(GOOD + ";")
    result = writer(api, model).generate("How many diseases?", "fr")
    assert result.cypher == GOOD and result.attempts == [] and result.warnings == []
    system, human = sent[0][0].content, sent[0][1].content
    assert "Labels: Disease" in system and "explanation in French" in system
    assert "How many diseases?" in human
    assert api.ran == []


def test_a_refused_query_goes_back_to_the_model():
    bad = "MATCH (d:Disease) DELETE d"
    api, (model, sent) = FakeApi(refused=[bad]), scripted(bad, GOOD)
    result = writer(api, model).generate("How many diseases?")
    assert result.cypher == GOOD
    assert [(a.cypher, a.problem) for a in result.attempts] == [
        (bad, "This query would change the graph")
    ]
    assert "refused this query: This query would change the graph" in sent[1][-1].content


def test_warnings_are_corrected_and_kept_on_the_last_attempt():
    warned = "MATCH (d:Illness) RETURN count(d)"
    api, (model, sent) = FakeApi(warned=[warned]), scripted(warned, warned)
    result = writer(api, model, attempts=2).generate("How many diseases?")
    assert result.cypher == warned
    assert result.warnings == ["The label Illness does not exist"]
    assert len(result.attempts) == 1 and "warned" in sent[1][-1].content


def test_giving_up_after_the_last_refusal():
    bad = "CALL dbms.components()"
    api, (model, _) = FakeApi(refused=[bad]), scripted(bad, bad)
    with pytest.raises(CypherNotWritten) as failed:
        writer(api, model, attempts=2).generate("Which version?")
    assert len(failed.value.attempts) == 2


def test_property_keys_are_read_in_one_query_per_kind():
    api = FakeApi()
    schema = {
        "labels": [{"label": "Gene"}, {"label": "Compound"}],
        "metaedges": [{"type": "BINDS"}],
    }
    text = describe_properties(api, schema)
    assert "Gene: id, name" in text and "Compound: id, inchikey, name" in text
    assert "UNION ALL" in api.ran[0] and "MATCH (n:Compound)" in api.ran[0]
    assert "MATCH ()-[r:BINDS]->()" in api.ran[1]


PATH = {
    "kind": "path",
    "nodes": [{"kind": "node", "name": "Metformin"}, {"kind": "node", "name": "ND1"}],
    "relationships": [],
}


@pytest.mark.parametrize(
    "case, rows, problem",
    [
        ({"value": 137}, [[137]], None),
        ({"value": 137}, [[136]], "expected 137, got 136"),
        ({"value": 137}, [], "expected 137, got None"),
        ({"contains": ["Metformin", "ND1"]}, [[PATH]], None),
        ({"contains": ["Metformin", "APOE"]}, [[PATH]], "missing APOE"),
        ({"min_rows": 2}, [[1]], "expected at least 2 rows, got 1"),
    ],
)
def test_reference_checks(case, rows, problem):
    assert check_case(case, rows) == problem


def test_the_reference_set_checks_every_question():
    cases = load_cases(PROJECT_ROOT / "data" / "eval" / "text_to_cypher.toml")
    assert len(cases) >= 10
    assert all({"value", "contains", "min_rows"} & case.keys() for case in cases)


def test_the_service_writes_a_query_for_viewers(verifier, auth_headers, make_token):
    api, (model, _) = FakeApi(), scripted(GOOD)
    settings = Settings(_env_file=None, langsmith_api_key=None)
    app = create_app(settings, verifier, cypher_builder=lambda: writer(api, model))
    with TestClient(app) as client:
        response = client.post(
            "/agent/cypher", json={"question": "How many?"}, headers=auth_headers
        )
        assert response.status_code == 200
        assert response.json()["cypher"] == GOOD
        nobody = {"Authorization": f"Bearer {make_token(roles=[])}"}
        assert (
            client.post("/agent/cypher", json={"question": "How many?"}, headers=nobody).status_code
            == 403
        )


def test_the_service_reports_a_query_it_could_not_write(verifier, auth_headers):
    bad = "CALL dbms.components()"
    api, (model, _) = FakeApi(refused=[bad]), scripted(bad, bad, bad)
    settings = Settings(_env_file=None, langsmith_api_key=None)
    app = create_app(settings, verifier, cypher_builder=lambda: writer(api, model))
    with TestClient(app) as client:
        response = client.post("/agent/cypher", json={"question": "Version?"}, headers=auth_headers)
    assert response.status_code == 422
    assert response.json()["detail"]["reason"] == "unwritten"
    assert len(response.json()["detail"]["attempts"]) == 3
