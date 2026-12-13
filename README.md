# BioGraph Studio

BioGraph Studio is a biomedical knowledge graph platform built on Neo4j. It connects compounds, genes, diseases, side effects, pathways and anatomy in a single property graph. Users explore it through an Angular web application, and an AI agent can read the graph and propose changes that a human curator must approve before they are applied.

The project is under active development. This README describes the target design and is updated as each phase is completed and validated. Sections marked *planned* are not implemented yet.

## Goals

- Model a large, densely connected domain in Neo4j, using the full range of graph modeling patterns: multiple labels, typed and weighted relationships, relationship properties, hierarchies, self-relationships, reified relationships for evidence and provenance, and change history.
- Apply graph theory on real data: traversals, shortest paths, centrality, community detection, similarity and link prediction (Neo4j Graph Data Science).
- Build a complete application: a REST API, an advanced Angular user interface, authentication with roles and service accounts, object storage for images, and a containerized deployment.
- Provide a LangGraph agent with graph tools (search, read, path finding, proposed writes) that runs on a local model served by Ollama, with human-in-the-loop validation for every write.

## Data

| Source | Content | License |
|---|---|---|
| [Hetionet v1.0](https://github.com/hetio/hetionet) | 11 node types and 24 relationship types integrated from 29 public resources | CC0 1.0 |
| [ChEMBL](https://www.ebi.ac.uk/chembl/) | Chemical structures, bioactivity measurements and mechanisms of action | CC BY-SA 3.0 |

Molecule images are rendered locally from ChEMBL structures with RDKit (*planned*). Raw datasets are not versioned: `biograph-ingest` downloads Hetionet, verifies its SHA-256 checksum and rebuilds the graph from scratch.

## Graph model

The imported graph holds 47,031 nodes and 2,250,197 relationships across 11 labels and 24 relationship patterns.

| Label | Nodes | Label | Nodes |
|---|---:|---|---:|
| Gene | 20,945 | Compound | 1,552 |
| BiologicalProcess | 11,381 | CellularComponent | 1,391 |
| SideEffect | 5,734 | Symptom | 438 |
| MolecularFunction | 2,884 | Anatomy | 402 |
| Pathway | 1,822 | PharmacologicClass | 345 |
| | | Disease | 137 |

Modeling decisions:

- **Stable identity.** Every node is keyed by `id`, the identifier of its source ontology (`DOID:9352`, `DB00331`, an Entrez gene id). A uniqueness constraint per label makes the import idempotent: `MERGE` on `id` either finds the node or creates it, so running the import twice yields the same graph.
- **Derived label.** A gene bound by at least one compound also carries `DrugTarget` (1,689 genes). Multiple labels let a query target a subset without duplicating nodes or adding a boolean property to filter on.
- **Symmetric relationships stored once.** `INTERACTS`, `RESEMBLES` and `COVARIES` describe symmetric facts; they are written in a single direction and read with an undirected pattern. `REGULATES` is genuinely directed and read with an arrow.
- **Qualified relationships.** Evidence lives on the relationship: `similarity` on `RESEMBLES`, `actions` on `BINDS`, `z_score` on compound-gene regulation. Provenance is normalized to a `sources` list on every node and relationship, since the source data alternates between `source` and `sources`.

Indexes: one uniqueness constraint per label on `id`, range indexes on the names people search by (`Compound.name`, `Disease.name`, `Gene.name`) and on `Compound.inchikey`, plus a full-text index over the names of all 11 labels for the search bar and the agent's search tool.

## Architecture (planned)

```mermaid
flowchart LR
    UI[Angular application] -->|OIDC login| KC[Keycloak]
    UI -->|REST + SSE| API[FastAPI backend]
    UI -->|chat + approvals| AG[Agent service<br/>LangGraph]
    AG -->|service account token| API
    AG --> OL[Ollama]
    API --> NEO[(Neo4j + APOC + GDS)]
    API --> PG[(PostgreSQL<br/>proposals, audit)]
    API --> S3[(MinIO<br/>images)]
    AG --> PG
```

Two design rules shape the system:

- The agent never connects to Neo4j directly. It calls the API with its own Keycloak service account and limited scopes, so every action is authenticated, authorized and audited like a human user.
- The agent never writes to the graph directly. Each write becomes a change proposal; the LangGraph run pauses until a curator approves or rejects it in the interface, and only then does the API apply the change.

## Tech stack

| Area | Tools |
|---|---|
| Graph database | Neo4j 5, Cypher, APOC, Graph Data Science |
| Backend | Python, FastAPI, Pydantic, official Neo4j driver |
| Agent | LangGraph, LangChain, Ollama |
| Frontend | Angular, graph visualization library |
| Identity | Keycloak (OpenID Connect, roles, client credentials) |
| Storage | PostgreSQL, MinIO |
| Delivery | Docker, Docker Compose, GitHub Actions, GitHub Container Registry |

## Roadmap

| Phase | Scope | Status |
|---|---|---|
| 0 | Repository setup and Neo4j in Docker Compose | Done |
| 1 | Graph model, constraints, indexes and the Hetionet import | Done |
| 2 | Graph algorithms with Graph Data Science | In progress |
| 3 | Read API with integration tests | Planned |
| 4 | Authentication, roles and service account | Planned |
| 5 | Angular application: search, entity pages, graph explorer | Planned |
| 6 | Molecule images and file storage | Planned |
| 7 | Write workflow: change proposals, review and audit | Planned |
| 8 | Agent with read tools and streamed answers | Planned |
| 9 | Agent writes with human approval | Planned |
| 10 | Analytics dashboards, path finder and Cypher console | Planned |
| 11 | Agent evaluation, observability and CI/CD | Planned |

## Getting started

Requirements: [Docker Desktop](https://www.docker.com/products/docker-desktop/) with Docker Compose v2, [uv](https://docs.astral.sh/uv/), Python 3.12, and about 3 GB of free memory. Neo4j downloads the APOC and Graph Data Science plugins on first start, so the first run needs internet access.

Create the local environment file and set your own password (Windows PowerShell):

```powershell
Copy-Item .env.example .env
```

Start Neo4j and wait until the service is reported as `healthy`:

```powershell
docker compose up -d
docker compose ps
```

Open Neo4j Browser at <http://localhost:7474>, log in as `neo4j` with the password from `.env`, and check that both plugins are loaded:

```cypher
RETURN apoc.version() AS apoc, gds.version() AS gds;
```

Install the Python environment and import the graph. The dataset is 16 MB compressed; the import streams it and takes about 12 minutes:

```powershell
uv sync
uv run biograph-ingest
```

The import is idempotent and self-checking: it ends by comparing, for every label and every relationship pattern, the rows read from the dataset against the rows stored in Neo4j, and exits non-zero on any mismatch. Running it again changes nothing.

Explore the result in the notebook, which covers the graph vocabulary, the schema, degree, direction, paths, metapaths and index behaviour:

```powershell
uv run jupyter lab notebooks/01_graph_fundamentals.ipynb
```

Run the tests and the linter:

```powershell
uv run pytest
uv run ruff check .
```

Stop Neo4j with `docker compose stop`, which frees its memory and keeps the data. `docker compose down -v` deletes the volumes, after which the import has to run again.

### Memory

Neo4j is capped at 1 GB of heap and 512 MB of page cache in `docker-compose.yml`, which fits the dataset on a machine with 8 GB of RAM. On Windows, Docker runs inside a WSL virtual machine whose own limit is set in `%USERPROFILE%\.wslconfig`, not by Compose:

```ini
[wsl2]
memory=3GB

[experimental]
autoMemoryReclaim=dropCache
```
