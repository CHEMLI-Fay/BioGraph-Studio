# BioGraph Studio

BioGraph Studio is a biomedical knowledge graph platform built on Neo4j. It connects compounds, genes, diseases, side effects, pathways and anatomy in a single property graph. Users explore it through an Angular web application, and an AI agent answers questions about it by reading the graph with tools, citing every entity it names.

The project is under active development. This README describes what is built and measured; the roadmap at the end says what is left.

## Goals

- Model a large, densely connected domain in Neo4j: multiple labels, typed and symmetric relationships, properties that carry the evidence of a relationship, self-relationships, and provenance on every node and relationship.
- Apply graph theory on real data: traversals, shortest paths, centrality, community detection, structural embeddings and the clustering and similarity search they support (Neo4j Graph Data Science and Neo4j vector indexes), each measured rather than assumed.
- Build a complete application: a REST API, an advanced Angular user interface, authentication with roles and service accounts, and a containerized deployment.
- Put language models to work on the graph: a LangGraph agent that answers questions with graph tools and shows the subgraph it used, Text-to-Cypher with validation, retrieval over the literature, readings of the figures a view displays, and drug repurposing hypotheses ranked without a model. The model provider is configurable (the Gemini API by default, or a local model served by Ollama), and runs are traced in LangSmith.

## Data

