"""Repurposing: the metapath queries that are built, and the ranking they feed."""

from biograph.api.repurposing import METAPATHS, metapath_query, rank_candidates


def row(entity_id: str, name: str, score: float, paths: int = 1) -> dict:
    return {"id": entity_id, "name": name, "score": score, "paths": paths, "examples": [name]}


def test_metapath_query_pins_both_ends_without_an_arrow():
    """Labels pin the orientation, so the pattern must not depend on the import direction."""
    query = metapath_query(METAPATHS[0])
    assert "(d:Disease {id: $disease})-[:ASSOCIATES]-(mid:Gene)-[:BINDS]-(c:Compound)" in query
    assert "->" not in query and "<-" not in query


def test_metapath_query_leaves_out_the_known_treatments():
    for metapath in METAPATHS:
        assert "NOT EXISTS { (c)-[:TREATS|PALLIATES]-(d) }" in metapath_query(metapath)


def test_metapath_keys_are_unique():
    assert len({metapath.key for metapath in METAPATHS}) == len(METAPATHS)


def test_each_metapath_is_normalized_to_its_own_best():
    """A metapath whose scores are ten times larger must not weigh ten times more."""
    ranked = rank_candidates(
        {
            "CbGaD": [row("C1", "First", 50.0), row("C2", "Second", 25.0)],
            "CrCtD": [row("C2", "Second", 0.5)],
        },
        limit=10,
    )
    scores = {candidate["compound"]["id"]: candidate["score"] for candidate in ranked}
    # First leads its own metapath (1.0); Second holds half of it plus all of the other.
    assert scores == {"C2": 1.5, "C1": 1.0}
    assert [candidate["compound"]["id"] for candidate in ranked] == ["C2", "C1"]


def test_evidence_carries_the_description_and_the_path_count():
    ranked = rank_candidates({"CbGaD": [row("C1", "First", 2.0, paths=7)]}, limit=10)
    evidence = ranked[0]["evidence"][0]
    assert evidence["metapath"] == "CbGaD"
    assert evidence["description"] == "Binds a gene associated with the disease"
    assert evidence["paths"] == 7
    assert evidence["score"] == 1.0
    assert ranked[0]["compound"] == {"label": "Compound", "id": "C1", "name": "First"}


def test_evidence_is_ordered_by_contribution():
    ranked = rank_candidates(
        {
            "CbGaD": [row("C1", "First", 1.0), row("C2", "Second", 4.0)],
            "CrCtD": [row("C1", "First", 1.0)],
        },
        limit=10,
    )
    first = next(c for c in ranked if c["compound"]["id"] == "C1")
    assert [evidence["metapath"] for evidence in first["evidence"]] == ["CrCtD", "CbGaD"]


def test_an_empty_metapath_is_skipped():
    ranked = rank_candidates({"CbGaD": [], "CrCtD": [row("C1", "First", 1.0)]}, limit=10)
    assert len(ranked) == 1
    assert [evidence["metapath"] for evidence in ranked[0]["evidence"]] == ["CrCtD"]


def test_the_limit_cuts_the_ranking_not_the_evidence():
    ranked = rank_candidates(
        {"CbGaD": [row(f"C{i}", f"Name {i}", float(10 - i)) for i in range(5)]}, limit=2
    )
    assert [candidate["compound"]["id"] for candidate in ranked] == ["C0", "C1"]
