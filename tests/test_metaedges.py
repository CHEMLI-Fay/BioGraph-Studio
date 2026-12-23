from biograph.api.repository import metaedge_counts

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
