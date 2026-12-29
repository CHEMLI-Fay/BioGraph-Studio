"""Request enumerations and response models: the contract of the HTTP API."""

from datetime import datetime
from enum import StrEnum
from typing import Any, Literal

from pydantic import BaseModel, Field

from biograph.ingest.hetionet import LABELS, RELATIONSHIP_TYPES

# Built from the import allow-lists, so the API accepts exactly the labels and
# relationship types that exist in the graph. FastAPI rejects any other value
# with a 422 before a query is built, and lists the valid ones in the OpenAPI docs.
Label = StrEnum("Label", {label: label for label in sorted(LABELS.values())})
RelationshipType = StrEnum(
    "RelationshipType", {rel: rel for rel in sorted(RELATIONSHIP_TYPES.values())}
)


class Direction(StrEnum):
    OUTGOING = "out"
    INCOMING = "in"
    BOTH = "both"


class Metric(StrEnum):
    PAGERANK = "pagerank"


class EntityRef(BaseModel):
    """The minimum needed to display an entity and link to it."""

    label: str
    id: str
    name: str


class RelationshipSummary(BaseModel):
    type: str
    direction: Direction
    neighbor_label: str
    count: int


class Entity(EntityRef):
    labels: list[str]
    properties: dict[str, Any]
    degree: int
    relationships: list[RelationshipSummary]


class Neighbor(BaseModel):
    relationship_type: str
    direction: Direction
    relationship_properties: dict[str, Any]
    entity: EntityRef
    # The PageRank the page is ordered by, so a view can rank what it drew without asking again.
    importance: float


class NeighborPage(BaseModel):
    total: int
    limit: int
    offset: int
    items: list[Neighbor]


class SearchHit(EntityRef):
    score: float


class PathStep(BaseModel):
    """The relationship between two consecutive nodes of a path, read from the first one."""

    type: str
    direction: Direction


class Path(BaseModel):
    length: int
    nodes: list[EntityRef]
    relationships: list[PathStep] = Field(
        description="relationships[i] links nodes[i] to nodes[i + 1]"
    )


class RankedEntity(EntityRef):
    score: float


class LabelCount(BaseModel):
    label: str
    count: int


class MetaedgeCount(BaseModel):
    source: str
    type: str
    target: str
    count: int


class Schema(BaseModel):
    labels: list[LabelCount]
    metaedges: list[MetaedgeCount]


class DegreeBin(BaseModel):
    min: int
    max: int
    count: int = Field(description="Nodes whose degree lies between min and max")


class DegreeDistribution(BaseModel):
    nodes: int
    isolated: int = Field(description="Nodes without any relationship")
    median: int
    mean: float
    max: int
    bins: list[DegreeBin] = Field(
        description="Bin 0 holds degree 0, then each bin is twice as wide as the previous one"
    )


class ComponentSummary(BaseModel):
    components: int = Field(description="Weakly connected components of the whole graph")
    largest: int = Field(description="Nodes in the largest component")
    nodes: int = Field(description="Nodes in scope: one label, or every node")
    in_largest: int = Field(description="Nodes in scope that belong to the largest component")


class Community(BaseModel):
    id: int
    size: int
    labels: list[LabelCount]
    members: list[EntityRef] = Field(
        default_factory=list, description="Its most central entities, by PageRank"
    )


class CommunityComposition(BaseModel):
    communities: list[Community] = Field(
        description="Louvain communities of more than one node, largest first"
    )
    singletons: int = Field(description="Communities of a single node")


class FamilyComposition(BaseModel):
    """The same shape as the communities, from a different question.

    A community gathers entities connected to each other. A family gathers entities whose
    neighbourhoods look alike, which puts two genes wired to the same kinds of thing in
    one family even when nothing connects them.
    """

    families: list[Community] = Field(
        description="K-means families over the structural embeddings, largest first"
    )
    singletons: int = Field(description="Families of a single node")


class SimilarEntity(BaseModel):
    entity: EntityRef
    score: float = Field(
        description="Similarity of the two structural embeddings on Neo4j's normalised "
        "cosine scale, (1 + cosine) / 2: 1 is the same neighbourhood, 0.5 is unrelated"
    )
    importance: float = Field(description="PageRank of the entity, 0 before the analysis has run")
    connections: list[str] = Field(
        description="Relationship types linking the two entities directly. Empty is the "
        "usual case and the interesting one: alike in how they are wired, unconnected"
    )


