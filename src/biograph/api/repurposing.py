"""Drug repurposing candidates, scored from the shape of the paths that support them.

A candidate is a compound connected to a disease by a path whose shape carries a
pharmacological argument: it binds a gene the disease involves, it resembles a known
treatment, it treats a similar disease, or it pushes a gene in the direction opposite
to the disease. Each shape is a metapath, named as in Hetionet (CbGaD reads
Compound-binds-Gene-associates-Disease).

The scoring is deliberately simple and explainable: a degree-weighted path count per
metapath, normalized, then summed. It is not a trained model and makes no clinical
claim; it ranks hypotheses a curator can read and check.

Query text is built from METAPATHS alone, never from a request, because labels and
relationship types cannot be Cypher parameters.
"""

from collections.abc import Mapping, Sequence
from dataclasses import dataclass
from typing import Any

# Compounds already connected to the disease by one of these types are not hypotheses.
KNOWN_TREATMENT_TYPES = "TREATS|PALLIATES"
# Intermediate entities reported as evidence for one metapath.
EXAMPLES_PER_METAPATH = 3
# Candidates read per metapath before the scores are merged. A compound ranked far
# down every metapath cannot reach the top of the merged ranking.
CANDIDATES_PER_METAPATH = 50


@dataclass(frozen=True)
class Metapath:
    """One path shape between a compound and a disease.

    The relationships are matched without a direction: the labels at both ends pin
    the orientation the dataset uses, and writing the arrow would only make the
    query depend on the import direction.
    """

    key: str
    description: str
    compound_type: str
    middle_label: str
    disease_type: str


METAPATHS: tuple[Metapath, ...] = (
    Metapath(
        key="CbGaD",
        description="Binds a gene associated with the disease",
        compound_type="BINDS",
        middle_label="Gene",
        disease_type="ASSOCIATES",
    ),
    Metapath(
        key="CrCtD",
        description="Resembles a compound that treats the disease",
        compound_type="RESEMBLES",
        middle_label="Compound",
        disease_type="TREATS",
    ),
    Metapath(
        key="CtDrD",
        description="Treats a disease that resembles this one",
        compound_type="TREATS",
        middle_label="Disease",
        disease_type="RESEMBLES",
    ),
    Metapath(
        key="CdGuD",
        description="Lowers a gene the disease raises",
        compound_type="DOWNREGULATES",
        middle_label="Gene",
        disease_type="UPREGULATES",
    ),
    Metapath(
        key="CuGdD",
        description="Raises a gene the disease lowers",
        compound_type="UPREGULATES",
        middle_label="Gene",
        disease_type="DOWNREGULATES",
    ),
)


def metapath_query(metapath: Metapath) -> str:
    """Cypher returning the compounds this metapath connects to a disease.

    A path through a hub counts for less: the weight of an intermediate entity is
    1 / sqrt(degree), so a gene wired to half the graph adds little, while a gene
    with few neighbours makes the link specific. Weights are summed per compound,
    which rewards several independent paths of the same shape.

    The pattern is written from the disease outwards so the planner starts at the
    index on its id: written from the compound, it scans every compound instead.
    """
    return (
        f"MATCH (d:Disease {{id: $disease}})-[:{metapath.disease_type}]-"
        f"(mid:{metapath.middle_label})-[:{metapath.compound_type}]-(c:Compound) "
        f"WHERE mid <> c AND mid <> d "
        f"WITH d, c, mid, 1.0 / sqrt(COUNT {{ (mid)--() }}) AS weight "
        f"ORDER BY weight DESC "
        f"WITH d, c, sum(weight) AS score, count(*) AS paths, "
        f"collect(mid.name)[0..$examples] AS examples "
        # Checked per compound rather than per path: the same answer, far fewer lookups.
        f"WHERE NOT EXISTS {{ (c)-[:{KNOWN_TREATMENT_TYPES}]-(d) }} "
        f"RETURN c.id AS id, c.name AS name, score, paths, examples "
        f"ORDER BY score DESC, name LIMIT $candidates"
    )


def rank_candidates(
    results: Mapping[str, Sequence[Mapping[str, Any]]], limit: int
) -> list[dict[str, Any]]:
    """Merge the per-metapath rows into one ranking.

    Each metapath is normalized to its own best candidate before the scores are
    added, because the metapaths have very different path counts: without it, the
    densest shape would decide the whole ranking. A compound supported by several
    shapes therefore outranks one supported by a single shape, however dense.
    """
    descriptions = {metapath.key: metapath.description for metapath in METAPATHS}
    candidates: dict[str, dict[str, Any]] = {}
    for key, rows in results.items():
        best = max((row["score"] for row in rows), default=0.0)
        if best <= 0:
            continue
        for row in rows:
            candidate = candidates.setdefault(
                row["id"],
                {
                    "compound": {"label": "Compound", "id": row["id"], "name": row["name"]},
                    "score": 0.0,
                    "evidence": [],
                },
            )
            normalized = row["score"] / best
            candidate["score"] += normalized
            candidate["evidence"].append(
                {
                    "metapath": key,
                    "description": descriptions.get(key, key),
                    "paths": row["paths"],
                    "score": normalized,
                    "examples": row["examples"],
                }
            )
    ranked = sorted(candidates.values(), key=lambda row: (-row["score"], row["compound"]["name"]))
    for candidate in ranked:
        candidate["evidence"].sort(key=lambda row: (-row["score"], row["metapath"]))
    return ranked[:limit]
