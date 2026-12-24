# BioGraph Studio

BioGraph Studio is a biomedical knowledge graph platform built on Neo4j. It connects compounds, genes, diseases, side effects, pathways and anatomy in a single property graph. Users explore it through an Angular web application, and an AI agent can read the graph and propose changes that a human curator must approve before they are applied.

The project is under active development. This README describes the target design and is updated as each phase is completed and validated. Sections marked *planned* are not implemented yet.

## Goals

- Model a large, densely connected domain in Neo4j, using the full range of graph modeling patterns: multiple labels, typed and weighted relationships, relationship properties, hierarchies, self-relationships, reified relationships for evidence and provenance, and change history.
- Apply graph theory on real data: traversals, shortest paths, centrality, community detection, similarity and link prediction (Neo4j Graph Data Science).
- Build a complete application: a REST API, an advanced Angular user interface, authentication with roles and service accounts, object storage for images, and a containerized deployment.
- Put language models to work on the graph: a LangGraph agent that answers questions with graph tools and shows the subgraph it used, Text-to-Cypher with validation, GraphRAG over documents, explanations of entities and paths, drug repurposing hypotheses, and a curation assistant whose every write needs human approval. The model provider is configurable (the Gemini API by default, or a local model served by Ollama), and runs are traced and evaluated in LangSmith.

## Data

