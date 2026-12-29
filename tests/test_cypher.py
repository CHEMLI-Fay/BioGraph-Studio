"""Screening of console queries, before Neo4j sees them."""

import pytest

from biograph.api.cypher import CypherRefused, screen, without_explain


@pytest.mark.parametrize(
    "query, reason",
    [
        ("LOAD CSV FROM 'http://example.org/a.csv' AS row RETURN row", "load"),
        ("CALL apoc.load.json('http://example.org') YIELD value RETURN value", "procedure"),
        ("RETURN `apoc`.`text`.join(['a'], '')", "procedure"),
        ("CALL dbms.components()", "procedure"),
        ("CALL db.index.fulltext.queryNodes('names', 'x') YIELD node RETURN node", "procedure"),
        ("CALL gds.graph.list()", "procedure"),
        ("CALL custom.anything()", "procedure"),
        ("USE system SHOW USERS", "admin"),
        ("SHOW DATABASES", "admin"),
        ("  terminate transactions 'neo4j-transaction-1'", "admin"),
    ],
)
def test_refuses_what_reaches_outside_the_graph(query, reason):
    with pytest.raises(CypherRefused) as refused:
        screen(query)
    assert refused.value.reason == reason


@pytest.mark.parametrize(
    "query",
    [
        # Both of these ran against a real Neo4j before the escape was refused: the second
        # returned the body of an internal URL through apoc.load.json.
        r"LO\u0041D CSV FROM 'http://example.org/a.csv' AS row RETURN row",
        r"C\u0041LL \u0061poc.load.json('http://example.org') YIELD value RETURN value",
        # Refused inside a literal too: an escaped quote would move the boundaries the
        # screening blanks, so the text it reads would not be the query Neo4j parses.
        r"MATCH (n) WHERE n.name = '\u0041' RETURN n",
        r"MATCH (n) WHERE n.name = 'a\u0027 RETURN n",
    ],
)
def test_refuses_unicode_escapes_which_neo4j_decodes(query):
    with pytest.raises(CypherRefused) as refused:
        screen(query)
    assert refused.value.reason == "escape"


@pytest.mark.parametrize(
    "query",
    [
        "MATCH (c:Compound)-[:TREATS]->(d:Disease) RETURN c.name, d.name LIMIT 5",
        "CALL db.labels() YIELD label RETURN label",
        "MATCH (n) CALL (n) { RETURN count(*) AS c } RETURN n, c LIMIT 1",
        "MATCH (n) WHERE n.name = 'CALL apoc.load' RETURN n // LOAD CSV in a comment",
        "MATCH (n:Gene) RETURN n.use AS use, n.start AS start",
        "/* SHOW DATABASES */ MATCH (n) RETURN count(n)",
    ],
)
def test_lets_reading_queries_through(query):
    screen(query)


def test_neo4j_messages_read_as_if_the_query_was_sent_alone():
    message = (
        "Invalid input 'RETURN': expected ')' (line 1, column 18 (offset: 17))\n"
        '"EXPLAIN MATCH (n RETURN n"\n'
        "                  ^"
    )
    assert without_explain(message) == (
        "Invalid input 'RETURN': expected ')' (line 1, column 10 (offset: 9))\n"
        '"MATCH (n RETURN n"\n'
        "          ^"
    )
    assert without_explain("Unknown function (line 2, column 5 (offset: 30))") == (
        "Unknown function (line 2, column 5 (offset: 22))"
    )