| Source | Content | License |
|---|---|---|
| [Hetionet v1.0](https://github.com/hetio/hetionet) | 11 node types and 24 relationship types integrated from 29 public resources | CC0 1.0 |
| [Disease Ontology](https://disease-ontology.org/) | Definitions of the diseases, matched to Hetionet by their DOID | CC0 1.0 |
| [PubMed](https://pubmed.ncbi.nlm.nih.gov/) | Abstracts of review articles about each disease, fetched through the NCBI E-utilities | Abstracts belong to their publishers; see the [NCBI terms](https://www.ncbi.nlm.nih.gov/home/about/policies/) |

Raw datasets are not versioned: `biograph ingest` downloads Hetionet, verifies its SHA-256 checksum and rebuilds the graph from scratch, and `biograph ingest-literature` fetches the definitions and abstracts on the machine that runs it.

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

`biograph analyze` runs five algorithms from Neo4j Graph Data Science on the whole graph and stores the results as node properties:

| Property | Algorithm | Measured result |
|---|---|---|
| `pagerank` | PageRank | converges after 89 iterations (the library default of 20 stops before the scores settle) |
| `component` | Weakly connected components | one component of 45,158 nodes (96%) and 1,873 isolated nodes |
| `community` | Louvain | 9 communities of more than one node, modularity 0.34 |
| `structural_embedding` | FastRP | 128 numbers per node, computed in 3.1 s; the nodes with no relationship get an all-zero vector, which is removed |
| `family` | K-means over the embeddings | 12 families, the largest of 6,217 nodes and the smallest of 2,645, mean distance to a centre 0.911 |

GDS computes on a projection, an in-memory copy of the graph. Two decisions shape it:

- **Orientation.** Only `REGULATES` is projected as directed. Every other type is projected as undirected, which GDS stores as two arcs, so the projection holds 4,234,722 arcs for 2,250,197 stored relationships. Projecting symmetric relationships as stored would hide half of every neighbourhood from PageRank.
- **Lifecycle.** A projection holds server heap until it is dropped. `biograph.analytics.gds.projection` is a context manager that always drops it, and each run first estimates the memory it needs. The whole run takes about 55 seconds within Neo4j's 1 GB heap.

The second notebook shows the main lesson. Over every relationship type, PageRank ranks organs first, because 402 anatomy nodes carry 726,000 expression relationships: it measures how much data exists about a node (Spearman correlation with degree: 0.97). On a projection restricted to compounds, genes and diseases, the same algorithm ranks diseases first. The projection defines the question.

### Structural embeddings

FastRP gives every node 128 numbers that describe where it sits among its neighbours, so two entities wired to the same kinds of thing come out close together even when no relationship joins them. The vectors feed two features: the families above, and the "entities like this one" card on every record, which reads one Neo4j vector index per label (cosine, 128 dimensions, created and awaited by the same command).

The library defaults produced a ranking of noise. Asked for the diseases nearest Alzheimer's disease, the index answered kidney cancer and IgA glomerulonephritis at 0.979, in a field where nothing scored below 0.977: everything was close to everything, so the order said nothing. An exact cosine computed over the stored vectors returned the same numbers, which cleared the index and pointed at the vectors themselves. Two settings fixed them, chosen by streaming six configurations out of the projection and reading three probes of each:

- **`normalizationStrength: -0.5`** divides each neighbour's contribution by the square root of its degree. Without it the 402 anatomy nodes carrying 726,000 expression relationships push their own direction into every vector that touches them, and the space collapses towards them. This is the setting that makes the vectors separate at all.
- **`iterationWeights: [0.0, 1.0, 0.3]`** drops the node's own random vector, which carries no information about the graph, and gives the immediate neighbourhood three times the weight of the second ring.

With them, Alzheimer's disease returns Parkinson's disease, schizophrenia, Creutzfeldt-Jakob disease, epilepsy and bipolar disorder; BRCA1 returns EP300, DAXX, NCOA3, CREBBP and MYC; and K-means goes from families of 9,332 down to 110 nodes to the balanced twelve in the table. Reproducing a run needs `randomSeed` **and** `concurrency: 1`: GDS splits the work by thread, and two runs of the same seed over several threads do not agree.

`biograph eval-similarity` asks whether the order on a page means anything. For each label it separates the busiest tenth by degree from the rest, takes the ten nearest neighbours of 40 probes, and reports the spread between the first and the last of that page. Over 22 bands, 21 are informative and one is flat: the busiest tenth of `Anatomy` returns ten organs within 0.003 of each other, around 0.998. Those are the eight organs carrying 15,000 to 24,000 relationships each, which share most of their neighbourhood by construction; the card says so instead of pretending to rank them. Low-degree anatomy is the opposite and lands on the right answer: the aortic valve returns the tricuspid valve, the middle ear the petrous part of the temporal bone, the tunica media the tunica intima.

A first version of that measurement compared the nearest neighbour against the median of the whole label, and missed the problem completely: by that metric the busiest tenth of `Anatomy` was the best separated band of all, at 0.468. The field a reader sees is the page, not the label, so the page is what the metric now reads.

Two details matter when reading the numbers. Neo4j's `vector.similarity.cosine` returns `(1 + cosine) / 2`, so 0.5 means unrelated rather than 0, which is the scale every figure here and every percentage in the interface is on. And an isolated node has an all-zero vector, which the similarity function refuses as invalid; `biograph analyze` removes those 1,874 vectors before creating the indexes rather than letting a query fail on them.

## HTTP API

A FastAPI service serves the graph, read-only, to the web application and the agent, and lets administrators manage accounts. Interactive documentation is generated at `/docs`; its Authorize button accepts an access token.

| Endpoint | Returns |
|---|---|
| `GET /health` | API and database status (503 when Neo4j is unreachable), public |
| `GET /api/me` | Identity and roles of the caller |
| `GET /api/schema` | Node counts per label and relationship counts per pattern |
| `GET /api/search?q=` | Entities whose name matches every word as a prefix |
| `GET /api/entities/{label}/{id}` | An entity, its properties and a summary of its relationships |
| `GET /api/entities/{label}/{id}/neighbors` | One page of neighbours, most important first, each carrying the PageRank it is ordered by, filterable by type, direction and label |
| `GET /api/paths` | Every shortest path between two entities, up to four hops, each step with its relationship type and direction |
| `GET /api/rankings` | Entities ranked by PageRank, optionally for one label |
| `GET /api/analytics/degrees` | Degree distribution: median, mean, maximum, isolated nodes and bins that double in width, optionally for one label |
| `GET /api/analytics/components` | Weakly connected components and the share of nodes, optionally of one label, in the largest one |
| `GET /api/analytics/communities` | Louvain communities of more than one node, largest first, with their composition by label and their most central members by PageRank |
| `GET /api/analytics/families` | The families found by K-means over the structural embeddings, in the same shape as the communities |
| `GET /api/entities/{label}/{id}/similar` | Entities of the same kind whose place in the graph resembles this one's, by vector search over the structural embeddings, each with its score, its importance and the relationship types that join it to the entity |
| `GET /api/repurposing/{disease_id}` | Compounds connected to a disease by paths that carry a pharmacological argument, ranked, with the evidence behind each one |
| `POST /api/cypher` | Runs one read-only Cypher statement and returns its columns, its first rows and the graph of the entities they hold; refuses anything that could write |
| `POST /api/cypher/check` | Checks a statement without running it and returns Neo4j's warnings, such as an unknown label |
| `GET /api/entities/{label}/{id}/passages` | Passages of the literature that name an entity, its definition first |
| `POST /api/passages/search` | Searches the passages by words and, when the caller sends the embedding of the question, by meaning |
| `GET /api/admin/users` | The accounts of the realm with their role, without service accounts (administrators only) |
| `POST /api/admin/users` | Creates an account with a role and returns its temporary password (administrators only) |
| `PUT /api/admin/users/{id}/role`, `PUT /api/admin/users/{id}/enabled` | Changes the role of another account, or whether it can sign in (administrators only) |
| `POST /api/admin/users/{id}/password` | Sets a new temporary password and returns it (administrators only) |

Design decisions:

- **Layers.** Routes validate input, `GraphRepository` holds every Cypher query, Pydantic models define the response contract.
- **Allow-listed identifiers.** Labels and relationship types cannot be Cypher parameters, so they are interpolated into queries. They arrive as enumerations generated from the import mapping: FastAPI rejects any other value with a 422 before a query is built, and lists the valid values in the documentation.
- **Bounded queries.** Every query runs in a read transaction with a server-side timeout (10 s by default, `API_QUERY_TIMEOUT_SECONDS`). A timeout becomes a 504, an unreachable database a 503. Path searches are capped at four hops.
- **Stable pagination.** Neighbours are ordered by PageRank, then id, so consecutive pages never skip or repeat a row.
- **Honest direction.** For symmetric relationships (`INTERACTS`, `RESEMBLES`, `COVARIES`) the API reports the direction as `both`, since their stored arrow is arbitrary. A path step reports the direction as read from the source: `out` when the relationship points along the path, `in` when it points back.
- **Aggregates in two stages.** Analytics queries group in Cypher (one row per degree value, or per community and label), and pure functions turn the rows into bins, medians and compositions. The functions are unit tested without a database; components, communities and families come from `biograph analyze`. Communities and families are the same question asked of two different algorithms, so they share one query and one response shape, with the property name as the only difference.
- **The embedding never leaves.** An entity's properties are returned as stored, which would put 128 floats in every record response and say nothing to anyone reading it. `structural_embedding` is filtered out of the response, and a test asserts that no endpoint lets it through.
- **Read-only Cypher, three barriers.** Neo4j Community has no role-based access control, so a read-only database user is not available. A query that reaches this endpoint passes three checks instead: the text is screened for `LOAD CSV`, procedures (APOC can fetch URLs and read files) and administration commands, with comments and strings blanked first; Neo4j plans the query with `EXPLAIN` and must classify it as read-only; and it runs in a read transaction, which the server refuses to let write, under the same time limit, fetching at most `API_CYPHER_MAX_ROWS` rows (200). A test confirms that a write slipped past the first two checks is still refused by the transaction.
- **Screened as the parser reads it.** Neo4j decodes `\uXXXX` escapes while parsing, so the text as typed is not the query that runs: `LO\u0041D CSV` reads as `LOAD CSV`, and an escaped quote moves the boundaries of the strings the screening blanks. Both bypassed the screening and ran against the development database, the second fetching a URL through `apoc.load.json`. Reproducing Neo4j's decoder would have to match it exactly to be worth anything, so the escape itself is refused, anywhere in the query, and the message says to type the character instead.
- **Search input.** Free text becomes a Lucene query where each word must match as a prefix (`breast canc` finds "breast cancer"); Lucene operators typed by a user are escaped instead of raising a parse error.

- **Counts without scans.** The schema endpoint reads label and relationship counts from Neo4j's count store (`db.stats.retrieve('GRAPH COUNTS')`). The store only keeps counts with one end labelled, so each `(source, type, target)` count is derived from the side that has a single label (every `PARTICIPATES` starts from a gene); a type with several labels on both ends would fall back to scanning that type alone. Scanning all 2.25 million relationships took 5 to 6 s and exceeded the timeout on a cold cache.

Measured on the full graph with a warm cache: searches, entity pages, paths and rankings answer in 0.04 to 0.9 s, a page of neighbours of the densest node (23,879 relationships) in 0.33 s, the schema in 0.3 s (2.3 s right after a restart), and the analytics endpoints, which read every node, in 0.7 to 0.9 s (6.2 s for the degree distribution right after a restart).

## Authentication

Keycloak authenticates people and machines and issues signed access tokens; the API never sees a password and only verifies tokens. The realm is versioned in [config/keycloak/biograph-realm.json](config/keycloak/biograph-realm.json) and imported on first start. Secrets appear in it as `${...}` placeholders that Keycloak resolves from `.env`.

| Element | Configuration |
|---|---|
| Roles | `viewer`, `curator`, `admin`, as composite realm roles: `admin` includes `curator`, which includes `viewer` |
| `biograph-web` | Public client for the Angular application: authorization code flow with PKCE (S256), redirects limited to `http://localhost:4200`, password grant disabled |
| `biograph-agent` | Confidential client with a service account only (client credentials), granted `viewer` |
| `biograph-admin` | Confidential client with a service account only, used by the API to manage accounts, granted the `realm-management` roles `view-users` and `manage-users` and nothing else |
| Accounts | `viewer`, `curator` and `admin`, one per role, each with a name and an email address, sharing the password `BIOGRAPH_USER_PASSWORD` |
| Login page | A theme of its own in [config/keycloak/themes/biograph](config/keycloak/themes/biograph), extending Keycloak's, in the colours of the application, in English or French |
| Sign-up | Open: the login page offers to create an account, and a new one receives `viewer` through the realm default role, so a visitor can read the graph straight away. An administrator raises or withdraws it from the People page |

Every `/api` endpoint requires a token granting at least `viewer`; `GET /api/me` returns the identity and roles the token carries.

Design decisions:

- **Stateless verification.** Each request checks the RS256 signature against the realm's public keys, then the issuer, the audience, the expiry and the subject. Keys are fetched from the JWKS endpoint, cached, and fetched again when a token names an unknown key, so a key rotation needs no restart. The algorithm is pinned, which rejects unsigned tokens and HMAC tokens forged with the public key.
- **Audience.** An audience mapper on each client adds `biograph-api` to its tokens. A token the realm issued for another application is rejected.
- **Least privilege.** Full scope is disabled on both clients: a token carries only the roles its client is allowed to carry, whatever the account holds. Tokens of the agent can never exceed `viewer`.
- **Sign-up open, rights not.** Self-registration is on, with no email verification, since the realm sends no mail. A new account receives only `viewer`, which reads the graph and asks the assistant; `curator` and `admin` are granted by an administrator from the People page. Brute force protection applies to every account, registered or imported.
- **Accounts managed through the API.** The administration page never calls Keycloak: the API checks the `admin` role, then calls the Keycloak admin API as `biograph-admin`. That service account can read and change accounts but not the realm settings, so roles are read account by account rather than per role, which would need `view-realm`. An administrator cannot change the role or the access of their own account, which could lock everyone out. Temporary passwords come from Python's `secrets` module and must be replaced at the first sign-in; the API returns them once and never logs them.
- **Status codes.** A missing or invalid token gets a 401 with `WWW-Authenticate: Bearer`, a missing role a 403. When the signing keys cannot be fetched the API answers 503, since the token itself may be valid. `/health` stays public for container health checks.
- **Stable issuer.** `KC_HOSTNAME` fixes the issuer to `http://localhost:8080/realms/biograph` for tokens requested from the host or from another container, while the API container fetches keys over the internal network (`AUTH_JWKS_URL`).

Verified against a running Keycloak: a client credentials token of the agent is accepted; a user login through the authorization code flow with PKCE yields a token whose roles include the expanded composites; a wrong PKCE verifier, a tampered token, a missing token, a wrong client secret and the password grant are all rejected; recreating Keycloak with new keys is picked up by the running API. Unit tests cover the same rules with locally signed tokens, without Keycloak.

User administration was verified against the running Keycloak: listing the accounts, creating one with a temporary password, changing its role, disabling it and resetting its password all succeeded as `biograph-admin`, while reading the holders of a role was refused for lack of `view-realm`. Unit tests cover the endpoints, the roles, the validation of new accounts, conflicts and unknown accounts against a simulated admin API.

Keycloak runs in development mode with an embedded H2 database: its state is rebuilt from the realm file whenever the container is recreated. A production setup would add HTTPS and an external database.

## Web application

An Angular application, served by nginx, gives access to the graph after a Keycloak login. It is organised as a workspace rather than a set of pages: every view opens in a tab, as documents do in a desktop application, and the workspace belongs to the person signed in.

| Part | Content |
|---|---|
| Workspace | A title bar with the tabs, a search button (`Ctrl+K`), the date and the account menu, and a rail to the four spaces the application is organised in: start, explore, understand and leads. Each tab holds one view and is named after what it shows; tabs can be reordered by dragging and closed with the middle button. Tabs, the explorer canvas of each tab and the recent items are saved per person, so signing in again brings them back as they were left |
| Ways of looking | Above the Explore space, three buttons for the three ways it looks at the same subject: the network around an entity, the chains between two entities, and the body they sit in. Each keeps its own tab, so moving between them loses nothing, and the bar shows only in that space |
| Start page | What a new tab shows: a greeting, the size of the graph, a search box with suggested entities, the person's recent work, the six guided tours as photo cards, and the eleven kinds of entities as photo tiles. A tile opens a side sheet with the most central entities of that kind by PageRank, its relationships to other kinds and its data sources |
| Guided tours | Six walks of three steps each, started from a card on the start page or from the command palette. A band above the workspace holds the tour: the step reached, a segment per step that jumps to it, one sentence on what to look at and one on what the view does not prove, and the buttons to move. Each step opens a different space with a real entity already loaded, so a tour teaches the application and the graph at once; the band folds to its first line, and the tour is kept per person, so it is still there after signing in again |
| Graph explorer | A Cytoscape canvas filling the tab, centred on an entity, with floating panels: the entity in focus, a filters panel, a toolbar (zoom, fit, organic, radial or grouped layout, flat or space) and an inspector with the selected entity's figures and relationship counts. Double-clicking a node adds its next neighbours; right-clicking opens a menu to expand, find paths, explore from the node, open its details or remove it |
| Filters on the canvas | Open beside the canvas, not behind a button: a live count of what is drawn, every kind of entity and every kind of link with its count and an eye to hide it, a slider that keeps only the most important share of the entities by PageRank, and what the next expansion should ask for (direction, kind of entity, how many neighbours). The entity the exploration started from is never hidden, so the canvas is never empty, and one click puts everything back. The lists scroll; the slider and the expansion settings stay in view |
| The graph in space | The same graph drawn with three.js, on shells by distance from the starting entity, spread so a crowded shell stays legible, with the colours of the canvas and sizes by PageRank. It turns by itself until the first touch, then follows the pointer; hovering names an entity, clicking selects it in the inspector and a double click expands it. It draws at most 150 entities: the nearest first, and the most important among those equally near. The scene and the library that draws it are fetched the first time space is chosen |
| Path finder | Two entity fields with suggestions and a limit of one to four hops; the shortest paths are drawn as a graph and listed step by step, and selecting a path or a node highlights it; the path in focus can be read out by the assistant. Entity pages and the explorer open it with an entity as the source |
| Entity page | The photograph of the entity's kind as a banner, its name, identifier and number of relationships, with links to the explorer and the path finder; its relationships summed by type, direction and kind of neighbour, each with a bar for its count; its properties; the entities of the same kind whose place in the graph resembles this one's, each with a bar for its score and a line saying whether a relationship joins them; its neighbours, filtered by relationship, kind and direction and listed 25 at a time; and the passages of the literature that name it, linked to PubMed or the Disease Ontology. Selecting a summary row filters the neighbours. A card asks the assistant to read the entity and its connections |
| Assistant | A widget docked in the corner of every view, not a view of its own: the bubble opens a panel, which can grow to most of the window. While the assistant works, each lookup appears as a sentence, such as `Search for "metformin"` or `Disease linked to Metformin`; the answer is written as it arrives, every cited entity is a chip with its photograph that opens the entity page, and a small graph under the answer draws the cited entities and the relationships between them. Suggested questions start a conversation, and the conversation comes back after a reload |
| Insights | What the structure of the graph shows, one finding per section written as a sentence from the figures: how many relationships entities have, how much of the graph forms one connected network, which kinds of links dominate, the communities found by the Louvain method, which can be named by the assistant from what each one gathers, and the families found by clustering the structural embeddings, each named after its most central member. Each finding comes with its chart and a table of the same values; a type chosen at the top, kept in the URL, scopes every finding, and a card asks the assistant to read the figures of the view |
| Body atlas | A stylised human body drawn with three.js, with 16 organs of Hetionet's anatomy placed inside a translucent skin. Hovering an organ names it, and choosing one, on the body or in the list beside it, shows how many diseases localise to it and how many genes it expresses, the first ones ranked by PageRank, with links to its entity page and to the explorer. The organ is kept in the URL |
| Hypotheses | Repurposing candidates for a disease chosen in a field that suggests diseases only. Each candidate is a row with its rank, its name, its score and a bar for the share of the best score, over the path shapes that support it: the shape's abbreviation, the argument it carries in words, the entities it goes through and its number of paths, with a card that asks the assistant for the argument behind the candidate and its limits. The disease is kept in the URL, and the ranking downloads as a document; printing the page gives the ranking and its evidence without the interface around it |
| Reports | Three views download what they are showing: the entity record, the graph insights and the repurposing hypotheses. One button on each, two formats. The PDF is a document with a title page header, one section per finding with its sentence and its figures, page numbers and the caveat of the view at the end; the workbook holds the same figures as numbers, one sheet per table, with a cover sheet carrying the sentences |
| Glossary | A side sheet that defines the words of the graph and of its analysis (entity, kind of link, hop, degree, connected network, Louvain community, PageRank, structural embedding, family) and the eleven kinds of entities, with a search over terms and definitions. It opens from the rail and the command palette; in the views, a dotted word shows its definition on hover and opens the glossary at that word on a click |
| People | For administrators only, reached from the account menu: the accounts with their role, whether they can sign in and when they were added, with a filter. The role and the access of another account change in place; a new account, or a new password, comes with a temporary password shown once with a copy button, to pass on. The menu and the palette show the page only to administrators, and the API refuses everyone else |
| Command palette | `Ctrl+K` searches recent items, views, the six guided tours, actions (new tab, assistant, theme, language, settings, shortcuts, glossary) and entities by name; `Enter` opens the choice in the current tab, `Ctrl+Enter` in a new one |
| Settings | The profile and role, with a link to the Keycloak account pages (password, sessions); the language (English or French), the theme (light, dark or the system's) and motion; graph preferences (neighbours per expansion, relationship names on every edge); the data sources and photo credits |

Design decisions:

- **Four spaces, not a list of techniques.** The rail held nine entries, which asked people to choose a technique before they had a question; it now names four spaces, start, explore, understand and leads, and the views they gather open from inside them. The read-only Cypher console was removed with them: writing a query is not what this application is for, and the editor was the only part of the interface that showed code.
- **A tour says what the view does not prove.** Six guided tours answer the question people asked in front of the application: what do I do with it. Every step is a real entity of the loaded graph, and its two sentences were written against what that entity actually holds, not against the literature at large: metformin treats three diseases here, twenty-two compounds treat type 2 diabetes, BRCA1 has 781 relationships and comes 122nd by PageRank. The second sentence is the point of the exercise, because a graph makes a weak claim look like a fact: a `TREATS` edge is an approved indication, not a measure of how well a drug works; two diseases sharing a gene are co-cited, not causally linked; a repurposing score counts chains and nothing else. The tours are a static catalogue in the application, so they need no endpoint and work on the same data as every view.
- **A band, not a floating card.** The tour lives in the application frame, above the workspace and beside the rail, because a floating panel would cover the graph, the legend or the inspector depending on the step, and a modal would stop the exploration the tour is asking for. The frame gives its row no height while no tour is running. For the same reason the state is a root service: each step opens a different space, so the tour has to outlive every navigation.
- **The assistant follows, it is not a destination.** A question about the graph comes up while looking at the graph, so the assistant is a widget docked in the corner of every view rather than a tab to switch to. It lives in the application frame, so an answer keeps streaming across navigations, and the bubble keeps breathing while it writes. The panel, and the graph library it draws answers with, are fetched the first time it is opened: the initial bundle is 716 kB rather than the 1.28 MB it would be with the panel in it.
- **Filters in the open, and never an empty canvas.** The legend used to show the kinds of entity and nothing else, while the controls that decide what a canvas becomes were spread over a toolbar and a menu. They are one panel now, open by default, because a filter nobody can see is a filter nobody uses: what is drawn, what to hide, how much to keep, and what the next expansion should ask for. The entity the exploration started from is never hidden, so no combination of filters can leave an empty canvas with no way back, and a reset appears as soon as anything is filtered.
- **Importance comes with the page.** Neighbours are already ordered by PageRank, so the ranking the server used is now part of each row rather than something a view would have to ask for entity by entity. The slider keeps a share of what is drawn, and an entity whose score the view never learned is never hidden by it: an unknown score is not a low one.
- **Space is a second reading, not a prettier one.** A force-directed graph in three dimensions turns into a ball of wool as soon as it is dense. The scene places entities on shells by distance from the starting entity instead, spread over each shell with a Fibonacci spiral and sorted by kind so the colours form arcs, which makes distance readable at a glance. It draws 150 entities at most, the nearest first, because a shell holding a handful of the entities that belong to it no longer reads as a distance. It turns by itself until the first touch, so it says what it is without taking the pointer away, and it renders a frame only when something changes after that.
- **Current Angular.** Standalone components, zoneless change detection and signals: `rxResource` loads data from route inputs, `linkedSignal` resets filters and pagination when the entity changes, effects keep the tab names and the saved workspace up to date. The Angular CDK provides the dialogs, the side sheet and drag and drop; Angular Material provides form fields, tables, menus and tooltips, themed from the application's own design tokens.
- **Motion that reports progress, not decoration.** Sections of a view rise into place one after another, bars grow to their share, figures count up to their value, and cards lift by the same two pixels under the pointer. Every animation stops at the `reduce-motion` class, set from the motion setting or from the system, and the counting directive reads the same setting rather than asking the browser again.
- **A wait says what it is waiting for.** The same moment was drawn four ways: a bare progress bar with no words, a bar under two sentences, shimmering shapes alone, and nothing at all. One component now names the step, and the shapes stay under it where the layout of the answer is known, so they no longer have to carry the message by themselves. The bar fills for real only when the view knows how many parts it is waiting for: the insights view counts its four readings and says `2 / 4`, while a single request is a band crossing the track, because a bar that pretends to measure one request is a lie told in pixels. Under reduced motion that band would jump once a millisecond, so it settles into a quiet full-width track and the sentence carries the state. Two surfaces keep their own language on purpose: a chip floats over the graph canvas, which a bar would cover, and the assistant writes under the three dots of a conversation.
- **A blank state offers the next move.** Seven views each had their own grey paragraph, which said a list was empty but never why or what to try. One component now draws a mark, a short title, the sentence in the voice of the view and the action that fills it: the hypotheses open on three real diseases to start from, a path search that found nothing offers the same search one hop further, and a list emptied by filters offers to clear them. A failure uses the same shape in the danger colour with `role="alert"`, so an error is not a different kind of object from an emptiness.
- **Eight sizes, and no others.** The application had grown seventeen type sizes, including the pairs 11/11.5, 12/12.5, 13/13.5 and 14/14.5, which no reader can tell apart but which every new component had to choose between. They are eight tokens now, each a round number so text lands on the pixel grid, with the ratio widening towards the top where the jumps have to be seen. A sweep over every stylesheet mapped 193 hard-coded sizes onto them; icon sizes were left alone, since they are not type.
- **One frame for every reading view.** The views had each grown their own: six maximum widths from 992 to 1440 px, five paddings, five gaps, a lead paragraph at 14 px in three views and 16 px in two, and two views that did not centre at all, so the content box jumped on every tab change. One class holds the measurements, a view declares only what is its own, and the path finder opts into a wider frame because a canvas beside a panel does not fit a measure of text. A reading view also keeps room for its scrollbar whether it scrolls or not; the canvases do not take part, since they fill the workspace and would be left with an empty band beside the graph.
- **Tabs on top of the router.** The router stays the source of truth: a navigation either moves the active tab to a new URL, activates the tab already showing that URL, or opens a new tab. A custom `RouteReuseStrategy` never reuses a view across tabs, so two explorer tabs are two independent canvases. Every view keeps its own URL, and a bookmarked or shared link opens in a tab of its own.
- **Saved per person.** Tabs, recent items and preferences are stored in the browser's local storage under the Keycloak subject of the person signed in, so two people sharing a browser keep separate workspaces. Nothing is stored on the server yet.
- **Login with PKCE.** `keycloak-angular` redirects to Keycloak before the application starts, refreshes the token while the user is active and signs out after 30 minutes of inactivity. An interceptor adds the token to `/api` and `/agent` requests only, so it never leaves for another origin.
- **One origin.** nginx serves the application and forwards `/api` to the API container and `/agent` to the assistant service; in development the Angular dev server does the same through `proxy.conf.json`. The browser never makes a cross-origin call to the API, so no CORS configuration is needed.
- **Strict content security policy.** nginx allows scripts from the application's own origin only, with no inline script; the build's critical CSS inlining is turned off because it injects one. The icons (Lucide), the Inter font and the photographs are bundled rather than loaded from a CDN.
- **Bounded explorer.** Each expansion loads one page of neighbours ordered by PageRank, and the view stops growing at 400 nodes. New nodes are placed around the node they came from before the force-directed layout runs, so the picture stays stable.
- **Readable encoding.** Each label has a fixed colour and its own pictogram, drawn as a coloured disc, so labels stay distinguishable for colour-blind readers and in greyscale. Relationship names appear when hovering over an edge and on the edges of a selected path.
- **Paths read from left to right.** On a shortest path, a node's position is its distance from the source, so every node of the union of paths belongs to one column. The path finder places nodes in one column per hop instead of running a force-directed layout: the picture reads from source to target and is the same on every visit.
- **Searches in the URL.** A path search is part of the address (`/paths?from=Compound:DB00331&to=Disease:DOID:1612&hops=3`), so it can be bookmarked, shared and replayed with the back button. The names in the fields come from the paths found; an entity is looked up only when no path brings its name.
- **Two themes from one definition.** Every colour of the Material theme and of the labels is a CSS `light-dark()` pair, so switching theme only changes `color-scheme` on the page. The label hues are stepped separately for the light and the dark surface, each set checked for lightness, contrast and colour-blind separation. The graph canvas cannot read CSS variables, so both graph views read the computed colours back and restyle the graph when the theme changes.
- **Keyboard first.** The palette and the start page search are ARIA comboboxes: arrow keys move the highlighted option, `Enter` opens it, `Escape` closes it. `Alt+A` shows or hides the assistant, tabs have their own shortcuts (`Alt+T`, `Alt+W`, `Alt+1` to `Alt+9`), and so does the explorer (`E` expands, `F` fits, `L` runs the layout again, `Delete` removes); `?` lists them all.
- **Answers rendered from tokens.** The assistant writes Markdown and cites entities as `[[Label:id]]`. The answer is split into tokens by `marked`, extended with a citation token, and each token is drawn by an Angular template: no HTML from the model reaches the page, and only `http` and `https` links are kept. A citation of an entity that no tool returned is dropped, so a chip always points to an entity the graph provided, and a name followed by its citation becomes a single chip.
- **A stream read from a POST.** `EventSource` can only send a GET, without an `Authorization` header. The page posts the question with Angular's `HttpClient` and reads the server-sent events from the progress events of the response, so the token interceptor and its refresh apply as to every other call.
- **Conversations that outlive the view.** Conversations are kept by an application-wide service, so an answer goes on streaming while the person moves to another tab. The id of the open conversation is saved with the other preferences of the person signed in: after a reload the widget asks the service for the questions it already answered and shows them again with their graphs, rather than opening an empty thread.
- **A graph of what the answer cites.** The figure under an answer keeps only the cited entities and the relationships between them found in the tool results. Arrows are drawn for directed relationships only; a symmetric one such as `INTERACTS` is drawn once, without arrow. Tapping a node opens its entity page.
- **A report is the view, not a second description of it.** A view that can be downloaded hands over one object: a title, a subject and a list of sections, each a sentence and a table of figures. That is the shape the charts already publish, so the insights view adds a report by naming the findings it already computes, and a finding added later appears in the file without being written twice. One button and two writers serve all three views, and neither writer knows what a graph is.
- **Written in the page, not on the server.** The figures are already in the browser, and asking the API for them again would mean running the repurposing search a second time, which takes a minute, and putting a document library in an image that serves JSON. The two libraries are fetched the first time someone asks for a file: the initial bundle is 743 kB with them, 741 kB without. Numbers are written to the workbook as numbers rather than as the strings the screen shows, since being able to sum a column is the only reason to offer that format at all. The PDF fonts are encoded as Windows-1252, which has no arrow: the arrow between the two ends of a kind of link is spelled `->` rather than printed as noise.
- **A resemblance says how sure it is, and when it is not.** The similarity card turns the stored score into a share of the distance between unrelated (0.5 on Neo4j's scale) and identical, so a bar is readable without knowing what a cosine is, and each row says whether a relationship actually joins the two entities: the interesting case is the one with none. When the ten results sit within 0.02 of each other, the card says the order means little here rather than letting a reader take the first one as the nearest. The same component serves the record and anywhere else it is needed, so it carries its own styles instead of borrowing a page's.
- **Findings rather than a dashboard.** Each section of the insights view leads with a sentence computed from the figures, such as the share of entities in the largest connected network, and shows its chart as the evidence beside it. The charts are drawn with HTML and CSS rather than a charting library: columns on a zero-based axis with round ticks, ranked bars, and bars split into parts scaled to 100%. Each one has tooltips and a table view with the exact figures; the three shades of the connectivity chart were checked as an ordinal ramp against both surfaces.
- **English and French.** Every view reads its text from `public/i18n/en.json` or `fr.json` through Transloco. The language is a preference saved with the others, chosen in the settings, the account menu or the command palette, and it sets the `lang` attribute of the page; dates and numbers follow it through `Intl` (47,031 in English, 47 031 in French). A unit test checks that both files have the same keys and the same parameters in each text.
- **A body drawn on demand.** The atlas builds the body from spheres, capsules, cylinders and a tube, so it needs no 3D model file and no licence. three.js draws a frame only when the view turns, an organ is hovered or the selection changes, so an idle tab costs no GPU time; the list of organs beside the body gives the same choices to keyboard and screen reader users, and to browsers without WebGL. Hetionet has no stomach, colon or spleen of its own, so the digestive tract stands for its digestive system.
- **Definitions where the words appear.** The glossary texts live in the translation files, so they exist in both languages and fall under the same key check; the kinds of entities reuse the descriptions of the type sheets instead of a second copy.
- **Photographs.** Each kind of entity has a photograph, shown in the tiles of the start page, the inspector and as a small round avatar next to entity names. The 14 photographs come from Flickr and Wikimedia Commons under CC BY 2.0, CC BY-SA 3.0, CC0 or public domain terms, resized and converted to WebP (750 KB in total). Each is credited with its author, source and licence in [web/src/app/core/credits.ts](web/src/app/core/credits.ts), shown under Settings, About.

Verified in a headless browser against the full stack running from the Docker images: the login redirect with PKCE; the start page in both themes with the totals read from the graph; a type sheet; the start page search opening an entity in the explorer; the command palette from the keyboard, including `Ctrl+Enter` to open an entity in a new tab; the settings (profile and role, the dark theme, data sources and credits); the account menu and the shortcut list; a question card opening the path finder with its five two-hop paths; the entity page; the tabs and the active tab restored after a reload; a shared URL opening in a tab of its own; the entity page of metformin (229 relationships in six summary rows, the 56 genes it binds over three pages); no console error and no content security policy violation.

The insights view was verified the same way: the four findings of the whole graph after 3.6 s (half of the entities have 28 relationships or fewer, 96% belong to one connected network, 24 kinds of links, 9 Louvain communities); choosing genes rescoped them in 0.9 s, with the sentences kept on the previous figures until the new ones arrived; a type with a single kind of link (symptoms) said so; the table view, a reload keeping the type in the URL and its tab, both themes and a narrow window; no console error and no content security policy violation.

The French interface was verified the same way: choosing French in the account menu translated the start page, the rail and the dates at once, with the totals written 47 031 and 2 250 197; the choice survived a reload; the insights findings and the entity page of metformin ("229 relations", "1 à 25 sur 229") read in French; the command palette switched back to English; no console error and no content security policy violation.

The glossary was verified the same way: hovering the communities heading of the insights view showed its definition, a click opened the glossary with that term highlighted and scrolled into view, a search for "louvain" kept the two terms that mention it, and the rail button and the command palette opened it with the search field focused; no console error and no content security policy violation.

The people page was verified the same way: the login page in the application's colours, the page reached from the rail as `admin`, the administrator's own row marked and locked, a new curator account created with the username suggested from the name and its temporary password shown once, then listed; no console error.

The body atlas was verified the same way: the body drawn with WebGL in the headless browser, hovering the neck named the thyroid gland and a click chose it (11 diseases, 12,082 genes); the liver chosen from the list showed its 20 diseases and 11,246 expressed genes; dragging turned the body without changing the selection; "Open the page" opened the entity page of the liver; no console error and no content security policy violation.

The guided tours were verified the same way, in both languages: the six cards on the start page, each with the icons of the three spaces its steps open; the second tour walked end to end, from the two-hop chains between Alzheimer's disease and type 2 diabetes to APOE and its record, the band naming the step, filling a segment per step and turning its button into "Finish" on the last one; the band laid out above the workspace rather than over it (its lower edge 8 px above the view), the whole tour in a single tab; folding and unfolding; the running tour marked on its card as "Resume" after leaving it; the third tour reaching the gene ranking with its type already chosen; and the assistant step of the sixth tour opening the widget on the tour's question and answering it from the graph (Rivastigmine and Memantine with the genes they bind, 32 cited entities), the next step then showing the same nine compounds on the canvas. In French the band, the cards and the palette group read in French. No console error and no failed request.

The reports were verified by downloading them from the running application and opening the files: six from the three views in English, three more after switching to French. The entity record of BRCA1 came out as a three-page PDF with its properties, its fourteen summary rows, the eight entities that resemble it and the first page of its neighbours, each table repeating its heading across a page break, with the caveat last and the page number on every page; the workbook of the same record holds five sheets and writes PageRank and the similarity scores as numbers, not as text. The insights report holds the five findings with their sentences and 4 pages; the hypotheses report holds the ten candidates and the sixteen lines of evidence behind them. Two faults came from that reading rather than from a test: the arrow between the two ends of a kind of link printed as `!'`, and every French figure printed as `45?158`, because the narrow space French groups thousands with is not in Windows-1252 either. No console error and no failed request in any of the runs.

Similarity and families were verified the same way, in both languages, against the full stack: BRCA1's record listed EP300, DAXX, NCOA3, CREBBP, MYC, SNW1, AR and JUN at 84 to 86%, each saying whether `INTERACTS` joins it to BRCA1, with no caution; the liver, one of the eight organs that share their neighbourhood, listed ten entities all at 100% and showed the caution instead; clicking EP300 opened its record; the card sat under the properties, in the right column beside the list of relationship types, and moved under them in a narrow window. The insights view showed its sixth finding, twelve families named after their most central member. In French the card read "Entités semblables" and "Sans lien direct", and the finding "12 familles regroupent...". The record no longer shows `community`, `component` or `family` among an entity's properties, where they had appeared as facts about the entity rather than results of the analysis. No console error and no failed request.

The filters, the scene and the ways of looking were verified the same way, in both languages, against the running API: on BRCA1's neighbourhood (21 entities, 25 links), hiding `EXPRESSES` left 7 links, hiding a kind of entity took its entities off the canvas, and keeping the most important half left 11 of 21 entities and 13 links, with the live count following each change and one click putting everything back; the lists scrolled while the slider and the expansion settings stayed in view; hiding the kind of the starting entity left it on the canvas, as intended. In space, the scene drew the same graph, named the entity under the pointer, opened the inspector on a click, and returned to the canvas with its zoom unchanged; WebGL was never asked for until space was chosen. The three ways of looking showed only in the Explore space, including on an entity's record, each kept its own tab, and coming back to the network found the canvas as it was left. In French the panel, the modes and the type names read in French ("Types d'entité", "Gène", "Réseau", "Chaînes", "Corps"). No console error and no failed request.

The pass over the interface was verified the same way, against the packaged stack, in both languages: the eight views walked end to end, every reading view landing its content box at the same place and the same width (189 px from the rail, 1120 px wide), the path finder at its wider measure, and not one piece of text off the eight-step scale in any of the sixteen view-and-language runs. The blank state of the hypotheses offered its three diseases; choosing Alzheimer's disease put `?disease=DOID:10652` in the URL, showed "Reading the paths..." with the reason it takes a minute, and came back with ten candidates led by Vorinostat at 2.00. The insights view counted its four readings while they arrived. With motion reduced, the band of a wait stopped moving and the track stayed legible; with motion on, the band crosses 38% of the track, which an earlier version did not do, because the width bound in the template beat the width the band is drawn with and covered the whole bar. In French, "Comprendre" now fits the rail it used to overflow (64.6 px in a 70 px item). In a 900 px window the record kept one column and the frame gave up its margins rather than its content. The dark theme was walked over the start page, the insights and a record. No console error and no failed request in any run.

Nine end-to-end tests hold the paths a unit test cannot take. `npm run e2e` signs in through Keycloak once, saves the session, and drives the packaged application with Playwright: the four spaces of the rail and the tab each one opens, a search that leads to an entity's record, the explorer drawing its canvas and its inspector, the record of BRCA1 with its 781 relationships and the entities that resemble it, the blank state offering three diseases and the wait that names its step, the record downloaded as a PDF and the insights as a workbook, and the whole interface switched to French and still French after a reload. The two reports are checked by their bytes rather than by the click that asked for them, since a document can fail inside the library and still look like a success on screen: a PDF of more than one page, a workbook that is a zip archive. The suite needs a stack that is already running, with the graph imported, so it stays out of the pipeline; it passes 9 of 9 in 25 seconds. Three of the nine failed when they were first written, and all three were the test's fault rather than the application's: a choice of language read as a button where the interface offers radios, a tab count that assumed the start page keeps its tab when the first space takes it, and a size floor for a PDF written before the document was compressed.

The assistant widget was verified the same way, with the Gemini API free tier: the rail showed its four spaces, the bubble was on screen before the panel had been fetched, and opening it loaded the panel and asked the service for the conversation. A suggested question showed the dots, then its first lookup after 3.6 s and its whole answer after 12.2 s, with the entity chips and the graph of the cited entities drawn inside the panel; no console error and no failed request. Earlier, as a view, the same question took 8 s to its first lookup and 16 s to its answer. The running stack used about 1.7 GB of memory, the assistant service 160 MB of it.

## Language models

The base that every AI feature builds on: one function that creates the chat model, prompts kept as versioned files, and tracing in LangSmith. The agent and the other AI features of the roadmap use it from phase 8.

| Setting | Default | Role |
|---|---|---|
| `LLM_PROVIDER` | `gemini` | `gemini` for the Gemini API, `ollama` for a model served by a local Ollama |
| `LLM_MODEL` | `gemini-3.5-flash-lite` | Model name at the provider |
| `GEMINI_API_KEY` | none | Key from Google AI Studio; the free tier is enough |
| `OLLAMA_BASE_URL` | `http://localhost:11434` | Ollama server, with `LLM_PROVIDER=ollama` |
| `LLM_FALLBACK_MODEL` | none; `gemini-3.1-flash-lite` in `.env.example` | Second model of the same provider, used when the first one fails |
| `LLM_MAX_TOKENS`, `LLM_TIMEOUT_SECONDS` | `16000`, `120` | Bounds of one answer |
| `LANGSMITH_API_KEY` | none | Turns tracing on; empty, nothing is traced |
| `LANGSMITH_PROJECT` | `biograph-studio` | Project that receives the runs |
| `LANGSMITH_ENDPOINT` | `https://api.smith.langchain.com` | `https://eu.api.smith.langchain.com` for accounts in the EU region |

`uv run biograph check-llm` sends one request through the configured model and, when tracing is on, waits until LangSmith has stored the run and prints its address:

```text
INFO Sending one request to gemini-3.5-flash-lite (gemini)
INFO Answer 'ready' in 8.5s (50 input tokens, 1 output tokens)
INFO Trace in project biograph-studio: https://smith.langchain.com/o/.../trace/.../run/...
```

Design decisions:

- **A free model by default**: Gemini 3.5 Flash-Lite on the free tier of the Gemini API, which needs no payment method. Its quotas are set per project and model, shown in Google AI Studio, and a request over them is rejected with HTTP 429 until they reset. On the free tier Google may use prompts and answers to improve its products: acceptable for a graph of public data, not for private data. `gemini-3.8-flash` is a stronger free model, but during development it answered HTTP 503 (saturated) in two calls out of three and took 67 seconds for the third, where Flash-Lite answered in 6 to 9 seconds.
- **The provider behind one function**: `create_chat_model` in `src/biograph/llm/models.py` returns a LangChain chat model whatever the provider, so the code that uses it does not change with the provider. Ollama runs the model on the local machine, with no key and no quota, but a model that handles tool calls well needs several GB of memory; it was not exercised on the 8 GB development machine.
- **Prompts as versioned files**: each prompt is a TOML file in `src/biograph/prompts/` with a version number, a description and the text of its messages, and the loader rejects a file that lacks one. Every traced run records the prompt name and version in its metadata, so a change of behaviour seen in LangSmith can be tied to the prompt edit behind it.
- **Tracing follows the settings**: the LangSmith client is built from the same `.env` file as the rest of the configuration and passed to `tracing_context`, instead of being switched on by environment variables, so nothing is traced without a key. Traces hold the prompts and the answers.
- **No sampling parameters, few retries**: recent Gemini models use a fixed sampling and reject a temperature, so none is sent. On the free tier a 429 often means the daily quota is spent, which retrying cannot fix, so requests are not retried at length.

Verified against the Gemini API free tier: `biograph check-llm` returned the expected answer, and the run read back from LangSmith has the status `success` and the prompt name and version in its metadata. Unit tests cover the prompt loader, the provider settings, the check and the trace lookup offline, with a fake chat model and a fake LangSmith client.

## Graph assistant

`biograph ask` puts a question to an agent that reads the graph with tools and answers in the language of the question, citing every entity it names. The same agent serves the web application through the assistant service described below.

```text
$ uv run biograph ask "Which diseases does metformin treat, and which genes does it bind most?"
INFO Tool search_entities(query='metformin')
INFO Tool get_neighbors(entity='Compound:DB00331', relationship_type='TREATS', neighbor_label='Disease', direction='out')
INFO Tool get_neighbors(entity='Compound:DB00331', relationship_type='BINDS', neighbor_label='Gene', direction='out')
INFO Answer from gemini-3.5-flash-lite in 21.6s, after 3 model calls
INFO Trace in project biograph-studio: https://smith.langchain.com/o/.../trace/...
Metformin [[Compound:DB00331]] treats the following diseases in Hetionet:
- Polycystic ovary syndrome [[Disease:DOID:11612]]
- Type 2 diabetes mellitus [[Disease:DOID:9352]]
- Metabolic syndrome X [[Disease:DOID:14221]]
...
```

The agent is a LangGraph graph built with LangChain's `create_agent`: the model chooses tools, reads their results and calls again until it can answer. Each of its five tools calls one read endpoint of the API:

| Tool | Endpoint | Use |
|---|---|---|
| `search_entities` | `GET /api/search` | Resolve the names in a question to entities |
| `get_entity` | `GET /api/entities/{label}/{id}` | Properties and relationship counts of one entity |
| `get_neighbors` | `GET /api/entities/{label}/{id}/neighbors` | Linked entities, filtered by relationship type, label and direction |
| `find_paths` | `GET /api/paths` | Shortest paths between two entities |
| `rank_entities` | `GET /api/rankings` | Most central entities by PageRank |
| `search_literature` | `POST /api/passages/search` | Passages that explain a mechanism or support a relationship, cited as `[[Passage:PMID:...]]` |

| Setting | Default | Role |
|---|---|---|
| `API_URL` | `http://localhost:8000` | API the tools call |
| `BIOGRAPH_AGENT_CLIENT_SECRET` | none | Secret of the `biograph-agent` service account |
| `AUTH_TOKEN_URL` | token endpoint of `AUTH_ISSUER` | Where tokens are requested, for a container that reaches Keycloak by its service name |
| `AGENT_MAX_MODEL_CALLS` | `6` | Model calls allowed per question |
| `AGENT_CONVERSATIONS_PATH` | none; `/data/conversations.sqlite` in the container | File the conversations are written to. Unset, they live in memory |

Design decisions:

- **Through the API, as a service account.** The tools call the API with a client credentials token of `biograph-agent`, which carries only the `viewer` role: the agent gets the same input validation, the same query time limit and the same read-only access as a person, and never reaches Neo4j. The token is reused until 30 seconds before it expires, and requested again once if the API rejects it.
- **One reference format for calling and citing.** Tools write each entity as `name [[Label:id]]`; the model passes `Label:id` to the next tool and cites entities in its answer in the same form, which the interface can turn into links. A first version took the label and the id as two arguments, and the model kept giving the label of the neighbours it was looking for: in one run it spent its six calls retrying `get_neighbors` for metformin with the label `Gene`. Copying one reference removed that failure.
- **Compact tool output.** Results are plain text, one entity per line; licences, provenance fields, InChI strings and analysis ids are left out. The subgraph a call returned, its entities and the relationships between them, travels with the text as the artifact of the tool message: outside the model's context, ready for the interface to draw.
- **The schema in the prompt.** Labels and relationship patterns, with their counts, are read from `GET /api/schema` once when the agent is built and written into the system prompt, so no model call is spent discovering them.
- **Bounded for the free tier.** Every model call counts against the provider's quota: a question gets at most `AGENT_MAX_MODEL_CALLS` of them, then fails with a message. When the model fails (saturated, or its quota spent), `LLM_FALLBACK_MODEL` takes over the call; on the Gemini free tier each model has its own quota. The prompt asks for independent tool calls in the same turn, as in the two neighbour lookups above.
- **Errors the model can fix, and the others.** When the API rejects a call (unknown id, invalid filter, query too long), its reason goes back to the model as an error tool message, and the model corrects the call. A refused token or an unreachable API ends the run with a message, instead of letting the model retry in vain.
- **Grounded answers.** The prompt has the model answer only from tool results, search with English names whatever the language of the question, give the total when a list is cut short, and state that the graph, built in 2017, is not medical advice when a question asks for treatment guidance.
- **A versioned prompt, measured on a reference set.** The prompt lives in `src/biograph/prompts/graph_assistant.toml`, and `data/eval/agent.toml` holds eight questions whose answers were read from the graph first. `biograph eval-agent` asks each one and checks three things a good answer keeps whatever route the model took: the tools the question cannot be answered without were called, the facts are in the answer, and every entity named is cited as `[[Label:id]]`, the form the interface turns into a chip. The third is the one worth a test: an answer that drops its citations reads exactly the same and breaks the interface. Each question is one traced run, and its verdict is attached to that run as LangSmith feedback, so a failure can be read beside the tool calls that produced it. A case that raises counts as a failure and the next one still runs, since an evaluation that stops at the first provider error measures nothing.

Verified against the running stack and the Gemini API free tier: the question above (3 model calls, 22 s); a question in French on how metformin relates to Alzheimer's disease, answered in French from a shortest path through the gene ND1 (4 model calls, 20 s); with the primary model replaced by an unknown name, the fallback model answered; a wrong client secret and an unreachable API each stop the run with a message. Every run reached LangSmith with the prompt name and version. `biograph eval-agent` passes 8 of 8, at a median of 3 model calls and 13.6 s per question, each run carrying its verdict. Unit tests cover the token handling, the API errors, the tool output, the agent loop and the evaluation itself offline, with a simulated Keycloak and API and a scripted model.

What the evaluation found, and what it cost: version 2 of the prompt passed 7 of 8. The question it failed, which genes that metformin binds are associated with type 2 diabetes, spent all six model calls listing the 56 genes metformin binds, one page of neighbours at a time. Version 3 adds one instruction, to look for the paths between two entities rather than compare two lists of neighbours; it shortened the question on how metformin relates to Alzheimer's disease from 6 model calls and 26 s to 4 calls and 7 s. It did not rescue the failing question, and for a reason worth recording: `find_paths` returns only the paths of the shortest length found, and metformin treats type 2 diabetes directly, so the two-hop route through a gene is never returned and the model answered that there was no overlap. The question was taken out of the reference set, which states what the assistant is expected to keep, and the limit is recorded here instead.

Limits: the answers come from a small free model, which can still describe an entity from its own knowledge despite the prompt, for instance calling a gene a transporter when no tool said so. A question about the mechanism linking two entities that are also linked directly cannot be answered from the paths tool, as above, and the neighbour lists cost more calls than the budget allows. The command answers one question at a time, without memory of the previous ones; conversations go through the service.

### Assistant service

`biograph serve-agent` serves the agent over HTTP for the web application. In Docker Compose it runs as the `agent` container, built from the API image with another command, and nginx forwards `/agent/` to it. Every endpoint requires a token granting `viewer`, like the API.

| Endpoint | Role |
|---|---|
| `POST /agent/conversations/{id}/messages` | Ask a question in a conversation; the answer streams as server-sent events |
| `GET /agent/conversations/{id}` | The answered questions of a conversation, with their answers and subgraphs, to show it again after a reload |
| `DELETE /agent/conversations/{id}` | Forget a conversation |
| `POST /agent/cypher` | Write a read-only Cypher query for a question, checked by the API (see Text-to-Cypher below) |
| `POST /agent/insight` | Read the figures a view displays: an entity, a path, a repurposing candidate or the structure of the graph (see View readings below) |
| `POST /agent/communities` | Name the communities the Louvain method found, from what each one gathers (see Named communities below) |

The conversation id is a UUID chosen by the client. The stream carries these events, as JSON:

| Event | When | Data |
|---|---|---|
| `tool` | The model calls a tool | Call id, tool name, arguments |
| `result` | The tool has answered | Call id, `success` or `error`, the subgraph it returned, each relationship marked as directed or not |
| `token` | The answer is being written | The next piece of text |
| `done` | The turn is over | The whole answer, the model that wrote it, the number of model calls |
| `error` | The turn failed | `limit` when the model calls ran out, `unavailable` otherwise |

Design decisions:

- **A container of its own, holding only its secrets.** The agent container receives the model key, the LangSmith key and the service account secret, but not the Neo4j password; the API container receives the Neo4j password and none of the others. A slow or saturated model never holds a worker of the API.
- **Server-sent events over a POST.** A turn produces a sequence of events in one direction, which is what server-sent events are for; WebSockets would add a second protocol for nothing. The question goes in the body of a POST, so the token stays in the `Authorization` header instead of an `EventSource` URL. nginx passes each event on at once (`proxy_buffering off`) and allows a turn five minutes.
- **One thread per person and conversation.** A LangGraph checkpointer keeps the messages of each conversation, so a follow-up question such as "and which genes does it bind?" is understood without searching again. The thread id starts with the subject of the caller's token: the same conversation id gives another, empty conversation to anyone else.
- **Bounded conversations.** When a conversation grows past about 12,000 tokens, the results of older tool calls are replaced by a placeholder, while the answers that cited them stay; the last five results are always kept. Each turn is still bounded by `AGENT_MAX_MODEL_CALLS`.
- **Errors without details.** The stream reports only `limit` or `unavailable`; the cause (quota, unreachable API, missing key) goes to the service log. A turn that fails, or stops because the client went away, can leave tool calls without results, which the model rejects in the next turn: its messages are removed, at the latest before the next question, and the conversation keeps its earlier exchanges, so asking again works with the same context.
- **Kept in a file, not in memory.** The LangGraph checkpointer writes to a SQLite file in a volume, so a deployment or a crash of this service does not lose what people were doing; without `AGENT_CONVERSATIONS_PATH`, as in the tests, the same checkpointer runs in memory. The endpoints are synchronous, so FastAPI runs them in a thread pool and the connection is shared between threads, which `SqliteSaver` serialises behind its own lock; the connection is closed when the service stops. The container's image owns `/data`, so the named volume mounted there starts owned by the non-root user that writes to it.

Verified against the running stack: a two-turn conversation streamed its events as they happened (first tool call after 8 s, answer text from 14 s), the second question was answered from the conversation in 2 model calls instead of 3, the conversation came back with its subgraphs, then was forgotten; a request without a token got 401; the same conversation went through nginx with the events still arriving one by one; each turn reached LangSmith under its conversation thread, at 4,500 to 5,800 tokens per turn. Restarting the container keeps the conversations: a question answered before the restart came back afterwards with its five cited entities, and was then forgotten on request. Unit tests cover the event stream, the per-person threads, the roles, the input validation and the failure paths offline, including the removal of a failed or interrupted turn before the next question.

### Text-to-Cypher

The assistant service turns a question in words into a read-only query, which the API checks. `POST /agent/cypher` takes the question and the language of the interface, and returns the query, a short explanation in that language, Neo4j's warnings if any, and the attempts that were refused on the way.

This is the one part of the system the interface does not reach today. It served the Cypher console, which was removed because the application should show no code; the next step is for the assistant to answer a question about figures with the table its query returns, without putting the query on screen. The endpoint, its correction loop and its reference set are kept and still measured in the meantime.

```text
Question  Which genes does metformin bind, and how?
Query     MATCH (c:Compound)-[r:BINDS]->(g:Gene) WHERE toLower(c.name) = 'metformin' RETURN c, r, g
```

Design decisions:

- **One call with a typed answer, not an agent.** Writing a query is a single step: the model gets the schema and the question and returns a `CypherDraft` (query and explanation) through structured output. There are no tools to choose, so an agent loop would add model calls without adding anything.
- **The schema, with its properties.** Labels and relationship patterns come from `GET /api/schema`, as for the agent; the property keys of each label and relationship type are read once more through `POST /api/cypher`, on a sample of 200 elements each, so the model knows that a compound has `name` and `inchikey` and that `BINDS` has `actions`. Both are read when the first question arrives and kept for the life of the service.
- **Checked by the API, corrected by the model.** Each draft goes to `POST /api/cypher/check`, which applies the same screening and `EXPLAIN` without running anything. A refusal, or a warning such as an unknown label, goes back to the model with its draft, and the model writes a corrected query; `CYPHER_MAX_ATTEMPTS` (3) bounds the loop. A query that still has warnings on the last attempt is returned with them, so the person sees why it may return nothing; one that is still refused is reported as unwritten, with its attempts.
- **The same barriers as a person.** The service calls the API as the `biograph-agent` account and never reaches Neo4j: a query written by the model is screened, planned and run in a read transaction exactly like one typed by hand.
- **A versioned prompt, measured on a reference set.** The prompt lives in `src/biograph/prompts/text_to_cypher.toml`. `data/eval/text_to_cypher.toml` holds 13 questions whose answers were checked on the graph (a count, a minimum number of rows, or names the result must contain), and `biograph eval-cypher` writes, runs and checks each one. Version 1 passed 10 of 13: it matched names with a property map such as `{name: 'metformin'}`, lower-cased "Parkinson's disease", and restricted a shortest path to one relationship type. Version 2 told the model to compare names with `toLower` in `WHERE` and to leave path types open, and passed 13 of 13; version 3 added the language of the explanation, and still passed 13 of 13 without a correction.

Verified against the running stack and the Gemini API free tier: `biograph eval-cypher` passed 13 of 13; "Which genes does metformin bind, and how?" produced the query above, explained in English, which returned 56 rows; "Which diseases does the gene APOE associate with?" returned 19 rows. The first question takes about 25 s, because the schema and the property keys are read then, and the following ones 1 to 3 s. Unit tests cover the correction loop, the warnings kept on the last attempt, giving up, the property queries, the reference checks and the endpoint, with a scripted model and a simulated API.

Limits: the reference set is small and written by hand; it tests the questions it holds, not the space of questions. A query can pass every check and still answer another question than the one asked, so whatever shows its results has to say what was counted.

### View readings

Four views show figures that are correct but dense: an entity and its relationship counts, a path between two entities, a repurposing candidate with its metapath evidence, and the structure of the graph. Each carries a card that asks the model to read what is on screen: one line naming what the figures show, two to four points, and one line on what they do not establish. The shape of an answer, with the fields the interface lays out:

```text
headline  <one sentence naming what these figures show>
points    <two to four points, each reading one figure or pattern>
caution   <one sentence on what the figures do not establish>
```

Design decisions:

- **The facts travel with the request.** The model is not given tools and writes no query: the view sends the figures it is displaying, and the service renders them as the lines the model reads. One model call, no second round trip, and a reading that cannot describe an entity other than the one on screen or contradict the chart beside it.
- **Typed facts, not free text.** The body is a discriminated union of four models built from the API's own response models, so a caller cannot put arbitrary text where figures belong; a path with no steps, or a negative count, is refused before any model call. The rendering in `src/biograph/agent/insight.py` is the only thing that reaches the prompt.
- **One prompt per task, versioned.** `insight_briefing`, `insight_path`, `insight_hypothesis` and `insight_overview` differ in more than tone: a path reading must not claim a mechanism, a hypothesis must say it comes from counting paths, an overview must explain degree and community in a few words. Each forbids adding a figure or a name that is not in the facts, and each ends with a caution, which the structured answer makes a field of its own rather than a sentence the model may drop.
- **Asked for, never loaded.** The card shows a button until someone presses it: most visits do not need a reading, and a model call costs quota and seconds. Changing the view puts the card back to its button, since a reading belongs to the figures it was given.
- **Structured output, in the language of the interface.** The answer is a `headline`, `points` and `caution`, so the interface lays it out instead of parsing prose, and the prompt writes in English or French to match the interface.

Verified against the running stack and the Gemini API free tier: a briefing of Metformin, whose 229 relationships the API returned in 8.1 s, was written in 3.9 s and read "Metformin is a compound documented with numerous side effects and gene bindings", with the figures it relied on ("139 connections that cause side effects", "binds to 56 genes and downregulates 22") matching the entity page, and the caution it ended on ("reported links from databases and literature, not proven causality"). Unit tests cover the rendering of each task (the heaviest relationships first, the stored direction of each step, the score and metapaths of a candidate, the share in the largest component), the refusal of facts that do not match their task, the prompt chosen per task and the route's roles and failure path; the Angular card is tested for sending nothing until asked, sending the facts of the view, returning to its button when the view changes, and reporting a failure.

### Named communities

The Louvain method splits the graph into communities of entities more connected to each other than to the rest. It gives them numbers, which say nothing about what they hold. `POST /agent/communities` sends the largest ones with their composition and their six most central entities by PageRank, and the model returns a name of a few words and one sentence for each. The insights page shows the numbers until someone asks for the names, then puts the names on the bars and in the table.

Design decisions:

- **Named from members, not from counts.** A community of 3,000 genes and 1,200 pathways is indistinguishable from another by its composition alone. Its most central entities are what separates one built around neurotransmission from one built around the cell cycle, which is why the API now returns them with each community.
- **Aligned by rank, checked on the way back.** The model answers with the rank of each community rather than free text, and a name whose rank was never sent is dropped instead of being shown against the wrong row. The request is capped at twelve communities, which one answer handles reliably.
- **A name is a reading, not a label on the data.** Nothing is written to the graph: the names live in the page for as long as it is open. The method's own numbering stays underneath, and the note under the section says the names were written by the model.

Verified against the running stack and the Gemini API free tier: the eight largest communities of the graph were named in 3.6 s. The one whose central members are testis, brain, adrenal gland and blood came back as "Anatomy and gene cluster"; the one centred on Aripiprazole, Bortezomib and Citalopram as "Drugs and side effects"; the one holding TP53, CTNNB1 and AKT1 as "Embryo and cancer genes". Unit tests cover the rendering of a community with and without members, the refusal of an empty list and of more than twelve, the dropping of a name for a community that was not sent, the ordering of the answer and the route's roles; the Angular test presses the button, checks what is sent and that the names replace the numbers on the bars.

### Literature retrieval

The graph says that metformin binds a gene; it does not say why that matters for a disease. `biograph ingest-literature` adds text the assistant can quote: the Disease Ontology definition of each disease, and the most relevant PubMed reviews about it. The assistant searches them with the `search_literature` tool, alongside its graph tools, and cites each passage it uses; the interface links a citation to PubMed or to the Disease Ontology, and the entity page lists the passages that name the entity.

| Setting | Default | Role |
|---|---|---|
| `EMBEDDING_MODEL` | `gemini-embedding-001` | Embeds passages and questions; `nomic-embed-text` with Ollama |
| `EMBEDDING_DIMENSIONS` | `768` | Size of the vectors, and of the Neo4j vector index |
| `LITERATURE_REVIEWS_PER_DISEASE` | `3` | PubMed reviews fetched per disease |

Design decisions:

- **Passages beside the graph, not inside it.** Each passage is a `Passage` node with its text, its source, its year and its embedding. The entities it names are listed in a `mentions` property as `Label:id` references rather than drawn as relationships, so the degrees, rankings, communities and neighbour lists of the Hetionet entities stay exactly as they were.
- **One abstract, one passage.** An abstract is short enough to embed whole, and cutting it would separate a finding from the population and method it applies to. A definition is one passage too.
- **Hybrid search, fused by rank.** A full-text index finds the passages that share words with the question, and a vector index (cosine, 768 dimensions) those close to it in meaning. Their scores are not comparable, so their rankings are combined by reciprocal rank fusion: a passage ranked r-th by a search scores 1 / (60 + r), and the scores add up. Limited to one entity, the search compares the few passages that name it exactly, without the index.
- **The API holds no model key.** The assistant service embeds the question and sends the vector with it; the API checks its size and runs the search. The separation of secrets between the two containers stays as it was.
- **Mentions found by name.** Names of diseases, compounds, anatomy and symptoms are matched ignoring case, the longest first, and gene symbols of three characters or more only as written. Passages found for a disease always mention it.
- **An ingestion that resumes.** Passages are embedded and written 50 at a time. A rate-limited batch is sent again after a minute, and a run stopped by a spent quota leaves what it stored: the next run embeds only the missing passages. Changing the embedding model means `biograph ingest-literature --rebuild`.

Measured against the graph: 137 diseases gave 128 definitions (the other terms have none) and 388 distinct reviews, 516 passages naming 2.5 entities each on average. Embedding them on the Gemini free tier took about five minutes of work, with two pauses for its rate limit. Through the repository, a search took 0.6 to 1.0 s once Neo4j had its indexes in memory (13 s for the first one after a start, on a machine short of memory), plus about 1 s to embed the question. "Which genes are linked to multiple sclerosis?" returned "The Immune Response in Multiple Sclerosis" first; "How is breast cancer treated?" returned three breast cancer reviews. Unit tests cover the parsing of both sources, the mentions, the fusion, the retries and the tool, offline.

Limits: the corpus is small and organised around diseases. Few passages name a compound (one names metformin), and a question with no matching review still gets its nearest passages: asked how metformin could act on Alzheimer's disease, the search returned the Alzheimer's review and one on diabetes and cognitive impairment, but also reviews on muscle fatigue and cardiomyopathy. The prompt has the assistant state only what a passage says, which does not stop it from citing a weakly related one.

## Drug repurposing

A knowledge graph is useful for this question: which compound, already known and already studied, is connected to a disease by a chain that carries a pharmacological argument? `GET /api/repurposing/{disease_id}` answers it from the shape of the paths alone, and the Hypotheses view turns the answer into a report a curator can read. No language model takes part: the ranking has to be reproducible and explainable line by line.

Five path shapes are searched, each one a metapath named as in Hetionet, where `CbGaD` reads Compound-binds-Gene-associates-Disease:

| Metapath | Path | Argument it carries |
|---|---|---|
| `CbGaD` | Compound binds a gene, the gene is associated with the disease | The compound acts on a gene the disease involves |
| `CrCtD` | Compound resembles a compound, that one treats the disease | A structural analogue of a known treatment |
| `CtDrD` | Compound treats a disease, that disease resembles this one | Already effective on a similar disease |
| `CdGuD` | Compound lowers a gene, the disease raises it | The compound pushes a gene the opposite way |
| `CuGdD` | Compound raises a gene, the disease lowers it | The same argument, in the other direction |

Design decisions:

- **Path shapes rather than a trained model.** Each candidate comes with the shapes that support it, the entities each shape goes through and its number of paths, so a reader can follow the argument back into the graph and judge it. A link-prediction model would score better and explain nothing; the point here is a hypothesis a curator can check.
- **A hub counts for less.** An intermediate entity contributes `1 / sqrt(degree)`: a gene wired to half the graph says little about either end, while a gene with few neighbours makes the link specific. The weights are summed per compound, so several independent paths of one shape count more than one.
- **One query per shape, normalized before they are added.** The shapes have very different path counts, and a raw sum would let the densest one decide the whole ranking. Each shape is divided by its own best candidate, then the normalized scores are summed, which puts a compound supported by several shapes above one supported by a single shape, however dense. The merge is a pure function, unit tested without a database.
- **Known treatments left out.** A compound already connected to the disease by `TREATS` or `PALLIATES` is not a hypothesis; the count of those is reported beside the ranking. The check runs once per compound rather than once per path.
- **Queries built from constants only.** Labels and relationship types cannot be Cypher parameters, so the query text is interpolated from the metapath table and never from a request; the disease identifier and the limits stay parameters. Patterns are written without an arrow where the labels at both ends already pin the orientation, and from the disease outwards so the planner starts at the index on its identifier instead of scanning every compound.

Measured on the full graph, for Alzheimer's disease (`DOID:10652`): the first candidates were nicotine, through the genes `CHAT`, `CHRNA4` and `CHRNA7`; nortriptyline; codeine, as a structural analogue of galantamine, a known treatment; riluzole, which treats amyotrophic lateral sclerosis, a disease that resembles Alzheimer's; and vorinostat. Each shape took 10 to 55 s on this machine, up to 76 s on a cold cache, which is why the view loads the five of them once per disease and keeps the result with its tab.

### How good is the ranking

`biograph eval-repurposing` measures it against the treatments the graph already knows. It takes every disease with at least two treatments, hides one `TREATS` relationship at a time, runs the five shapes exactly as the API runs them, and records where the hidden compound comes back in the ranking. The deletion happens inside a transaction that is always rolled back, so the graph is the same before and after a run; the relationship counts were checked afterwards.

A ranking has to be compared against something, and the baseline here is the one worth beating: the same candidates ordered by how many other diseases each compound treats. A method that only rediscovers the drugs used most often has learned nothing about the disease it was asked about.

Measured over 741 held-out treatments across 63 diseases, with a median of 132 candidates proposed per disease, in 58 s:

| Ranking | Proposed at all | In the first 10 | In the first 50 | Median place | Mean reciprocal rank |
|---|---|---|---|---|---|
| The five metapaths | 562 (76%) | 227 (31%) | 415 (56%) | 15.5 | 0.185 |
| How often the compound is used elsewhere | 562 (76%) | 212 (29%) | 392 (53%) | 19.0 | 0.139 |

The shapes beat popularity on every measure: three and a half more places in the median, two points more in the first ten, and a third more on the reciprocal rank. That is the honest size of the result. It is better than counting prescriptions, and it is not a diagnosis. The 179 treatments that no shape proposes at all are compounds the graph cannot reach from the disease in two hops, usually because the compound binds no gene the disease is associated with; they count as misses in every figure above, including the baseline's.

Limits: the five shapes are two hops long, which is what makes them readable and also what they can say. The scores are not probabilities and only compare candidates for the same disease. Nothing in the data distinguishes an agonist from an antagonist, so `CbGaD` rewards acting on the right gene, not acting on it in the right direction; the two regulation shapes are the only ones with a direction, and they rest on expression measurements, not on a clinical effect. The evaluation above inherits the bias of its answer key: a treatment Hetionet never recorded counts as a false positive, which is exactly the case this feature is for. A ranking high in this list is a reason to read, never evidence of efficacy.

## Architecture

Every part of the diagram exists and runs; there is no planned component left in it.

```mermaid
flowchart LR
    UI[Angular application] -->|OIDC login| KC[Keycloak]
    UI -->|REST| API[FastAPI backend]
    UI -->|questions, streamed answers| AG[Agent service<br/>LangGraph]
    AG -->|service account token| API
    AG --> LLM[Language model<br/>Gemini API or Ollama]
    API --> NEO[(Neo4j + APOC + GDS)]
```

Two design rules shape the system:

- The agent never connects to Neo4j directly. It calls the API with its own Keycloak service account and limited scopes, so every action is authenticated, authorized and audited like a human user.
- Nothing writes to the graph. The API serves reads only, a Cypher statement sent to it is held to reading by three independent checks, and the data is produced by the import and the graph algorithms, which run as command-line steps. The application cannot change what it shows.

## Tech stack

| Area | Tools |
|---|---|
| Graph database | Neo4j 5, Cypher, APOC, Graph Data Science |
| Backend | Python, FastAPI, Pydantic, official Neo4j driver |
| Language models | LangChain, LangGraph, LangSmith, Gemini API or Ollama |
| Frontend | Angular, Angular CDK and Material, Cytoscape.js, three.js, Transloco, Lucide icons, keycloak-angular, jsPDF and write-excel-file for the reports |
| Identity | Keycloak (OpenID Connect, roles, client credentials) |
| Delivery | Docker, Docker Compose, GitHub Actions, images on GHCR |
| Tests | pytest with Testcontainers, Vitest, Playwright, reference sets for the model features |

## Continuous integration

`.github/workflows/ci.yml` runs on every push to `main` and on every pull request, in three jobs:

| Job | What it runs |
|---|---|
| Backend lint and tests | `uv sync --locked`, `ruff check`, `ruff format --check`, then `pytest` including the integration tests, which start a throwaway Neo4j through Testcontainers |
| Web tests and build | `npm ci`, `npm run format:check`, the Vitest unit tests, the production build |
| Images to GHCR | Builds the API and web images and pushes them to `ghcr.io/<owner>/biograph-api` and `biograph-web`, tagged `latest` and with the commit, with a build cache per image. Only on a push, and only when both other jobs passed |

The agent has no image of its own: it runs from the API image with another command, as in Compose.

What is deliberately not in the pipeline: the end-to-end tests, which need a stack with the graph imported, and the two model evaluations, which spend provider quota. Both are run locally against the running stack, and their results are reported in this README.

Measured on the first run: the three jobs, four runs because the images job is a matrix of two, finished green in two and a half minutes, and the backend job ran the whole suite, the 34 integration tests included, in 34 seconds. The images are private to the owner's namespace until their package visibility is changed, so pulling them needs an authenticated `docker login ghcr.io`.

## Roadmap

| Phase | Scope | Status |
|---|---|---|
| 0 | Repository setup and Neo4j in Docker Compose | Done |
| 1 | Graph model, constraints, indexes and the Hetionet import | Done |
| 2 | Graph algorithms with Graph Data Science | Done |
| 3 | Read API with integration tests | Done |
| 4 | Authentication, roles and service account | Done |
| 5 | Angular application: search, entity pages, graph explorer | Done |
| 6 | Studio workspace (tabs, start page, explorer, path finder, settings), French translation, graph insights, glossary, body atlas, user administration | Done |
| 7 | Language model foundation: configurable provider (Gemini, Ollama), versioned prompts, LangSmith tracing | Done |
| 8 | Talk to the graph: agent with graph tools, streamed answers, cited subgraph | Done |
| 9 | Read-only Cypher console, Text-to-Cypher with validation and self-correction | Done; the console was removed from the interface in phase 16 |
| 10 | GraphRAG over documents with a Neo4j vector index | Done |
| 11 | Drug repurposing hypotheses from metapaths, readable as a printable report | Done |
| 12 | Curation: change proposals with approval | Dropped: out of scope for the people this is for |
| 13 | Learning mode: Cypher lessons | Dropped: out of scope for the people this is for |
| 14 | Readings of a view by the model, named communities, open sign-up | Done |
| 15 | End-to-end tests, agent evaluation, CI/CD and published images | Done |
| 16 | An application to use rather than a set of techniques: four spaces, the assistant as a widget, no code on screen, guided tours of the graph, similarity and clustering, reports to download | Done: the four spaces, the widget, the six tours, the graph work (filters, the scene, the ways of looking), the machine learning (embeddings, similarity, families, the measurements), the reports, and a pass over the type scale, the frame of a view, the waits and the blank states |

## Getting started

Requirements: [Docker Desktop](https://www.docker.com/products/docker-desktop/) with Docker Compose v2, [uv](https://docs.astral.sh/uv/), Python 3.12, [Node.js](https://nodejs.org/) 24 for frontend development, and about 3 GB of free memory. Neo4j downloads the APOC and Graph Data Science plugins on first start, so the first run needs internet access.

Create the local environment file and set your own passwords, client secret and API keys (Windows PowerShell):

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

Install the Python environment and import the graph. The dataset is 16 MB compressed; the import streams it and takes about 12 minutes. The import and the graph algorithms need a larger Neo4j heap than serving the application, so restart Neo4j with 1 GB first:

```powershell
$env:NEO4J_HEAP = '1G'
docker compose up -d --wait
uv sync
uv run biograph ingest
```

The import is idempotent and self-checking: it ends by comparing, for every label and every relationship pattern, the rows read from the dataset against the rows stored in Neo4j, and exits non-zero on any mismatch. Running it again changes nothing.

Then compute the graph algorithms (about a minute). The run ends by writing the structural embeddings and creating one vector index per label, which the similarity card and the families need:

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

Run the whole stack (Neo4j, Keycloak, the API, the assistant service and the web application as containers). One command does it, from the repository root:

```powershell
./scripts/app.ps1
```

It builds the images if they are missing, starts every service, waits until each one reports itself healthy and prints the addresses. The other commands are `./scripts/app.ps1 rebuild`, which builds the images again from the source as it stands and then starts, `stop`, which stops everything and keeps the graph and the accounts, and `status`, which shows what is running and what the API says about the database. The images are built with the stack stopped, because a build and a running Neo4j compete for the memory of a small machine, and the three services built from this source are started without their dependencies, so the Keycloak container is never recreated.

The same thing by hand, which is what the script runs. Profiles keep `docker compose up` alone limited to Neo4j:

```powershell
Remove-Item Env:NEO4J_HEAP -ErrorAction SilentlyContinue
docker compose --profile app build
docker compose --profile app up -d --wait
```

Open <http://localhost:4200> and sign in as `viewer`, `curator` or `admin` with the password `BIOGRAPH_USER_PASSWORD`.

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

The image is built in two stages from `uv.lock`, runs as a non-root user and reports its health through `/health`. `.dockerignore` keeps `.env` and local data out of every layer. Its base is `python:3.12.16-slim-trixie`: Debian 13 rather than 12, the same Python. Docker Scout counted 2 critical and 34 high-severity findings in the image on the Debian 12 base, and 2 critical and 1 high on this one; what is left is `perl`, which Debian has no fix for and which nothing in the image runs. Alpine would be smaller still, but `sqlite-vec`, which `langgraph-checkpoint-sqlite` depends on, publishes no musl wheel, so `uv sync` cannot resolve there.

To work on the frontend, start the stack without the `web` container (or stop it), then run the Angular dev server, which reloads on change and forwards `/api` to the API on port 8000:

```powershell
cd web
npm ci
npm start
```

Frontend checks: `npm test -- --watch=false` runs the unit tests once with Vitest, `npm run format:check` checks the formatting, and `npm run build` makes the production build.

The end-to-end tests drive the packaged application with Playwright and need the `app` profile running with the graph imported. The browser is installed once; the account they sign in as comes from the environment, so the password never sits in the repository:

```powershell
npx playwright install chromium
$env:BIOGRAPH_USER = "admin"
$env:BIOGRAPH_USER_PASSWORD = "<the password of that account>"
npm run e2e
```

Check the language model setup. It needs a Gemini API key from [Google AI Studio](https://aistudio.google.com/apikey) in `GEMINI_API_KEY`, and a LangSmith key in `LANGSMITH_API_KEY` to trace the call; Neo4j does not have to run:

```powershell
uv run biograph check-llm
```

Ask the graph assistant a question. It needs the `app` profile running (or Keycloak and the API from source), `GEMINI_API_KEY` and `BIOGRAPH_AGENT_CLIENT_SECRET`:

```powershell
uv run biograph ask "Which genes does metformin bind?"
```

With the `app` profile running, the assistant service answers at <http://127.0.0.1:8001/docs> and, through nginx, under `/agent/`. To run it from source instead, stop the `agent` container and start `uv run biograph serve-agent`.

Add the literature the assistant can cite. It needs Neo4j with the graph and `GEMINI_API_KEY`, and takes a few minutes on the free tier; run it again to resume after a quota stop:

```powershell
uv run biograph ingest-literature
```

Measure Text-to-Cypher and the assistant on their reference questions. Both need the same setup as `ask`; `--pause` spaces the questions to stay under the free tier's rate limit, and each writes one line per question, then the totals:

```powershell
uv run biograph eval-cypher
uv run biograph eval-agent
```

Measure the two features that rank things, offline, against Neo4j alone. The first hides one known treatment at a time and reports where the ranking puts it back (about a minute over the whole graph; `--sample` takes a subset); the second reports whether the order of a page of similar entities means anything, label by label. Neither needs a language model, and neither changes the graph:

```powershell
uv run biograph eval-repurposing
uv run biograph eval-similarity
```

Run the backend tests and the linter. Integration tests start a throwaway Neo4j container through Testcontainers, so they need Docker; the second command runs only the tests that do not:

```powershell
uv run pytest
uv run pytest -m "not integration"
uv run ruff check .
```

Stop everything with `docker compose --profile app stop`, which frees the memory and keeps the data. `docker compose down -v` deletes the volumes, after which the import has to run again.

### Memory

The stack is sized for a machine with 8 GB of RAM. By default Neo4j runs with 512 MB of heap and 256 MB of page cache, enough to serve reads; `NEO4J_HEAP` and `NEO4J_PAGECACHE` raise them, and the import and `biograph analyze` need `NEO4J_HEAP=1G`. Keycloak is capped at 384 MB of heap within a 768 MB container limit. Measured with the `app` profile running: Neo4j 1.0 to 1.3 GB (the JVM adds about 400 MB of native memory to heap and page cache), Keycloak 380 to 470 MB, the assistant service 165 to 175 MB, the API 80 to 110 MB and nginx 15 MB, about 2 GB in total. On Windows, Docker runs inside a WSL virtual machine whose own limit is set in `%USERPROFILE%\.wslconfig`, not by Compose:

```ini
[wsl2]
memory=3GB

[experimental]
autoMemoryReclaim=dropCache
```