| Source | Content | License |
|---|---|---|
| [Hetionet v1.0](https://github.com/hetio/hetionet) | 11 node types and 24 relationship types integrated from 29 public resources | CC0 1.0 |
| [ChEMBL](https://www.ebi.ac.uk/chembl/) | Chemical structures, bioactivity measurements and mechanisms of action | CC BY-SA 3.0 |
| [Disease Ontology](https://disease-ontology.org/) | Definitions of the diseases, matched to Hetionet by their DOID | CC0 1.0 |
| [PubMed](https://pubmed.ncbi.nlm.nih.gov/) | Abstracts of review articles about each disease, fetched through the NCBI E-utilities | Abstracts belong to their publishers; see the [NCBI terms](https://www.ncbi.nlm.nih.gov/home/about/policies/) |

Molecule images are rendered locally from ChEMBL structures with RDKit (*planned*). Raw datasets are not versioned: `biograph ingest` downloads Hetionet, verifies its SHA-256 checksum and rebuilds the graph from scratch, and `biograph ingest-literature` fetches the definitions and abstracts on the machine that runs it.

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

A FastAPI service serves the graph, read-only, to the web application and the agent, and lets administrators manage accounts. Interactive documentation is generated at `/docs`; its Authorize button accepts an access token.

| Endpoint | Returns |
|---|---|
| `GET /health` | API and database status (503 when Neo4j is unreachable), public |
| `GET /api/me` | Identity and roles of the caller |
| `GET /api/schema` | Node counts per label and relationship counts per pattern |
| `GET /api/search?q=` | Entities whose name matches every word as a prefix |
| `GET /api/entities/{label}/{id}` | An entity, its properties and a summary of its relationships |
| `GET /api/entities/{label}/{id}/neighbors` | One page of neighbours, most important first, filterable by type, direction and label |
| `GET /api/paths` | Every shortest path between two entities, up to four hops, each step with its relationship type and direction |
| `GET /api/rankings` | Entities ranked by PageRank, optionally for one label |
| `GET /api/analytics/degrees` | Degree distribution: median, mean, maximum, isolated nodes and bins that double in width, optionally for one label |
| `GET /api/analytics/components` | Weakly connected components and the share of nodes, optionally of one label, in the largest one |
| `GET /api/analytics/communities` | Louvain communities of more than one node, largest first, with their composition by label |
| `GET /api/repurposing/{disease_id}` | Compounds connected to a disease by paths that carry a pharmacological argument, ranked, with the evidence behind each one |
| `POST /api/cypher` | Runs one read-only Cypher statement and returns its columns, its first rows and the graph of the entities they hold; refuses anything that could write |
| `POST /api/cypher/check` | Checks a statement without running it and returns Neo4j's warnings, such as an unknown label |
| `GET /api/entities/{label}/{id}/passages` | Passages of the literature that name an entity, its definition first |
| `POST /api/passages/search` | Searches the passages by words and, when the caller sends the embedding of the question, by meaning |
| `GET /api/proposals` | Change proposals, newest first, filterable by status, with their author, reviewer and outcome |
| `POST /api/proposals` | Proposes a relationship to add or to remove; checks the entities, the pattern and what the graph already holds (curators and administrators) |
| `POST /api/proposals/{id}/approve`, `POST /api/proposals/{id}/reject` | Applies the change and records the approval, or records the refusal (administrators only) |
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
- **Aggregates in two stages.** Analytics queries group in Cypher (one row per degree value, or per community and label), and pure functions turn the rows into bins, medians and compositions. The functions are unit tested without a database; components and communities come from `biograph analyze`.
- **Read-only Cypher, three barriers.** Neo4j Community has no role-based access control, so a read-only database user is not available. The console's queries pass three checks instead: the text is screened for `LOAD CSV`, procedures (APOC can fetch URLs and read files) and administration commands, with comments and strings blanked first; Neo4j plans the query with `EXPLAIN` and must classify it as read-only; and it runs in a read transaction, which the server refuses to let write, under the same time limit, fetching at most `API_CYPHER_MAX_ROWS` rows (200). A test confirms that a write slipped past the first two checks is still refused by the transaction.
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

Every `/api` endpoint requires a token granting at least `viewer`; `GET /api/me` returns the identity and roles the token carries.

Design decisions:

- **Stateless verification.** Each request checks the RS256 signature against the realm's public keys, then the issuer, the audience, the expiry and the subject. Keys are fetched from the JWKS endpoint, cached, and fetched again when a token names an unknown key, so a key rotation needs no restart. The algorithm is pinned, which rejects unsigned tokens and HMAC tokens forged with the public key.
- **Audience.** An audience mapper on each client adds `biograph-api` to its tokens. A token the realm issued for another application is rejected.
- **Least privilege.** Full scope is disabled on both clients: a token carries only the roles its client is allowed to carry, whatever the account holds. Tokens of the agent can never exceed `viewer`.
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
| Workspace | A title bar with the tabs, a search button (`Ctrl+K`), the date and the account menu, and a rail to the views. Each tab holds one view and is named after what it shows; tabs can be reordered by dragging and closed with the middle button. Tabs, the explorer canvas of each tab and the recent items are saved per person, so signing in again brings them back as they were left |
| Start page | What a new tab shows: a greeting, the size of the graph, a search box with suggested entities, the person's recent work, questions that open a view already set up, and the eleven kinds of entities as photo tiles. A tile opens a side sheet with the most central entities of that kind by PageRank, its relationships to other kinds and its data sources |
| Graph explorer | A Cytoscape canvas filling the tab, centred on an entity, with floating panels: the entity in focus, a legend that hides or shows each kind and can be moved, a toolbar (zoom, fit, organic, radial or grouped layout, neighbours per expansion, kind of neighbours to add) and an inspector with the selected entity's figures and relationship counts. Double-clicking a node adds its next neighbours; right-clicking opens a menu to expand, find paths, explore from the node, open its details or remove it |
| Path finder | Two entity fields with suggestions and a limit of one to four hops; the shortest paths are drawn as a graph and listed step by step, and selecting a path or a node highlights it. Entity pages and the explorer open it with an entity as the source |
| Entity page | The photograph of the entity's kind as a banner, its name, identifier and number of relationships, with links to the explorer and the path finder; its relationships summed by type, direction and kind of neighbour, each with a bar for its count; its properties; its neighbours, filtered by relationship, kind and direction and listed 25 at a time; and the passages of the literature that name it, linked to PubMed or the Disease Ontology. Selecting a summary row filters the neighbours |
| Assistant | A conversation with the graph assistant. While it works, each lookup appears as a sentence, such as `Search for "metformin"` or `Disease linked to Metformin`; the answer is written as it arrives, every cited entity is a chip with its photograph that opens the entity page, and a small graph under the answer draws the cited entities and the relationships between them. Suggested questions start a conversation; each conversation has its own URL and comes back after a reload |
| Insights | What the structure of the graph shows, one finding per section written as a sentence from the figures: how many relationships entities have, how much of the graph forms one connected network, which kinds of links dominate and the communities found by the Louvain method. Each finding comes with its chart and a table of the same values; a type chosen at the top, kept in the URL, scopes every finding |
| Body atlas | A stylised human body drawn with three.js, with 16 organs of Hetionet's anatomy placed inside a translucent skin. Hovering an organ names it, and choosing one, on the body or in the list beside it, shows how many diseases localise to it and how many genes it expresses, the first ones ranked by PageRank, with links to its entity page and to the explorer. The organ is kept in the URL |
| Hypotheses | Repurposing candidates for a disease chosen in a field that suggests diseases only. Each candidate is a row with its rank, its name, its score and a bar for the share of the best score, over the path shapes that support it: the shape's abbreviation, the argument it carries in words, the entities it goes through and its number of paths. The disease is kept in the URL, and a print button renders the ranking and its evidence as a report, without the interface around it |
| Glossary | A side sheet that defines the words of the graph and of its analysis (entity, kind of link, hop, degree, connected network, Louvain community, PageRank) and the eleven kinds of entities, with a search over terms and definitions. It opens from the rail and the command palette; in the views, a dotted word shows its definition on hover and opens the glossary at that word on a click |
| Cypher console | A question in words, turned into a query by the assistant service, or a CodeMirror editor with Cypher syntax colours, `Ctrl+Enter` to run, and five examples on the real graph to start from. Results show as a table, with entities as chips that open their page and paths as chains, or as a graph when they hold relationships. A refused query says why in plain words; one Neo4j cannot parse shows Neo4j's explanation, pointing at the column of the query as typed. The query is kept with its tab |
| Learning mode | Six Cypher lessons on the real graph, in the order they build on each other: find an entity by a property, follow a typed relationship, respect its direction, group and order, chain two hops, read a shortest path. Each lesson opens the editor on a query that runs but does not answer, checks the attempt, reveals its hints one at a time and says what is wrong with the rows that came back. The lesson is kept in the URL and the lessons already passed are kept per person |
| Curation | The proposals, filtered by what is awaiting review, applied or refused, each as a sentence: the two entities, the kind of link between them, why it was asked for and by whom. Curators and administrators get a form that offers the patterns the graph already has, with both entity fields narrowed to the kinds that pattern joins; administrators get Approve and Refuse on a pending proposal, with a note for the record. Everyone signed in can read the list, so a change is never invisible |
| People | For administrators only: the accounts with their role, whether they can sign in and when they were added, with a filter. The role and the access of another account change in place; a new account, or a new password, comes with a temporary password shown once with a copy button, to pass on. The rail and the palette show the page only to administrators, and the API refuses everyone else |
| Command palette | `Ctrl+K` searches recent items, views, actions (new tab, theme, language, settings, shortcuts, glossary) and entities by name; `Enter` opens the choice in the current tab, `Ctrl+Enter` in a new one |
| Settings | The profile and role, with a link to the Keycloak account pages (password, sessions); the language (English or French), the theme (light, dark or the system's) and motion; graph preferences (neighbours per expansion, relationship names on every edge); the data sources and photo credits |

Design decisions:

- **Current Angular.** Standalone components, zoneless change detection and signals: `rxResource` loads data from route inputs, `linkedSignal` resets filters and pagination when the entity changes, effects keep the tab names and the saved workspace up to date. The Angular CDK provides the dialogs, the side sheet and drag and drop; Angular Material provides form fields, tables, menus and tooltips, themed from the application's own design tokens.
- **Tabs on top of the router.** The router stays the source of truth: a navigation either moves the active tab to a new URL, activates the tab already showing that URL, or opens a new tab. A custom `RouteReuseStrategy` never reuses a view across tabs, so two explorer tabs are two independent canvases. Every view keeps its own URL, and a bookmarked or shared link opens in a tab of its own.
- **Saved per person.** Tabs, recent items and preferences are stored in the browser's local storage under the Keycloak subject of the person signed in, so two people sharing a browser keep separate workspaces. Nothing is stored on the server yet.
- **Login with PKCE.** `keycloak-angular` redirects to Keycloak before the application starts, refreshes the token while the user is active and signs out after 30 minutes of inactivity. An interceptor adds the token to `/api` and `/agent` requests only, so it never leaves for another origin.
- **One origin.** nginx serves the application and forwards `/api` to the API container and `/agent` to the assistant service; in development the Angular dev server does the same through `proxy.conf.json`. The browser never makes a cross-origin call to the API, so no CORS configuration is needed.
- **Strict content security policy.** nginx allows scripts from the application's own origin only, with no inline script; the build's critical CSS inlining is turned off because it injects one. The icons (Lucide), the Inter font and the photographs are bundled rather than loaded from a CDN.
- **Bounded explorer.** Each expansion loads one page of neighbours ordered by PageRank, and the view stops growing at 400 nodes. New nodes are placed around the node they came from before the force-directed layout runs, so the picture stays stable.
- **Readable encoding.** Each label has a fixed colour and a distinct shape, so labels stay distinguishable for colour-blind readers and in greyscale. Relationship names appear when hovering over an edge and on the edges of a selected path.
- **Paths read from left to right.** On a shortest path, a node's position is its distance from the source, so every node of the union of paths belongs to one column. The path finder places nodes in one column per hop instead of running a force-directed layout: the picture reads from source to target and is the same on every visit.
- **Searches in the URL.** A path search is part of the address (`/paths?from=Compound:DB00331&to=Disease:DOID:1612&hops=3`), so it can be bookmarked, shared and replayed with the back button. The names in the fields come from the paths found; an entity is looked up only when no path brings its name.
- **Two themes from one definition.** Every colour of the Material theme and of the labels is a CSS `light-dark()` pair, so switching theme only changes `color-scheme` on the page. The label hues are stepped separately for the light and the dark surface, each set checked for lightness, contrast and colour-blind separation. The graph canvas cannot read CSS variables, so both graph views read the computed colours back and restyle the graph when the theme changes.
- **Keyboard first.** The palette and the start page search are ARIA comboboxes: arrow keys move the highlighted option, `Enter` opens it, `Escape` closes it. Tabs have their own shortcuts (`Alt+T`, `Alt+W`, `Alt+1` to `Alt+9`), and so does the explorer (`E` expands, `F` fits, `L` runs the layout again, `Delete` removes); `?` lists them all.
- **Answers rendered from tokens.** The assistant writes Markdown and cites entities as `[[Label:id]]`. The answer is split into tokens by `marked`, extended with a citation token, and each token is drawn by an Angular template: no HTML from the model reaches the page, and only `http` and `https` links are kept. A citation of an entity that no tool returned is dropped, so a chip always points to an entity the graph provided, and a name followed by its citation becomes a single chip.
- **A stream read from a POST.** `EventSource` can only send a GET, without an `Authorization` header. The page posts the question with Angular's `HttpClient` and reads the server-sent events from the progress events of the response, so the token interceptor and its refresh apply as to every other call.
- **Conversations that outlive the view.** Conversations are kept by an application-wide service, so an answer goes on streaming while another tab is open. The conversation id is part of the URL (`/assistant/<uuid>`): after a reload, the page asks the service for the answered questions and shows them again with their graphs.
- **A graph of what the answer cites.** The figure under an answer keeps only the cited entities and the relationships between them found in the tool results. Arrows are drawn for directed relationships only; a symmetric one such as `INTERACTS` is drawn once, without arrow. Tapping a node opens its entity page.
- **Findings rather than a dashboard.** Each section of the insights view leads with a sentence computed from the figures, such as the share of entities in the largest connected network, and shows its chart as the evidence beside it. The charts are drawn with HTML and CSS rather than a charting library: columns on a zero-based axis with round ticks, ranked bars, and bars split into parts scaled to 100%. Each one has tooltips and a table view with the exact figures; the three shades of the connectivity chart were checked as an ordinal ramp against both surfaces.
- **English and French.** Every view reads its text from `public/i18n/en.json` or `fr.json` through Transloco. The language is a preference saved with the others, chosen in the settings, the account menu or the command palette, and it sets the `lang` attribute of the page; dates and numbers follow it through `Intl` (47,031 in English, 47 031 in French). A unit test checks that both files have the same keys and the same parameters in each text.
- **A body drawn on demand.** The atlas builds the body from spheres, capsules, cylinders and a tube, so it needs no 3D model file and no licence. three.js draws a frame only when the view turns, an organ is hovered or the selection changes, so an idle tab costs no GPU time; the list of organs beside the body gives the same choices to keyboard and screen reader users, and to browsers without WebGL. Hetionet has no stomach, colon or spleen of its own, so the digestive tract stands for its digestive system.
- **Definitions where the words appear.** The glossary texts live in the translation files, so they exist in both languages and fall under the same key check; the kinds of entities reuse the descriptions of the type sheets instead of a second copy.
- **Photographs.** Each kind of entity has a photograph, shown in the tiles of the start page, the inspector and as a small round avatar next to entity names. The 14 photographs come from Flickr and Wikimedia Commons under CC BY 2.0, CC BY-SA 3.0, CC0 or public domain terms, resized and converted to WebP (750 KB in total). Each is credited with its author, source and licence in [web/src/app/core/credits.ts](web/src/app/core/credits.ts), shown under Settings, About.

Verified in a headless browser against the full stack running from the Docker images: the login redirect with PKCE; the start page in both themes with the totals read from the graph; a type sheet; the start page search opening an entity in the explorer; the command palette from the keyboard, including `Ctrl+Enter` to open an entity in a new tab; the settings (profile and role, the dark theme, data sources and credits); the account menu and the shortcut list; a question card opening the path finder with its five two-hop paths; the entity page; the tabs and the active tab restored after a reload; a shared URL opening in a tab of its own; the entity page of metformin (229 relationships in six summary rows, the 56 genes it binds over three pages); no console error and no content security policy violation.

The insights view was verified the same way: the four findings of the whole graph after 3.6 s (half of the entities have 28 relationships or fewer, 96% belong to one connected network, 24 kinds of links, 9 Louvain communities); choosing genes rescoped them in 0.9 s, with the sentences kept on the previous figures until the new ones arrived; a type with a single kind of link (symptoms) said so; the table view, a reload keeping the type in the URL and its tab, both themes and a narrow window; no console error and no content security policy violation.

The French interface was verified the same way: choosing French in the account menu translated the start page, the rail and the dates at once, with the totals written 47 031 and 2 250 197; the choice survived a reload; the insights findings and the entity page of metformin ("229 relations", "1 à 25 sur 229") read in French; the command palette switched back to English; no console error and no content security policy violation.

The glossary was verified the same way: hovering the communities heading of the insights view showed its definition, a click opened the glossary with that term highlighted and scrolled into view, a search for "louvain" kept the two terms that mention it, and the rail button and the command palette opened it with the search field focused; no console error and no content security policy violation.

The Cypher console was verified the same way, as `viewer`: the five examples returned 11, 10, 10, 1 and 60 rows in 0.1 to 0.45 s, the first drawn as a graph of the eleven drugs that treat multiple sclerosis; a `CREATE` query was refused as a write; a syntax error showed Neo4j's message at the right column; no console error besides the refused requests. Asked in words, as described in Text-to-Cypher, the console wrote, explained and ran the query in the interface language.

The people page was verified the same way: the login page in the application's colours, the page reached from the rail as `admin`, the administrator's own row marked and locked, a new curator account created with the username suggested from the name and its temporary password shown once, then listed; no console error.

The body atlas was verified the same way: the body drawn with WebGL in the headless browser, hovering the neck named the thyroid gland and a click chose it (11 diseases, 12,082 genes); the liver chosen from the list showed its 20 diseases and 11,246 expressed genes; dragging turned the body without changing the selection; "Open the page" opened the entity page of the liver; no console error and no content security policy violation.

The assistant view was verified the same way, with the Gemini API free tier: a suggested question showed its first lookup after 8 s and its whole answer after 16 s, with 13 entity chips and the graph of the cited entities; a chip opened the entity page in a new tab; a follow-up question in the same conversation listed 50 of the 265 genes that interact with BRCA1, drawn without arrows; after a reload the conversation came back with its chips and graph; "New conversation" opened an empty one at a new URL; no console error and no content security policy violation. The running stack used about 1.7 GB of memory, the assistant service 160 MB of it.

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

Design decisions:

- **Through the API, as a service account.** The tools call the API with a client credentials token of `biograph-agent`, which carries only the `viewer` role: the agent gets the same input validation, the same query time limit and the same read-only access as a person, and never reaches Neo4j. The token is reused until 30 seconds before it expires, and requested again once if the API rejects it.
- **One reference format for calling and citing.** Tools write each entity as `name [[Label:id]]`; the model passes `Label:id` to the next tool and cites entities in its answer in the same form, which the interface can turn into links. A first version took the label and the id as two arguments, and the model kept giving the label of the neighbours it was looking for: in one run it spent its six calls retrying `get_neighbors` for metformin with the label `Gene`. Copying one reference removed that failure.
- **Compact tool output.** Results are plain text, one entity per line; licences, provenance fields, InChI strings and analysis ids are left out. The subgraph a call returned, its entities and the relationships between them, travels with the text as the artifact of the tool message: outside the model's context, ready for the interface to draw.
- **The schema in the prompt.** Labels and relationship patterns, with their counts, are read from `GET /api/schema` once when the agent is built and written into the system prompt, so no model call is spent discovering them.
- **Bounded for the free tier.** Every model call counts against the provider's quota: a question gets at most `AGENT_MAX_MODEL_CALLS` of them, then fails with a message. When the model fails (saturated, or its quota spent), `LLM_FALLBACK_MODEL` takes over the call; on the Gemini free tier each model has its own quota. The prompt asks for independent tool calls in the same turn, as in the two neighbour lookups above.
- **Errors the model can fix, and the others.** When the API rejects a call (unknown id, invalid filter, query too long), its reason goes back to the model as an error tool message, and the model corrects the call. A refused token or an unreachable API ends the run with a message, instead of letting the model retry in vain.
- **Grounded answers.** The prompt has the model answer only from tool results, search with English names whatever the language of the question, give the total when a list is cut short, and state that the graph, built in 2017, is not medical advice when a question asks for treatment guidance.

Verified against the running stack and the Gemini API free tier: the question above (3 model calls, 22 s); a question in French on how metformin relates to Alzheimer's disease, answered in French from a shortest path through the gene ND1 (4 model calls, 20 s); with the primary model replaced by an unknown name, the fallback model answered; a wrong client secret and an unreachable API each stop the run with a message. Every run reached LangSmith with the prompt name and version. Unit tests cover the token handling, the API errors, the tool output and the agent loop offline, with a simulated Keycloak and API and a scripted model.

Limits: the answers come from a small free model, which can still describe an entity from its own knowledge despite the prompt, for instance calling a gene a transporter when no tool said so. The command answers one question at a time, without memory of the previous ones; conversations go through the service.

### Assistant service

`biograph serve-agent` serves the agent over HTTP for the web application. In Docker Compose it runs as the `agent` container, built from the API image with another command, and nginx forwards `/agent/` to it. Every endpoint requires a token granting `viewer`, like the API.

| Endpoint | Role |
|---|---|
| `POST /agent/conversations/{id}/messages` | Ask a question in a conversation; the answer streams as server-sent events |
| `GET /agent/conversations/{id}` | The answered questions of a conversation, with their answers and subgraphs, to show it again after a reload |
| `DELETE /agent/conversations/{id}` | Forget a conversation |
| `POST /agent/cypher` | Write a read-only Cypher query for a question, checked by the API (see Text-to-Cypher below) |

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
- **Kept in memory.** Conversations live in the service's memory and a restart clears them. The curation assistant of phase 12 needs durable runs that wait for a human approval; the checkpointer moves to PostgreSQL then.

Verified against the running stack: a two-turn conversation streamed its events as they happened (first tool call after 8 s, answer text from 14 s), the second question was answered from the conversation in 2 model calls instead of 3, the conversation came back with its subgraphs, then was forgotten; a request without a token got 401; the same conversation went through nginx with the events still arriving one by one; each turn reached LangSmith under its conversation thread, at 4,500 to 5,800 tokens per turn. Unit tests cover the event stream, the per-person threads, the roles, the input validation and the failure paths offline, including the removal of a failed or interrupted turn before the next question.

### Text-to-Cypher

The Cypher console can also start from a question in words: the assistant service writes the query, the API checks it, and the console runs it as if it had been typed. `POST /agent/cypher` takes the question and the language of the interface, and returns the query, a short explanation in that language, Neo4j's warnings if any, and the attempts that were refused on the way.

```text
Question  Which genes does metformin bind, and how?
Query     MATCH (c:Compound)-[r:BINDS]->(g:Gene) WHERE toLower(c.name) = 'metformin' RETURN c, r, g
```

Design decisions:

- **One call with a typed answer, not an agent.** Writing a query is a single step: the model gets the schema and the question and returns a `CypherDraft` (query and explanation) through structured output. There are no tools to choose, so an agent loop would add model calls without adding anything.
- **The schema, with its properties.** Labels and relationship patterns come from `GET /api/schema`, as for the agent; the property keys of each label and relationship type are read once more through the console endpoint, on a sample of 200 elements each, so the model knows that a compound has `name` and `inchikey` and that `BINDS` has `actions`. Both are read when the first question arrives and kept for the life of the service.
- **Checked by the API, corrected by the model.** Each draft goes to `POST /api/cypher/check`, which applies the console's screening and `EXPLAIN` without running anything. A refusal, or a warning such as an unknown label, goes back to the model with its draft, and the model writes a corrected query; `CYPHER_MAX_ATTEMPTS` (3) bounds the loop. A query that still has warnings on the last attempt is returned with them, so the person sees why it may return nothing; one that is still refused is reported as unwritten, with its attempts.
- **The same barriers as a person.** The service calls the API as the `biograph-agent` account and never reaches Neo4j: a query written by the model is screened, planned and run in a read transaction exactly like one typed by hand.
- **A versioned prompt, measured on a reference set.** The prompt lives in `src/biograph/prompts/text_to_cypher.toml`. `data/eval/text_to_cypher.toml` holds 13 questions whose answers were checked on the graph (a count, a minimum number of rows, or names the result must contain), and `biograph eval-cypher` writes, runs and checks each one. Version 1 passed 10 of 13: it matched names with a property map such as `{name: 'metformin'}`, lower-cased "Parkinson's disease", and restricted a shortest path to one relationship type. Version 2 told the model to compare names with `toLower` in `WHERE` and to leave path types open, and passed 13 of 13; version 3 added the language of the explanation, and still passed 13 of 13 without a correction.

Verified against the running stack and the Gemini API free tier: `biograph eval-cypher` passed 13 of 13; in the console, "Which genes does metformin bind, and how?" produced the query above, explained in English, which returned 56 rows drawn as a graph; "Which diseases does the gene APOE associate with?" returned 19 rows. The first question takes about 25 s, because the schema and the property keys are read then, and the following ones 1 to 3 s. Unit tests cover the correction loop, the warnings kept on the last attempt, giving up, the property queries, the reference checks and the endpoint, with a scripted model and a simulated API.

Limits: the reference set is small and written by hand; it tests the questions it holds, not the space of questions. A query can pass every check and still answer another question than the one asked, which is why the console shows the query and its explanation before the results.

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

Limits: the five shapes are two hops long, which is what makes them readable and also what they can say. The scores are not probabilities and only compare candidates for the same disease. Nothing in the data distinguishes an agonist from an antagonist, so `CbGaD` rewards acting on the right gene, not acting on it in the right direction; the two regulation shapes are the only ones with a direction, and they rest on expression measurements, not on a clinical effect. A ranking high in this list is a reason to read, never evidence of efficacy. The method has not yet been evaluated against the treatments the graph already knows, which is the obvious next check: hide the `TREATS` edges of a disease and measure how far down the ranking they come back.

## Learning mode

The graph is also something to learn on, and the console already runs read-only Cypher safely. The Hypotheses and Insights views show what queries can find; the learning mode has the visitor write them. Six lessons go from reading one node to reading a shortest path, each answered against the 2.25 million relationships of the real graph rather than a toy dataset.

An attempt is checked by running the lesson's reference answer beside it and comparing the rows:

- **Nothing is stored as the expected answer.** The reference query runs at the same moment as the attempt, through the same read-only endpoint, so a lesson stays correct after the data is imported again and the counts it teaches are always the counts of the graph in front of the learner.
- **Rows, not text.** The attempt is compared as a multiset of rows, values in the order the columns come back: naming a column `gene` where the reference says `name` passes, a different route to the same rows passes, and a missing `DISTINCT` does not, since a repeated row is a different multiset.
- **A verdict that says what to look at.** Rows that are a subset of the reference answer report what is missing rather than a plain failure, a superset reports a filter left out, an empty result points at names and direction, and a result cut off by the row cap says it could not be compared instead of failing a query that may be right. The comparison is a pure function with its own unit tests.
- **Hints, not answers.** Two hints per lesson, revealed one at a time, name the piece of Cypher the task needs without writing it. The lessons passed are kept in the browser under the identifier of the person signed in, like the rest of their workspace.

## Curation

Hetionet has mistakes, and so does any integration of public datasets. The graph is read-only to everyone, curators included: a correction is stored as a `:ChangeProposal` node and changes nothing until an administrator approves it. Approving is the only write the API makes.

| Endpoint | Who | What it does |
|---|---|---|
| `POST /api/proposals` | curator, admin | Stores a proposal to add or remove one relationship |
| `GET /api/proposals` | anyone signed in | The proposals with their author, reviewer and outcome |
| `POST /api/proposals/{id}/approve` | admin | Applies the change and records the approval |
| `POST /api/proposals/{id}/reject` | admin | Records the refusal, and changes nothing |

Design decisions:

- **Relationships only.** A curator adds a link the import missed or removes one that is wrong. Properties are out of scope, which keeps the computed ones (PageRank, communities, embeddings) consistent with the run that produced them.
- **The model is not up for change.** A proposal must name a pattern the graph already has: the triple of source label, relationship type and target label is checked against the metaedge counts, which come from Neo4j's count store without a scan. So a curator cannot invent a kind of link that the schema view, the explorer legend and the metapaths know nothing about. The interface makes the same point by offering the existing patterns and narrowing each entity field to the kinds that pattern joins.
- **Told at once what is pointless.** Storing a proposal first reads what the graph holds: adding a relationship that is already there, or removing one that is not, is refused when it is written rather than when it is reviewed.
- **Applied in one statement.** Approving matches the proposal as pending, writes the change and marks the proposal in the same transaction. Two administrators approving at once apply the change once; a second approval returns nothing and is reported as already reviewed. Adding is a `MERGE`, so a relationship that appeared meanwhile is not duplicated.
- **Curation stays visible in the graph.** A relationship this approval creates carries `source: 'curation'` and the identifier of the proposal, so what came from the import and what came from a person can always be told apart.
- **The proposals are the audit trail.** Each one keeps the author, the reviewer, both times, the reason and any note, whatever the outcome, and refusals are kept beside approvals. Identifiers and the two kinds of symmetric and directed matching are built from the label and type enumerations, checked again when they are read back from a stored proposal, so nothing but a label of the import reaches Cypher.

Checked against the running graph: a proposal to add `Metformin -[:TREATS]-> Alzheimer's disease` was stored as pending with both names, refused as a removal (nothing to remove), applied on approval with its provenance, refused on a second approval, then undone by a removal proposal that left the graph exactly as found; a refusal wrote nothing; and a proposal of a pattern the model lacks (`Gene -[:TREATS]-> Gene`) was refused. The query builders have unit tests that run without a database.

Limits: the approval applies the write with the API's own database credentials, not with a connection opened as the approving person, since Neo4j Community has no role-based access control; the record of who approved it lives in the proposal and in the server's logs. There is no undo beyond proposing the opposite change, and a proposal does not expire.

## Architecture

Neo4j, the import, the graph algorithms, the read API, Keycloak, the web application, the language model setup and the graph assistant with its service and its view in the web application exist today; the other components are planned.

```mermaid
flowchart LR
    UI[Angular application] -->|OIDC login| KC[Keycloak]
    UI -->|REST + SSE| API[FastAPI backend]
    UI -->|chat + approvals| AG[Agent service<br/>LangGraph]
    AG -->|service account token| API
    AG --> LLM[Language model<br/>Gemini API or Ollama]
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
| Language models | LangChain, LangGraph, LangSmith, Gemini API or Ollama |
| Frontend | Angular, Angular CDK and Material, Cytoscape.js, three.js, CodeMirror, Transloco, Lucide icons, keycloak-angular |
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
| 5 | Angular application: search, entity pages, graph explorer | Done |
| 6 | Studio workspace (tabs, start page, explorer, path finder, settings), French translation, graph insights, glossary, body atlas, user administration, molecule images | In progress |
| 7 | Language model foundation: configurable provider (Gemini, Ollama), versioned prompts, LangSmith tracing | Done |
| 8 | Talk to the graph: agent with graph tools, streamed answers, cited subgraph | Done |
| 9 | Read-only Cypher console, Text-to-Cypher with validation and self-correction | Done |
| 10 | GraphRAG over documents with a Neo4j vector index | Done |
| 11 | Drug repurposing hypotheses from metapaths, readable as a printable report | Done |
| 12 | Curation: change proposals, approval by an administrator, audit trail | Done |
| 13 | Learning mode: Cypher lessons checked against a reference answer | Done |
| 14 | End-to-end tests, agent evaluation, CI/CD and published images | Planned |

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

The image is built in two stages from `uv.lock`, runs as a non-root user and reports its health through `/health`. `.dockerignore` keeps `.env` and local data out of every layer.

To work on the frontend, start the stack without the `web` container (or stop it), then run the Angular dev server, which reloads on change and forwards `/api` to the API on port 8000:

```powershell
cd web
npm ci
npm start
```

Frontend checks: `npm test -- --watch=false` runs the unit tests once with Vitest, `npm run build` makes the production build.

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

Measure Text-to-Cypher on the reference questions. It needs the same setup as `ask`; `--pause` spaces the questions to stay under the free tier's rate limit:

```powershell
uv run biograph eval-cypher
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
