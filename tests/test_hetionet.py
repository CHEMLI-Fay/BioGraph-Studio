import bz2
import json

import pytest

from biograph.ingest import hetionet
from biograph.ingest.hetionet import Metaedge


def write_dataset(path, nodes, edges):
    with bz2.open(path, "wt", encoding="utf-8") as f:
        json.dump({"nodes": nodes, "edges": edges}, f)
    return path


def test_normalize_merges_source_fields_and_cleans_inchikey():
    props = hetionet.normalize_properties(
        {"source": "Bgee", "sources": ["DrugBank"], "inchikey": "InChIKey=ABC-DEF"}
    )
    assert props == {"sources": ["DrugBank", "Bgee"], "inchikey": "ABC-DEF"}


def test_normalize_does_not_mutate_input():
    data = {"source": "Bgee"}
    hetionet.normalize_properties(data)
    assert data == {"source": "Bgee"}


def test_streams_map_labels_types_ids_and_floats(tmp_path):
    path = write_dataset(
        tmp_path / "graph.json.bz2",
        nodes=[
            {"kind": "Compound", "identifier": "DB00201", "name": "Caffeine", "data": {}},
            {"kind": "Gene", "identifier": 5345, "name": "SERPINF2", "data": {"source": "Entrez"}},
        ],
        edges=[
            {
                "source_id": ["Compound", "DB00201"],
                "target_id": ["Gene", 5345],
                "kind": "upregulates",
                "data": {"z_score": 6.084},
            }
        ],
    )

    assert list(hetionet.iter_nodes(path))[1] == (
        "Gene",
        {"id": "5345", "properties": {"id": "5345", "name": "SERPINF2", "sources": ["Entrez"]}},
    )
    [(metaedge, row)] = hetionet.iter_edges(path)
    assert metaedge == Metaedge("Compound", "UPREGULATES", "Gene")
    assert row == {"source": "DB00201", "target": "5345", "properties": {"z_score": 6.084}}
    assert type(row["properties"]["z_score"]) is float


def test_rejects_unknown_node_kind(tmp_path):
    path = write_dataset(tmp_path / "g.json.bz2", [{"kind": "Protein", "identifier": 1}], [])
    with pytest.raises(ValueError, match="Unknown Hetionet node kind"):
        list(hetionet.iter_nodes(path))


def test_rejects_unknown_edge_kind(tmp_path):
    edge = {"source_id": ["Gene", 1], "target_id": ["Gene", 2], "kind": "inhibits"}
    path = write_dataset(tmp_path / "g.json.bz2", [], [edge])
    with pytest.raises(ValueError, match="Unknown Hetionet edge kind"):
        list(hetionet.iter_edges(path))


def test_download_rejects_corrupted_file(tmp_path):
    path = tmp_path / hetionet.FILE_NAME
    path.write_bytes(b"not the dataset")
    with pytest.raises(ValueError, match="Checksum mismatch"):
        hetionet.download(path)
