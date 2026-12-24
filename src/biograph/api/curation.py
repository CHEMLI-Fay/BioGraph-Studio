"""Change proposals: a curator proposes a relationship, an administrator applies it.

The graph is read-only to everyone, including curators. A correction is stored as a
`:ChangeProposal` node and changes nothing until an administrator approves it; approving
applies the write and records who approved it, in one transaction. The proposals are the
audit trail: they keep the author, the reviewer, the times and the outcome of every
change ever asked for, applied or not.

Query text is built from the enumerations of labels and relationship types, never from a
request, because neither can be a Cypher parameter.
"""

from biograph.api.models import Label, ProposalKind, ProposalStatus, RelationshipType
from biograph.ingest.hetionet import SYMMETRIC_TYPES

# Relationships written this way carry where they came from, so curation stays visible
# in the graph itself and can be told apart from the import.
CURATION_SOURCE = "curation"


class ChangeNotNeeded(Exception):
    """The graph already holds the relationship, or does not hold it any more."""


class UnknownPattern(Exception):
    """No relationship of this type joins those two kinds of entity in the graph.

    A curator corrects the data, not the model: proposing a kind of link the import
    never produced would add a pattern the schema view, the explorer legend and the
    metapaths know nothing about.
    """


class AlreadyReviewed(Exception):
    """The proposal has been approved or rejected already, and is not pending."""


# The shape every endpoint returns a proposal in.
PROPOSAL = """{
  id: proposal.id, kind: proposal.kind, type: proposal.type,
  reason: proposal.reason, status: proposal.status,
  created_by: proposal.created_by, created_at: toString(proposal.created_at),
  reviewed_by: proposal.reviewed_by, reviewed_at: toString(proposal.reviewed_at),
  review_note: proposal.review_note,
  source: {label: proposal.source_label, id: proposal.source_id, name: proposal.source_name},
  target: {label: proposal.target_label, id: proposal.target_id, name: proposal.target_name}
}"""


def pattern(relationship_type: str, directed: bool) -> str:
    """The relationship between the two ends, matched as the dataset stores it.

    Symmetric types (`INTERACTS`, `RESEMBLES`, `COVARIES`) have an arbitrary arrow, so a
    removal matches them in either direction; every other type is matched as proposed,
    where the arrow carries meaning and the reverse relationship is a different fact.
    """
    arrow = "->" if directed else "-"
    return f"(source)-[relationship:{relationship_type}]{arrow}(target)"


def is_directed(relationship_type: str) -> bool:
    return relationship_type not in SYMMETRIC_TYPES


def exists_query(source_label: str, target_label: str, relationship_type: str) -> str:
    """Whether both entities exist and whether the relationship is already there.

    Checked before a proposal is stored, so a curator is told at once that the
    relationship already exists, or that there is nothing to remove.
    """
    source, target = Label(source_label), Label(target_label)
    relationship = RelationshipType(relationship_type)
    return (
        f"MATCH (source:{source} {{id: $source}}), (target:{target} {{id: $target}}) "
        f"RETURN source.name AS source_name, target.name AS target_name, "
        f"EXISTS {{ {pattern(relationship, is_directed(relationship))} }} AS linked"
    )


def apply_query(kind: ProposalKind, source_label: str, target_label: str, rel_type: str) -> str:
    """Apply an approved proposal and mark it, in one statement.

    The proposal is matched as pending, so a second approval of the same proposal
    changes nothing and returns no row. Adding is a MERGE, which is idempotent if the
    relationship appeared meanwhile, and only a relationship this approval creates is
    marked as coming from curation.
    """
    source, target = Label(source_label), Label(target_label)
    relationship = RelationshipType(rel_type)
    write = (
        f"MERGE {pattern(relationship, True)} "
        f"ON CREATE SET relationship.source = '{CURATION_SOURCE}', "
        f"relationship.proposal = proposal.id"
        if kind is ProposalKind.ADD
        else f"MATCH {pattern(relationship, is_directed(relationship))} DELETE relationship"
    )
    return (
        f"MATCH (proposal:ChangeProposal {{id: $proposal, status: '{ProposalStatus.PENDING}'}}) "
        f"MATCH (source:{source} {{id: proposal.source_id}}), "
        f"(target:{target} {{id: proposal.target_id}}) "
        f"{write} "
        f"SET proposal.status = '{ProposalStatus.APPROVED}', "
        f"proposal.reviewed_by = $reviewer, proposal.reviewed_at = datetime(), "
        f"proposal.review_note = $note "
        f"RETURN {PROPOSAL} AS proposal"
    )


def reject_query() -> str:
    """Record a refusal. The proposal is matched as pending, so it is reviewed once."""
    return (
        f"MATCH (proposal:ChangeProposal {{id: $proposal, status: '{ProposalStatus.PENDING}'}}) "
        f"SET proposal.status = '{ProposalStatus.REJECTED}', proposal.reviewed_by = $reviewer, "
        f"proposal.reviewed_at = datetime(), proposal.review_note = $note "
        f"RETURN {PROPOSAL} AS proposal"
    )
