import pytest

from biograph.analytics import gds


def test_projection_covers_every_relationship_type():
    projection = gds.relationship_projection()
    # The 24 metaedges of Hetionet use 16 relationship types: UPREGULATES, for
    # instance, connects three different label pairs. GDS projects by type.
    assert len(projection) == 16
    assert projection["BINDS"] == {"type": "BINDS", "orientation": "UNDIRECTED"}


def test_only_regulates_keeps_its_direction():
    projection = gds.relationship_projection()
    directed = {name for name, spec in projection.items() if spec["orientation"] == "NATURAL"}
    assert directed == {"REGULATES"}


def test_projection_can_be_narrowed():
    assert set(gds.relationship_projection(["BINDS", "TREATS"])) == {"BINDS", "TREATS"}


def test_projection_rejects_unknown_types():
    with pytest.raises(ValueError, match=r"Unknown relationship types: \['INHIBITS'\]"):
        gds.relationship_projection(["BINDS", "INHIBITS"])


def test_estimate_rejects_procedures_outside_the_allow_list():
    with pytest.raises(ValueError, match="Unknown procedure"):
        gds.estimate(None, "gds.graph.drop", "graph", "neo4j")
