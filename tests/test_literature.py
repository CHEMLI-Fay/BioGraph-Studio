"""Literature passages: parsing the sources, finding mentions, fusing rankings, the tool."""

import json

import httpx2
import pytest

from biograph.agent.graph_api import GraphApi
from biograph.agent.tools import create_tools
from biograph.api.repository import fuse, passage_words
from biograph.ingest.literature import MentionFinder, parse_definitions, parse_pubmed, patient
from biograph.service_account import ServiceAccountAuth

TOKEN_URL = "http://keycloak.test/token"

OBO = """format-version: 1.2

[Term]
id: DOID:10652
name: Alzheimer's disease
def: "A dementia that results in progressive memory loss." [url:http://example.org]

[Term]
id: DOID:9352
name: type 2 diabetes mellitus
def: "A \\"diabetes mellitus\\" characterized by insulin resistance." []

[Typedef]
id: part_of
def: "Not a term." []
"""

PUBMED = """<?xml version="1.0"?>
<PubmedArticleSet>
  <PubmedArticle>
    <MedlineCitation>
      <PMID>111</PMID>
      <Article>
        <Journal><JournalIssue><PubDate><Year>2021</Year></PubDate></JournalIssue>
          <Title>Neurology Reviews</Title></Journal>
        <ArticleTitle>Metformin in <i>Alzheimer's disease</i></ArticleTitle>
        <Abstract>
          <AbstractText Label="BACKGROUND">Metformin binds PRKAB1.</AbstractText>
          <AbstractText Label="CONCLUSION">It may slow decline.</AbstractText>
        </Abstract>
      </Article>
    </MedlineCitation>
  </PubmedArticle>
  <PubmedArticle>
    <MedlineCitation><PMID>222</PMID><Article><ArticleTitle>No abstract</ArticleTitle>
    </Article></MedlineCitation>
  </PubmedArticle>
</PubmedArticleSet>
"""


def test_definitions_are_read_for_the_wanted_terms_only():
    definitions = parse_definitions(OBO, {"DOID:9352", "part_of"})
    assert definitions == {
        "DOID:9352": 'A "diabetes mellitus" characterized by insulin resistance.'
    }


def test_abstracts_keep_their_sections_and_skip_articles_without_one():
    [passage] = parse_pubmed(PUBMED)
    assert passage.id == "PMID:111"
    assert passage.title == "Metformin in Alzheimer's disease"
    assert passage.text == "Background: Metformin binds PRKAB1. Conclusion: It may slow decline."
    assert (passage.year, passage.journal) == (2021, "Neurology Reviews")
    assert passage.url == "https://pubmed.ncbi.nlm.nih.gov/111/"


def test_mentions_match_names_ignoring_case_and_symbols_exactly():
    finder = MentionFinder(
        [
            ("Disease", "DOID:9352", "type 2 diabetes mellitus"),
            ("Disease", "DOID:9351", "diabetes mellitus"),
            ("Compound", "DB00331", "Metformin"),
            ("Gene", "5564", "PRKAB1"),
            ("Gene", "1", "AD"),
        ]
    )
    text = "metformin lowers glucose in Type 2 Diabetes Mellitus through PRKAB1 in AD; prkab1"
    assert finder.find(text) == {"Compound:DB00331", "Disease:DOID:9352", "Gene:5564"}


def test_rankings_are_fused_by_reciprocal_rank():
    assert fuse([["a", "b", "c"], ["c", "a"]]) == ["a", "c", "b"]
    assert fuse([]) == []


def test_passage_words_drop_short_words_and_syntax():
    assert passage_words('Why does "metformin" (AMPK) help?') == "why does metformin ampk help"


def test_rate_limited_batches_are_retried(monkeypatch):
    monkeypatch.setattr("biograph.ingest.literature.time.sleep", lambda seconds: None)
    calls = []

    def embed(texts):
        calls.append(texts)
        if len(calls) == 1:
            raise RuntimeError("429 RESOURCE_EXHAUSTED")
        return [[0.1] for _ in texts]

    assert patient(embed)(["a"]) == [[0.1]]
    assert len(calls) == 2
    with pytest.raises(ValueError):
        patient(lambda texts: (_ for _ in ()).throw(ValueError("bad input")))(["a"])


def literature_api(seen: list[dict]) -> GraphApi:
    def answer(request: httpx2.Request) -> httpx2.Response:
        if str(request.url) == TOKEN_URL:
            return httpx2.Response(200, json={"access_token": "token", "expires_in": 300})
        seen.append(json.loads(request.content))
        passage = {
            "id": "PMID:111",
            "source": "PubMed",
            "title": "Metformin in Alzheimer's disease",
            "text": "Metformin binds PRKAB1. " * 100,
            "url": "https://pubmed.ncbi.nlm.nih.gov/111/",
            "year": 2021,
            "journal": "Neurology Reviews",
            "mentions": ["Compound:DB00331"],
        }
        return httpx2.Response(200, json=[passage])

    auth = ServiceAccountAuth(TOKEN_URL, "biograph-agent", "test-secret")
    return GraphApi("http://api.test", auth, httpx2.MockTransport(answer))


def run_search(embed_query, **args):
    seen: list[dict] = []
    tools = {tool.name: tool for tool in create_tools(literature_api(seen), embed_query)}
    call = {"type": "tool_call", "id": "call-1", "name": "search_literature", "args": args}
    return tools["search_literature"].invoke(call), seen


def test_literature_tool_cites_passages_and_sends_the_embedding():
    message, [body] = run_search(lambda text: [0.5, 0.5], query="metformin and dementia")
    assert message.content.startswith(
        "[[Passage:PMID:111]] Metformin in Alzheimer's disease (Neurology Reviews, 2021): "
    )
    assert message.content.endswith(" ...")
    assert body == {
        "text": "metformin and dementia",
        "vector": [0.5, 0.5],
        "entity": None,
        "limit": 5,
    }
    assert message.artifact["nodes"] == [
        {"label": "Passage", "id": "PMID:111", "name": "Metformin in Alzheimer's disease"}
    ]


def test_literature_tool_searches_by_words_when_embedding_fails():
    def failing(text):
        raise RuntimeError("429 quota")

    message, [body] = run_search(failing, query="metformin", entity="Compound:DB00331")
    assert body["vector"] is None
    assert body["entity"] == "Compound:DB00331"
    assert "[[Passage:PMID:111]]" in message.content
