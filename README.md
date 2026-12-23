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

Molecule images are rendered locally from ChEMBL structures with RDKit (*planned*). Raw datasets are not versioned: `biograph ingest` downloads Hetionet, verifies its SHA-256 checksum and rebuilds the graph from scratch.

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

## Graph algorithms

`biograph analyze` runs three algorithms from Neo4j Graph Data Science on the whole graph and stores the results as node properties:

| Property | Algorithm | Measured result |
|---|---|---|
| `pagerank` | PageRank | converges after 89 iterations (the library default of 20 stops before the scores settle) |
| `component` | Weakly connected components | one component of 45,158 nodes (96%) and 1,873 isolated nodes |
| `community` | Louvain | 9 communities of more than one node, modularity 0.34 |

GDS computes on a projection, an in-memory copy of the graph. Two decisions shape it:

- **Orientation.** Only `REGULATES` is projected as directed. Every other type is projected as undirected, which GDS stores as two arcs, so the projection holds 4,234,722 arcs for 2,250,197 stored relationships. Projecting symmetric relationships as stored would hide half of every neighbourhood from PageRank.
- **Lifecycle.** A projection holds server heap until it is dropped. `biograph.analytics.gds.projection` is a context manager that always drops it, and each run first estimates the memory it needs. The whole run takes about 30 seconds within Neo4j's 1 GB heap.

The second notebook shows the main lesson. Over every relationship type, PageRank ranks organs first, because 402 anatomy nodes carry 726,000 expression relationships: it measures how much data exists about a node (Spearman correlation with degree: 0.97). On a projection restricted to compounds, genes and diseases, the same algorithm ranks diseases first. The projection defines the question.

## HTTP API

A read-only FastAPI service serves the graph to the web application and, later, to the agent. Interactive documentation is generated at `/docs`; its Authorize button accepts an access token.

| Endpoint | Returns |
|---|---|
| `GET /health` | API and database status (503 when Neo4j is unreachable), public |
| `GET /api/me` | Identity and roles of the caller |
| `GET /api/schema` | Node counts per label and relationship counts per pattern |
| `GET /api/search?q=` | Entities whose name matches every word as a prefix |
| `GET /api/entities/{label}/{id}` | An entity, its properties and a summary of its relationships |
| `GET /api/entities/{label}/{id}/neighbors` | One page of neighbours, most important first, filterable by type, direction and label |
| `GET /api/paths` | Every shortest path between two entities, up to four hops |
| `GET /api/rankings` | Entities ranked by PageRank, optionally for one label |

Design decisions:

- **Layers.** Routes validate input, `GraphRepository` holds every Cypher query, Pydantic models define the response contract.
- **Allow-listed identifiers.** Labels and relationship types cannot be Cypher parameters, so they are interpolated into queries. They arrive as enumerations generated from the import mapping: FastAPI rejects any other value with a 422 before a query is built, and lists the valid values in the documentation.
- **Bounded queries.** Every query runs in a read transaction with a server-side timeout (10 s by default, `API_QUERY_TIMEOUT_SECONDS`). A timeout becomes a 504, an unreachable database a 503. Path searches are capped at four hops.
- **Stable pagination.** Neighbours are ordered by PageRank, then id, so consecutive pages never skip or repeat a row.
- **Honest direction.** For symmetric relationships (`INTERACTS`, `RESEMBLES`, `COVARIES`) the API reports the direction as `both`, since their stored arrow is arbitrary.
- **Search input.** Free text becomes a Lucene query where each word must match as a prefix (`breast canc` finds "breast cancer"); Lucene operators typed by a user are escaped instead of raising a parse error.

Measured on the full graph with a warm cache: searches, entity pages, paths and rankings answer in 0.04 to 0.9 s, and a page of neighbours of the densest node (23,879 relationships) in 0.33 s. The schema endpoint scans every relationship on its first call (about 6 s) and is cached for the life of the process.

## Authentication

Keycloak authenticates people and machines and issues signed access tokens; the API never sees a password and only verifies tokens. The realm is versioned in [config/keycloak/biograph-realm.json](config/keycloak/biograph-realm.json) and imported on first start. Secrets appear in it as `${...}` placeholders that Keycloak resolves from `.env`.

| Element | Configuration |
|---|---|
| Roles | `viewer`, `curator`, `admin`, as composite realm roles: `admin` includes `curator`, which includes `viewer` |
| `biograph-web` | Public client for the Angular application: authorization code flow with PKCE (S256), redirects limited to `http://localhost:4200`, password grant disabled |
| `biograph-agent` | Confidential client with a service account only (client credentials), granted `viewer` |
| Demo users | `demo-viewer`, `demo-curator`, `demo-admin`, sharing the password `BIOGRAPH_DEMO_PASSWORD` |

Every `/api` endpoint requires a token granting at least `viewer`; `GET /api/me` returns the identity and roles the token carries.

Design decisions:

