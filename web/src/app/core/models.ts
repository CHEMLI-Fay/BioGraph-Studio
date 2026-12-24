/** Response types of the HTTP API, mirroring the Pydantic models in biograph.api.models. */

export type Direction = 'out' | 'in' | 'both';

export interface EntityRef {
  label: string;
  id: string;
  name: string;
}

export interface RelationshipSummary {
  type: string;
  direction: Direction;
  neighbor_label: string;
  count: number;
}

export interface Entity extends EntityRef {
  labels: string[];
  properties: Record<string, unknown>;
  degree: number;
  relationships: RelationshipSummary[];
}

export interface Neighbor {
  relationship_type: string;
  direction: Direction;
  relationship_properties: Record<string, unknown>;
  entity: EntityRef;
}

export interface NeighborPage {
  total: number;
  limit: number;
  offset: number;
  items: Neighbor[];
}

export interface NeighborQuery {
  direction?: Direction;
  rel_type?: string;
  neighbor_label?: string;
  limit?: number;
  offset?: number;
}

export interface SearchHit extends EntityRef {
  score: number;
}

/** The relationship between two consecutive path nodes, read from the first one. */
export interface PathStep {
  type: string;
  direction: Direction;
}

export interface Path {
  length: number;
  nodes: EntityRef[];
  /** relationships[i] links nodes[i] to nodes[i + 1]. */
  relationships: PathStep[];
}

/** What identifies an entity: ids are unique per label only. */
export type EntityKey = Pick<EntityRef, 'label' | 'id'>;

export interface PathQuery {
  source: EntityKey;
  target: EntityKey;
  maxHops: number;
  limit?: number;
}

export interface RankedEntity extends EntityRef {
  score: number;
}

export interface LabelCount {
  label: string;
  count: number;
}

export interface MetaedgeCount {
  source: string;
  type: string;
  target: string;
  count: number;
}

export interface Schema {
  labels: LabelCount[];
  metaedges: MetaedgeCount[];
}

export interface DegreeBin {
  min: number;
  max: number;
  count: number;
}

/** Bin 0 holds degree 0, then each bin is twice as wide as the previous one. */
export interface DegreeDistribution {
  nodes: number;
  isolated: number;
  median: number;
  mean: number;
  max: number;
  bins: DegreeBin[];
}

export interface ComponentSummary {
  /** Weakly connected components of the whole graph. */
  components: number;
  /** Nodes in the largest component. */
  largest: number;
  /** Nodes in scope: one label, or every node. */
  nodes: number;
  /** Nodes in scope that belong to the largest component. */
  in_largest: number;
}

export interface Community {
  id: number;
  size: number;
  labels: LabelCount[];
}

export interface CommunityComposition {
  /** Louvain communities of more than one node, largest first. */
  communities: Community[];
  singletons: number;
}

export interface Principal {
  subject: string;
  username: string;
  roles: string[];
}

export type AppRole = 'admin' | 'curator' | 'viewer';

/** An account of the realm, as administrators see it. */
export interface ManagedUser {
  id: string;
  username: string;
  first_name: string;
  last_name: string;
  email: string | null;
  enabled: boolean;
  role: AppRole | null;
  created: string;
}

export interface NewUser {
  username: string;
  first_name: string;
  last_name: string;
  email: string;
  role: AppRole;
}

/** Shown once to the administrator, who passes it on; it must be changed at first sign-in. */
export interface TemporaryPassword {
  temporary_password: string;
}

export interface CreatedUser extends TemporaryPassword {
  user: ManagedUser;
}

/** An entity in a Cypher result; label, id and name are null for nodes outside the dataset. */
export interface CypherNode {
  kind: 'node';
  label: string | null;
  id: string | null;
  name: string | null;
}

export interface CypherRelationship {
  kind: 'relationship';
  type: string;
  properties: Record<string, unknown>;
}

export interface CypherPath {
  kind: 'path';
  nodes: CypherNode[];
  relationships: CypherRelationship[];
}

export interface CypherResult {
  columns: string[];
  rows: unknown[][];
  /** More rows exist than the ones returned. */
  truncated: boolean;
  elapsed_ms: number;
  warnings: string[];
  graph: {
    nodes: EntityRef[];
    edges: { source: string; target: string; type: string; directed: boolean }[];
  };
}

/** Why the API refused to run a query. */
export type CypherRefusal = 'load' | 'procedure' | 'admin' | 'write' | 'rejected';

/** A passage of the literature: a Disease Ontology definition or a PubMed abstract. */
export interface Passage {
  id: string;
  source: string;
  title: string;
  text: string;
  url: string;
  year: number | null;
  journal: string | null;
  mentions: string[];
}

/** One path shape supporting a repurposing candidate. */
export interface MetapathEvidence {
  metapath: string;
  description: string;
  paths: number;
  score: number;
  examples: string[];
}

export interface RepurposingCandidate {
  compound: EntityRef;
  score: number;
  evidence: MetapathEvidence[];
}

export interface RepurposingResult {
  disease: EntityRef;
  known_treatments: number;
  candidates: RepurposingCandidate[];
}

/** What a change proposal asks for, and where it stands. */
export type ProposalKind = 'add' | 'remove';
export type ProposalStatus = 'pending' | 'approved' | 'rejected';

export interface ChangeProposal {
  id: string;
  kind: ProposalKind;
  type: string;
  source: EntityRef;
  target: EntityRef;
  reason: string;
  status: ProposalStatus;
  created_by: string;
  created_at: string;
  reviewed_by: string | null;
  reviewed_at: string | null;
  review_note: string | null;
}

export interface ProposalRequest {
  kind: ProposalKind;
  type: string;
  source: { label: string; id: string };
  target: { label: string; id: string };
  reason: string;
}
