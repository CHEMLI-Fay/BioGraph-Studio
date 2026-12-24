"""Pure functions that turn query rows into API responses."""

from biograph.api.repository import (
    community_composition,
    component_summary,
    degree_distribution,
    metaedge_counts,
)

KNOWN = {"Anatomy", "Compound", "Gene", "Pathway", "BiologicalProcess"}


def row(rel_type: str, count: int, start: str | None = None, end: str | None = None) -> dict:
    data = {"relationshipType": rel_type, "count": count}
    if start:
        data["startLabel"] = start
    if end:
        data["endLabel"] = end
    return data


def test_metaedges_are_resolved_from_the_side_with_a_single_label():
    rows = [
        row("PARTICIPATES", 10),
        row("PARTICIPATES", 10, start="Gene"),
        row("PARTICIPATES", 7, end="BiologicalProcess"),
        row("PARTICIPATES", 3, end="Pathway"),
        row("UPREGULATES", 5, start="Anatomy"),
        row("UPREGULATES", 2, start="Compound"),
        row("UPREGULATES", 7, end="Gene"),
        # Extra labels outside the dataset labels are ignored.
        row("UPREGULATES", 1, end="DrugTarget"),
    ]
    metaedges, ambiguous = metaedge_counts(rows, KNOWN)
    assert ambiguous == []
    assert sorted((m["source"], m["type"], m["target"], m["count"]) for m in metaedges) == [
        ("Anatomy", "UPREGULATES", "Gene", 5),
        ("Compound", "UPREGULATES", "Gene", 2),
        ("Gene", "PARTICIPATES", "BiologicalProcess", 7),
        ("Gene", "PARTICIPATES", "Pathway", 3),
    ]


def test_types_with_several_labels_on_both_ends_are_left_to_a_scan():
    rows = [
        row("LINKS", 2, start="Gene"),
        row("LINKS", 2, start="Compound"),
        row("LINKS", 3, end="Anatomy"),
        row("LINKS", 1, end="Pathway"),
    ]
    assert metaedge_counts(rows, KNOWN) == ([], ["LINKS"])


def test_degrees_fall_in_bins_that_double_in_width():
    rows = [
        {"degree": d, "nodes": n} for d, n in [(0, 2), (1, 1), (3, 4), (2, 1), (9, 1), (1000, 1)]
    ]
    result = degree_distribution(rows)
    assert [(b["min"], b["max"], b["count"]) for b in result["bins"]] == [
        (0, 0, 2),
        (1, 1, 1),
        (2, 3, 5),
        (4, 7, 0),
        (8, 15, 1),
        (16, 31, 0),
        (32, 63, 0),
        (64, 127, 0),
        (128, 255, 0),
        (256, 511, 0),
        (512, 1023, 1),
    ]
    assert sum(b["count"] for b in result["bins"]) == result["nodes"] == 10


def test_degree_summary_takes_the_lower_median():
    rows = [{"degree": d, "nodes": 1} for d in (1, 2, 3, 10)]
    result = degree_distribution(rows)
    assert (result["median"], result["mean"], result["max"], result["isolated"]) == (2, 4.0, 10, 0)
    assert degree_distribution([])["bins"] == []


def test_components_are_scoped_to_a_label_against_the_global_largest():
    rows = [
        {"component": 1, "label": "Gene", "count": 5},
        {"component": 1, "label": "Compound", "count": 4},
        {"component": 2, "label": "Gene", "count": 6},
        {"component": 3, "label": "Gene", "count": 1},
    ]
    assert component_summary(rows, None) == {
        "components": 3,
        "largest": 9,
        "nodes": 16,
        "in_largest": 9,
    }
    assert component_summary(rows, "Gene") == {
        "components": 3,
        "largest": 9,
        "nodes": 12,
        "in_largest": 5,
    }


def test_communities_of_one_node_are_only_counted():
    rows = [
        {"community": 7, "label": "Gene", "count": 2},
        {"community": 7, "label": "Compound", "count": 3},
        {"community": 4, "label": "Disease", "count": 9},
        {"community": 8, "label": "Gene", "count": 1},
        {"community": 9, "label": "Anatomy", "count": 1},
    ]
    members = {7: [{"label": "Compound", "id": "DB1", "name": "Metformin"}]}
    assert community_composition(rows, members) == {
        "communities": [
            # A community without central members of its own comes back with none.
            {"id": 4, "size": 9, "labels": [{"label": "Disease", "count": 9}], "members": []},
            {
                "id": 7,
                "size": 5,
                "labels": [{"label": "Compound", "count": 3}, {"label": "Gene", "count": 2}],
                "members": [{"label": "Compound", "id": "DB1", "name": "Metformin"}],
            },
        ],
        "singletons": 2,
    }
