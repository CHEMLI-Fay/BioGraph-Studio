"""Download Hetionet v1.0 and stream it as normalized rows ready for Neo4j.

The file holds 2.25 million relationships. It is parsed incrementally with ijson
so memory stays bounded instead of loading several gigabytes of Python objects.
"""

import bz2
import hashlib
import shutil
import urllib.request
from collections.abc import Iterator
from dataclasses import dataclass
from pathlib import Path
from typing import Any

import ijson

HETIONET_URL = "https://github.com/hetio/hetionet/raw/main/hetnet/json/hetionet-v1.0.json.bz2"
HETIONET_SHA256 = "a342ab57e9073e6c02bb5e109d1f16917e6f933be4e5c77ebbaebfa26b984c19"
FILE_NAME = "hetionet-v1.0.json.bz2"

# Hetionet node kinds mapped to Neo4j labels. Also acts as an allow-list:
# labels are interpolated into Cypher, so only these values may reach a query.
LABELS = {
    "Anatomy": "Anatomy",
    "Biological Process": "BiologicalProcess",
    "Cellular Component": "CellularComponent",
    "Compound": "Compound",
    "Disease": "Disease",
    "Gene": "Gene",
    "Molecular Function": "MolecularFunction",
    "Pathway": "Pathway",
    "Pharmacologic Class": "PharmacologicClass",
    "Side Effect": "SideEffect",
    "Symptom": "Symptom",
}

# Hetionet edge kinds mapped to Neo4j relationship types (same allow-list role).
RELATIONSHIP_TYPES = {
    "associates": "ASSOCIATES",
    "binds": "BINDS",
    "causes": "CAUSES",
    "covaries": "COVARIES",
    "downregulates": "DOWNREGULATES",
    "expresses": "EXPRESSES",
    "includes": "INCLUDES",
    "interacts": "INTERACTS",
    "localizes": "LOCALIZES",
    "palliates": "PALLIATES",
    "participates": "PARTICIPATES",
    "presents": "PRESENTS",
    "regulates": "REGULATES",
    "resembles": "RESEMBLES",
    "treats": "TREATS",
    "upregulates": "UPREGULATES",
}

# Same-label relationships describing a symmetric fact (if A interacts with B, B
# interacts with A). Each is stored once in an arbitrary direction, so its arrow
# means nothing and it must be read without one.
SYMMETRIC_TYPES = frozenset({"COVARIES", "INTERACTS", "RESEMBLES"})

Row = dict[str, Any]


@dataclass(frozen=True)
class Metaedge:
    """A relationship pattern of the schema, e.g. (Compound)-[BINDS]->(Gene)."""

    source_label: str
    rel_type: str
    target_label: str

    def __str__(self) -> str:
        return f"({self.source_label})-[{self.rel_type}]->({self.target_label})"


def download(path: Path) -> Path:
    """Download the dataset once, then verify its checksum on every run."""
    if not path.exists():
        path.parent.mkdir(parents=True, exist_ok=True)
        partial = path.with_name(path.name + ".part")
        with urllib.request.urlopen(HETIONET_URL, timeout=60) as response:
            with partial.open("wb") as out:
                shutil.copyfileobj(response, out)
        partial.replace(path)
    with path.open("rb") as f:
        digest = hashlib.file_digest(f, "sha256").hexdigest()
    if digest != HETIONET_SHA256:
        raise ValueError(f"Checksum mismatch for {path}. Delete the file and run again.")
    return path


def normalize_properties(data: dict[str, Any]) -> dict[str, Any]:
    """Harmonize Hetionet property names and formats.

    Provenance appears either as `source` (string) or `sources` (list); both
    become a `sources` list so queries do not need to handle two shapes.
    """
    props = dict(data)
    sources = list(props.pop("sources", []))
    if "source" in props:
        sources.append(props.pop("source"))
    if sources:
        props["sources"] = sources
    if "inchikey" in props:
        props["inchikey"] = props["inchikey"].removeprefix("InChIKey=")
    return props


def iter_nodes(path: Path) -> Iterator[tuple[str, Row]]:
    """Yield (label, row) for every node, where row = {id, properties}."""
    for node in _stream(path, "nodes.item"):
        label = _label(node["kind"])
        node_id = str(node["identifier"])
        props = normalize_properties(node.get("data", {}))
        props.update(id=node_id, name=node["name"])
        yield label, {"id": node_id, "properties": props}


def iter_edges(path: Path) -> Iterator[tuple[Metaedge, Row]]:
    """Yield (metaedge, row) for every edge, where row = {source, target, properties}."""
    for edge in _stream(path, "edges.item"):
        source_kind, source_id = edge["source_id"]
        target_kind, target_id = edge["target_id"]
        rel_type = RELATIONSHIP_TYPES.get(edge["kind"])
        if rel_type is None:
            raise ValueError(f"Unknown Hetionet edge kind: {edge['kind']!r}")
        metaedge = Metaedge(_label(source_kind), rel_type, _label(target_kind))
        yield (
            metaedge,
            {
                "source": str(source_id),
                "target": str(target_id),
                "properties": normalize_properties(edge.get("data", {})),
            },
        )


def _stream(path: Path, prefix: str) -> Iterator[dict[str, Any]]:
    # use_float: ijson returns Decimal by default, which the Neo4j driver rejects.
    with bz2.open(path, "rb") as f:
        yield from ijson.items(f, prefix, use_float=True)


def _label(kind: str) -> str:
    try:
        return LABELS[kind]
    except KeyError:
        raise ValueError(f"Unknown Hetionet node kind: {kind!r}") from None