- **Stateless verification.** Each request checks the RS256 signature against the realm's public keys, then the issuer, the audience, the expiry and the subject. Keys are fetched from the JWKS endpoint, cached, and fetched again when a token names an unknown key, so a key rotation needs no restart. The algorithm is pinned, which rejects unsigned tokens and HMAC tokens forged with the public key.
- **Audience.** An audience mapper on each client adds `biograph-api` to its tokens. A token the realm issued for another application is rejected.
- **Least privilege.** Full scope is disabled on both clients: a token carries only the roles its client is allowed to carry, whatever the account holds. Tokens of the agent can never exceed `viewer`.
- **Status codes.** A missing or invalid token gets a 401 with `WWW-Authenticate: Bearer`, a missing role a 403. When the signing keys cannot be fetched the API answers 503, since the token itself may be valid. `/health` stays public for container health checks.
- **Stable issuer.** `KC_HOSTNAME` fixes the issuer to `http://localhost:8080/realms/biograph` for tokens requested from the host or from another container, while the API container fetches keys over the internal network (`AUTH_JWKS_URL`).

Verified against a running Keycloak: a client credentials token of the agent is accepted; a user login through the authorization code flow with PKCE yields a token whose roles include the expanded composites; a wrong PKCE verifier, a tampered token, a missing token, a wrong client secret and the password grant are all rejected; recreating Keycloak with new keys is picked up by the running API. Unit tests cover the same rules with locally signed tokens, without Keycloak.

Keycloak runs in development mode with an embedded H2 database: its state is rebuilt from the realm file whenever the container is recreated. A production setup would add HTTPS and an external database.

## Architecture

Neo4j, the import, the graph algorithms, the read API and Keycloak exist today; the other components are planned.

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
| 2 | Graph algorithms with Graph Data Science | Done |
| 3 | Read API with integration tests | Done |
| 4 | Authentication, roles and service account | Done |
| 5 | Angular application: search, entity pages, graph explorer | Planned |
| 6 | Molecule images and file storage | Planned |
| 7 | Write workflow: change proposals, review and audit | Planned |
| 8 | Agent with read tools and streamed answers | Planned |
| 9 | Agent writes with human approval | Planned |
| 10 | Analytics dashboards, path finder and Cypher console | Planned |
| 11 | Agent evaluation, observability and CI/CD | Planned |

## Getting started

Requirements: [Docker Desktop](https://www.docker.com/products/docker-desktop/) with Docker Compose v2, [uv](https://docs.astral.sh/uv/), Python 3.12, and about 3 GB of free memory. Neo4j downloads the APOC and Graph Data Science plugins on first start, so the first run needs internet access.

Create the local environment file and set your own passwords and client secret (Windows PowerShell):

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
uv run biograph ingest
```

The import is idempotent and self-checking: it ends by comparing, for every label and every relationship pattern, the rows read from the dataset against the rows stored in Neo4j, and exits non-zero on any mismatch. Running it again changes nothing.

Then compute the graph algorithms (about 30 seconds):

```powershell
uv run biograph analyze
```

Two notebooks explore the result:

- `notebooks/01_graph_fundamentals.ipynb`: graph vocabulary, schema, degree, direction, paths, metapaths and index behaviour.
- `notebooks/02_graph_algorithms.ipynb`: projections, PageRank, betweenness with sampling, connected components, Louvain communities and node similarity.

Open them in VS Code with the `.venv` interpreter as kernel, or execute one headless:

```powershell
uv run jupyter execute --inplace notebooks/02_graph_algorithms.ipynb
```

Run the whole stack (Neo4j, Keycloak and the API as a container). Profiles keep `docker compose up` alone limited to Neo4j:

```powershell
docker compose --profile app up -d --build --wait
```

To run the API from source instead, start Keycloak with the `auth` profile, then the API, and open <http://127.0.0.1:8000/docs>:

```powershell
docker compose --profile auth up -d --wait
uv run biograph serve
```

Request a token as the agent's service account and call the API with it:

```powershell
$secret = (Select-String '^BIOGRAPH_AGENT_CLIENT_SECRET=' .env).Line.Split('=', 2)[1]
$token = (Invoke-RestMethod -Method Post -Uri http://localhost:8080/realms/biograph/protocol/openid-connect/token -Body @{ grant_type = 'client_credentials'; client_id = 'biograph-agent'; client_secret = $secret }).access_token
Invoke-RestMethod -Uri 'http://127.0.0.1:8000/api/search?q=metformin' -Headers @{ Authorization = "Bearer $token" }
```

The Keycloak console is at <http://localhost:8080/admin> (user `admin`, password `KEYCLOAK_ADMIN_PASSWORD`).

The image is built in two stages from `uv.lock`, runs as a non-root user and reports its health through `/health`. `.dockerignore` keeps `.env` and local data out of every layer.

Run the tests and the linter. Integration tests start a throwaway Neo4j container through Testcontainers, so they need Docker; the second command runs only the tests that do not:

```powershell
uv run pytest
uv run pytest -m "not integration"
uv run ruff check .
```

Stop everything with `docker compose --profile app stop`, which frees the memory and keeps the data. `docker compose down -v` deletes the volumes, after which the import has to run again.

### Memory

Neo4j is capped at 1 GB of heap and 512 MB of page cache in `docker-compose.yml`, which fits the dataset on a machine with 8 GB of RAM. Keycloak is capped at 384 MB of heap within a 768 MB container limit; the full `app` profile uses about 1.8 GB. On Windows, Docker runs inside a WSL virtual machine whose own limit is set in `%USERPROFILE%\.wslconfig`, not by Compose:

```ini
[wsl2]
memory=3GB

[experimental]
autoMemoryReclaim=dropCache
```
