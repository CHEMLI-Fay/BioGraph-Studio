"""HTTP endpoints. Validation lives in the signatures, queries in the repository.

Endpoints are plain `def` functions on purpose: the Neo4j driver used here is
blocking, and FastAPI runs synchronous endpoints in a thread pool, so a slow
query never blocks the event loop serving other requests.
"""

from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Query, Request

from biograph.api.auth import Role, get_principal, require_role
from biograph.api.curation import AlreadyReviewed, ChangeNotNeeded, UnknownPattern
from biograph.api.cypher import CypherRunner
from biograph.api.models import (
    ChangeProposal,
    CommunityComposition,
    ComponentSummary,
    CypherCheck,
    CypherQuery,
    CypherResult,
    DegreeDistribution,
    Direction,
    Entity,
    Label,
    Metric,
    NeighborPage,
    Passage,
    PassageQuery,
    Path,
    Principal,
    ProposalRequest,
    ProposalStatus,
    RankedEntity,
    RelationshipType,
    RepurposingResult,
    ReviewRequest,
    Schema,
    SearchHit,
)
from biograph.api.repository import GraphRepository

# Every endpoint below requires a valid token granting at least the viewer role.
router = APIRouter(prefix="/api", dependencies=[Depends(require_role(Role.VIEWER))])


def get_repository(request: Request) -> GraphRepository:
    return request.app.state.repository


def get_cypher(request: Request) -> CypherRunner:
    return request.app.state.cypher


Repository = Annotated[GraphRepository, Depends(get_repository)]
Cypher = Annotated[CypherRunner, Depends(get_cypher)]
Limit = Annotated[int, Query(ge=1, le=100, description="Maximum number of results")]
# Curators propose a change; administrators are the only ones who can apply it.
Curator = Annotated[Principal, Depends(require_role(Role.CURATOR))]
Admin = Annotated[Principal, Depends(require_role(Role.ADMIN))]


def not_found(label: Label, entity_id: str) -> HTTPException:
    return HTTPException(status_code=404, detail=f"No {label} with id {entity_id!r}")


@router.get("/me", response_model=Principal, summary="Identity and roles of the caller")
def me(principal: Annotated[Principal, Depends(get_principal)]) -> Principal:
    return principal


@router.get("/schema", response_model=Schema, summary="Labels and relationship patterns")
def schema(repository: Repository) -> dict:
    return repository.schema()


@router.get("/search", response_model=list[SearchHit], summary="Search entities by name")
def search(
    repository: Repository,
    q: Annotated[str, Query(min_length=2, max_length=100, description="Words to match")],
    label: Label | None = None,
    limit: Limit = 20,
) -> list[dict]:
    if not q.split():
        raise HTTPException(status_code=422, detail="The query must contain a word")
    return repository.search(q, label, limit)


@router.get(
    "/entities/{label}/{entity_id}",
    response_model=Entity,
    summary="An entity with a summary of its relationships",
)
def entity(repository: Repository, label: Label, entity_id: str) -> dict:
    result = repository.entity(label, entity_id)
    if result is None:
        raise not_found(label, entity_id)
    return result


@router.get(
    "/entities/{label}/{entity_id}/neighbors",
    response_model=NeighborPage,
    summary="One page of an entity's neighbours, most important first",
)
def neighbors(
    repository: Repository,
    label: Label,
    entity_id: str,
    direction: Direction = Direction.BOTH,
    rel_type: RelationshipType | None = None,
    neighbor_label: Label | None = None,
    limit: Limit = 25,
    offset: Annotated[int, Query(ge=0, le=100_000)] = 0,
) -> dict:
    result = repository.neighbors(
        label, entity_id, direction, rel_type, neighbor_label, limit, offset
    )
    if result is None:
        raise not_found(label, entity_id)
    return result


@router.get("/paths", response_model=list[Path], summary="Shortest paths between two entities")
def paths(
    repository: Repository,
    source_label: Label,
    source_id: str,
    target_label: Label,
    target_id: str,
    max_hops: Annotated[int, Query(ge=1, le=4, description="Longest path to consider")] = 3,
    limit: Limit = 10,
) -> list[dict]:
    if (source_label, source_id) == (target_label, target_id):
        raise HTTPException(status_code=422, detail="Source and target must differ")
    result = repository.paths((source_label, source_id), (target_label, target_id), max_hops, limit)
    if result is None:
        raise HTTPException(status_code=404, detail="Source or target entity not found")
    return result


@router.get(
    "/rankings", response_model=list[RankedEntity], summary="Entities ranked by a graph metric"
)
def rankings(
    repository: Repository,
    metric: Metric = Metric.PAGERANK,
    label: Label | None = None,
    limit: Limit = 20,
) -> list[dict]:
    return repository.rankings(metric, label, limit)


