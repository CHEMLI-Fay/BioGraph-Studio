// Graph schema, applied before any data is written. Every statement is idempotent.

// Uniqueness constraints: one node per identifier and label. Each constraint is
// backed by a range index, which turns MERGE and MATCH on `id` into index seeks.
CREATE CONSTRAINT anatomy_id IF NOT EXISTS FOR (n:Anatomy) REQUIRE n.id IS UNIQUE;
CREATE CONSTRAINT biological_process_id IF NOT EXISTS FOR (n:BiologicalProcess) REQUIRE n.id IS UNIQUE;
CREATE CONSTRAINT cellular_component_id IF NOT EXISTS FOR (n:CellularComponent) REQUIRE n.id IS UNIQUE;
CREATE CONSTRAINT compound_id IF NOT EXISTS FOR (n:Compound) REQUIRE n.id IS UNIQUE;
CREATE CONSTRAINT disease_id IF NOT EXISTS FOR (n:Disease) REQUIRE n.id IS UNIQUE;
CREATE CONSTRAINT gene_id IF NOT EXISTS FOR (n:Gene) REQUIRE n.id IS UNIQUE;
CREATE CONSTRAINT molecular_function_id IF NOT EXISTS FOR (n:MolecularFunction) REQUIRE n.id IS UNIQUE;
CREATE CONSTRAINT pathway_id IF NOT EXISTS FOR (n:Pathway) REQUIRE n.id IS UNIQUE;
CREATE CONSTRAINT pharmacologic_class_id IF NOT EXISTS FOR (n:PharmacologicClass) REQUIRE n.id IS UNIQUE;
CREATE CONSTRAINT side_effect_id IF NOT EXISTS FOR (n:SideEffect) REQUIRE n.id IS UNIQUE;
CREATE CONSTRAINT symptom_id IF NOT EXISTS FOR (n:Symptom) REQUIRE n.id IS UNIQUE;

// Exact lookups by the names people actually type: drug names, disease names, gene symbols.
CREATE INDEX compound_name IF NOT EXISTS FOR (n:Compound) ON (n.name);
CREATE INDEX disease_name IF NOT EXISTS FOR (n:Disease) ON (n.name);
CREATE INDEX gene_name IF NOT EXISTS FOR (n:Gene) ON (n.name);

// Chemical identity, used to link compounds with other chemistry databases.
CREATE INDEX compound_inchikey IF NOT EXISTS FOR (n:Compound) ON (n.inchikey);

// Fuzzy, case-insensitive search across all entity names (search bar and agent tool).
CREATE FULLTEXT INDEX entity_name IF NOT EXISTS
FOR (n:Anatomy|BiologicalProcess|CellularComponent|Compound|Disease|Gene|MolecularFunction|Pathway|PharmacologicClass|SideEffect|Symptom)
ON EACH [n.name];

// Change proposals from curators, kept as the audit trail of every asked-for change.
// The identifier is made by the API. The constraint also gives it an index for reviews.
CREATE CONSTRAINT change_proposal_id IF NOT EXISTS FOR (n:ChangeProposal) REQUIRE n.id IS UNIQUE;
CREATE INDEX change_proposal_status IF NOT EXISTS FOR (n:ChangeProposal) ON (n.status, n.created_at);
