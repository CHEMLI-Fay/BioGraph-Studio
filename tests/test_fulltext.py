from biograph.api.repository import fulltext_query


def test_every_word_becomes_a_required_prefix():
    assert fulltext_query("Breast  canc") == "+breast* +canc*"


def test_lucene_operators_are_escaped():
    assert fulltext_query("gene( [a") == r"+gene\(* +\[a*"
    assert fulltext_query("a:b -c") == r"+a\:b* +\-c*"
