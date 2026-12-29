"""Pure parts of the measurements: how a place becomes a figure, and index naming."""

from biograph.analytics.embeddings import index_name
from biograph.analytics.evaluation import Holdout, Placement, place_in, summarise


def holdout(compound: str = "DB01") -> Holdout:
    return Holdout("DOID:1", "test disease", compound, "Alphamycin")


def test_index_name_follows_the_naming_of_the_constraints():
    assert index_name("Gene") == "gene_structure"
    assert index_name("BiologicalProcess") == "biological_process_structure"


def test_place_in_is_one_based_and_absent_is_not_a_place():
    ranking = [{"compound": {"id": "DB02"}}, {"compound": {"id": "DB01"}}]
    assert place_in(ranking, "DB01") == 2
    assert place_in(ranking, "DB02") == 1
    assert place_in(ranking, "DB09") is None


def test_a_treatment_the_ranking_never_proposed_counts_as_a_miss():
    """Scoring only the cases a method answered would score it on the ones it chose."""
    report = summarise(
        [
            Placement(holdout("DB01"), candidates=10, ranked=1, baseline=5),
            Placement(holdout("DB02"), candidates=30, ranked=None, baseline=60),
        ]
    )
    assert (report["holdouts"], report["diseases"], report["candidates"]) == (2, 1, 20)
    assert report["ranked"] == {
        "found": 1,
        "hits": {10: 1, 50: 1},
        # 1/1 divided by both holdouts, not by the one that came back.
        "reciprocal_rank": 0.5,
        "median_place": 1,
    }
    assert report["baseline"] == {
        "found": 2,
        "hits": {10: 1, 50: 1},
        "reciprocal_rank": (1 / 5 + 1 / 60) / 2,
        "median_place": 32.5,
    }


def test_nothing_measured_reports_nothing_rather_than_dividing_by_zero():
    report = summarise([])
    assert report["holdouts"] == 0
    assert report["ranked"] == {
        "found": 0,
        "hits": {10: 0, 50: 0},
        "reciprocal_rank": 0.0,
        "median_place": None,
    }
