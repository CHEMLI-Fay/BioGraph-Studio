# BioGraph Studio

[![CI](https://github.com/CHEMLI-Fay/BioGraph-Studio/actions/workflows/ci.yml/badge.svg)](https://github.com/CHEMLI-Fay/BioGraph-Studio/actions/workflows/ci.yml)

Explore how drugs, genes and diseases are connected. BioGraph Studio puts 47,031 biomedical entities and 2.25 million relationships in Neo4j, with a web application to navigate them and an assistant that answers questions from the graph and cites what it used.

![The neighbourhood of the BRCA1 gene, drawn in 3D](docs/images/explorer-3d.webp)

## Features

### Explore the graph

Start from any entity and expand its neighbourhood, filter by type or by importance, and switch between a flat canvas and a 3D scene.

![Graph explorer with filters and the inspector of BRCA1](docs/images/explorer.webp)

### Ask questions

A LangGraph agent searches the graph through the API, streams its answer, and draws the entities it cites. It can also quote PubMed reviews.

![The assistant explaining how metformin connects to Alzheimer's disease](docs/images/assistant.webp)

### Find repurposing candidates

For a given disease, compounds are ranked by the paths that link them to it. Every candidate shows its evidence, and no language model is involved in the ranking.

![Repurposing candidates for Alzheimer's disease with their evidence](docs/images/repurposing.webp)

### And more

| Path finder | Entity records |
|---|---|
| ![Shortest paths between metformin and breast cancer](docs/images/path-finder.webp) | ![Record of the BRCA1 gene](docs/images/entity-record.webp) |
| **Body atlas** | **Graph insights** |
| ![Diseases and genes linked to the brain](docs/images/body-atlas.webp) | ![Distribution of relationships per entity](docs/images/insights.webp) |

Also included: guided tours, PDF and Excel exports, a glossary, user management, light and dark themes, and an interface in English and French.

## Architecture

```mermaid
flowchart LR
    UI[Angular application] -->|OIDC login| KC[Keycloak]
    UI -->|REST| API[FastAPI]
    UI -->|questions, streamed answers| AG[Agent service<br/>LangGraph]
    AG -->|service account| API
    AG --> LLM[Gemini API or Ollama]
    API -->|read-only| NEO[(Neo4j<br/>APOC, GDS)]
```

- **The agent never touches the database.** It calls the same API as the web application, with its own read-only Keycloak account.
- **The API only reads the graph.** Cypher sent to it is screened, checked with `EXPLAIN`, then run in a read transaction with a time limit.
- **Graph algorithms run offline.** PageRank, Louvain communities, FastRP embeddings and K-means are computed once with Graph Data Science and stored on the nodes. Similar entities come from Neo4j vector indexes.

| Area | Tools |
|---|---|
| Graph | Neo4j 5, Cypher, APOC, Graph Data Science |
| Backend | Python 3.12, FastAPI, Pydantic |
| Assistant | LangGraph, LangChain, LangSmith, Gemini API or Ollama |
| Frontend | Angular 22, Cytoscape.js, three.js |
| Identity | Keycloak (OpenID Connect, roles) |
| Delivery | Docker Compose, GitHub Actions, GHCR |

## Getting started

You need [Docker Desktop](https://www.docker.com/products/docker-desktop/), [uv](https://docs.astral.sh/uv/), about 3 GB of free memory, and a free [Gemini API key](https://aistudio.google.com/apikey) for the assistant. The commands below are for PowerShell, from the repository root.

**1. Configure.** Copy the example file, then set your own passwords, secrets and API key in `.env`.

```powershell
Copy-Item .env.example .env
```

**2. Build the graph.** This downloads Hetionet, imports it (about 12 minutes) and runs the graph algorithms (about 1 minute). Both steps need a larger Neo4j heap than the application does.

```powershell
$env:NEO4J_HEAP = '1G'
docker compose up -d --wait
uv sync
uv run biograph ingest
uv run biograph analyze
```

**3. Start the application.** The first run builds the images.

```powershell
Remove-Item Env:NEO4J_HEAP
docker compose up -d --wait
./scripts/app.ps1
```

Open <http://localhost:4200> and sign in as `viewer`, `curator` or `admin` with the `BIOGRAPH_USER_PASSWORD` you chose. The API reference is at <http://localhost:8000/docs>. Stop everything with `./scripts/app.ps1 stop`.

**4. Add the literature (optional).** This lets the assistant quote disease definitions and PubMed reviews.

```powershell
uv run biograph ingest-literature
```

The assistant also works from the command line while the application is running:

```powershell
uv run biograph ask "Which diseases does metformin treat?"
```

All settings are listed in [.env.example](.env.example), including how to use a local Ollama model or turn on LangSmith tracing.

## Results

**Repurposing.** Each of 741 known treatments, across 63 diseases, was hidden in turn to see where the ranking placed it. The baseline orders the same candidates by how many other diseases each compound treats.

| Ranking | In the top 10 | In the top 50 | Median rank | Mean reciprocal rank |
|---|---:|---:|---:|---:|
| Graph paths | 31% | 56% | 15.5 | 0.185 |
| Baseline | 29% | 53% | 19.0 | 0.139 |

The gain over the baseline is real but modest, and 24% of the hidden treatments are never proposed because no supported path reaches them.

**Language model features.** On small reference sets checked against the graph, the assistant passed 8 of 8 questions and the Text-to-Cypher endpoint 13 of 13, with `gemini-3.5-flash-lite`.

To run the evaluations again:

```powershell
uv run biograph eval-repurposing
uv run biograph eval-agent
uv run biograph eval-cypher
```

## Development

```powershell
uv run pytest                      # backend tests, needs Docker
uv run pytest -m "not integration" # without Docker
uv run ruff check .

cd web
npm ci
npm test -- --watch=false          # unit tests
npm start                          # dev server, with the web container stopped
```

The Playwright tests (`npm run e2e` in `web`) sign in to a running application, using the `BIOGRAPH_USER` and `BIOGRAPH_USER_PASSWORD` environment variables.

Two notebooks explore the data: [graph fundamentals](notebooks/01_graph_fundamentals.ipynb) and [graph algorithms](notebooks/02_graph_algorithms.ipynb). Open them with the `.venv` kernel while Neo4j is running.

```text
src/biograph/   import, graph algorithms, API, agent and prompts
web/            Angular application and end-to-end tests
config/         Keycloak realm and login theme
data/eval/      reference questions for the evaluations
notebooks/      data exploration
tests/          backend tests
```

## Limitations

- Hetionet dates from 2017, so more recent findings are missing.
- The assistant can overstate what the graph contains. Check its answers against the entities it cites.
- Repurposing scores only compare candidates for one disease. They are not probabilities or evidence that a drug works.
- The Compose setup is meant for local use: Keycloak runs in development mode, without HTTPS.

This is a research and learning tool, not a source of medical advice.

## Data and credits

- [Hetionet v1.0](https://github.com/hetio/hetionet) (CC0 1.0), which integrates 29 public resources: Himmelstein et al., [eLife 2017](https://doi.org/10.7554/eLife.26726).
- [Disease Ontology](https://disease-ontology.org/) (CC0 1.0) for the disease definitions.
- [PubMed](https://pubmed.ncbi.nlm.nih.gov/) abstracts, fetched at import time and not redistributed here.
- Photographs from Flickr and Wikimedia Commons, credited in [credits.ts](web/src/app/core/credits.ts).