@router.get(
    "/analytics/degrees",
    response_model=DegreeDistribution,
    summary="Degree distribution in logarithmic bins",
)
def degrees(repository: Repository, label: Label | None = None) -> dict:
    return repository.degrees(label)


@router.get(
    "/analytics/components",
    response_model=ComponentSummary,
    summary="Connected components written by the analysis",
)
def components(repository: Repository, label: Label | None = None) -> dict:
    return repository.components(label)


@router.get(
    "/analytics/communities",
    response_model=CommunityComposition,
    summary="Louvain communities and the labels they gather",
)
def communities(repository: Repository) -> dict:
    return repository.communities()


@router.post(
    "/cypher",
    response_model=CypherResult,
    summary="Run a read-only Cypher query",
    description="Refused with a 400 when the query could write, reaches outside the graph "
    "or does not parse. Returns at most API_CYPHER_MAX_ROWS rows.",
)
def run_cypher(body: CypherQuery, cypher: Cypher) -> dict:
    return cypher.run(body.query)


@router.post(
    "/cypher/check",
    response_model=CypherCheck,
    summary="Check a Cypher query without running it",
)
def check_cypher(body: CypherQuery, cypher: Cypher) -> dict:
    return {"warnings": cypher.check(body.query)}


@router.get(
    "/entities/{label}/{entity_id}/passages",
    response_model=list[Passage],
    summary="Literature passages that mention an entity",
)
def entity_passages(
    repository: Repository,
    label: Label,
    entity_id: str,
    limit: Annotated[int, Query(ge=1, le=50)] = 20,
) -> list[dict]:
    return repository.passages_of(label, entity_id, limit)


@router.post(
    "/passages/search",
    response_model=list[Passage],
    summary="Search the literature passages by words and, with a vector, by meaning",
)
def search_passages(body: PassageQuery, repository: Repository, request: Request) -> list[dict]:
    dimensions = request.app.state.embedding_dimensions
    if body.vector is not None and len(body.vector) != dimensions:
        raise HTTPException(422, f"The vector must have {dimensions} dimensions")
    return repository.search_passages(body.text, body.vector, body.entity, body.limit)


@router.get(
    "/repurposing/{disease_id}",
    response_model=RepurposingResult,
    summary="Compounds a disease could be treated with, ranked by the paths that support them",
)
def repurposing(
    repository: Repository,
    disease_id: str,
    limit: Annotated[int, Query(ge=1, le=50)] = 10,
) -> dict:
    result = repository.repurposing(disease_id, limit)
    if result is None:
        raise not_found(Label("Disease"), disease_id)
    return result


# Curation: proposals from curators, applied to the graph only once an administrator approves.


@router.get(
    "/proposals",
    response_model=list[ChangeProposal],
    summary="Change proposals, newest first, with who asked for them and what became of them",
)
def proposals(
    repository: Repository,
    status: ProposalStatus | None = None,
    limit: Limit = 50,
) -> list[dict]:
    return repository.proposals(status, limit)


@router.post(
    "/proposals",
    response_model=ChangeProposal,
    status_code=201,
    summary="Propose a relationship to add or to remove (curators and administrators)",
)
def propose(body: ProposalRequest, curator: Curator, repository: Repository) -> dict:
    try:
        proposal = repository.propose(
            body.kind, body.type, body.source, body.target, body.reason, curator.username
        )
    except UnknownPattern as error:
        raise HTTPException(422, str(error)) from error
    except ChangeNotNeeded as error:
        raise HTTPException(409, str(error)) from error
    if proposal is None:
        raise HTTPException(404, "One of the entities does not exist")
    return proposal


@router.post(
    "/proposals/{proposal_id}/approve",
    response_model=ChangeProposal,
    summary="Apply a proposal to the graph and record the approval (administrators only)",
)
def approve(proposal_id: UUID, body: ReviewRequest, admin: Admin, repository: Repository) -> dict:
    return _review(repository, str(proposal_id), True, admin.username, body.note)


@router.post(
    "/proposals/{proposal_id}/reject",
    response_model=ChangeProposal,
    summary="Refuse a proposal and record the refusal (administrators only)",
)
def reject(proposal_id: UUID, body: ReviewRequest, admin: Admin, repository: Repository) -> dict:
    return _review(repository, str(proposal_id), False, admin.username, body.note)


def _review(
    repository: GraphRepository, proposal_id: str, approve: bool, reviewer: str, note: str
) -> dict:
    try:
        proposal = repository.review(proposal_id, approve, reviewer, note)
    except (AlreadyReviewed, ChangeNotNeeded) as error:
        raise HTTPException(409, str(error)) from error
    if proposal is None:
        raise HTTPException(404, f"No change proposal with id {proposal_id!r}")
    return proposal
