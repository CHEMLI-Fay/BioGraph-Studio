"""Curation: the queries that store, apply and refuse a change proposal."""

import pytest

from biograph.api.curation import apply_query, exists_query, is_directed, pattern, reject_query
from biograph.api.models import ProposalKind


def test_symmetric_types_have_no_meaningful_direction():
    assert is_directed("TREATS")
    assert not is_directed("INTERACTS")
    assert not is_directed("RESEMBLES")


def test_a_removal_of_a_symmetric_relationship_matches_either_way():
    query = apply_query(ProposalKind.REMOVE, "Gene", "Gene", "INTERACTS")
    assert "(source)-[relationship:INTERACTS]-(target)" in query
    assert "->" not in query.split("RETURN")[0]


def test_a_removal_of_a_directed_relationship_keeps_the_arrow():
    query = apply_query(ProposalKind.REMOVE, "Compound", "Disease", "TREATS")
    assert "MATCH (source)-[relationship:TREATS]->(target) DELETE relationship" in query


def test_an_addition_merges_the_relationship_and_marks_where_it_came_from():
    query = apply_query(ProposalKind.ADD, "Compound", "Disease", "TREATS")
    assert "MERGE (source)-[relationship:TREATS]->(target)" in query
    assert "ON CREATE SET relationship.source = 'curation'" in query
    assert "relationship.proposal = proposal.id" in query


def test_only_a_pending_proposal_is_applied_or_refused():
    """Matching the status in the statement is what makes a second review a no-op."""
    for query in (
        apply_query(ProposalKind.ADD, "Compound", "Disease", "TREATS"),
        apply_query(ProposalKind.REMOVE, "Compound", "Disease", "TREATS"),
        reject_query(),
    ):
        assert "MATCH (proposal:ChangeProposal {id: $proposal, status: 'pending'})" in query


def test_approving_records_the_reviewer_and_the_time():
    query = apply_query(ProposalKind.ADD, "Compound", "Disease", "TREATS")
    assert "SET proposal.status = 'approved'" in query
    assert "proposal.reviewed_by = $reviewer" in query
    assert "proposal.reviewed_at = datetime()" in query


def test_refusing_changes_the_graph_in_no_way():
    query = reject_query()
    assert "proposal.status = 'rejected'" in query
    assert "MERGE" not in query and "DELETE" not in query and "CREATE" not in query


def test_the_state_of_the_graph_is_read_before_a_proposal_is_stored():
    query = exists_query("Compound", "Disease", "TREATS")
    assert "MATCH (source:Compound {id: $source}), (target:Disease {id: $target})" in query
    assert "EXISTS { (source)-[relationship:TREATS]->(target) } AS linked" in query


@pytest.mark.parametrize(
    "builder",
    [
        lambda label, rel: exists_query(label, "Disease", rel),
        lambda label, rel: apply_query(ProposalKind.ADD, label, "Disease", rel),
    ],
)
def test_only_labels_and_types_of_the_import_reach_cypher(builder):
    """A proposal read back from the graph is checked again before it is interpolated."""
    with pytest.raises(ValueError):
        builder("Compound) DETACH DELETE (n", "TREATS")
    with pytest.raises(ValueError):
        builder("Compound", "TREATS|PALLIATES")


def test_timestamps_leave_as_text():
    """Neo4j dates do not survive the response model; ISO 8601 strings do."""
    query = reject_query()
    assert "created_at: toString(proposal.created_at)" in query
    assert "reviewed_at: toString(proposal.reviewed_at)" in query


def test_the_pattern_names_both_ends_and_the_relationship():
    assert pattern("TREATS", True) == "(source)-[relationship:TREATS]->(target)"
    assert pattern("TREATS", False) == "(source)-[relationship:TREATS]-(target)"