class SimilarEntities(BaseModel):
    comparable: bool = Field(
        description="False when the entity carries no vector: it has no relationship to "
        "compare, or `biograph analyze` has not run"
    )
    items: list[SimilarEntity] = Field(description="Nearest entities of the same type, first")


class Health(BaseModel):
    status: str
    neo4j: str


class CypherQuery(BaseModel):
    query: str = Field(min_length=1, max_length=5000, description="One Cypher statement")


class CypherEdge(BaseModel):
    source: str = Field(description="Label:id of the start entity")
    target: str
    type: str
    directed: bool


class CypherGraph(BaseModel):
    """The entities met in the rows, and the relationships returned between them."""

    nodes: list[EntityRef]
    edges: list[CypherEdge]


class CypherCheck(BaseModel):
    warnings: list[str] = Field(description="Neo4j's remarks, such as an unknown label")


class CypherResult(CypherCheck):
    columns: list[str]
    rows: list[list[Any]] = Field(
        description="Entities as {kind: node, label, id, name}, relationships as "
        "{kind: relationship, type, properties}, paths as {kind: path, nodes, relationships}"
    )
    truncated: bool = Field(description="More rows exist than the ones returned")
    elapsed_ms: int
    graph: CypherGraph


class Passage(BaseModel):
    """A passage of the literature: a Disease Ontology definition or a PubMed abstract."""

    id: str = Field(description="PMID:<number> for an abstract, the disease id for a definition")
    source: str = Field(description="PubMed or Disease Ontology")
    title: str
    text: str
    url: str
    year: int | None = None
    journal: str | None = None
    mentions: list[str] = Field(description="Entities the passage names, as Label:id")


class PassageQuery(BaseModel):
    text: str = Field(min_length=3, max_length=500, description="A question or a claim")
    vector: list[float] | None = Field(
        None, description="The embedding of the text, made by the assistant service"
    )
    entity: str | None = Field(
        None, max_length=200, pattern=r"^[A-Za-z]+:.+$", description="Only passages naming it"
    )
    limit: int = Field(5, ge=1, le=20)


class MetapathEvidence(BaseModel):
    """What one path shape contributes to a candidate's score."""

    metapath: str = Field(description="Metapath abbreviation, as used in Hetionet")
    description: str = Field(description="The argument the shape carries, in words")
    paths: int = Field(description="Paths of this shape between the compound and the disease")
    score: float = Field(
        description="Degree-weighted path count, divided by the best of this metapath"
    )
    examples: list[str] = Field(description="Intermediate entities, the most specific first")


class RepurposingCandidate(BaseModel):
    compound: EntityRef
    score: float = Field(description="Sum of the normalized metapath scores")
    evidence: list[MetapathEvidence]


class RepurposingResult(BaseModel):
    disease: EntityRef
    known_treatments: int = Field(
        description="Compounds already treating or palliating the disease, left out of the ranking"
    )
    candidates: list[RepurposingCandidate]


class Principal(BaseModel):
    """The caller identified by a verified access token."""

    subject: str
    username: str
    roles: list[str]


# User administration. The application roles, from the narrowest: each includes the ones before.
AppRole = Literal["viewer", "curator", "admin"]


class ManagedUser(BaseModel):
    """A person's account as an administrator sees it. Service accounts are not listed."""

    id: str
    username: str
    first_name: str
    last_name: str
    email: str | None
    enabled: bool
    role: AppRole | None
    created: datetime


class NewUser(BaseModel):
    username: str = Field(pattern=r"^[a-z0-9][a-z0-9._-]{2,31}$")
    first_name: str = Field(min_length=1, max_length=60)
    last_name: str = Field(min_length=1, max_length=60)
    email: str = Field(max_length=254, pattern=r"^[^@\s]+@[^@\s]+\.[^@\s]+$")
    role: AppRole = "viewer"


class RoleChange(BaseModel):
    role: AppRole


class EnabledChange(BaseModel):
    enabled: bool


class TemporaryPassword(BaseModel):
    """Shown once to the administrator; Keycloak asks for a new password at the first sign-in."""

    temporary_password: str


class CreatedUser(TemporaryPassword):
    user: ManagedUser
